# ADR-0017 — 业务唯一性交给应用，不交给数据库

- 状态：已接受（2026-12）
- 相关：`packages/db/src/schema.ts`（迁移 2）、`packages/db/src/store.ts`、`docs/SYNC.md`

## 背景

基线 schema 有四条业务唯一索引：

```sql
CREATE UNIQUE INDEX memberships_unique   ON memberships(node_id, space_id);
CREATE UNIQUE INDEX field_values_unique  ON field_values(node_id, field_id);
CREATE UNIQUE INDEX sources_url          ON sources(url, kind);
CREATE UNIQUE INDEX feed_items_external  ON feed_items(source_id, external_id);
```

单写入者时这是对的：它保证"一条笔记在一个空间里只出现一次"。多设备时它是**分布式系统里的地雷**。

真实故障（浏览器 E2E 发现，不是推演）：两台全新设备都写入了同一份示例订阅源（同一个 url + kind，不同 id）。B 合并 A 的 op 时插入第二行，`UNIQUE` 冲突抛出，`applyRemote` 的整个事务回滚 —— **同步彻底失败**，而且失败信息是一个 SQLite 约束名，用户完全无法处理。

同一个坑对 `memberships` 更常见：两台设备离线时都把同一篇笔记放进同一个空间，各自生成一个 membership id，合并时必炸。

## 决策

删除这四条业务唯一索引（迁移 2），改为普通索引；唯一性由应用层在写入前查重，重复行在读取时折叠。

- 写入路径本来就已经先查（`attachNodeToSpace`、`addSource`、`addFeedItem`），索引只是"安全网"，而这张网只在合并时被触发。
- 读取路径新增折叠：`listNodesInSpace` 按 nodeId 去重，`listSources` 按 url+kind 去重。**保留两行而不是删一行** —— 删任意一行都是静默的数据丢失，而多余的行在合并后可能被对方引用。
- `ops(device_id, seq)` 这类**技术唯一约束**保留：它是幂等性的基础，冲突意味着真正的 bug，必须炸。

## 判据（写进 AGENTS.md）

> 可同步实体的业务唯一性必须由应用层保证；数据库唯一约束只能用于"单写入者可保证、冲突即 bug"的技术字段。

区分标准很简单：**两台设备各自合法操作能否产生同样的值？** 能，就不能建唯一索引。

## 后果

- 同步不再因重复关联而整体失败；最坏情况是库里多一行，读出来还是一条。
- 代价：读取多一次内存去重（数据量小，忽略不计）；理论上可能出现两个 membership 指向同一对 node/space，`order_key` 不同 —— 取 `order_key` 最小的那条展示，行为稳定。
- 迁移是 `schema.ts` 的 `MIGRATION_2`，对新库与老库都执行；基线保持不变（迁移不可回改）。
- 未来若要做"空间内排序去重"或"回收多余行"，需要在**所有设备都确认过**之后才能物理删除（同 tombstone 的 GC 规则）。
