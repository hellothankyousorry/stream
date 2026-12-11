/**
 * Block-level selection for the notes editor (WP6-C3).
 *
 * The selection is a ProseMirror `NodeRangeSelection` — not a custom state bag.
 * That choice is what makes the rest cheap: the drag handle extension already
 * recognises this type and drags the whole selection, and delete/copy/cut go
 * through the ordinary `Selection` contract (`content()`, `replace()`), so no
 * part of this file reimplements editing.
 *
 * What is ours is only the trigger policy. `@tiptap/extension-node-range` ships
 * a `NodeRange` extension that would also take over Shift+ArrowUp/Down, which
 * turns "select the previous line" into "select the whole block". The spec asked
 * for Shift+click, so the shortcuts stay untouched and this plugin wires the
 * mouse only. See docs/WP6_C3_DESIGN.md §0.1.
 */
import { Extension, type Editor } from '@tiptap/core';
import {
  NodeRangeSelection,
  getNodeRangeDecorations,
  getSelectionRanges,
  isNodeRangeSelection,
} from '@tiptap/extension-node-range';
import { Plugin, PluginKey, type EditorState, type SelectionRange } from '@tiptap/pm/state';

/** Top-level blocks only: nested multi-select is out of scope (design §5). */
export const BLOCK_SELECTION_DEPTH = 0;

/**
 * True when a drop would land *inside* the range being dragged.
 *
 * `dropPoint()` does not refuse this on its own: with `move: true` ProseMirror
 * inserts the slice first and deletes the source afterwards, so a drop inside
 * the source can delete what it just inserted. The plugin consumes such a drop.
 */
export function isDropInsideRange(dropPos: number, from: number, to: number): boolean {
  return dropPos > from && dropPos < to;
}

/** The blocks a `[from, to]` range covers, one entry per block. */
export function blockRanges(doc: EditorState['doc'], from: number, to: number): SelectionRange[] {
  const start = doc.resolve(Math.min(from, to));
  const end = doc.resolve(Math.max(from, to));
  return getSelectionRanges(start, end, BLOCK_SELECTION_DEPTH);
}

/** Turns the block at `pos` into the selection, or extends to it. */
export function selectBlockAt(editor: Editor, pos: number, extend = false): boolean {
  const { state } = editor;
  const node = state.doc.nodeAt(pos);
  if (!node) return false;

  const from = pos;
  const to = pos + node.nodeSize;
  const current = state.selection;
  const anchor = extend && isNodeRangeSelection(current) ? current.anchor : from;
  const head = extend && isNodeRangeSelection(current) ? (anchor <= from ? to : from) : to;

  editor.view.dispatch(
    state.tr.setSelection(
      NodeRangeSelection.create(state.doc, anchor, head, BLOCK_SELECTION_DEPTH),
    ),
  );
  return true;
}

interface BlockSelectionState {
  /** True between shift+mousedown and mouseup, while the preview is drawn. */
  dragging: boolean;
}

const blockSelectionKey = new PluginKey<BlockSelectionState>('blockSelection');

export const BlockSelection = Extension.create({
  name: 'blockSelection',

  addProseMirrorPlugins() {
    // Mirrors the upstream extension: `decorations` runs before `attributes`, so
    // this flag tells the attribute pass whether to hide the native text
    // selection for this frame.
    let hideTextSelection = false;

    return [
      new Plugin<BlockSelectionState>({
        key: blockSelectionKey,

        state: {
          init: () => ({ dragging: false }),
          apply: (tr, value) =>
            tr.getMeta(blockSelectionKey) === 'end' ? { dragging: false } : value,
        },

        props: {
          attributes: () =>
            hideTextSelection ? { class: 'ProseMirror-noderangeselection' } : { class: '' },

          decorations: (state) => {
            hideTextSelection = false;
            const pluginState = blockSelectionKey.getState(state);
            const { selection } = state;

            if (isNodeRangeSelection(selection)) {
              hideTextSelection = true;
              return getNodeRangeDecorations([...selection.ranges]);
            }

            // Live preview while shift-dragging across blocks, before mouseup
            // commits the selection.
            if (pluginState?.dragging) {
              const ranges = blockRanges(state.doc, selection.from, selection.to);
              if (ranges.length > 1) {
                hideTextSelection = true;
                return getNodeRangeDecorations(ranges);
              }
            }
            return null;
          },

          handleDOMEvents: {
            mousedown: (view, event) => {
              if (!event.shiftKey) return false;
              view.dispatch(view.state.tr.setMeta(blockSelectionKey, 'start'));
              const settle = () => {
                document.removeEventListener('mouseup', settle);
                const { state } = view;
                const { $anchor, $head } = state.selection;
                // Same block: this was ordinary text selection, leave it alone.
                if ($anchor.sameParent($head)) {
                  view.dispatch(state.tr.setMeta(blockSelectionKey, 'end'));
                  return;
                }
                const selection = NodeRangeSelection.create(
                  state.doc,
                  $anchor.pos,
                  $head.pos,
                  BLOCK_SELECTION_DEPTH,
                );
                view.dispatch(state.tr.setSelection(selection).setMeta(blockSelectionKey, 'end'));
              };
              document.addEventListener('mouseup', settle);
              return false;
            },
          },

          handleDrop: (view, event, _slice, moved) => {
            if (!moved) return false;
            const { selection } = view.state;
            if (!isNodeRangeSelection(selection)) return false;
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
            if (!at) return false;
            if (!isDropInsideRange(at.pos, selection.from, selection.to)) return false;
            // Dropping a block into itself would insert then delete the same
            // content; refuse the drop instead of producing a surprise.
            event.preventDefault();
            return true;
          },
        },
      }),
    ];
  },
});
