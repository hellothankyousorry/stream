# AGENTS.md — 工程约定

本文件是人与 AI agent 共同遵守的工程契约。它描述**怎么改这个仓库**，不描述产品是什么（见 `docs/PRODUCT.md`）。

如果你是新加入的 agent 或开发者：先读本文件，再读 `docs/ARCHITECTURE.md` 和 `docs/DATA_MODEL.md`，然后跑一次 `npm run verify`。不要依赖对话历史来理解项目。

---

## 0. 第一原则：复用优于重造（Reuse Before Reinventing）

Stream 的核心价值是产品设计、领域模型、模块集成、统一交互体验与个人数字环境，**不是重新实现每一个底层工具**。

在开发任何基础设施、通用组件或专业领域能力之前：

1. **先做开源调研。** 在 `docs/OPEN_SOURCE.md` 中登记候选：成熟度、许可证、维护状态、架构兼容性。
2. **优先评估**成熟开源项目、官方 SDK、标准协议与既有生态，而不是从零设计。
3. **分清职责。** 专业组件（解析器、编辑器、同步库、数据库、检索引擎）由生态提供；领域模型、用户数据、权限与业务规则必须由 Stream 自主控制。
4. **避免重复实现、重复依赖、过度封装。** 同一个能力只允许一个实现。
5. **不为了用某个开源项目而强行引入不匹配的技术。** 适配成本高于收益时，明确记录并放弃。
6. **重要依赖必须记录**：许可证、维护状态、社区活跃度、兼容性、安全性、集成成本、升级成本、退出策略（写入 ADR 或 `docs/OPEN_SOURCE.md`）。
7. **关键能力必须做原型验证**，不接受「项目 README 说它能做到」。
8. **优先可替换的组件**，第三方技术不得侵入核心领域模型。
9. **只有**在现有方案无法满足需求、或复用成本显著高于自研成本时，才自研，并在 ADR 中说明原因。

判断标准：一个 PR 引入了自研的通用能力（日期格式化、Markdown 渲染、富文本编辑、全文搜索、HTTP 客户端、文件同步……）时，必须先回答「为什么不用现成的」。

「自研」不等于「不用库」：同步基础设施复用了 libsodium、SimpleWebAuthn、Hono、`@scure/bip39`，自研的只是**领域语义**（批次边界、密钥层级、撤销轮换、附件寻址）。这套取舍的完整推演见 `docs/SYNC_OPEN_SOURCE_REVIEW.md`，可作为后续类似决策的模板。

---

## 1. 仓库结构

```
packages/core         领域模型，零 I/O，可被任何运行时引用
packages/crypto       密码学原语（libsodium 唯一入口），不依赖任何 Stream 包
packages/identity     设备身份、密钥环与授权、恢复短语、passkey 仪式
packages/sync         同步内核（纯函数 + 内存状态，不依赖数据库）；子路径 e2ee / blobs / service
packages/db           SQLite 持久层，实现 core 的端口
packages/feeds        Feed 解析（无网络、无数据库）
packages/connectors   连接器接口与注册表
apps/web              React 应用，组合以上模块
apps/desktop          Tauri 2 外壳（窗口 + 文件 + 钥匙串），Rust 侧不得出现业务规则
apps/sync-server      同步中继（认证 + 名册 + 密文存取），不引用 crypto/identity/sync
```

依赖方向严格单向：`apps → db/feeds/connectors → sync → identity → crypto`，全部指向 `core`。**core 不得引用任何其它包**，sync 不得引用 db，crypto 不得引用任何 Stream 包。`apps/sync-server` 是唯一允许不依赖 `sync` 的 app：它只依赖 `core` 的 wire 类型与 `db` 的驱动。

新增包之前先问：能不能放进现有包的边界内？不能，才新建。

## 2. 代码规范

- **TypeScript strict**，且开启 `noUncheckedIndexedAccess`、`noUnusedLocals`、`noImplicitOverride`、`verbatimModuleSyntax`。不要用 `any`；确实需要逃逸时用 `unknown` + 收窄。
- **类型导入必须用 `import type`**（`verbatimModuleSyntax` 强制）。相对导入写 `.js` 扩展名（ESM）。
- **领域实体只能通过 `makeX()` 工厂构造。** 直接 `schema.parse` 会绕过默认值与 ID 生成；只有反序列化路径（如 db 的 `rowToRecord`）可以直接 parse。
- **输入类型（`XInput`）不包含 `id` 与同步元数据**，由工厂注入。
- **不要手写新的 ID 生成、排序键、HLC、深比较。** 这些在 `packages/core` 与 `packages/sync` 中已有实现，重复实现会被拒。
- **密码学只通过 `packages/crypto` 调用。** 业务代码不得直接 import `libsodium`、`node:crypto` 的对称加密或自写 KDF；新增原语先加进 `packages/crypto` 并补测试向量。
- **密钥、恢复短语、token 不得出现在日志、错误消息、诊断信息或测试夹具的字面量里。** 排查问题时打印「有没有密钥」而不是密钥本身；错误要带上下文标识（accountId/deviceId/epoch），不带秘密。
- 注释解释**为什么**，不解释代码在做什么。不写「// 增加计数」。
- 面向用户的字符串用中文；代码标识符、提交信息用英文。

