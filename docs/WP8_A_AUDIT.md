# WP8-A 工程基线与全仓审计

2026-12-19 · 审计完成 · 基线门禁未通过

本报告对应 [WP8-A](WP8_WORK_PACKAGES.md)。审计对象为主线 `5f2641f` 加当时的本地候选改动，以及 WP7 设计工作树 `b6043bf`。以下统计、测试结果和构建大小均属于这一快照。检查使用已有安装的依赖，尚未证明干净检出的可重复性。只新增本报告，原有业务代码、配置、锁文件、设计资料和用户数据均未修改。运行标准命令生成的忽略产物不计入源码变更。

## 1. 结论与优先顺序

- **必须先处理 B、F、C。** 主线设置迁移涉及未跟踪的源码和测试。全量门禁与独立同步专项均在三个真实服务子进程套件失败，浏览器无法启动测试中继。CI 目前配置 `main`，本地及已知远端分支为 `master`，需确认实际托管分支。文档入口存在明确的历史状态混用。
- **E 需要核对依赖声明和发布安全资格。** 确认两处内部包实际引用与依赖声明不一致。生产审计请求失败，无法取得当前漏洞结论。Web 独立构建成功。
- D、G 限定为有行为证据的单批改动。H 先建立可重复测量，再决定性能改造。审计未发现已复现的生产数据丢失、密钥泄漏或跨账户读取，未触发插队规则。未通过的安全审计及未运行的跨设备场景仍是风险。

## 2. A1 工作树与环境

| 项目             | 主线                                                               | WP7 设计工作树                                                     |
| ---------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| 目录             | `stream`                                                           | `stream-wp7`                                                       |
| 分支             | `master`                                                           | `design/wp7-stream-design-language`                                |
| HEAD             | `5f2641fc8d6d51aea6fa0e86067f6b69e130db19`                         | `b6043bf9920a1557e88d3e9fa97a86fa04a61c49`                         |
| 已知远端跟踪引用 | `origin/master` = `e6decf7`，领先 25                               | 未显示 upstream                                                    |
| 工作区           | 18 个已跟踪文件修改，512 行增加、101 行删除（另有二进制截图）      | 已跟踪文件无改动                                                   |
| 暂存区           | 空                                                                 | 空                                                                 |
| 未跟踪           | 22 个文件（见下）                                                  | 12 个文件，均在 `tmp/`                                             |
| 锁文件 SHA-256   | `8e3085831464e3b502646cb21b88d95dce441ff20e5c578b9576cb4ed279de62` | `33000b8ae3709412275552db4c4b7b541ca2237223d0776e538d7a0ea3b1c1b9` |

共同祖先为 `1b97510db0182066c655ea7647686bc7ba580240`，两侧分别有 12 / 15 个独有提交。未执行 fetch、push、checkout 或合并。本地远端跟踪引用无法证明服务器当前状态。

环境为 Windows NT 10.0.19045（Windows 10）、Node 24.21.0、npm 11.19.0，Codex 受限会话，主线已有 `node_modules`。读取 WP7 的 Git 状态时普通命令触发 dubious ownership，改用单次 `git -c safe.directory=C:/Users/dada/Desktop/stream-wp7 -C ../stream-wp7 ...` 成功，无全局 Git 配置改动。WP7 未发现本地 node_modules，验证命令只在主线运行。

### 2.1 候选改动归属

| 类别               | 已跟踪修改                                                                                                              | 未跟踪文件                                                                                                         | B 的核对重点                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| 设置迁移与同步界面 | `App.tsx`、`Rail.tsx`、`icons.tsx`、`rail.css`、`resources.ts`、`router.ts`、`styles.css`、`Sync.tsx`、`SyncBackup.tsx` | `apps/web/src/views/Settings.tsx`                                                                                  | 将新入口和全部调用方作为一组验证，S-13 仍待裁定 |
| 浏览器回归         | `tests/browser/{backup,notes,sync}.spec.ts`                                                                             | `tests/browser/settings.spec.ts`                                                                                   | 确保设置入口和截图输出路径对应                  |
| 跨设备恢复测试     | `tests/clock-floor.test.ts`、`tests/support/test-server.ts`                                                             | 无                                                                                                                 | 恢复模拟与辅助函数同组检查                      |
| 状态及测试证据     | `docs/{PROJECT_STATUS,ROADMAP,TESTING}.md`、`docs/screenshots/sync-backup.png`                                          | `docs/screenshots/settings-sync.png`                                                                               | 对应验证版本及重复记录                          |
| 计划及设计资料     | 无                                                                                                                      | `HANDOFF_FOR_NEW_AGENT.md`、`docs/NEXT_WORK_PACKAGES.md`、`docs/WP8_WORK_PACKAGES.md`、`design/`（15 份 Markdown） | 确认主线设计资料与 WP7 分支提案的权威关系       |
| 本机文件           | 无                                                                                                                      | `Stream.lnk`                                                                                                       | 本机快捷方式保留在原处，检查忽略规则            |

