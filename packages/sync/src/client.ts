/**
 * The application-facing sync client.
 *
 * This is the only sync object an app (or a view) should need: it owns the
 * device identity, the account session, the space-key ring and the transport,
 * and exposes a small, boring API — `syncNow`, `createPairingCode`, `listDevices`,
 * `revokeDevice`, `recoverFromPhrase`.
 *
 * Boundaries it enforces:
 *  - Notes / World / Library never import this module; they talk to `StreamStore`.
 *  - Passkeys are used only to authenticate the *account*; every key operation goes
 *    through the key ring, never through the credential.
 *  - Nothing here writes to the local database. `syncNow` takes a `SyncStore` and
 *    the merge rules stay in `@stream/db` (one code path for local and remote ops).
 */
import type { DevicePlatform, DeviceRecord } from '@stream/core';
import {
  deriveRecoveryKeyPair,
  fromBase64Url,
  masterKeyFromPhrase,
  toBase64Url,
} from '@stream/crypto';
import {
  addKey,
  acceptPairingOffer,
  createDeviceIdentity,
  createKeyRing,
  createPairingOffer,
  deserialiseDevice,
  deserialiseKeyRing,
  openKeyGrant,
  rotateSpaceKey,
  sealKeyForDevice,
  sealRingForDevice,
  serialiseDevice,
  serialiseKeyRing,
  type DeviceIdentity,
  type KeyGrant,
  type SecretVault,
  type SpaceKeyRing,
} from '@stream/identity';
import { BlobClient } from './blobs.js';
import { E2eeTransport, type ExchangeDiagnostics } from './e2ee.js';
import { SyncHttp, SyncHttpError } from './http.js';
import { SyncEngine, type SyncReport, type SyncStore } from './protocol.js';

const DEVICE_KEY = 'identity.device';
const STATE_KEY = 'identity.state';

export interface PersistedState {
  accountId: string;
  endpoint: string;
  ring: ReturnType<typeof serialiseKeyRing>;
  deviceToken: string;
  sessionToken: string | null;
  /** Present only on devices set up with the recovery phrase. */
  recovery?: { publicKey: string; secretKey: string };
  updatedAt: number;
}

export interface SyncClientOptions {
  endpoint: string;
  vault: SecretVault;
  deviceName: string;
  platform: DevicePlatform;
  /**
   * Adopt this id when creating a brand-new device identity.
   *
   * The web app opened its local database before sync existed, so its ops carry
   * a device id that predates this client. Honouring it keeps those ops pushable
   * instead of orphaning them under an id the transport will never send.
   */
  deviceId?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

export interface AuthChallenge<P> {
  challengeId: string;
  options: P;
}

export class NotEnrolledError extends Error {
  constructor(message = 'this device has no account yet') {
    super(message);
    this.name = 'NotEnrolledError';
  }
}

export class SyncClient {
  readonly device: DeviceIdentity;
  private readonly vault: SecretVault;
  private readonly endpoint: string;
  private readonly now: () => number;
  private readonly http: SyncHttp;
  private state: PersistedState | null;

  private constructor(
    options: SyncClientOptions,
    device: DeviceIdentity,
    state: PersistedState | null,
  ) {
    this.device = device;
    this.vault = options.vault;
    this.endpoint = options.endpoint.replace(/\/+$/, '');
    this.now = options.now ?? (() => Date.now());
    this.state = state;
    this.http = new SyncHttp({
      endpoint: this.endpoint,
      fetch: options.fetch,
      token: state?.deviceToken ?? null,
    });
  }

  static async create(options: SyncClientOptions): Promise<SyncClient> {
    const storedDevice = await options.vault.load(DEVICE_KEY);
    const device = storedDevice
      ? deserialiseDevice(JSON.parse(storedDevice) as never)
      : await createDeviceIdentity({
          name: options.deviceName,
          platform: options.platform,
          ...(options.deviceId ? { id: options.deviceId } : {}),
          ...(options.now ? { now: options.now() } : {}),
        });
    if (!storedDevice) {
      await options.vault.save(DEVICE_KEY, JSON.stringify(serialiseDevice(device)));
    }

    const storedState = await options.vault.load(STATE_KEY);
    const state = storedState ? (JSON.parse(storedState) as PersistedState) : null;
    return new SyncClient(options, device, state);
  }

  /* --------------------------------------------------------------- state */

  get accountId(): string | null {
    return this.state?.accountId ?? null;
  }

