import { z } from 'zod';
import { newId } from '../ids.js';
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
  title: z.string().default(''),
  siteUrl: z.string().nullable().default(null),
  description: z.string().default(''),
  iconUrl: z.string().nullable().default(null),
  connectorId: idSchema.nullable().default(null),
  enabled: z.boolean().default(true),
  fetchIntervalMinutes: z.number().int().min(5).default(60),
  lastFetchedAt: timestampSchema.nullable().default(null),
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
 * Feed items are the read model of World. `sourceUrl` and `sourceTitle` are
 * copied at ingest time so that the original reference survives even if the
 * subscription is later removed.
 */
export const feedItemSchema = entityMetaSchema.extend({
  sourceId: idSchema.nullable().default(null),
  externalId: z.string().min(1),
  title: z.string().default(''),
  link: z.string().nullable().default(null),
  author: z.string().nullable().default(null),
  summary: z.string().nullable().default(null),
  contentHtml: z.string().nullable().default(null),
  imageUrl: z.string().nullable().default(null),
  publishedAt: timestampSchema.nullable().default(null),
  fetchedAt: timestampSchema,
  readAt: timestampSchema.nullable().default(null),
  starredAt: timestampSchema.nullable().default(null),
  /** Set when the item was saved into Library: preserves the World → Library link. */
  savedNodeId: idSchema.nullable().default(null),
  sourceTitle: z.string().default(''),
  sourceUrl: z.string().default(''),
});

export type FeedItem = z.infer<typeof feedItemSchema>;
export type FeedItemInput = Omit<
  z.input<typeof feedItemSchema>,
  'id' | 'createdAt' | 'updatedAt' | 'deletedAt'
>;

export function makeFeedItem(input: FeedItemInput, ctx: FactoryContext = {}): FeedItem {
  return feedItemSchema.parse({ ...metaFor(ctx), ...input });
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
