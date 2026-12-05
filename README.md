# Stream

Stream 是一个本地优先（local-first）的个人数字环境：笔记、阅读、知识空间与可选的 AI 层，运行在你自己的设备上。

当前仓库已经走完 **Foundation、端到端加密同步、桌面外壳、Windows 安装包与 Notes 第一阶段**：
领域模型、同步引擎、多设备 E2EE、持久层、订阅解析、Tauri 桌面应用与一个真正的 Markdown 笔记
编辑器（CodeMirror 6 + KaTeX）都已落地，并配有自动化质量门禁。产品功能仍在早期，但架构与
数据模型已经是可演进的基础，而不是演示原型。

```
npm install
npm run dev          # http://localhost:5173
npm run sync:serve   # 本地同步中继，默认 http://127.0.0.1:8787
npm run verify       # format + lint + typecheck + test + build
npm run test:e2e     # 浏览器 E2E（Playwright + Chromium 虚拟认证器）
npm run desktop:build # 桌面端正式构建（需要 Rust 工具链，见 docs/DESKTOP.md）
npm run desktop:package      # 产出 Windows 安装包（NSIS，per-user）
npm run desktop:lifecycle    # 真装 → 升级 → 卸载 → 重装，96 项断言
npm run security     # npm audit（high 及以上）
```

要求 Node >= 22（使用了内置 `node:sqlite` 作为桌面/服务端驱动）。
首次跑 `npm run test:e2e` 之前需要 `npx playwright install chromium`。

## 这个仓库里有什么

| 路径                  | 内容                                                                                               |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| `packages/core`       | 领域模型：实体 schema、ID、排序键、端口接口。零 I/O。                                              |
| `packages/sync`       | 同步内核：HLC、op log、字段级合并、协议；`e2ee`/`blobs`/`service` 子路径为加密传输、附件与客户端。 |
| `packages/db`         | SQLite 持久层：迁移、通用 op 应用、实体仓库；双驱动（WASM / 原生）。                               |
| `packages/feeds`      | RSS / Atom / JSON Feed 解析与归一化。                                                              |
| `packages/connectors` | 连接器接口与内置类别注册表。                                                                       |
| `packages/crypto`     | libsodium 封装：AEAD 信封、sealed box、KDF、密钥化地址、恢复短语。                                 |
| `packages/identity`   | 设备身份、密钥环与授权、恢复短语、passkey 仪式；`./browser` 子路径为 Web 端的加密 vault。          |
| `apps/web`            | React + Vite 应用：首页、笔记、世界、书房、AI、连接器、**同步**（`#/sync`）。                      |
| `apps/desktop`        | Tauri 2 外壳：窗口、单实例、原子写文件、系统钥匙串。**无业务规则**。                               |
| `apps/sync-server`    | 同步中继：passkey 认证、设备名册、密文批次与 blob 存取。**无密码学代码**。                         |
| `tests/browser`       | Playwright + Chromium 虚拟认证器的真实浏览器同步 E2E。                                             |

## 关键设计

- **本地优先不是「加个云数据库」。** 每次写入都产生一条不可变的操作记录（op），携带混合逻辑时钟；同步是把 op 搬运到别的设备并按字段合并。参见 `docs/SYNC.md`。
- **Space 与 Node 是两类实体。** 空间可以嵌套，一条内容可以同时属于多个空间；归属（Membership）与关系（Relation）是两件事。参见 `docs/DATA_MODEL.md`。
- **AI 是可选层。** 关掉 AI，笔记、书房、世界照常工作。
- **同步是搬运密文，不是共享数据库。** 客户端在本地合并，服务端只保存密文批次与密文附件——它读不到内容，也不知道空间结构。密钥按设备封箱授权，撤销设备即轮换密钥。参见 `docs/SYNC.md`、`docs/SECURITY.md`。
- **Web 端的密钥被包裹，但这不是钥匙串。** 私钥用 AES-GCM-256 加密后落 IndexedDB，包裹密钥是 `extractable: false` 的 `CryptoKey`——它挡得住离线读取存储文件，**挡不住同源脚本**。边界写在 ADR-0016，不在界面上含糊过去。
- **复用优于自研。** 基础设施优先采用成熟开源项目，Stream 自己掌握领域模型与用户数据。参见 `docs/OPEN_SOURCE.md`。

## 文档

| 文档                              | 作用                                    |
| --------------------------------- | --------------------------------------- |
| `docs/PRODUCT.md`                 | 产品边界：做什么、不做什么              |
| `docs/ARCHITECTURE.md`            | 分层、模块边界、端口与适配器            |
| `docs/DATA_MODEL.md`              | 实体、关系、不变量；同步状态的归属      |
| `docs/SYNC.md`                    | 同步与冲突解决设计 + 原型验证结果       |
| `docs/SYNC_SERVICE.md`            | 中继服务的运行方式、接口、运维要点      |
| `docs/SECURITY.md`                | 威胁模型、信任边界、密钥生命周期        |
| `docs/WEB_SYNC.md`                | 同步管理界面的用户流程与不可改的文案    |
| `docs/DESKTOP.md`                 | 桌面外壳：构建、数据布局、CSP、已知限制 |
| `docs/OPEN_SOURCE.md`             | 开源生态调研与依赖策略                  |
| `docs/SYNC_OPEN_SOURCE_REVIEW.md` | 同步/加密/passkey 的专项选型与验证证据  |
| `docs/DESIGN.md`                  | 界面与交互原则                          |
| `docs/ROADMAP.md`                 | 阶段计划与当前状态                      |
| `docs/PROJECT_STATUS.md`          | 最近一次工作包的真实结果与已知限制      |
| `docs/TESTING.md`                 | 测试分层、真实 vs 模拟、需求 → 测试映射 |
| `docs/adr/`                       | 架构决策记录                            |
| `AGENTS.md`                       | 人与 AI agent 的工程约定                |

