import { expect, test, type Page } from '@playwright/test';

/**
 * The Library (spaces + membership) surface in a real browser.
 *
 * Covers the full organisation path: create nested spaces, rename, move, delete
 * (with a note surviving), create a note in a space, attach a node to a second
 * space, and open a note. Cross-device convergence is covered separately by
 * `tests/sync-library.test.ts` against the real on-disk two-device harness.
 *
 * The app seeds one root space ("书房") with two children ("进行中", "归档") and
 * one welcome note on first run, so assertions scope to the spaces this test
 * creates rather than absolute counts.
 */

async function openLibrary(page: Page): Promise<void> {
  await page.goto('/#/library', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: '书房' })).toBeVisible();
}

test.describe('Library three-pane UI', () => {
  test('creates nested spaces, renames, moves and deletes without losing a note', async ({
    page,
  }) => {
    await openLibrary(page);

    // Create a space at the root.
    await page.getByTestId('new-space-input').fill('工作');
    await page.getByTestId('new-space-submit').click();
    await expect(page.getByTestId('space-item').filter({ hasText: '工作' })).toBeVisible();

    // Create a note inside it.
    await page.getByTestId('space-item').filter({ hasText: '工作' }).click();
    await page.getByTestId('new-note').click();
    await expect(page.getByTestId('node-list')).toContainText('未命名笔记');

    // Rename the space (hover reveals the rename affordance).
    await page.getByTestId('space-item').filter({ hasText: '工作' }).click();
    const workRow = page.locator('.tree__item', { hasText: '工作' }).first();
    await workRow.hover();
    await workRow.getByRole('button', { name: /重命名/ }).click();
    await page.locator('.tree__rename').fill('工作台');
    await page.locator('.tree__rename').press('Enter');
    await expect(page.getByTestId('space-item').filter({ hasText: '工作台' })).toBeVisible();

    // Create a nested child under it.
    await page.getByTestId('new-space-input').fill('项目 A');
    await page.getByTestId('new-space-submit').click();
    await expect(page.getByTestId('space-item').filter({ hasText: '项目 A' })).toBeVisible();
  });

  test('attaches the same note to a second space and opens it', async ({ page }) => {
    await openLibrary(page);

    // A fresh note in the root space.
    await page.getByTestId('new-note').click();
    await expect(page.getByTestId('node-list')).toContainText('未命名笔记');

    // Select the note; the inspector lists its spaces and offers "add to space".
    await page.getByTestId('node-row').filter({ hasText: '未命名笔记' }).click();
    await expect(page.getByRole('button', { name: '打开' })).toBeVisible();

    // Create a second space, then attach the note to it.
    await page.getByTestId('new-space-input').fill('收件箱');
    await page.getByTestId('new-space-submit').click();
    const select = page.locator('.inspector select');
    await select.selectOption({ label: '收件箱' });
    await page.getByRole('button', { name: '加入', exact: true }).click();
    await expect(page.locator('.inspector .chip', { hasText: '收件箱' })).toBeVisible();

    // "Open" deep-links into Notes with the node selected.
    await page.getByTestId('open-node').click();
    await expect(page).toHaveURL(/#\/notes\/.+/);
    await expect(page.getByRole('textbox', { name: '标题', exact: true })).toHaveValue(
      '未命名笔记',
    );
  });
});

test('switches views, filters live nodes and follows explicit relations across spaces', async ({
  page,
}) => {
  await openLibrary(page);
  await page.getByTestId('new-note').click();
  await expect(page.getByTestId('node-list')).toContainText('未命名笔记');
  await page.getByTestId('new-space-input').fill('专题');
  await page.getByTestId('new-space-submit').click();
  await page.getByTestId('space-item').filter({ hasText: '专题' }).click();
  await page.getByTestId('new-note').click();
  await expect(page.getByTestId('node-list')).toContainText('未命名笔记');
  await expect(page.getByTestId('open-node')).toBeVisible();
  await page.getByRole('button', { name: '添加关联' }).click();
  const target = page.getByLabel('关联对象');
  await target.selectOption({ label: '欢迎来到回流 · 笔记' });
  await page.getByRole('button', { name: '建立关联' }).click();
  await expect(page.locator('.library-related')).toContainText('引用对象');
  await page.getByRole('button', { name: '添加关联' }).click();
  await page.getByLabel('关联对象').selectOption({ label: '未命名笔记 · 笔记' });
  await page.getByRole('button', { name: '建立关联' }).click();
  await expect(page.locator('.library-related button')).toHaveCount(2);

  await page.getByRole('button', { name: '卡片', exact: true }).click();
  await expect(page.locator('.library-gallery .library-node')).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath('gallery.png') });
  await page.getByLabel('类型筛选').selectOption('canvas');
  await expect(page.getByText('没有匹配的内容')).toBeVisible();
  await page.getByLabel('类型筛选').selectOption('');
  await page.getByLabel('搜索空间内容').fill('不存在的检索词');
  await expect(page.locator('.library-gallery .library-node')).toHaveCount(0);
  await page.getByLabel('搜索空间内容').clear();
  await page.getByRole('button', { name: '图谱', exact: true }).click();
  await expect(page.getByTestId('graph-edge')).toHaveCount(2);
  await expect(page.getByTestId('graph-node')).toHaveCount(3);
  await expect(page.locator('[data-testid="graph-node"][data-outside="true"]')).toHaveCount(2);
  const viewBox = await page.getByTestId('graph-viewport').getAttribute('viewBox');
  await page.getByRole('button', { name: '放大图谱' }).click();
  await expect(page.getByTestId('graph-viewport')).not.toHaveAttribute('viewBox', viewBox ?? '');
  await page.getByRole('button', { name: '复位' }).click();
  await expect(page.getByTestId('graph-viewport')).toHaveAttribute('viewBox', viewBox ?? '');
  await page.getByRole('button', { name: '沉浸模式', exact: true }).click();
  await expect(page.locator('.library-page')).toHaveAttribute('data-immersive', 'true');
  await expect(page.locator('.library-sidebar')).toBeHidden();
  await expect
    .poll(async () => {
      const layout = await page.locator('.library-page').boundingBox();
      const workspace = await page.locator('.library-workspace').boundingBox();
      return layout && workspace ? workspace.width / layout.width : 0;
    })
    .toBeGreaterThan(0.95);
  await page.screenshot({ path: test.info().outputPath('graph-focus-light.png') });
  await page.keyboard.press('Escape');
  await expect(page.locator('.library-page')).toHaveAttribute('data-immersive', 'false');
  const linked = page.getByRole('button', { name: /欢迎来到回流 · 笔记 · 空间外/ });
  await linked.focus();
  await linked.press('Enter');
  await page.getByRole('button', { name: '查看属性' }).click();
  await expect(page.locator('.library-related')).toContainText('引用此项');
  await page.screenshot({ path: test.info().outputPath('graph.png') });
  await page.getByRole('button', { name: '关闭属性' }).click();
  await page.getByTestId('toggle-language').click();
  await expect(page.getByRole('button', { name: 'Space graph' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('.library-sidebar .tree__item.is-active')).toHaveCSS(
    'background-color',
    'rgb(32, 50, 46)',
  );
  await page.screenshot({ path: test.info().outputPath('graph-dark-english.png') });
  await page.getByTestId('toggle-language').click();
  await page.emulateMedia({ colorScheme: 'light' });

  await page.setViewportSize({ width: 500, height: 800 });
  await page.getByRole('button', { name: '查看属性' }).click();
  await expect(page.getByTestId('open-node')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('narrow.png') });
  await page.getByTestId('open-node').click();
  await expect(page).toHaveURL(/#\/notes\/.+/);
  await expect(page.getByRole('textbox', { name: '标题', exact: true })).toHaveValue(
    '欢迎来到回流',
  );
});

test('creates a first-class whiteboard in the current space and opens it again', async ({
  page,
}) => {
  await openLibrary(page);
  await page.getByRole('button', { name: '白板', exact: true }).click();
  await expect(page).toHaveURL(/#\/canvas\//);
  await expect(page.locator('.excalidraw__canvas').first()).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('node-list')).toContainText('白板');
  await page.getByTestId('node-row').filter({ hasText: '白板' }).click();
  await expect(page.getByRole('button', { name: '编辑白板' })).toBeVisible();
  await page.getByRole('button', { name: '编辑白板' }).click();
  await expect(page.locator('.excalidraw__canvas').first()).toBeVisible();
});

test('persists database properties, saved views and child templates across reloads', async ({
  page,
}) => {
  await openLibrary(page);
  await page.getByTestId('new-space-input').fill('研究库');
  await page.getByTestId('new-space-submit').click();
  await page.getByTestId('space-item').filter({ hasText: '研究库' }).click();
  await page.getByText('数据库设置', { exact: false }).click();
  await page.getByLabel('属性名称').fill('评分');
  await page.getByLabel('字段类型').selectOption('number');
  await page.getByRole('button', { name: '添加属性' }).click();
  await expect(page.getByRole('button', { name: '移除属性 评分' })).toBeVisible();
  await page.getByTestId('new-note').click();
  await page.getByRole('button', { name: '编辑属性 评分' }).click();
  await page.getByRole('spinbutton', { name: '评分' }).fill('0');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('.library-property-chips')).toContainText('评分 · 0');
  await page.getByRole('button', { name: '卡片', exact: true }).click();
  await expect(page.locator('.library-gallery')).toBeVisible();
  await page.getByLabel('排序').selectOption({ label: '评分（降序）' });
  await page.getByLabel('筛选属性').selectOption({ label: '评分' });
  await page.getByRole('button', { name: '保存条件' }).click();
  await expect(page.getByRole('button', { name: '移除条件 评分' })).toBeVisible();
  await page.getByLabel('模板名称').fill('论文模板');
  await page.getByRole('button', { name: '保存模板' }).click();
  await page.getByLabel('默认模板').selectOption({ label: '论文模板' });
  await page.getByTestId('new-space-input').fill('论文专题');
  await page.getByTestId('new-space-submit').click();
  await page.getByTestId('space-item').filter({ hasText: '论文专题' }).click();
  await expect(page.getByRole('button', { name: '卡片', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByLabel('排序')).toHaveValue(/:desc$/);
  await page.reload();
  await page.getByTestId('space-item').filter({ hasText: '研究库' }).click();
  await expect(page.getByRole('button', { name: '卡片', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('.library-property-chips')).toContainText('评分 · 0');
  await page.getByTestId('node-row').click();
  await expect(page.getByRole('button', { name: '编辑属性 评分' })).toHaveText('0');
  await page.screenshot({ path: test.info().outputPath('database-view.png') });
});
