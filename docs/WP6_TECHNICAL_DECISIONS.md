# WP6_TECHNICAL_DECISIONS.md — 技术方案决策

> 本文档是 WP6-A「竞品对标、能力盘点与重建方案」阶段四产物（第二部分）。
> 与 `WP6_OPEN_SOURCE_LANDSCAPE.md` 配套：那份评估候选，这份给出推荐结论与理由。
> 每项决策给出：决策、理由、备选方案、风险、需原型验证的点。

---

## 1. Notes 编辑器：块编辑器的存储格式（最重要决策）

### 1.1 问题

Stream 需要「Notion 式块编辑体验」，但 ADR-0024 锁定了 `Note.text` 存纯 Markdown。块编辑器（BlockNote/Tiptap/Lexical）都以 JSON 文档树为原生格式。**两者如何兼容？**

### 1.2 三个选项

| 选项                                        | 说明                                         | 优点                      | 缺点                                                                      |
| ------------------------------------------- | -------------------------------------------- | ------------------------- | ------------------------------------------------------------------------- |
| A. Markdown 存储 + 块编辑器仅做视图         | 块结构在渲染/编辑时临时解析，落盘仍 Markdown | 完全保留 ADR-0024，零迁移 | 块语义（嵌套/转换）需「Markdown↔块」双向映射，复杂块（表格/多列）映射有损 |
| B. 双格式并存（Markdown 主 + 块 JSON 缓存） | Markdown 是真相源，块 JSON 是性能缓存        | 保留 Markdown，块编辑流畅 | 两份数据需一致，缓存失效/重建复杂                                         |
| C. 块 JSON 为真相源 + Markdown 仅导入导出   | 块编辑器原生                                 | 实现最简                  | **违背 ADR-0024**，Markdown 导出有损，历史笔记需迁移                      |

### 1.3 决策：选项 A（Markdown 存储 + 块编辑器仅做视图）

**理由**：

1. **保留 Stream 领域模型**（WP6 产品原则 3）：`Note.text` 存 Markdown 是核心约束（ADR-0024），可迁移、可 diff、不锁定格式。
2. **历史数据零迁移**：现有笔记（纯 Markdown）直接读回，无需迁移。
3. **对标 Notion 的实质是「编辑体验」而非「存储格式」**：Notion 用块 JSON 是因为它没有 Markdown 兼容诉求；Stream 的诉求恰恰是 Markdown 兼容优先（与 Obsidian 同源）。

**代价与风险**：

- 需要一个「Markdown ↔ 块」的双向兼容层，这是 WP6 Notes 重建的核心技术工作。
- 复杂块（表格、多列、内嵌块）在 Markdown 里表达受限，可能「有损降级」——需要在 UI 上明确提示。

**备选**：若原型验证发现「Markdown↔块」映射成本过高、有损严重，可退化为「B 双格式」或「在 `Note.format` 字段（已有 `markdown`/`richtext` 枚举）基础上扩展块格式」。`noteFormatSchema` 已经预留了 `richtext` 枚举——这是升级的安全阀。

### 1.4 编辑器框架选择

**决策：Tiptap（核心 MIT）为首选，Lexical 为备选。**

理由（详见 `WP6_OPEN_SOURCE_LANDSCAPE.md` §1）：

- Tiptap 生态最大（39k stars、周下载 3200 万）、核心 MIT、ProseMirror JSON 通用度最高、可跨框架。
- 用 `@tiptap/markdown` 做双向（注意 beta 限制）。
- Lexical 的 Markdown 保真最细（CJK 友好），但 0.x + 需自建块行为，作为「若 Tiptap Markdown beta 不满足」的备选。
- BlockNote 不选：Markdown 有损 + MPL-2.0 + 体积大（386KB），与 Markdown 规范存储冲突。

**需原型验证**：Tiptap 的 `@tiptap/markdown` 在「块嵌套 + 表格 + 代码块」场景下的往返保真；「Markdown↔块」兼容层的实现成本。

---

## 2. Notes 阅读模式

