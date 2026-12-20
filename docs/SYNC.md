# SYNC.md — 本地优先与同步

> 目标不是「有网时能同步」，而是**没有网时产品仍然完整**，有网时多台设备能收敛到同一状态，且任何冲突都不会丢数据。

## 1. 问题拆解

同步不是一件事，是六件事：

| 问题     | 本设计的回答                                        |
| -------- | --------------------------------------------------- |
| 离线编辑 | 所有写入先落本地 op log，网络不在写入路径上         |
| 顺序     | 混合逻辑时钟（HLC）给出全序，不依赖设备时钟正确     |
| 并发冲突 | 字段级 LWW（last-writer-wins），比整行 LWW 少丢数据 |
| 删除传播 | 墓碑字段 `__deleted` 作为普通 op，可乱序、可重放    |
| 恢复     | 快照 + 后续 op 可重建状态；导出/导入即备份          |
| 一致收敛 | 合并函数幂等、可交换、与到达顺序无关（有测试证明）  |

## 2. 为什么是「操作日志 + 字段级 LWW」

### 候选方案对比

| 方案                                    | 优点                               | 缺点                                               | 结论                                                 |
| --------------------------------------- | ---------------------------------- | -------------------------------------------------- | ---------------------------------------------------- |
| **整行 LWW**                            | 实现最简单                         | 两台设备改同一行的不同字段会互相覆盖               | 拒绝：丢数据太容易                                   |
| **字段级 LWW（本方案）**                | 不同字段的并发编辑都保留；实现可控 | 同一字段仍然二选一                                 | 采用                                                 |
| **CRDT 文本（Yjs / Automerge / Loro）** | 同字段并发也能合并且不丢字符       | 状态体积与复杂度上升；需要引入成熟库并绑定文档格式 | 正文层**后续复用**（见 OPEN_SOURCE），不作为全库方案 |
| **OT（操作变换）**                      | 协同编辑成熟                       | 需要中心服务器排序，与本地优先冲突                 | 拒绝                                                 |
| **服务端权威时间戳**                    | 简单                               | 离线不可用；时钟/顺序由服务端决定                  | 拒绝                                                 |
| **Dolt / 数据库级同步**                 | 无需自己写合并                     | 绑定单一数据库，冲突语义不可控，退出成本高         | 拒绝                                                 |

结论：**元数据与结构化字段用字段级 LWW；富文本正文在需要多人/多设备同时编辑同一段时，再把 CRDT 文本库作为「载荷内部」的方案接入。** 领域模型不因此改变：`Note.text` 可以替换为 CRDT 文档的序列化结果，而 `Node`/`Membership` 的合并规则不变。

### 关键取舍

WP9-B 通过本地不可变 op log 提供正文历史，即使某次正文写入在 LWW 中落败，只要该 op 已同步到本机，也可以预览及明确确认恢复。恢复是新的正文写入。HLC 只能为历史排序，无法仅凭时钟判断哪两个版本确实并发；目前正文仍按 LWW 收敛，用户可取回参与竞争的完整正文。

- **LWW 的时间来自 HLC，不来自设备时钟。** 设备时钟可能错一天，HLC 吸收远端时钟后仍然单调。
- **一条 op 只写一个字段。** 这让冲突粒度最细，也让「部分到达」不会破坏实体。
- **删除也是一个字段写入**（`__deleted = true`），因此删除与编辑走同一条合并路径，不需要单独的 tombstone 表与 GC 逻辑。

## 3. 时钟

HLC 编码成可排序字符串：`<48-bit wall>-<16-bit counter>-<deviceId>`。

- `now()` 不在写入路径里做阻塞：只取 `Date.now()`。
- 同一毫秒内多次写入靠 counter 递增。
- 收到远端 op 时 `receive()`：若远端时钟更大，本地时钟被推到 `max(local, remote)`，保证之后的本机写入排在已知历史之后。
- 时钟回拨（用户改系统时间、NTP 校正）不会让新写入排到旧写入之前。

验证：`hlc.test.ts` 覆盖往返、字符串序等价于时间序、同毫秒并发、时钟回拨、吸收远端时钟、持久化后不倒退。

## 4. 合并

`merge.ts` 的 `EntityRecord` 为每个字段保存 `{ value, hlc }`，写入时比较 HLC：更大者胜，相等时按 op id 决胜（保证确定性）。

`MaterializedState.applyOps(ops)` 返回 `{ applied, ignored, entities }`，并且：

- **幂等**：同一批 op 重放不改变最终状态。
- **可交换**：任意投递顺序到达同一状态（测试用全排列验证小规模 op 集）。
- **删除优先于陈旧编辑**：墓碑已存在时，更旧的编辑不会复活实体；但**真正并发的删除/编辑冲突会被检测到**并暴露为冲突，而不是静默丢弃。