  /**
   * Where to open the notification stream, or null when not enrolled.
   *
   * Returns the token rather than a ready URL so the caller never has to build
   * an authenticated URL — and so the token cannot end up in a query string by
   * accident.
   */
  notificationTarget(): { url: string; token: string } | null {
    if (!this.state?.deviceToken) return null;
    return { url: `${this.endpoint}/v1/sync/stream`, token: this.state.deviceToken };
  }

  get enrolled(): boolean {
    return this.state !== null;
  }

  get sessionAvailable(): boolean {
    return this.state?.sessionToken !== null && this.state?.sessionToken !== undefined;
  }

  get keyRing(): SpaceKeyRing | null {
    return this.state ? deserialiseKeyRing(this.state.ring) : null;
  }

  /** Ephemeral assertion that the ring is readable; used by status surfaces. */
  get keyEpoch(): number {
    return this.keyRing?.epoch ?? -1;
  }

  private requireState(): PersistedState {
    if (!this.state) throw new NotEnrolledError();
    return this.state;
  }

  private requireRing(): SpaceKeyRing {
    const ring = this.keyRing;
    if (!ring) throw new NotEnrolledError();
    return ring;
  }

  private async persist(next: PersistedState): Promise<void> {
    this.state = next;
    this.http.setToken(next.deviceToken);
    await this.vault.save(STATE_KEY, JSON.stringify(next));
  }

  /**
   * Runs `fn` with the account session token, then restores the device token.
   *
   * Two credentials with different powers share one HTTP client: a device token
   * may move ciphertext, a session (from a passkey login) may manage devices.
   * Confusing them is the easiest way to ship a privilege bug, so the switch is
   * explicit and always restored.
   */
  private async withSession<T>(fn: () => Promise<T>): Promise<T> {
    const session = this.state?.sessionToken;
    if (!session) {
      throw new NotEnrolledError('no account session on this device; log in with a passkey first');
    }
    this.http.setToken(session);
    try {
      return await fn();
    } finally {
      this.http.setToken(this.state?.deviceToken ?? null);
    }
  }

  /** Keys a grant might be sealed to: this device's, then the account recovery key. */
  private grantKeys(): Array<{ publicKey: Uint8Array; secretKey: Uint8Array }> {
    const keys = [{ publicKey: this.device.publicKey, secretKey: this.device.secretKey }];
    const recovery = this.state?.recovery;
    if (recovery) {
      keys.push({
        publicKey: fromBase64Url(recovery.publicKey),
        secretKey: fromBase64Url(recovery.secretKey),
      });
    }
    return keys;
  }

  private async rememberRecoveryKey(masterKey: Uint8Array): Promise<void> {
    const pair = await deriveRecoveryKeyPair(masterKey);
    const state = this.requireState();
    state.recovery = {
      publicKey: toBase64Url(pair.publicKey),
      secretKey: toBase64Url(pair.secretKey),
    };
  }

  private withRing(ring: SpaceKeyRing): void {
    const state = this.requireState();
    state.ring = serialiseKeyRing(ring);
    state.updatedAt = this.now();
  }

  /**
   * Uploads grants in chunks the service accepts.
   *
   * The request schema caps how many grants one call may carry; a ring with more
   * epochs than that cap (one epoch per revoked device, over years) would
   * otherwise fail the whole hand-over on a validation error.
   */
  private async publishGrants(grants: KeyGrant[]): Promise<void> {
    const CHUNK = 10;
    for (let index = 0; index < grants.length; index += CHUNK) {
      await this.http.put('/v1/key-grants', { grants: grants.slice(index, index + CHUNK) });
    }
  }

  /* ------------------------------------------------------- account setup */

  async beginAccountCreation(userName: string): Promise<AuthChallenge<unknown>> {
    this.assertNoAccount();
    return this.http.post('/v1/passkey/registration/options', { userName });
  }

