/**
 * The whiteboard.
 *
 * A whiteboard is a `canvas` node with an editable Excalidraw document behind it
 * (`Canvas.document`, see `canvas/document.ts`). Notes reference it by node id,
 * so the same board can be opened from the note, from Library, or from a link —
 * there is no copy of the drawing inside the note.
 *
 * Saving is debounced and serialised: Excalidraw emits a change for every mouse
 * move, and a database write per stroke would turn a doodle into an op-log flood.
 * The document is written only when the drawing actually differs.
 *
 * Excalidraw is ~50 MB of JavaScript. It is imported by this module only, and
 * this module is loaded lazily from the router, so opening a note never pays for
 * it.
 */
import { Excalidraw, exportToSvg } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import './canvas.css';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types';
/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion -- the type-aware
   lint resolver cannot resolve @excalidraw/excalidraw's `element/types` subpath, so
   `ExcalidrawElement` is `any` to ESLint while `tsc` sees the real type. The casts
   this rule complains about are exactly the ones the compiler requires. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../lib/hooks';
import { MAX_PREVIEW_BYTES, emptyCanvasEnvelope, readCanvasEnvelope } from './document';

/** A single canvas document above this size is refused rather than truncated. */
const MAX_DOCUMENT_BYTES = 1_200_000;
const SAVE_DEBOUNCE_MS = 900;

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/** The app state worth restoring: where you were looking, and on what. */
const APP_STATE_KEYS = [
  'viewBackgroundColor',
  'scrollX',
  'scrollY',
  'zoom',
  'gridSize',
  'currentItemStrokeColor',
  'currentItemBackgroundColor',
] as const;

