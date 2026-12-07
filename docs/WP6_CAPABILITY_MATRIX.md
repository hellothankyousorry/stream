# WP6_CAPABILITY_MATRIX.md — 完整能力差距矩阵

> 本文档是 WP6-A「竞品对标、能力盘点与重建方案」阶段三产物。
> 对 Notes、World、Library 三个模块（含 Shared 跨模块能力）建立完整能力清单与差距。
>
> 字段说明：
>
> - **Current Status**：已有 / 部分实现 / 未实现
> - **Evidence**：代码路径、测试或文档依据
> - **Priority**：P0（基础完整性）/ P1（成熟产品体验）/ P2（专业能力与扩展）
> - **Implementation**：自研 / 复用 / 集成 / 暂缓
> - **Data/Sync Impact**：是否影响数据模型 / 同步
>
> A 范围 = 核心与进阶能力都进入研究与规划，不代表同一工作包完成。

---

## 0. 优先级定义

- **P0**：基础完整性。用户日常使用必须可靠，核心工作流闭环。
- **P1**：成熟产品体验。常用进阶功能、重要交互和高价值体验。
- **P2**：专业能力与扩展。复杂查询、自动化、插件、专业工具等。

---

## 1. Notes 能力矩阵

| ID   | Capability                               | Reference       | Current Status | Evidence                                                                       | User Value    | Priority | Implementation                                 | Dependencies  | Data Impact | Sync Impact           | Acceptance Criteria                 |
| ---- | ---------------------------------------- | --------------- | -------------- | ------------------------------------------------------------------------------ | ------------- | -------- | ---------------------------------------------- | ------------- | ----------- | --------------------- | ----------------------------------- |
| N-01 | Markdown 源码编辑                        | Notion/Obsidian | 已有           | `notes/editor.tsx`（CodeMirror 6）                                             | 写作          | P0       | 复用（CodeMirror）                             | —             | 无          | 无                    | 现有 editor 测试通过                |
| N-02 | 数学公式渲染                             | Notion          | 已有           | `notes/math.ts`（KaTeX）                                                       | 写公式        | P0       | 复用（KaTeX）                                  | —             | 无          | 无                    | `$…$`/`$$…$$` 渲染                  |
| N-03 | 内部链接                                 | Obsidian        | 已有           | `notes/links.ts`（`[[Title]]`）                                                | 关联笔记      | P0       | 自研                                           | —             | 无          | 无                    | `[[` 补全 + 反链                    |
| N-04 | 附件/图片                                | Notion          | 已有           | `notes/attachments.ts`                                                         | 插图          | P0       | 自研                                           | —             | 无          | 无                    | 附件 CRUD                           |
| N-05 | 导入导出                                 | Notion/Obsidian | 已有           | `Notes.tsx` onExport/onImport                                                  | 迁移          | P0       | 自研                                           | —             | 无          | 无                    | `.md` 往返                          |
| N-06 | **阅读模式**                             | Notion          | **未实现**     | 无（读写同一源码视图，`WP6_DISCOVERY` P1）                                     | 读回笔记/分享 | **P0**   | 复用（Markdown 渲染器）                        | N-07 块编辑器 | 无          | 无                    | 只读渲染视图可切换                  |
| N-07 | **块编辑器（块结构 + 拖拽嵌套 + 转换）** | Notion          | **未实现**     | `Note.text` 是纯字符串                                                         | 结构化写作    | **P1**   | 待决策（BlockNote/Tiptap/Lexical，见技术决策） | N-06          | **高**      | 无（若保持 Markdown） | 块可拖拽/嵌套/转换，落盘仍 Markdown |
| N-08 | Slash Commands                           | Notion          | 未实现         | 无 `/` 菜单                                                                    | 块类型发现    | P1       | 自研（依赖 N-07）                              | N-07          | 无          | 无                    | `/h1` 变标题等                      |
| N-09 | 表格块                                   | Notion          | 部分           | 无表格 UI，依赖 Markdown 表格                                                  | 表格数据      | P1       | 复用（编辑器 table 扩展）                      | N-07          | 无          | 无                    | 可视化表格编辑                      |
| N-10 | 代码块                                   | Notion          | 部分           | CodeMirror 代码高亮                                                            | 写代码        | P0       | 已有                                           | —             | 无          | 无                    | fence 高亮                          |
| N-11 | 白板嵌入（文档↔白板互引）                | Excalidraw      | 未实现         | `canvasSchema` 已定义，无 UI                                                   | 画图          | P1       | 集成（Excalidraw）                             | LB-04 Canvas  | 无          | 无                    | 笔记内嵌白板，白板内引用笔记        |
| N-12 | 块引用/嵌入（`![[...]]`、`#^block-id`）  | Obsidian        | 未实现         | 无块概念                                                                       | 复用段落      | P2       | 自研                                           | N-07          | 无          | 无                    | 块引用可跳转                        |
| N-13 | 编辑器懒加载出主包                       | —               | 部分           | `Notes.tsx` L21 已 `React.lazy`，但 `OPEN_SOURCE.md` §2.4 记录内核仍在主构建图 | 体积          | P2       | 复用（Vite）                                   | —             | 无          | 无                    | CodeMirror 内核出主包               |

