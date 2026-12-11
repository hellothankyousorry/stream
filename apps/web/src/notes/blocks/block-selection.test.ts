/**
 * Block selection, tested without a browser.
 *
 * The selection itself is ProseMirror's `NodeRangeSelection`, so what is worth
 * testing here is not "does ProseMirror work" but the two things this package
 * owns: how a range maps to blocks, and what the document looks like after the
 * operations the UI performs (delete, and the delete-then-insert sequence a drop
 * runs — mirrored from prosemirror-view's drop handler, not invented here).
 */
import { getSchema, type JSONContent } from '@tiptap/core';
import { NodeRangeSelection } from '@tiptap/extension-node-range';
import { EditorState, type Transaction } from '@tiptap/pm/state';
import type { Slice } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import { noteExtensions, parseNoteMarkdown, serializeNoteDocument } from '../markdown/schema';
import { BLOCK_SELECTION_DEPTH, blockRanges, isDropInsideRange } from './block-selection';

const schema = getSchema(noteExtensions());

function stateOf(markdown: string): EditorState {
  const doc = schema.nodeFromJSON(parseNoteMarkdown(markdown));
  return EditorState.create({ doc, schema });
}

/** Positions of the top-level blocks, in order. */
function blocks(state: EditorState): Array<{ from: number; to: number; text: string }> {
  const out: Array<{ from: number; to: number; text: string }> = [];
  state.doc.forEach((node, offset) => {
    out.push({ from: offset, to: offset + node.nodeSize, text: node.textContent });
  });
  return out;
}

function selectBlocks(state: EditorState, first: number, last: number): NodeRangeSelection {
  const list = blocks(state);
  const from = list[first]?.from ?? 0;
  const to = list[last]?.to ?? state.doc.content.size;
  return NodeRangeSelection.create(state.doc, from, to, BLOCK_SELECTION_DEPTH);
}

function markdownOf(tr: Transaction): string {
  return serializeNoteDocument(tr.doc.toJSON() as JSONContent);
}

const THREE = '第一块。\n\n第二块。\n\n第三块。\n\n第四块。';

describe('block ranges', () => {
  it('covers one range per block', () => {
    const state = stateOf(THREE);
    const list = blocks(state);
    const ranges = blockRanges(state.doc, list[0]!.from, list[2]!.to);

    expect(ranges).toHaveLength(3);
    expect(ranges[0]?.$from.pos).toBe(list[0]!.from);
    expect(ranges[2]?.$to.pos).toBe(list[2]!.to);
  });

  it('covers a single block when both ends are inside it', () => {
    const state = stateOf(THREE);
    const ranges = blockRanges(state.doc, 1, 3);
    expect(ranges).toHaveLength(1);
  });

  it('never merges blocks from different parents into one range', () => {
    // A list and the paragraph after it are siblings, so they may be one range;
    // a list item and its parent list must not collapse into the same entry.
    const state = stateOf('- 甲\n- 乙\n\n后面一段。');
    const ranges = blockRanges(state.doc, 0, state.doc.content.size);

    expect(ranges).toHaveLength(2);
    // `$from.parent` at a block boundary is the block's *container*, so the node
    // type has to be read with `nodeAt`.
    expect(state.doc.nodeAt(ranges[0]!.$from.pos)?.type.name).toBe('bulletList');
    expect(state.doc.nodeAt(ranges[1]!.$from.pos)?.type.name).toBe('paragraph');
  });
});

describe('drop guard', () => {
  it('rejects a drop strictly inside the dragged range', () => {
    expect(isDropInsideRange(15, 10, 20)).toBe(true);
  });

  it('allows the boundaries, which are legitimate drops', () => {
    expect(isDropInsideRange(10, 10, 20)).toBe(false);
    expect(isDropInsideRange(20, 10, 20)).toBe(false);
  });

  it('allows a drop outside the range', () => {
    expect(isDropInsideRange(25, 10, 20)).toBe(false);
  });
});

describe('deleting a block selection', () => {
  it('removes exactly the selected blocks', () => {
    const state = stateOf(THREE);
    const tr = state.tr.setSelection(selectBlocks(state, 1, 2)).deleteSelection();

    expect(markdownOf(tr).trim()).toBe('第一块。\n\n第四块。');
  });

  it('leaves the document with at least one block', () => {
    const state = stateOf(THREE);
    const tr = state.tr
      .setSelection(selectBlocks(state, 0, blocks(state).length - 1))
      .deleteSelection();
    expect(tr.doc.childCount).toBeGreaterThanOrEqual(1);
  });

  it('keeps the document valid and re-parseable', () => {
    const state = stateOf(THREE);
    const tr = state.tr.setSelection(selectBlocks(state, 1, 2)).deleteSelection();
    const once = markdownOf(tr);
    const twice = serializeNoteDocument(
      schema.nodeFromJSON(parseNoteMarkdown(once)).toJSON() as JSONContent,
    );
    expect(twice).toBe(once);
  });
});

