# WP6-C3 设计：编辑器块级选区与跨块操作

> 状态：**设计先行**。本文件在实现之前写，用于固定机制、边界与验收；
> 实现完成后在同一次提交里补「实现记录」小节。
>
> 约束：`notes.text` 仍是 Markdown 唯一规范存储；不新增持久化格式；不改数据模型与同步契约。

---

## 0. 调查结论（先说最重要的）

**跨块拖拽不需要从零实现。** `@tiptap/extension-drag-handle` 3.35 内部已经按「当前选区覆盖哪些块」来计算拖拽内容：

- `getSelectionRanges($from, $to)` 把选区换算成块级 range；
- 若拖拽手柄所在的块**落在当前选区内**，它拖的是**整个选区**（`selectionRanges` 分支），
  否则只拖手柄所指的那一块（`dragHandleRanges` 分支）；
- 拖拽时构造 `NodeRangeSelection` 并 `view.dragging = { slice, move: true }`，
  由 ProseMirror 自己的 drop 逻辑完成插入与删除；
- 落下后还会用 `getDroppedBlockRange` 把选区恢复到新位置的这些块上。

所以缺的不是拖拽引擎，而是**一个「块级选区」**。只要选区是块对齐的多块范围，拖拽、删除、复制、剪切都会走 ProseMirror 已有的路径。

### 0.1 为什么不直接装 `NodeRange` 扩展

`@tiptap/extension-node-range` 自带一个 `NodeRange` 扩展，装上就有 Shift+点击、Shift+方向键、Mod-A。但它**无条件接管** `Shift-ArrowUp/Down`：

```js
"Shift-ArrowUp": if (!isNodeRangeSelection(selection)) { 转成块选区; return true }
```

也就是说，在段落中间按 Shift+↑ 会**整块选中**，而不是向上选中一行文字。这是本工作包没有要求、而且会破坏现有文字编辑的行为。

**决定**：复用它的 `NodeRangeSelection`、`getSelectionRanges`、`getNodeRangeDecorations`（三个都是纯函数/类），**自己写触发策略**（约 80 行的 plugin），只把 Shift+点击、手柄点击接进块选区，键盘行为保持现状。

---

## 1. 块级选区的数据模型

不新建状态容器。块选区就是 ProseMirror 的 `Selection` 子类 `NodeRangeSelection`：

```ts
new NodeRangeSelection($anchor, $head, depth); // depth = 0 → 顶层块
```

| 属性                       | 含义                                                  |
| -------------------------- | ----------------------------------------------------- |
| `anchor` / `head`          | 两个端点的文档位置                                    |
| `ranges: SelectionRange[]` | 被覆盖的每个块的 `[$from, $to]`，**一个块一个 range** |
| `depth`                    | 块所在的层级；本包固定 `0`（顶层块）                  |

为什么不用「自己维护 `{anchorIndex, headIndex}` + 装饰」：

1. 原生 `Selection` 会被 `tr.setSelection` 正确映射（编辑后位置不失效）；
2. `selection.content()` 直接给出可拖拽的 `Slice`；
3. `tr.deleteSelection()` / `serializeForClipboard` 无需额外实现；
4. 拖拽手柄扩展**已经认得**这个类型（`isNodeRangeSelection`）。

「不连续节点不能当作连续范围」由 `getSelectionRanges` 保证：它按 `NodeRange` 取两个端点之间**同一个父节点下的连续子节点**，不会把跨父节点的块拼成一个范围。

---

## 2. Shift + 点击

在编辑器 DOM 上挂 `mousedown` / `mouseup`（plugin 的 `handleDOMEvents`）：

```
mousedown(shiftKey) → 记下起点（保留当前 anchor）
mouseup            → 取 $anchor 与 $head
                     若两者 sameParent → 放弃（这是普通文字选择）
                     否则 → NodeRangeSelection.create(doc, anchor, head, 0)
```

关键取舍：**只在跨越块边界时接管**。同一个段落内按住 Shift 点击仍然选中文字——这既满足「Shift+点击做范围选择」，又不抢走文字选择的既有语义。

