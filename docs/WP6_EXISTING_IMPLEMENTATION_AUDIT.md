# WP6_EXISTING_IMPLEMENTATION_AUDIT.md — Stream 现有实现全面审计

> 本文档是 WP6-A「竞品对标、能力盘点与重建方案」阶段二产物。
> 以实际代码为依据，不以旧文档推断。审计基准：`master` 分支 HEAD `e6decf7`，工作区干净。
> 所有「已实现」的结论均有对应代码路径或测试；「未实现」的是确实没做的。

---

## 0. 审计方法与基线

审计范围：Notes、World、Library 三个模块的页面、组件、交互、数据模型、Repository/Service、同步、附件、路由、搜索、快捷键、Design System、国际化、测试、Tauri/Web 双环境、第三方依赖。

代码证据来源（本次实际阅读）：

- `apps/web/src/views/Notes.tsx`、`World.tsx`、`Library.tsx`（三个视图完整源码）
- `apps/web/src/notes/editor.tsx`、`math.ts`、`links.ts`（编辑器内核）
- `packages/core/src/entities/library.ts`、`world.ts`（领域模型）
- `packages/core/src/ports.ts`（`StreamStore` 端口）
- `packages/feeds/src/parse.ts`（Feed 解析）
- `packages/db/src/schema.ts`（表结构）
- `docs/ARCHITECTURE.md`、`DATA_MODEL.md`、`OPEN_SOURCE.md`、`ROADMAP.md`、`PROJECT_STATUS.md`

---

## 1. 数据模型与持久层（完整，无差距）

`packages/db/src/schema.ts` 中定义的表（实际 grep 确认）：`space`、`node`、`membership`、`relation`、`note`、`canvas`、`attachment`、`template`、`field_definition`、`field_value`、`source`、`feed_item`、`article_state`、`connector`、`capture`、`setting`。

**结论：数据层完整，所有 WP6 需要的能力在数据模型层都已定义。** 具体：

| 能力       | 数据模型                                                                                       | 状态                  |
| ---------- | ---------------------------------------------------------------------------------------------- | --------------------- |
| 白板       | `canvasSchema`（`document` JSON + `revision`）                                                 | ✅ 已定义，无 UI      |
| 属性/字段  | `fieldDefinitionSchema`（8 种数据类型）+ `fieldValueSchema`                                    | ✅ 已定义，无 UI      |
| 模板       | `templateSchema`（`appliesTo`/`nodeType`/`definition`/`revision`）                             | ✅ 已定义，无 UI      |
| 关系/图谱  | `relationSchema`（`fromNodeId`/`toNodeId`/`kind`/`label`/`weight`）                            | ✅ 已定义，无 UI      |
| 多视图     | `spaceSchema.view`（`mode`/`sorts`/`filters`/`groupBy`/`visibleFields`/`cardField`/`density`） | ✅ 已定义，无 UI      |
| 过滤操作符 | `filterOperatorSchema`（eq/neq/contains/greaterThan/lessThan/isSet/isEmpty）                   | ✅ 已定义，无 UI      |
| 视图模式   | `viewModeSchema`（list/board/gallery/graph/canvas/timeline）                                   | ✅ 已定义，无 UI      |
| 文章引用   | `Node.type = 'article'` + `originRef`（ADR-0027）                                              | ✅ 已实现（存到书房） |

**核心审计发现：Stream 的「能力差距」本质上是 UI 层差距，不是数据层差距。** 领域模型已经为白板、属性、模板、关系、多视图预留了完整的 schema，但 `apps/web/src` 中这些实体**完全没有任何 UI 落地**（grep 确认 `FieldValue`/`Template`/`Relation` 在 views 中零使用）。

---

## 2. Notes 模块审计

### 2.1 现有编辑器能力

| 能力      | 实现                                                    | 证据                                         | 状态 |
| --------- | ------------------------------------------------------- | -------------------------------------------- | ---- |
| 编辑内核  | CodeMirror 6（`markdown` 语言模式）                     | `notes/editor.tsx`                           | ✅   |
| 代码高亮  | `defaultHighlightStyle` + `language-data` 动态加载      | `editor.tsx`                                 | ✅   |
| 数学公式  | KaTeX 行内渲染（`$…$`/`$$…$$`，光标外渲染、光标内源码） | `notes/math.ts`                              | ✅   |
| 内部链接  | `[[Title]]` 简写展开为 `[Title](stream://note/<id>)`    | `notes/links.ts`                             | ✅   |
| 反向链接  | 扫描正文 `linksTo(text, id)`                            | `core/note-links.ts` + `Notes.tsx` backlinks | ✅   |
| 附件/图片 | `prepareAttachment` → 存字节 → 插入 Markdown 引用       | `notes/attachments.ts` + `Notes.tsx`         | ✅   |
| 导入导出  | 单笔记导出 `.md`、Markdown 导入（首行 `#` 作标题）      | `Notes.tsx` onExport/onImport                | ✅   |
| 自动保存  | 600ms debounce + `pending` 合并                         | `Notes.tsx`                                  | ✅   |
| 删除      | `deleteNode`（tombstone）                               | `Notes.tsx`                                  | ✅   |

