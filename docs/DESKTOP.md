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

**先说清楚一个容易误读的前提：`--no-sandbox` 只对「本仓库的自动化执行上下文」必要。**
同一台机器、同一个 exe，由 Explorer 启动（等同用户双击）时**不需要任何浏览器参数**即可
跑通同一条链路（§2.6 有对照表）。所以这不是产品缺陷，也不能把这个参数写进产品配置。

**仍未执行：**

- `npm run desktop:dev`（开发模式）。
- NSIS 安装包：打包器要从 GitHub 下载，本机网络不通。`--no-bundle` 只出裸 `.exe`。

**在正常桌面上应当复核的三件事**：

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

真正的因果链（2026-12-05 重新实测后修正）：

```
Chromium 子进程被拒绝（ERROR_ACCESS_DENIED = 5）
  → GPU 进程连续失败 9 次，浏览器进程自行退出
    FATAL:gpu_data_manager_impl_private.cc:436] GPU process isn't usable. Goodbye.
  → 外壳卡在"创建 web view"这一步，事件循环从未开始
  → RunEvent::Ready 从未发生（它挂在 Event::NewEvents(StartCause::Init)，
    tauri-runtime-wry/src/lib.rs:4313）
  → setup 从未执行
```

注：先前写的「`msedgewebview2.exe` 数量 = 0」只是某一刻的采样。按 500 ms 采样看到的是
**它起来了（4 个进程，8 ms 时出现）然后全部退出**，这比「起不来」更准确，也是后来能用
Chromium 自身日志定位的原因。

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

### 2.6 WebView2 为什么在自动化上下文里起不来（对照实验）

`npm run desktop:probe -- <label> --args "<参数>"` 每次都会把应用数据目录与 WebView2 配置
目录移开（不删除，放到 `.sandbox-probe/_previous/`），然后启动一次并记录全过程。
四组对照（2026-12-05，本机，同一个 exe）：

| 组  | `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` | WebView2 峰值                  | `setup` | SQLite               | 判定     |
| --- | --------------------------------------- | ------------------------------ | ------- | -------------------- | -------- |
| A   | _(不设置)_                              | 4（8 ms 就出现，随后全部退出） | 否      | 否                   | FAIL     |
| B   | `--disable-gpu`                         | 3                              | 否      | 否                   | FAIL     |
| C   | `--no-sandbox`                          | 6                              | **是**  | **是**，278 528 字节 | **PASS** |
| D   | `--no-sandbox --disable-gpu`            | 6                              | 是      | 是                   | PASS     |
| E   | `--disable-gpu-sandbox`                 | 5                              | 否      | 否                   | FAIL     |

结论：**`--no-sandbox` 是唯一的必要条件，也是充分条件；`--disable-gpu` 与结果无关。**
之前把两个参数一起加，是没有分离变量的结果 —— 它掩盖了「哪些必要」这个问题。

**同一台机器、同一个 exe，换成用户方式启动就不需要参数：**

| 启动方式                                       | 注入的 `tsbx.dll` | 在 Job Object 内          | WebView2                  | `setup` | SQLite |
| ---------------------------------------------- | ----------------- | ------------------------- | ------------------------- | ------- | ------ |
| 本仓库的自动化上下文（bash / PowerShell 工具） | **有**            | 是（`KILL_ON_JOB_CLOSE`） | 起后即退（`exit_code=5`） | 否      | 否     |
| Explorer 启动（等同双击）                      | 无                | 否                        | 6 个进程正常              | **是**  | **是** |

`node apps/desktop/scripts/sandbox-probe.mjs default --launch explorer` 复现后者，结果为
`verdict: PASS`。

**崩溃现场**（由 `--enable-logging --v=1 --log-file=…` 取得，原始日志见
`.sandbox-probe/F/chrome.log`）：

```
[Browser Side: New Process Found] pid: 19384, type: kUtilityProcess
[Child Process Crashed]
ERROR:content\browser\gpu\gpu_process_host.cc:1114] GPU process exited unexpectedly: exit_code=5
WARNING:content\browser\gpu\gpu_process_host.cc:1576] The GPU process has crashed 9 time(s)
FATAL:content\browser\gpu\gpu_data_manager_impl_private.cc:436] GPU process isn't usable. Goodbye.
```

`exit_code=5` 是 Win32 的 `ERROR_ACCESS_DENIED`。子进程**确实被创建了**（有 pid），随后在
自身初始化阶段被拒绝并退出；Chromium 修不好 GPU 进程时会主动结束浏览器进程，于是窗口还在、
`setup` 永远等不到。

`--disable-gpu-sandbox` 单独使用时 GPU 不再死，但 network service 与 utility 进程继续崩
（`Network service crashed or was terminated, restarting service.`），说明**失败点在「创建
任何沙箱化子进程」**，与 GPU 无关。

**这是环境限制，不是产品问题**，由三点确认：同一二进制在 Explorer 下无需参数即可通过；
Playwright 自带的 Chromium 在同一上下文里 `chromiumSandbox: true` 也崩溃（`Target crashed`），
`false` 正常 —— 换一个完全不同的 Chromium 宿主同样复现。

**仍未被证明的一环**：上下文里到底是 Job 成员身份还是被注入的 `tsbx.dll`
（`WorkBuddy\...\sandbox\5.12.11\tsbx.dll`）导致拒绝，没有分离成功 —— 带
`CREATE_BREAKAWAY_FROM_JOB` 启动后实测子进程**仍在 Job 内**（`IsProcessInJob=True`），
所以没法用「脱离 Job」做隔离实验。两者都属开发环境，不影响发布判断，但也**不算查清**。

### 2.7 关于 `--no-sandbox` 的硬规则

它**不是**产品配置的一部分，也不作为发布方案（ADR-0022）：

- `tauri.conf.json` 没有 `additionalBrowserArgs`，Rust 侧不拼这类字符串；
- 只有诊断脚本 `sandbox-probe.mjs` 会设置它，且运行时会打印「这一轮不是常规配置」；
- `no-sandbox-guard.test.mjs` 扫描配置、Rust 源码与脚本，固化参数即失败；
- `smoke.mjs` 的退出码语义：**1 = 产品有问题，2 = 当前上下文跑不了 WebView2，
  3 = 磁盘上已有数据库且本次没写（什么都没验证到，不是产品失败也不是环境失败）**。

**一个差点被自己的脚本骗过的例子**：修完 `--no-sandbox` 后，`npm run desktop:smoke` 在
**不加任何参数**的自动化上下文里报了 PASS —— 因为上一轮实验留下的 `stream.sqlite` 还在，
而旧脚本只检查「磁盘上存在合法 SQLite」。那是一次假绿：它声称写盘路径在沙箱开启时能工作，
而那条路径当时一次都没执行过。现在脚本要求文件的修改时间晚于本次启动，否则以退出码 3 拒绝
给出结论。

确实需要在受限上下文里做完整验证时，正确姿势是**显式**设置变量并在结论里标注降级，
或改用 `--launch explorer` 在真实桌面启动 —— 而不是把它写进默认值。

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
