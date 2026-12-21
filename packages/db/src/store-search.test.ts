/**
 * Search over note text.
 *
 * The interesting cases are the ones a full-text module would normally own:
 * a two-character Chinese word (the commonest query shape here), a match that
 * only exists after an edit, and a note that disappears. This build has no FTS5
 * in its SQLite (sql.js ships FTS3/FTS4 only), so the index is a derived table
 * and these tests are what keeps it honest.
 */
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeSqliteDriver } from './driver/node-sqlite.js';
import { createSqlJsDriver } from './driver/sqljs.js';
import type { SqlDriver } from './driver/types.js';
import { MIGRATIONS } from './schema.js';
import { SqlStore } from './store.js';

const require = createRequire(import.meta.url);

const FACTORIES = [
  { name: 'node:sqlite', open: async () => createNodeSqliteDriver() },
  {
    name: 'sql.js (wasm)',
    open: () =>
      createSqlJsDriver({ locateFile: (file: string) => require.resolve(`sql.js/dist/${file}`) }),
  },
];

describe.each(FACTORIES)('note search on $name', ({ open }) => {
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

  it('finds a two-character Chinese word inside the body', async () => {
    await setup();
    await store.createNote({ title: '读书笔记', text: '今天学习了深度学习的反向传播。' });
    await store.createNote({ title: '购物清单', text: '牛奶、面包、咖啡。' });

    const hits = await store.searchNotes('学习');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.title).toBe('读书笔记');
    expect(hits[0]?.matchedIn).toBe('body');
    expect(hits[0]?.snippet).toContain('学习');
  });

  it('finds a note by title and says so', async () => {
    await setup();
    await store.createNote({ title: '白板设计', text: '与搜索无关的内容。' });

    const hits = await store.searchNotes('白板');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.matchedIn).toBe('title');
  });

  it('ranks a title match above a passing mention', async () => {
    await setup();
    await store.createNote({ title: '无关标题', text: '这里只有一次白板。' });
    await store.createNote({ title: '白板设计', text: '白板 白板 白板' });

    const hits = await store.searchNotes('白板');
    expect(hits[0]?.title).toBe('白板设计');
    expect(hits[0]?.score).toBeGreaterThan(hits[1]?.score ?? 0);
  });

  it('returns nothing for an empty query instead of everything', async () => {
    await setup();
    await store.createNote({ title: 'A', text: 'content' });
    expect(await store.searchNotes('   ')).toEqual([]);
  });

  it('ignores case for latin text', async () => {
    await setup();
    await store.createNote({ title: 'Stream', text: 'Local-First Notes' });
    expect(await store.searchNotes('local-first')).toHaveLength(1);
    expect(await store.searchNotes('STREAM')).toHaveLength(1);
    expect((await store.searchNotes('local-first'))[0]).toMatchObject({
      title: 'Stream',
      snippet: 'Local-First Notes',
    });
  });

  it('follows an edit: the old text stops matching, the new one starts', async () => {
    await setup();
    const created = await store.createNote({ title: '草稿', text: '第一版内容' });
    expect(await store.searchNotes('第一版')).toHaveLength(1);

    await store.updateNote(created.node.id, { text: '第二版内容' });
    expect(await store.searchNotes('第一版')).toHaveLength(0);
    expect(await store.searchNotes('第二版')).toHaveLength(1);
  });

  it('follows a title edit', async () => {
    await setup();
    const created = await store.createNote({ title: '旧标题', text: '正文' });
    await store.updateNote(created.node.id, { title: '新标题' });
    expect(await store.searchNotes('旧标题')).toHaveLength(0);
    expect(await store.searchNotes('新标题')).toHaveLength(1);
  });

  it('drops a deleted note out of the results', async () => {
    await setup();
    const created = await store.createNote({ title: '临时', text: '会被删掉的内容' });
    expect(await store.searchNotes('会被删掉')).toHaveLength(1);

    await store.deleteNode(created.node.id);
    expect(await store.searchNotes('会被删掉')).toHaveLength(0);
  });

  it('indexes notes that arrive from another device', async () => {
    await setup('device-a');
    const created = await store.createNote({ title: '来自 A', text: '跨设备同步的正文' });

    const remote = await open();
    const other = SqlStore.open(remote, { deviceId: 'device-b', deviceName: 'other' });
    other.applyRemote(store.opsSince({}));
    expect(await other.searchNotes('跨设备同步')).toHaveLength(1);
    expect((await other.searchNotes('跨设备同步'))[0]?.nodeId).toBe(created.node.id);
    other.close();
  });

  it('writes no op for a search or a rebuild', async () => {
    await setup();
    await store.createNote({ title: '统计', text: '正文内容' });
    const before = (await store.stats()).ops;

    await store.searchNotes('正文');
    await store.rebuildSearchIndex();

    expect((await store.stats()).ops).toBe(before);
  });

  it('rebuilds a lost index from the notes that are still there', async () => {
    await setup();
    await store.createNote({ title: '可重建', text: '重建之后仍可搜索' });
    driver.run('DELETE FROM note_search');
    expect(await store.searchNotes('重建之后')).toHaveLength(0);

    const covered = await store.rebuildSearchIndex();
    expect(covered).toBe(1);
    expect(await store.searchNotes('重建之后')).toHaveLength(1);
  });

  it('keeps the snippet short and centred on the match', async () => {
    await setup();
    const filler = '这是一段用于填充的无关文字，'.repeat(20);
    await store.createNote({ title: '长文', text: `${filler}关键词在这里${filler}` });

    const [hit] = await store.searchNotes('关键词');
    expect(hit?.snippet).toContain('关键词');
    expect(hit?.snippet.length).toBeLessThan(90);
    expect(hit?.snippet.startsWith('…')).toBe(true);
    expect(hit?.snippet.endsWith('…')).toBe(true);
  });

  it('upgrades a version-3 database in place and indexes what is already there', async () => {
    driver = await open();
    // Build exactly what the previous release left behind: migrations 1-3, a
    // note written by the old build, no search table.
    for (const migration of MIGRATIONS.filter((entry) => entry.version <= 3)) {
      driver.exec(migration.sql);
    }
    driver.exec('PRAGMA user_version = 3');
    driver.run(
      `INSERT INTO nodes (id, type, title, origin, created_at, updated_at)
       VALUES ('n-old', 'note', '升级前的笔记', 'library', 1, 1)`,
    );
    driver.run(
      `INSERT INTO notes (node_id, format, text, word_count, created_at, updated_at)
       VALUES ('n-old', 'markdown', '这条内容写在升级之前', 3, 1, 1)`,
    );

    store = SqlStore.open(driver, { deviceId: 'device-a', deviceName: 'test' });

    const version = driver.get<{ user_version?: number }>('PRAGMA user_version');
    expect(Number(version?.user_version)).toBe(MIGRATIONS.at(-1)?.version);

    const hits = await store.searchNotes('升级之前');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.nodeId).toBe('n-old');
  });

  it('answers a broad query without falling off a cliff', async () => {
    await setup();
    for (let index = 0; index < 400; index += 1) {
      await store.createNote({
        title: `笔记 ${index}`,
        text: `第 ${index} 条：本地优先存储、增量同步、冲突合并与全文检索的设计取舍。`,
      });
    }
    const started = Date.now();
    const hits = await store.searchNotes('全文检索', { limit: 200 });
    const elapsed = Date.now() - started;
    // The default cap is 30; asking for more has to actually return more.
    expect(hits).toHaveLength(200);
    // A ceiling, not a benchmark: this suite runs in parallel, so a tight
    // wall-clock number would flake on a loaded machine. It only has to catch
    // a pathological change (per-hit table scan, accidental O(n^2)). The real
    // measurement lives in docs: 37 ms for 100k notes / 41.7 MB.
    expect(elapsed).toBeLessThan(2000);
  });

  it('respects the limit', async () => {
    await setup();
    for (let index = 0; index < 5; index += 1) {
      await store.createNote({ title: `重复 ${index}`, text: '共同关键词' });
    }
    expect(await store.searchNotes('共同关键词', { limit: 2 })).toHaveLength(2);
  });
});
