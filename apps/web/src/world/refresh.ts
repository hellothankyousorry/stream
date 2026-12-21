/**
 * The fetch → parse → ingest pipeline for a single source.
 *
 * Kept out of the React view so it is testable without a DOM and reusable by a
 * future auto-refresh loop. It owns the HTTP-conditional-request bookkeeping
 * (ETag / Last-Modified → 304) and translates parse failures into a `lastError`
 * on the source row, so a bad subscription is visible instead of silently
 * empty.
 */
import { parseFeed, discoverFeedUrls, FeedParseError } from '@stream/feeds';
import type { ParsedFeed, ParsedItem } from '@stream/feeds';
import type { Source } from '@stream/core';
import type { SqlStore } from '@stream/db';
import { FeedFetchError, type FeedFetcher, type FetchedFeed } from '../platform/types';
import { checkFeedUrl } from '../platform/feed-fetch';

function cacheEntry(item: ParsedItem, base: string) {
  let mediaUrl: string | null = null;
  if (item.mediaUrl) {
    try {
      const candidate = new URL(item.mediaUrl, base).href;
      if (checkFeedUrl(candidate).ok) mediaUrl = candidate;
    } catch {
      // An invalid enclosure does not make an otherwise valid article unreadable.
    }
  }
  return { ...item, mediaUrl, mediaType: mediaUrl ? (item.mediaType ?? null) : null };
}

function checkStatus(fetched: FetchedFeed): void {
  if (fetched.status >= 200 && fetched.status < 300) return;
  const explanation =
    fetched.status === 429
      ? '源站请求过于频繁，请稍后再试'
      : [401, 403, 412].includes(fetched.status)
        ? '源站拒绝访问或要求验证'
        : fetched.status === 404
          ? '订阅地址不存在'
          : fetched.status >= 500
            ? '源站服务暂时不可用'
            : '源站返回非成功响应';
  throw new FeedFetchError(`${explanation}（HTTP ${fetched.status}）`, 'http');
}

async function resolveFeed(
  fetcher: FeedFetcher,
  url: string,
): Promise<{ fetched: FetchedFeed; feed: ParsedFeed }> {
  const fetched = await fetcher.fetch(url);
  checkStatus(fetched);
  try {
    return { fetched, feed: parseFeed(fetched.body) };
  } catch {
    const candidates = discoverFeedUrls(fetched.body, fetched.finalUrl ?? url)
      .filter((candidate) => checkFeedUrl(candidate).ok && candidate !== url)
      .slice(0, 3);
    let failure: unknown = null;
    for (const candidate of candidates) {
      try {
        const discovered = await fetcher.fetch(candidate);
        checkStatus(discovered);
        return {
          fetched: { ...discovered, finalUrl: discovered.finalUrl ?? candidate },
          feed: parseFeed(discovered.body),
        };
      } catch (error) {
        failure = error;
      }
    }
    if (failure instanceof FeedFetchError) throw failure;
    throw new FeedFetchError(
      '该页面未提供可读取的 RSS、Atom 或 JSON Feed。请确认订阅地址，非 Feed 平台可使用自己指定的 RSSHub 服务。',
      'not-feed',
    );
  }
}

export interface RefreshResult {
  /** Number of items ingested (0 on a 304, since nothing changed). */
  ingested: number;
  /** True when the server answered 304 and the local copy was already current. */
  notModified: boolean;
}

/**
 * Fetches a source, parses it, ingests new items and updates the source's
 * metadata. Throws `FeedFetchError` / `FeedParseError` so the caller can show a
 * precise reason; on success the source's `lastError` is cleared.
 */
export async function refreshSource(
  store: SqlStore,
  fetcher: FeedFetcher,
  source: Source,
): Promise<RefreshResult> {
  const requestedUrl = source.canonicalUrl ?? source.url;
  const fetched = await fetcher.fetch(requestedUrl);

  // A 304 means our cached copy is current; nothing to parse or ingest.
  if (fetched.status === 304) {
    await store.updateSource(source.id, {
      lastFetchedAt: Date.now(),
      lastSuccessfulFetchAt: Date.now(),
      etag: fetched.etag ?? source.etag,
      lastModified: fetched.lastModified ?? source.lastModified,
      lastError: null,
    });
    return { ingested: 0, notModified: true };
  }

  let feed;
  try {
    checkStatus(fetched);
    feed = parseFeed(fetched.body);
  } catch (error) {
    await store.updateSource(source.id, {
      lastFetchedAt: Date.now(),
      lastError: error instanceof FeedFetchError ? error.message : '无法解析该订阅',
    });
    if (error instanceof FeedParseError) {
      throw new FeedFetchError('订阅地址未返回有效 Feed', 'not-feed');
    }
    throw error;
  }

  // Canonical URL after redirects, when it differs from what the user typed.
  const canonicalUrl =
    (fetched.finalUrl ?? requestedUrl) !== source.url ? (fetched.finalUrl ?? requestedUrl) : null;

  await store.ingestFeedItems(
    source.id,
    { title: source.title || feed.title, url: source.url },
    feed.items.slice(0, 200).map((item) => cacheEntry(item, fetched.finalUrl ?? requestedUrl)),
  );

  await store.updateSource(source.id, {
    title: source.title || feed.title,
    format: feed.kind,
    siteUrl: feed.siteUrl,
    description: feed.description,
    iconUrl: feed.iconUrl,
    canonicalUrl,
    etag: fetched.etag ?? source.etag,
    lastModified: fetched.lastModified ?? source.lastModified,
    lastFetchedAt: Date.now(),
    lastSuccessfulFetchAt: Date.now(),
    lastError: null,
  });

  return { ingested: Math.min(feed.items.length, 200), notModified: false };
}

/** Adds a source by first fetching it to prove it is a real, reachable feed. */
export async function addSourceByFetch(
  store: SqlStore,
  fetcher: FeedFetcher,
  input: { url: string; kind?: Source['kind'] },
): Promise<Source> {
  // Fetch first: a subscription must not be created unless it can actually be
  // read, so the user never gets a source that looks fine but never updates.
  const { fetched, feed } = await resolveFeed(fetcher, input.url);

  const finalUrl = fetched.finalUrl ?? input.url;
  const existing = (await store.listSources()).find(
    (candidate) =>
      (candidate.canonicalUrl ?? candidate.url) === finalUrl && candidate.kind === feed.kind,
  );
  const source =
    existing ??
    (await store.addSource({
      url: input.url,
      kind: feed.kind,
      title: feed.title || input.url,
    }));
  await store.updateSource(source.id, {
    format: feed.kind,
    siteUrl: feed.siteUrl,
    description: feed.description,
    iconUrl: feed.iconUrl,
    canonicalUrl: finalUrl !== source.url ? finalUrl : null,
    etag: fetched.etag,
    lastModified: fetched.lastModified,
    lastFetchedAt: Date.now(),
    lastSuccessfulFetchAt: Date.now(),
    lastError: null,
  });

  await store.ingestFeedItems(
    source.id,
    { title: source.title || feed.title, url: source.url },
    feed.items.slice(0, 200).map((item) => cacheEntry(item, finalUrl)),
  );

  // Re-read so the returned source reflects the metadata we just wrote.
  const refreshed = (await store.listSources()).find((candidate) => candidate.id === source.id);
  return refreshed ?? source;
}
