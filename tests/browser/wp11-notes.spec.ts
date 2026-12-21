import { expect, test, type Page } from '@playwright/test';

async function createNote(page: Page, title: string, body: string) {
  await page
    .getByRole('button', { name: /新建笔记|New note/ })
    .first()
    .click();
  await expect(page.locator('.note-title')).toHaveValue(/未命名|Untitled/);
  await page.locator('.note-title').fill(title);
  const prose = page.locator('.note-editor-content .ProseMirror');
  await prose.fill(body);
  await expect(prose).toHaveText(body);
  return prose;
}

test('searches, links, navigates, edits blocks and keeps the Markdown after reload', async ({
  page,
}, info) => {
  await page.goto('/#/notes');
  await expect(page.locator('.note-editor-content .ProseMirror')).toBeVisible();
  await createNote(page, 'WP11 Link target', 'A distinctive local reference');
  const prose = await createNote(page, 'WP11 Writing page', 'Introduction');
  await prose.press('End');
  await prose.press('Enter');
  await page.keyboard.type('## A heading');
  await prose.press('Enter');
  await page.keyboard.type('A movable paragraph');
  await prose.press('End');
  const actions = page.getByRole('combobox', { name: /块操作|Block actions/ });
  await actions.selectOption('duplicateBlock');
  await expect(prose.locator('p').filter({ hasText: 'A movable paragraph' })).toHaveCount(2);
  await actions.selectOption('moveBlockUp');
  await actions.selectOption('moveBlockUp');
  await expect(prose.locator('h2')).toBeVisible();
  await expect(prose.locator(':scope > *').nth(1)).toHaveText('A movable paragraph');
  await actions.selectOption('deleteBlock');
  await expect(prose.locator('p').filter({ hasText: 'A movable paragraph' })).toHaveCount(1);
  await prose.press('Control+z');
  await expect(prose.locator('p').filter({ hasText: 'A movable paragraph' })).toHaveCount(2);
  await prose.press('Control+End');
  await prose.press('Enter');
  await page.keyboard.type('[[WP11 Link');
  const suggestions = page.getByRole('listbox', { name: /链接到笔记|Link to a note/ });
  await expect(suggestions.getByRole('option')).toHaveText('WP11 Link target');
  await page.screenshot({ path: info.outputPath('wiki-suggestions.png') });
  await page.keyboard.press('Enter');
  await expect(prose.locator('a[href^="stream://note/"]')).toHaveText('WP11 Link target');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('[[WP11 Link target]]');
  await expect(prose.locator('a[href^="stream://note/"]')).toHaveCount(2);
  const linkActions = page.getByRole('combobox', { name: /^(链接|Link)$/ });
  await expect(linkActions).toHaveCount(1);
  await expect(linkActions.locator('option[value="internal"]')).toHaveCount(1);
  await expect(linkActions.locator('option[value="external"]')).toHaveCount(1);
  await linkActions.selectOption('internal');
  await expect(page.locator('.note-picker')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.note-picker')).toBeHidden();
  await page.locator('.note-outline summary').click();
  await page
    .getByRole('navigation', { name: /文档大纲|Document outline/ })
    .getByRole('button', { name: 'A heading' })
    .click();
  await page.screenshot({ path: info.outputPath('notes-edit.png') });
  await page.getByTestId('toggle-mode').click();
  await expect(page.locator('.note-prose--reading')).toBeVisible();
  await expect(page.locator('.note-prose--reading a[href^="stream://note/"]')).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('notes-reading.png') });
  await page.locator('.note-prose--reading a[href^="stream://note/"]').first().click();
  await expect(page.locator('.note-title')).toHaveText('WP11 Link target');
  await expect(page.locator('.backlinks__item')).toContainText('WP11 Writing page');
  await page.locator('.backlinks__item').click();
  await expect(page.locator('.note-title')).toHaveText('WP11 Writing page');
  await page
    .getByRole('textbox', { name: /搜索笔记|Search notes/ })
    .fill('distinctive local reference');
  await expect(page.locator('.notes__item')).toHaveCount(1);
  await expect(page.locator('.notes__item')).toContainText('WP11 Link target');
  await page.getByRole('textbox', { name: /搜索笔记|Search notes/ }).clear();
  await page.getByRole('combobox', { name: /排序方式|Sort notes/ }).selectOption('title');
  await page.reload();
  await page.locator('.notes__item').filter({ hasText: 'WP11 Writing page' }).click();
  await expect(page.locator('.note-editor-content a[href^="stream://note/"]')).toHaveCount(2);
});

test('keeps the note list and writing surface independently usable on a narrow screen', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/notes');
  await expect(page.locator('.notes-sidebar')).toBeVisible();
  await page
    .getByRole('button', { name: /新建笔记|New note/ })
    .first()
    .click();
  await expect(page.locator('.note-title')).toBeVisible();
  await page.locator('.note-title').fill('Narrow writing');
  await page.locator('.note-editor-content .ProseMirror').fill('A full-width writing surface.');
  await expect(page.locator('.notes-sidebar')).toBeHidden();
  await page.screenshot({ path: info.outputPath('notes-narrow-edit.png') });
  await page.locator('.note-workspace-nav button').click();
  await expect(page.locator('.notes-sidebar')).toBeVisible();
  await page.getByRole('textbox', { name: /搜索笔记|Search notes/ }).fill('Narrow writing');
  await expect(page.locator('.notes__item')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('notes-narrow-list.png') });
  await page.locator('.notes__item').click();
  await expect(page.locator('.note-editor-content .ProseMirror')).toContainText(
    'A full-width writing surface.',
  );
});
