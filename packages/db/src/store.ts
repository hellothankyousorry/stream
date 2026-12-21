import {
  countWords,
  fieldValueIdFor,
  fieldDefinitionSchema,
  fieldValueSchema,
  templateSchema,
  spaceTemplateDefinitionSchema,
  viewConfigSchema,
  makeFieldDefinition,
  makeFieldValue,
  makeTemplate,
  isFieldValueValid,
  type FieldDefinition,
  type FieldDefinitionInput,
  type FieldValue,
  type ViewConfig,
  type Template,
  canvasIdFor,
  defaultSettings,
  makeCanvas,
  makeCapture,
  makeConnector,
  makeFeedItem,
  makeArticleState,
  makeMembership,
  makeNode,
  makeAttachment,
  makeNote,
  makeRelation,
  makeSource,
  makeSpace,
  articleStateId,
  SETTINGS_ID,
  type ArticleEntry,
  type ArticleReferenceEntry,
  type ArticleState,
  type Attachment,
  type CanvasEntry,
  type Capture,
  type Connector,
  type EntityName,
  type CreateAttachmentInput,
  type CreateNoteInput,
  type CreateSpaceInput,
  type Membership,
  type Node,
  type NoteBodyVersion,
  type NoteEntry,
  type SearchCapability,
  type SearchHit,
  type Relation,
  type Settings,
  type Source,
  type Space,
  type SpaceNodeEntry,
  type StoreStats,
  type StreamStore,
  type VectorClock,
  articleStateSchema,
  attachmentSchema,
  canvasSchema,
  nodeSchema,
  noteSchema,
  relationSchema,
  settingsSchema,
  sourceSchema,
  spaceSchema,
  connectorSchema,
  captureSchema,
  feedItemSchema,
  membershipSchema,
} from '@stream/core';
import { orderKeyAfter } from '@stream/core';
import {
  decodeHlc,
  encodeHlc,
  HlcClock,
  OpFactory,
  DELETED_FIELD,
  SyncEngine,
  type ApplySummary,
  type Op,
  type SyncStore,
  type SyncTransport,
} from '@stream/sync';
import type { ZodType } from 'zod';
import { applyOp } from './apply.js';
import type { SqlDriver, SqlParam } from './driver/types.js';
import { recordToRow, rowToRecord, upsertSql } from './mapping.js';
import { migrate } from './migrate.js';
import { tableSpec } from './schema.js';

export interface SqlStoreOptions {
  deviceId: string;
  deviceName?: string;
  now?: () => number;
}

const MAX_INVALID_ROWS = 1000;

/**
 * SQLite implementation of `StreamStore` and `SyncStore`.
 *
 * Invariants:
 *  - every write produces ops and is applied in the same transaction, so the op
 *    log and the tables cannot drift;
 *  - reads never resurrect a tombstoned row;
 *  - a row that does not satisfy its schema yet (partial sync) is simply not
 *    surfaced instead of crashing the caller.
 */
export class SqlStore implements StreamStore, SyncStore {
  readonly deviceId: string;
  private readonly now: () => number;
  private readonly clock: HlcClock;
  private readonly factory: OpFactory;
  private invalidRows = 0;
  /** Notes whose search row must be recomputed after the current write. */
  private readonly dirtyNotes = new Set<string>();

  private constructor(
    private readonly driver: SqlDriver,
    options: SqlStoreOptions,
  ) {
    this.deviceId = options.deviceId;
    this.now = options.now ?? (() => Date.now());
    this.clock = new HlcClock({ deviceId: options.deviceId, now: this.now });

    const lastHlc = this.meta('hlc.last');
    if (lastHlc) this.clock.observe(lastHlc);

    this.factory = new OpFactory({
      deviceId: options.deviceId,
      clock: this.clock,
      seqStart: Number(this.meta('ops.seq') ?? 0),
    });
  }

  static open(driver: SqlDriver, options: SqlStoreOptions): SqlStore {
    migrate(driver);
    const store = new SqlStore(driver, options);
    store.setMeta('device.id', options.deviceId);
    if (options.deviceName) store.setMeta('device.name', options.deviceName);
    store.ensureSettings();
    store.backfillSearchIndexIfEmpty();
    return store;
  }

  /**
   * The search index is created empty by migration 4, so an upgraded database
   * would answer every query with nothing until each note happened to be edited.
   * Backfilling on open fixes that, and also repairs an index that was lost.
   *
   * Only runs when the index is empty but notes exist, so it costs one COUNT on
   * a normal start. It is deliberately done in JS rather than SQL so the
   * normalisation matches what incremental writes use (`toLowerCase`, not
   * SQLite's ASCII-only `lower`).
   */
  private backfillSearchIndexIfEmpty(): void {
    const indexed = Number(
      this.driver.get<{ count?: number }>('SELECT COUNT(*) AS count FROM note_search')?.count ?? 0,
    );
    if (indexed > 0) return;
    const rows = this.driver.all<{ node_id: string; title: string | null; text: string }>(
      `SELECT n.id AS node_id, n.title AS title, t.text AS text
         FROM notes t JOIN nodes n ON n.id = t.node_id
        WHERE n.deleted_at IS NULL`,
    );
    if (rows.length === 0) return;
    const now = this.now();
    this.driver.transaction(() => {
      for (const row of rows) {
        this.driver.run(
          `INSERT INTO note_search (node_id, title, body, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(node_id) DO NOTHING`,
          [row.node_id, String(row.title ?? '').toLowerCase(), row.text.toLowerCase(), now],
        );
      }
    });
  }

  /* ---------------------------------------------------------------- */
  /* Sync                                                              */
  /* ---------------------------------------------------------------- */

  vectorClock(): VectorClock {
    const rows = this.driver.all<{ device_id: string; seq: number }>(
      'SELECT device_id, MAX(seq) AS seq FROM ops GROUP BY device_id',
    );
    const clock: VectorClock = {};
    for (const row of rows) clock[row.device_id] = Number(row.seq);
    // A restore fences this device past history it deliberately discarded; see
    // docs/WP6_A3_SYNC_DESIGN.md §8. Only this device's own entry is raised —
    // other devices' entries describe their work, which a restore does not undo.
    const fence = Number(this.meta('ops.clockFloor') ?? 0);
    if (fence > (clock[this.deviceId] ?? 0)) clock[this.deviceId] = fence;
    return clock;
  }

