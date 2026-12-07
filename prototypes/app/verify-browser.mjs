// WP6-B2 浏览器验证脚本 v2：真实加载原型页面，检查各模块渲染，截图
import { chromium } from '@playwright/test';

const BASE = 'http://127.0.0.1:5175';
const SHOT_DIR = 'screenshots';

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(15000);

  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  const results = [];

  // 1. 主页（Notes）
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  results.push(['主页加载', await page.isVisible('.proto-nav')]);

  // 2. Notes 编辑器
  results.push(['Notes 编辑器', await page.isVisible('.notes-editor')]);
  await page.screenshot({ path: `${SHOT_DIR}/notes-editor.png` });

  // 3. Notes 阅读模式切换
  await page.click('text=阅读模式');
  await page.waitForTimeout(800);
  results.push(['Notes 阅读模式', await page.isVisible('.notes-reader')]);
  await page.screenshot({ path: `${SHOT_DIR}/notes-reader.png` });

  // 4. 导出 Markdown
  await page.click('text=编辑模式');
  await page.waitForTimeout(500);
  await page.click('text=导出 Markdown');
  await page.waitForTimeout(800);
  results.push(['Markdown 导出', await page.isVisible('.proto-pre')]);
  await page.screenshot({ path: `${SHOT_DIR}/notes-export.png` });

  // 5. World
  await page.click('text=World 信息流');
  await page.waitForTimeout(800);
  results.push(['World 信息流', await page.isVisible('.world-layout')]);
  await page.screenshot({ path: `${SHOT_DIR}/world.png` });

  // 6. Library Graph
  await page.click('text=Library 进阶');
  await page.waitForTimeout(1500);
  results.push(['Library Graph', await page.isVisible('.graph-svg')]);
  await page.screenshot({ path: `${SHOT_DIR}/library-graph.png` });

  // 7. Library Table
  await page.click('text=Table 视图');
  await page.waitForTimeout(500);
  results.push(['Library Table', await page.isVisible('.library-table')]);
  await page.screenshot({ path: `${SHOT_DIR}/library-table.png` });

  // 8. Canvas（Excalidraw）
  await page.click('text=Canvas 白板');
  await page.waitForTimeout(5000);
  const canvasOk =
    (await page.isVisible('.excalidraw')) ||
    (await page.evaluate(
      () => !!document.querySelector('.excalidraw, canvas, .excalidraw-appearance'),
    ));
  results.push(['Canvas Excalidraw', canvasOk]);
  await page.screenshot({ path: `${SHOT_DIR}/canvas.png` });

  // 9. 搜索
  await page.click('text=搜索验证');
  await page.waitForTimeout(800);
  results.push(['搜索', await page.isVisible('.proto-input')]);
  await page.screenshot({ path: `${SHOT_DIR}/search.png` });

  // 10. i18n 切换
  await page.click('text=国际化');
  await page.waitForTimeout(800);
  results.push(['国际化', await page.isVisible('.proto-section')]);
  await page.screenshot({ path: `${SHOT_DIR}/i18n.png` });

  await browser.close();

  console.log('\n=== WP6-B2 浏览器验证结果 ===');
  let pass = 0;
  for (const [name, ok] of results) {
    console.log(`  [${ok ? 'OK' : 'FAIL'}] ${name}`);
    if (ok) pass++;
  }
  console.log(`\n通过 ${pass}/${results.length}`);

  if (errors.length > 0) {
    console.log('\n=== 浏览器错误 ===');
    [...new Set(errors)].slice(0, 10).forEach((e) => console.log(`  ${e}`));
  } else {
    console.log('\n无浏览器错误');
  }
}

main().catch((e) => {
  console.error('验证脚本失败:', e.message);
  process.exit(1);
});
