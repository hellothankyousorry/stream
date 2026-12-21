/**
 * The web app's single connection to the sync service.
 *
 * This file is glue, not logic: the protocol lives in `@stream/sync`, the
 * crypto in `@stream/crypto` and `@stream/identity`, the relay in
 * `apps/sync-server`. What belongs here is the browser-specific parts —
 * where the service address comes from, which vault is used, how a failure is
 * turned into something a person can act on, and one observable state object the
 * interface can render.
 *
 * Two rules it keeps:
 *
 *  - **A sync failure never touches local data.** `syncNow` is wrapped; if the
 *    network is gone the store keeps whatever the user wrote and the error is
 *    reported with a next step.
 *  - **No secret is ever put in this state object.** The recovery phrase is
 *    returned to the caller once and never stored; the key ring stays inside the
 *    client and its vault.
 */
import { createRecoveryPhrase, isValidPhrase, normalisePhrase } from '@stream/crypto';
import type { DeviceRecord } from '@stream/core';
import type { SqlStore } from '@stream/db';
import { createBrowserPasskeyCeremony, passkeysAvailable } from '@stream/identity/browser';
import { NotificationStream, type NotificationStreamState } from '@stream/sync';
import { SyncClient, SyncHttpError } from '@stream/sync/service';
import { resolvePlatform } from '../platform';
import type { SyncMessage } from '../i18n/sync-ui.js';

const ENDPOINT_KEY = 'stream.sync.endpoint';
const LEGACY_DEVICE_KEY = 'stream.deviceId';
const DEFAULT_ENDPOINT = 'http://127.0.0.1:8787';

export interface SyncFailure {
  /** Short, non-technical headline. */
  title: SyncMessage;
  /** What actually happened, including the address or epoch when relevant. */
  detail: SyncMessage | string;
  /** The one thing the user can do next, if there is one. */
  action: SyncMessage | null;
  /** Machine-readable hint so the view can offer the right button. */
  kind: 'network' | 'auth' | 'revoked' | 'conflict' | 'keys' | 'account' | 'unknown';
}

export interface LastSync {
  at: number;
  pushed: number;
  applied: number;
  ignored: number;
  batchesSent: number;
  batchesReceived: number;
  unreadableEpochs: number[];
  rejections: Array<{ id: string; reason: string }>;
}

export interface SyncState {
  ready: boolean;
  endpoint: string;
  passkeys: boolean;
  reachable: boolean | null;
  enrolled: boolean;
  accountId: string | null;
  deviceId: string;
  deviceName: string;
  keyEpoch: number | null;
  devices: DeviceRecord[];
  lastSync: LastSync | null;
  /** Set while an operation is running, so buttons can disable themselves. */
  busy: 'connecting' | 'creating' | 'signing-in' | 'syncing' | 'joining' | 'revoking' | null;
  error: SyncFailure | null;
  /** Non-error notice, e.g. "已拿到 2 个新密钥". */
  notice: SyncMessage | null;
  /**
   * The notification channel, not the data channel.
   *
   * `open` means the relay will tell us when another device writes; the sync
   * itself still runs over the ordinary request path, so `closed` degrades to
   * polling rather than breaking anything.
   */
  stream: NotificationStreamState;
}

const INITIAL: SyncState = {
  ready: false,
  endpoint: DEFAULT_ENDPOINT,
  passkeys: false,
  reachable: null,
  enrolled: false,
  accountId: null,
  deviceId: '',
  deviceName: '',
  keyEpoch: null,
  devices: [],
  lastSync: null,
  stream: 'idle',
  busy: null,
  error: null,
  notice: null,
};

function endpointFromStorage(): string {
  try {
    const stored = localStorage.getItem(ENDPOINT_KEY);
    return stored && stored.trim() !== '' ? stored.trim().replace(/\/+$/, '') : DEFAULT_ENDPOINT;
  } catch {
    return DEFAULT_ENDPOINT;
  }
}

function deviceLabel(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : '浏览器';
  const platform = /Windows/.test(ua)
    ? 'Windows'
    : /Mac OS X/.test(ua)
      ? 'macOS'
      : /Android/.test(ua)
        ? 'Android'
        : /iPhone|iPad/.test(ua)
          ? 'iOS'
          : '网页';
  return `${browser} · ${platform}`;
}

/**
 * Turns an exception into something worth showing a person.
 *
 * The rule from the product brief: the message must say what happened *and* what
 * to do. `SyncHttpError.status === 0` is the transport reporting that it never
 * reached the service, which is the most common failure in local-first use and
 * the one that most deserves a real sentence.
 */
