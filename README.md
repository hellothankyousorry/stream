# Stream

Stream 是一个本地优先（local-first）的个人数字环境：笔记、阅读、知识空间与可选的 AI 层，运行在你自己的设备上。

## 安装回流（Windows）

前往 [GitHub Releases](https://github.com/hellothankyousorry/stream/releases)，下载当前 Windows x64 安装器 `Stream_<版本>_x64-setup.exe`，以普通用户运行。支持 Windows 10/11 x64，使用 WebView2 运行时（缺少时安装器会联网获取）。本地模式无需账户或同步服务；已有安装可按原路径升级，建议先在设置中备份资料。

目前为早期预览版本，安装器未签名。发布页提供 SHA-256 校验文件、实际测试结果与已知限制。World 原生读取 RSS / Atom / JSON Feed；RSSHub 的各路由依赖用户选择的实例和上游站点可用性。

当前主工作树已有 Foundation、端到端加密同步、Windows 桌面外壳、Notes 块编辑器、
World 阅读、Library 多空间归属、C2 搜索、文件备份与恢复及 Settings「数据与同步」候选实现。
WP8 工程健康治理本地验收完成，WP7 设计历史已纳入合并候选，未决提案仍待裁定。见 [WP8-I 综合验收](docs/WP8_I_ACCEPTANCE.md)。
见 [项目状态](docs/PROJECT_STATUS.md)、[路线图](docs/ROADMAP.md) 和 [文档导航](docs/WP8_C_DOCUMENTATION.md)。

```
npm ci              # 按锁文件独立洁净安装（WP8 已验证）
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

| 路径                  | 内容                                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| `packages/core`       | 领域模型：实体 schema、ID、排序键、端口接口。零 I/O。                                               |
| `packages/sync`       | 同步内核：HLC、op log、字段级合并、协议；`e2ee`/`blobs`/`service` 子路径为加密传输、附件与客户端。  |
| `packages/db`         | SQLite 持久层：迁移、通用 op 应用、实体仓库；双驱动（WASM / 原生）。                                |
| `packages/feeds`      | RSS / Atom / JSON Feed 解析与归一化。                                                               |
| `packages/connectors` | 连接器接口与内置类别注册表。                                                                        |
| `packages/crypto`     | libsodium 封装：AEAD 信封、sealed box、KDF、密钥化地址、恢复短语。                                  |
| `packages/identity`   | 设备身份、密钥环与授权、恢复短语、passkey 仪式；`./browser` 子路径为 Web 端的加密 vault。           |
| `apps/web`            | React + Vite 应用：首页、笔记、世界、书房、AI、连接器、**设置 / 数据与同步**（`#/settings/sync`）。 |
| `apps/desktop`        | Tauri 2 外壳：窗口、单实例、原子写文件、系统钥匙串。**无业务规则**。                                |
| `apps/sync-server`    | 同步中继：passkey 认证、设备名册、密文批次与 blob 存取。**无密码学代码**。                          |
| `tests/browser`       | Playwright + Chromium 虚拟认证器的真实浏览器同步 E2E。                                              |

## 关键设计

- **本地优先不是「加个云数据库」。** 每次写入都产生一条不可变的操作记录（op），携带混合逻辑时钟；同步是把 op 搬运到别的设备并按字段合并。参见 `docs/SYNC.md`。
- **Space 与 Node 是两类实体。** 空间可以嵌套，一条内容可以同时属于多个空间；归属（Membership）与关系（Relation）是两件事。参见 `docs/DATA_MODEL.md`。
- **AI 是可选层。** 关掉 AI，笔记、书房、世界照常工作。
- **同步是搬运密文，不是共享数据库。** 客户端在本地合并，服务端只保存密文批次与密文附件——它读不到内容，也不知道空间结构。密钥按设备封箱授权，撤销设备即轮换密钥。参见 `docs/SYNC.md`、`docs/SECURITY.md`。
- **Web 端的密钥被包裹，但这不是钥匙串。** 私钥用 AES-GCM-256 加密后落 IndexedDB，包裹密钥是 `extractable: false` 的 `CryptoKey`——它挡得住离线读取存储文件，**挡不住同源脚本**。边界写在 ADR-0016，不在界面上含糊过去。
- **复用优于自研。** 基础设施优先采用成熟开源项目，Stream 自己掌握领域模型与用户数据。参见 `docs/OPEN_SOURCE.md`。

## 文档

- [产品定义](docs/PRODUCT.md)、[工程约定](AGENTS.md)、[架构](docs/ARCHITECTURE.md)、[数据模型](docs/DATA_MODEL.md)
- [同步协议](docs/SYNC.md)、[服务接口](docs/SYNC_SERVICE.md)、[安全与威胁模型](docs/SECURITY.md)、[同步界面](docs/WEB_SYNC.md)、[桌面外壳](docs/DESKTOP.md)
- [测试体系](docs/TESTING.md)、[当前状态](docs/PROJECT_STATUS.md)、[路线图](docs/ROADMAP.md)、[WP8 工作包](docs/WP8_WORK_PACKAGES.md)
- [架构决策](docs/adr/README.md)、[开源选型](docs/OPEN_SOURCE.md)、[设计与交互](docs/DESIGN.md)、[设计资料库](design/README.md)
- [文档导航、权威来源及历史索引](docs/WP8_C_DOCUMENTATION.md)，含 WP7 设计台账查阅方式和未决事项。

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

## 当前实现与验证边界（2026-12-19）

- Notes 采用 Tiptap 块编辑器、KaTeX 数学公式及独立 Excalidraw 白板节点。Markdown 是规范正文存储，CodeMirror 已移除（ADR-0028）。C2 搜索使用 SQLite `instr()` 匹配归一化标题和正文；C3 相关度、筛选与排序未实现，C2e 命令面板 UI 等 WP7-G 定稿。
- 多设备同步支持端到端加密、设备加入/撤销、恢复短语及诊断。SSE 仅传通知，5 秒定时器及 60 秒兜底同步仍在。当前候选入口为 `#/settings/sync`，旧 `#/sync` 当前改写，S-13 仍待确认。
- Web 使用 IndexedDB SQLite 快照与 EncryptedVault（AES-GCM 包裹、不可导出包裹密钥）；桌面通过系统钥匙串及本机密文文件保护密钥。见 [安全边界](docs/SECURITY.md)。
- 历史 Windows x64 NSIS 0.1.0/0.1.1 生命周期曾通过 96 项断言。12 月 18 日复验曾超时，随后 Explorer 覆盖安装 0.1.1 并读到既有数据。详见 [TESTING](docs/TESTING.md) 与 [DESKTOP](docs/DESKTOP.md)。安装包未签名。
- 单个 SQLite 备份含库及附件字节、恢复守卫与同步时钟栅栏；桌面安装版 Save As 已打开，实际保存和恢复 UI 等验收待完成。单笔记 Markdown 导出已有，整库可读导出未做。
- 当前门禁及审计见 [WP8-I 综合验收](docs/WP8_I_ACCEPTANCE.md)。历史基线见 [WP8-A 审计](docs/WP8_A_AUDIT.md)、[WP8-B 候选记录](docs/WP8_B_REPOSITORY.md)、[F 测试稳定性](docs/WP8_F_TEST_STABILITY.md)、[E 依赖调研](docs/WP8_E_RESEARCH.md)。历史测试数量及审计结果适用于当时版本，虚拟认证器 E2E 的范围见 [TESTING](docs/TESTING.md)。