WP7 的 `tmp/` 包含 3 个 Python 脚本、3 个 `.pyc`、6 个 PNG，需按设计产物来源审阅。未读取快捷方式目标、临时数据库内容、操作系统凭据及用户密钥。

复核命令（均在主线目录运行，WP7 用上述 `-c safe.directory` 和 `-C` 参数）：

```powershell
git worktree list --porcelain
git status --short --branch
git branch -avv
git diff --stat
git diff --cached --stat
git diff --check
git ls-files --others --exclude-standard
git merge-base master design/wp7-stream-design-language
git rev-list --left-right --count master...design/wp7-stream-design-language
node -v
npm -v
[Environment]::OSVersion.VersionString
Get-FileHash package-lock.json -Algorithm SHA256
```

## 3. A2 文件、模块、入口及重复实现

### 3.1 文件盘点

以 `git ls-files`、`git ls-files --others --exclude-standard` 枚举文件，读取工作树中的实际文件字节（主线已跟踪列含 18 个本地修改）。每个文件归入一个类别。文本行数仅计 TS、TSX、RS、CSS、JS、MJS、MD、HTML、JSON、TOML、YML，排除 `package-lock.json`；含空行、注释与配置。二进制计文件数及字节，行数为零。以下元组为文件数 / 字节 / 文本行数。

| 类别                                                  | 主线已跟踪              | 主线未跟踪         | WP7 已跟踪               | WP7 未跟踪       |
| ----------------------------------------------------- | ----------------------- | ------------------ | ------------------------ | ---------------- |
| 生产实现（apps/packages 下 src、Rust src、HTML 入口） | 125 / 789,900 / 24,759  | 1 / 2,772 / 72     | 115 / 708,540 / 22,581   | 0                |
| 测试及测试配置（含 support）                          | 59 / 393,110 / 10,425   | 1 / 4,130 / 95     | 46 / 284,232 / 7,465     | 0                |
| 原型（`prototypes/` 含截图和配置）                    | 31 / 450,852 / 2,191    | 0                  | 51 / 729,459 / 9,834     | 0                |
| 文档与设计（`docs/`、`design/`、其余 Markdown）       | 99 / 2,373,754 / 10,439 | 19 / 185,931 / 808 | 117 / 4,138,087 / 15,236 | 0                |
| 其他工具、配置、资产及锁文件                          | 39 / 482,451 / 2,717    | 1 / 1,235 / 0      | 39 / 556,336 / 2,720     | 0                |
| 临时文件（`tmp/`）                                    | 0                       | 0                  | 0                        | 12 / 470,319 / 0 |
| 文件数合计                                            | 353                     | 22                 | 368                      | 12               |

生成物单列，按实际文件递归统计，跳过链接目录。主线审计时扫描 `node_modules` 21,765 文件 / 344,900,301 字节，Rust `target` 8,623 / 3,787,946,376，`.playwright` 219 / 21,464,128，`test-results` 1 / 75,245，`.desktop-lifecycle` 2 / 1,282；Web 新构建见 §4.2。WP7 对应目录未发现。忽略的测试数据库和安装证据只统计总量。生成物大小不能用来推断业务复杂度。

复核方法：对上节 Git 文件清单逐个读取 `Length` 及文本的 LF/CRLF 行数，分类优先级为 `tmp/` → `prototypes/` → 文档 → 测试（`tests/`、`.test.`、`.spec.`、Vitest 与 Playwright 配置）→ 生产 → 其他。忽略目录用 `Get-ChildItem -File -Recurse` 单独累计，跳过重解析点。重新统计时应排除本报告及后续候选变更。