`depth` 固定 0：范围只按顶层块计算。列表内部的多个 `listItem` 不作为一个范围（见 §5）。

---

## 3. 拖拽手柄扩选

手柄由 `DragHandle`（React 版）渲染，扩展通过 `onNodeChange` 告诉我们它当前指向哪个块（`{ node, pos }`）。

| 操作             | 行为                                          |
| ---------------- | --------------------------------------------- |
| 点击手柄         | 把该块设为块选区（单块 `NodeRangeSelection`） |
| Shift + 点击手柄 | 以已有选区的一端为 anchor，扩展到该块         |
| 拖动手柄         | 交给扩展：选区是块选区时拖整段，否则拖单块    |

补这一层是因为扩展本身只负责「拖」，不负责「点」——点击手柄在现状下只是把光标放进去。

---

## 4. 跨块拖拽的 transaction

**不手写 transaction。** 交给 ProseMirror：

1. 扩展在 `dragstart` 里构造 `slice = selection.content()`（块对齐，`openStart/openEnd = 0`）；
2. 设置 `view.dragging = { slice, move: true }`；
3. ProseMirror 的 `drop` 处理用 `dropPoint()` 求合法落点，先插入、再删除源范围（`move: true`）。

唯一需要我们自己加的守卫是**拖入自身/后代**：`dropPoint` 不专门拒绝「落在被拖范围内部」，落到列表里时可能算出合法位置，导致先插入再删源时把插入的内容一起删掉。

守卫做成纯函数，便于单测：

```ts
/** 落点是否严格位于被拖动范围内部（含自身）。 */
isDropInsideRange(dropPos: number, rangeFrom: number, rangeTo: number): boolean
```

在 plugin 的 `handleDrop` 里：`moved === true` 且落点在范围内 → 返回 `true`（消费事件，不产生修改）。

---

## 5. 嵌套块拖动时如何保持层级

分两种，不要混：

| 场景                           | 机制                                                             | 本包状态                                                                                       |
| ------------------------------ | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 拖**单个**列表项到另一个列表里 | `DragHandle` 的 `nested` 选项（当前 `nested = false`，默认关闭） | **开启** `nested: { allowedContainers: ['bulletList','orderedList','taskList','blockquote'] }` |
| 拖**多个**块（含整个列表）     | 顶层 `NodeRangeSelection` + `slice`                              | 已可用                                                                                         |

开启 `nested` 后，扩展的评分规则决定手柄指向 `listItem` 还是外层 `list`：靠近边缘时给深层节点扣分，避免「想拖整个列表却抓到某一项」。

**明确的限制**：不支持「同时选中多个 `listItem` 一起拖」。`depth` 为 0 时范围只按顶层块算；要支持就得让深度跟随选区，那会引入「范围深度随鼠标变化」的复杂度，本包不做。这条写进 `docs/COMMANDS.md` 之外的地方：`PROJECT_STATUS` 的未完成项。

---

## 6. 删除、复制、剪切

三种都走原生，因为 `NodeRangeSelection` 是正常的 `Selection`：

| 操作 | 路径                                                          | 注意                                                       |
| ---- | ------------------------------------------------------------- | ---------------------------------------------------------- |
| 删除 | `tr.deleteSelection()` → `selection.replace(tr, Slice.empty)` | 删除的是块范围，不会留下空段落（`$from/$to` 都在块边界上） |
| 复制 | `view.serializeForClipboard(selection.content())`             | `slice` 的 `openStart/openEnd = 0`，剪贴板里是完整的块     |
| 剪切 | 复制 + 删除                                                   | 同上                                                       |

**特殊节点**是这里唯一的真风险：`inlineMath` / `blockMath` / `canvas` 图片节点在 HTML 序列化时是否保留属性。这三类都有自己的 NodeView 与 Markdown 表达，HTML 剪贴板路径未必带得动。

处理方式：

1. 先写 E2E 验证（复制含公式与白板的选区 → 粘贴 → 检查内容）；
2. 若 HTML 路径丢失属性，则给 `copy` 事件补一条**兜底**：把选区转成 Markdown 放进 `text/plain`，粘贴时优先按 Markdown 解析。
3. 兜底只在 HTML 路径确实丢内容时启用，不默认启用（避免两套剪贴板格式打架）。

