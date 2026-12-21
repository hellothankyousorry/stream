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

test('scopes, searches, keeps a reading selection, retains references and adapts to narrow screens', async ({
  page,
}, testInfo) => {
  let fail = false;
  await page.route('**/test.xml', (route) =>
    route.fulfill({
      status: fail ? 503 : 200,
      contentType: 'application/rss+xml',
      body: fail ? 'unavailable' : FEED_BODY,
    }),
  );
  await openWorld(page);
  await addTestFeed(page);
  await page
    .getByTestId('source-row')
    .filter({ hasText: FEED_TITLE })
    .getByRole('button', { name: /Stream 测试订阅源/ })
    .click();
  await expect(page.getByTestId('feed-item')).toHaveCount(2);
  await expect(page.getByText('2025年12月1日')).toBeVisible();
  await page.getByRole('textbox', { name: '搜索文章' }).fill('文章二');
  await expect(page.getByTestId('feed-item')).toHaveCount(1);
  await page.getByRole('textbox', { name: '搜索文章' }).clear();
  await page.getByRole('button', { name: '紧凑列表' }).click();
  await expect(page.locator('.world-feed')).toHaveClass(/is-compact/);
  await page.getByRole('button', { name: '显示摘要' }).click();
  await page.getByRole('tab', { name: /未读/ }).click();
  await page
    .getByTestId('feed-item')
    .filter({ hasText: '端到端测试文章二' })
    .getByRole('button', { name: /端到端测试文章二/ })
    .focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('reader-title')).toHaveText('端到端测试文章二');
  await expect(page.getByTestId('feed-item')).toHaveCount(1);
  await page.getByTestId('toggle-saved').click();
  await expect(page.getByTestId('toggle-saved')).toHaveText('取消收藏');
  await page.getByTestId('save-to-library').click();
  await expect(page.getByTestId('save-to-library')).toContainText('加入空间');
  await expect(page.getByTestId('reader-title')).toHaveText('端到端测试文章二');
  await page.getByRole('tab', { name: /全部/ }).click();
  await expect(page.getByTestId('feed-item').filter({ hasText: '端到端测试文章二' })).toContainText(
    '已入库',
  );
  await page.screenshot({ path: testInfo.outputPath('world-desktop.png') });

  fail = true;
  const source = page.getByTestId('source-row').filter({ hasText: FEED_TITLE });
  await source.locator('summary').click();
  await source.getByRole('button', { name: '刷新' }).click();
  await expect(source.getByText('抓取失败', { exact: true })).toBeVisible();
  await expect(page.getByTestId('reader-title')).toHaveText('端到端测试文章二');
  await expect(page.getByTestId('feed-item')).toHaveCount(2);

  await page.reload();
  await expect(
    page
      .getByTestId('source-row')
      .filter({ hasText: FEED_TITLE })
      .getByText('抓取失败', { exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('tab', { name: /已收藏/ }).click();
  await expect(page.getByTestId('feed-item')).toHaveCount(1);
  await page
    .getByTestId('feed-item')
    .getByRole('button', { name: /端到端测试文章二/ })
    .click();
  await expect(page.getByTestId('reader-title')).toBeVisible();
  await expect(page.getByTestId('toggle-saved')).toHaveText('取消收藏');
  await page.screenshot({ path: testInfo.outputPath('world-mobile.png') });
  await page.getByRole('button', { name: '‹ 时间轴' }).click();
  await expect(page.getByTestId('feed-item')).toBeVisible();
  await page.getByRole('button', { name: '订阅', exact: true }).click();
  await expect(page.getByRole('heading', { name: '订阅源' })).toBeVisible();
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: /查看书房/ }).click();
  await expect(page.getByTestId('open-node')).toHaveText('在世界中打开');
  await page.getByTestId('open-node').click();
  await expect(page.getByTestId('reader-title')).toHaveText('端到端测试文章二');
});