### 3.2 实际导入与包入口

核对 10 个 workspace 清单，所有 `exports` 指定文件存在。用 TypeScript AST 扫描 `apps/*/src`、`packages/*/src` 下非测试 TS/TSX 的静态 import、re-export 和字符串字面量的动态 import，保留子路径，复核对照声明如下。

| 源包        | 实际内部依赖（含类型）                  | 入口与边界结果                                                                                               |
| ----------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| core        | 无                                      | `index.ts`，Zod 实体、端口和纯领域辅助函数；未见文件、网络、数据库或 Stream 包引用                           |
| crypto      | 无                                      | `index.ts`，libsodium 原语入口                                                                               |
| identity    | core、crypto                            | `index.ts`、`browser.ts`、`vault-node.ts`                                                                    |
| sync        | core、crypto、identity                  | 主入口 `index.ts`，`e2ee`、`blobs`、`service` 子路径；未见 db 引用                                           |
| db          | core、sync                              | `index.ts`、`driver/sqljs`、`driver/node-sqlite`、`backup`；两个驱动测试通过                                 |
| feeds       | 无                                      | `index.ts`；清单声明 core，未见生产源码直接使用                                                              |
| connectors  | feeds                                   | `index.ts`；缺 feeds 依赖声明，清单声明 core 未见直接使用                                                    |
| sync-server | core、db（含 `driver/node-sqlite`）     | `index.ts`、独立 `cli.ts`，未见 crypto、identity 或 sync 直接引用；`node:crypto` 用于 hash、随机数、恒时比较 |
| web         | core、crypto、db、feeds、identity、sync | `index.html` → `src/main.tsx` → `App.tsx`；缺 crypto 依赖声明，connectors 已声明但未直接使用                 |
| desktop     | Rust 外壳，无 TS src                    | `src-tauri/src/main.rs`、`lib.rs` 及 `generate_handler!`；npm 脚本是另行执行入口                             |

WP7 生产源的 import 扫描与主线的核心包依赖方向相同，Web 在该分支未直接从 `@stream/sync` 主入口导入；其 `service` 子路径仍使用。详细依赖数量只用于筛查。

人工复核了自动扫描容易遗漏的入口：

- `App.tsx` 动态加载 `CanvasView`，`views/Notes.tsx` 动态加载 `BlockEditor`、`ReadingView`；`platform/index.ts` 动态加载 desktop。构建 sourcemap 与这些入口对应（§4.2）。`#/design` 也是可运行路由。
- `platform/desktop.ts` 跨 IPC 调用 Rust 命令，`ipc-contract.test.ts` 的 12 个命令名称、参数及注册集合契约、`desktop.test.ts` 编码测试均通过本轮 Vitest。Rust `commands.rs`、`storage.rs` 以窗口、文件和钥匙串事务为主，`feed.rs` 承担平台 HTTP 与 SSRF 限制；未见领域 SQL。Web 唯一在 platform 外调用 `isDesktop()` 的 `store-context.tsx` 用于错误文案，符合工程契约。
- `apps/sync-server/src/cli.ts` 由 npm 脚本和真实进程测试运行。`apps/desktop/scripts/` 及 `icons/generate-icons.mjs` 由 desktop scripts 引用；`sandbox-probe` 是诊断，`no-sandbox-guard.test.mjs` 通过。原型 `prototypes/app` 有独立 Vite 配置，根 workspace 不包含 `prototypes/`。
- `packages/db/src/schema.ts` 的迁移 1 有四个历史业务 UNIQUE，迁移 2 显式删除（593–596 行）；保留 `ops_device_seq` 技术约束。`store.ts` 的 `DELETE FROM feed_items`、`note_search` 作用于可重建本地缓存/索引；服务端删除会话及 join 请求是认证状态清理。未从搜到旧 SQL 就推定现行 schema 违反墓碑规则。
- 服务端 `server.test.ts` 的 relay 静态扫描与真实 HTTP/SQLite 的进程内套件通过。三个真实子进程套件未执行成功，因此跨设备端到端证据仍不完整。

