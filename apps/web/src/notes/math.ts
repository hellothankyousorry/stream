/**
 * Inline KaTeX rendering inside the CodeMirror editor.
 *
 * The note is edited as Markdown (ADR-0024), so a formula is typed as `$…$` or
 * `$$…$$`. Leaving it as raw source would make a block of math unreadable, so we
 * render it with KaTeX *in place* — but only when the cursor is not inside the
 * formula, so the moment the user clicks a formula it becomes editable text
 * again. This is the Obsidian-style compromise: WYSIWYG where it matters, source
 * where it would get in the way.
 *
 * The decorations are built by a ViewPlugin so they never touch the document:
 * `replace` decorations show the rendered math while the source stays intact,
 * and typing in a formula removes the decoration for that span only.
 */
import type { Extension } from '@codemirror/state';
import { EditorView, Decoration, WidgetType, type DecorationSet } from '@codemirror/view';
import { StateField, StateEffect, RangeSetBuilder } from '@codemirror/state';
import katex from 'katex';

/** A formula the editor can render: where it sits and what it holds. */
interface Formula {
  from: number;
  to: number;
  /** The KaTeX source, without the `$` delimiters. */
  source: string;
  /** `true` for `$$…$$` (display), `false` for `$…$` (inline). */
  display: boolean;
}

/** Finds the `$…$` and `$$…$$` spans in the document, cursor-aware. */
function findFormulas(doc: string, cursor: number): Formula[] {
  const out: Formula[] = [];
  let i = 0;
  const n = doc.length;

  while (i < n) {
    if (doc[i] !== '$') {
      i += 1;
      continue;
    }

    // Count leading dollars: `$$` is display, `$` is inline.
    let dollars = 0;
    while (i + dollars < n && doc[i + dollars] === '$') dollars += 1;
    const display = dollars >= 2;
    const skip = display ? 2 : 1;

    // An escaped `\$` is literal text, not a formula opener.
    if (i > 0 && doc[i - 1] === '\\') {
      i += skip;
      continue;
    }

    // Find the matching closer of the same arity.
    const closer = display ? '$$' : '$';
    const end = doc.indexOf(closer, i + skip);
    if (end < 0) {
      i += skip;
      continue;
    }

    const from = i;
    const to = end + closer.length;
    const source = doc.slice(i + skip, end);

    // Empty `$$` is a fence escape, not a formula.
    if (source.trim().length > 0) {
      out.push({ from, to, source, display });
    }

    i = to;
  }

  // A formula the cursor is inside must stay editable. The cursor sitting at
  // `to` (just past the closing `$`) is *outside* the formula — `[from, to)` is
  // the formula, and a formula ending the document has `to === length`.
  return out.filter((formula) => cursor < formula.from || cursor >= formula.to);
}

class MathWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly display: boolean,
  ) {
    super();
  }

  override eq(other: MathWidget): boolean {
    return other.source === this.source && other.display === this.display;
  }

  override toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = this.display ? 'math math--display' : 'math math--inline';
    span.contentEditable = 'false';
    try {
      katex.render(this.source, span, {
        throwOnError: false,
        displayMode: this.display,
        output: 'html',
      });
    } catch {
      // throwOnError is false, so this only fires on programmer error — show the
      // source rather than a blank span.
      span.textContent = this.source;
    }
    return span;
  }

  override ignoreEvent(): boolean {
    // Clicking a rendered formula re-enters it for editing.
    return false;
  }
}

const setMath = StateEffect.define<DecorationSet>();

const mathField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    if (tr.docChanged || tr.selection) {
      const cursor = tr.state.selection.main.head;
      const builder = new RangeSetBuilder<Decoration>();
      for (const formula of findFormulas(tr.state.doc.toString(), cursor)) {
        builder.add(
          formula.from,
          formula.to,
          Decoration.replace({
            widget: new MathWidget(formula.source, formula.display),
          }),
        );
      }
      return builder.finish();
    }
    return decorations.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * Inline math rendering, a drop-in CodeMirror extension.
 *
 * Cursor moves and edits invalidate the decorations; everything else (theme
 * changes, a passing viewport update) is left alone.
 */
export function inlineMath(): Extension {
  return [
    mathField,
    // Recompute when the selection moves without a transaction (mouse click).
    EditorView.updateListener.of((update) => {
      if (update.selectionSet && !update.docChanged) {
        update.view.dispatch({ effects: setMath.of(Decoration.none) });
      }
    }),
  ];
}
