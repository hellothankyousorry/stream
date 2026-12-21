# OPEN_SOURCE.md — 开源技术生态调研

> WP10 全局面板复用现有命令注册表、SqlStore searchNotes 和原生 HTML dialog。Notion 官方帮助与 W3C APG 交互调研及避免新依赖的依据，见 [WP10-A/B](WP10_AB_UPGRADE.md)。

> 本文档执行 `AGENTS.md` 第 0 节「复用优于重造」。它记录：哪些能力应该直接用成熟项目、哪些需要适配、哪些需要组合、哪些暂时不用、以及我们为什么自己写了某几块。
>
> **状态标记**：`采用` = 已在仓库中使用；`计划` = 已选定，尚未接入；`待验证` = 候选，必须先做原型；`不采用` = 已评估并否决（附原因）；`自研` = 明确由 Stream 实现（附退出策略）。
>
> 许可证与维护状态以**引入当时复核**为准，凡标 `待验证` 的条目在接入前必须补齐第 6 节的检查清单。
>
> 同步基础设施（端到端加密、密钥管理、passkey、中继服务）的专项调研已拆到独立文档：`docs/SYNC_OPEN_SOURCE_REVIEW.md`。本文档保留全局视角，专项结论以那份为准。

## 1. 判断标准

一个能力是否应该复用，看四点：

1. **领域相关性**：它是通用基础设施/专业组件，还是 Stream 的领域规则？领域规则必须自己掌握。
2. **替换成本**：换掉它要改多少代码？会不会侵入领域模型？
3. **失败代价**：它出问题时，用户数据会不会受损？数据路径上的组件要求更严。
4. **总成本**：集成 + 升级 + 学习 + 退出，是否低于自研 + 长期维护。

一个反直觉的结论：**越靠近用户数据的核心（模型、合并规则、删除语义），越应该自研**，因为这里的第三方抽象一旦不匹配，代价是数据丢失或无法迁移；**越标准化的能力（XML 解析、SQLite、编辑表面、模糊搜索），越应该复用**。

## 2. 当前依赖清单

已在仓库中使用（生产依赖）：

| 依赖                                  | 用途                      | 许可证                | 维护状态                   | 退出策略                                                         |
| ------------------------------------- | ------------------------- | --------------------- | -------------------------- | ---------------------------------------------------------------- |
| `react` / `react-dom` 19              | UI 运行时                 | MIT                   | 活跃，Meta 主导            | 视图层与状态层分离，端口不变即可换渲染层                         |
| `zod` 4                               | 运行时校验与类型推导      | MIT                   | 活跃                       | schema 与工厂分离，可换 valibot/arktype，代价为全部 schema 文件  |
| `sql.js` 1.12                         | 浏览器内 SQLite（WASM）   | MIT                   | 稳定，更新较慢             | 已在 `SqlDriver` 之后；换 OPFS/wa-sqlite 只改一个驱动文件        |
| `@vitejs/plugin-react` / `vite` 7     | 构建                      | MIT                   | 活跃                       | 纯构建期，无运行时耦合                                           |
| `vitest` 3                            | 测试                      | MIT                   | 活跃                       | 测试与实现同目录，可迁移                                         |
| `typescript` 5.6+                     | 类型系统                  | Apache-2.0            | 活跃                       | —                                                                |
| `node:sqlite`（Node 内置）            | 桌面/服务端 SQLite        | Node 许可证（MIT 类） | 随 Node 发布，实验性 API   | 已封装在驱动后                                                   |
| `libsodium-wrappers-sumo` 0.8.4       | 认证加密、sealed box、KDF | ISC                   | 活跃（libsodium 官方绑定） | 已隔离在 `packages/crypto/src/sodium.ts` 单文件入口              |
| `@scure/bip39` 2.4                    | 恢复短语（24 词）编解码   | MIT                   | 活跃，audited              | 只用于短语 ↔ 主密钥，替换需保持 24 词/256 位语义                 |
| `@simplewebauthn/server` 14.1         | WebAuthn 断言校验         | MIT                   | 活跃                       | 只在 `apps/sync-server/src/auth.ts` 出现，换库改一个文件         |
| `@simplewebauthn/browser` 14.0        | WebAuthn 仪式（浏览器）   | MIT                   | 活跃                       | 只在 `packages/identity/src/passkey-browser.ts` 出现             |
| `hono` 4.13 + `@hono/node-server` 2.1 | 同步服务 HTTP 层          | MIT                   | 活跃                       | 路由是薄适配，可换 Fastify/Express 甚至 `node:http`              |
| `katex` 0.18.11                       | 数学公式行内渲染          | MIT                   | 活跃                       | 只做"读得懂"级排版；版本被 Tiptap 的 peer 范围钉在 0.18，见 §2.6 |

> 这张表只列**主要**运行时依赖，不是完整清单——Notes 的 16 个 `@tiptap/*`、`lowlight`、
> `dompurify`、`i18next` 与 `@excalidraw/excalidraw` 记在 §2.6。
> `@codemirror/*` 的 7 个包已于 WP6-C2b（`c4cea7f`）删除，原因与替代方案见 §2.4；
> `@lezer/highlight` 是 `lang-markdown` 的传递依赖，随 CodeMirror 一起离开；代码块高亮现在走 `lowlight`（highlight.js）。

| `webcrypto`（浏览器内置） | 包裹 Web 端密钥（AES-GCM） | 标准（W3C） | 随浏览器发布 | 只用在 `EncryptedVault`，非安全上下文时明确失败而非降级 |
| Chromium 虚拟认证器（CDP `WebAuthn`） | 浏览器 passkey E2E | 见 Chromium 许可 | 随 Playwright 安装 | 只用于测试，不参与分发 |

开发依赖（ESLint / Prettier / typescript-eslint / globals / tsx / `@levischuck/tiny-cbor`）均为 MIT，`@playwright/test` 与 Playwright 浏览器为 **Apache-2.0**，属工具链或测试替身，不影响分发。

**本工作包没有新增任何运行时依赖。** 浏览器集成只用到已有依赖的既有能力：`@simplewebauthn/browser`（早已在 `@stream/identity`）、`@stream/sync/service`（自研门面）、浏览器内置 WebCrypto 与 IndexedDB。唯一新增的是测试依赖 `@playwright/test` 1.65，它只在 `npm run test:e2e` 时出现。

**为什么是 Playwright 而不是 Puppeteer / Cypress**：

- WebAuthn 需要 CDP 的 `WebAuthn` 域（虚拟认证器）。Playwright 暴露 `context.newCDPSession`，可以直接 `WebAuthn.addVirtualAuthenticator`，无需额外插件。
- 一个配置文件里能同时声明两个 `webServer`（中继 + Vite），启动顺序与健康等待都由它管，省掉一套自制的进程编排脚本。
- 跨浏览器（Chromium/Firefox/WebKit）同一套 API；当前只启用 Chromium，因为虚拟认证器依赖 CDP，Firefox/WebKit 的对应能力不稳定。
- 代价：首次需下载浏览器（约 150 MB），CI 上要多一步 `npx playwright install --with-deps chromium`。

**加密库为什么是 libsodium 而不是 `@noble/*`**：`@noble` 是纯 JS、无 WASM、体积小，但我们需要 XChaCha20-Poly1305、sealed box、`crypto_kdf`（BLAKE2b）、`crypto_auth`，以及一份经过长期审计的实现。libsodium 的 WASM 构建在浏览器与 Node 上是同一份代码，测试与生产行为一致；代价是加载约 300 KB WASM。若将来包体成为瓶颈（移动端），退出路径是把 `sodium.ts` 换成 `@noble/ciphers` + `@noble/curves` + `@noble/hashes` 组合，`packages/crypto` 之外的代码不需要改动。