复核入口与边界的文本命令：

```powershell
rg -n '@stream/' packages apps -g '*.ts' -g '*.tsx' -g '!*.test.ts'
rg -n 'import\(|lazy\(|invoke\(|generate_handler!' apps
rg -n 'isDesktop\(|__TAURI|@tauri-apps' apps/web/src -g '!*.test.ts'
rg -n 'CREATE UNIQUE INDEX|DROP INDEX|DELETE FROM' packages/db/src apps/sync-server/src
```

### 3.3 大文件和候选

主线生产文件行数排名：`styles.css` 3,559、`db/src/store.ts` 1,332、`views/Sync.tsx` 992、`BlockEditor.tsx` 718、`lib/sync.ts` 712、`sync-server/src/app.ts` 693、`sync-server/src/db.ts` 682、`sync/src/client.ts` 669、`db/src/schema.ts` 664、`views/Notes.tsx` 593。相对 WP7，`store.ts` 增 203 行、`lib/sync.ts` 增 103 行，主要和后续功能汇合有关。文件行数作为职责审查的线索，不设拆分阈值。

已经找到可核实的重复维护和闲置候选（详见 §5）：

- `Connectors.tsx` 的 `DESCRIPTORS` 和 `packages/connectors/src/index.ts` 的 `BUILTIN_CONNECTORS` 均维护五类连接器。UI 没有调用注册表，运行器也没有生产调用点。目录与展示语义须对齐后才合并，不能顺带接通新网络能力。
- `notes/links.ts` 的 `matchNoteTitles`、`closedShorthand`、`expandShorthand` 只有实现与测试中的引用，实际块编辑器通过 `NotePicker.tsx` 和编辑器命令实现链接插入。两种标题匹配对空白、排序、上限有差异，需确认旧公开行为及迁移风险再决定合并或清理。
- `WebStorageVault` 仍由 identity 导出且有测试，当前 Web 使用 `EncryptedVault`，桌面使用 `KeychainVault`。旧存储后端尚无当前生产调用方，保留审查并避免误接；其注释对当前 Web 安全状态已过期。`createOfflineTransport`、`SEARCH_CAPABILITY`、connectors 运行器是公共出口或开发契约候选，测试/文档仍有用途，不能据此删除。
- `Rail` 与命令注册表分别声明导航项，覆盖范围不同；Settings 与 Notes 中的按钮、弹层和焦点行为各自实现。语言按钮已有可访问名称及 i18n，NotePicker 已有输入焦点和键盘处理。G 可从两个现有调用点的键盘/焦点或错误提示行为收敛，先固定差异。

跨平台 Base64 编码与 crypto 的 Base64URL 具有不同协议语义；迁移 SQL、测试夹具、原型重复代码均有历史或独立运行意义。没有把它们计为必须去重的实现。

## 4. A3 验证与构建基线

### 4.1 命令实测

均为主线工作区、Node 24.21.0。计时使用 PowerShell `Diagnostics.Stopwatch` 包住整条 npm 命令，包含 npm 调度。verify 子阶段没有独立墙钟采样，测试框架耗时另列。

| 命令                                                                      | exit |    耗时 | 实际结果                                                                                                                          |
| ------------------------------------------------------------------------- | ---: | ------: | --------------------------------------------------------------------------------------------------------------------------------- |
| `npm run verify`                                                          |    1 | 73.32 s | Prettier、ESLint、tsc 通过；Vitest 44 个文件通过、3 个失败，603 passed、26 skipped（合计 629），Vitest 25.85 s；串联 build 未执行 |
| `node -e "require('node:os').userInfo()"`（实测捕获异常，仅输出错误信息） |    1 |  未单测 | `ERR_SYSTEM_ERROR` / `uv_os_get_passwd` / `ENOMEM`                                                                                |
| `npm run build`                                                           |    0 | 30.46 s | Vite 7.3.8，1010 模块，Vite 自报 25.89 s；生成 Web dist                                                                           |
| `npm run test:sync`                                                       |    1 | 12.08 s | 15 个文件通过、3 个失败，173 passed、26 skipped（199），Vitest 9.05 s                                                             |
| `npm run test:e2e`                                                        |    1 |  2.74 s | `config.webServer` 启动失败，测试中继未启动，Chromium 流程未运行                                                                  |
| `npm run security -- --fetch-retries=0 --fetch-timeout=15000`             |    1 | 11.25 s | registry bulk audit endpoint 请求失败，同时本机 npm cache 日志不可写；未知最新生产漏洞状态                                        |
| `git diff --check`（两棵树）                                              |    0 |  未单测 | 无 whitespace 错误                                                                                                                |

