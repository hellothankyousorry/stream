# PROJECT_STATUS.md — 当前状态

> 只记录**验证过**的事实。写「已实现」的都有对应测试或可运行产物；写「未实现」的确实没做。
> 更新时间：2026-12-05（产出并验证 Windows NSIS 安装包之后）

## 1. 一句话

Stream Desktop 现在是一个**能构建、也能跑起来的真桌面应用**（Tauri 2 + WebView2，6.9 MB 单文件 exe）：
**默认配置**下（用户双击启动）已跑通整条数据链路（前端启动 → `invoke` → 原子写 → 磁盘上出现
合法 SQLite），设备密钥交给 **Windows 凭据管理器 + 本机密文文件**保护，业务代码与 Web 版
**是同一份**。钥匙串、加密密钥库、文件原子写在**真实 Windows API 上**有 20 个测试通过。

它现在也是**可安装**的：未签名 NSIS 安装包，per-user 安装（不弹 UAC），覆盖升级保留数据，
卸载删程序但保留用户数据与根密钥，重装复用同一数据库与同一设备身份。这条链路由 96 项真实断言覆盖（§2.2）。

`--no-sandbox` **不是产品配置**：它只在本仓库的自动化执行上下文（Job Object + 注入的
`tsbx.dll`）里必要，那里 Chromium 的子进程被拒绝（`ERROR_ACCESS_DENIED`），浏览器自毁。
同一 exe 由 Explorer 启动无需任何参数。对照实验与未解之地见 §4.2、`DESKTOP.md` §2.6 与
ADR-0022。

2026-12-05 还修掉了两个只有跑到那一步才会发作的 bug：冒烟脚本的路径重复拼接、
`invoke` 的参数名与编码不匹配（见 §4.3）。

## 2. 验证结果（本次实际执行）

| 检查                                                  | 结果                                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------ |
| Prettier                                              | 通过（`All matched files use Prettier code style!`）                           |
| ESLint（type-aware，0 warning/error）                 | 通过（exit 0）                                                                 |
| `tsc --noEmit`（strict + noUncheckedIndexedAccess）   | 通过                                                                           |
| 全量测试 `npm run test`                               | **299 passed / 25 files**（新增安装包 30：配置 14、产物 8、工具链 8）          |
| 同步专项 `npm run test:sync`                          | **157 passed / 12 files**                                                      |
| 浏览器 E2E `npm run test:e2e`                         | **5 passed**（串行）                                                           |
| 桌面原生 `npm run desktop:test`（`cargo test --lib`） | **20 passed**（真实凭据管理器 + 真实文件；`--lib` 的原因见 `DESKTOP.md` §2.3） |
| 桌面构建 `npx tauri build --no-bundle`                | **成功**：`stream-desktop.exe` 6.9 MB                                          |
| 桌面启动（默认配置，用户方式）                        | **PASS**：WebView2 6 进程、`setup` 是、SQLite 278 528 字节，§4.2               |
| 沙箱参数对照 A–E                                      | 结论：`--no-sandbox` 必要且充分，`--disable-gpu` 无关，§4.2                    |
| 桌面冒烟 `npm run desktop:smoke`（本仓库上下文）      | **退出码 2**（干净状态）；**退出码 3**（陈旧状态，拒绝给结论）                 |
| 沙箱守卫 `no-sandbox-guard.test.mjs`                  | **4 passed**：固化 `--no-sandbox` 即失败（已注回验证）                         |
| 安装包构建 `npm run desktop:package`                  | **成功**：`Stream_0.1.0_x64-setup.exe` 3,103,963 字节（§2.2）                  |
| 安装包生命周期 `desktop:lifecycle`                    | **96 项断言全部通过**：装/升/卸/重装，详见 §2.2                                |
| Web 构建 `npm run build`                              | 通过（js 1.09 MB / gzip 约 379 KB，wasm 688 KB）                               |
| 依赖漏洞审计 `npm run security`                       | **本次未能执行**：registry 审计端点 502/timeout，见 §2.1                       |

### 2.1 依赖审计

| 时间点                                    | 结果                                                             |
| ----------------------------------------- | ---------------------------------------------------------------- |
| 安装 `@tauri-apps/api` 时（npm 自动审计） | **`found 0 vulnerabilities`**                                    |
| 收尾复跑 `npm run security`（×3）         | `audit endpoint returned an error`（502 / connection timed out） |

