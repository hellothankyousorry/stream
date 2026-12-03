/**
 * Identifier generation.
 *
 * Stream uses UUIDv7 (RFC 9562) for every persisted entity because it gives us
 * three properties we need:
 *   1. Globally unique without coordination (offline-first, multi-device).
 *   2. Lexicographically sortable by creation time (cheap keyset pagination).
 *   3. Opaque to the user (no hostnames / device ids leaking into ids).
 *
 * Ids are generated locally on the device that creates the entity. The sync
 * layer never rewrites them.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const ID_PATTERN = UUID_RE;

export function isId(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

let lastTimestamp = -1;
let sequence = 0;

function randomHex(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buffer);
  let out = '';
  for (const byte of buffer) out += byte.toString(16).padStart(2, '0');
  return out;
}

/**
 * Generates a UUIDv7. Ordering is monotonic even when the wall clock stalls:
 * within the same millisecond a 12 bit counter is incremented, which keeps ids
 * sortable and avoids collisions in high-throughput loops (imports, sync apply).
 */
export function newId(now: number = Date.now()): string {
  if (now > lastTimestamp) {
    lastTimestamp = now;
    sequence = Math.floor(Math.random() * 0x400);
  } else {
    sequence = (sequence + 1) % 0x1000;
    if (sequence === 0) lastTimestamp += 1;
  }
  const time = lastTimestamp.toString(16).padStart(12, '0').slice(-12);
  const seq = sequence.toString(16).padStart(3, '0');
  const rand = randomHex(8);
  const variant = ((parseInt(rand.slice(0, 2), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return `${time.slice(0, 8)}-${time.slice(8, 12)}-7${seq}-${variant}${rand.slice(2, 4)}-${rand.slice(4, 16)}`;
}

/** Reset internal monotonic state. Test-only helper. */
export function __resetIdState(): void {
  lastTimestamp = -1;
  sequence = 0;
}
