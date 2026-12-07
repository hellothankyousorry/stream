/**
 * WP6-B Proto-5 补充：中文预分词 + FTS5 验证
 *
 * 验证「写入时用中文分词（segmentit）把中文切成词、空格分隔，再用 unicode61」。
 * 这是解决 FTS5 中文搜索的最可能落地方案。
 */
import { DatabaseSync } from 'node:sqlite';
import pkg from 'segmentit';

const { Segment, useDefault } = pkg;
const segmentit = useDefault(new Segment());

function tokenize(text) {
  // 用 segmentit 分词，结果用空格连接（供 FTS5 unicode61 索引）
  const result = segmentit.doSegment(text, { simple: true });
  return result.join(' ');
}

const docs = [
  {
    id: 1,
    title: '流式处理架构设计',
    content: '本文讨论流式数据处理系统的架构设计，包括消息队列和实时计算。',
  },
  {
    id: 2,
    title: 'Stream 桌面应用',
    content: 'Stream 是一个本地优先的个人数字环境，支持多设备同步。',
  },
  {
    id: 3,
    title: '英文文档 English doc',
    content: 'This is a document about local-first software and synchronization.',
  },
  {
    id: 4,
    title: '中英混合 Mixed 内容',
    content: '关于 React 19 和 Tauri 2 的桌面应用开发，使用 TypeScript 严格模式。',
  },
  { id: 5, title: '专有名词 Folo', content: 'Folo 是由 RSSHub 团队开发的 RSS 阅读器。' },
];

const db = new DatabaseSync(':memory:');
db.exec(`CREATE VIRTUAL TABLE fts USING fts5(title, content, tokenize='unicode61')`);
const insert = db.prepare('INSERT INTO fts (rowid, title, content) VALUES (?, ?, ?)');
for (const d of docs) {
  insert.run(d.id, tokenize(d.title), tokenize(d.content));
}

const queries = [
  '流式',
  '流',
  '本地优先',
  '本地',
  '架构设计',
  '设计',
  'React',
  'Tauri',
  'Folo',
  'RSSHub',
  '同步',
  '多设备',
];

console.log('=== 预分词 + unicode61 测试 ===');
const search = db.prepare('SELECT rowid, title FROM fts WHERE fts MATCH ?');
for (const q of queries) {
  try {
    // 查询时也要对中文分词
    const qTokenized = tokenize(q);
    const rows = search.all(qTokenized);
    console.log(
      `  "${q}" (分词后 "${qTokenized}") -> ${rows.length ? rows.map((r) => r.title).join(', ') : '（无结果）'}`,
    );
  } catch (e) {
    console.log(`  "${q}" -> 错误: ${e.message.split('\n')[0]}`);
  }
}
db.close();

console.log('\n结论：写入时预分词（中文切成词 + 空格）是 FTS5 中文搜索的可行方案');
console.log('代价：写入时需跑分词（性能）、查询时也要分词、分词结果需与原文分离存储');
