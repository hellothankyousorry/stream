import { describe, expect, it } from 'vitest';
import { closedShorthand, expandShorthand, matchNoteTitles, openShorthand } from './links.js';

const A = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const B = '0190a1b2-c3d4-7e5f-9a9b-0c1d2e3f4a5c';

describe('openShorthand', () => {
  it('finds an open [[ while typing', () => {
    const text = '见 [[读书';
    expect(openShorthand(text, text.length)).toEqual({
      start: 2,
      end: text.length,
      query: '读书',
    });
  });

  it('is null when there is no opening bracket', () => {
    expect(openShorthand('普通文本', 4)).toBeNull();
  });

  it('ignores a shorthand that is already closed', () => {
    const text = '[[读书]] 之后';
    expect(openShorthand(text, text.indexOf('之后'))).toBeNull();
  });

  it('treats a space as escaping the shorthand', () => {
    expect(openShorthand('[[a b', 5)).toBeNull();
  });
});

describe('closedShorthand', () => {
  it('finds the shorthand the cursor just closed', () => {
    const text = '见 [[读书]]';
    expect(closedShorthand(text, text.length)).toEqual({
      start: 2,
      end: text.length,
      query: '读书',
    });
  });

  it('returns null without a closing pair', () => {
    expect(closedShorthand('[[读书', 4)).toBeNull();
  });
});

describe('matchNoteTitles', () => {
  const notes = [
    { id: A, title: '读书笔记' },
    { id: B, title: '读书记录' },
    { id: 'c', title: '工作计划' },
  ];

  it('ranks exact, then prefix, then substring', () => {
    const exact = { id: 'x', title: '读书' };
    const all = [exact, ...notes];
    const out = matchNoteTitles('读书', all);
    expect(out[0]).toBe(exact);
    expect(out.slice(1).map((n) => n.title)).toEqual(['读书笔记', '读书记录']);
  });

  it('matches case-insensitively', () => {
    expect(matchNoteTitles('读书', notes).length).toBe(2);
  });

  it('returns the first few when the query is empty', () => {
    expect(matchNoteTitles('', notes, 2).length).toBe(2);
  });
});

describe('expandShorthand', () => {
  it('rewrites [[Title]] to a portable Markdown link', () => {
    const text = '见 [[读书笔记]]。';
    const match = closedShorthand(text, text.indexOf(']]') + 2)!;
    const { text: next, cursor } = expandShorthand(text, match, A, '读书笔记');
    expect(next).toBe(`见 [读书笔记](stream://note/${A})。`);
    expect(cursor).toBe(next.length - 1);
  });

  it('escapes a label bracket', () => {
    // The label is what gets escaped, independently of how the shorthand was
    // found — a title containing `]` must not break the emitted link.
    const text = '前缀[[查询]]后缀';
    const { text: next } = expandShorthand(text, { start: 2, end: 6, query: '查询' }, A, 'a ] b');
    expect(next).toContain('[a \\] b]');
  });
});