export function CanvasView({ nodeId, onBack }: { nodeId: string; onBack: () => void }) {
  const { t } = useTranslation();
  const { store, mutate } = useStore();
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const [initial, setInitial] = useState<{
    elements: ExcalidrawElement[];
    appState: Partial<AppState>;
    files: BinaryFiles;
  } | null>(null);

  const elementsRef = useRef<readonly ExcalidrawElement[]>([]);
  const appStateRef = useRef<Partial<AppState>>({});
  const filesRef = useRef<Record<string, unknown>>({});
  const timerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  /** Serialised elements at the last save, so appState-only churn is ignored. */
  const savedElementsRef = useRef('');

  useEffect(() => {
    let cancelled = false;
    void store
      .getCanvas(nodeId)
      .then((entry) => {
        if (cancelled) return;
        if (!entry) {
          setState('missing');
          return;
        }
        const envelope = readCanvasEnvelope(entry.canvas.document) ?? emptyCanvasEnvelope();
        const stored = entry.canvas.document;
        // Stored elements are `unknown[]` by design (the schema layer must not
        // know what a shape is); the whiteboard is the boundary that adopts them.
        const elements = envelope.elements as ExcalidrawElement[];
        setInitial({
          elements,
          appState: envelope.appState as unknown as Partial<AppState>,
          files:
            stored.files && typeof stored.files === 'object'
              ? (stored.files as unknown as BinaryFiles)
              : ({} as BinaryFiles),
        });
        elementsRef.current = elements;
        appStateRef.current = envelope.appState;
        savedElementsRef.current = JSON.stringify(envelope.elements);
        setState('ready');
      })
      .catch(() => {
        if (!cancelled) setState('missing');
      });
    return () => {
      cancelled = true;
    };
  }, [store, nodeId]);

  const buildPreview = useCallback(async (): Promise<string | undefined> => {
    if (elementsRef.current.length === 0) return undefined;
    try {
      const markup = await renderCanvasSvg(
        elementsRef.current,
        {
          ...appStateRef.current,
          exportBackground: true,
          viewBackgroundColor: '#fffdfa',
        },
        filesRef.current as unknown as BinaryFiles,
      );
      return markup && markup.length <= MAX_PREVIEW_BYTES ? markup : undefined;
    } catch (cause) {
      // A preview is a convenience. Failing to draw one must never block a save,
      // but it must be visible in the log rather than silently absent.
      console.warn('[stream] canvas preview failed', cause);
      return undefined;
    }
  }, []);

  const flush = useCallback(async () => {
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    setSaveState('saving');

    const preview = await buildPreview();
    const envelope = {
      format: 'excalidraw' as const,
      version: 2,
      elements: [...elementsRef.current],
      appState: pickAppState(appStateRef.current),
      files: filesRef.current,
      preview,
    };

    let document = envelope;
    if (JSON.stringify(envelope).length > MAX_DOCUMENT_BYTES) {
      // Embedded images are the only thing that gets a canvas this large. Keep
      // the drawing, drop the files, and say so — silently writing a document
      // that the sync layer will choke on is worse than a visible limitation.
      document = { ...envelope, files: {}, preview: undefined };
      setNotice(t('canvas.filesTooLarge'));
    }

    try {
      await mutate((store) => store.updateCanvas(nodeId, document));
      setSaveState('saved');
    } catch (cause) {
      console.warn('[canvas] save failed', cause);
      dirtyRef.current = true;
      setSaveState('error');
    }
  }, [buildPreview, mutate, nodeId, t]);

  const schedule = useCallback(() => {
    dirtyRef.current = true;
    setSaveState('saving');
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void flush();
    }, SAVE_DEBOUNCE_MS);
  }, [flush]);

  // Save before leaving the board, including a tab close. A drawing the user can
  // see but the database does not have is the one failure this surface cannot
  // afford.
  useEffect(() => {
    const onHide = () => {
      if (dirtyRef.current) void flush();
    };
    window.addEventListener('beforeunload', onHide);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('beforeunload', onHide);
      document.removeEventListener('visibilitychange', onHide);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (dirtyRef.current) void flush();
    };
  }, [flush]);

  if (state === 'loading') {
    return (
      <div className="canvas-page">
        <p className="muted">{t('canvas.loading')}</p>
      </div>
    );
  }

  if (state === 'missing' || !initial) {
    return (
      <div className="canvas-page">
        <div className="canvas-page__bar">
          <button type="button" className="btn btn--ghost btn--small" onClick={onBack}>
            {t('canvas.backToNote')}
          </button>
        </div>
        <p className="error">{t('canvas.failed')}</p>
      </div>
    );
  }

  return (
    <div className="canvas-page">
      <div className="canvas-page__bar">
        <button type="button" className="btn btn--ghost btn--small" onClick={onBack}>
          {t('canvas.backToNote')}
        </button>
        <span className="canvas-page__title">{t('canvas.title')}</span>
        <span className="canvas-page__state" role="status">
          {saveState === 'saving' && t('canvas.saving')}
          {saveState === 'saved' && t('canvas.saved')}
          {saveState === 'error' && t('canvas.saveFailed')}
        </span>
      </div>
      {notice && <p className="notice">{notice}</p>}
      <div className="canvas-page__surface">
        <Excalidraw
          initialData={{
            elements: initial.elements,
            appState: initial.appState,
            files: initial.files,
            scrollToContent: true,
          }}
          onChange={(elements, appState, files) => {
            elementsRef.current = elements;
            appStateRef.current = appState;
            filesRef.current = files;
            // Excalidraw emits on selection, hover and scroll changes too. Only a
            // changed drawing is worth a database write; the view state rides
            // along with the next real save.
            if (JSON.stringify(elements) === savedElementsRef.current) return;
            savedElementsRef.current = JSON.stringify(elements);
            schedule();
          }}
          langCode={document.documentElement.lang.startsWith('zh') ? 'zh-CN' : 'en'}
          // No `UIOptions` override: WP6-B2 recorded that configuring
          // `canvasActions` breaks Excalidraw's own state in this version, and
          // hiding "load scene" is not worth a board that cannot draw.
        />
      </div>
    </div>
  );
}

/**
 * Serialises the current scene to SVG.
 *
 * The disable below is not about our code: `@excalidraw/excalidraw@0.18.1`
 * re-exports `exportToSvg` from `@excalidraw/utils/export`, a specifier its own
 * `.d.ts` cannot resolve, so the imported value is typed `error` and every use of
 * it trips the type-aware rules. The wrapper narrows the result to a string
 * immediately, so the untyped surface does not spread past this function.
 */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return -- see the comment above */
async function renderCanvasSvg(
  elements: readonly ExcalidrawElement[],
  appState: Partial<AppState>,
  files: BinaryFiles,
): Promise<string | undefined> {
  const svg = await exportToSvg({ elements, appState, files, exportPadding: 16 });
  return svg.outerHTML;
}
/* eslint-enable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */

/** Only the keys that make the board look the same when reopened. */
function pickAppState(appState: Partial<AppState>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of APP_STATE_KEYS) {
    if (appState[key] !== undefined) out[key] = appState[key];
  }
  return out;
}
