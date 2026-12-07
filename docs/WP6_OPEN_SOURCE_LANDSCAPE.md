# WP6_OPEN_SOURCE_LANDSCAPE.md — 开源项目与技术方案评估

> 本文档是 WP6-A「竞品对标、能力盘点与重建方案」阶段四产物（第一部分）。
> 与 `WP6_TECHNICAL_DECISIONS.md` 配套：本文档评估候选开源项目，后者给出推荐结论。
> 执行 `AGENTS.md` 第 0 节「复用优于重造」：每项候选给出来源、许可证、维护情况、适配性、风险和推荐结论。
> 研究时点：2026-12。版本与许可证以 npm/GitHub 官网为准，落地前需复核。

---

## 1. Notes：块编辑器选型

### 1.1 候选对比总览

| 维度          | BlockNote                                         | Tiptap / ProseMirror               | Lexical                               |
| ------------- | ------------------------------------------------- | ---------------------------------- | ------------------------------------- |
| 定位          | 开箱即用的 Notion 式块编辑器（React）             | 无头富文本框架（基于 ProseMirror） | 可扩展编辑器框架（Meta）              |
| 许可证        | 核心 MPL-2.0；`@blocknote/xl-*` 为 GPL-3.0 或商业 | 核心 MIT；Pro 扩展商业             | MIT                                   |
| 原生数据格式  | Block JSON（`editor.document`，无损）             | ProseMirror JSON（`getJSON()`）    | Lexical EditorState JSON              |
| Markdown 能力 | `blocksToMarkdownLossy` 有损导出                  | `@tiptap/markdown` 双向（beta）    | `@lexical/markdown` 双向，保真最细    |
| React 集成    | `@blocknote/react` 一等，UI 内置                  | `@tiptap/react` 无头               | `@lexical/react` 一等                 |
| 块级能力      | 原生（拖拽/缩进/斜杠菜单/块 toolbar）✅           | 需扩展自建（DragHandle 已 MIT）    | 无内置，需自己定义节点                |
| 维护状态      | 活跃，0.57（~10k stars）                          | 非常活跃，3.x（~39k stars）        | 活跃，0.53/0.54（~24k stars，仍 0.x） |
| 体积（gzip）  | 约 386 KB（含 Mantine UI）                        | 约 145 KB（最小）                  | 约 152 KB（最小）                     |

### 1.2 许可证分析（关键决策因素）

- **Tiptap 核心 + Lexical 是纯 MIT**，最干净。
- **BlockNote 核心 MPL-2.0**：文件级弱 copyleft——改了 BlockNote 源文件须公开改动，但 Stream 应用代码不必开源，可闭源商用。**风险点**：`@blocknote/xl-*`（AI、多列、PDF/DOCX 导出）为 GPL-3.0 或商业，闭源项目用它们须购买 Business（约 $195/月）。
- **ProseMirror 本体 MIT**，但裸用等于自研。

### 1.3 Markdown 兼容性（对 Stream 的决定性因素）

Stream 的核心约束（ADR-0024）：`Note.text` 保持 Markdown 原文。

- **BlockNote**：Markdown 是**有损转换**，不是原生格式。官方明确推荐 Block JSON 存储，Markdown 仅作交换/导出。→ **与 Stream 的 Markdown 规范存储直接冲突。**
- **Tiptap**：`@tiptap/markdown`（3.7.0 起）提供双向 Markdown，但仍标 **beta**，表格单元格只支持单子节点。官方也把 Markdown 定位为「交换格式」，不建议作为唯一存储。
- **Lexical**：`@lexical/markdown` 双向，transformers 可配，CJK 标点（中文场景）处理最细，`@lexical/mdast` 走 mdast 做保真往返。

### 1.4 推荐结论

**见 `WP6_TECHNICAL_DECISIONS.md`。核心判断：三者都不天然满足「Markdown 为真相源 + 块编辑体验」的双重要求，需要自研一层「Markdown ↔ 块」的兼容层。在此前提下，推荐排序为 Tiptap（生态最大、MIT、ProseMirror JSON 通用度最高）> Lexical（Markdown 保真最细，但 0.x 且需自建块行为）> BlockNote（开箱即用但 MPL + Markdown 有损 + 体积大）。**

---

## 2. Whiteboard：Excalidraw 集成评估

### 2.1 直接集成可行性

