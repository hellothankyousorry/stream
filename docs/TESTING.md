# TESTING.md — 测试体系与"什么被真正验证了"

> 这份文档存在的唯一理由：让"通过了测试"这句话可核对。
> 每条断言属于哪一层、哪些组件是真实的、哪些是替身，都在这里写清楚。

## 1. 五层测试

| 层           | 位置                                                          | 真实的东西                                                               | 替身                   | 用途                                     |
| ------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------- | ---------------------------------------- |
| 单元         | `packages/*/src/*.test.ts`、`apps/web/src/platform/*.test.ts` | 纯函数、密码学原语、合并规则、SQL 映射、WebCrypto 包裹、路径解析         | `invoke`（平台层）     | 语义与边界，毫秒级                       |
| 服务/集成    | `apps/sync-server/src/server.test.ts`                         | Hono 应用、真实 SQLite、真实 WebAuthn 验签、CORS                         | 认证器（软件实现）     | 权限分离、输入校验、协议形状             |
| 进程级端到端 | `tests/sync-e2ee.test.ts`、`tests/sync-two-devices.test.ts`   | 真实 socket、真实服务**进程**、两个设备目录、真实 SQLite 文件、真实 AEAD | 认证器（软件实现）     | 多设备生命周期、失败恢复、安全边界       |
| 浏览器端到端 | `tests/browser/sync.spec.ts`（Playwright）                    | 真实 Chromium、真实 DOM、真实跨源 HTTP + CORS、真实 WebAuthn 验签        | 虚拟认证器（Chromium） | 用户流程、界面与服务端状态一致、密钥存储 |
| 桌面原生     | `apps/desktop/src-tauri/src/storage.rs`（`cargo test`）       | 真实 Windows 文件系统、**真实凭据管理器**、真实原子写                    | 无                     | 落盘语义、钥匙串契约、崩溃恢复           |

```bash
npm run test          # 全部单元 + 集成 + 进程级端到端（269 个 / 22 个文件）
npm run test:sync     # 只跑同步相关（crypto / identity / sync / 服务 / 两个 e2e 文件，157 个）
npm run test:e2e      # 浏览器端到端（Playwright + Chromium，5 个场景）
npm run desktop:test  # 桌面原生：cargo test（文件原子写 + 真实凭据管理器，20 个）
npm run desktop:smoke # 启动正式构建产物，验证整条数据链路
npx vitest run tests/sync-two-devices.test.ts   # 单独跑两设备端到端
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
- ❌ 不能说："安装包已验证。" 打包器（NSIS）需要从 GitHub 下载，本机网络不通，只产出裸 `.exe`。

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

## 4. 如何手工复现（不跑测试时）

```bash
# 1. 起服务（自动建目录）
STREAM_SYNC_DATABASE=./.data/sync.sqlite npm run sync:serve

# 2. 另一个终端（注意用 127.0.0.1，localhost 可能解析到 ::1）
curl -s http://127.0.0.1:8787/v1/health

# 3. 未认证必须被拒
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8787/v1/devices   # 401
```

## 5. 这套测试**不**覆盖的东西

- **硬件认证器**：YubiKey、Touch ID/Windows Hello 的真实 PIN 与生物识别路径。虚拟认证器只覆盖协议层。
- **认证器跨设备同步**：iCloud Keychain / Google Password Manager 的同步机制，我们用复制凭据模拟结果，不验证机制。
- 移动端 / 桌面外壳（Tauri）中的钥匙串行为。
- 浏览器扩展或 XSS 实际窃取密钥的攻击链（威胁模型里明确：XSS 全失守，防线在 CSP 与依赖审计，不在测试）。
- 网络的真实恶意行为：丢包重排、MTU、代理、中间人（TLS 由部署层负责）。
- 十万级 op 的性能与内存。
- 多进程并发写同一个客户端数据库（当前假设一台设备一个写者）。
- 服务端被入侵后的行为（威胁模型里明确不防：能改密文/删数据，但读不到内容）。

发现新的未覆盖场景时，先在这里加一行，再写测试——顺序反了就会出现"测试通过但没人知道测了什么"。
