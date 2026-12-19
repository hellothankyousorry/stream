// Run with node scripts/bench/browser.mjs [absolute path to production dist].
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';
import { preview } from 'vite';
import { performance } from 'node:perf_hooks';
import { report, root, summarize } from './common.mjs';

const { result, save } = await report('browser');
const dist = resolve(process.argv[2] ?? join(root, 'build', 'wp8-h-build', 'dist'));
result.dist = {
  path: dist,
  indexModified: (await stat(join(dist, 'index.html'))).mtime.toISOString(),
};
const server = await preview({
  root: join(root, 'apps/web'),
  build: { outDir: dist },
  preview: { host: '127.0.0.1', port: 0 },
});
const url = `http://127.0.0.1:${server.httpServer.address().port}`;
let browser;
const obs = result.observations;
try {
  browser = await chromium.launch();
  result.chromium = browser.version();
  const cold = [];
  const warm = [];
  obs.requests = [];
  for (let i = 0; i < 5; i++) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    try {
      for (const phase of ['cold', 'warm']) {
        const resources = new Set();
        const external = new Set();
        const capture = (request) => {
          const requested = new URL(request.url());
          if (requested.origin === url) resources.add(requested.pathname);
          else external.add(`${requested.origin}${requested.pathname}`);
        };
        page.on('request', capture);
        const start = performance.now();
        if (phase === 'cold') await page.goto(`${url}/#/notes`, { waitUntil: 'commit' });
        else await page.reload({ waitUntil: 'commit' });
        await page
          .locator('.ProseMirror[contenteditable="true"]')
          .first()
          .waitFor({ timeout: 60000 });
        (phase === 'cold' ? cold : warm).push(performance.now() - start);
        page.off('request', capture);
        const files = [];
        for (const pathname of resources) {
          const file = await readFile(
            join(dist, pathname === '/' ? 'index.html' : decodeURIComponent(pathname)),
          );
          files.push({ pathname, bytes: file.length, gzipBytes: gzipSync(file).length });
        }
        obs.requests.push({
          i,
          phase,
          files,
          external: [...external],
          gzipBytes: files.reduce((sum, file) => sum + file.gzipBytes, 0),
        });
      }
    } finally {
      await context.close();
    }
  }
  obs.startup = { cold: summarize(cold), warm: summarize(warm) };
  await save();

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(() => {
    window.benchSnapshotCommits = [];
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.name === 'snapshots') {
        this.transaction.addEventListener(
          'complete',
          () => window.benchSnapshotCommits.push(performance.now()),
          { once: true },
        );
      }
      return request;
    };
    document.addEventListener(
      'beforeinput',
      (event) => {
        if (event.target.closest?.('.ProseMirror')) window.benchInputAt = performance.now();
      },
      true,
    );
    document.addEventListener(
      'input',
      (event) => {
        if (event.target.closest?.('.ProseMirror')) {
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              window.benchInputFrame = performance.now() - window.benchInputAt;
            }),
          );
        }
      },
      true,
    );
  });
  const page = await context.newPage();
  await page.goto(`${url}/#/notes`);
  const editor = page.locator('.ProseMirror').first();
  await editor.waitFor();
  await page
    .getByRole('button', { name: /新建笔记|New note/ })
    .first()
    .click();
  await editor.click();
  // Real editor paste path, not a React or ProseMirror state injection.
  const paragraph = '本地优先笔记 Mixed English words and 中文公式检索。';
  const body = Array.from({ length: 300 }, (_, i) => `${i} ${paragraph}`).join('\n\n');
  await editor.evaluate((element, content) => {
    const transfer = new DataTransfer();
    transfer.setData('text/plain', content);
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  }, body);
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('$E = mc^2$ ');
  await page.locator('.tiptap-mathematics-render').first().waitFor();
  assert.ok((await editor.innerText()).length >= 10000);
  await page.waitForTimeout(1200);
  const feedback = [];
  const persistence = [];
  for (let i = -3; i < 20; i++) {
    const count = await page.evaluate(() => window.benchSnapshotCommits.length);
    await page.evaluate(() => {
      window.benchInputFrame = null;
    });
    await page.keyboard.press('End');
    await page.keyboard.insertText('x');
    await page.waitForFunction(() => window.benchInputFrame !== null);
    await page.waitForFunction((before) => window.benchSnapshotCommits.length > before, count);
    const sample = await page.evaluate(() => ({
      frame: window.benchInputFrame,
      persisted: window.benchSnapshotCommits.at(-1) - window.benchInputAt,
    }));
    if (i >= 0) {
      feedback.push(sample.frame);
      persistence.push(sample.persisted);
    }
  }
  obs.writing = {
    chars: body.length,
    formulaCount: await page.locator('.tiptap-mathematics-render').count(),
    inputToTwoFrames: summarize(feedback),
    inputToIdbCommit: summarize(persistence),
    warmup: 3,
  };
  await page.reload();
  await editor.waitFor();
  assert.ok((await editor.innerText()).includes('x'.repeat(23)));
  await save();

  const notesHash = new URL(page.url()).hash;
  const cdp = await context.newCDPSession(page);
  const counters = async (gc) => {
    if (gc) await cdp.send('HeapProfiler.collectGarbage');
    return {
      ...(await cdp.send('Memory.getDOMCounters')),
      ...(await cdp.send('Runtime.getHeapUsage')),
    };
  };
  obs.retention = { before: await counters(true), checkpoints: [] };
  await save();
  for (let i = 1; i <= 50; i++) {
    await page.evaluate(() => {
      location.hash = '#/library';
    });
    await editor.waitFor({ state: 'detached' });
    await page.evaluate((hash) => {
      location.hash = hash;
    }, notesHash);
    await editor.waitFor({ timeout: 60000 });
    if (i % 10 === 0) {
      obs.retention.checkpoints.push({ cycles: i, ...(await counters(false)) });
      await save();
    }
  }
  obs.retention.after = await counters(false);
  await page.waitForTimeout(15000);
  obs.retention.idle = await counters(false);
  obs.retention.afterGc = await counters(true);
  await context.close();
  await save();
} finally {
  await browser?.close();
  await new Promise((resolveClose) => server.httpServer.close(resolveClose));
}