export class SyncUiError extends Error {
  constructor(readonly messageKey: SyncMessage['key']) {
    super(messageKey);
  }
}

export function describeError(error: unknown, endpoint: string): SyncFailure {
  if (error instanceof SyncHttpError) {
    if (error.status === 0) {
      return {
        title: { key: 'networkTitle' },
        detail: { key: 'networkDetail', values: { endpoint } },
        action: { key: 'networkAction' },
        kind: 'network',
      };
    }
    if (error.status === 401) {
      return {
        title: { key: 'authTitle' },
        detail: { key: 'authDetail' },
        action: { key: 'authAction' },
        kind: 'auth',
      };
    }
    if (error.status === 403) {
      return {
        title: { key: 'revokedTitle' },
        detail: { key: 'revokedDetail' },
        action: { key: 'revokedAction' },
        kind: 'revoked',
      };
    }
    if (error.status === 409) {
      return {
        title: { key: 'conflictTitle' },
        detail: error.message,
        action: { key: 'conflictAction' },
        kind: 'conflict',
      };
    }
    return {
      title: { key: 'serviceRejected' },
      detail: `${error.code} · ${error.message}`,
      action: { key: 'serviceAction' },
      kind: 'unknown',
    };
  }
  if (error instanceof SyncUiError) {
    return {
      title: { key: 'unknownTitle' },
      detail: { key: error.messageKey },
      action: null,
      kind: 'unknown',
    };
  }
  if (error instanceof Error) {
    if (/no space key|key grant/i.test(error.message)) {
      return {
        title: { key: 'keysTitle' },
        detail: { key: 'keysDetail' },
        action: { key: 'keysAction' },
        kind: 'keys',
      };
    }
    if (/no account/i.test(error.message)) {
      return {
        title: { key: 'accountTitle' },
        detail: { key: 'accountDetail' },
        action: null,
        kind: 'account',
      };
    }
    return { title: { key: 'unknownTitle' }, detail: error.message, action: null, kind: 'unknown' };
  }
  return { title: { key: 'unknownTitle' }, detail: String(error), action: null, kind: 'unknown' };
}

export class SyncController {
  private client: SyncClient | null = null;
  private state: SyncState = { ...INITIAL };
  private readonly listeners = new Set<() => void>();
  private initPromise: Promise<void> | null = null;
  private afterSync: ((store: SqlStore) => Promise<void>) | null = null;
  private pendingWork = false;
  private lastAttempt = 0;
  /** The notification channel; null when not enrolled or stopped. */
  private stream: NotificationStream | null = null;
  private streamWired = false;
  /** Coalesces a burst of notifications into one sync. */
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  /** The store the loop is syncing; push-triggered syncs reuse it. */
  private store: SqlStore | null = null;

