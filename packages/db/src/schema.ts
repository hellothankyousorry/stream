/**
 * The only place that knows how the domain maps onto SQL.
 *
 * Entities are stored as rows with explicit columns (not as opaque JSON) so that
 * ordering, filtering and joins stay cheap. Sync metadata lives beside the data:
 * `clocks` holds the HLC of the last write for every field, which is what makes
 * per-field merge possible without replaying the whole history on read.
 */

export type ColumnType = 'text' | 'int' | 'real' | 'json' | 'bool';

export interface ColumnSpec {
  column: string;
  type: ColumnType;
  /** Nullable columns accept a partial row from sync without failing the insert. */
  nullable?: boolean;
}

export interface TableSpec {
  table: string;
  /** Entity field that acts as primary key (usually `id`, `nodeId` for notes). */
  idField: string;
  idColumn: string;
  columns: Record<string, ColumnSpec>;
}

const m = (column: string, type: ColumnType, nullable = true): ColumnSpec => ({
  column,
  type,
  nullable,
});

export const TABLE_SPECS = {
  space: {
    table: 'spaces',
    idField: 'id',
    idColumn: 'id',
    columns: {
      name: m('name', 'text'),
      description: m('description', 'text'),
      parentId: m('parent_id', 'text'),
      orderKey: m('order_key', 'text'),
      icon: m('icon', 'text'),
      color: m('color', 'text'),
      templateId: m('template_id', 'text'),
      container: m('container', 'json'),
      workspace: m('workspace', 'json'),
      view: m('view', 'json'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  node: {
    table: 'nodes',
    idField: 'id',
    idColumn: 'id',
    columns: {
      type: m('type', 'text'),
      title: m('title', 'text'),
      summary: m('summary', 'text'),
      icon: m('icon', 'text'),
      color: m('color', 'text'),
      origin: m('origin', 'text'),
      originRef: m('origin_ref', 'text'),
      archivedAt: m('archived_at', 'int'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  note: {
    table: 'notes',
    idField: 'nodeId',
    idColumn: 'node_id',
    columns: {
      format: m('format', 'text'),
      text: m('text', 'text'),
      wordCount: m('word_count', 'int'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  canvas: {
    table: 'canvases',
    idField: 'id',
    idColumn: 'id',
    columns: {
      nodeId: m('node_id', 'text'),
      document: m('document', 'json'),
      revision: m('revision', 'int'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  attachment: {
    table: 'attachments',
    idField: 'id',
    idColumn: 'id',
    columns: {
      nodeId: m('node_id', 'text'),
      fileName: m('file_name', 'text'),
      mimeType: m('mime_type', 'text'),
      byteSize: m('byte_size', 'int'),
      sha256: m('sha256', 'text'),
      blobKey: m('blob_key', 'text'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  membership: {
    table: 'memberships',
    idField: 'id',
    idColumn: 'id',
    columns: {
      nodeId: m('node_id', 'text'),
      spaceId: m('space_id', 'text'),
      orderKey: m('order_key', 'text'),
      pinned: m('pinned', 'bool'),
      addedAt: m('added_at', 'int'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  relation: {
    table: 'relations',
    idField: 'id',
    idColumn: 'id',
    columns: {
      fromNodeId: m('from_node_id', 'text'),
      toNodeId: m('to_node_id', 'text'),
      kind: m('kind', 'text'),
      label: m('label', 'text'),
      weight: m('weight', 'real'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  template: {
    table: 'templates',
    idField: 'id',
    idColumn: 'id',
    columns: {
      name: m('name', 'text'),
      description: m('description', 'text'),
      appliesTo: m('applies_to', 'text'),
      nodeType: m('node_type', 'text'),
      definition: m('definition', 'json'),
      revision: m('revision', 'int'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  field_definition: {
    table: 'field_definitions',
    idField: 'id',
    idColumn: 'id',
    columns: {
      spaceId: m('space_id', 'text'),
      key: m('key', 'text'),
      label: m('label', 'text'),
      dataType: m('data_type', 'text'),
      options: m('options', 'json'),
      required: m('required', 'bool'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  field_value: {
    table: 'field_values',
    idField: 'id',
    idColumn: 'id',
    columns: {
      nodeId: m('node_id', 'text'),
      fieldId: m('field_id', 'text'),
      value: m('value', 'json'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  source: {
    table: 'sources',
    idField: 'id',
    idColumn: 'id',
    columns: {
      kind: m('kind', 'text'),
      url: m('url', 'text'),
      canonicalUrl: m('canonical_url', 'text'),
      format: m('format', 'text'),
      title: m('title', 'text'),
      siteUrl: m('site_url', 'text'),
      description: m('description', 'text'),
      iconUrl: m('icon_url', 'text'),
      connectorId: m('connector_id', 'text'),
      enabled: m('enabled', 'bool'),
      fetchIntervalMinutes: m('fetch_interval_minutes', 'int'),
      lastFetchedAt: m('last_fetched_at', 'int'),
      lastSuccessfulFetchAt: m('last_successful_fetch_at', 'int'),
      etag: m('etag', 'text'),
      lastModified: m('last_modified', 'int'),
      lastError: m('last_error', 'text'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  feed_item: {
    table: 'feed_items',
    idField: 'id',
    idColumn: 'id',
    columns: {
      sourceId: m('source_id', 'text'),
      externalId: m('external_id', 'text'),
      title: m('title', 'text'),
      link: m('link', 'text'),
      author: m('author', 'text'),
      summary: m('summary', 'text'),
      contentHtml: m('content_html', 'text'),
      contentType: m('content_type', 'text'),
      mediaUrl: m('media_url', 'text'),
      mediaType: m('media_type', 'text'),
      imageUrl: m('image_url', 'text'),
      publishedAt: m('published_at', 'int'),
      sourceUpdatedAt: m('source_updated_at', 'int'),
      firstSeenAt: m('first_seen_at', 'int'),
      fetchedAt: m('fetched_at', 'int'),
      sourceTitle: m('source_title', 'text'),
      sourceUrl: m('source_url', 'text'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  article_state: {
    table: 'article_states',
    idField: 'id',
    idColumn: 'id',
    columns: {
      sourceId: m('source_id', 'text'),
      externalId: m('external_id', 'text'),
      read: m('read', 'bool'),
      saved: m('saved', 'bool'),
      readAt: m('read_at', 'int'),
      savedAt: m('saved_at', 'int'),
      savedNodeId: m('saved_node_id', 'text'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  connector: {
    table: 'connectors',
    idField: 'id',
    idColumn: 'id',
    columns: {
      type: m('type', 'text'),
      name: m('name', 'text'),
      config: m('config', 'json'),
      credentialsRef: m('credentials_ref', 'text'),
      enabled: m('enabled', 'bool'),
      lastRunAt: m('last_run_at', 'int'),
      lastError: m('last_error', 'text'),
      scopes: m('scopes', 'json'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  capture: {
    table: 'captures',
    idField: 'id',
    idColumn: 'id',
    columns: {
      url: m('url', 'text'),
      title: m('title', 'text'),
      note: m('note', 'text'),
      raw: m('raw', 'json'),
      status: m('status', 'text'),
      capturedAt: m('captured_at', 'int'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
  setting: {
    table: 'settings',
    idField: 'id',
    idColumn: 'id',
    columns: {
      aiEnabled: m('ai_enabled', 'bool'),
      aiMode: m('ai_mode', 'text'),
      aiPolicy: m('ai_policy', 'json'),
      theme: m('theme', 'text'),
      locale: m('locale', 'text'),
      syncEndpoint: m('sync_endpoint', 'text'),
      telemetry: m('telemetry', 'bool'),
      createdAt: m('created_at', 'int'),
      updatedAt: m('updated_at', 'int'),
      deletedAt: m('deleted_at', 'int'),
    },
  },
} as const satisfies Record<string, TableSpec>;

export type TableEntity = keyof typeof TABLE_SPECS;

export function tableSpec(entity: string): TableSpec | null {
  return TABLE_SPECS[entity as TableEntity] ?? null;
}

/** Baseline schema. Every change gets a new migration; never edit an applied one. */
export const MIGRATION_1 = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS spaces (
  id TEXT PRIMARY KEY,
  name TEXT,
  description TEXT DEFAULT '',
  parent_id TEXT,
  order_key TEXT,
  icon TEXT,
  color TEXT,
  template_id TEXT,
  container TEXT DEFAULT '{}',
  workspace TEXT DEFAULT '{}',
  view TEXT DEFAULT '{}',
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS spaces_parent ON spaces(parent_id, order_key);

CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY,
  type TEXT,
  title TEXT DEFAULT '',
  summary TEXT DEFAULT '',
  icon TEXT,
  color TEXT,
  origin TEXT DEFAULT 'library',
  origin_ref TEXT,
  archived_at INTEGER,
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS notes (
  node_id TEXT PRIMARY KEY,
  format TEXT DEFAULT 'markdown',
  text TEXT DEFAULT '',
  word_count INTEGER DEFAULT 0,
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS canvases (
  id TEXT PRIMARY KEY,
  node_id TEXT,
  document TEXT DEFAULT '{}',
  revision INTEGER DEFAULT 1,
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  node_id TEXT,
  file_name TEXT,
  mime_type TEXT,
  byte_size INTEGER DEFAULT 0,
  sha256 TEXT,
  blob_key TEXT,
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS memberships (
  id TEXT PRIMARY KEY,
  node_id TEXT,
  space_id TEXT,
  order_key TEXT,
  pinned INTEGER DEFAULT 0,
  added_at INTEGER,
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);
CREATE UNIQUE INDEX IF NOT EXISTS memberships_unique ON memberships(node_id, space_id);
CREATE INDEX IF NOT EXISTS memberships_space ON memberships(space_id, order_key);
CREATE INDEX IF NOT EXISTS memberships_node ON memberships(node_id);

CREATE TABLE IF NOT EXISTS relations (
  id TEXT PRIMARY KEY,
  from_node_id TEXT,
  to_node_id TEXT,
  kind TEXT DEFAULT 'references',
  label TEXT,
  weight REAL DEFAULT 1,
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS relations_from ON relations(from_node_id);
CREATE INDEX IF NOT EXISTS relations_to ON relations(to_node_id);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  name TEXT,
  description TEXT DEFAULT '',
  applies_to TEXT,
  node_type TEXT,
  definition TEXT DEFAULT '{}',
  revision INTEGER DEFAULT 1,
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS field_definitions (
  id TEXT PRIMARY KEY,
  space_id TEXT,
  key TEXT,
  label TEXT,
  data_type TEXT,
  options TEXT DEFAULT '[]',
  required INTEGER DEFAULT 0,
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS field_values (
  id TEXT PRIMARY KEY,
  node_id TEXT,
  field_id TEXT,
  value TEXT,
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);
CREATE UNIQUE INDEX IF NOT EXISTS field_values_unique ON field_values(node_id, field_id);

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  kind TEXT,
  url TEXT,
  title TEXT DEFAULT '',
  site_url TEXT,
  description TEXT DEFAULT '',
  icon_url TEXT,
  connector_id TEXT,
  enabled INTEGER DEFAULT 1,
  fetch_interval_minutes INTEGER DEFAULT 60,
  last_fetched_at INTEGER,
  last_error TEXT,
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);
CREATE UNIQUE INDEX IF NOT EXISTS sources_url ON sources(url, kind);

CREATE TABLE IF NOT EXISTS feed_items (
  id TEXT PRIMARY KEY,
  source_id TEXT,
  external_id TEXT,
  title TEXT DEFAULT '',
  link TEXT,
  author TEXT,
  summary TEXT,
  content_html TEXT,
  image_url TEXT,
  published_at INTEGER,
  fetched_at INTEGER,
  read_at INTEGER,
  starred_at INTEGER,
  saved_node_id TEXT,
  source_title TEXT DEFAULT '',
  source_url TEXT DEFAULT '',
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);
CREATE UNIQUE INDEX IF NOT EXISTS feed_items_external ON feed_items(source_id, external_id);
CREATE INDEX IF NOT EXISTS feed_items_published ON feed_items(published_at DESC);

CREATE TABLE IF NOT EXISTS connectors (
  id TEXT PRIMARY KEY,
  type TEXT,
  name TEXT,
  config TEXT DEFAULT '{}',
  credentials_ref TEXT,
  enabled INTEGER DEFAULT 1,
  last_run_at INTEGER,
  last_error TEXT,
  scopes TEXT DEFAULT '[]',
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS captures (
  id TEXT PRIMARY KEY,
  url TEXT,
  title TEXT DEFAULT '',
  note TEXT DEFAULT '',
  raw TEXT DEFAULT '{}',
  status TEXT DEFAULT 'inbox',
  captured_at INTEGER,
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS settings (
  id TEXT PRIMARY KEY,
  ai_enabled INTEGER DEFAULT 0,
  ai_mode TEXT DEFAULT 'hybrid',
  ai_policy TEXT DEFAULT '{}',
  theme TEXT DEFAULT 'system',
  locale TEXT DEFAULT 'zh-CN',
  sync_endpoint TEXT,
  telemetry INTEGER DEFAULT 0,
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS ops (
  id TEXT PRIMARY KEY,
  device_id TEXT,
  seq INTEGER,
  hlc TEXT,
  entity TEXT,
  entity_id TEXT,
  field TEXT,
  value TEXT,
  created_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS ops_device_seq ON ops(device_id, seq);
CREATE INDEX IF NOT EXISTS ops_entity ON ops(entity, entity_id);

CREATE TABLE IF NOT EXISTS peers (
  device_id TEXT PRIMARY KEY,
  name TEXT,
  clocks TEXT DEFAULT '{}',
  last_synced_at INTEGER
);
`;

/**
 * Business uniqueness is an application rule, not a database constraint.
 *
 * The baseline enforced four of them (a membership per node+space, a source per
 * url+kind, and so on). That is correct for a single writer and wrong the moment
 * a second device exists: two devices can independently create the same
 * association with different ids, and the unique index then turns a *mergeable*
 * situation into a failed transaction. A browser test found this the hard way —
 * two fresh devices both seeded the demo feed and the second device could not
 * sync at all.
 *
 * The rows are now allowed to coexist; every write path already looks up an
 * existing association before creating one, and the read paths collapse
 * duplicates. Plain indexes keep those lookups fast.
 */
const MIGRATION_2 = `
DROP INDEX IF EXISTS memberships_unique;
DROP INDEX IF EXISTS field_values_unique;
DROP INDEX IF EXISTS sources_url;
DROP INDEX IF EXISTS feed_items_external;

CREATE INDEX IF NOT EXISTS memberships_pair ON memberships(node_id, space_id);
CREATE INDEX IF NOT EXISTS field_values_pair ON field_values(node_id, field_id);
CREATE INDEX IF NOT EXISTS sources_pair ON sources(url, kind);
CREATE INDEX IF NOT EXISTS feed_items_pair ON feed_items(source_id, external_id);
`;

/**
 * World first vertical slice (ADR-0025): split user state out of feed items.
 *
 * `feed_items` becomes a local-only cache of article *content*; read/saved
 * state moves to the new `article_states` table, which syncs. The old state
 * columns on `feed_items` are left in place (they are dead columns, no longer
 * read or written) and their data is migrated to `article_states` by the store
 * on first open — the migration needs `deterministicId`, which is JavaScript,
 * so the row-by-row copy happens after the tables exist.
 */
const MIGRATION_3 = `
ALTER TABLE sources ADD COLUMN canonical_url TEXT;
ALTER TABLE sources ADD COLUMN format TEXT;
ALTER TABLE sources ADD COLUMN last_successful_fetch_at INTEGER;
ALTER TABLE sources ADD COLUMN etag TEXT;
ALTER TABLE sources ADD COLUMN last_modified INTEGER;

ALTER TABLE feed_items ADD COLUMN content_type TEXT;
ALTER TABLE feed_items ADD COLUMN source_updated_at INTEGER;
ALTER TABLE feed_items ADD COLUMN first_seen_at INTEGER;

CREATE TABLE IF NOT EXISTS article_states (
  id TEXT PRIMARY KEY,
  source_id TEXT,
  external_id TEXT,
  read INTEGER DEFAULT 0,
  saved INTEGER DEFAULT 0,
  read_at INTEGER,
  saved_at INTEGER,
  saved_node_id TEXT,
  created_at INTEGER,
  updated_at INTEGER,
  deleted_at INTEGER,
  clocks TEXT DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS article_states_pair ON article_states(source_id, external_id);
`;

/**
 * Derived, local-only index for note search.
 *
 * Deliberately **not** in `TABLE_SPECS`: this is not an entity. It is never
 * written to the op log, never synced, never encrypted into a batch. Every
 * device rebuilds it from the notes it already has, which is why it can be
 * dropped and recreated at any time without losing user data.
 */
const MIGRATION_4 = `
CREATE TABLE IF NOT EXISTS note_search (
  node_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

// Enclosures are source content, like the body cache, and never generate ops.
const MIGRATION_5 = `
ALTER TABLE feed_items ADD COLUMN media_url TEXT;
ALTER TABLE feed_items ADD COLUMN media_type TEXT;
`;

export const MIGRATIONS: { version: number; name: string; sql: string }[] = [
  { version: 1, name: 'baseline', sql: MIGRATION_1 },
  { version: 2, name: 'association-uniqueness', sql: MIGRATION_2 },
  { version: 3, name: 'world-article-state', sql: MIGRATION_3 },
  { version: 4, name: 'note-search-index', sql: MIGRATION_4 },
  { version: 5, name: 'world-media-enclosures', sql: MIGRATION_5 },
];
