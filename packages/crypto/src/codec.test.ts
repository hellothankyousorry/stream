import { describe, expect, it } from 'vitest';
import { fromBase64Url, fromHex, fromUtf8, toBase64Url, toHex, toUtf8 } from './codec.js';

describe('base64url', () => {
  it('matches known vectors', () => {
    expect(toBase64Url(toUtf8('hello'))).toBe('aGVsbG8');
    expect(toBase64Url(new Uint8Array([0xff, 0xfe]))).toBe('__4');
    expect(toBase64Url(new Uint8Array([]))).toBe('');
    expect(fromUtf8(fromBase64Url('aGVsbG8'))).toBe('hello');
  });

  it('round-trips every length without padding', () => {
    for (let length = 0; length <= 64; length += 1) {
      const bytes = new Uint8Array(length);
      for (let index = 0; index < length; index += 1) bytes[index] = (index * 37 + length) & 0xff;
      const encoded = toBase64Url(bytes);
      expect(encoded).not.toContain('=');
      expect([...fromBase64Url(encoded)]).toEqual([...bytes]);
    }
  });

  it('agrees with the reference implementation in node', () => {
    for (let length = 1; length <= 40; length += 1) {
      const bytes = new Uint8Array(length);
      for (let index = 0; index < length; index += 1) bytes[index] = (index * 97 + 13) & 0xff;
      expect(toBase64Url(bytes)).toBe(Buffer.from(bytes).toString('base64url'));
    }
  });

  it('rejects characters outside the alphabet instead of guessing', () => {
    expect(() => fromBase64Url('abc+def')).toThrow(/base64url/);
    expect(() => fromBase64Url('abc/def')).toThrow(/base64url/);
  });
});

describe('hex', () => {
  it('round-trips and rejects malformed input', () => {
    expect(toHex(new Uint8Array([0x00, 0x0f, 0xff]))).toBe('000fff');
    expect([...fromHex('000fff')]).toEqual([0, 15, 255]);
    expect(() => fromHex('abc')).toThrow(/hexadecimal/);
    expect(() => fromHex('zz')).toThrow(/hexadecimal/);
  });
});
