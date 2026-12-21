# PROJECT_STATUS.md — 当前状态

> 只记录**验证过**的事实。写「已实现」的都有对应测试或可运行产物；写「未实现」的确实没做。
> 更新时间：2026-12-21（回流 0.1.4 联合验收、实际桌面覆盖升级；保留历史验收记录）

## 1. 当前概况（2026-12-21）

回流 **0.1.4** 已实际覆盖安装并启动，源码 `863336e`。新增笔记组织和书房力导向关系图、独立沉浸及关键双语；第二批完整门禁 684 项，最后补丁后的 Chromium 定向 12/12 及暗色/图谱复测 1/1，实际安装前后四个资料文件散列一致。详细证据与指南欠项见 [2026-12-21 工作报告](UPGRADE_REPORT_2026-12-21.md)。

回流 0.1.3 已在现用 Windows 安装目录覆盖安装并启动，对应 `d024760`。完整门禁 680 项通过；Chromium 首轮 47/49，更新两项旧控件断言后重测 3/3，涵盖全部 49 个场景。安装前后原资料文件散列一致，真实桌面显示新版快记、现有笔记和 World 留存。新增书房属性与视图、全局沉浸及 World 抓取可靠性已随安装版交付，详见 [本轮升级报告](UPGRADE_REPORT_2026-12-21.md)。B 站公共 RSSHub 接口返回 403，未取得实际投稿 Feed。WP9-C 账户隔离与安装版完整恢复仍待验收；Notes 组织和书房图谱继续深化。

0.1.2 的 662 项全量、214 项同步专项及 44 项 Chromium 历史验收见 [整合验收](WP9_WP13_INTEGRATION.md)。

主工作树已实现 Notes Tiptap 块编辑器、独立白板、World 与 Library 集成、C2 子串搜索、命令注册，
以及 WP6-A2 文件备份和 WP6-A3 SSE 通知（5 秒定时器、60 秒兜底）。
WP7-B Settings 将备份与多设备同步集中到 `#/settings/sync`，旧 `#/sync` 当前使用
`replaceState` 改写，S-13 尚待用户决定。全局搜索命令面板和整库可读导出已实现并联合验收；完整六页 IA、主题/语言作用域等未决方案仍需裁定。

WP8 工程治理本地验收完成。最终 [WP8-I 综合验收](WP8_I_ACCEPTANCE.md) 记录洁净安装 501 项、连续两轮 verify 各 643 项、同步专项 213 项、Chromium 31 项均通过、生产审计零告警及合并历史。远端 CI、桌面安装版恢复、真实硬件认证器仍待验收。
当前工作与风险见 [WP8 工作包](WP8_WORK_PACKAGES.md)、[A 审计](WP8_A_AUDIT.md)、
[B 候选记录](WP8_B_REPOSITORY.md)、[F 测试稳定性](WP8_F_TEST_STABILITY.md)、[E 依赖研究](WP8_E_RESEARCH.md)。
历史窗口测试数及依赖审计结果仅适用于各阶段；文档导航与设计决策状态见 [WP8-C](WP8_C_DOCUMENTATION.md)。

历史安装版 Notes 15 步交互验收及生产审计（当时零告警）保留在 §2.6–2.7。
12 月 18 日 NSIS 复验的 Explorer 覆盖安装 0.1.1 并读取原库通过；
桌面备份实际保存、恢复、拒绝坏文件、损坏库回滚及恢复后可用性仍待验收（§2.10）。

## 2. 分阶段历史验证结果

| 检查                                                  | 结果                                                               |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| Prettier                                              | 通过                                                               |
| ESLint（type-aware，0 warning/error）                 | 通过（exit 0）                                                     |
| `tsc --noEmit`（strict + noUncheckedIndexedAccess）   | 通过                                                               |
| 全量测试 `npm run test`                               | 见 §2.4（新增 Library 领域与跨设备同步测试）                       |
| 同步专项 `npm run test:sync`                          | 见 §2.4（新增 `sync-library.test.ts` 7 个）                        |
| 浏览器 E2E `npm run test:e2e`                         | **9 passed**（新增 `library.spec.ts` 2 个）                        |
| 桌面原生 `npm run desktop:test`（`cargo test --lib`） | **29 passed**（本工作包未改动 Rust，结果不变）                     |
| Web 构建 `npm run build`                              | 通过（主包与编辑器按需包体积见 §2.3）                              |
| Library 浏览器冒烟（Playwright 截图）                 | PASS：三栏布局、空间树嵌套、笔记列表、inspector、`#/design` 展示页 |
| 依赖漏洞审计 `npm run security`                       | 见 §2.1（registry 端点不可达，与上工作包一致）                     |

### 2.1 依赖审计

