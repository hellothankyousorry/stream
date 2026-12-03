import { describe, expect, it } from 'vitest';
import { compareHlc, decodeHlc, encodeHlc, HlcClock, type Hlc } from '../src/hlc.js';

const hlc = (wall: number, counter: number, deviceId = 'a'): Hlc => ({ wall, counter, deviceId });

describe('hlc encoding', () => {
  it('round-trips', () => {
    const value = hlc(1_700_000_000_123, 7, 'device-a');
    expect(decodeHlc(encodeHlc(value))).toEqual(value);
  });

  it('sorts by text exactly like by time', () => {
    const earlier = encodeHlc(hlc(1_700_000_000_000, 9));
    const later = encodeHlc(hlc(1_700_000_000_001, 0));
    expect(earlier < later).toBe(true);
    expect(compareHlc(earlier, later)).toBe(-1);
  });

  it('breaks ties between devices deterministically', () => {
    const a = encodeHlc(hlc(100, 0, 'device-a'));
    const b = encodeHlc(hlc(100, 0, 'device-b'));
    expect(compareHlc(a, b)).toBe(-1);
    expect(compareHlc(b, a)).toBe(1);
    expect(compareHlc(a, a)).toBe(0);
  });

  it('rejects malformed values', () => {
    expect(() => decodeHlc('nonsense')).toThrow();
  });
});

describe('HlcClock', () => {
  it('advances with the wall clock', () => {
    let now = 1000;
    const clock = new HlcClock({ deviceId: 'a', now: () => now });
    const first = clock.issue();
    now = 2000;
    const second = clock.issue();
    expect(first.wall).toBe(1000);
    expect(second.wall).toBe(2000);
    expect(second.counter).toBe(0);
  });

  it('increments the counter inside one millisecond', () => {
    const clock = new HlcClock({ deviceId: 'a', now: () => 1000 });
    const values = [clock.issue(), clock.issue(), clock.issue()];
    expect(values.map((v) => v.counter)).toEqual([0, 1, 2]);
  });

  it('never goes backwards when the wall clock jumps back', () => {
    let now = 5000;
    const clock = new HlcClock({ deviceId: 'a', now: () => now });
    const first = clock.issue();
    now = 1000; // user changed the system time
    const second = clock.issue();
    expect(second.wall).toBe(first.wall);
    expect(second.counter).toBeGreaterThan(first.counter);
  });

  it('adopts a remote clock and stays ahead of it', () => {
    const local = new HlcClock({ deviceId: 'a', now: () => 1000 });
    const remote: Hlc = hlc(9000, 3, 'b');
    const merged = local.receive(remote);
    expect(merged.wall).toBe(9000);
    expect(merged.counter).toBeGreaterThan(3);
    expect(compareHlc(encodeHlc(merged), encodeHlc(remote))).toBe(1);
  });

  it('keeps issuing values greater than everything it has seen', () => {
    const clock = new HlcClock({ deviceId: 'a', now: () => 1000 });
    let max = encodeHlc(hlc(0, 0, 'a'));
    for (let i = 0; i < 1000; i += 1) {
      const next = encodeHlc(clock.issue());
      expect(compareHlc(next, max)).toBe(1);
      max = next;
    }
  });

  it('restores a persisted value without regressing', () => {
    const clock = new HlcClock({ deviceId: 'a', now: () => 10 });
    clock.observe(encodeHlc(hlc(50_000, 0, 'a')));
    const next = clock.issue();
    expect(next.wall).toBe(50_000);
    expect(next.counter).toBeGreaterThan(0);
  });
});
