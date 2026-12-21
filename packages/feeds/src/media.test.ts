import { describe, expect, it } from 'vitest';
import { parseFeed } from './parse.js';

describe('media metadata', () => {
  it('retains typed audio in RSS without replacing the episode page or image', () => {
    const feed = parseFeed(`<rss version="2.0"><channel><title>Podcast</title><item>
      <guid>episode</guid><title>Episode</title><link>https://example.com/episode</link>
      <enclosure url="https://example.com/audio.mp3" type="audio/mpeg" length="1024"/>
      <media:thumbnail url="https://example.com/cover.png"/>
    </item></channel></rss>`);
    expect(feed.items[0]).toMatchObject({
      link: 'https://example.com/episode',
      mediaUrl: 'https://example.com/audio.mp3',
      mediaType: 'audio/mpeg',
      imageUrl: 'https://example.com/cover.png',
    });
  });

  it('preserves Atom enclosure metadata and YouTube descriptions and thumbnails', () => {
    const feed = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title>Video</title>
      <entry><id>yt:video:1</id><title>Video one</title><link rel="alternate" href="https://www.youtube.com/watch?v=1"/>
      <media:group><media:description>Video description</media:description><media:thumbnail url="https://example.com/image.jpg"/></media:group></entry>
      <entry><id>podcast:2</id><title>Episode</title><link rel="alternate" href="https://example.com/episode"/>
      <link rel="enclosure" href="/episode.ogg" type="audio/ogg"/></entry></feed>`);
    expect(feed.items[0]).toMatchObject({
      summary: 'Video description',
      imageUrl: 'https://example.com/image.jpg',
    });
    expect(feed.items[1]).toMatchObject({
      link: 'https://example.com/episode',
      mediaUrl: '/episode.ogg',
      mediaType: 'audio/ogg',
    });
  });

  it('reads JSON Feed attachments, ignoring non-media files', () => {
    const feed = parseFeed(
      JSON.stringify({
        version: 'https://jsonfeed.org/version/1.1',
        title: 'Audio',
        items: [
          {
            id: 'one',
            title: 'Episode',
            attachments: [
              { url: 'https://example.com/doc.pdf', mime_type: 'application/pdf' },
              { url: 'https://example.com/audio.mp3', mime_type: 'Audio/MPEG' },
            ],
          },
        ],
      }),
    );
    expect(feed.items[0]).toMatchObject({
      mediaUrl: 'https://example.com/audio.mp3',
      mediaType: 'audio/mpeg',
    });
  });
});