| 维度                             | 评估                                                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------- |
| 是否可独立模块嵌入 Notes/Library | ✅ 可。`@excalidraw/excalidraw` React 组件，`<Excalidraw onChange={...} />`                         |
| 许可证                           | MIT                                                                                                 |
| 维护状态                         | 活跃，13 万+ Star                                                                                   |
| React 兼容                       | React 18.2 + TypeScript；Stream 是 React 19 + Vite，需验证导入方式（v0.19 起默认导出 + React.lazy） |
| SSR                              | 不支持（Stream 是纯客户端，无此问题）                                                               |
| 体积                             | 较大，需懒加载                                                                                      |

### 2.2 原始文件保存

- `serializeAsJSON(elements, appState, files)` 产出 `{type, version, source, elements, appState, files}` 信封。
- **这是 Stream `Canvas.document` 的规范存储格式**：可迁移、可 diff 的纯 JSON。
- `restore()`/`restoreElements()` 规范化所有外部数据（缺失字段回退、遗留字段迁移）。

### 2.3 与 Node/Space 的引用

- Stream 的 `Canvas` 载荷实体（`nodeId` + `document`）已定义。
- 白板作为 `Node.type='canvas'`，通过 `nodeId` 关联，与 Note 一致。
- 白板内嵌图片走 `files`（base64），需评估与 Stream `Attachment`（内容寻址）的关系——大图片应走 Attachment 而非内嵌 base64。

### 2.4 附件处理

- Excalidraw 的 `files` 字段存 base64 图片。Stream 的 `Attachment` 是内容寻址（sha256 + blobKey）。
- **需评估**：白板内的大图片是内嵌 base64（简单但同步体积大），还是引用 Stream Attachment（复用内容寻址但需写 Excalidraw 的 image 元素 → Attachment 的映射）。

### 2.5 同步

- Excalidraw npm 包不含协作/E2E 加密（那些只在 excalidraw.com）。
- Stream 的白板同步走既有的 `Canvas.document` 字段级同步（document 是一个 JSON 字段，随 op 同步）。
- **风险**：白板 document 是单个大 JSON 字段，字段级 LWW 意味着「两设备同时改同一白板」会整字段冲突。需要评估：白板并发编辑是否可接受 LWW，还是需要正文 CRDT（见 2.6）。

### 2.6 推荐结论

**Excalidraw 是 Library 白板载荷的首选（确认 `OPEN_SOURCE.md` §3.3 的「计划」）。** 理由：MIT、数据是开放 JSON、React 可嵌入、与 `Canvas.document` 模型吻合。需原型验证的：React 19 + Vite 导入、体积懒加载、onChange 节流持久化、白板并发冲突策略。

---

## 3. World：RSS 与内容提取

### 3.1 现有 FeedFetcher 是否足够

**足够。** `feeds/parse.ts` 已用 `fast-xml-parser` 处理 RSS/Atom/JSON Feed，覆盖畸形输入（15 样本测试）。抓取接缝（Web CORS + 桌面 Rust SSRF 防护）已就位。**无需替换解析层。**

### 3.2 可复用的成熟 RSS 项目

| 方案                   | 许可证        | 评估                | 结论                                                            |
| ---------------------- | ------------- | ------------------- | --------------------------------------------------------------- |
| `@mozilla/readability` | Apache-2.0    | 网页正文提取        | **计划**：正文提取（W-09），只在「用户显式触发的单条/单源」路径 |
| OPML 解析              | —（格式简单） | OPML 是简单 XML     | **自研轻量**：`fast-xml-parser` 已可解析，无需新依赖            |
| RSSHub                 | MIT           | 无 Feed 站点转 feed | **不采用为核心**（`OPEN_SOURCE.md` §3.2 已否决）                |

### 3.3 多媒体播放器

原生 `<audio>`/`<video>` 已足够（`OPEN_SOURCE.md` §3.6）。无需引入播放器库。

### 3.4 Newsletter/Connector 设计

`Connector` 实体 + `BUILTIN_CONNECTOR_TYPES`（newsletter/youtube/podcast/webpage/paper）已定义，无实现。Connector 是「新增一个来源 = 新增一个 descriptor + fetch 函数」的扩展点，无需新依赖。

### 3.5 搜索与离线缓存

- 搜索：FTS5（见 §4）。
- 离线缓存：`FeedItem` 已是本地缓存（local-first），无需额外方案。

---

## 4. Library：搜索、图谱、Canvas、查询

### 4.1 搜索引擎