**没有引入的东西同样重要**：没有状态管理库、没有 UI 组件库、没有 CSS 框架、没有路由库、没有日期库、没有 HTTP 客户端库、没有 ORM。当前规模下这些都由标准 API 或几十行代码覆盖，引入它们的集成与升级成本高于收益。这不表示永远不用——达到阈值时重新评估（见第 4 节）。

### 2.1 安全审计记录：fast-xml-parser 4.5.7 → 5.12.1

`npm audit` 曾在生产依赖里报出 1 个 moderate：`fast-xml-parser` 的两条公告——`XMLValidator` 属性扫描的二次方复杂度（moderate），以及扫描未闭合 stop-node 标签的二次方 CPU 消耗（low）。触发者是**外部不可信 XML**（用户订阅的 feed），所以即使是 DoS 级也值得处理。

处理与判断：

- 我们只使用 `XMLParser`，**没有调用 `XMLValidator`**，所以 moderate 那条在本代码路径上不可达；low 那条在解析路径上可达，恶意 feed 可以让解析卡住。
- 升级到 5.12.1 后 `npm audit --omit=dev` → `found 0 vulnerabilities`，`parse.test.ts` 15 个用例全绿（含畸形样本）。
- 代价：v5 把实现拆成多个包，依赖面从 1 个变成 7 个（`@nodable/entities`、`fast-xml-builder`、`is-unsafe`、`path-expression-matcher`、`strnum`、`xml-naming`），全部 MIT、体积很小，但其中几个较新、生产用例少。这是一次**用依赖数量换安全修复**的取舍，记录在此以便后续复核。
- 退出策略不变：`packages/feeds` 只有 `parse.ts` 一个文件依赖它，换实现不影响领域模型；`parse.test.ts` 就是迁移验收。

### 2.2 桌面端依赖（2026-12，本工作包新增）

桌面端第一次引入 **Rust 依赖**。它们只被 `apps/desktop/src-tauri` 使用，**不进任何 Web 产物**，
因此不影响浏览器分发体积，也不改变 Web 的供应链。

| 依赖                             | 用途                                         | 许可证           | 维护状态                | 退出策略                                                             |
| -------------------------------- | -------------------------------------------- | ---------------- | ----------------------- | -------------------------------------------------------------------- |
| `tauri` 2                        | 桌面外壳、WebView2 宿主、IPC                 | MIT / Apache-2.0 | 活跃，Tauri 基金会      | 七个命令即全部耦合面；换外壳只重写 `commands.rs`                     |
| `tauri-plugin-dialog` 2          | 备份「另存为」原生对话框                     | MIT / Apache-2.0 | 官方插件，随 Tauri 发布 | 只有一个调用点（`save_backup`）                                      |
| `tauri-plugin-single-instance` 2 | 单实例，防止两进程写同一库                   | MIT / Apache-2.0 | 官方插件                | 同上；也可用命名互斥体自写，约 30 行                                 |
| `keyring` 3（`windows-native`）  | 系统钥匙串（凭据管理器），只存 32 字节根密钥 | MIT / Apache-2.0 | 活跃，跨平台统一 API    | 已在 `KeychainPort` 之后；换 DPAPI 或 macOS Keychain 只改 `vault.rs` |
| `aes-gcm` 0.10（RustCrypto）     | 密钥库的 AEAD                                | MIT / Apache-2.0 | 活跃，RustCrypto 组织   | 只用在 `vault.rs`；格式带版本号，换实现必须保留旧版本解密路径        |
| `rand` 0.8                       | 根密钥与 nonce 的随机数                      | MIT / Apache-2.0 | 活跃                    | 只取 `thread_rng`；可由 `getrandom` 直接替代                         |
| `serde` / `serde_json` 1         | 命令参数与错误序列化                         | MIT / Apache-2.0 | 事实标准                | —                                                                    |
| `base64` 0.22                    | 数据库字节过 IPC                             | MIT / Apache-2.0 | 活跃                    | 换原生驱动后这条路径整体删除（ADR-0019）                             |

前端新增一个：`@tauri-apps/api` 2（MIT / Apache-2.0，约 20 KB），只提供 `invoke`。

WP10-A1 图标试装复用已安装的 `@tauri-apps/cli` 2.13.0（MIT / Apache-2.0，官方活跃维护），通过 `tauri icon` 生成标准尺寸。实测六帧 ICO 均可进入 Windows EXE 与 NSIS 安装包，专用光学帧沿用用户原稿。源码与验证见 [WP10_A1_ICONS.md](WP10_A1_ICONS.md)。此次没有新增依赖。
**没有**自己拼 `window.__TAURI_INTERNALS__`：那是官方 API 的私有实现细节，自己对接会在小版本升级时静默失效。

**为什么是 `keyring` 而不是手写 Credential Manager FFI**：`keyring` 是跨平台统一 API 的成熟实现
（Windows 走 `CredWrite`/`CredRead`，macOS 走 Keychain，Linux 走 Secret Service），
把平台差异收在一个 crate 里。手写 `windows` crate 绑定要多写约 200 行 unsafe 代码，
且没有任何测试能证明它比库更对。风险在我们的错误映射，不在 API 调用——所以测试重点放在
`KeychainPort` 的契约上（见 `vault-keychain.test.ts`）。

### 2.2.1 打包工具链（不是仓库依赖，但随产物分发）

NSIS 与它的 Tauri 插件**不参与运行时**，只在构建机上生成安装器。它们仍然要登记，
因为最终用户拿到的是它们的输出，许可证声明必须能被追溯。

| 组件                        | 版本   | 来源                                    | 许可证                               | 退出策略                                                          |
| --------------------------- | ------ | --------------------------------------- | ------------------------------------ | ----------------------------------------------------------------- |
| NSIS                        | 3.13   | SourceForge 官方项目（`nsis-3.13.zip`） | zlib/libpng；LZMA 模块为 CPL 1.0     | 换打包格式（MSI/WiX 或 MSIX）会重写安装/升级/卸载语义             |
| `nsis_tauri_utils.dll`      | 0.6.1  | Tauri 官方 release 资产                 | Apache-2.0 / MIT（随包 `LICENSE_*`） | 官方安装模板依赖它的 `RunAsUser` / `SemverCompare` / `StrReplace` |
| `tauri-bundler`（CLI 内置） | 2.11.0 | crates 镜像取源码读常量                 | MIT / Apache-2.0                     | 版本随 `@tauri-apps/cli` 固定                                     |

三者都由 `tauri-bundler` 在构建时按**源码里写死的哈希**校验：NSIS zip 为 SHA-1
`DB14F8AF…9B8E`，插件 zip 为 SHA-256 `83AEDE92…DB96`，插件内三个 DLL 另有各自的 SHA-256。
本机实测：从官方 SourceForge 取得的 zip 与该 SHA-1 逐字节一致；插件包经代理取回后被本机
Defender 判为可疑并拒绝读取，处理方式是**不落盘做流式哈希校验**（结果与固定值一致），
再在内存中解包、逐个 DLL 校验后写盘——没有添加任何杀软排除项，也没有执行来源不明文件。

许可证义务：分发安装包时需随附 NSIS 的 `COPYING`（zlib/libpng 要求保留版权与许可声明）。
本仓库不修改 NSIS 源码，插件使用未修改的官方二进制。

**没有引入的东西**：没有 `rusqlite`（见 ADR-0019，暂缓）、没有 `notify`（文件监听）、没有 `tauri-plugin-store`
（与 SQLite 存储重复）、没有自己写 AEAD（用 `aes-gcm`，见 ADR-0021）。
（`reqwest` 已随 World 抓取能力引入——桌面端需要真实 HTTP 抓取 feed，见 §3.4；它带进 tokio + rustls，
只用于 `fetch_feed` 命令，见 ADR-0026。）

