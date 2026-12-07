# WP6B_CANVAS_PROTOTYPE.md — Proto-2：Excalidraw 白板集成验证

> WP6-B 阶段 B 产物。验证 Excalidraw 能否成为 Stream 的正式白板能力。
> 状态标注：✅ 已验证 / ⚠️ 部分验证 / ❌ 未验证。

---

## 1. 验证方法与关键发现

### 1.1 数据承载验证（✅ 已验证）

用真实 `jsonObjectSchema`（即 `Canvas.document` 的类型，`packages/core/src/entities/library.ts`）验证能否接受 Excalidraw 的 `serializeAsJSON` 信封：

```
jsonObjectSchema 接受 Excalidraw 信封: ✅ 成功
JSON 序列化往返无损: ✅ 成功
```

**结论**：`Canvas.document`（`jsonObjectSchema`）能无损承载 Excalidraw 的 `{type, version, source, elements, appState, files}` 信封。这是白板存储的基础，已确定性验证。

### 1.2 Excalidraw 包集成约束（✅ 已验证，重要发现）

实测安装 `@excalidraw/excalidraw`：

- 包体积：`@excalidraw` 目录 **26 MB**（含源码 + 依赖），`prototypes` 的 node_modules 总计 202 MB。
- **Node 环境无法导入主入口**：`Cannot find module 'roughjs/bin/rough'`，且 Excalidraw 主入口需要浏览器 DOM/Canvas 环境。
- 结论：**Excalidraw 的 UI 集成验证必须在浏览器环境（真实 Vite + React 页面）做，Node 环境只能验证数据格式。**

### 1.3 数据格式（✅ 已确认，来自 WP6-A 调研 + 本工作包验证）

`.excalidraw` / `serializeAsJSON` 信封结构（公开格式）：

```json
{
  "type": "excalidraw",
  "version": 2,
  "source": "https://excalidraw.com",
  "elements": [/* ExcalidrawElement[]，含 id/type/x/y/width/height/angle/... */],
  "appState": {/* viewBackgroundColor 等 */},
  "files": {/* 按 fileId 索引的 base64 图片 */}
}
```

元素类型：rectangle/ellipse/diamond/arrow/line/text/freedraw/image/frame/embed/stickynote。数据是**可序列化的开放 JSON**，可迁移、可 diff。

---

## 2. Stream 集成设计

### 2.1 白板生命周期（设计，待 UI 实现）

| 能力                      | 设计                                | 状态                     |
| ------------------------- | ----------------------------------- | ------------------------ |
| 独立白板创作入口          | Library 新建 `Node.type='canvas'`   | 需补 store CRUD（见 §4） |
| Notes 内嵌白板            | 笔记正文引用白板 node               | 待 UI                    |
| Library 白板 Node         | 白板作为 Library 节点               | 待 UI                    |
| 白板所属 Space            | 通过 Membership（与其他 node 一致） | 复用现有                 |
| 白板 ↔ Notes 引用         | `stream://note/<id>` 双向引用       | 复用链接机制             |
| 白板 ↔ World Article 引用 | article node + 白板引用             | 复用                     |
| 原始文件保存              | `Canvas.document` 存信封            | ✅ 已验证                |

### 2.2 关键架构判断

1. **白板是 `Node.type='canvas'` + `Canvas.document` 载荷**，通过 `nodeId` 关联，与 Note 完全一致——不引入第二套数据模型。
2. **附件策略**：白板内大图片优先走 Stream `Attachment`（内容寻址），Excalidraw 的 `files` base64 只用于小图标。需在 UI 集成时验证「Excalidraw image 元素 ↔ Attachment」的映射（本工作包未验证，标注）。
3. **不引入第二个白板系统**：Excalidraw 是唯一白板引擎（任务要求），JSON Canvas 不单独实现。

---

## 3. 文件与同步

