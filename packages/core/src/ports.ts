import type {
  ArticleState,
  Attachment,
  Canvas,
  Capture,
  Connector,
  FeedItem,
  FieldDefinition,
  FieldDefinitionInput,
  FieldValue,
  Template,
  ViewConfig,
  Membership,
  Node,
  Note,
  Relation,
  Settings,
  Space,
  Source,
  CreateAttachmentInput,
} from './entities/index.js';
import type { VectorClock } from './sync-types.js';

export interface SpaceNodeEntry {
  node: Node;
  membership: Membership;
}

export interface NoteEntry {
  node: Node;
  note: Note;
}

/** A saved body from the local immutable operation log, including losing writes. */
export interface NoteBodyVersion {
  opId: string;
  deviceId: string;
  savedAt: number;
  text: string;
}

/**
 * One search result.
 *
 * `matchedIn` exists because the palette has to be honest about *why* a row is
 * there: a title-only match and a body match are different promises to the user.
 */
export interface SearchHit {
  nodeId: string;
  title: string;
  /** A window of the body around the first match, already trimmed. */
  snippet: string;
  score: number;
  matchedIn: 'title' | 'body' | 'both';
}

/**
 * How much content search this build can honestly claim.
 *
 * Defined by the design spec (WP7_COMMAND_PALETTE §8) so the palette can label
 * its result group without knowing how search is implemented. C0 = commands
 * only, C1 = titles, C2 = full text with snippets, C3 = C2 plus filters.
 */
export type SearchCapability = 'C0' | 'C1' | 'C2' | 'C3';

/** A whiteboard: its own `canvas` node plus the editable document behind it. */
export interface CanvasEntry {
  node: Node;
  canvas: Canvas;
}

/**
 * A World article brought into Library as an `article` Node (ADR-0027). There
 * is no body payload: the node is a stable reference back to the World local
 * cache via `originRef` (`sourceId:externalId`). Membership is present when the
 * save targeted a space, otherwise the article is referenced but not yet placed.
 */
export interface ArticleReferenceEntry {
  node: Node;
  membership: Membership | null;
}

/** A feed item joined with the user's per-article state (which may not exist yet). */
export interface ArticleEntry {
  item: FeedItem;
  state: ArticleState | null;
}

export interface StoreStats {
  spaces: number;
  nodes: number;
  notes: number;
  feedItems: number;
  ops: number;
}

export interface CreateSpaceInput {
  name: string;
  parentId?: string | null;
  description?: string;
  icon?: string | null;
}

export interface CreateNoteInput {
  title?: string;
  text?: string;
  spaceId?: string | null;
}

/**
 * The port the UI talks to.
 *
 * Everything above this line is product; everything below is storage and sync.
 * Keeping it an interface (rather than importing the SQL implementation) is what
 * lets the same UI run on SQLite in the browser, SQLite on the desktop, and an
 * in-memory double in tests.
 */
export interface StreamStore {
  readonly deviceId: string;
  vectorClock(): VectorClock;

  listSpaces(): Promise<Space[]>;
  getSpace(id: string): Promise<Space | null>;
  createSpace(input: CreateSpaceInput): Promise<Space>;
  renameSpace(id: string, name: string): Promise<void>;
  updateSpaceView(id: string, patch: Partial<ViewConfig>): Promise<void>;
  listFieldDefinitions(): Promise<FieldDefinition[]>;
  createFieldDefinition(input: FieldDefinitionInput): Promise<FieldDefinition>;
  deleteFieldDefinition(id: string): Promise<void>;
  listFieldValues(): Promise<FieldValue[]>;
  setFieldValue(nodeId: string, fieldId: string, value: unknown): Promise<void>;
  clearFieldValue(nodeId: string, fieldId: string): Promise<void>;
  listTemplates(): Promise<Template[]>;
  createSpaceTemplate(spaceId: string, name: string): Promise<Template>;
  setDefaultSpaceTemplate(spaceId: string, templateId: string | null): Promise<void>;
  /**
   * Re-parents a space. Rejects the move (throws) when the target is the space
   * itself or one of its descendants — the cycle guard lives here, not in the
   * UI, so no entry point (sync, a future client, a script) can build an
   * invalid tree.
   */
  moveSpace(id: string, newParentId: string | null): Promise<void>;
  deleteSpace(id: string): Promise<void>;

  listNodesInSpace(spaceId: string): Promise<SpaceNodeEntry[]>;
  getNode(id: string): Promise<Node | null>;
  listSpacesOfNode(nodeId: string): Promise<Space[]>;
  attachNodeToSpace(nodeId: string, spaceId: string): Promise<Membership>;
  detachNodeFromSpace(nodeId: string, spaceId: string): Promise<void>;
  deleteNode(id: string): Promise<void>;