快照（`Snapshot`）是 `{ version, entities, clocks }`，可以 JSON 序列化；恢复 = 快照 + 快照之后的 op。版本不匹配会显式拒绝，避免用错误结构静默加载。

## 5. 协议

一轮同步只有两次调用：

```
client                          peer / hub
  │ handshake({deviceId, clocks}) │
  │──────────────────────────────▶│
  │◀──────────{clocks}            │   peer 已有什么
  │ exchange({clocks, ops})        │   只发 peer 缺的
  │──────────────────────────────▶│
  │◀────{clocks, ops, accepted, rejected}
```

推与拉在同一轮完成，两台设备改同一字段时一次往返即收敛，不会来回摆动。

`SyncTransport` 只有两个方法，这是刻意的：HTTP、WebSocket、WebRTC data channel、共享文件夹都能实现。`hub.ts` 里的内存 hub 就是同一接口的一个实现，测试与三设备收敛演示都用它。

## 6. 原型与验证证据

原型不是文档，是代码：`packages/sync`（纯逻辑）+ `packages/db`（持久化）+ `packages/sync/src/testing.ts`（多设备仿真）。全部断言在 `npm test` 中执行，**120 个测试全部通过**，其中同步相关：

| 场景                            | 测试                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------- |
| 两台设备各自离线编辑后收敛      | `converges after both sides sync`                                                                 |
| 不同字段的离线编辑都保留        | `merges independent offline edits on different fields`                                            |
| 同一字段并发，两端结果一致      | `resolves a same-field conflict identically on both devices`                                      |
| 已同步后再次同步不重复发送      | `sends nothing on a second sync`                                                                  |
| 断网期间继续写入                | `keeps accepting local writes while the network is down`                                          |
| 重连后排空积压                  | `drains the backlog after reconnecting`                                                           |
| 三设备经 hub 收敛               | `converges through a shared hub`                                                                  |
| 删除传播到所有设备              | `propagates a deletion to every device`                                                           |
| hub 接收顺序不同也收敛          | `converges even when the hub is written in a different order`                                     |
| 一台设备时钟快一天              | `remains deterministic when one device clock is a day ahead`                                      |
| 客户端重复上传只存一次          | `stores each op once even when a client re-uploads`                                               |
| 任意投递顺序收敛                | `converges for any delivery order of the same op set`                                             |
| 重放幂等                        | `is idempotent when the same ops are replayed`                                                    |
| 陈旧写入不覆盖新值              | `keeps an older write from overwriting a newer one on a re-sync`                                  |
| 删除后陈旧编辑不复活            | `does not resurrect a tombstoned node when a stale edit arrives later`                            |
| 真正并发的删除/编辑被识别为冲突 | `detects a genuine concurrent delete/edit conflict instead of hiding it`                          |
| 快照 + 后续 op 重建一致状态     | `reconstructs identical state from a snapshot plus later ops`                                     |
| 快照可 JSON 序列化              | `is JSON serialisable (recovery from disk)`                                                       |
| 拒绝未知快照版本                | `rejects unknown snapshot versions`                                                               |
| SQLite 跨重启继续 seq 与 HLC    | `continues the op sequence and HLC across restarts`                                               |
| 残留残缺行不崩溃、补齐后可见    | `hides a row that does not satisfy its schema yet` / `keeps the row once the creating ops arrive` |

### 服务端的实现状态（2026-12 更新）

原「未验证」清单中的三项已经落地，不再属于缺失：

| 项           | 现状                                                                                                             |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| 真实网络传输 | `apps/sync-server`（Hono）+ `@stream/sync/e2ee` 的加密 `SyncTransport`，跨真实 socket 验证，含断网/重启/撤销场景 |
| 端到端加密   | 批次级 AEAD + 密钥层次 + 设备间封装分发 + 轮换 + 短语恢复（ADR-0011、`SECURITY.md`）                             |
| 附件字节同步 | 加密上传/下载 + SHA-256 完整性校验 + 幂等重试（ADR-0013）                                                        |

仍然未实现（不要当作已完成）：

- **op log 压缩/GC**：日志只增不减。压缩需要「所有设备的最小确认游标」，服务端已能提供向量时钟，压缩逻辑未写。
- **大规模性能**：测试数据在数百 op 量级，没有十万级基准。
- **正文同字段冲突副本**：见 §7。
- **附件分块续传**：单次上传上限 32 MB。

## 7. 冲突的用户可见性

字段级 LWW 会静默选择一方。这对元数据（标题、排序、颜色）可以接受，对正文则不够。因此规则是：

