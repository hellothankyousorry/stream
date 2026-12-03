# ARCHITECTURE.md — 系统架构

## 1. 形态

一个 TypeScript monorepo（npm workspaces），五个库包与一个应用：

```
apps/web            React 19 + Vite 7
  │
  ├── @stream/db        SQLite 持久层（迁移、op 应用、仓库）
  ├── @stream/feeds     Feed 解析（纯函数）
  ├── @stream/connectors 连接器注册表与接口
  │        │
  │        └── @stream/feeds
  ├── @stream/sync      同步内核（HLC / op / 合并 / 协议）
  └── @stream/core      领域模型、端口、ID、排序键
             └── (无依赖)
```

**依赖方向单向**：`apps → db | feeds | connectors → sync → core`。`core` 不引用任何包；`sync` 不引用 `db`；`feeds` 不引用 `db`。

这条规则不是审美：它保证领域模型可以在浏览器、桌面、测试进程里跑同一份代码，也保证同步逻辑可以在没有数据库的情况下被验证。

## 2. 分层

```
┌─────────────────────────────────────────────┐
│ UI（apps/web/views）                         │  只依赖端口
├─────────────────────────────────────────────┤
│ 应用服务（StoreProvider / hooks）             │  事务边界、持久化时机
├─────────────────────────────────────────────┤
│ 端口（core/ports.ts: StreamStore）            │  产品语义
├─────────────────────────────────────────────┤
│ 适配器（db/SqlStore）                         │  SQL + op log + 合并应用
├─────────────────────────────────────────────┤
│ 驱动（SqlDriver: sql.js | node:sqlite）       │  唯一与 SQLite 打交道的地方
└─────────────────────────────────────────────┘
```

UI 里没有一句 SQL，也没有一处 `import sql.js`。换掉持久层不需要碰视图。

### 端口与适配器

`StreamStore`（`packages/core/src/ports.ts`）是 UI 唯一认识的存储契约：列出空间、创建笔记、加入空间、读订阅、标记已读、读写设置。

`SqlStore`（`packages/db/src/store.ts`）实现它，同时也实现 `SyncStore`（同步内核需要的三个方法：`vectorClock` / `opsSince` / `applyRemote`）。因此同一个对象既是产品仓库，也是同步端点。

`SqlDriver`（`packages/db/src/driver/types.ts`）只暴露 `run / all / get / transaction / close / export?`。两个实现：

- `driver/sqljs.ts`——WASM，浏览器与测试使用，支持 `export()` 得到数据库字节。
- `driver/node-sqlite.ts`——Node 22 内置 `node:sqlite`，桌面/服务端使用，无第三方原生依赖。

同一套仓库测试对两个驱动都跑（`store.test.ts`），防止行为漂移。

## 3. 一次写入发生了什么

```
UI 调用 store.createNote()
  → SqlStore 用 makeNode / makeNote 构造实体（core 工厂，注入 id 与时间）
  → entityOps 把实体拆成字段级操作（op），每条带 HLC + 单调 seq
  → driver.transaction:
       for each op:
         INSERT INTO ops ... ON CONFLICT(id) DO NOTHING   -- 不可变日志
         applyOp(driver, spec, op)                        -- 物化到表
       UPDATE meta SET ops.seq / hlc.last
  → StoreProvider 把 SQLite 快照写入 IndexedDB（Web 端）
  → revision++，订阅者重新查询
```

不变量：

1. **op log 与实体表在同一个事务里更新**，不会出现「写进日志但没进表」或反之。
2. **合并规则只有一个地方**（`packages/sync/src/merge.ts` + `packages/db/src/apply.ts`），本地写入与远端写入走同一条路径。远端到达不会「特殊对待」。
3. **事务失败则整体回滚**，op 也不会留下。

## 4. 同步的位置

同步是独立包，不认识 SQL：

- `hlc.ts`：混合逻辑时钟（物理时间 + 逻辑计数 + deviceId），编码成可排序字符串。
- `ops.ts`：op 结构与校验、向量时钟运算。
- `merge.ts`：字段级 LWW 合并、tombstone、快照导出/恢复。
- `protocol.ts`：`SyncTransport` 两个方法（`handshake` / `exchange`）与 `SyncEngine.sync()` 的一轮流程。
- `hub.ts`：内存 hub 与离线 transport，用于测试与演示。

传输层故意「笨」：它搬运不透明批次。HTTP、WebSocket、WebRTC、甚至一个共享文件夹都能实现同样两个调用。这让「换托管方式」不触碰同步逻辑，也让测试不需要服务器。

细节与验证结果见 `docs/SYNC.md`。

## 5. 平台策略

| 平台    | 外壳                             | 数据库                      | 状态                 |
| ------- | -------------------------------- | --------------------------- | -------------------- |
| Web     | Vite 静态构建                    | sql.js + IndexedDB 快照     | 已实现               |
| Desktop | Tauri（计划）                    | `node:sqlite` / SQLite 文件 | 驱动已实现，外壳未接 |
| Mobile  | 复用 Web 构建 + 原生外壳（计划） | sql.js + OPFS               | 未实现               |

选择「同一份 Web 代码 + 不同外壳」而不是「每个平台一套 UI」：领域模型、同步、视图都在 TypeScript 里，外壳只负责文件与系统集成。代价是 Web 端每写一次要序列化整个数据库（当前数据量下可接受，数据量上来后切到 OPFS 增量写，见 ADR-0002）。

## 6. 身份与多设备

设计目标：**同一个人的多台设备共享一个数据空间，服务端不存储明文内容。**

- 设备身份：首次启动生成 device id（`localStorage` + `meta.device.id`），用于 HLC 与 op 归属。
- 账户身份（未实现）：计划采用 passkey/OIDC 登录换取一个「空间密钥」的封装，端到端加密 op 批次。服务端只见密文与向量时钟。
- 授权：连接器凭据不进数据库，桌面端放系统钥匙串，Web 端只放会话内存。

这条路径还没有代码，属于 Roadmap 的 Sync Service 工作包；在此之前不存在任何「账号」概念，也不会上传数据。

## 7. 扩展性

- **连接器**：`ConnectorDescriptor` 声明类型、能力、认证方式、配置字段与人类可读权限；`ConnectorResult` 统一返回 `ParsedItem[]`。新增一个来源 = 新增一个 descriptor + 一个 fetch 函数，不改核心。
- **模板与字段**：`templates` / `field_definitions` / `field_values` 已在数据模型中，节点可以有结构化字段而不只是正文。
- **视图**：`ViewConfig` 存在 Space 上，同一条内容在不同空间可以有不同呈现，不需要复制数据。

## 8. 成本

当前架构的持续成本：

| 项         | 现状   | 说明                                                          |
| ---------- | ------ | ------------------------------------------------------------- |
| 托管       | 0      | 纯静态构建，无服务端                                          |
| 数据库     | 0      | 用户设备本地                                                  |
| 同步服务   | 未上线 | 上线后是唯一的经常性成本；op 批次小，可用最便宜的 KV/对象存储 |
| 第三方 API | 0      | 连接器使用公开接口，用户自带凭据                              |

引入付费服务必须先升级给用户（见 `AGENTS.md` 第 6 节）。

## 9. 明确的非目标

- 微服务。当前单体 + 模块边界，直到有真实证据。
- 服务端业务逻辑。服务端只做 op 搬运与鉴权，冲突解决在客户端。
- 通用 ORM。SQL 直接写在 schema/mapping 层，覆盖面小且可控。
