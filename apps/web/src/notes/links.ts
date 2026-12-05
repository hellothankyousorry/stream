/**
 * `[[Title]]` input shorthand for internal links.
 *
 * The storage format is a normal Markdown link `[Title](stream://note/<id>)`
 * (see `@stream/core` `note-links.ts` for why). `[[…]]` only exists while the
 * user is typing: on the editor side we detect it, resolve a title to a note id,
 * and rewrite the document to the portable form. Nothing written to disk keeps
 * the double-bracket syntax.
 *
 * This module is pure (no React, no CodeMirror) so the resolution rules can be
 * tested without an editor.
 */

/** Where a `[[…]]` shorthand sits inside a document. */
export interface ShorthandMatch {
  /** Index of the opening `[[`. */
  start: number;
  /** Index just after the closing `]]`. */
  end: number;
  /** The text between the brackets, trimmed of surrounding whitespace. */
  query: string;
}

/**
 * The open `[[…` the cursor is currently inside, or `null`.
 *
 * Only a shorthand with no `]]` yet is returned: once it is closed the editor
 * resolves it immediately, so a completed pair should already be gone from the
 * buffer. We keep `[[` and `]]` so a user can still escape them (type `[[`, then
 * a space, then `]]`) without triggering a link.
 */
export function openShorthand(text: string, cursor: number): ShorthandMatch | null {
  const opening = text.lastIndexOf('[[', cursor - 1);
  if (opening < 0) return null;

  // A closed `]]` between the opening and the cursor means this one is done.
  const closing = text.indexOf(']]', opening + 2);
  if (closing >= 0 && closing < cursor) return null;

  const query = text.slice(opening + 2, cursor);
  // Escaping: a query that already contains a space is a plain literal, not a
  // title. Titles are single-line; a newline also ends the shorthand.
  if (query.includes(' ') || query.includes('\n')) return null;

  return { start: opening, end: cursor, query: query.trim() };
}

/**
 * The `[[query]]` the cursor is inside or immediately after, or `null`.
 *
 * Used to offer completions while typing and to resolve on `]]`.
 */
export function closedShorthand(text: string, cursor: number): ShorthandMatch | null {
  // The closest `]]` at or before the cursor — the one the cursor just typed.
  const end = text.lastIndexOf(']]', cursor);
  if (end < 0) return null;
  const opening = text.lastIndexOf('[[', end);
  if (opening < 0) return null;

  const query = text.slice(opening + 2, end);
  if (query.includes(' ') || query.includes('\n')) return null;

  return { start: opening, end: end + 2, query: query.trim() };
}

/** Exact and substring title matching for a shorthand query. */
export function matchNoteTitles(
  query: string,
  candidates: ReadonlyArray<{ id: string; title: string }>,
  limit = 8,
): Array<{ id: string; title: string }> {
  const q = query.toLowerCase();
  if (!q) return candidates.slice(0, limit);

  const starts: Array<{ id: string; title: string }> = [];
  const contains: Array<{ id: string; title: string }> = [];
  for (const candidate of candidates) {
    const title = candidate.title.toLowerCase();
    if (title === q) {
      starts.unshift(candidate);
    } else if (title.startsWith(q)) {
      starts.push(candidate);
    } else if (title.includes(q)) {
      contains.push(candidate);
    }
  }
  return [...starts, ...contains].slice(0, limit);
}

/**
 * Replaces the shorthand at `match` with a real Markdown link, returning the new
 * text and the index just after the inserted link (where the cursor should go).
 */
export function expandShorthand(
  text: string,
  match: ShorthandMatch,
  id: string,
  label: string,
): { text: string; cursor: number } {
  const escaped = label.replace(/([\\\]])/g, '\\$1') || '未命名笔记';
  const link = `[${escaped}](stream://note/${id})`;
  const next = text.slice(0, match.start) + link + text.slice(match.end);
  return { text: next, cursor: match.start + link.length };
}