**决策：引入 Markdown 只读渲染器，与块编辑器共用「Markdown 渲染」层。**

- 阅读模式 = 只读的 Markdown 富文本渲染（标题、列表、表格、代码高亮、数学、链接）。
- 复用现有 KaTeX（数学）与代码高亮；Markdown 渲染用块编辑器同源的渲染（Tiptap 的 HTML 输出或独立渲染器）。
- 这解决了 `WP6_DISCOVERY` 的 P1 缺口「两套阅读体验割裂」——Notes 阅读模式与 World reader 的排版对齐。

**风险**：Markdown 渲染器与块编辑器的渲染需保持一致（同一份 Markdown，读和写观感一致）。

---

## 3. Whiteboard：Excalidraw 集成

**决策：Excalidraw 作为 Library 的 Canvas 载荷编辑器，`document` 存 `serializeAsJSON` 信封。**

- `Canvas.document`（已定义的 `jsonObjectSchema`）存 Excalidraw 的 `{type, version, elements, appState, files}`。
- 白板作为 `Node.type='canvas'`，通过 `nodeId` 关联，与 Note 一致。
- 导入导出复用 Excalidraw 的 `exportToSvg`/`exportToBlob`/`serializeAsJSON`。

**附件策略**：白板内大图片优先走 Stream `Attachment`（内容寻址），Excalidraw 的 `files` base64 只用于小图标/内嵌。需原型验证「Excalidraw image 元素 ↔ Attachment」的映射。

**并发冲突**：白板 document 是单字段 LWW。两设备同时改同一白板会整字段冲突。**短期接受 LWW**（白板并发编辑是低频场景），长期可评估 Yjs 下沉到白板层（`OPEN_SOURCE.md` §3.4 已有「正文 CRDT」计划）。

---

## 4. World 扩展方案

**决策**：

1. **正文提取**：引入 `@mozilla/readability`，在「用户显式触发的单条/单源」路径，失败可见。
2. **OPML**：自研轻量解析（`fast-xml-parser` 已可解析 OPML，无需新依赖）。
3. **订阅分组**：`Source` 增加分组字段（映射到 Library 的 Space 或独立分组），保持「分组不复制订阅」。
4. **批量已读/阅读调节**：自研（纯 UI 层 + `ArticleState` 批量更新）。
5. **定时刷新**：接入 `fetchIntervalMinutes` 字段的定时循环。

**不引入**：RSSHub（核心依赖否决）、多媒体播放器库（原生足够）、推荐算法（`PRODUCT.md` 非目标）。

---

## 5. Library 领域模型保留策略

**决策：完整保留 Space、Node、Membership、Relation 四大核心实体，不因对标 Obsidian 而改成文件系统模型。**

- Space 仍是「容器 + 工作区 + 视图配置」。
- Membership 仍是「归属不复制」。
- Relation 仍是「有向关系」。
- `Node.type` 已覆盖 `canvas`（白板）、`article`（文章引用）。

**新增的只是 UI 落地**：白板（Canvas 载荷）、属性视图（FieldValue）、图谱（Relation 可视化）、多视图（Space.view）、命令面板、搜索。

**关键保留点**：

- 链接按 node id 寻址（ADR-0003），不照搬 Obsidian 的「文件名寻址 + 重命名自动更新链接」。
- `Note.text` 存 Markdown（ADR-0024），不照搬 Obsidian 的 frontmatter 属性（Stream 用 `FieldValue` 结构化实体替代，属性不进正文）。

---

## 6. 搜索方案

**决策：SQLite FTS5 为首选，中文分词需原型验证。**

- FTS5 与 op log 同库同事务，无需第二套索引一致性维护。
- **中文分词是关键技术风险**：FTS5 默认分词器对中文（无空格）支持差。需原型验证：
  - 方案 A：`unicode61` + 外部分词（jieba/结巴分词，写入时预分词）。
  - 方案 B：trigram 分词（`tokenize='trigram'`），无需分词器但索引体积大。
  - 方案 C：备选 MiniSearch（纯前端，自带 CJK 支持）。

