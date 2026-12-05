import type {
  Attachment,
  Capture,
  Connector,
  FeedItem,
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
  deleteSpace(id: string): Promise<void>;

  listNodesInSpace(spaceId: string): Promise<SpaceNodeEntry[]>;
  getNode(id: string): Promise<Node | null>;
  listSpacesOfNode(nodeId: string): Promise<Space[]>;
  attachNodeToSpace(nodeId: string, spaceId: string): Promise<Membership>;
  detachNodeFromSpace(nodeId: string, spaceId: string): Promise<void>;
  deleteNode(id: string): Promise<void>;

  createNote(input: CreateNoteInput): Promise<NoteEntry>;
  listNotes(): Promise<NoteEntry[]>;
  updateNote(nodeId: string, patch: { title?: string; text?: string }): Promise<void>;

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
  removeSource(id: string): Promise<void>;
  listFeedItems(options?: { limit?: number }): Promise<FeedItem[]>;
  markFeedItemRead(id: string, read: boolean): Promise<void>;
  saveFeedItemToLibrary(id: string, spaceId?: string | null): Promise<NoteEntry>;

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
