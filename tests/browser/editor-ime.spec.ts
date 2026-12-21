import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

// Chromium dispatches KeyboardEvent.isComposing while an IME owns a key.
// A synthetic event exercises that contract without requiring an OS-level IME.
async function pressDuringComposition(input: Locator, key: string) {
  const accepted = await input.evaluate(
    (element, composingKey) =>
      element.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: composingKey,
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    key,
  );
  expect(accepted).toBe(true);
  await expect(input).toBeFocused();
}

test('note link picker leaves composing keys to the IME', async ({ page }) => {
  await page.goto('/#/notes');
  await page.getByRole('button', { name: '新建笔记' }).first().click();
  await page.locator('.ProseMirror').click();
  await page.keyboard.type('/link');
  await page.getByRole('listbox').getByRole('option', { name: '内部链接', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '链接到笔记' });
  const input = dialog.getByRole('textbox', { name: '搜索笔记标题' });
  await expect(input).toBeFocused();
  await input.fill('中文');
  for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Escape']) {
    await pressDuringComposition(input, key);
    await expect(dialog).toBeVisible();
    await expect(input).toHaveValue('中文');
  }
  await input.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('formula editor leaves composing keys to the IME and still applies Enter', async ({
  page,
}) => {
  await page.goto('/#/notes');
  await page.getByRole('button', { name: '新建笔记' }).first().click();
  await page.locator('.ProseMirror').click();
  await page.getByRole('button', { name: '行内公式', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '编辑公式' });
  const input = dialog.getByRole('textbox', { name: 'LaTeX 源码' });
  await expect(input).toBeFocused();
  await input.fill('x^2');
  for (const key of ['Enter', 'Escape']) {
    await pressDuringComposition(input, key);
    await expect(dialog).toBeVisible();
    await expect(input).toHaveValue('x^2');
  }
  await input.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.ProseMirror')).toBeFocused();
});