**决策倾向**：先原型验证 FTS5 + trigram（零依赖、无需分词器），若搜索质量/体积不达标，再评估 jieba 或 MiniSearch。

---

## 7. 国际化方案

**决策：引入 i18next + react-i18next（MIT），作为「统一设计语言」的前置。**

理由：

- i18n 是标准化能力，i18next 的复数、插值、命名空间懒加载远超自研价值。
- Stream 的「零依赖哲学」是「不引入不必要依赖」，i18n 是「必要」的（WP6 明确要求中英文）。

**关键约束**（WP6 产品原则）：

- **不得自动翻译或修改用户内容**——i18n 只作用于 UI 文案，绝不触碰 `Note.text`、`Source.title` 等用户数据。
- 语言检测、持久化（`Settings.locale` 已有字段）。

**风险**：现有 100+ 处硬编码中文文案需迁移到翻译字典，是批量工作。需先建立「文案提取 → key → 字典」的流程，再逐模块迁移。

---

## 8. 统一设计语言的技术基础

**决策：抽一层薄 React 组件库（Button/Chip/Badge/Empty/Input 等），替代「纯 CSS 类 + 类名纪律」。**

理由（`WP6_DISCOVERY` §5.3）：

- 现状是「规范写组件，实现是 CSS 类」，`.btn--ghost` 26 处、`.badge` 14 处重复。
- 要统一三模块的交互，必须有一层可复用的组件封装。

**边界**：薄组件库只封装「通用控件」（按钮、输入、chip、badge、empty、loading），**不引入 UI 框架**（如 shadcn/Mantine），保持 Stream 的 Apple-like 定制设计语言。

**设计 token 落地**：把 86 处裸字号、0 处间距 token 迁移到 `--text-*`/`--space-*`，是「统一设计语言」工作包的批量工作。

---

## 9. 需原型验证的清单（按优先级）

| 原型 | 验证内容                                      | 目的                            |
| ---- | --------------------------------------------- | ------------------------------- |
| P1   | Tiptap Markdown 双向 + 块嵌套往返保真         | 决定「Markdown↔块」兼容层可行性 |
| P2   | Excalidraw React 19 + Vite 导入、体积、懒加载 | 决定白板集成成本                |
| P3   | FTS5 中文分词（trigram vs unicode61+jieba）   | 决定搜索方案                    |
| P4   | d3-force / force-graph 图谱渲染性能           | 决定 Graph View 方案            |
| P5   | @mozilla/readability 正文提取质量             | 决定正文提取方案                |
| P6   | i18next 集成与文案迁移流程                    | 决定 i18n 方案                  |

**原型结论未出前，不进入实施**（`AGENTS.md`「关键能力必须做原型验证，不接受 README 说能做到」）。

---

## 10. 决策总结表

| #   | 决策             | 结论                             | 关键理由                   |
| --- | ---------------- | -------------------------------- | -------------------------- |
| D1  | 块编辑器存储格式 | Markdown 存储 + 块编辑器仅做视图 | 保留 ADR-0024，零迁移      |
| D2  | 块编辑器框架     | Tiptap（首选）/ Lexical（备选）  | MIT + 生态 + Markdown 双向 |
| D3  | 阅读模式         | Markdown 只读渲染器              | 解决读写割裂               |
| D4  | 白板             | Excalidraw 集成                  | MIT + 开放 JSON + 可嵌入   |
| D5  | 正文提取         | @mozilla/readability             | 只读全文，失败可见         |
| D6  | 订阅分组         | Source 加分组字段                | 分组不复制                 |
| D7  | 搜索             | FTS5 + 中文分词原型              | 同库同事务                 |
| D8  | 国际化           | i18next                          | 标准化能力，必要依赖       |
| D9  | 组件库           | 薄 React 组件层                  | 统一交互，不引 UI 框架     |
| D10 | 图谱             | d3-force（待验证）               | 只读力导向图               |
| D11 | Library 领域模型 | 完整保留                         | 不因对标改文件系统         |
