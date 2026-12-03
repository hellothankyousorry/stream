# ADR-0004 — 删除是墓碑，不是物理删除

- 状态：已接受
- 日期：2026-12-03

## 背景

一台设备离线时删除了内容，另一台仍持有它。若本地物理删除，重连后旧副本会被同步回来——内容「复活」。这是本地优先系统最常见的正确性缺陷。

## 决策

1. 删除表达为普通字段写入：`__deleted = true`，随 op 传播。
2. 读取路径过滤 `deleted_at IS NOT NULL`，实体在库中保留。
3. 恢复 = 写入 `__deleted = false` 的新 op，不需要特殊逻辑。
4. 物理清理（GC）只在**所有已知设备**的向量时钟都越过该墓碑之后进行；当前不清理。

## 考虑的替代方案

| 方案              | 否决原因                                         |
| ----------------- | ------------------------------------------------ |
| 物理 `DELETE`     | 无法传播，必然复活                               |
| 独立 tombstone 表 | 需要两套合并逻辑，且删除与编辑的先后关系难以判定 |
| 服务端权威删除    | 离线不可用                                       |

## 后果

- 正面：删除可传播、可恢复、可审计；删除与编辑走同一合并路径。
- 负面：数据库只增不减；需要 GC 设计（依赖设备确认游标）。
- 负面：误删的内容在 GC 前仍可被恢复（对个人环境是优点）。

## 验证

- `propagates a deletion to a device that still has the row`
- `does not resurrect a tombstoned node when a stale edit arrives later`
- `can be explicitly restored after deletion`
- `propagates deletions and does not resurrect them`（SQLite 层）
