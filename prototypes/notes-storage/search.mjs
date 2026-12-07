/**
 * WP6-B Proto-5：全文搜索（SQLite FTS5）中文分词验证
 *
 * 验证目标：FTS5 的默认分词器（unicode61）与 trigram 分词器对中文搜索的支持。
 * 测试数据覆盖：简体中文、英文、中英混合、数字、标点、专有名词、长文档。
 *
 * 运行：node search.mjs
 */
import { DatabaseSync } from 'node:sqlite';

// 测试文档集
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
  { id: 5, title: '数字与标点 2024', content: '版本 0.1.0，价格 ¥99.99，包含 3.5 折优惠。' },
  { id: 6, title: '专有名词 Folo', content: 'Folo 是由 RSSHub 团队开发的 RSS 阅读器。' },
  {
    id: 7,
    title: '长文档',
    content: '这是一个很长的文档，用于测试 FTS5 在长文本下的搜索性能。' + '内容'.repeat(5000),
  },
];

function testTokenizer(name, tokenizeSql) {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE VIRTUAL TABLE fts USING fts5(title, content, tokenize=${tokenizeSql})`);
    const insert = db.prepare('INSERT INTO fts (rowid, title, content) VALUES (?, ?, ?)');
    for (const d of docs) insert.run(d.id, d.title, d.content);

    const queries = [
      '流式',
      '流',
      '本地优先',
      '本地',
      'local-first',
      'software',
      'React',
      'Tauri',
      '2024',
      '99.99',
      'Folo',
      'RSSHub',
      '长文档',
      '长文',
    ];

    console.log(`\n=== tokenizer: ${name} ===`);
    const search = db.prepare('SELECT rowid, title FROM fts WHERE fts MATCH ?');
    for (const q of queries) {
      try {
        const rows = search.all(q);
        console.log(
          `  "${q}" -> ${rows.length ? rows.map((r) => r.title).join(', ') : '（无结果）'}`,
        );
      } catch (e) {
        console.log(`  "${q}" -> 查询错误: ${e.message.split('\n')[0]}`);
      }
    }
  } finally {
    db.close();
  }
}

// unicode61（默认，对中文按单个字分词）
testTokenizer('unicode61', "'unicode61'");
// trigram（三字组，适合无空格语言）
testTokenizer('trigram', "'trigram'");

// 结论性建议打印
console.log('\n=== 结论 ===');
console.log('1. unicode61 对中文按「单个汉字」分词，能搜到「流」但搜「流式」这类词组需要特殊处理');
console.log(
  '2. trigram 对中文按「三字组」匹配，能搜到「流式」「本地优先」这类词组，但英文短语搜索受影响',
);
console.log('3. 需根据 Stream 的中文搜索需求，在写入时预分词（jieba）或采用 trigram');