  opsSince(clocks: VectorClock): Op[] {
    const entries = Object.entries(clocks).filter(([, seq]) => seq > 0);
    if (entries.length === 0) {
      return this.driver
        .all<Record<string, unknown>>('SELECT * FROM ops ORDER BY created_at, seq')
        .map(rowToOp);
    }
    // Ops from devices the peer has never seen must be included as well, so the
    // predicate is "seq greater than the peer's watermark, or unknown device".
    const known = entries.map(() => '?').join(', ');
    const where = `${entries.map(() => '(device_id = ? AND seq > ?)').join(' OR ')} OR device_id NOT IN (${known})`;
    const params: SqlParam[] = [
      ...entries.flatMap(([device, seq]) => [device, seq]),
      ...entries.map(([device]) => device),
    ];
    return this.driver
      .all<Record<string, unknown>>(
        `SELECT * FROM ops WHERE ${where} ORDER BY created_at, seq`,
        params,
      )
      .map(rowToOp);
  }

  applyRemote(ops: Op[]): ApplySummary {
    let applied = 0;
    let ignored = 0;
    const touched = new Set<string>();

    this.driver.transaction(() => {
      for (const op of ops) {
        // Absorb before applying so that any subsequent local write is ordered
        // after what the device has just learned.
        this.clock.receive(decodeHlc(op.hlc));
        if (this.persistOp(op)) {
          applied += 1;
          touched.add(`${op.entity}:${op.entityId}`);
        } else {
          ignored += 1;
        }
      }
      this.setMeta('hlc.last', encodeHlc(this.clock.last()));
    });
    // Remote ops change note text too, so the derived index follows them.
    this.flushSearchIndex();

    return { applied, ignored, entities: touched.size };
  }

  async syncWith(transport: SyncTransport): Promise<{ pushed: number; applied: number }> {
    const engine = new SyncEngine({ deviceId: this.deviceId, transport, store: this });
    const report = await engine.sync();
    return { pushed: report.pushed, applied: report.applied };
  }

  /* ---------------------------------------------------------------- */
  /* Spaces                                                            */
  /* ---------------------------------------------------------------- */

  async listSpaces(): Promise<Space[]> {
    return this.readMany(
      'space',
      'SELECT * FROM spaces WHERE deleted_at IS NULL ORDER BY order_key, id',
      [],
      spaceSchema,
    );
  }

  async getSpace(id: string): Promise<Space | null> {
    return this.readOne(
      'space',
      'SELECT * FROM spaces WHERE id = ? AND deleted_at IS NULL',
      [id],
      spaceSchema,
    );
  }

  async createSpace(input: CreateSpaceInput): Promise<Space> {
    const parentId = input.parentId ?? null;
    const siblings = this.driver.all<{ order_key: string | null }>(
      `SELECT order_key FROM spaces WHERE deleted_at IS NULL AND ${
        parentId === null ? 'parent_id IS NULL' : 'parent_id = ?'
      } ORDER BY order_key DESC LIMIT 1`,
      parentId === null ? [] : [parentId],
    );
    const parent = parentId ? await this.getSpace(parentId) : null;
    const templateId = parent?.container.inheritTemplate
      ? parent.workspace.defaultTemplateId
      : null;
    const template = templateId
      ? (await this.listTemplates()).find((item) => item.id === templateId)
      : undefined;
    const definition = spaceTemplateDefinitionSchema.safeParse(template?.definition);
    const space = makeSpace({
      name: input.name,
      description: input.description ?? '',
      parentId,
      orderKey: orderKeyAfter(siblings[0]?.order_key ?? null),
      icon: input.icon ?? null,
      container: {},
      workspace: {},
      view: {},
    });
    const fields: FieldDefinition[] = [];
    if (definition.success && template) {
      const remap = new Map<string, string>();
      for (const source of definition.data.fields) {
        const field = makeFieldDefinition(
          {
            spaceId: space.id,
            key: source.key,
            label: source.label,
            dataType: source.dataType,
            options: source.options,
            required: source.required,
          },
          { now: this.now() },
        );
        fields.push(field);
        remap.set(source.id, field.id);
      }
      const view = definition.data.view;
      const fieldId = (id: string) => remap.get(id) ?? id;
      space.view = {
        ...view,
        sorts: view.sorts.map((sort) => ({ ...sort, field: fieldId(sort.field) })),
        filters: view.filters.map((filter) => ({ ...filter, field: fieldId(filter.field) })),
        visibleFields: view.visibleFields.map(fieldId),
        groupBy: view.groupBy ? fieldId(view.groupBy) : null,
        cardField: view.cardField ? fieldId(view.cardField) : null,
      };
      space.templateId = template.id;
      space.workspace.defaultTemplateId = template.id;
    }
    this.commit([
      ...this.entityOps('space', space),
      ...fields.flatMap((field) => this.entityOps('field_definition', field)),
    ]);
    return space;
  }

  async renameSpace(id: string, name: string): Promise<void> {
    this.commit(this.factory.create('space', id, { name, updatedAt: this.now() }));
  }

  async updateSpaceView(id: string, patch: Partial<ViewConfig>): Promise<void> {
    const space = await this.getSpace(id);
    if (!space) throw new Error('空间不存在');
    const view = viewConfigSchema.parse({ ...space.view, ...patch });
    this.commit(this.factory.create('space', id, { view, updatedAt: this.now() }));
  }

  async listFieldDefinitions(): Promise<FieldDefinition[]> {
    return this.readMany(
      'field_definition',
      'SELECT f.* FROM field_definitions f LEFT JOIN spaces s ON f.space_id = s.id WHERE f.deleted_at IS NULL AND (f.space_id IS NULL OR (s.id IS NOT NULL AND s.deleted_at IS NULL)) ORDER BY f.created_at, f.id',
      [],
      fieldDefinitionSchema,
    );
  }

  async createFieldDefinition(input: FieldDefinitionInput): Promise<FieldDefinition> {
    if (input.spaceId && !(await this.getSpace(input.spaceId))) throw new Error('空间不存在');
    const field = makeFieldDefinition(input, { now: this.now() });
    if (
      (field.dataType === 'select' || field.dataType === 'multiSelect') &&
      (field.options.length === 0 ||
        new Set(field.options.map((option) => option.id)).size !== field.options.length)
    ) {
      throw new Error('请提供有效且不重复的选项');
    }
    this.commit(this.entityOps('field_definition', field));
    return field;
  }

  async deleteFieldDefinition(id: string): Promise<void> {
    // Preserve values so a tombstone restoration can reveal them again.
    this.commit([this.factory.delete('field_definition', id)]);
  }

  async listFieldValues(): Promise<FieldValue[]> {
    const rows = this.readMany(
      'field_value',
      'SELECT v.* FROM field_values v JOIN field_definitions f ON f.id = v.field_id JOIN nodes n ON n.id = v.node_id LEFT JOIN spaces s ON s.id = f.space_id WHERE f.deleted_at IS NULL AND n.deleted_at IS NULL AND (f.space_id IS NULL OR (s.id IS NOT NULL AND s.deleted_at IS NULL)) ORDER BY v.id',
      [],
      fieldValueSchema,
    );
    const values = new Map<string, FieldValue>();
    for (const row of rows) {
      const id = fieldValueIdFor(row.nodeId, row.fieldId);
      // Prefer the canonical pair id, including its tombstone. Retain old rows
      // for interoperability with imported libraries, without reviving them.
      if (!values.has(id) || row.id === id) values.set(id, row);
    }
    return [...values.values()].filter((row) => row.deletedAt === null);
  }

