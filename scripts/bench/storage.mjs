// Run with node --import tsx scripts/bench/storage.mjs.
import assert from 'node:assert/strict';
import { SqlStore } from '@stream/db';
import { createSqlJsDriver } from '@stream/db/driver/sqljs';
import { createNodeSqliteDriver } from '@stream/db/driver/node-sqlite';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fixture, measure, report } from './common.mjs';

const { directory, result, save } = await report('storage');
const scales = [1000, 10000, 100000];
for (const kind of ['node-sqlite', 'sqljs']) {
  const driver =
    kind === 'sqljs'
      ? await createSqlJsDriver()
      : createNodeSqliteDriver(join(directory, 'synthetic.sqlite'));
  const store = SqlStore.open(driver, { deviceId: `bench-${kind}` });
  const observations = (result.observations[kind] = {});
  try {
    // A real operation-log baseline at 1,000 notes; larger fixtures extend the
    // materialized tables only, following the migration test's fixture shape.
    let last;
    const start = performance.now();
    for (let i = 0; i < scales[0]; i++) last = await store.createNote(fixture(i));
    observations.create1000Ms = performance.now() - start;
    for (const count of scales) {
      if (count > scales[0]) {
        const first = count === scales[1] ? scales[0] : scales[1];
        driver.transaction(() => {
          for (let i = first; i < count; i++) {
            const { title, text } = fixture(i);
            const id = `fixture-${i}`;
            driver.run(
              "INSERT INTO nodes (id, type, title, origin, created_at, updated_at) VALUES (?, 'note', ?, 'library', 1, 1)",
              [id, title],
            );
            driver.run(
              "INSERT INTO notes (node_id, format, text, word_count, created_at, updated_at) VALUES (?, 'markdown', ?, 50, 1, 1)",
              [id, text],
            );
          }
        });
        assert.equal(await store.rebuildSearchIndex(), count);
      }
      const rows = (observations[count] = {});
      for (const [query, expected] of [
        ['全文检索', 30],
        [fixture(17).title, 1],
        ['不存在的检索词', 0],
      ]) {
        rows[query] = await measure(async () => {
          assert.equal((await store.searchNotes(query)).length, expected);
        });
      }
      rows.update = await measure(async (i) => {
        await store.updateNote(last.node.id, { text: `${fixture(999).text} 更新 ${count} ${i}` });
      });
      rows.snapshotBytes = store.export().byteLength;
      rows.snapshotExport = await measure(() => store.export(), 8, 2);
      await save();
      console.info(kind, count, rows.snapshotBytes);
    }
  } finally {
    store.close();
  }
}
