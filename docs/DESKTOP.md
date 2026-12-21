# DESKTOP.md — 桌面外壳（Tauri 2）

中文界面暂用「回流」。安装目录、应用标识、系统凭据服务名和既有数据路径沿用 Stream 的配置。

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

| 依赖                                       | 说明                                                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Rust stable（`x86_64-pc-windows-gnu`）     | 本机没有 Visual Studio，因此不走 MSVC 目标；见 §2.3 的两样 binutils                                              |
| MinGW-w64 binutils（`windres`、`dlltool`） | 不在 `rust-mingw` 里，必须能按名字在 PATH 上找到（§2.3）                                                         |
| `cargo` / `rustc`                          | 通过 [rustup.rs](https://rustup.rs) 安装；npm 脚本不继承 rustup 的 shell 配置，必要时把 `~/.cargo/bin` 加进 PATH |
| WebView2 运行时                            | Windows 11 自带；本机已装 153.0.4234.32                                                                          |
| NSIS 3.13                                  | **不需要预装**：Tauri bundler 自己下载并校验（§3.1）                                                             |
| 磁盘                                       | `target/` + 工具链约需 6–8 GB                                                                                    |

### 2.2 命令

```bash
npm install
npm run desktop:dev              # 开发：Vite 5173 + 原生窗口，热更新
npm run desktop:build            # 正式构建（含 bundle）
npm run desktop:package          # 构建 + 校验安装包（缺工具链时第 0 秒报错，见 §3.1）
npm run desktop:package:check    # 只校验现有安装包，不编译
npm run desktop:lifecycle        # 真装、真升级、真卸载、真重装（§3.9）
npm run desktop:icons --workspace @stream/desktop -- b1 # 从原稿重新生成试装图标
```

产物：

```
apps/desktop/src-tauri/target/release/stream-desktop.exe
apps/desktop/src-tauri/target/release/bundle/nsis/Stream_0.1.0_x64-setup.exe
```

`beforeBuildCommand` 会先构建 `@stream/web`，`frontendDist` 指向 `apps/web/dist`。
WP10-A1 的 B1/C1 试装图标原稿、复生成与实际包资源证据见 [WP10_A1_ICONS.md](WP10_A1_ICONS.md)。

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

还有一个 GNU 特有的失败，只在 **debug** 构建里发作：

```
ld.exe: error: export ordinal too large: 95885
```

`crate-type` 含 `cdylib`（为将来的移动端准备），debug 下不裁剪符号时，MinGW 的导出序号上限
（65535）会被撞穿；release 有 thin LTO 与 strip，没这个问题。因此桌面的 Rust 测试只跑库内单测：

```bash
cargo test --lib --manifest-path apps/desktop/src-tauri/Cargo.toml   # 20 个，真实凭据管理器
```

仓库里没有 `tests/` 集成目录，`--lib` 就是全部。将来若加集成测试，需要先给 GNU debug 构建
处理导出序号（例如只在非测试构建启用 `cdylib`）。

另一个 GNU 特有的警告，**可以忽略但不该忽视**：

```
ld.exe: .rsrc merge failure: multiple non-default manifests
```

链接成功、产物可用，但应用清单没有合并进资源段。MSVC 工具链不会有这条。

### 2.4 本机验证到什么程度

**已真实执行（2026-12-05）：**

- `npm run desktop:package` 成功，产出 `bundle/nsis/Stream_0.1.0_x64-setup.exe`
  （3,103,963 字节，SHA-256 `12767bd960d6abf75b9429591e1eda6f857d598b5f625dbfdadf14b2eab0a6ae`）；
- `npx tauri build --no-bundle` 亦可用，只产出 `stream-desktop.exe`（6.9 MB，无安装能力）；
- `cargo test` 覆盖文件原子写与**真实 Windows 凭据管理器**（见 §7）；
- 以用户方式启动（`sandbox-probe.mjs default --launch explorer`）**跑通整条数据链路**：
  - 进程启动、窗口出现（标题 `Stream`）、`setup` 执行；
  - WebView2 加载共享前端包 → 打开数据库 → 播种 → `invoke`；
  - 磁盘上得到 `stream.sqlite`（272 KB，文件头 `SQLite format 3`）与 `vault.bin`；
  - `stream.log` 记录到 `shell started` → `cmd db_load` → `cmd keychain_set` →
    `cmd db_save 371372 chars base64`；
  - 第二次启动被单实例插件拒绝并退出（只剩 1 个进程）。
- 同一份产物在**本仓库的自动化上下文**里直接启动时，`npm run desktop:smoke` 以退出码 **2** 结束
  （环境起不了 WebView2，不是产品缺陷），加了 `--no-sandbox` 才是退出码 0 —— 那是降级配置。

**先说清楚一个容易误读的前提：`--no-sandbox` 只对「本仓库的自动化执行上下文」必要。**
同一台机器、同一个 exe，由 Explorer 启动（等同用户双击）时**不需要任何浏览器参数**即可
跑通同一条链路（§2.6 有对照表）。所以这不是产品缺陷，也不能把这个参数写进产品配置。

**仍未执行：**

- `npm run desktop:dev`（开发模式）。
- x86 / arm64 安装包（只做了 x64）。
- 签名后的安装包（没有证书，见 §3.7）。

**在正常桌面上应当复核的三件事**：

1. `npm run desktop:smoke` **不加任何环境变量**通过（退出码 0）；
2. `%APPDATA%\app.stream.desktop\stream.sqlite` 是合法 SQLite，
   `stream.log` 里有 `shell started` 与 `cmd db_load` / `cmd db_save`；
3. 用「凭据管理器 → Windows 凭据」看到 `vault-key.stream.desktop`（条目名是
   `{名字}.{服务}`，见 §5），删掉它之后应用报 `foreign-profile` 而不是重新生成设备身份。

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

### 2.8 安装版的交互验收（WP6-C1.1，2026-12-09）

WP6-C1 只跑过浏览器，桌面端停在「能构建、能装、能启动」。C1.1 要求在**已安装的那份产物**里
点一遍。这一节记录方法，因为下一次还会用到，而且这次遇到的问题不是「环境不允许」。

**四层结论，分开记，不要合成一句「桌面端验证通过」：**

| 层   | 结论 | 证据                                                                                                                   |
| ---- | ---- | ---------------------------------------------------------------------------------------------------------------------- |
| 构建 | 通过 | `tauri build` 退出码 0，24 分 25 秒；`stream-desktop.exe` 16,524,288 字节；NSIS `Stream_0.1.0_x64-setup.exe` 10.40 MiB |
| 安装 | 通过 | 静默安装退出码 0；`%LOCALAPPDATA%\Stream\stream-desktop.exe` 被替换为 16,524,288 字节；ARP 显示 0.1.0、per-user 路径   |
| 启动 | 通过 | 进程存活、窗口标题 `Stream`、`Responding=True`、6 个 `msedgewebview2.exe`；日志 `shell started` → `cmd db_load`        |
| 交互 | 通过 | 15 步真实点击（见下表），截图 `docs/screenshots/desktop-*.png`                                                         |

**怎么点进去的**（两次踩坑）：

1. 屏幕截图（`ImageGrab` / `CopyFromScreen`）拿到的是一张纯 `#f0f0f0` 的空桌面。窗口确实在，
   但它不在这个窗口站的可见桌面上，所以截图这条路不通。
2. `PrintWindow(hwnd, hdc, PW_RENDERFULLCONTENT)` 能拿到完整像素——它让应用自己重绘，
   不需要窗口可见。**这是唯一能拿到 WebView2 内容的方法**。
3. 直接 `Start-Process` 启动的实例，窗口出现但**没有** `msedgewebview2.exe` 子进程，内容是白的
   （§2.6 的沙箱继承，不是新问题）。所以必须先经 Explorer 启动，再用
   `PostMessage` 把 `WM_LBUTTONDOWN` / `WM_CHAR` 投给 `Chrome_RenderWidgetHostHWND`。
   坐标是相对这个子窗口的客户区，不是相对屏幕。

**15 步验收（全部在安装版里真实点击，非模拟）：**

| #   | 动作                             | 结果                                                                                 |
| --- | -------------------------------- | ------------------------------------------------------------------------------------ |
| 1   | 启动 → 首页                      | 统计卡（3 空间 / 1 笔记 / 3 阅读条目 / 141 本地操作）与最近笔记正确                  |
| 2   | 点 rail「笔记」                  | 欢迎笔记以块编辑器渲染（标题、列表、链接），旧数据无需迁移                           |
| 3   | 点「+」新建                      | 出现「未命名笔记」+ 占位符「开始写…输入 / 插入内容块」                               |
| 4   | 点正文并输入中文                 | 输入落到编辑器，拖拽手柄出现，字数从 0 → 2                                           |
| 5   | 回车 + 输入 `/`                  | 斜杠菜单弹出：基础（正文/标题 1-3）、块（无序/有序/任务列表…），可滚动               |
| 6   | 选「任务列表」并输入两项         | 两个带复选框的任务项，回车延续列表                                                   |
| 7   | 输入 `$E = mc^2$`                | 渲染成排版公式（KaTeX chunk 在 WebView2 里正常加载）                                 |
| 8   | 点工具栏白板按钮                 | 笔记里插入白板卡片（`打开白板` 占位），字数 7 → 11                                   |
| 9   | 点「打开白板」                   | 进入 `#/canvas/<nodeId>`，Excalidraw 完整加载（工具栏、素材库、缩放、帮助）          |
| 10  | 选矩形工具并拖拽                 | 画出 240×180 圆角矩形，右上角显示「已保存」                                          |
| 11  | 点「返回笔记」                   | 卡片显示 SVG 预览（不是占位），预览 1,086 字节                                       |
| 12  | 点「阅读模式」                   | 工具栏消失、拖拽手柄消失，出现「返回编辑」；公式与白板照常渲染                       |
| 13  | 点 rail 底部 `EN`                | 界面转英文（Notes / Home / World / Library / Connectors / Sync），**用户内容不翻译** |
| 14  | 关闭 → 重新启动 → 打开同一条笔记 | 任务列表、公式、白板预览、英文界面全部还在；白板重开后矩形仍可编辑                   |
| 15  | 再启动一份                       | 单实例生效：第二份立即退出（退出码 0），进程数保持 1                                 |

补充两项：窗口拉到最小 `900×600`（`minWidth`/`minHeight`）时工具栏仍是一行、12 个控件全在视口内
（`docs/screenshots/desktop-narrow.png`）；「同步」页在未配置中继时如实显示「仅本机 / 连不上」，
没有假装在同步。

**写盘核对**（不是看界面猜的）：安装版的 `%APPDATA%\app.stream.desktop\stream.sqlite`
在验收后 319,488 字节、`user_version = 3`，`notes.text` 是纯 Markdown——

```
桌面端验收 OK

- [ ] 第一项检查
- [ ] 第二项检查

$E = mc^2$

![白板](stream://canvas/01a2591c-bcca-71bd-95f1-be4e81f81737)
```

`canvases` 表一行：`revision = 3`、`document` 1,831 字节，envelope 是
`{format: excalidraw, version: 2, elements: [1 个 rectangle 240×180], appState, files, preview}`，
`preview` 是 1,086 字节的 SVG。`ops` 表 200 条（验收前 141 条）。**这说明块编辑器、公式、白板
三条路径都真的落到了 SQLite，而不是只改了内存。**

**仍然做不到的**：键盘以外的精细手势（滚轮缩放、右键菜单）、原生文件对话框（导入/导出）、
系统深色主题切换（当前机器是浅色）。这些在浏览器 E2E 里覆盖了逻辑，在桌面端没有逐项点过，
如实列在这里。

**验收用的构建与当前代码的差异**：安装包打于 11:16，之后有两轮改动——先是深色主题的
`--ink-faint`，再是 WP6-C2a 的文字 token 收敛（`--ink-muted` / `--ink-faint` 定值 +
新增 `--ink-ghost` + 5 处装饰选择器改用 ghost）。这些改动只影响颜色，不影响上面 15 步验证过的
任何交互路径；但**安装版里的对比度不是最终值**，重装后应重新截一次图。桌面端的功能结论仍然成立，
配色结论以 `DESIGN_SYSTEM.md` §7.1 为准。

## 3. 安装包与生命周期（Windows）

这一节只讲**可安装的那份东西**：谁打的包、装到哪、怎么升级、卸载删什么、重装还能不能用。
可执行文件本身的行为（窗口、IPC、原子写）在第 4 节之后。

### 3.1 工具链从哪来，怎么验的

用官方 bundler，不自己拼 NSIS 脚本：

| 组件                    | 版本   | 来源                                                   | 校验                                                     |
| ----------------------- | ------ | ------------------------------------------------------ | -------------------------------------------------------- |
| Tauri CLI               | 2.13.0 | 仓库 devDependency（`@tauri-apps/cli`）                | lockfile                                                 |
| `tauri-bundler`         | 2.11.0 | 由 CLI 内置；源码从 crates 镜像取来读常量              | crate 校验和                                             |
| NSIS                    | 3.13   | SourceForge 官方项目 `nsis-3.13.zip`（2,363,925 字节） | SHA-1 `DB14F8AF…9B8E` **等于 bundler 源码里固定的值**    |
| `makensis` / `NSIS.exe` | 3.13   | 同上 zip 内                                            | `NSIS.exe` SHA-1 `6D45D4E8…ECF2`（bundler 每次启动都验） |
| `nsis_tauri_utils.dll`  | 0.6.1  | Tauri 官方 release 资产                                | zip SHA-256 `83AEDE92…DB96`；三个目标 DLL 各自 SHA-256   |

为什么是这几个数字：`tauri-bundler` 源码把它们写死（`NSIS_SHA1`、`NSIS_EXE_SHA1`、
`NSIS_PLUGINS[].sha256`），构建时逐个校验，不匹配就中止。本机验证的是**拿到的文件与这些
常量逐字节一致**，所以镜像/代理只影响传输，不影响可信度。

本机的两条弯路，值得记下来：

1. GitHub 直连被出网代理 502 阻断。NSIS 改从 SourceForge 官方下载，SHA-1 与固定值一致；
   Tauri 自己后来也重新下载了一份到 `%LOCALAPPDATA%\tauri\NSIS-3.13`，哈希相同。
2. 插件包经代理取回后被 Windows Defender 判为“病毒或潜在垃圾软件”，**拒绝读取**。没有
   添加任何排除项，改为不落盘做流式 SHA-256 校验：与官方固定值一致后，才在内存里解包，
   逐个 DLL 再校验、再写盘。来源不明的二进制一个都没有执行。

缓存位置（Tauri 自己用的就是这两个）：

```
%LOCALAPPDATA%\tauri\NSIS-3.13\
%LOCALAPPDATA%\tauri\NSIS-plugins\nsis_tauri_utils-0.6.1\Plugins\{x86-unicode,x86-ansi,amd64-unicode}\
```

插件不是可选项：官方安装脚本调用 `nsis_tauri_utils::RunAsUser`（从安装器启动应用）、
`SemverCompare`（判断升级还是重装）、`StrReplace`（本地化文案）。少了它 `makensis` 直接失败。

许可证：NSIS 主体为 zlib/libpng，LZMA 模块为 CPL 1.0（`COPYING` 随包分发）；插件为
Apache-2.0 / MIT 双许可。两者都不要求开源本仓库代码，只要求保留声明，见 `OPEN_SOURCE.md`。

### 3.2 安装模式：per-user，不要管理员

```json
"nsis": { "installMode": "currentUser" }
```

它编译成 `RequestExecutionLevel user`，因此：

- 装到 `%LOCALAPPDATA%\Stream`，不写 `Program Files`；
- 卸载信息写 `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Stream`，不写 HKLM；
- **不弹 UAC**。实测安装进程与验证进程都不是管理员，`/S` 退出码 0，产物齐全。

没有选 `perMachine`（要管理员）也没有选 `both`（多一个模式页，默认值取决于安装器怎么被启动，
同一个包在不同人手里行为不同）。`bundle-config.mjs` 把 `currentUser` 设为硬性检查，改了就构建失败。

### 3.3 安装包里有什么

- NSIS x64、LZMA 压缩，约 **2.96 MiB**；里面是 Release 前端 `dist/` 与 6.9 MB 的
  `stream-desktop.exe`（`strip` + thin LTO，见 `release` profile 注释）。
- **不捆绑 WebView2 运行时**：`downloadBootstrapper` + `silent`。目标机已有运行时（Windows 11、
  已更新的 Windows 10）时这一步什么都不做；确实没有时才去 Microsoft 下载。
  为什么不是 `embedBootstrapper`/`offlineInstaller`：两者都要在**构建期**从 Microsoft 取文件，
  本机出网代理对 `go.microsoft.com` 返回 502，取不到就无法打包；而把 130 MB 运行时塞进安装包
  对这个阶段没有必要。代价写在这里，不藏着：**离线且没有运行时的机器装不上**。
- 安装后目录里只有三个文件：`stream-desktop.exe`（7,185,408 字节）、
  `WebView2Loader.dll`（160,880 字节，Tauri 随包分发的运行时装载体）、`uninstall.exe`（69,854 字节）。
  **没有**捆绑 WebView2 运行时、没有额外 VC++ 运行库、没有后台服务。
- 不含任何 `--no-sandbox`、`--disable-gpu` 之类的调试参数。`no-sandbox-guard.test.mjs` 扫配置与
  Rust 源码，`bundle-config.mjs` 再扫一遍整份配置；两条都失败才算失败。

### 3.4 覆盖升级

同 `identifier`、同 `installMode`，装新版本就是覆盖升级：

- 安装器读 `DisplayVersion` 用 `SemverCompare` 判断方向；
- `allowDowngrades` 设为 **false**——默认值是 true，而数据库迁移是单向的
  （`migrate()` 跳过所有 `version <= user_version` 的迁移），旧版本打开新库会静默按不认识的
  schema 运行。所以低版本安装器直接拒绝，而不是“装上了但可能读坏数据”。
- 升级不动数据：实测 0.1.0 → 0.1.1 后
  - `stream.sqlite` 是**同一个文件**（创建时间不变）、大小不变；
  - `vault.bin` 密文不变；
  - 笔记条数不变，`PRAGMA user_version` 保持 2；
  - `%LOCALAPPDATA%\Stream\stream-desktop.exe` 的版本资源变成 0.1.1，ARP 的 `DisplayVersion` 同步。

第二个版本怎么来的：`npm run desktop:package -- --version 0.1.1`，用 `--config` 临时覆盖版本号，
**不修改仓库里的版本**。仓库始终描述它真正要发布的那个版本。

### 3.5 卸载

卸载器做三件事，然后停手：

1. 删 `%LOCALAPPDATA%\Stream`（exe、DLL、卸载器自身）；
2. 删开始菜单与桌面快捷方式（先核对 `.lnk` 指向本应用，不是无差别删同名文件）；
3. 删 `HKCU\…\Uninstall\Stream`。

它**不**删：

- `%APPDATA%\app.stream.desktop`（数据库、`vault.bin`、日志）；
- 凭据管理器里的 `vault-key.stream.desktop`（根密钥）。

只有显式传 `/DELETEAPPDATA`（或交互模式下勾选“删除应用数据”）才会连数据一起删。
本仓库的生命周期测试**从不传这个参数**，所以“数据存活”是安装器的默认行为，不是为测试安排的。

推论要写清楚：**卸载应用 ≠ 删除账户，也 ≠ 销毁密钥**。想彻底清除见 §3.6。

### 3.6 重装与“彻底重置”

重新安装同一个包，会直接复用原来的数据目录与根密钥：

- 数据库还是那一个文件（创建时间不变），笔记条数不变；
- `vault.bin` 密文逐字节不变；
- 凭据条目集合不变（不会多一份、也不会换一把钥匙）。

也就是说不会出现“重装后变成一台新设备 / 多出一个账户”。这一条是实测的，不是推断：
`desktop:lifecycle` 的 D 段就是干这个。

如果用户**只删了数据目录、留着凭据**：下次启动是全新库 + 已有根密钥，属于废数据，可接受。
如果**只删了凭据、留着 `vault.bin`**：应用报 `foreign-profile` 并说明原因，不会静默新建身份
（`SECURITY.md` §5.3）。

要彻底重置（例如把机器交还给别人）：

```powershell
# 1. 退出应用
Get-Process stream-desktop -ErrorAction SilentlyContinue | Stop-Process -Force
# 2. 删数据与 WebView2 配置
Remove-Item -Recurse "$env:APPDATA\app.stream.desktop", "$env:LOCALAPPDATA\app.stream.desktop"
# 3. 删根密钥（名字就是凭据管理器里显示的那个）
cmdkey /delete:vault-key.stream.desktop
```

顺序不能反：先删数据再删密钥，中间失败最多留下解不开的密文；反过来则会留下一个“有钥匙没锁”的空身份。

### 3.7 未签名意味着什么

`Get-AuthenticodeSignature` 对安装包和 exe 的结果都是 `NotSigned`。因此：

- SmartScreen 会显示“Windows 已保护你的电脑 / 未知发布者”，首次运行需要“更多信息 → 仍要运行”；
- 安装包哈希不能证明发布者身份，只能证明“你拿到的和我构建的是同一份”；
- 企业环境可能直接按策略拦截未签名安装器。

签名需要代码签名证书（EV 或 OV），本阶段**不购买、不假设已有**。方案与前置条件在
`ROADMAP.md`；在那之前，发布说明里必须带上安装包的 SHA-256，让用户能自行比对。

### 3.8 构建可复现到什么程度

- 同一源码 + 同一工具链，产物大小稳定（exe 6.9 MB、安装包 2.96 MiB）；
- **未验证字节级可复现**：NSIS 会把构建时间写进安装包，压缩器输出也不保证与输入一一对应。
  所以本仓库只承诺“同一提交、同一工具链，功能一致”，不承诺哈希一致。要真做可复现构建，
  需要固定 `SOURCE_DATE_EPOCH` 并验证 NSIS 的时间戳行为，不在本阶段。
- 构建依赖是显式的：`package.mjs` 先找 binutils 与 cargo，找不到就在第 0 秒退出（退出码 2），
  而不是编译八分钟后在 `tauri-winres` 里 panic。

### 3.9 怎么验证的（真实 vs 模拟）

`npm run desktop:lifecycle` 会在这台机器上真的装、真的升、真的卸、真的重装，逐项断言。
它启动应用的方式是 `explorer.exe <安装后的 exe>`——等同于双击，因为从本仓库的自动化上下文
直接启动会被 Job/注入层挡住（§2.6），那验的是环境而不是安装包。

真实执行到的：安装器退出码、安装目录、快捷方式、ARP 项与版本、exe 版本资源、进程启动、
`setup` 到达、SQLite 落盘与 `db_load`、6 个 `msedgewebview2.exe` 子进程且命令行**不含**
`--no-sandbox`、凭据管理器条目、升级后的数据不变、卸载后的文件/数据/密钥三方状态、重装后的复用。

没覆盖的（脚本自己在结尾也会打印）：安装后应用内的真实同步握手（本环境没有中继账户，
WebView2 也不提供自动化通道）、任何视觉行为、签名后的行为。

## 4. Rust 侧只有七个命令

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

## 5. 数据布局

三处，互不重叠，卸载只动第一处：

```
程序（安装器创建，卸载时删除）
%LOCALAPPDATA%\Stream\
  stream-desktop.exe
  WebView2Loader.dll
  uninstall.exe
%APPDATA%\Microsoft\Windows\Start Menu\Programs\Stream.lnk
%USERPROFILE%\Desktop\Stream.lnk
HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Stream

用户数据（应用创建，卸载时保留）
%APPDATA%\app.stream.desktop\
  stream.sqlite        当前数据库（原子替换：先写 stream.tmp，再 rename）
  vault.bin            所有密钥的密文：[版本(1)][nonce(12)][AES-GCM 密文]
  stream.log           启动与命令日志（不含密钥，512 KB 上限后重建）

渲染进程配置（WebView2 自己管理，卸载时保留）
%LOCALAPPDATA%\app.stream.desktop\

Windows 凭据管理器：
  vault-key.stream.desktop   32 字节根密钥（base64 后 44 字符）
```

凭据条目名是 `{name}.{service}`：`keyring` 在 Windows 上就是这样拼的，服务名固定为
`stream.desktop`（`storage.rs` 的 `SERVICE`），根密钥的名字是 `vault-key`。
自动化测试留下的 `stream.desktop.test.*` 条目是 `cargo test` 的残留，不属于产品。

`vault.bin` 能解开**只因为**凭据管理器里有那把根密钥。把数据目录整个拷到另一台机器，
得到的是数据库（本来就明文，见 `SECURITY.md` §5.4）和一份解不开的密文；
应用会报 `foreign-profile` 并说明原因，而不是静默重建设备身份。

为什么不是「每个密钥一条凭据」：凭据管理器单条上限是 2560 **UTF-16 单元**（约 1280 个 ASCII
字符），密钥环会在大约 15 次设备撤销后撞上。这个数字是真实测试撞出来的，不是读文档得出的
（ADR-0021）。

### 5.1 异常退出后怎么恢复

写入是「临时文件 → `sync_all` → `rename`」。任何一次崩溃只会留下：
旧数据库完好，或新数据库完好，或一个多余的 `.tmp`（下次写入覆盖）。

没有 WAL，所以不存在「热日志需要回滚」的状态。代价是每次持久化都要写整库，
这也是 ADR-0019 把原生驱动列为下一步的原因。`cargo test` 里有一条测试专门
模拟「临时文件写了一半就崩」，断言旧库仍可读。

WP9-A 共享的 TypeScript 恢复围栏会等待此前已发出的写入，并在替换数据库前保存恢复保护副本。真实 Windows 安装版的含附件备份、另存为、重启恢复及同步仍需隔离测试用户验收。本次普通用户环境未具备已确认的独立测试身份，系统钥匙串服务名 `stream.desktop` 与本机应用数据目录的隔离要求见 [WP9-A 验收](WP9_A_RELIABILITY.md)。

## 6. 单实例

`tauri-plugin-single-instance` 在启动时抢锁；第二次启动不建窗口，而是把已有窗口
`unminimize` + `setFocus`。这不是体验优化：**两个进程写同一个 SQLite 文件**
是存储设计里唯一不能接受的状态。

## 7. CSP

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

## 8. 已知限制

| 项                                            | 影响                                                                  |
| --------------------------------------------- | --------------------------------------------------------------------- |
| 凭据管理器单条上限 2400 字节（系统上限 2560） | 反复撤销设备导致密钥环膨胀到极限时会明确报错，而不是静默截断          |
| 数据库整库读写                                | 库很大时每次修改都有可观 IO，见 ADR-0019                              |
| 设备名来自 User-Agent                         | 授权设备列表里显示「Windows · Edge」，不是机器名                      |
| 无托盘 / 无开机自启                           | 产品未决定，故未实现                                                  |
| 未签名                                        | SmartScreen 提示「未知发布者」；签名需要证书，不在本工作包内（§3.7）  |
| 没有 WebView2 且离线                          | 安装器会尝试下载运行时而失败，安装中止（§3.3）                        |
| 只有 x64                                      | 未构建 x86/arm64；`installer_target` 默认 x86-unicode，可装 64 位应用 |
| 安装包不保证逐字节可复现                      | 详见 §3.8                                                             |
| 安装后应用内的同步握手未被安装包测试覆盖      | WebView2 无自动化通道，见 §3.9 与 `TESTING.md` §2                     |

### World 抓取诊断（WP12-B）

桌面抓取使用 reqwest system-proxy feature，用户已有的 Windows 系统代理可参与公开源请求。请求维持 TLS 验证、重定向和字节限制。独立无数据库诊断命令：从仓库根目录执行 `cargo run --release --manifest-path apps/desktop/src-tauri/Cargo.toml --example feed_probe -- https://feeds.bbci.co.uk/news/rss.xml`。只打印 HTTP 状态、类型、Base64 长度和用时。

### 0.1.3 本机覆盖升级（2026-12-21）

使用 `npm run desktop:package:version -- --version 0.1.3` 构建原生 x64 NSIS 安装器，原路径覆盖安装结果、校验和原数据启动证据见 [本轮升级工作报告](UPGRADE_REPORT_2026-12-21.md)。安装前后数据库、附件、凭据文件及诊断日志四份文件 SHA-256 一致。真实 WebView2 显示新版首页与 World 新入口；实际用户库未添加测试订阅。原生抓取结果及 B 站 HTTP 403 限制见 [WP12-B](WP12_B_WORLD_RELIABILITY.md)。

同日使用相同流程构建并覆盖安装 0.1.4，安装前后四个资料文件散列再次一致；原桌面快捷方式正常启动新版 Notes 和 Library，测试证据及备份位置详见 [本轮工作报告](UPGRADE_REPORT_2026-12-21.md)。