  private async requireFieldAccess(nodeId: string, fieldId: string): Promise<FieldDefinition> {
    const field = (await this.listFieldDefinitions()).find((item) => item.id === fieldId);
    if (!field || !(await this.getNode(nodeId))) throw new Error('属性或内容不存在');
    if (
      field.spaceId &&
      !(await this.listSpacesOfNode(nodeId)).some((space) => space.id === field.spaceId)
    )
      throw new Error('内容未归属于该属性所在的空间');
    return field;
  }

  async setFieldValue(nodeId: string, fieldId: string, value: unknown): Promise<void> {
    const field = await this.requireFieldAccess(nodeId, fieldId);
    if (!isFieldValueValid(field, value)) throw new Error('属性值与字段类型不匹配');
    const id = fieldValueIdFor(nodeId, fieldId);
    const row = this.readOne(
      'field_value',
      'SELECT * FROM field_values WHERE id = ?',
      [id],
      fieldValueSchema,
    );
    const current = row ?? makeFieldValue({ nodeId, fieldId, value }, { now: this.now() });
    const ops = this.factory.create('field_value', id, {
      nodeId,
      fieldId,
      value,
      createdAt: current.createdAt,
      updatedAt: this.now(),
    });
    if (row && row.deletedAt !== null) ops.push(this.factory.restore('field_value', id));
    this.commit(ops);
  }

  async clearFieldValue(nodeId: string, fieldId: string): Promise<void> {
    await this.requireFieldAccess(nodeId, fieldId);
    const id = fieldValueIdFor(nodeId, fieldId);
    const row = this.readOne(
      'field_value',
      'SELECT * FROM field_values WHERE id = ?',
      [id],
      fieldValueSchema,
    );
    if (row && row.deletedAt !== null) return;
    const ops = row
      ? []
      : this.factory.create('field_value', id, {
          nodeId,
          fieldId,
          value: null,
          createdAt: this.now(),
          updatedAt: this.now(),
        });
    ops.push(this.factory.delete('field_value', id));
    this.commit(ops);
  }

  async listTemplates(): Promise<Template[]> {
    return this.readMany(
      'template',
      'SELECT * FROM templates WHERE deleted_at IS NULL ORDER BY created_at, id',
      [],
      templateSchema,
    );
  }

  async createSpaceTemplate(spaceId: string, name: string): Promise<Template> {
    const space = await this.getSpace(spaceId);
    if (!space) throw new Error('空间不存在');
    const fields = (await this.listFieldDefinitions()).filter((field) => field.spaceId === spaceId);
    const definition = spaceTemplateDefinitionSchema.parse({
      version: 1,
      view: space.view,
      fields,
    });
    const template = makeTemplate({ name, appliesTo: 'space', definition }, { now: this.now() });
    this.commit(this.entityOps('template', template));
    return template;
  }

  async setDefaultSpaceTemplate(spaceId: string, templateId: string | null): Promise<void> {
    const space = await this.getSpace(spaceId);
    if (!space) throw new Error('空间不存在');
    if (templateId) {
      const template = (await this.listTemplates()).find((item) => item.id === templateId);
      if (
        template?.appliesTo !== 'space' ||
        !spaceTemplateDefinitionSchema.safeParse(template.definition).success
      )
        throw new Error('模板不存在或格式不受支持');
    }
    this.commit(
      this.factory.create('space', spaceId, {
        workspace: { ...space.workspace, defaultTemplateId: templateId },
        updatedAt: this.now(),
      }),
    );
  }
  async moveSpace(id: string, newParentId: string | null): Promise<void> {
    // Cycle guard: the new parent must not be the space itself or any of its
    // descendants. Enforced here (not in the UI) so no entry point can build an
    // invalid tree (ADR-0027).
    if (newParentId === id) throw new Error('space cannot be its own parent');
    let frontier = [id];
    while (frontier.length > 0) {
      const placeholders = frontier.map(() => '?').join(', ');
      const children = this.driver.all<{ id: string }>(
        `SELECT id FROM spaces WHERE parent_id IN (${placeholders}) AND deleted_at IS NULL`,
        frontier,
      );
      frontier = [];
      for (const child of children) {
        if (child.id === newParentId)
          throw new Error('space cannot be moved into its own descendant');
        frontier.push(child.id);
      }
    }

    this.commit(this.factory.create('space', id, { parentId: newParentId, updatedAt: this.now() }));
  }

  async deleteSpace(id: string): Promise<void> {
    const ids = new Set<string>([id]);
    let frontier = [id];
    while (frontier.length > 0) {
      const placeholders = frontier.map(() => '?').join(', ');
      const children = this.driver.all<{ id: string }>(
        `SELECT id FROM spaces WHERE parent_id IN (${placeholders}) AND deleted_at IS NULL`,
        frontier,
      );
      frontier = children.map((child) => child.id).filter((childId) => !ids.has(childId));
      for (const childId of frontier) ids.add(childId);
    }

    const ops: Op[] = [];
    for (const spaceId of ids) {
      ops.push(this.factory.delete('space', spaceId));
      const memberships = this.driver.all<{ id: string }>(
        'SELECT id FROM memberships WHERE space_id = ? AND deleted_at IS NULL',
        [spaceId],
      );
      for (const membership of memberships)
        ops.push(this.factory.delete('membership', membership.id));
    }
    this.commit(ops);
  }

  /* ---------------------------------------------------------------- */
  /* Nodes & memberships                                               */
  /* ---------------------------------------------------------------- */

  async listNodesInSpace(spaceId: string): Promise<SpaceNodeEntry[]> {
    const memberships = this.readMany(
      'membership',
      'SELECT * FROM memberships WHERE space_id = ? AND deleted_at IS NULL ORDER BY order_key, id',
      [spaceId],
      membershipSchema,
    );
    if (memberships.length === 0) return [];
    const nodes = this.nodesByIds(memberships.map((membership) => membership.nodeId));
    const out: SpaceNodeEntry[] = [];
    const seen = new Set<string>();
    for (const membership of memberships) {
      // Two devices can independently attach the same node to the same space
      // (ADR-0017). Both rows are kept — deleting either would be a silent data
      // loss — but a space lists a node once.
      if (seen.has(membership.nodeId)) continue;
      const node = nodes.get(membership.nodeId);
      if (!node) continue;
      seen.add(membership.nodeId);
      out.push({ node, membership });
    }
    return out;
  }