## 3. 测试约定

- 框架：Vitest。测试文件与实现同目录，命名 `*.test.ts`。
- **同步与合并逻辑必须覆盖**：离线并发、乱序到达、重复投递、删除与恢复。仅测「正常路径」不算完成。
- **跨设备流程必须跑真实链路。** 设备加入、密钥轮换、撤销、恢复、附件传输的测试要启动真实服务端、真实 SQLite、真实 HTTP，不得用 mock 替代数据流；断言要落在「服务端库里存的是什么」与「另一端读出来的是什么」。
- **安全断言要能失败。** 例如「服务端看不到明文」要真的扫描存储的密文里是否含密钥；「撤销后不能读」要用被撤销的 token 真的发一次请求并期望 403（403 而非 401：撤销与登出是两件事，界面上给出的下一步完全不同）。
- **持久层测试跑两套驱动**（WASM 与原生）同一套断言，避免驱动行为漂移。
- **改用户流程要在真实浏览器里验一次。** `tests/browser/` 用 Playwright + Chromium 虚拟认证器，配 `npm run test:e2e`。进程内测试看不见的东西（两个 profile 各自种了同一份示例数据、防抖窗口里连打两个字段、服务端返回的字符串被前端又格式化一遍）只有在那里才会露头——上一批工作包的两个真 bug 都是这么撞出来的。虚拟认证器**不等于**真机，结论按 `docs/TESTING.md` §4 的措辞写，不要写成「真机已验证」。
- 解析类代码用真实世界的畸形夹具（缺 guid、CDATA、相对链接、日期格式混乱），不用理想化样本。
- 测试不依赖网络与真实时间。时间通过注入（`now` 选项）控制。
- 修复 bug 时先写能复现的测试，再改实现。

## 4. 质量门禁

`npm run verify` 必须全绿才能合并：

```
prettier --check → eslint → tsc --noEmit → vitest run → build
```

另有 `npm run security`（`npm audit --audit-level=high --omit=dev`），CI 中独立执行，不阻塞本地迭代但必须在上线前为绿。

- 不要通过关闭规则、加 `@ts-ignore`、`skip` 测试来让门禁变绿。规则不合适就改规则并在 PR 里说明理由。
- 已知的、有意的例外必须写在代码注释与 PR 描述里（例如 `require-await` 被关闭，因为持久层端口是异步契约而本地驱动是同步实现）。
- CI 见 `.github/workflows/ci.yml`，与本地 `verify` 等价。

## 5. Git 约定

- 提交信息：`<type>(<scope>): <subject>`，type ∈ `feat|fix|refactor|test|docs|chore|perf|build|ci`，subject 用祈使句、小写开头、不带句号。
- 例：`feat(sync): resolve conflicting field writes with hlc lww`
- 一个提交做一件事。格式化与逻辑改动分开提交。
- 不提交 `dist/`、`node_modules/`、`.env`、数据库文件。
- 破坏兼容性的变更必须在 body 中说明迁移路径。

## 6. Agent 工作流

处理一个工作包时按顺序执行：

1. **读上下文**：`docs/`、相关包的 `index.ts`、现有测试。
2. **查生态**：这个能力是否已有成熟实现？（第 0 节）
3. **定契约**：先写接口/类型，再写实现。
4. **实现 + 测试**：实现与测试同一次提交内完成。
5. **跑门禁**：`npm run verify`。
6. **写文档**：改了架构/数据模型/依赖，必须同步更新 `docs/` 与 ADR。
7. **记录真实结果**：不夸大。「未验证」「有已知限制」要写清楚。

禁止行为：

- 未运行验证就宣称完成。
- 静默修改已锁定的产品决策（见 `docs/PRODUCT.md`）。
- 为了让测试通过而放宽断言。
- 引入新依赖却不更新 `docs/OPEN_SOURCE.md` 与 ADR。

必须升级给用户的时刻：

- 决策会实质改变产品哲学。
- 无法回避的隐私或安全取舍。
- 引入显著持续成本（付费服务、托管）。
- 不可逆的数据操作。
- 产品需求本身有歧义。

## 7. 架构红线

