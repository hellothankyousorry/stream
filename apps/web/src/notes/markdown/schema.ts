/**
 * The single definition of "what a note is" for the block editor.
 *
 * Notes are stored as Markdown (`notes.text`, ADR-0003). The editor is a view
 * over that text: Markdown goes in, ProseMirror's document tree is what the
 * user manipulates, and Markdown comes back out on every save. There is no
 * second copy of the content and no editor-private storage format — that is the
 * property that lets a note stay diffable, exportable and syncable as one field
 * (ADR-0028).
 *
 * Everything that can parse or serialize Markdown lives here so the editor, the
 * reading view and the tests share one schema. Two editor instances with
 * different extension sets would disagree about what a document means, and the
 * disagreement would show up as content changing shape when a note is opened in
 * reading mode.
 */
import { InputRule } from '@tiptap/core';
import type { AnyExtension, JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import Image from '@tiptap/extension-image';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics';
import { Markdown, MarkdownManager } from '@tiptap/markdown';
import { Placeholder } from '@tiptap/extensions';
import { common, createLowlight } from 'lowlight';

/**
 * highlight.js' "common" set (~35 languages) rather than all ~190. A note is
 * prose with code in it, not an IDE; the full set is several hundred KB of
 * grammar nobody asked for. Unknown languages fall back to plain text, which is
 * still readable and never loses the code.
 */
export const lowlight = createLowlight(common);

/**
 * Schemes that may appear in a link destination. `stream://` is ours (notes,
 * attachments, canvases); the rest are what a note legitimately links to.
 * `javascript:` and `data:` are absent on purpose — DOMPurify strips them on the
 * World side, and the editor must not be the weaker path.
 */
export const ALLOWED_LINK_PROTOCOLS = ['http', 'https', 'mailto', 'stream'];

/**
 * `$…$` with the boundaries that keep money out of the maths.
 *
 * The stock tokenizer accepts `$5 和 $` as a formula, which silently eats the
 * space before the next price and turns a sentence about costs into a broken
 * equation. Requiring no whitespace just inside the delimiters, rejecting
 * `$100$`, and rejecting a closing `$` followed by a digit leaves ordinary prose
 * alone. The trade-off is documented in ADR-0028: `$ x $` (padded) is treated as
 * text, not maths.
 */
const STRICT_INLINE_MATH = /^\$(?!\s)(?!\d+\$)((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\d)/;

/**
 * The same rule, unanchored, for input rules: it finds `$…$` anywhere in the
 * paragraph the user is typing. Without it, typing a formula does nothing and
 * the only way in is the toolbar — which is not how anyone writes maths.
 */
const INLINE_MATH_INPUT = /\$(?!\s)(?!\d+\$)((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\d)/g;

function findInlineMathInput(text: string): {
  index: number;
  text: string;
  data: { latex: string };
} | null {
  INLINE_MATH_INPUT.lastIndex = 0;
  let match = INLINE_MATH_INPUT.exec(text);
  while (match !== null) {
    // A `$$` pair is block maths, and the preceding `$` belongs to it.
    if (match.index === 0 || text[match.index - 1] !== '$') {
      return { index: match.index, text: match[0], data: { latex: match[1]! } };
    }
    INLINE_MATH_INPUT.lastIndex = match.index + 1;
    match = INLINE_MATH_INPUT.exec(text);
  }
  return null;
}

/**
 * Inline maths with the strict delimiter rule above. Same node name, attributes
 * and node view as the stock extension, so documents and Markdown stay
 * compatible; only the tokenizer is replaced.
 */
export const StrictInlineMath = InlineMath.extend({
  addInputRules() {
    return [
      ...(this.parent?.() ?? []),
      new InputRule({
        find: findInlineMathInput,
        handler: ({ state, range, match }) => {
          const latex = (match as unknown as { data?: { latex?: string } }).data?.latex;
          if (typeof latex !== 'string') return null;
          state.tr.replaceWith(range.from, range.to, this.type.create({ latex }));
          return;
        },
      }),
    ];
  },
  markdownTokenizer: {
    name: 'inlineMath',
    level: 'inline' as const,
    start: (src: string) => src.indexOf('$'),
    tokenize: (src: string) => {
      const match = src.match(STRICT_INLINE_MATH);
      if (!match) return undefined;
      const [raw, latex] = match;
      return { type: 'inlineMath', raw, latex: latex!.trim() };
    },
  },
});

/**
 * Options that change behaviour without changing the schema.
 *
 * The schema must stay identical between the editor, the reading view and the
 * headless converter, otherwise a document means different things in different
 * places. Everything injectable here is behaviour only: which image component
 * renders, what happens when a formula is clicked.
 */
export interface NoteExtensionOptions {
  /** Replaces the stock image node (the editor resolves `stream://` sources). */
  image?: AnyExtension;
  /** Called when the user clicks a formula, with its document position. */
  onMathClick?: (kind: 'inlineMath' | 'blockMath', latex: string, pos: number) => void;
}

/**
 * The note schema. Order matters only for mark nesting; the Markdown manager
 * sorts by extension priority itself.
 *
 * `codeBlock` is disabled in StarterKit and re-added with lowlight, because two
 * code block nodes with the same name cannot coexist.
 */
export function noteExtensions(options: NoteExtensionOptions = {}): AnyExtension[] {
  const katexOptions = { throwOnError: false, strict: false };
  const onClick = options.onMathClick
    ? (node: { type: { name: string }; attrs: Record<string, unknown> }, pos: number) =>
        options.onMathClick!(
          node.type.name === 'blockMath' ? 'blockMath' : 'inlineMath',
          typeof node.attrs.latex === 'string' ? node.attrs.latex : '',
          pos,
        )
    : undefined;

  return [
    StarterKit.configure({
      codeBlock: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        protocols: ALLOWED_LINK_PROTOCOLS,
        HTMLAttributes: { rel: 'noopener noreferrer nofollow' },
      },
    }),
    CodeBlockLowlight.configure({ lowlight, defaultLanguage: 'plaintext' }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false, lastColumnResizable: false } }),
    options.image ?? Image.configure({ inline: false, allowBase64: false }),
    StrictInlineMath.configure({ katexOptions, onClick }),
    BlockMath.configure({ katexOptions, onClick }),
    Markdown.configure({
      indentation: { style: 'space', size: 2 },
    }),
    // Resolved lazily through a module variable: the editor must not import the
    // i18n instance (this module also runs headless, in Node, where there is no
    // `window`). The editor calls `setEditorPlaceholder` and re-renders.
    Placeholder.configure({
      placeholder: () => placeholderText,
      showOnlyWhenEditable: true,
      showOnlyCurrent: true,
    }),
  ];
}

