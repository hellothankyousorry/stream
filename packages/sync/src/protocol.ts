import type { ApplySummary } from './merge.js';
import type { Op, VectorClock } from './ops.js';
import { mergeClocks } from './ops.js';

export interface HandshakeRequest {
  deviceId: string;
  clocks: VectorClock;
}

export interface HandshakeResponse {
  /** What the peer already has. Lets us compute a minimal outbound batch. */
  clocks: VectorClock;
}

export interface ExchangeRequest {
  deviceId: string;
  clocks: VectorClock;
  ops: Op[];
}

export interface ExchangeResponse {
  clocks: VectorClock;
  ops: Op[];
  accepted: number;
  rejected: number;
}

/**
 * The only thing the sync engine needs from the network.
 *
 * Deliberately dumb: a transport moves opaque op batches. HTTP, WebSocket, a
 * WebRTC data channel, a USB drive or a folder of JSON files all implement the
 * same two calls, which keeps the sync logic testable without a server and keeps
 * us free to change hosting later (ADR-0007).
 */
export interface SyncTransport {
  handshake(request: HandshakeRequest): Promise<HandshakeResponse>;
  exchange(request: ExchangeRequest): Promise<ExchangeResponse>;
}

export interface SyncStore {
  vectorClock(): VectorClock;
  opsSince(clocks: VectorClock): Op[];
  applyRemote(ops: Op[]): ApplySummary;
}

export interface SyncReport {
  pushed: number;
  applied: number;
  ignored: number;
  remoteClocks: VectorClock;
  at: number;
}

/**
 * One sync round:
 *   1. ask the peer what it already has,
 *   2. send only what it is missing,
 *   3. apply what it sends back.
 *
 * Push and pull happen in the same round trip so that two devices editing the
 * same field converge in one exchange instead of ping-ponging.
 */
export class SyncEngine {
  constructor(
    private readonly options: {
      deviceId: string;
      transport: SyncTransport;
      store: SyncStore;
      now?: () => number;
      onError?: (error: unknown) => void;
    },
  ) {}

  get deviceId(): string {
    return this.options.deviceId;
  }

  async sync(): Promise<SyncReport> {
    const { transport, store, deviceId } = this.options;
    const localClocks = store.vectorClock();

    const remote = await transport.handshake({ deviceId, clocks: localClocks });
    const outbound = store.opsSince(remote.clocks);

    const response = await transport.exchange({
      deviceId,
      clocks: localClocks,
      ops: outbound,
    });

    const summary = store.applyRemote(response.ops);

    return {
      pushed: outbound.length,
      applied: summary.applied,
      ignored: summary.ignored,
      remoteClocks: mergeClocks(response.clocks, remote.clocks),
      at: this.options.now ? this.options.now() : Date.now(),
    };
  }
}
