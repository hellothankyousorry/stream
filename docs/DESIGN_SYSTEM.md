# DESIGN_SYSTEM.md — Stream Design System v1

> 本文档是 Stream 视觉语言与交互规范的**单一事实来源**。代码里的 token 与组件
> 必须从这里找到依据；新增界面不得发明新的字体大小、颜色或间距。
>
> 可执行载体：`apps/web/src/styles.css` 的 `:root` token，与 `apps/web/src/views/DesignSystem.tsx`
> 的可运行展示页（路由 `#/design`，仅开发期入口，不进主导航）。

## 1. 设计原则

1. **内容是主角，工具让位。** 界面是「读与写」的容器，不是需要被装饰的仪表盘。
   任何只为好看而加的边框、圆角、阴影都是噪音。
2. **编辑式排版气质。** 正文用衬线体、大行高、窄阅读栏；界面用无衬线体、紧凑但有
   呼吸感。让「读一篇」和「用工具」在字体的选择上自然区分。
3. **语义色优先，绝不硬编码。** 颜色只通过语义 token（`--ink`、`--accent`、`--danger`）
   引用，亮暗主题一次切换完成，组件里不出现裸色值。
4. **留白胜于分割线。** 用间距表达层级；只有真正需要「区隔」时才用 1px 的 `--line`。
   不做卡片海洋——面板只在承载独立任务时出现。
5. **允许大胆，但保持可读。** 强调色可以鲜明（松绿），衬线大标题可以有辨识度，但
   对比度始终满足正文可读，动画克制（120–160ms，尊重 `prefers-reduced-motion`）。
6. **工具界面优先内容与操作本身。** 一个操作要么可见可点，要么明确禁用并说明原因。

## 2. 字体系统与中英文排版

三套字体，各有明确职责：

| Token          | 用途               | 栈                                                                                                  |
| -------------- | ------------------ | --------------------------------------------------------------------------------------------------- |
| `--font-sans`  | 界面、列表、控件   | `Inter, -apple-system, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui` |
| `--font-serif` | 正文、长文、大标题 | `Iowan Old Style, 'Songti SC', Georgia, 'Times New Roman', serif`                                   |
| `--font-mono`  | 代码、id、元信息   | `ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas`                                        |

中英文混排策略：

- **中文优先 fallback**：`PingFang SC`（macOS）→ `Hiragino Sans GB` → `Microsoft YaHei`（Windows），
  保证中文字形不落到系统默认的劣化字形。
- **数字与拉丁用 tabular-nums**：统计、id、时间戳等对齐场景统一 `font-variant-numeric: tabular-nums`。
- **英文标题收紧字距**：`letter-spacing: -0.01em ~ -0.02em`；中文标题不动字距（中文加负字距会糊）。
- **衬线正文行高 ≥ 1.75**：长文阅读；界面列表行高 1.55。

### 排版 scale（新规范，替代散落的裸字号）

| Token            | 值      | 用途                           |
| ---------------- | ------- | ------------------------------ |
| `--text-xs`      | 0.72rem | 标签、元信息、badge、时间戳    |
| `--text-sm`      | 0.8rem  | 辅助说明、hint、链接、按钮小字 |
| `--text-base`    | 0.86rem | 列表正文、控件默认             |
| `--text-md`      | 0.95rem | 强调段落、面板标题             |
| `--text-lg`      | 1.05rem | 区块标题、正文（衬线）         |
| `--text-xl`      | 1.3rem  | 页面小标题                     |
| `--text-2xl`     | 1.6rem  | 页面标题 h1                    |
| `--text-display` | 2rem    | 首页/空状态的大标题            |

正文阅读（Reader / 编辑器）单独用 `--text-read: 1.05rem` + 衬线 + 行高 1.78，不受上面的界面 scale 约束。

## 3. 色彩体系与语义色

所有颜色都成对（亮/暗），通过 `@media (prefers-color-scheme: dark)` 切换。

