/**
 * An encrypted `SyncTransport`.
 *
 * The sync engine above it (`SyncEngine`) does not know that encryption exists:
 * it hands over ops, gets ops back, and merges. This module is the seam where
 * ops become opaque batches, and it is the only place that holds a space key.
 *
 * Properties that matter:
 *
 *  - **The service never sees an op.** The whole batch — entity names, field
 *    names, values — is one AEAD ciphertext.
 *  - **Routing metadata is authenticated.** `accountId`, `deviceId`, `seqFrom`,
 *    `seqTo` and `epoch` are bound as associated data, so a batch cannot be
 *    re-addressed to another device or renumbered.
 *  - **Only own ops are pushed.** Batches are keyed by authoring device; pushing
 *    another device's ops under this device's id would corrupt the vector clock.
 *  - **Missing keys are reported, not silently skipped.** If a batch arrives
 *    under an epoch this device has no key for, it is listed in
 *    {@link ExchangeDiagnostics} so the caller can fetch a key grant.
 */
import type { EncryptedBatch, ExchangeResponse as ExchangeWire } from '@stream/core';
import { batchAad, openJson, sealJson } from '@stream/crypto';
import type { SpaceKeyRing } from '@stream/identity';
import type { SyncHttp } from './http.js';
import { SyncHttpError } from './http.js';
import type { Op } from './ops.js';
import type {
  ExchangeRequest,
  ExchangeResponse,
  HandshakeRequest,
  HandshakeResponse,
  SyncTransport,
} from './protocol.js';

export interface ExchangeDiagnostics {
  /** Epochs present in the response that this device has no key for. */
  unreadableEpochs: number[];
  /** Batches the service refused, with its reason. */
  rejections: Array<{ id: string; reason: string }>;
  /** Highest epoch the account is using according to the service. */
  accountKeyEpoch: number;
  batchesSent: number;
  batchesReceived: number;
  lastAt: number;
}

export interface E2eeTransportOptions {
  http: SyncHttp;
  accountId: string;
  deviceId: string;
  /** A getter, not a value: key rotation must take effect without rebuilding. */
  ring: () => SpaceKeyRing;
  /** Ops per batch. Smaller batches bound the retry cost on a flaky link. */
  opsPerBatch?: number;
  now?: () => number;
}

interface BatchPayload {
  ops: Op[];
}

/** Outbound batch: the wire shape minus the fields the service fills in. */
type OutboundBatch = Omit<EncryptedBatch, 'deviceId' | 'createdAt'>;

export class MissingKeyEpochError extends Error {
  constructor(readonly epoch: number) {
    super(`no space key for epoch ${epoch}; a key grant from an authorized device is required`);
    this.name = 'MissingKeyEpochError';
  }
}

export class E2eeTransport implements SyncTransport {
  private readonly http: SyncHttp;
  private readonly accountId: string;
  private readonly deviceId: string;
  private readonly ring: () => SpaceKeyRing;
  private readonly opsPerBatch: number;
  private readonly now: () => number;
  private diagnostics: ExchangeDiagnostics;

  constructor(options: E2eeTransportOptions) {
    this.http = options.http;
    this.accountId = options.accountId;
    this.deviceId = options.deviceId;
    this.ring = options.ring;
    this.opsPerBatch = options.opsPerBatch ?? 200;
    this.now = options.now ?? (() => Date.now());
    this.diagnostics = {
      unreadableEpochs: [],
      rejections: [],
      accountKeyEpoch: 0,
      batchesSent: 0,
      batchesReceived: 0,
      lastAt: 0,
    };
  }

  get account(): string {
    return this.accountId;
  }

  get lastDiagnostics(): ExchangeDiagnostics {
    return this.diagnostics;
  }

  async handshake(request: HandshakeRequest): Promise<HandshakeResponse> {
    const response = await this.http.post<{ clocks: Record<string, number>; keyEpoch: number }>(
      '/v1/sync/handshake',
      { clocks: request.clocks },
    );
    this.diagnostics = {
      ...this.diagnostics,
      accountKeyEpoch: response.keyEpoch,
      lastAt: this.now(),
    };
    return { clocks: response.clocks };
  }

  async exchange(request: ExchangeRequest): Promise<ExchangeResponse> {
    const outbound = await this.sealOwnOps(request.ops);
    const response = await this.http.post<ExchangeWire>('/v1/sync/exchange', {
      clocks: request.clocks,
      batches: outbound,
    });

    const ops: Op[] = [];
    const unreadable = new Set<number>();
    const ring = this.ring();

    for (const batch of response.batches) {
      const key = ring.keys.get(batch.epoch);
      if (!key) {
        unreadable.add(batch.epoch);
        continue;
      }
      const payload = await openJson<BatchPayload>(
        key,
        { v: 1, epoch: batch.epoch, nonce: batch.nonce, ciphertext: batch.ciphertext },
        batchAad({
          accountId: this.accountId,
          deviceId: batch.deviceId,
          seqFrom: batch.seqFrom,
          seqTo: batch.seqTo,
          epoch: batch.epoch,
        }),
      );
      if (!payload || !Array.isArray(payload.ops)) {
        throw new SyncHttpError(0, 'bad_batch', `batch ${batch.id} carries no ops array`);
      }
      for (const op of payload.ops) {
        // The service is not trusted to keep authors straight: only accept ops
        // claiming the device the batch is filed under.
        if (op.deviceId === batch.deviceId) ops.push(op);
      }
    }

    this.diagnostics = {
      unreadableEpochs: [...unreadable],
      rejections: response.rejections ?? [],
      accountKeyEpoch: response.keyEpoch,
      batchesSent: outbound.length,
      batchesReceived: response.batches.length,
      lastAt: this.now(),
    };

    return {
      clocks: response.clocks,
      ops,
      accepted: response.accepted,
      rejected: response.rejected,
    };
  }

  /** Groups this device's ops into contiguous, encrypted batches. */
  private async sealOwnOps(ops: Op[]): Promise<OutboundBatch[]> {
    const mine = ops
      .filter((op) => op.deviceId === this.deviceId)
      .sort((left, right) => left.seq - right.seq);
    if (mine.length === 0) return [];

    const ring = this.ring();
    const epoch = ring.epoch;
    const key = ring.keys.get(epoch);
    if (!key) throw new MissingKeyEpochError(epoch);

    const runs: Op[][] = [];
    let current: Op[] = [];
    for (const op of mine) {
      const previous = current[current.length - 1];
      // A gap would let two batches claim overlapping ranges, which the service
      // refuses; split instead of guessing.
      if (previous && op.seq !== previous.seq + 1) {
        runs.push(current);
        current = [];
      }
      current.push(op);
      if (current.length >= this.opsPerBatch) {
        runs.push(current);
        current = [];
      }
    }
    if (current.length > 0) runs.push(current);

    const batches: OutboundBatch[] = [];
    for (const run of runs) {
      const first = run[0]!;
      const last = run[run.length - 1]!;
      const envelope = await sealJson(
        key,
        { ops: run } satisfies BatchPayload,
        batchAad({
          accountId: this.accountId,
          deviceId: this.deviceId,
          seqFrom: first.seq,
          seqTo: last.seq,
          epoch,
        }),
        epoch,
      );
      batches.push({
        // Deterministic id: a retried upload of the same range is the same batch,
        // so the service can deduplicate instead of storing it twice.
        id: `b_${this.deviceId}_${first.seq}_${last.seq}`,
        seqFrom: first.seq,
        seqTo: last.seq,
        epoch,
        nonce: envelope.nonce,
        ciphertext: envelope.ciphertext,
      });
    }
    return batches;
  }
}