---

## 2. World 能力矩阵

| ID   | Capability                         | Reference        | Current Status | Evidence                                                                              | User Value  | Priority | Implementation                             | Dependencies | Data Impact             | Sync Impact | Acceptance Criteria            |
| ---- | ---------------------------------- | ---------------- | -------------- | ------------------------------------------------------------------------------------- | ----------- | -------- | ------------------------------------------ | ------------ | ----------------------- | ----------- | ------------------------------ |
| W-01 | RSS/Atom/JSON Feed 解析            | Folo             | 已有           | `feeds/parse.ts`                                                                      | 订阅        | P0       | 复用（fast-xml-parser）                    | —            | 无                      | 无          | 15 畸形样本                    |
| W-02 | 抓取（SSRF 防护/超时/大小上限）    | Folo             | 已有           | `platform/feed-fetch.ts` + ADR-0026                                                   | 安全抓取    | P0       | 自研接缝                                   | —            | 无                      | 无          | SSRF 7 测试                    |
| W-03 | HTML 安全渲染                      | Folo             | 已有           | `world/sanitize.ts`（DOMPurify）                                                      | 安全阅读    | P0       | 复用（DOMPurify）                          | —            | 无                      | 无          | 9 测试                         |
| W-04 | 已读/未读/收藏                     | Folo             | 已有           | `ArticleState`（ADR-0025）                                                            | 状态管理    | P0       | 自研                                       | —            | 无                      | 已同步      | 跨设备收敛                     |
| W-05 | 存到书房（Article Reference）      | —（Stream 独有） | 已有           | `saveArticleToLibrary`（ADR-0027）                                                    | 订阅→知识库 | P0       | 自研                                       | —            | 无                      | 无          | 引用不复制正文                 |
| W-06 | **订阅分组（文件夹/标签）**        | Folo             | **未实现**     | `Source` 无分组字段                                                                   | 组织订阅    | **P1**   | 自研                                       | —            | **中**（Source 加字段） | **中**      | 订阅可分组                     |
| W-07 | **OPML 导入导出**                  | Folo             | **未实现**     | 无 OPML 处理                                                                          | 迁移        | P1       | 复用（OPML 解析）                          | —            | 无                      | 无          | OPML 往返                      |
| W-08 | **批量标记已读**                   | Folo             | **未实现**     | 只能单篇                                                                              | 清理积压    | P1       | 自研                                       | —            | 无                      | 无          | 视图级批量已读                 |
| W-09 | **正文提取（Readability）**        | Folo             | **未实现**     | 只渲染 contentHtml                                                                    | 读全文      | P1       | 复用（@mozilla/readability）               | —            | 无                      | 无          | 只给摘要的源可抓全文，失败可见 |
| W-10 | **阅读体验调节（字体/字号/行距）** | Folo             | 未实现         | reader 固定排版                                                                       | 舒适阅读    | P1       | 自研                                       | —            | 无                      | 无          | 字号/行距可调                  |
| W-11 | **关键词高亮（Spotlight）**        | Folo             | 未实现         | 无                                                                                    | 快速定位    | P2       | 自研                                       | —            | 无                      | 无          | 关键词高亮                     |
| W-12 | **图片瀑布流/多媒体布局**          | Folo             | 未实现         | 单一列表布局                                                                          | 视觉浏览    | P2       | 自研                                       | —            | 无                      | 无          | 图片网格视图                   |
| W-13 | 视频/播客内嵌播放                  | Folo             | 部分           | 原生 `<audio>`/`<video>` 计划（`OPEN_SOURCE.md` §3.6）                                | 多媒体      | P2       | 复用（原生）                               | —            | 无                      | 无          | 内嵌播放                       |
| W-14 | **后台定时刷新**                   | Folo             | **未实现**     | `fetchIntervalMinutes` 字段已就位，定时循环未接                                       | 自动更新    | P1       | 自研                                       | —            | 无                      | 无          | 定时自动刷新                   |
| W-15 | Newsletter/扩展来源 Connector      | Folo             | 部分           | `Connector` 实体 + `BUILTIN_CONNECTOR_TYPES`（newsletter/youtube/podcast 等），无实现 | 扩展来源    | P2       | 自研（Connector）                          | —            | 无                      | 无          | Connector 可接入               |
| W-16 | RSSHub/按名称搜索订阅              | Folo             | 未实现         | 只输入 URL                                                                            | 发现订阅    | P2       | 暂缓（`OPEN_SOURCE.md` §3.2 否决核心依赖） | —            | 无                      | 无          | —                              |

