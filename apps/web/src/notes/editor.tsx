/**
 * The note editor: CodeMirror 6 wrapped for React.
 *
 * Deliberately thin. The editor is given an initial value and an `onChange`
 * callback; it owns nothing else. Autosave, title handling, attachment toolbar
 * and backlinks all live in the view (Notes.tsx), which keeps this component
 * reusable and easy to test in isolation.
 *
 * Two editor behaviours are wired here because they are inseparable from the
 * editing surface itself:
 *
 *  - `[[Title]]` autocompletion: as the user types a title it offers matching
 *    notes; on `]]` (or picking a completion) the shorthand becomes a portable
 *    Markdown link. See `./links.ts` for the resolution rules.
 *  - inline KaTeX rendering (`./math.ts`), so `$…$` reads as math when the cursor
 *    is elsewhere and as source when it is inside.
 */
import { useRef, useEffect, useMemo, type RefObject } from 'react';
import { EditorState, type Extension } from '@codemirror/state';
import {
  EditorView,
  keymap,
  drawSelection,
  lineNumbers,
  highlightActiveLine,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { syntaxHighlighting, defaultHighlightStyle, bracketMatching } from '@codemirror/language';
import {
  autocompletion,
  type CompletionContext,
  type Completion,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { inlineMath } from './math';
import { closedShorthand, expandShorthand, matchNoteTitles, openShorthand } from './links';

export interface NoteCandidate {
  id: string;
  title: string;
}

export interface NoteEditorProps {
  /** Initial Markdown. Changes only when the note selection changes. */
  value: string;
  /** Note titles for `[[…]]` completion. */
  candidates: ReadonlyArray<NoteCandidate>;
  /** Called with the full document on every edit. */
  onChange: (markdown: string) => void;
  /** Lets the parent hold a ref to trigger programmatic inserts (images etc.). */
  editorRef?: RefObject<EditorView | null>;
  placeholder?: string;
}

/**
 * Builds the completion source for `[[…]]`.
 *
 * A completion is offered for the shorthand's query; accepting it rewrites the
 * shorthand to a real link in one transaction, so the document never stores
 * `[[…]]`.
 */
function noteLinkCompletion(
  candidates: ReadonlyArray<NoteCandidate>,
): (context: CompletionContext) => CompletionResult | null {
  return (context) => {
    const cursor = context.pos;
    const before = context.state.doc.sliceString(0, cursor);
    const shorthand = openShorthand(before, cursor);
    if (!shorthand) return null;

    const matches = matchNoteTitles(shorthand.query, candidates);
    return {
      from: shorthand.start,
      options: matches.map((note): Completion => {
        const label = note.title || '未命名笔记';
        return {
          label,
          type: 'text',
          apply: (view, _completion, _from, to) => {
            // Rewrite the whole `[[…` span, not just the completion range.
            const { text, cursor: next } = expandShorthand(
              view.state.doc.toString(),
              { start: shorthand.start, end: to, query: shorthand.query },
              note.id,
              label,
            );
            view.dispatch({
              changes: { from: 0, to: view.state.doc.length, insert: text },
              selection: { anchor: next },
            });
          },
        };
      }),
    };
  };
}

/**
 * Resolves a just-typed `]]` into a link when it closes a `[[…]]` whose title
 * matches exactly one note (or the only note). This is the "type and keep going"
 * path; the completion menu is the discoverability path.
 */
function resolveOnClose(candidates: ReadonlyArray<NoteCandidate>): (view: EditorView) => boolean {
  return (view) => {
    const cursor = view.state.selection.main.head;
    const text = view.state.doc.toString();
    const shorthand = closedShorthand(text, cursor);
    if (!shorthand || !shorthand.query) return false;

    const matches = matchNoteTitles(shorthand.query, candidates);
    // Ambiguous: leave the shorthand open so the user can pick.
    if (matches.length !== 1) return false;

    const note = matches[0]!;
    const { text: next, cursor: nextCursor } = expandShorthand(
      text,
      shorthand,
      note.id,
      note.title || '未命名笔记',
    );
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: next },
      selection: { anchor: nextCursor },
    });
    return true;
  };
}

export function NoteEditor({
  value,
  candidates,
  onChange,
  editorRef,
  placeholder,
}: NoteEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const candidateRef = useRef(candidates);
  candidateRef.current = candidates;

  // The extensions depend on candidates via a ref so the view is created once.
  const extensions = useMemo<Extension[]>(() => {
    const noteCompletions = autocompletion({
      override: [noteLinkCompletionProxy()],
      activateOnTyping: true,
    });
    return [
      lineNumbers(),
      highlightActiveLine(),
      drawSelection(),
      history(),
      markdown({ base: markdownLanguage, codeLanguages: languages }),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      bracketMatching(),
      inlineMath(),
      noteCompletions,
      keymap.of([
        ...defaultKeymap,
        ...historyKeymap,
        indentWithTab,
        {
          key: ']',
          run: (view) => resolveOnCloseProxy()(view),
        },
      ]),
      EditorView.lineWrapping,
      EditorView.updateListener.of((update) => {
        if (update.docChanged) onChangeRef.current(update.state.doc.toString());
      }),
    ];
  }, []);

  // Create the view once, on mount.
  useEffect(() => {
    if (!containerRef.current) return;
    const state = EditorState.create({
      doc: value,
      extensions,
    });
    const view = new EditorView({
      state,
      parent: containerRef.current,
    });
    viewRef.current = view;
    if (editorRef) editorRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
      if (editorRef) editorRef.current = null;
    };
    // The view is created exactly once; `value` and `extensions` are intentionally
    // captured at mount, and later changes flow through the dedicated effects below.
  }, []);

  // Swap the document when the note changes, without remounting.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    view.dispatch({
      changes: { from: 0, to: current.length, insert: value },
    });
  }, [value]);

  return (
    <div ref={containerRef} className="note-editor" data-placeholder={placeholder ?? '开始写…'} />
  );

  // Helpers that read the live candidate ref without recreating the completion
  // source (which would force a full editor reconfiguration on every keystroke).
  function noteLinkCompletionProxy() {
    return (context: CompletionContext) => noteLinkCompletion(candidateRef.current)(context);
  }
  function resolveOnCloseProxy() {
    return (view: EditorView) => resolveOnClose(candidateRef.current)(view);
  }
}
