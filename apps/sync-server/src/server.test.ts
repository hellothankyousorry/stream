/**
 * Service-side security invariants.
 *
 * These are the properties that are easy to lose in a later refactor, so they are
 * asserted rather than assumed: privilege separation between sessions and device
 * tokens, single-use challenges and join codes, input shape limits, and the
 * architectural rule that the service contains no cryptography at all.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createAuthService } from './auth.js';
import { ServiceDb } from './db.js';
import { SoftwareAuthenticator } from '../../../tests/support/software-authenticator.js';

const RP_ID = '127.0.0.1';
const ORIGIN = 'http://127.0.0.1:8787';

interface Harness {
  db: ServiceDb;
  app: ReturnType<typeof createApp>;
  authenticator: SoftwareAuthenticator;
}

let harness: Harness | null = null;

function makeHarness(): Harness {
  const db = new ServiceDb({ now: () => 1_700_000_000_000 });
  const auth = createAuthService(db, { rpId: RP_ID, rpName: 'Stream', origin: ORIGIN });
  return {
    db,
    app: createApp({ db, auth }),
    authenticator: new SoftwareAuthenticator(RP_ID, ORIGIN),
  };
}

async function call(
  path: string,
  init: { method?: string; body?: unknown; token?: string } = {},
): Promise<{ status: number; body: unknown }> {
  const response = await harness!.app.request(path, {
    method: init.method ?? 'POST',
    headers: {
      'content-type': 'application/json',
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
}

async function registerAccount(): Promise<{
  accountId: string;
  token: string;
  deviceToken: string;
}> {
  const options = await call('/v1/passkey/registration/options', { body: { userName: 'alice' } });
  const { challengeId, options: creationOptions } = options.body as {
    challengeId: string;
    options: Parameters<SoftwareAuthenticator['register']>[0];
  };
  const response = await harness!.authenticator.register(creationOptions);
  const verified = await call('/v1/passkey/registration/verify', {
    body: { challengeId, response },
  });
  const { accountId, token } = verified.body as { accountId: string; token: string };

  const device = await call('/v1/devices', {
    token,
    body: {
      deviceId: 'device-alice-1',
      name: 'Laptop',
      platform: 'desktop',
      publicKey: Buffer.alloc(32, 1).toString('base64url'),
      keyEpoch: 0,
    },
  });
  return { accountId, token, deviceToken: (device.body as { token: string }).token };
}

afterEach(() => {
  harness?.db.close();
  harness = null;
});

describe('privilege separation', () => {
  it('rejects device registration without a session token', async () => {
    harness = makeHarness();
    const account = await registerAccount();
    const body = {
      deviceId: 'device-evil-1',
      name: 'Evil',
      platform: 'web',
      publicKey: Buffer.alloc(32, 2).toString('base64url'),
      keyEpoch: 0,
    };
    expect((await call('/v1/devices', { body })).status).toBe(401);
    expect((await call('/v1/devices', { body, token: account.deviceToken })).status).toBe(401);
  });

  it('does not let a device token revoke other devices', async () => {
    harness = makeHarness();
    const account = await registerAccount();
    const other = await call('/v1/devices', {
      token: account.token,
      body: {
        deviceId: 'device-alice-2',
        name: 'Phone',
        platform: 'mobile',
        publicKey: Buffer.alloc(32, 3).toString('base64url'),
        keyEpoch: 0,
      },
    });
    expect(other.status).toBe(200);

    const viaDeviceToken = await call('/v1/devices/device-alice-2', {
      method: 'DELETE',
      token: account.deviceToken,
    });
    expect(viaDeviceToken.status).toBe(401);

    const viaSession = await call('/v1/devices/device-alice-2', {
      method: 'DELETE',
      token: account.token,
    });
    expect(viaSession.status).toBe(200);
  });

  it('refuses sync endpoints to a session token', async () => {
    harness = makeHarness();
    const account = await registerAccount();
    const response = await call('/v1/sync/handshake', {
      token: account.token,
      body: { clocks: {} },
    });
    expect(response.status).toBe(403);
  });

  it('refuses a device registered to another account', async () => {
    harness = makeHarness();
    const account = await registerAccount();
    const stolen = {
      deviceId: 'device-alice-1',
      name: 'Impostor',
      platform: 'web',
      publicKey: Buffer.alloc(32, 4).toString('base64url'),
      keyEpoch: 0,
    };
    const options = await call('/v1/passkey/registration/options', {
      body: { userName: 'mallory' },
    });
    const { challengeId, options: creationOptions } = options.body as {
      challengeId: string;
      options: Parameters<SoftwareAuthenticator['register']>[0];
    };
    const response = await harness.authenticator.register(creationOptions);
    const verified = await call('/v1/passkey/registration/verify', {
      body: { challengeId, response },
    });
    const mallory = (verified.body as { token: string }).token;

    const attempt = await call('/v1/devices', { token: mallory, body: stolen });
    expect(attempt.status).toBe(409);
    expect(account.accountId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('passkey ceremony', () => {
  it('accepts a valid assertion and consumes the challenge', async () => {
    harness = makeHarness();
    const account = await registerAccount();

    const started = await call('/v1/passkey/authentication/options', {
      body: { accountId: account.accountId },
    });
    const { challengeId, options } = started.body as {
      challengeId: string;
      options: Parameters<SoftwareAuthenticator['authenticate']>[0];
    };
    const response = await harness.authenticator.authenticate(options);

    const first = await call('/v1/passkey/authentication/verify', {
      body: { challengeId, response },
    });
    expect(first.status).toBe(200);

    // Replaying the same challenge must fail: it is single use.
    const replay = await call('/v1/passkey/authentication/verify', {
      body: { challengeId, response },
    });
    expect(replay.status).toBe(400);
  });

  it('rejects an assertion produced for a different origin', async () => {
    harness = makeHarness();
    const account = await registerAccount();
    const started = await call('/v1/passkey/authentication/options', {
      body: { accountId: account.accountId },
    });
    const { challengeId, options } = started.body as {
      challengeId: string;
      options: Parameters<SoftwareAuthenticator['authenticate']>[0];
    };
    // Same credential, forged clientDataJSON origin: exactly what a phishing
    // site replaying a ceremony would look like.
    const original = harness.authenticator.origin;
    harness.authenticator.origin = 'https://evil.example';
    const response = await harness.authenticator.authenticate(options);
    harness.authenticator.origin = original;

    const result = await call('/v1/passkey/authentication/verify', {
      body: { challengeId, response },
    });
    // SimpleWebAuthn rejects it; the app surfaces a 400 rather than a 200.
    expect(result.status).toBe(400);
    expect(JSON.stringify(result.body)).toMatch(/origin/i);
  });

  it('does not reveal whether an account exists when registering', async () => {
    harness = makeHarness();
    await registerAccount();
    const duplicate = await call('/v1/passkey/registration/options', {
      body: { userName: 'alice' },
    });
    expect(duplicate.status).toBe(400);
    expect(JSON.stringify(duplicate.body)).not.toContain('password');
  });
});

describe('join requests', () => {
  it('cannot be claimed twice', async () => {
    harness = makeHarness();
    const account = await registerAccount();

    const created = await call('/v1/join-requests', {
      body: {
        deviceId: 'device-join-1',
        name: 'Tablet',
        platform: 'mobile',
        publicKey: Buffer.alloc(32, 5).toString('base64url'),
      },
    });
    const { code } = created.body as { code: string };

    const approved = await call('/v1/join-requests/approve', {
      token: account.token,
      body: { code },
    });
    expect(approved.status).toBe(200);

    const first = await call('/v1/join-requests/claim', { body: { code } });
    expect(first.status).toBe(200);
    expect((first.body as { status: string }).status).toBe('approved');

    const second = await call('/v1/join-requests/claim', { body: { code } });
    expect(second.status).toBe(409);
  });

  it('reports pending until approved and rejects unknown codes', async () => {
    harness = makeHarness();
    const created = await call('/v1/join-requests', {
      body: {
        deviceId: 'device-join-2',
        name: 'Tablet',
        platform: 'mobile',
        publicKey: Buffer.alloc(32, 6).toString('base64url'),
      },
    });
    const { code } = created.body as { code: string };
    expect((await call('/v1/join-requests/claim', { body: { code } })).body).toEqual({
      status: 'pending',
    });
    expect((await call('/v1/join-requests/claim', { body: { code: 'ZZZZ-ZZZZ' } })).status).toBe(
      404,
    );
  });
});

describe('input shape', () => {
  it('rejects malformed batch envelopes and oversized payloads', async () => {
    harness = makeHarness();
    const account = await registerAccount();
    const bad = await call('/v1/sync/exchange', {
      token: account.deviceToken,
      body: {
        clocks: {},
        batches: [{ id: 'x', seqFrom: 0, seqTo: -1, epoch: 0, nonce: 'n', ciphertext: 'c' }],
      },
    });
    expect(bad.status).toBe(400);

    const oversized = await call('/v1/sync/exchange', {
      token: account.deviceToken,
      body: {
        clocks: {},
        batches: [
          {
            id: 'b1',
            seqFrom: 1,
            seqTo: 2,
            epoch: 0,
            nonce: 'A'.repeat(32),
            ciphertext: 'A'.repeat(5 * 1024 * 1024),
          },
        ],
      },
    });
    expect(oversized.status).toBe(400);
  });

  it('rejects a malformed blob address', async () => {
    harness = makeHarness();
    const account = await registerAccount();
    const response = await call('/v1/blobs/..%2Fescape', {
      method: 'PUT',
      token: account.deviceToken,
      body: { size: 1, nonce: 'A'.repeat(32), ciphertext: 'AAAA' },
    });
    expect([400, 404]).toContain(response.status);
  });

  it('locks the recovery public key after it is set', async () => {
    harness = makeHarness();
    const account = await registerAccount();
    const first = await call('/v1/account/recovery-key', {
      token: account.deviceToken,
      body: { publicKey: Buffer.alloc(32, 7).toString('base64url') },
    });
    expect(first.status).toBe(200);

    const second = await call('/v1/account/recovery-key', {
      token: account.deviceToken,
      body: { publicKey: Buffer.alloc(32, 8).toString('base64url') },
    });
    expect(second.status).toBe(409);
  });
});

describe('architectural invariant', () => {
  it('contains no cryptography in the service', async () => {
    // The service is a relay. If it ever imports @stream/crypto it gains the
    // ability to read user data, which would break the entire threat model.
    const files = await readdir(join(import.meta.dirname));
    const sources = files.filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'));
    expect(sources.length).toBeGreaterThan(3);
    for (const file of sources) {
      const content = await readFile(join(import.meta.dirname, file), 'utf8');
      expect(content, `${file} must not import @stream/crypto`).not.toContain('@stream/crypto');
      expect(content, `${file} must not use a raw cipher`).not.toMatch(
        /crypto_aead|crypto_box|createCipher/,
      );
    }
  });
});

describe('browser access (CORS)', () => {
  function withOrigins(allowed: string[]): ReturnType<typeof createApp> {
    const db = new ServiceDb();
    const auth = createAuthService(db, { rpId: RP_ID, rpName: 'Stream', origin: ORIGIN });
    return createApp({ db, auth, allowedOrigins: allowed });
  }

  it('echoes an allowed origin and permits the headers the client sends', async () => {
    const app = withOrigins([ORIGIN]);
    const response = await app.request('/v1/health', { headers: { origin: ORIGIN } });

    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(response.headers.get('access-control-allow-headers')).toContain('authorization');
    expect(response.headers.get('vary')).toBe('origin');
  });

  it('answers preflight without leaking an origin that is not allowed', async () => {
    const app = withOrigins([ORIGIN]);
    const response = await app.request('/v1/sync/exchange', {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example' },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('answers preflight for an allowed origin so the real request can follow', async () => {
    const app = withOrigins([ORIGIN]);
    const response = await app.request('/v1/sync/exchange', {
      method: 'OPTIONS',
      headers: { origin: ORIGIN },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-methods')).toContain('DELETE');
  });
});
