# ADR-0028 — 笔记编辑器：Tiptap 块编辑 + Markdown 仍是唯一规范存储

- 状态：已接受（2026-12，WP6-C1）
- 相关：`apps/web/src/notes/markdown/schema.ts`、`apps/web/src/notes/blocks/`、`apps/web/src/canvas/`、`docs/DATA_MODEL.md`、ADR-0024（被本 ADR 取代其编辑器选型部分）、ADR-0003（正文是一个字段）

## 背景

Notes 第一阶段（ADR-0024）选了 CodeMirror 6：正文就是 Markdown 源码，公式按需渲染。它证明了
「Markdown 作为规范存储」是对的，也暴露了它的边界：

- **块级交互做不了。** `/` 菜单、块拖拽排序、块类型转换、多块选择，这些都需要一个「块」的
  概念；CodeMirror 的装饰器只能改变文本的呈现，不能把一段文本变成可拖动的对象。
- **阅读体验做不了。** 源码视图里标题、引用、表格都是带标记的文本；阅读模式只能是「同一份
  源码换字体」。
- **表格、任务列表、嵌套列表的输入体验差。** 用户要记住 `| --- |` 和 `- [ ]`。

WP6-C1 要求把 Notes 升级为成熟的块式创作与阅读环境，同时明确要求：不默认 Tiptap 取代
CodeMirror、必须比较三种架构、Markdown 可移植性与现有数据兼容性不得丢失。

## 决策

**采用方案 B：Tiptap（ProseMirror）做编辑表面，Markdown 仍是唯一规范存储。**

- `notes.text` 不变，仍是 Markdown；`notes.format` 仍是 `'markdown'`。没有迁移、没有新字段。
- 编辑器的文档树是**运行时视图**，不是存储格式：每次编辑后 `editor.getMarkdown()` 写回同一个
  字段。磁盘上从来没有第二份「富文本副本」。
- Markdown ⇄ 文档树的双向转换由 `@tiptap/markdown`（`MarkdownManager`）承担，schema 定义在
  `apps/web/src/notes/markdown/schema.ts` 一处，编辑器、阅读视图、导入导出、测试共用。
- 阅读模式是**第二个只读实例**，同一份 schema、同一份 Markdown；不是隐藏工具栏的编辑态。
- 白板是独立实体（`Canvas` + `type='canvas'` 的 `Node`），笔记里只存一个标准 Markdown 图片引用
  `![白板](stream://canvas/<nodeId>)`，不把画布数据塞进正文。

## 三个候选的比较

| 维度          | A. 保留 CodeMirror，增强源码编辑 | **B. Tiptap + Markdown 存储**        | C. 混合：源码/所见即所得双模式       |
| ------------- | -------------------------------- | ------------------------------------ | ------------------------------------ |
| 块交互        | 做不到（无块模型）               | 原生（节点、拖拽、转换）             | 仅 WYSIWYG 侧有                      |
| 阅读体验      | 只能换排版                       | 与编辑同源，可只读                   | 两侧排版要各维护一套                 |
| 存储          | Markdown                         | Markdown（本项目强制）               | Markdown + 两套编辑语义              |
| 转换层        | 无                               | 有，但只有一层且可测试               | 有，且要在两种编辑语义间来回同步     |
| 公式          | KaTeX 行内替换，成熟             | KaTeX + 自定义严格分隔符（见下）     | 两套公式交互                         |
| 表格/任务列表 | 手写输入体验                     | 扩展提供，Markdown 双向              | 两侧都要做                           |
| 依赖面        | 中                               | 大（ProseMirror + lowlight + KaTeX） | 更大（两套内核）                     |
| 维护成本      | 低                               | 中（扩展升级、schema 兼容）          | 高（两条编辑路径都要修 bug）         |
| 迁移/退出成本 | —                                | **低**：换编辑器不动数据             | 中：用户会问「两种模式为什么不一样」 |

**为什么不是 A。** 需求里的块交互不是「锦上添花」：`/` 菜单、块拖拽、块转换是这一阶段的核心
验收项。用装饰器模拟拖拽排序，本质是在文本编辑器上重写一个文档模型，成本高于直接用一个有
文档模型的编辑器。

**为什么不是 C。** 混合架构最诱人的是「源码模式给高级用户」。但它要求同一份 Markdown 在两套
编辑语义之间来回转换：源码模式里改一个 `**`，WYSIWYG 侧要决定这是标记还是字面量；用户在两种
模式间切换时，任何一次有损转换都会变成「我的格式去哪了」。收益是少数高级用户的习惯，成本是
每个格式 bug 都要修两遍。

**为什么不是 Milkdown / 其他 ProseMirror 封装。** 它们同样以 Markdown 为存储，但 Markdown 的
解析/序列化由各自的插件实现，本项目无法控制「哪些语法会被规范化」。Tiptap 的 `@tiptap/markdown`
允许我们把每个节点的 Markdown 行为写在自己的扩展里（公式、表格、任务列表），这是可验证的。

