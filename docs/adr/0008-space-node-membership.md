# ADR-0008 — Space / Node 分离，Membership 与 Relation 分离

- 状态：已接受
- 日期：2026-12-03

## 背景

大多数笔记产品把「文件夹」与「条目」做成树，条目只有一个父节点。Stream 要求：空间可嵌套、一条内容可属于多个空间、空间同时承载视图配置、内容之间还有独立的关系。

## 决策

1. **Space 与 Node 是两类实体**，各自有 id 与生命周期。
2. **Membership 是独立实体**：`(nodeId, spaceId, orderKey, pinned, addedAt)`。多归属 = 多条 Membership，不复制 Node。
3. **Relation 是另一个实体**：有向边 + kind + label + weight。
4. **ViewConfig 存在 Space 上**（`space.view`），不存 Node。
5. 删除 Space 级联删除其子空间与 Membership，但**不删除 Node**（内容可能属于别的空间）。
6. 删除 Node 级联删除它的载荷（Note/Canvas/Attachment 元数据）与全部 Membership。

## 考虑的替代方案

| 方案                                     | 否决原因                                              |
| ---------------------------------------- | ----------------------------------------------------- |
| 树形 `parentId` 挂在条目上（文件夹模型） | 天然单归属，多归属要复制内容，编辑分裂                |
| 标签（tag）替代空间                      | 标签没有排序、嵌套、视图配置，不能承载「工作区」      |
| Membership 与 Relation 合并为「边」      | 移动节点与修改引用会变成同一种操作，无法分别同步/撤销 |
| 视图配置存在用户设置里（全局）           | 同一批内容无法在不同空间用不同呈现                    |

## 后果

- 正面：多归属免费；同一条笔记在「项目」和「阅读」里是同一个对象，编辑一处另一处同步更新。
- 正面：视图是空间的能力，不需要复制数据即可多视图。
- 负面：查询需要 join（`memberships` + `nodes`），列表页比单表查询多一次往返；已通过批量 `nodesByIds` 缓解。
- 负面：删除语义更细，用户需要理解「移出空间」与「删除内容」的区别——UI 上用文案明确（「从 X 移除」vs「删除空间」）。

## 验证

- `lets one node live in several spaces`
- `detaches without deleting the node`
- `deletes a space with its descendants`
