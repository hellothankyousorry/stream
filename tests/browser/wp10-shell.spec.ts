import { expect, test } from '@playwright/test';

test('global navigation and palette preserve keyboard focus, search and note links', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveTitle('回流');
  const rail = page.getByRole('navigation', { name: '主导航' });
  const search = rail.getByRole('button', { name: '搜索和命令' });
  await expect(search).toBeVisible();
  await expect(page.getByRole('heading', { name: '首页' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '快速笔记正文' })).toBeFocused();
  await page.screenshot({ path: test.info().outputPath('home-light.png') });

  const note = page.getByRole('textbox', { name: '快速笔记正文' });
  await note.fill('WP10 验收检索样本\n全局全文匹配测试');
  await page.getByRole('button', { name: '存为笔记' }).click();
  await expect(note).toHaveValue('');

  await note.focus();
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: '搜索和命令' });
  const input = palette.getByRole('combobox');
  await expect(input).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(note).toBeFocused();

  await search.click();
  await input.fill('全文匹配测试');
  await expect(palette.getByRole('option', { name: /WP10 验收检索样本/ })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('search-light.png') });
  await input.fill('no-wp10-matching-result-xyz');
  await expect(palette.getByRole('status')).toHaveText('没有匹配结果');
  await input.fill('WP10 验收检索样本');
  await expect(palette.getByRole('option', { name: /WP10 验收检索样本/ })).toBeVisible();
  await input.dispatchEvent('compositionstart');
  await input.press('Enter');
  await expect(palette).toBeVisible();
  await input.dispatchEvent('compositionend');
  await input.press('Enter');
  await expect(page).toHaveURL(/#\/notes\/.+/);
  await expect(palette).not.toBeVisible();

  await rail.getByRole('button', { name: '展开导航' }).click();
  await expect(rail).toHaveAttribute('data-compact', 'false');
  await rail.getByRole('button', { name: '折叠导航' }).click();
  await expect(rail).toHaveAttribute('data-compact', 'true');
  const noteUrl = page.url();
  await rail.getByRole('button', { name: '首页' }).click();
  await rail.getByRole('button', { name: '笔记' }).click();
  await expect(page).toHaveURL(noteUrl);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(search).toBeVisible();
  await expect(rail.getByRole('button', { name: '设置' })).toBeVisible();
  await search.click();
  await expect(input).toBeFocused();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: test.info().outputPath('search-mobile-dark.png') });
  await input.press('Escape');
  await expect(search).toBeFocused();
});