## 数据兼容策略

**规范形式**：`editor.getMarkdown()` 的输出。它不等同于用户原始输入的字节，等价关系是「语义
不变」。已实测并写进测试（`schema.test.ts`，89 项）的四类情况：

1. **完全保真**：标题、段落、粗斜删、行内代码、链接、引用、分隔线、代码块（含语言）、任务列表
   （含勾选态）、嵌套列表、公式源码。
2. **语义保真、格式归一化**：末尾换行不保存；表格列宽补齐、前后各多一个空行；`$$x$$` 单行
   写法变成三行块；`\$` 转义符被去掉（字符内容不变）。
3. **按规则保留为字面文本**：原始 HTML 被转义成实体（`<div>` → `&lt;div&gt;`）。这是有意的：
   笔记不执行 HTML，粘贴网页不能注入脚本；字符不丢，标签不变成元素。
4. **明确不支持**：`$ x $`（分隔符内侧带空格）不视为公式，避免与货币/普通文本混淆；
   `$100$` 不视为公式。

**货币保护**：`$5 和 $10` 曾经被解析成公式并吞掉一个空格。现在行内公式的分隔符规则是
「`$` 后不接空白、`$` 前不接空白、`$` 后不接数字、闭合 `$` 后不接数字」，输入规则与 Markdown
解析共用同一套正则（`STRICT_INLINE_MATH`）。

**归一化的边界**：只在用户真的编辑并保存时发生。打开一条旧笔记、切到阅读模式、刷新页面都
不会写库；因此「打开一次笔记就把它改了」不会发生。

## 存储分层

| 类别             | 位置                               | 是否同步 | 说明                               |
| ---------------- | ---------------------------------- | -------- | ---------------------------------- |
| 用户内容（规范） | `notes.text`（Markdown）           | 是       | 唯一事实来源                       |
| 编辑器内部状态   | 内存（ProseMirror doc）            | 否       | 关闭即丢，可从 Markdown 重建       |
| 白板可编辑数据   | `canvases.document`（JSON 信封）   | 是       | `format/version/elements/appState` |
| 白板预览（派生） | `canvases.document.preview`（SVG） | 是       | 可丢弃，缺失时显示占位而不是报错   |
| 附件字节         | `AppPlatform.attachments`          | 否       | 按 `sha256` 寻址（ADR-0006）       |

`document` 在 schema 层是 `jsonObject`，存储层不知道白板是什么；信封格式与预览上限
（60 KB）定义在 `apps/web/src/canvas/document.ts`。

## 性能

- 编辑器、`@tiptap/markdown`、lowlight、KaTeX 全部走 Notes 路由的懒加载；Excalidraw 只在
  `#/canvas/<id>` 路由加载。
- 构建结果（2026-12，本工作包实测）：主包 1,133 → **686 kB**（gzip 169 kB）；编辑器 chunk
  165 kB；KaTeX 261 kB；Excalidraw 与其 mermaid 依赖在独立 chunk，打开笔记不加载。
- 白板保存：900 ms 防抖 + 「元素没变就不写」，避免鼠标移动产生 op。

## 后果与风险

- **新增依赖面**：`@tiptap/*`（core/pm/react/starter-kit/markdown/table/list/mathematics/
  code-block-lowlight/image/drag-handle/suggestion/extensions）、`lowlight`、`i18next` +
  `react-i18next`、`@excalidraw/excalidraw`。全部 MIT，记录在 `docs/OPEN_SOURCE.md` §2.6。
- **KaTeX 从 0.19.1 降到 0.18.11**：`@tiptap/extension-mathematics` 的 peer 范围是
  `^0.16.4 || ^0.17 || ^0.18`。API 未变，现有 `notes/math.ts` 测试仍通过。
- **React 必须单份**：Excalidraw 的 radix 依赖会带进 React 18，与应用的 19 并存会让所有 hook
  报 "invalid hook call"。已在根 `package.json` 用 `overrides` 锁定 19.3.1，并在 Vite 配
  `resolve.dedupe`。这是一次真实的运行时故障，不是预防性配置。
- **`@tiptap/markdown` 的归一化是黑盒**：它由 `marked` 的词法结果驱动，表格与空行的输出格式
  由扩展决定。测试锁定的是「语义与结构」，不是字节。
- **回退路径**：Markdown 是规范存储，因此换掉编辑器不需要迁移数据；最坏情况是回退到
  CodeMirror 源码编辑（ADR-0024 的实现仍在 git 历史里）。
- **已知缺口**：块级多选、块内拖拽（嵌套列表内）未做；白板内的图片（Excalidraw `files`）
  超过文档上限时会被丢弃并给出提示（见 `PROJECT_STATUS.md`）。
