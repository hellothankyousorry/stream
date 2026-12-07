import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { Table } from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Mathematics from '@tiptap/extension-mathematics';
import { useState, useCallback } from 'react';

// 一段真实的 Stream 笔记，包含块级公式（这是 WP6-B 发现的唯一硬伤）
const SAMPLE_NOTE = `# 积分计算笔记

## 概述

质能方程 $E=mc^2$ 是行内公式的经典例子。

## 块级公式

$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$

## 待办

- [ ] 验证块级公式往返
- [x] 验证 Markdown 兼容

## 表格

| 方案 | 结果 |
| --- | --- |
| Tiptap | 待验证 |
| 数学扩展 | 待验证 |
`;

export function NotesPrototype() {
  const [mode, setMode] = useState<'edit' | 'read'>('edit');
  const [markdownOutput, setMarkdownOutput] = useState('');
  const [roundtripStatus, setRoundtripStatus] = useState('');

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: false }),
      Markdown,
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      Image,
      Link.configure({ openOnClick: false }),
      Placeholder.configure({ placeholder: '开始写…' }),
      Mathematics,
    ],
    content: SAMPLE_NOTE,
    contentType: 'markdown',
    editorProps: {
      attributes: {
        class: 'notes-editor',
      },
    },
  });

  const exportMarkdown = useCallback(() => {
    if (!editor) return;
    const md = editor.getMarkdown();
    setMarkdownOutput(md);
    // 验证块级公式是否被转义破坏
    const broken = md.includes('\\\\int') || md.includes('\\\\frac') || md.includes('\\\\,');
    setRoundtripStatus(
      broken ? '⚠️ 块级公式反斜杠被转义（问题仍在）' : '✅ 块级公式反斜杠保留完整',
    );
  }, [editor]);

  return (
    <div>
      <section className="proto-section">
        <h2>Notes 块编辑器原型（Tiptap + 数学扩展）</h2>
        <p className="proto-hint">
          验证：Slash 菜单、块拖拽、Markdown 快捷输入、数学公式（行内 + 块级）、阅读模式。
          编辑区输入 <code>/</code> 打开块菜单，输入 <code># </code> 变标题。
        </p>
        <div className="proto-row">
          <button
            className={`proto-btn${mode === 'edit' ? '' : ' proto-btn--ghost'}`}
            onClick={() => setMode('edit')}
          >
            编辑模式
          </button>
          <button
            className={`proto-btn${mode === 'read' ? '' : ' proto-btn--ghost'}`}
            onClick={() => setMode('read')}
          >
            阅读模式
          </button>
          <button className="proto-btn proto-btn--ghost" onClick={exportMarkdown}>
            导出 Markdown
          </button>
        </div>
      </section>

      <section className="proto-section">
        {mode === 'edit' ? (
          <EditorContent editor={editor} className="notes-editor-wrap" />
        ) : (
          <div className="notes-reader">
            {/* 阅读模式：用编辑器的 HTML 输出渲染，展示排版后的内容 */}
            <div
              className="notes-reader__content"
              dangerouslySetInnerHTML={{ __html: editor?.getHTML() ?? '' }}
            />
          </div>
        )}
      </section>

      {markdownOutput && (
        <section className="proto-section">
          <h2>Markdown 导出结果</h2>
          <p
            className={`proto-hint ${roundtripStatus.startsWith('✅') ? 'proto-ok' : 'proto-warn'}`}
          >
            {roundtripStatus}
          </p>
          <pre className="proto-pre">{markdownOutput}</pre>
        </section>
      )}
    </div>
  );
}
