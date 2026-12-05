# PROJECT_STATUS.md — 当前状态

> 只记录**验证过**的事实。写「已实现」的都有对应测试或可运行产物；写「未实现」的确实没做。
> 更新时间：2026-12-05（修复桌面冒烟测试的路径解析与 IPC 参数形状之后）

## 1. 一句话

Stream Desktop 现在是一个**能构建、也能跑起来的真桌面应用**（Tauri 2 + WebView2，6.9 MB 单文件 exe）：
`npm run desktop:smoke` 已跑通整条数据链路（前端启动 → `invoke` → 原子写 → 磁盘上出现合法 SQLite），
设备密钥交给 **Windows 凭据管理器 + 本机密文文件**保护，业务代码与 Web 版**是同一份**。
钥匙串、加密密钥库、文件原子写在**真实 Windows API 上**有 20 个测试通过。
唯一的前提：**本机需要给 WebView2 加 `--no-sandbox`**，因为这台机器上 Chromium 沙箱无法初始化
（见 §4.2）；正常用户桌面不需要它，所以它不是默认值。

2026-12-05 还修掉了两个只有跑到那一步才会发作的 bug：冒烟脚本的路径重复拼接、
`invoke` 的参数名与编码不匹配（见 §4.3）。

## 2. 验证结果（本次实际执行）

| 检查                                                | 结果                                                           |
| --------------------------------------------------- | -------------------------------------------------------------- |
| Prettier                                            | 通过（`All matched files use Prettier code style!`）           |
| ESLint（type-aware，0 warning/error）               | 通过（exit 0）                                                 |
| `tsc --noEmit`（strict + noUncheckedIndexedAccess） | 通过                                                           |
| 全量测试 `npm run test`                             | **265 passed / 21 files**（本次修复 +20）                      |
| 同步专项 `npm run test:sync`                        | **157 passed / 12 files**                                      |
| 浏览器 E2E `npm run test:e2e`                       | **5 passed**（串行）                                           |
| 桌面原生 `npm run desktop:test`（`cargo test`）     | **20 passed**（真实凭据管理器 + 真实文件）                     |
| 桌面构建 `npx tauri build --no-bundle`              | **成功**：`stream-desktop.exe` 6.9 MB                          |
| 桌面冒烟 `npm run desktop:smoke`                    | **通过（退出码 0）**：需给 WebView2 加 `--no-sandbox`，见 §4.2 |
| Web 构建 `npm run build`                            | 通过（js 1.09 MB / gzip 约 379 KB，wasm 688 KB）               |
| 依赖漏洞审计 `npm run security`                     | **本次未能执行**：registry 审计端点 502/timeout，见 §2.1       |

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

## 3. 基线核对（先验证再动手）

| 声明                                        | 实际                                              | 结论 |
| ------------------------------------------- | ------------------------------------------------- | ---- |
| HEAD `d915bfd`                              | 一致，工作区干净                                  | ✅   |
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

### 4.2 前端数据链路：已验证，但本机需要 `--no-sandbox`

**验证结果**（`npm run desktop:smoke` + `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--no-sandbox --disable-gpu"`）：

```
ok  build artifact present: 6.9 MB
ok  process alive after 5000 ms
ok  database written: 272 KB, valid SQLite header
ok  second launch refused and exited (single instance)
PASS  desktop smoke: build artifact, window process, atomic write, single instance
```

磁盘上：`stream.sqlite` 278,528 字节（文件头 `SQLite format 3`）、`vault.bin` 321 字节；
`stream.log`：`shell started` → `cmd db_load` → `cmd keychain_set` → `cmd db_save 371372 chars base64`。
也就是说：共享前端包在 WebView2 里跑起来了、平台探测生效、`invoke` 到达 Rust、原子写落盘。

**前提与边界**：不加这个环境变量时，进程活着、窗口在（标题 `Stream`、`Responding = True`），
但 `msedgewebview2.exe` 子进程数为 0，`setup` 不执行。加上它就有 6 个 WebView2 进程且链路全通。
所以本机的阻塞是 **Chromium 沙箱无法初始化**，不是 Tauri 事件循环、也不是代码。
`--no-sandbox` 会关闭渲染进程沙箱，**不能**作为产品默认值，`smoke.mjs` 在检测到它时会额外
打印一行提示。正常用户桌面上应当不加任何变量直接通过。

