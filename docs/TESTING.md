# TESTING.md — 测试体系与"什么被真正验证了"

> WP10 全局导航及搜索验收覆盖：实际 Chromium 检查快速笔记录入、Ctrl+K、关闭焦点归还、组合输入保护、空结果、笔记深链接、窄屏可达性及独立 Rail 折叠（`tests/browser/wp10-shell.spec.ts`）；公共色彩测试继续测全部有效表面。证据及边界见 [WP10-A/B](WP10_AB_UPGRADE.md)。

> 这份文档存在的唯一理由：让"通过了测试"这句话可核对。
> 每条断言属于哪一层、哪些组件是真实的、哪些是替身，都在这里写清楚。

## 1. 六层测试

| 层             | 位置                                                                                                                          | 真实的东西                                                                                                                        | 替身                         | 用途                                                                     |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------ |
| 单元           | `packages/*/src/*.test.ts`、`apps/web/src/platform/*.test.ts`、`apps/web/src/notes/*.test.ts`、`apps/web/src/world/*.test.ts` | 纯函数、密码学原语、合并规则、SQL 映射、WebCrypto 包裹、路径解析、链接/附件/简写展开规则、SSRF 校验、feed 抓取编排、HTML sanitize | `invoke`（平台层）           | 语义与边界，毫秒级                                                       |
| 服务/集成      | `apps/sync-server/src/server.test.ts`                                                                                         | Hono 应用、真实 SQLite、真实 WebAuthn 验签、CORS                                                                                  | 认证器（软件实现）           | 权限分离、输入校验、协议形状                                             |
| 进程级端到端   | `tests/sync-e2ee.test.ts`、`tests/sync-two-devices.test.ts`、`tests/sync-world.test.ts`                                       | 真实 socket、真实服务**进程**、两个设备目录、真实 SQLite 文件、真实 AEAD                                                          | 认证器（软件实现）           | 多设备生命周期、失败恢复、安全边界、World 状态同步                       |
| 浏览器端到端   | `tests/browser/sync.spec.ts`、`tests/browser/world.spec.ts`、`tests/browser/library.spec.ts`（Playwright）                    | 真实 Chromium、真实 DOM、真实跨源 HTTP + CORS、真实 WebAuthn 验签                                                                 | 虚拟认证器（Chromium）       | 用户流程、界面与服务端状态一致、密钥存储、World 三栏 UI、Library 三栏 UI |
| 桌面原生       | `apps/desktop/src-tauri/src/storage.rs`（`cargo test`）                                                                       | 真实 Windows 文件系统、**真实凭据管理器**、真实原子写、真实附件文件                                                               | 无                           | 落盘语义、钥匙串契约、崩溃恢复                                           |
| 安装包生命周期 | `apps/desktop/scripts/lifecycle.mjs`（真实安装/升级/卸载/重装）                                                               | 真实 NSIS 安装器、真实 `%LOCALAPPDATA%` 安装、真实 Explorer 启动、真实注册表/快捷方式/凭据管理器                                  | 无（断言全部落在系统状态上） | 能不能装、能不能升、卸了删什么、重装还认不认旧数据                       |

```bash
npm run test          # 全部单元 + 集成 + 进程级端到端（368 个 / 32 个文件）
npm run test:sync     # 只跑同步相关（crypto / identity / sync / 服务 / e2e 文件，163 个）
npm run test:e2e      # 浏览器端到端（Playwright + Chromium，9 个场景）
npm run desktop:test  # 桌面原生：cargo test（文件原子写 + 真实凭据管理器 + 附件往返 + SSRF，29 个）
npm run desktop:smoke # 启动正式构建产物，验证整条数据链路
npx vitest run tests/sync-two-devices.test.ts   # 单独跑两设备端到端
npm run desktop:package        # 构建 NSIS 安装包并校验（缺 binutils 时退出码 2）
npm run desktop:package:check  # 只校验现有安装包结构，不编译
npm run desktop:lifecycle -- --fresh-data   # 真装、真升、真卸、真重装（会把旧数据目录挪走）
```

`npm run desktop:smoke` 与其它脚本一样**可以从任意目录运行**：路径从脚本自身位置推导，不读 `cwd`。它用三个退出码区分三种完全不同的结果 —— **1** = shell 起来了但数据没落盘（产品 bug），**2** = shell 没进 `setup`（当前上下文起不了 WebView2），**3** = 磁盘上已有数据库而本次没写（什么都没验证到）。把它们合并成一条错误信息，就会让人去追一个不存在的问题。

退出码 3 有具体来历：修好 `--no-sandbox` 之后，脚本曾在**不加参数**的上下文里报 PASS，因为上一轮留下的 `stream.sqlite` 还在，而它当时只检查「存在合法 SQLite」。现在要求文件修改时间晚于本次启动 —— 一个能靠陈旧状态变绿的测试，等于没有测试。

`npm run test:e2e` 会自动拉起两个进程：真实的 `apps/sync-server/src/cli.ts`（临时 SQLite）与 Vite（`localhost:5174`）。因此浏览器是真的跨源，CORS 是被真实执行的，不是被绕过。第一次运行需要 `npx playwright install chromium`。

端到端测试自己启动服务进程（`node --import tsx apps/sync-server/src/cli.ts`）、自己分配端口、自己建临时目录，跑完清理，不依赖任何外部环境。

CI 里四层都跑：`.github/workflows/ci.yml` 的 `verify` job（Node 22 与 24）跑前三层，`browser` job 单独跑第四层并装 Chromium。浏览器那一层**只有 Node 22 一个矩阵**——它是最慢的一步，而浏览器行为跟 Node 版本无关。

## 2. 真实 vs 模拟（必须先看这一节）