## 开发者命令

```bash
npm run dev            # 启动 Web 应用
npm run sync:serve     # 启动同步中继（需要环境变量，见 docs/SYNC_SERVICE.md）
npm run build          # 构建所有 workspace
npm run test           # 全部单元/集成/端到端测试
npm run test:sync      # 只跑同步相关包（crypto / identity / sync / server / 端到端）
npm run test:e2e       # 浏览器 E2E：Playwright + Chromium 虚拟认证器，串行
npm run desktop:test   # 桌面原生：cargo test（真实凭据管理器 + 原子写）
npm run desktop:smoke  # 启动正式桌面产物，验证整条数据链路
npm run desktop:probe  # 按参数组合做启动诊断（A/B/C/D 对照）
npm run desktop:build  # 桌面端构建（需 Rust 工具链）
npm run desktop:package       # 构建安装包并校验产物结构
npm run desktop:package:check # 只校验现有安装包，不编译
npm run test:watch     # 监听模式
npm run typecheck      # tsc --noEmit（严格模式）
npm run lint           # ESLint（type-aware）
npm run format         # Prettier 写入
npm run security       # npm audit（high 及以上）
npm run verify         # CI 等价的全套检查
```

## 现状

- **299 个测试通过 / 25 个测试文件**（`npm run test`），另有 **5 个真实浏览器 E2E**（`npm run test:e2e`）与 **20 个桌面原生测试**（`npm run desktop:test`，跑在真实 Windows 凭据管理器上）。
- 其中 `tests/sync-two-devices.test.ts` 用**两个独立数据目录**（各自的 SQLite 文件与 `FileVault`）加一个**真实服务子进程**（可 kill 后重启）跑完整生命周期：passkey 注册登录、设备加入、双向同步、离线编辑、并发冲突、删除传播、网络中断重试、附件完整性、设备撤销与密钥轮换、客户端重启、备份恢复。
- `tests/browser/sync.spec.ts` 在**真实 Chromium** 里用两个独立 profile 跑：建立账户、短语只显示一次且不落盘、第二台设备加入并双向同步、撤销后对端收到 403 并显示「已被撤销」、清空站点数据后用短语恢复、注入不可读 epoch 后诊断面板可见。虚拟认证器**不等于**真机（`docs/TESTING.md` §4）。
- 覆盖：重复批次拒绝、乱序到达、恢复短语重建账号、撤销后未来数据不可解、服务中断与重启后的积压补传、服务端三张表里搜不到任何明文或密钥。
- **同步已在界面里可用**：`#/sync` 提供建账户 / 加入 / 撤销 / 恢复 / 设备列表 / 同步诊断；未接入时应用完全离线可用。
- Web 应用数据保存在 IndexedDB 中的 SQLite 快照，私钥经 Web Crypto 包裹后存放。
- **桌面端是同一份代码的另一个外壳**：`apps/desktop` 只有窗口、文件与钥匙串，业务逻辑一行没复制。设备密钥交给 Windows 凭据管理器（只存 32 字节根密钥）+ 本机密文文件，数据目录被拷到别的机器上解不开。
- **默认配置下已跑通整条链路**（共享前端 → `invoke` → 原子写 → 磁盘上是合法 SQLite），普通双击启动即可。只有从本仓库的自动化上下文启动时才需要显式加 `--no-sandbox`（那里 Chromium 的子进程被 Job/注入层拒绝），它**不是产品配置**，有测试守着不允许固化，见 `docs/DESKTOP.md` §2.6 与 ADR-0022。
- **Windows 安装包可用**：`npm run desktop:package` 产出 `Stream_0.1.0_x64-setup.exe`（3.0 MiB，NSIS x64）。per-user 安装，不需要管理员；覆盖升级保留数据库与密钥；卸载删程序、保留用户数据与根密钥；重装复用同一数据库与同一设备身份。这条链路是**在真机上真装真卸**验证的（96 项断言），见 `docs/DESKTOP.md` §3。安装包**未签名**，首次运行会有 SmartScreen 提示。
- **笔记编辑器**：CodeMirror 6 取代 `textarea`，代码块按语言高亮；数学公式 `$…$` / `$$…$$` 由 KaTeX 行内渲染（不聚焦渲染、聚焦回源码）；`[[Title]]` 输入即展开成可迁移的 Markdown 链接，反向链接从正文扫描；附件与图片可插入正文，字节走平台端口、元数据入库；支持单笔记导出 `.md` 与 Markdown 导入。正文始终是纯 Markdown（ADR-0024）。
- 尚未实现：代码签名与自动更新、原生 SQLite 驱动、推送式同步、账户脱离、白板编辑器、大附件续传、op log 压缩、AI 执行层、全文搜索。这些在 `docs/ROADMAP.md` 与 `docs/PROJECT_STATUS.md` 中列为后续工作包。
