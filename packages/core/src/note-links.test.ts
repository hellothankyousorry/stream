/**
 * Internal-link and excerpt rules.
 *
 * The cases below are the ones that have actually gone wrong in editors like
 * this: links inside fenced code counted as real, `[[Title]]` assumed to be
 * stored verbatim, and previews leaking Markdown syntax into the list.
 */
import { describe, expect, it } from 'vitest';
import {
  noteLink,
  noteIdFromUrl,
  extractNoteLinks,
  noteExcerpt,
  linksTo,
  stripCode,
} from './note-links.js';

const A = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const B = '0190a1b2-c3d4-7e5f-9a9b-0c1d2e3f4a5c';

describe('noteLink', () => {
  it('produces a Markdown link carrying the node id', () => {
    expect(noteLink(A, '读书笔记')).toBe(`[读书笔记](stream://note/${A})`);
  });

  it('escapes a bracket in the label instead of breaking the link', () => {
    const link = noteLink(A, 'a ] b');
    expect(link).toBe(`[a \\] b](stream://note/${A})`);
    expect(extractNoteLinks(link)).toEqual([{ id: A, label: 'a ] b' }]);
  });

  it('falls back to a placeholder label rather than an empty one', () => {
    expect(noteLink(A, '   ')).toContain('[未命名笔记]');
  });
});

describe('noteIdFromUrl', () => {
  it('accepts a note URL', () => {
    expect(noteIdFromUrl(`stream://note/${A}`)).toBe(A);
  });

  it('rejects other schemes, other kinds and malformed ids', () => {
    expect(noteIdFromUrl(`stream://node/${A}`)).toBeNull();
    expect(noteIdFromUrl('https://example.com')).toBeNull();
    expect(noteIdFromUrl('stream://note/not-an-id')).toBeNull();
  });
});

describe('extractNoteLinks', () => {
  it('finds links in order, once each', () => {
    const text = `先看 ${noteLink(A, '一')}，再看 ${noteLink(B, '二')}，又回到 ${noteLink(A, '一')}。`;
    expect(extractNoteLinks(text)).toEqual([
      { id: A, label: '一' },
      { id: B, label: '二' },
    ]);
  });

  it('ignores links inside fenced code blocks', () => {
    const text = ['正文里没有链接。', '```md', noteLink(A, '示例'), '```'].join('\n');
    expect(extractNoteLinks(text)).toEqual([]);
  });

  it('ignores a fence closed with a different character', () => {
    // ``` opened, ~~~ does not close it: the link is still inside code.
    const text = ['```', '~~~', noteLink(A, '仍在代码里'), '```'].join('\n');
    expect(extractNoteLinks(text)).toEqual([]);
  });

  it('ignores inline code spans', () => {
    expect(extractNoteLinks(`语法是 \`${noteLink(A, '示例')}\` 这样。`)).toEqual([]);
  });

  it('understands autolinks', () => {
    expect(extractNoteLinks(`见 <stream://note/${A}>`)).toEqual([{ id: A, label: '' }]);
  });

  it('is case-insensitive about the id and normalises it', () => {
    const upper = A.toUpperCase();
    expect(extractNoteLinks(`[x](stream://note/${upper})`)[0]?.id).toBe(A);
  });
});

describe('stripCode', () => {
  it('keeps line structure so offsets stay comparable', () => {
    const text = ['a', '```', 'b', '```', 'c'].join('\n');
    expect(stripCode(text).split('\n')).toHaveLength(5);
  });

  it('removes inline spans without joining the words around them', () => {
    expect(stripCode('前 `code` 后')).toContain('前 ');
    expect(stripCode('前 `code` 后')).toContain(' 后');
  });
});

describe('linksTo', () => {
  it('answers the backlink question without allocating a list', () => {
    expect(linksTo(`见 ${noteLink(A, '目标')}`, A)).toBe(true);
    expect(linksTo(`见 ${noteLink(A, '目标')}`, B)).toBe(false);
  });
});

describe('noteExcerpt', () => {
  it('drops syntax and keeps the words', () => {
    const text = ['# 标题', '', '**重点** 与 `code`，还有 [链接](https://example.com)。'].join(
      '\n',
    );
    expect(noteExcerpt(text)).toBe('标题 重点 与 code，还有 链接。');
  });

  it('drops images and table rules entirely', () => {
    const text = ['![图](stream://attachment/x)', '| a | b |', '| --- | --- |', '| 1 | 2 |'].join(
      '\n',
    );
    expect(noteExcerpt(text)).not.toContain('attachment');
    expect(noteExcerpt(text)).not.toContain('---');
  });

  it('truncates at a character boundary with an ellipsis', () => {
    const out = noteExcerpt('一'.repeat(120), 20);
    expect(out).toHaveLength(21);
    expect(out.endsWith('…')).toBe(true);
  });

  it('returns an empty string for an empty note', () => {
    expect(noteExcerpt('   \n\n')).toBe('');
  });
});
