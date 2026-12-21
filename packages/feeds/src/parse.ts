import { XMLParser } from 'fast-xml-parser';
import { FeedParseError, type FeedKind, type ParsedFeed, type ParsedItem } from './types.js';
import { asArray, parseDate, shortHash, textOf, toPlainText } from './text.js';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
  parseTagValue: false,
  processEntities: true,
  allowBooleanAttributes: true,
});

type Dict = Record<string, unknown>;

function dict(value: unknown): Dict | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Dict;
}

function dig(value: unknown, ...keys: string[]): unknown {
  let current: unknown = value;
  for (const key of keys) {
    const node = dict(current);
    if (!node) return undefined;
    current = node[key];
  }
  return current;
}

/** Detects the dialect without trusting the Content-Type header. */
export function detectFeedKind(body: string): FeedKind | null {
  const head = body.trimStart().slice(0, 2000);
  if (head.startsWith('{')) {
    return head.includes('"version"') ? 'jsonfeed' : null;
  }
  if (/<rss[\s>]/i.test(head) || /<rdf:RDF[\s>]/i.test(head)) return 'rss';
  if (/<feed[\s>]/i.test(head) && /xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2005\/Atom/i.test(head)) {
    return 'atom';
  }
  if (/<feed[\s>]/i.test(head)) return 'atom';
  return null;
}

function normalizeLink(candidate: unknown): string | null {
  const node = dict(candidate);
  if (node) {
    const href = typeof node['@_href'] === 'string' ? node['@_href'] : null;
    if (href) return href;
  }
  return textOf(candidate);
}

function pickAtomLink(entries: unknown): string | null {
  const links = asArray(entries)
    .map(dict)
    .filter((link): link is Dict => link !== null);
  const alternate = links.find(
    (link) => link['@_rel'] === 'alternate' || link['@_rel'] === undefined,
  );
  const chosen = alternate ?? links[0];
  const href = chosen?.['@_href'];
  return typeof href === 'string' ? href : null;
}

/** Identity fallback for feeds that omit `id`: prefer the link, then the title. */
function fallbackKey(item: Dict): string {
  if (typeof item.url === 'string') return item.url;
  if (typeof item.title === 'string') return item.title;
  return '';
}

function mediaEnclosure(
  candidates: unknown[],
  urlKey: string,
  typeKey: string,
): Pick<ParsedItem, 'mediaUrl' | 'mediaType'> {
  for (const candidate of candidates.map(dict)) {
    const url = candidate?.[urlKey];
    const rawType = candidate?.[typeKey];
    if (typeof url !== 'string' || !url.trim() || typeof rawType !== 'string') continue;
    const mediaType = rawType.toLowerCase().split(';')[0]?.trim();
    if (mediaType && /^(audio|video)\/[a-z0-9.+-]+$/.test(mediaType)) {
      return { mediaUrl: url.trim(), mediaType };
    }
  }
  return {};
}

function thumbnail(item: Dict): string | null {
  const image = dict(asArray(item['media:thumbnail'])[0]);
  return typeof image?.['@_url'] === 'string' ? image['@_url'] : null;
}

function rssImage(item: Dict): string | null {
  const enclosure = dict(asArray(item.enclosure)[0]);
  if (enclosure && typeof enclosure['@_url'] === 'string') {
    const rawType = enclosure['@_type'];
    const type = typeof rawType === 'string' ? rawType : '';
    if (type === '' || type.startsWith('image/')) return enclosure['@_url'];
  }
  const media = dict(item['media:content']);
  if (
    media &&
    typeof media['@_url'] === 'string' &&
    (media['@_medium'] === 'image' ||
      media['@_type'] === undefined ||
      (typeof media['@_type'] === 'string' && media['@_type'].startsWith('image/')))
  ) {
    return media['@_url'];
  }
  return thumbnail(item);
}

function parseRss(doc: Dict): ParsedFeed {
  const rss = dict(doc.rss);
  const channel = dict(rss?.channel) ?? dict(dig(doc, 'rdf:RDF', 'channel'));
  if (!channel) throw new FeedParseError('rss feed has no channel');

  const items = asArray(channel.item)
    .map(dict)
    .filter((item): item is Dict => item !== null)
    .map((item): ParsedItem => {
      const link = normalizeLink(item.link ?? item['atom:link']);
      const guid = textOf(item.guid) ?? textOf(item['dc:identifier']) ?? link;
      const content = textOf(item['content:encoded']) ?? textOf(item.description);
      const author =
        textOf(item['dc:creator']) ?? textOf(item.author) ?? textOf(dig(item, 'itunes:author'));
      return {
        externalId: guid ?? shortHash(`${textOf(item.title) ?? ''}|${link ?? ''}`),
        title: textOf(item.title) ?? '(untitled)',
        link,
        author,
        summary: content ? toPlainText(content) : null,
        contentHtml: content,
        imageUrl: rssImage(item),
        ...mediaEnclosure(
          [...asArray(item.enclosure), ...asArray(item['media:content'])],
          '@_url',
          '@_type',
        ),
        publishedAt: parseDate(textOf(item.pubDate) ?? textOf(item['dc:date'])),
      };
    });

  return {
    kind: 'rss',
    title: textOf(channel.title) ?? '',
    siteUrl: textOf(channel.link),
    description: textOf(channel.description) ?? '',
    iconUrl: textOf(dig(channel, 'image', 'url')) ?? textOf(dig(channel, 'itunes:image', '@_href')),
    items,
  };
}

