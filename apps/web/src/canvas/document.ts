/**
 * What a canvas document actually contains.
 *
 * `Canvas.document` is an opaque JSON object at the schema level (packages/core),
 * because the storage layer has no business knowing what a whiteboard is. This
 * module is the one place that does know, so the editor, the preview and the
 * migration path agree:
 *
 * ```
 * {
 *   format: 'excalidraw',
 *   version: 2,
 *   elements: [...],          // Excalidraw's own element array, verbatim
 *   appState: { viewBackgroundColor },
 *   preview: '<svg …>'        // DERIVED. Never edited, never trusted as truth.
 * }
 * ```
 *
 * `preview` is a cached SVG so a note can show a whiteboard without loading the
 * 48 MB Excalidraw bundle. It is regenerated on save, capped in size, and safe
 * to drop: a canvas with no preview renders a placeholder, not an error.
 */
export interface CanvasEnvelope {
  format: 'excalidraw';
  version: number;
  elements: unknown[];
  appState: Record<string, unknown>;
  preview?: string;
}

/** Previews larger than this are dropped; a synced field should stay small. */
export const MAX_PREVIEW_BYTES = 60_000;

export function emptyCanvasEnvelope(): CanvasEnvelope {
  return {
    format: 'excalidraw',
    version: 2,
    elements: [],
    appState: { viewBackgroundColor: '#fffdfa' },
  };
}

/**
 * Reads a stored document into the envelope shape.
 *
 * Returns `null` when the document is not an Excalidraw envelope — a canvas
 * written by a future version, or a different whiteboard engine. The caller
 * must treat that as "cannot show this", never as "empty canvas", because
 * replacing unknown data with an empty document would destroy it.
 */
export function readCanvasEnvelope(document: Record<string, unknown>): CanvasEnvelope | null {
  if (document.format !== 'excalidraw') return null;
  const elements = document.elements;
  if (!Array.isArray(elements)) return null;
  return {
    format: 'excalidraw',
    version: typeof document.version === 'number' ? document.version : 1,
    elements,
    appState:
      document.appState && typeof document.appState === 'object'
        ? (document.appState as Record<string, unknown>)
        : {},
    preview: typeof document.preview === 'string' ? document.preview : undefined,
  };
}

/** A data URL for the cached preview, or `null` when there is none. */
export function previewDataUrl(preview: string | undefined): string | null {
  if (!preview) return null;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview)}`;
}
