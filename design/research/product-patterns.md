# 产品模式调研与 Stream 映射

调研日期：2026-12-17。优先采用产品官方帮助/平台官方指南。公开帮助页证明产品所支持的模式，不等同于证明该模式适合 Stream；以下适配是设计推断。

## 1. Notion：侧栏渐进组织与页面排版

- 官方侧栏支持无限层级嵌套、展开/折叠、拖放重排、整栏收起和快捷键；各分区可独立隐藏，最近/收藏等快捷入口降低重复导航成本。
- 页面样式提供 Default、Serif、Mono，以及小字和全宽选项。
- 对 Stream 的采用：复刻独立折叠、拖放嵌套和正文宽度/排版偏好；限制 Notes 文件夹为单归属树，避免把 Notion 页树语义误套入 Library 的多 Membership 数据模型。
- 来源：[Notion sidebar](https://www.notion.com/help/navigate-with-the-sidebar)；[Notion page typography/layout](https://www.notion.com/help/customize-and-style-your-content)

## 2. Evernote：快捷入口、标签与跨设备快捷键

- 官方侧栏包括搜索、新建、快捷入口、笔记、任务、文件、模板等；快捷入口可指向笔记、笔记本、标签和保存的搜索。
- 标签支持跨笔记分类；官方快捷键按 macOS/Windows 分别列出，也提供快捷键帮助抽屉。
- 对 Stream 的采用：提供可固定的最近/常用对象和保存查询；快捷键清单可发现、平台分流。标签与树状文件夹分工：文件夹表达主要归属，标签表达多维主题。
- 来源：[Evernote sidebar](https://help.evernote.com/hc/en-us/articles/221189627-Sidebar-and-Navbar-Overview)；[shortcuts](https://help.evernote.com/hc/en-us/articles/209004637-Create-shortcuts)；[tags](https://help.evernote.com/hc/en-us/articles/39651699994003-Tags-overview)；[keyboard shortcuts](https://help.evernote.com/hc/en-us/articles/34296687388307-Keyboard-shortcuts)

## 3. Apple 与 Microsoft：平台字体

- Apple HIG 建议在平台界面使用系统字体与合适的动态字体变体；Microsoft Fluent 以 Segoe 系列为特征，同时说明跨平台场景采用原生系统字体以保持熟悉感。
- 对 Stream 的采用：使用系统栈，不捆绑 San Francisco；macOS/Windows 各自走原生字体，并针对中文、英文混排校验。界面字体和长文阅读模式可分开设置；先默认系统无衬线，Serif 作为后续页面偏好候选。
- 来源：[Apple HIG Typography](https://developer.apple.com/design/human-interface-guidelines/typography)；[Fluent 2 Typography](https://fluent2.microsoft.design/typography/)；[Windows typography](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/typography)

## 4. Stream 的现实约束

- Stream 是本地优先并具备跨设备同步的应用，领域数据语义必须由 Stream 掌握；遵循仓库 ADR-0009 的可替换组件/薄适配层原则。
- Notes 目前是块编辑器，但规范存储仍为 Markdown；UI 设计不能假设任意富文本语义都能无损持久化。
- Library 已有嵌套 Space 与多 Membership；不能把 Notes 的单归属文件夹设计硬套到 Library。
- Canvas 当前为独立节点，笔记通过稳定引用呈现缓存预览；Excalidraw 体积约 48 MB，需按需加载。
- 现有 DESIGN_SYSTEM 将界面设为 Inter 优先、长文用衬线；新的系统字体无衬线建议与之不同，应先做中英混排样稿，确认后再更新代码规范。
- 设置/同步迁移在仓库工作区曾出现未提交改动；路由兼容及 IA 需以 WP7 决策日志和最新 Git 状态核对，不能由实现倒推出用户同意。

## 5. 复刻优先级

| 模式                    | 参考                     | Stream 适配                                     | 风险/验证                                |
| ----------------------- | ------------------------ | ----------------------------------------------- | ---------------------------------------- |
| 独立折叠侧栏与层级展开  | Notion                   | Rail、模块索引、辅助面板各自显隐                | 核对窄屏、键盘焦点与状态记忆             |
| 拖拽嵌套与最近/收藏入口 | Notion、Evernote         | Notes 单归属文件夹；全局快捷入口可指向查询/对象 | 撤销、循环保护、同步顺序                 |
| 标签与保存查询          | Evernote                 | Tag 跨文件夹；查询可组合条件                    | 当前搜索能力是子串匹配，避免虚称语义搜索 |
| 页面排版偏好            | Notion                   | 默认系统无衬线，候选 Serif/Mono 页面样式        | Markdown/Tiptap 映射及中文样稿           |
| 平台原生字体            | Apple HIG、Fluent        | 系统字体栈，不捆绑 Apple 字体                   | Windows/macOS/CJK 实测                   |
| 专业白板嵌入            | 当前 Stream + Excalidraw | 独立实体、上下文嵌入、轻松返回                  | 引用删除与画布生命周期测试               |

## 6. 评估来源

所有竞品页面仅用于观察交互模式；Stream 的产品承诺、隐私、安全与数据生命周期由自身架构和用户决策决定。来源内容可能更新，实施前复核官方页面和当前仓库证据。

## 7. Stream 内部一手研究补充

项目已有 WP6 竞品研究以 Notion、Excalidraw、Folo、Obsidian 为对象，并按用户场景、关键交互、边界、参考价值和官方依据整理。应将该研究与本目录的官方产品指南合并使用，而不是重复从零推断。当前 Stream 约束以 `docs/PRODUCT.md`、ADR、`docs/ROADMAP.md` 和 WP7 `WP7_DECISION_LOG.md` 为准；WP6 旧工作包报告中的状态需重新核验。

WP7 台账已确认：Rail 分组为四个内容环境、AI 独立组、Settings 底部；AI 是跨环境能力入口；Settings 替换内容区；视觉方向为深浅交汇、蓝色主色、Apple 式克制。Settings IA 和旧路由处理仍待用户确认。此处记录用于防止新草案与既有决定冲突；当前对话对 Notes 的新确认继续作为 Notes 页面局部交互补充，不自动替换所有 WP7 决定。

## 8. Obsidian 与 Folo：空间、图谱和阅读器

- Obsidian Canvas 使用开放 JSON Canvas 文件格式；Bases 提供按属性配置多视图、过滤与排序；Properties/Backlinks/Graph/Command Palette 都是独立可发现的核心工具。对 Stream 借鉴属性面板、保存视图、关系可视化和命令入口；不要照搬 Vault 文件即唯一数据模型，因为 Stream 有 SQLite 领域实体、Space/Membership 和跨设备语义。
- Folo 的官方说明强调统一时间线、RSS/Atom/JSON Feed、文件夹/星标/列表、阅读字体和字号/行距偏好，以及多内容类型阅读布局。Stream 可先借鉴清晰的来源列表、未读队列和阅读器排版控制；不复刻 Folo 的云账户前提、RSSHub 任意站点扩展或 AI 自动化，因为 Stream 的产品定义对来源范围、本地优先和自动行为有明确边界。
- Excalidraw 官方文档提供 React 组件扩展点；Stream 应保持其原生绘图工具和独立 Canvas 格式，通过 Stream 外围界面解决命名、嵌入预览、返回上下文，而不是深改第三方工具栏。

官方来源：

- [Obsidian Canvas](https://obsidian.md/help/plugins/canvas)
- [Obsidian Properties](https://obsidian.md/help/properties)
- [Obsidian Bases](https://obsidian.md/help/bases)
- [Obsidian Bases Views](https://obsidian.md/help/bases/views)
- [Obsidian Core Plugins](https://obsidian.md/help/plugins)
- [Folo official GitHub](https://github.com/RSSNext/Folo)
- [Folo App Store listing](https://apps.apple.com/us/app/folo-ai-rss-reader/id6739802604)
- [Excalidraw developer docs](https://docs.excalidraw.com/)
