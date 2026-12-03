/**
 * Encoding helpers.
 *
 * These are deliberately synchronous and dependency free: they are pure data
 * formatting (not security primitives), and keeping them sync means the
 * envelope serialisation can stay sync instead of forcing every caller into an
 * async chain. Correctness is anchored by known-answer tests in codec.test.ts.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const LOOKUP: Record<string, number> = {};
for (let index = 0; index < ALPHABET.length; index += 1) LOOKUP[ALPHABET[index]!] = index;

/** base64url without padding — the encoding used by WebAuthn and our wire format. */
export function toBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] ?? 0;
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    out += ALPHABET[a >> 2];
    out += ALPHABET[((a & 0x03) << 4) | ((b ?? 0) >> 4)];
    if (b !== undefined) out += ALPHABET[((b & 0x0f) << 2) | ((c ?? 0) >> 6)];
    if (c !== undefined) out += ALPHABET[c & 0x3f];
  }
  return out;
}

export function fromBase64Url(value: string): Uint8Array {
  const normalised = value.replace(/=+$/, '');
  if (/[^A-Za-z0-9_-]/.test(normalised)) {
    throw new Error('value is not base64url');
  }
  const bytes = new Uint8Array(Math.floor((normalised.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (const char of normalised) {
    const digit = LOOKUP[char];
    if (digit === undefined) throw new Error('value is not base64url');
    buffer = (buffer << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[index] = (buffer >> bits) & 0xff;
      index += 1;
    }
  }
  return bytes.subarray(0, index);
}

export function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

export function fromHex(value: string): Uint8Array {
  if (value.length % 2 !== 0 || /[^0-9a-fA-F]/.test(value)) {
    throw new Error('value is not hexadecimal');
  }
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toUtf8(value: string): Uint8Array {
  return encoder.encode(value);
}

export function fromUtf8(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

/** Concatenates byte arrays; used to build canonical associated data. */
export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