**一次被推翻的诊断**：先前写的是「从非交互窗口站启动，收不到 `Ready`」。这是错的 ——
`[Environment]::UserInteractive = True`、与 `explorer.exe` 同 session、窗口正常响应。
真正因果链是「沙箱失败 → WebView2 未启动 → 外壳卡在创建 web view → 事件循环未开始 →
`Ready` 未触发 → `setup` 未执行」。区分它靠的是新增的 `diagnostics::boot()`：在解析任何
Tauri 路径之前写一行到 `%TEMP%\stream-boot.log`；只靠「数据目录不存在」区分不了
「`setup` 没跑」与「`setup` 跑了但数据目录解析失败」。细节见 `DESKTOP.md` §2.4.1。

**仍未执行**：`npm run desktop:dev`、NSIS 安装包（打包器要从 GitHub 下载，本机网络不通）。
`--no-sandbox` 下的 PASS 也**不能**说明「沙箱开启时同样通过」—— 沙箱本身没有被验证过。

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

## 7. 明确的未完成项

| 项                           | 状态             | 影响                                                       |
| ---------------------------- | ---------------- | ---------------------------------------------------------- |
| 前端数据链路真机验证         | 未完成（环境）   | 无法确认窗口里真的显示了界面。复核步骤见 `DESKTOP.md` §2.4 |
| 开发模式 `desktop:dev`       | 未验证           | 热更新是否可用未知                                         |
| NSIS 安装包                  | 未产出           | 只出裸 exe；打包器需 GitHub 网络                           |
| 代码签名                     | 未做             | 用户会看到 SmartScreen 警告                                |
| 原生 SQLite 驱动             | 未做（ADR-0019） | 每次持久化写整库；库大时变慢                               |
| macOS / Linux 外壳           | 未开始           | 平台接缝已就绪，`keyring` 已跨平台；未验证                 |
| 托盘 / 开机自启 / 全局快捷键 | 未实现           | 产品未决定，故意不做                                       |
| 附件字节的桌面存储           | 未实现           | 备份仍只覆盖数据库                                         |
| 账户脱离 / 切换              | 未实现           | 接上就出不去                                               |
| 推送式同步                   | 未实现           | 5 秒轮询，最坏 5 秒延迟                                    |
| `tinypool` dev 依赖公告      | 未修             | dev-only；需 vitest 3→5                                    |

## 8. 关键取舍

| 决策                                                      | ADR  |
| --------------------------------------------------------- | ---- |
| 桌面外壳选 Tauri 2（对比 Electron / 原生 / 纯 Web）       | 0018 |
| 桌面数据库先复用 WASM 驱动 + 原子写文件，原生驱动列为后续 | 0019 |
| 密钥存系统钥匙串（Credential Manager 而非 DPAPI）         | 0020 |
| 密钥库改为「根密钥进钥匙串 + 密文放文件」                 | 0021 |
| Web 密钥：AES-GCM 包裹 + 不可导出密钥，明确不防同源脚本   | 0016 |
| 业务唯一性归应用层                                        | 0017 |

## 9. 已知风险

1. **同源脚本可解密**（Web 与桌面都成立）：XSS / 恶意扩展 = 全量明文。桌面端靠 CSP 的 `script-src` 收窄，不是密码学解决。
2. **同一用户下的恶意进程**能读凭据、能读 `vault.bin`。钥匙串不是沙箱。
3. **根密钥丢失 = 密钥全丢**（删凭据 / 换用户配置文件）。恢复仍靠 passkey + 恢复短语。
4. **本地数据库是明文**，备份的安全等级等于存放位置。
5. **恢复短语是单点**，且没有重新生成流程。
6. **服务端元数据可见**（设备数、频率、数据量）。
7. **撤销只断未来**，已下载数据收不回。
8. **桌面端未签名**，SmartScreen 会拦。

## 10. 下一步（按优先级）

1. **在交互式桌面会话上跑 `npm run desktop:smoke`**，确认前端链路与 SQLite 落盘——当前唯一的大空白。
2. **代码签名** + NSIS 打包（需要证书与 GitHub 网络）。
3. **原生 SQLite 驱动**（ADR-0019 的验收条款已写好）。
4. **账户脱离 / 切换**：桌面端尤其需要，数据在本地文件里，用户会想「退出这台机器」。
5. **推送式同步**（SSE / 长轮询），替掉 5 秒轮询。
6. **macOS / Linux 外壳**：平台接缝已就绪，主要工作在窗口与打包。