| 组件                | 状态                                                                                                                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 传输                | **真实**：真 HTTP 请求，真 socket，真子进程                                                                                                                                                                        |
| 服务端存储          | **真实**：`node:sqlite` 文件；测试直接以只读 SQL 打开它做断言                                                                                                                                                      |
| 客户端存储          | **真实**：每个设备一个目录、一个 SQLite 文件、一个 `FileVault` 目录                                                                                                                                                |
| 加密                | **真实**：libsodium XChaCha20-Poly1305；断言从服务端库里取密文，用正确/错误密钥各试一次                                                                                                                            |
| WebAuthn 验签       | **真实**：`@simplewebauthn/server` 校验签名、origin、rpId、挑战、计数器                                                                                                                                            |
| 认证器（指纹/面容） | **模拟（两种方式）**：Node 侧用 `tests/support/software-authenticator.ts`；浏览器侧用 Chromium 虚拟认证器（CDP `WebAuthn`）。两者都持有真实 P-256 私钥、产生真实断言，但都不是硬件认证器，也不证明"有真人按了按钮" |
| 网络故障            | **注入**：包一层 `fetch` 让 `/v1/sync/exchange` 失败一次；服务停止用真实 `kill`                                                                                                                                    |
| 服务重启            | **真实**：杀掉子进程，用同一个数据库文件重新拉起，断言 pid 变了                                                                                                                                                    |
| 浏览器存储清理      | **真实**：CDP `Storage.clearDataForOrigin`（只清 `indexeddb,local_storage`，保留认证器里的凭据，模拟"平台 passkey 在系统钥匙串里")                                                                                 |
| 不可读的 epoch      | **注入**：直接往中继库里插一条 epoch 9 的伪造批次，制造"别的设备轮换过而我不知道"的状态                                                                                                                            |
| 跨设备 passkey 同步 | **模拟**：把 A 的凭据用 CDP 复制到 B 的虚拟认证器，模拟 iCloud/Google 的凭据同步（虚拟认证器本身不跨设备同步）                                                                                                     |

**因此能说与不能说：**

- ✅ 能说："浏览器里完成了真实的 WebAuthn 注册与登录，服务端真实验签。"
- ❌ 不能说："硬件 passkey（YubiKey、Touch ID）已验证。" 虚拟认证器覆盖不到硬件路径、PIN、生物识别与用户在场性。
- ❌ 不能说："跨设备 passkey 同步已验证。" 我们复制的是凭据本身，不是同步机制。

桌面端（第五层）：

- ✅ 能说："正式构建产物在**默认配置**下跑通了整条数据链路：WebView2 加载共享前端 → 打开数据库 → 播种 → `invoke` → Rust 原子写 → 磁盘上是一份合法 SQLite（`SQLite format 3` 头，278 528 字节），并有 `vault.bin` 与逐条命令日志。"（以用户方式启动，即 Explorer；`sandbox-probe.mjs default --launch explorer` 可复现）
- ✅ 能说："第二次启动被单实例插件拒绝并退出，只剩一个进程。"
- ✅ 能说："凭据管理器的写入、读回、删除、超限拒绝，是对**真实 Windows 凭据存储**做的，不是替身。"
- ✅ 能说："崩溃发生在 rename 之前时，旧数据库仍可读——这是用真实文件系统模拟的。"
- ✅ 能说："`invoke` 的命令名与参数形状与 Rust 声明一致。" 由读 `commands.rs` 源码的契约测试与断言真实载荷的单元测试共同保证（`ipc-contract.test.ts`、`desktop.test.ts`）。
- ✅ 能说："发布配置不关闭 Chromium 沙箱。" `no-sandbox-guard.test.mjs` 扫描 `tauri.conf.json`、Rust 源码与脚本，把参数固化进产品会立刻失败。
- ✅ 能说："`--no-sandbox` 是**本仓库自动化上下文**里唯一的必要参数，`--disable-gpu` 与结果无关。" 四组对照见 `docs/DESKTOP.md` §2.6。
- ❌ 不能说："从本仓库的自动化上下文启动时也已经通过。" 那一侧不加 `--no-sandbox` 会失败（退出码 2），加了的 PASS 属于降级配置。
- ❌ 不能说："界面渲染正确。" 冒烟测试不截图、不检查 DOM，只断言进程活着与数据落盘。
- ❌ 不能说："`tauri dev` 的使用体验已验证。" 未在本机跑过开发模式。
  安装包（第六层）：

- ✅ 能说："NSIS 安装包真的生成了，而且是安装器不是复制的 exe。" 产物带 `NullsoftInst` 归档标记，`bundle-artifact.mjs` 会拒绝 `--no-bundle` 的产物。
- ✅ 能说："普通用户（非管理员）可以安装。" 安装器 `RequestExecutionLevel user`，装到 `%LOCALAPPDATA%\Stream`，ARP 写 HKCU；测试进程本身不是管理员，安装退出码 0。
- ✅ 能说："装完能跑，且沙箱是默认开启的。" 由 Explorer 启动安装后的 exe：`setup` 到达、`db_load` 出现、6 个 `msedgewebview2.exe` 子进程，且命令行不含 `--no-sandbox`。
- ✅ 能说："0.1.0 → 0.1.1 覆盖升级保留数据。" 同一数据库文件（创建时间不变）、大小不变、`vault.bin` 密文不变、笔记数不变、`user_version` 不降、ARP `DisplayVersion` 变 0.1.1。
- ✅ 能说："卸载删程序、留数据、留根密钥。" 安装目录/快捷方式/ARP 全消失；数据目录三个文件逐字节对比未变；`vault-key.stream.desktop` 仍在。
- ✅ 能说："重装复用旧数据与旧身份。" 同一数据库文件、笔记数不变、vault 密文不变、凭据集合不变（没有多出一把钥匙）。
- ❌ 不能说："安装后的应用内完成了同步握手。" 本环境没有中继账户，WebView2 也不提供自动化通道；同步由其它层覆盖（浏览器 E2E + 进程级 E2E），不是在安装包这一层。
- ❌ 不能说："安装包是签名/可信发布者。" `Get-AuthenticodeSignature` 为 `NotSigned`。
- ❌ 不能说："离线机器缺 WebView2 也能装。" 未验证；安装器会尝试下载运行时。

## 3. 需求 → 测试映射

### 3.1 身份与设备生命周期

| 要求                             | 测试                                                                        |
| -------------------------------- | --------------------------------------------------------------------------- |
| 新用户完成真实 Passkey 注册      | `registers an account with a real passkey ceremony and one device`          |
| 使用 Passkey 完成身份验证        | `authenticates with the passkey and keeps the two token kinds apart`        |
| 注册第一台设备                   | 同上（设备数 = 1，deviceId 匹配）                                           |
| 通过授权流程加入第二台设备       | `gives a joining device its own identity and the account history`           |
| 第二台设备获得必要的加密能力     | 同上（epoch 相等、epoch 0 密钥逐字节相等、能读加入前的笔记）                |
| 两台设备独立认证与同步           | `syncs edits in both directions`、`survives both devices editing…`          |
| 撤销一台设备                     | `revokes a device: token dies, key rotates, future data stays out of reach` |
| 被撤销设备无法继续访问受保护能力 | 同上（列表 403、同步 403、无新 epoch 密钥）                                 |
| passkey 不能代替密钥管理         | `keeps the two token kinds apart`（session 不能搬密文 → 403）               |

