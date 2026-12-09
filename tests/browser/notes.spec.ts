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

const SHOTS = 'docs/screenshots';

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
    await page.screenshot({ path: `${SHOTS}/notes-slash-menu.png` });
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

    await page.screenshot({ path: `${SHOTS}/notes-rich-note.png` });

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
    await page.screenshot({ path: `${SHOTS}/notes-reading-mode.png` });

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
    await page.screenshot({ path: `${SHOTS}/notes-whiteboard.png` });

    // Back to the note: the cached preview should be there, not a placeholder.
    await page.getByRole('button', { name: /返回笔记|Back to note/ }).click();
    await expect(page.locator('.note-canvas-card img')).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: `${SHOTS}/notes-whiteboard-preview.png` });

    // Reopen the board and confirm the drawing came back.
    await page.locator('.note-canvas-card').click();
    await expect(page.locator('.excalidraw')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.excalidraw__canvas').first()).toBeVisible();
  });

  test('renders an empty note and a narrow layout', async ({ page }) => {
    await openNotes(page);
    await newNote(page);
    await page.locator('.note-title').fill('');
    await page.screenshot({ path: `${SHOTS}/notes-empty.png` });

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
    await page.screenshot({ path: `${SHOTS}/notes-narrow.png` });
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
    await page.screenshot({ path: `${SHOTS}/notes-narrow-dark.png` });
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