### 2.2 现有编辑器的局限（关键差距）

| 局限                       | 说明                                                                                       | 影响                              |
| -------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------- |
| **无阅读模式**             | 读与写是同一个 CodeMirror 源码视图，无 Markdown 富文本预览                                 | P1 产品缺口（WP6_DISCOVERY §4.1） |
| **无块结构**               | `Note.text` 是纯 Markdown 字符串，无块级操作（拖拽、嵌套、转换）                           | 对标 Notion 的核心差距            |
| **无 Slash Commands**      | 无 `/` 菜单；只有 Markdown 语言模式的语法高亮                                              | 块编辑器升级的缺失入口            |
| **无表格块/代码块独立 UI** | 依赖 Markdown 源码，无可视化表格编辑                                                       | 对标 Notion 差距                  |
| **编辑器未彻底出主包**     | 已用 `React.lazy` 懒加载（`Notes.tsx` L21），但 `OPEN_SOURCE.md` §2.4 记录内核仍在主构建图 | 体积                              |

### 2.3 升级为块编辑器的关键约束

**必须保留的**（ADR-0024 锁定的核心约束）：

1. `Note.text` 保持 Markdown 原文——存储格式不锁定在编辑器 JSON 里。
2. `[[Title]]` 输入简写、磁盘上是普通 Markdown 链接。
3. 数学公式「不聚焦渲染、聚焦回源码」。

**升级路径的关键判断**：块编辑器的存储格式选择是 WP6 最核心的技术决策。三选一（详见 `WP6_TECHNICAL_DECISIONS.md`）：

- 保持 Markdown 存储 + 块编辑器只做视图（块结构在渲染/编辑时临时解析，落盘仍是 Markdown）；
- 双格式并存（Markdown 为主 + 块 JSON 缓存）；
- 块 JSON 为真相源 + Markdown 仅导入导出（**违背 ADR-0024，需重新决策**）。

---

## 3. World 模块审计

### 3.1 FeedFetcher 真实能力

| 能力           | 实现                                                          | 证据                                   | 状态 |
| -------------- | ------------------------------------------------------------- | -------------------------------------- | ---- |
| RSS/Atom 解析  | `fast-xml-parser` + 归一化层                                  | `feeds/parse.ts`（parseRss/parseAtom） | ✅   |
| JSON Feed 解析 | `parseJsonFeed`                                               | `feeds/parse.ts`                       | ✅   |
| 方言检测       | `detectFeedKind`（不信任 Content-Type）                       | `feeds/parse.ts`                       | ✅   |
| 去重           | `dedupe`（按 externalId）                                     | `feeds/parse.ts`                       | ✅   |
| 抓取接缝       | Web `fetch`（CORS 边界）+ 桌面 Rust `fetch_feed`（SSRF 防护） | `platform/feed-fetch.ts` + ADR-0026    | ✅   |
| HTTP 条件请求  | `etag`/`lastModified`，304 不重复 ingest                      | `world/refresh.ts` + Source 字段       | ✅   |
| HTML 安全渲染  | DOMPurify                                                     | `world/sanitize.ts`                    | ✅   |

### 3.2 数据模型

- `Source`（订阅）：`kind`（rss/atom/jsonfeed/connector）、`url`、`canonicalUrl`、`format`、`etag`/`lastModified`、`lastError`、`fetchIntervalMinutes`。
- `FeedItem`（本地缓存，不进入同步）：`sourceId`+`externalId` 唯一，`contentHtml`、`sourceTitle`/`sourceUrl` 冗余。
- `ArticleState`（进入同步）：`read`/`saved`，id 由 `deterministicId(sourceId:externalId)` 派生（ADR-0025）。
- `Article Reference`：`Node.type='article'` + `originRef`，存到书房不复制正文（ADR-0027）。

### 3.3 现有能力的局限（关键差距）

