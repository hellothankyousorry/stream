# WP6_DISCOVERY.md — WP6 设计审查与代码架构审计

> 本报告为 WP6（设计/体验共同设计）提供**真实代码审查材料**，不替用户决定视觉方向。
> 所有截图来自真实运行页面（`docs/screenshots/`），非概念图。
> 审查基准：`366c5c9`（WP5 完成），`master` 分支，工作区干净。

## 0. 基线

- Git HEAD：`366c5c9`（`docs: record the Library slice and design system`）
- 分支：`master`；工作区：干净；标签：`wp5-library-complete`（本地，待推送）
- 提交数：79；提交区间见 `git log`
- 远程：**无**（等待用户提供 Private GitHub 仓库地址）

---

## 1. 页面与交互清单

| 模块       | 路由                                         | 页面结构                                   | 核心组件                                                 | 主要用户操作                                                             |
| ---------- | -------------------------------------------- | ------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------ |
| Home       | `#/home`                                     | 单栏 `.page`                               | 问候区、快速捕获框、统计卡、最近笔记、空间一览           | 随手记（⌘/Ctrl+Enter 存为笔记）、点统计卡跳转                            |
| Notes      | `#/notes`（可带 `/<nodeId>`）                | 两栏 `.page--split`（侧栏 + 编辑器）       | `NoteEditor`（CodeMirror 懒加载）、附件行、反向链接      | 新建/选择/编辑笔记、标题与正文自动保存、导入导出、附件、`[[链接]]`、删除 |
| World      | `#/world`（可带 `/<sourceId>:<externalId>`） | 三栏 `.page--triple`（订阅源/文章/阅读器） | 订阅源行、feed 列表、reader（DOMPurify 渲染）、tab 筛选  | 添加/刷新/重命名/删除订阅、读文章（标已读）、收藏、存到书房              |
| Library    | `#/library`（可带 `/<nodeId>`）              | 三栏（空间树/节点列表/inspector）          | `SpaceTreeItem`（递归）、面包屑、节点行、inspector chips | 新建/嵌套/重命名/移动/删除空间、新建笔记、多空间归属、双击打开           |
| AI         | `#/ai`                                       | 单栏                                       | 开关、模式网格、规则列表                                 | 开关 AI、选模式                                                          |
| Connectors | `#/connectors`                               | 单栏                                       | 连接器卡片网格、实例列表                                 | 添加/启停连接器                                                          |
| Sync       | `#/sync`                                     | 单栏（多面板）                             | 账户/设备/恢复短语/撤销面板                              | 建账户、入网、恢复、撤销                                                 |
| Design     | `#/design`                                   | 单栏展示页                                 | token/组件展示                                           | 仅供开发者查看                                                           |

**路由与状态传递**：hash 路由（`lib/router.ts`），`#/route/<arg>` 单段可选参数用于深层链接。
Notes/World/Library 通过 `arg` 接收初始选中 id；状态（选中项）在各自视图的 `useState` 里，
跨视图跳转靠 `navigate(route, arg)` 传递，无全局状态管理器。

---

## 2. 代码架构审查

### 2.1 全局布局组织

- `App.tsx`：`.app` 网格（`rail-width 88px + main`），`Rail` 左侧导航 + `<main>` 按 `route` 条件渲染七个视图。
- 布局由 `styles.css` 的 `.page` / `.page--split`（288px+1fr）/ `.page--triple`（268px+1fr+300px）三个骨架承载。
- 响应式：`≤980px` 三栏降两栏（隐藏 inspector）、`≤720px` rail 到底部 tab 栏、三栏纵向堆叠。

### 2.2 组件边界

- **共享组件只有两个**：`Rail`（导航）与 `icons.tsx`（约 22 个内联 SVG 图标）。
- **其余全部是视图内联组件**：`Library` 内的 `SpaceTreeItem`、`Notes` 内的 `AttachmentRow`、`Home` 内的局部函数。
  没有独立的 Button / Input / List / Chip / Badge 组件文件——这些「组件」只以 CSS 类（`.btn--primary`、
  `.chip`、`.badge`）存在，语义上靠类名约定，而非 React 组件封装。

### 2.3 CSS 与 design token 的实际使用

- **颜色 100% token 化**：全仓（views/components）无一处硬编码 `#hex` 色值，全部走 `var(--ink/--accent/…)`。
- **字体 token 部分使用**：`--font-sans/serif/mono` 已普及；但**新引入的 `--text-*` 排版 scale 只用了 25 次**，
  而 `styles.css` 里仍有 **86 处裸 `font-size: Xrem`**——排版 scale 是「定义 + 少量示范」，未迁移既有组件。
- **间距 token 完全未落地**：`--space-*` 定义后 **0 次使用**，间距仍是各组件内联的 `padding`/`gap` 裸值。

### 2.4 重复组件 / 样式冲突

- 无重复 React 组件（唯一共享是 Rail/icons）。
- 存在**样式层重复**：`.btn--ghost` 出现 26 处、`.empty` 14 处、`.badge` 14 处——同一视觉模式在多处按类名重复组装，
  而非复用组件；一旦要统一改某类控件（如 chip 的圆角），需全局 grep。
