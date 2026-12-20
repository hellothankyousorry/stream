import { expect, test, type Page } from '@playwright/test';

// Each test gets its own BrowserContext from Playwright. The two pages share
// its real IndexedDB, vault and origin, but each has a separate JS runtime.
const notesRoute = '/#/notes';
const syncRoute = '/#/settings/sync';
const editor = (page: Page) => page.locator('.ProseMirror').first();
const noteTitle = (page: Page, title: string) =>
  page.locator('.notes__title').filter({ hasText: title });

async function snapshotDigest(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('stream');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB operation failed'));
    });
    try {
      const bytes = await new Promise<Uint8Array>((resolve, reject) => {
        const request = db
          .transaction('snapshots', 'readonly')
          .objectStore('snapshots')
          .get('main');
        request.onsuccess = () => {
          if (request.result instanceof Uint8Array) resolve(request.result);
          else reject(new Error('Expected a persisted SQLite snapshot'));
        };
        request.onerror = () => reject(request.error ?? new Error('IndexedDB operation failed'));
      });
      const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
      return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join(
        '',
      );
    } finally {
      db.close();
    }
  });
}

async function ready(page: Page): Promise<void> {
  await page.goto(notesRoute);
  await expect(page.getByRole('button', { name: /新建笔记|New note/ }).first()).toBeVisible();
}

async function writeNote(page: Page, title: string, body: string): Promise<void> {
  const before = await snapshotDigest(page);
  await page
    .getByRole('button', { name: /新建笔记|New note/ })
    .first()
    .click();
  await page.locator('.note-title').fill(title);
  await editor(page).click();
  await page.keyboard.type(body);
  await expect(editor(page)).toContainText(body);
  await expect(noteTitle(page, title)).toBeVisible();
  await expect(page.getByRole('status')).toContainText(/已保存到本机|Saved locally/);
  await expect.poll(() => snapshotDigest(page)).not.toBe(before);
}

async function readNote(page: Page, title: string, body: string): Promise<void> {
  const note = noteTitle(page, title);
  await expect(note).toBeVisible();
  await note.click();
  await expect(editor(page)).toContainText(body);
}

async function backup(page: Page, path: string): Promise<void> {
  await page.goto(syncRoute);
  await expect(page.getByTestId('backup-panel')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByTestId('backup-create').click();
  await (await download).saveAs(path);
  await expect(page.getByTestId('backup-notice')).toContainText(/已保存|Saved/);
}

async function restore(page: Page, path: string): Promise<void> {
  await page.goto(syncRoute);
  await page.getByTestId('backup-file').setInputFiles(path);
  await expect(page.getByTestId('backup-confirm')).toBeVisible();
  await Promise.all([page.waitForEvent('load'), page.getByTestId('backup-confirm-apply').click()]);
}

test.describe('single writer regression', () => {
  const waitScreen = (page: Page) => page.getByTestId('database-waiting');

  for (const corrupt of ['WP9 deliberately invalid snapshot', undefined]) {
    test(`an invalid existing snapshot (${typeof corrupt}) is reported and never replaced by seed data`, async ({
      page,
      context,
    }) => {
      await ready(page);
      await page.evaluate(async (value) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('stream');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error ?? new Error('IndexedDB operation failed'));
        });
        try {
          await new Promise<void>((resolve, reject) => {
            const transaction = db.transaction('snapshots', 'readwrite');
            transaction.objectStore('snapshots').put(value, 'main');
            transaction.oncomplete = () => resolve();
            transaction.onabort = () =>
              reject(transaction.error ?? new Error('IndexedDB operation failed'));
          });
        } finally {
          db.close();
        }
      }, corrupt);
      await page.reload();
      await expect(page.getByRole('heading', { name: '无法打开本地数据库' })).toBeVisible();
      const next = await context.newPage();
      await next.goto(notesRoute);
      // Boot failure must release the lock without overwriting the invalid record.
      await expect(next.getByRole('heading', { name: '无法打开本地数据库' })).toBeVisible();
      const stored = await next.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('stream');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error ?? new Error('IndexedDB operation failed'));
        });
        try {
          return await new Promise<unknown>((resolve, reject) => {
            const snapshots = db.transaction('snapshots', 'readonly').objectStore('snapshots');
            const request = snapshots.get('main');
            request.onsuccess = () => {
              const key = snapshots.getKey('main');
              key.onsuccess = () => resolve({ key: key.result, value: request.result as unknown });
              key.onerror = () => reject(key.error ?? new Error('IndexedDB operation failed'));
            };
            request.onerror = () =>
              reject(request.error ?? new Error('IndexedDB operation failed'));
          });
        } finally {
          db.close();
        }
      });
      expect(stored).toEqual({ key: 'main', value: corrupt });
    });
  }

  test('a waiting tab opens the latest durable snapshot on ownership transfer', async ({
    page: a,
    context,
  }) => {
    await ready(a);
    const b = await context.newPage();
    await b.goto(notesRoute);
    await expect(waitScreen(b)).toBeVisible();
    await expect(editor(b)).toHaveCount(0);
    await writeNote(a, 'WP9 owner A', 'owner A payload');
    await a.close();
    await expect(editor(b)).toBeVisible();
    await readNote(b, 'WP9 owner A', 'owner A payload');
    await writeNote(b, 'WP9 owner B', 'owner B payload');
    await b.close();

    const c = await context.newPage();
    await ready(c);
    await readNote(c, 'WP9 owner A', 'owner A payload');
    await readNote(c, 'WP9 owner B', 'owner B payload');
  });

  test('the next owner cannot reopen the old snapshot after restore', async ({
    page: a,
    context,
  }, info) => {
    await ready(a);
    await writeNote(a, 'WP9 saved note', 'saved payload');
    const file = info.outputPath('backup.sqlite');
    await backup(a, file);
    await ready(a);
    await writeNote(a, 'WP9 later note', 'removed payload');
    const b = await context.newPage();
    await b.goto(notesRoute);
    await expect(waitScreen(b)).toBeVisible();
    await expect(editor(b)).toHaveCount(0);

    const beforeCancel = await snapshotDigest(a);
    await a.goto(syncRoute);
    await a.getByTestId('backup-file').setInputFiles(file);
    await a
      .getByTestId('backup-confirm')
      .getByRole('button', { name: /取消|Cancel/ })
      .click();
    await expect(a.getByTestId('backup-confirm')).toHaveCount(0);
    expect(await snapshotDigest(a)).toBe(beforeCancel);

    await restore(a, file);
    // Reload releases the old document's lock. B was already queued and should
    // acquire it before A's fresh document; assert the durable restore in B.
    await expect(editor(b)).toBeVisible();
    await readNote(b, 'WP9 saved note', 'saved payload');
    await expect(noteTitle(b, 'WP9 later note')).toHaveCount(0);
    await expect(waitScreen(a)).toBeVisible();
    await writeNote(b, 'WP9 successor', 'after restore payload');
    await b.close();
    await ready(a);
    await readNote(a, 'WP9 successor', 'after restore payload');
    await expect(noteTitle(a, 'WP9 later note')).toHaveCount(0);
  });
});
