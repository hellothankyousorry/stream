/**
 * Attachment insertion helpers for the note editor.
 *
 * An attachment lives in two places that must stay in agreement:
 *
 *  - a metadata row in the database (name, mime, size, sha256, blob key) that
 *    syncs, and
 *  - the bytes, kept by the platform (`AppPlatform.attachments`) and never
 *    synced as part of the row.
 *
 * Inserting an image therefore writes the bytes first, then the row, then the
 * Markdown that references the row by id. The Markdown is `![name](stream://attachment/<id>)`
 * — portable, and the same shape the excerpt code already strips (note-links.ts).
 */
import { sha256Hex } from '@stream/crypto';

export const ATTACHMENT_PREFIX = 'stream://attachment/';

/** The Markdown for an image that points at an attachment row. */
export function attachmentImage(id: string, label: string): string {
  const safe = label.replace(/([\\\]])/g, '\\$1');
  return `![${safe}](${ATTACHMENT_PREFIX}${id})`;
}

/** The Markdown for a link that points at an attachment row. */
export function attachmentLink(id: string, label: string): string {
  const safe = label.replace(/([\\\]])/g, '\\$1');
  return `[${safe}](${ATTACHMENT_PREFIX}${id})`;
}

/** The attachment id a `stream://attachment/…` URL points at, or `null`. */
export function attachmentIdFromUrl(url: string): string | null {
  if (!url.startsWith(ATTACHMENT_PREFIX)) return null;
  const id = url.slice(ATTACHMENT_PREFIX.length);
  // Same shape check the platform uses; keep it loose here, the store validates.
  return /^[0-9a-fA-F-]{36}$/.test(id) ? id.toLowerCase() : null;
}

/** Whether a MIME type is renderable inline as an image. */
export function isImageMime(mime: string): boolean {
  return mime.startsWith('image/');
}

/** Content addressing: the same bytes always produce the same id. */
export async function contentHash(bytes: Uint8Array): Promise<string> {
  return sha256Hex(bytes);
}

export interface PreparedAttachment {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  sha256: string;
  blobKey: string;
}

/**
 * Turns a file from `<input type="file">` into everything the store needs.
 *
 * `blobKey` and `sha256` are both the content hash here: notes are local-first
 * and not yet inside an encrypted space, so there is no space key to key the
 * address with (ADR-0006's keying applies once notes live in a space). The id is
 * still deterministic, which is what deduplication on this device needs.
 */
export async function prepareAttachment(file: File): Promise<PreparedAttachment> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const hash = await contentHash(bytes);
  return {
    fileName: file.name,
    mimeType: file.type || 'application/octet-stream',
    bytes,
    sha256: hash,
    blobKey: hash,
  };
}
