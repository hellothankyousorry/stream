/**
 * Internal links, read out of Markdown rather than stored beside it.
 *
 * A note's body is the only source of truth for what it links to. The obvious
 * alternative — writing a row into `relations` every time a link is typed —
 * creates a second copy of a fact that already exists in the text, and the two
 * can disagree after an undo, a paste, or a merge from another device. Since the
 * body already syncs as one field (ADR-0003), links and their backlinks travel
 * with it for free.
 *
 * Two consequences are deliberate:
 *
 *  - a link is addressed by node id, not by title, so renaming a note cannot
 *    silently repoint or break every reference to it;
 *  - `[[Title]]` is *input shorthand* in the editor, not a storage format. It is
 *    expanded to a normal Markdown link when inserted, so the file stays portable.
 *
 * Links inside code (fenced blocks and inline spans) are not links. A note that
 * documents this syntax must not thereby acquire a backlink to itself.
 */
import { isId } from './ids.js';

export const NOTE_LINK_PREFIX = 'stream://note/';

/** A Markdown link whose destination is a note. */
const LINK_RE =
  /\[((?:[^\]\\]|\\.)*)\]\((stream:\/\/note\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}))\)/g;

/** An autolink: `<stream://note/…>`. */
const AUTOLINK_RE =
  /<(stream:\/\/note\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}))>/g;

/** `[label](stream://note/id)` with the label escaped enough to stay a link. */
export function noteLink(id: string, label: string): string {
  const trimmed = label.replace(/\s+/g, ' ').trim();
  const safeLabel = trimmed.replace(/([\\\]])/g, '\\$1');
  return `[${safeLabel || '未命名笔记'}](${NOTE_LINK_PREFIX}${id})`;
}

/** The node id a `stream://note/…` URL points at, or `null`. */
export function noteIdFromUrl(url: string): string | null {
  if (!url.startsWith(NOTE_LINK_PREFIX)) return null;
  const id = url.slice(NOTE_LINK_PREFIX.length);
  return isId(id) ? id.toLowerCase() : null;
}

/**
 * Markdown with fenced code blocks blanked out, line structure preserved.
 *
 * Blanking rather than deleting keeps the surrounding text where it was, which
 * matters because this is used for scanning, not for display.
 */
export function stripFencedBlocks(markdown: string): string {
  const out: string[] = [];
  let fence: string | null = null;

  for (const line of markdown.split('\n')) {
    const trimmed = line.trimStart();
    const match = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fence === null) {
      if (match) {
        fence = match[1]!;
        out.push('');
        continue;
      }
      out.push(line);
    } else {
      // Closing fence: same character, at least as long, nothing else on the line.
      if (
        match &&
        match[1]![0] === fence[0] &&
        match[1]!.length >= fence.length &&
        trimmed === match[1]
      ) {
        fence = null;
      }
      out.push('');
    }
  }

  return out.join('\n');
}

/**
 * Markdown with all code removed, so link scanning cannot be fooled by examples.
 *
 * Fences are tracked line by line (a closing fence must use the same character
 * as the opening one, per CommonMark), then inline spans are removed. This is
 * not a Markdown parser and does not pretend to be: it only needs to be right
 * about "is this offset inside code", and the tests pin the cases that matter.
 */
export function stripCode(markdown: string): string {
  return stripFencedBlocks(markdown)
    .replace(/`+[^`\n]*`+/g, (span) => ' '.repeat(span.length))
    .replace(/<!--[\s\S]*?-->/g, (comment) => ' '.repeat(comment.length));
}

export interface NoteLinkHit {
  id: string;
  label: string;
}

/** Every distinct note this Markdown links to, in first-appearance order. */
export function extractNoteLinks(markdown: string): NoteLinkHit[] {
  const text = stripCode(markdown);
  const hits = new Map<string, string>();

  for (const match of text.matchAll(LINK_RE)) {
    const id = noteIdFromUrl(match[2]!) ?? null;
    if (id && !hits.has(id)) hits.set(id, match[1]!.replace(/\\([\\\]])/g, '$1'));
  }
  for (const match of text.matchAll(AUTOLINK_RE)) {
    const id = noteIdFromUrl(match[1]!) ?? null;
    if (id && !hits.has(id)) hits.set(id, '');
  }

  return [...hits].map(([id, label]) => ({ id, label }));
}

/** Just the ids — what backlink queries need. */
export function extractNoteLinkIds(markdown: string): string[] {
  return extractNoteLinks(markdown).map((hit) => hit.id);
}

/**
 * Whether `markdown` links to `targetId`. Separate from `extractNoteLinkIds`
 * because a backlink panel asks this for many notes and should not allocate a
 * hit list per note.
 */
export function linksTo(markdown: string, targetId: string): boolean {
  const wanted = targetId.toLowerCase();
  return extractNoteLinkIds(markdown).includes(wanted);
}

/**
 * A one-line plain-text summary for the note list.
 *
 * Markdown syntax is removed rather than rendered: the list is a place to find a
 * note, and showing it as formatted HTML would make one row look like a page.
 */
export function noteExcerpt(markdown: string, limit = 90): string {
  const text = stripFencedBlocks(markdown)
    .replace(/^```.*$/gm, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/^\s*[-:| ]{3,}\s*$/gm, ' ')
    .replace(/`([^`\n]*)`/g, '$1')
    .replace(/[*_~`]/g, '')
    .replace(/\$\$?([^$]*)\$\$?/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length <= limit) return text;
  return `${text.slice(0, limit).trimEnd()}…`;
}