  async getNode(id: string): Promise<Node | null> {
    return this.readOne(
      'node',
      'SELECT * FROM nodes WHERE id = ? AND deleted_at IS NULL',
      [id],
      nodeSchema,
    );
  }

  async listSpacesOfNode(nodeId: string): Promise<Space[]> {
    const rows = this.driver.all<{ space_id: string }>(
      'SELECT space_id FROM memberships WHERE node_id = ? AND deleted_at IS NULL',
      [nodeId],
    );
    if (rows.length === 0) return [];
    const placeholders = rows.map(() => '?').join(', ');
    return this.readMany(
      'space',
      `SELECT * FROM spaces WHERE deleted_at IS NULL AND id IN (${placeholders}) ORDER BY order_key`,
      rows.map((row) => row.space_id),
      spaceSchema,
    );
  }

  async attachNodeToSpace(nodeId: string, spaceId: string): Promise<Membership> {
    const existing = this.driver.get<Record<string, unknown>>(
      'SELECT * FROM memberships WHERE node_id = ? AND space_id = ? ORDER BY deleted_at IS NULL DESC LIMIT 1',
      [nodeId, spaceId],
    );
    if (existing) {
      const parsed = membershipSchema.safeParse(rowToRecord(tableSpec('membership')!, existing));
      if (parsed.success && parsed.data.deletedAt === null) return parsed.data;
      if (parsed.success) {
        this.commit([
          this.factory.restore('membership', parsed.data.id),
          ...this.factory.create('membership', parsed.data.id, { updatedAt: this.now() }),
        ]);
        return { ...parsed.data, deletedAt: null };
      }
    }

    const siblings = this.driver.all<{ order_key: string }>(
      'SELECT order_key FROM memberships WHERE space_id = ? AND deleted_at IS NULL ORDER BY order_key DESC LIMIT 1',
      [spaceId],
    );
    const membership = makeMembership({
      nodeId,
      spaceId,
      orderKey: orderKeyAfter(siblings[0]?.order_key ?? null),
      pinned: false,
      addedAt: this.now(),
    });
    this.commit(this.entityOps('membership', membership));
    return membership;
  }

  async detachNodeFromSpace(nodeId: string, spaceId: string): Promise<void> {
    const rows = this.driver.all<{ id: string }>(
      'SELECT id FROM memberships WHERE node_id = ? AND space_id = ? AND deleted_at IS NULL',
      [nodeId, spaceId],
    );
    if (rows.length === 0) return;
    this.commit(rows.map((row) => this.factory.delete('membership', row.id)));
  }

  async deleteNode(id: string): Promise<void> {
    const ops: Op[] = [this.factory.delete('node', id)];
    const note = this.driver.get<{ node_id: string }>(
      'SELECT node_id FROM notes WHERE node_id = ?',
      [id],
    );
    if (note) ops.push(this.factory.delete('note', note.node_id));
    const memberships = this.driver.all<{ id: string }>(
      'SELECT id FROM memberships WHERE node_id = ? AND deleted_at IS NULL',
      [id],
    );
    for (const membership of memberships)
      ops.push(this.factory.delete('membership', membership.id));
    this.commit(ops);
  }

  /* ---------------------------------------------------------------- */
  /* Notes                                                             */
  /* ---------------------------------------------------------------- */

  async createNote(input: CreateNoteInput): Promise<NoteEntry> {
    const text = input.text ?? '';
    const node = makeNode({
      type: 'note',
      title: input.title ?? '未命名笔记',
      origin: input.spaceId ? 'library' : 'notes',
    });
    const note = makeNote({ nodeId: node.id, text, wordCount: countWords(text) });

    const ops = [...this.entityOps('node', node), ...this.entityOps('note', note)];
    if (input.spaceId) {
      const siblings = this.driver.all<{ order_key: string }>(
        'SELECT order_key FROM memberships WHERE space_id = ? AND deleted_at IS NULL ORDER BY order_key DESC LIMIT 1',
        [input.spaceId],
      );
      const membership = makeMembership({
        nodeId: node.id,
        spaceId: input.spaceId,
        orderKey: orderKeyAfter(siblings[0]?.order_key ?? null),
        pinned: false,
        addedAt: this.now(),
      });
      ops.push(...this.entityOps('membership', membership));
    }

    this.commit(ops);
    return { node, note };
  }

  async listNotes(options: { all?: boolean } = {}): Promise<NoteEntry[]> {
    const notes = this.readMany(
      'note',
      `SELECT * FROM notes WHERE deleted_at IS NULL ORDER BY updated_at DESC, node_id${options.all ? '' : ' LIMIT 200'}`,
      [],
      noteSchema,
    );
    if (notes.length === 0) return [];
    const out: NoteEntry[] = [];
    // Bound SQL parameters even when the complete collection is requested.
    for (let start = 0; start < notes.length; start += 200) {
      const batch = notes.slice(start, start + 200);
      const nodes = this.nodesByIds(batch.map((note) => note.nodeId));
      for (const note of batch) {
        const node = nodes.get(note.nodeId);
        if (node) out.push({ node, note });
      }
    }
    return out;
  }

  async updateNote(nodeId: string, patch: { title?: string; text?: string }): Promise<void> {
    const ops: Op[] = [];
    if (patch.title !== undefined) {
      ops.push(
        ...this.factory.create('node', nodeId, { title: patch.title, updatedAt: this.now() }),
      );
    }
    if (patch.text !== undefined) {
      ops.push(
        ...this.factory.create('note', nodeId, {
          text: patch.text,
          wordCount: countWords(patch.text),
          updatedAt: this.now(),
        }),
      );
    }
    if (ops.length > 0) this.commit(ops);
  }

  async listNoteHistory(nodeId: string): Promise<NoteBodyVersion[]> {
    const rows = this.driver.all<Record<string, unknown>>(
      `SELECT * FROM ops WHERE entity = 'note' AND entity_id = ? AND field = 'text'
       ORDER BY hlc DESC, id DESC`,
      [nodeId],
    );
    const versions: NoteBodyVersion[] = [];
    for (const row of rows) {
      const op = rowToOp(row);
      if (typeof op.value !== 'string') continue;
      versions.push({
        opId: op.id,
        deviceId: op.deviceId,
        savedAt: decodeHlc(op.hlc).wall,
        text: op.value,
      });
    }
    return versions;
  }

  async restoreNoteBody(nodeId: string, opId: string): Promise<string> {
    const live = this.driver.get(
      `SELECT notes.node_id FROM notes JOIN nodes ON nodes.id = notes.node_id
       WHERE notes.node_id = ? AND notes.deleted_at IS NULL AND nodes.deleted_at IS NULL`,
      [nodeId],
    );
    if (!live) throw new Error('笔记已删除或不存在');
    const row = this.driver.get<Record<string, unknown>>(
      `SELECT * FROM ops WHERE id = ? AND entity = 'note' AND entity_id = ? AND field = 'text'`,
      [opId, nodeId],
    );
    const text = row && rowToOp(row).value;
    if (typeof text !== 'string') throw new Error('正文历史版本不存在');
    await this.updateNote(nodeId, { text });
    return text;
  }

