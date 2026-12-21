import { describe, expect, it } from 'vitest';
import { discoverFeedUrls } from './discover.js';

describe('feed autodiscovery', () => {
  it('uses the HTML parser for alternate links, base, case, entities and deduplication', () => {
    expect(
      discoverFeedUrls(
        `<!doctype html><head><base href="/blog/">
      <LINK REL="alternate" TYPE=application/rss+xml href="feed?lang=zh&amp;x=1">
      <link rel=alternate type=application/rss+xml href="feed?lang=zh&amp;x=1">
      <link rel="ALTERNATE" type="application/atom+xml" href="/atom.xml">
      <script>document.write('<link rel=alternate type=application/rss+xml href="/fake">')</script>
      </head>`,
        'https://example.com/home',
      ),
    ).toEqual(['https://example.com/blog/feed?lang=zh&x=1', 'https://example.com/atom.xml']);
  });

  it('ignores unrelated and unsafe references', () => {
    expect(
      discoverFeedUrls(
        `<link rel=stylesheet href="/main.css">
      <link rel=alternate type=application/rss+xml href="javascript:alert(1)">
      <link rel=alternate type=application/rss+xml href="https://user:secret@example.org/feed">
      <a href="/rss">RSS</a>`,
        'https://example.com',
      ),
    ).toEqual([]);
  });
});