- 元数据冲突：LWW，不打扰用户。
- 正文冲突：保留败方版本为 `conflict copy`（写入一个带 `origin: 'import'` 的新 Node，并在 Relation 中标 `kind: 'conflict'`），由用户决定保留哪个。

**当前只实现了元数据 LWW 与「并发删除/编辑冲突检测」；正文冲突副本尚未实现。** 这条写在这里是为了避免被误认为已具备。

## 8. 删除与恢复

- 删除 = `__deleted: true` 的 op，实体保留在库中但对读取不可见。
- 恢复 = 写入 `__deleted: false` 的新 op，状态自然回到可见。
- 垃圾回收：只有当**所有已知设备**的向量时钟都越过了该 tombstone，才可物理清理。当前不清理（数据量小，优先保证正确）。

### 8.1 墓碑保留策略（明确写出来，而不是"以后再说"）

清理墓碑需要知道"每台设备最少读到哪一条"，而服务端目前**不记录设备游标**（它按 `MAX(seq_to) GROUP BY device_id` 现算向量时钟，不保留历史水位）。在缺少这个水位的情况下清理墓碑会导致两种真实事故：长期离线的设备重新上线后看到已删除内容"复活"，或者它推回的旧 op 把删除覆盖掉。

所以当前策略是**只增不删**，并且有测试守住它：

- `propagates deletion, ignores replays and does not resurrect`：删除后陈旧编辑不回魂；**新加入的设备也继承删除**（说明墓碑在传播，而不是本地隐藏）。
- 代价：`ops` 表长期增长。触发条件与方案写在 `ROADMAP.md`（op log 压缩），不在此假装已完成。

### 8.2 幂等、游标与重试

| 机制       | 实现                                                               | 为什么这样够                                                                     |
| ---------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| 批次幂等   | 批次 id 由 `b_<deviceId>_<seqFrom>_<seqTo>` 决定                   | 重传同一个区间就是同一个批次，服务端返回 `duplicate` 而不是再存一份              |
| 重叠拒绝   | 同设备不同 id 但区间重叠 → 服务端拒绝并给出 `rejections.reason`    | 两个写者共用一个 device id 会污染向量时钟，宁可显式失败                          |
| 游标       | 向量时钟，由本地 `ops` 表派生；不单独维护"已同步到哪"的元数据      | 派生值不会与事实不一致；丢了重算即可                                             |
| 重试       | 失败就再调一次 `syncNow()`；没有退避状态机                         | 因为幂等，重试是安全的；复杂度留在传输层（`SyncHttp` 错误分类 + blob 退避）      |
| 附件重传   | 按地址幂等，3 次指数退避（50/150/350ms），仅对瞬时错误重试         | 服务端已存在时返回 `stored: false`，不重复占用空间                               |
| 服务重启   | token 与批次都在 SQLite 里，重启后同一 token 继续有效              | 测试用**真实子进程**重启，不是同进程重新监听（`tests/sync-two-devices.test.ts`） |
| 客户端重启 | 身份、密钥环、token 走 `SecretVault`；数据走 SQLite                | 重启后 device id / account / epoch 与 op 数不变，且不会重传已有批次              |
| 本地备份   | `store.export()` → 一份完整 SQLite 文件；`restoreStore()` 写新路径 | 备份是数据，不是访问权（不含密钥，见 ADR-0015）                                  |

## 9. 决策记录

- ADR-0003：字段级 LWW + HLC
- ADR-0004：墓碑删除，不物理删除
- ADR-0005：HLC 吸收远端时钟
- ADR-0007：传输层保持最小接口
- ADR-0011：批次级 E2EE 与密钥层次
- ADR-0012：单进程同步服务
- ADR-0013：附件密钥化寻址
- ADR-0014：设备入网与撤销

## 10. 相关文档

- `docs/SYNC_SERVICE.md` — 服务端接口、数据表、运维与故障恢复
- `docs/SECURITY.md` — 威胁模型、密钥架构、已知缺口
- `docs/SYNC_OPEN_SOURCE_REVIEW.md` — 同步相关依赖的选型审查
- `docs/TESTING.md` — 测试分层、真实 vs 模拟、需求 → 测试映射

## WP13-B 属性与视图收敛

沿用既有 op 协议。Space.view 与 workspace 分别为 JSON LWW 字段，同一个配置字段内的并发编辑仍整体择胜。FieldValue 使用 deterministicId("field-value:" + nodeId + ":" + fieldId)，离线首次写同一属性归于同一实体，value 按 HLC LWW，其清空采用 __deleted，普通值写入不改删除标志。仅在明确对已知 tombstone 再次填写时产生 restore op。旧随机 ID 的值仍可读取，若 canonical 行已出现则优先该行（含 tombstone），避免旧值在清空后复活。不引入业务唯一索引或数据库迁移。
