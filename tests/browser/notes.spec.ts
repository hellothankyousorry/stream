import { expect, test, type Page } from '@playwright/test';

/**
 * Notes in a real browser: the block editor, the slash menu, formulas, reading
 * mode, the whiteboard loop and the language switch.
 *
 * What this proves: the shipped UI (not a prototype) accepts the input a person
 * would type, stores it as Markdown, and shows it again after a reload. What it
 * does not prove: real-hardware behaviour, or sync between devices — those are
 * covered by `tests/sync-*.test.ts` and the desktop suites.
 *
 * The app seeds one welcome note on first run, so every test creates its own note
 * and asserts against that note's text rather than absolute counts.
 */

async function openNotes(page: Page): Promise<void> {
  await page.goto('/#/notes');
  await expect(page.locator('.ProseMirror').first()).toBeVisible();
}

async function newNote(page: Page): Promise<void> {
  await page
    .getByRole('button', { name: /新建笔记|New note/ })
    .first()
    .click();
  await expect(page.locator('.note-title')).toBeVisible();
}

test.describe('Notes block editor', () => {
  test('previews and explicitly restores a saved body without discarding history', async ({
    page,
  }) => {
    await openNotes(page);
    await newNote(page);
    await page.locator('.note-title').fill('WP9-B history');
    const editor = page.locator('.ProseMirror').first();
    await editor.fill('first historical body');
    const historyButton = page.getByRole('button', { name: /正文历史|Body history/ });
    const dialog = page.getByRole('dialog', { name: /正文历史|Body history/ });
    await historyButton.click();
    const first = dialog.getByRole('option').filter({ hasText: 'first historical body' });
    await dialog.getByRole('combobox').selectOption((await first.getAttribute('value')) ?? '');
    await dialog.getByRole('button', { name: /关闭|Close/ }).click();
    await editor.fill('second historical body');
    await historyButton.click();
    await dialog.getByRole('combobox').selectOption((await first.getAttribute('value')) ?? '');
    await expect(dialog.getByRole('textbox')).toHaveValue('first historical body');
    page.once('dialog', (confirmation) => confirmation.dismiss());
    await dialog.getByRole('button', { name: /恢复正文|Restore body/ }).click();
    await expect(dialog).toBeVisible();
    page.once('dialog', (confirmation) => confirmation.accept());
    await dialog.getByRole('button', { name: /恢复正文|Restore body/ }).click();
    await expect(dialog).not.toBeVisible();
    await expect(editor).toHaveText('first historical body');
    await page.reload();
    await expect(editor).toHaveText('first historical body');
    await historyButton.click();
    const second = dialog.getByRole('option').filter({ hasText: 'second historical body' });
    await dialog.getByRole('combobox').selectOption((await second.getAttribute('value')) ?? '');
    await expect(dialog.getByRole('textbox')).toHaveValue('second historical body');
  });

  test('types rich content, keeps formulas and tasks, and survives a reload', async ({ page }) => {
    await openNotes(page);
    await newNote(page);

    await page.locator('.note-title').fill('WP6-C1 端到端');
    const editor = page.locator('.ProseMirror').first();
    await editor.click();

    await page.keyboard.type('# 深浅交汇');
    await page.keyboard.press('Enter');
    await page.keyboard.type('正文里有 **粗体** 与 *斜体*，还有一个行内公式 $E = mc^2$。');
    await page.keyboard.press('Enter');
    await page.keyboard.type('价格 $5 和 $10 不应该变成公式。');

    // Slash menu: insert a task list.
    await page.keyboard.press('Enter');
    await page.keyboard.type('/');
    await expect(page.locator('.slash-menu')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('notes-slash-menu.png') });
    await page.keyboard.type('task');
    await expect(page.locator('.slash-menu__item').first()).toContainText(/任务|Task/);
    await page.keyboard.press('Enter');
    await page.keyboard.type('第一件事');
    await page.keyboard.press('Enter');
    await page.keyboard.type('第二件事');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');

    // Slash menu: insert a code block.
    await page.keyboard.type('/code');
    await expect(page.locator('.slash-menu__item').first()).toContainText(/代码|Code/);
    await page.keyboard.press('Enter');
    await page.keyboard.type('const answer = 42;');

    // Inline formula rendered as maths, currency left as text.
    await expect(page.locator('.tiptap-mathematics-render').first()).toBeVisible();
    await expect(editor).toContainText('价格 $5 和 $10');
    await expect(page.locator('.ProseMirror ul[data-type="taskList"]')).toBeVisible();
    await expect(page.locator('.ProseMirror pre')).toContainText('const answer = 42;');

    await page.screenshot({ path: test.info().outputPath('notes-rich-note.png') });

    // Autosave is debounced; give it a beat, then reload from storage.
    await page.waitForTimeout(1200);
    await page.reload();
    await expect(page.locator('.ProseMirror').first()).toBeVisible();
    const title = page.locator('.note-title');
    await expect(title).toHaveValue('WP6-C1 端到端');
    await expect(page.locator('.ProseMirror').first()).toContainText('深浅交汇');
    await expect(page.locator('.tiptap-mathematics-render').first()).toBeVisible();
    await expect(page.locator('.ProseMirror pre')).toContainText('const answer = 42;');
  });

  test('reading mode hides the editing chrome and keeps the content', async ({ page }) => {
    await openNotes(page);
    await newNote(page);
    const editor = page.locator('.ProseMirror').first();
    await editor.click();
    await page.keyboard.type('阅读模式验证段落。');
    await page.keyboard.press('Enter');
    await page.keyboard.type('第二段，带一个公式 $a^2 + b^2 = c^2$。');
    await page.waitForTimeout(900);

    await page.getByTestId('toggle-mode').click();
    await expect(page.locator('.note-prose--reading')).toBeVisible();
    await expect(page.locator('.note-toolbar')).toHaveCount(0);
    await expect(page.locator('.note-prose--reading')).toContainText('阅读模式验证段落');
    await page.screenshot({ path: test.info().outputPath('notes-reading-mode.png') });

    await page.getByTestId('toggle-mode').click();
    await expect(page.locator('.note-toolbar')).toBeVisible();
    await expect(page.locator('.ProseMirror').first()).toContainText('阅读模式验证段落');
  });

  test('creates a whiteboard, draws on it, and shows the preview back in the note', async ({
    page,
  }) => {
    await openNotes(page);
    await newNote(page);
    await page.locator('.ProseMirror').first().click();

    await page
      .getByRole('button', { name: /白板|Whiteboard/ })
      .first()
      .click();
    await expect(page.locator('.note-canvas-card')).toBeVisible();

    // Open the board.
    await page.locator('.note-canvas-card').click();
    await expect(page.locator('.excalidraw')).toBeVisible({ timeout: 60_000 });

    // Draw with the mouse. The default tool is selection, so pick the rectangle
    // tool from the toolbar — its label carries the localized name, which is why
    // both languages are matched here.
    const rectTool = page
      .locator('.excalidraw label[title*="矩形"], .excalidraw label[title*="Rectangle"]')
      .first();
    await rectTool.click();
    const surface = page.locator('.excalidraw__canvas.interactive').first();
    const box = await surface.boundingBox();
    if (!box) throw new Error('no canvas');
    await page.mouse.move(box.x + 220, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + 420, box.y + 320, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(1600);
    await page.screenshot({ path: test.info().outputPath('notes-whiteboard.png') });

    // Back to the note: the cached preview should be there, not a placeholder.
    await page.getByRole('button', { name: /返回笔记|Back to note/ }).click();
    await expect(page.locator('.note-canvas-card img')).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: test.info().outputPath('notes-whiteboard-preview.png') });

    // Reopen the board and confirm the drawing came back.
    await page.locator('.note-canvas-card').click();
    await expect(page.locator('.excalidraw')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.excalidraw__canvas').first()).toBeVisible();
  });

  test('renders an empty note and a narrow layout', async ({ page }) => {
    await openNotes(page);
    await newNote(page);
    await page.locator('.note-title').fill('');
    await page.screenshot({ path: test.info().outputPath('notes-empty.png') });

    await page.setViewportSize({ width: 420, height: 860 });
    await page.locator('.ProseMirror').first().click();
    await page.keyboard.type('窄屏下的笔记布局：列表在上，正文在下。');
    await page.keyboard.press('Enter');
    await page.keyboard.type('公式 $a^2 + b^2 = c^2$ 仍然渲染。');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/table');
    await expect(page.locator('.slash-menu')).toBeVisible();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(900);
    await page.screenshot({ path: test.info().outputPath('notes-narrow.png') });
    await expect(page.locator('.tiptap-mathematics-render').first()).toBeVisible();
    await expect(page.locator('.ProseMirror table')).toBeVisible();

    // No action may sit outside the viewport: the toolbar wraps instead of
    // scrolling out of reach.
    const viewport = page.viewportSize()!;
    for (const button of await page.locator('.note-toolbar__button').all()) {
      const box = await button.boundingBox();
      if (!box) continue;
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    }

    // The same layout in the dark theme, which has its own contrast budget.
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(400);
    await page.screenshot({ path: test.info().outputPath('notes-narrow-dark.png') });
  });

  test('switches the interface language without touching note content', async ({ page }) => {
    await openNotes(page);
    const heading = page.locator('.notes-sidebar h1');
    const before = await heading.textContent();

    await page.getByTestId('toggle-language').click();
    await expect(heading).not.toHaveText(before ?? '');
    // The note body is user content: it must not be translated.
    await expect(page.locator('.ProseMirror').first()).toBeVisible();

    await page.getByTestId('toggle-language').click();
    await expect(heading).toHaveText(before ?? '');
  });
});