### 3.2 E2EE 与威胁模型

| 要求                             | 测试                                                                             |
| -------------------------------- | -------------------------------------------------------------------------------- |
| 数据在客户端加密后才发送         | `never stores readable content or key material on the service`（扫服务端密文列） |
| 服务端不能读到明文内容或明文密钥 | 同上（批次 + blob + key_grants 三张表都扫）                                      |
| 未授权设备不能解密               | `rejects a caller that never authenticated`（无账户 → 本地拒绝）+ 撤销用例       |
| 密钥交换不泄漏已有密钥           | `gives a joining device…`（服务端库里搜不到 base64url 密钥）                     |
| 撤销有明确语义                   | `SECURITY.md` §6.1 三条边界 + 撤销用例的"正确密钥能开、被撤销密钥不能开"         |
| 恢复 / 丢失设备 / 密钥恢复有设计 | 撤销用例末尾的短语恢复段 + `refuses the recovery phrase of a different account`  |
| 完整性校验与防篡改               | `crypto.test.ts`（AAD 绑定、翻转比特）+ `BlobIntegrityError`                     |

### 3.3 两设备端到端（§4 逐条）

| 要求                                 | 测试                                                                                                            |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| A 创建、B 收到并解密                 | `syncs edits in both directions`                                                                                |
| B 修改、A 收到更新                   | 同上                                                                                                            |
| A 离线修改、恢复联网后正确同步       | `survives both devices editing while the service process is down`                                               |
| 双方同时修改同一对象，按确定规则解决 | `merges different fields and resolves the same field deterministically`                                         |
| 删除传播，重复请求不造成错误         | `propagates deletion, ignores replays and does not resurrect`                                                   |
| 重复请求 / 中断 / 服务重启不损坏数据 | 同上一节 + `recovers from a mid-flight network failure…` + `keeps identity and cursors across a client restart` |
| 附件完整性校验与失败恢复             | `transfers attachments with integrity checks and recovers a failed upload`                                      |
| 撤销后旧设备不能执行受保护操作       | `revokes a device…`                                                                                             |

### 3.4 数据可靠性（§5）

| 项                 | 落点                                                                         |
| ------------------ | ---------------------------------------------------------------------------- |
| 幂等性             | 批次 id 决定性 + `duplicate` 分支；测试断言重跑一轮不新增批次                |
| 版本与游标         | 向量时钟由 `ops` 派生；客户端重启后 op 数不变、无重传                        |
| 重试与断点恢复     | 注入一次网络失败后重试收敛；附件 3 次退避                                    |
| 并发写入           | 字段级合并（不同字段都保留）+ 同字段确定性收敛                               |
| 删除标记与清理策略 | `SYNC.md` §8.1：只增不删，理由与代价写明；测试断言墓碑不复活、新设备继承删除 |
| 本地备份与恢复     | `backs up and restores the local database without losing tombstones`         |
| 迁移兼容性         | `packages/db` 的迁移测试（两套驱动同套断言）+ 恢复后的库仍按当前 schema 打开 |

### 3.5 Web 界面与浏览器 passkey（本次工作包）

| 要求                         | 落点                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| 浏览器创建 passkey           | `creates an account with a real passkey and shows the phrase exactly once`                 |
| 服务端真实 WebAuthn 注册验证 | 同上：`@simplewebauthn/server` 校验 attestation；伪造 origin 在 `server.test.ts` 里是 400  |
| 浏览器用 passkey 登录        | `restores the account from the phrase after its storage is wiped`（登录 + 恢复同一条链路） |
| 用户完成设备登记             | `creates an account…`（首台设备）与 `joins a second browser profile…`（第二台）            |
| 设备管理界面显示正确         | `joins…` 断言两台设备、`本机` 徽标、撤销后只剩一台                                         |
| 新设备加入流程实际可运行     | `joins a second browser profile and syncs content in both directions`                      |
| 撤销后界面与服务端一致       | `revokes the second device and both sides agree`：界面显示已撤销 1 台；被撤销方收到 403    |
| 双向同步                     | `joins…`：A 写 → B 读 → B 写 → A 读，双向都断言                                            |
| 恢复短语只显示一次           | `creates an account…`：断言 `localStorage` 里搜不到短语词、重载后短语元素为 0              |
| 短语确认能拦住抄错           | 同上：填错第 4 个词时出现"不一致"提示，改正后才提交                                        |
| 不可读 epoch 可见且可操作    | `surfaces an epoch the device cannot read instead of skipping it`（注入 epoch 9）          |
| Web 密钥不以明文落盘         | `packages/identity/src/vault-crypto.test.ts`：断言存储里搜不到私钥字节、包裹密钥不可导出   |
| 关联实体跨设备重复不炸同步   | `merges associations that both devices created independently`（`store.test.ts`）           |

### 3.6 桌面端（本次工作包）