- 少量**命名漂移**：`btn--xs`（Library 树内）与 `btn--small`（Notes 工具栏）并存，语义相同。

### 2.5 技术约束（影响整体体验改造）

1. **无独立 Markdown 渲染器**：全文没有 `react-markdown`/`marked`/预览模式。Notes 是纯 CodeMirror 源码视图
   （语法高亮即「排版」），侧栏摘要 `noteExcerpt` 只是纯文本截断。**「阅读态」在当前架构里不存在**——
   读与写是同一个编辑器界面。这是 WP6 最需要明确的产品决策之一。
2. **组件未封装**：按钮/输入/列表只有 CSS 类，没有 React 组件。要做一致化，要么继续靠类名纪律（现状），
   要么抽一层薄组件库——后者是 WP6 的技术决策。
3. **字号/间距迁移量大**：86 处裸字号 + 0 处间距 token 说明「统一排版」是批量迁移，不是改几处。
4. **World 正文靠 DOMPurify 即时 sanitize**，reader 的排版（`reader__content`）是唯一真正渲染富 HTML 的地方，
   与 Notes 的源码视图形成两套「阅读体验」。
5. **CodeMirror 6 内核在主包**（`editor` 已是独立 chunk 但未彻底 tree-shake，见 `OPEN_SOURCE.md` §2.4），
   影响 Notes 的加载体积与改造成本。

---

## 3. 设计系统差距（DESIGN_SYSTEM.md vs 实际）

| 规范项                                           | 状态        | 说明                                                                                        |
| ------------------------------------------------ | ----------- | ------------------------------------------------------------------------------------------- |
| 设计原则（内容优先/编辑式排版/语义色）           | ✅ 已落实   | 颜色全 token、无卡片海洋、衬线正文                                                          |
| 语义色 token（亮/暗成对）                        | ✅ 已落实   | 全仓 0 硬编码色值；暗色靠 `prefers-color-scheme`                                            |
| 三字体系统 + CJK fallback                        | ✅ 已落实   | `--font-sans/serif/mono` 已普及                                                             |
| 排版 scale（`--text-*`）                         | ⚠️ 部分落实 | 定义 + 25 处使用，但 86 处裸字号未迁移                                                      |
| 间距 scale（`--space-*`）                        | ❌ 未落实   | 定义后 0 次使用，间距仍全是裸值                                                             |
| 圆角/边框/阴影 scale                             | ✅ 已落实   | `--radius-*`/`--line`/`--shadow-*` 已普及                                                   |
| 布局（容器/侧栏/主区/阅读区）                    | ✅ 已落实   | `.page` 三种骨架 + 响应式                                                                   |
| 基础组件（按钮/输入/chip/badge/switch）          | ⚠️ 部分落实 | 有 CSS 类但无 React 组件封装；`--xs`/`--small` 命名漂移                                     |
| 状态（hover/focus/disabled/loading/empty/error） | ⚠️ 部分落实 | focus/hover/empty 齐全；**disabled 无文案说明**、loading 仅 boot 页有脉冲、无统一骨架屏     |
| 键盘/焦点/无障碍                                 | ⚠️ 部分落实 | 列表项是 `<button>`、有 `aria-current`/`aria-label`；但**无 roving focus / 列表方向键导航** |
| 设计系统展示页（`#/design`）                     | ✅ 已落实   | 但内容较长需滚动，且仅开发期可见                                                            |
| **规范本身需重新讨论**                           | —           | 见 §5                                                                                       |

---

## 4. 体验问题清单（按影响程度）

### 4.1 产品结构问题（最高影响）

- **P1 · Notes 没有「阅读态」**：读与写是同一个 CodeMirror 源码视图，没有 Markdown 富文本预览。
  对「读回自己的笔记」和「把笔记分享/导出给人看」都是体验缺口。WP6 需决策：要不要一个只读渲染视图。
- **P1 · 两套阅读体验割裂**：World 的 reader 是渲染后的富 HTML（衬线、大标题），Notes 是源码视图（带语法高亮色块）。
  同为「读内容」，观感不一致。

### 4.2 信息架构问题

- **P2 · Library 空间树信息稀疏**：子空间不显示笔记数量，用户无法快速判断内容分布。
- **P2 · Home 下半部留白偏多**：内容上聚，视觉重心偏高（见 `home.png`）。
- **P2 · 选中态语义混淆**：Library 里「选中空间」与「选中节点」都靠颜色高亮，层级关系需靠位置判断。

### 4.3 交互问题

- **P2 · 禁用态无反馈**：`+ 加入` 按钮禁用时无提示，用户不知为何不可点（见 `library-inspector.png`）。
- **P2 · 原生 `<select>` 样式不统一**：Library inspector 的「选择空间」是浏览器默认下拉，与整体语言不符。
- **P3 · 无方向键列表导航**：侧栏列表（空间树/笔记/文章）不支持 ↑↓ 移动、Enter 打开，键盘可达性停留在「Tab 能到」。

