import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { SqlStore } from '@stream/db';
import { createSqlJsDriver } from '@stream/db/driver/sqljs';
import { contentHash } from '../notes/attachments.js';
import type { AppPlatform } from '../platform/types.js';
import { buildLibraryExport, LIBRARY_EXPORT_FORMAT } from './library-export.js';

const require = createRequire(import.meta.url);
const scratch = (data?: Uint8Array) =>
  createSqlJsDriver({ data, locateFile: (file) => require.resolve(`sql.js/dist/${file}`) });

describe('readable library export', () => {
  it('exports an entire real database with provenance, editable canvases and attachment bytes', async () => {
    const driver = await scratch();
    try {
      const store = SqlStore.open(driver, { deviceId: 'export-test', deviceName: 'test' });
      const first = await store.createNote({ title: '../CON', text: '# 数学\n\n$x^2$' });
      const second = await store.createNote({ title: '../CON', text: 'another note' });
      for (let i = 0; i < 203; i++) {
        await store.createNote({ title: `note ${i}`, text: `正文 ${i}` });
      }
      const spaceA = await store.createSpace({ name: 'A' });
      const spaceB = await store.createSpace({ name: 'B' });
      await store.attachNodeToSpace(first.node.id, spaceA.id);
      await store.attachNodeToSpace(first.node.id, spaceB.id);
      const relation = await store.createRelation({
        fromNodeId: first.node.id,
        toNodeId: second.node.id,
      });
      const document = {
        format: 'excalidraw',
        version: 2,
        elements: [{ id: 'shape', link: `stream://note/${first.node.id}` }],
        appState: {},
      };
      const canvas = await store.createCanvas({ title: 'board', document });
      const bytes = new Uint8Array([0, 1, 2, 255]);
      const hash = await contentHash(bytes);
      const present = await store.createAttachment({
        nodeId: first.node.id,
        fileName: '..\\同名.pdf',
        mimeType: 'application/pdf',
        byteSize: bytes.length,
        sha256: hash,
        blobKey: hash,
      });
      const missing = await store.createAttachment({
        nodeId: second.node.id,
        fileName: '..\\同名.pdf',
        mimeType: 'application/pdf',
        byteSize: bytes.length,
        sha256: hash,
        blobKey: hash,
      });
      await store.updateNote(first.node.id, {
        text: `# 数学\n\n$x^2$\n\n[link](stream://note/${second.node.id})\n[attachment](stream://attachment/${present.id})`,
      });
      const source = await store.addSource({
        url: 'https://example.test/feed',
        title: 'Synthetic feed',
      });
      await store.ingestFeedItems(source.id, { title: source.title, url: source.url }, [
        { externalId: 'test-item', title: 'Article', link: 'https://example.test/article' },
      ]);
      const article = await store.saveArticleToLibrary(source.id, 'test-item');
      // A generated synthetic marker in connector configuration and system meta
      // must never leak via a broad database/table serialization.
      const marker = 'private-' + crypto.randomUUID();
      await store.addConnector({
        type: 'webpage',
        name: 'Synthetic connector',
        config: { marker },
      });
      driver.run('INSERT INTO meta (key, value) VALUES (?, ?)', ['export-test-private', marker]);
      const removed = await store.createNote({ title: 'deleted-note', text: 'deleted body' });
      await store.deleteNode(removed.node.id);
      const platform = {
        database: { scratch },
        attachments: { bytes: async (id: string) => (id === present.id ? bytes : null) },
      } as unknown as Pick<AppPlatform, 'database' | 'attachments'>;
      const result = await buildLibraryExport(store, platform, 1);
      expect(result.counts).toEqual({
        notes: 205,
        canvases: 1,
        attachments: 1,
        missingAttachments: 1,
      });
      const files = unzipSync(result.bytes);
      const manifest = JSON.parse(strFromU8(files['Stream-export/metadata.json']!)) as {
        format: string;
        notes: { nodeId: string; references: unknown[] }[];
        memberships: { nodeId: string; spaceId: string }[];
        relations: unknown[];
        nodes: unknown[];
        sources: unknown[];
        articles: unknown[];
        canvases: { id: string; path: string }[];
        attachments: { id: string; path: string | null }[];
      };
      expect(manifest.format).toBe(LIBRARY_EXPORT_FORMAT);
      expect(manifest.notes).toHaveLength(205);
      expect(
        manifest.notes.find((note: { nodeId: string }) => note.nodeId === first.node.id)
          ?.references,
      ).toEqual([{ id: second.node.id, label: 'link' }]);
      expect(
        manifest.memberships
          .filter((m: { nodeId: string }) => m.nodeId === first.node.id)
          .map((m: { spaceId: string }) => m.spaceId),
      ).toEqual(expect.arrayContaining([spaceA.id, spaceB.id]));
      expect(manifest.relations).toContainEqual(expect.objectContaining({ id: relation.id }));
      expect(manifest.nodes).toContainEqual(
        expect.objectContaining({ id: article.node.id, originRef: `${source.id}:test-item` }),
      );
      expect(manifest.sources).toContainEqual(
        expect.objectContaining({ id: source.id, url: source.url }),
      );
      expect(manifest.articles).toContainEqual(
        expect.objectContaining({ link: 'https://example.test/article' }),
      );
      const canvasFile = manifest.canvases.find(
        (row: { id: string }) => row.id === canvas.canvas.id,
      )!.path;
      expect(JSON.parse(strFromU8(files[canvasFile]!))).toEqual(document);
      const presentFile = manifest.attachments.find((row: { id: string }) => row.id === present.id);
      expect(presentFile?.path).toBeTruthy();
      expect(files[presentFile!.path!]).toEqual(bytes);
      expect(manifest.attachments).toContainEqual(
        expect.objectContaining({ id: missing.id, path: null, status: 'missing' }),
      );
      expect(
        Object.keys(files).filter((name) => name.endsWith('.md') && name.includes('/notes/')),
      ).toHaveLength(205);
      for (const name of Object.keys(files)) {
        expect(name).toMatch(
          /^Stream-export\/(?:notes\/|canvases\/|attachments\/|metadata\.json$|README\.md$)/,
        );
        expect(name.split('/')).not.toContain('..');
        expect(name).not.toContain('\\');
      }
      expect(new Set(Object.keys(files).map((name) => name.toLowerCase())).size).toBe(
        Object.keys(files).length,
      );
      const text = Object.values(files)
        .map((data) => strFromU8(data))
        .join('\n');
      expect(text).not.toContain(marker);
      expect(text).not.toContain('deleted body');
      expect(text).toContain('$x^2$');
      expect(text).toContain('正文 202');
      expect(text).toContain(missing.id);
    } finally {
      driver.close();
    }
  });
});