### 2.3 开发依赖审计：`tinypool`（已知，未修）

2026-12 复跑全量 `npm audit`（含 devDependencies）报出 3 条：`tinypool` 的原型污染导致 RCE
（2 critical + 1 moderate）。它是 `vitest` 的传递依赖，**dev-only，不随产品发布**。

- `npm run security`（`--audit-level=high --omit=dev`）仍是 `found 0 vulnerabilities`，这是发布门禁。
- 修复需要 `vitest` 3 → 5 的破坏性升级。**不在桌面端工作包里顺手做**：那会把 219 个测试的
  基线变动和桌面端改动混进同一个提交，出问题时无法二分。
- 记为独立任务（见第 7 节），触发条件：下一次依赖复核，或 vitest 5 稳定后。

WP8-E 复核（2026-12-19）：隔离修复候选的官方 registry 审计生产依赖为 0 项，全量为 3 个受影响包（2 critical、1 moderate）。这 3 个包是 `tinypool@1.1.1`、`vitest@3.2.7` 和 `@vitest/mocker@3.2.7`，涉及 4 条不同 GHSA，其中 Vitest 的一条公告同时影响 mocker。完整记录见 [SECURITY_AUDIT.md](SECURITY_AUDIT.md)。Vitest v4 已移除 tinypool，公告修复范围要求至少复核 4.1.12；npm 本次建议 5.1.2。两者均须在独立候选验证 Node 22/24、worker 隔离及真实同步测试。本轮保留现有测试版本，等待 F 的稳定基线，未使用跨 major override。

### 2.4 笔记编辑器依赖（CodeMirror 6，**已被 ADR-0028 取代**）

> **状态：已移除（WP6-C2b，2026-12-09）。** Notes 第一阶段把 `textarea` 换成 CodeMirror 6；
> WP6-C1 又把编辑表面换成 Tiptap + `@tiptap/markdown`（ADR-0028），CodeMirror 的
> `notes/editor.tsx`、`notes/math.ts` 成为无人引用的孤儿模块。C2b 删除了这两个模块、下表全部
> 8 个依赖，以及 `styles.css` 里 90 行失效规则（`.note-editor` / `.cm-*` / `.editor__*`）。
> 保留本节是因为"为什么当初选它、为什么后来换掉"仍值得读；**下面这张表不再是当前依赖**。

当时的取舍（2026-12）：只进 Web 产物（`apps/web`），不进桌面 Rust 侧，也不改变同步/加密的供应链。

| 依赖（已移除）                      | 当时的用途                       | 许可证 | 退出策略                                      |
| ----------------------------------- | -------------------------------- | ------ | --------------------------------------------- |
| `@codemirror/state` / `view`        | 编辑器状态与视图内核             | MIT    | 源码即纯文本，换内核只删 `notes/editor.tsx`   |
| `@codemirror/language` / `commands` | 语法树、bracketMatching、快捷键  | MIT    | 同上                                          |
| `@codemirror/lang-markdown`         | Markdown 增量解析与高亮          | MIT    | 同上                                          |
| `@codemirror/language-data`         | 代码块按 fence 语言高亮          | MIT    | 语言包是**动态 import**，不进主包             |
| `@codemirror/autocomplete`          | `[[Title]]` 内部链接补全         | MIT    | 补全逻辑在 `notes/links.ts`，纯函数可独立测试 |
| `@lezer/highlight`                  | 高亮样式（`lang-markdown` 传递） | MIT    | 传递依赖                                      |
| `katex`                             | `$…$`/`$$…$$` 行内数学渲染       | MIT    | 仍在用，现由 Tiptap 数学扩展驱动              |

**退出策略被验证了**：当时写的"换内核只删 `notes/editor.tsx`"确实成立——C2b 删除后，
`tsc`、484 项测试、14 项 E2E 全绿，没有一行业务代码需要改。这是"编辑表面与存储格式分离"
这个决定最实在的回报。

**为什么是 CodeMirror 6 而不是 ProseMirror/Tiptap/Milkdown**：这些是 WYSIWYG 路线，以**私有
JSON 文档树**为存储（见 ADR-0024 与 §3.1）。Markdown 作为规范存储要求正文永远是纯文本，
WYSIWYG 的"所见即所得"要以"存储格式被编辑器锁定"为代价，且导出纯 Markdown 是一次可能有损的
序列化。CodeMirror 只有一个职责——把文本编辑好——数学、链接、附件引用都是我们可控的扩展点。

**体积代价（如实记录）**：主包从约 1,133 KB 涨到约 1,997 KB（gzip 379 → 664 KB），净增约
280 KB gzip，来自 CodeMirror 内核 + Markdown + KaTeX。`language-data` 的几十个语言包已由
Vite 动态拆分（按需加载，不进主包）。后续若体积成为门槛，退出路径是把编辑器 `React.lazy`
懒加载出主包（只在打开 Notes 时下载），存储格式与领域模型不受影响。

**为什么是 KaTeX 而不是 MathJax**：KaTeX 同步渲染、无异步重排，适合"输入即替换"的行内场景；
体积与依赖面更小。我们只需"读得懂"级排版，不需要 MathJax 的完整 TeX 语义树。

### 2.5 World 抓取与安全渲染依赖（2026-12，本工作包新增）

World 第一阶段新增两类依赖：Web 侧的 HTML 安全渲染（DOMPurify），桌面 Rust 侧的 HTTP 抓取
（reqwest）。两者只服务于「抓 feed → 渲染正文」，不触碰同步/加密供应链。

| 依赖                     | 用途                                           | 许可证           | 退出策略                                                    |
| ------------------------ | ---------------------------------------------- | ---------------- | ----------------------------------------------------------- |
| `dompurify` 3.5.1        | 渲染外部 `content_html` 前剥离脚本/事件/iframe | Apache-2.0       | `world/sanitize.ts` 是唯一入口，换 sanitize-html 只改这一处 |
| `reqwest` 0.13（rustls） | 桌面端 `fetch_feed` 发 HTTP 请求               | MIT / Apache-2.0 | 只在 `feed.rs` 使用；换 hyper/ureq 不影响领域模型           |
| `url` 2                  | Rust 侧解析/校验 feed URL（SSRF 防护）         | MIT / Apache-2.0 | 纯函数，可独立测试                                          |
| `httpdate` 1             | 解析 `Last-Modified` HTTP 头                   | MIT / Apache-2.0 | 单一职责，易替换                                            |

**为什么 reqwest 而不是纯 Rust 手写 HTTP**：桌面端需要真实的 feed 抓取能力（不受浏览器 CORS
约束），且 SSRF 防护必须在可信边界（Rust 侧）强制。reqwest 带进 tokio + rustls，但只用于
`fetch_feed` 命令（ADR-0026）；`rustls-native-certs` 用系统根证书，避免内置证书集。

**为什么 DOMPurify 而不是 sanitize-html**：DOMPurify 是浏览器原生 `DOMParser` 之上的白名单
清理，无需引入 HTML 解析器（sanitize-html 依赖 `htmlparser2`）；Web 产物直接可用，测试环境用
jsdom 补 `window`，生产 bundle 不引入 jsdom。

### 2.6 Notes 块编辑器依赖（2026-12，WP6-C1 新增）

