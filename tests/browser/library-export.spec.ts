import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';

test('settings downloads a readable ZIP', async ({ page }) => {
  await page.goto('/#/settings/sync');
  const panel = page.getByTestId('library-export-panel');
  await expect(panel).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('library-export-create').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^stream-export-.*\.zip$/);
  const file = await download.path();
  const archive = unzipSync(new Uint8Array(await readFile(file)));
  expect(archive['Stream-export/README.md']).toBeDefined();
  const metadata = JSON.parse(strFromU8(archive['Stream-export/metadata.json']!)) as {
    format: string;
    notes: { path: string }[];
  };
  expect(metadata.format).toBe('stream-library/1');
  expect(metadata.notes.length).toBeGreaterThan(0);
  for (const note of metadata.notes) expect(archive[note.path]).toBeDefined();
  await expect(page.getByTestId('library-export-notice')).toBeVisible();
});
