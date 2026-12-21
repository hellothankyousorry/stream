import { describe, expect, it } from 'vitest';
import { rssHubBilibiliVideoUrl, resolveRssHubUrl } from './rsshub.js';

describe('user-selected RSSHub Bilibili routes', () => {
  it('maps UID and public space page to a specified instance without a default proxy', () => {
    expect(rssHubBilibiliVideoUrl('517327498', 'https://example.org/rsshub/')).toBe(
      'https://example.org/rsshub/bilibili/user/video/517327498',
    );
    expect(
      rssHubBilibiliVideoUrl('https://space.bilibili.com/517327498/video', 'https://example.org'),
    ).toBe('https://example.org/bilibili/user/video/517327498');
  });

  it('rejects unrelated hosts and service credentials', () => {
    expect(() =>
      rssHubBilibiliVideoUrl('https://example.org/123', 'https://example.org'),
    ).toThrow();
    expect(() => rssHubBilibiliVideoUrl('123', 'https://example.org/?key=value')).toThrow();
  });
});

describe('generic RSSHub subscriptions', () => {
  it('resolves protocol and official links at the explicitly chosen instance', () => {
    expect(resolveRssHubUrl('rsshub://twitter/user/sama?limit=5')).toBe(
      'https://rsshub.app/twitter/user/sama?limit=5',
    );
    expect(
      resolveRssHubUrl('https://rsshub.app/bilibili/user/video/123', 'https://example.org/rsshub/'),
    ).toBe('https://example.org/rsshub/bilibili/user/video/123');
    expect(resolveRssHubUrl('https://example.com/feed.xml', 'https://example.org')).toBe(
      'https://example.com/feed.xml',
    );
  });
  it('rejects absolute routes, unrelated origins and invalid instance credentials', () => {
    expect(() => resolveRssHubUrl('rsshub://https://evil.example/foo')).toThrow();
    expect(() => resolveRssHubUrl('rsshub:////evil.example/foo')).toThrow();
    expect(() => resolveRssHubUrl('rsshub://foo', 'https://user:pass@example.org')).toThrow();
    expect(() => resolveRssHubUrl('rsshub://foo', 'https://example.org/?key=value')).toThrow();
  });
});
