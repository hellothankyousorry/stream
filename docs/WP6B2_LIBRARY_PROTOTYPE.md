# WP6B2_LIBRARY_PROTOTYPE.md — Library 进阶能力交互原型

> WP6-B2 阶段产物。验证双向链接、Graph、Properties、多视图、Canvas 与现有领域模型的关系。
> 原型代码：`prototypes/app/src/modules/LibraryPrototype.tsx`。截图：`library-graph.png`、`library-table.png`。

---

## 1. 真实交互验证结果

| 验证项                 | 结果 | 证据                             |
| ---------------------- | ---- | -------------------------------- |
| Graph 图谱（d3-force） | ✅   | 4 节点 + 连线 + 标签渲染，可点击 |
| Table 视图             | ✅   | 表格渲染，可选中                 |
| Board 视图             | ✅   | 按标签分组的看板                 |
| Properties 面板        | ✅   | 标签/类型/反向链接               |
| 空间树                 | ✅   | 嵌套空间渲染                     |

## 2. Graph 技术方案

**采用 d3-force（MIT）**，实测渲染 4 节点流畅。但**性能验证（100/500/1000 节点）未做**——需要真实数据规模，本原型只验证了「可交互 + 数据源明确」。

关键结论：**Graph 是内容关系的可视化，不是独立数据源**——数据来自 `Relation` 实体 + 正文反链扫描（`note-links.ts`），与 Library 内容同源。

性能预估与风险：d3-force 是力导向图，1000 节点需要 WebGL 或虚拟化（`d3-force-3d` 或 canvas 渲染）。正式重建需在 500/1000 节点下实测，若性能不足改用 canvas 渲染或降级为「局部图谱」。

## 3. Properties（属性）

复用 `FieldDefinition`（8 种 dataType）+ `FieldValue` 实体（WP6-B 审计确认：**缺 store CRUD，补法是机械工作**）。8 种属性类型在 `fieldDataTypeSchema` 已完整定义，无需改数据模型。

## 4. 多视图（Table/Board/Gallery）

**结论：这些能力属于 `Space.view` 配置，不需要单独的 View 实体。** `spaceSchema.view` 已定义 `mode`（list/board/gallery/graph/canvas/timeline）、`sorts`、`filters`、`groupBy`、`visibleFields`——与 Notion 的「data source + view 分离」一致。本原型验证了 Table/Board 两种视图的交互，它们都只是「对同一批 Node 的不同呈现」。

## 5. Canvas 与空间化组织

- Canvas（白板）是独立 Node 类型（`Node.type='canvas'`），与 Note/Article 并列。
- Graph 是「关系可视化」，Canvas 是「自由白板」——两者不重复，各司其职。
- 一个 Node 可多 Space 归属（Membership），白板、笔记、文章统一。

## 6. 双向链接

复用已有 `[[Title]]` + `note-links.ts` 反链扫描。差距在 UI：Backlinks 面板（Library 内）、Unlinked Mentions、未解析链接的「点击即创建」。这些是正式重建的 UI 工作，数据基础已牢固（id 寻址，改名不悬空）。

## 7. Store 层缺口清单（关键交付）

| 实体            | 表  | schema | store CRUD             | 需补                                             |
| --------------- | --- | ------ | ---------------------- | ------------------------------------------------ |
| Canvas          | ✅  | ✅     | ❌                     | createCanvas/getCanvas/updateCanvas/listCanvases |
| FieldDefinition | ✅  | ✅     | ❌                     | 同 CRUD 方法                                     |
| FieldValue      | ✅  | ✅     | ❌                     | 同 CRUD 方法                                     |
| Template        | ✅  | ✅     | ❌                     | 同 CRUD 方法                                     |
| Relation        | ✅  | ✅     | ⚠️（只有 list/create） | 补 update/delete                                 |

**补法**（低风险机械工作）：`entityOps('canvas', record)` 通用机制 + `ports.ts` 端口方法，自动获得 op 同步。
