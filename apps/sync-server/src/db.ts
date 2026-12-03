/**
 * Service-side storage.
 *
 * This schema is *not* the Stream domain model: it holds accounts, passkey
 * credentials, device registrations, key grants, encrypted batches and encrypted
 * blobs. There is no table for notes, spaces or nodes, because the service never
 * sees them — everything content-bearing is stored as an opaque ciphertext
 * string.
 *
 * Reuses the `node:sqlite` driver from `@stream/db` rather than introducing an
 * ORM or a second database engine (ADR-0012).
 */
import type { DevicePlatform, VectorClock } from '@stream/core';
import { createNodeSqliteDriver } from '@stream/db/driver/node-sqlite';
import type { SqlDriver } from '@stream/db';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const SERVICE_SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  user_handle TEXT NOT NULL UNIQUE,
  rp_id TEXT NOT NULL,
  key_epoch INTEGER NOT NULL DEFAULT 0,
  recovery_public_key TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS credentials (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '[]',
  device_type TEXT NOT NULL DEFAULT 'singleDevice',
  backed_up INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX IF NOT EXISTS credentials_account ON credentials(account_id);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  public_key TEXT NOT NULL,
  key_epoch INTEGER NOT NULL DEFAULT 0,
  token_hash TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS devices_account ON devices(account_id);
CREATE UNIQUE INDEX IF NOT EXISTS devices_token ON devices(token_hash);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS key_grants (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  recipient_device_id TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  granted_by TEXT NOT NULL,
  sealed TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(account_id, recipient_device_id, epoch)
);
CREATE INDEX IF NOT EXISTS key_grants_recipient ON key_grants(recipient_device_id);

-- A join request is opened by a device that has no account access yet and is
-- approved by an already-authorized device. The short code is stored hashed and
-- is single use, so leaking the table does not leak usable codes.
CREATE TABLE IF NOT EXISTS join_requests (
  code_hash TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  public_key TEXT NOT NULL,
  key_epoch INTEGER NOT NULL DEFAULT 0,
  account_id TEXT,
  approved_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  UNIQUE(device_id)
);

CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  seq_from INTEGER NOT NULL,
  seq_to INTEGER NOT NULL,
  epoch INTEGER NOT NULL,
  nonce TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS batches_device ON batches(account_id, device_id, seq_to);

CREATE TABLE IF NOT EXISTS blobs (
  account_id TEXT NOT NULL,
  address TEXT NOT NULL,
  size INTEGER NOT NULL,
  nonce TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, address)
);
`;

export interface AccountRow {
  id: string;
  user_handle: string;
  rp_id: string;
  key_epoch: number;
  recovery_public_key: string | null;
  created_at: number;
}

export interface CredentialRow {
  id: string;
  account_id: string;
  public_key: string;
  counter: number;
  transports: string;
  device_type: string;
  backed_up: number;
  created_at: number;
  last_used_at: number | null;
}

export interface DeviceRow {
  id: string;
  account_id: string;
  name: string;
  platform: DevicePlatform;
  public_key: string;
  key_epoch: number;
  token_hash: string | null;
  created_at: number;
  last_seen_at: number | null;
  revoked_at: number | null;
}

export interface BatchRow {
  id: string;
  account_id: string;
  device_id: string;
  seq_from: number;
  seq_to: number;
  epoch: number;
  nonce: string;
  ciphertext: string;
  created_at: number;
}

export interface GrantRow {
  id: string;
  account_id: string;
  recipient_device_id: string;
  epoch: number;
  granted_by: string;
  sealed: string;
  created_at: number;
}

export interface JoinRequestRow {
  code_hash: string;
  device_id: string;
  name: string;
  platform: DevicePlatform;
  public_key: string;
  key_epoch: number;
  account_id: string | null;
  approved_by: string | null;
  created_at: number;
  expires_at: number;
  consumed_at: number | null;
}

export interface BlobRow {
  account_id: string;
  address: string;
  size: number;
  nonce: string;
  ciphertext: string;
  created_at: number;
}

/** Opaque bearer token. Returned once to the caller; only the hash is stored. */
export interface IssuedToken {
  token: string;
  hash: string;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function issueToken(): IssuedToken {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

/**
 * Compares two hashes without leaking length or content through timing.
 * Tokens are looked up by hash, so this is defence in depth for callers that
 * already hold a stored hash.
 */
export function hashesEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export interface ServiceDbOptions {
  filename?: string;
  now?: () => number;
}

export class ServiceDb {
  readonly driver: SqlDriver;
  private readonly now: () => number;

  constructor(options: ServiceDbOptions = {}) {
    const filename = options.filename ?? ':memory:';
    // A first run with the documented default (`./.data/sync.sqlite`) must not
    // fail with "unable to open database file" just because the directory has
    // not been created yet.
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
    this.driver = createNodeSqliteDriver(filename);
    this.now = options.now ?? (() => Date.now());
    this.driver.exec(SERVICE_SCHEMA);
    // The recovery key arrived after the first schema version; adding it lazily
    // keeps existing service databases usable without a migration framework.
    this.ensureColumn('accounts', 'recovery_public_key', 'TEXT');
  }

  private ensureColumn(table: string, column: string, type: string): void {
    const columns = this.driver.all<{ name: string }>(`PRAGMA table_info(${table})`);
    if (!columns.some((entry) => entry.name === column)) {
      this.driver.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }

  close(): void {
    this.driver.close();
  }

  nowMs(): number {
    return this.now();
  }

  /* ------------------------------------------------------------ accounts */

  createAccount(input: { id: string; userHandle: string; rpId: string }): AccountRow {
    this.driver.run(
      'INSERT INTO accounts (id, user_handle, rp_id, key_epoch, created_at) VALUES (?, ?, ?, 0, ?)',
      [input.id, input.userHandle, input.rpId, this.now()],
    );
    return this.getAccount(input.id)!;
  }

  getAccount(id: string): AccountRow | null {
    return this.driver.get<AccountRow>('SELECT * FROM accounts WHERE id = ?', [id]) ?? null;
  }

  getAccountByUserHandle(userHandle: string): AccountRow | null {
    return (
      this.driver.get<AccountRow>('SELECT * FROM accounts WHERE user_handle = ?', [userHandle]) ??
      null
    );
  }

  /** Public half only: the service can relay grants to it but never use it. */
  setRecoveryPublicKey(accountId: string, publicKey: string): boolean {
    const account = this.getAccount(accountId);
    if (!account) return false;
    if (account.recovery_public_key && account.recovery_public_key !== publicKey) {
      // Rotation of the recovery key would strand every older grant, so it is
      // refused instead of silently overwriting.
      return false;
    }
    this.driver.run('UPDATE accounts SET recovery_public_key = ? WHERE id = ?', [
      publicKey,
      accountId,
    ]);
    return true;
  }

  setKeyEpoch(accountId: string, epoch: number): void {
    this.driver.run('UPDATE accounts SET key_epoch = ? WHERE id = ?', [epoch, accountId]);
  }

  /* --------------------------------------------------------- credentials */

  createCredential(input: {
    id: string;
    accountId: string;
    publicKey: string;
    counter: number;
    transports: string[];
    deviceType: string;
    backedUp: boolean;
  }): void {
    this.driver.run(
      `INSERT INTO credentials
         (id, account_id, public_key, counter, transports, device_type, backed_up, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.id,
        input.accountId,
        input.publicKey,
        input.counter,
        JSON.stringify(input.transports),
        input.deviceType,
        input.backedUp ? 1 : 0,
        this.now(),
      ],
    );
  }

  getCredential(id: string): CredentialRow | null {
    return this.driver.get<CredentialRow>('SELECT * FROM credentials WHERE id = ?', [id]) ?? null;
  }

  listCredentials(accountId: string): CredentialRow[] {
    return this.driver.all<CredentialRow>('SELECT * FROM credentials WHERE account_id = ?', [
      accountId,
    ]);
  }

  /** Persists the new signature counter so cloned authenticators can be detected. */
  touchCredential(id: string, counter: number): void {
    this.driver.run('UPDATE credentials SET counter = ?, last_used_at = ? WHERE id = ?', [
      counter,
      this.now(),
      id,
    ]);
  }

  /* ------------------------------------------------------------- sessions */

  createSession(token: IssuedToken, accountId: string, ttlMs: number): void {
    this.driver.run(
      'INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      [token.hash, accountId, this.now(), this.now() + ttlMs],
    );
  }

  getSession(tokenHash: string): { account_id: string; expires_at: number } | null {
    const row = this.driver.get<{ account_id: string; expires_at: number }>(
      'SELECT account_id, expires_at FROM sessions WHERE token_hash = ?',
      [tokenHash],
    );
    if (!row) return null;
    if (row.expires_at <= this.now()) {
      this.driver.run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
      return null;
    }
    return row;
  }

  /* -------------------------------------------------------------- devices */

  upsertDevice(input: {
    id: string;
    accountId: string;
    name: string;
    platform: DevicePlatform;
    publicKey: string;
    keyEpoch: number;
    tokenHash: string;
  }): DeviceRow {
    const existing = this.getDevice(input.id);
    if (existing) {
      this.driver.run(
        `UPDATE devices SET name = ?, platform = ?, public_key = ?, key_epoch = ?,
           token_hash = ?, last_seen_at = ?, revoked_at = NULL WHERE id = ?`,
        [
          input.name,
          input.platform,
          input.publicKey,
          input.keyEpoch,
          input.tokenHash,
          this.now(),
          input.id,
        ],
      );
    } else {
      this.driver.run(
        `INSERT INTO devices
           (id, account_id, name, platform, public_key, key_epoch, token_hash, created_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.id,
          input.accountId,
          input.name,
          input.platform,
          input.publicKey,
          input.keyEpoch,
          input.tokenHash,
          this.now(),
          this.now(),
        ],
      );
    }
    return this.getDevice(input.id)!;
  }

  getDevice(id: string): DeviceRow | null {
    return this.driver.get<DeviceRow>('SELECT * FROM devices WHERE id = ?', [id]) ?? null;
  }

  listDevices(accountId: string): DeviceRow[] {
    return this.driver.all<DeviceRow>(
      'SELECT * FROM devices WHERE account_id = ? ORDER BY created_at',
      [accountId],
    );
  }

  deviceByTokenHash(tokenHash: string): DeviceRow | null {
    return (
      this.driver.get<DeviceRow>('SELECT * FROM devices WHERE token_hash = ?', [tokenHash]) ?? null
    );
  }

  /**
   * Marks a device revoked.
   *
   * The token hash is deliberately kept: it lets the service answer "this device
   * was revoked" (403) instead of the indistinguishable "invalid token" (401),
   * which is the difference between a user who knows what happened and one who
   * thinks their login broke. Every route rejects a revoked device anyway.
   */
  revokeDevice(id: string): boolean {
    const device = this.getDevice(id);
    if (!device) return false;
    this.driver.run('UPDATE devices SET revoked_at = ? WHERE id = ?', [this.now(), id]);
    return true;
  }

  setDeviceKeyEpoch(id: string, epoch: number): void {
    this.driver.run('UPDATE devices SET key_epoch = ? WHERE id = ?', [epoch, id]);
  }

  touchDevice(id: string): void {
    this.driver.run('UPDATE devices SET last_seen_at = ? WHERE id = ?', [this.now(), id]);
  }

  /* ---------------------------------------------------------- key grants */

  putKeyGrant(row: GrantRow): void {
    this.driver.run(
      `INSERT INTO key_grants (id, account_id, recipient_device_id, epoch, granted_by, sealed, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(account_id, recipient_device_id, epoch) DO UPDATE SET
         sealed = excluded.sealed, granted_by = excluded.granted_by, created_at = excluded.created_at`,
      [
        row.id,
        row.account_id,
        row.recipient_device_id,
        row.epoch,
        row.granted_by,
        row.sealed,
        row.created_at,
      ],
    );
  }

  listKeyGrants(accountId: string, recipientDeviceId: string): GrantRow[] {
    // A device also receives the grants addressed to the account recovery key so
    // that a device holding the recovery phrase can open older epochs.
    return this.driver.all<GrantRow>(
      `SELECT * FROM key_grants
       WHERE account_id = ? AND recipient_device_id IN (?, 'recovery')
       ORDER BY epoch`,
      [accountId, recipientDeviceId],
    );
  }

  /* ------------------------------------------------------------- batches */

  /**
   * Stores a batch idempotently.
   *
   * Returns `duplicate` when the same id arrives twice (a retry), and `overlap`
   * when a *different* batch claims a sequence range this device already used —
   * that means two writers share a device id, which would corrupt the vector
   * clock, so it is refused rather than merged.
   */
  putBatch(row: BatchRow): 'stored' | 'duplicate' | 'overlap' {
    const existingById = this.driver.get<BatchRow>('SELECT * FROM batches WHERE id = ?', [row.id]);
    if (existingById) return 'duplicate';

    const overlapping = this.driver.get<BatchRow>(
      `SELECT * FROM batches
       WHERE account_id = ? AND device_id = ? AND seq_from <= ? AND seq_to >= ?`,
      [row.account_id, row.device_id, row.seq_to, row.seq_from],
    );
    if (overlapping) return 'overlap';

    this.driver.run(
      `INSERT INTO batches (id, account_id, device_id, seq_from, seq_to, epoch, nonce, ciphertext, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.account_id,
        row.device_id,
        row.seq_from,
        row.seq_to,
        row.epoch,
        row.nonce,
        row.ciphertext,
        row.created_at,
      ],
    );
    return 'stored';
  }

  /** Batches the peer is missing, computed from plaintext sequence watermarks. */
  batchesSince(accountId: string, clocks: VectorClock, exclude: Set<string>): BatchRow[] {
    const rows = this.driver.all<BatchRow>(
      'SELECT * FROM batches WHERE account_id = ? ORDER BY device_id, seq_from',
      [accountId],
    );
    return rows.filter((row) => {
      if (exclude.has(row.id)) return false;
      const known = clocks[row.device_id] ?? 0;
      return row.seq_to > known;
    });
  }

  vectorClock(accountId: string): VectorClock {
    const rows = this.driver.all<{ device_id: string; seq: number }>(
      'SELECT device_id, MAX(seq_to) AS seq FROM batches WHERE account_id = ? GROUP BY device_id',
      [accountId],
    );
    const clock: VectorClock = {};
    for (const row of rows) clock[row.device_id] = Number(row.seq);
    return clock;
  }

  countBatches(accountId: string): number {
    return Number(
      this.driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM batches WHERE account_id = ?', [
        accountId,
      ])?.n ?? 0,
    );
  }

  /* ------------------------------------------------------- join requests */

  createJoinRequest(input: {
    codeHash: string;
    deviceId: string;
    name: string;
    platform: DevicePlatform;
    publicKey: string;
    ttlMs: number;
  }): JoinRequestRow {
    // One live request per device: re-opening refreshes it instead of piling up.
    this.driver.run('DELETE FROM join_requests WHERE device_id = ?', [input.deviceId]);
    this.driver.run(
      `INSERT INTO join_requests
         (code_hash, device_id, name, platform, public_key, key_epoch, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
      [
        input.codeHash,
        input.deviceId,
        input.name,
        input.platform,
        input.publicKey,
        this.now(),
        this.now() + input.ttlMs,
      ],
    );
    return this.getJoinRequestByHash(input.codeHash)!;
  }

  getJoinRequestByHash(codeHash: string): JoinRequestRow | null {
    return (
      this.driver.get<JoinRequestRow>('SELECT * FROM join_requests WHERE code_hash = ?', [
        codeHash,
      ]) ?? null
    );
  }

  getApprovedJoinRequest(accountId: string, deviceId: string): JoinRequestRow | null {
    return (
      this.driver.get<JoinRequestRow>(
        'SELECT * FROM join_requests WHERE account_id = ? AND device_id = ? AND consumed_at IS NULL',
        [accountId, deviceId],
      ) ?? null
    );
  }

  approveJoinRequest(
    codeHash: string,
    accountId: string,
    approvedBy: string,
  ): JoinRequestRow | null {
    const request = this.getJoinRequestByHash(codeHash);
    if (!request) return null;
    if (request.consumed_at !== null || request.expires_at <= this.now()) return null;
    this.driver.run(
      'UPDATE join_requests SET account_id = ?, approved_by = ? WHERE code_hash = ?',
      [accountId, approvedBy, codeHash],
    );
    return this.getJoinRequestByHash(codeHash);
  }

  consumeJoinRequest(codeHash: string, accountId: string): JoinRequestRow | null {
    const request = this.getJoinRequestByHash(codeHash);
    if (!request) return null;
    if (request.consumed_at !== null) return null;
    if (request.expires_at <= this.now()) return null;
    if (request.account_id !== accountId) return null;
    this.driver.run('UPDATE join_requests SET consumed_at = ? WHERE code_hash = ?', [
      this.now(),
      codeHash,
    ]);
    return request;
  }

  /* --------------------------------------------------------------- blobs */

  putBlob(row: BlobRow): 'stored' | 'duplicate' {
    const existing = this.driver.get<BlobRow>(
      'SELECT * FROM blobs WHERE account_id = ? AND address = ?',
      [row.account_id, row.address],
    );
    if (existing) return 'duplicate';
    this.driver.run(
      'INSERT INTO blobs (account_id, address, size, nonce, ciphertext, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [row.account_id, row.address, row.size, row.nonce, row.ciphertext, row.created_at],
    );
    return 'stored';
  }

  getBlob(accountId: string, address: string): BlobRow | null {
    return (
      this.driver.get<BlobRow>('SELECT * FROM blobs WHERE account_id = ? AND address = ?', [
        accountId,
        address,
      ]) ?? null
    );
  }

  countBlobs(accountId: string): number {
    return Number(
      this.driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM blobs WHERE account_id = ?', [
        accountId,
      ])?.n ?? 0,
    );
  }

  /** Every ciphertext stored for an account — used by tests to prove zero plaintext. */
  dumpCiphertexts(accountId: string): string {
    const batches = this.driver.all<BatchRow>('SELECT * FROM batches WHERE account_id = ?', [
      accountId,
    ]);
    const blobs = this.driver.all<BlobRow>('SELECT * FROM blobs WHERE account_id = ?', [accountId]);
    const grants = this.driver.all<GrantRow>('SELECT * FROM key_grants WHERE account_id = ?', [
      accountId,
    ]);
    return [
      ...batches.map((row) => row.ciphertext),
      ...blobs.map((row) => row.ciphertext),
      ...grants.map((row) => row.sealed),
    ].join('\n');
  }
}