| 时间点                                                       | 结果                                                                              |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| 安装 `@tauri-apps/api` 时（npm 自动审计）                    | `found 0 vulnerabilities`                                                         |
| Library 工作包收尾复跑 `npm run security`（×3）              | `audit endpoint returned an error`（502 / connection timed out），registry 侧故障 |
| WP6-C1 后（2026-12-08）                                      | **12 条**（9 high / 1 moderate / 2 low），全部在 Excalidraw 的 mermaid 依赖链     |
| WP6-C1.1 修复后（2026-12-09，`npm run security --omit=dev`） | **`found 0 vulnerabilities`**                                                     |
| 同一次全量 `npm audit`（含 devDependencies）                 | 仅剩 `tinypool` 3 条（2 critical + 1 moderate），dev-only，不进发布产物           |

修复手段是根 `package.json` 的 `overrides` 定点替换，不是 `npm audit fix`（后者在本环境返回
`400 Invalid package tree`）：`lodash-es@4.18.1`、`katex@^0.18.11`、`nanoid@3.3.20`，
并把 `@excalidraw/mermaid-to-excalidraw` 钉到 `3.6.0`——后者把整条
mermaid → langium → chevrotain → lodash 依赖链从树里移除，`dist` 因此从 41 MB 降到 28 MB。
逐条 GHSA、完整依赖路径、可达性判断与残留风险见 `docs/SECURITY_AUDIT.md`。

`tinypool` 仍需 vitest 3→5 的破坏性升级才能修，不混进本工作包（`OPEN_SOURCE.md` §2.3 与 §7）。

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

### 2.3 Notes 第一阶段（本工作包，2026-12）

> **历史记录，勿当现状**：本节写的是 Notes 第一阶段，编辑内核当时是 CodeMirror 6。
> WP6-C1 已换成 Tiptap 块编辑器（ADR-0028），WP6-C2b（`c4cea7f`）删除了 CodeMirror 的两个模块
> 与 8 个依赖。下文保留原样以便追溯当时的验证范围。

| 检查                | 结果                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| 编辑内核            | CodeMirror 6 取代 `textarea`，代码高亮、行号、历史、`[[Title]]` 补全与展开                        |
| 数学公式            | KaTeX 行内渲染，`$…$`/`$$…$$` 不聚焦渲染、聚焦回源码；浏览器截图验证 inline + display 各渲染 1 个 |
| 内部链接 / 反向链接 | `[[Title]]` → `stream://note/<id>`；反向链接扫描正文（`note-links.ts`），不建关系表               |
| 附件 / 图片         | 字节走 `AppPlatform.attachments`（IndexedDB / 桌面文件），元数据入库；插入、列表、删除            |
| 导入 / 导出         | 单笔记导出 `.md`、Markdown 导入（首行 `#` 作标题）、删除笔记                                      |
| 单测                | Notes 新增 19 个：`notes/links` 11、`notes/attachments` 6、附件 CRUD 2；`note-links` 已在 core    |
| Rust 附件           | `storage.rs` 附件往返 + UUID 防路径穿越 2 个测试；`cargo test` 22 passed                          |
| 构建体积            | 主包 1,133 → 1,144 kB（gzip 379 → 383 KB）；编辑器懒加载 850 kB（gzip 279 KB）；语言包已动态拆分  |

**编辑器冒烟（Playwright + 系统 Chromium）**：打开 `#/notes`，CodeMirror 编辑器渲染 1 个、
工具栏 5 个按钮、输入 `$E=mc^2$` 与 `$$\int_0^1 x dx$$` 后 KaTeX 渲染 2 个、无 pageerror。
唯一的 console error 是 `ERR_CONNECTION_REFUSED`（本地未起中继），属预期——本地优先应用，
同步失败不影响编辑。

### 2.4 World 第一阶段（本工作包，2026-12）

| 检查          | 结果                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------- |
| 数据模型      | `FeedItem`（本地缓存，不产 op）与 `ArticleState`（同步实体，确定性 id）分离（ADR-0025，迁移 MIGRATION_3）           |
| 抓取          | `FeedFetcher` 接缝：桌面 Rust `fetch_feed`（reqwest + SSRF + 超时 + 大小上限），Web `fetch` + CORS 边界（ADR-0026） |
| HTTP 条件请求 | Source 存 `etag` / `lastModified`，304 时不重复 ingest                                                              |
| HTML 安全渲染 | DOMPurify 剥离脚本/事件/危险 scheme/iframe；测试用 jsdom environment 隔离，不污染生产 bundle                        |
| 三栏 UI       | 订阅源 / 文章列表（all/unread/saved）/ 阅读器；添加、刷新、重命名、删除、已读、收藏                                 |
| 跨设备同步    | `tests/sync-world.test.ts` 6 个用例：订阅同步、状态收敛、断网重连、去重、存 Library、移除 tombstone                 |
| 单测          | `feed-fetch` 8、`refresh` 6、`sanitize` 9；核心 `deterministicId` / `article_state` 已有                            |
| Rust 测试     | `feed::blocked_url` SSRF 防护 7 个（localhost/内网/云元数据/IPv6/畸形 URL）                                         |

