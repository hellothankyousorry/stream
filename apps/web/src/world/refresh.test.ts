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
