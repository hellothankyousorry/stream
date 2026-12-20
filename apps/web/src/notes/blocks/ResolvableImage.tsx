/**
 * Images and whiteboard previews inside a note.
 *
 * The Markdown for an attachment is `![name](stream://attachment/<id>)`: the id
 * is stable and syncs, the bytes live on the device. A plain `<img src>` would
 * therefore render nothing, so the image node resolves its own `src` first:
 *
 *  - `stream://attachment/<id>` → an object URL for the stored bytes;
 *  - `stream://canvas/<nodeId>` → the cached SVG preview of that whiteboard;
 *  - anything else → the URL as written.
 *
 * Resolution is asynchronous and can fail (bytes not on this device yet, canvas
 * deleted). Failure renders a labelled placeholder instead of a broken image,
 * because a silent grey box teaches the user nothing.
 */
import Image, { type ImageOptions } from '@tiptap/extension-image';
import { ReactNodeViewRenderer, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../lib/hooks';
import { resolvePlatform } from '../../platform';
import { attachmentIdFromUrl } from '../attachments';
import { previewDataUrl, readCanvasEnvelope } from '../../canvas/document';

export const CANVAS_PREFIX = 'stream://canvas/';

/** The canvas node id a `stream://canvas/…` URL points at, or `null`. */
export function canvasIdFromUrl(url: string): string | null {
  if (!url.startsWith(CANVAS_PREFIX)) return null;
  const id = url.slice(CANVAS_PREFIX.length);
  return /^[0-9a-fA-F-]{36}$/.test(id) ? id.toLowerCase() : null;
}

/** The Markdown for a whiteboard embedded in a note. */
export function canvasMarkdown(nodeId: string, label: string): string {
  const safe = label.replace(/([\\\]])/g, '\\$1');
  return `![${safe}](${CANVAS_PREFIX}${nodeId})`;
}

type Resolved =
  | { kind: 'loading' }
  | { kind: 'image'; url: string }
  | { kind: 'canvas'; nodeId: string; preview: string | null }
  | { kind: 'missing' };

function ImageView(props: NodeViewProps) {
  const src = String(props.node.attrs.src ?? '');
  const alt = String(props.node.attrs.alt ?? '');
  const { store, revision } = useStore();
  // Notes stays mounted behind the canvas. Refresh its preview after saves without
  // recreating attachment URLs on every store mutation.
  const canvasRevision = canvasIdFromUrl(src) ? revision : 0;
  const { t } = useTranslation();
  const [resolved, setResolved] = useState<Resolved>(() =>
    src.startsWith('stream://') ? { kind: 'loading' } : { kind: 'image', url: src },
  );
  // `NodeViewProps['extension']` is `any`; this is the only place the
  // extension's own options type is reasserted.
  const extension = props.extension as unknown as { options: ResolvableImageOptions };
  const onOpenCanvas = extension.options.onOpenCanvas;

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    const canvasId = canvasIdFromUrl(src);
    if (canvasId) {
      void store
        .getCanvas(canvasId)
        .then((entry) => {
          if (cancelled) return;
          if (!entry) {
            setResolved({ kind: 'missing' });
            return;
          }
          const envelope = readCanvasEnvelope(entry.canvas.document);
          setResolved({
            kind: 'canvas',
            nodeId: canvasId,
            preview: envelope ? previewDataUrl(envelope.preview) : null,
          });
        })
        .catch(() => {
          if (!cancelled) setResolved({ kind: 'missing' });
        });
      return () => {
        cancelled = true;
      };
    }

    const attachmentId = attachmentIdFromUrl(src);
    if (!attachmentId) {
      setResolved({ kind: 'image', url: src });
      return;
    }

    setResolved({ kind: 'loading' });
    void resolvePlatform()
      .then((platform) => platform.attachments.url(attachmentId))
      .then((url) => {
        if (cancelled || !url) {
          if (!cancelled) setResolved({ kind: 'missing' });
          return;
        }
        objectUrl = url;
        setResolved({ kind: 'image', url });
      })
      .catch(() => {
        if (!cancelled) setResolved({ kind: 'missing' });
      });

    return () => {
      cancelled = true;
      if (objectUrl) {
        void resolvePlatform().then((platform) => platform.attachments.release(objectUrl!));
      }
    };
  }, [src, store, canvasRevision]);

  return (
    <NodeViewWrapper className="note-image" data-type="note-image">
      {resolved.kind === 'loading' && (
        <span className="note-image__placeholder">{t('common.loading')}</span>
      )}
      {resolved.kind === 'missing' && (
        <span className="note-image__placeholder">{t('notes.attachments')} · —</span>
      )}
      {resolved.kind === 'image' && (
        <img src={resolved.url} alt={alt} loading="lazy" draggable={false} />
      )}
      {resolved.kind === 'canvas' && (
        <button
          type="button"
          className="note-canvas-card"
          onClick={() => onOpenCanvas?.(resolved.nodeId)}
          title={t('canvas.open')}
        >
          {resolved.preview ? (
            <img src={resolved.preview} alt={alt || t('canvas.previewAlt')} draggable={false} />
          ) : (
            <span className="note-canvas-card__empty">{t('canvas.open')}</span>
          )}
          <span className="note-canvas-card__label">{alt || t('canvas.title')}</span>
        </button>
      )}
    </NodeViewWrapper>
  );
}

export interface ResolvableImageOptions extends ImageOptions {
  /** Opens the whiteboard a `stream://canvas/…` source points at. */
  onOpenCanvas?: (nodeId: string) => void;
}

export const ResolvableImage = Image.extend<ResolvableImageOptions>({
  addOptions() {
    return {
      ...this.parent!(),
      onOpenCanvas: undefined,
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(ImageView);
  },
});