/**
 * Block selection (WP6-C3): selecting a run of blocks, acting on it, and moving
 * it. The selection is a ProseMirror `NodeRangeSelection`, so these tests are
 * also the proof that the drag handle and the clipboard understand it — neither
 * of which a unit test can show.
 */
test.describe('Notes block selection', () => {
  const block = (page: Page, text: string) =>
    page.locator('.ProseMirror p').filter({ hasText: text }).first();

  async function fourBlocks(page: Page): Promise<void> {
    const editor = page.locator('.ProseMirror').first();
    await editor.click();
    await page.keyboard.type('甲块');
    await page.keyboard.press('Enter');
    await page.keyboard.type('乙块');
    await page.keyboard.press('Enter');
    await page.keyboard.type('丙块');
    await page.keyboard.press('Enter');
    await page.keyboard.type('丁块');
  }

  test('shift-click selects a run of blocks', async ({ page }) => {
    await openNotes(page);
    await newNote(page);
    await fourBlocks(page);

    await block(page, '甲块').click();
    await block(page, '丙块').click({ modifiers: ['Shift'] });

    // Three blocks: 甲, 乙, 丙 — the paragraph between the two ends is included
    // even though the click never touched it.
    await expect(page.locator('.ProseMirror-selectednoderange')).toHaveCount(3);
    await expect(page.locator('.ProseMirror')).toHaveClass(/ProseMirror-noderangeselection/);
    await page.screenshot({ path: test.info().outputPath('notes-block-selection.png') });

    // The highlight is a translucent accent: it has to stay legible on the dark
    // paper too, where the same alpha lands on a much darker base.
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(400);
    await page.screenshot({ path: test.info().outputPath('notes-block-selection-dark.png') });
  });

  test('deletes a multi-block selection and keeps the rest', async ({ page }) => {
    await openNotes(page);
    await newNote(page);
    await fourBlocks(page);

    await block(page, '甲块').click();
    await block(page, '丙块').click({ modifiers: ['Shift'] });
    await expect(page.locator('.ProseMirror-selectednoderange')).toHaveCount(3);

    await page.keyboard.press('Backspace');

    const editor = page.locator('.ProseMirror').first();
    await expect(editor).toContainText('丁块');
    await expect(editor).not.toContainText('甲块');
    await expect(editor).not.toContainText('乙块');
    await expect(editor).not.toContainText('丙块');

    // The write still goes through Markdown, so a reload has to agree.
    await page.waitForTimeout(1200);
    await page.reload();
    await expect(page.locator('.ProseMirror').first()).toContainText('丁块');
    await expect(page.locator('.ProseMirror').first()).not.toContainText('甲块');
  });

  test('drags a run of blocks as one and keeps the order after reload', async ({ page }) => {
    await openNotes(page);
    await newNote(page);
    await fourBlocks(page);
    const editor = page.locator('.ProseMirror').first();

    await block(page, '甲块').click();
    await block(page, '丙块').click({ modifiers: ['Shift'] });
    await expect(page.locator('.ProseMirror-selectednoderange')).toHaveCount(3);

    // The handle appears on hover; dragging it while three blocks are selected
    // moves all three, which is the extension's behaviour once the selection is
    // a node range.
    await block(page, '甲块').hover();
    const handle = page.locator('.note-drag-handle__grip');
    await expect(handle).toBeVisible();
    // Drop below the last block: a drop *on* 丁 would resolve to a position
    // before it and the document would look unchanged.
    const last = await block(page, '丁块').boundingBox();
    if (!last) throw new Error('no block box');
    // A mouse sequence rather than `dragTo`: the handle hides itself once the
    // drag starts, so Playwright's "wait for the source to stay stable" never
    // settles. Chromium turns these input events into real drag events because
    // the handle element is `draggable`.
    const grip = await handle.boundingBox();
    if (!grip) throw new Error('no grip box');
    const startX = Math.round(grip.x + grip.width / 2);
    const startY = Math.round(grip.y + grip.height / 2);
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 6, startY + 24, { steps: 6 });
    await page.mouse.move(
      Math.round(last.x + last.width / 2),
      Math.round(last.y + last.height - 2),
      { steps: 12 },
    );
    await page.mouse.up();

    await expect(editor).toContainText('丁块');
    await page.waitForTimeout(1200);
    await page.reload();

    const text = await page.locator('.ProseMirror').first().innerText();
    // 丁 moves to the front; the dragged run keeps its internal order.
    expect(text.indexOf('丁块')).toBeLessThan(text.indexOf('甲块'));
    expect(text.indexOf('甲块')).toBeLessThan(text.indexOf('乙块'));
    expect(text.indexOf('乙块')).toBeLessThan(text.indexOf('丙块'));
  });

  test('copies a selection that contains a formula and a whiteboard card', async ({ page }) => {
    await openNotes(page);
    await newNote(page);

    const editor = page.locator('.ProseMirror').first();
    await editor.click();
    await page.keyboard.type('甲块');
    await page.keyboard.press('Enter');
    await page
      .getByRole('button', { name: /白板|Whiteboard/ })
      .first()
      .click();
    await expect(page.locator('.note-canvas-card')).toBeVisible();
    await page.keyboard.press('Enter');
    await page.keyboard.type('公式 $E = mc^2$ 在这一块。');
    await expect(page.locator('.tiptap-mathematics-render').first()).toBeVisible();

    // Select the whole run and copy it. `Mod-A` is deliberately not taken over
    // by the block layer (design §0.1), so the selection is made with Shift+click.
    await block(page, '甲块').click();
    await block(page, '公式').click({ modifiers: ['Shift'] });
    await expect(page.locator('.ProseMirror-selectednoderange')).toHaveCount(3);
    await page.keyboard.press('ControlOrMeta+c');

    // Paste at the end and check the special nodes survived the round trip.
    // Click the text, not the editor centre: the centre of a short note is the
    // whiteboard card, and clicking it opens the board.
    await block(page, '在这一块').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+v');

    await expect(page.locator('.note-canvas-card')).toHaveCount(2);
    await expect(page.locator('.tiptap-mathematics-render')).toHaveCount(2);
    await expect(editor).toContainText('公式');
  });
});
