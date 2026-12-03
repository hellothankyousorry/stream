# ADR-0002 — SQLite 作为唯一持久层，驱动可替换

- 状态：已接受
- 日期：2026-12-03

## 背景

本地优先要求：数据在本机可读、可事务化、可导出、可迁移，并且同一份逻辑能在 Web、桌面、测试进程里跑。候选是「浏览器用 IndexedDB、桌面用 SQLite」的双实现，或「统一 SQLite + 不同驱动」。

## 决策

1. **统一使用 SQLite 数据模型与 SQL**，通过 `SqlDriver` 接口隔离环境差异。
2. 两个驱动：
   - `driver/sqljs.ts`：sql.js（WASM），用于浏览器与测试，支持 `export()` 取整库字节。
   - `driver/node-sqlite.ts`：Node 22 内置 `node:sqlite`，用于桌面/服务端，**无第三方原生依赖**。
3. 浏览器的持久化：每次提交后把整个数据库快照写入 IndexedDB（`apps/web/src/lib/idb.ts`）。
4. 不使用 ORM；表结构由 `TableSpec` 声明式描述，SQL 集中在 `schema.ts` / `mapping.ts` / `apply.ts`。

## 考虑的替代方案

| 方案                 | 否决原因                                                            |
| -------------------- | ------------------------------------------------------------------- |
| IndexedDB 直接存实体 | 两套查询语义；事务能力弱；无法复用桌面端逻辑                        |
| better-sqlite3       | 需要原生编译（Windows 上构建失败），与「可复现安装」冲突            |
| PouchDB / RxDB       | 自带复制模型，与字段级 LWW 重叠且不可局部替换（见 OPEN_SOURCE 3.4） |
| Drizzle / Prisma     | 隐式迁移与查询生成，op 应用路径需要精确控制 SQL                     |
| OPFS 直接写 SQLite   | 浏览器支持尚不整齐；快照方案在当前数据量下足够                      |

## 后果

- 正面：同一套 schema、迁移、仓库代码在三端复用；测试可以跑两套驱动并对比行为。
- 负面：Web 端每次写入序列化整库（当前 ~1MB 量级，开销可接受）；数据量增长后需要迁移到 OPFS 增量写或 wa-sqlite。
- 负面：`sql.js` 是 WASM，首屏需要加载约 690KB（gzip ~340KB）。

## 迁移路径

1. 数据量或写入频率成为瓶颈时，切换到 OPFS + `wa-sqlite`（同样实现 `SqlDriver`，只改 `driver/sqljs.ts` 一个文件与 `db.ts` 的初始化）。
2. 快照格式不变（仍是 SQLite 文件字节），旧数据可直接被新驱动打开。
3. 桌面端把驱动换成 `node-sqlite`，数据库路径指向用户数据目录。

## 验证

`store.test.ts` 对 WASM 驱动覆盖：迁移幂等、空间/笔记/归属、级联删除、设置、op 记录、残缺行、跨库同步、导出/导入往返、跨重启的 seq 与 HLC 连续性。
