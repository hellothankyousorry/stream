import { parseFeed, type ParsedItem } from '@stream/feeds';
import { youtubeChannelFeedUrl } from './feed-urls.js';
export { youtubeChannelFeedUrl, arxivCategoryFeedUrl } from './feed-urls.js';

export interface ConnectorDescriptor {
  type: string;
  name: string;
  description: string;
  /** What the connector produces; shown in the UI before enabling it. */
  capabilities: Array<'feed' | 'page' | 'media' | 'paper' | 'email'>;
  auth: 'none' | 'api-key' | 'oauth' | 'imap';
  configFields: Array<{ key: string; label: string; required: boolean; placeholder?: string }>;
  /** Human readable permissions, surfaced in the enable dialog. */
  scopes: string[];
}

export interface ConnectorResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export interface ConnectorFetchContext {
  fetch: (url: string, init?: { headers?: Record<string, string> }) => Promise<ConnectorResponse>;
  now: () => number;
  credentials?: Record<string, string>;
}

export interface ConnectorResult {
  items: ParsedItem[];
  feedTitle?: string;
  siteUrl?: string | null;
}

export class ConnectorError extends Error {
  constructor(
    message: string,
    readonly connectorType: string,
  ) {
    super(message);
    this.name = 'ConnectorError';
  }
}

/**
 * A Connector turns an external service into feed items.
 *
 * The contract is intentionally narrow: give it config and a fetch function, get
 * normalised items back. No connector may write to the database, which keeps the
 * "external information enters through one door" rule enforceable (ADR-0009).
 */
export interface Connector {
  readonly descriptor: ConnectorDescriptor;
  fetchItems(
    config: Record<string, unknown>,
    context: ConnectorFetchContext,
  ): Promise<ConnectorResult>;
}

function requireString(
  config: Record<string, unknown>,
  key: string,
  connectorType: string,
): string {
  const value = config[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ConnectorError(`${connectorType} connector requires "${key}"`, connectorType);
  }
  return value.trim();
}

async function fetchText(
  context: ConnectorFetchContext,
  url: string,
  connectorType: string,
  headers: Record<string, string> = {},
): Promise<string> {
  const response = await context.fetch(url, { headers });
  if (!response.ok) {
    throw new ConnectorError(
      `${connectorType} request failed with ${response.status}`,
      connectorType,
    );
  }
  return response.text();
}

const podcast: Connector = {
  descriptor: {
    type: 'podcast',
    name: 'Podcast',
    description: '订阅播客 RSS，包含节目音频与简介。',
    capabilities: ['feed', 'media'],
    auth: 'none',
    configFields: [{ key: 'feedUrl', label: 'RSS 地址', required: true }],
    scopes: ['读取公开 RSS'],
  },
  async fetchItems(config, context) {
    const feedUrl = requireString(config, 'feedUrl', 'podcast');
    const body = await fetchText(context, feedUrl, 'podcast');
    const feed = parseFeed(body);
    return { items: feed.items, feedTitle: feed.title, siteUrl: feed.siteUrl };
  },
};

const youtube: Connector = {
  descriptor: {
    type: 'youtube',
    name: 'YouTube',
    description: '通过频道公开 Feed 获取新视频，不需要 API key。',
    capabilities: ['feed', 'media'],
    auth: 'none',
    configFields: [{ key: 'channelId', label: '频道 ID', required: true, placeholder: 'UC…' }],
    scopes: ['读取公开频道视频列表'],
  },
  async fetchItems(config, context) {
    const channelId = requireString(config, 'channelId', 'youtube');
    const url = youtubeChannelFeedUrl(channelId);
    const body = await fetchText(context, url, 'youtube');
    const feed = parseFeed(body);
    return {
      items: feed.items.map((item) => ({ ...item, author: item.author ?? feed.title })),
      feedTitle: feed.title,
      siteUrl: `https://www.youtube.com/channel/${new URL(url).searchParams.get('channel_id')}`,
    };
  },
};

