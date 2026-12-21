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
  if (url.username || url.password) return { ok: false, reason: 'invalid-url' };
  const host = url.hostname.toLowerCase();
  // `URL.hostname` keeps the brackets around IPv6 literals; strip them so the
  // address checks below match.
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (BLOCKED_HOSTS.test(bare) || BLOCKED_ADDRS.some((re) => re.test(bare))) {
    return { ok: false, reason: 'blocked-url' };
  }
  return { ok: true };
}

/** Browser TextDecoder supports the legacy encodings common in XML feeds. */
export function decodeFeedBytes(bytes: Uint8Array, contentType?: string | null): string {
  const prefix = new TextDecoder().decode(bytes.subarray(0, 256));
  const bom =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
          ? 'utf-8'
          : null;
  const charset =
    bom ||
    /charset\s*=\s*["']?([^\s;"']+)/i.exec(contentType ?? '')?.[1] ||
    /<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i.exec(prefix)?.[1] ||
    'utf-8';
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    throw new FeedFetchError('订阅使用了不受支持的字符编码', 'not-feed');
  }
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
    try {
      const response = await fetch(rawUrl, {
        redirect: 'follow',
        signal: controller.signal,
        credentials: 'omit',
      });
      if (response.type === 'opaque') {
        throw new FeedFetchError('源站不允许浏览器跨域读取，请使用桌面版。', 'cors');
      }
      if (response.url && !checkFeedUrl(response.url).ok) {
        throw new FeedFetchError('重定向目标不允许抓取', 'blocked-url');
      }
      const contentLength = Number(response.headers.get('content-length'));
      if (contentLength > FEED_SIZE_LIMIT)
        throw new FeedFetchError('响应超过大小上限', 'too-large');
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (reader) {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > FEED_SIZE_LIMIT) {
              await reader.cancel();
              throw new FeedFetchError('响应超过大小上限', 'too-large');
            }
            chunks.push(value);
          }
        } finally {
          reader.releaseLock();
        }
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      const lastModifiedHeader = response.headers.get('last-modified');
      const lastModified = lastModifiedHeader ? Date.parse(lastModifiedHeader) : null;
      return {
        body: decodeFeedBytes(bytes, response.headers.get('content-type')),
        status: response.status,
        finalUrl: response.url || rawUrl,
        etag: response.headers.get('etag'),
        lastModified: Number.isNaN(lastModified) ? null : lastModified,
      };
    } catch (error) {
      if (error instanceof FeedFetchError) throw error;
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new FeedFetchError('抓取超时', 'timeout');
      }
      throw new FeedFetchError(
        '无法访问该地址：可能是网络问题，或源站不允许浏览器直接读取（跨域限制）',
        'network',
      );
    } finally {
      clearTimeout(timer);
    }
  },
};
