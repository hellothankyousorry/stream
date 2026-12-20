import { getSchema, type JSONContent } from '@tiptap/core';
import { NodeRangeSelection } from '@tiptap/extension-node-range';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { noteExtensions, parseNoteMarkdown, serializeNoteDocument } from '../markdown/schema';
import { blockActionTransaction } from './block-actions';

const schema = getSchema(noteExtensions());

function stateFor(markdown: string) {
  return EditorState.create({ schema, doc: schema.nodeFromJSON(parseNoteMarkdown(markdown)) });
}

describe('whole-block commands', () => {
  it('moves a range across a heading without splitting a list or math node', () => {
    const state = stateFor('# Intro\n\n- first\n- second\n\n$$\nx^2\n$$\n\nEnd');
    const start = state.doc.child(0).nodeSize;
    const end = start + state.doc.child(1).nodeSize + state.doc.child(2).nodeSize;
    const selected = state.apply(
      state.tr.setSelection(NodeRangeSelection.create(state.doc, start, end, 0)),
    );
    const moved = blockActionTransaction(selected, 'moveBlockUp')!;
    expect(moved.doc.child(0).eq(state.doc.child(1))).toBe(true);
    expect(moved.doc.child(1).eq(state.doc.child(2))).toBe(true);
    expect(moved.doc.child(2).eq(state.doc.child(0))).toBe(true);
    expect(serializeNoteDocument(moved.doc.toJSON() as JSONContent)).toContain('x^2');
    const movedState = selected.apply(moved);
    expect(blockActionTransaction(movedState, 'moveBlockUp')).toBeNull();
    expect(blockActionTransaction(movedState, 'moveBlockDown')?.doc.eq(state.doc)).toBe(true);
  });

  it('duplicates the current top-level block, then deletes the duplicate only', () => {
    const state = stateFor('First\n\nSecond');
    const selected = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2)));
    const duplicate = blockActionTransaction(selected, 'duplicateBlock')!;
    expect(duplicate.doc.childCount).toBe(3);
    expect(duplicate.doc.child(0).eq(duplicate.doc.child(1))).toBe(true);
    const restored = blockActionTransaction(selected.apply(duplicate), 'deleteBlock');
    expect(restored?.doc.eq(state.doc)).toBe(true);
  });

  it('deleting the only block leaves an editable empty document', () => {
    const state = stateFor('One block');
    const removed = blockActionTransaction(state, 'deleteBlock');
    expect(removed?.doc.childCount).toBe(1);
    expect(removed?.doc.textContent).toBe('');
  });
});