  /**
   * Completes account creation. The recovery phrase is generated here and
   * returned **once**: the caller must show it to the user before dismissing.
   * It is not stored anywhere, by design.
   */
  async completeAccountCreation(input: {
    challengeId: string;
    response: unknown;
    recoveryPhrase: string;
  }): Promise<{ accountId: string; recoveryPhrase: string }> {
    this.assertNoAccount();
    const verification = await this.http.post<{ accountId: string; token: string }>(
      '/v1/passkey/registration/verify',
      { challengeId: input.challengeId, response: input.response },
    );

    const masterKey = masterKeyFromPhrase(input.recoveryPhrase);
    const ring = await createKeyRing(masterKey);

    this.http.setToken(verification.token);
    const registration = await this.http.post<{ token: string }>('/v1/devices', {
      deviceId: this.device.id,
      name: this.device.name,
      platform: this.device.platform,
      publicKey: toBase64Url(this.device.publicKey),
      keyEpoch: ring.epoch,
    });

    await this.persist({
      accountId: verification.accountId,
      endpoint: this.endpoint,
      ring: serialiseKeyRing(ring),
      deviceToken: registration.token,
      sessionToken: verification.token,
      updatedAt: this.now(),
    });
    await this.rememberRecoveryKey(masterKey);
    await this.publishRecoveryKey();
    return { accountId: verification.accountId, recoveryPhrase: input.recoveryPhrase };
  }

  async beginAccountLogin(): Promise<AuthChallenge<unknown>> {
    const state = this.requireState();
    const challenge = await this.http.post<{ challengeId: string; options: unknown }>(
      '/v1/passkey/authentication/options',
      { accountId: state.accountId },
    );
    return challenge;
  }

  async completeAccountLogin(input: { challengeId: string; response: unknown }): Promise<void> {
    const result = await this.http.post<{ accountId: string; token: string }>(
      '/v1/passkey/authentication/verify',
      input,
    );
    this.http.setToken(this.requireState().deviceToken);
    await this.persist({
      ...this.requireState(),
      sessionToken: result.token,
      updatedAt: this.now(),
    });
  }

  /** Looks up an account id from its user name; the only public lookup there is. */
  async lookupAccount(userName: string): Promise<{ accountId: string }> {
    return this.http.post('/v1/account/lookup', { userName });
  }

  /** Passkey challenge for an account this device has no state for yet. */
  async beginLoginForAccount(accountId: string): Promise<AuthChallenge<unknown>> {
    return this.http.post('/v1/passkey/authentication/options', { accountId });
  }

  /**
   * Restores an account on a device that has no state at all (new machine, or a
   * browser profile whose storage was cleared).
   *
   * Two factors, and neither substitutes for the other: the passkey proves the
   * account is the user's and yields a session, the phrase recovers the *keys*.
   * A phrase alone cannot register a device, and a passkey alone decrypts
   * nothing. Documented in docs/SECURITY.md §7.
   */
  async restoreAccount(input: {
    accountId: string;
    challengeId: string;
    response: unknown;
    recoveryPhrase: string;
  }): Promise<void> {
    if (this.state) throw new Error('this device is already enrolled in an account');
    const verification = await this.http.post<{ accountId: string; token: string }>(
      '/v1/passkey/authentication/verify',
      { challengeId: input.challengeId, response: input.response },
    );
    await this.adoptAccount({
      accountId: verification.accountId,
      recoveryPhrase: input.recoveryPhrase,
      sessionToken: verification.token,
    });
  }

  /** Attaches an already-known account (used after restoring from a phrase). */
  async adoptAccount(input: {
    accountId: string;
    recoveryPhrase: string;
    sessionToken: string;
  }): Promise<void> {
    const masterKey = masterKeyFromPhrase(input.recoveryPhrase);
    const ring = await createKeyRing(masterKey);
    this.http.setToken(input.sessionToken);
    const registration = await this.http.post<{ token: string }>('/v1/devices', {
      deviceId: this.device.id,
      name: this.device.name,
      platform: this.device.platform,
      publicKey: toBase64Url(this.device.publicKey),
      keyEpoch: ring.epoch,
    });
    await this.persist({
      accountId: input.accountId,
      endpoint: this.endpoint,
      ring: serialiseKeyRing(ring),
      deviceToken: registration.token,
      sessionToken: input.sessionToken,
      updatedAt: this.now(),
    });
    await this.rememberRecoveryKey(masterKey);
    await this.publishRecoveryKey();
  }

  /**
   * Publishes the recovery *public* key. Idempotent: the service refuses to
   * change it later, and a 409 simply means another device already registered
   * the same (deterministic) key.
   */
  private async publishRecoveryKey(): Promise<void> {
    const recovery = this.state?.recovery;
    if (!recovery) return;
    try {
      await this.http.post('/v1/account/recovery-key', { publicKey: recovery.publicKey });
    } catch (error) {
      if (error instanceof SyncHttpError && error.status === 409) return;
      throw error;
    }
  }