---

## 7. Markdown 往返

块选区不改变存储路径：任何修改仍然触发 `onUpdate` → `editor.getMarkdown()` → `notes.text`。

需要证明的是「删除/移动之后仍然无损」，而不是「选区本身无损」。做法是复用现有 `markdown/schema.test.ts` 的断言方式：

```
doc = parseNoteMarkdown(md)
→ 应用块操作（删除/移动）
→ serializeNoteDocument(doc')
→ parseNoteMarkdown(md') 再序列化一次
→ 两次结果相同（幂等），且未涉及的块文本不变
```

新增测试覆盖：删除中间 3 块、把末块移到首块、把列表项拖出列表。

---

## 8. 与斜杠菜单、公式、白板、阅读模式的冲突

| 功能            | 冲突点                                       | 处理                                                                                                                                       |
| --------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 斜杠菜单        | `/` 由编辑器本地菜单处理                     | 本包不注册任何 `/` 相关按键；块选区激活时输入 `/` 仍然先清除选区再开菜单                                                                   |
| 行内公式        | 点击公式会打开就地编辑弹窗                   | 块选区激活时，点击公式**先清选区**（`mousedown` 不带 Shift 时清空块选区），保持原有单击编辑                                                |
| 白板卡片        | 是 `image` 节点 + NodeView，带 `data-canvas` | 复制/拖动按普通块处理；`contenteditable=false` 的 NodeView 不参与文字选择，因此 Shift+点击落点要用 `posAtCoords` 反查块，不能依赖 DOM 选中 |
| 阅读模式        | 只读实例，不挂本插件                         | 插件只在 `BlockEditor` 挂载；`ReadingView` 不受影响                                                                                        |
| 命令面板（C2d） | 全局 keydown 分发器                          | 块选区只用鼠标与 Shift，不新增单键快捷键；`mod+k` 仍穿透                                                                                   |

另外：**不新增单键快捷键**。任何「按 Esc 清空块选区」都交给 ProseMirror 默认行为（`Esc` 不注册），避免与 C2d 的输入守卫打架。

---

## 9. 视觉（C3-D）

复用 `--accent-soft`，不新增 token。

```css
/* 块选区激活时隐藏原生文字高亮，避免「文字蓝底 + 块蓝底」两层 */
.note-prose.ProseMirror-noderangeselection *::selection {
  background: transparent;
}

/* 每个被选中的块 */
.note-prose .ProseMirror-selectednoderange {
  background: var(--accent-soft);
  box-shadow: 0 0 0 1px var(--accent-soft);
  border-radius: var(--radius-sm);
}
```

区分三种状态：

| 状态                  | 视觉                                                      |
| --------------------- | --------------------------------------------------------- |
| hover（鼠标停在块上） | 只有手柄出现，块本身不变                                  |
| 块选区                | `--accent-soft` 底色 + 1px 同色描边，连续块之间不留缝     |
| 拖拽中                | 手柄 `data-dragging="true"`（扩展已有），块本身不额外变色 |

对比度：`--accent-soft` 是 8–10% 的蓝，只作底色，不承载文字，不需要过 AA；但**必须验证选区内的正文仍然可读**（浅色与深色两套主题各截一张图）。

---

## 10. 实现清单（预期）

| 文件                                                | 变更                                                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `apps/web/src/notes/blocks/block-selection.ts`      | 新增：plugin（Shift+点击、装饰、容器 class、drop 守卫）、`isDropInsideRange`、手柄选择命令       |
| `apps/web/src/notes/blocks/BlockEditor.tsx`         | 挂 plugin；`DragHandle` 开 `nested`；手柄 `onClick` 选择块                                       |
| `apps/web/src/styles.css`                           | §9 的 CSS                                                                                        |
| `apps/web/src/notes/blocks/block-selection.test.ts` | 新增单测                                                                                         |
| `tests/browser/notes.spec.ts`                       | 新增 4 项 E2E                                                                                    |
| `package.json`                                      | 把 `@tiptap/extension-node-range` 从传递依赖提升为直接依赖（同版本 3.35.2，已在 `node_modules`） |