---

## 3. Library 能力矩阵

| ID   | Capability                                 | Reference           | Current Status | Evidence                                               | User Value | Priority | Implementation             | Dependencies | Data Impact           | Sync Impact                 | Acceptance Criteria |
| ---- | ------------------------------------------ | ------------------- | -------------- | ------------------------------------------------------ | ---------- | -------- | -------------------------- | ------------ | --------------------- | --------------------------- | ------------------- |
| L-01 | 空间树（嵌套/移动/循环防护）               | Obsidian/Obsidian   | 已有           | `Library.tsx` + `moveSpace`                            | 组织       | P0       | 自研                       | —            | 无                    | 无                          | 空间树操作          |
| L-02 | 多空间归属（Membership）                   | —（Stream 独有）    | 已有           | `attachNodeToSpace`/`detachNodeFromSpace`              | 不复制内容 | P0       | 自研                       | —            | 无                    | 无                          | 多归属              |
| L-03 | 双向链接/反向链接                          | Obsidian            | 部分           | `note-links.ts` 扫描 + Notes footer                    | 关联       | P0       | 自研                       | —            | 无                    | 无                          | 反链列表            |
| L-04 | **Canvas 白板（Excalidraw）**              | Excalidraw/Obsidian | **未实现**     | `canvasSchema` 已定义，无 UI                           | 画图/组织  | **P1**   | 集成（Excalidraw）         | —            | 无（`document` 已有） | **中**（document 进同步）   | 白板存取往返        |
| L-05 | **Graph View（关系图谱）**                 | Obsidian            | **未实现**     | `Relation` 实体已定义，无 UI                           | 发现关联   | P1       | 复用（力导向图库，待评估） | L-03         | 无                    | 无                          | 图谱可视化 + 导航   |
| L-06 | **Properties 属性视图**                    | Obsidian/Notion     | **未实现**     | `FieldDefinition`/`FieldValue` 已定义，无 UI           | 结构化数据 | P1       | 自研（复用实体）           | —            | 无（实体已有）        | **中**（FieldValue 进同步） | 属性编辑 UI         |
| L-07 | **多视图（board/gallery/calendar/graph）** | Notion              | **未实现**     | `Space.view.mode` 已定义，无 UI                        | 多视角     | P1       | 自研（复用 view config）   | L-06         | 无                    | 无                          | 视图切换            |
| L-08 | **过滤/排序/分组**                         | Notion              | **未实现**     | `viewConfigSchema` filters/sorts/groupBy 已定义，无 UI | 查询       | P1       | 自研                       | L-07         | 无                    | 无                          | 过滤排序生效        |
| L-09 | **命令面板/Quick Switcher**                | Obsidian/Notion     | **未实现**     | 无                                                     | 快速导航   | P1       | 自研                       | S-02         | 无                    | 无                          | 快速切换/命令       |
| L-10 | **全文搜索（FTS5）**                       | 全部竞品            | **未实现**     | 无 FTS 实现（`OPEN_SOURCE.md` §3.5 计划）              | 查找       | **P0**   | 复用（SQLite FTS5）        | —            | **中**（FTS 索引表）  | 无                          | 搜索笔记/文章       |
| L-11 | 模板                                       | Obsidian/Notion     | 未实现         | `templateSchema` 已定义，无 UI                         | 复用结构   | P2       | 自研（复用实体）           | —            | 无                    | 无                          | 模板创建            |
| L-12 | 块引用/嵌入                                | Obsidian            | 未实现         | 无块概念                                               | 复用段落   | P2       | 自研                       | N-12         | 无                    | 无                          | 块引用              |
| L-13 | Canvas（JSON Canvas 知识卡片）             | Obsidian            | 未实现         | 无                                                     | 知识组织   | P2       | 待评估（JSON Canvas）      | L-04         | 无                    | 无                          | —                   |

