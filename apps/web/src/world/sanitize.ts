/**
 * HTML sanitisation for feed content.
 *
 * Feed HTML is untrusted input from arbitrary third parties. Before it is
 * rendered in the Reader it is scrubbed with DOMPurify: scripts, event handlers,
 * dangerous URL schemes, iframes and objects are stripped, and links are forced
 * to open in a new context. The output is injected via `dangerouslySetInnerHTML`
 * *only* after this pass — never as application HTML.
 */
import DOMPurifyFactory from 'dompurify';

const ALLOWED_TAGS = [
  'p',
  'br',
  'hr',
  'pre',
  'code',
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'strong',
  'em',
  'b',
  'i',
  'u',
  's',
  'del',
  'ins',
  'mark',
  'sub',
  'sup',
  'a',
  'img',
  'figure',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'span',
  'div',
  'small',
  'cite',
  'q',
  'abbr',
  'kbd',
  'samp',
  'var',
];

const ALLOWED_ATTR = [
  'href',
  'title',
  'src',
  'alt',
  'width',
  'height',
  'colspan',
  'rowspan',
  'start',
  'align',
  'class',
];

/**
 * DOMPurify binds to a `window`. This module runs in the browser (and in tests
 * under a jsdom environment), where `window` is always present; there is no
 * Node-without-DOM path, so a missing window is a programming error.
 */
let purifier: ReturnType<typeof DOMPurifyFactory> | null = null;
function getPurifier(): ReturnType<typeof DOMPurifyFactory> {
  if (purifier) return purifier;
  if (typeof window === 'undefined') {
    throw new Error('sanitizeHtml requires a DOM (window) environment');
  }
  purifier = DOMPurifyFactory(window);
  return purifier;
}

/** Scrub untrusted feed HTML down to a safe, readable subset. */
export function sanitizeHtml(html: string): string {
  if (!html) return '';
  return (
    getPurifier()
      .sanitize(html, {
        ALLOWED_TAGS,
        ALLOWED_ATTR,
        // Only http/https, mailto; strip javascript:, data:, vbscript: etc.
        ALLOWED_URI_REGEXP: /^(?:https?|mailto):/i,
        FORBID_TAGS: [
          'style',
          'script',
          'iframe',
          'object',
          'embed',
          'form',
          'input',
          'button',
          'svg',
          'math',
        ],
        FORBID_ATTR: ['style', 'onerror', 'onload', 'onclick'],
      })
      // Force external links to open in a new tab and never leak referrer.
      .replace(/<a\s+/g, '<a target="_blank" rel="noopener noreferrer" ')
  );
}

/** Whether a string has any content after stripping tags, for empty-state UI. */
export function isBlankHtml(html: string | null | undefined): boolean {
  if (!html) return true;
  const text = html
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length === 0;
}
