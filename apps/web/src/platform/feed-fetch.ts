/**
 * Feed URL validation and the browser-side fetch implementation.
 *
 * The SSRF / URL-safety rules live here in TypeScript so they are shared by the
 * web build's client-side checks and can be unit-tested against the same
 * matrices as the Rust `fetch_feed` command (which enforces them on the desktop
 * side — see ADR-0026). The browser cannot stop a fetch to a private address it
 * could not reach anyway, but validating early gives a clear error instead of a
 * confusing network failure.
 */

import type { FetchedFeed, FeedFetcher } from './types';
import { FeedFetchError } from './types';

/** Default cap on a single feed response body (8 MiB). */
export const FEED_SIZE_LIMIT = 8 * 1024 * 1024;
/** Default overall request timeout. */
export const FEED_TIMEOUT_MS = 20_000;

/** Address blocks that must never be fetched (SSRF guard, kept in sync with Rust). */
const BLOCKED_HOSTS = /(^|\.)(localhost|local|internal|lan)$/i;
const BLOCKED_ADDRS = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2[0-9]|3[01])\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^::1$/,
  /^fe80:/i,
];

export interface UrlCheck {
  ok: boolean;
  reason?: 'invalid-url' | 'blocked-url';
}

/** Validates a feed URL: scheme + host are sane, nothing private or metadata-y. */
export function checkFeedUrl(raw: string): UrlCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'invalid-url' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'invalid-url' };
  }
  const host = url.hostname.toLowerCase();
  // `URL.hostname` keeps the brackets around IPv6 literals; strip them so the
  // address checks below match.
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (BLOCKED_HOSTS.test(bare) || BLOCKED_ADDRS.some((re) => re.test(bare))) {
    return { ok: false, reason: 'blocked-url' };
  }
  return { ok: true };
}

/**
 * Browser `fetch`-based fetcher. Subject to the same-origin policy: a feed that
 * does not send CORS headers cannot be read here, and that is reported as a
 * `cors` failure rather than papered over with a proxy.
 */
export const webFeedFetcher: FeedFetcher = {
  capabilities: { corsBypass: false, sizeLimit: FEED_SIZE_LIMIT },

  async fetch(rawUrl: string): Promise<FetchedFeed> {
    const check = checkFeedUrl(rawUrl);
    if (!check.ok) {
      throw new FeedFetchError(
        check.reason === 'blocked-url'
          ? '该地址指向本机或内网，已拒绝抓取'
          : '订阅地址无效（需要 http:// 或 https:// 开头的完整网址）',
        check.reason ?? 'invalid-url',
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(rawUrl, {
        redirect: 'follow',
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new FeedFetchError('抓取超时', 'timeout');
      }
      throw new FeedFetchError(
        '无法访问该地址：可能是网络问题，或源站不允许浏览器直接读取（跨域限制）',
        'network',
      );
    }
    clearTimeout(timer);

    // A CORS rejection surfaces as an opaque response with type 'opaque' or a
    // failed read; treat both as the honest "browser cannot read this source".
    if (response.type === 'opaque') {
      throw new FeedFetchError(
        '该源不允许浏览器直接读取（跨域限制）。桌面版可抓取，Web 版请换一个允许 CORS 的源。',
        'cors',
      );
    }

    const etag = response.headers.get('etag');
    const lastModifiedHeader = response.headers.get('last-modified');
    const lastModified = lastModifiedHeader ? Date.parse(lastModifiedHeader) : null;

    const body = await response.text();
    if (body.length > FEED_SIZE_LIMIT) {
      throw new FeedFetchError('响应超过大小上限，已停止读取', 'too-large');
    }

    return {
      body,
      status: response.status,
      finalUrl: response.url || rawUrl,
      etag,
      lastModified: Number.isNaN(lastModified) ? null : lastModified,
    };
  },
};
