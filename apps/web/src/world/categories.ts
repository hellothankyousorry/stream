import type { FeedItem, Source } from '@stream/core';

export const WORLD_CATEGORIES = ['article', 'video', 'podcast', 'paper'] as const;
export type WorldCategory = (typeof WORLD_CATEGORIES)[number];

/** Provider identity comes from the actual public URL, never protocol dialect. */
export function urlCategory(raw: string | null | undefined): WorldCategory | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase();
    if (
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtu.be' ||
      host === 'bilibili.com' ||
      host.endsWith('.bilibili.com') ||
      host === 'b23.tv' ||
      /\/bilibili\/user\/video\/\d+(?:\/|$)/.test(url.pathname)
    )
      return 'video';
    if (host === 'arxiv.org' || host.endsWith('.arxiv.org')) return 'paper';
  } catch {
    // Feed authors may omit or give malformed links.
  }
  return null;
}

export function sourceCategory(source?: Source): WorldCategory | null {
  return (
    urlCategory(source?.canonicalUrl) ?? urlCategory(source?.url) ?? urlCategory(source?.siteUrl)
  );
}

export function entryCategory(item: FeedItem, source?: Source): WorldCategory {
  if (item.mediaUrl && item.mediaType?.startsWith('audio/')) return 'podcast';
  if (item.mediaUrl && item.mediaType?.startsWith('video/')) return 'video';
  return urlCategory(item.link) ?? sourceCategory(source) ?? 'article';
}