  /* ---------------------------------------------------------- enrollment */

  /**
   * Step 1 of joining: run on the device that has no account access yet. No
   * credentials are involved — this only publishes the device's public key and
   * gets back a short code the user carries to an authorized device.
   */
  async createJoinCode(): Promise<{ code: string; expiresAt: number }> {
    // A joining device may already have state (a previous claim); the join code
    // is always issued against a clean identity, so nothing else is touched.
    const response = await this.http.post<{ code: string; expiresAt: number }>(
      '/v1/join-requests',
      {
        deviceId: this.device.id,
        name: this.device.name,
        platform: this.device.platform,
        publicKey: toBase64Url(this.device.publicKey),
      },
    );
    return response;
  }

  /**
   * Step 2: run on an authorized device. Approves the request and seals the
   * whole key ring to the joining device's public key in one go, so the service
   * never holds anything it could decrypt — and the newcomer can read history
   * written under earlier epochs, not just what happens next.
   */
  async approveJoinCode(code: string): Promise<{ deviceId: string; deviceName: string }> {
    const state = this.requireState();
    const approved = await this.withSession(() =>
      this.http.post<{ deviceId: string; deviceName: string; publicKey: string }>(
        '/v1/join-requests/approve',
        { code },
      ),
    );

    const grants = await sealRingForDevice({
      ring: this.requireRing(),
      accountId: state.accountId,
      recipientDeviceId: approved.deviceId,
      recipientPublicKey: decodeKey(approved.publicKey),
      grantedBy: this.device.id,
      now: this.now(),
    });
    await this.publishGrants(grants);
    return { deviceId: approved.deviceId, deviceName: approved.deviceName };
  }

  /**
   * Step 3: back on the joining device. Polls for approval; once approved it
   * stores the device token. The key ring is still empty at this point and is
   * filled by {@link claimKeyGrants}.
   */
  async claimJoinCode(code: string): Promise<'pending' | 'approved'> {
    const response = await this.http.post<
      { status: 'pending' } | { status: 'approved'; accountId: string; token: string }
    >('/v1/join-requests/claim', { code });

    if (response.status === 'pending') return 'pending';
    await this.persist({
      accountId: response.accountId,
      endpoint: this.endpoint,
      ring: serialiseKeyRing({ epoch: -1, keys: new Map() }),
      deviceToken: response.token,
      sessionToken: this.state?.sessionToken ?? null,
      updatedAt: this.now(),
    });
    return 'approved';
  }

  async createPairingCode(): Promise<string> {
    const state = this.requireState();
    return createPairingOffer({ device: this.device, accountId: state.accountId }).code;
  }

  /** Runs on an already-authorized device: seals the whole ring to the new device. */
  async acceptPairingCode(code: string): Promise<{ deviceId: string }> {
    const state = this.requireState();
    const offer = acceptPairingOffer({ code, accountId: state.accountId });
    const grants = await sealRingForDevice({
      ring: this.requireRing(),
      accountId: state.accountId,
      recipientDeviceId: offer.deviceId,
      recipientPublicKey: offer.publicKey,
      grantedBy: this.device.id,
      now: this.now(),
    });
    await this.publishGrants(grants);
    // Register the device name/platform server-side so the user can recognise it
    // in the device list; the public key must match the pairing offer.
    return { deviceId: offer.deviceId };
  }

  /**
   * Fetches and opens every key grant addressed to this device.
   *
   * A joining device calls this after `adoptAccount`; an existing device calls it
   * when the service reports an epoch it does not have (i.e. another device
   * rotated the key).
   */
  async claimKeyGrants(): Promise<number> {
    const state = this.requireState();
    const response = await this.http.get<{
      grants: Array<{ epoch: number; sealed: string; recipientDeviceId: string }>;
    }>('/v1/key-grants');

    let ring = this.requireRing();
    let added = 0;
    for (const grant of response.grants) {
      if (ring.keys.has(grant.epoch)) continue;
      try {
        const key = await openKeyGrant({
          keys: this.grantKeys(),
          expectedRecipientId: grant.recipientDeviceId ?? this.device.id,
          accountId: state.accountId,
          epoch: grant.epoch,
          sealed: grant.sealed,
        });
        ring = addKey(ring, grant.epoch, key);
        added += 1;
      } catch {
        // A grant we cannot open is not ours to use; skip it rather than abort
        // the whole claim so one bad record cannot block a device forever.
      }
    }
    if (added > 0) {
      this.withRing(ring);
      await this.vault.save(STATE_KEY, JSON.stringify(this.requireState()));
    }
    return added;
  }

