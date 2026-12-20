/**
 * Reading mode.
 *
 * A second, read-only Tiptap instance over the same schema rather than the
 * editing surface with its chrome hidden. The difference matters: a read view
 * must not be able to take a selection, open a formula editor or accept a paste.
 * `editable: false` on a separate instance gives that by construction instead of
 * by remembering to hide every affordance.
 *
 * Nothing is written here. Reading a note never produces an op.
 */
import { EditorContent, useEditor } from '@tiptap/react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { noteExtensions, parseNoteMarkdown } from './markdown/schema';
import { ResolvableImage, canvasIdFromUrl } from './blocks/ResolvableImage';
import { attachmentIdFromUrl } from './attachments';
import { resolvePlatform } from '../platform';
import { NoteOutline } from './NoteOutline';

export function ReadingView({
  markdown,
  onOpenNote,
  onOpenCanvas,
}: {
  markdown: string;
  onOpenNote: (nodeId: string) => void;
  onOpenCanvas: (nodeId: string) => void;
}) {
  const { t } = useTranslation();
  const onOpenNoteRef = useRef(onOpenNote);
  onOpenNoteRef.current = onOpenNote;
  const onOpenCanvasRef = useRef(onOpenCanvas);
  onOpenCanvasRef.current = onOpenCanvas;

  const editor = useEditor(
    {
      extensions: noteExtensions({
        image: ResolvableImage.configure({
          onOpenCanvas: (nodeId: string) => onOpenCanvasRef.current(nodeId),
        }),
      }),
      content: markdown,
      contentType: 'markdown',
      editable: false,
      editorProps: {
        attributes: {
          class: 'note-prose note-prose--reading',
          'aria-label': t('reading.label'),
        },
        handleClick: (_view, _pos, event) => {
          const anchor = (event.target as HTMLElement | null)?.closest?.('a');
          const href = anchor?.getAttribute('href') ?? '';
          if (!href) return false;

          const noteId = href.startsWith('stream://note/')
            ? href.slice('stream://note/'.length)
            : null;
          if (noteId) {
            event.preventDefault();
            onOpenNoteRef.current(noteId);
            return true;
          }

          const canvasId = canvasIdFromUrl(href);
          if (canvasId) {
            event.preventDefault();
            onOpenCanvasRef.current(canvasId);
            return true;
          }

          const attachmentId = attachmentIdFromUrl(href);
          if (attachmentId) {
            event.preventDefault();
            // Bytes live on the device; the browser can only open what it can
            // address, so hand the object URL to a new tab.
            void resolvePlatform()
              .then((platform) => platform.attachments.url(attachmentId))
              .then((url) => {
                if (url) window.open(url, '_blank', 'noopener');
              });
            return true;
          }

          if (
            href.startsWith('http://') ||
            href.startsWith('https://') ||
            href.startsWith('mailto:')
          ) {
            event.preventDefault();
            window.open(href, '_blank', 'noopener,noreferrer');
            return true;
          }

          return false;
        },
      },
    },
    [],
  );

  const lastApplied = useRef(markdown);
  useEffect(() => {
    if (!editor || markdown === lastApplied.current) return;
    const json = editor.markdown?.parse(markdown) ?? parseNoteMarkdown(markdown);
    editor.commands.setContent(json, { emitUpdate: false });
    lastApplied.current = markdown;
  }, [editor, markdown]);

  if (!editor) return <div className="note-reading note-reading--loading" />;
  if (markdown.trim() === '') {
    return (
      <div className="note-reading">
        <p className="empty">{t('reading.empty')}</p>
      </div>
    );
  }

  return (
    <div className="note-reading">
      <NoteOutline editor={editor} />
      <EditorContent editor={editor} />
    </div>
  );
}
