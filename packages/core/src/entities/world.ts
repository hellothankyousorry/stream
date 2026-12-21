import { z } from 'zod';
import { deterministicId, newId } from '../ids.js';
import { entityMetaSchema, idSchema, jsonObjectSchema, timestampSchema } from './common.js';
import type { FactoryContext } from './library.js';

function metaFor(ctx: FactoryContext = {}) {
  const now = ctx.now ?? Date.now();
  return {
    id: ctx.id ?? newId(now),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

/* ------------------------------------------------------------------ */
/* Sources                                                            */
/* ------------------------------------------------------------------ */

export const sourceKindSchema = z.enum(['rss', 'atom', 'jsonfeed', 'connector']);

/**
 * A Source is a subscription to something outside Stream. RSS/Atom/JSON Feed are
 * first class; anything else must arrive through a Connector so that fetching
 * logic never becomes ad-hoc scraping inside the core (see PRODUCT.md).
 */
export const sourceSchema = entityMetaSchema.extend({
  kind: sourceKindSchema,
  /** Feed URL, or the connector-specific locator. Preserved verbatim for provenance. */
  url: z.string().min(1),
  /** Canonical URL after Feed auto-discovery / redirects; used to dedupe subscriptions. */
  canonicalUrl: z.string().nullable().default(null),
  /** Concrete dialect detected at fetch time (rss / atom / jsonfeed). */
  format: sourceKindSchema.nullable().default(null),
  title: z.string().default(''),
  siteUrl: z.string().nullable().default(null),
  description: z.string().default(''),
  iconUrl: z.string().nullable().default(null),
  connectorId: idSchema.nullable().default(null),
  enabled: z.boolean().default(true),
  fetchIntervalMinutes: z.number().int().min(5).default(60),
  lastFetchedAt: timestampSchema.nullable().default(null),
  lastSuccessfulFetchAt: timestampSchema.nullable().default(null),
  /** HTTP validator for conditional requests (If-None-Match). */
  etag: z.string().nullable().default(null),
  /** HTTP validator for conditional requests (If-Modified-Since, epoch millis). */
  lastModified: timestampSchema.nullable().default(null),
  lastError: z.string().nullable().default(null),
});

export type Source = z.infer<typeof sourceSchema>;
export type SourceInput = Omit<
  z.input<typeof sourceSchema>,
  'id' | 'createdAt' | 'updatedAt' | 'deletedAt'
>;

export function makeSource(input: SourceInput, ctx: FactoryContext = {}): Source {
  return sourceSchema.parse({ ...metaFor(ctx), ...input });
}

/* ------------------------------------------------------------------ */
/* Feed items                                                         */
/* ------------------------------------------------------------------ */

/**
 * Feed items are the *content* read model of World: what a source published.
 * `sourceUrl` and `sourceTitle` are copied at ingest time so that the original
 * reference survives even if the subscription is later removed.
 *
 * This entity is a **local cache**, not a synced entity: every device fetches
 * and caches the same bytes itself, so shipping article bodies through sync
 * would only bloat the op log and widen the privacy surface (ADR-0025). User
 * state (read / saved) lives in `ArticleState`, keyed by `(sourceId, externalId)`.
 */
export const feedItemSchema = entityMetaSchema.extend({
  sourceId: idSchema.nullable().default(null),
  /** Stable identity from the source (guid / id / link); the cross-device anchor. */
  externalId: z.string().min(1),
  title: z.string().default(''),
  link: z.string().nullable().default(null),
  author: z.string().nullable().default(null),
  summary: z.string().nullable().default(null),
  contentHtml: z.string().nullable().default(null),
  /** MIME of the content when the feed declared it (text/html, text/markdown, …). */
  contentType: z.string().nullable().default(null),
  /** A declared audio/video enclosure; retained in the device's local cache only. */
  mediaUrl: z.string().nullable().default(null),
  mediaType: z.string().nullable().default(null),
  imageUrl: z.string().nullable().default(null),
  publishedAt: timestampSchema.nullable().default(null),
  /** The source's own last-update time (Atom `<updated>`, JSON Feed `date_modified`). */
  sourceUpdatedAt: timestampSchema.nullable().default(null),
  firstSeenAt: timestampSchema,
  fetchedAt: timestampSchema,
  sourceTitle: z.string().default(''),
  sourceUrl: z.string().default(''),
});

export type FeedItem = z.infer<typeof feedItemSchema>;
export type FeedItemInput = Omit<
  z.input<typeof feedItemSchema>,
  'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'firstSeenAt' | 'fetchedAt'
>;

export function makeFeedItem(input: FeedItemInput, ctx: FactoryContext = {}): FeedItem {
  const now = ctx.now ?? Date.now();
  return feedItemSchema.parse({
    ...metaFor(ctx),
    ...input,
    firstSeenAt: now,
    fetchedAt: now,
  });
}

/* ------------------------------------------------------------------ */
/* Article state                                                      */
/* ------------------------------------------------------------------ */

/**
 * A user's personal state about one article: read / saved.
 *
 * Kept separate from `feed_item` (the article *content*) so that state syncs
 * across devices while bodies stay a local cache. The id is deterministic — it
 * is derived from `(sourceId, externalId)` — so two devices that each read the
 * same article converge on one entity instead of forking (ADR-0025).
 */
export const articleStateSchema = entityMetaSchema.extend({
  sourceId: idSchema,
  /** Matches `feed_item.externalId`; the stable, cross-device article identity. */
  externalId: z.string().min(1),
  read: z.boolean().default(false),
  saved: z.boolean().default(false),
  readAt: timestampSchema.nullable().default(null),
  savedAt: timestampSchema.nullable().default(null),
  /** Set when the article was saved into Library: preserves the World → Library link. */
  savedNodeId: idSchema.nullable().default(null),
});

export type ArticleState = z.infer<typeof articleStateSchema>;
export type ArticleStateInput = Omit<
  z.input<typeof articleStateSchema>,
  'id' | 'createdAt' | 'updatedAt' | 'deletedAt'
>;

export function articleStateId(sourceId: string, externalId: string): string {
  return deterministicId(`${sourceId}:${externalId}`);
}

export function makeArticleState(input: ArticleStateInput, ctx: FactoryContext = {}): ArticleState {
  const id = articleStateId(input.sourceId, input.externalId);
  return articleStateSchema.parse({
    ...metaFor(ctx),
    ...input,
    id,
  });
}

/* ------------------------------------------------------------------ */
/* Connectors                                                         */
/* ------------------------------------------------------------------ */

/** Built-in connector categories. Custom connector types are allowed (string). */
export const BUILTIN_CONNECTOR_TYPES = [
  'newsletter',
  'youtube',
  'podcast',
  'webpage',
  'paper',
] as const;

export const connectorTypeSchema = z.string().min(1).max(64);

export const connectorSchema = entityMetaSchema.extend({
  type: connectorTypeSchema,
  name: z.string().min(1).max(120),
  config: jsonObjectSchema.default({}),
  /** Pointer into the platform keychain. Secrets are never stored in the database. */
  credentialsRef: z.string().nullable().default(null),
  enabled: z.boolean().default(true),
  lastRunAt: timestampSchema.nullable().default(null),
  lastError: z.string().nullable().default(null),
  /** Connectors must declare the capabilities they use, shown to the user before enabling. */
  scopes: z.array(z.string()).default([]),
});

export type Connector = z.infer<typeof connectorSchema>;
export type ConnectorInput = Omit<
  z.input<typeof connectorSchema>,
  'id' | 'createdAt' | 'updatedAt' | 'deletedAt'
>;

export function makeConnector(input: ConnectorInput, ctx: FactoryContext = {}): Connector {
  return connectorSchema.parse({ ...metaFor(ctx), ...input });
}

/* ------------------------------------------------------------------ */
/* Universal Capture                                                  */
/* ------------------------------------------------------------------ */

export const captureStatusSchema = z.enum(['inbox', 'triaged', 'saved', 'discarded']);

export const captureSchema = entityMetaSchema.extend({
  url: z.string().nullable().default(null),
  title: z.string().default(''),
  note: z.string().default(''),
  raw: jsonObjectSchema.default({}),
  status: captureStatusSchema.default('inbox'),
  capturedAt: timestampSchema,
});

export type Capture = z.infer<typeof captureSchema>;
export type CaptureInput = Omit<
  z.input<typeof captureSchema>,
  'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'capturedAt'
>;

export function makeCapture(input: CaptureInput, ctx: FactoryContext = {}): Capture {
  return captureSchema.parse({ ...metaFor(ctx), capturedAt: ctx.now ?? Date.now(), ...input });
}