**World 浏览器冒烟（Playwright + 系统 Chromium）**：三栏布局清晰、订阅源/文章/阅读器渲染正常、
点击文章标记已读生效、筛选切换正确。E2E 顺带抓出一个真 bug：筛选 tab 未把 `filter` 放进
`useQuery` 依赖，导致切换「未读/已收藏」不重新查询——已修复并固化到 `world.spec.ts`。

### 2.5 Library 第一阶段 + Design System v1（本工作包，2026-12）

| 检查             | 结果                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------ |
| 领域模型         | 复用既有 Space/Node/Membership/Relation；新增 `Node.type = 'article'`（Article Reference，ADR-0027）         |
| 空间操作         | 新建/嵌套/重命名/移动/删除；`moveSpace` 应用层循环防护（拒绝移到自己或后代之下）                             |
| 文章引用         | `saveArticleToLibrary` 存 `article` 引用节点（`originRef = sourceId:externalId`），不复制正文；幂等          |
| Notes/World 集成 | Notes 加「书房」入口、World 加「存到书房」按钮；深度链接 `#/notes/<id>`、`#/world/<ref>`、`#/library/<id>`   |
| Library UI       | 三栏（空间树 + 面包屑 / 节点列表 / inspector），类型图标，双击打开，键盘可操作                               |
| 设计系统         | `docs/DESIGN_SYSTEM.md` 正式化 token 与 scale；`#/design` 可运行展示页；字号/间距 scale 落地为 CSS 变量      |
| 跨设备同步       | `tests/sync-library.test.ts` 7 个用例：空间树、多空间归属、移动+循环拒绝、删除传播、断网重连、引用同步、幂等 |
| 浏览器 E2E       | `tests/browser/library.spec.ts` 2 个用例：嵌套空间+重命名+移动+删除、多空间归属+打开笔记                     |

**Library 浏览器冒烟**：三栏布局清晰，空间树嵌套缩进正确，笔记列表与 inspector 渲染正常，
`#/design` 展示页完整呈现色板/排版/间距/组件状态。

### 2.6 Notes 块编辑器（WP6-C1，2026-12）

| 检查                            | 结果                                                                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 编辑架构                        | Tiptap 3.35 + `@tiptap/markdown`；`notes.text` 仍是 Markdown，无新字段、无迁移（ADR-0028）                             |
| Markdown 兼容                   | `notes/markdown/schema.test.ts` **89 项**：字符不丢、块结构不变、归一化幂等、二次解析不漂移                            |
| 公式                            | 行内/块级双向转换；严格分隔符（`$5 和 $10`、`$100$` 不当公式）；输入规则与解析共用同一正则                             |
| 块交互                          | `/` 菜单（键盘上下 + Enter + Esc）、块拖拽手柄、块类型下拉、表格上下文栏、公式就地编辑弹窗                             |
| 阅读模式                        | 独立只读实例，同一 schema；切模式不写库；工具栏不出现                                                                  |
| 白板存储                        | `packages/db/src/store-canvas.test.ts` **12 项**（双驱动）：创建/读回、幂等、revision、无变化不写 op、跨设备同步、墓碑 |
| 白板闭环                        | 浏览器 E2E：创建 → 打开 → 矩形工具绘制 → 保存 → 返回看到 SVG 预览 → 重开内容仍在                                       |
| 双语                            | i18n zh/en；默认中文（不改老用户），rail 底部切换；用户内容不翻译                                                      |
| 浏览器 E2E                      | `tests/browser/notes.spec.ts` **4 passed**；`sync.spec.ts` **5 passed**（选择器已随新编辑器更新）                      |
| 构建                            | 通过。主包 1,133 → **686 kB**（gzip 169 kB）；编辑器 chunk 165 kB、KaTeX 261 kB、Excalidraw 独立 chunk                 |
| 依赖漏洞审计 `npm run security` | 见 §2.1（当时 registry 端点不可达）；已在 WP6-C1.1 修复到 0 条                                                         |

**本工作包修掉的一个真 bug（浏览器撞出来的）**：自动保存的 `flush()` 用的是「当前选中 id」，而
待保存内容来自上一次输入。新建笔记后切到白板再返回，一条笔记的正文会被写进另一条笔记——白板
那条笔记因此变空，欢迎笔记被覆盖。修复是把待写内容与**它所属的 noteId** 绑在一起（`pending` 现在
是 `{ nodeId, patch }`），`flush()` 不再读当前选中项。E2E 现在覆盖这条路径。

