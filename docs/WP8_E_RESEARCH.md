# WP8-E · E1/E2 依赖、安全与构建调查

调查时间：2026-12-19。针对 [WP8 工作包](WP8_WORK_PACKAGES.md) 的 E1/E2 及 [A 审计](WP8_A_AUDIT.md) §3–6（A-06、A-07、A-11）。主线 HEAD 为 `5f2641f`，读取当时的候选工作区、已有 node_modules 和 dist。Node 24.21.0，npm 11.19.0，Windows。本次没有修复代码、改清单或锁、重建 dist、运行写库或浏览器用例。B 负责仓库治理。

## 1. 结论和处置优先级

| 发现                            | 证据与风险                                                                                           | E3 决策                                                  |
| ------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| A-07a，干净安装阻塞（新增实测） | 两次隔离 npm ci 均以 EUSAGE 失败，锁文件缺 7 个 esbuild 平台包                                       | 优先重建最小完整 lock，在 Windows/Ubuntu Node 22/24 验证 |
| A-07b，发布安全阻塞             | 生产、全量审计均无法连接 bulk endpoint；已知 dev-only tinypool 命中两条 critical 公告                | 有网络环境按实际锁重审；生产告警须处理，测试工具升级另批 |
| A-06，依赖声明不完整            | connectors→feeds、Web→crypto 已复核；另有 Web→sql.js、根集中声明的 Web UI 依赖和 db→zod 类型         | 补声明所有权，尽量保持现有解析版本                       |
| A-11，构建静态分布              | 旧 dist 复测与 A 完全一致；入口 gzip 435,756 B + CSS 17,860 B；libsodium 在入口，编辑器/白板 JS 拆包 | H 记录真实冷启动请求后再决定是否拆分；保留安全覆盖       |
| A-11，重复与未使用候选          | 30 个外部包名存在不同版本，React/ReactDOM 各一份；四个直接未使用候选                                 | 不做全树 dedupe；先固定功能覆盖，逐项证明可移除          |

E1/E2 已完成当前授权范围内的调查。干净安装与发布安全验收仍待闭合，E3 尚未实施。

## 2. E1：干净安装与核对方法