function parseAtom(doc: Dict): ParsedFeed {
  const feed = dict(doc.feed);
  if (!feed) throw new FeedParseError('atom document has no <feed>');

  const items = asArray(feed.entry)
    .map(dict)
    .filter((entry): entry is Dict => entry !== null)
    .map((entry): ParsedItem => {
      const group = dict(entry['media:group']);
      const content =
        textOf(entry.content) ?? textOf(entry.summary) ?? textOf(group?.['media:description']);
      const authorName = textOf(dig(entry, 'author', 'name'));
      return {
        externalId: textOf(entry.id) ?? shortHash(JSON.stringify({ t: textOf(entry.title) })),
        title: textOf(entry.title) ?? '(untitled)',
        link: pickAtomLink(entry.link),
        author: authorName,
        summary: textOf(entry.summary)
          ? toPlainText(textOf(entry.summary) ?? '')
          : content
            ? toPlainText(content)
            : null,
        contentHtml: content,
        imageUrl: (group && thumbnail(group)) || thumbnail(entry),
        ...mediaEnclosure(
          asArray(entry.link).filter((link) => dict(link)?.['@_rel'] === 'enclosure'),
          '@_href',
          '@_type',
        ),
        publishedAt: parseDate(textOf(entry.published) ?? textOf(entry.updated)),
      };
    });

  return {
    kind: 'atom',
    title: textOf(feed.title) ?? '',
    siteUrl: pickAtomLink(feed.link),
    description: textOf(feed.subtitle) ?? '',
    iconUrl: textOf(feed.icon) ?? textOf(feed.logo),
    items,
  };
}

function parseJsonFeed(body: string): ParsedFeed {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body) as unknown;
  } catch (error) {
    throw new FeedParseError('invalid JSON feed document', error);
  }
  const doc = dict(parsed);
  if (!doc) throw new FeedParseError('json feed is not an object');

  const items = asArray(doc.items)
    .map(dict)
    .filter((item): item is Dict => item !== null)
    .map((item): ParsedItem => {
      const content = typeof item.content_html === 'string' ? item.content_html : null;
      const summary = typeof item.summary === 'string' ? item.summary : null;
      const authors = asArray(item.authors).map(dict);
      const authorName = authors[0] && typeof authors[0].name === 'string' ? authors[0].name : null;
      return {
        externalId: typeof item.id === 'string' ? item.id : shortHash(fallbackKey(item)),
        title: typeof item.title === 'string' ? item.title : '(untitled)',
        link: typeof item.url === 'string' ? item.url : null,
        author: authorName,
        summary: summary ?? (content ? toPlainText(content) : null),
        contentHtml: content,
        imageUrl: typeof item.image === 'string' ? item.image : null,
        ...mediaEnclosure(asArray(item.attachments), 'url', 'mime_type'),
        publishedAt: parseDate(item.date_published),
      };
    });

  return {
    kind: 'jsonfeed',
    title: typeof doc.title === 'string' ? doc.title : '',
    siteUrl: typeof doc.home_page_url === 'string' ? doc.home_page_url : null,
    description: typeof doc.description === 'string' ? doc.description : '',
    iconUrl: typeof doc.icon === 'string' ? doc.icon : null,
    items,
  };
}

/**
 * Parses a feed body into the normalised shape.
 * Throws `FeedParseError` for anything unrecognised, so a bad subscription can
 * be surfaced on the Source row (`lastError`) instead of silently disappearing.
 */
export function parseFeed(body: string): ParsedFeed {
  if (body.trim() === '') throw new FeedParseError('empty document');
  const kind = detectFeedKind(body);
  if (kind === 'jsonfeed') return dedupe(parseJsonFeed(body));

  let doc: Dict;
  try {
    doc = parser.parse(body) as Dict;
  } catch (error) {
    throw new FeedParseError('invalid XML document', error);
  }

  if (kind === 'rss') return dedupe(parseRss(doc));
  if (kind === 'atom') return dedupe(parseAtom(doc));

  // Fall back on the root element when the prologue is unusual.
  if (dict(doc.rss)) return dedupe(parseRss(doc));
  if (dict(doc.feed)) return dedupe(parseAtom(doc));
  throw new FeedParseError('unrecognised feed format');
}

function dedupe(feed: ParsedFeed): ParsedFeed {
  const seen = new Set<string>();
  const items = feed.items.filter((item) => {
    if (seen.has(item.externalId)) return false;
    seen.add(item.externalId);
    return true;
  });
  return { ...feed, items };
}