首个失败阶段为 Vitest，三个失败套件为 `tests/sync-library.test.ts`（7 项）、`tests/sync-two-devices.test.ts`（13 项）、`tests/sync-world.test.ts`（6 项）。共同错误栈（摘录）：

```text
Error: sync service exited during boot (code 1)
SystemError [ERR_SYSTEM_ERROR]: A system error occurred: uv_os_get_passwd returned ENOMEM
    at Object.userInfo (node:os:306:11)
    at Object.<anonymous> (node_modules/tsx/dist/client-XItNFmsq.cjs:1:198)
    at waitForHealth (tests/support/service-process.ts:82:21)
    at startServiceProcess (tests/support/service-process.ts:60:3)
```

Library、World 另报 `closeDiskDevice`（`tests/support/device-dir.ts:106`）读 `undefined.store`。直接运行 `os.userInfo` 即失败，且 Playwright 的相同 tsx 入口重现启动错误，证明受限会话下有独立于业务测试的启动问题。当前尚无相同 Node 版本普通 Windows 会话对照，不能断言所有普通系统都正常。`clock-floor.test.ts` 六项在同步专项通过，包括 A→B SQLite 备份、附件字节和后续 HTTP 同步；`sync-push.test.ts` 六项、进程内 `sync-e2ee` 十四项通过。浏览器未完成，不能沿用历史 Chromium 临时预加载结果作为标准门禁通过。

CI 对照 `.github/workflows/ci.yml`：Ubuntu Node 22/24 矩阵用 `npm ci`，单独运行 format、lint、typecheck、test、test:sync、build；浏览器和安全用 Node 22 单列。当前本机没有重跑干净安装、Node 22、Ubuntu CI、开发审计、Rust 编译、安装版生命周期与恢复验收。这些留给 B、E、F 和 WP9。根 `verify` 实际只构建 Web，desktop 用独立 Rust/安装命令。未用预加载、mock、跳过用例或关闭沙箱改变验证结果。

复现计时示例：

```powershell
$timer = [Diagnostics.Stopwatch]::StartNew()
npm run verify
$result = $LASTEXITCODE
$timer.Stop()
Write-Output "exit=$result seconds=$($timer.Elapsed.TotalSeconds)"
```

### 4.2 Web 构建大小

来源为主线 `5f2641f` 加 §2.1 的候选设置 UI；未重装依赖，`vite.config.ts` 使用 `target: es2022` 和 `sourcemap: true`。实测新产物 `apps/web/dist` 共 338 文件，28,348,581 字节（28.35 MB / 27.04 MiB）；sourcemap 18,810,415 字节，扣除 map 后 9,538,166 字节。统计实际文件大小，gzip 使用 Node `zlib.gzipSync`（单文件压缩，非实际 HTTP 传输总量）。

| 新产物                             |  原始字节 | gzip 字节 |
| ---------------------------------- | --------: | --------: |
| `index-D3wO6z5I.js`（HTML 入口）   | 1,298,958 |   435,756 |
| `index-C4-MvBkZ.css`（HTML 入口）  |    77,317 |    17,860 |
| `sql-wasm-Bu87Kycj.wasm`           |   688,280 |   337,892 |
| `BlockEditor-CptjG-X2.js`          |   166,301 |    52,729 |
| `ResolvableImage-DiTZeV5T.js`      | 1,016,026 |   315,626 |
| `percentages-BXMCSKIN-DtJ6sMdb.js` | 1,113,376 |   362,107 |
| `subset-shared.chunk-CPFDmu3Y.js`  | 1,820,672 |   735,832 |
| 全部 JS（135 个）                  | 7,472,047 | 2,700,980 |
| 全部 CSS（2 个）                   |   222,676 |    40,970 |

