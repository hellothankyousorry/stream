# ARCHITECTURE.md — 系统架构

## 1. 形态

一个 TypeScript monorepo（npm workspaces），六个库包与三个应用：

```
apps/web             React 19 + Vite 7（产品界面；同时是桌面端的 UI）
                     src/notes/markdown  Markdown ⇄ 文档树的唯一定义
                     src/notes/blocks    块编辑器、`/` 菜单、公式弹窗、可解析图片
                     src/canvas          白板页面与文档信封
                     src/i18n            界面双语（zh/en）
apps/desktop         Tauri 2 外壳（Rust：窗口、文件、钥匙串；无业务规则）
apps/sync-server     Hono + node:sqlite（同步服务，只搬运密文）
  │
  ├── @stream/db         SQLite 持久层（迁移、op 应用、仓库）
  ├── @stream/feeds      Feed 解析（纯函数）
  ├── @stream/connectors 连接器注册表与接口
  │        └── @stream/feeds
  ├── @stream/sync       同步内核（HLC / op / 合并 / 协议）+ e2ee / blobs / service 子路径
  │        ├── @stream/identity  设备身份、密钥环、密钥信封、配对码
  │        │        └── @stream/crypto  密码学原语封装、批次信封、恢复短语
  │        └── @stream/core      领域模型、端口、ID、排序键、线协议类型
  └── @stream/core               └── (无依赖)
```

**依赖方向单向**：`apps → db | feeds | connectors → sync → identity → crypto`，全部指向 `core`。
`core` 不引用任何包；`sync` 不引用 `db`；`feeds` 不引用 `db`；**`apps/sync-server` 不引用 `@stream/crypto`**（有测试静态强制）。

`@stream/sync` 的主入口不引入密码学：`e2ee` / `blobs` / `service` 是独立子路径导出，只有真正需要同步的宿主才会加载 libsodium，纯本地模式的应用不会为此付出包体代价。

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

UI 的视觉语言由 **Design System v1**（`docs/DESIGN_SYSTEM.md`）约束：语义色 token、排版与间距 scale
都在 `apps/web/src/styles.css` 的 `:root` 里落地，组件不硬编码色值或字号；`#/design` 路由提供可运行的
token/组件展示页。

### 端口与适配器

`StreamStore`（`packages/core/src/ports.ts`）是 UI 唯一认识的存储契约：列出空间、创建笔记、加入空间、读订阅、标记已读、读写设置。

`SqlStore`（`packages/db/src/store.ts`）实现它，同时也实现 `SyncStore`（同步内核需要的三个方法：`vectorClock` / `opsSince` / `applyRemote`）。因此同一个对象既是产品仓库，也是同步端点。

**一处例外，如实记录**：备份/恢复用到三个**基础设施读取**——`export()`（导出数据库字节）、`syncCursor()`（恢复时的 `ops.seq` / `hlc.last` 下限）、`listAllAttachments()`（枚举附件字节）。它们不是产品语义，所以没有进 `StreamStore`，由 `StoreProvider` 暴露的具体 `SqlStore` 直接调用（`apps/web/src/lib/backup.ts`）。如果将来出现第二个适配器，这三处是唯一需要处理的点。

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
- `http.ts`（子路径 `e2ee`）：带超时与错误分类的 HTTP 客户端。
- `e2ee.ts`：把 op 批次加密成信封的 `SyncTransport` 实现，AAD 绑定路由元数据。
- `blobs.ts`：附件加密上传/下载、SHA-256 完整性校验、指数退避重试。
- `client.ts`（子路径 `service`）：`SyncClient` 门面 —— 建账户、入网、同步、撤销、恢复。
- `stream.ts`：通知通道客户端（SSE over `fetch`）—— 只把"该同步了"告诉上层，不携带数据、不推进游标。

同步服务在 `apps/sync-server`：passkey 验证（`@simplewebauthn/server`）、设备登记、密文批次与附件存储。它**不解析 op**，也没有任何领域表。接口与运维见 `docs/SYNC_SERVICE.md`，威胁模型见 `docs/SECURITY.md`。