| 要求                      | 落点                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 正式桌面构建              | `npx tauri build --no-bundle` 产出 `stream-desktop.exe`（6.9 MB）——构建本身即证据                                                                                   |
| 应用启动                  | `npm run desktop:smoke`：进程存活 5s、窗口标题 `Stream`、磁盘上出现合法 SQLite（本机需 `--no-sandbox`，见本节末）                                                   |
| 脚本路径不依赖 cwd        | `apps/desktop/scripts/paths.test.mjs`：在仓库根、workspace、`packages/` 三个 cwd 各起一个进程，要求解析结果相同                                                     |
| IPC 契约（TS ↔ Rust）     | `apps/web/src/platform/ipc-contract.test.ts`：读 `commands.rs` 解析参数名，与 TS 调用对照，并检查 `generate_handler!` 注册集合                                      |
| IPC 载荷形状              | `apps/web/src/platform/desktop.test.ts`：`db_save`/`db_load`/`save_backup` 走 base64，`>100 KB` 不被参数上限截断，钥匙串错误保持类型化                              |
| 发布配置不关沙箱          | `apps/desktop/scripts/no-sandbox-guard.test.mjs`：`tauri.conf.json` 无 `additionalBrowserArgs`、Rust 无参数字面量、`smoke.mjs` 只读不设                             |
| 启动参数对照（可复现）    | `apps/desktop/scripts/sandbox-probe.mjs`（`npm run desktop:probe -- <label> --args "…"`）：A/B/C/D/E 五组，每组独立清理状态并记录路径、子进程、`setup`、落盘        |
| SQLite 创建 / 读取 / 迁移 | Rust 侧：`writes_then_reads_the_same_bytes`、`overwrites_in_place_and_leaves_no_temporary_file`；迁移由既有的 40 个 `store.test.ts` 用例覆盖（同一套 `MIGRATIONS`） |
| 系统钥匙串存取            | `keychain_round_trips_a_secret`、`keychain_treats_absent_and_repeated_delete_as_success`——**真实 Windows 凭据管理器**                                               |
| 钥匙串上限与错误码        | `keychain_cannot_hold_a_large_value_because_of_the_utf16_limit`、`keychain_refuses_an_empty_secret`；错误码 `corrupt` 可被界面解释                                  |
| SecretVault 接口兼容性    | `packages/identity/src/vault-conformance.test.ts`：**一份契约跑三个实现**（MemoryVault / EncryptedVault / KeychainVault），含"新实例读到旧实例写入的值"             |
| 密钥库加密                | `vault::tests`（10 条）：往返、**文件无明文**、篡改被拒、换根密钥被拒（模拟拷贝到另一台机器）、未来版本被拒、40 KB 大值、空值被拒                                   |
| 异常退出恢复              | `a_crash_before_the_rename_leaves_the_previous_database_readable`：在临时文件写一半的状态下断言旧库仍可读                                                           |
| 账户脱离前的数据自主      | `secretVault` 契约里的 `removes, and reports the name absent afterwards`（撤销密钥后读为 null）                                                                     |
| 同步连接 / 离线重连       | **复用** `tests/sync-two-devices.test.ts`，不重复实现：桌面端用的是同一个 `SyncClient`，唯一差异是 vault 实现，而它的契约由上面那条一致性测试保证                   |
| Web → Desktop 迁移        | 设计上走**同步**而非拷文件（`DATA_MODEL.md` §7.1）；跨 vault 实现的收敛由 `SecretVault` 契约 + 两设备端到端共同覆盖                                                 |
| 单实例                    | `smoke.mjs`：第一个实例**保持存活**的情况下启动第二个，断言它退出；没退出即判失败（早期版本先 kill 掉第一个，导致这条断言永远不可能失败）                           |

**桌面端的结论与它的适用条件**：前端数据链路（窗口 → 前端 → IPC → 落盘）在**默认配置、
用户方式启动**（Explorer）下跑通了：278 528 字节的合法 SQLite、`vault.bin`、
`shell started → cmd db_load → cmd keychain_set → cmd db_save`。从**本仓库的自动化上下文**
启动则必须显式加 `--no-sandbox`：那里 Chromium 的子进程以 `ERROR_ACCESS_DENIED`(5) 退出，
浏览器进程随后自毁（`FATAL: GPU process isn't usable. Goodbye.`），`setup` 不执行。
两组对照见 `docs/DESKTOP.md` §2.6。**两种情形都不能代替另一种的验证结论**，而产品发布看的
是前者。

### 3.7 安装包与生命周期（本次工作包）

| 要求                       | 落点                                                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 用官方 bundler 打包        | `npm run desktop:package`：调用 `@tauri-apps/cli` 的 `build`，不自己拼 NSIS 脚本                                                            |
| 产物是真安装器不是 exe     | `bundle-artifact.mjs` 要求 PE 头 + `NullsoftInst` 标记；`--no-bundle` 的产物会被拒绝（`bundle-artifact.test.mjs` 有对应用例）               |
| 配置正确（标识/版本/模式） | `bundle-config.mjs`：`nsis` 目标、`currentUser`、`identifier`、semver、`.ico`、`allowDowngrades=false`、无任何 WebView2 调试开关；14 条测试 |
| 版本与标识落到产物         | 安装后读 ARP：`DisplayName` / `DisplayVersion` / `Publisher` / `InstallLocation` / `UninstallString`；再读 exe 的 `VersionInfo`             |
| 无管理员安装               | 脚本自身断言 `IsInRole(Administrators) === false`；安装器 `/S` 退出码 0；安装目录在 `%LOCALAPPDATA%`                                        |
| 装完能启动                 | Explorer 启动安装后的 exe：进程出现、`setup` 到达、`db_load` 出现、6 个 WebView2 子进程                                                     |
| 沙箱默认开启               | 直接读 `msedgewebview2.exe` 命令行，断言不含 `--no-sandbox`                                                                                 |
| 数据目录 / SQLite / 钥匙串 | 全新安装后：数据目录被创建、合法 SQLite 头、日志里有 `cmd keychain_set`、`cmdkey` 能看到 `vault-key.stream.desktop`                         |
| 覆盖升级保留数据           | 0.1.0 → 0.1.1：同一数据库文件（创建时间不变）、大小不变、`vault.bin` 不变、笔记数不变、`user_version` 不降、ARP 版本变 0.1.1                |
| 卸载删程序留数据           | 安装目录/快捷方式/ARP 消失；数据文件逐字节不变；凭据条目仍在                                                                                |
| 重装复用旧数据             | 同一数据库文件、笔记数不变、vault 不变、凭据集合不变（不产生重复身份）                                                                      |

脚本的前置条件是显式的：只有 `--fresh-data` 才会把旧数据目录挪走并删除本应用的凭据，
否则 A 段的“首次运行”断言会被跳过并打印原因——不会拿上一轮的状态冒充首次运行。

### 3.8 Notes 编辑器与附件（本工作包）

WP9-B 正文历史验收场景（新增）：

- 两套 SQLite 驱动验证既有正文 op、只查一篇、空正文、乱序与重放、删除后保留历史及拒绝原位恢复；恢复写入新 op 并保留之前的正文。
- 两台真实客户端离线修改同一正文，检查两端的胜方和可恢复败方、真实中继的密文日志，以及恢复操作同步后两端再次收敛。
- Chromium Notes 预览历史、取消及明确确认恢复，重新打开应用核实正文及历史仍在。结果见 `WP9_B_HISTORY.md`。

