/**
 * Feed normalisation.
 *
 * World supports RSS, Atom and JSON Feed as first-class sources. Everything is
 * converted here into one shape so the storage layer and the UI never branch on
 * feed dialect. Anything that is not one of those three must go through a
 * Connector (see @stream/connectors).
 */

export type FeedKind = 'rss' | 'atom' | 'jsonfeed';

export interface ParsedItem {
  /** Stable identifier within the feed; falls back to a hash of the link. */
  externalId: string;
  title: string;
  link: string | null;
  author: string | null;
  summary: string | null;
  contentHtml: string | null;
  imageUrl: string | null;
  /** Optional direct audio/video enclosure, separate from the article's original link. */
  mediaUrl?: string | null;
  mediaType?: string | null;
  publishedAt: number | null;
}

export interface ParsedFeed {
  kind: FeedKind;
  title: string;
  siteUrl: string | null;
  description: string;
  iconUrl: string | null;
  items: ParsedItem[];
}

export class FeedParseError extends Error {
  constructor(
    message: string,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = 'FeedParseError';
  }
}
