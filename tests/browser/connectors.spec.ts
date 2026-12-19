import { expect, test } from '@playwright/test';

test('connector catalog preserves the display and local instance lifecycle', async ({ page }) => {
  await page.goto('/#/connectors');
  const cards = page.locator('.connector-card');
  await expect(cards.locator('h2')).toHaveText([
    'Newsletter',
    'YouTube',
    'Podcast',
    '网页',
    'arXiv',
  ]);
  await expect(cards.locator('.badge')).toHaveText([
    'email · feed',
    'media · feed',
    'media · feed',
    'page',
    'paper · feed',
  ]);
  await expect(cards.locator('.muted')).toHaveText([
    '通过邮件转 RSS 桥接读取订阅邮件，不直接登录邮箱。',
    '读取频道公开 Feed，不需要 API key。',
    '订阅播客 RSS，保留节目音频与简介。',
    '把单个页面变成一条可归档条目，不做站内抓取。',
    '按检索式订阅最新论文。',
  ]);
  const select = page.getByRole('combobox');
  await expect(select.locator('option')).toHaveText([
    'Newsletter',
    'YouTube',
    'Podcast',
    '网页',
    'arXiv',
  ]);
  await expect(select).toHaveValue('newsletter');
  const name = page.getByPlaceholder('给它起个名字');
  const add = page.getByRole('button', { name: '添加', exact: true });
  await expect(add).toBeDisabled();
  await name.fill('   ');
  await expect(add).toBeDisabled();

  await cards
    .filter({ has: page.getByRole('heading', { name: 'YouTube' }) })
    .getByRole('button', { name: '选择' })
    .click();
  await expect(select).toHaveValue('youtube');
  await expect(name).toHaveValue('YouTube');
  await name.fill('  我的频道  ');
  await add.click();
  const instance = page.locator('.instance').filter({ hasText: '我的频道' });
  await expect(instance).toContainText('类型 youtube · 权限 无');
  await expect(name).toHaveValue('');
  await expect(add).toBeDisabled();
  const enabled = instance.getByRole('button', { name: '已启用' });
  const disabled = instance.getByRole('button', { name: '已停用' });
  await expect(enabled).toBeVisible();
  await enabled.click();
  await expect(disabled).toBeVisible();
  await page.reload();
  await expect(disabled).toBeVisible();
  await disabled.click();
  await expect(enabled).toBeVisible();
});