| 要求                    | 落点                                                                                                                              |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 内部链接按 node id 寻址 | `packages/core/src/note-links.test.ts`：链接/自动链接/大小写归一/去重/顺序；链接在代码块、inline code、HTML 注释里不算            |
| 反向链接从正文扫描      | `note-links.test.ts` 的 `linksTo`；`stripCode` 保证 fence 逐行、inline span、注释都不误判                                         |
| 摘录不进列表            | `noteExcerpt` 丢语法、丢图片/表格、按字符边界截断；`note-links.test.ts`                                                           |
| `[[Title]]` 是输入简写  | `apps/web/src/notes/links.test.ts`：open/closed 简写识别、空格转义、大小写匹配、精确>前缀>子串排序、展开成可迁移链接、label 转义  |
| 附件 URL 解析与转义     | `apps/web/src/notes/attachments.test.ts`：`stream://attachment/<id>` 解析、图片/链接 Markdown 生成、label 转义、MIME 判断         |
| 附件字节防路径穿越      | `storage.rs` `attachment_ids_cannot_escape_the_attachments_directory`：`../../`、`..`、`a/b`、非 UUID 一律拒绝                    |
| 附件读写幂等            | `storage.rs` `attachments_round_trip_and_delete_idempotently`：写→读→无临时文件残留→删→再删成功→读为 None                         |
| IPC 命令契约            | `ipc-contract.test.ts` 的 `CONTRACT` 新增 `save_file`/`attachment_save`/`attachment_read`/`attachment_delete`，含参数名与注册集合 |
| 编辑器渲染              | Playwright 截图冒烟（本工作包手工执行，未进 CI）：CodeMirror 渲染、KaTeX inline + display 各 1、工具栏 5 按钮、无 pageerror       |

**没写成自动化 E2E 的部分**（如实说明）：编辑器交互（键入 `[[`、点击补全、插入图片）目前靠
单元测试覆盖纯逻辑 + 手工截图冒烟验证渲染，没有独立的 Playwright 场景文件。原因是现有
`tests/browser/` 只覆盖同步流程，加编辑器场景需要先解决「编辑器断言怎么稳定地驱动 CodeMirror
虚拟光标」这一层，本工作包未做。记录在 §5。

### 3.9 World 订阅、抓取与跨设备状态（本工作包）

| 要求                                 | 落点                                                                                                                    |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| 订阅 URL 校验（SSRF 防护）           | `apps/web/src/platform/feed-fetch.test.ts`（8 个）：拒绝 localhost/内网/云元数据/IPv6 方括号/畸形 URL，接受公网 http(s) |
| SSRF 防护（桌面侧，强制）            | `feed.rs` `blocked_url` 7 个测试：localhost/私有网段/169.254 云元数据/IPv6/畸形 URL → `invalid-url`/`blocked-url`       |
| 抓取编排（fetch→parse→ingest→304）   | `apps/web/src/world/refresh.test.ts`（6 个）：200/304/parse error/fetch error/dead URL/dialect detection                |
| HTML 安全渲染                        | `apps/web/src/world/sanitize.test.ts`（9 个，jsdom environment）：剥离 script/事件/危险 scheme/iframe，保留安全标签     |
| 确定性实体 id                        | `packages/core/src/ids.test.ts`：`deterministicId` 对同一 seed 稳定、不同 seed 不碰撞                                   |
| 订阅跨设备同步、正文不同步           | `tests/sync-world.test.ts` `syncs a subscription and its metadata without syncing article bodies`                       |
| 已读/收藏状态跨设备收敛              | `tests/sync-world.test.ts` `converges read and saved state on a deterministic entity id`                                |
| 断网读/存 → 重连收敛                 | `tests/sync-world.test.ts` `survives offline read/save and converges on reconnect`                                      |
| 订阅去重、存 Library、移除 tombstone | `tests/sync-world.test.ts` 其余三个用例                                                                                 |
| 三栏 UI（订阅/筛选/已读/收藏）       | `tests/browser/world.spec.ts`（2 个）：添加订阅、读文章、标记已读、收藏、all/unread/saved 筛选、HTML 安全渲染           |

**World E2E 顺带修复的真 bug**：筛选 tab（未读/已收藏）切换不重新查询——`filter` 没有放进
`useQuery` 的依赖数组。`world.spec.ts` 的 `已收藏` 断言会稳定触发它，已修复并在 §2 记录。

### 3.10 Library 需求 → 测试映射

| 需求                                          | 测试                                                                                                                                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Space 创建、嵌套、移动、删除                  | `packages/db/src/store.test.ts`：`creates and reads spaces…`、`moves a space…`、`rejects moving…`、`deletes a space with its descendants`                                                   |
| 循环嵌套拒绝（应用层，非 UI）                 | `store.test.ts` `rejects moving a space into itself or its descendant`；`tests/sync-library.test.ts` `moves a space…`                                                                       |
| Node 多 Space Membership（归属不复制）        | `store.test.ts` `lets one node live in several spaces`；`sync-library.test.ts` `lets the same node be independently attached…`                                                              |
| Membership 删除不删 Node                      | `store.test.ts` `detaches without deleting the node`；`sync-library.test.ts` `deleting a space tombstones memberships…`                                                                     |
| Article Reference 不带正文、幂等              | `store.test.ts` `stores sources and turns a feed item into an article reference`、`does not duplicate an article reference…`、`keeps the article reference when the world cache is cleared` |
| 文章引用跨设备同步、正文不同步                | `sync-library.test.ts` `syncs an article reference without syncing its World body`、`replaying a save is idempotent…`                                                                       |
| 断网组织 → 重连收敛                           | `sync-library.test.ts` `survives offline organisation and converges on reconnect`                                                                                                           |
| Library 三栏 UI（嵌套/重命名/移动/删除/归属） | `tests/browser/library.spec.ts`（2 个）：嵌套空间+重命名+移动+删除、多空间归属+打开笔记                                                                                                     |

## 4. 如何手工复现（不跑测试时）

```bash
# 1. 起服务（自动建目录）
STREAM_SYNC_DATABASE=./.data/sync.sqlite npm run sync:serve

# 2. 另一个终端（注意用 127.0.0.1，localhost 可能解析到 ::1）
curl -s http://127.0.0.1:8787/v1/health

# 3. 未认证必须被拒
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8787/v1/devices   # 401
```

安装包（会真的在这台机器上装一遍）：

```bash
npm run desktop:package                     # 产物：bundle/nsis/Stream_0.1.0_x64-setup.exe
npm run desktop:package:check               # 只校验结构，不编译

# 完整 A→D：装 → 启动 → 升 0.1.1 → 卸 → 重装
node --experimental-sqlite apps/desktop/scripts/lifecycle.mjs --fresh-data

# 装好后按用户方式打开（等同双击快捷方式）
explorer "%LOCALAPPDATA%\Stream\stream-desktop.exe"
```

`--fresh-data` 会把 `%APPDATA%\app.stream.desktop` **移动**到 `.desktop-lifecycle/`，
并删除本应用的凭据条目，然后才跑 A 段。不加这个参数，A 段的首次运行断言会被跳过并说明原因。