### 4.4 视觉表现问题

- **P3 · 占位符文字截断**：World 订阅源输入框「粘贴 RSS / Atom / JSON Feed 地址」被截成「…址」
  （见 `world-reader.png`），输入框宽度不足以容纳完整占位符。
- **P3 · `--xs`/`--small` 命名漂移**：同为小按钮，两套类名。
- **P3 · 设计系统展示页需滚动**：排版 scale / 间距 / 组件状态在首屏之外，展示不完整。

### 4.5 性能与响应式问题

- **P2 · CodeMirror 内核未彻底出主包**：Notes 编辑器体积约 850KB（gzip 279KB），懒加载已做但仍在主构建图内。
- **P3 · 无骨架屏/加载态统一**：除 boot 页外，视图切换无加载反馈（本地优先下多数瞬时，但同步拉取场景会空白）。

---

## 5. 规范本身需重新讨论的点

1. **「排版 scale 是否要强制迁移」**：现在 `--text-*` 是「可选示范」。若 WP6 要统一排版，需决策是否
   把裸字号清零并建立 lint 规则（如 `stylelint` 禁裸 `font-size`），否则 scale 形同虚设。
2. **「间距 scale」是否需要**：`--space-*` 0 使用。要么真正落地并迁移 86+ 处间距，要么从规范里删掉，
   避免「定义了但没用」的假规范。
3. **「组件封装边界」**：规范写的是「组件」，但实现是「CSS 类」。WP6 需明确：继续类名纪律，还是抽
   一层薄 React 组件（Button/Chip/Empty 等）。这决定改造的工作量。
4. **「阅读态」是否入规范**：规范只字未提「只读渲染/预览」，但这是 P1 产品缺口。需补一条产品级决策。

---

## 6. WP6 技术建议

### 适合渐进改造（低风险，可增量）

- 字号迁移：把 86 处裸 `font-size` 逐步替换为 `--text-*` token（纯样式，无逻辑风险）。
- 命名收敛：`--xs`/`--small` 合并、chip/badge 类统一。
- 占位符/禁用态/select 样式：局部 CSS 修复，不动结构。

### 需要重新设计（需先定方向，不能硬改）

- **Notes 阅读态**：这是产品决策（要不要 Markdown 预览/只读视图），需引入渲染器，涉及新组件与
  「读/写」两态的切换设计，**不能**在未定方向前动 Notes 编辑器。
- **两套阅读体验统一**：World reader 与 Notes 的阅读呈现是否要对齐（字体、标题层级、间距），属设计方向。

### 不应轻易改变的底层组件

- **`NoteEditor`（CodeMirror 6 封装）**：存储是纯 Markdown 的核心约束（ADR-0024），编辑器可换视图、
  存储格式不动；不要为「好看」换掉 CodeMirror 或引入富文本对象。
- **`Rail` / 三栏布局骨架（`.page--split`/`.page--triple`）**：是全局信息架构，改动会连锁影响所有视图，
  应在设计方向确定后统一改，而非单点。
- **语义色 token**：已 100% 落实且正确，是良好基础，不应回退为硬编码。

---

## 7. 截图索引（均来自真实运行页面）

| 截图              | 路径                                     | 说明                                          |
| ----------------- | ---------------------------------------- | --------------------------------------------- |
| Home              | `docs/screenshots/home.png`              | 问候区 + 统计卡 + 最近笔记 + 空间一览         |
| Notes 编辑态      | `docs/screenshots/notes-editing.png`     | CodeMirror 源码视图 + 工具栏                  |
| Notes 阅读态      | `docs/screenshots/notes-reading.png`     | 与编辑态同一界面（**无独立阅读态**，见 §4.1） |
| World 来源列表    | `docs/screenshots/world-sources.png`     | 订阅源 + 文章列表                             |
| World 文章列表    | `docs/screenshots/world-articles.png`    | 文章列表 + tab 筛选                           |
| World 阅读器      | `docs/screenshots/world-reader.png`      | 富 HTML 正文渲染 + 操作按钮                   |
| Library 空间树    | `docs/screenshots/library-tree.png`      | 空间树嵌套 + 新建输入                         |
| Library Inspector | `docs/screenshots/library-inspector.png` | 节点详情 + 所在空间 + 加入空间                |
| Design System     | `docs/screenshots/design-system.png`     | 色板 + 字体 + 排版 scale（首屏）              |

---

## 8. 未执行项目及原因

- **推送 GitHub**：未执行——无远程仓库，等待用户提供 Private 仓库地址（Part A 步骤 9-10）。
- **修改任何 UI / 重构 / 引入框架 / 定视觉方向 / 开始 WP6 实现**：按任务约束未执行。
- **质量门禁全量复跑**：仅跑了 format/lint/typecheck（用于确认基线干净）；unit/sync/E2E/Rust/build
  的完整数字沿用 WP5 收尾记录（383/170/9/29 passed），本阶段未改动产品代码，无需重跑全部门禁。