`npm run security` 只看生产依赖。本工作包新增的生产依赖只有 `@tauri-apps/api`（Web 侧）
与 `@stream/identity`（workspace 内），Rust 依赖不在 npm 审计范围内。

**全量** `npm audit`（含 devDependencies）报出 3 条 `tinypool` 原型污染 RCE（2 critical + 1 moderate），
它是 `vitest` 的传递依赖、dev-only、不随产品发布；修复需要 vitest 3→5 的破坏性升级，
单独列为任务（`OPEN_SOURCE.md` §2.3 与 §7 第 12 项），不混进本工作包。

### 2.2 安装包（本工作包，2026-12）

| 检查                             | 结果                                                                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 打包 `npm run desktop:package`   | **成功**：`bundle/nsis/Stream_0.1.0_x64-setup.exe`，3,103,963 字节，SHA-256 `12767bd9…a6ae`                |
| 产物是真安装器                   | PE 头 + `NullsoftInst` 归档标记（`bundle-artifact.mjs`；`--no-bundle` 的产物会被判失败）                   |
| 配置校验 `desktop:package:check` | **通过**：`currentUser`、`allowDowngrades=false`、`.ico`、semver、无任何 WebView2 调试开关                 |
| 无管理员安装                     | **PASS**：脚本自身非管理员，安装器 `/S` 退出码 0，装到 `%LOCALAPPDATA%\Stream`，ARP 在 HKCU                |
| 安装后启动                       | **PASS**：Explorer 启动，`setup` 到达，`db_load` 出现，6 个 `msedgewebview2.exe` 子进程                    |
| 沙箱默认开启                     | **PASS**：子进程命令行不含 `--no-sandbox`                                                                  |
| 数据目录 / SQLite / 钥匙串       | **PASS**：目录被创建、`SQLite format 3`、日志含 `cmd keychain_set`、`cmdkey` 见 `vault-key.stream.desktop` |
| 覆盖升级 0.1.0 → 0.1.1           | **PASS**：同一 DB 文件（创建时间不变）、字节数不变、`vault.bin` 不变、笔记数 1→1、`user_version` 2→2       |
| 降级拒绝                         | **PASS**：装 0.1.1 后跑 0.1.0 → 退出码 2，提示已安装较新版本，ARP 保持 0.1.1                               |
| 卸载                             | **PASS**：程序/快捷方式/ARP 全消失；数据三文件逐字节不变；凭据条目仍在（before=1 after=1）                 |
| 重装                             | **PASS**：同一 DB 文件、笔记数 1→1、vault 不变、凭据集合不变（无重复身份）                                 |
| 生命周期断言总数                 | **96 项，0 失败**（`desktop:lifecycle --fresh-data`，报告落在 `.desktop-lifecycle/report.json`，不进仓库） |

## 3. 基线核对（先验证再动手）

| 声明                                        | 实际                                              | 结论 |
| ------------------------------------------- | ------------------------------------------------- | ---- |
| HEAD `48ddb09`                              | 一致，工作区干净（开工前核实）                    | ✅   |
| 普通测试 209                                | 一致                                              | ✅   |
| 同步测试 121                                | 一致                                              | ✅   |
| 浏览器 E2E 5                                | 一致                                              | ✅   |
| `npm run verify` 通过                       | 一致                                              | ✅   |
| Web 密钥存储仍有同源脚本 / profile 复制风险 | 与 `SECURITY.md` §5.2 一致                        | ✅   |
| Web Crypto EncryptedVault 已实现            | `packages/identity/src/vault-crypto.ts` + 11 测试 | ✅   |

核对时还注意到一件声明里没写的事：这台机器**没有任何 Rust 与 MSVC 工具链、非管理员、磁盘 6.8 GB**。
这不是"环境差一点"，而是直接决定这个包能做到第几步（见 §4.2）。

## 4. 桌面端：验证到什么程度

### 4.1 真实执行的

1. **构建**：`tauri build` 产出可执行文件，Rust 编译器、链接器、清单资源全部走通。
2. **钥匙串**（`cargo test`，真实 Windows API，不是替身）：
   - 写入 → 读回 → 删除 → 读回为 `null`；
   - 删除不存在的条目视为成功（卸载两次不该报错）；
   - 空值被拒；超限被拒且**错误码可被界面解释**。
