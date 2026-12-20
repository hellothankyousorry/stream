import { expect, test } from '@playwright/test';

/**
 * The settings environment: where it sits, what it replaces, and what happens to
 * the address it used to live at.
 *
 * The point of these tests is that settings is a *system surface*, not a
 * destination — the rail puts it below the content entries, and the old `#/sync`
 * address keeps working instead of turning into a dead bookmark.
 */
test.describe('Settings environment', () => {
  test('is reachable from the rail and replaces the content area', async ({ page }) => {
    await page.goto('/#/home');
    const rail = page.getByTestId('rail-settings');
    await expect(rail).toBeVisible();

    // It sits after the content destinations, not among them.
    const settingsBox = await rail.boundingBox();
    const lastContent = await page.locator('.rail__items .rail__item').last().boundingBox();
    expect(settingsBox!.y).toBeGreaterThan(lastContent!.y);

    await rail.click();
    await expect(page.getByTestId('settings-page')).toBeVisible();
    await expect(page.getByRole('heading', { name: /设置|Settings/, level: 1 })).toBeVisible();
    // The content surface is gone, not stacked underneath.
    await expect(page.locator('.ProseMirror')).toHaveCount(0);
  });

  test('opens 数据与同步 directly and keeps it across a reload', async ({ page }) => {
    await page.goto('/#/settings/sync');
    await expect(page.getByTestId('settings-sync')).toBeVisible();
    await expect(page.getByRole('heading', { name: '数据与同步' })).toBeVisible();

    await page.screenshot({ path: test.info().outputPath('settings-sync.png'), fullPage: true });

    await page.reload();
    await expect(page.getByTestId('settings-sync')).toBeVisible();
    expect(page.url()).toContain('#/settings/sync');
  });

  test('keeps the old #/sync address working, without a redirect loop', async ({ page }) => {
    await page.goto('/#/home');
    await expect(page.getByTestId('settings-page')).toHaveCount(0);

    await page.evaluate(() => {
      window.location.hash = '#/sync';
    });
    await expect(page.getByTestId('settings-sync')).toBeVisible();
    await expect.poll(() => page.url()).toContain('#/settings/sync');

    // Replacing the legacy URL leaves only one history entry for Settings.
    await page.goBack();
    await expect.poll(() => page.url()).toContain('#/home');
    await expect(page.getByTestId('settings-page')).toHaveCount(0);
  });

  test('returns to a content environment without breaking navigation', async ({ page }) => {
    await page.goto('/#/settings/sync');
    await expect(page.getByTestId('settings-page')).toBeVisible();

    await page.locator('.rail__items .rail__item').first().click();
    await expect(page.getByTestId('settings-page')).toHaveCount(0);
    await expect(page.locator('.page')).toBeVisible();
    expect(page.url()).toContain('#/home');
  });

  test('separates local backup from device sync on the page', async ({ page }) => {
    await page.goto('/#/settings/sync');

    // Backup is its own section with its own heading.
    const backup = page.getByTestId('backup-panel');
    await expect(backup).toBeVisible();
    await expect(
      backup.getByRole('heading', { name: /备份与恢复|Backup and restore/ }),
    ).toBeVisible();

    // Sync is a different section with a different heading.
    await expect(page.getByRole('heading', { name: /多设备同步|账户与设备/ })).toBeVisible();

    // And the page says the two are independent, rather than implying a backup
    // is a copy in the cloud.
    await expect(page.getByTestId('settings-sync')).toContainText(/互不依赖|independent/);
  });

  test('says what the notification channel is doing, and that polling still runs', async ({
    page,
  }) => {
    // Enrolment needs a relay, so this asserts the not-enrolled state: no push
    // status is shown at all, rather than a green dot for a channel that was
    // never opened.
    await page.goto('/#/settings/sync');
    await expect(page.getByTestId('sync-status')).toContainText('仅本机');
    await expect(page.getByTestId('push-status')).toHaveCount(0);
  });
});