先复核官方 [npm ci](https://docs.npmjs.com/cli/npm-ci/)、[npm audit](https://docs.npmjs.com/cli/audit/)、[package.json overrides](https://docs.npmjs.com/cli/configuring-npm/package-json/)、[Vite code splitting / preload](https://vite.dev/guide/features) 和 [Vitest v4 迁移指南](https://v4.vitest.dev/guide/migration)。已有工具可覆盖清单、锁、实际树和构建来源的调查，无需引入依赖扫描器或自研包管理组件。

- `npm ls --all --json --package-lock-only --logs-max=0` 的 problems 为空。此结果只描述可解析的锁树；它没有证明能以锁安装成功，也没有查出源代码对未声明包的 import。
- 将根 package.json、package-lock.json 和十个 workspace 的 package.json 原样复制到系统临时目录，保持相对路径。项目根没有 .npmrc，临时副本没有 .git、用户数据、业务源码和原 node_modules。仅用于洁净安装诊断，测完已清理临时副本。
- 在该临时目录执行 `npm ci --offline --ignore-scripts --no-audit --fund=false --logs-max=0`，exit 1 / EUSAGE。随后去掉 offline、增加 `--fetch-retries=0 --fetch-timeout=15000`，exit 1 / EUSAGE，错误相同。诊断关闭安装脚本只是为了缩小变量，E3 完整验收应按 CI 的正常安装命令执行。
- 两次报错均为 `Missing: @esbuild/...@ from lock file`，七项如下，均在 `node_modules/esbuild` 的 optionalDependencies 中声明为精确版本 0.28.2，但锁文件任意层级均没有对应 package 条目。

  - aix-ppc64
  - android-arm
  - android-arm64
  - android-x64
  - darwin-arm64
  - darwin-x64
  - freebsd-arm64

- 其余 esbuild 平台变体确实存在，部分嵌套在 esbuild 下，部分位于根。使用 `endsWith('/'+name)` 对全树查找，避免把嵌套记录当成缺失。当前 Windows x64 记录存在，仍在 npm ci 校验阶段失败。
- 现有 lock 共 584 条（根和 workspace 11 条，workspace link 10 条，非 link 外部条目 563 条）。563 个外部条目中缺 resolved 与缺 integrity 的记录数各为 211。需在 E3 核对这些条目的来源、官方包元数据和完整性，避免凭猜测补写 tarball 与 hash。当前锁文件 SHA256 为 `8E3085831464E3B502646CB21B88D95DCE441FF20E5C578B9576CB4ED279DE62`。

npm 官方 issue [#8805](https://github.com/npm/cli/issues/8805) 和 [#9342](https://github.com/npm/cli/issues/9342) 有相近的 optional 平台记录问题。尚未证明 Stream 的缺失记录由这些特定 npm bug 产生。E3 在 B 确定的候选版本上，用干净环境和联网 registry 尽量保持既有解析版本，复核 lock 差异及每个 optional 变体。在 CI 实际 npm 版本复跑，而不是以本机已安装目录替代。不建议通过 `--omit=optional` 绕过 esbuild 的变体。

## 3. E1：依赖安全

### 3.1 npm 审计实测

| 命令（根工作区）                                                                   | exit | 输出                             |
| ---------------------------------------------------------------------------------- | ---: | -------------------------------- |
| `npm audit --omit=dev --json --fetch-retries=0 --fetch-timeout=15000 --logs-max=0` |    1 | audit endpoint returned an error |
| `npm audit --json --fetch-retries=0 --fetch-timeout=15000 --logs-max=0`            |    1 | 同上                             |

共同失败地址为 `https://registry.npmjs.org/-/npm/v1/security/advisories/bulk`。JSON 中只有错误消息，未返回漏洞列表或计数。没有执行 `audit fix`。当前环境的网络限制仍在，未采用升级权限绕行。两个审计均不可用，生产审计零告警的历史结论只适用于 [SECURITY_AUDIT.md](SECURITY_AUDIT.md) 的历史记录。**当前生产发布资格阻塞。**

### 3.2 公告定向复核

以下为锁版本与官方公告/历史记录的交叉核对，覆盖已知风险路径；全树审计仍待联网复跑。

| 路径                                                            | 证据与可达性                                                                                                                                                                                                                   | 结论                                                                                                                             |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| root dev → vitest 3.2.7 → tinypool 1.1.1                        | `npm explain tinypool` 确认；lock 标 dev=true。GitHub Reviewed [GHSA-5gmw-xhrv-c9v3](https://github.com/advisories/GHSA-5gmw-xhrv-c9v3) critical，≤2.1.0，修复 2.1.1。原型污染可影响 worker 启动选项                           | 当前版本命中；worker 在测试进程中执行，有开发机/CI 供应链风险；未证明 Stream 有可控污染入口                                      |
| 同上                                                            | [GHSA-85c8-ppgw-ccpr](https://github.com/advisories/GHSA-85c8-ppgw-ccpr) critical，<2.1.2，修复 2.1.2。已污染的 filename 可影响带 options 的 worker 调度                                                                       | 同样命中；产品构建中未发现 tinypool sources。公告等级以 GitHub Reviewed 为准，维护者页该条标 high                                |
| 同上                                                            | 历史 SECURITY_AUDIT 与 OPEN_SOURCE 记 2 critical + 1 moderate；没有第三项 GHSA 或 npm 原始 JSON                                                                                                                                | 本轮确认两项独立 critical，第三项 moderate 暂未定位。不能将历史三条直接当作本轮三个独立公告；需读取实际全量 audit 的 via/effects |
| root dev → tsx 4.23.15 → esbuild 0.28.2                         | lock 标 tsx dev=true，测试和 relay 启动脚本使用 tsx；现有 Web map 无 tsx                                                                                                                                                       | 启动链路属于 F 的实际环境验证。暂无本轮针对 tsx 的联网审计结果                                                                   |
| Excalidraw 0.18.1 → bridge 3.6.0 → nanoid 3.3.20                | 两个上游原始 pin 分别为 2.2.2/4.0.2，见 installed manifest 和 npm explain。生产 whiteboard 的依赖；bridge 源在 dist 中                                                                                                         | 历史 nanoid 公告的被修版本存在于单份锁树，须保留覆盖并重审                                                                       |
| Excalidraw 0.18.1 → sass 1.51.0 → chokidar 3.6.0 → braces 3.0.3 | 都标生产，现有 map 无这三类包来源。上游 [issue #12253](https://github.com/excalidraw/excalidraw/issues/12253) 提及历史 high [GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm)，该公告于 2026-10-23 撤回 | 无依据为此新增 fork/override。该路径仍由生产审计统计，须随当前报告核对                                                           |
| Excalidraw 0.18.1 → bridge 3.6.0（原先 2.2.2）                  | [GHSA-39h7-pwv7-rc3x](https://github.com/excalidraw/excalidraw/security/advisories/GHSA-39h7-pwv7-rc3x) moderate，Excalidraw 0.18.0 受影响，0.18.1 修复；当前 0.18.1。上游发行版的 bridge pin 不同于本项目 override            | 当前 Excalidraw 版本越过该公告影响范围；仍需单测本项目跨 major bridge 的转换行为                                                 |

Vitest 3 的 manifest 使用 `tinypool: ^1.1.1`，直接 override 至 2.1.2 会改变 major，缺少兼容验证。官方 v4 迁移指南明确 v4 已移除 tinypool，因此 v4 已是合理的最小迁移候选，**无需以 v5 为唯一修复路线**。官方 [Vitest 5 迁移指南](https://vitest.dev/guide/migration/) 列 Node >=22.12 和 Vite >=6.4。仓库 Vite 7.3.8 满足该 Vite 下限，Node >=22.0.0 的清单范围则需复核。两版候选都继续使用 MIT 许可的现有测试工具生态。F 稳定后，在隔离候选对 v4 做原型，核对 v4 Node/Vite 要求、测试发现/工作进程隔离、覆盖、同步真实链路及 CI。若 v4 可得且安全，优先评估 v4；如其仍有未修安全问题，再评估 v5。回退为测试工具清单、配置和 lock 同批 revert，保留既有失败证据。

### 3.3 现有五组 overrides（六个 key）

本地 `npm ls react react-dom nanoid katex lodash-es mermaid @excalidraw/mermaid-to-excalidraw tinypool --all` exit 0，`npm explain` 对相应包也确认解析路径。

| 覆盖                                    | 锁树现状 / 已知原因                                                                                                                                                                                       | E3 保留、验证及退出条件                                                                                                          |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| react / react-dom ^19.3.1               | 各只一份 19.3.1；Excalidraw peer 接受 19，历史 Radix 依赖带入 18；Vite 另设 resolve.dedupe                                                                                                                | 保留两层保护；只有升级后隔离安装自然单份且真实浏览器 hooks、编辑与白板全通过，才独立试撤 override                                |
| lodash-es 4.18.1                        | 锁树无 lodash-es、mermaid、chevrotain，历史公告 GHSA-r5fr-rjxr-66jc / GHSA-xxjr-mmjv-4gpg 来自旧 bridge 链                                                                                                | 当前没有生效对象，属移除候选。等联网验证依赖树、确保撤后仍无受影响路径，再单独撤除；暂保留历史保护                               |
| katex ^0.18.11                          | 只一份 0.18.11，Web CSS 直接使用；Tiptap 数学扩展 peer 为 ^0.16.4、^0.17.0 或 ^0.18.0，实际 override 收窄；历史 GHSA-238p-pmpm-9mq7                                                                       | 保留；将 root 声明归属调整时保证同 spec，验证行内与块公式、读取视图、复制粘贴、Markdown 往返；上游安全范围稳定且不降版本后才试撤 |
| nanoid 3.3.20                           | 单份 3.3.20；Excalidraw pin 3.3.3、bridge pin 4.0.2、PostCSS ^3.3.20；历史四条 GHSA-mwcw-c2x4-8c55、GHSA-28wg-ghj8-5hjv、GHSA-2v37-7h3g-55p8、GHSA-xwg4-73v4-xw9w                                         | 保留；bridge 4→3 属跨 major，已验证历史白板主路径，转换仍待实测。上游采用各自已修复版本并通过审计后方移除/缩窄                   |
| @excalidraw/mermaid-to-excalidraw 3.6.0 | 3.6.0 manifest 依赖 markdown-to-text、nanoid、pele，无 mermaid；上游 [3.6.0 清单](https://github.com/excalidraw/mermaid-to-excalidraw/blob/master/package.json) 为 MIT；Excalidraw 0.18.1 原 pin 是 2.2.2 | 保留；跨 major 组合尚无上游测试证据，须验证转换和白板主路径，等官方组合不再拉回受影响链且安全审计通过，回到官方版本              |

特别注意：`CanvasView.tsx:222–244` 直接挂载 Excalidraw，未用 UIOptions 限制默认交互。已安装 Excalidraw 类型声明导出 TTDDialog 及转换接口；现有生产 map 中有 bridge 31 个来源与 pele 66 个来源。虽然 Stream 自己未开发 Mermaid 入口，单凭这个事实不能认定库内置入口不可达。E3 用隔离浏览器逐项检查默认菜单能否触达，以及粘贴正常和畸形图时转换、退出、保存、重开、预览；若主路径正常而转换缺陷存在，单立兼容问题并经产品决定是否调整入口。

## 4. E2：实际导入、清单与锁

方法：用仓库已有 TypeScript compiler API `createSourceFile` 遍历十个 workspace 的 src 目录中非测试 ts/tsx 静态 import、re-export、字符串动态 import。分别提取 scoped name 的前两段、其他包名的第一段；忽略相对路径及 node: 内置模块，类型引用也计入。再以包级清单检查，并检查根清单、锁的 workspace 声明、exports 目标、Vite 配置和脚本。根及所有 workspace 的 dependencies/devDependencies/optionalDependencies/peerDependencies 与 lock 逐键一致（identity 的声明顺序不同，无语义差异）；16 个公开 exports 字符串目标均存在。desktop 有单独 JS 脚本和 Rust entry，不能通过没有 TS src 推定其依赖无用。Vitest aliases 会直接指向 workspace src，因此其成功也不能替代 package export/resolution 检查。

| 所有权        | 核对发现                                                                                                                                                                                        | 最小修改候选                                                                                                                 |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| connectors    | `packages/connectors/src/index.ts:1` 从 @stream/feeds 导入 parseFeed 和类型，manifest 只声明 core                                                                                               | 添加 @stream/feeds 0.1.0；core 有无用途交 D 复核，暂保留                                                                     |
| Web           | `lib/sync.ts:20`、`notes/attachments.ts:15` 从 @stream/crypto 导入；`platform/web.ts:14`、`platform/desktop.ts:17` 直接引入 sql.js WASM                                                         | 声明 @stream/crypto 0.1.0 与 sql.js（db 已有 ^1.12.0，锁 1.17.0）。后者为平台资源定位，遵循现有 platform 与 driver 接缝      |
| db            | `packages/db/src/store.ts:70` import type { ZodType } from zod，锁的 zod 来自其他包                                                                                                             | 补与 core 同范围 ^4.0.0（锁 4.6.7）；只影响类型解析，不增加产品 JS。保留领域模型和 db 端口                                   |
| Web UI 外部包 | 根 dependencies 持有 22 项，其中 20 项是 Web 生产源码直接引入（见下列清单）；Web manifest 无这些项                                                                                              | 优先按所有权移入 Web dependencies，保留原 spec、锁解析和根统一 override。Web 之外的消费者另核对，直接测试/配置工具保留根 dev |
| 其余          | core→zod；crypto→libsodium、bip39；identity→core/crypto/simplewebauthn；sync→core/crypto/identity；feeds→fast-xml-parser；sync-server→core/db/hono/node-server/simplewebauthn/zod，均有清单声明 | 保持边界                                                                                                                     |

Web 生产实际使用的 20 项根依赖为 @excalidraw/excalidraw、@tiptap/core、@tiptap/extension-code-block-lowlight、@tiptap/extension-drag-handle-react、@tiptap/extension-image、@tiptap/extension-list、@tiptap/extension-mathematics、@tiptap/extension-node-range、@tiptap/extension-table、@tiptap/extensions、@tiptap/markdown、@tiptap/pm、@tiptap/react、@tiptap/starter-kit、@tiptap/suggestion、dompurify、i18next、katex、lowlight、react-i18next。

根清单另两项 task 扩展见下节。工作区提升和根级依赖是当前解析成功的原因。直接所有权声明应保持现有产品能力与依赖版本。

### 4.1 直接未使用候选

| 清单              | 依赖                                                     | 证据及验证                                                                                                                                                                                     |
| ----------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| root              | @tiptap/extension-task-item、@tiptap/extension-task-list | 两者仅 peer 到 extension-list 3.35.2，锁树未见其他依赖引用它们；schema.ts:20 正式从 extension-list 引入 TaskItem/TaskList。检查文档、原型独立清单、测试、Markdown 任务列表 round-trip 后再移除 |
| connectors、feeds | @stream/core                                             | 两个生产 src 均无直接导入；feeds 的类型注释提及 connector。保留至 D 确定连接器契约                                                                                                             |
| Web               | @stream/connectors                                       | 生产 src 未直接导入；D 将评估 UI 目录接入库，暂保留                                                                                                                                            |

这些是候选；没有通过删包、重装或运行测试来证明可移除。根 dev 中的 `@levischuck/tiny-cbor` 与 server 的传递包不同 major，根测试、脚本、类型声明和 CLI 不能仅凭生产 import 扫描删除。

## 5. E2：重复版本与构建

### 5.1 版本去重的候选分布

从 package-lock.json packages 的非 link 外部记录，以最后一个 node_modules/ 后的包名分组，再按 version 去重。共 30 个多版本包名，以下为完整分类（版本见括号中的范围或例子）。版本重复可能来自合法范围差异、peer 组合、构建工具与运行依赖分离。

- 纯 dev（10）：eslint-visitor-keys（3/4/5）、globals（14/15）、undici-types（6/8）、ignore（5/7）、balanced-match（1/4）、brace-expansion（1/5）、minimatch（3/11）、semver（6/7）、js-tokens（4/9）、lru-cache（5/11）。
- dev 与 production 混合（7）：chokidar（3.6.0/5.0.0）、glob-parent（5/6）、immutable（4/5）、picomatch（2/4）、readdirp（3/5）、sass（1.51.0/1.108.2）、@levischuck/tiny-cbor（dev 0.4.2 / server 0.2.13）。不将 dev 与 server 版本强行统一。
- 生产 Radix（10）：@radix-ui/primitive、react-compose-refs、react-context、react-primitive、react-slot、react-id、react-presence、react-use-callback-ref、react-use-controllable-state、react-use-layout-effect。Excalidraw popover/tabs 的不同内部版本，React 本身单份。
- 其余生产（3）：highlight.js（11.12.0、lowlight 内部 11.11.2；lowlight range ~11.11.0），points-on-curve（1.0.1、0.2.0），tslib（2.9.1、1.14.1）。不跨不兼容范围统一。

重点复核：react/react-dom 19.3.1、katex 0.18.11、nanoid 3.3.20 均单份；mermaid 与 lodash-es 缺席；bridge 3.6.0 单份。若未来确有优化需求，先用 npm explain / npm ls 核对具体路径、semver 和 peer，再在候选中试 npm dedupe --dry-run；以实际兼容性和收益为依据。

### 5.2 已有 Web dist 实际测量

重新读取现有 dist 文件大小与 gzipSync 单文件压缩字节数，并解析 js.map 的 sources 数组（未展开 sourcesContent）。文件名和字节数与 A §4.2 的产物完全相同。因此这是旧构建的独立复测，当前源码重建仍待 E3。

| 资源                             |    原始 B |    gzip B |
| -------------------------------- | --------: | --------: |
| index-D3wO6z5I.js（HTML 入口）   | 1,298,958 |   435,756 |
| index-C4-MvBkZ.css（HTML 入口）  |    77,317 |    17,860 |
| sql-wasm-Bu87Kycj.wasm           |   688,280 |   337,892 |
| BlockEditor-CptjG-X2.js          |   166,301 |    52,729 |
| ReadingView-xqEt-A62.js          |     1,564 |       819 |
| ResolvableImage-DiTZeV5T.js      | 1,016,026 |   315,626 |
| percentages-BXMCSKIN-DtJ6sMdb.js | 1,113,376 |   362,107 |
| subset-shared.chunk-CPFDmu3Y.js  | 1,820,672 |   735,832 |
| 全部 JS（135）                   | 7,472,047 | 2,700,980 |
| 全部 CSS（2）                    |   222,676 |    40,970 |

总计 338 文件、28,348,581 B，其中 135 个 sourcemap 18,810,415 B；非 map 9,538,166 B。HTML 有两个 JS/CSS 入口及 favicon，两个入口 gzip 合计 453,616 B，若同时计 WASM 为 791,508 B。CSS 包括 main.tsx 的 KaTeX 样式，字体实际下载待 H 测量。以上值未含服务器传输头、HTTP 缓存与实际动态 preload，请求量和首屏时延仍需实测。

| 懒加载点       | 源码与 map 证据                                                                                                                                                                                           | 判断                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 白板           | App.tsx:16–17 lazy(CanvasView)，CanvasView 直接导入 Excalidraw；入口 map 无 Excalidraw 源路径，独立 chunk 含该库                                                                                          | 路由拆包成立。进入白板的实际网络开销待测                                                                          |
| 笔记           | Notes.tsx:24–28 lazy(BlockEditor/ReadingView)；BlockEditor map 有 6 个 Tiptap source，ResolvableImage map 有 26 个 Tiptap source、1 个 KaTeX JS source 和 39 个 highlight.js source；入口无 Tiptap source | 编辑 JS 拆包成立，共享 chunk 可能在打开读/写视图时载入，KaTeX CSS 仍在主入口                                      |
| 桌面 IPC       | platform/index.ts:24 根据运行时选择动态 import desktop；Web platform 静态 import                                                                                                                          | 保持共用 dist 和平台接缝，真实浏览器下载集合待 H                                                                  |
| crypto         | 入口 map 有 2 个 libsodium source。Web 的 sync 控制器、附件 hash 和平台 vault 都是实际调用路径                                                                                                            | E/H 应先量化首屏 CPU 及字节，不能只改 chunk 名就宣称优化；保留本地库、vault、同步与附件安全语义                   |
| 原型与测试工具 | 全部 135 个 JS map 中 584 个不同 source 路径，未发现 prototypes/、tinypool、tsx、sass、chokidar、braces source                                                                                            | 没有原型、这些工具的来源路径进入本次可观测 JS；不能由 sourcemap 缺失推断所有预打包库内部内容、Rust 或服务端分发物 |

Vite 的自动 modulepreload 及 shared chunk 行为说明，lazy() 只是路由代码层的证据。H 应在固定候选、固定浏览器和合成数据上分别采冷启动 Library、笔记读写、白板和桌面路径的请求/transfer/解码字节、时序、首次可用时间；至少记录缓存状态和复跑。仅当证据表明超预算，才选择 Vite 已有的 code splitting 配置并进行回归，无需新增 bundler/分析器。

## 6. E3 最小批次及验收

待 B 明确候选，F 解决测试基础设施。按以下批次各自提交与回退，避免安装修复被其他升级掩盖。

1. **lock 完整性**：在隔离候选使用正式 npm registry 和确认版本的 npm 生成完整 lock，尽量保留当前版本；先审查安装树与 7 个缺项、211 个缺少完整性元数据的记录。Windows 和 CI Ubuntu Node 22/24 从空 node_modules 使用标准 `npm ci --no-audit --no-fund` 成功；重跑 npm ls 并检查锁不被 ci 改写。回退只有这次 lock 修改。
2. **直接声明（A-06）**：补 connectors→feeds、Web→crypto/sql.js、db→zod，并将 Web 实际使用的根 UI 依赖归入 Web，若变更多则将根所有权迁移单批实施。检查各包实际入口与子路径解析，使用 TypeScript AST 或 npm 已有工具验证新增声明、CSS/WASM 的 Vite 路径。可补一项针对重复误判的边界测试。D 对齐 connectors、feeds 的清理，独立验证 task 扩展的安全删除。清单与 lock 同批 revert。
3. **生产审计（A-07）**：对清洁安装的同一候选执行 `npm audit --omit=dev --json` 及 `npm run security`；全量 `npm audit --json` 另记。逐条保存 GHSA、受影响版本、依赖路径、可达性及修复策略；区分独立公告和 npm 聚合项。生产 high/critical 修复后重新审计，其余按真实告警和安全承诺处置；审计不可用继续标记发布阻塞。现有 overrides 按 §3.3 一项一批试撤，保留组合回归证据。更新 SECURITY_AUDIT、OPEN_SOURCE 与对应 ADR。
4. **开发安全**：F 稳定后进行 Vitest v4/v5 迁移原型，选择能去除 tinypool 且与 Node/Vite/真实同步测试兼容的最小版本。验证全量 dev 审计的实际告警和测试进程行为。回退独立的测试工具提交。
5. **构建与懒加载（A-11）**：E3 对同版候选执行 `npm run verify`（Prettier、ESLint、tsc、Vitest、build）、`npm run test:sync`、`npm run test:e2e`，按 A/E 同一字节和 map 口径比较，H 测实际首屏。覆盖公式、任务列表、图片附件、白板创建→绘制→保存→预览→重开和内置转换；覆盖连接器展示、两 SQLite 驱动、Web/桌面接缝和真实跨设备测试。真实 Chromium 自动化证据依 TESTING 的限定措辞。回退仅针对具体依赖或构建配置的独立提交。

本研究没有增加库或自研通用组件，无新增许可义务。已有 Excalidraw、bridge、Vitest、Tiptap、sql.js、zod 均继续沿用已评估的现有组件，具体依赖升级或退出时再按 OPEN_SOURCE §6 补全维护状态、兼容性、成本、原型及 ADR。数据仍以领域实体、Markdown 和白板 JSON 为契约。只有通过上述干净安装、安全审计和标准门禁，才关闭 WP8-E 实施及发布资格。