## 5. 这套测试**不**覆盖的东西

- **硬件认证器**：YubiKey、Touch ID/Windows Hello 的真实 PIN 与生物识别路径。虚拟认证器只覆盖协议层。
- **认证器跨设备同步**：iCloud Keychain / Google Password Manager 的同步机制，我们用复制凭据模拟结果，不验证机制。
- 浏览器扩展或 XSS 实际窃取密钥的攻击链（威胁模型里明确：XSS 全失守，防线在 CSP 与依赖审计，不在测试）。
- 网络的真实恶意行为：丢包重排、MTU、代理、中间人（TLS 由部署层负责）。
- 十万级 op 的性能与内存。
- 多进程并发写同一个客户端数据库（当前假设一台设备一个写者）。
- 安装后的应用内**真实同步握手**：本环境没有中继账户，WebView2 也没有可用的自动化通道。
- 离线且缺 WebView2 的机器上的安装行为（安装器会尝试联网下载运行时）。
- 未签名安装包在 SmartScreen 下的实际交互（只记录了预期提示）。
- 安装包的逐字节可复现性（未验证，见 `DESKTOP.md` §3.8）。
- 服务端被入侵后的行为（威胁模型里明确不防：能改密文/删数据，但读不到内容）。
- 编辑器交互的浏览器自动化（`[[` 补全、点击插入图片、KaTeX 聚焦切换）：纯逻辑有单测，渲染靠手工截图冒烟，没有独立 Playwright 场景（见 §3.8）。
- 附件「有引用无字节」时的 UI 下载提示：字节拉取复用既有 blob 传输，Notes UI 未接「缺字节就提示下载」的按钮（`ROADMAP.md` Notes 缺口）。

发现新的未覆盖场景时，先在这里加一行，再写测试——顺序反了就会出现"测试通过但没人知道测了什么"。

## Notes 块编辑器（WP6-C1，2026-12）

| 层               | 文件                                         | 证明什么                                                                        |
| ---------------- | -------------------------------------------- | ------------------------------------------------------------------------------- |
| 单元（Markdown） | `apps/web/src/notes/markdown/schema.test.ts` | 89 项：字符不丢、块结构不变、归一化幂等、二次解析不漂移、货币不误判             |
| 单元（白板存储） | `packages/db/src/store-canvas.test.ts`       | 12 项 × 双驱动：创建/读回、幂等、revision、无变化不写 op、跨设备、墓碑          |
| 浏览器 E2E       | `tests/browser/notes.spec.ts`                | 5 项：富文本+公式+任务+代码+刷新持久化、阅读模式、白板闭环、窄屏+深色、语言切换 |
| 回归（同步）     | `tests/browser/sync.spec.ts`                 | 5 项：真实 passkey 建户/加入/撤销/恢复；两个 profile 双向同步                   |

窄屏那条 E2E 除了布局，还断言了**每个 `.note-toolbar__button` 的右边界都不超过视口宽度**，
并同时截浅色/深色两张图（`docs/screenshots/notes-narrow.png`、`notes-narrow-dark.png`）。
断言写成几何判断而不是「看起来对」，是因为工具栏从横向滚动改成换行之前，截图看着还行，
实际有两个按钮在视口外。

E2E 里值得记住的两个坑（都真实发生过）：

1. **Excalidraw 的工具按钮是 `<label>` 不是 `<button>`**，且标题随界面语言变化；测试要按
   `label[title*="矩形"]`（中英都匹配）而不是按按钮角色找。
2. **`onChange` 在选区/滚动时也会触发**，只按元素是否变化决定是否写库，否则一次拖动会写十几次。

### Settings 环境（WP7-B，2026-12-14）

`tests/browser/settings.spec.ts`，6 项：Rail 入口位置在内容目的地之后、设置替换内容区、`#/settings/sync`
直接访问与刷新保持、旧 `#/sync` 当前被改写到 `#/settings/sync`、返回内容环境、备份与同步在页面上是两个区块、
未入网时不显示推送状态。旧路由测试仅记录当前实现；S-13 的别名/重定向策略仍待用户确认。

`sync.spec.ts` 的账户创建流程还会在真实 passkey 注册后断言推送状态进入 `open` 并显示连接说明。
所有 browser spec 的截图写入被忽略的 `test-results/`，不得输出到 `docs/screenshots/`。

`sync.spec.ts` 里 5 处 `heading level 1` 断言改为按名称匹配——账户状态的标题从页面 h1 降为区块标题，
断言意图不变。

### 推送式同步（WP6-A3，2026-12-13）

| 层   | 文件                                         | 证明什么                                                                                        |
| ---- | -------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 单元 | `packages/sync/src/stream.test.ts`           | 11 项：帧解析（多帧/半帧/注释/CRLF/多行 data）、退避重连、停止后不再连、401 不崩溃              |
| 单元 | `apps/sync-server/src/notifications.test.ts` | 6 项：不回发发送方、不跨账号、坏 socket 剔除、撤销关闭、全量关闭                                |
| 单元 | `packages/db/src/store-clock.test.ts`        | 4 项：向量时钟派生与恢复栅栏                                                                    |
| 集成 | `tests/sync-push.test.ts`                    | 6 项：**真实 HTTP + 真实 SSE + 真实 SQLite**，无 mock 事件                                      |
| 集成 | `tests/clock-floor.test.ts`                  | 6 项：5 项恢复栅栏 + A 文件备份恢复到 B、附件字节核对、备份后 A 写入经真实 HTTP/SQLite 同步到 B |

集成测试里最重要的一条断言是「收到通知后接收端仍然没有那条数据」——它把「通知送达」和「同步成功」
钉成两件事。另有一条断言 `server.close()` 在有活跃 SSE 连接时能在 5 秒内返回，这条不过就说明
优雅退出会挂住。

### 本地备份与恢复（WP6-A2，2026-12-13）

| 层         | 文件                              | 证明什么                                                                                                                                      |
| ---------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 单元       | `apps/web/src/lib/backup.test.ts` | 16 项：往返（库 + 附件字节）、缺附件、非 SQLite、普通库、截断、更新版本、空库、`ops.seq` 上限、附件幂等、守卫成功/回滚/无操作、提交时冻结写入 |
| E2E        | `tests/browser/backup.spec.ts`    | 4 项：生成文件、恢复往返、坏文件被拒且数据不变、损坏库自动回滚                                                                                |
| 桌面安装版 | 部分验证，验收未完成              | Explorer 覆盖安装 0.1.1、启动并读取既有数据通过；备份按钮打开 Save As，但未保存文件，恢复 UI 及坏文件/回滚未验证                              |

