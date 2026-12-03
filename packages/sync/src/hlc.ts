/**
 * Hybrid Logical Clock (HLC).
 *
 * Stream needs a total order over edits that (a) respects causality, (b) stays
 * meaningful when devices are offline for days, and (c) does not require a
 * server. Wall clocks alone fail (b) and (c); Lamport clocks alone lose the
 * ability to explain "which edit is newer" to a human.
 *
 * HLC combines both: `wall` tracks the highest physical time seen, `counter`
 * breaks ties inside the same millisecond, and `deviceId` breaks ties between
 * devices so that comparison is a *deterministic total order*.
 *
 * Clock skew is tolerated: a device that is far ahead only pulls everyone
 * forward, it never loses its own writes (see sync tests for the skewed-clock
 * scenario).
 */

export interface Hlc {
  wall: number;
  counter: number;
  deviceId: string;
}

const WALL_DIGITS = 15;
const COUNTER_DIGITS = 6;

/** Encodes an HLC into a fixed-width string so SQL ordering matches logical ordering. */
export function encodeHlc(hlc: Hlc): string {
  return `${String(hlc.wall).padStart(WALL_DIGITS, '0')}-${String(hlc.counter).padStart(
    COUNTER_DIGITS,
    '0',
  )}-${hlc.deviceId}`;
}

export function decodeHlc(encoded: string): Hlc {
  const firstDash = encoded.indexOf('-');
  const secondDash = encoded.indexOf('-', firstDash + 1);
  if (firstDash < 0 || secondDash < 0) throw new Error(`malformed hlc: ${encoded}`);
  return {
    wall: Number(encoded.slice(0, firstDash)),
    counter: Number(encoded.slice(firstDash + 1, secondDash)),
    deviceId: encoded.slice(secondDash + 1),
  };
}

/** Deterministic total order. Negative when `a` happened before `b`. */
export function compareHlc(a: string, b: string): number {
  if (a === b) return 0;
  const left = decodeHlc(a);
  const right = decodeHlc(b);
  if (left.wall !== right.wall) return left.wall < right.wall ? -1 : 1;
  if (left.counter !== right.counter) return left.counter < right.counter ? -1 : 1;
  return left.deviceId < right.deviceId ? -1 : 1;
}

export interface HlcClockOptions {
  deviceId: string;
  now?: () => number;
}

/**
 * A per-process clock. One instance per device; the last issued value is
 * persisted by the storage layer so restarts cannot go backwards.
 */
export class HlcClock {
  private wall = 0;
  private counter = 0;

  constructor(private readonly options: HlcClockOptions) {}

  private now(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  get deviceId(): string {
    return this.options.deviceId;
  }

  /** Restores persisted state after a restart. */
  observe(encoded: string): void {
    const remote = decodeHlc(encoded);
    this.absorb(remote);
  }

  /** Issues the next HLC for a local write. */
  issue(): Hlc {
    const physical = this.now();
    if (physical > this.wall) {
      this.wall = physical;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
    return { wall: this.wall, counter: this.counter, deviceId: this.options.deviceId };
  }

  /** Updates the clock after receiving a remote op; returns the merged HLC. */
  receive(remote: Hlc): Hlc {
    this.absorb(remote);
    return { wall: this.wall, counter: this.counter, deviceId: this.options.deviceId };
  }

  last(): Hlc {
    return { wall: this.wall, counter: this.counter, deviceId: this.options.deviceId };
  }

  private absorb(remote: Hlc): void {
    const physical = this.now();
    const nextWall = Math.max(physical, this.wall, remote.wall);
    if (nextWall === this.wall && nextWall === remote.wall) {
      this.counter = Math.max(this.counter, remote.counter) + 1;
    } else if (nextWall === this.wall) {
      this.counter += 1;
    } else if (nextWall === remote.wall) {
      this.counter = remote.counter + 1;
    } else {
      this.counter = 0;
    }
    this.wall = nextWall;
  }
}