| 依赖                                    | 版本             | 许可证 | 用途                                       | 体积（安装） |
| --------------------------------------- | ---------------- | ------ | ------------------------------------------ | ------------ |
| `@tiptap/core` / `pm` / `react`         | 3.35.2           | MIT    | 编辑器内核与 React 绑定                    | 约 4 MB      |
| `@tiptap/starter-kit`                   | 3.35.2           | MIT    | 基础节点与标记                             | —            |
| `@tiptap/markdown`                      | 3.35.2           | MIT    | Markdown ⇄ 文档树（`marked` 驱动）         | —            |
| `@tiptap/extension-table`               | 3.35.2           | MIT    | 表格 + Markdown 双向                       | —            |
| `@tiptap/extension-list` / `task-*`     | 3.35.2           | MIT    | 任务列表 + Markdown 双向                   | —            |
| `@tiptap/extension-mathematics`         | 3.35.2           | MIT    | 行内/块级公式（KaTeX）                     | —            |
| `@tiptap/extension-code-block-lowlight` | 3.35.2           | MIT    | 代码块高亮                                 | —            |
| `@tiptap/extension-image`               | 3.35.2           | MIT    | 图片节点（本仓库扩展为可解析 `stream://`） | —            |
| `@tiptap/extension-drag-handle-react`   | 3.35.2           | MIT    | 块拖拽手柄                                 | —            |
| `@tiptap/suggestion`                    | 3.35.2           | MIT    | `/` 菜单的匹配与键盘                       | —            |
| `@tiptap/extension-node-range`          | 3.35.2           | MIT    | 块级选区（WP6-C3 起为直接依赖）            | —            |
| `@tiptap/extensions`                    | 3.35.2           | MIT    | Placeholder / UndoRedo / TrailingNode      | —            |
| `lowlight`                              | 3.3.0            | MIT    | highlight.js 的 AST 封装（common 语言集）  | 约 1 MB      |
| `i18next` / `react-i18next`             | 27.2.11 / 18.0.3 | MIT    | 界面双语                                   | 约 640 KB    |
| `@excalidraw/excalidraw`                | 0.18.1           | MIT    | 白板（懒加载）                             | **53 MB**    |

**三件必须记住的事**

1. **KaTeX 从 0.19.1 降到 0.18.11。** `@tiptap/extension-mathematics@3.35.2` 的 peer 范围是
   `^0.16.4 || ^0.17.0 || ^0.18.0`。渲染 API 未变，`apps/web/src/notes/math.ts` 的测试仍通过；
   记录在此是因为「为什么不是最新版」以后一定会被再问一次。
2. **React 必须单份（19.3.1）。** Excalidraw 的 radix 依赖把 React 18 带进了依赖树，与应用的
   React 19 并存时所有 hook 报 "invalid hook call"，页面白屏。修法：根 `package.json`
   `overrides` 锁定 `react` / `react-dom`，并在 `apps/web/vite.config.ts` 配 `resolve.dedupe`。
   这是运行时故障，不是预防性配置。
3. **Excalidraw 的体积必须隔离。** 53 MB 安装体积（含 mermaid、cytoscape 等图表依赖），
   只在 `#/canvas/<nodeId>` 路由懒加载；笔记里的白板预览用保存时生成的 SVG，不加载 Excalidraw。

构建影响（2026-12 实测）：主包 1,133 → 686 kB（gzip 169 kB），编辑器 chunk 165 kB，
KaTeX 261 kB，Excalidraw 与其依赖在独立 chunk。首屏没有变重。

**安全审计结果（2026-12-08 初次审计 → 2026-12-09 修复后复测）：12 条（9 high / 1 moderate / 2 low）→ 0 条。**
全部在 Excalidraw 的 mermaid 依赖链里，没有一条来自 Tiptap / i18next / lowlight。

| 链路                                                                                                    | 问题                             | 可达性                                            | 修复方式                                                     |
| ------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------- | ------------------------------------------------------------ |
| `@excalidraw/excalidraw → @excalidraw/mermaid-to-excalidraw → mermaid → langium/chevrotain → lodash-es` | 代码注入 / 原型污染（high）      | 只在白板路由加载；mermaid 仅用于「Mermaid 转图」  | `@excalidraw/mermaid-to-excalidraw` 覆盖到 `3.6.0`，整链消失 |
| `@excalidraw/* → nanoid`                                                                                | 非安全生成器可无限循环（high）   | 同上，Excalidraw 内部 id 生成                     | 随上一条消失；另加 `nanoid@3.3.20` 兜底覆盖                  |
| `mermaid → katex`                                                                                       | 原型污染可绕过 trust 限制（low） | mermaid 的公式渲染，本产品不使用                  | 随 mermaid 链消失                                            |
| 本项目直接依赖 `katex@0.18.11`                                                                          | 同上（low）                      | 笔记公式；0.19 修复，但 Tiptap 数学扩展 peer 限制 | `overrides` 提到 `^0.18.11`（该线已回补修复）                |

**处理状态：已修复，`npm run security` → `found 0 vulnerabilities`。**
`npm audit fix` 在本环境仍不可用（registry 返回 `400 Invalid package tree`），因此改用根
`package.json` 的 `overrides` 定点替换 + `@excalidraw/mermaid-to-excalidraw` 降级，把整条
mermaid/langium/chevrotain/lodash 依赖链从树里移除——这同时让 `dist` 从 41 MB 降到 28 MB。

代价与残留风险（完整记录见 `docs/SECURITY_AUDIT.md`）：

1. **覆盖需要维护**。上游 Excalidraw 升级后要复查 `overrides` 是否仍有必要，不能一直挂着。
2. **`@excalidraw/mermaid-to-excalidraw@3.6.0` 未经上游验证**。它是 Excalidraw 0.18.1 声明的
   旧版本，白板回归测试（创建 → 绘制 → 保存 → 预览 → 重开）通过，但「Mermaid 转图」按钮
   属于 Excalidraw 内置 UI，本产品不暴露该入口，因此这条路径实际不可达。
3. **devDependencies 仍有 `tinypool` 告警**（2 critical + 1 moderate）。它只在 vitest 的 worker
   进程里，不进发布产物；`npm run security` 用 `--omit=dev` 是发布门禁口径，这一点在
   `SECURITY_AUDIT.md` 里单列，不假装它不存在。

## 3. 领域调研

### 3.1 笔记编辑（Notes）

| 方案                             | 许可证                        | 适配度                                        | 结论                                                                                 |
| -------------------------------- | ----------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------ |
| 纯 `textarea` + Markdown 源文    | —                             | 零依赖，但数学/代码/链接无渲染                | **已替换**：被 CodeMirror 6 取代（本工作包）                                         |
| CodeMirror 6                     | MIT                           | 适合 Markdown 源码编辑、增量解析、大文档      | ~~**采用**（ADR-0024）~~ **已被 ADR-0028 取代**：编辑表面改为 Tiptap 块编辑器        |
| ProseMirror                      | MIT                           | 所见即所得的强基础，但需要自己写 schema 与 UI | **不采用**：WYSIWYG 以私有文档树为存储，与 Markdown 规范存储冲突                     |
| Tiptap                           | MIT（核心）/ 商业（部分扩展） | 基于 ProseMirror 的封装，生态好               | ~~**不采用**~~ **后来采用**（ADR-0028）：实际引入的 `@tiptap/*` 与 lowlight 全部 MIT |
| Milkdown                         | MIT                           | Markdown 原生 + ProseMirror                   | **不采用**：双层内核，Markdown 保真取决于插件实现，依赖面翻倍                        |
| Lexical                          | MIT                           | Meta 主导，性能好，生态较新                   | **待验证**：若将来需要块级富文本，可重新评估                                         |
| Yjs / Automerge / Loro（协同层） | MIT（需复核版本）             | 解决「同一段文字并发编辑」                    | **计划**：只在正文层接入，不进入领域模型                                             |