传输层故意「笨」：它搬运不透明批次。HTTP、WebSocket、WebRTC、甚至一个共享文件夹都能实现同样两个调用。这让「换托管方式」不触碰同步逻辑，也让测试不需要服务器。

服务端另外提供一条 **SSE 通知通道**（`GET /v1/sync/stream`，WP6-A3）。它不在这两个调用之内，也不改变它们：通知只说"别的设备写了东西"，客户端收到后仍然走 `handshake` + `exchange`，由向量时钟决定传什么。没有这条通道的传输实现照样正确，只是慢——轮询仍是兜底。

细节与验证结果见 `docs/SYNC.md`。

## 5. 平台策略

| 平台    | 外壳                 | 密钥             | 数据库                    | 状态                                               |
| ------- | -------------------- | ---------------- | ------------------------- | -------------------------------------------------- |
| Web     | Vite 静态构建        | `EncryptedVault` | sql.js + IndexedDB 快照   | 已实现                                             |
| Desktop | Tauri 2 + WebView2   | `KeychainVault`  | 同一驱动 + 原子写本机文件 | 已构建、已安装、15 步点击验收（`DESKTOP.md` §2.8） |
| Mobile  | 复用 Web 构建 + 外壳 | `EncryptedVault` | sql.js + OPFS             | 未实现                                             |

选择「同一份 Web 代码 + 不同外壳」而不是「每个平台一套 UI」：领域模型、同步、视图都在 TypeScript 里，外壳只负责文件与系统集成。

### 5.1 平台接缝

平台差异被收敛到一个接口（`apps/web/src/platform/types.ts`）：

```ts
interface AppPlatform {
  kind: 'web' | 'desktop';
  createVault(): Promise<SecretVault>; // 密钥存哪
  database: DatabaseBackend; // 独占所有权与字节落盘（acquire / open / persist / describe）
  attachments: AttachmentStore; // 附件字节存哪（put / bytes / url / remove）
  feedFetcher: FeedFetcher; // feed 怎么抓（Web 走 fetch + CORS 边界，桌面走 Rust 命令）
  saveBackup(bytes, name): Promise<string | null>;
  saveFile(bytes, name, mime): Promise<string | null>; // 导出任意文件
}
```

- **一个 `dist/` 服务两种形态**：运行时检测 `__TAURI_INTERNALS__` 决定用哪个实现，桌面模块懒加载，浏览器永不下载 IPC 层。
- **`db.ts` 与 `sync.ts` 都不再知道平台**：前者问平台要驱动与 `persist`，后者问平台要 vault。桌面端因此在结构上**无法**悄悄退回浏览器那份被包裹的密钥。
- **附件字节与元数据分离**：数据库只存附件元数据（名称、MIME、大小、`sha256`、`blobKey`），字节走 `attachments` 端口——浏览器存 IndexedDB、桌面存数据目录下 `attachments/` 子目录。因此一条同步来的附件行可以先于字节到达，UI 必须容忍"有引用、无字节"的状态。
- **Feed 抓取同样是一个接缝**：`feedFetcher` 在 Web 端是 `fetch()`（受同源策略约束，跨域失败被诚实报告为 `cors`），桌面端是 Rust `fetch_feed` 命令（reqwest，不受 CORS 约束，且带 SSRF 防护、超时、大小上限、重定向限制）。SSRF 规则在 Rust 侧强制（可信边界）、在 TypeScript 侧 best-effort（`checkFeedUrl`），两处实现对齐（ADR-0026）。
- 窗口、托盘、菜单**不进**这个接口：它们没有产品语义，不随实现变化，留在 Rust 与外壳配置里。

代价是 Web 端每写一次要序列化整个数据库（当前数据量下可接受）。桌面端目前复用同一路径，原生驱动是 ADR-0019 记录的下一步。

