/**
 * The HTTP surface of the sync service.
 *
 * Design constraints that shaped it:
 *
 *  - **The service is a relay.** It never parses an op, never sees a field name
 *    or a note body. Everything content-bearing is an opaque ciphertext string,
 *    validated only for shape and size.
 *  - **Two kinds of caller.** An account session (proved with a passkey) may
 *    register devices and revoke them; a device token may only move that
 *    device's own ciphertext.
 *  - **Idempotent by construction.** Batch ids and sequence watermarks make
 *    retries free, which is required because mobile networks drop responses.
 */
import type {
  AccountRecord,
  DeviceRecord,
  EncryptedBatch,
  EncryptedBlob,
  ExchangeResponse,
  HandshakeResponse,
  KeyGrantRecord,
} from '@stream/core';
import { randomBytes } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { PasskeyError, type AuthService } from './auth.js';
import { hashToken, issueToken, type DeviceRow, type ServiceDb } from './db.js';
import { NotificationHub, type NotificationSubscriber } from './notifications.js';

const MAX_BATCH_BYTES = 4 * 1024 * 1024;
const MAX_BATCHES_PER_EXCHANGE = 200;
const MAX_BLOB_BYTES = 32 * 1024 * 1024;
const MAX_GRANTS_PER_REQUEST = 20;
const JOIN_REQUEST_TTL_MS = 10 * 60 * 1000;
/**
 * Keeps idle SSE connections alive through proxies.
 *
 * Chosen well under the usual 60s idle timeout; the cost is one tiny frame per
 * device per 25 seconds.
 */
const STREAM_HEARTBEAT_MS = 25_000;

/**
 * Join codes are bearer capabilities, so they are short lived (10 minutes),
 * single use, low entropy-risk (31^8 ≈ 8.5e11 with an unambiguous alphabet) and
 * stored only as a hash. Brute force is further limited by the fact that a code
 * must be approved by a human on another device.
 */
const JOIN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateJoinCode(): string {
  const bytes = randomBytes(8);
  let code = '';
  for (const byte of bytes) code += JOIN_ALPHABET[byte % JOIN_ALPHABET.length];
  return code;
}

function formatJoinCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function normaliseJoinCode(code: string): string {
  return code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

const clocksSchema = z.record(z.string(), z.number().int().nonnegative());

const batchSchema = z.object({
  id: z.string().min(8).max(128),
  seqFrom: z.number().int().positive(),
  seqTo: z.number().int().positive(),
  epoch: z.number().int().nonnegative(),
  nonce: z.string().min(16).max(64),
  ciphertext: z.string().min(16).max(MAX_BATCH_BYTES),
});

const registrationSchema = z.object({
  deviceId: z.string().min(8).max(128),
  name: z.string().min(1).max(80),
  platform: z.enum(['web', 'desktop', 'mobile']),
  publicKey: z.string().min(40).max(64),
  keyEpoch: z.number().int().nonnegative(),
});

const grantSchema = z.object({
  recipientDeviceId: z.string().min(8).max(128),
  epoch: z.number().int().nonnegative(),
  grantedBy: z.string().min(8).max(128),
  sealed: z.string().min(32).max(65536),
});

export interface ServiceContext {
  accountId: string;
  /** Present when the caller authenticated as a device rather than a session. */
  device: DeviceRow | null;
}

export interface AppOptions {
  db: ServiceDb;
  auth: AuthService;
  /**
   * Browser origins allowed to call the service.
   *
   * The web client runs on a different port (or host) than the relay, so the
   * browser needs CORS. Only these origins are echoed back; anything else gets a
   * response the browser will refuse to hand to script. Empty means "no browser
   * access", which is the right default for a service used by tests only.
   */
  allowedOrigins?: string[];
  /**
   * The subscriber table for the notification stream.
   *
   * Passed in rather than created here so the process that owns the listener can
   * close every stream before `server.close()` — a Hono app has no shutdown hook
   * of its own.
   */
  notifications?: NotificationHub;
}

export type SyncApp = Hono<{ Variables: { auth: ServiceContext } }>;

const CORS_METHODS = 'GET, POST, PUT, DELETE, OPTIONS';
const CORS_HEADERS = 'authorization, content-type';

export function createApp(options: AppOptions): SyncApp {
  const { db, auth } = options;
  const notifications = options.notifications ?? new NotificationHub();
  const allowedOrigins = options.allowedOrigins ?? [];
  const app: SyncApp = new Hono();

  /**
   * Hand-rolled CORS instead of the middleware: the rule is two lines and being
   * able to read exactly what is sent is worth more than the saved dependency.
   * An unlisted origin gets no `access-control-allow-origin`, so the browser
   * blocks the response even though the service answered.
   */
  app.use('*', async (c, next) => {
    const origin = c.req.header('origin');
    if (origin && allowedOrigins.includes(origin)) {
      c.header('access-control-allow-origin', origin);
      c.header('vary', 'origin');
      c.header('access-control-allow-methods', CORS_METHODS);
      c.header('access-control-allow-headers', CORS_HEADERS);
      c.header('access-control-max-age', '600');
    }
    if (c.req.method === 'OPTIONS') return c.body(null, 204);
    await next();
  });

  /**
   * Two token kinds share the `Authorization` header: an account session (from a
   * passkey login) and a device token. Sessions may manage devices; device
   * tokens may only move that device's own ciphertext.
   */
  function contextFor(c: Context): ServiceContext {
    const token = bearer(c);
    if (!token) throw new HttpError(401, 'missing bearer token');

    const accountId = auth.resolveSession(token);
    if (accountId) return { accountId, device: null };

    const device = db.deviceByTokenHash(hashToken(token));
    if (!device) throw new HttpError(401, 'token is invalid or expired');
    if (device.revoked_at !== null) throw new HttpError(403, 'device has been revoked');
    return { accountId: device.account_id, device };
  }

  function requireSession(c: Context): string {
    const token = bearer(c);
    if (!token) throw new HttpError(401, 'missing bearer token');
    const accountId = auth.resolveSession(token);
    if (!accountId) throw new HttpError(401, 'session token is invalid or expired');
    return accountId;
  }

  function requireDevice(c: Context): ServiceContext & { device: DeviceRow } {
    const context = contextFor(c);
    if (!context.device) throw new HttpError(403, 'this endpoint requires a device token');
    return { accountId: context.accountId, device: context.device };
  }

  app.onError((error, c) => {
    if (error instanceof PasskeyError) {
      return c.json({ error: 'passkey_error', message: error.message }, error.status);
    }
    if (error instanceof HttpError) {
      return c.json({ error: 'unauthorised', message: error.message }, error.status);
    }
    if (error instanceof z.ZodError) {
      return c.json(
        { error: 'invalid_request', message: error.issues[0]?.message ?? 'invalid' },
        400,
      );
    }
    const message = error instanceof Error ? error.message : 'unexpected error';
    // Never echo a stack, a token or a key: logs are for operators, bodies are for clients.
    console.error('[sync-server]', message);
    return c.json({ error: 'internal_error', message }, 500);
  });

  app.get('/v1/health', (c) => c.json({ ok: true, at: db.nowMs() }));

  /* ------------------------------------------------------------- passkeys */

  app.post('/v1/passkey/registration/options', async (c) => {
    const body = z.object({ userName: z.string().min(3).max(120) }).parse(await c.req.json());
    return c.json(await auth.beginRegistration(body.userName));
  });

  app.post('/v1/passkey/registration/verify', async (c) => {
    const body = z
      .object({ challengeId: z.string().min(8), response: z.unknown() })
      .parse(await c.req.json());
    const result = await auth.finishRegistration({
      challengeId: body.challengeId,
      response: body.response as never,
    });
    return c.json(result);
  });

  /** Lets a known device start a passkey login without the user typing an id. */
  app.post('/v1/account/lookup', async (c) => {
    const body = z.object({ userName: z.string().min(3).max(120) }).parse(await c.req.json());
    const account = db.getAccountByUserHandle(body.userName.trim());
    if (!account) return c.json({ error: 'not_found', message: 'unknown account' }, 404);
    return c.json({ accountId: account.id });
  });

  app.post('/v1/passkey/authentication/options', async (c) => {
    const body = z.object({ accountId: z.string().min(8) }).parse(await c.req.json());
    return c.json(await auth.beginAuthentication(body.accountId));
  });

  app.post('/v1/passkey/authentication/verify', async (c) => {
    const body = z
      .object({ challengeId: z.string().min(8), response: z.unknown() })
      .parse(await c.req.json());
    const result = await auth.finishAuthentication({
      challengeId: body.challengeId,
      response: body.response as never,
    });
    return c.json(result);
  });

  /* --------------------------------------------------------------- devices */

  app.post('/v1/devices', async (c) => {
    const accountId = requireSession(c);
    const body = registrationSchema.parse(await c.req.json());

    const existing = db.getDevice(body.deviceId);
    if (existing && existing.account_id !== accountId) {
      return c.json(
        { error: 'device_conflict', message: 'device id belongs to another account' },
        409,
      );
    }

    const token = issueToken();
    const device = db.upsertDevice({
      id: body.deviceId,
      accountId,
      name: body.name,
      platform: body.platform,
      publicKey: body.publicKey,
      keyEpoch: body.keyEpoch,
      tokenHash: token.hash,
    });
    return c.json({ token: token.token, device: toDeviceRecord(device) });
  });

  app.get('/v1/devices', async (c) => {
    const context = contextFor(c);
    const devices = db.listDevices(context.accountId).map(toDeviceRecord);
    return c.json({ devices });
  });

  app.delete('/v1/devices/:id', async (c) => {
    // Revoking is an account-level action: a stolen device token must not be
    // able to lock the owner out of their other devices.
    const accountId = requireSession(c);
    const id = c.req.param('id');
    const device = db.getDevice(id);
    if (!device || device.account_id !== accountId) {
      return c.json({ error: 'not_found', message: 'device not found' }, 404);
    }
    db.revokeDevice(id);
    // A revoked device's next sync would be rejected anyway; closing its stream
    // stops it from learning about account activity in the meantime.
    notifications.closeDevice(id);
    return c.json({ ok: true, revoked: id });
  });

  app.get('/v1/account', async (c) => {
    const context = contextFor(c);
    const account = db.getAccount(context.accountId);
    if (!account) return c.json({ error: 'not_found', message: 'account not found' }, 404);
    const record: AccountRecord = {
      accountId: account.id,
      keyEpoch: account.key_epoch,
      createdAt: account.created_at,
      deviceCount: db.listDevices(account.id).filter((device) => device.revoked_at === null).length,
      recoveryPublicKey: account.recovery_public_key,
    };
    return c.json(record);
  });

  /**
   * Publishes the account's recovery *public* key so that any authorized device
   * can seal a key grant to it during rotation. Public by construction: it is
   * useless without the phrase-derived secret half.
   */
  app.post('/v1/account/recovery-key', async (c) => {
    const context = contextFor(c);
    const body = z.object({ publicKey: z.string().min(40).max(64) }).parse(await c.req.json());
    const stored = db.setRecoveryPublicKey(context.accountId, body.publicKey);
    if (!stored) {
      return c.json(
        { error: 'recovery_key_locked', message: 'recovery key is already set for this account' },
        409,
      );
    }
    return c.json({ ok: true });
  });

  /** Announces the highest space-key epoch the account is now using. */
  app.post('/v1/key-epoch', async (c) => {
    const context = contextFor(c);
    const body = z.object({ epoch: z.number().int().nonnegative() }).parse(await c.req.json());
    const account = db.getAccount(context.accountId);
    if (!account) return c.json({ error: 'not_found', message: 'account not found' }, 404);
    if (body.epoch > account.key_epoch) {
      db.setKeyEpoch(account.id, body.epoch);
      if (context.device) db.setDeviceKeyEpoch(context.device.id, body.epoch);
    }
    return c.json({ keyEpoch: Math.max(account.key_epoch, body.epoch) });
  });

  /* ------------------------------------------------------------ key grants */

  app.put('/v1/key-grants', async (c) => {
    const context = contextFor(c);
    const body = z
      .object({ grants: z.array(grantSchema).max(MAX_GRANTS_PER_REQUEST) })
      .parse(await c.req.json());

    const account = db.getAccount(context.accountId);
    if (!account) return c.json({ error: 'not_found', message: 'account not found' }, 404);

    let stored = 0;
    for (const grant of body.grants) {
      // A brand-new device has no row yet: it is represented by an approved join
      // request until it claims its token.
      if (grant.recipientDeviceId !== 'recovery') {
        const recipient = db.getDevice(grant.recipientDeviceId);
        const pending = recipient
          ? null
          : db.getApprovedJoinRequest(context.accountId, grant.recipientDeviceId);
        if (recipient && recipient.account_id !== context.accountId) continue;
        if (recipient && recipient.revoked_at !== null) continue;
        if (!recipient && !pending) continue;
      }
      db.putKeyGrant({
        id: `${grant.recipientDeviceId}:${grant.epoch}`,
        account_id: context.accountId,
        recipient_device_id: grant.recipientDeviceId,
        epoch: grant.epoch,
        granted_by: grant.grantedBy,
        sealed: grant.sealed,
        created_at: db.nowMs(),
      });
      stored += 1;
    }
    return c.json({ stored });
  });

  app.get('/v1/key-grants', async (c) => {
    const context = requireDevice(c);
    const grants: KeyGrantRecord[] = db
      .listKeyGrants(context.accountId, context.device.id)
      .map((row) => ({
        id: row.id,
        recipientDeviceId: row.recipient_device_id,
        epoch: row.epoch,
        grantedBy: row.granted_by,
        sealed: row.sealed,
        createdAt: row.created_at,
      }));
    return c.json({ grants });
  });

  /* -------------------------------------------------------- join requests */

  /**
   * Step 1, on the device that wants to join. No account access is needed: this
   * only publishes "a device with this key would like to join" and returns a
   * short code the user carries to an already-authorized device.
   */
  app.post('/v1/join-requests', async (c) => {
    const body = registrationSchema
      .pick({ deviceId: true, name: true, platform: true, publicKey: true })
      .parse(await c.req.json());
    const code = generateJoinCode();
    const request = db.createJoinRequest({
      codeHash: hashToken(normaliseJoinCode(code)),
      deviceId: body.deviceId,
      name: body.name,
      platform: body.platform,
      publicKey: body.publicKey,
      ttlMs: JOIN_REQUEST_TTL_MS,
    });
    return c.json({ code: formatJoinCode(code), expiresAt: request.expires_at });
  });

  /** Polled by the joining device. Returns a device token once approved. */
  app.post('/v1/join-requests/claim', async (c) => {
    const body = z.object({ code: z.string().min(8).max(16) }).parse(await c.req.json());
    const codeHash = hashToken(normaliseJoinCode(body.code));
    const request = db.getJoinRequestByHash(codeHash);
    if (!request) return c.json({ error: 'not_found', message: 'unknown join code' }, 404);
    if (request.expires_at <= db.nowMs()) {
      return c.json({ error: 'expired', message: 'join code has expired' }, 410);
    }
    if (!request.account_id) return c.json({ status: 'pending' });

    const accountId = request.account_id;
    const consumed = db.consumeJoinRequest(codeHash, accountId);
    if (!consumed || !consumed.account_id) {
      return c.json({ error: 'already_used', message: 'join code already used' }, 409);
    }

    const token = issueToken();
    const device = db.upsertDevice({
      id: consumed.device_id,
      accountId: consumed.account_id ?? accountId,
      name: consumed.name,
      platform: consumed.platform,
      publicKey: consumed.public_key,
      keyEpoch: 0,
      tokenHash: token.hash,
    });
    return c.json({
      status: 'approved',
      accountId: consumed.account_id,
      token: token.token,
      device: toDeviceRecord(device),
    });
  });

  /** Step 2, on an authorized device: binds the request to this account. */
  app.post('/v1/join-requests/approve', async (c) => {
    const accountId = requireSession(c);
    const body = z.object({ code: z.string().min(8).max(16) }).parse(await c.req.json());
    const request = db.approveJoinRequest(
      hashToken(normaliseJoinCode(body.code)),
      accountId,
      c.req.header('x-stream-device') ?? 'session',
    );
    if (!request) {
      return c.json({ error: 'not_found', message: 'join code is unknown, expired or used' }, 404);
    }
    return c.json({
      accountId,
      deviceId: request.device_id,
      deviceName: request.name,
      platform: request.platform,
      publicKey: request.public_key,
    });
  });

  /* ------------------------------------------------------------------ sync */

  app.post('/v1/sync/handshake', async (c) => {
    const context = requireDevice(c);
    z.object({ clocks: clocksSchema }).parse(await c.req.json());
    db.touchDevice(context.device.id);
    const account = db.getAccount(context.accountId);
    const response: HandshakeResponse = {
      accountId: context.accountId,
      keyEpoch: account?.key_epoch ?? 0,
      clocks: db.vectorClock(context.accountId),
    };
    return c.json(response);
  });

  app.post('/v1/sync/exchange', async (c) => {
    const context = requireDevice(c);
    const body = z
      .object({
        clocks: clocksSchema,
        batches: z.array(batchSchema).max(MAX_BATCHES_PER_EXCHANGE),
      })
      .parse(await c.req.json());

    const deviceId = context.device.id;
    const uploaded = new Set<string>();
    const rejections: Array<{ id: string; reason: string }> = [];
    let accepted = 0;

    db.driver.transaction(() => {
      for (const batch of body.batches) {
        if (batch.seqTo < batch.seqFrom) {
          rejections.push({ id: batch.id, reason: 'seqTo is before seqFrom' });
          continue;
        }
        const outcome = db.putBatch({
          id: batch.id,
          account_id: context.accountId,
          device_id: deviceId,
          seq_from: batch.seqFrom,
          seq_to: batch.seqTo,
          epoch: batch.epoch,
          nonce: batch.nonce,
          ciphertext: batch.ciphertext,
          created_at: db.nowMs(),
        });
        if (outcome === 'overlap') {
          rejections.push({ id: batch.id, reason: 'sequence range already used by this device' });
          continue;
        }
        uploaded.add(batch.id);
        accepted += 1;
      }
    });

    const rows = db.batchesSince(context.accountId, body.clocks, uploaded);
    const batches: EncryptedBatch[] = rows.map((row) => ({
      id: row.id,
      deviceId: row.device_id,
      seqFrom: row.seq_from,
      seqTo: row.seq_to,
      epoch: row.epoch,
      nonce: row.nonce,
      ciphertext: row.ciphertext,
      createdAt: row.created_at,
    }));
    const account = db.getAccount(context.accountId);
    const response: ExchangeResponse = {
      keyEpoch: account?.key_epoch ?? 0,
      clocks: db.vectorClock(context.accountId),
      batches,
      accepted,
      rejected: rejections.length,
      rejections,
    };
    db.touchDevice(deviceId);
    // Only when something was actually accepted: a client polling with nothing
    // to send must not wake the other devices.
    if (accepted > 0) {
      notifications.publish(context.accountId, deviceId, db.nowMs());
    }
    return c.json(response);
  });

  /* -------------------------------------------------------- notifications */

  /**
   * A long-lived "something changed" channel.
   *
   * It carries no ops, no cursor and no account data — only the fact that
   * another device on this account wrote something. The client answers by
   * running its normal handshake/exchange, so a lost or duplicated frame costs a
   * round trip at worst and can never cost consistency.
   *
   * SSE over `fetch` rather than `EventSource`: the device token is a bearer
   * header, and `EventSource` cannot send one. Putting it in the query string
   * would write it into every access log.
   */
  app.get('/v1/sync/stream', (c) => {
    const context = requireDevice(c);
    const accountId = context.accountId;
    const deviceId = context.device.id;
    db.touchDevice(deviceId);

    return streamSSE(c, async (stream) => {
      let open = true;
      let wake: () => void = () => {};
      const finished = new Promise<void>((resolve) => {
        wake = resolve;
      });

      const subscriber: NotificationSubscriber = {
        accountId,
        deviceId,
        send({ at, from }) {
          if (!open) return;
          void stream
            .writeSSE({ event: 'changed', id: String(at), data: JSON.stringify({ at, from }) })
            .catch(() => {});
        },
        close() {
          if (!open) return;
          open = false;
          void stream.close().catch(() => {});
          wake();
        },
      };

      notifications.add(subscriber);
      const heartbeat = setInterval(() => {
        if (!open) return;
        void stream.writeSSE({ event: 'ping', data: String(Date.now()) }).catch(() => {});
      }, STREAM_HEARTBEAT_MS);

      stream.onAbort(() => {
        open = false;
        clearInterval(heartbeat);
        notifications.remove(subscriber);
        wake();
      });

      // Hold the response open until the client leaves or the process shuts down.
      await finished;
      clearInterval(heartbeat);
      notifications.remove(subscriber);
    });
  });

  /* ----------------------------------------------------------------- blobs */

  app.put('/v1/blobs/:address', async (c) => {
    const context = requireDevice(c);
    const address = c.req.param('address');
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(address)) {
      return c.json({ error: 'bad_address', message: 'blob address is malformed' }, 400);
    }
    const body = z
      .object({
        size: z.number().int().nonnegative(),
        nonce: z.string().min(16).max(64),
        ciphertext: z.string().min(8).max(MAX_BLOB_BYTES),
      })
      .parse(await c.req.json());

    const outcome = db.putBlob({
      account_id: context.accountId,
      address,
      size: body.size,
      nonce: body.nonce,
      ciphertext: body.ciphertext,
      created_at: db.nowMs(),
    });
    return c.json({ address, stored: outcome === 'stored' }, outcome === 'stored' ? 201 : 200);
  });

  app.get('/v1/blobs/:address', async (c) => {
    const context = requireDevice(c);
    const row = db.getBlob(context.accountId, c.req.param('address'));
    if (!row) return c.json({ error: 'not_found', message: 'blob not found' }, 404);
    const blob: EncryptedBlob = {
      address: row.address,
      size: row.size,
      nonce: row.nonce,
      ciphertext: row.ciphertext,
    };
    return c.json(blob);
  });

  return app;
}

/* ------------------------------------------------------------------ helpers */

function bearer(c: Context): string | null {
  const header = c.req.header('authorization') ?? '';
  const match = /^Bearer (.+)$/.exec(header);
  return match?.[1]?.trim() ?? null;
}

export class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 409 | 500,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

function toDeviceRecord(row: DeviceRow): DeviceRecord {
  return {
    deviceId: row.id,
    name: row.name,
    platform: row.platform,
    publicKey: row.public_key,
    keyEpoch: row.key_epoch,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
    lastSeenAt: row.last_seen_at,
  };
}