## 11. 验收映射

| 需求                              | 验收                                                        |
| --------------------------------- | ----------------------------------------------------------- |
| C3-A 单块 / Shift 范围 / 手柄扩选 | 单测：范围计算；E2E：Shift+点击选 3 块                      |
| C3-B 多块拖动 / 嵌套              | E2E：3 块整体拖动刷新后顺序正确；列表项拖入另一列表层级正确 |
| C3-C 删除 / 复制 / 剪切           | 单测：删除后文档与 Markdown；E2E：复制含公式与白板的选区    |
| C3-D 视觉                         | 两张截图（浅/深）+ 目视检查                                 |
| 往返无损                          | 单测：块操作后 Markdown 幂等                                |
| 回归                              | 现有 14 项 E2E + `npm run verify`                           |

## 12. 明确不做

- 多选 `listItem`（见 §5）；
- 键盘块移动（Alt+↑/↓）——没有要求，且会与 C2d 的快捷键层抢键；
- 块选区的「已选 N 块」计数 UI；
- 触摸/移动端手势。

---

## 13. 实现记录（实施后回填）

### 13.1 与设计的偏差

| 设计                                             | 实际                                | 原因                                                                                                                             |
| ------------------------------------------------ | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| §6 预留了「HTML 剪贴板丢属性就用 Markdown 兜底」 | **未启用兜底**                      | E2E 实测：选区里的白板卡片与行内公式复制粘贴后都完整。多写一条剪贴板路径只会变成第二套格式                                       |
| §9 用 `--accent-soft` 直接做底色                 | **加了一层 `color-mix` 不透明填充** | 半透明阴影在相邻块重叠处 alpha 翻倍，接缝变成一条更深的线。用现有 token 混出同色不透明填充后重叠不可见——仍是派生色，不是新 token |
| §5 预计「开 `nested` 即可」                      | 确认成立                            | 单块列表项拖动走扩展的嵌套评分，整块列表拖动走块选区，两者互不干扰                                                               |

### 13.2 实测发现

1. **`Mod-A` 没有被接管**。`NodeRange` 扩展会接管它，但本包只自写了鼠标触发，所以 Cmd/Ctrl+A 仍是浏览器/ProseMirror 的「全选文字」。E2E 里最初假设它会选中块，因此失败——这不是缺陷，是设计选择，已写进测试注释。
2. **Playwright 的 `dragTo` 会卡死**。拖拽一开始手柄就 `pointer-events: none` + 隐藏，Playwright 等「源元素稳定」永远等不到。改为 `mouse.move → down → move → up` 序列，Chromium 会自己合成 HTML5 拖拽事件。
3. **点击编辑器中心会点到白板卡片**。短笔记的几何中心正好是卡片，点击会跳到 `#/canvas`，测试里必须点具体段落。

### 13.3 测试

| 层   | 文件                                                | 项数 | 覆盖                                                                            |
| ---- | --------------------------------------------------- | ---- | ------------------------------------------------------------------------------- |
| 单元 | `apps/web/src/notes/blocks/block-selection.test.ts` | 15   | 范围计算、不跨父节点合并、落点守卫、删除、移动（含列表项入列表）、Markdown 幂等 |
| E2E  | `tests/browser/notes.spec.ts`（新增 4 项）          | 4    | Shift+点击选 3 块、删除后刷新、三块整体拖动后顺序、含公式与白板的复制粘贴       |

单元测试里的「移动」不是测 ProseMirror：它复刻的是 `prosemirror-view` drop 处理器真实执行的顺序
（先 `deleteSelection`，再把落点经 mapping 映射后 `replaceRange`），断言的是这套 schema 下移动后的
文档与 Markdown。生产路径本身由 E2E 覆盖。

### 13.4 仍未做

- 多选 `listItem`（§5）：`depth` 固定为 0。
- 键盘块移动（Alt+↑/↓）：没有要求，且会与 C2d 的快捷键层抢键。
- 触摸手势。