**关键判断（已落地，且换了两次编辑表面仍然成立）**：编辑表面可换，**存储格式必须稳**。`Note.text` 保持 Markdown 原文——先是 CodeMirror（ADR-0024），现在是 Tiptap 块编辑器（ADR-0028），两次都没有迁移数据；`[[Title]]` 是输入简写，磁盘上是普通 Markdown 链接。数学公式在不聚焦时由 KaTeX 渲染，聚焦时是源码，两者从不同时出现。

### 3.2 阅读与订阅（World）

| 方案                                  | 许可证     | 适配度                                    | 结论                                                                                 |
| ------------------------------------- | ---------- | ----------------------------------------- | ------------------------------------------------------------------------------------ |
| `fast-xml-parser` 5.12.1              | MIT        | 成熟的 XML 解析，覆盖 RSS/Atom 的畸形输入 | **采用**：已替换自研 XML 扫描（见 3.9 与 4.1 的安全升级记录）                        |
| `feed-extractor`（Extractus）         | MIT        | 直接产出归一化的 feed 对象                | **待验证**：需核对 Atom 与 JSON Feed 覆盖面                                          |
| `rss-parser`                          | MIT        | 使用广泛，API 简单                        | **待验证**：历史上对命名空间与畸形 feed 的宽容度一般                                 |
| `sanitize-html` / DOMPurify           | MIT        | 清理 `content_html`，防 XSS               | **采用**：DOMPurify 3.5.1 已接入（`world/sanitize.ts` + 9 个测试），jsdom 仅测试环境 |
| Readability（`@mozilla/readability`） | Apache-2.0 | 把网页正文抽出来                          | **待验证**：只在「Universal Capture 单条抓取」里用，不做站点爬取                     |
| RSSHub                                | MIT        | 把无 feed 的站点转成 feed                 | **不采用为核心**：可用作连接器的外部实现，但作为核心依赖会把稳定性绑在第三方部署上   |

**边界（产品已锁定）**：不做任意站点抓取作为核心能力。因此 Readability/RSSHub 只出现在「用户显式触发的单条/单源」路径，且失败必须可见。

### 3.3 知识空间与白板（Library）

| 方案                                   | 许可证                                                                 | 适配度                                                | 结论                                                   |
| -------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------ |
| Excalidraw（`@excalidraw/excalidraw`） | MIT                                                                    | 白板场景成熟，数据是 JSON（`elements`），可存原始数据 | **计划**：白板载荷的首选；需验证嵌入成本与数据可迁移性 |
| tldraw                                 | **源码可见，非 OSI 开源**（生产环境需 license key；免费/商业授权分层） | 交互质量高，但许可证与 Stream 的开放分发冲突          | **不采用**：许可证风险不可接受                         |
| tldraw sync                            | 同上                                                                   | 服务端权威模型，与本地优先不一致                      | **不采用**                                             |
| React Flow / Svelte Flow               | MIT                                                                    | 节点图编辑，适合「关系图」而非自由白板                | **待验证**：知识图谱视图可考虑                         |
| 自研 Canvas 渲染                       | —                                                                      | 完全可控但工作量大                                    | **暂不**：先复用                                       |

**关键判断**：白板的 `document` 存编辑器原始 JSON（`Canvas.document`），导出图片是附加产物。这意味着将来换白板引擎只需写迁移器，而不是丢失内容。

### 3.4 同步与冲突

| 方案                            | 许可证                         | 适配度                                                   | 结论                                                |
| ------------------------------- | ------------------------------ | -------------------------------------------------------- | --------------------------------------------------- |
| Yjs                             | MIT                            | 文本/结构的强 CRDT，生态最广（y-indexeddb、y-websocket） | **计划**：正文协同层                                |
| Automerge                       | MIT                            | 通用 JSON CRDT，历史完整，二进制体积较大                 | **待验证**：适合需要完整历史的场景                  |
| Loro                            | MIT                            | 较新的 Rust/WASM CRDT，性能好，API 现代                  | **待验证**：生态成熟度需实测                        |
| ElectricSQL / PowerSync / Realm | 各异（部分 Apache-2.0 / 商业） | 端到端同步方案，但与我们的领域模型强绑定                 | **不采用**：把合并语义交给外部产品，退出成本高      |
| 自研 op log + 字段级 LWW        | —                              | 完全贴合领域模型，390 行核心代码，120 个测试             | **自研（已实现）**，见 3.9                          |
| 自研 E2EE 批次信封 + 密钥环     | —                              | 服务端零知识，符合本地优先与「不做云数据库解决同步」     | **自研（已实现）**，见 `SYNC_OPEN_SOURCE_REVIEW.md` |

**为什么不全盘交给 CRDT 库**：CRDT 解决的是「同一份文档的并发编辑」，而我们的大量冲突是**元数据与归属**（谁在哪个空间、排序位置、是否已读）。用文档 CRDT 承载整个库会导致：状态体积膨胀、查询需要全量加载、与服务端存储耦合。**分层**才是可持续的答案：元数据用字段级 LWW，正文用 CRDT 文本。

**为什么同步服务端没有选现成的 local-first 平台**：ElectricSQL、PowerSync、CouchDB/PouchDB 复制、Replicache/Zero 的共同前提是**服务端能看到明文**（或至少能看到行的语义）。我们的威胁模型要求中继方只搬运密文，加密在客户端完成；而这些平台的加密要么不支持，要么把密钥交给服务端管理，正好破坏威胁模型。因此服务端只做「认证、设备名册、密文批次与密文 blob 的存取」，合并语义完全留在客户端——这也是 `apps/sync-server` 里**没有一行密码学代码**的原因（有测试静态扫描源码来强制这条约束）。

### 3.5 搜索

| 方案                    | 许可证                  | 适配度                           | 结论                                                     |
| ----------------------- | ----------------------- | -------------------------------- | -------------------------------------------------------- |
| SQLite FTS5             | SQLite（公共领域）      | 与现有存储同源，无需额外索引服务 | ~~**计划（首选）**~~ **不可用**：sql.js 只编译 FTS3/FTS4 |
| MiniSearch              | MIT                     | 纯前端、体积小、API 简单         | **待验证**：作为 FTS5 不可用时的备选                     |
| Orama                   | Apache-2.0（需复核）    | 功能全（模糊、向量）             | **待验证**                                               |
| FlexSearch              | Apache-2.0              | 性能好                           | **待验证**                                               |
| Meilisearch / Typesense | MIT / GPL-3.0（服务端） | 需要独立服务，引入运维成本       | **不采用**：违背零运维目标                               |

~~优先 FTS5：它是 SQLite 的一部分，与 op log 同库同事务，不需要第二套索引一致性维护。~~

> **2026-12 更正**：这条前提不成立。Web 与桌面都用 sql.js，它只编译了 FTS3/FTS4；
> `CREATE VIRTUAL TABLE … USING fts5` 直接报 `no such module`。FTS3/4 对中文是整段一个 token，
> 而 trigram 要求查询 ≥3 字符——「学习」「笔记」这类 2 字词全部落空。
> **实际采用**（WP6-C2c）：`note_search` 派生表存归一化文本 + `instr()` 扫描，10 万条 37.6 ms。
> 结论见 `DATA_MODEL.md` §7 与 `ROADMAP.md` 的搜索能力边界。

### 3.6 多媒体与文件