| 局限                        | 说明                                              | 对标 Folo 差距                 |
| --------------------------- | ------------------------------------------------- | ------------------------------ |
| **无订阅分组**              | `Source` 无分组/文件夹概念                        | Folo 有 Folders/Lists/Inboxes  |
| **无 OPML 导入导出**        | 无                                                | Folo 有                        |
| **无批量已读**              | 只能单篇标已读                                    | Folo 有视图级批量已读          |
| **无图片瀑布流/多媒体布局** | 文章列表单一列表布局                              | Folo 按形态分版式              |
| **无字号/行距调节**         | reader 固定排版                                   | Folo 可调字体字号行距          |
| **无关键词高亮**            | 无 Spotlight                                      | Folo 有                        |
| **无正文提取**              | 只渲染 feed 提供的 contentHtml                    | Folo 自动抓全文（Readability） |
| **无后台定时刷新**          | `fetchIntervalMinutes` 字段已就位，但定时循环未接 | Folo 有                        |

### 3.4 现有同步逻辑是否需要扩展

`ArticleState` 已进入同步（ADR-0025），`FeedItem` 本地缓存不进入同步。**结论：同步逻辑无需扩展**，World 的差距全在 UI 层与「正文提取/定时刷新」这两个 service 能力，不影响同步协议。

---

## 4. Library 模块审计

### 4.1 真实领域模型

- `Space`：可嵌套（`parentId`）、`orderKey` 分数排序、`container`/`workspace`/`view` 三 facet。
- `Node`：`type`（note/article/canvas/attachment/resource/collection）、`origin`/`originRef`、`archivedAt`。
- `Membership`：`(nodeId, spaceId)` 归属，不复制内容。
- `Relation`：有向边（`fromNodeId`/`toNodeId`/`kind`/`label`/`weight`）。
- `Note`（载荷）：`text` Markdown、`wordCount`。
- `Canvas`（载荷）：`document` JSON、`revision`。

### 4.2 已实现的 UI

| 能力       | 实现                                               | 状态 |
| ---------- | -------------------------------------------------- | ---- |
| 空间树     | 递归 `SpaceTreeItem` + 嵌套缩进                    | ✅   |
| 空间操作   | 新建/嵌套/重命名/移动/删除（`moveSpace` 循环防护） | ✅   |
| 多空间归属 | Membership 管理，inspector 加/移空间               | ✅   |
| 面包屑     | `pathTo` 从根到当前空间                            | ✅   |
| 节点列表   | `listNodesInSpace` + 类型图标                      | ✅   |
| 深度链接   | `#/notes/<id>`、`#/world/<ref>`、`#/library/<id>`  | ✅   |
| 文章引用   | `saveArticleToLibrary`（article Node）             | ✅   |

### 4.3 未实现的（数据模型已定义，UI 缺失）

| 能力                                   | 数据模型                          | UI 状态                                       | 对标                |
| -------------------------------------- | --------------------------------- | --------------------------------------------- | ------------------- |
| 双向链接可视化/Backlinks 面板          | `note-links.ts` 扫描 + `Relation` | 仅 Notes 编辑器 footer 有反链列表，Library 无 | Obsidian            |
| Graph View                             | `Relation` 实体                   | 无                                            | Obsidian            |
| Properties 视图                        | `FieldDefinition`/`FieldValue`    | 无                                            | Obsidian/Notion     |
| 多视图（board/gallery/calendar/graph） | `Space.view.mode`                 | 无（只有 list 隐式）                          | Notion              |
| Canvas 白板                            | `canvasSchema`                    | 无                                            | Excalidraw/Obsidian |
| 模板                                   | `templateSchema`                  | 无                                            | Obsidian/Notion     |
| 命令面板/Quick Switcher                | 无对应实体                        | 无                                            | Obsidian/Notion     |
| 搜索                                   | 无（计划 FTS5）                   | 无                                            | 全部竞品            |

---

## 5. 跨模块基础设施审计

### 5.1 搜索

**完全没有实现。** grep 确认 `packages/db`、`packages/core`、`apps/web/src` 中无任何 FTS/search 实现（仅 `icons.tsx` 有一个搜索图标）。`OPEN_SOURCE.md` §3.5 计划用 SQLite FTS5（首选），但未落地。中文分词方案未验证。

### 5.2 国际化（关键新发现）

**完全没有 i18n 框架。** grep 确认 `apps/web/src` 与 `packages` 中无 `i18n`/`useTranslation`/`react-intl`/`lingui`。所有用户界面文案硬编码中文（`未命名笔记`、`自动保存`、`已保存到本机` 等直接写在 JSX 里）。

**这是 WP6 的一个明确差距**：任务要求「UI 必须支持简体中文和英文」，但当前架构完全没有 i18n 基础设施。需要决策：引入 i18n 框架（如 `i18next`/`react-i18next`）还是自建轻量方案。这是「统一设计语言」工作包的前置依赖。

