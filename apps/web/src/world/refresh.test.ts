import { describe, expect, it } from 'vitest';
import { createNodeSqliteDriver } from '@stream/db/driver/node-sqlite';
import { SqlStore } from '@stream/db';
import { FeedFetchError, type FetchedFeed, type FeedFetcher } from '../platform/types';
import { addSourceByFetch, refreshSource } from './refresh';

function rssBody(title = 'A Blog'): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>${title}</title>
  <link>https://example.com</link>
  <description>d</description>
  <item><guid>post-1</guid><title>First</title><link>https://example.com/1</link><pubDate>Thu, 02 Jan 2025 00:00:00 GMT</pubDate></item>
  <item><guid>post-2</guid><title>Second</title><link>https://example.com/2</link><pubDate>Wed, 01 Jan 2025 00:00:00 GMT</pubDate></item>
</channel></rss>`;
}

function makeFetcher(responder: (url: string) => FetchedFeed | Promise<FetchedFeed>): FeedFetcher {
  return {
    capabilities: { corsBypass: true, sizeLimit: 8 * 1024 * 1024 },
    fetch: async (url) => responder(url),
  };
}

function setup() {
  const driver = createNodeSqliteDriver();
  const store = SqlStore.open(driver, { deviceId: 'device-a', deviceName: 'test' });
  return { driver, store };
}

describe('refreshSource', () => {
  it('fetches, parses and ingests items, updating source metadata', async () => {
    const { store } = setup();
    const source = await store.addSource({ url: 'https://example.com/feed.xml', kind: 'rss' });

    const fetcher = makeFetcher(() => ({
      body: rssBody(),
      status: 200,
      finalUrl: 'https://example.com/feed.xml',
      etag: '"abc"',
      lastModified: Date.parse('Wed, 01 Jan 2025 00:00:00 GMT'),
    }));

    const result = await refreshSource(store, fetcher, source);
    expect(result.ingested).toBe(2);
    expect(result.notModified).toBe(false);

    const items = await store.listFeedItems();
    expect(items).toHaveLength(2);
    expect(items[0]!.item.externalId).toBe('post-1');

    const sources = await store.listSources();
    expect(sources[0]!.format).toBe('rss');
    expect(sources[0]!.etag).toBe('"abc"');
    expect(sources[0]!.lastError).toBeNull();
  });

  it('treats a 304 as not-modified without re-ingesting', async () => {
    const { store } = setup();
    const source = await store.addSource({ url: 'https://example.com/feed.xml', kind: 'rss' });

    const fetcher = makeFetcher(() => ({
      body: '',
      status: 304,
      finalUrl: null,
      etag: null,
      lastModified: null,
    }));
    const result = await refreshSource(store, fetcher, source);
    expect(result.notModified).toBe(true);
    expect(await store.listFeedItems()).toHaveLength(0);
  });

  it('records a parse error on the source row and rethrows', async () => {
    const { store } = setup();
    const source = await store.addSource({ url: 'https://example.com/bad', kind: 'rss' });

    const fetcher = makeFetcher(() => ({
      body: '<html>not a feed</html>',
      status: 200,
      finalUrl: null,
      etag: null,
      lastModified: null,
    }));

    await expect(refreshSource(store, fetcher, source)).rejects.toThrow();
    const sources = await store.listSources();
    expect(sources[0]!.lastError).not.toBeNull();
  });

  it('surfaces a fetch error without touching the source', async () => {
    const { store } = setup();
    const source = await store.addSource({ url: 'https://example.com/feed.xml', kind: 'rss' });

    const fetcher = makeFetcher(() => {
      throw new FeedFetchError('跨域限制', 'cors');
    });
    await expect(refreshSource(store, fetcher, source)).rejects.toThrow('跨域限制');
  });
});

describe('addSourceByFetch', () => {
  it('stores relative public enclosures while dropping blocked targets', async () => {
    const { store } = setup();
    const fetcher = makeFetcher(() => ({
      body: `<rss><channel><title>Podcast</title>
      <item><guid>one</guid><title>One</title><link>https://example.com/one</link><enclosure url="/one.mp3" type="audio/mpeg"/></item>
      <item><guid>two</guid><title>Two</title><enclosure url="http://127.0.0.1/audio.mp3" type="audio/mpeg"/></item>
      </channel></rss>`,
      status: 200,
      finalUrl: 'https://example.com/feed.xml',
      etag: null,
      lastModified: null,
    }));
    await addSourceByFetch(store, fetcher, { url: 'https://example.com/feed.xml' });
    const items = (await store.listFeedItems()).map(({ item }) => item);
    expect(items.find((item) => item.externalId === 'one')).toMatchObject({
      link: 'https://example.com/one',
      mediaUrl: 'https://example.com/one.mp3',
      mediaType: 'audio/mpeg',
    });
    expect(items.find((item) => item.externalId === 'two')).toMatchObject({
      mediaUrl: null,
      mediaType: null,
    });
  });
  it('discovers a relative feed and refreshes the canonical address without duplicating it', async () => {
    const { store } = setup();
    const seen: string[] = [];
    const fetcher = makeFetcher((url) => {
      seen.push(url);
      return {
        body: url.endsWith('/blog')
          ? '<link rel=alternate type=application/rss+xml href="/feed">'
          : rssBody(),
        status: 200,
        finalUrl: url,
        etag: null,
        lastModified: null,
      };
    });
    const source = await addSourceByFetch(store, fetcher, { url: 'https://example.com/blog' });
    expect(source.canonicalUrl).toBe('https://example.com/feed');
    await refreshSource(store, fetcher, source);
    const direct = await addSourceByFetch(store, fetcher, { url: 'https://example.com/feed' });
    expect(direct.id).toBe(source.id);
    expect(seen).toEqual([
      'https://example.com/blog',
      'https://example.com/feed',
      'https://example.com/feed',
      'https://example.com/feed',
    ]);
    expect(await store.listSources()).toHaveLength(1);
    expect(await store.listFeedItems()).toHaveLength(2);
  });

  it('reports an HTTP rejection separately from a page without a feed', async () => {
    const { store } = setup();
    for (const status of [403, 412, 429, 503]) {
      const fetcher = makeFetcher(() => ({
        body: rssBody(),
        status,
        finalUrl: null,
        etag: null,
        lastModified: null,
      }));
      const result = addSourceByFetch(store, fetcher, { url: 'https://example.com/rss' });
      await expect(result).rejects.toMatchObject({ reason: 'http' });
      await expect(result).rejects.toThrow(`HTTP ${status}`);
    }
    expect(await store.listSources()).toHaveLength(0);
  });

  it('rejects a discovered private target without requesting it', async () => {
    const { store } = setup();
    const seen: string[] = [];
    const fetcher = makeFetcher((url) => {
      seen.push(url);
      return {
        body: '<link rel=alternate type=application/rss+xml href="http://127.0.0.1/rss">',
        status: 200,
        finalUrl: url,
        etag: null,
        lastModified: null,
      };
    });
    await expect(
      addSourceByFetch(store, fetcher, { url: 'https://example.com/blog' }),
    ).rejects.toMatchObject({ reason: 'not-feed' });
    expect(seen).toEqual(['https://example.com/blog']);
  });
  it('fetches before creating, so a dead URL never becomes a source', async () => {
    const { store } = setup();
    const fetcher = makeFetcher(() => {
      throw new FeedFetchError('无法连接', 'network');
    });
    await expect(
      addSourceByFetch(store, fetcher, { url: 'https://example.com/dead' }),
    ).rejects.toThrow();
    expect(await store.listSources()).toHaveLength(0);
  });

  it('detects the dialect and ingests items on success', async () => {
    const { store } = setup();
    const fetcher = makeFetcher(() => ({
      body: rssBody('My Feed'),
      status: 200,
      finalUrl: 'https://example.com/feed.xml',
      etag: null,
      lastModified: null,
    }));
    const source = await addSourceByFetch(store, fetcher, { url: 'https://example.com/feed.xml' });
    expect(source.format).toBe('rss');
    expect(source.title).toBe('My Feed');
    expect(await store.listFeedItems()).toHaveLength(2);
  });
});
