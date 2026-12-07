# WP6B_LIBRARY_PROTOTYPE.md — Proto-3：Library 进阶能力验证

> WP6-B 阶段 C 产物。验证双向链接、Graph、Properties、视图、Canvas 与现有领域模型的关系。
> 状态标注：✅ 已验证 / ⚠️ 部分验证 / ❌ 未验证。

---

## 0. 核心架构发现（本工作包最重要的审计结论）

重新审计 `packages/db/src/store.ts`、`schema.ts`、`packages/core/src/entities/library.ts`、`ports.ts` 后的精确结论：

| 实体                | 表结构 | 实体 schema | store CRUD 方法                    | 结论                     |
| ------------------- | ------ | ----------- | ---------------------------------- | ------------------------ |
| Space               | ✅     | ✅          | ✅                                 | 完整                     |
| Node                | ✅     | ✅          | ✅                                 | 完整                     |
| Membership          | ✅     | ✅          | ✅                                 | 完整                     |
| Relation            | ✅     | ✅          | ✅（listRelations/createRelation） | 部分（无 update/delete） |
| Note                | ✅     | ✅          | ✅                                 | 完整                     |
| **Canvas**          | ✅     | ✅          | ❌ **无任何 CRUD**                 | **缺 store 层**          |
| **FieldDefinition** | ✅     | ✅          | ❌ **无任何 CRUD**                 | **缺 store 层**          |
| **FieldValue**      | ✅     | ✅          | ❌ **无任何 CRUD**                 | **缺 store 层**          |
| **Template**        | ✅     | ✅          | ❌ **无任何 CRUD**                 | **缺 store 层**          |

**关键修正**：WP6-A 说「数据层已完备」，但精确到 store 层，**Canvas/FieldDefinition/FieldValue/Template 只有表结构和实体 schema，没有仓库方法**。这意味着白板、属性、模板不是「补 UI」就能用，而是「先补 store CRUD 方法，再补 UI」。

**好消息**：补 CRUD 是低风险机械工作。`store.ts` 的 `entityOps(entity, record)` 是通用方法（`private entityOps`），任何在 `TABLE_SPECS` 里的实体都能通过 `this.commit(this.entityOps('canvas', canvasRecord))` **自动获得 op 同步能力**（字段级 LWW + tombstone + 双设备同步全部复用现有机制）。补一个实体的 CRUD 只需：

1. `packages/core/src/ports.ts` 加端口方法；
2. `packages/db/src/store.ts` 加 `makeX` + `entityOps` 调用；
3. 测试。

**这是 WP6-B 对 WP6-A 的实质性修正**：Library 重建的「数据层」工作不是零，但也不是推翻——是「补齐 store 层的机械 CRUD」。

---

## 1. 双向链接

### 1.1 现状

- 已有：`[[Title]]` 简写（`notes/links.ts`）→ `[Title](stream://note/<id>)`；反向链接扫描正文（`packages/core/src/note-links.ts`）。
- 链接按 **node id 寻址**（ADR-0003），不按标题——改名不悬空引用。

### 1.2 验证结论

| 验证项            | 结论        | 说明                                               |
| ----------------- | ----------- | -------------------------------------------------- |
| 内部链接创建      | ✅ 已有     | `[[Title]]` → Markdown 链接                        |
| 自动补全          | ✅ 已有     | `notes/links.ts` 的 matchNoteTitles                |
| Backlinks         | ⚠️ 部分     | Notes 编辑器 footer 有反链列表，Library 无专门面板 |
| Unlinked Mentions | ❌ 未实现   | 需扫描「标题名出现在正文但无链接」                 |
| 未解析链接        | ❌ 未实现   | 指向不存在笔记的链接，无「点击即创建」             |
| 链接目标重命名    | ✅ 天然支持 | 按 id 寻址，改名不影响                             |
| 删除目标          | ⚠️ 部分     | 删除笔记后，指向它的链接变「悬空」，需处理         |
| 跨 Space 链接     | ✅ 天然支持 | 链接是 node 级，不依赖 Space                       |

**核心结论**：双向链接的基础（id 寻址 + 反链扫描）已牢固，这是 Stream 优于 Obsidian 的架构优势。**差距在 UI**：Backlinks 面板、Unlinked Mentions、未解析链接的「点击即创建」。

**关键架构判断**：链接以稳定 ID 为核心（任务要求），Stream 已经满足——`stream://note/<id>` 就是稳定 ID 寻址，显示名称只是 label，不是身份。

---

## 2. Graph（关系图谱）

### 2.1 现状

- `Relation` 实体已定义（`fromNodeId`/`toNodeId`/`kind`/`label`/`weight`），有 `listRelations`/`createRelation`，无 update/delete。
- 无图谱 UI。

### 2.2 验证结论

| 验证项     | 结论      | 说明                                                              |
| ---------- | --------- | ----------------------------------------------------------------- |
| 图谱库选型 | ⚠️ 待验证 | d3-force / force-graph（MIT）是候选，未做渲染性能实测             |
| 数据源     | ✅ 明确   | `Relation` + 反链扫描（`note-links`）是数据源，**不是独立数据源** |
| 节点规模   | ❌ 未验证 | 需真实数据测力导向图性能                                          |

**关键架构判断**（任务要求）：**Graph 是内容关系的可视化，不应成为另一套独立数据源。** Stream 的图谱数据来自 `Relation` 实体 + 正文反链扫描，与 Library 的内容同源，这满足要求。

**结论**：图谱是「只读力导向图 + 导航」，用 d3-force（MIT），数据源是 Relation + 反链。风险点是「大数据量渲染性能」，需在正式重建时实测（本工作包不引入渲染原型，因为它是只读视图，风险低，且需真实数据规模才能测出性能问题）。