let placeholderText = '';

/** Sets the empty-paragraph hint. Called by the editor when the language changes. */
export function setEditorPlaceholder(text: string): void {
  placeholderText = text;
}

let cachedManager: MarkdownManager | null = null;

/**
 * A Markdown manager over the note schema, created once.
 *
 * `MarkdownManager` is what `@tiptap/markdown` uses internally; using it
 * directly lets tests and non-editor callers (import, export, migration checks)
 * convert without mounting a DOM editor.
 */
export function markdownManager(): MarkdownManager {
  if (!cachedManager) {
    cachedManager = new MarkdownManager({ extensions: noteExtensions() });
  }
  return cachedManager;
}

/** Markdown → editor document. Throws only if `marked` itself fails. */
export function parseNoteMarkdown(markdown: string): JSONContent {
  return markdownManager().parse(markdown);
}

/** Editor document → Markdown. */
export function serializeNoteDocument(document: JSONContent): string {
  return markdownManager().serialize(document);
}

/**
 * Round-trips a note through the editor model and tidies the document edges.
 *
 * Only the very start and end are touched: blank lines inside the document are
 * left alone because they can be meaningful inside a fenced code block. A
 * trailing newline is not stored — the serializer never emits one, and keeping
 * one would make every save look like a change.
 */
export function canonicalizeNoteMarkdown(markdown: string): string {
  const serialized = serializeNoteDocument(parseNoteMarkdown(markdown));
  return serialized.replace(/^\n+/, '').replace(/\n+$/, '');
}

/** Alias kept for the reading path, which means the same thing. */
export const normalizeNoteMarkdown = canonicalizeNoteMarkdown;

/** True when a document has no text and no non-text blocks worth saving. */
export function isEmptyDocument(document: JSONContent): boolean {
  const content = document.content ?? [];
  if (content.length === 0) return true;
  return content.every(
    (node) =>
      node.type === 'paragraph' &&
      (node.content ?? []).every((child) => child.type === 'text' && !child.text),
  );
}