**明确未做**（C1 交付时的状态；后续进展见括号）：块级多选、嵌套块内拖拽（**已完成**，WP6-C3）、
白板内图片超过文档上限时的丢弃策略（有提示）、Desktop 端的真实运行验证（**已完成**，WP6-C1.1c）。

### 2.7 Notes 加固与跨平台验收（WP6-C1.1，2026-12-09）

| 检查                          | 结果                                                                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 安全依赖审计                  | 生产依赖 **12 条 → 0 条**（`npm run security` → `found 0 vulnerabilities`）；逐条 GHSA 见 `SECURITY_AUDIT.md`                 |
| 修复手段                      | 根 `overrides` 定点替换 + `@excalidraw/mermaid-to-excalidraw@3.6.0`；`npm audit fix` 仍报 `400`，未使用                       |
| 依赖树副作用                  | mermaid / langium / chevrotain / lodash 整链移出，`dist` 41 MB → **28 MB**，产物里不再有 mermaid chunk                        |
| 单元/集成测试                 | **35 文件 / 484 项通过**（含 `schema.test.ts` 89 项、`store-canvas.test.ts` 12×2 驱动）                                       |
| 浏览器 E2E                    | **14 项通过**（`notes.spec.ts` 5 + `sync.spec.ts` 5 + 其余 4）                                                                |
| 生产构建                      | 通过；主包 686 kB（gzip 169 kB），KaTeX / Excalidraw 仍在独立 chunk                                                           |
| 深色主题对比度（WCAG 2.2 AA） | 逐项实测；修掉 3 个不合格 token（浅色 4.30 / 2.56，深色 3.28），改后最低 4.61（浅）/ 4.71（深）                               |
| 窄屏                          | 420×860 工具栏改**换行**（原横向滚动会藏起 2 个按钮），E2E 断言无按钮越界；900×600 桌面最小窗同样通过                         |
| Rust 单元测试                 | **29 passed**（`cargo test --lib`）                                                                                           |
| 桌面构建                      | `tauri build` 退出码 0（24 分 25 秒），`stream-desktop.exe` 16,524,288 字节，NSIS 10.40 MiB                                   |
| 桌面安装                      | 静默安装退出码 0，`%LOCALAPPDATA%\Stream` 二进制被替换，ARP 0.1.0 / per-user；数据文件哈希不变                                |
| 桌面启动                      | 进程存活、窗口 `Stream`、6 个 `msedgewebview2.exe`、日志 `shell started` → `cmd db_load`                                      |
| 桌面交互                      | **15 步真实点击通过**（新建→输入→斜杠菜单→任务→公式→白板→绘制→预览→阅读模式→EN→重启持久化→单实例）                            |
| 桌面写盘核对                  | `notes.text` 仍是纯 Markdown；`canvases` 一行 `revision=3`、envelope 含 1 个 240×180 rectangle + 1,086 B SVG；`ops` 141 → 200 |

**方法上的一个发现**：在这个自动化上下文里，屏幕截图是空白的（窗口不在可见桌面上），
直接启动的实例也没有 WebView2 子进程。真正可行的是 **Explorer 启动 + `PrintWindow(PW_RENDERFULLCONTENT)`
取像素 + `PostMessage` 投递 `WM_LBUTTONDOWN`/`WM_CHAR` 给 `Chrome_RenderWidgetHostHWND`**。
细节与四层结论（构建 / 安装 / 启动 / 交互）见 `DESKTOP.md` §2.8。

**明确未做**：桌面端的滚轮缩放、右键菜单、原生文件对话框、系统深色主题切换未逐项点过。
块级多选与嵌套拖拽**已在 WP6-C3 完成**（见 §2.9）；本节的「未做」只保留上面四项手势/系统集成。

### 2.8 WP6-C2 基础架构（2026-12-09，C2a–C2c）

