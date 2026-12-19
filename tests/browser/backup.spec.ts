import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Backup and restore through the real UI.
 *
 * What this proves: the button produces a file, the file can be fed back in, the
 * data comes back, a wrong file is refused without damage, and a restore that
 * leaves an unopenable database is undone on the next boot. What it does not
 * prove: the desktop save dialog (covered by the platform contract and the
 * desktop suite) or anything about the network.
 */

const workdir = mkdtempSync(join(tmpdir(), 'stream-backup-'));

async function openSync(page: Page): Promise<void> {
  // The backup panel lives in Settings › 数据与同步 now.
  await page.goto('/#/settings/sync');
  await expect(page.getByTestId('backup-panel')).toBeVisible();
}

async function newNoteWith(page: Page, text: string): Promise<void> {
  await page.goto('/#/notes');
  await expect(page.locator('.ProseMirror').first()).toBeVisible();
  await page
    .getByRole('button', { name: /新建笔记|New note/ })
    .first()
    .click();
  const editor = page.locator('.ProseMirror').first();
  await editor.click();
  await page.keyboard.type(text);
  // Autosave is debounced; the backup must see the text, not the previous state.
  await page.waitForTimeout(1200);
}

async function makeBackup(page: Page): Promise<string> {
  await openSync(page);
  const download = page.waitForEvent('download');
  await page.getByTestId('backup-create').click();
  const file = join(workdir, `backup-${Date.now()}.sqlite`);
  await (await download).saveAs(file);
  await expect(page.getByTestId('backup-notice')).toContainText(/已保存|Saved/);
  return file;
}

test.describe('Local backup', () => {
  test('produces a file the user can find again', async ({ page }) => {
    await openSync(page);
    const download = page.waitForEvent('download');
    await page.getByTestId('backup-create').click();

    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^stream-backup-\d{8}-\d{4}\.sqlite$/);
    const path = join(workdir, file.suggestedFilename());
    await file.saveAs(path);

    await expect(page.getByTestId('backup-notice')).toContainText(/已保存|Saved/);
    await expect(page.getByTestId('backup-notice')).toContainText(/附件|attachments/);
    // The click scrolled the panel into view; capture from the top so the title
    // is visible in the isolated test artifact.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: 'test-results/sync-backup.png' });
  });

  test('restores the data that was in the file', async ({ page }) => {
    await newNoteWith(page, '备份前写下的内容');
    const backup = await makeBackup(page);

    // Change the world after the backup.
    await page.goto('/#/notes');
    const editor = page.locator('.ProseMirror').first();
    await editor.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('备份之后改掉的内容');
    await page.waitForTimeout(1200);
    await expect(editor).toContainText('备份之后改掉的内容');

    // Restore.
    await openSync(page);
    await page.getByTestId('backup-file').setInputFiles(backup);
    await expect(page.getByTestId('backup-confirm')).toBeVisible();
    await expect(page.getByTestId('backup-confirm')).toContainText(
      /当前设备的 Stream 数据库|this device’s current Stream database/,
    );
    await expect(page.getByTestId('backup-confirm')).toContainText(
      /全部数据|all data in that database/,
    );
    // The file also contains the seeded welcome note, so assert the shape of the
    // summary rather than an exact count that depends on first-run content.
    await expect(page.getByTestId('backup-confirm')).toContainText(/\d+ 条笔记|\d+ notes/);
    // The app reloads itself after writing; wait for that navigation rather than
    // for the current page's (already fired) load event.
    await Promise.all([
      page.waitForEvent('load'),
      page.getByTestId('backup-confirm-apply').click(),
    ]);
    await page.goto('/#/notes');
    const restored = page.locator('.ProseMirror').first();
    await expect(restored).toContainText('备份前写下的内容', { timeout: 20_000 });
    await expect(restored).not.toContainText('备份之后改掉的内容');
  });

  test('refuses a file that is not a backup and keeps the current data', async ({ page }) => {
    await newNoteWith(page, '不该被覆盖的内容');

    await openSync(page);
    const bogus = join(workdir, 'not-a-backup.txt');
    await page.getByTestId('backup-file').setInputFiles({
      name: 'not-a-backup.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('这不是备份文件'),
    });

    await expect(page.getByTestId('backup-notice')).toContainText(
      /不是 Stream 备份|not a Stream backup/,
    );
    await expect(page.getByTestId('backup-confirm')).toHaveCount(0);

    await page.goto('/#/notes');
    await expect(page.locator('.ProseMirror').first()).toContainText('不该被覆盖的内容');
    expect(bogus).toBeTruthy();
  });

  test('rolls back when the restored database cannot be opened', async ({ page }) => {
    await newNoteWith(page, '守卫里的内容');

    // Simulate the worst case: a guard exists, the marker is set, and the live
    // database is garbage. This is what a failed restore looks like on boot.
    await page.evaluate(async () => {
      const open = () =>
        new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('stream');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error ?? new Error('indexedDB open failed'));
        });
      const db = await open();
      const read = (key: string) =>
        new Promise<unknown>((resolve, reject) => {
          const request = db.transaction('snapshots', 'readonly').objectStore('snapshots').get(key);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error ?? new Error('indexedDB read failed'));
        });
      const write = (key: string, value: unknown) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction('snapshots', 'readwrite');
          tx.objectStore('snapshots').put(value, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('indexedDB write failed'));
        });

      const main = await read('main');
      await write('restore-guard', { database: main, at: Date.now() });
      await write('restore-pending', { at: Date.now() });
      await write('main', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
      db.close();
    });

    await page.reload();
    await page.goto('/#/notes');
    // Two reloads happen here: ours, then the recovery one.
    await expect(page.locator('.ProseMirror').first()).toContainText('守卫里的内容', {
      timeout: 20_000,
    });
  });
});
