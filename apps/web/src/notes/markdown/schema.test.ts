/**
 * Compatibility proof for "a note is Markdown".
 *
 * The contract under test is not "the string never changes" — an editor that
 * only ever round-trips byte-identical input is a text editor, not a block
 * editor. The contract is:
 *
 *  1. nothing the user wrote disappears (text, formula source, cell contents,
 *     task state, code fence language, link destinations);
 *  2. normalisation is *idempotent*: opening and saving twice produces the same
 *     bytes as opening and saving once, so sync does not see phantom edits;
 *  3. the document tree survives a second parse unchanged, so what the reading
 *     view shows is what the editor meant.
 */
import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import {
  canonicalizeNoteMarkdown,
  isEmptyDocument,
  parseNoteMarkdown,
  serializeNoteDocument,
} from './schema.js';

/** Notes that must survive unchanged in meaning, whatever the formatting does. */
const CORPUS: Record<string, string> = {
  headings: '# 一级\n\n## 二级\n\n### 三级\n\n正文段落。',
  paragraphs: '第一段。\n\n第二段，带 **粗体**、*斜体*、~~删除线~~ 与 `行内代码`。',
  lists: '- 一\n- 二\n  - 二点一\n  - 二点二\n\n1. 甲\n2. 乙\n3. 丙',
  nestedOrdered: '1. 甲\n   1. 甲一\n   2. 甲二\n2. 乙',
  tasks: '- [ ] 未完成\n- [x] 已完成\n- [ ] 嵌套\n  - [x] 子任务',
  code: '```ts\nconst a: number = 1;\nconsole.log(a);\n```\n\n行内 `code` 结束。',
  quote: '> 引用一行\n> 第二行\n\n---',
  table: '| 列一 | 列二 |\n| --- | --- |\n| a | b |\n| c | d |',
  mathInline: '质能方程 $E = mc^2$ 在这里。',
  mathMultiple: '先 $a^2$ 再 $b^2$，最后 $a^2+b^2=c^2$。',
  mathBlock: '$$\n\\int_0^1 x^2 dx = \\frac{1}{3}\n$$',
  mathBlockInlineSource: '$$E=mc^2$$',
  externalLink: '[外部](https://example.com) 结束。',
  internalLink: '[内部笔记](stream://note/11111111-1111-1111-1111-111111111111)',
  attachmentImage: '![图](stream://attachment/22222222-2222-2222-2222-222222222222)',
  attachmentLink: '[合同.pdf](stream://attachment/33333333-3333-3333-3333-333333333333)',
  empty: '',
  whitespaceOnly: '   \n\n  ',
  mixed: [
    '# 标题',
    '',
    '段落 **加粗** 与 $a^2+b^2=c^2$。',
    '',
    '- [ ] 任务',
    '',
    '```js\nlet x = 1;\n```',
    '',
    '$$\n\\sum_{i=1}^n i\n$$',
    '',
    '> 引用',
  ].join('\n'),
  long: '一段很长的中文正文，用于验证长笔记不会在转换中被截断。'.repeat(60),
};

/** Every text character, in document order. */
function textOf(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? '';
  return (node.content ?? []).map(textOf).join('');
}

/** Every node type in the document, in document order. */
function typesOf(node: JSONContent): string[] {
  return [node.type ?? '', ...(node.content ?? []).flatMap(typesOf)];
}

/** Every node with its attributes, ignoring text (which is checked separately). */
function shapeOf(node: JSONContent): unknown {
  return {
    type: node.type,
    attrs: node.attrs ?? {},
    marks: (node.marks ?? []).map((mark) => mark.type),
    content: (node.content ?? []).map(shapeOf),
  };
}