单元测试用**真实 sql.js + 真实 `SqlStore`**，只把「数据存在哪」换成内存 Map。伪造数据库等于什么都没证明。

**复验记录（2026-12-18，Windows x64）**：`npx vitest run tests/clock-floor.test.ts --maxWorkers=1 --minWorkers=1` 为 **6/6 通过**，其中一项以 A 端真实 SQLite 备份恢复到 B，逐项核对笔记、附件元数据与附件字节，并确认备份后 A 的新写入经真实 HTTP 同步到 B。`npm run verify` 的 Prettier、ESLint、TypeScript 通过；Vitest 为 **602 passed / 26 skipped / 3 个集成套件失败**，失败的服务子进程报 `uv_os_get_passwd returned ENOMEM`（`sync-library`、`sync-two-devices`、`sync-world`），因此本轮全量门禁不记为通过。0.1.0 和 0.1.1 NSIS 安装包构建及结构检查完成；生命周期脚本在卸载后等待安装目录消失 120 秒超时。旧 0.1.0 安装版点击“Back up now”打开 Save As，建议文件名 `stream-backup-20261218-2158.sqlite`，用户取消，未生成文件。通过测试 shell 静默启动 0.1.1 返回 0，但安装 EXE 哈希未变。之后通过 Explorer 的 0.1.1 安装器选“请勿卸载”覆盖程序文件，安装器显示成功，安装 EXE 为 **0.1.1**；`stream.sqlite` 与 `vault.bin` 的 SHA-256 与安装前一致。新安装版能启动并读出 3 个空间、2 条笔记、1428 条本地操作。备份按钮打开 Windows“另存为”，建议名 `stream-backup-20261218-2218.sqlite`，但本轮未保存文件：保存对话框在自动化中失去可访问窗口，重取窗口后仍出现 `user input was detected in this window`，未再操作。安装版创建并保存备份、恢复、无效文件拒绝、损坏库回滚和恢复后可用性仍**未验证**；浏览器 E2E 不替代这些桌面验收。

本轮另运行 `npm run test:e2e -- tests/browser/backup.spec.ts`（临时 Node `userInfo` 兼容预加载，仅用于绕过环境的 `uv_os_get_passwd ENOMEM`）：4 个 Chromium 用例均报告通过，包括恢复提示目标库/覆盖范围、拒绝无效文件和恢复守卫回滚；Playwright 在用例结束后未退出，人工中断后退出码为 1，故只记录用例结果，不记为命令全绿。该浏览器结果不构成桌面验收。0.1.1 构建早于恢复目标库与覆盖范围文案更新；第二次 Save As 的窗口输入与状态刷新未能完成，故未继续恢复。

一个只在全量 E2E 下复现的 bug（值得记住）：应用每 5 秒 persist 一次，落在「恢复写入完成」与
「页面刷新」之间会把旧库写回去。单跑备份用例是绿的，跑全量才红。修法是恢复提交时冻结持久化。

### 块级选区（WP6-C3，2026-12-11）

| 层   | 文件                                                | 证明什么                                                                                   |
| ---- | --------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 单元 | `apps/web/src/notes/blocks/block-selection.test.ts` | 15 项：范围按块切分、不跨父节点合并、落点守卫、删除、移动（含列表项入列表）、Markdown 幂等 |
| E2E  | `tests/browser/notes.spec.ts`（+4）                 | Shift+点击选 3 块、删除后刷新、三块整体拖动后顺序、含公式与白板的复制粘贴                  |

两个值得记住的坑（都真实发生过）：

1. **`locator.dragTo` 会卡死**：拖拽一开始手柄就 `pointer-events: none` 并隐藏，Playwright 等
   「源元素稳定」永远等不到。改用 `mouse.move → down → move → up`，Chromium 自己合成 HTML5 拖拽事件。
2. **`Mod-A` 不属于块选区**：`NodeRange` 扩展会接管它，本包没装那个扩展，所以 Cmd/Ctrl+A 仍是
   全选文字。测试最初假设它会选中块，因此失败——是假设错，不是缺陷。

### 安装版的交互验收怎么做（WP6-C1.1，2026-12-09）

浏览器测试**不等于**桌面验证：`apps/desktop` 是同一个 Web 构建加 Tauri 外壳，但 WebView2 的行为
与 Chromium 不同。WP6-C1.1 补了安装版的真实点击验收，方法记录在 `docs/DESKTOP.md` §2.8：

- 应用由 **Explorer 启动**（自动化上下文里 WebView2 起不来，§2.6）；
- 窗口像素用 `PrintWindow(hwnd, hdc, PW_RENDERFULLCONTENT)` 取，因为屏幕截图在这个窗口站上是空白；
- 点击与输入用 `PostMessage` 直接投给 `Chrome_RenderWidgetHostHWND`（`WM_LBUTTONDOWN` / `WM_CHAR`）。

这不是替代 Playwright 的方案——它慢、只能按坐标、没有断言库。它只回答一个 Playwright 回答不了
的问题：**同一份产物装到用户机器上、在 WebView2 里，这些功能是否真的可用。** 验收脚本不留在
仓库里（`SKILL` 之外的临时工具），结论与截图留在 `docs/screenshots/desktop-*.png`。

**安装版文案限制**：0.1.1 安装包早于“目标数据库与覆盖范围”恢复确认文案的源码更新；新文案只在 Chromium 专测中验证，没有在该安装包的桌面恢复确认页验证。第二次 Save As 控制失败的错误为 `sky.set_value` 报 `foreground window did not report a process id`，恢复观察时报 `user input was detected in this window`；随后按恢复流程停止输入，未观察到生成的 `.sqlite` 文件。

### WP8-D/G 浏览器回归（2026-12-19）

`tests/browser/connectors.spec.ts` 固定目录顺序、原中文信息、选择与创建、本地启停及刷新状态。`tests/browser/editor-ime.spec.ts` 使用 Chromium 合成 `isComposing` 键盘事件，对内部链接和公式弹层检查真实焦点、组合按键归属与正常提交/关闭。公式工具栏聚焦回归曾实际失败：Tiptap 的异步 `focus()` 可夺回弹层焦点，修复后仍保留聚焦断言。实际系统中文输入法验收另行记录。WP8-I 的完整门禁及已知间歇性拖拽失败见综合验收报告。

### WP9-A 同 origin 多标签页与恢复可靠性

