/**
 * WP6-B Proto-1: Notes 块编辑器存储格式往返验证
 *
 * 验证目标：Tiptap 的 `@tiptap/markdown` 双向转换能力，回答关键问题：
 *   "如果 Stream 用块编辑器，但存储仍是 Markdown，哪些内容能无损往返？"
 *
 * 往返链路：Markdown → parse → Tiptap JSON → serialize → Markdown'
 * 比较 Markdown 与 Markdown' 的差异，记录保真度。
 *
 * 运行：node roundtrip.mjs
 */
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';

// 测试文档集：覆盖任务要求的全部内容类型
const testDocs = {
  标题和段落: `
# 一级标题

这是第一段正文。

## 二级标题

这是第二段正文。
`,
  多级列表: `
- 一级列表项
  - 二级列表项
    - 三级列表项
- 另一个一级列表项
`,
  有序列表: `
1. 第一项
2. 第二项
   1. 嵌套项
3. 第三项
`,
  任务列表: `
- [ ] 未完成任务
- [x] 已完成任务
`,
  代码块: '```typescript\nconst x: number = 42;\nconsole.log(x);\n```\n',
  数学公式: '行内公式 $E=mc^2$ 和块级公式：\n\n$$\n\\int_0^1 x^2 dx = \\frac{1}{3}\n$$\n',
  表格: `
| 列A | 列B | 列C |
| --- | --- | --- |
| 1 | 2 | 3 |
| 4 | 5 | 6 |
`,
  引用: '> 这是一段引用文字。\n> 第二行引用。\n',
  图片和附件:
    '![图片描述](https://example.com/image.png)\n\n[附件链接](https://example.com/file.pdf)\n',
  内部链接: '这是一段带 [链接文字](stream://note/abc123) 的文字。\n',
  复杂嵌套: `
- 列表项
  - 嵌套列表
  > 列表里的引用

1. 有序项
   - 无序嵌套

> 引用里的
> - 列表
`,
  加粗斜体行内格式: '这是 **加粗** 和 *斜体* 和 ***加粗斜体*** 和 `行内代码` 和 ~~删除线~~。\n',
  分隔线: '上面\n\n---\n\n下面\n',
};

function roundtrip(markdown) {
  // 用 Tiptap 解析 Markdown → JSON → 序列化回 Markdown
  const editor = new Editor({
    extensions: [StarterKit, Markdown],
    content: markdown,
    contentType: 'markdown',
  });

  // 得到 Tiptap 的内部 JSON（块结构）
  const json = editor.getJSON();
  // 序列化回 Markdown
  const markdownOut = editor.getMarkdown();
  editor.destroy();

  return { json, markdownOut };
}

function normalize(s) {
  // 统一换行、去除首尾空白，便于比较
  return s.trim().replace(/\r\n/g, '\n');
}

let passed = 0;
let partial = 0;
let failed = 0;
const details = [];

for (const [name, md] of Object.entries(testDocs)) {
  try {
    const { markdownOut } = roundtrip(md);
    const a = normalize(md);
    const b = normalize(markdownOut);
    if (a === b) {
      passed++;
      details.push({ name, status: '无损', note: '' });
    } else {
      // 判断是"部分有损"还是"完全失败"
      partial++;
      details.push({ name, status: '有损', note: diffSummary(a, b) });
    }
  } catch (e) {
    failed++;
    details.push({ name, status: '失败', note: e.message });
  }
}

function diffSummary(a, b) {
  // 简单差异提示：哪些行变了
  const al = a.split('\n');
  const bl = b.split('\n');
  const max = Math.max(al.length, bl.length);
  const changes = [];
  for (let i = 0; i < max; i++) {
    if (al[i] !== bl[i]) {
      changes.push(`  -${al[i] ?? '(无)'} → +${bl[i] ?? '(无)'}`);
      if (changes.length >= 3) break;
    }
  }
  return changes.join('\n');
}

console.log('=== Tiptap @tiptap/markdown 往返测试结果 ===\n');
console.log(`无损: ${passed} | 有损: ${partial} | 失败: ${failed}\n`);
for (const d of details) {
  console.log(`[${d.status}] ${d.name}`);
  if (d.note) console.log(d.note);
  console.log('');
}