3. **密钥库**（真实文件 + 真实根密钥）：
   - 往返、覆盖、删除幂等、多个名字互不干扰；
   - **文件里搜不到明文**（`assert!(!haystack.contains(secret))`）；
   - 篡改一个字节 → `foreign-profile`；
   - 换根密钥（模拟拷到另一台机器）→ `foreign-profile`；
   - 未来版本号 → `corrupt`；
   - **40 KB 的值可以存**（旧设计在这里必失败，见 §5）。
4. **文件原子写**：写→读一致、覆盖后无残留 `.tmp`、
   **模拟「临时文件写一半就崩」后旧库仍可读**、自动创建目标目录。
5. **进程启动**：exe 启动后存活，创建窗口（`MainWindowHandle` 非 0），拉起 WebView2 子进程。

### 4.2 WebView2 启动失败：四组对照实验的结论

**默认配置（不加任何参数）在用户方式启动下是正常的。** 用
`node apps/desktop/scripts/sandbox-probe.mjs default --launch explorer` 复现：

```
webview2 peak    : 6
setup reached    : yes
sqlite           : yes, 278528 bytes, valid header
probe            : run() entered -> setup entered
verdict          : PASS
```

四组对照（同一个 exe，本仓库的自动化上下文，每组独立清理状态）：

| 组  | 参数                         | WebView2 峰值                | `setup` | SQLite | 判定     |
| --- | ---------------------------- | ---------------------------- | ------- | ------ | -------- |
| A   | _(不设置)_                   | 4（8 ms 出现，随后全部退出） | 否      | 否     | FAIL     |
| B   | `--disable-gpu`              | 3                            | 否      | 否     | FAIL     |
| C   | `--no-sandbox`               | 6                            | 是      | 是     | **PASS** |
| D   | `--no-sandbox --disable-gpu` | 6                            | 是      | 是     | PASS     |
| E   | `--disable-gpu-sandbox`      | 5                            | 否      | 否     | FAIL     |

**`--no-sandbox` 是唯一必要且充分的参数；`--disable-gpu` 与结果无关。** 之前两个参数一起加
掩盖了这个问题。

**失败现场**（Chromium 自身日志，`--enable-logging --v=1`）：

```
[Child Process Crashed]
ERROR:gpu_process_host.cc:1114] GPU process exited unexpectedly: exit_code=5
WARNING:gpu_process_host.cc:1576] The GPU process has crashed 9 time(s)
FATAL:gpu_data_manager_impl_private.cc:436] GPU process isn't usable. Goodbye.
```

`exit_code=5` = `ERROR_ACCESS_DENIED`。子进程被创建后在自己初始化时被拒绝；Chromium 在 GPU
进程连败后主动结束浏览器进程，于是窗口还在而 `setup` 等不到。`--disable-gpu-sandbox` 单独用时
GPU 不死，但 network service / utility 继续崩，说明失败点是**创建任何沙箱化子进程**。

**为什么是环境而不是产品**：同一二进制由 Explorer 启动无需参数即通过；Playwright 自带
Chromium 在同一上下文里 `chromiumSandbox: true` 同样崩溃、`false` 正常（不同宿主、同样复现）。
该上下文把进程放进 `KILL_ON_JOB_CLOSE` 的 Job Object 并注入
`tsbx.dll`（`WorkBuddy\...\sandbox\5.12.11\tsbx.dll`），Explorer 启动的实例两者都没有。

**未解决**：Job 成员身份与注入 DLL 这两个候选原因没能分离 —— 带
`CREATE_BREAKAWAY_FROM_JOB` 启动后实测子进程**仍在 Job 内**（`IsProcessInJob=True`），
无法做「脱离 Job」的隔离实验。两者都属开发环境，不影响发布判断，但**不算查清**。

**仍未执行**：`npm run desktop:dev`、NSIS 安装包（打包器要从 GitHub 下载，本机网络不通）。

### 4.3 2026-12-05 修掉的两个问题（都会在这一步真实发作）

用户报 `npm run desktop:smoke` 报错找不到
`apps\desktop\apps\desktop\src-tauri\target\release\stream-desktop.exe`。顺着查，发现两个
**只在真正跑到那一步才会失败**的缺陷，以及一条从未真正生效的断言：

1. **路径重复拼接**：`smoke.mjs` 用 `join(process.cwd(), 'apps', 'desktop', ...)`。
   `npm run desktop:smoke` 转发到 `--workspace @stream/desktop` 时 npm 把 cwd 设成
   workspace，前缀被拼两次。改为从 `import.meta.url` 推导（`scripts/paths.mjs`），
   并 honour `CARGO_TARGET_DIR`。回归测试在三个不同 cwd 下各起一个进程比较结果 ——
   固定字符串断言测不出这个 bug。
