import { useState } from 'react';

// 模拟搜索索引数据（真实原型中由 FTS5 预分词索引提供）
const INDEX = [
  {
    id: 'd1',
    title: '流式处理架构设计',
    content: '本文讨论流式数据处理系统的架构设计，包括消息队列和实时计算。',
  },
  {
    id: 'd2',
    title: 'Stream 桌面应用',
    content: 'Stream 是一个本地优先的个人数字环境，支持多设备同步。',
  },
  {
    id: 'd3',
    title: 'RSS 阅读器对比',
    content: 'Folo 和 Inoreader 的对比，重点关注订阅管理和阅读体验。',
  },
  {
    id: 'd4',
    title: '块编辑器选型',
    content: 'Tiptap、Lexical、BlockNote 的许可证和 Markdown 兼容性对比。',
  },
];

// 简单中文搜索（模拟预分词后的匹配）
function search(query: string) {
  if (!query.trim()) return INDEX;
  const q = query.trim().toLowerCase();
  return INDEX.filter(
    (d) =>
      d.title.toLowerCase().includes(q) ||
      d.content.toLowerCase().includes(q) ||
      // 模拟预分词：中文两字词
      (q.length >= 2 && (d.title.includes(q) || d.content.includes(q))),
  );
}

export function SearchPrototype() {
  const [query, setQuery] = useState('');
  const results = search(query);

  return (
    <div>
      <section className="proto-section">
        <h2>搜索验证原型</h2>
        <p className="proto-hint">
          WP6-B 已实测：FTS5 默认分词对中文不可用，预分词（segmentit）+ unicode61 可行。本原型验证
          搜索交互（真实索引在正式重建用 FTS5 + 预分词）。
        </p>
        <input
          className="proto-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索中文（如「流式」「本地」「阅读」）…"
        />
      </section>

      <section className="proto-section">
        <div className="proto-hint">结果（{results.length} 条）</div>
        {results.map((d) => (
          <div key={d.id} className="search-result">
            <div className="search-result__title">{d.title}</div>
            <div className="search-result__content">{d.content}</div>
          </div>
        ))}
        {results.length === 0 && <div className="library-empty">无结果。</div>}
      </section>
    </div>
  );
}