| 检查                   | 结果                                                                                                       |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| C2a 文字 token         | `--ink-muted` / `--ink-faint` 取 WP7 定值，新增 `--ink-ghost`；5 处装饰选择器改 ghost                      |
| C2a 对比度（最差表面） | 浅 5.51 / 4.56、深 5.59 / 4.67，全部 ≥ 4.5；上一版在 `--bg-sunken` 上只有 4.18                             |
| C2a 测试               | `apps/web/src/styles.test.ts` **12 项**：逐 token 逐表面断言；改回旧值会红（已做变异验证）                 |
| C2b 死代码             | 删 `notes/editor.tsx`、`notes/math.ts`、8 个依赖、90 行 CSS；依赖 29 → 21                                  |
| C2b 证明               | 删除后 9 张 E2E 截图里 7 张**逐字节不变**（另 2 张是 Excalidraw 非确定性渲染）                             |
| C2c 搜索               | 迁移 4 建 `note_search`（派生表，不进 `TABLE_SPECS`、不进 op log）                                         |
| C2c 测试               | `store-search.test.ts` **30 项 × 双驱动**：中文 2 字词、编辑跟随、删除、跨设备、重建、迁移回填、无 op 写入 |
| C2c 迁移               | 用 `user_version = 3` 的库升级，旧笔记自动回填后可搜（测试覆盖）                                           |
| C2c 性能               | 10 万条 / 41.7 MB 全表扫描 **37.6 ms**（临时探针实测，未进仓库）                                           |
| 全量门禁               | **526 项 / 37 文件通过**；14 项 E2E；构建通过                                                              |

| C2d 命令注册表 | 纯 TS 注册表 + `global`/`module` 作用域 + keydown 分发器；**37 项测试**（其中 17 项是真实 DOM 事件） |
| C2d 输入隔离 | 两道独立规则：无修饰键永不分发；可编辑目标内只放行 `mod` 组合。变异测试验证拆任一条都会红 |
| C2d 执行边界 | 命令上下文只有 `mutate`，拿不到 `SqlStore`；`notes.create` 断言恰好一次 `mutate` |

### 2.9 WP6-C3 块级选区与跨块操作（2026-12-11）

| 检查           | 结果                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------ |
| 选区模型       | ProseMirror `NodeRangeSelection`（顶层块，depth 0），不新建状态容器                        |
| 触发           | Shift+点击跨块、手柄点击/Shift+点击；**不接管** Shift+方向键与 `Mod-A`                     |
| 跨块拖拽       | 复用 `@tiptap/extension-drag-handle` 已有的多块分支；`nested` 打开后支持列表项拖动         |
| 删除/复制/剪切 | 走原生 `Selection` 契约，未自写剪贴板格式                                                  |
| 单元测试       | `block-selection.test.ts` **15 项**（范围、守卫、删除、移动、列表项入列表、Markdown 幂等） |
| E2E            | `notes.spec.ts` 新增 **4 项**；全套 **18 项通过**                                          |
| 全量门禁       | **578 项 / 41 文件**通过；`npm run security` → 0 vulnerabilities                           |
| 视觉           | 浅/深两套截图（`notes-block-selection*.png`），连续单带、文字可读                          |

**一个实现取舍**：半透明底色在相邻块重叠处会叠成更深的接缝，所以用 `color-mix` 从现有
`--accent` 与 `--note-paper` 混出不透明填充——派生色，不新增 token。详见 `docs/WP6_C3_DESIGN.md` §13。

### 2.10 WP6-A2 本地备份与恢复（2026-12-13）

| 检查       | 结果                                                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 入口       | 已迁至 `#/settings/sync`（WP7-B）；当前 `#/sync` 解析后会以 `replaceState` 改写到新地址（S-13 仍待确认）                         |
| 备份内容   | 数据库 + **附件字节**（附件本来在库外，只导 SQLite 会丢文件）                                                                    |
| 格式       | 单个 `.sqlite`，多两张表 `backup_meta` / `backup_blobs`；用户可用任意 SQLite 工具打开                                            |
| 不含       | 设备密钥、空间密钥环、恢复短语、会话 token——这些本来就不在数据库里                                                               |
| 恢复前置   | 在临时驱动上 `integrity_check` + 表检查 + 版本上限 + 用真实 `SqlStore` 打开读一次                                                |
| 回滚       | 恢复前写守卫副本（IndexedDB）；启动时先探测线上库，打不开才用守卫覆盖                                                            |
| 同步契约   | 恢复后 `ops.seq` / `hlc.last` 取 `max(备份值, 本机值)`，编号不后退                                                               |
| 单元测试   | `backup.test.ts` **16 项**（真实 sql.js + 真实 `SqlStore`）                                                                      |
| E2E        | `backup.spec.ts` **4 项**：生成、往返、坏文件被拒、损坏库自动回滚                                                                |
| 门禁       | 全量 **594 项 / 42 文件**；E2E **22 项**；`npm run security` → 0 vulnerabilities                                                 |
| 集成验收   | `tests/clock-floor.test.ts` 新增 A→B 文件备份恢复：真实 HTTP/SQLite，附件字节逐字节相同，A 备份后的新写入同步到 B；定向 6 项通过 |
| **未验证** | 桌面安装版备份/恢复 UI 操作；0.1.0/0.1.1 安装包结构检查通过，但 lifecycle 卸载后安装目录未消失并超时                             |

