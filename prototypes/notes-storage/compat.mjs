/**
 * WP6-B Proto-1：现有 Markdown 笔记兼容性验证
 *
 * 验证：Stream 现有的 Markdown 笔记（含 KaTeX 数学、内部链接、附件引用）
 * 通过 Tiptap 双向转换后，是否仍然无损。
 *
 * 这是「现有 Markdown 笔记兼容性」的真实测试，直接回答
 * "块编辑器升级后，历史笔记会不会坏"。
 */
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';

function makeEditor(md) {
  return new Editor({
    extensions: [
      StarterKit.configure({ link: false }), // 避免与 Link 扩展重复
      Markdown,
      Table,
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      Image,
      Link.configure({ openOnClick: false }),
    ],
    content: md,
    contentType: 'markdown',
  });
}

// 模拟 Stream 现有笔记的真实内容（含 KaTeX、内部链接、附件）
const streamRealNotes = {
  '含 KaTeX 行内公式的笔记': '质能方程 $E=mc^2$ 是著名的公式。\n',
  '含 KaTeX 块级公式的笔记': '积分公式：\n\n$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$\n',
  含内部链接的笔记:
    '参考 [另一篇笔记](stream://note/abc-123) 和 [链接文字](stream://note/def-456)。\n',
  含附件引用的笔记: '这是附件 [报告.pdf](stream://attachment/xyz) 的引用。\n',
  综合笔记: `# 会议记录

## 待办
- [ ] 完成原型
- [x] 读文档

## 公式
$f(x) = x^2 + 1$

## 表格
| 任务 | 状态 |
| --- | --- |
| A | 完成 |
| B | 进行中 |

参考 [相关笔记](stream://note/abc)。
`,
};

for (const [name, md] of Object.entries(streamRealNotes)) {
  try {
    const editor = makeEditor(md);
    const out = editor.getMarkdown();
    editor.destroy();
    const same = md.trim() === out.trim();
    console.log(`[${same ? '无损' : '有损'}] ${name}`);
    if (!same) {
      console.log(`  输入: ${JSON.stringify(md.trim())}`);
      console.log(`  输出: ${JSON.stringify(out.trim())}`);
    }
  } catch (e) {
    console.log(`[失败] ${name}: ${e.message}`);
  }
}