describe('note markdown compatibility', () => {
  describe.each(Object.entries(CORPUS))('%s', (_name, markdown) => {
    it('keeps every character the user wrote', () => {
      const before = textOf(parseNoteMarkdown(markdown)).replace(/\s+/g, '');
      const after = textOf(parseNoteMarkdown(canonicalizeNoteMarkdown(markdown))).replace(
        /\s+/g,
        '',
      );
      expect(after).toBe(before);
    });

    it('keeps the block structure', () => {
      const first = parseNoteMarkdown(markdown);
      const second = parseNoteMarkdown(canonicalizeNoteMarkdown(markdown));
      // Whitespace-only input collapses to an empty document: an empty paragraph
      // carries no content to preserve, and keeping it would make every blank
      // note differ from every other blank note.
      if (canonicalizeNoteMarkdown(markdown) === '') {
        expect(isEmptyDocument(second)).toBe(true);
        return;
      }
      expect(typesOf(second)).toEqual(typesOf(first));
    });

    it('normalises idempotently', () => {
      const once = canonicalizeNoteMarkdown(markdown);
      const twice = canonicalizeNoteMarkdown(once);
      const thrice = canonicalizeNoteMarkdown(twice);
      expect(twice).toBe(once);
      expect(thrice).toBe(once);
    });

    it('does not drift on a second pass through the model', () => {
      const once = parseNoteMarkdown(canonicalizeNoteMarkdown(markdown));
      const twice = parseNoteMarkdown(canonicalizeNoteMarkdown(serializeNoteDocument(once)));
      expect(shapeOf(twice)).toEqual(shapeOf(once));
    });
  });

  it('keeps formula source exactly as typed', () => {
    const doc = parseNoteMarkdown('$$\\int_0^1 x^2 dx = \\frac{1}{3}$$');
    const block = doc.content?.[0];
    expect(block?.type).toBe('blockMath');
    expect(block?.attrs?.latex).toBe('\\int_0^1 x^2 dx = \\frac{1}{3}');
  });

  it('keeps inline formula source exactly as typed', () => {
    const doc = parseNoteMarkdown('质能方程 $E = mc^2$ 在这里。');
    const inline = doc.content?.[0]?.content?.find((node) => node.type === 'inlineMath');
    expect(inline?.attrs?.latex).toBe('E = mc^2');
  });

  it('treats prices as text, not as maths', () => {
    const markdown = '价格是 $5 和 $10 之间，$100$ 也不该变成公式。';
    const doc = parseNoteMarkdown(markdown);
    expect(typesOf(doc)).not.toContain('inlineMath');
    expect(canonicalizeNoteMarkdown(markdown)).toBe(markdown);
  });

  it('keeps a task item’s checked state', () => {
    const doc = parseNoteMarkdown('- [ ] 未完成\n- [x] 已完成');
    const items = doc.content?.[0]?.content ?? [];
    expect(items.map((item) => Boolean(item.attrs?.checked))).toEqual([false, true]);
  });

  it('keeps a fenced code block’s language', () => {
    const doc = parseNoteMarkdown('```ts\nlet a = 1;\n```');
    const code = doc.content?.[0];
    expect(code?.type).toBe('codeBlock');
    expect(code?.attrs?.language).toBe('ts');
  });

  it('keeps table cells in place', () => {
    const doc = parseNoteMarkdown('| 列一 | 列二 |\n| --- | --- |\n| a | b |\n| c | d |');
    const rows = doc.content?.[0]?.content ?? [];
    expect(rows).toHaveLength(3);
    expect(rows[0]?.content?.map((cell) => textOf(cell))).toEqual(['列一', '列二']);
    expect(rows[2]?.content?.map((cell) => textOf(cell))).toEqual(['c', 'd']);
  });

  it('keeps internal and attachment link destinations', () => {
    const doc = parseNoteMarkdown(
      '[笔记](stream://note/11111111-1111-1111-1111-111111111111) ![图](stream://attachment/22222222-2222-2222-2222-222222222222)',
    );
    const paragraph = doc.content?.[0];
    const link = paragraph?.content?.find((node) => node.marks?.some((m) => m.type === 'link'));
    expect(link?.marks?.[0]?.attrs?.href).toBe(
      'stream://note/11111111-1111-1111-1111-111111111111',
    );
    const image = paragraph?.content?.find((node) => node.type === 'image');
    expect(image?.attrs?.src).toBe('stream://attachment/22222222-2222-2222-2222-222222222222');
  });

  it('treats raw HTML as literal text instead of markup', () => {
    // Stream notes do not execute HTML: a note pasted from a web page must not
    // be able to inject a script into the reading view. The characters survive,
    // the tags do not become elements.
    const markdown = '<div>原始 HTML</div>';
    const doc = parseNoteMarkdown(markdown);
    expect(typesOf(doc)).not.toContain('html');
    expect(canonicalizeNoteMarkdown(markdown)).toBe('&lt;div&gt;原始 HTML&lt;/div&gt;');
  });

  it('recognises an empty document', () => {
    expect(isEmptyDocument(parseNoteMarkdown(''))).toBe(true);
    expect(isEmptyDocument(parseNoteMarkdown('   \n\n  '))).toBe(true);
    expect(isEmptyDocument(parseNoteMarkdown('字'))).toBe(false);
    expect(isEmptyDocument(parseNoteMarkdown('---'))).toBe(false);
  });
});
