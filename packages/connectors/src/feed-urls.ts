/** Official public channel Atom feed, using the ID rather than an unstable handle. */
export function youtubeChannelFeedUrl(input: string): string {
  const value = input.trim();
  let channelId = value;
  if (/^https?:\/\//i.test(value)) {
    const channel = new URL(value);
    if (channel.hostname !== 'www.youtube.com' && channel.hostname !== 'youtube.com') {
      throw new Error('Invalid YouTube channel URL');
    }
    channelId = /^\/channel\/(UC[A-Za-z0-9_-]{22})(?:\/.*)?$/.exec(channel.pathname)?.[1] ?? '';
  }
  if (!/^UC[A-Za-z0-9_-]{22}$/.test(channelId)) throw new Error('Invalid YouTube channel ID');
  return `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
}

/** arXiv's native feed for a single public category or subject class. */
export function arxivCategoryFeedUrl(input: string): string {
  const category = input.trim();
  if (!/^[a-z][a-z-]*(?:\.[A-Za-z]{2})?$/.test(category)) throw new Error('Invalid arXiv category');
  return `https://rss.arxiv.org/atom/${category}`;
}