HTML 直接引用 JS、CSS 两个入口；两者 gzip 合计 453,616 字节，若计入 SQLite WASM 为 791,508 字节（排除 HTML、字体、运行时请求和其他资源）。主入口 sourcemap 含 2 个 libsodium 源文件，未含 Tiptap 或 Excalidraw 源，编辑器与白板确实单独拆包；所有 135 个 JS sourcemap 的 584 个不同 source 路径中没有 `prototypes/`。这说明生产打包未将库的原型源一同编入，实际首屏加载仍需 H 用浏览器计量。build 报告 sql.js `node:fs`/`node:crypto` externalized、Zod PURE 注释位置警告及超过 500 kB 的 chunk 警告，构建成功。是否进一步拆包由真实首屏预算决定。

复核：先执行 `npm run build`，再枚举 dist，按扩展名分组、逐个 gzip。可在项目根执行 `node -e "const f=require('node:fs'),z=require('node:zlib');for(const n of f.readdirSync('apps/web/dist/assets')){if(n.endsWith('.js')||n.endsWith('.css')||n.endsWith('.wasm')){let b=f.readFileSync('apps/web/dist/assets/'+n);console.log(n,b.length,z.gzipSync(b).length)}}"`。读取 map 的 `sources` 数组可复核来源，无需展开 `sourcesContent`。

## 5. A4 发现、处置与验收

可信度分为高（实测或直接代码/版本证据）、中（静态候选，行为或因果待验证）、低（待测假设）。P0 为必须先闭合的工程风险，生产安全资格独立判定。所有处置均在后续工作包执行，本包只记录。

### 5.1 必须修复或闭合

| ID / 优先级                      | 证据、复现及影响                                                                                                                                                                                                                                                                                                                    | 处置包与验收                                                                                                                           | 回退                                                          |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| A-01 / P0 高                     | §4.1，`npm run verify`、`npm run test:sync`、`npm run test:e2e` 和独立 `os.userInfo`。tsx 在受限环境中启动失败，26 个跨设备用例及浏览器未运行。                                                                                                                                                                                     | F：同 Node 版本普通会话/受限会话单变量对照，CI Node 22/24 实测，标准命令连续两轮全绿；若环境特有限制，记录正常环境成功与受限环境复现。 | 单独撤回环境或测试基础设施改动，保留原始失败与强断言。        |
| A-02 / P0 高                     | `tests/sync-library.test.ts:83`、`sync-world.test.ts:106`、`tests/support/device-dir.ts:106`。复跑专项可见 `undefined.store`；初始化失败后 teardown 产生附加错误，可能中断资源清理。`service-process.ts:60` 健康超时前尚未交回 stop 句柄，残留风险需定向验证。                                                                      | F：先注入启动失败/健康超时，再验证保留首错且每个创建成功的资源均清理，无残留进程、端口和测试目录。                                     | 独立回退 teardown 修复与回归测试，不动正常同步流程。          |
| A-03 / P0 高                     | `git status --short` 和 `App.tsx` 对 `Settings.tsx` 的引用；18 个已跟踪修改与 22 个未跟踪文件混合，漏纳新源码会让候选检出无法复现。WP7 独有提交 15 个。                                                                                                                                                                             | B：按 §2.1 核对归属，隔离候选含新文件及调用方，逐组提交，前后差异一致。                                                                | 保有原工作区与分支；正式提交逐个 revert，禁止批量清理或重置。 |
| A-04 / P0 高（触发配置）         | `git branch -avv` 和 `.github/workflows/ci.yml:5–8`，CI push/PR 仅 `main` 而本地已知跟踪分支为 `master`。若托管默认仍为 master，日常 push 不触发门禁。托管默认分支尚未在线验证。                                                                                                                                                    | B/F：先确认实际分支策略，再以对应分支 push/PR 触发记录与 Node 矩阵为准；不擅自改名。                                                   | 单独回退 workflow 触发器变更。                                |
| A-05 / P0 高                     | `README.md` 仍写 CodeMirror、无推送/全文搜索、299 测试；`App.tsx`/`Notes.tsx` 已用块编辑器，`lib/sync.ts` 和 `searchNotes` 已存在。`ROADMAP.md:100–101`、`TESTING.md` WP6-A2 有两段同日重复复验且描述不同安装阶段；`PROJECT_STATUS.md` 头部日期陈旧。`router.ts:47` 改写旧地址，S-13 未决。接手者容易把历史安装和当前实现混为一谈。 | C：建立当前入口/权威文档与历史索引，检查安装版恢复、SSE+兜底、C2、可读导出、S-13、WP7-G；以版本、证据及决策状态逐项校验。              | 按文档提交回退，保留历史截图和记录。                          |
| A-06 / P1 高                     | AST 与 package.json 对照，`packages/connectors/src/index.ts:1` 引用 feeds 但 connectors 清单只有 core；`apps/web/src/notes/attachments.ts:15`、`lib/sync.ts:20` 引用 crypto 但 Web 未声明。工作区提升掩盖问题，独立包的依赖图不完整。                                                                                               | E（与 D 对齐）：补正确内部声明与锁文件，不因直接未使用就立即删其他依赖；隔离 `npm ci`、全量门禁、包入口检查。                          | 清单和 lock 同批 revert。                                     |
| A-07 / 发布阻塞 高（审计不可用） | §4.1 生产 npm audit 请求失败；历史记录 `SECURITY_AUDIT.md` 的零告警仅属于当时结果。当前 lock 仍含 dev-only `tinypool@1.1.1`（Vitest 3.2.7），tsx 4.23.15 同为 dev。                                                                                                                                                                 | E：隔离锁文件安装，生产及全量审计，逐条 advisory/依赖路径/可达性，检查现有五条 overrides 的必要性。生产高危消除并重新审计才可发布。    | 按风险最小批次回退清单与锁文件，撤回发布资格直至复核。        |

