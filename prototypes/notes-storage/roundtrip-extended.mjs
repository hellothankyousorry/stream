/**
 * WP6-B Proto-1（补充）：加了 Tiptap 扩展后的往返验证
 *
 * 重点验证：任务列表、表格、图片、数学在补全扩展后能否接近无损。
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
      StarterKit,
      Markdown,
      Table.configure({ resizable: true }),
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

const tests = {
  任务列表: '- [ ] 未完成\n- [x] 已完成\n',
  表格: '| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n',
  图片: '![图片描述](https://example.com/image.png)\n',
  链接: '[链接文字](https://example.com)\n',
};

for (const [name, md] of Object.entries(tests)) {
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

// 数学公式：Tiptap 没有官方 math 扩展，验证 KaTeX 语法能否原样保留
console.log('\n=== 数学公式（无官方 math 扩展）===');
try {
  const editor = makeEditor('行内 $E=mc^2$ 和块级：\n\n$$\n\\int_0^1 x dx\n$$\n');
  const out = editor.getMarkdown();
  editor.destroy();
  console.log(`输出: ${JSON.stringify(out.trim())}`);
  console.log('结论: 数学语法 $...$ 被视为纯文本保留还是被转换，取决于 parser 行为');
} catch (e) {
  console.log(`失败: ${e.message}`);
}
