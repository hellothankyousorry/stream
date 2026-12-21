import { describe, expect, it } from 'vitest';
import { youtubeChannelFeedUrl, arxivCategoryFeedUrl } from './feed-urls.js';

describe('official feed URLs', () => {
  it('accepts a real YouTube channel ID or its channel URL', () => {
    const id = 'UCYO_jab_esuFRV4b17AJtAw';
    const expected = `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;
    expect(youtubeChannelFeedUrl(id)).toBe(expected);
    expect(youtubeChannelFeedUrl(`https://www.youtube.com/channel/${id}/videos`)).toBe(expected);
    expect(() => youtubeChannelFeedUrl('https://example.com/channel/' + id)).toThrow();
    expect(() => youtubeChannelFeedUrl('@3blue1brown')).toThrow();
  });
  it('uses arXiv native public category feeds and rejects URL injection', () => {
    expect(arxivCategoryFeedUrl('cs.AI')).toBe('https://rss.arxiv.org/atom/cs.AI');
    expect(arxivCategoryFeedUrl('math')).toBe('https://rss.arxiv.org/atom/math');
    expect(() => arxivCategoryFeedUrl('../private')).toThrow();
  });
});