### 5.2 值得优化

| ID / 可信度           | 证据、复现及影响                                                                                                                                                                                                                                                                   | 处置与验收                                                                                                         | 回退                                                                                                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| A-08 / 高             | `Connectors.tsx:5` 与 `packages/connectors/src/index.ts:209` 各有五类描述，`rg -n 'listConnectorDescriptors\(                                                                                                                                                                      | runConnector\(' apps packages` 只见库实现及测试。注册目录重复维护，UI 与注册表可能漂移。                           | D：首选独立重构候选，统一目录的事实来源，固定现有中文、顺序、可添加及启用行为；不增加网络执行。单元、浏览器回归和 verify。若涉及未定设计，延期。 | 仅 revert 目录绑定改动，恢复原显示映射。                                  |
| A-09 / 中             | `rg -n 'matchNoteTitles                                                                                                                                                                                                                                                            | closedShorthand                                                                                                    | expandShorthand' apps packages tests`，生产未引用旧 helpers；`NotePicker.tsx:32–35` 单独匹配。旧排序/截断语义不同，误合并会改变编辑体验。        | D/G：固定空白、中文、排序、上限和链接 ID 行为，只有确证可用才复用或移除。 | 独立撤销 helpers 或 picker 改动。 |
| A-10 / 中             | `styles.css`、`Sync.tsx`、`store.ts`、`lib/sync.ts` 规模见 §3.3。同步控制器中同时有状态、持久化、错误分类、定时/通知处理；数据层含搜索索引刷新。复杂度需以实际职责和失败路径衡量。                                                                                                 | D：优先 A-08 单个低风险收敛，并扩展边界检查；其他大文件保留，待行为测试或 H 瓶颈证据后拆分。                       | 按单一职责提交撤回。                                                                                                                             |
| A-11 / 高（静态分布） | §4.2，入口 gzip 435.8 kB，WASM 337.9 kB，多块 >500 kB。`package-lock.json` 有 584 个 package 条目、30 个名称有多版本，React/ReactDOM 都只有 19.3.1，KaTeX 0.18.11、nanoid 3.3.20；mermaid 与 lodash-es 未出现在锁树，bridge 为 3.6.0。重复版本可能属正常兼容，主包包含 libsodium。 | E/H：区分安装体积、sourcemap、首屏真实请求与编辑器懒加载，确认无原型污染；只改有证据的依赖或 chunk，保留安全覆盖。 | 回退构建配置或最小依赖批次，按同口径重测。                                                                                                       |
| A-12 / 中             | `Rail.tsx`、`commands/builtins.ts`、`NotePicker.tsx`、`Sync.tsx`，导航声明、按钮和弹层键盘/焦点逻辑分散。Rails 与命令当前并非覆盖相同目的地。                                                                                                                                      | G：先盘点两个真实调用点，固定键盘、焦点回归、中文 IME 和安全说明，等待相关 WP7 决策；先选小复用再测截图。          | 回退共享组件及两个调用点，保留原视觉和行为。                                                                                                     |

