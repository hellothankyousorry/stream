/**
 * The block editor.
 *
 * One Tiptap instance over the note schema (`markdown/schema.ts`). The component
 * owns the editing surface only: the note's identity, autosave, attachments and
 * navigation stay in the view, which is what keeps this file about editing and
 * not about the product.
 *
 * Three deliberate choices:
 *
 *  - **Markdown is the value, not the state.** Every update hands the parent
 *    `editor.getMarkdown()`. Nothing here keeps a second copy of the document, so
 *    there is no "editor content vs saved content" divergence to reconcile.
 *  - **The toolbar is a shortcut, not the interface.** Everything it does is also
 *    reachable by Markdown typing or `/`; that is why it can stay one quiet row.
 *  - **Formulas are edited in place.** Clicking a formula opens its LaTeX source
 *    above the node; the rendered maths is never the thing being edited.
 */
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { DragHandle } from '@tiptap/extension-drag-handle-react';
import type { Range } from '@tiptap/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { noteExtensions, parseNoteMarkdown, setEditorPlaceholder } from '../markdown/schema';
import { BlockSelection, selectBlockAt } from './block-selection';
import { ResolvableImage, canvasMarkdown } from './ResolvableImage';
import {
  SlashMenu,
  SlashMenuExtension,
  useCloseSlashMenuOnUnmount,
  type SlashItem,
} from './slash-menu';
import {
  BoldIcon,
  BulletListIcon,
  CanvasIcon,
  ChevronDownIcon,
  CodeIcon,
  DividerIcon,
  GripIcon,
  H1Icon,
  H2Icon,
  H3Icon,
  ItalicIcon,
  MathBlockIcon,
  MathIcon,
  OrderedListIcon,
  QuoteIcon,
  RedoIcon,
  StrikeIcon,
  TableIcon,
  TaskListIcon,
  UndoIcon,
} from './icons';
import { LinkIcon } from '../../components/icons';
import { NotePicker } from './NotePicker';
import { BlockActions, actOnBlocks, canActOnBlocks, type BlockAction } from './block-actions';
import { WikiLinks, WikiLinkMenu, type WikiMenuState } from './wiki-link';
import { NoteOutline } from '../NoteOutline';
import { noteIdFromUrl } from '@stream/core';

export interface NoteCandidateView {
  id: string;
  title: string;
}

/** Imperative surface the view needs (file inserts, focus after switching). */
export interface BlockEditorHandle {
  insertMarkdown(markdown: string): void;
  insertImage(src: string, alt: string): void;
  focus(): void;
  getMarkdown(): string;
}

export interface BlockEditorProps {
  /** The note's Markdown. Changing it replaces the document. */
  markdown: string;
  candidates: ReadonlyArray<NoteCandidateView>;
  onChange: (markdown: string) => void;
  onOpenCanvas: (nodeId: string) => void;
  onOpenNote: (nodeId: string) => void;
  onCreateCanvas: () => Promise<string | null>;
  onPickImage: () => void;
  onPickAttachment: () => void;
  handleRef?: { current: BlockEditorHandle | null };
}

interface MathTarget {
  pos: number;
  latex: string;
  kind: 'inlineMath' | 'blockMath';
}

