# DESKTOP.md — 桌面外壳（Tauri 2）

> 面向：构建、发布或改这个桌面端的人。产品与同步语义在 `docs/PRODUCT.md` / `docs/SYNC.md`，
> 威胁模型在 `docs/SECURITY.md`，界面在 `docs/WEB_SYNC.md`。

## 1. 它是什么，不是什么

桌面端**不是**把网页塞进窗口。它是同一个应用多出来的两件能力：**系统钥匙串**与**真实文件系统**。

| 项                              | Web                                          | Desktop                                   |
| ------------------------------- | -------------------------------------------- | ----------------------------------------- |
| UI / 领域模型 / 同步 / 存储逻辑 | 共享                                         | **同一份代码**                            |
| 设备密钥                        | 被不可导出密钥包裹后存 IndexedDB（ADR-0016） | **Windows 凭据管理器**（ADR-0020）        |
| 数据库                          | WASM SQLite + IndexedDB 快照                 | 同一驱动 + 原子写入的本机文件（ADR-0019） |
| 备份落点                        | 浏览器下载目录                               | 原生「另存为」对话框                      |

只有这两个差异被抽象成 `AppPlatform`（`apps/web/src/platform/types.ts`）。窗口、托盘、菜单这些**没有**进 TypeScript 接口——它们没有产品语义，不随实现变化。

## 2. 构建

### 2.1 前置