同一 origin 的多个浏览器页面有各自的内存 SQLite，因此整个数据库生命周期必须先获得 `DatabaseBackend.acquire()` 的独占所有权。Web 端使用原生 Web Locks，等待页面不读取业务数据库、初始化同步或恢复；关闭或刷新所有者页面后，下一页面打开最新快照。桌面仍由原生单实例管理独占。页内持久化按请求顺序执行，恢复提交先冻结新的持久化并等待已发出的写入结束，随后才保存回滚副本与替换数据库。读取错误会显式报告，不触发首次运行种子写入。

恢复成功后旧页面保持冻结直至重新加载。下一次启动在持锁状态下检查恢复标记，验证成功后清理标记与副本；清理失败不会把健康的新库替换为旧库。待恢复库不可打开且保护副本缺失时，保留现场并报告启动错误。实现及限制见 [WP9-A 验收](WP9_A_RELIABILITY.md)。

细节：`docs/DESKTOP.md`，决策：ADR-0018 / 0019 / 0020 / 0024。

## 6. 身份与多设备

目标：**同一个人的多台设备共享一个数据空间，服务端不存储明文内容。** 已实现（ADR-0011/0014）。

- **设备身份**：每台设备生成独立 X25519 密钥对；device id 进 HLC 与 op 归属，私钥不出设备（`SecretVault` 抽象）。
- **账户身份**：passkey（WebAuthn）只用于证明"是账户主人"，用来注册/撤销设备。它与加密解耦——换认证方式不影响已有数据（`SECURITY.md` §2）。
- **解密能力**：空间密钥 ring。epoch 0 由恢复短语派生，epoch ≥1 随机并在设备间用 `crypto_box_seal` 分发。服务端只中转封装后的密文。
- **入网**：新设备出示短码 → 已授权设备批准并封装密钥 → 新设备凭码领取 token 并解封密钥（ADR-0014）。
- **撤销**：先删 token，再轮换 epoch，最后广播，存活设备自动补领（ADR-0014）。
- **授权（连接器凭据）**：仍不入库；桌面端可放系统钥匙串（`SecretVault` 已就位），Web 端只放会话内存。

服务端可见范围（账户 id、设备 id、序号区间、大小、时间）与不可见范围（任何内容）见 `SECURITY.md` §4。

## 7. 扩展性

- **连接器**：`ConnectorDescriptor` 声明类型、能力、认证方式、配置字段与人类可读权限；`ConnectorResult` 统一返回 `ParsedItem[]`。新增一个来源 = 新增一个 descriptor + 一个 fetch 函数，不改核心。
- **模板与字段**：`templates` / `field_definitions` / `field_values` 已在数据模型中，节点可以有结构化字段而不只是正文。
- **视图**：`ViewConfig` 存在 Space 上，同一条内容在不同空间可以有不同呈现，不需要复制数据。

## 8. 成本

当前架构的持续成本：

| 项         | 现状           | 说明                                                               |
| ---------- | -------------- | ------------------------------------------------------------------ |
| 托管       | 0              | 纯静态构建，无服务端                                               |
| 数据库     | 0              | 用户设备本地                                                       |
| 同步服务   | 可运行，未托管 | 单进程 + 单文件 SQLite；一个最小实例即可，无第三方服务（ADR-0012） |
| 第三方 API | 0              | 连接器使用公开接口，用户自带凭据                                   |

引入付费服务必须先升级给用户（见 `AGENTS.md` 第 6 节）。

## 9. 明确的非目标

- 微服务。当前单体 + 模块边界，直到有真实证据。
- 服务端业务逻辑。服务端只做 op 搬运与鉴权，冲突解决在客户端。
- 通用 ORM。SQL 直接写在 schema/mapping 层，覆盖面小且可控。

WP9-D 可读导出和备份共享脱离快照与平台附件读取/文件保存接口。独立 `lib/library-export.ts` 对快照执行明确内容字段投影，避免通过 Notes 的 200 条视图上限读库。归档格式及限制见 [WP9-D](WP9_D_EXPORT.md)。