使用新建 Chromium profile（同一 context 两页面），验证独占所有权、关页自动接管、恢复取消与恢复后的持久化，以及损坏快照保留和启动失败释放锁。同步场景沿用真实 relay、SQLite 和两个独立 profile 的 WebAuthn 虚拟认证器测试；在其中一个 profile 打开第二页面，确认它等待接管且不会覆盖已同步数据。

页内恢复专项验证持久化队列顺序、失败后可继续写入、冻结期间拒绝新写盘、回滚副本捕获时机、保护标记清理失败时保留已验证的新库，以及待恢复库不可打开且没有有效保护副本时显式失败。真实 HTTP 与 SQLite 用例核对恢复前后的 `ops.seq`、`hlc.last`、正文和附件字节的 SHA-256，以及恢复后继续同步。

所有新测试文件输出在 `test-results/` 或 `.playwright/`。安装版只在隔离测试用户或独立环境进行，证据独立记录。详见 [WP9-A 验收](WP9_A_RELIABILITY.md)。

WP13 Library 定向验收：同一个空间的列表/卡片切换、关键词与类型筛选、跨空间关系及正文反链、白板创建与打开，以及窄屏属性面板的可达性，见 `tests/browser/library.spec.ts` 新增场景。

WP11 Notes 定向验收使用 `tests/browser/wp11-notes.spec.ts`，覆盖标题/正文搜索与排序、块复制移动和撤销、文档大纲、`[[` 内链输入和关闭括号解析、读写视图跳转、反链与窄屏导航。使用独立 Chromium profile 与 Vite 端口，截图保存在独立输出目录。既有 Notes 与 IME 测试仍用于保护历史恢复、数学、白板和多块拖动行为。

### WP9-D 整库可读导出

专项测试使用合成的真实 SQLite 库（超过 200 篇 Markdown、重名、危险文件名、多空间归属、白板原始数据、关系、来源以及存在/缺失附件）。检查 ZIP 解包的内容、唯一安全路径、引用映射、排除凭据配置与原始数据库。Chromium 从设置面下载实际 ZIP 并检查文件；安装版保存对话框另行验收。

### WP12 World 阅读工作流

定向浏览器新增场景见 `world.spec.ts`：来源范围、日期分组、标题检索、紧凑/摘要切换、未读视图打开后正文保持、收藏、空间中的文章引用、失败刷新后的缓存可读以及窄屏面板切换。抓取使用 Playwright 拦截测试公开 URL，跨设备同步仍沿用 `tests/sync-world.test.ts` 的真实服务链路。

## WP9–13 整合验收

检查首页标题「回流」与导航、搜索、笔记、世界、书房交互。截图使用 Playwright 每例独立的输出路径，每轮默认写入带时间戳的 build/browser-* 目录。ESLint 排除根目录 build 下的历史工作树副本和生成物，当前源码仍按原规则检查。

搜索应忽略拉丁字母大小写，同时按原文显示标题和摘要。笔记驻留后台时，白板保存后返回须显示新预览。书房跨空间打开应核对目标笔记标题。

### WP13-B 数据库视图

双驱动测试验证自定义字段值类型、多归属隔离、模板创建新空间时的字段 ID 映射、视图配置，以及逆序/重复投递与属性清空/恢复。真实 HTTP 双设备验证离线首次填写同一字段、不同字段编辑、跨空间归属与模板同步。Chromium 验证持久化视图、字段编辑与模板默认值。

### WP12-B World 抓取与留存

新增定向场景：HTML 页面通过标准 alternate link 发现 Feed（相对地址、实体与非法协议）；非成功 HTTP 状态与非 Feed 页面分别报告；UTF-8/声明编码在桌面和 Web 路径正确解码；响应流在超时与字节上限内停止；重定向目标安全校验；用户明确提供的 RSSHub 服务和 B 站频道映射；留存文件夹与收藏独立、重复归档复用原引用、沉浸阅读切换保持位置。真实公网取源实测与隔离测试分开记录。

## 升级指南 · Home 与公共层

`tests/browser/upgrade-home-shell.spec.ts` 验证实际浏览器焦点、IME 合成事件、Markdown 保存读回、草稿在跨路由和保存错误后的保留，一次 IndexedDB 写失败后重试不重复建笔记，真实中英切换、同步失联状态和窄屏全局沉浸退出。沿用既有 Settings 和 WP10 搜索回归。定向验收及截图见 [首页与全局环境](UPGRADE_HOME_SHELL.md)。

World 浏览器回归覆盖通用 RSSHub 路由转换、批量重复地址、部分失败与成功并存、失败地址可重试，以及旧 B 站专属入口已移除；外网实测另记实际 HTTP、解析及入库结果。

新增快记重启场景覆盖未提交正文原样读回、SQLite 快照失败后重启重试、已提交笔记在草稿确认之前关闭的恢复路径，以及保存期间新输入的草稿保留。

### WP11-B 笔记整理

定向 Chromium 复验覆盖空间层级、未整理、添加与移动归属、移出、刷新持久性、同一 Notes 实例的深链接切换、独立沉浸与双语。并发重复归属移出及超过 200 条笔记由两种 SQLite 驱动的仓库测试覆盖。

### WP13-C 图谱

关系投影纯函数及 D3 布局测试覆盖重复边、跨空间、正文与显式关系合并、100 节点与 350 边的显示上限以及有限且可重复的坐标。真实 Chromium 扩展 Library 的原有关系测试，核对 SVG 实际节点与方向边、缩放复位、键盘跳转、窄屏属性、亮暗色与中英关键控件。截图保留于独立测试输出目录。

### WP13-D 书房可读性与二阶图谱

定向 Chromium 回归验证空间名称不被行内操作截断，原有重命名、移动、删除以按钮展开后仍可键盘与触屏操作；沉浸状态图谱实际可视高度、深浅色操作文字对比和数据库深层双语。模型测试覆盖二阶邻接、重复边、双向/跨空间、孤立节点及现有节点/边上限；浏览器使用真实本地 SQLite 数据建立两跳链路并切换深度。

### WP12-C World 多类型来源

在既有 World 抓取和 Article Reference 契约上，新增播客 enclosure（mediaUrl/mediaType）本地缓存双驱动旧库迁移、媒体字段备份快照往返、同步不传媒体地址；RSS/Atom/JSON Feed 媒体解析及官方连接器 URL 构造；浏览器真实 DOM 验证文章、视频、播客、论文四个分类、类型入口、媒体外链、收藏/留存保持。公网响应另在隔离内存 SQLite 复核，避免自动化测试依赖外网。