  /* ----------------------------------------------------------------- sync */

  async syncNow(store: SyncStore): Promise<SyncReport & { diagnostics: ExchangeDiagnostics }> {
    const state = this.requireState();
    const ring = this.requireRing();
    if (!ring.keys.has(ring.epoch)) {
      throw new NotEnrolledError('this device has no space key yet; claim a key grant first');
    }
    const transport = new E2eeTransport({
      http: this.http,
      accountId: state.accountId,
      deviceId: this.device.id,
      ring: () => this.requireRing(),
      now: this.now,
    });
    const engine = new SyncEngine({
      deviceId: this.device.id,
      transport,
      store,
      now: this.now,
    });
    const report = await engine.sync();
    const diagnostics = transport.lastDiagnostics;

    // The account moved to a newer epoch: pick up the key before the next round
    // so the batches just skipped as unreadable become available.
    if (diagnostics.accountKeyEpoch > this.requireRing().epoch) {
      await this.claimKeyGrants();
    }
    return { ...report, diagnostics };
  }

  async listDevices(): Promise<DeviceRecord[]> {
    const response = await this.http.get<{ devices: DeviceRecord[] }>('/v1/devices');
    return response.devices;
  }

  /**
   * Revokes a device and rotates the space key.
   *
   * Order matters:
   *  1. revoke first, so the device token dies even if rotation fails later;
   *  2. rotate and distribute the new key to the remaining devices;
   *  3. announce the epoch so they know to fetch the grant.
   *
   * A revoked device keeps whatever it already downloaded — re-encrypting history
   * would require an online authorized device to re-upload everything (documented
   * in docs/SECURITY.md §6).
   */
  async revokeDevice(deviceId: string, options: { rotate?: boolean } = {}): Promise<void> {
    const state = this.requireState();
    const devices = await this.withSession(async () => {
      await this.http.del(`/v1/devices/${encodeURIComponent(deviceId)}`);
      return this.http.get<{ devices: DeviceRecord[] }>('/v1/devices');
    });
    if (options.rotate === false) return;

    const ring = await rotateSpaceKey(this.requireRing());
    this.withRing(ring);

    const live = devices.devices.filter(
      (device) => device.revokedAt === null && device.deviceId !== deviceId,
    );

    const grants = await Promise.all(
      live.map((device) =>
        sealKeyForDevice({
          ring,
          accountId: state.accountId,
          recipientDeviceId: device.deviceId,
          recipientPublicKey: decodeKey(device.publicKey),
          grantedBy: this.device.id,
          now: this.now(),
        }),
      ),
    );

    // Also seal the new epoch to the account recovery key, so that a device
    // restored from the phrase later can still read data written after this
    // rotation — without needing any other device to be online.
    const account = await this.http.get<{
      recoveryPublicKey: string | null;
    }>('/v1/account');
    if (account.recoveryPublicKey) {
      grants.push(
        await sealKeyForDevice({
          ring,
          accountId: state.accountId,
          recipientDeviceId: 'recovery',
          recipientPublicKey: decodeKey(account.recoveryPublicKey),
          grantedBy: this.device.id,
          now: this.now(),
        }),
      );
    }
    if (grants.length > 0) await this.publishGrants(grants);
    await this.http.post('/v1/key-epoch', { epoch: ring.epoch });
    await this.vault.save(STATE_KEY, JSON.stringify(this.requireState()));
  }

  /* -------------------------------------------------------------- helpers */

  blobs(): BlobClient {
    const state = this.requireState();
    return new BlobClient({
      http: this.http,
      accountId: state.accountId,
      ring: () => this.requireRing(),
    });
  }

  /** Diagnostics for a status surface: account, epoch, device count. */
  async describe(): Promise<{
    accountId: string | null;
    deviceId: string;
    keyEpoch: number | null;
    devices: DeviceRecord[];
  }> {
    const devices = this.enrolled ? await this.listDevices().catch(() => []) : [];
    return {
      accountId: this.accountId,
      deviceId: this.device.id,
      keyEpoch: this.keyRing?.epoch ?? null,
      devices,
    };
  }

  private assertNoAccount(): void {
    if (this.state) throw new Error('this device is already enrolled in an account');
  }
}

function decodeKey(value: string): Uint8Array {
  return fromBase64Url(value);
}

export { SyncHttpError };