const paper: Connector = {
  descriptor: {
    type: 'paper',
    name: 'arXiv',
    description: '按关键词或分类订阅 arXiv 最新论文。',
    capabilities: ['paper', 'feed'],
    auth: 'none',
    configFields: [{ key: 'query', label: '检索式', required: false, placeholder: 'cat:cs.HC' }],
    scopes: ['读取 arXiv 公开 API'],
  },
  async fetchItems(config, context) {
    const query =
      typeof config.query === 'string' && config.query.trim() ? config.query.trim() : 'cat:cs.HC';
    const url =
      'https://export.arxiv.org/api/query?search_query=' +
      encodeURIComponent(query) +
      '&sortBy=submittedDate&sortOrder=descending&max_results=25';
    const body = await fetchText(context, url, 'paper');
    const feed = parseFeed(body);
    return { items: feed.items, feedTitle: feed.title || query, siteUrl: 'https://arxiv.org' };
  },
};

const webpage: Connector = {
  descriptor: {
    type: 'webpage',
    name: '网页',
    description: '把单个页面变成一条可归档的条目，不做站内抓取。',
    capabilities: ['page'],
    auth: 'none',
    configFields: [{ key: 'url', label: '页面地址', required: true }],
    scopes: ['读取单个公开页面'],
  },
  async fetchItems(config, context) {
    const url = requireString(config, 'url', 'webpage');
    const body = await fetchText(context, url, 'webpage');
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1]?.trim() ?? url;
    const description =
      /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i.exec(body)?.[1] ?? '';
    return {
      feedTitle: title,
      siteUrl: url,
      items: [
        {
          externalId: url,
          title,
          link: url,
          author: null,
          summary: description || null,
          contentHtml: null,
          imageUrl:
            /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']*)["']/i.exec(body)?.[1] ??
            null,
          publishedAt: context.now(),
        },
      ],
    };
  },
};

const newsletter: Connector = {
  descriptor: {
    type: 'newsletter',
    name: 'Newsletter',
    description: '通过邮件转 RSS 桥接读取订阅邮件；不直接登录你的邮箱。',
    capabilities: ['email', 'feed'],
    auth: 'none',
    configFields: [
      { key: 'address', label: '收件地址', required: true, placeholder: 'you@example.com' },
      { key: 'bridgeUrl', label: '桥接 RSS 地址', required: true },
    ],
    scopes: ['读取桥接服务提供的 RSS'],
  },
  async fetchItems(config, context) {
    requireString(config, 'address', 'newsletter');
    const bridgeUrl = requireString(config, 'bridgeUrl', 'newsletter');
    const body = await fetchText(context, bridgeUrl, 'newsletter');
    const feed = parseFeed(body);
    return { items: feed.items, feedTitle: feed.title, siteUrl: feed.siteUrl };
  },
};

export const BUILTIN_CONNECTORS: Connector[] = [podcast, youtube, paper, webpage, newsletter];

export function listConnectorDescriptors(): ConnectorDescriptor[] {
  return BUILTIN_CONNECTORS.map((connector) => connector.descriptor);
}

export function getConnector(type: string): Connector | null {
  return BUILTIN_CONNECTORS.find((connector) => connector.descriptor.type === type) ?? null;
}

/**
 * Runs a connector and normalises failures.
 * Unknown types are an error rather than a silent no-op: a connector that does
 * nothing is worse than one that reports it cannot run.
 */
export async function runConnector(
  type: string,
  config: Record<string, unknown>,
  context: ConnectorFetchContext,
): Promise<ConnectorResult> {
  const connector = getConnector(type);
  if (!connector) throw new ConnectorError(`unknown connector type "${type}"`, type);
  return connector.fetchItems(config, context);
}
export { rssHubBilibiliVideoUrl, resolveRssHubUrl } from './rsshub.js';