---

## 4. Shared 跨模块能力矩阵

| ID   | Capability                       | Reference | Current Status | Evidence                                          | User Value | Priority | Implementation             | Dependencies | Data Impact | Sync Impact | Acceptance Criteria      |
| ---- | -------------------------------- | --------- | -------------- | ------------------------------------------------- | ---------- | -------- | -------------------------- | ------------ | ----------- | ----------- | ------------------------ |
| S-01 | **国际化（中英文）**             | 全部竞品  | **未实现**     | 无 i18n 框架，文案硬编码中文                      | 双语用户   | **P0**   | 复用（i18next 或自研轻量） | —            | 无          | 无          | 中英文切换               |
| S-02 | **统一交互基础设施（组件封装）** | —         | **未实现**     | 只有 CSS 类（`.btn--ghost` 26 处），无 React 组件 | 一致性     | P1       | 自研（薄组件库）           | S-01         | 无          | 无          | Button/Chip/Empty 等组件 |
| S-03 | 设计 token 落地（间距 scale）    | —         | 部分           | `--space-*` 0 次使用（`WP6_DISCOVERY` §3）        | 一致性     | P1       | 自研（CSS 迁移）           | S-02         | 无          | 无          | 裸字号/间距清零          |
| S-04 | 附件管理（内容寻址）             | —         | 已有           | `Attachment` + blob 传输                          | 文件       | P0       | 自研                       | —            | 无          | 无          | 附件跨设备               |
| S-05 | 深链接                           | —         | 已有           | `#/route/<arg>`                                   | 跳转       | P0       | 自研                       | —            | 无          | 无          | 深度链接                 |
| S-06 | 全局搜索（统一入口）             | 全部竞品  | 未实现         | 无                                                | 查找       | P0       | 复用（FTS5）               | L-10         | 中          | 无          | 跨模块搜索               |

---

## 5. 差距优先级汇总

### P0（基础完整性，必须闭环）

| 能力             | 模块           | 现状   |
| ---------------- | -------------- | ------ |
| 全文搜索（FTS5） | Library/Shared | 未实现 |
| 阅读模式         | Notes          | 未实现 |
| 国际化（中英文） | Shared         | 未实现 |

**这三个 P0 差距是「日常使用是否可靠」的关键**：没有搜索，用户无法在海量笔记里找到内容；没有阅读模式，读笔记的体验不完整；没有 i18n，英文用户完全无法使用。它们应该在 WP6 最早的工作包中落地。

### P1（成熟产品体验，高价值）

块编辑器（Notes）、订阅分组/OPML/正文提取/批量已读/阅读调节（World）、Canvas 白板/Graph View/Properties/多视图/命令面板（Library）、统一组件库/设计 token 落地（Shared）。

### P2（专业能力与扩展）

块引用/嵌入、关键词高亮、多媒体布局、模板、JSON Canvas、RSSHub、Newsletter Connector。

---

## 6. 处理结果说明

每一类能力都有明确处理结果（自研/复用/集成/暂缓/待决策），不存在「因未讨论而遗漏」的项。技术方案的详细评估见 `WP6_OPEN_SOURCE_LANDSCAPE.md` 与 `WP6_TECHNICAL_DECISIONS.md`，实施顺序见 `WP6_IMPLEMENTATION_ROADMAP.md`。
