import { describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_CONNECTORS,
  ConnectorError,
  getConnector,
  listConnectorDescriptors,
  runConnector,
  type ConnectorFetchContext,
} from './index.js';

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Channel</title>
  <link href="https://example.com" rel="alternate"/>
  <entry>
    <id>video-1</id>
    <title>Episode one</title>
    <link rel="alternate" href="https://example.com/v1"/>
    <updated>2025-11-30T08:00:00Z</updated>
    <author><name>Creator</name></author>
    <summary>About the episode</summary>
  </entry>
</feed>`;

function context(
  text = ATOM,
  status = 200,
): { ctx: ConnectorFetchContext; fetch: ReturnType<typeof vi.fn> } {
  const fetch = vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  }));
  return { ctx: { fetch, now: () => 1_000 }, fetch };
}

describe('connector registry', () => {
  it('exposes the initial connector categories', () => {
    const types = listConnectorDescriptors().map((descriptor) => descriptor.type);
    expect(types).toEqual(
      expect.arrayContaining(['newsletter', 'youtube', 'podcast', 'webpage', 'paper']),
    );
    expect(BUILTIN_CONNECTORS).toHaveLength(5);
  });

  it('documents required config fields', () => {
    const youtube = getConnector('youtube')!;
    expect(youtube.descriptor.configFields[0]?.key).toBe('channelId');
    expect(youtube.descriptor.scopes.length).toBeGreaterThan(0);
  });

  it('returns null for unknown types', () => {
    expect(getConnector('telepathy')).toBeNull();
  });
});

describe('connector behaviour', () => {
  it('builds the youtube channel feed url', async () => {
    const { ctx, fetch } = context();
    const result = await runConnector('youtube', { channelId: 'UCYO_jab_esuFRV4b17AJtAw' }, ctx);

    expect(fetch).toHaveBeenCalledWith(
      'https://www.youtube.com/feeds/videos.xml?channel_id=UCYO_jab_esuFRV4b17AJtAw',
      { headers: {} },
    );
    expect(result.items[0]?.title).toBe('Episode one');
    expect(result.siteUrl).toBe('https://www.youtube.com/channel/UCYO_jab_esuFRV4b17AJtAw');
  });

  it('builds an arxiv query with a default category', async () => {
    const { ctx, fetch } = context();
    await runConnector('paper', {}, ctx);
    const url = String(fetch.mock.calls[0]?.[0]);
    expect(url).toContain('https://export.arxiv.org/api/query');
    expect(url).toContain(encodeURIComponent('cat:cs.HC'));
  });

  it('turns a webpage into a single item', async () => {
    const html = `<html><head><title>An article</title>
      <meta name="description" content="Short description">
      <meta property="og:image" content="https://example.com/cover.png">
      </head><body>text</body></html>`;
    const { ctx } = context(html);
    const result = await runConnector('webpage', { url: 'https://example.com/a' }, ctx);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      externalId: 'https://example.com/a',
      title: 'An article',
      summary: 'Short description',
      imageUrl: 'https://example.com/cover.png',
    });
  });

  it('reads a podcast through its rss url', async () => {
    const rss =
      '<rss version="2.0"><channel><title>Pod</title><item><title>Ep 1</title><guid>e1</guid></item></channel></rss>';
    const { ctx } = context(rss);
    const result = await runConnector('podcast', { feedUrl: 'https://example.com/pod.xml' }, ctx);
    expect(result.feedTitle).toBe('Pod');
    expect(result.items[0]?.externalId).toBe('e1');
  });
});

describe('connector failures', () => {
  it('rejects missing required config', async () => {
    const { ctx } = context();
    await expect(runConnector('youtube', {}, ctx)).rejects.toThrow(ConnectorError);
  });

  it('surfaces http errors', async () => {
    const { ctx } = context(ATOM, 503);
    await expect(
      runConnector('podcast', { feedUrl: 'https://example.com/pod.xml' }, ctx),
    ).rejects.toThrow(/503/);
  });

  it('rejects unknown connector types', async () => {
    const { ctx } = context();
    await expect(runConnector('telepathy', {}, ctx)).rejects.toThrow(/unknown connector/);
  });
});
