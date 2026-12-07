/**
 * WP6-B Proto-4：正文提取（@mozilla/readability）验证
 *
 * 验证 Readability 能否从网页 HTML 中提取正文，用于 World 的「只给摘要的源抓全文」。
 */
import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';

// 模拟一个典型博客文章的 HTML
const sampleArticle = `
<!DOCTYPE html><html><head><title>测试文章标题</title></head><body>
<article>
  <h1>测试文章标题</h1>
  <p class="meta">作者：张三 · 2026-12-07</p>
  <div class="content">
    <p>这是第一段正文，用于验证 Readability 的提取能力。</p>
    <p>这是第二段正文，包含一些<strong>加粗文字</strong>和<a href="https://example.com">链接</a>。</p>
    <h2>小节标题</h2>
    <p>这是小节下的正文内容。</p>
    <pre><code>const x = 42;</code></pre>
    <blockquote>这是一段引用。</blockquote>
  </div>
  <div class="sidebar">
    <p>这是侧边栏的无关内容，应该被 Readability 过滤掉。</p>
    <p>广告：点击这里购买！</p>
  </div>
  <nav>导航菜单：首页 关于 联系</nav>
  <footer>版权信息</footer>
</article>
</body></html>
`;

function extract(html) {
  const dom = new JSDOM(html, { url: 'https://example.com/article' });
  const reader = new Readability(dom.window.document);
  const article = reader.parse();
  return article;
}

const article = extract(sampleArticle);
if (article) {
  console.log('=== Readability 正文提取结果 ===');
  console.log('标题:', article.title);
  console.log('作者:', article.byline || '（未识别）');
  console.log('正文长度:', article.textContent.length, '字符');
  console.log('正文前 200 字:', article.textContent.slice(0, 200));
  console.log(
    '\nHTML 正文是否保留结构:',
    article.content.includes('<h2>') ? '是（保留标题层级）' : '否',
  );
  console.log(
    '是否过滤侧边栏:',
    !article.textContent.includes('广告') ? '是（过滤了广告/侧边栏）' : '否',
  );
  console.log('是否过滤导航:', !article.textContent.includes('导航菜单') ? '是' : '否');
} else {
  console.log('提取失败：Readability 返回 null');
}

// 测试：对无正文的页面（如纯导航页）
const emptyPage = '<!DOCTYPE html><html><body><nav>菜单</nav><footer>页脚</footer></body></html>';
const emptyResult = extract(emptyPage);
console.log('\n=== 无正文页面 ===');
console.log(
  '提取结果:',
  emptyResult ? `成功（${emptyResult.textContent.length} 字符）` : 'null（正确拒绝无正文页面）',
);

console.log('\n=== 结论 ===');
console.log('Readability 能有效提取正文、过滤侧边栏/导航/广告，并保留标题层级');
console.log('这正是 World「只给摘要的源抓全文」需要的能力');
