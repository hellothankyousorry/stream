import { describe, expect, it, vi } from 'vitest';
import { checkFeedUrl, decodeFeedBytes, webFeedFetcher } from './feed-fetch';

describe('checkFeedUrl', () => {
  it('accepts ordinary public http/https feeds', () => {
    expect(checkFeedUrl('https://example.com/feed.xml')).toEqual({ ok: true });
    expect(checkFeedUrl('http://feeds.example.org/rss')).toEqual({ ok: true });
  });

  it('rejects non-http schemes', () => {
    expect(checkFeedUrl('ftp://example.com/feed')).toEqual({ ok: false, reason: 'invalid-url' });
    expect(checkFeedUrl('file:///etc/passwd')).toEqual({ ok: false, reason: 'invalid-url' });
  });

  it('rejects malformed URLs', () => {
    expect(checkFeedUrl('not a url')).toEqual({ ok: false, reason: 'invalid-url' });
    expect(checkFeedUrl('')).toEqual({ ok: false, reason: 'invalid-url' });
  });

  it('blocks loopback and private ranges', () => {
    expect(checkFeedUrl('http://localhost:8080/feed')).toEqual({
      ok: false,
      reason: 'blocked-url',
    });
    expect(checkFeedUrl('http://127.0.0.1/feed')).toEqual({ ok: false, reason: 'blocked-url' });
    expect(checkFeedUrl('http://10.0.0.5/feed')).toEqual({ ok: false, reason: 'blocked-url' });
    expect(checkFeedUrl('http://192.168.1.1/feed')).toEqual({ ok: false, reason: 'blocked-url' });
    expect(checkFeedUrl('http://172.16.0.1/feed')).toEqual({ ok: false, reason: 'blocked-url' });
    expect(checkFeedUrl('http://172.31.255.255/feed')).toEqual({
      ok: false,
      reason: 'blocked-url',
    });
  });

  it('blocks cloud metadata addresses', () => {
    expect(checkFeedUrl('http://169.254.169.254/latest/meta-data')).toEqual({
      ok: false,
      reason: 'blocked-url',
    });
    expect(checkFeedUrl('http://[::1]/feed')).toEqual({ ok: false, reason: 'blocked-url' });
  });

  it('blocks link-local IPv6 and the all-zero address', () => {
    expect(checkFeedUrl('http://[fe80::1]/feed')).toEqual({ ok: false, reason: 'blocked-url' });
    expect(checkFeedUrl('http://0.0.0.0/feed')).toEqual({ ok: false, reason: 'blocked-url' });
  });

  it('blocks internal hostname suffixes', () => {
    expect(checkFeedUrl('http://db.internal/feed')).toEqual({ ok: false, reason: 'blocked-url' });
    expect(checkFeedUrl('http://svc.local/feed')).toEqual({ ok: false, reason: 'blocked-url' });
  });

  it('does not over-block lookalikes', () => {
    expect(checkFeedUrl('https://internal.example.com/feed')).toEqual({ ok: true });
    expect(checkFeedUrl('https://example.com/local')).toEqual({ ok: true });
  });
});

describe('feed bytes', () => {
  it('decodes GBK and UTF-8 using the source declaration', () => {
    expect(decodeFeedBytes(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]), 'text/xml; charset=gbk')).toBe(
      '中文',
    );
    expect(decodeFeedBytes(new TextEncoder().encode('中文'))).toBe('中文');
  });

  it('cancels a streaming response on the byte limit', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(5 * 1024 * 1024));
      },
      cancel,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(stream)),
    );
    try {
      await expect(webFeedFetcher.fetch('https://example.com/rss')).rejects.toMatchObject({
        reason: 'too-large',
      });
      expect(cancel).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