export function BlockEditor({
  markdown,
  candidates,
  onChange,
  onOpenCanvas,
  onOpenNote,
  onCreateCanvas,
  onPickImage,
  onPickAttachment,
  handleRef,
}: BlockEditorProps) {
  const { t, i18n } = useTranslation();
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [math, setMath] = useState<MathTarget | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [wikiMenu, setWikiMenu] = useState<WikiMenuState | null>(null);
  const candidatesRef = useRef(candidates);
  candidatesRef.current = candidates;
  const untitledRef = useRef(t('common.untitled'));
  untitledRef.current = t('common.untitled');
  const onOpenNoteRef = useRef(onOpenNote);
  onOpenNoteRef.current = onOpenNote;
  const lastEmitted = useRef(markdown);
  /** Document position of the block the drag handle currently points at. */
  const hoveredBlock = useRef<number | null>(null);

  // Slash items are rebuilt when their callbacks change; the extension reads
  // through this ref so the plugin is never torn down while open.
  const itemsRef = useRef<SlashItem[]>([]);

  const onMathClick = useCallback((kind: MathTarget['kind'], latex: string, pos: number) => {
    setMath({ kind, latex, pos });
  }, []);

  const extensions = useMemo(
    () =>
      noteExtensions({
        image: ResolvableImage.configure({ onOpenCanvas }),
        onMathClick,
      })
        .concat(SlashMenuExtension(() => itemsRef.current))
        .concat(
          BlockSelection,
          BlockActions,
          WikiLinks(
            () => candidatesRef.current,
            setWikiMenu,
            () => untitledRef.current,
          ),
        ),
    // `onOpenCanvas`/`onMathClick` are stable callbacks; the schema itself must
    // not be rebuilt per render or the editor would lose its state.
    [onOpenCanvas, onMathClick],
  );

  const editor = useEditor(
    {
      extensions,
      content: markdown,
      contentType: 'markdown',
      editorProps: {
        handleClick: (_view, _pos, event) => {
          if (!event.ctrlKey && !event.metaKey) return false;
          const anchor = (event.target as HTMLElement | null)?.closest?.('a');
          const id = noteIdFromUrl(anchor?.getAttribute('href') ?? '');
          if (!id) return false;
          event.preventDefault();
          onOpenNoteRef.current(id);
          return true;
        },
        attributes: {
          class: 'note-prose',
          'aria-label': t('notes.title'),
        },
      },
      onUpdate: ({ editor: instance }) => {
        const next = instance.getMarkdown();
        lastEmitted.current = next;
        onChangeRef.current(next);
      },
    },
    // Created once. The note is swapped through the effect below.
    [],
  );

  // Only chrome state needs React updates when a selection changes. The editor
  // keeps its own document state and can apply text edits independently.
  const toolbarState = useEditorState({
    editor,
    selector: ({ editor: instance }) =>
      instance
        ? {
            from: instance.state.selection.from,
            to: instance.state.selection.to,
            bold: instance.isActive('bold'),
            italic: instance.isActive('italic'),
            strike: instance.isActive('strike'),
            code: instance.isActive('code'),
            link: instance.isActive('link'),
            table: instance.isActive('table'),
            heading: instance.getAttributes('heading').level as number | undefined,
            undo: instance.can().undo(),
            redo: instance.can().redo(),
            canMoveUp: canActOnBlocks(instance, 'moveBlockUp'),
            canMoveDown: canActOnBlocks(instance, 'moveBlockDown'),
          }
        : null,
  });

  // Swap documents when the selection changes, without remounting the editor.
  useEffect(() => {
    if (!editor) return;
    if (markdown === lastEmitted.current) return;
    const json = editor.markdown?.parse(markdown) ?? parseNoteMarkdown(markdown);
    editor.commands.setContent(json, { emitUpdate: false });
    lastEmitted.current = markdown;
  }, [editor, markdown]);

  useCloseSlashMenuOnUnmount();

  // Keep the empty-block hint in the current language. A no-op transaction makes
  // the decoration plugin recompute without touching the document.
  useEffect(() => {
    if (!editor) return;
    setEditorPlaceholder(t('editor.placeholder'));
    editor.view.dispatch(editor.state.tr);
  }, [editor, i18n.language, t]);

  /* ---------------------------------------------------------------- */
  /* Commands used by both the toolbar and the slash menu              */
  /* ---------------------------------------------------------------- */

  const insertMath = useCallback(
    (kind: 'inlineMath' | 'blockMath') => {
      if (!editor) return;
      const latex = kind === 'inlineMath' ? 'E = mc^2' : 'a^2 + b^2 = c^2';
      // The popover owns focus after insertion; Tiptap's focus command schedules
      // an animation frame that can steal focus back from its textarea.
      editor.commands.insertContent({ type: kind, attrs: { latex } });
      const pos = editor.state.selection.from - 1;
      setMath({ pos, latex, kind });
    },
    [editor],
  );

  const openNotePicker = useCallback(() => setPickerOpen(true), []);

  const insertNoteLink = useCallback(
    (candidate: NoteCandidateView) => {
      if (!editor) return;
      editor
        .chain()
        .focus()
        .insertContent({
          type: 'text',
          text: candidate.title || t('common.untitled'),
          marks: [{ type: 'link', attrs: { href: `stream://note/${candidate.id}` } }],
        })
        .run();
      setPickerOpen(false);
    },
    [editor, t],
  );

  const insertCanvas = useCallback(async () => {
    if (!editor) return;
    const nodeId = await onCreateCanvas();
    if (!nodeId) return;
    const json = parseNoteMarkdown(canvasMarkdown(nodeId, t('canvas.title')));
    editor.chain().focus().insertContent(json).run();
  }, [editor, onCreateCanvas, t]);

  // The slash menu is data, not markup: each entry is one command.
  itemsRef.current = useMemo<SlashItem[]>(() => {
    const run = (fn: () => void) => (_editor: Editor, range: Range) => {
      _editor.chain().focus().deleteRange(range).run();
      fn();
    };
    return [
      {
        id: 'paragraph',
        group: 'basic',
        labelKey: 'text',
        keywords: ['text', 'paragraph', '正文', '段落'],
        icon: <H1Icon />,
        run: run(() => editor?.chain().focus().setParagraph().run()),
      },
      {
        id: 'h1',
        group: 'basic',
        labelKey: 'h1',
        keywords: ['h1', 'heading', 'title', '标题', '一级'],
        icon: <H1Icon />,
        run: run(() => editor?.chain().focus().setHeading({ level: 1 }).run()),
      },
      {
        id: 'h2',
        group: 'basic',
        labelKey: 'h2',
        keywords: ['h2', 'heading', '标题', '二级'],
        icon: <H2Icon />,
        run: run(() => editor?.chain().focus().setHeading({ level: 2 }).run()),
      },
      {
        id: 'h3',
        group: 'basic',
        labelKey: 'h3',
        keywords: ['h3', 'heading', '标题', '三级'],
        icon: <H3Icon />,
        run: run(() => editor?.chain().focus().setHeading({ level: 3 }).run()),
      },
      {
        id: 'bullet',
        group: 'block',
        labelKey: 'bullet',
        keywords: ['bullet', 'list', '无序', '列表'],
        icon: <BulletListIcon />,
        run: run(() => editor?.chain().focus().toggleBulletList().run()),
      },
      {
        id: 'ordered',
        group: 'block',
        labelKey: 'ordered',
        keywords: ['ordered', 'number', '有序', '编号'],
        icon: <OrderedListIcon />,
        run: run(() => editor?.chain().focus().toggleOrderedList().run()),
      },
      {
        id: 'task',
        group: 'block',
        labelKey: 'task',
        keywords: ['task', 'todo', 'check', '任务', '待办'],
        icon: <TaskListIcon />,
        run: run(() => editor?.chain().focus().toggleTaskList().run()),
      },
      {
        id: 'quote',
        group: 'block',
        labelKey: 'quote',
        keywords: ['quote', '引用'],
        icon: <QuoteIcon />,
        run: run(() => editor?.chain().focus().toggleBlockquote().run()),
      },
      {
        id: 'code',
        group: 'block',
        labelKey: 'code',
        keywords: ['code', '代码'],
        icon: <CodeIcon />,
        run: run(() => editor?.chain().focus().toggleCodeBlock().run()),
      },
      {
        id: 'divider',
        group: 'block',
        labelKey: 'divider',
        keywords: ['divider', 'hr', '分割线', '分隔'],
        icon: <DividerIcon />,
        run: run(() => editor?.chain().focus().setHorizontalRule().run()),
      },
      {
        id: 'table',
        group: 'block',
        labelKey: 'table',
        keywords: ['table', '表格'],
        icon: <TableIcon />,
        run: run(() =>
          editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
        ),
      },
      {
        id: 'inline-math',
        group: 'math',
        labelKey: 'inlineMath',
        keywords: ['math', 'formula', 'latex', '公式', '数学'],
        icon: <MathIcon />,
        run: run(() => insertMath('inlineMath')),
      },
      {
        id: 'block-math',
        group: 'math',
        labelKey: 'blockMath',
        keywords: ['math', 'formula', 'block', '公式块', '数学'],
        icon: <MathBlockIcon />,
        run: run(() => insertMath('blockMath')),
      },
      {
        id: 'image',
        group: 'media',
        labelKey: 'image',
        keywords: ['image', 'photo', '图片', '照片'],
        icon: <CanvasIcon />,
        run: run(onPickImage),
      },
      {
        id: 'attachment',
        group: 'media',
        labelKey: 'attachment',
        keywords: ['attachment', 'file', '附件', '文件'],
        icon: <CodeIcon />,
        run: run(onPickAttachment),
      },
      {
        id: 'whiteboard',
        group: 'media',
        labelKey: 'whiteboard',
        keywords: ['canvas', 'whiteboard', 'draw', '白板', '画板'],
        icon: <CanvasIcon />,
        run: run(() => void insertCanvas()),
      },
      {
        id: 'note-link',
        group: 'media',
        labelKey: 'noteLink',
        keywords: ['link', 'note', '链接', '引用'],
        icon: <LinkIcon />,
        run: run(openNotePicker),
      },
    ];
  }, [editor, insertMath, insertCanvas, onPickImage, onPickAttachment, openNotePicker]);

  /* ---------------------------------------------------------------- */
  /* Imperative handle                                                 */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    if (!handleRef) return;
    handleRef.current = {
      insertMarkdown: (fragment: string) => {
        if (!editor) return;
        editor.chain().focus().insertContent(parseNoteMarkdown(fragment)).run();
      },
      insertImage: (src: string, alt: string) => {
        editor?.chain().focus().setImage({ src, alt }).run();
      },
      focus: () => editor?.commands.focus(),
      getMarkdown: () => editor?.getMarkdown() ?? '',
    };
    return () => {
      handleRef.current = null;
    };
  }, [editor, handleRef]);

  if (!editor) return <div className="note-prose note-prose--loading" />;

  const inTable = toolbarState?.table ?? false;

  return (
    <div className="note-editor-shell">
      <div className="note-toolbar" role="toolbar" aria-label={t('editor.toolbar')}>
        <div className="note-toolbar__group">
          <BlockTypeSelect editor={editor} />
          <select
            className="note-block-actions"
            aria-label={t('editor.blockActions')}
            value=""
            onChange={(event) => actOnBlocks(editor, event.target.value as BlockAction)}
          >
            <option value="" disabled>
              {t('editor.blockActions')}
            </option>
            {(['duplicateBlock', 'moveBlockUp', 'moveBlockDown', 'deleteBlock'] as const).map(
              (action) => (
                <option key={action} value={action} disabled={!canActOnBlocks(editor, action)}>
                  {t(`editor.${action}`)}
                </option>
              ),
            )}
          </select>
        </div>
        <span className="note-toolbar__divider" aria-hidden />
        <div className="note-toolbar__group">
          <ToolButton
            label={t('editor.bold')}
            active={editor.isActive('bold')}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <BoldIcon />
          </ToolButton>
          <ToolButton
            label={t('editor.italic')}
            active={editor.isActive('italic')}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <ItalicIcon />
          </ToolButton>
          <ToolButton
            label={t('editor.strike')}
            active={editor.isActive('strike')}
            onClick={() => editor.chain().focus().toggleStrike().run()}
          >
            <StrikeIcon />
          </ToolButton>
          <ToolButton
            label={t('editor.inlineCode')}
            active={editor.isActive('code')}
            onClick={() => editor.chain().focus().toggleCode().run()}
          >
            <CodeIcon />
          </ToolButton>
          <select
            className="note-link-actions"
            aria-label={t('editor.link')}
            value=""
            onChange={(event) => {
              if (event.target.value === 'internal') {
                openNotePicker();
                return;
              }
              const previous = String(editor.getAttributes('link').href ?? '');
              const url = window.prompt(t('editor.linkPrompt'), previous);
              if (url === null) return;
              if (url === '') {
                editor.chain().focus().extendMarkRange('link').unsetLink().run();
                return;
              }
              editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
            }}
          >
            <option value="" disabled>
              {t('editor.link')}
            </option>
            <option value="internal">{t('editor.slash.noteLink')}</option>
            <option value="external">{t('editor.linkPrompt')}</option>
          </select>
        </div>
        <span className="note-toolbar__divider" aria-hidden />
        <div className="note-toolbar__group">
          <ToolButton label={t('editor.slash.inlineMath')} onClick={() => insertMath('inlineMath')}>
            <MathIcon />
          </ToolButton>
          <ToolButton label={t('editor.slash.blockMath')} onClick={() => insertMath('blockMath')}>
            <MathBlockIcon />
          </ToolButton>
          <ToolButton
            label={t('editor.slash.table')}
            onClick={() =>
              editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
            }
          >
            <TableIcon />
          </ToolButton>
          <ToolButton label={t('editor.slash.whiteboard')} onClick={() => void insertCanvas()}>
            <CanvasIcon />
          </ToolButton>
        </div>
        <span className="note-toolbar__spacer" />
        <div className="note-toolbar__group">
          <ToolButton
            label={t('editor.undo')}
            disabled={!editor.can().undo()}
            onClick={() => editor.chain().focus().undo().run()}
          >
            <UndoIcon />
          </ToolButton>
          <ToolButton
            label={t('editor.redo')}
            disabled={!editor.can().redo()}
            onClick={() => editor.chain().focus().redo().run()}
          >
            <RedoIcon />
          </ToolButton>
        </div>
      </div>

      {inTable && (
        <div className="note-toolbar note-toolbar--context" role="toolbar">
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => editor.chain().focus().addRowAfter().run()}
          >
            {t('editor.table.addRow')}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => editor.chain().focus().addColumnAfter().run()}
          >
            {t('editor.table.addColumn')}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => editor.chain().focus().deleteRow().run()}
          >
            {t('editor.table.deleteRow')}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => editor.chain().focus().deleteColumn().run()}
          >
            {t('editor.table.deleteColumn')}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--small editor__danger"
            onClick={() => editor.chain().focus().deleteTable().run()}
          >
            {t('editor.table.deleteTable')}
          </button>
        </div>
      )}

      <NoteOutline editor={editor} />

      <div className="note-editor-surface">
        {/*
          `nested` lets the handle target list items and blockquote children, not
          just top-level blocks — that is what makes dragging a list item into
          another list possible. Dragging *several* blocks at once goes through
          the block selection instead, which the handle already understands.
        */}
        <DragHandle
          editor={editor}
          className="note-drag-handle"
          nested
          onNodeChange={({ pos }) => {
            hoveredBlock.current = pos;
          }}
        >
          <button
            type="button"
            className="note-drag-handle__grip"
            aria-label={t('editor.dragBlock')}
            title={t('editor.dragBlock')}
            onClick={(event) => {
              // Clicking the grip selects the block; Shift extends the existing
              // block range. Dragging is handled by the extension itself.
              const pos = hoveredBlock.current;
              if (pos === null || !editor) return;
              if (selectBlockAt(editor, pos, event.shiftKey)) event.preventDefault();
            }}
          >
            <GripIcon />
          </button>
        </DragHandle>
        <EditorContent editor={editor} className="note-editor-content" />
        <SlashMenu />
        <WikiLinkMenu menu={wikiMenu} />
      </div>

      {math && <MathPopover editor={editor} target={math} onClose={() => setMath(null)} />}

      {pickerOpen && (
        <NotePicker
          candidates={candidates}
          onClose={() => setPickerOpen(false)}
          onPick={insertNoteLink}
        />
      )}
    </div>
  );
}

function ToolButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`note-toolbar__button${active ? ' is-active' : ''}`}
      aria-label={label}
      aria-pressed={active}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

const BLOCK_TYPES = [
  { value: 'paragraph', labelKey: 'paragraph' },
  { value: 'h1', labelKey: 'heading1' },
  { value: 'h2', labelKey: 'heading2' },
  { value: 'h3', labelKey: 'heading3' },
] as const;

function BlockTypeSelect({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const current = editor.isActive('heading', { level: 1 })
    ? 'h1'
    : editor.isActive('heading', { level: 2 })
      ? 'h2'
      : editor.isActive('heading', { level: 3 })
        ? 'h3'
        : 'paragraph';

  return (
    <label className="note-toolbar__select">
      <span className="sr-only">{t('editor.blockType')}</span>
      <select
        value={current}
        aria-label={t('editor.blockType')}
        onChange={(event) => {
          const value = event.target.value;
          if (value === 'paragraph') editor.chain().focus().setParagraph().run();
          else
            editor
              .chain()
              .focus()
              .setHeading({ level: Number(value.slice(1)) as 1 | 2 | 3 })
              .run();
        }}
      >
        {BLOCK_TYPES.map((type) => (
          <option key={type.value} value={type.value}>
            {t(`editor.${type.labelKey}`)}
          </option>
        ))}
      </select>
      <ChevronDownIcon />
    </label>
  );
}

/**
 * Formula editing: a source field with a live preview, anchored above the node.
 *
 * Editing the LaTeX and looking at the result in the same place is the whole
 * point — a formula you cannot read while typing it is a code block with extra
 * steps.
 */
function MathPopover({
  editor,
  target,
  onClose,
}: {
  editor: Editor;
  target: MathTarget;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [latex, setLatex] = useState(target.latex);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const coords = (() => {
    try {
      return editor.view.coordsAtPos(target.pos);
    } catch {
      return null;
    }
  })();

  const apply = () => {
    const { state, view } = editor;
    const node = state.doc.nodeAt(target.pos);
    if (node) {
      view.dispatch(state.tr.setNodeMarkup(target.pos, undefined, { latex }));
      view.focus();
    }
    onClose();
  };

  const style = coords
    ? { left: Math.max(12, coords.left - 24), top: coords.bottom + 8 }
    : { left: 24, top: 120 };

  return (
    <div className="math-popover" style={style} role="dialog" aria-label={t('editor.mathEdit')}>
      <p className="math-popover__title">{t('editor.mathEdit')}</p>
      <textarea
        ref={inputRef}
        className="math-popover__input"
        value={latex}
        rows={2}
        spellCheck={false}
        aria-label={t('editor.mathSource')}
        onChange={(event) => setLatex(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            apply();
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          }
        }}
      />
      <div className="math-popover__actions">
        <button type="button" className="btn btn--ghost btn--small" onClick={onClose}>
          {t('editor.mathCancel')}
        </button>
        <button type="button" className="btn btn--primary btn--small" onClick={apply}>
          {t('editor.mathApply')}
        </button>
      </div>
    </div>
  );
}
