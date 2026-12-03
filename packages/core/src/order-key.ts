/**
 * Fractional ordering keys.
 *
 * Every ordered collection (space children, nodes inside a space, feed items)
 * stores an opaque `orderKey` instead of an integer position. Inserting between
 * two neighbours only writes one row, which matters for local-first sync:
 * an integer position would force a rewrite (and therefore a conflict) of every
 * sibling on each insert.
 *
 * Keys are base-36 lowercase strings compared with plain `<`. The generator
 * never emits a key that ends with the lowest digit, which keeps the space
 * between two neighbours non-empty for realistic edit patterns.
 *
 * When a gap genuinely cannot be subdivided (a key is a strict prefix of its
 * successor, which only happens after external/imported data), the generator
 * throws `OrderKeyError` and the caller is expected to re-balance the list.
 */

export const ORDER_DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
const BASE = ORDER_DIGITS.length;

export class OrderKeyError extends Error {
  constructor(
    message: string,
    readonly lower: string | null,
    readonly upper: string | null,
  ) {
    super(message);
    this.name = 'OrderKeyError';
  }
}

export function compareOrderKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function digitAt(value: string, index: number): number {
  if (index >= value.length) return -1;
  return ORDER_DIGITS.indexOf(value.charAt(index));
}

function digitChar(index: number): string {
  return ORDER_DIGITS.charAt(index);
}

/**
 * Returns a key `k` such that `lower < k < upper`.
 * `null`/`undefined` bounds are open. The result is never empty.
 */
export function orderKeyBetween(lower?: string | null, upper?: string | null): string {
  const low = lower ?? '';
  const high = upper ?? null;

  if (high !== null && low !== '' && low >= high) {
    throw new OrderKeyError(
      `lower bound "${low}" must sort before upper bound "${high}"`,
      low,
      high,
    );
  }

  // First position where the two bounds diverge.
  let index = 0;
  while (index < low.length && high !== null && index < high.length && low[index] === high[index]) {
    index += 1;
  }

  const prefix = low.slice(0, index);
  const lowDigit = digitAt(low, index);
  const highDigit = high === null ? BASE : index < high.length ? digitAt(high, index) : BASE;

  // Inserting before everything at this depth (no lower bound at this position).
  // The lowest digit is never emitted directly, so repeated prepends keep room.
  if (lowDigit === -1) {
    if (highDigit >= 2) {
      return prefix + digitChar(Math.max(1, Math.floor(highDigit / 2)));
    }
    if (highDigit === 1) {
      return prefix + digitChar(0) + orderKeyBetween(null, null);
    }
    const rest = high === null ? '' : high.slice(index + 1);
    if (rest === '') {
      throw new OrderKeyError(
        `no order key exists between "${low}" and "${high ?? 'end'}"`,
        lower ?? null,
        high,
      );
    }
    return prefix + digitChar(0) + orderKeyBetween(null, rest);
  }

  // There is room for a digit strictly between the bounds at this position.
  if (highDigit - lowDigit > 1) {
    const mid = Math.floor((lowDigit + highDigit) / 2);
    return prefix + digitChar(mid);
  }

  // Adjacent digits: keep the lower bound's digit and subdivide its tail.
  if (lowDigit >= 0) {
    const tail = low.slice(index + 1);
    const tailUpper = high === null ? null : high.slice(index + 1) || null;
    return prefix + digitChar(lowDigit) + orderKeyBetween(tail || null, tailUpper);
  }

  throw new OrderKeyError(
    `no order key exists between "${low}" and "${high ?? 'end'}"`,
    lower ?? null,
    high,
  );
}

/** Key for appending at the end of a list whose current last key is `last`. */
export function orderKeyAfter(last?: string | null): string {
  if (!last) return 'i';
  return orderKeyBetween(last, null);
}

/** Key for prepending before a list whose current first key is `first`. */
export function orderKeyBefore(first?: string | null): string {
  if (!first) return 'i';
  // Pick a digit below the first digit, or extend if it is already the lowest.
  const firstDigit = ORDER_DIGITS.indexOf(first.charAt(0));
  if (firstDigit > 1) return digitChar(Math.floor(firstDigit / 2));
  return orderKeyBetween(null, first);
}

/** Evenly spaced keys for `count` items, used when (re)building a list. */
export function orderKeysFor(count: number): string[] {
  const keys: string[] = [];
  let previous: string | null = null;
  for (let i = 0; i < count; i += 1) {
    previous = orderKeyAfter(previous);
    keys.push(previous);
  }
  return keys;
}