2. **`invoke` 参数名与编码不匹配**（更严重）：`desktop.ts` 用
   `{ bytes: Array.from(u8) }` 调 `db_save`，而 Rust 声明 `data: String`（base64）；
   `db_load` 也把 base64 字符串当数字数组用。跨 IPC 没有类型检查，两边各自都能编译，
   但第一次保存必然失败。已改为 base64 双向，并加两个测试：
   `ipc-contract.test.ts` 读 `commands.rs` 对照参数名与注册集合，`desktop.test.ts`
   断言真实载荷（含 >100 KB 不被参数上限截断）。
3. **单实例断言从未生效**：脚本在验证数据库后先 `child.kill()` 掉第一个实例，再启动第二个，
   那时已无单实例可聚焦，第二个必然存活，于是断言永远走「由测试清理」这个分支。
   现在第一个实例保持存活到断言结束，且「第二个没退出」是**失败**而不是提示。

## 5. 这个工作包真正改动了行为的地方

| #   | 问题                                             | 影响                                                                                                                      | 修复                                                                                    |
| --- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 1   | 密钥直接写成 Windows 凭据                        | 平台上限是 2560 **UTF-16 单元**（约 1280 ASCII 字符），不是 2560 字节。密钥环约 15 次撤销后**无法保存状态**，同步静默停止 | 改为「根密钥进钥匙串 + 密文放文件」（ADR-0021）。这是真实测试撞出来的，不是读文档得出的 |
| 2   | Web 端错误提示写着「请检查是否禁用了 IndexedDB」 | 桌面端看到这句话无处可查                                                                                                  | 按平台分支给建议（桌面提示看 `stream.log`）                                             |
| 3   | `MemoryVault` 接受空字符串，真实后端拒绝         | 测替身比被替身更宽松，测试会掩盖 bug                                                                                      | 统一拒绝空值，并加**跨实现一致性测试**                                                  |
| 4   | `EncryptedVault.save('')` 接受空值               | 同上                                                                                                                      | 统一拒绝                                                                                |
| 5   | 平台差异散落在 `db.ts` / `sync.ts` 里            | 桌面端可能悄悄用回浏览器的 vault                                                                                          | 收敛为 `AppPlatform`，桌面实现里没有浏览器路径                                          |

## 6. 新增/修改模块