  /* ---------------------------------------------------------------- */
  /* Canvases                                                          */
  /* ---------------------------------------------------------------- */

  async createCanvas(input: {
    nodeId?: string | null;
    title?: string;
    document: Record<string, unknown>;
  }): Promise<CanvasEntry> {
    if (input.nodeId) {
      const existing = await this.getCanvas(input.nodeId);
      if (existing) return existing;
    }
    const node = makeNode({
      type: 'canvas',
      title: input.title ?? '白板',
      origin: 'library',
    });
    const canvas = makeCanvas(
      { nodeId: node.id, document: input.document, revision: 1 },
      { id: canvasIdFor(node.id), now: this.now() },
    );
    this.commit([...this.entityOps('node', node), ...this.entityOps('canvas', canvas)]);
    return { node, canvas };
  }

  async getCanvas(nodeId: string): Promise<CanvasEntry | null> {
    const canvas = this.readOne(
      'canvas',
      'SELECT * FROM canvases WHERE node_id = ? AND deleted_at IS NULL',
      [nodeId],
      canvasSchema,
    );
    if (!canvas) return null;
    const node = await this.getNode(canvas.nodeId);
    return node ? { node, canvas } : null;
  }

  /**
   * Replaces the document. A save that changes nothing writes nothing: the
   * editor fires on every stroke, and an op per no-op save would make the op log
   * grow with mouse movement.
   */
  async updateCanvas(nodeId: string, document: Record<string, unknown>): Promise<void> {
    const current = await this.getCanvas(nodeId);
    if (!current) throw new Error(`no canvas for node ${nodeId}`);
    if (JSON.stringify(current.canvas.document) === JSON.stringify(document)) return;
    this.commit(
      this.factory.create('canvas', current.canvas.id, {
        document,
        revision: current.canvas.revision + 1,
        updatedAt: this.now(),
      }),
    );
  }

  /* ---------------------------------------------------------------- */
  /* Attachments                                                       */
  /* ---------------------------------------------------------------- */

  async createAttachment(input: CreateAttachmentInput): Promise<Attachment> {
    const attachment = makeAttachment(input);
    this.commit(this.entityOps('attachment', attachment));
    return attachment;
  }

  async listAttachments(nodeId: string): Promise<Attachment[]> {
    return this.readMany(
      'attachment',
      'SELECT * FROM attachments WHERE node_id = ? AND deleted_at IS NULL ORDER BY created_at',
      [nodeId],
      attachmentSchema,
    );
  }

  /**
   * Every live attachment, regardless of which node it hangs off.
   *
   * Backup needs this: the bytes live outside the database, so the only way to
   * find them is to ask the database which ones exist.
   */
  async listAllAttachments(): Promise<Attachment[]> {
    return this.readMany(
      'attachment',
      'SELECT * FROM attachments WHERE deleted_at IS NULL ORDER BY created_at',
      [],
      attachmentSchema,
    );
  }

  async deleteAttachment(id: string): Promise<void> {
    this.commit([this.factory.delete('attachment', id)]);
  }

  /* ---------------------------------------------------------------- */
  /* Relations                                                         */
  /* ---------------------------------------------------------------- */

  async listRelations(nodeId: string): Promise<Relation[]> {
    return this.readMany(
      'relation',
      'SELECT * FROM relations WHERE (from_node_id = ? OR to_node_id = ?) AND deleted_at IS NULL',
      [nodeId, nodeId],
      relationSchema,
    );
  }

  async createRelation(input: {
    fromNodeId: string;
    toNodeId: string;
    kind?: string;
  }): Promise<Relation> {
    const relation = makeRelation({
      fromNodeId: input.fromNodeId,
      toNodeId: input.toNodeId,
      kind: input.kind ?? 'references',
    });
    this.commit(this.entityOps('relation', relation));
    return relation;
  }

  /* ---------------------------------------------------------------- */
  /* World                                                             */
  /* ---------------------------------------------------------------- */

