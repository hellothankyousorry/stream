import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { createHubTransport, decodeHlc, HlcClock, OpFactory, SyncHub } from '@stream/sync';
import { createNodeSqliteDriver } from './driver/node-sqlite.js';
import { createSqlJsDriver } from './driver/sqljs.js';
import type { SqlDriver } from './driver/types.js';
import { migrate, schemaVersion } from './migrate.js';
import { SqlStore } from './store.js';
import { MIGRATIONS, tableSpec } from './schema.js';
import { applyOp } from './apply.js';

const require = createRequire(import.meta.url);

interface DriverFactory {
  name: string;
  open: () => Promise<SqlDriver>;
}

/**
 * Every behavioural test runs against both runtimes. If the two ever diverge,
 * the browser build would start lying about what the desktop build does.
 */
const FACTORIES: DriverFactory[] = [
  { name: 'node:sqlite', open: async () => createNodeSqliteDriver() },
  {
    name: 'sql.js (wasm)',
    open: () =>
      createSqlJsDriver({
        locateFile: (file) => require.resolve(`sql.js/dist/${file}`),
      }),
  },
];

describe.each(FACTORIES)('storage on $name', ({ open }) => {
  let driver: SqlDriver;
  let store: SqlStore;

  const setup = async (deviceId = 'device-a') => {
    driver = await open();
    store = SqlStore.open(driver, { deviceId, deviceName: 'test' });
    return store;
  };

  afterEach(() => {
    store?.close();
  });

  it('migrates to the current schema once', async () => {
    driver = await open();
    expect(schemaVersion(driver)).toBe(0);
    const first = migrate(driver);
    const expected = MIGRATIONS.map((entry) => `${entry.version}_${entry.name}`);
    expect(first.from).toBe(0);
    // Derived from the migration list rather than hardcoded, so adding a
    // migration cannot leave this test asserting yesterday's schema.
    expect(first.to).toBe(MIGRATIONS.at(-1)?.version);
    expect(first.applied).toEqual(expected);

    const second = migrate(driver);
    expect(second.applied).toEqual([]);
    driver.close();
  });

  it('migrates an old feed cache and preserves local media without creating sync ops', async () => {
    driver = await open();
    for (const migration of MIGRATIONS.filter((entry) => entry.version <= 4))
      driver.exec(migration.sql);
    driver.exec('PRAGMA user_version = 4');
    driver.run(`INSERT INTO feed_items
      (id, source_id, external_id, title, fetched_at, first_seen_at, created_at, updated_at)
      VALUES ('018f0000-0000-7000-8000-000000000001', '018f0000-0000-7000-8000-000000000002', 'old-article', '旧文章', 1, 1, 1, 1)`);
    store = SqlStore.open(driver, { deviceId: 'device-a', deviceName: 'test' });
    const previous = (await store.listFeedItems())[0]?.item;
    expect(previous).toMatchObject({ title: '旧文章', mediaUrl: null, mediaType: null });
    const before = store.vectorClock();
    await store.ingestFeedItems(
      '018f0000-0000-7000-8000-000000000002',
      { title: 'Podcast', url: 'https://example.com/rss' },
      [
        {
          externalId: 'old-article',
          title: 'Episode',
          link: 'https://example.com/episode',
          mediaUrl: 'https://example.com/episode.mp3',
          mediaType: 'audio/mpeg',
        },
      ],
    );
    expect(await store.listFeedItems()).toHaveLength(1);
    expect((await store.listFeedItems())[0]?.item).toMatchObject({
      id: '018f0000-0000-7000-8000-000000000001',
      link: 'https://example.com/episode',
      mediaUrl: 'https://example.com/episode.mp3',
      mediaType: 'audio/mpeg',
    });
    expect(store.vectorClock()).toEqual(before);
  });

  it('creates and reads spaces in insertion order', async () => {
    await setup();
    const a = await store.createSpace({ name: 'Knowledge' });
    const b = await store.createSpace({ name: 'Projects' });
    const child = await store.createSpace({ name: 'Stream', parentId: a.id });

    const spaces = await store.listSpaces();
    const roots = spaces.filter((space) => space.parentId === null).map((space) => space.name);
    expect(roots).toEqual(['Knowledge', 'Projects']);
    expect(child.parentId).toBe(a.id);
    expect((await store.getSpace(b.id))?.name).toBe('Projects');
  });

  it('places a note in a space and lists it back with its body', async () => {
    await setup();
    const space = await store.createSpace({ name: 'Inbox' });
    const { node, note } = await store.createNote({
      title: 'First note',
      text: 'hello stream',
      spaceId: space.id,
    });

    expect(note.wordCount).toBe(2);
    const entries = await store.listNodesInSpace(space.id);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.node.title).toBe('First note');

    const notes = await store.listNotes();
    expect(notes[0]?.note.text).toBe('hello stream');
    expect(notes[0]?.node.id).toBe(node.id);
  });

  it('lets one node live in several spaces', async () => {
    await setup();
    const first = await store.createSpace({ name: 'A' });
    const second = await store.createSpace({ name: 'B' });
    const { node } = await store.createNote({ title: 'shared', spaceId: first.id });

    await store.attachNodeToSpace(node.id, second.id);
    const spaces = await store.listSpacesOfNode(node.id);
    expect(spaces.map((space) => space.name).sort()).toEqual(['A', 'B']);

    const entriesA = await store.listNodesInSpace(first.id);
    const entriesB = await store.listNodesInSpace(second.id);
    expect(entriesA[0]?.membership.id).not.toBe(entriesB[0]?.membership.id);
  });

  it('detaches without deleting the node', async () => {
    await setup();
    const space = await store.createSpace({ name: 'A' });
    const other = await store.createSpace({ name: 'B' });
    const { node } = await store.createNote({ title: 'movable', spaceId: space.id });
    await store.attachNodeToSpace(node.id, other.id);
    await store.detachNodeFromSpace(node.id, space.id);

    expect(await store.listNodesInSpace(space.id)).toHaveLength(0);
    expect(await store.listNodesInSpace(other.id)).toHaveLength(1);
    expect(await store.getNode(node.id)).not.toBeNull();
  });

  it('updates a note body and recomputes the word count', async () => {
    await setup();
    const { node } = await store.createNote({ title: 'draft' });
    await store.updateNote(node.id, { text: 'one two three', title: 'final' });

    const entry = (await store.listNotes())[0]!;
    expect(entry.note.text).toBe('one two three');
    expect(entry.note.wordCount).toBe(3);
    expect(entry.node.title).toBe('final');
  });

  it('lists the complete note collection explicitly without changing recent callers', async () => {
    await setup();
    const first = await store.createNote({ title: 'Old note', text: 'Still available' });
    for (let index = 0; index < 200; index++) await store.createNote({ title: `Note ${index}` });
    expect(await store.listNotes()).toHaveLength(200);
    const all = await store.listNotes({ all: true });
    expect(all).toHaveLength(201);
    expect(all.find(({ node }) => node.id === first.node.id)?.note.text).toBe('Still available');
  });

  it('reads body history from existing ops and restores it as a new write', async () => {
    await setup();
    const { node } = await store.createNote({ title: 'draft', text: 'first draft' });
    const other = await store.createNote({ title: 'other', text: 'unrelated' });
    await store.updateNote(node.id, { text: '', title: 'renamed' });
    await store.updateNote(node.id, { text: 'latest' });
    const history = await store.listNoteHistory(node.id);
    expect(history.map((item) => item.text)).toEqual(['latest', '', 'first draft']);
    expect(history.every((item) => item.deviceId === store.deviceId)).toBe(true);
    const previous = history[2]!;
    const count = (await store.stats()).ops;
    expect(await store.restoreNoteBody(node.id, previous.opId)).toBe('first draft');
    const after = await store.listNoteHistory(node.id);
    expect(after).toHaveLength(4);
    expect(after[0]?.opId).not.toBe(previous.opId);
    expect(after.slice(1)).toEqual(history);
    expect((await store.stats()).ops).toBeGreaterThan(count);
    const entry = (await store.listNotes()).find((item) => item.node.id === node.id);
    expect(entry?.note).toMatchObject({ text: 'first draft', wordCount: 2 });
    expect(entry?.node.title).toBe('renamed');
    await expect(store.restoreNoteBody(other.node.id, previous.opId)).rejects.toThrow();
    expect((await store.listNoteHistory(other.node.id)).map((item) => item.text)).toEqual([
      'unrelated',
    ]);
    await store.deleteNode(node.id);
    expect(await store.listNoteHistory(node.id)).toEqual(after);
    await expect(store.restoreNoteBody(node.id, previous.opId)).rejects.toThrow();
    expect(await store.getNode(node.id)).toBeNull();

    // A later legitimate tombstone restoration makes the old history usable again.
    const clock = new HlcClock({ deviceId: 'remote-restore', now: () => 0 });
    for (const op of store.opsSince({})) clock.receive(decodeHlc(op.hlc));
    const factory = new OpFactory({ deviceId: 'remote-restore', clock });
    const restore = [factory.restore('node', node.id), factory.restore('note', node.id)];
    store.applyRemote(restore);
    expect(await store.listNoteHistory(node.id)).toEqual(after);
    expect(await store.restoreNoteBody(node.id, history[1]!.opId)).toBe('');
    expect((await store.listNotes()).find((item) => item.node.id === node.id)?.note.text).toBe('');
  });

  it('retains losing body ops on unordered and repeated delivery', async () => {
    await setup();
    const source = SqlStore.open(await open(), { deviceId: 'device-b', deviceName: 'test' });
    try {
      const { node } = await source.createNote({ text: 'old' });
      await source.updateNote(node.id, { text: 'new' });
      const ops = source.opsSince({});
      store.applyRemote([...ops].reverse());
      const history = await store.listNoteHistory(node.id);
      expect(history.map((item) => item.text)).toEqual(['new', 'old']);
      store.applyRemote(ops);
      expect(await store.listNoteHistory(node.id)).toEqual(history);
      expect((await store.listNotes())[0]?.note.text).toBe('new');
      await store.restoreNoteBody(node.id, history[1]!.opId);
      source.applyRemote(store.opsSince({}));
      expect((await source.listNotes())[0]?.note.text).toBe('old');
      expect(await source.listNoteHistory(node.id)).toEqual(await store.listNoteHistory(node.id));
    } finally {
      source.close();
    }
  });

  it('persists typed properties, independent space views and inherited template structure', async () => {
    await setup();
    const space = await store.createSpace({ name: 'Database' });
    const other = await store.createSpace({ name: 'Other' });
    const { node } = await store.createNote({ spaceId: space.id });
    await store.attachNodeToSpace(node.id, other.id);
    const field = await store.createFieldDefinition({
      spaceId: space.id,
      key: 'rank',
      label: 'Rank',
      dataType: 'number',
    });
    const status = await store.createFieldDefinition({
      spaceId: other.id,
      key: 'status',
      label: 'Status',
      dataType: 'select',
      options: [{ id: 'done', label: 'Done' }],
    });
    await expect(store.setFieldValue(node.id, field.id, 'wrong')).rejects.toThrow();
    await expect(store.setFieldValue(node.id, status.id, 'missing')).rejects.toThrow();
    await store.setFieldValue(node.id, field.id, 0);
    await store.setFieldValue(node.id, status.id, 'done');
    await store.updateSpaceView(space.id, {
      mode: 'gallery',
      sorts: [{ field: field.id, direction: 'desc' }],
      filters: [{ field: field.id, operator: 'isSet' }],
    });
    expect((await store.getSpace(other.id))?.view.mode).toBe('list');
    const template = await store.createSpaceTemplate(space.id, 'Review');
    await store.setDefaultSpaceTemplate(space.id, template.id);
    const child = await store.createSpace({ name: 'Child', parentId: space.id });
    const childField = (await store.listFieldDefinitions()).find(
      (item) => item.spaceId === child.id,
    );
    expect(childField?.id).not.toBe(field.id);
    expect(child.view.sorts[0]?.field).toBe(childField?.id);
    expect(child.view.filters[0]?.field).toBe(childField?.id);
    expect(child.view.mode).toBe('gallery');
    expect(await store.listFieldValues()).toHaveLength(2);
    await store.detachNodeFromSpace(node.id, space.id);
    await expect(store.setFieldValue(node.id, field.id, 6)).rejects.toThrow();
    await store.attachNodeToSpace(node.id, space.id);
    expect((await store.listFieldValues()).find((item) => item.fieldId === field.id)?.value).toBe(
      0,
    );
    await store.clearFieldValue(node.id, field.id);
    expect((await store.listFieldValues()).map((item) => item.value)).toEqual(['done']);
    await store.setFieldValue(node.id, field.id, 8);
    expect(await store.listFieldValues()).toHaveLength(2);
    await store.deleteFieldDefinition(field.id);
    expect((await store.listFieldValues()).map((item) => item.value)).toEqual(['done']);
    await store.setDefaultSpaceTemplate(space.id, null);
    expect((await store.createSpace({ name: 'Blank', parentId: space.id })).view.mode).toBe('list');
  });

  it('converges concurrent canonical values, tombstones and explicit restores under replay', async () => {
    await setup();
    const peer = SqlStore.open(await open(), { deviceId: 'device-b' });
    try {
      const space = await store.createSpace({ name: 'Properties' });
      const { node } = await store.createNote({ spaceId: space.id });
      const field = await store.createFieldDefinition({
        spaceId: space.id,
        key: 'flag',
        label: 'Flag',
        dataType: 'checkbox',
      });
      peer.applyRemote([...store.opsSince({})].reverse());
      await store.setFieldValue(node.id, field.id, true);
      await peer.setFieldValue(node.id, field.id, false);
      const a = store.opsSince({});
      const b = peer.opsSince({});
      store.applyRemote([...b].reverse());
      peer.applyRemote([...a].reverse());
      store.applyRemote(b);
      expect(await store.listFieldValues()).toEqual(await peer.listFieldValues());
      expect(await store.listFieldValues()).toHaveLength(1);
      await store.clearFieldValue(node.id, field.id);
      await peer.setFieldValue(node.id, field.id, true);
      store.applyRemote(peer.opsSince({}));
      peer.applyRemote([...store.opsSince({})].reverse());
      expect(await store.listFieldValues()).toEqual([]);
      expect(await peer.listFieldValues()).toEqual([]);
      await peer.setFieldValue(node.id, field.id, false);
      store.applyRemote([...peer.opsSince({})].reverse());
      expect(await store.listFieldValues()).toEqual(await peer.listFieldValues());
      expect((await store.listFieldValues())[0]?.value).toBe(false);
    } finally {
      peer.close();
    }
  });
  it('creates, lists and deletes attachment metadata without touching bytes', async () => {
    await setup();
    const { node } = await store.createNote({ title: 'with attachments' });
    const hash = 'a'.repeat(64);

    const attachment = await store.createAttachment({
      nodeId: node.id,
      fileName: 'photo.png',
      mimeType: 'image/png',
      byteSize: 2048,
      sha256: hash,
      blobKey: hash,
    });

    const listed = await store.listAttachments(node.id);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: attachment.id, fileName: 'photo.png', nodeId: node.id });

    // A second note has no attachment rows — the query is scoped by node.
    const other = await store.createNote({ title: 'empty' });
    expect(await store.listAttachments(other.node.id)).toHaveLength(0);

    await store.deleteAttachment(attachment.id);
    expect(await store.listAttachments(node.id)).toHaveLength(0);
  });

  it('keeps attachment metadata syncable as an op', async () => {
    await setup();
    const { node } = await store.createNote({ title: 'n' });
    const hash = 'b'.repeat(64);
    const attachment = await store.createAttachment({
      nodeId: node.id,
      fileName: 'doc.pdf',
      mimeType: 'application/pdf',
      byteSize: 10,
      sha256: hash,
      blobKey: hash,
    });
    // The row travels as an op, so another device can learn about the bytes
    // before it has them — the UI must tolerate that (see AppPlatform.attachments).
    const ops = store.opsSince({});
    expect(ops.some((op) => op.entity === 'attachment' && op.entityId === attachment.id)).toBe(
      true,
    );
  });

  it('cascades deletion to note bodies and memberships', async () => {
    await setup();
    const space = await store.createSpace({ name: 'A' });
    const { node } = await store.createNote({ title: 'doomed', text: 'x', spaceId: space.id });
    await store.deleteNode(node.id);

    expect(await store.getNode(node.id)).toBeNull();
    expect(await store.listNodesInSpace(space.id)).toHaveLength(0);
    expect(await store.listNotes()).toHaveLength(0);
  });

  it('deletes a space with its descendants', async () => {
    await setup();
    const root = await store.createSpace({ name: 'root' });
    const child = await store.createSpace({ name: 'child', parentId: root.id });
    await store.createNote({ title: 'inside', spaceId: child.id });

    await store.deleteSpace(root.id);
    expect(await store.listSpaces()).toHaveLength(0);
  });

  it('moves a space to a new parent', async () => {
    await setup();
    const a = await store.createSpace({ name: 'a' });
    const b = await store.createSpace({ name: 'b' });
    const child = await store.createSpace({ name: 'child', parentId: a.id });

    await store.moveSpace(child.id, b.id);
    const moved = await store.getSpace(child.id);
    expect(moved?.parentId).toBe(b.id);

    await store.moveSpace(child.id, null);
    expect((await store.getSpace(child.id))?.parentId).toBeNull();
  });

  it('rejects moving a space into itself or its descendant', async () => {
    await setup();
    const root = await store.createSpace({ name: 'root' });
    const child = await store.createSpace({ name: 'child', parentId: root.id });
    const grandchild = await store.createSpace({ name: 'grandchild', parentId: child.id });

    await expect(store.moveSpace(root.id, root.id)).rejects.toThrow('own parent');
    await expect(store.moveSpace(root.id, child.id)).rejects.toThrow('descendant');
    await expect(store.moveSpace(root.id, grandchild.id)).rejects.toThrow('descendant');

    // The tree is unchanged after the rejected moves.
    expect((await store.getSpace(root.id))?.parentId).toBeNull();
    expect((await store.getSpace(child.id))?.parentId).toBe(root.id);
  });

  it('starts with AI disabled and persists settings changes', async () => {
    await setup();
    const initial = await store.getSettings();
    expect(initial.aiEnabled).toBe(false);
    expect(initial.aiPolicy.autoApplySuggestions).toBe(false);

    const updated = await store.updateSettings({ aiEnabled: true, aiMode: 'local' });
    expect(updated.aiEnabled).toBe(true);

    const reloaded = await store.getSettings();
    expect(reloaded.aiEnabled).toBe(true);
    expect(reloaded.aiMode).toBe('local');
  });

  it('records one op per written field', async () => {
    await setup();
    const space = await store.createSpace({ name: 'Ops' });
    const clock = store.vectorClock();
    expect(clock['device-a']).toBeGreaterThan(5);

    await store.renameSpace(space.id, 'Renamed');
    expect(store.vectorClock()['device-a']).toBe((clock['device-a'] ?? 0) + 2);
    expect((await store.getSpace(space.id))?.name).toBe('Renamed');
  });

  it('hides a row that does not satisfy its schema yet', async () => {
    driver = await open();
    store = SqlStore.open(driver, { deviceId: 'device-a' });
    // An op that arrives before the ops that create the entity.
    const factory = new OpFactory({
      deviceId: 'remote',
      clock: new HlcClock({ deviceId: 'remote', now: () => 5000 }),
    });
    const [op] = factory.create('node', '01930000-0000-7000-8000-0000000000ff', {
      title: 'orphan',
    });
    store.applyRemote([op!]);

    expect(await store.listNodesInSpace('01930000-0000-7000-8000-0000000000aa')).toEqual([]);
    expect(await store.getNode('01930000-0000-7000-8000-0000000000ff')).toBeNull();
    expect(store.invalidRowCount).toBeGreaterThan(0);
  });

  it('keeps the row once the creating ops arrive', async () => {
    driver = await open();
    store = SqlStore.open(driver, { deviceId: 'device-a' });
    const id = '01930000-0000-7000-8000-0000000000fe';
    const spec = tableSpec('node')!;
    const early = new OpFactory({
      deviceId: 'remote-early',
      clock: new HlcClock({ deviceId: 'remote-early', now: () => 5000 }),
    }).create('node', id, { title: 'arrives early' });
    const create = new OpFactory({
      deviceId: 'remote-create',
      clock: new HlcClock({ deviceId: 'remote-create', now: () => 4000 }),
    }).create('node', id, {
      type: 'note',
      title: 'created',
      summary: '',
      icon: null,
      color: null,
      origin: 'library',
      originRef: null,
      archivedAt: null,
      createdAt: 4000,
      updatedAt: 4000,
      deletedAt: null,
    });

    store.applyRemote(early);
    expect(await store.getNode(id)).toBeNull();
    store.applyRemote(create);

    expect((await store.getNode(id))?.title).toBe('arrives early');
    expect(applyOp(driver, spec, create[0]!)).toBe(false);
  });

  /**
   * Regression: business uniqueness used to be a database constraint, so two
   * devices that independently created the same association made the merge throw
   * a UNIQUE error and the whole batch was lost. Found by the browser test where
   * both profiles seeded the same demo feed.
   */
  it('merges associations that both devices created independently', async () => {
    const hub = new SyncHub();
    const phoneDriver = await open();
    const phone = SqlStore.open(phoneDriver, { deviceId: 'phone' });

    await setup('laptop');
    const first = await store.createSpace({ name: 'A' });
    const second = await store.createSpace({ name: 'B' });
    const { node } = await store.createNote({ title: 'shared', spaceId: first.id });
    await store.addSource({ url: 'https://example.com/feed.xml', kind: 'rss' });

    for (let round = 0; round < 2; round += 1) {
      await store.syncWith(createHubTransport(hub));
      await phone.syncWith(createHubTransport(hub));
    }

    // Both sides do the same thing while offline: attach the note to B and add
    // the same feed. Different ids, same business key.
    await store.attachNodeToSpace(node.id, second.id);
    await phone.attachNodeToSpace(node.id, second.id);
    await phone.addSource({ url: 'https://example.com/feed.xml', kind: 'rss' });

    for (let round = 0; round < 2; round += 1) {
      await phone.syncWith(createHubTransport(hub));
      await store.syncWith(createHubTransport(hub));
    }

    expect(await store.listNodesInSpace(second.id)).toHaveLength(1);
    expect(await phone.listNodesInSpace(second.id)).toHaveLength(1);
    await store.detachNodeFromSpace(node.id, second.id);
    expect(await store.listNodesInSpace(second.id)).toHaveLength(0);
    expect(await store.listNodesInSpace(first.id)).toHaveLength(1);
    for (let round = 0; round < 2; round += 1) {
      await store.syncWith(createHubTransport(hub));
      await phone.syncWith(createHubTransport(hub));
    }
    expect(await phone.listNodesInSpace(second.id)).toHaveLength(0);
    expect(await phone.listNodesInSpace(first.id)).toHaveLength(1);
    // Duplicate rows are tolerated on disk but never shown twice.
    expect(await store.listSources()).toHaveLength(1);
    expect(await phone.listSources()).toHaveLength(1);

    phone.close();
  });

  it('syncs two stores through the hub', async () => {
    const hub = new SyncHub();
    const phoneDriver = await open();
    const phone = SqlStore.open(phoneDriver, { deviceId: 'phone' });

    await setup('laptop');
    const space = await store.createSpace({ name: 'Shared' });
    const { node } = await store.createNote({
      title: 'from laptop',
      text: 'hi',
      spaceId: space.id,
    });

    await store.syncWith(createHubTransport(hub));
    await phone.syncWith(createHubTransport(hub));
    await store.syncWith(createHubTransport(hub));

    const phoneNodes = await phone.listNodesInSpace(space.id);
    expect(phoneNodes).toHaveLength(1);
    expect(phoneNodes[0]?.node.title).toBe('from laptop');
    expect(phoneNodes[0]?.node.id).toBe(node.id);

    // Concurrent edits on different fields merge.
    await phone.updateNote(node.id, { title: 'renamed on phone' });
    await store.updateNote(node.id, { text: 'edited on laptop' });
    await phone.syncWith(createHubTransport(hub));
    await store.syncWith(createHubTransport(hub));
    await phone.syncWith(createHubTransport(hub));

    const onPhone = (await phone.listNotes())[0]!;
    const onLaptop = (await store.listNotes())[0]!;
    expect(onPhone.node.title).toBe('renamed on phone');
    expect(onPhone.note.text).toBe('edited on laptop');
    expect(onLaptop.node.title).toBe(onPhone.node.title);
    expect(onLaptop.note.text).toBe(onPhone.note.text);

    phone.close();
  });

  it('propagates deletions and does not resurrect them', async () => {
    const hub = new SyncHub();
    const phoneDriver = await open();
    const phone = SqlStore.open(phoneDriver, { deviceId: 'phone' });

    await setup('laptop');
    const space = await store.createSpace({ name: 'Shared' });
    const { node } = await store.createNote({ title: 'temp', spaceId: space.id });
    await store.syncWith(createHubTransport(hub));
    await phone.syncWith(createHubTransport(hub));
    expect(await phone.getNode(node.id)).not.toBeNull();

    await store.deleteNode(node.id);
    await store.syncWith(createHubTransport(hub));
    await phone.syncWith(createHubTransport(hub));

    expect(await phone.getNode(node.id)).toBeNull();
    expect(await phone.listNotes()).toHaveLength(0);
    phone.close();
  });

  it('sends nothing when both sides are already in sync', async () => {
    const hub = new SyncHub();
    const phoneDriver = await open();
    const phone = SqlStore.open(phoneDriver, { deviceId: 'phone' });

    await setup('laptop');
    await store.createSpace({ name: 'A' });
    await store.syncWith(createHubTransport(hub));
    await phone.syncWith(createHubTransport(hub));

    const report = await store.syncWith(createHubTransport(hub));
    expect(report.pushed).toBe(0);
    expect(report.applied).toBe(0);
    phone.close();
  });

  it('stores sources and turns a feed item into an article reference', async () => {
    await setup();
    const space = await store.createSpace({ name: 'Reading' });
    const source = await store.addSource({
      url: 'https://example.com/feed.xml',
      kind: 'rss',
      title: 'Example',
    });
    await store.ingestFeedItems(
      source.id,
      { title: 'Example', url: 'https://example.com/feed.xml' },
      [
        {
          externalId: 'post-1',
          title: 'A post',
          link: 'https://example.com/post-1',
          summary: 'Interesting',
          publishedAt: 1000,
        },
      ],
    );

    const items = await store.listFeedItems();
    expect(items).toHaveLength(1);

    const entry = await store.saveArticleToLibrary(source.id, 'post-1', space.id);
    // It is an `article` reference node, not a copied note (ADR-0027).
    expect(entry.node.type).toBe('article');
    expect(entry.node.origin).toBe('world');
    expect(entry.node.originRef).toBe(`${source.id}:post-1`);
    expect(entry.membership?.spaceId).toBe(space.id);

    const saved = await store.listFeedItems();
    expect(saved[0]?.state?.savedNodeId).toBe(entry.node.id);
    // `saved` (World favourite) is independent of saving-to-Library.
    expect(saved[0]?.state?.saved).toBe(false);
    expect(await store.listNodesInSpace(space.id)).toHaveLength(1);
  });

  it('keeps the article reference when the world cache is cleared', async () => {
    await setup();
    const space = await store.createSpace({ name: 'Reading' });
    const source = await store.addSource({ url: 'https://example.com/feed.xml', kind: 'rss' });
    await store.ingestFeedItems(source.id, { title: 'Example', url: source.url }, [
      { externalId: 'post-1', title: 'A post', link: 'https://example.com/post-1' },
    ]);
    const entry = await store.saveArticleToLibrary(source.id, 'post-1', space.id);

    // Removing the source drops the local body cache (no tombstone), but the
    // article reference node — a synced entity — must survive (ADR-0027).
    await store.removeSource(source.id);
    expect(await store.listFeedItems()).toHaveLength(0);
    const node = await store.getNode(entry.node.id);
    expect(node).not.toBeNull();
    expect(node?.type).toBe('article');
    expect(node?.originRef).toBe(`${source.id}:post-1`);
    expect(await store.listNodesInSpace(space.id)).toHaveLength(1);
  });

  it('does not duplicate an article reference when saved again', async () => {
    await setup();
    const a = await store.createSpace({ name: 'a' });
    const b = await store.createSpace({ name: 'b' });
    const source = await store.addSource({ url: 'https://example.com/feed.xml', kind: 'rss' });
    await store.ingestFeedItems(source.id, { title: 'Example', url: source.url }, [
      { externalId: 'post-1', title: 'A post' },
    ]);

    const first = await store.saveArticleToLibrary(source.id, 'post-1', a.id);
    // Saving again (e.g. from another space) reuses the same node, only adding
    // a Membership — no duplicate reference.
    const second = await store.saveArticleToLibrary(source.id, 'post-1', b.id);
    expect(second.node.id).toBe(first.node.id);

    expect(await store.listNodesInSpace(a.id)).toHaveLength(1);
    expect(await store.listNodesInSpace(b.id)).toHaveLength(1);
    // The same node lives in both spaces.
    expect((await store.listNodesInSpace(a.id))[0]?.node.id).toBe(first.node.id);
    expect((await store.listNodesInSpace(b.id))[0]?.node.id).toBe(first.node.id);
  });

  it('does not duplicate a source with the same url', async () => {
    await setup();
    const first = await store.addSource({ url: 'https://example.com/feed.xml', kind: 'rss' });
    const second = await store.addSource({ url: 'https://example.com/feed.xml', kind: 'rss' });
    expect(second.id).toBe(first.id);
    expect(await store.listSources()).toHaveLength(1);
  });

  it('reports stats', async () => {
    await setup();
    const space = await store.createSpace({ name: 'S' });
    await store.createNote({ title: 'n', spaceId: space.id });
    const stats = await store.stats();
    expect(stats.spaces).toBe(1);
    expect(stats.nodes).toBe(1);
    expect(stats.notes).toBe(1);
    expect(stats.ops).toBeGreaterThan(0);
  });
});

