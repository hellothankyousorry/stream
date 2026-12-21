# COMMANDS.md — 命令注册表与快捷键分发（WP6-C2d）

> **WP10-C2e 运行版本：** 注册项 ui.palette.open 由 App 注入可用入口，绑定 mod+k；Rail 搜索调用同一入口。面板使用 available/dispatch 及 C2 searchNotes。键盘、模态焦点和搜索异步交互见 [WP10-A/B](WP10_AB_UPGRADE.md)。下文旧 C2d 阶段表述作为历史。

> 状态：**基础设施已完成**。命令面板 UI **不存在**（C2e，等 WP7-G 定稿）。
> 本文件记录契约与规则；数值与交互形态由设计分支定义，工程只负责"怎样做到"。

## 1. 它是什么，不是什么

| 是                                      | 不是                                         |
| --------------------------------------- | -------------------------------------------- |
| 一个纯 TypeScript 注册表，无 React 依赖 | 命令面板                                     |
| 一个 window 级 keydown 分发器           | 第二套快捷键系统（编辑器自己的键位不受影响） |
| 未来面板的数据源                        | 面板的渲染、搜索、最近使用                   |

代码在 `apps/web/src/commands/`：`types.ts`（契约）、`registry.ts`（注册与查询）、
`keyboard.ts`（组合键与分发）、`builtins.ts`（现有动作）、`useCommandLayer.ts`（React 接线）。

## 2. 接口契约

```ts
interface Command {
  id: string; // 稳定唯一，点分：`notes.create`
  titleKey: string; // i18n 点路径：`command.notesCreate`
  group: 'navigation' | 'create' | 'view' | 'ai';
  scope: 'global' | 'module';
  when?: (context: CommandContext) => boolean;
  shortcut?: string; // 归一化：`mod+k`
  run(context: CommandContext): Promise<void> | void;
}

interface CommandContext {
  route: Route;
  arg: string | null;
  navigate(route: Route, arg?: string): void;
  mutate<T>(fn: (store: SqlStore) => Promise<T>): Promise<T>;
}
```

三条刻意的设计：

1. **标题是 key 不是字符串**。切语言不需要重新注册；`builtins.test.ts` 断言每个
   `titleKey` 在中英两份字典里都能解析——漏翻译会红，而不是让英文界面里冒出中文。
2. **上下文里没有 store 实例**，只有 `mutate`。命令拿不到 `SqlStore`，也就写不出
   "绕过持久化"的代码；它只能走视图用的同一条路。
3. **没有事件总线、没有插件生命周期**。C2d 只有注册/查询/执行三件事。

## 3. 作用域与可用性

`scope` 决定**快捷键冲突时谁赢**；`when` 决定**此刻是否可用**。两者不重复：

| scope    | 含义               | 约束                                                 |
| -------- | ------------------ | ---------------------------------------------------- |
| `global` | 任何模块都成立     | 无                                                   |
| `module` | 只在某些上下文成立 | **必须提供 `when`**，否则注册时抛 `ModuleScopeError` |

`module` 强制要求 `when`，是因为"没有条件的模块命令"实际是伪装成模块级的全局命令，
会在每个界面里悄悄出现——那正是这类注册表最常见的漏洞。

`available(context)` 每次按当前 context 求值；`when` 抛异常视为不可用，不会让整个面板空白。

## 4. 快捷键分发规则

按顺序判定，任一条命中即停止：

| #   | 规则                                                                                    | 理由                                       |
| --- | --------------------------------------------------------------------------------------- | ------------------------------------------ |
| 1   | `defaultPrevented` → 忽略                                                               | 更靠近 DOM 的一方已经处理，全局层不抢      |
| 2   | `isComposing` → 忽略                                                                    | 输入法组字中，按键是输入不是命令           |
| 3   | 组合键必须含 `mod`（Cmd/Ctrl）或 `alt`                                                  | `Shift+Enter`、`Shift+方向` 是输入         |
| 4   | **没有任何修饰键 → 永不分发**                                                           | 这条把单个字母、`/`、回车全部挡在全局层外  |
| 5   | 焦点在输入框/textarea/select/contenteditable/`.ProseMirror` 内时，**只放行 `mod` 组合** | 编辑器里打字不能触发命令；`mod+k` 必须穿透 |
| 6   | 命中快捷键但 `when` 为假 → 不执行、**不 preventDefault**                                | 不可用的命令不许吞键                       |
| 7   | 没有命中 → 不 preventDefault                                                            | 未接管的快捷键保持浏览器/系统行为          |