test('discovers a website feed, separates retained folders from stars and focuses the reader', async ({
  page,
}, testInfo) => {
  await page.route('https://feeds.example.com/blog', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<link rel="alternate" type="application/rss+xml" href="/test.xml">',
    }),
  );
  await page.route('https://feeds.example.com/test.xml', (route) =>
    route.fulfill({ status: 200, contentType: 'application/rss+xml', body: FEED_BODY }),
  );
  await page.route('https://feeds.example.com/bilibili/user/video/517327498', (route) =>
    route.fulfill({ status: 503, body: 'unavailable' }),
  );
  await openWorld(page);
  await page.getByTestId('add-source-url').fill('https://feeds.example.com/blog');
  await page.getByTestId('add-source-submit').click();
  await expect(page.getByTestId('source-row').filter({ hasText: FEED_TITLE })).toBeVisible();
  await expect(page.getByText('B 站投稿 · RSSHub', { exact: true })).toHaveCount(0);
  await page.getByText('批量订阅 / RSSHub', { exact: true }).click();
  await page.getByRole('textbox', { name: 'RSSHub 服务地址' }).fill('https://feeds.example.com');
  await page
    .getByRole('textbox', { name: '批量订阅地址' })
    .fill(
      'rsshub://bilibili/user/video/517327498\nhttps://feeds.example.com/test.xml\nhttps://feeds.example.com/test.xml',
    );
  await page.getByRole('button', { name: '批量导入' }).click();
  await expect(page.getByTestId('bulk-feed-result')).toHaveCount(2);
  await expect(
    page.getByTestId('bulk-feed-result').filter({ hasText: 'HTTP 503' }),
  ).toHaveAttribute('data-success', 'false');
  await expect(
    page.getByTestId('bulk-feed-result').filter({ hasText: FEED_TITLE }),
  ).toHaveAttribute('data-success', 'true');
  await page.getByRole('button', { name: '保留失败地址' }).click();
  await expect(page.getByRole('textbox', { name: '批量订阅地址' })).toHaveValue(
    'rsshub://bilibili/user/video/517327498',
  );
  await page.getByText('批量订阅 / RSSHub', { exact: true }).click();

  await page.getByRole('button', { name: '留存', exact: true }).click();
  await page.getByRole('textbox', { name: '新建留存文件夹名称' }).fill('研究待读');
  await page.getByRole('button', { name: '新建留存文件夹' }).click();
  await expect(page.getByRole('combobox', { name: '留存文件夹' })).toContainText('研究待读');
  await page.getByRole('button', { name: /全部订阅/ }).click();
  await page
    .getByTestId('feed-item')
    .filter({ hasText: '端到端测试文章一' })
    .getByRole('button', { name: /端到端测试文章一/ })
    .click();
  await expect(page.getByTestId('reader-title')).toBeVisible();
  await expect(
    page.getByRole('combobox', { name: '书房空间' }).locator('option:checked'),
  ).toHaveText('研究待读');
  await page.getByTestId('save-to-library').click();
  await expect(page.getByTestId('save-to-library')).toContainText('加入空间');
  await expect(page.getByTestId('toggle-saved')).toHaveText('收藏');
  await page.getByRole('button', { name: '沉浸阅读', exact: true }).click();
  await expect(page.locator('.world-pane--sources')).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('world-focus.png') });
  await page.keyboard.press('Escape');
  await expect(page.locator('.world-pane--sources')).toBeVisible();
  await page.getByRole('button', { name: '留存', exact: true }).click();
  await expect(page.getByTestId('retained-reference')).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('world-retained.png') });
  await page
    .getByTestId('retained-reference')
    .getByRole('button', { name: /端到端测试文章一/ })
    .click();
  await expect(page.getByTestId('reader-title')).toHaveText('端到端测试文章一');
  await page.evaluate(() => localStorage.setItem('stream.language', 'en'));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sources', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retained', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('world-english.png') });
});