**2026-12-18 复验（Windows x64）**：定向跨设备 A→B 备份测试 6/6 通过；全量 verify 因三个服务子进程的环境错误未全绿。
生命周期先在卸载残留处超时，后由 Explorer 覆盖到 0.1.1，数据库与 vault 哈希未变并成功读库。
两次 Save As 尝试均未保存文件。浏览器备份 4 个用例报告通过，但清理阶段挂起并以退出码 1 中断。
完整时间顺序、证据及未验证项集中在 [TESTING 的 WP6-A2 复验记录](TESTING.md)。

**实现中抓到的两个真问题**：

1. **恢复会被后台同步覆盖**。应用每 5 秒 persist 一次，落在「写入完成」与「页面刷新」之间就会把旧库写回去。
   现在恢复提交时冻结持久化，失败则解冻（否则应用会静默停止保存）。这个 bug 只在全量 E2E 下复现，
   单跑是绿的。
2. **成功的恢复也会留下标记**。设计原本写「有标记就回滚」，那样恢复成功后的首次启动会把刚恢复的数据
   换回旧库。改成先探测线上库能否打开，能开就清标记。

### 2.11 WP6-A3 推送式同步与断线恢复（2026-12-13）

| 检查       | 结果                                                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 通道       | `GET /v1/sync/stream`，SSE over `fetch`（`EventSource` 不能带 bearer 头）                                                              |
| 通知内容   | 只有 `{at, from}`；**不带 op、不带游标**，收到后仍走原 handshake/exchange                                                              |
| 服务端     | 单进程内存订阅表；`exchange` 接受批次后通知同账号其它设备；25s 心跳                                                                    |
| 客户端     | 指数退避重连（1s→30s，带抖动）；`online` / `visibilitychange` 立即重连并同步                                                           |
| 兜底       | 5 秒定时器与 60 秒上限**原样保留**；推送断掉时行为与今天一致                                                                           |
| A2 交互    | 恢复时写 `ops.clockFloor`；`vectorClock()` 对本机取上限，避免恢复被同步立刻抹掉                                                        |
| 单元测试   | 流解析/重连 11 项、订阅表 6 项、时钟栅栏 4 项、备份栅栏 2 项                                                                           |
| 集成测试   | `tests/sync-push.test.ts` **6 项** + `tests/clock-floor.test.ts` **5 项**（栅栏五场景），均跑真实 HTTP + 真实 SQLite                   |
| 门禁       | 全量 **623 项 / 46 文件**；E2E **22 项**；`npm run security` → 0 vulnerabilities                                                       |
| **未验证** | 桌面安装版里的长连接行为（WebView2 后台节流/休眠）——本环境无法启动 GUI，见 `WP6_DESKTOP_VALIDATION.md`；多实例部署（订阅表是进程内的） |

**纠正一个流传的数字**：文档一直写「5 秒轮询，最坏延迟 5 秒」。实际是「5 秒定时器 + 60 秒上限」——
闲置设备收到远端改动的真实上限是 **60 秒**。这也是本工作包存在的理由。

### 2.12 WP7-B Settings 环境与数据同步页（2026-12-14）

| 检查     | 结果                                                                                                                         |
| -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 入口     | Rail 底部「设置」（与语言开关同区），**不在**内容目的地列表里                                                                |
| 路由     | `#/settings/<子页>`，复用现有 `#/route/arg` 机制                                                                             |
| 旧地址   | 当前 `#/sync` 在 `parse()` 里映射到 `settings/sync`，并由 `replaceState` 改写地址栏；S-13 尚未确认，此为实现事实而非策略确认 |
| 子页     | **只有「数据与同步」一个**：六页 IA（S-01）仍待确认，不建空页                                                                |
| 页面结构 | h1 设置 → h2 数据与同步 → 「备份与恢复」与「多设备同步」两个并列区块                                                         |
| A2 迁移  | 复用 `SyncBackup`，未改备份格式、schema、`clockFloor`；只把 h2 降为 h3                                                       |
| A3 接入  | `SyncState.stream` → 「推送已连接 / 连接中 / 未连接 · 仍每分钟检查一次」；与「上次同步」分开表达                             |
| 测试     | 新增 `tests/browser/settings.spec.ts` 6 项；`sync.spec.ts` 的标题断言改为按名称匹配                                          |
| 门禁记录 | 实现记录称单测 **628 项 / 47 文件**、E2E **28 项**；2026-12-17 `npm run verify` 在临时 Node 用户信息兼容预加载下退出码 0     |

**一个被测试挡下来的错误**：初版把「系统」分组标签和推送状态文字画在 `--ink-ghost` 上，
`styles.test.ts` 的 ghost 层守卫直接判红——那是低于 AA 的装饰色，不能承载信息。改用
`--ink-faint` / `--ink-soft`。