  createNote(input: CreateNoteInput): Promise<NoteEntry>;
  /** Recent notes by default; the Notes workspace can request the entire collection. */
  listNotes(options?: { all?: boolean }): Promise<NoteEntry[]>;
  updateNote(nodeId: string, patch: { title?: string; text?: string }): Promise<void>;
  /** Includes the current and older body writes, newest by HLC first. */
  listNoteHistory(nodeId: string): Promise<NoteBodyVersion[]>;
  /** A new body write. The source operation must belong to this live note. */
  restoreNoteBody(nodeId: string, opId: string): Promise<string>;

  /**
   * Full-text search over note titles and bodies.
   *
   * Backed by a derived, local-only index: it is rebuilt from the notes each
   * device already has, so it never travels over sync and can be dropped at any
   * time. Empty query returns no hits rather than everything.
   */
  searchNotes(query: string, options?: { limit?: number }): Promise<SearchHit[]>;
  /** Rebuilds the derived index from scratch. Returns how many notes it covered. */
  rebuildSearchIndex(): Promise<number>;

  /**
   * Creates a whiteboard as its own `canvas` node plus a `canvases` row.
   *
   * The whiteboard is a first-class node rather than a blob inside a note: it
   * can be opened, renamed, put in a space and deleted on its own, and a note
   * only holds a reference (`stream://canvas/<nodeId>`). Creating twice for the
   * same node returns the existing canvas — the id is derived from the node id.
   */
  createCanvas(input: {
    nodeId?: string | null;
    title?: string;
    document: Record<string, unknown>;
  }): Promise<CanvasEntry>;
  getCanvas(nodeId: string): Promise<CanvasEntry | null>;
  /** Replaces the canvas document. `revision` increments so stale tabs can tell. */
  updateCanvas(nodeId: string, document: Record<string, unknown>): Promise<void>;

  /**
   * Attachment *metadata*. Bytes live on the platform (see AppPlatform), so a
   * row can arrive from sync before its bytes do — the UI must tolerate that.
   */
  createAttachment(input: CreateAttachmentInput): Promise<Attachment>;
  listAttachments(nodeId: string): Promise<Attachment[]>;
  deleteAttachment(id: string): Promise<void>;

  listRelations(nodeId: string): Promise<Relation[]>;
  createRelation(input: { fromNodeId: string; toNodeId: string; kind?: string }): Promise<Relation>;

  listSources(): Promise<Source[]>;
  addSource(input: { url: string; kind?: Source['kind']; title?: string }): Promise<Source>;
  /**
   * Updates source metadata after a fetch (title, format, canonical URL, HTTP
   * validators) or after a rename. Never rewrites the user's feed URL.
   */
  updateSource(
    id: string,
    patch: Partial<
      Pick<
        Source,
        | 'title'
        | 'format'
        | 'canonicalUrl'
        | 'siteUrl'
        | 'description'
        | 'iconUrl'
        | 'etag'
        | 'lastModified'
        | 'lastFetchedAt'
        | 'lastSuccessfulFetchAt'
        | 'lastError'
      >
    >,
  ): Promise<void>;
  removeSource(id: string): Promise<void>;

  /** Feed items (article content) joined with the user's per-article state. */
  listFeedItems(options?: {
    limit?: number;
    filter?: 'all' | 'unread' | 'saved';
  }): Promise<ArticleEntry[]>;
  /** Upserts an article's content into the local cache; no-op if already present. */
  ingestFeedItems(
    sourceId: string,
    source: { title: string; url: string },
    items: Array<{
      externalId: string;
      title: string;
      link?: string | null;
      author?: string | null;
      summary?: string | null;
      contentHtml?: string | null;
      contentType?: string | null;
      mediaUrl?: string | null;
      mediaType?: string | null;
      imageUrl?: string | null;
      publishedAt?: number | null;
      sourceUpdatedAt?: number | null;
    }>,
  ): Promise<void>;
  markArticleRead(sourceId: string, externalId: string, read: boolean): Promise<void>;
  toggleArticleSaved(sourceId: string, externalId: string, saved: boolean): Promise<void>;
  /**
   * Brings a World article into Library as an `article` Node (ADR-0027). The
   * article body is NOT copied: the node references the World local cache via
   * `originRef` (`sourceId:externalId`). `spaceId` adds a Membership. Never
   * changes the article's `saved` state — saving-to-Library and favouriting are
   * independent.
   */
  saveArticleToLibrary(
    sourceId: string,
    externalId: string,
    spaceId?: string | null,
  ): Promise<ArticleReferenceEntry>;

  listConnectors(): Promise<Connector[]>;
  addConnector(input: {
    type: string;
    name: string;
    config?: Record<string, unknown>;
  }): Promise<Connector>;
  setConnectorEnabled(id: string, enabled: boolean): Promise<void>;

  listCaptures(): Promise<Capture[]>;
  createCapture(input: { url?: string; title?: string; note?: string }): Promise<Capture>;

  getSettings(): Promise<Settings>;
  updateSettings(
    patch: Partial<Pick<Settings, 'aiEnabled' | 'aiMode' | 'theme'>>,
  ): Promise<Settings>;

  stats(): Promise<StoreStats>;
}