const locate = (file: string) => require.resolve(`sql.js/dist/${file}`);

describe('sql.js persistence', () => {
  it('survives an export/import cycle', async () => {
    const driver = await createSqlJsDriver({ locateFile: locate });
    const store = SqlStore.open(driver, { deviceId: 'device-a' });
    const space = await store.createSpace({ name: 'Persisted' });
    await store.createNote({ title: 'note', text: 'body', spaceId: space.id });
    const source = await store.addSource({ url: 'https://example.com/audio.xml' });
    await store.ingestFeedItems(source.id, { title: 'Podcast', url: source.url }, [
      {
        externalId: 'episode',
        title: 'Episode',
        mediaUrl: 'https://example.com/episode.mp3',
        mediaType: 'audio/mpeg',
      },
    ]);
    const bytes = store.export();
    expect(bytes).toBeTruthy();
    store.close();

    const reopened = await createSqlJsDriver({ data: bytes!, locateFile: locate });
    const restored = SqlStore.open(reopened, { deviceId: 'device-a' });
    expect((await restored.listSpaces())[0]?.name).toBe('Persisted');
    expect((await restored.listNotes())[0]?.note.text).toBe('body');
    expect((await restored.listFeedItems())[0]?.item).toMatchObject({
      mediaUrl: 'https://example.com/episode.mp3',
      mediaType: 'audio/mpeg',
    });
    restored.close();
  });

  it('continues the op sequence and HLC across restarts', async () => {
    const driver = await createSqlJsDriver({ locateFile: locate });
    const store = SqlStore.open(driver, { deviceId: 'device-a' });
    await store.createSpace({ name: 'A' });
    const before = store.vectorClock()['device-a'] ?? 0;
    const bytes = store.export()!;
    store.close();

    const reopened = await createSqlJsDriver({ data: bytes, locateFile: locate });
    const restored = SqlStore.open(reopened, { deviceId: 'device-a' });
    await restored.createSpace({ name: 'B' });

    const after = restored.vectorClock()['device-a'] ?? 0;
    expect(after).toBeGreaterThan(before);
    expect((await restored.listSpaces()).map((space) => space.name)).toEqual(['A', 'B']);
    restored.close();
  });
});