| 验证项                   | 结论        | 说明                                                         |
| ------------------------ | ----------- | ------------------------------------------------------------ |
| 原始 Excalidraw 数据格式 | ✅ 确认     | `serializeAsJSON` 信封                                       |
| 文件版本                 | ⚠️ 部分     | `Canvas.revision` 是本地计数（检测陈旧标签页），不是同步版本 |
| 导入导出                 | ✅ 确认     | Excalidraw 的 exportToSvg/exportToBlob/serializeAsJSON       |
| 本地保存                 | ⚠️ 待 UI    | 通过 store CRUD + onChange 持久化                            |
| Web/Desktop 一致性       | ⚠️ 待验证   | `Canvas.document` 是通用 JSON，理论上一致，需实测            |
| 同步                     | ✅ 确认机制 | `document` 字段随 op 同步（`entityOps('canvas', ...)`）      |
| 多设备冲突               | ⚠️ 风险     | `document` 单字段 LWW，两设备同时改会整字段冲突              |
| 备份恢复                 | ✅ 复用     | `store.export()` 覆盖 canvases 表                            |
| 文件损坏错误处理         | ⚠️ 待验证   | `document` 不符合 schema 时 `readMany` 会跳过（已有机制）    |

### 3.1 白板并发冲突（关键决策）

**不能直接假设单字段 LWW 足够**（任务要求）。评估：

| 方案           | 复杂度 | 风险                           | 推荐             |
| -------------- | ------ | ------------------------------ | ---------------- |
| 单字段 LWW     | 低     | 两设备同时改白板，后写覆盖先写 | 短期（当前规模） |
| 文档级冲突副本 | 中     | 冲突时产生副本，用户手动合并   | 备选             |
| 元素级合并     | 高     | 需理解 Excalidraw 元素语义     | 不推荐           |
| CRDT（Yjs）    | 高     | 体积膨胀 + 与服务端耦合        | 不默认引入       |

**结论**：短期保持单字段 LWW（白板并发编辑是低频场景），与 Proto-1 的「不默认引入 CRDT」一致。若未来白板并发成为真实痛点，再评估元素级合并。

---

## 4. 关键架构调整：补 Canvas store CRUD

审计发现（见 `WP6B_LIBRARY_PROTOTYPE.md` §0）：`Canvas` 实体有表结构（`canvases`）和 schema，但 **store 层无 CRUD 方法**。补法（低风险机械工作）：

```
packages/core/src/ports.ts 加: createCanvas/getCanvas/updateCanvas/listCanvases
packages/db/src/store.ts 加: makeCanvas + this.commit(this.entityOps('canvas', record))
```

`entityOps` 是通用机制，补 CRUD 后白板自动获得 op 同步（字段级 LWW + tombstone + 双设备同步）。

---

## 5. 验收标准达成情况

| 验收项                                     | 状态                                                   |
| ------------------------------------------ | ------------------------------------------------------ |
| 创建、编辑、保存、重新打开白板             | ⚠️ 部分（数据承载已验证，UI 集成需浏览器环境）         |
| 从 Notes 和 Library 两个入口访问同一份白板 | ⚠️ 设计已明确（nodeId 关联），UI 未实现                |
| 不产生多个彼此脱离的副本                   | ✅ 设计保证（单一 `Canvas.document`，nodeId 唯一关联） |

---

## 6. 结论与推荐

1. **Excalidraw 是可行的白板引擎**：数据格式开放 JSON、MIT、`Canvas.document` 能无损承载（已验证）。
2. **关键约束**：Excalidraw 依赖重（26MB）、Node 环境不可导入、必须浏览器环境集成 + 懒加载。
3. **架构调整**：需补 `Canvas` store CRUD（低风险机械工作）。
4. **并发**：短期单字段 LWW，不默认引入 CRDT。
5. **未验证**：UI 集成、附件映射、Web/Desktop 一致性——这些需在正式重建的原型阶段验证。

**下一步**：正式重建时，在真实 Vite + React 环境做 Excalidraw 的 `<Excalidraw>` 组件集成 + `onChange` 持久化原型，验证体积懒加载与渲染性能。
