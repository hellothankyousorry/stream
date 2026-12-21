import { expect, test, type Page } from '@playwright/test';

const editor = (page: Page) => page.locator('.note-editor-content .ProseMirror');
const title = (page: Page) => page.locator('.note-title');

async function newNote(page: Page, name: string, body: string) {
  const previous = page.url();
  await page.getByRole('button', { name: '新建笔记' }).first().click();
  await expect(title(page)).toHaveValue(/未命名/);
  await title(page).fill(name);
  await editor(page).fill(body);
  await expect(editor(page)).toHaveText(body);
  await expect(page).toHaveURL(/#\/notes\/.+/);
  await expect(page).not.toHaveURL(previous);
  return new URL(page.url()).hash;
}

async function newSpace(page: Page, name: string) {
  await page.getByRole('button', { name: '新建空间', exact: true }).click();
  await page.getByRole('textbox', { name: '空间名称' }).fill(name);
  await page.getByRole('button', { name: '创建空间', exact: true }).click();
  await expect(page.locator('.note-scope[aria-current="true"]')).toContainText(name);
}

test('organizes one note across a hierarchy, moves one membership, and preserves the body after reload', async ({
  page,
}, info) => {
  await page.goto('/#/notes');
  await expect(editor(page)).toBeVisible();
  await page.getByRole('button', { name: /^全部笔记/ }).click();
  await newSpace(page, 'WP11 Research');
  await newSpace(page, 'WP11 Experiments');
  await page.getByRole('button', { name: /^未整理/ }).click();
  const hash = await newNote(page, 'WP11 notebook', 'A note belongs to multiple spaces.');
  await expect(page.locator('.notes__item').filter({ hasText: 'WP11 notebook' })).toHaveCount(1);
  const panel = page.locator('.note-memberships');
  await panel.locator('summary').click();
  const destination = panel.getByRole('combobox', { name: '选择目标空间' });
  await destination.selectOption({ label: 'WP11 Research' });
  await panel.getByRole('button', { name: '添加归属' }).click();
  await expect(panel.locator('summary')).toContainText('WP11 Research');
  await destination.selectOption({ label: 'WP11 Research / WP11 Experiments' });
  await panel.getByRole('button', { name: '添加归属' }).click();
  await expect(panel.locator('.note-memberships__member')).toHaveCount(2);
  await page.getByRole('button', { name: /^WP11 Research\s*\d/ }).click();
  await expect(page.locator('.notes__item')).toContainText('WP11 notebook');
  await page.screenshot({ path: info.outputPath('notes-organization-desktop.png') });
  await destination.selectOption({ label: 'WP11 Research / WP11 Experiments' });
  await panel.getByRole('button', { name: '从 WP11 Research 移到目标空间' }).click();
  await expect(panel.locator('.note-memberships__member')).toHaveCount(1);
  await expect(page.locator('.note-scope[aria-current="true"]')).toContainText('WP11 Experiments');
  await page.reload();
  await expect(page).toHaveURL(new RegExp(hash));
  await expect(title(page)).toHaveValue('WP11 notebook');
  await expect(editor(page)).toHaveText('A note belongs to multiple spaces.');
  await page.getByRole('button', { name: /^WP11 Experiments/ }).click();
  await expect(page.locator('.notes__item')).toHaveCount(1);
  await panel.locator('summary').click();
  await expect(panel.locator('.note-memberships__member')).toHaveCount(1);
  await panel.getByRole('button', { name: '移出 WP11 Experiments' }).click();
  await expect(page.locator('.notes__item')).toHaveCount(0);
  await page.getByRole('button', { name: /^未整理/ }).click();
  await expect(page.locator('.notes__item').filter({ hasText: 'WP11 notebook' })).toHaveCount(1);
  await page.getByTestId('toggle-language').click();
  await expect(page.getByRole('button', { name: /^Unfiled/ })).toBeVisible();
  await expect(panel.locator('summary')).toContainText('No space memberships');
  await expect(editor(page)).toHaveText('A note belongs to multiple spaces.');
  await page.screenshot({ path: info.outputPath('notes-organization-english.png') });
});

test('flushes immediately before switching mounted deep links and keeps focus reversible', async ({
  page,
}, info) => {
  await page.goto('/#/notes');
  await expect(editor(page)).toBeVisible();
  const first = await newNote(page, 'WP11 first', 'First body');
  const second = await newNote(page, 'WP11 second', 'Second body');
  await title(page).fill('WP11 second revised');
  await editor(page).fill('Second body immediately saved');
  // An external route can arrive while a composing editor still owns the text.
  await editor(page).evaluate((element) =>
    element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })),
  );
  await page.evaluate((hash) => {
    location.hash = hash;
  }, first);
  await expect(title(page)).toHaveValue('WP11 second revised');
  await editor(page).evaluate((element) =>
    element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })),
  );
  await expect(title(page)).toHaveValue('WP11 first');
  await expect(editor(page)).toHaveText('First body');
  await page.evaluate((hash) => {
    location.hash = hash;
  }, second);
  await expect(title(page)).toHaveValue('WP11 second revised');
  await expect(editor(page)).toHaveText('Second body immediately saved');
  await page.getByRole('button', { name: '专注写作' }).click();
  await expect(page.locator('.notes-sidebar')).toBeHidden();
  await editor(page).focus();
  await editor(page).evaluate((element) =>
    element.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await expect(page.locator('.notes-sidebar')).toBeHidden();
  await page.screenshot({ path: info.outputPath('notes-focus.png') });
  await editor(page).press('Escape');
  await expect(page.locator('.notes-sidebar')).toBeVisible();
  await page.reload();
  await expect(title(page)).toHaveValue('WP11 second revised');
  await expect(editor(page)).toHaveText('Second body immediately saved');
});

test('creates directly into a selected space and exposes organization on a narrow screen', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/notes');
  await expect(page.locator('.notes-sidebar')).toBeVisible();
  await page.getByRole('button', { name: /^全部笔记/ }).click();
  await newSpace(page, 'Mobile writing');
  await newNote(page, 'Mobile note', 'A scoped mobile draft');
  await expect(page.locator('.notes-sidebar')).toBeHidden();
  await expect(page.locator('.note-memberships summary')).toContainText('Mobile writing');
  await page.screenshot({ path: info.outputPath('notes-organization-narrow-editor.png') });
  await page.locator('.note-workspace-nav button').click();
  await expect(page.locator('.notes-sidebar')).toBeVisible();
  await expect(page.locator('.notes__item')).toContainText('Mobile note');
  await page.screenshot({ path: info.outputPath('notes-organization-narrow-list.png') });
  await page.locator('.notes__item').click();
  await expect(editor(page)).toHaveText('A scoped mobile draft');
});