  async listSources(): Promise<Source[]> {
    const sources = this.readMany(
      'source',
      'SELECT * FROM sources WHERE deleted_at IS NULL ORDER BY created_at',
      [],
      sourceSchema,
    );
    // Same reasoning as memberships: keep both rows, show one feed per url+kind.
    const seen = new Set<string>();
    return sources.filter((source) => {
      const key = `${source.canonicalUrl ?? source.url}|${source.kind}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  async addSource(input: { url: string; kind?: Source['kind']; title?: string }): Promise<Source> {
    const kind = input.kind ?? 'rss';
    const existing = this.driver.get<Record<string, unknown>>(
      'SELECT * FROM sources WHERE url = ? AND kind = ?',
      [input.url, kind],
    );
    if (existing) {
      const record = rowToRecord(tableSpec('source')!, existing);
      const parsed = sourceSchema.safeParse(record);
      if (parsed.success) {
        if (parsed.data.deletedAt !== null) {
          this.commit([this.factory.restore('source', parsed.data.id)]);
          return { ...parsed.data, deletedAt: null };
        }
        return parsed.data;
      }
    }

    const source = makeSource({ kind, url: input.url, title: input.title ?? '' });
    this.commit(this.entityOps('source', source));
    return source;
  }

  async updateSource(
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
  ): Promise<void> {
    this.commit(this.factory.create('source', id, { ...patch, updatedAt: this.now() }));
  }

  async removeSource(id: string): Promise<void> {
    const items = this.driver.all<{ id: string; source_id: string; external_id: string }>(
      'SELECT id, source_id, external_id FROM feed_items WHERE source_id = ? AND deleted_at IS NULL',
      [id],
    );
    // Article bodies are a local cache: drop the rows directly (no tombstone to
    // propagate). The per-article state is synced, so it is tombstoned so every
    // device drops it too.
    const stateOps = items.map((item) => {
      const stateId = this.stateId(item.source_id, item.external_id);
      return this.factory.delete('article_state', stateId);
    });
    this.commit([this.factory.delete('source', id), ...stateOps]);
    this.driver.run('DELETE FROM feed_items WHERE source_id = ?', [id]);
  }

  async listFeedItems(
    options: { limit?: number; filter?: 'all' | 'unread' | 'saved' } = {},
  ): Promise<ArticleEntry[]> {
    const limit = options.limit ?? 100;
    const items = this.readMany(
      'feed_item',
      `SELECT * FROM feed_items WHERE deleted_at IS NULL
       ORDER BY COALESCE(published_at, fetched_at) DESC, id DESC LIMIT ?`,
      [limit],
      feedItemSchema,
    );
    const states = new Map<string, ArticleState>();
    for (const state of this.readMany(
      'article_state',
      'SELECT * FROM article_states WHERE deleted_at IS NULL',
      [],
      articleStateSchema,
    )) {
      states.set(`${state.sourceId}|${state.externalId}`, state);
    }

    const entries: ArticleEntry[] = items.map((item) => ({
      item,
      state: states.get(`${item.sourceId}|${item.externalId}`) ?? null,
    }));

    if (options.filter === 'unread') return entries.filter((e) => !(e.state?.read ?? false));
    if (options.filter === 'saved') return entries.filter((e) => e.state?.saved ?? false);
    return entries;
  }

  async ingestFeedItems(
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
  ): Promise<void> {
    for (const input of items) {
      // Idempotent by (sourceId, externalId): reuse the existing row's id so a
      // re-fetch updates in place instead of duplicating the article.
      const existing = this.driver.get<{ id: string }>(
        'SELECT id FROM feed_items WHERE source_id = ? AND external_id = ?',
        [sourceId, input.externalId],
      );
      const existingId = existing?.id;
      const item = makeFeedItem({
        sourceId,
        externalId: input.externalId,
        title: input.title,
        link: input.link ?? null,
        author: input.author ?? null,
        summary: input.summary ?? null,
        contentHtml: input.contentHtml ?? null,
        contentType: input.contentType ?? null,
        mediaUrl: input.mediaUrl ?? null,
        mediaType: input.mediaType ?? null,
        imageUrl: input.imageUrl ?? null,
        publishedAt: input.publishedAt ?? null,
        sourceUpdatedAt: input.sourceUpdatedAt ?? null,
        sourceTitle: source.title,
        sourceUrl: source.url,
      });
      // Article bodies are a local cache and are not synced: write directly to
      // the table instead of producing ops (ADR-0025). `recordToRow` reads only
      // the mapped columns, so the `id` on the record is ignored in favour of
      // the explicit entity id above.
      this.localUpsert('feed_item', existingId ?? item.id, stripUndefined(item));
    }
  }

  async markArticleRead(sourceId: string, externalId: string, read: boolean): Promise<void> {
    this.commit(
      this.upsertArticleState(sourceId, externalId, {
        read,
        readAt: read ? this.now() : null,
      }),
    );
  }

  async toggleArticleSaved(sourceId: string, externalId: string, saved: boolean): Promise<void> {
    this.commit(
      this.upsertArticleState(sourceId, externalId, {
        saved,
        savedAt: saved ? this.now() : null,
      }),
    );
  }

  async saveArticleToLibrary(
    sourceId: string,
    externalId: string,
    spaceId?: string | null,
  ): Promise<ArticleReferenceEntry> {
    // Idempotent: if this article already has a reference node, reuse it instead
    // of minting a duplicate. Re-saving to a *new* space only adds a Membership.
    const stateId = this.stateId(sourceId, externalId);
    const existingState = this.driver.get<{ saved_node_id: string | null }>(
      'SELECT saved_node_id FROM article_states WHERE id = ? AND deleted_at IS NULL',
      [stateId],
    );
    const existingNodeId = existingState?.saved_node_id ?? null;
    if (existingNodeId) {
      const existingNode = await this.getNode(existingNodeId);
      if (existingNode && existingNode.type === 'article') {
        let membership: Membership | null = null;
        if (spaceId) {
          membership = await this.attachNodeToSpace(existingNodeId, spaceId);
        }
        return { node: existingNode, membership };
      }
    }

    const item = this.driver.get<Record<string, unknown>>(
      'SELECT * FROM feed_items WHERE source_id = ? AND external_id = ? AND deleted_at IS NULL',
      [sourceId, externalId],
    );
    if (!item) throw new Error(`feed item ${externalId} not found`);
    const feedItem = feedItemSchema.parse(rowToRecord(tableSpec('feed_item')!, item));

    // Article Reference: a lightweight `article` node pointing back at the World
    // local cache (ADR-0027). No body payload — the article's content stays in
    // feed_items, fetched per-device, never entering sync.
    const node = makeNode({
      type: 'article',
      title: feedItem.title || feedItem.link || '未命名文章',
      summary: feedItem.summary ?? '',
      origin: 'world',
      originRef: `${sourceId}:${externalId}`,
    });

    const ops: Op[] = [...this.entityOps('node', node)];
    let membership: Membership | null = null;
    if (spaceId) {
      const siblings = this.driver.all<{ order_key: string }>(
        'SELECT order_key FROM memberships WHERE space_id = ? AND deleted_at IS NULL ORDER BY order_key DESC LIMIT 1',
        [spaceId],
      );
      membership = makeMembership({
        nodeId: node.id,
        spaceId,
        orderKey: orderKeyAfter(siblings[0]?.order_key ?? null),
        pinned: false,
        addedAt: this.now(),
      });
      ops.push(...this.entityOps('membership', membership));
    }

    // Record the World → Library link on the article state so the two surfaces
    // can navigate back and forth. This does NOT set `saved` — favouriting and
    // saving-to-Library are independent.
    ops.push(
      ...this.upsertArticleState(sourceId, externalId, {
        savedNodeId: node.id,
      }),
    );

    this.commit(ops);
    return { node, membership };
  }

  /**
   * Ops for a per-article state row. Reads the current state (if any), merges
   * the patch, and writes a *complete* record — a state row must satisfy its
   * schema on first write, so the identity columns, read/saved flags and meta
   * timestamps are all present from the start.
   */
  private upsertArticleState(
    sourceId: string,
    externalId: string,
    patch: Partial<Pick<ArticleState, 'read' | 'saved' | 'readAt' | 'savedAt' | 'savedNodeId'>>,
  ): Op[] {
    const stateId = this.stateId(sourceId, externalId);
    const row = this.driver.get<Record<string, unknown>>(
      'SELECT * FROM article_states WHERE id = ? AND deleted_at IS NULL',
      [stateId],
    );
    const existing = row
      ? articleStateSchema.safeParse(rowToRecord(tableSpec('article_state')!, row))
      : null;
    const prev = existing?.success ? existing.data : null;

    const state = makeArticleState({
      sourceId,
      externalId,
      read: patch.read ?? prev?.read ?? false,
      saved: patch.saved ?? prev?.saved ?? false,
      readAt: patch.readAt !== undefined ? patch.readAt : (prev?.readAt ?? null),
      savedAt: patch.savedAt !== undefined ? patch.savedAt : (prev?.savedAt ?? null),
      savedNodeId:
        patch.savedNodeId !== undefined ? patch.savedNodeId : (prev?.savedNodeId ?? null),
    });
    return this.entityOps('article_state', state);
  }

  /** Deterministic cross-device id for a per-article state row (ADR-0025). */
  private stateId(sourceId: string, externalId: string): string {
    return articleStateId(sourceId, externalId);
  }

  /* ---------------------------------------------------------------- */
  /* Connectors & capture                                              */
  /* ---------------------------------------------------------------- */

  async listConnectors(): Promise<Connector[]> {
    return this.readMany(
      'connector',
      'SELECT * FROM connectors WHERE deleted_at IS NULL ORDER BY created_at',
      [],
      connectorSchema,
    );
  }

  async addConnector(input: {
    type: string;
    name: string;
    config?: Record<string, unknown>;
  }): Promise<Connector> {
    const connector = makeConnector({
      type: input.type,
      name: input.name,
      config: input.config ?? {},
    });
    this.commit(this.entityOps('connector', connector));
    return connector;
  }

  async setConnectorEnabled(id: string, enabled: boolean): Promise<void> {
    this.commit(this.factory.create('connector', id, { enabled, updatedAt: this.now() }));
  }

  async listCaptures(): Promise<Capture[]> {
    return this.readMany(
      'capture',
      'SELECT * FROM captures WHERE deleted_at IS NULL ORDER BY captured_at DESC LIMIT 100',
      [],
      captureSchema,
    );
  }

  async createCapture(input: { url?: string; title?: string; note?: string }): Promise<Capture> {
    const capture = makeCapture({
      url: input.url ?? null,
      title: input.title ?? '',
      note: input.note ?? '',
    });
    this.commit(this.entityOps('capture', capture));
    return capture;
  }

  /* ---------------------------------------------------------------- */
  /* Settings                                                          */
  /* ---------------------------------------------------------------- */

  async getSettings(): Promise<Settings> {
    const settings = this.readOne(
      'setting',
      'SELECT * FROM settings WHERE id = ?',
      [SETTINGS_ID],
      settingsSchema,
    );
    return settings ?? this.ensureSettings();
  }

  async updateSettings(
    patch: Partial<Pick<Settings, 'aiEnabled' | 'aiMode' | 'theme'>>,
  ): Promise<Settings> {
    const current = await this.getSettings();
    const fields: Record<string, unknown> = { updatedAt: this.now() };
    if (patch.aiEnabled !== undefined) fields.aiEnabled = patch.aiEnabled;
    if (patch.aiMode !== undefined) fields.aiMode = patch.aiMode;
    if (patch.theme !== undefined) fields.theme = patch.theme;
    this.commit(this.factory.create('setting', SETTINGS_ID, fields));
    return { ...current, ...patch, updatedAt: this.now() };
  }

  /* ---------------------------------------------------------------- */
  /* Diagnostics                                                       */
  /* ---------------------------------------------------------------- */

  async stats(): Promise<StoreStats> {
    const count = (table: string) =>
      Number(
        this.driver.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM ${table} WHERE deleted_at IS NULL`,
        )?.n ?? 0,
      );
    return {
      spaces: count('spaces'),
      nodes: count('nodes'),
      notes: count('notes'),
      feedItems: count('feed_items'),
      ops: Number(this.driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM ops')?.n ?? 0),
    };
  }

  get invalidRowCount(): number {
    return this.invalidRows;
  }

  /**
   * The two numbers that must never go backwards, for backup/restore.
   *
   * `seq` numbers this device's ops; the sync relay uses `(device, seq)` as a
   * cursor, so reusing a number a peer has already passed makes the new write
   * invisible to that peer. `hlc` orders field writes. Restoring an older
   * database would rewind both, so the restore path raises them to the larger
   * of "what the backup says" and "what this device already issued".
   */
  syncCursor(): { seq: number; hlc: string | null } {
    return { seq: this.factory.lastSeq, hlc: this.meta('hlc.last') };
  }

  /** Raw database bytes for backup. Only available for drivers that support it. */
  export(): Uint8Array | null {
    return this.driver.export ? this.driver.export() : null;
  }

  close(): void {
    this.driver.close();
  }

  /* ---------------------------------------------------------------- */
  /* Internals                                                         */
  /* ---------------------------------------------------------------- */

  private ensureSettings(): Settings {
    const existing = this.readOne(
      'setting',
      'SELECT * FROM settings WHERE id = ?',
      [SETTINGS_ID],
      settingsSchema,
    );
    if (existing) return existing;
    const settings = defaultSettings(this.now());
    this.commit(this.entityOps('setting', settings));
    return settings;
  }

  private entityOps(entity: EntityName, record: object): Op[] {
    const spec = tableSpec(entity);
    if (!spec) throw new Error(`unknown entity: ${entity}`);
    const data = { ...(record as Record<string, unknown>) };
    const entityId = String(data[spec.idField]);
    delete data[spec.idField];
    return this.factory.create(entity, entityId, stripUndefined(data));
  }

  /**
   * Writes a row directly to its table without producing an op.
   *
   * Used only for entities that are deliberately *local* (article bodies, which
   * every device fetches itself — see ADR-0025). It bypasses the op log and the
   * HLC clock entirely, so callers must never use it for synced entities.
   */
  private localUpsert(entity: EntityName, entityId: string, record: Record<string, unknown>): void {
    const spec = tableSpec(entity);
    if (!spec) throw new Error(`unknown entity: ${entity}`);
    const { columns, params } = recordToRow(spec, entityId, record, {});
    this.driver.run(upsertSql(spec, columns), params);
  }

  private commit(ops: Op[]): void {
    if (ops.length === 0) return;
    this.driver.transaction(() => {
      for (const op of ops) this.persistOp(op);
      this.driver.run(
        `INSERT INTO meta (key, value) VALUES ('ops.seq', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [String(this.factory.lastSeq)],
      );
      this.setMeta('hlc.last', encodeHlc(this.clock.last()));
    });
    this.flushSearchIndex();
  }

  private persistOp(op: Op): boolean {
    const spec = tableSpec(op.entity);
    if (!spec) return false;
    this.driver.run(
      `INSERT INTO ops (id, device_id, seq, hlc, entity, entity_id, field, value, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
      [
        op.id,
        op.deviceId,
        op.seq,
        op.hlc,
        op.entity,
        op.entityId,
        op.field,
        JSON.stringify(op.value ?? null),
        decodeHlc(op.hlc).wall,
      ],
    );
    const applied = applyOp(this.driver, spec, op);
    // The search index is derived, so it is refreshed after the write instead of
    // being written as another op. Only the fields it actually reads matter.
    if (applied) {
      if (op.entity === 'note' && op.field === 'text') this.dirtyNotes.add(op.entityId);
      if (op.entity === 'node' && (op.field === 'title' || op.field === DELETED_FIELD)) {
        this.dirtyNotes.add(op.entityId);
      }
    }
    return applied;
  }

  /**
   * Brings `note_search` back in line with the notes table for every note
   * touched by the write that just committed.
   *
   * Runs outside the write transaction on purpose: the index is derived, so a
   * crash between the two leaves a stale row that the next write or an explicit
   * `rebuildSearchIndex()` repairs. Making it part of the transaction would
   * couple two different consistency guarantees for no benefit.
   */
  private flushSearchIndex(): void {
    if (this.dirtyNotes.size === 0) return;
    const ids = [...this.dirtyNotes];
    this.dirtyNotes.clear();
    for (const nodeId of ids) {
      const row = this.driver.get<{ title?: string; text?: string }>(
        `SELECT n.title AS title, t.text AS text
           FROM nodes n LEFT JOIN notes t ON t.node_id = n.id
          WHERE n.id = ? AND n.deleted_at IS NULL`,
        [nodeId],
      );
      if (!row || typeof row.text !== 'string') {
        this.driver.run('DELETE FROM note_search WHERE node_id = ?', [nodeId]);
        continue;
      }
      this.driver.run(
        `INSERT INTO note_search (node_id, title, body, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(node_id) DO UPDATE SET
           title = excluded.title, body = excluded.body, updated_at = excluded.updated_at`,
        [nodeId, String(row.title ?? '').toLowerCase(), row.text.toLowerCase(), this.now()],
      );
    }
  }

  async searchNotes(query: string, options: { limit?: number } = {}): Promise<SearchHit[]> {
    const needle = query.trim().toLowerCase();
    if (needle.length === 0) return [];
    const limit = Math.max(1, Math.min(options.limit ?? 30, 200));
    // Fetch a bounded candidate set and rank in JS: without an FTS module there
    // is no way to order by relevance in SQL, and the scan itself is cheap
    // (measured at 37 ms for 100k notes).
    const rows = this.driver.all<{ node_id: string; title: string; body: string }>(
      `SELECT s.node_id, n.title, t.text AS body FROM note_search s
         JOIN nodes n ON n.id = s.node_id JOIN notes t ON t.node_id = s.node_id
        WHERE instr(s.body, ?) > 0 OR instr(s.title, ?) > 0
        ORDER BY s.updated_at DESC
        LIMIT 500`,
      [needle, needle],
    );

    const hits: SearchHit[] = [];
    for (const row of rows) {
      const inTitle = row.title.toLowerCase().includes(needle);
      const bodyHits = countOccurrences(row.body.toLowerCase(), needle);
      if (!inTitle && bodyHits === 0) continue;
      hits.push({
        nodeId: row.node_id,
        title: row.title,
        snippet: buildSnippet(row.body, needle),
        // A title match is a stronger signal than a body mention, and repeated
        // mentions beat a single one. Deliberately simple and explainable.
        score: (inTitle ? 6 : 0) + Math.min(bodyHits, 5) + (inTitle && bodyHits > 0 ? 2 : 0),
        matchedIn: inTitle && bodyHits > 0 ? 'both' : inTitle ? 'title' : 'body',
      });
    }
    hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
    return hits.slice(0, limit);
  }

  async rebuildSearchIndex(): Promise<number> {
    this.driver.transaction(() => {
      this.driver.run('DELETE FROM note_search');
      this.driver.run(
        `INSERT INTO note_search (node_id, title, body, updated_at)
         SELECT n.id, lower(n.title), lower(t.text), t.updated_at
           FROM notes t JOIN nodes n ON n.id = t.node_id
          WHERE n.deleted_at IS NULL`,
      );
    });
    const row = this.driver.get<{ count?: number }>('SELECT COUNT(*) AS count FROM note_search');
    return Number(row?.count ?? 0);
  }

  private nodesByIds(ids: string[]): Map<string, Node> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const placeholders = unique.map(() => '?').join(', ');
    const nodes = this.readMany(
      'node',
      `SELECT * FROM nodes WHERE deleted_at IS NULL AND id IN (${placeholders})`,
      unique,
      nodeSchema,
    );
    return new Map(nodes.map((node) => [node.id, node]));
  }

  private readMany<T>(
    entity: EntityName,
    sql: string,
    params: SqlParam[],
    schema: ZodType<T>,
  ): T[] {
    const spec = tableSpec(entity);
    if (!spec) throw new Error(`unknown entity: ${entity}`);
    const out: T[] = [];
    for (const row of this.driver.all<Record<string, unknown>>(sql, params)) {
      const parsed = schema.safeParse(rowToRecord(spec, row));
      if (parsed.success) {
        out.push(parsed.data);
      } else if (this.invalidRows < MAX_INVALID_ROWS) {
        this.invalidRows += 1;
        if (this.invalidRows === 1) {
          console.warn(
            '[stream] skipping a row that does not match its schema',
            parsed.error.issues,
          );
        }
      }
    }
    return out;
  }

  private readOne<T>(
    entity: EntityName,
    sql: string,
    params: SqlParam[],
    schema: ZodType<T>,
  ): T | null {
    return this.readMany(entity, sql, params, schema)[0] ?? null;
  }

  private meta(key: string): string | null {
    const row = this.driver.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
    return row?.value ?? null;
  }

  private setMeta(key: string, value: string): void {
    this.driver.run(
      `INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, value],
    );
  }
}

function stripUndefined(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function rowToOp(row: Record<string, unknown>): Op {
  let value: unknown = null;
  try {
    value = JSON.parse(typeof row.value === 'string' ? row.value : 'null') as unknown;
  } catch {
    value = null;
  }
  return {
    id: String(row.id),
    deviceId: String(row.device_id),
    seq: Number(row.seq),
    hlc: String(row.hlc),
    entity: String(row.entity) as Op['entity'],
    entityId: String(row.entity_id),
    field: String(row.field),
    value,
  };
}

/** How much content search this build honestly provides. See `SearchCapability`. */
export const SEARCH_CAPABILITY: SearchCapability = 'C2';

function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  let at = haystack.indexOf(needle);
  while (at !== -1) {
    count += 1;
    at = haystack.indexOf(needle, at + needle.length);
  }
  return count;
}

/**
 * A window of the body around the first match.
 *
 * Slices by code point, not UTF-16 unit, so a match near an emoji or a surrogate
 * pair cannot produce a broken half-character in the palette.
 */
function buildSnippet(body: string, needle: string, width = 70): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  if (flat.length === 0) return '';
  const at = flat.toLowerCase().indexOf(needle);
  if (at === -1) return flat.length > width ? `${sliceChars(flat, 0, width)}…` : flat;
  const chars = Array.from(flat);
  const matchAt = Array.from(flat.slice(0, at)).length;
  const matchLen = Array.from(needle).length;
  const start = Math.max(0, matchAt - Math.floor((width - matchLen) / 2));
  const end = Math.min(chars.length, start + width);
  const text = chars.slice(start, end).join('');
  return `${start > 0 ? '…' : ''}${text}${end < chars.length ? '…' : ''}`;
}

function sliceChars(text: string, start: number, end: number): string {
  return Array.from(text).slice(start, end).join('');
}