| 能力             | 方案                                | 许可证            | 结论                                             |
| ---------------- | ----------------------------------- | ----------------- | ------------------------------------------------ |
| 附件字节存储     | 内容寻址 + 平台文件系统             | —                 | **自研接口**，实现用平台能力                     |
| 浏览器文件持久化 | OPFS / File System Access API       | 标准              | **计划**                                         |
| 音频/视频播放    | 原生 `<audio>` / `<video>`          | 标准              | **采用**                                         |
| 图片处理         | `sharp`（服务端）/ Canvas（客户端） | Apache-2.0 / 标准 | **待验证**：按需                                 |
| 播客元数据       | 已有 Feed 解析 + `itunes:` 命名空间 | —                 | **自研适配**，属于解析层                         |
| 富文本清理       | DOMPurify / sanitize-html           | MIT               | **采用**：DOMPurify 3.5.1（`world/sanitize.ts`） |

### 3.7 数据库与持久化

| 方案                                           | 许可证                      | 结论                                                       |
| ---------------------------------------------- | --------------------------- | ---------------------------------------------------------- |
| SQLite（`node:sqlite` / `sql.js` / wa-sqlite） | 公共领域 / MIT / Apache-2.0 | **采用**：单一文件、事务、可导出、可迁移                   |
| IndexedDB（原生）                              | 标准                        | **采用**：只存快照 blob，不做业务查询                      |
| PouchDB / RxDB                                 | Apache-2.0                  | **不采用**：自带同步模型与我们的 op 语义重叠，抽象侵入领域 |
| ElectricSQL                                    | Apache-2.0                  | **不采用**：Postgres 中心化，与本地优先冲突                |
| Dexie                                          | Apache-2.0                  | **待验证**：若 IndexedDB 访问变复杂可引入，当前原生足够    |

### 3.8 身份与安全

| 能力       | 方案                                               | 结论                                                                            |
| ---------- | -------------------------------------------------- | ------------------------------------------------------------------------------- |
| 登录       | WebAuthn / passkey（`@simplewebauthn/*`）          | **采用（已实现）**：无密码，服务端只存公钥与计数器                              |
| 端到端加密 | libsodium（XChaCha20-Poly1305 / sealed box）       | **采用（已实现）**：空间密钥环 + 密文 op 批次 + 密文 blob，见 ADR-0011          |
| 恢复短语   | `@scure/bip39`（24 词，256 位）                    | **采用（已实现）**：短语即主密钥编码，不是口令；不参与任何在线校验              |
| 密钥派生   | `crypto_kdf`（BLAKE2b）+ `crypto_box_seed_keypair` | **采用（已实现）**：epoch 0 与恢复密钥对都从主密钥确定性派生                    |
| 凭据存储   | 系统钥匙串（桌面）/ Web Storage（Web）             | **部分实现**：`SecretVault` 端口已有内存、Web Storage、文件三种实现             |
| JWT / 会话 | 不自研签发，用随机不透明 token + 服务端哈希        | **采用（已实现）**：见 `SYNC_SERVICE.md`；不引入 JWT 库（我们不需要无状态声明） |

**passkey 不是密钥管理。** 这是本条最重要的一句：passkey 证明「这是同一个账号的人类」，它不产生也不传递任何加密密钥——WebAuthn 的密钥对由认证器持有，用于签名，不能用来解密密文，也无法导出到另一台设备。E2EE 的密钥必须另建通道（sealed box 授权 + 恢复短语）。把两者混为一谈，是「看起来端到端加密、实际服务端能读」的常见来源。

### 3.9 我们自研了什么，为什么

| 模块                                              | 规模    | 为什么自研                                                                                | 替代方案与退出策略                                                                                     |
| ------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 序列化排序键（`order-key.ts`）                    | ~150 行 | 逻辑极简、无依赖、可测试；现成库多绑定特定后端                                            | 可替换为 `fractional-indexing`，只需保持 `orderKeyAfter` 签名                                          |
| HLC（`hlc.ts`）                                   | ~120 行 | 需要与领域 op 格式、SQLite 存储、测试注入时钟精确配合                                     | 无强绑定，可换 `hlc` 类库并转换编码                                                                    |
| 字段级合并（`merge.ts`）                          | ~170 行 | **核心领域语义**：删除优先级、冲突检测、快照格式都必须自己定义                            | 语义即产品，不打算替换；CRDT 只下沉到正文载荷                                                          |
| SQL 映射与 op 应用（`db/mapping.ts`、`apply.ts`） | ~300 行 | 表结构就是领域模型，ORM 会带来隐式行为与迁移黑箱                                          | 表结构清晰，可换 Kysely/Drizzle 作为查询构建器，不影响 op 语义                                         |
| Feed 解析（`feeds/parse.ts`）                     | ~230 行 | 首版为了零依赖与可控的畸形输入处理                                                        | **明确计划替换**：接入 `fast-xml-parser` + 归一化层，或整体换 `feed-extractor`；现有测试即迁移验收标准 |
| E2EE 批次信封（`sync/e2ee.ts`）                   | ~200 行 | 批次边界、AAD 绑定（account/device/seq 区间/epoch）就是我们的数据形状，通用库没有这个粒度 | 加解密调用全部走 `packages/crypto`；换加密库只改那个包                                                 |
| 密钥环与授权（`identity/space.ts`）               | ~250 行 | 多层密钥、epoch 轮换、封箱授权是**产品级安全语义**                                        | 无替代品；等价实现必须自己定义，见 ADR-0011 / 0014                                                     |
| 附件寻址（`sync/blobs.ts`）                       | ~150 行 | `HMAC(spaceKey, sha256)` 让同一文件在不同空间不可关联                                     | 可换 tus / S3 做传输，但寻址与加密保持自研，见 ADR-0013                                                |
| 同步客户端外壳（`sync/client.ts`）                | ~400 行 | 设备注册、加入码、授权、撤销轮换的编排，是本产品的流程                                    | 编排层薄，底层 HTTP/crypto 均可替换                                                                    |
| 同步中继服务（`apps/sync-server`）                | ~900 行 | 只需「认证 + 名册 + 密文存取」，托管平台会反向约束威胁模型                                | 路由是薄适配；换成 Postgres/对象存储只改 `db.ts`，见 ADR-0012                                          |

`feeds` 曾是最该被替换的一块：XML 解析是标准化能力，自研扫描器在 CDATA、命名空间、编码声明上会持续踩坑。这条替换已经完成，见 3.10。

### 3.10 已经完成的替换

`feeds` 的自研 XML 扫描器已换成 `fast-xml-parser`（§3.2 表格中标记为「采用」），归一化层仍是自研，因为 RSS/Atom/JSON Feed 的字段映射是产品语义。替换后 `parse.ts` 只保留"把解析结果映射成 `ParsedItem`"，不再处理 CDATA、命名空间与实体解码。

## 4. 重新评估的触发条件

出现以下情况时，必须重新走一遍本节流程：

- 某模块的 bug 有 30% 以上来自「本可以复用的基础设施」。
- 自研模块超过 800 行，或维护者需要阅读实现才能使用它。
- 出现明确的用户可见能力缺口（协同编辑、PDF 标注、音视频转写）。
- 依赖的许可证或维护状态发生变化（如 tldraw 从「免费去水印」转为「生产需 license key」这类变更）。
- 包体或启动时间成为瓶颈。

## 5. 已否决候选的复核记录

