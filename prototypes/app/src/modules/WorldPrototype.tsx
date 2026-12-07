import { useState } from 'react';

// 模拟真实 Feed 数据（非生产订阅）
const SOURCES = [
  { id: 's1', name: 'RSSHub 博客', unread: 3 },
  { id: 's2', name: '阮一峰的网络日志', unread: 5 },
  { id: 's3', name: 'Hacker News', unread: 12 },
];

const ARTICLES = [
  {
    id: 'a1',
    source: 'RSSHub 博客',
    title: 'RSSHub 4.0 发布：更快的路由解析',
    summary: '本次更新重构了路由引擎，解析速度提升 40%。',
    time: '2 小时前',
    read: false,
    saved: false,
    hasImage: true,
  },
  {
    id: 'a2',
    source: '阮一峰的网络日志',
    title: '科技爱好者周刊（第 300 期）',
    summary: '本周话题：AI 编程助手的现状与未来。',
    time: '5 小时前',
    read: false,
    saved: true,
    hasImage: false,
  },
  {
    id: 'a3',
    source: 'Hacker News',
    title: 'Show HN: Local-first personal knowledge base',
    summary: 'A discussion on building local-first tools.',
    time: '1 天前',
    read: true,
    saved: false,
    hasImage: false,
  },
];

export function WorldPrototype() {
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'unread' | 'saved'>('all');

  const filtered = ARTICLES.filter((a) => {
    if (filter === 'unread') return !a.read;
    if (filter === 'saved') return a.saved;
    return true;
  });

  const article = ARTICLES.find((a) => a.id === selected) ?? null;

  return (
    <div className="world-proto">
      <section className="proto-section">
        <h2>World 信息流原型</h2>
        <p className="proto-hint">来源列表 + 信息流 + 阅读器三栏结构，蓝灰沉浸式阅读氛围。</p>
      </section>

      <div className="world-layout">
        {/* 来源侧栏 */}
        <aside className="world-pane world-pane--sources">
          <div className="world-pane__title">订阅源</div>
          {SOURCES.map((s) => (
            <div key={s.id} className="world-source">
              <span>{s.name}</span>
              <span className="world-source__unread">{s.unread}</span>
            </div>
          ))}
        </aside>

        {/* 信息流 */}
        <section className="world-pane world-pane--feed">
          <div className="world-tabs">
            {(['all', 'unread', 'saved'] as const).map((f) => (
              <button
                key={f}
                className={`world-tab${filter === f ? ' is-active' : ''}`}
                onClick={() => setFilter(f)}
              >
                {f === 'all' ? '全部' : f === 'unread' ? '未读' : '已收藏'}
              </button>
            ))}
          </div>
          <div className="world-feed">
            {filtered.map((a) => (
              <article
                key={a.id}
                className={`world-article${selected === a.id ? ' is-selected' : ''}${
                  a.read ? ' is-read' : ''
                }`}
                onClick={() => setSelected(a.id)}
              >
                <div className="world-article__meta">
                  <span className="world-article__source">{a.source}</span>
                  <span className="world-article__time">{a.time}</span>
                </div>
                <h3 className="world-article__title">{a.title}</h3>
                <p className="world-article__summary">{a.summary}</p>
                {a.saved && <span className="world-article__badge">已收藏</span>}
              </article>
            ))}
          </div>
        </section>

        {/* 阅读器 */}
        <section className="world-pane world-pane--reader">
          {article ? (
            <article className="world-reader">
              <p className="world-reader__meta">
                {article.source} · {article.time}
              </p>
              <h1 className="world-reader__title">{article.title}</h1>
              <div className="world-reader__body">
                <p>{article.summary}</p>
                <p>
                  这是正文的占位内容。实际原型中，这里会渲染 Feed 提供的 HTML 正文（经 DOMPurify
                  清理），或通过 Readability 提取的全文。
                </p>
                <blockquote>引用示例：本地优先意味着用户拥有自己的数据。</blockquote>
                <pre>
                  <code>{`const read = await fetchArticle(url);`}</code>
                </pre>
              </div>
            </article>
          ) : (
            <div className="world-reader__empty">选择一篇文章开始阅读。</div>
          )}
        </section>
      </div>
    </div>
  );
}