- **不引入微服务。** 单体应用 + 清晰模块边界，直到有真实证据表明需要拆分。
- **不把网络放进核心路径。** 打开应用、读写笔记不得依赖任何远端调用。
- **不假设云数据库能解决同步。** 冲突解决在客户端定义（`docs/SYNC.md`），服务端只是 op 的搬运工。
- **服务端不得有能力读明文。** 中继不持有密钥、不做加解密、不解析 op 内容；这条由静态扫描测试强制（`apps/sync-server` 不得出现 `@stream/crypto` 或对称加密调用）。要改这条等于改产品承诺，必须先升级给用户。
- **密钥不落进数据库、不进 op、不跨设备复制。** 设备私钥与空间密钥环只能放在 `SecretVault` 后面；`packages/core` 的类型里不允许出现任何密钥字段。
- **不用物理删除。** 删除是 tombstone，必须能传播与恢复。
- **数据库不建业务唯一索引。** 只保留技术约束（如 `ops(device_id, seq)`）。任何「两台设备各自独立创建同一个值」都可能是合法且可合并的情况，UNIQUE 会让整个 `applyRemote` 事务回滚、同步彻底卡死；去重归应用层的读路径与合并逻辑。判断标准见 ADR-0017。
- **AI 不得静默改写用户数据。** 任何 AI 建议都要用户确认后才能落库。
- **第三方库不得出现在领域模型里。** `packages/core` 的公开类型不得暴露 ORM、编辑器或同步库的类型。
- **Rust 层不写业务规则。** 桌面端允许出现的东西只有：窗口、文件读写、系统钥匙串、原生对话框。笔记、空间、op、时钟、同步语义一律留在 TypeScript，靠 `AppPlatform` 接缝注入平台差异。判断标准：这段 Rust 如果搬到 Web 端还有意义吗？有，就说明它放错了位置。
- **平台差异只能出现在 `apps/web/src/platform/` 一处。** 其它地方出现 `isDesktop()` 分支（除了给用户看不同文案）视为设计错误。
- **脚本不能把 `cwd` 当仓库根。** npm 跑 workspace 脚本时把 cwd 设成包目录，用 `join(process.cwd(), 'apps', ...)` 就会把前缀拼两次。脚本里的路径一律从 `import.meta.url` 推导（见 `apps/desktop/scripts/paths.mjs`）。回归测试要**跨 cwd 比较结果**，断言固定字符串测不出这类 bug。
- **跨 IPC 的调用没有类型检查，必须显式测试。** `invoke('db_save', { ... })` 与 Rust 的 `pub fn db_save(app, data: String)` 之间编译器一句话都说不上，参数名或编码写错时两边都能编译通过、第一次运行时才炸。新增或改动命令时同步改 `apps/web/src/platform/ipc-contract.test.ts`（读 Rust 源码对照参数名与 `generate_handler!` 注册集合）。
- **不为了「让它跑起来」而降低安全配置。** 首例是 Chromium 沙箱：本仓库的自动化上下文里 WebView2 起不来，`--no-sandbox` 能让它通过，但它**不是**产品配置（ADR-0022）。判断方法：先问「换个启动方式还失败吗」（Explorer 启动正常就说明是环境），再决定改环境还是改产品。禁用安全机制的参数只允许出现在诊断脚本里，并由测试守住。
- **排查启动类问题时分开变量。** 两个参数一起加、然后说「加了就好了」，回答不了「哪个必要」。`apps/desktop/scripts/sandbox-probe.mjs` 就是为此存在的：一次只改一个变量，每组独立清理状态。

## 8. 文档即代码

以下变更必须同时改文档，否则视为未完成：

| 变更               | 必改                                                                            |
| ------------------ | ------------------------------------------------------------------------------- |
| 实体字段/关系      | `docs/DATA_MODEL.md`                                                            |
| 模块边界/分层      | `docs/ARCHITECTURE.md`                                                          |
| 同步协议           | `docs/SYNC.md` + ADR                                                            |
| 密钥/认证/威胁模型 | `docs/SECURITY.md` + ADR                                                        |
| 服务端接口/运维    | `docs/SYNC_SERVICE.md`                                                          |
| 同步管理界面/文案  | `docs/WEB_SYNC.md`（含几条「必须原样保留」的安全说明，改文案等于改承诺）        |
| 桌面外壳/数据布局  | `docs/DESKTOP.md`（构建步骤、文件位置、CSP、哪些验证还没做）                    |
| 新依赖             | `docs/OPEN_SOURCE.md` + ADR（同步相关另记 `docs/SYNC_OPEN_SOURCE_REVIEW.md`）   |
| 依赖漏洞/审计结果  | `docs/SECURITY_AUDIT.md`（逐条 GHSA、依赖路径、可达性、`overrides` 为什么存在） |
| 命令与快捷键       | `docs/COMMANDS.md`（契约、作用域、分发规则、哪些动作刻意没注册）                |
| 阶段目标           | `docs/ROADMAP.md` + `docs/PROJECT_STATUS.md`                                    |
| 测试策略/覆盖      | `docs/TESTING.md`（新场景先登记，再写测试）                                     |
| 交互模式           | `docs/DESIGN.md`                                                                |

文档里写「已实现」的东西必须真的能跑；写「计划中」的必须真的没做。