test('subscribes to official content types and consumes their entries in separate views', async ({
  page,
}, testInfo) => {
  const youtubeId = 'UCYO_jab_esuFRV4b17AJtAw';
  const youtubeUrl = 'https://www.youtube.com/feeds/videos.xml?channel_id=' + youtubeId;
  const arxivUrl = 'https://rss.arxiv.org/atom/cs.AI';
  const podcastUrl = 'https://feeds.example.com/podcast.xml';
  await page.route(youtubeUrl, (route) =>
    route.fulfill({
      contentType: 'application/atom+xml',
      body: '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><title>Math Video</title><entry><id>yt:video:test</id><title>视频样例</title><link rel="alternate" href="https://www.youtube.com/watch?v=test"/><media:group><media:description>视频说明</media:description></media:group></entry></feed>',
    }),
  );
  await page.route(arxivUrl, (route) =>
    route.fulfill({
      contentType: 'application/atom+xml',
      body: '<feed xmlns="http://www.w3.org/2005/Atom"><title>arXiv AI</title><entry><id>paper:test</id><title>论文样例</title><link rel="alternate" href="https://arxiv.org/abs/1234.5678"/><summary>论文摘要</summary></entry></feed>',
    }),
  );
  await page.route(podcastUrl, (route) =>
    route.fulfill({
      contentType: 'application/rss+xml',
      body: '<rss version="2.0"><channel><title>Math Podcast</title><item><guid>episode</guid><title>播客样例</title><link>https://example.com/episode</link><description>播客简介</description><enclosure url="https://example.com/episode.mp3" type="audio/mpeg"/></item></channel></rss>',
    }),
  );
  await openWorld(page);
  const mode = page.getByRole('combobox', { name: '订阅类型' });
  for (const [kind, value, title] of [
    ['youtube', youtubeId, 'Math Video'],
    ['arxiv', 'cs.AI', 'arXiv AI'],
    ['podcast', podcastUrl, 'Math Podcast'],
  ] as const) {
    await mode.selectOption(kind);
    await page.getByTestId('add-source-url').fill(value);
    await page.getByTestId('add-source-submit').click();
    await expect(page.getByTestId('source-row').filter({ hasText: title })).toBeVisible();
  }
  await page.getByTestId('world-category-video').click();
  await expect(page.getByTestId('feed-item')).toHaveCount(1);
  await page
    .getByTestId('feed-item')
    .getByRole('button', { name: /视频样例/ })
    .click();
  await expect(page.getByRole('link', { name: '观看视频' })).toHaveAttribute(
    'href',
    'https://www.youtube.com/watch?v=test',
  );
  await expect(page.locator('.reader__body')).toContainText('视频说明');
  await page.screenshot({ path: testInfo.outputPath('world-video.png') });
  await page.getByTestId('world-category-podcast').click();
  await expect(page.getByTestId('feed-item')).toHaveCount(1);
  await page
    .getByTestId('feed-item')
    .getByRole('button', { name: /播客样例/ })
    .click();
  await expect(page.getByTestId('world-media-link')).toHaveAttribute(
    'href',
    'https://example.com/episode.mp3',
  );
  await expect(page.getByRole('link', { name: '节目页面' })).toHaveAttribute(
    'href',
    'https://example.com/episode',
  );
  await page.screenshot({ path: testInfo.outputPath('world-podcast.png') });
  await page.getByTestId('world-category-paper').click();
  await expect(page.getByTestId('feed-item')).toHaveCount(1);
  await page
    .getByTestId('feed-item')
    .getByRole('button', { name: /论文样例/ })
    .click();
  await expect(page.getByRole('link', { name: '阅读论文' })).toHaveAttribute(
    'href',
    'https://arxiv.org/abs/1234.5678',
  );
  await expect(page.locator('.reader__body')).toContainText('论文摘要');
  await page.getByTestId('world-category-article').click();
  await expect(page.getByTestId('feed-item')).toHaveCount(3);
  await page.reload();
  await page.getByTestId('world-category-podcast').click();
  await expect(page.getByTestId('feed-item')).toHaveCount(1);
  await page
    .getByTestId('feed-item')
    .getByRole('button', { name: /播客样例/ })
    .click();
  await expect(page.getByTestId('world-media-link')).toHaveAttribute(
    'href',
    'https://example.com/episode.mp3',
  );
});