**仍未确认的设计**（不因为这次实现而升级）：S-01 六个子页、S-07 三组分组、S-13 旧路由用别名还是重定向
（当前代码以 `replaceState` 改写 `#/sync`；设计台账仍待确认，WP7-B 不决定旧路由策略）、S-12「导出全部数据」放哪一页。

**本次复验记录（2026-12-17）**：Node 默认环境启动 relay 时 `os.userInfo()` 因 `uv_os_get_passwd ENOMEM` 失败；使用仅位于系统临时目录的 Node 预加载脚本提供运行用户信息后，完整 `npm run verify` 退出码为 0。真实 Chromium 的设置、备份与多设备同步 15 个目标 E2E 用例均报告通过，但 Playwright 在最后一个用例之后没有正常结束；手动中断后的命令退出码为 1，因此不记作 E2E 全绿。浏览器截图已隔离到 `test-results/`。

**C2c 的一个设计取舍**：索引存的是归一化文本，用 `instr()` 扫描而不是 FTS。原因是 sql.js 只编译了
FTS3/FTS4（无 FTS5），而中文在两者下都是整段一个 token、trigram 又要求查询 ≥3 字符——2 字词
（「学习」「笔记」）是这里最常见的查询形态。扫描 10 万条 37 ms，足够。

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

| 项                             | 状态                 | 影响                                                                          |
| ------------------------------ | -------------------- | ----------------------------------------------------------------------------- |
| 开发模式 `desktop:dev`         | 未验证               | 热更新是否可用未知                                                            |
| 代码签名                       | 未做                 | 用户会看到 SmartScreen「未知发布者」；只有 SHA-256 可核对                     |
| 自动更新（updater）            | 未接入               | 升级靠用户重跑安装包                                                          |
| x86 / arm64 安装包             | 未做                 | 只出 x64                                                                      |
| 安装包逐字节可复现             | 未验证               | 只保证同源码同工具链功能一致                                                  |
| 安装后应用内同步握手           | 未覆盖               | 无中继账户 + WebView2 无自动化通道；同步由其它层覆盖                          |
| 原生 SQLite 驱动               | 未做（ADR-0019）     | 每次持久化写整库；库大时变慢                                                  |
| macOS / Linux 外壳             | 未开始               | 平台接缝已就绪，`keyring` 已跨平台；未验证                                    |
| 托盘 / 开机自启 / 全局快捷键   | 未实现               | 产品未决定，故意不做                                                          |
| 账户脱离 / 切换                | 未实现               | 接上就出不去                                                                  |
| 推送式同步                     | **已实现（WP6-A3）** | 通知通道 + 保留轮询兜底；连接时通知为秒级；断线保留 60 秒兜底（§2.11）        |
| `tinypool` dev 依赖公告        | 未修                 | dev-only；需 vitest 3→5                                                       |
| 备份/恢复的桌面安装版手点      | 部分验证（WP6-A2）   | 0.1.1 覆盖安装与启动/旧库读取通过；Save As 未保存，恢复、坏文件与回滚仍未验证 |
| 跨设备恢复语义                 | 已覆盖（WP6-A2）     | `clock-floor.test.ts`：A→B 恢复、附件字节断言及恢复后新写入收敛               |
| 白板内图片（Excalidraw files） | 有上限               | 文档超过 1.2 MB 时丢弃图片并提示，只保存图形与文字                            |

**已关闭（保留记录，避免「未完成」清单越写越假）**：

| 项                      | 关闭于    | 证据                                                                 |
| ----------------------- | --------- | -------------------------------------------------------------------- |
| WP6-C1 的 Desktop 验证  | WP6-C1.1c | 安装版 15 步真实点击；四层结论与仍然做不到的四项见 `DESKTOP.md` §2.8 |
| 块级多选 / 嵌套块内拖拽 | WP6-C3    | 块选区 + 跨块拖拽 + 复制/剪切；限制：多选 `listItem` 未做（§2.9）    |
| 附件字节的桌面存储      | WP6-A2    | 备份现在**包含**附件字节（§2.10）                                    |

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
| 笔记编辑器选 CodeMirror 6 + KaTeX（Markdown 存储）        | 0024 |
| World 数据模型：Article 本地缓存、ArticleState 同步       | 0025 |
| Feed 抓取架构：Desktop Rust 命令 + Web CORS 边界          | 0026 |

## 9. 已知风险