---

## 3. Properties（属性）

### 3.1 现状

- `FieldDefinition`（8 种 dataType：text/number/date/checkbox/select/multiSelect/url/relation）+ `FieldValue` 已定义，**无 store CRUD**。

### 3.2 验证结论

| 属性类型                | 结论        | 说明                         |
| ----------------------- | ----------- | ---------------------------- |
| 文本/数字/日期/布尔/URL | ✅ 实体支持 | dataType 枚举已覆盖          |
| 单选/多选               | ✅ 实体支持 | select/multiSelect + options |
| 关系（relation）        | ✅ 实体支持 | relation dataType            |

**核心结论**：8 种属性类型在 `fieldDataTypeSchema` 已完整定义。**差距是「缺 store CRUD + 缺 UI」**，且两者都不是技术难点（见 §0 的 CRUD 补齐）。

**关键架构判断**：属性是结构化元数据，不进正文（`FieldValue` 独立实体），这与 Obsidian 的 frontmatter、Notion 的 property 是同一设计脉络。Stream 的 `FieldValue` 已经正确建模，无需改变数据模型，只需补齐 CRUD + UI。

---

## 4. Bases 类视图（多视图 + 过滤排序分组）

### 4.1 现状

- `Space.view` 已定义：`mode`（list/board/gallery/graph/canvas/timeline）、`sorts`、`filters`、`groupBy`、`visibleFields`、`cardField`、`density`。
- `filterOperatorSchema`：eq/neq/contains/greaterThan/lessThan/isSet/isEmpty。
- **无 UI 落地**（`Library.tsx` 只有 list 隐式视图）。

### 4.2 验证结论

| 验证项       | 结论        | 说明                           |
| ------------ | ----------- | ------------------------------ |
| 视图模式     | ✅ 实体支持 | 6 种 mode 已定义               |
| 过滤         | ✅ 实体支持 | 7 种操作符已定义               |
| 排序         | ✅ 实体支持 | sorts + direction              |
| 分组         | ✅ 实体支持 | groupBy                        |
| 属性显隐     | ✅ 实体支持 | visibleFields                  |
| 保存视图配置 | ✅ 实体支持 | view 属于 Space，随 Space 同步 |

**核心结论**：`Space.view` 已经完整建模了 Notion 的「data source + view 分离」思想。**差距是 UI 落地 + 过滤求值逻辑**（谓词树求值，纯函数，无技术风险）。

**关键架构判断**（任务要求）：**不要创建重复的数据模型**——直接复用 `Space.view` + `FieldDefinition`，过滤/排序/分组是「对 `FieldValue` + Node 的查询」，不新建实体。

---

## 5. Canvas（白板）

### 5.1 现状

- `Canvas` 实体已定义（`document` json + `revision`），表存在，**无 store CRUD**。

### 5.2 验证结论

| 验证项                     | 结论                 | 说明                                                        |
| -------------------------- | -------------------- | ----------------------------------------------------------- |
| 白板引擎                   | ✅ Excalidraw（MIT） | 与 `Canvas.document` 吻合                                   |
| document 承载              | ✅ 已确认            | `canvas.document` 是 json 类型，承载 `serializeAsJSON` 信封 |
| 是否复用 Excalidraw 或另建 | ✅ 复用 Excalidraw   | 不引入第二个白板系统（任务要求）                            |

**关键架构判断**：**不引入两个白板系统。** 白板 = Excalidraw（手绘白板），知识卡片画布（JSON Canvas）不单独实现（与 Graph View 合并考虑）。`Canvas.document` 存 Excalidraw 的 `serializeAsJSON` 信封，这是唯一的白板数据格式。

**白板并发**：`document` 是单字段 LWW，两设备同时改同一白板会整字段冲突。短期接受 LWW（低频场景），长期可评估元素级合并或 Yjs（见 Proto-1 §3.4 的 CRDT 结论——不默认引入）。

---

## 6. 验收标准达成情况

| 验收项                     | 状态                                                 |
| -------------------------- | ---------------------------------------------------- |
| 真实可用的双向链接原型     | ⚠️ 部分（基础已有，Backlinks 面板/Unlinked 未做）    |
| Graph 原型                 | ❌ 未验证（只读视图，风险低，需真实数据规模）        |
| Properties 编辑原型        | ❌ 未验证（缺 store CRUD，需先补）                   |
| 过滤/排序/分组视图原型     | ❌ 未验证（Space.view 已建模，UI 未落地）            |
| Canvas 集成原型            | ⚠️ 部分（数据承载已确认，UI 集成待 Excalidraw 安装） |
| 所有原型解释与现有实体关系 | ✅（本文档 §0~§5 已逐一说明）                        |

---

## 7. 结论与推荐

1. **最关键的架构发现**：Canvas/FieldDefinition/FieldValue/Template 缺 store CRUD，但补 CRUD 是低风险机械工作（`entityOps` 通用机制已就绪）。
2. **双向链接**：基础牢固（id 寻址），差距在 UI（Backlinks 面板等）。
3. **Graph**：数据源明确（Relation + 反链），d3-force 候选，性能需实测。
4. **Properties/视图**：`FieldDefinition`/`FieldValue`/`Space.view` 已完整建模，差距是 CRUD + UI + 过滤求值。
5. **Canvas**：Excalidraw 复用，`document` 承载信封已确认，不引入第二白板系统。

**Library 重建的真正工作量**：补 4 个实体的 store CRUD（机械）+ 6 类 UI（双向链接面板/图谱/属性/多视图/白板/命令面板）。数据模型无需改动，这是最大的好消息。
