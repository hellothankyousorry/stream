/**
 * The fetch → parse → ingest pipeline for a single source.
 *
 * Kept out of the React view so it is testable without a DOM and reusable by a
 * future auto-refresh loop. It owns the HTTP-conditional-request bookkeeping
 * (ETag / Last-Modified → 304) and translates parse failures into a `lastError`
 * on the source row, so a bad subscription is visible instead of silently
 * empty.
 */
import { parseFeed, FeedParseError } from '@stream/feeds';
import type { Source } from '@stream/core';
import type { SqlStore } from '@stream/db';
import { FeedFetchError, type FeedFetcher } from '../platform/types';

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
  const fetched = await fetcher.fetch(source.url);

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
    feed = parseFeed(fetched.body);
  } catch (error) {
    await store.updateSource(source.id, {
      lastFetchedAt: Date.now(),
      lastError: error instanceof FeedParseError ? error.message : '无法解析该订阅',
    });
    throw error;
  }

  // Canonical URL after redirects, when it differs from what the user typed.
  const canonicalUrl =
    fetched.finalUrl && fetched.finalUrl !== source.url ? fetched.finalUrl : null;

  await store.ingestFeedItems(
    source.id,
    { title: source.title || feed.title, url: source.url },
    feed.items.slice(0, 200).map((item) => ({
      externalId: item.externalId,
      title: item.title,
      link: item.link,
      author: item.author,
      summary: item.summary,
      contentHtml: item.contentHtml,
      imageUrl: item.imageUrl,
      publishedAt: item.publishedAt,
    })),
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

  return { ingested: feed.items.length, notModified: false };
}

/** Adds a source by first fetching it to prove it is a real, reachable feed. */
export async function addSourceByFetch(
  store: SqlStore,
  fetcher: FeedFetcher,
  input: { url: string; kind?: Source['kind'] },
): Promise<Source> {
  // Fetch first: a subscription must not be created unless it can actually be
  // read, so the user never gets a source that looks fine but never updates.
  const fetched = await fetcher.fetch(input.url);
  let feed;
  try {
    feed = parseFeed(fetched.body);
  } catch (error) {
    throw new FeedFetchError(
      error instanceof FeedParseError ? error.message : '无法解析该订阅',
      'not-feed',
    );
  }

  const source = await store.addSource({
    url: input.url,
    kind: feed.kind,
    title: feed.title || input.url,
  });
  await store.updateSource(source.id, {
    format: feed.kind,
    siteUrl: feed.siteUrl,
    description: feed.description,
    iconUrl: feed.iconUrl,
    canonicalUrl: fetched.finalUrl && fetched.finalUrl !== input.url ? fetched.finalUrl : null,
    etag: fetched.etag,
    lastModified: fetched.lastModified,
    lastFetchedAt: Date.now(),
    lastSuccessfulFetchAt: Date.now(),
    lastError: null,
  });

  await store.ingestFeedItems(
    source.id,
    { title: source.title || feed.title, url: source.url },
    feed.items.slice(0, 200).map((item) => ({
      externalId: item.externalId,
      title: item.title,
      link: item.link,
      author: item.author,
      summary: item.summary,
      contentHtml: item.contentHtml,
      imageUrl: item.imageUrl,
      publishedAt: item.publishedAt,
    })),
  );

  // Re-read so the returned source reflects the metadata we just wrote.
  const refreshed = (await store.listSources()).find((candidate) => candidate.id === source.id);
  return refreshed ?? source;
}