1. **同源脚本可解密**（Web 与桌面都成立）：XSS / 恶意扩展 = 全量明文。桌面端靠 CSP 的 `script-src` 收窄，不是密码学解决。
2. **同一用户下的恶意进程**能读凭据、能读 `vault.bin`。钥匙串不是沙箱。
3. **根密钥丢失 = 密钥全丢**（删凭据 / 换用户配置文件）。恢复仍靠 passkey + 恢复短语。
4. **本地数据库是明文**，备份的安全等级等于存放位置。
5. **恢复短语是单点**，且没有重新生成流程。
6. **服务端元数据可见**（设备数、频率、数据量）。
7. **撤销只断未来**，已下载数据收不回。
8. **桌面端未签名**：SmartScreen 会拦，安装包哈希只证明“与构建一致”，不证明发布者。
9. **依赖审计靠 `overrides` 维持绿色（2026-12-09 起）**：12 条生产依赖告警已全部修掉
   （`npm run security` → `found 0 vulnerabilities`），但手段是根 `package.json` 的定点覆盖：
   `@excalidraw/mermaid-to-excalidraw@3.6.0`（移除整条 mermaid 链）+ `lodash-es` / `nanoid` / `katex`
   的版本钉死。风险是**上游升级后覆盖可能失效或互相冲突**，每次动 Excalidraw 必须重跑
   `npm run security` 与白板 E2E。`@excalidraw/mermaid-to-excalidraw@3.6.0` 未经上游对该组合的验证，
   但「Mermaid 转图」入口本产品不暴露，该路径不可达。详见 `docs/SECURITY_AUDIT.md`。

## 10. WP6 后续阶段的历史计划

当前阶段优先级见 §1；以下保留当时规划及随后标注的完成情况。

**WP6（设计/体验共同设计）已启动**：WP6-A「竞品对标、能力盘点与重建方案」已完成研究与规划（2026-12），WP6-B「关键技术原型验证」已完成六个方向的原型验证。

**WP6-B 核心结论**（`docs/WP6B_FINAL_DECISIONS.md`）：

- **块编辑器**：Markdown 存储基本无损（实测往返），唯一硬伤是块级公式转义；Tiptap 首选。
- **搜索**：FTS5 默认分词对中文不可用（实测），预分词（segmentit）+ unicode61 在桌面 SQLite 上可行；**但 Web/桌面用的 sql.js 没有 FTS5**（`no such module: fts5`，FTS3/4 可用），这条路线因此作废——WP6-C2c 改为 `instr()` 扫描。
- **架构调整**：精确到「补 Canvas/Field/Value/Template 四个实体的 store CRUD 方法」（`entityOps` 通用机制已就绪，低风险机械工作）。
- **正文提取**：@mozilla/readability 实测可用。
- **白板**：Excalidraw 数据可承载，需浏览器环境 + 懒加载。

**WP6-B2 真实交互与视觉原型（2026-12）**：在真实浏览器中运行了六个方向的原型（`prototypes/app/` 隔离应用 + Playwright 截图），验证 Tiptap 块编辑器、Excalidraw 白板、d3-force 图谱、i18n 中英文切换。关键结论：Tiptap 通过但块级公式转义在浏览器实锤（需数学块原样保留源码）；Excalidraw 集成成功但需显式引 CSS + 懒加载（48M）；sql.js 的 FTS5 后来验证为**不可用**（WP6-C2c 改用扫描）。详见 `docs/WP6B2_FINAL_REPORT.md`。

1. ~~交互式会话跑通前端链路~~ **已完成**：Explorer 启动默认配置即可；自动化上下文仍以退出码 2 表示环境限制。
2. **WP6 正式重建**：~~Notes 块编辑器~~ **已完成（WP6-C1）**；~~WP6-C2 基础架构~~ **C2a–C2d 已完成、C2e 仍阻塞**（等 WP7-G 定稿）；WP6-C3 块级选区、WP6-A2 备份恢复已完成。「组件库收敛」实际并入 WP7 的设计系统工作。下一步见 `ROADMAP.md` 的「下一批工作包」。
3. **代码签名**：需要 OV/EV 证书（付费，未购买）；签名后 SmartScreen 才不拦。
4. **自动更新**（Tauri updater）：签名密钥 + 更新端点，未接入。
5. **原生 SQLite 驱动**（ADR-0019 的验收条款已写好）。
6. **账户脱离 / 切换**：桌面端尤其需要，数据在本地文件里，用户会想「退出这台机器」。
7. ~~**推送式同步**（SSE / 长轮询），替掉 5 秒轮询~~ **已完成（WP6-A3）**：SSE 通知 + 保留轮询兜底。
8. **macOS / Linux 外壳**：平台接缝已就绪，主要工作在窗口与打包。

0.1.1 安装包早于恢复确认目标库/覆盖范围文案更新；新文案只在 Chromium 测试中验证。第二次桌面 Save As 的 `sky.set_value` / 状态刷新连续失败，未保存备份文件，故未继续恢复操作。