| 方案                  | 许可证             | 评估                             | 结论                                   |
| --------------------- | ------------------ | -------------------------------- | -------------------------------------- |
| SQLite FTS5           | SQLite（公共领域） | 与现有存储同源，无需额外索引服务 | **首选**（`OPEN_SOURCE.md` §3.5 已定） |
| MiniSearch            | MIT                | 纯前端备选                       | 待验证（FTS5 不可用时）                |
| FlexSearch/Orama      | Apache-2.0         | 备选                             | 待验证                                 |
| Meilisearch/Typesense | MIT/GPL（服务端）  | 需要独立服务                     | 不采用（违背零运维）                   |

**中文分词是 FTS5 的关键风险**：SQLite FTS5 默认分词器对中文（无空格分隔）支持差，需要 `simple`/`unicode61` + 额外分词（如 jieba 或 trigram）。需原型验证中文搜索质量。

### 4.2 图谱可视化

| 方案                   | 许可证 | 评估                       | 结论                            |
| ---------------------- | ------ | -------------------------- | ------------------------------- |
| React Flow             | MIT    | 节点图编辑，适合「关系图」 | 待验证（`OPEN_SOURCE.md` §3.3） |
| force-graph / d3-force | MIT    | 力导向图，成熟             | 待验证（Graph View 用）         |
| 自研 Canvas 渲染       | —      | 完全可控但工作量大         | 暂缓                            |

**判断**：Graph View 是「只读力导向图 + 导航」，不需要 React Flow 的编辑能力，`d3-force`（或 `force-graph`）更轻量贴合。需原型验证。

### 4.3 Canvas

两条路线（见 `WP6_COMPETITOR_RESEARCH.md` §5.3）：

- **Excalidraw**（手绘白板）——首选，见 §2。
- **JSON Canvas**（知识卡片画布，Obsidian 开放规范）——作为「知识组织」的格式参考，与 Graph View 一起评估，不单独实现。

### 4.4 查询与属性视图

无需新依赖。`Space.view`（sorts/filters/groupBy）+ `FieldValue` 已定义，UI 落地是自研工作。过滤是谓词树求值（Notion 参考），可直接用 `filterOperatorSchema` 实现。

### 4.5 Markdown 互操作

`Note.text` 已是 Markdown，互操作天然。需补的是「块编辑器 ↔ Markdown 往返」的兼容层（见 §1）。

### 4.6 插件扩展机制

`ROADMAP.md`「不排期」明确「插件市场/第三方连接器 SDK（先让内置连接器稳定）」。本工作包**不评估插件生态**，只保留「能力开关」思想。

---

## 5. 国际化（Shared）

| 方案                           | 许可证 | 评估                         | 结论                       |
| ------------------------------ | ------ | ---------------------------- | -------------------------- |
| i18next + react-i18next        | MIT    | 生态最大、成熟               | 首选                       |
| 自研轻量（翻译字典 + Context） | —      | 零依赖，但缺复数/插值/懒加载 | 备选（若想保持零依赖哲学） |

**判断**：Stream 有「零依赖哲学」（`OPEN_SOURCE.md` §2「没有状态管理库、没有 UI 组件库……没有日期库」），但 i18n 是标准化能力，i18next 的成熟度（复数、插值、命名空间懒加载）远超自研几十行的价值。倾向 i18next，但需评估与「不引入不必要依赖」原则的权衡（详见技术决策）。

---

## 6. 引入新依赖的检查清单结果（重点项）

按 `OPEN_SOURCE.md` §6 清单，对 WP6 将引入的关键依赖做预检：

| 候选                       | 许可证     | 维护 | 侵入领域模型                        | 退出策略                       | 验证   |
| -------------------------- | ---------- | ---- | ----------------------------------- | ------------------------------ | ------ |
| Excalidraw                 | MIT        | 活跃 | 否（`Canvas.document` 是通用 JSON） | 换白板引擎写迁移器             | 需原型 |
| Tiptap/Lexical（块编辑器） | MIT        | 活跃 | 否（若保持 Markdown 存储）          | 编辑器只做视图，换内核不改存储 | 需原型 |
| @mozilla/readability       | Apache-2.0 | 活跃 | 否                                  | 单一职责                       | 需原型 |
| i18next                    | MIT        | 活跃 | 否                                  | 换翻译方案改一个文件           | 需原型 |
| d3-force / force-graph     | MIT        | 活跃 | 否                                  | 图谱只读视图                   | 需原型 |

**所有候选均不侵入 `packages/core`（领域模型）**，这是 `AGENTS.md` 红线的硬约束——第三方库不得出现在领域模型里。