### 5.3 保留观察

| ID / 可信度           | 证据、影响                                                                                                                                                                        | 处置、验收与回退                                                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| A-13 / 高（历史实现） | `packages/identity/src/vault.ts:47` 和 `index.ts` 仍有 `WebStorageVault`，测试覆盖；`platform/web.ts:112`→`lib/vault.ts:45` 的现行生产入口为 EncryptedVault，旧注释可能误导接入。 | C/D：核实兼容及外部调用，注明现行路径；不在本轮移除旧公开接口。回退独立注释或 API 变更。                                         |
| A-14 / 中             | `DATA_MODEL.md` §7.1 宣称浏览器天然单写；`store-context.tsx` 与 `idb.ts` 的快照写入、恢复保护需要多 tab 真实实验才能确认。另有安装版恢复未验收和并发正文冲突待测（历史报告）。    | WP9：以隔离合成库实测并核对写盘结果，若复现数据丢失即触发插队修复。审计未操作真实库。回退后续独立修复，保留能失败的回归。        |
| A-15 / 高（口径空缺） | `ROADMAP.md` 和 `DATA_MODEL.md` 的 10 万条查询 37.6 ms 为历史一次性探针，`store.ts:1160` 当前扫描索引，尚无写入、查询绘制、长期同步的可对比同版基准。                             | H：固定种子、样本数量、预热、硬件、p50/p95，保存原始数据；后续改动逐项对照。若没有瓶颈不改存储引擎，回退独立测量工具或性能变更。 |

## 6. B–H 开工决策与重估

| 包  | 结论             | 实施顺序和范围                                                                                                    | 估算净人日 |
| --- | ---------------- | ----------------------------------------------------------------------------------------------------------------- | ---------: |
| B   | 执行             | A-03、A-04 先核对归属、分叉与托管默认分支，再隔离检出。保护用户候选文件。                                         |        1–2 |
| F   | 执行，P0         | A-01、A-02 和 CI。先做普通会话对照，再修清理异常，复跑两轮标准门禁。                                              |        2–4 |
| C   | 执行，P0         | A-05、A-13，等 B 明确文档版本；同步更新首页、状态、测试和历史索引。                                               |        1–2 |
| H   | 执行             | F 后建立启动、写作搜索、持久化与同步基准，使用 §4.2 构建参考值；先保存现状。                                      |        2–3 |
| E   | 执行，缩小变更   | A-06、A-07、A-11；先做依赖/安全调查，F 后最小清单修复，网络可用时补审计。                                         |        1–3 |
| D   | 缩小             | 单批扩展边界检查及 A-08 的目录复用；若取舍依赖设计决定，交付保留理由。大文件和旧 API 暂无大拆分。                 |        1–2 |
| G   | 缩小，有条件延期 | C/F 和对应 WP7 决策后选择两个已存在调用点，优先可访问名称/焦点/保存错误；推迟主题、字体、六页设置及全局界面重做。 |        1–2 |
| I   | 执行             | 仅在 B–H 都有结果后，使用候选版本跑完整验收，接续 WP9。                                                           |        1–2 |

剩余净估 10–20 人日（不含普通 Windows 环境、依赖审计网络、设计裁定的等待）。优先单人顺序仍为 B → F → C → H → E → D → G → I，可在 B/F 期间调查 E 并准备 H 样本。A-01、A-02、A-03、A-04、A-05 关闭前不能宣布 WP8 阶段完成。安装版恢复属于 WP9 的优先验收，不能由本轮通过的进程内恢复测试替代。

WP8-A 交付验收完成：两棵工作树与候选文件已盘点、生产/测试/原型/文档/生成物分列、入口和导入核对、实际验证与构建基线记录、逐项风险及 B–H 决策均有记录。全量质量门禁及发布安全资格仍待后续工作包关闭。