### 5.3 快捷键与键盘交互

| 现状                | 说明                                                  |
| ------------------- | ----------------------------------------------------- |
| CodeMirror 默认键位 | `defaultKeymap` + `historyKeymap` + `indentWithTab`   |
| `[[Title]]` 补全    | `]` 键触发 `resolveOnClose`                           |
| 列表方向键导航      | 无（WP6_DISCOVERY §4.3 P3 缺口：列表不支持 ↑↓/Enter） |
| 全局快捷键          | 无（托盘/全局快捷键明确未实现）                       |

### 5.4 Design System 现状

`docs/DESIGN_SYSTEM.md` + `#/design` 展示页已建立。但 `WP6_DISCOVERY.md` §3 记录了实际落地差距：

- 颜色 100% token 化（无硬编码色值）✅
- 字体 token 普及 ✅
- 排版 scale（`--text-*`）部分落实（86 处裸字号未迁移）⚠️
- 间距 scale（`--space-*`）**0 次使用** ❌
- 基础组件只有 CSS 类（`.btn--ghost` 26 处、`.badge` 14 处重复），无 React 组件封装 ⚠️
- 命名漂移：`btn--xs` 与 `btn--small` 并存 ⚠️

### 5.5 测试现状

- 测试文件共 28 个（`.test.ts`）。
- 单元测试（Vitest）+ 同步专项（`test:sync`）+ 浏览器 E2E（`test:e2e` Playwright）+ 桌面原生（`cargo test`）。
- `PROJECT_STATUS.md` §2 记录：单元 383、同步 170、E2E 9、Rust 29。

### 5.6 Tauri 与 Web 双环境

- `AppPlatform` 接缝（`apps/web/src/platform/`）已收敛平台差异：`createVault`/`database`/`attachments`/`feedFetcher`/`saveBackup`/`saveFile`。
- 桌面 Rust 侧 7 个命令，无业务规则（`ARCHITECTURE.md` 红线）。
- 双环境对 WP6 的影响：**块编辑器、白板、图谱等新 UI 都必须同时跑在 Web 和 Desktop（WebView2）**。Excalidraw 是纯 React 组件（无 SSR 依赖），兼容；但需验证在 WebView2 下的渲染性能。

---

## 6. 受本轮改造影响的兼容性风险识别

| 风险类别         | 具体风险                                                                                            | 严重度 |
| ---------------- | --------------------------------------------------------------------------------------------------- | ------ |
| **数据兼容**     | 块编辑器升级若改变 `Note.text` 的存储格式，历史 Markdown 笔记需迁移                                 | 高     |
| **同步兼容**     | 新实体（Canvas document、FieldValue）进入同步需新 op 类型；`ArticleState` 已有确定性 id，扩展需保持 | 中     |
| **历史数据迁移** | 旧笔记（纯 Markdown）→ 块编辑器读回，必须无损                                                       | 高     |
| **附件迁移**     | 白板内嵌图片需走 `Attachment` 内容寻址，不能复制字节                                                | 中     |
| **离线编辑**     | 块编辑器、白板、图谱都必须在离线可用（local-first）                                                 | 高     |
| **性能**         | Excalidraw、Graph View 在大数据量下的渲染；CodeMirror 内核体积                                      | 中     |
| **安全**         | 白板 JSON、FieldValue 若渲染为 HTML 需 sanitize；World 正文已是 DOMPurify                           | 中     |

**核心不可破坏的约束**（`AGENTS.md` 红线 + ADR）：

1. 不直接删除旧字段；删除是 tombstone。
2. 不静默覆盖用户数据。
3. 双设备同步与历史数据不能被破坏。
4. Markdown 作为 Note 的规范存储（ADR-0024）。
5. 第三方库不得出现在领域模型（`packages/core`）。

---

## 7. 审计总结

**Stream 的核心资产是完整的数据模型 + 同步基础设施 + 平台接缝，这些是 WP6 升级的坚实基础，不应推翻。** 差距集中在：

1. **Notes**：编辑器是「源码视图」，缺块结构、阅读模式、Slash Commands。
2. **World**：缺订阅分组、OPML、批量操作、正文提取、阅读体验调节。
3. **Library**：数据模型（Canvas/FieldValue/Relation/View）已完备，但 UI 全部缺失——白板、属性、图谱、多视图、命令面板、搜索。
4. **全局**：无搜索、无 i18n、无命令面板、Design System 间距 scale 未落地、组件未封装。

这些差距在 `WP6_CAPABILITY_MATRIX.md` 中逐项量化。
