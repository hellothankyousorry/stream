import { Extension, type Editor } from '@tiptap/core';
import { NodeRangeSelection, isNodeRangeSelection } from '@tiptap/extension-node-range';
import { closeHistory } from '@tiptap/pm/history';
import type { EditorState, Transaction } from '@tiptap/pm/state';

export type BlockAction = 'duplicateBlock' | 'moveBlockUp' | 'moveBlockDown' | 'deleteBlock';

function selectedBlocks(state: EditorState) {
  const { doc, selection } = state;
  const blocks: Array<{ from: number; to: number }> = [];
  doc.forEach((node, from) => blocks.push({ from, to: from + node.nodeSize }));
  const range = isNodeRangeSelection(selection);
  const first = blocks.findIndex((block) => selection.from < block.to);
  const last =
    range || !selection.empty ? blocks.findLastIndex((block) => selection.to > block.from) : first;
  return { blocks, first, last };
}

export function canActOnBlocks(editor: Editor, action: BlockAction): boolean {
  return canAct(editor.state, action);
}

function canAct(state: EditorState, action: BlockAction): boolean {
  const { blocks, first, last } = selectedBlocks(state);
  if (first < 0 || last < first) return false;
  if (action === 'moveBlockUp') return first > 0;
  if (action === 'moveBlockDown') return last < blocks.length - 1;
  return true;
}

/** Keep whole top-level nodes intact, including nested lists, tables and maths. */
export function actOnBlocks(editor: Editor, action: BlockAction): boolean {
  const tr = blockActionTransaction(editor.state, action);
  if (!tr) return false;
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

export function blockActionTransaction(
  state: EditorState,
  action: BlockAction,
): Transaction | null {
  if (!canAct(state, action)) return null;
  const { blocks, first, last } = selectedBlocks(state);
  const from = blocks[first]!.from;
  const to = blocks[last]!.to;
  const { doc, tr } = state;
  const selected = doc.slice(from, to).content;
  let start = from;
  if (action === 'deleteBlock') {
    tr.deleteRange(from, to);
  } else if (action === 'duplicateBlock') {
    start = to;
    tr.insert(to, selected);
  } else if (action === 'moveBlockUp') {
    start = blocks[first - 1]!.from;
    const previous = doc.slice(start, from).content;
    tr.replaceWith(start, to, selected.append(previous));
  } else {
    const following = doc.slice(to, blocks[last + 1]!.to).content;
    start = from + following.size;
    tr.replaceWith(from, blocks[last + 1]!.to, following.append(selected));
  }
  if (action !== 'deleteBlock') {
    tr.setSelection(NodeRangeSelection.create(tr.doc, start, start + selected.size, 0));
  }
  return closeHistory(tr);
}

export const BlockActions = Extension.create({
  name: 'notesBlockActions',
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-ArrowUp': () => actOnBlocks(this.editor, 'moveBlockUp'),
      'Mod-Shift-ArrowDown': () => actOnBlocks(this.editor, 'moveBlockDown'),
      'Mod-d': () => actOnBlocks(this.editor, 'duplicateBlock'),
    };
  },
});