| 语义 | Token           | 亮                    | 暗                      | 用途               |
| ---- | --------------- | --------------------- | ----------------------- | ------------------ |
| 背景 | `--bg`          | `#f7f5f1`（暖纸白）   | `#14130f`               | 页面底色           |
| 背景 | `--bg-raised`   | `#fffdfa`             | `#1c1a16`               | 面板、卡片、激活态 |
| 背景 | `--bg-sunken`   | `#efece6`             | `#100f0c`               | 侧栏、轨道、代码块 |
| 背景 | `--bg-hover`    | `rgba(24,22,19,.045)` | `rgba(255,250,240,.05)` | hover              |
| 背景 | `--bg-active`   | `rgba(24,22,19,.075)` | `rgba(255,250,240,.09)` | active / 选中      |
| 文字 | `--ink`         | `#1b1917`             | `#f2ede4`               | 主文字             |
| 文字 | `--ink-soft`    | `#4b4641`             | `#cdc5b8`               | 次要文字           |
| 文字 | `--ink-muted`   | `#7c746c`             | `#9a9184`               | 弱化文字           |
| 文字 | `--ink-faint`   | `#a49b91`             | `#6f675c`               | 占位、禁用、装饰   |
| 描边 | `--line`        | `rgba(24,22,19,.1)`   | `rgba(255,250,240,.1)`  | 常规分割           |
| 描边 | `--line-strong` | `rgba(24,22,19,.18)`  | `rgba(255,250,240,.2)`  | 强调分割、焦点边框 |
| 强调 | `--accent`      | `#2f6b52`（松绿）     | `#6fbb96`               | 主操作、链接、激活 |
| 强调 | `--accent-ink`  | `#f7faf7`             | `#10231a`               | 强调色上的文字     |
| 强调 | `--accent-soft` | `rgba(47,107,82,.12)` | `rgba(111,187,150,.16)` | 强调色底、选中底   |
| 危险 | `--danger`      | `#a63a2c`             | `#e08272`               | 删除、错误         |

原则：

- 一个界面里强调色只用于「下一步要做的动作」和「当前选中」，不做大面积装饰。
- 危险操作永远是显式文案 + 危险色，不做「安静」的破坏性开关。
- 信息提示（成功/警告）复用 `--accent` 与 `--ink-soft`，不引入新的彩色系统，避免色板爆炸。

## 4. 间距、圆角、边框、阴影

### 间距 scale（4px 基准）

| Token        | 值   | 用途                 |
| ------------ | ---- | -------------------- |
| `--space-1`  | 4px  | 图标与文字的最小间隙 |
| `--space-2`  | 8px  | 相关元素分组         |
| `--space-3`  | 12px | 列表项内间距         |
| `--space-4`  | 16px | 卡片内边距、区块间距 |
| `--space-5`  | 20px | 面板与内容的留白     |
| `--space-6`  | 24px | 大区块之间的呼吸     |
| `--space-8`  | 32px | 页面级留白           |
| `--space-10` | 40px | 阅读区左右留白       |

### 圆角

| Token           | 值    | 用途                   |
| --------------- | ----- | ---------------------- |
| `--radius-sm`   | 7px   | 输入框、树项、图标按钮 |
| `--radius`      | 11px  | 面板、卡片、常规容器   |
| `--radius-lg`   | 16px  | 大面板、捕获框         |
| `--radius-pill` | 999px | 按钮、chip、badge      |

### 边框与阴影

- **边框统一 1px `--line`**；焦点用 2px `--accent`（`:focus-visible`）。
- **阴影只有两档**：`--shadow-sm`（1px 微阴影，激活/浮起）与 `--shadow`（下拉/浮层）。
  不做装饰性重阴影；卡片与背景的层级主要靠 `--bg-raised` 与 `--line` 区分。

## 5. 布局：容器、侧栏、主区、阅读区

