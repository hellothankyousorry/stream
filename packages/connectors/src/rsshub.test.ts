import { describe, expect, it } from 'vitest';
import { rssHubBilibiliVideoUrl } from './rsshub.js';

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