`mod` = macOS 的 Cmd、其他平台的 Ctrl（`ctrlKey || metaKey`）。一个 UI，一套绑定。

### 4.1 冲突

- 同一 `id` 重复注册 → `DuplicateCommandError`（不静默覆盖）。
- 同一 scope 内同一组合键 → `ShortcutConflictError`。
- **不同 scope 允许同键**：`resolveShortcut` 先找 `module`，再找 `global`——更具体的上下文赢。

### 4.2 编辑器隔离是两道锁

`mod+k` 穿透、单键不穿透，靠的是**两条独立规则**：规则 4（无修饰键不分发）和规则 5
（可编辑目标内只放行 `mod`）。变异测试验证过：拆掉规则 5，`alt+p` 在输入框里会触发命令
（1 项红）；拆掉规则 4，裸字母会触发（2 项红）。

## 5. 当前注册了什么

| id                                                     | 分组       | 作用域 | 执行的既有入口                                       |
| ------------------------------------------------------ | ---------- | ------ | ---------------------------------------------------- |
| `nav.home` / `nav.notes` / `nav.world` / `nav.library` | navigation | global | `navigate(route)`；已在该路由时不可用                |
| `notes.create`                                         | create     | global | `mutate(store.createNote)` → `navigate('notes', id)` |
| `ui.language.toggle`                                   | view       | global | `setLanguage()`（设备偏好，localStorage）            |

全部走既有入口，没有为注册表新造业务逻辑。

## 6. 刻意没有注册的

| 项                  | 原因                                                             |
| ------------------- | ---------------------------------------------------------------- |
| `mod+k`（打开面板） | 面板不存在。注册一个空命令，等于让 C2e 的交付看起来像修 bug      |
| `/` 斜杠菜单        | 归编辑器本地菜单，全局层不得接管                                 |
| 主题切换            | `settings.theme` 是死字段（从未被读取），待产品确认后再说        |
| 搜索 / 命令面板条目 | C2e 与 WP7-G                                                     |
| 阅读模式、白板等    | 状态在视图内部，没有可靠的既有入口可调；硬接会引入第二套视图状态 |

后两条尤其重要：宁可少注册，也不要把视图内部状态复制一份到命令层。

## 7. 测试覆盖（37 项）

| 文件               | 项数 | 覆盖                                                                                                                   |
| ------------------ | ---- | ---------------------------------------------------------------------------------------------------------------------- |
| `registry.test.ts` | 13   | 注册/查询/分组/作用域/重复 id/冲突/`when` 变化/异常隔离/注销                                                           |
| `keyboard.test.ts` | 17   | **真实 KeyboardEvent**：编辑器内裸字母、输入框、`mod+k` 穿透、`/`、未命中不吞键、IME、`defaultPrevented`、异常后仍可用 |
| `builtins.test.ts` | 7    | 标题双语可解析、id 唯一、`notes.create` 恰好一次 `mutate`、语言切换                                                    |

`keyboard.test.ts` 用 `// @vitest-environment jsdom` 跑真实 DOM 事件，不是 mock 分发器。

## 8. C2e 需要接什么

1. 从 `useCommandLayer()` 取 registry（`App.tsx` 已持有）。
2. 注册 `palette.open`，`shortcut: 'mod+k'`——分发器已经保证它能穿透编辑器。
3. 渲染 `registry.available(context)`，按 `group` 分组；`module` 组标题用当前模块名。
4. 执行一律 `registry.dispatch(id, context)`，不要直接调 `run`。

## WP11 Notes 编辑器局部快捷键

`Ctrl/Cmd+D` 复制当前顶层块或选区；`Ctrl/Cmd+Shift+↑/↓` 移动整块。仅在 Tiptap 编辑器聚焦时处理，读视图与全局命令注册表不接管。`[[` 打开本地链接建议，Ctrl/Cmd+点击内链打开目标笔记。

### World 沉浸式阅读

沉浸式阅读区域中的 Escape 是局部退出动作，遵循输入焦点和当前区域，不注册全局快捷键。

## 升级指南 · 公共沉浸及首页快记

- `ui.immersive.toggle` 是全局 view 命令，Ctrl/Cmd+Shift+F，App 注入实际操作；Rail 的入/退出沉浸按钮使用同一状态。它只控制全局 Rail，局部模块焦点及布局由该模块控制。
- Home 快记 Enter、Ctrl/Cmd+Enter 发送，Shift+Enter 换行；IME 组字期间不触发发送。此快捷键是 Home 的文本输入动作，不加入全局注册表。