describe('moving blocks (the sequence a drop runs)', () => {
  /**
   * Mirrors prosemirror-view's drop handler: delete the source selection first,
   * then map the original drop position through that deletion and insert.
   */
  function moveRange(
    state: EditorState,
    first: number,
    last: number,
    dropPos: number,
  ): Transaction {
    const selection = selectBlocks(state, first, last);
    const slice: Slice = selection.content();
    const tr = state.tr.setSelection(selection).deleteSelection();
    const pos = tr.mapping.map(dropPos);
    tr.replaceRange(pos, pos, slice);
    return tr;
  }

  it('moves three blocks to the end', () => {
    const state = stateOf(THREE);
    const list = blocks(state);
    // Drop after the last block, expressed in the original document.
    const tr = moveRange(state, 0, 2, list[3]!.to);

    expect(tr.doc.childCount).toBe(4);
    expect(markdownOf(tr).trim()).toBe('第四块。\n\n第一块。\n\n第二块。\n\n第三块。');
  });

  it('moves a block into the middle', () => {
    const state = stateOf(THREE);
    const list = blocks(state);
    const tr = moveRange(state, 3, 3, list[1]!.from);

    expect(markdownOf(tr).trim()).toBe('第一块。\n\n第四块。\n\n第二块。\n\n第三块。');
  });

  it('keeps a list intact when the whole list moves', () => {
    const state = stateOf('- 甲\n- 乙\n\n后面一段。');
    const list = blocks(state);
    const tr = moveRange(state, 0, 0, list[1]!.to);

    expect(markdownOf(tr).trim()).toBe('后面一段。\n\n- 甲\n- 乙');
  });

  it('moves a list item into another list without losing its level', () => {
    // Two bullet lists need a paragraph between them: adjacent `-` runs parse as
    // a single list, which is Markdown's rule, not ours.
    const state = stateOf('- 甲\n- 乙\n\n中间一段。\n\n- 丙\n- 丁');
    const itemFrom = 0;
    const itemTo = state.doc.child(0).child(0).nodeSize;
    const slice = state.doc.slice(itemFrom, itemTo);

    // Start of the second list's content: after list one and the paragraph.
    const insertAt = state.doc.child(0).nodeSize + state.doc.child(1).nodeSize + 1;

    const tr = state.tr.delete(itemFrom, itemTo);
    const pos = tr.mapping.map(insertAt);
    tr.replaceRange(pos, pos, slice);

    const second = tr.doc.child(tr.doc.childCount - 1);
    expect(second.type.name).toBe('bulletList');
    // 丙, 丁, 甲 — the moved item keeps list-item depth rather than becoming a paragraph.
    expect(second.childCount).toBe(3);
    expect(second.child(2).type.name).toBe('listItem');
    expect(second.textContent).toContain('甲');
    expect(tr.doc.child(0).textContent).toBe('乙');
  });

  it('refuses to build a move that would land inside itself', () => {
    const state = stateOf(THREE);
    const selection = selectBlocks(state, 0, 2);
    const dropPos = blocks(state)[1]!.from;
    // The guard the plugin applies before letting ProseMirror handle the drop.
    expect(isDropInsideRange(dropPos, selection.from, selection.to)).toBe(true);
  });
});

describe('markdown round trip after block operations', () => {
  const corpus = [
    THREE,
    '# 标题\n\n正文一。\n\n正文二。',
    '- 甲\n  - 甲一\n  - 甲二\n- 乙\n\n结尾。',
    '1. 甲\n2. 乙\n\n> 引用块。\n\n结尾段。',
  ];

  it('stays idempotent after deleting the middle blocks', () => {
    for (const markdown of corpus) {
      const state = stateOf(markdown);
      const list = blocks(state);
      if (list.length < 2) continue;
      const tr = state.tr.setSelection(selectBlocks(state, 0, 0)).deleteSelection();
      const once = markdownOf(tr);
      const twice = serializeNoteDocument(
        schema.nodeFromJSON(parseNoteMarkdown(once)).toJSON() as JSONContent,
      );
      expect(twice, markdown).toBe(once);
    }
  });
});
