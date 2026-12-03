import { describe, expect, it } from 'vitest';
import { __resetIdState, isId, newId } from '../src/ids.js';

describe('ids', () => {
  it('generates RFC 9562 UUIDv7 values', () => {
    const id = newId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(isId(id)).toBe(true);
  });

  it('is monotonic for ids created in a burst', () => {
    __resetIdState();
    const ids = Array.from({ length: 5000 }, () => newId());
    for (let i = 1; i < ids.length; i += 1) {
      expect(ids[i]! > ids[i - 1]!).toBe(true);
    }
  });

  it('keeps ordering when the wall clock stalls', () => {
    __resetIdState();
    const fixed = 1_700_000_000_000;
    const a = newId(fixed);
    const b = newId(fixed);
    const c = newId(fixed);
    expect(a < b && b < c).toBe(true);
  });

  it('does not collide across 20k ids', () => {
    __resetIdState();
    const seen = new Set<string>();
    for (let i = 0; i < 20_000; i += 1) seen.add(newId());
    expect(seen.size).toBe(20_000);
  });

  it('rejects non-uuid input', () => {
    expect(isId('not-an-id')).toBe(false);
    expect(isId(undefined)).toBe(false);
  });
});
