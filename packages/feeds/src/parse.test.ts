import { describe, expect, it } from 'vitest';
import { detectFeedKind, FeedParseError, parseFeed } from './index.js';
import { decodeEntities, parseDate, shortHash, toPlainText } from './text.js';

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Example Blog</title>
    <link>https://example.com</link>
    <description>Notes about things</description>
    <image><url>https://example.com/icon.png</url></image>
    <item>
      <title>First &amp; foremost</title>
      <link>https://example.com/first</link>
      <guid isPermaLink="false">post-1</guid>
      <dc:creator>Ada</dc:creator>
      <description><![CDATA[<p>Hello <strong>world</strong></p>]]></description>
      <content:encoded><![CDATA[<p>Hello <strong>world</strong>, this is the body.</p>]]></content:encoded>
      <pubDate>Mon, 01 Dec 2025 10:00:00 GMT</pubDate>
      <enclosure url="https://example.com/cover.jpg" type="image/jpeg" length="1234"/>
    </item>
    <item>
      <title>Second post</title>
      <link>https://example.com/second</link>
      <description>Short one</description>
    </item>
    <item>
      <title>Second post</title>
      <link>https://example.com/second</link>
      <description>Duplicate guid, must be deduped</description>
    </item>
  </channel>
</rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom Example</title>
  <subtitle>Feed subtitle</subtitle>
  <link href="https://atom.example.com" rel="alternate"/>
  <icon>https://atom.example.com/icon.png</icon>
  <entry>
    <id>urn:uuid:1</id>
    <title>Atom entry</title>
    <link rel="alternate" href="https://atom.example.com/entry-1"/>
    <updated>2025-11-30T08:00:00Z</updated>
    <published>2025-11-29T08:00:00Z</published>
    <author><name>Grace</name></author>
    <summary>Plain summary</summary>
    <content type="html">&lt;p&gt;Body of the entry&lt;/p&gt;</content>
  </entry>
</feed>`;

const JSON_FEED = JSON.stringify({
  version: 'https://jsonfeed.org/version/1.1',
  title: 'JSON Example',
  home_page_url: 'https://json.example.com',
  description: 'json feed',
  icon: 'https://json.example.com/icon.png',
  items: [
    {
      id: 'item-1',
      url: 'https://json.example.com/1',
      title: 'JSON item',
      content_html: '<p>json body</p>',
      summary: 'json summary',
      image: 'https://json.example.com/1.png',
      date_published: '2025-11-28T12:00:00Z',
      authors: [{ name: 'Linus' }],
    },
    { id: 'item-2', title: 'No url item' },
  ],
});

describe('feed detection', () => {
  it('recognises the three supported dialects', () => {
    expect(detectFeedKind(RSS)).toBe('rss');
    expect(detectFeedKind(ATOM)).toBe('atom');
    expect(detectFeedKind(JSON_FEED)).toBe('jsonfeed');
  });

  it('rejects HTML pages and unknown payloads', () => {
    expect(detectFeedKind('<html><body>hi</body></html>')).toBeNull();
    expect(detectFeedKind('{"hello":"world"}')).toBeNull();
  });
});

describe('rss', () => {
  const feed = parseFeed(RSS);

  it('reads channel metadata', () => {
    expect(feed.kind).toBe('rss');
    expect(feed.title).toBe('Example Blog');
    expect(feed.siteUrl).toBe('https://example.com');
    expect(feed.iconUrl).toBe('https://example.com/icon.png');
  });

  it('normalises items, entities and dates', () => {
    const first = feed.items[0]!;
    expect(first.title).toBe('First & foremost');
    expect(first.externalId).toBe('post-1');
    expect(first.author).toBe('Ada');
    expect(first.link).toBe('https://example.com/first');
    expect(first.imageUrl).toBe('https://example.com/cover.jpg');
    expect(first.contentHtml).toContain('<strong>world</strong>');
    expect(first.summary).toBe('Hello world, this is the body.');
    expect(first.publishedAt).toBe(Date.parse('2025-12-01T10:00:00Z'));
  });

  it('deduplicates items that repeat the same guid', () => {
    expect(feed.items).toHaveLength(2);
  });

  it('falls back to the link, then to a hash, when there is no guid', () => {
    const second = feed.items[1]!;
    expect(second.externalId).toBe('https://example.com/second');
    expect(second.publishedAt).toBeNull();

    const hashed = parseFeed(
      '<rss version="2.0"><channel><title>t</title><item><title>no guid</title></item></channel></rss>',
    );
    expect(hashed.items[0]!.externalId).toHaveLength(16);
  });
});

describe('atom', () => {
  const feed = parseFeed(ATOM);

  it('reads feed metadata and entry fields', () => {
    expect(feed.kind).toBe('atom');
    expect(feed.title).toBe('Atom Example');
    expect(feed.description).toBe('Feed subtitle');
    expect(feed.siteUrl).toBe('https://atom.example.com');

    const entry = feed.items[0]!;
    expect(entry.externalId).toBe('urn:uuid:1');
    expect(entry.title).toBe('Atom entry');
    expect(entry.link).toBe('https://atom.example.com/entry-1');
    expect(entry.author).toBe('Grace');
    expect(entry.publishedAt).toBe(Date.parse('2025-11-29T08:00:00Z'));
  });
});

describe('json feed', () => {
  const feed = parseFeed(JSON_FEED);

  it('reads items and tolerates missing optional fields', () => {
    expect(feed.kind).toBe('jsonfeed');
    expect(feed.title).toBe('JSON Example');
    expect(feed.items).toHaveLength(2);
    expect(feed.items[0]!.author).toBe('Linus');
    expect(feed.items[0]!.imageUrl).toBe('https://json.example.com/1.png');
    expect(feed.items[1]!.link).toBeNull();
  });
});

describe('failure modes', () => {
  it('throws a typed error for empty documents', () => {
    expect(() => parseFeed('   ')).toThrow(FeedParseError);
  });

  it('throws for HTML', () => {
    expect(() => parseFeed('<html><body/></html>')).toThrow(/unrecognised feed format/);
  });

  it('throws for broken JSON', () => {
    expect(() => parseFeed('{"version": ')).toThrow(FeedParseError);
  });
});

describe('text helpers', () => {
  it('decodes named and numeric entities', () => {
    expect(decodeEntities('a &amp; b &#65; &#x42; &unknown;')).toBe('a & b A B &unknown;');
  });

  it('strips markup and truncates', () => {
    expect(toPlainText('<p>Hello</p><script>bad()</script><p>world</p>')).toBe('Hello world');
    expect(toPlainText('<p>' + 'x'.repeat(500) + '</p>').length).toBeLessThanOrEqual(400);
  });

  it('parses tolerant date formats', () => {
    expect(parseDate('Mon, 01 Dec 2025 10:00:00 GMT')).toBe(Date.parse('2025-12-01T10:00:00Z'));
    expect(parseDate('not a date')).toBeNull();
    expect(parseDate(undefined)).toBeNull();
  });

  it('hashes deterministically', () => {
    expect(shortHash('hello')).toBe(shortHash('hello'));
    expect(shortHash('hello')).not.toBe(shortHash('world'));
  });
});