| 模块                                                    | 变化                                                                                                                                   |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/platform/`（新）                          | `AppPlatform` 接缝：`createVault` / `database` / `saveBackup`；Web 与 Desktop 双实现，运行时探测 `__TAURI_INTERNALS__`，desktop 懒加载 |
| `apps/web/src/lib/db.ts`                                | 不再知道 sql.js：向平台要驱动与 `persist`                                                                                              |
| `apps/web/src/lib/sync.ts`                              | vault 来自平台，桌面端在结构上无法退回浏览器那份被包裹的密钥                                                                           |
| `packages/identity/src/vault-keychain.ts`（新）         | `KeychainPort` + `KeychainVault` + `KeychainError`；`get` 只在「从未写入」时返回 null                                                  |
| `packages/identity/src/vault-conformance.test.ts`（新） | **一份契约，三个实现**（MemoryVault / EncryptedVault / KeychainVault）                                                                 |
| `apps/desktop/src-tauri/`（新）                         | Tauri 2 外壳：7 个命令、单实例、原子写、诊断日志、图标生成脚本                                                                         |
| `apps/desktop/src-tauri/src/vault.rs`（新）             | 根密钥 + AES-GCM-256 密钥库，含 10 个真实测试                                                                                          |
| `apps/desktop/scripts/smoke.mjs`（新）                  | 启动正式产物验证数据链路；区分「环境不行」与「代码坏了」                                                                               |
| `apps/desktop/src-tauri/tauri.conf.json`                | `nsis.installMode=currentUser`、`allowDowngrades=false`、WebView2 引导、发布者/版权/图标                                               |
| `apps/desktop/scripts/bundle-config.mjs`（新）          | 安装配置的机器可执行断言（模式/标识/版本/图标/无调试开关），14 个测试                                                                  |
| `apps/desktop/scripts/bundle-artifact.mjs`（新）        | 产物结构校验：PE 头 + `NullsoftInst` 标记，拒绝裸 exe                                                                                  |
| `apps/desktop/scripts/toolchain.mjs`（新）              | 找 cargo 与 binutils；找不到就在第 0 秒报错，而不是编译到一半 panic                                                                    |
| `apps/desktop/scripts/package.mjs`（新）                | 构建 + 校验一条命令；`--version` 产出第二版本用于升级测试                                                                              |
| `apps/desktop/scripts/lifecycle.mjs`（新）              | 真装/真升/真卸/真重装，96 项断言，`--fresh-data` 显式重置用户态                                                                        |

## 7. 明确的未完成项

| 项                           | 状态             | 影响                                                      |
| ---------------------------- | ---------------- | --------------------------------------------------------- |
| 开发模式 `desktop:dev`       | 未验证           | 热更新是否可用未知                                        |
| 代码签名                     | 未做             | 用户会看到 SmartScreen「未知发布者」；只有 SHA-256 可核对 |
| 自动更新（updater）          | 未接入           | 升级靠用户重跑安装包                                      |
| x86 / arm64 安装包           | 未做             | 只出 x64                                                  |
| 安装包逐字节可复现           | 未验证           | 只保证同源码同工具链功能一致                              |
| 安装后应用内同步握手         | 未覆盖           | 无中继账户 + WebView2 无自动化通道；同步由其它层覆盖      |
| 原生 SQLite 驱动             | 未做（ADR-0019） | 每次持久化写整库；库大时变慢                              |
| macOS / Linux 外壳           | 未开始           | 平台接缝已就绪，`keyring` 已跨平台；未验证                |
| 托盘 / 开机自启 / 全局快捷键 | 未实现           | 产品未决定，故意不做                                      |
| 附件字节的桌面存储           | 未实现           | 备份仍只覆盖数据库                                        |
| 账户脱离 / 切换              | 未实现           | 接上就出不去                                              |
| 推送式同步                   | 未实现           | 5 秒轮询，最坏 5 秒延迟                                   |
| `tinypool` dev 依赖公告      | 未修             | dev-only；需 vitest 3→5                                   |

## 8. 关键取舍

| 决策                                                      | ADR  |
| --------------------------------------------------------- | ---- |
| 桌面外壳选 Tauri 2（对比 Electron / 原生 / 纯 Web）       | 0018 |
| 桌面数据库先复用 WASM 驱动 + 原子写文件，原生驱动列为后续 | 0019 |
| 密钥存系统钥匙串（Credential Manager 而非 DPAPI）         | 0020 |
| 密钥库改为「根密钥进钥匙串 + 密文放文件」                 | 0021 |
| Web 密钥：AES-GCM 包裹 + 不可导出密钥，明确不防同源脚本   | 0016 |
| 业务唯一性归应用层                                        | 0017 |
| Windows 安装包用 NSIS per-user，打包交给官方 bundler      | 0023 |

## 9. 已知风险

1. **同源脚本可解密**（Web 与桌面都成立）：XSS / 恶意扩展 = 全量明文。桌面端靠 CSP 的 `script-src` 收窄，不是密码学解决。
2. **同一用户下的恶意进程**能读凭据、能读 `vault.bin`。钥匙串不是沙箱。
3. **根密钥丢失 = 密钥全丢**（删凭据 / 换用户配置文件）。恢复仍靠 passkey + 恢复短语。
4. **本地数据库是明文**，备份的安全等级等于存放位置。
5. **恢复短语是单点**，且没有重新生成流程。
6. **服务端元数据可见**（设备数、频率、数据量）。
7. **撤销只断未来**，已下载数据收不回。
8. **桌面端未签名**：SmartScreen 会拦，安装包哈希只证明“与构建一致”，不证明发布者。

## 10. 下一步（按优先级）

1. ~~交互式会话跑通前端链路~~ **已完成**：Explorer 启动默认配置即可；自动化上下文仍以退出码 2 表示环境限制。
2. **代码签名**：需要 OV/EV 证书（付费，未购买）；签名后 SmartScreen 才不拦。
3. **自动更新**（Tauri updater）：签名密钥 + 更新端点，未接入。
4. **原生 SQLite 驱动**（ADR-0019 的验收条款已写好）。
5. **账户脱离 / 切换**：桌面端尤其需要，数据在本地文件里，用户会想「退出这台机器」。
6. **推送式同步**（SSE / 长轮询），替掉 5 秒轮询。
7. **macOS / Linux 外壳**：平台接缝已就绪，主要工作在窗口与打包。