```
┌──────┬───────────────────────────────────────────┐
│ rail │  sidebar │  content  │  inspector (可选)  │
│ 88px │  220-288 │  灵活     │  300               │
└──────┴───────────────────────────────────────────┘
```

- **rail**：88px 图标导航，只在窄屏降级为底部 tab 栏。
- **三栏（triple）**：`268px / 1fr / 300px`，用于 Library、World。
- **两栏（split）**：`288px / 1fr`，用于 Notes。
- **单栏阅读**：`max-width 62ch`（正文）、页面 `max-width 1020px`。
- **响应式**：`≤980px` 隐藏 inspector、三栏降两栏；`≤720px` rail 到底部、三栏纵向堆叠。
- 侧栏用 `--bg-sunken` 与主区 `--bg` 区分，不再加额外边框装饰。

## 6. 基础组件

| 组件       | 类                    | 规范                                                                                         |
| ---------- | --------------------- | -------------------------------------------------------------------------------------------- |
| 按钮       | `.btn`                | pill 圆角；`--primary`（实心强调）/ `--ghost`（描边次要）；disabled 降透明度 + `not-allowed` |
| 图标按钮   | `.icon-btn`           | 30×30，`--radius-sm`，hover 出现 `--bg-hover`                                                |
| 输入框     | 统一 `input/textarea` | 1px `--line`，focus 收边框到 `--line-strong`，无外发光                                       |
| 选择器     | `select`              | 同输入框，`--radius-sm`                                                                      |
| 列表       | `.note-row`/`.node`   | 项间距靠 padding，项之间 1px `--line`，hover 微高亮                                          |
| 树         | `.tree__item`         | 缩进 = 10 + depth×14，选中 `--bg-raised` + `--shadow-sm`                                     |
| chip/badge | `.chip`/`.badge`      | pill，`--radius-pill`，弱化信息                                                              |
| 开关       | `.switch`             | 46×27，on 用 `--accent`                                                                      |
| 弹层       | `.callout`/`.notice`  | 左 3px 强调边，信息类用 `--accent-soft`                                                      |

## 7. 状态

每个可交互组件必须覆盖：

- **Hover**：`--bg-hover` 或 `--line-strong`，120ms。
- **Focus**：`:focus-visible` 2px `--accent` 描边 + 2px offset（键盘导航可达，鼠标不闪框）。
- **Active**：`--bg-active` 或轻微 `translateY(0.5px)`。
- **Disabled**：降透明度 + `cursor: not-allowed`，且保留可读文案说明原因。
- **Loading**：`.boot__pulse`（骨架/脉冲）或 `aria-busy`，不阻断已有内容。
- **Empty**：`.empty` 弱化文案 + 明确的下一步引导（「新建」「添加」），不是空白。
- **Error**：`.error` 危险色文案，带可恢复的动作，不静默吞错。

## 8. 键盘、焦点与无障碍

- 所有操作都有键盘等价：Tab 顺序自然，`Enter`/`Space` 触发按钮，列表项是真正的 `<button>`。
- 导航用 `aria-current="page"`，图标按钮必须有 `aria-label`。
- 颜色不是唯一信息载体：状态同时有文字/图标/形状。
- `prefers-reduced-motion: reduce` 下动画时长归零。
- 对比度：正文 `--ink` 对 `--bg` ≥ 4.5:1；弱化文字只用于非关键信息。

## 9. 实施范围与后续

- **本工作包**：正式化 token 与 scale，Library 从第一版采用本规范；新增 `#/design` 展示页。
- **暂不做**：Notes / World 的全面重设计——它们沿用现有实现，后续按本规范逐项对齐。
- **对齐任务清单**（下一批）：
  1. Notes 编辑器 toolbar 与 footer 按新间距/状态规范重排；
  2. World 三栏的 tab 与 reader 元信息用新 scale 统一字号；
  3. 各视图的 `.empty` 状态补「下一步引导」；
  4. 全局按钮 focus-visible 与 disabled 文案审查。