| 候选                          | 否决理由                                                   | 何时重新考虑                       |
| ----------------------------- | ---------------------------------------------------------- | ---------------------------------- |
| tldraw                        | 非 OSI 开源，生产需 license key；sync 模型与本地优先不一致 | 许可证改为宽松开源，且可只用渲染层 |
| PouchDB / RxDB                | 自带复制模型，与字段级 LWW 重叠且不可局部替换              | 不再考虑                           |
| ElectricSQL                   | 需要 Postgres 中心，离线能力受限                           | 仅在放弃本地优先时                 |
| 微服务化同步网关              | 过早拆分，运维成本与复杂度不成比例                         | 单端点出现真实容量瓶颈时           |
| 通用 ORM                      | 隐式查询与迁移不透明，与 op 应用路径冲突                   | 查询复杂度显著上升时改评查询构建器 |
| CouchDB / PouchDB 复制协议    | 服务端可读明文；复制粒度是文档，与字段级 LWW 冲突          | 威胁模型放弃端到端加密时           |
| PowerSync / Replicache / Zero | 服务端权威查询 + 客户端缓存，E2EE 需服务端托管密钥         | 出现「必须服务端查询」的产品需求时 |
| Automerge 承载整个库          | 状态体积与查询方式不适配元数据；正文层仍可能采用           | 只在正文 CRDT 层评估（见 3.1）     |
| S3 / IPFS 作为附件存储        | 引入账号与运维复杂度；IPFS 的公开可寻址与私密附件冲突      | 单账号附件超过百 GB 时再评估       |
| tus 续传协议                  | 32 MB 单次上传内没必要；需要大文件续传时再引入             | 附件上限提升或移动网络下失败率高时 |

## 6. 引入新依赖的检查清单

每个候选在写入 `package.json` 之前必须回答（记录在 PR 或 ADR 中）：

1. **许可证**：是否允许当前与预期的分发方式？是否有 copyleft 传染到领域模型？
2. **维护状态**：最近一次发布、issue 响应、是否有单一维护者风险、是否有安全公告历史。
3. **社区**：使用者规模、是否有生产案例、文档质量。
4. **架构兼容**：是否要求中心服务器？是否要求特定存储？是否会侵入 `packages/core`？
5. **体积与性能**：包体、启动开销、对移动端的影响。
6. **集成成本**：需要写多少适配代码？是否需要在领域模型里加字段？
7. **升级成本**：是否有破坏性变更历史？版本策略？
8. **退出策略**：换掉它要改几个文件？数据能否导出？
9. **验证**：是否跑过真实原型（不是读 README）？结果记录在哪？
10. **重复检查**：仓库里是否已有同类实现？

## 7. WP6 选型补充（2026-12，WP6-A 研究结论）

WP6-A「竞品对标、能力盘点与重建方案」对下一批能力做了完整评估，结论登记在此（详细见 `docs/WP6_OPEN_SOURCE_LANDSCAPE.md` 与 `docs/WP6_TECHNICAL_DECISIONS.md`）：

- **块编辑器**：Tiptap（核心 MIT）为首选、Lexical（MIT）为备选、BlockNote（MPL-2.0，Markdown 有损）不选。核心约束仍是 ADR-0024「Markdown 为真相源」，块编辑器只做视图（`WP6_TECHNICAL_DECISIONS.md` D1/D2）。
- **白板**：确认 Excalidraw（MIT）为 `Canvas.document` 的首选载荷编辑器，存 `serializeAsJSON` 信封（§3.3 的「计划」落地为「采用，待原型验证」）。
- **搜索**：~~确认 SQLite FTS5 首选~~ **已证伪**——sql.js 无 FTS5；WP6-C2c 用扫描实现（能力等级 C2）。
- **图谱**：d3-force / force-graph（MIT）待原型验证，用于 Relation 可视化。
- **正文提取**：`@mozilla/readability`（Apache-2.0）用于「用户显式触发的单条/单源」正文提取。
- **国际化**：i18next + react-i18next（MIT），作为双语支持的基础设施（当前仓库无任何 i18n 框架）。

以上均为「待原型验证」状态，接入前须补齐 §6 检查清单并跑真实原型。

## 8. 下一批调研任务（Foundation 之后）

1. ~~用 `fast-xml-parser` + 归一化层替换 `feeds` 的自研扫描器~~ — **已完成**：`packages/feeds/src/parse.ts` 使用 `XMLParser`，`parse.test.ts` 的 15 个畸形样本即验收标准。版本与安全记录见 4.1。
2. 评估 CodeMirror 6 作为 Notes 编辑表面，验证 Markdown 往返无损。
3. Excalidraw 嵌入原型：验证 `Canvas.document` 能完整存取、可迁移、可离线。
4. Yjs 正文协同原型：验证与 op log 的分工边界（谁负责什么冲突）。
5. ~~SQLite FTS5 中文分词方案（需要额外分词器吗？成本多少？）~~ **已结案**：FTS5 不可用，改为扫描（WP6-C2c）。
6. ~~passkey 登录 + 端到端加密 op 批次的最小闭环~~ — **已完成（2026-12）**：结论见 `docs/SYNC_OPEN_SOURCE_REVIEW.md`、`docs/SECURITY.md` 与 ADR-0011 / 0012 / 0013 / 0014；实现为 `packages/crypto`、`packages/identity`、`apps/sync-server` 与 `packages/sync` 的 `e2ee` / `blobs` / `service` 三个子路径。

新的待办（同步基础设施之后）：

7. ~~**桌面钥匙串接入**：用 Tauri/系统能力替换 `FileVault` 的明文文件，验证 macOS Keychain / Windows DPAPI / libsecret 三平台的封装成本。~~ — **Windows 已完成（2026-12）**：`keyring`（凭据管理器）只存 32 字节根密钥，密钥库密文放文件（ADR-0020/0021）。macOS Keychain 与 libsecret 未验证，但 `keyring` 已抽象掉差异。
   新发现：**凭据管理器单条上限是 2560 UTF-16 单元，约 1280 个 ASCII 字符**，不是 2560 字节。这个数字是用真实测试撞出来的，见 ADR-0021。
8. **桌面原生 SQLite**：`rusqlite` + 把 `SqlDriver` 改成 `MaybePromise`，触发条件与验收写在 ADR-0019。
9. ~~**大附件续传**~~：评估 tus 与分片直传，触发条件见第 5 节。
10. **op log 压缩**：调研增量快照（snapshot + 尾段 op）在 SQLite 上的实现成本，以及压缩对「任意设备补齐」的影响。
11. **微信 / 移动端 WebAuthn 可用性**：真机验证 passkey 在移动浏览器的可用率，决定桌面端是否提供备选登录。
12. **`tinypool` 升级**：`vitest` 3 → 5，见 §2.3。触发条件：vitest 5 稳定，或下一次依赖复核。

每项完成后把结论写回本文档，重要选择另立 ADR。

## WP8-C 文档链接验证候选（2026-12-19）

[WP8-C 工具调研](WP8_C_DOCUMENTATION.md) 对照了 GitHub 相对链接、remark-validate-links（MIT，Node/remark 生态）及 lychee（MIT/Apache-2.0，Rust CLI/Action）。本轮复用已有 Markdown 解析能力与 Prettier 做一次性本地验证，未引入新依赖或持续 CI 门禁。若后续需要自动化，优先实测 remark CLI 对跨文件标题和图片的离线检查。

## WP9-A 浏览器单写者（2026-12-19）

