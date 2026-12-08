# ADR-0024 — 笔记编辑器选 CodeMirror 6 + KaTeX

> 2026-12 更新：**编辑内核部分已被 [ADR-0028](./0028-note-block-editor.md) 取代**。本 ADR 仍然有效的
> 结论是「Markdown 是唯一规范存储、公式用 KaTeX、`[[Title]]` 是输入简写」；被取代的是「用
> CodeMirror 源码视图作为编辑表面」。保留原文以便追溯当时的取舍。

- 状态：已接受（2026-12）
- 相关：`apps/web/src/notes/`、`docs/OPEN_SOURCE.md` §2.3、`docs/DATA_MODEL.md`（`notes.format = 'markdown'`）

## 背景

Notes 第一阶段的编辑器要同时满足几个看起来互相拉扯的要求：

1. **数学公式要"成熟渲染"**——不是 `$x^2$` 原样躺在正文里，而是读得懂的排版结果。
2. **代码要语法高亮**，附件、图片、内部链接都要能进正文。
3. **存储必须是可迁移、可无损导出的**。笔记正文是 `notes.text` 一个字段（ADR-0003），
   多设备同步、冲突合并、未来的导入导出全建立在它是纯文本之上。
4. **视觉要"轻量、安静、编辑感"**，不引入 SaaS 式卡片和工具栏堆叠。

前三条把候选从"所见即所得（WYSIWYG）编辑器"推到"以 Markdown 为规范存储、按需渲染"的
方向上。真正要做的选型，是在这条路径里挑哪个编辑器内核。

## 决策

**CodeMirror 6** 做编辑内核，**KaTeX** 做数学渲染，**Markdown 作为唯一规范存储**（方案 A）。

- 编辑器是源码视图：正文就是 Markdown 文本，没有第二个"富文本"副本。
- 数学公式在**不聚焦时**由 KaTeX 行内替换渲染（`$…$` 行内、`$$…$$` 块级），
  光标进入公式即恢复源码，见 `apps/web/src/notes/math.ts`。
- `[[Title]]` 是**输入简写**，输入即展开成 `[Title](stream://note/<id>)`，磁盘上从不存双括号。
- 代码块按 fence 语言走 `@codemirror/language-data` 的高亮。

## 候选对比

| 维度          | **CodeMirror 6**                     | Tiptap / ProseMirror     | Milkdown                       |
| ------------- | ------------------------------------ | ------------------------ | ------------------------------ |
| 存储格式      | 你给什么存什么（我们选 Markdown）    | 内部 JSON 文档树         | Markdown（但经 ProseMirror）   |
| 数学公式      | 无内建，接 KaTeX（我们做了行内渲染） | 需插件，成熟度一般       | 有 @milkdown/plugin-math       |
| 代码高亮      | 成熟，fence 按语言                   | 需额外插件               | 复用 CodeMirror 的             |
| 长期可迁移性  | 源码就是纯文本，随时能换内核         | 文档树是私有 schema      | 文档树是私有 schema            |
| 包体积        | 中等（内核 + 语言包按需懒加载）      | 大（ProseMirror 全量）   | 大（ProseMirror + CodeMirror） |
| 复杂度/稳定性 | 低，API 稳定、无隐式状态             | 高，schema/命令/插件体系 | 高，两层内核叠加               |

## 为什么是方案 A（Markdown 存储，非 WYSIWYG）

WYSIWYG（Tiptap / Milkdown）的"所见即所得"是以一个**私有 JSON 文档树**为存储为代价换来的：

- 文档树不是文本，`notes.text` 这个字段就装不下它，要么扩字段、要么改同步模型，
  直接推翻 ADR-0003 的"正文是一个字段"。
- 文档树是编辑器私有的 schema，导出"纯 Markdown"要经过一次可能有损的序列化；
  今天能导出的格式，三年后换内核时未必能一比一还原。
- 冲突合并（LWW）对一段文本有意义，对一个树形结构的"字符 + 标记"没有简单的合并语义。

Markdown 作为规范存储，让正文**始终**是可读、可 diff、可无损导出的纯文本，编辑器只是
一个"把文本显示得更舒服"的视图。这是 Notes 第一阶段的正确取舍：把复杂度留给"渲染层"，
而不是留给"数据层"。

## 为什么是 CodeMirror 6 而不是 Milkdown

Milkdown 最诱人的一点是它**同时**给你 Markdown 存储和 WYSIWYG 编辑，看起来两全。
代价是它把 ProseMirror 和 CodeMirror 两层内核叠在一起：Markdown 解析成 ProseMirror 文档树
去渲染，CodeMirror 只在"源码模式"出现。这带来：

- 两套内核的依赖面与维护面（`AGENTS.md` 的"复用优先"要求我们把依赖面的每一行都记进
  `OPEN_SOURCE.md`，两层内核意味着双倍的记账与升级面）。
- 文档树仍是 ProseMirror 的私有结构，"纯 Markdown 存储"名不副实——渲染和存储之间隔着一层
  转换，导出是否无损取决于插件实现而不是协议。

CodeMirror 6 只有一个职责：把文本编辑好。数学、链接、附件引用都是**我们自己可控的、
有明确语义的**扩展点，不需要在一个文档树 schema 里为每一种语法争取位置。

## 为什么用 KaTeX 而不是 MathJax

- KaTeX 同步渲染、零异步重排，适合"输入即替换"的行内场景（MathJax v3 也能同步但配置更重）。
- 体积与依赖面更小（`docs/OPEN_SOURCE.md` §2.3 已记录）。
- 我们只需要"读得懂"级别的排版，不需要 MathJax 的完整 TeX 语义与可访问性树。

## 后果

- **正文永不包含富文本副本**：`notes.text` 始终是 Markdown，`format` 字段保持 `'markdown'`。
  任何"所见即所得"的诉求都由渲染层满足，不改存储。
- **公式的源码与渲染是同源的**：光标在公式内看到源码、在公式外看到渲染，两者从不出现在
  同一时刻，避免"改渲染结果却改了源码"的歧义。
- **依赖面新增**：`@codemirror/*`（state/view/language/commands/autocomplete/lang-markdown/
  language-data）与 `katex`，全 MIT，见 `OPEN_SOURCE.md` §2.3。主包体积因此增长
  （约 +280 KB gzip），记录在 `PROJECT_STATUS.md`，后续可把编辑器懒加载拆出主包。
- **`[[Title]]` 不是存储格式**：它只在编辑器输入层存在，磁盘上是普通 Markdown 链接。
  反向链接靠扫描正文（`packages/core/src/note-links.ts`）而非额外关系表，见其文件头注释。
