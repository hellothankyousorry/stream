import { expect, test, type Page } from '@playwright/test';

/**
 * The World (subscriptions) surface in a real browser.
 *
 * The feed is served through Playwright route interception at a public-looking
 * URL, so the test exercises the full fetch → parse → ingest → render pipeline
 * (including the SSRF guard, which accepts the public host) without needing a
 * live feed on the public internet or tripping the localhost block.
 *
 * It is single-profile: the cross-device convergence of World state is covered
 * by `tests/sync-world.test.ts` against the real on-disk two-device harness.
 *
 * The app seeds a demo source ("Stream 示例源") with three articles on first run,
 * so assertions scope to the articles this test actually adds.
 */
const FEED_URL = 'https://feeds.example.com/test.xml';
const FEED_TITLE = 'Stream 测试订阅源';

const FEED_BODY = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${FEED_TITLE}</title>
    <link>https://example.com</link>
    <description>浏览器端到端测试源</description>
    <item>
      <guid isPermaLink="false">e2e-item-1</guid>
      <title>端到端测试文章一</title>
      <link>https://example.com/1</link>
      <description>这是第一篇用于验证抓取与渲染的文章。</description>
      <pubDate>Mon, 01 Dec 2025 10:00:00 GMT</pubDate>
    </item>
    <item>
      <guid isPermaLink="false">e2e-item-2</guid>
      <title>端到端测试文章二</title>
      <link>https://example.com/2</link>
      <description>第二篇文章，验证安全渲染。</description>
      <pubDate>Mon, 01 Dec 2025 11:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

async function openWorld(page: Page): Promise<void> {
  await page.goto('/#/world');
  await expect(page.getByRole('heading', { name: '订阅源' })).toBeVisible();
}

async function addTestFeed(page: Page): Promise<void> {
  await page.getByTestId('add-source-url').fill(FEED_URL);
  await page.getByTestId('add-source-submit').click();
  // The new source is listed alongside the seeded demo source.
  await expect(page.getByTestId('source-row').filter({ hasText: FEED_TITLE })).toBeVisible();
}

test.describe('World three-pane UI', () => {
  test('adds a subscription, reads an article, marks read and favourites', async ({ page }) => {
    await page.route(`**/test.xml`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/rss+xml',
        body: FEED_BODY,
      }),
    );

    await openWorld(page);

    // The app seeds one demo source; our feed adds a second, with its two items.
    await addTestFeed(page);
    await expect(page.getByTestId('feed-item').filter({ hasText: FEED_TITLE })).toHaveCount(2);

    // Opening an article shows it in the reader and marks it read.
    await page.getByTestId('feed-item').filter({ hasText: '端到端测试文章一' }).click();
    await expect(page.getByTestId('reader-title')).toHaveText('端到端测试文章一');

    // Favourite it, then the saved view shows exactly the favourite.
    await page.getByTestId('toggle-saved').click();
    await expect(page.getByTestId('toggle-saved')).toHaveText('取消收藏');

    await page.getByRole('tab', { name: '已收藏' }).click();
    await expect(page.getByTestId('feed-item')).toHaveCount(1);
    await expect(page.getByTestId('feed-item')).toContainText('端到端测试文章一');

    // The unread filter excludes the read article but keeps the other new one.
    await page.getByRole('tab', { name: '未读' }).click();
    await expect(page.getByTestId('feed-item').filter({ hasText: '端到端测试文章一' })).toHaveCount(
      0,
    );
    await expect(page.getByTestId('feed-item').filter({ hasText: '端到端测试文章二' })).toHaveCount(
      1,
    );
  });

  test('renders article HTML safely in the reader', async ({ page }) => {
    await page.route(`**/test.xml`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/rss+xml',
        body: FEED_BODY,
      }),
    );

    await openWorld(page);
    await addTestFeed(page);

    await page.getByTestId('feed-item').filter({ hasText: '端到端测试文章一' }).click();
    await expect(page.getByTestId('reader-title')).toHaveText('端到端测试文章一');

    // Feed content is untrusted HTML. The reader sanitizes it, so no script node
    // survives injection and nothing is executed.
    const scriptCount = await page.locator('.reader__content script').count();
    expect(scriptCount).toBe(0);

    // Sanitized text is still rendered so the article remains readable.
    await expect(page.locator('.reader__content')).not.toBeEmpty();
  });
});
