# Stream

Stream 是一个本地优先（local-first）的个人数字环境：笔记、阅读、知识空间与可选的 AI 层，运行在你自己的设备上。

当前仓库处于 **Foundation 阶段**：领域模型、同步引擎、端到端加密的多设备同步、持久层、订阅解析与一个可运行的最小应用已经落地，并配有自动化质量门禁。产品功能仍在早期，但架构与数据模型已经是可演进的基础，而不是演示原型。

```
npm install
npm run dev          # http://localhost:5173
npm run sync:serve   # 本地同步中继，默认 http://localhost:8790
npm run verify       # format + lint + typecheck + test + build
npm run security     # npm audit（high 及以上）
```

要求 Node >= 22（使用了内置 `node:sqlite` 作为桌面/服务端驱动）。

## 这个仓库里有什么

| 路径                  | 内容                                                                                               |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| `packages/core`       | 领域模型：实体 schema、ID、排序键、端口接口。零 I/O。                                              |
| `packages/sync`       | 同步内核：HLC、op log、字段级合并、协议；`e2ee`/`blobs`/`service` 子路径为加密传输、附件与客户端。 |
| `packages/db`         | SQLite 持久层：迁移、通用 op 应用、实体仓库；双驱动（WASM / 原生）。                               |
| `packages/feeds`      | RSS / Atom / JSON Feed 解析与归一化。                                                              |
| `packages/connectors` | 连接器接口与内置类别注册表。                                                                       |
| `packages/crypto`     | libsodium 封装：AEAD 信封、sealed box、KDF、密钥化地址、恢复短语。                                 |
| `packages/identity`   | 设备身份、密钥环与授权、恢复短语、passkey 仪式与凭据保管。                                         |
| `apps/web`            | React + Vite 最小应用：首页、笔记、世界、书房、AI、连接器。                                        |
| `apps/sync-server`    | 同步中继：passkey 认证、设备名册、密文批次与 blob 存取。**无密码学代码**。                         |

## 关键设计

- **本地优先不是「加个云数据库」。** 每次写入都产生一条不可变的操作记录（op），携带混合逻辑时钟；同步是把 op 搬运到别的设备并按字段合并。参见 `docs/SYNC.md`。
- **Space 与 Node 是两类实体。** 空间可以嵌套，一条内容可以同时属于多个空间；归属（Membership）与关系（Relation）是两件事。参见 `docs/DATA_MODEL.md`。
- **AI 是可选层。** 关掉 AI，笔记、书房、世界照常工作。
- **同步是搬运密文，不是共享数据库。** 客户端在本地合并，服务端只保存密文批次与密文附件——它读不到内容，也不知道空间结构。密钥按设备封箱授权，撤销设备即轮换密钥。参见 `docs/SYNC.md`、`docs/SECURITY.md`。
- **复用优于自研。** 基础设施优先采用成熟开源项目，Stream 自己掌握领域模型与用户数据。参见 `docs/OPEN_SOURCE.md`。

## 文档

| 文档                              | 作用                                   |
| --------------------------------- | -------------------------------------- |
| `docs/PRODUCT.md`                 | 产品边界：做什么、不做什么             |
| `docs/ARCHITECTURE.md`            | 分层、模块边界、端口与适配器           |
| `docs/DATA_MODEL.md`              | 实体、关系、不变量；同步状态的归属     |
| `docs/SYNC.md`                    | 同步与冲突解决设计 + 原型验证结果      |
| `docs/SYNC_SERVICE.md`            | 中继服务的运行方式、接口、运维要点     |
| `docs/SECURITY.md`                | 威胁模型、信任边界、密钥生命周期       |
| `docs/OPEN_SOURCE.md`             | 开源生态调研与依赖策略                 |
| `docs/SYNC_OPEN_SOURCE_REVIEW.md` | 同步/加密/passkey 的专项选型与验证证据 |
| `docs/DESIGN.md`                  | 界面与交互原则                         |
| `docs/ROADMAP.md`                 | 阶段计划与当前状态                     |
| `docs/PROJECT_STATUS.md`          | 最近一次工作包的真实结果与已知限制     |
| `docs/adr/`                       | 架构决策记录                           |
| `AGENTS.md`                       | 人与 AI agent 的工程约定               |

## 开发者命令

```bash
npm run dev            # 启动 Web 应用
npm run sync:serve     # 启动同步中继（需要环境变量，见 docs/SYNC_SERVICE.md）
npm run build          # 构建所有 workspace
npm run test           # 全部单元/集成/端到端测试
npm run test:watch     # 监听模式
npm run typecheck      # tsc --noEmit（严格模式）
npm run lint           # ESLint（type-aware）
npm run format         # Prettier 写入
npm run security       # npm audit（high 及以上）
npm run verify         # CI 等价的全套检查
```

## 现状

- 179 个测试通过 / 14 个测试文件：core / sync / db / feeds / connectors / crypto / identity / sync-server，以及跑真实 HTTP + 真实 SQLite 的多设备端到端同步测试。
- 覆盖：多设备离线编辑、并发冲突、乱序到达、删除传播与不复活、重复批次拒绝、设备加入/撤销/密钥轮换、恢复短语重建账号、服务中断与重启后的积压补传、附件完整性与去重、密文里不含明文密钥。
- Web 应用可在浏览器内离线运行，数据保存在 IndexedDB 中的 SQLite 快照。
- 尚未实现：Web 界面的同步接线（设置页、设备列表、恢复短语展示）、桌面与移动外壳、白板编辑器、大附件续传、op log 压缩、AI 执行层。这些在 `docs/ROADMAP.md` 与 `docs/PROJECT_STATUS.md` 中列为后续工作包。