选用浏览器原生 [Web Locks API](https://w3c.github.io/web-locks/)（W3C Editor’s Draft，§2.3、§2.4、§2.6），由浏览器负责同 origin 独占锁、等待队列与文档卸载清理，无第三方包或附加许可证、运行成本。锁从数据库打开前持有到整个文档关闭，而不是分别锁住 IndexedDB 写事务。IndexedDB 现有事务只能保护一次快照写入，无法保护各页面此前打开的内存 SQLite；自建 localStorage 租约需要自行处理暂停、崩溃与时钟，成本和可靠性均不如原生 API。兼容边界为支持 Web Locks 的安全上下文，缺失时显式失败；不改变 SQLite 格式、核心领域或同步协议。实现可替换在 platform 接缝，浏览器原型和回归记录见 `WP9_A_RELIABILITY.md`。

## WP13 Library 关系探索复核（2026-12-19）

沿用 WP6-B2 的 d3-force（ISC，见项目许可证）原型评估，原型验证了 4 节点交互。主应用尚未安装该包，本轮使用有界的邻接关系视图，复用浏览器自身的布局和现有 Relation/Markdown 查询，无新增依赖。全局力导向布局和规模验证留待共享依赖变更协调。对照 Obsidian Graph 与 Notion 数据库视图见 [WP13_LIBRARY.md](WP13_LIBRARY.md)。

### WP9-D ZIP 归档

| 候选                                                         | 许可证、维护与兼容性                                     | 取舍                                 |
| ------------------------------------------------------------ | -------------------------------------------------------- | ------------------------------------ |
| [fflate 0.8.4](https://github.com/101arrowz/fflate/releases) | MIT，持续维护，零运行时依赖，浏览器与 Node，近期发布修复 | 采用，独立 ZIP 编码入口              |
| [JSZip](https://github.com/Stuk/jszip)                       | MIT/GPL 双许可，成熟浏览器库，2026 年恢复发布，依赖较多  | 备选                                 |
| CompressionStream                                            | 浏览器原生，维护由浏览器承担                             | gzip/deflate 流，没有 ZIP 多文件目录 |

[GHSA-px8p-9vwx-vf98](https://github.com/advisories/GHSA-px8p-9vwx-vf98) 的 ZIP64 解压循环已在 0.8.3 修复。使用固定 0.8.4，仅编码本地生成的条目。升级须检查原生解包互操作、路径安全、内存与公告；替换成本局限于归档服务，不影响数据库或导出契约。见 [ADR-0029](adr/0029-readable-library-export.md)。

## WP12 World 竞品与生态复核

见 [WP12_WORLD.md](WP12_WORLD.md)。Folo、FreshRSS 的阅读交互及 Readwise Reader、Feedly 官方工作流为本轮产品对标；继续使用现有 fast-xml-parser、DOMPurify、SQLite、React 和浏览器原生控件。无新增依赖。完整外部内容提取、任意平台订阅转换及大缓存分页查询待单独原型验证。

## WP11 Notes 能力复用

继续复用已采用的 Tiptap、ProseMirror、Suggestion、NodeRange（MIT），用既有 schema 表示块，用官方事务完成整块移动和复制，用建议插件管理内链候选。新增交互没有新依赖、平台服务或领域格式；官方来源和定向实测见 [WP11_NOTES.md](WP11_NOTES.md)。

## WP13-B 数据库视图及属性调研（2026-12-20）

复核 [Notion 视图](https://www.notion.com/help/guides/using-database-views)、[Obsidian 属性](https://obsidian.md/help/properties) 及 [Obsidian 图谱](https://obsidian.md/help/plugins/graph)，沿用 WP6-B2 已有原型。视图/属性/模板是本地领域语义，复用既有 SQLite、Zod、op 字段级合并、原生表单控件，不引入新依赖或第二套数据库。全局图谱仍沿用 WP13 的候选结论。

## WP12-B Feed 发现与 HTTP

后续 WP12-D 沿用 [RSSHub 公共实例目录](https://docs.rsshub.app/guide/instances) 与路由协议，允许明确配置实例及批量导入，不增加依赖或默认代理。详见 [WP12-D](WP12_D_BULK_SUBSCRIPTIONS.md)。

- [parse5](https://github.com/inikulin/parse5) MIT，WHATWG HTML 解析器，现有 jsdom 间接依赖锁定 8.1.1。已用本地 Node 对大小写混合、无引号 rel/type、HTML 实体及 script 节点做解析原型。将其作为纯 feeds 发现模块的直接依赖，仅解析标准链接，不执行脚本、加载页面资源或请求网络；未来替换只改变 discover.ts （数据仍为标准 URL）。原型与维护、许可和集成说明见 [WP12_B_WORLD_RELIABILITY.md](WP12_B_WORLD_RELIABILITY.md)。
- 继续使用 reqwest 0.13 的现有 TLS 栈，复核默认关闭的 system-proxy 与压缩特性。RSSHub（AGPL-3.0）仅作为用户显式指定的外部 Feed 生成服务，沿用现有 URI 与 Feed 解析，不嵌入代码、运行服务或默认共享订阅地址。

## 升级指南 · Files.md 快记体验参考

| 候选                                                                           | 评估                                                                                | 本次决策                                                                                                                            |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| [Files.md](https://files.md/) / [源码](https://github.com/zakirullin/files.md) | MIT，开源应用已多年维护；以本地 Markdown 文件和消息式捕获为主，降低归档前的操作负担 | 借鉴输入与延迟归档流程；回流已有 SqlStore、i18next 和命令层，直接复用，未安装依赖或复制代码。现有领域模型、同步、导出契约保持一致。 |

## WP13-C 关系图布局选型（2026-12-21）

- [d3-force](https://d3js.org/d3-force) 3.0.1（ISC），成熟的局部力导向布局，WP6B2 已验证真实四节点原型。仅通过 Library 内部适配消费节点/关系，对领域、同步及白板无影响。
- [React Flow](https://reactflow.dev/learn)（MIT）在交互节点编辑、视口和画布控件方面成熟；主树当前没有该依赖，且力导布局仍需单独接入。此次仅做只读关系探索，因此优先采用轻量 d3-force。
- 既有纯 CSS 邻接卡片可继续作为关系明细与键盘导航入口；复用 SVG 原生渲染、viewBox 及按钮实现只读视口，不引入第二个画布编辑器。

### WP13-C 图谱依赖验收

官方 npm 锁定 d3-force 3.0.1（ISC）及开发期 @types/d3-force 3.0.10（MIT），三个运行时依赖 d3-dispatch/quadtree/timer 3.0.2。d3-force 发布包的 minified JS 为 8245 字节（不含三个传递包）。依赖仅在 Web Library 图谱布局函数使用，不进入任何实体、SQLite、同步或白板格式；可通过替换该函数退出。官网 API 与 GitHub 项目具有长期维护生态，版本升级须重跑布局、方向语义和 Chromium 回归。2026-12-21 官方 npm production audit 0 项漏洞。锁文件保留既有所有记录，仅接受 npm 实际新生成的五条包记录和 Web workspace 声明，恢复 npm 意外剔除的 19 条可选依赖和一处 peer 元数据；原始生成文件及比对脚本见 build/wp13-c-lock。决策见 ADR-0030。

## WP13-D 书房交互深化（2026-12-21）

沿用 ADR-0030 的 d3-force / SVG。参照 [Obsidian Graph](https://obsidian.md/help/plugins/graph) 的局部关系探索及 [WAI-ARIA Disclosure Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/) 的原生展开控件，采用显式行下空间操作和有界二阶邻接查询。布局仍由现有库提供，无新增依赖或数据模型。

## WP12-C 多类型来源生态复核

[YouTube 官方频道 Atom](https://developers.google.com/youtube/data/guides/push_notifications)、[arXiv 官方分类 Feed](https://info.arxiv.org/help/rss.html)、[RSS 2.0 enclosure](https://www.rssboard.org/rss-specification#ltenclosuregtSubelementOfLtitemgt)、[JSON Feed attachments](https://www.jsonfeed.org/version/1.1/) 与现有 Atom、RSSHub 官方路由。复用当前 fast-xml-parser、@stream/connectors、reqwest、浏览器安全外链。无新增第三方依赖，公开源实测与边界见 [WP12_C_WORLD_SOURCES.md](WP12_C_WORLD_SOURCES.md)。
