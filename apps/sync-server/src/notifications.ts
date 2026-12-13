/**
 * Who is listening for "your account changed".
 *
 * A plain in-memory map, because the service is a single process with a single
 * SQLite file (see `server.ts`). If it ever becomes multi-instance this is the
 * one thing that must move to a shared channel — and the only symptom of
 * forgetting would be "push works on one node", which is why the constraint is
 * written down here rather than assumed.
 *
 * A subscription carries no data and no cursor. It exists so a device that is
 * already connected does not have to wait for its next poll.
 */
export interface NotificationSubscriber {
  accountId: string;
  deviceId: string;
  /** Writes one `event: changed` frame. Must not throw. */
  send(payload: { at: number; from: string }): void;
  /** Ends the stream so `server.close()` can finish. */
  close(): void;
}

export class NotificationHub {
  private readonly byAccount = new Map<string, Set<NotificationSubscriber>>();

  add(subscriber: NotificationSubscriber): void {
    const set = this.byAccount.get(subscriber.accountId) ?? new Set();
    set.add(subscriber);
    this.byAccount.set(subscriber.accountId, set);
  }

  remove(subscriber: NotificationSubscriber): void {
    const set = this.byAccount.get(subscriber.accountId);
    if (!set) return;
    set.delete(subscriber);
    if (set.size === 0) this.byAccount.delete(subscriber.accountId);
  }

  /**
   * Tells every other device on the account that something was written.
   *
   * The sender is skipped on purpose: it already knows, and echoing back would
   * make every push produce one useless round trip.
   */
  publish(accountId: string, from: string, at: number): number {
    const set = this.byAccount.get(accountId);
    if (!set) return 0;
    let delivered = 0;
    for (const subscriber of set) {
      if (subscriber.deviceId === from) continue;
      try {
        subscriber.send({ at, from });
        delivered += 1;
      } catch {
        // A broken pipe is the client's problem; the polling fallback covers it.
        this.remove(subscriber);
      }
    }
    return delivered;
  }

  /** Drops a revoked device's streams so it stops learning about activity. */
  closeDevice(deviceId: string): number {
    let closed = 0;
    for (const [accountId, set] of this.byAccount) {
      for (const subscriber of [...set]) {
        if (subscriber.deviceId !== deviceId) continue;
        set.delete(subscriber);
        closed += 1;
        subscriber.close();
      }
      if (set.size === 0) this.byAccount.delete(accountId);
    }
    return closed;
  }

  /**
   * Ends every stream. Called before `server.close()`, which otherwise waits for
   * long-lived connections and never resolves.
   */
  closeAll(): void {
    for (const set of this.byAccount.values()) {
      for (const subscriber of [...set]) subscriber.close();
    }
    this.byAccount.clear();
  }

  get size(): number {
    let total = 0;
    for (const set of this.byAccount.values()) total += set.size;
    return total;
  }
}