| 依赖                             | 说明                                                     |
| -------------------------------- | -------------------------------------------------------- |
| Rust（`x86_64-pc-windows-msvc`） | 通过 [rustup.rs](https://rustup.rs) 安装，默认工具链即可 |
| Visual Studio Build Tools        | 勾选「使用 C++ 的桌面开发」（含 MSVC 与 Windows SDK）    |
| WebView2 运行时                  | Windows 11 自带；本机已装 153.0.4234.32                  |
| 磁盘                             | `target/` + 工具链约需 6–8 GB                            |

### 2.2 命令

```bash
npm install
npm run desktop:dev      # 开发：Vite 5173 + 原生窗口，热更新
npm run desktop:build    # 正式构建
npm run desktop:icons    # 从代码重新生成图标
```

产物：

```
apps/desktop/src-tauri/target/release/stream-desktop.exe
apps/desktop/src-tauri/target/release/bundle/nsis/Stream_0.1.0_x64-setup.exe
```

`beforeBuildCommand` 会先构建 `@stream/web`，`frontendDist` 指向 `apps/web/dist`。
**一个 `dist/` 同时服务两种形态**：运行时靠 `__TAURI_INTERNALS__` 是否存在来选择平台实现。

### 2.3 GNU 工具链（没有 MSVC 时）

本机没有 Visual Studio，也没有管理员权限，因此走 `x86_64-pc-windows-gnu` 目标。**这条路可行**，
但需要两样 `rust-mingw` 组件里没有的 binutils：

| 缺什么        | 谁需要它                                 | 症状                                                     |
| ------------- | ---------------------------------------- | -------------------------------------------------------- |
| `dlltool.exe` | `raw-dylib` 链接（`windows` 系列 crate） | `error calling dlltool 'dlltool.exe': program not found` |
| `windres.exe` | `tauri-winres` 编译应用清单与图标        | `panicked at tauri-winres: NotAttempted("windres")`      |

`rustup component add llvm-tools` **不够**：Rust 的 llvm-tools 不含 `llvm-dlltool`。
需要一份真正的 binutils（WinLibs / MSYS2 的 `binutils` 均可）。

`~/.cargo/config.toml`（**不进仓库**，路径是本机特有的）：

```toml
[target.x86_64-pc-windows-gnu]
linker = "C:\\path\\to\\mingw64\\bin\\gcc.exe"
```

只设 `linker`。**不要**用 `-C dlltool=...` 或 cargo 的 `dlltool` 键：
`dlltool` 不是 cargo 的配置键（会报 “expected a table”），而把它塞进 `rustflags`
会让 release 链接阶段停住不动（实测：66 分钟只用了 6 分钟 CPU）。让 `dlltool`
和 `windres` 通过 **PATH** 被按名字找到，是 rustc 与 tauri-winres 期望的方式。

另一个 GNU 特有的警告，**可以忽略但不该忽视**：

```
ld.exe: .rsrc merge failure: multiple non-default manifests
```

链接成功、产物可用，但应用清单没有合并进资源段。MSVC 工具链不会有这条。

### 2.4 本机验证到什么程度

**已真实执行（2026-12-05）：**

- `npx tauri build --no-bundle` 成功，产出 `stream-desktop.exe`（6.9 MB）；
- `cargo test` 覆盖文件原子写与**真实 Windows 凭据管理器**（见 §7）；
- `npm run desktop:smoke` **通过（退出码 0）**，跑通了整条数据链路：
  - 进程启动、窗口出现（标题 `Stream`）、`setup` 执行；
  - WebView2 加载共享前端包 → 打开数据库 → 播种 → `invoke`；
  - 磁盘上得到 `stream.sqlite`（272 KB，文件头 `SQLite format 3`）与 `vault.bin`；
  - `stream.log` 记录到 `shell started` → `cmd db_load` → `cmd keychain_set` →
    `cmd db_save 371372 chars base64`；
  - 第二次启动被单实例插件拒绝并退出（只剩 1 个进程）。

**但有一个前提必须一起说：本机需要加 `--no-sandbox` 才能跑。**

不加时：进程存活、窗口存在（标题 `Stream`、`Responding = True`），但**一个
`msedgewebview2.exe` 子进程都没有**，`setup` 从不执行。加
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--no-sandbox --disable-gpu"` 后 WebView2 起来
6 个进程、`setup` 执行、链路全通。**结论：这台机器上 Chromium 的沙箱无法初始化**，
这是环境限制，与代码无关 —— 正常用户桌面不需要这个参数，所以它**不能**成为默认值；
`smoke.mjs` 在使用该变量时会额外打印一行提示，避免一次带 `--no-sandbox` 的 PASS
被当成常规配置下的验证。

**仍未执行：**

- `npm run desktop:dev`（开发模式）。
- NSIS 安装包：打包器要从 GitHub 下载，本机网络不通。`--no-bundle` 只出裸 `.exe`。

**在没有 `--no-sandbox` 的正常桌面上应当复核的三件事**：

1. `npm run desktop:smoke` **不加任何环境变量**通过（退出码 0）；
2. `%APPDATA%\app.stream.desktop\stream.sqlite` 是合法 SQLite，
   `stream.log` 里有 `shell started` 与 `cmd db_load` / `cmd db_save`；
3. 用「凭据管理器 → Windows 凭据」看到 `stream.desktop`，删掉它之后应用报
   `foreign-profile` 而不是重新生成设备身份。

### 2.4.1 一次被推翻的诊断（留作教训）

第一次判定「前端链路未验证」时，给出的原因是「进程从非交互窗口站启动，收不到
`Ready`」。**这个结论是错的**，证据有三条：本机 `[Environment]::UserInteractive = True`、
与 `explorer.exe` 同属一个 session、窗口标题正常且 `Responding = True`。
换句话说窗口在、消息循环在跑。

真正的因果链是：

```
Chromium 沙箱初始化失败
  → WebView2 浏览器进程根本没起来（msedgewebview2.exe 数量 = 0）
  → 外壳卡在"创建 web view"这一步，事件循环从未开始
  → RunEvent::Ready 从未发生（它挂在 Event::NewEvents(StartCause::Init)，
    tauri-runtime-wry/src/lib.rs:4313）
  → setup 从未执行
```

能被区分开，靠的是 `diagnostics::boot()`：它在解析任何 Tauri 路径**之前**把一行
`run() entered` / `setup entered` 写进 `%TEMP%\stream-boot.log`。数据目录那条路径
区分不了这两种情况 —— 目录不存在既可能是「`setup` 没跑」，也可能是「`setup` 跑了但
数据目录解析失败」，而后者会被 `log()` 的 best-effort 策略静默吞掉。

`smoke.mjs` 的退出码 2 现在说的是这条真实原因，并提示去数 `msedgewebview2.exe`。

### 2.5 脚本不能用 cwd 当仓库根

`smoke.mjs` 原来把产物路径算成 `join(process.cwd(), 'apps', 'desktop', ...)`。从仓库根
手敲 `node apps/desktop/scripts/smoke.mjs` 时这是对的；但 `npm run desktop:smoke` 会转发到
`--workspace @stream/desktop`，**npm 把子进程 cwd 设成 workspace 目录**，前缀于是被拼两次：

```
C:\...\stream\apps\desktop\apps\desktop\src-tauri\target\release\stream-desktop.exe
```

现在所有路径都从 `import.meta.url` 推导（`scripts/paths.mjs`），并 honour
`CARGO_TARGET_DIR`。这条规则对任何「会被 npm 调用的脚本」都成立：npm 保证 cwd 是包目录，
所以脚本可以依赖这一点，但**不能把 cwd 当成仓库根**。

回归测试 `scripts/paths.test.mjs` 的重点不是断言某个固定字符串 —— 那个错答案只在 cwd
不同时出现，固定字符串断言照样通过。它分别在**仓库根、workspace、`packages/`** 各起一个
node 进程运行解析器，要求三者结果相同。把旧实现塞回去，这三条里只有这一条会红。

## 3. Rust 侧只有七个命令

```
data_dir()                       -> String          数据目录绝对路径
db_load()                        -> Option<String>  数据库（base64），首次启动为 null
db_save(data)                    -> ()              原子替换数据库文件
keychain_get(name)               -> Option<String>  缺失返回 null，失败抛错
keychain_set(name, secret)       -> ()
keychain_delete(name)            -> ()
save_backup(suggested_name, data) -> Option<String> 用户取消返回 null
```

**没有第八个命令**。任何业务规则出现在 Rust 里，就意味着 Web 与 Desktop 会开始分叉。

**这张表就是契约本身**，而契约两侧都没有类型检查：跨 IPC 的调用对编译器完全不可见。
`db_save` 曾经就是这样错的 —— TS 侧发 `{ bytes: number[] }`，Rust 侧声明
`data: String`（base64），两边各自都能编译。所以现在有两个测试盯着它：

- `apps/web/src/platform/ipc-contract.test.ts` 直接**读这份 Rust 源码**，解析每个命令的
  参数名，和 TS 侧发出的参数名对照，并检查 `generate_handler!` 里注册的命令集合与这里一致
  （漏注册的命令在运行时报 "command not found"，看起来像缺依赖）。
- `apps/web/src/platform/desktop.test.ts` 断言真实载荷：base64 字符串而非数字数组，
  且大于 100 KB 的数据库不会被 `String.fromCharCode(...)` 的参数上限截断。

错误一律是 `{ code, message }`，`code ∈ unavailable | denied | corrupt | foreign-profile | io`。
`message` 永远不含密钥内容。

## 4. 数据布局

```
%APPDATA%\app.stream.desktop\
  stream.sqlite        当前数据库（原子替换：先写 stream.tmp，再 rename）
  vault.bin            所有密钥的密文：[版本(1)][nonce(12)][AES-GCM 密文]
  stream.log           启动与命令日志（不含密钥，512 KB 上限后重建）

Windows 凭据管理器：
  stream.desktop / vault-key   32 字节根密钥（base64 后 44 字符）
```

`vault.bin` 能解开**只因为**凭据管理器里有那把根密钥。把数据目录整个拷到另一台机器，
得到的是数据库（本来就明文，见 `SECURITY.md` §5.4）和一份解不开的密文；
应用会报 `foreign-profile` 并说明原因，而不是静默重建设备身份。

为什么不是「每个密钥一条凭据」：凭据管理器单条上限是 2560 **UTF-16 单元**（约 1280 个 ASCII
字符），密钥环会在大约 15 次设备撤销后撞上。这个数字是真实测试撞出来的，不是读文档得出的
（ADR-0021）。

### 4.1 异常退出后怎么恢复

写入是「临时文件 → `sync_all` → `rename`」。任何一次崩溃只会留下：
旧数据库完好，或新数据库完好，或一个多余的 `.tmp`（下次写入覆盖）。

没有 WAL，所以不存在「热日志需要回滚」的状态。代价是每次持久化都要写整库，
这也是 ADR-0019 把原生驱动列为下一步的原因。`cargo test` 里有一条测试专门
模拟「临时文件写了一半就崩」，断言旧库仍可读。

## 5. 单实例

`tauri-plugin-single-instance` 在启动时抢锁；第二次启动不建窗口，而是把已有窗口
`unminimize` + `setFocus`。这不是体验优化：**两个进程写同一个 SQLite 文件**
是存储设计里唯一不能接受的状态。

## 6. CSP

```
default-src 'self'; script-src 'self' 'wasm-unsafe-eval';
style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;
connect-src 'self' ipc: http://ipc.localhost http://127.0.0.1:* http://localhost:*
```

两条理由：

1. `script-src` 没有 `unsafe-inline`、没有远端源。既然同源脚本能解开 vault
   （`SECURITY.md` §5.2），挡住脚本注入就是这一层唯一真正有效的防线。
2. `connect-src` 只放行回环地址。使用远端中继需要在这里加一行——**这是刻意的**，
   默认策略不为了兼容任意部署而放开。

`'wasm-unsafe-eval'` 是 sql.js 必需的；换成原生驱动后可以去掉。

## 7. 已知限制

| 项                                            | 影响                                                         |
| --------------------------------------------- | ------------------------------------------------------------ |
| 凭据管理器单条上限 2400 字节（系统上限 2560） | 反复撤销设备导致密钥环膨胀到极限时会明确报错，而不是静默截断 |
| 数据库整库读写                                | 库很大时每次修改都有可观 IO，见 ADR-0019                     |
| 设备名来自 User-Agent                         | 授权设备列表里显示「Windows · Edge」，不是机器名             |
| 无托盘 / 无开机自启                           | 产品未决定，故未实现                                         |
| 未签名                                        | 用户会看到 SmartScreen 提示；签名需要证书，不在本工作包内    |
