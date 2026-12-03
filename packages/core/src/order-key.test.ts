import { describe, expect, it } from 'vitest';
import {
  OrderKeyError,
  orderKeyAfter,
  orderKeyBefore,
  orderKeyBetween,
  orderKeysFor,
} from '../src/order-key.js';

describe('order keys', () => {
  it('appends in increasing order', () => {
    const keys = orderKeysFor(50);
    for (let i = 1; i < keys.length; i += 1) {
      expect(keys[i]! > keys[i - 1]!).toBe(true);
    }
  });

  it('prepends in decreasing order', () => {
    let first: string | null = 'i';
    const produced: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      first = orderKeyBefore(first);
      produced.push(first);
    }
    for (let i = 1; i < produced.length; i += 1) {
      expect(produced[i]! < produced[i - 1]!).toBe(true);
    }
  });

  it('always returns a key strictly between the bounds', () => {
    const lower = 'b';
    const upper = 'd';
    for (let i = 0; i < 200; i += 1) {
      const key = orderKeyBetween(lower, upper);
      expect(key > lower).toBe(true);
      expect(key < upper).toBe(true);
      expect(key.length).toBeGreaterThan(0);
    }
  });

  it('survives 1000 random insertions without collisions or reordering', () => {
    const list: string[] = ['i'];
    const random = (() => {
      let seed = 42;
      return () => {
        seed = (seed * 1103515245 + 12345) % 2 ** 31;
        return seed / 2 ** 31;
      };
    })();

    for (let i = 0; i < 1000; i += 1) {
      const position = Math.floor(random() * (list.length + 1));
      const before = position === 0 ? null : list[position - 1]!;
      const after = position === list.length ? null : list[position]!;
      const key = orderKeyBetween(before, after);
      list.splice(position, 0, key);
    }

    expect(new Set(list).size).toBe(list.length);
    for (let i = 1; i < list.length; i += 1) {
      expect(list[i]! > list[i - 1]!).toBe(true);
    }
  });

  it('supports the empty list', () => {
    expect(orderKeyAfter(null)).toBe('i');
    expect(orderKeyBefore(null)).toBe('i');
  });

  it('refuses bounds that are already out of order', () => {
    expect(() => orderKeyBetween('d', 'b')).toThrow(OrderKeyError);
    expect(() => orderKeyBetween('b', 'b')).toThrow(OrderKeyError);
  });

  it('reports an unusable gap instead of silently corrupting order', () => {
    // A key that is a strict prefix of its successor leaves no room in between.
    expect(() => orderKeyBetween('a', 'a0')).toThrow(OrderKeyError);
  });

  it('produces keys that sort like the numbers they replace', () => {
    const keys = orderKeysFor(3);
    const inserted = orderKeyBetween(keys[0], keys[1]);
    expect([keys[0], inserted, keys[1], keys[2]].sort()).toEqual([
      keys[0],
      inserted,
      keys[1],
      keys[2]!,
    ]);
  });
});