  /* ------------------------------------------------------------ store glue */

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): SyncState => this.state;

  private patch(next: Partial<SyncState>): void {
    const wasEnrolled = this.state.enrolled;
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
    // One hook for all three ways of becoming enrolled (create, restore, join),
    // instead of remembering to add it to each. Deferred because `ensureStream`
    // patches the stream state, and patching from inside a patch is how
    // re-entrant notification bugs start.
    if (!wasEnrolled && this.state.enrolled) {
      queueMicrotask(() => this.ensureStream());
    }
  }

  /** Registered by the provider so a sync can persist its merged result. */
  setAfterSync(fn: (store: SqlStore) => Promise<void>): void {
    this.afterSync = fn;
  }

  /** Called after a local write, so the auto-sync loop knows there is work. */
  markDirty(): void {
    this.pendingWork = true;
  }

  get endpoint(): string {
    return this.state.endpoint;
  }

  async init(): Promise<void> {
    this.initPromise ??= this.bootstrap();
    return this.initPromise;
  }

  private async bootstrap(): Promise<void> {
    const endpoint = endpointFromStorage();
    this.patch({
      endpoint,
      passkeys: passkeysAvailable(),
      ready: true,
    });
    try {
      const platform = await resolvePlatform();
      const client = await SyncClient.create({
        endpoint,
        // The vault is the platform's, not the browser's: a desktop build keeps
        // device keys in the OS key store and never falls back to the wrapped
        // browser store, so "which vault" is decided in one place.
        vault: await platform.createVault(),
        deviceName: deviceLabel(),
        platform: platform.kind === 'desktop' ? 'desktop' : 'web',
        // The local store already authors ops under this id (it predates sync).
        // Adopting it keeps existing notes pushable instead of orphaning them.
        deviceId: localStorage.getItem(LEGACY_DEVICE_KEY) ?? undefined,
      });
      this.client = client;
      this.patch({
        deviceId: client.device.id,
        deviceName: client.device.name,
        enrolled: client.enrolled,
        accountId: client.accountId,
        keyEpoch: client.keyRing?.epoch ?? null,
        reachable: client.enrolled ? null : null,
      });
      if (client.enrolled) {
        await this.refreshDevices();
        this.ensureStream();
      }
    } catch (error) {
      this.patch({ error: describeError(error, endpoint) });
    }
    void this.probe();
  }

  /** The device id the local database must be opened with. */
  get deviceId(): string {
    return this.client?.device.id ?? '';
  }

  getDeviceId(): Promise<string> {
    return this.init().then(() => this.deviceId);
  }

  /* --------------------------------------------------------------- address */

  async setEndpoint(value: string): Promise<void> {
    const endpoint = value.trim().replace(/\/+$/, '');
    if (endpoint === '') return;
    try {
      localStorage.setItem(ENDPOINT_KEY, endpoint);
    } catch {
      // Private mode with storage disabled: the address still applies this session.
    }
    this.client = null;
    this.initPromise = null;
    this.patch({ ...INITIAL, endpoint, ready: false, passkeys: passkeysAvailable() });
    await this.init();
  }

  async probe(): Promise<boolean> {
    const reached = await this.ping(this.state.endpoint);
    this.patch({ reachable: reached });
    return reached;
  }

  private async ping(endpoint: string): Promise<boolean> {
    try {
      const response = await fetch(`${endpoint}/v1/health`, {
        signal: AbortSignal.timeout(4000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /* ---------------------------------------------------------------- account */

  /**
   * Creates the account.
   *
   * Order is passkey first, then phrase, then commit: the phrase derives the
   * space-key ring, so it must exist before the account is finalised, but the
   * user should confirm they saved it before anything is created. A challenge
   * lives long enough for that pause; abandoning here leaves no account behind.
   */
  async createAccount(input: {
    userName: string;
    challengeId: string;
    response: unknown;
    recoveryPhrase: string;
  }): Promise<void> {
    const client = this.requireClient();
    this.patch({ busy: 'creating', error: null, notice: null });
    try {
      await client.completeAccountCreation({
        challengeId: input.challengeId,
        response: input.response,
        recoveryPhrase: input.recoveryPhrase,
      });
      this.patch({
        enrolled: true,
        accountId: client.accountId,
        keyEpoch: client.keyRing?.epoch ?? null,
        busy: null,
        notice: { key: 'accountCreated' },
      });
      await this.refreshDevices();
    } catch (error) {
      this.patch({ busy: null, error: describeError(error, this.state.endpoint) });
      throw error;
    }
  }

  /** Starts the passkey ceremony for a new account and returns the challenge. */
  async beginCreateAccount(userName: string): Promise<{ challengeId: string; response: unknown }> {
    const client = this.requireClient();
    const ceremony = createBrowserPasskeyCeremony();
    const challenge = await client.beginAccountCreation(userName.trim());
    // The options are the server's WebAuthn JSON; the browser adapter is the
    // only layer that knows the ceremony's concrete types.
    const response = await ceremony.register(challenge.options as never);
    return { challengeId: challenge.challengeId, response };
  }

  async signIn(): Promise<void> {
    const client = this.requireClient();
    const ceremony = createBrowserPasskeyCeremony();
    this.patch({ busy: 'signing-in', error: null, notice: null });
    try {
      const challenge = await client.beginAccountLogin();
      const response = await ceremony.authenticate(challenge.options as never);
      await client.completeAccountLogin({ challengeId: challenge.challengeId, response });
      this.patch({ busy: null, notice: { key: 'identityConfirmed' } });
      await this.refreshDevices();
    } catch (error) {
      this.patch({ busy: null, error: describeError(error, this.state.endpoint) });
      throw error;
    }
  }

  /**
   * Restores an account from its phrase on a device that has no state.
   *
   * Two independent factors, and the UI says so plainly: the passkey proves the
   * account is yours, the phrase recovers the *keys*. One without the other is
   * not enough — a phrase alone cannot register a device, and a passkey alone
   * cannot decrypt anything.
   */
  async restoreWithPhrase(input: { userName: string; recoveryPhrase: string }): Promise<void> {
    const client = this.requireClient();
    if (!isValidPhrase(input.recoveryPhrase)) {
      throw new SyncUiError('invalidPhrase');
    }
    this.patch({ busy: 'creating', error: null, notice: null });
    try {
      const lookup = await client.lookupAccount(input.userName.trim());
      const challenge = await client.beginLoginForAccount(lookup.accountId);
      const ceremony = createBrowserPasskeyCeremony();
      const response = await ceremony.authenticate(challenge.options as never);
      await client.restoreAccount({
        accountId: lookup.accountId,
        challengeId: challenge.challengeId,
        response,
        recoveryPhrase: normalisePhrase(input.recoveryPhrase),
      });
      this.patch({
        enrolled: true,
        accountId: client.accountId,
        keyEpoch: client.keyRing?.epoch ?? null,
        busy: null,
        notice: { key: 'accountRestoring' },
      });
      const added = await client.claimKeyGrants();
      this.patch({
        keyEpoch: client.keyRing?.epoch ?? null,
        notice:
          added > 0
            ? { key: 'accountRestoredKeys', values: { count: added } }
            : { key: 'accountRestored' },
      });
      await this.refreshDevices();
    } catch (error) {
      this.patch({ busy: null, error: describeError(error, this.state.endpoint) });
      throw error;
    }
  }

  async createPhrase(): Promise<{ mnemonic: string; words: string[] }> {
    const { mnemonic } = await createRecoveryPhrase();
    return { mnemonic, words: mnemonic.split(' ') };
  }

  /* ------------------------------------------------------------- enrollment */

  /** On the joining device: publishes its public key and gets a short code. */
  async createJoinCode(): Promise<{ code: string; expiresAt: number }> {
    const client = this.requireClient();
    this.patch({ error: null, notice: null });
    try {
      return await client.createJoinCode();
    } catch (error) {
      this.patch({ error: describeError(error, this.state.endpoint) });
      throw error;
    }
  }

  /** Polls until an authorized device approves, then claims the key ring. */
  async waitForApproval(code: string): Promise<void> {
    const client = this.requireClient();
    this.patch({ busy: 'joining' });
    try {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const status = await client.claimJoinCode(code);
        if (status === 'approved') {
          const added = await client.claimKeyGrants();
          this.patch({
            busy: null,
            enrolled: true,
            accountId: client.accountId,
            keyEpoch: client.keyRing?.epoch ?? null,
            notice:
              added > 0 ? { key: 'joinedKeys', values: { count: added } } : { key: 'joinedNoKeys' },
          });
          await this.refreshDevices();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      this.patch({
        busy: null,
        error: describeError(new SyncUiError('approvalTimeout'), this.state.endpoint),
      });
    } catch (error) {
      this.patch({ busy: null, error: describeError(error, this.state.endpoint) });
      throw error;
    }
  }

  /** On an authorized device: approves a code and seals the whole key ring. */
  async approveJoinCode(code: string): Promise<{ deviceName: string }> {
    const client = this.requireClient();
    this.patch({ error: null, notice: null });
    try {
      const approved = await client.approveJoinCode(code);
      this.patch({ notice: { key: 'approved', values: { device: approved.deviceName } } });
      await this.refreshDevices();
      return { deviceName: approved.deviceName };
    } catch (error) {
      this.patch({ error: describeError(error, this.state.endpoint) });
      throw error;
    }
  }

  /* ----------------------------------------------------------------- devices */

  async refreshDevices(): Promise<void> {
    const client = this.client;
    if (!client?.enrolled) return;
    try {
      const devices = await client.listDevices();
      this.patch({
        devices,
        keyEpoch: client.keyRing?.epoch ?? null,
        accountId: client.accountId,
      });
    } catch (error) {
      this.patch({ error: describeError(error, this.state.endpoint) });
    }
  }

  async revokeDevice(deviceId: string): Promise<void> {
    const client = this.requireClient();
    this.patch({ busy: 'revoking', error: null, notice: null });
    try {
      await client.revokeDevice(deviceId);
      this.patch({
        busy: null,
        keyEpoch: client.keyRing?.epoch ?? null,
        notice: { key: 'revokedNotice' },
      });
      await this.refreshDevices();
    } catch (error) {
      this.patch({ busy: null, error: describeError(error, this.state.endpoint) });
      throw error;
    }
  }

  /* -------------------------------------------------------------------- sync */

  async syncNow(store: SqlStore): Promise<void> {
    const client = this.client;
    if (!client?.enrolled) {
      this.patch({ error: describeError(new Error('no account'), this.state.endpoint) });
      return;
    }
    if (this.state.busy === 'syncing') return;
    this.patch({ busy: 'syncing', error: null });
    this.lastAttempt = Date.now();
    try {
      const report = await client.syncNow(store);
      await this.afterSync?.(store);
      this.pendingWork = false;
      // A device that joined while this page was open would otherwise stay
      // invisible: the roster only changes when someone else acts, and there is
      // no push channel. One extra GET per sync is the cheapest honest fix.
      await this.refreshDevices();
      this.patch({
        busy: null,
        reachable: true,
        keyEpoch: client.keyRing?.epoch ?? null,
        lastSync: {
          at: report.at,
          pushed: report.pushed,
          applied: report.applied,
          ignored: report.ignored,
          batchesSent: report.diagnostics.batchesSent,
          batchesReceived: report.diagnostics.batchesReceived,
          unreadableEpochs: report.diagnostics.unreadableEpochs,
          rejections: report.diagnostics.rejections,
        },
        notice:
          report.applied > 0
            ? { key: 'received', values: { count: report.applied } }
            : this.state.notice,
      });
    } catch (error) {
      this.patch({ busy: null, error: describeError(error, this.state.endpoint) });
    }
  }

  /** Fetches key grants after a rotation, then retries the sync. */
  async fetchKeys(store: SqlStore): Promise<void> {
    const client = this.requireClient();
    this.patch({ busy: 'syncing', error: null });
    try {
      const added = await client.claimKeyGrants();
      this.patch({
        busy: null,
        keyEpoch: client.keyRing?.epoch ?? null,
        notice: added > 0 ? { key: 'retrieved', values: { count: added } } : { key: 'noEnvelopes' },
      });
      if (added > 0) await this.syncNow(store);
    } catch (error) {
      this.patch({ busy: null, error: describeError(error, this.state.endpoint) });
    }
  }

  /**
   * Background loop tick, driven by the provider's interval.
   *
   * Deliberately time-based rather than reactive: a sync applies remote ops and
   * bumps the revision, so "sync whenever the store changes" would feed itself.
   */
  async tick(store: SqlStore, options: { idleMs: number; maxAgeMs: number }): Promise<void> {
    this.store = store;
    if (!this.client?.enrolled) return;
    if (this.state.busy !== null) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const since = Date.now() - this.lastAttempt;
    if (!this.pendingWork && since < options.maxAgeMs) return;
    if (this.pendingWork && since < options.idleMs) return;
    await this.syncNow(store);
  }

  /* ------------------------------------------------------- notifications */

  /**
   * Opens (or reopens) the notification stream.
   *
   * Deliberately additive: the five-second tick keeps running and is the only
   * thing that guarantees progress. If this stream never connects — blocked
   * proxy, offline, a relay that predates the endpoint — the app behaves exactly
   * as it did before.
   */
  ensureStream(): void {
    if (typeof window === 'undefined') return;
    if (!this.streamWired) {
      this.streamWired = true;
      // Coming back from offline or from a hidden tab is exactly when the stream
      // is most likely to be stale, and when the user is most likely to notice.
      window.addEventListener('online', () => {
        this.restartStream();
        void this.syncIfIdle();
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        this.restartStream();
        void this.syncIfIdle();
      });
    }
    this.restartStream();
  }

  stopStream(): void {
    this.stream?.stop();
    this.stream = null;
    this.patch({ stream: 'closed' });
  }

  private restartStream(): void {
    this.stream?.stop();
    this.stream = null;
    const target = this.client?.notificationTarget();
    if (!target) {
      this.patch({ stream: 'idle' });
      return;
    }
    const stream = new NotificationStream({
      url: target.url,
      token: target.token,
      onNotify: () => this.onPush(),
      onState: (state) => this.patch({ stream: state }),
    });
    this.stream = stream;
    stream.start();
  }

  /**
   * A notification means "look again", nothing more.
   *
   * Bursts are coalesced: several devices writing at once should cost one
   * exchange here, not one per frame.
   */
  private onPush(): void {
    if (this.pushTimer) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      void this.syncIfIdle();
    }, 250);
  }

  private async syncIfIdle(): Promise<void> {
    const store = this.store;
    if (!store) return;
    if (this.state.busy !== null) return;
    await this.syncNow(store);
  }

  private requireClient(): SyncClient {
    if (!this.client) throw new SyncUiError('notReady');
    return this.client;
  }
}

let controller: SyncController | null = null;

export function getSyncController(): SyncController {
  controller ??= new SyncController();
  return controller;
}
