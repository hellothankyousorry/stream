import { advanceClock, type Op, type VectorClock, validateOp } from './ops.js';
import type { ExchangeResponse, SyncTransport } from './protocol.js';

/**
 * In-memory stand-in for a sync endpoint.
 *
 * It exists so the protocol and the conflict-resolution tests run without a
 * server, and so `npm run sync:demo` can show a three-device convergence in the
 * terminal. A production endpoint implements the same `SyncTransport` interface
 * over HTTP and stores ops per account.
 */
export class SyncHub {
  private readonly ops: Op[] = [];
  private readonly seen = new Set<string>();
  private clocks: VectorClock = {};

  /** Appends ops idempotently. Duplicates are accepted but stored once. */
  receive(ops: Op[]): { accepted: number; rejected: number } {
    let accepted = 0;
    let rejected = 0;
    for (const op of ops) {
      try {
        validateOp(op);
      } catch {
        rejected += 1;
        continue;
      }
      if (this.seen.has(op.id)) {
        accepted += 1;
        continue;
      }
      this.seen.add(op.id);
      this.ops.push(op);
      this.clocks = advanceClock(this.clocks, op);
      accepted += 1;
    }
    return { accepted, rejected };
  }

  /** Ops the client is missing, given its vector clock. */
  opsSince(clocks: VectorClock): Op[] {
    return this.ops.filter((op) => op.seq > (clocks[op.deviceId] ?? 0));
  }

  vectorClock(): VectorClock {
    return { ...this.clocks };
  }

  get length(): number {
    return this.ops.length;
  }
}

export function createHubTransport(hub: SyncHub): SyncTransport {
  return {
    async handshake() {
      return { clocks: hub.vectorClock() };
    },
    async exchange(request): Promise<ExchangeResponse> {
      const { accepted, rejected } = hub.receive(request.ops);
      const ops = hub.opsSince(request.clocks);
      return { clocks: hub.vectorClock(), ops, accepted, rejected };
    },
  };
}

/** Transport that simulates an offline device: every call fails. */
export function createOfflineTransport(error = new Error('offline')): SyncTransport {
  const fail = async () => {
    throw error;
  };
  return { handshake: fail, exchange: fail };
}
