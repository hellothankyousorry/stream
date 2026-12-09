# ROADMAP.md

状态：`完成` / `进行中` / `未开始`。完成的标准是**验证过**（测试或可运行产物），不是「代码写完了」。

## Foundation（已完成）

| #   | 工作包                 | 状态 | 产物 / 证据                                                 |
| --- | ---------------------- | ---- | ----------------------------------------------------------- |
| A   | 产品规格整合           | 完成 | `docs/PRODUCT.md`（六个面、已锁定决策、明确不做）           |
| B   | 系统架构与模块边界     | 完成 | `docs/ARCHITECTURE.md`、五个库包、端口与适配器              |
| C   | 本地优先与同步技术研究 | 完成 | `docs/SYNC.md`（候选对比 + 原型 + 20 项验证）               |
| D   | 领域与数据模型         | 完成 | `docs/DATA_MODEL.md`、15 个实体 schema、不变量              |
| E   | 技术栈评估             | 完成 | `docs/OPEN_SOURCE.md`、ADR-0001/0002/0009/0010              |
| F   | 仓库与开发环境         | 完成 | npm workspaces、strict TS、`npm run verify` 全绿            |
| G   | Agent 工程约定         | 完成 | `AGENTS.md`（含复用优先原则、红线、升级条件）               |
| H   | 自动化质量门禁与 CI    | 完成 | `.github/workflows/ci.yml`，与本地 `verify` 等价            |
| I   | 最小可运行应用         | 完成 | `apps/web`：六个面、本地 SQLite、自动保存、多归属           |
| J   | 开源生态调研           | 完成 | `docs/OPEN_SOURCE.md`（采用/适配/组合/暂不采用 + 否决记录） |

### Foundation 遗留（已知，不阻塞）

- `feeds` 自研解析器应替换为成熟 XML 解析（`docs/OPEN_SOURCE.md` 3.9）。
- Web 端持久化是整库快照，数据量上来后需切 OPFS。
- op log 无压缩，GC 依赖设备游标。
- 正文同字段并发冲突的副本策略未实现。

## 同步基础设施（已完成，2026-12）

| #   | 工作包             | 状态 | 产物 / 证据                                                                                         |
| --- | ------------------ | ---- | --------------------------------------------------------------------------------------------------- |
| K   | 开源方案审查       | 完成 | `docs/SYNC_OPEN_SOURCE_REVIEW.md`（版本/许可证实测，候选否决记录）                                  |
| L   | 密码学层           | 完成 | `@stream/crypto`：sealed box、AEAD 信封、恢复短语、附件地址；20 个测试                              |
| M   | 身份与设备生命周期 | 完成 | `@stream/identity`：设备密钥、密钥环、信封、配对码、SecretVault；12 个测试                          |
| N   | 同步服务           | 完成 | `apps/sync-server`：passkey、设备、密文批次、附件、入网码；13 个测试                                |
| O   | 加密传输与附件     | 完成 | `@stream/sync/e2ee`、`/blobs`、`/service`；协议层不改动                                             |
| P   | 端到端验证         | 完成 | `tests/sync-e2ee.test.ts`：14 个真实 HTTP 场景（含断网、重启、撤销、恢复）                          |
| Q   | 安全与威胁模型     | 完成 | `docs/SECURITY.md`、ADR-0011/0012/0013/0014                                                         |
| R   | 服务接口与运维文档 | 完成 | `docs/SYNC_SERVICE.md`、`docs/PROJECT_STATUS.md`                                                    |
| S   | 质量门禁扩展       | 完成 | `npm run test:sync`（107 tests / 9 files）独立 CI 步骤；`npm run security` 跑通并修复 1 个 moderate |

## 同步 E2E 闭环（已完成，2026-12）

| #   | 工作包             | 状态 | 产物 / 证据                                                                |
| --- | ------------------ | ---- | -------------------------------------------------------------------------- |
| T   | 实现审查           | 完成 | 逐项核对代码而非文档；发现并修复 4 个真实缺陷（见 `PROJECT_STATUS.md` §3） |
| U   | 设备生命周期端到端 | 完成 | 真实 passkey 注册/登录、入网、撤销；`tests/sync-two-devices.test.ts`       |
| V   | 两独立客户端端到端 | 完成 | 两个数据目录 + 两个 SQLite 文件 + 两个 `FileVault` + **真实服务子进程**    |
| W   | 可靠性与失败恢复   | 完成 | 注入网络失败、进程重启、客户端重启、备份恢复、附件失败重传                 |
| X   | 安全边界证明       | 完成 | 从服务端库取密文，正确密钥能开 / 被撤销密钥打不开；三张表无明文            |
| Y   | 测试说明文档       | 完成 | `docs/TESTING.md`：分层、真实 vs 模拟、需求 → 测试映射                     |

## Web 同步接线与浏览器 Passkey E2E（已完成，2026-12）

| #   | 工作包             | 状态 | 产物 / 证据                                                                                              |
| --- | ------------------ | ---- | -------------------------------------------------------------------------------------------------------- |
| Z   | 实现审查           | 完成 | 先核对基线；发现 store 的 device id 与同步身份无关（会让所有编辑永远推不上去）                           |
| AA  | 同步管理界面       | 完成 | `apps/web/src/views/Sync.tsx` + `lib/sync.ts`；`#/sync` 路由；状态机与错误文案表（`docs/WEB_SYNC.md`）   |
| AB  | 恢复短语流程       | 完成 | 短语在任何持久化之前显示、`beforeunload` 守卫、抄写确认要重新输入第 4/12/20 个词                         |
| AC  | Web 密钥存储       | 完成 | `EncryptedVault`：AES-GCM-256 包裹 + `extractable:false` 密钥 + AAD 绑定条目名；11 个测试；ADR-0016      |
| AD  | 浏览器可达性       | 完成 | 手写 CORS 白名单（只回显允许的 origin，无通配、无 credentials）；3 个测试；`STREAM_ALLOWED_ORIGINS`      |
| AE  | 浏览器真实 passkey | 完成 | Playwright + Chromium 虚拟认证器，5 个场景：建户 / 加入 / 撤销 / 清数据后短语恢复 / 不可读 epoch 可见    |
| AF  | 浏览器撞出的真 bug | 完成 | 业务唯一索引导致同步事务回滚（ADR-0017）、笔记标题静默丢失、撤销误报 401、设备列表不刷新、加入码双连字符 |
| AG  | 质量门禁扩展       | 完成 | `npm run test:e2e`；209 tests / 16 files；`test:sync` 121 / 10；audit 归零；构建通过                     |

Web 接线的已知缺口（**未完成，不得视为已交付**）：

- 桌面外壳与系统钥匙串未接：Web 端密钥只到「防离线读存储文件」，不防同源脚本（ADR-0016）。
- 无硬件认证器自动化：虚拟认证器验不了真机 UV / attestation。
- 无账户脱离 / 切换入口：接上就出不去，只能清站点数据。
- 同步是 5s 轮询 + 脏标记，无推送，最坏延迟 5s。

## 桌面基础（已完成，2026-12）

| #   | 工作包       | 状态 | 产物 / 证据                                                                                                          |
| --- | ------------ | ---- | -------------------------------------------------------------------------------------------------------------------- |
| AH  | 架构审查     | 完成 | 先核对基线；发现本机无 Rust / MSVC / 管理员权限，据此排定顺序（先证明能构建，再动地基）                              |
| AI  | 平台接缝     | 完成 | `AppPlatform`：`createVault` / `database` / `saveBackup`；一个 `dist/` 两种形态，desktop 懒加载（1.6 KB 独立 chunk） |
| AJ  | Tauri 2 外壳 | 完成 | `apps/desktop/src-tauri`：7 个命令、单实例、原子写、CSP、图标由代码生成                                              |
| AK  | 系统钥匙串   | 完成 | `KeychainVault` + `KeychainPort`；**真实 Windows API 的 10 个测试通过**                                              |
| AL  | 密钥库       | 完成 | 根密钥进钥匙串 + AES-GCM 密文进文件（ADR-0021）；40 KB 值、篡改、异地拷贝都有测试                                    |
| AM  | 文件与恢复   | 完成 | 原子写（临时文件→flush→rename）；**模拟崩溃后旧库仍可读**有专门测试                                                  |
| AN  | 正式构建     | 完成 | `stream-desktop.exe` 6.9 MB；GNU 工具链（dlltool / windres）问题记入 `DESKTOP.md` §2.3                               |
| AO  | 前端链路     | 完成 | 以用户方式（Explorer）启动跑通整条链路；自动化上下文里仍以退出码 2 表示「环境起不了 WebView2」，见 `DESKTOP.md` §2.6 |

桌面端的已知缺口（**未完成，不得视为已交付**）：

- 未签名；未验证 `desktop:dev`。安装包本身见下一节。
- 仍是整库写盘（原生 SQLite 在 ADR-0019 的下一步）。
- macOS / Linux 外壳未做。

## Windows 安装包（已完成，2026-12）

| #   | 工作包             | 状态 | 产物 / 证据                                                                                                                                                                 |
| --- | ------------------ | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AP  | 打包工具链审查     | 完成 | NSIS 3.13：SourceForge 官方 zip，SHA-1 `DB14F8AF…9B8E` 与 `tauri-bundler` 源码常量逐字节一致；插件 0.6.1 经流式校验后使用（`OPEN_SOURCE.md` §2.2.1）                        |
| AQ  | NSIS per-user 安装 | 完成 | `Stream_0.1.0_x64-setup.exe`（3,103,963 字节，SHA-256 `12767bd9…a6ae`）；`currentUser`、`allowDowngrades=false`、无任何浏览器调试参数                                       |
| AR  | 生命周期验证       | 完成 | `desktop:lifecycle --fresh-data`：96 项断言全绿。无管理员安装、启动后 6 个 WebView2 子进程且无 `--no-sandbox`、0.1.0→0.1.1 数据不变、卸载留数据与根密钥、重装复用同一数据库 |
| AS  | 降级拒绝           | 完成 | 装 0.1.1 后再跑 0.1.0 安装器：退出码 2，提示“已安装较新版本”，ARP 版本保持 0.1.1（`allowDowngrades=false` 生效）                                                            |

安装包的已知缺口（**未完成，不得视为已交付**）：

- **未签名**：SmartScreen 提示“未知发布者”，只有 SHA-256 可核对，不能证明发布者。
- **无自动更新**：升级靠用户重跑安装包。
- 只有 x64；未做 x86 / arm64。
- 安装包**不保证逐字节可复现**（NSIS 写入构建时间），只保证同源码同工具链功能一致。
- 安装后的应用内**真实同步握手**未被安装包层覆盖（没有中继账户，WebView2 无自动化通道）。
- 离线且缺 WebView2 的机器装不上（安装器会尝试联网下载运行时而失败）。

## Notes 第一阶段（已完成，2026-12）

| #   | 工作包     | 状态 | 产物 / 证据                                                                                                 |
| --- | ---------- | ---- | ----------------------------------------------------------------------------------------------------------- |
| AT  | 编辑器选型 | 完成 | CodeMirror 6 + KaTeX，Markdown 为规范存储（方案 A，非 WYSIWYG）；ADR-0024、`OPEN_SOURCE.md` §2.4/§3.1       |
| AU  | 编辑表面   | 完成 | `apps/web/src/notes/editor.tsx`：CodeMirror 6 取代 `textarea`，代码高亮、`[[Title]]` 补全与展开、历史/行号  |
| AV  | 数学公式   | 完成 | KaTeX 行内渲染（`$…$`/`$$…$$`，不聚焦渲染、聚焦回源码）；`notes/math.ts`；浏览器冒烟截图验证                |
| AW  | 内部链接   | 完成 | `[[Title]]` 输入简写展开为 `stream://note/<id>`；反向链接扫描正文（`packages/core/src/note-links.ts`）      |
| AX  | 附件与图片 | 完成 | `AppPlatform.attachments`（IndexedDB / 桌面文件）+ Rust 四命令 + 附件元数据 CRUD；图片/附件插入、列表、导出 |
| AY  | 导入导出   | 完成 | 单笔记导出 `.md`（`saveFile`）、Markdown 导入（首行 `#` 作标题）；删除笔记                                  |

Notes 第一阶段的已知缺口（**未完成，不得视为已交付**）：

- **全文搜索未做**：FTS5 与中文分词是下一个工作包（见"下一批"§3），不在本阶段。
- **正文同字段并发冲突副本未实现**：两设备同时改同一段正文仍按 LWW 取其一，不产生冲突副本（历史技术债）。
- **编辑器未懒加载**：主包体积从约 1,133 KB 涨到约 1,997 KB（gzip 379→664 KB），`language-data` 语言包已动态拆分但编辑器内核仍在主包；记录在 `OPEN_SOURCE.md` §2.4 与 `PROJECT_STATUS.md`。
- **附件同步仍是"元数据 + 字节分开"的既有路径**：本阶段只接好了插入/引用/渲染，附件的跨设备字节拉取复用既有 blob 传输，未在 Notes UI 里做"有引用无字节"的下载提示按钮。

## World 第一阶段（已完成，2026-12）

| #   | 工作包        | 状态 | 产物 / 证据                                                                                                  |
| --- | ------------- | ---- | ------------------------------------------------------------------------------------------------------------ |
| AZ  | 数据模型      | 完成 | `FeedItem`（本地缓存）与 `ArticleState`（同步实体）分离；确定性 id；MIGRATION_3；ADR-0025                    |
| BA  | Feed 抓取     | 完成 | `FeedFetcher` 接缝：桌面 Rust `fetch_feed`（reqwest + SSRF + 超时 + 大小上限）、Web `fetch` + CORS；ADR-0026 |
| BB  | HTTP 条件请求 | 完成 | Source 存 `etag` / `lastModified`，304 不重复 ingest（`refresh.test.ts`）                                    |
| BC  | HTML 安全渲染 | 完成 | DOMPurify 剥离脚本/事件/危险 scheme/iframe；9 个测试（jsdom environment）                                    |
| BD  | 三栏 UI       | 完成 | 订阅源 / 文章列表（all/unread/saved）/ 阅读器；添加、刷新、重命名、删除、已读、收藏                          |
| BE  | 跨设备同步    | 完成 | `tests/sync-world.test.ts` 6 个用例：订阅同步、状态收敛、断网重连、去重、存 Library、移除 tombstone          |
| BF  | 浏览器 E2E    | 完成 | `tests/browser/world.spec.ts` 2 个场景；顺带修复筛选 tab 不重新查询的真 bug                                  |
| BG  | Library 连接  | 完成 | `saveArticleToLibrary` 存 Article Reference（`type=article`）+ `savedNodeId` 指针（Saved ≠ Membership）      |

World 第一阶段的已知缺口（**未完成，不得视为已交付**）：

- **不做 YouTube / Podcast / Newsletter Connector**：属范围外，留待 Connector 工作包。
- **不做算法推荐、AI 摘要、知识图谱、自动全文爬虫、云代理**：均为明确非目标（`PRODUCT.md`）。
- **抓取调度与后台自动刷新未做**：当前只有手动刷新；`fetchIntervalMinutes` 字段已就位，定时循环是下一批。

### Library 第一阶段（本工作包，2026-12）

| ID  | 能力             | 状态 | 说明                                                                                               |
| --- | ---------------- | ---- | -------------------------------------------------------------------------------------------------- |
| BH  | 领域模型补全     | 完成 | `Node.type = 'article'`（Article Reference，ADR-0027）；`moveSpace` 应用层循环防护                 |
| BI  | 空间操作         | 完成 | 新建/嵌套/重命名/移动/删除；删除级联子空间与 Membership、不删 Node                                 |
| BJ  | 多空间归属       | 完成 | 一条内容可加入多个空间（Membership 不复制）；Library inspector 管理归属                            |
| BK  | Notes/World 集成 | 完成 | Notes 加「书房」、World 加「存到书房」；深度链接 `#/notes/<id>`、`#/world/<ref>`、`#/library/<id>` |
| BL  | 跨设备同步       | 完成 | `tests/sync-library.test.ts` 7 个用例：空间树、多归属、移动+循环拒绝、删除传播、断网、引用、幂等   |
| BM  | Design System v1 | 完成 | `docs/DESIGN_SYSTEM.md` + `#/design` 展示页；字号/间距 scale 落地为 CSS token                      |
| BN  | 浏览器 E2E       | 完成 | `tests/browser/library.spec.ts` 2 个场景                                                           |

Library 第一阶段的已知缺口（**未完成，不得视为已交付**）：

- **完整知识图谱可视化未做**：`Relation` 已可 CRUD，但无图谱视图（见下一批 §5）。
- **拖拽画布、自动分类、AI 整理未做**：均为明确非目标（`PRODUCT.md`）。
- **Notes / World 全面重设计未做**：Design System v1 已建立，Notes/World 后续按规范逐项对齐。

## WP6-C1 笔记块编辑器（已完成，2026-12）

| #   | 工作包            | 状态 | 产物 / 证据                                                                                   |
| --- | ----------------- | ---- | --------------------------------------------------------------------------------------------- |
| C1a | 编辑器架构与 ADR  | 完成 | ADR-0028：Tiptap + Markdown 唯一规范存储；三方案对比（CodeMirror 增强 / Tiptap / 双模式混合） |
| C1b | Markdown 双向转换 | 完成 | `notes/markdown/schema.ts`；89 项兼容测试（字符、结构、幂等、二次解析）                       |
| C1c | 块编辑体验        | 完成 | `/` 菜单、块拖拽、块类型转换、表格上下文栏、代码高亮、任务列表                                |
| C1d | 数学公式          | 完成 | 行内/块级双向；严格分隔符（货币不误判）；点公式就地改 LaTeX；输入规则与解析同一正则           |
| C1e | 阅读模式          | 完成 | 独立只读实例（同 schema），不写库，工具栏不出现                                               |
| C1f | 白板闭环          | 完成 | `Canvas` store CRUD（12 项双驱动测试）+ `#/canvas/<id>` 懒加载 Excalidraw + SVG 预览缓存      |
| C1g | 双语与视觉        | 完成 | i18n zh/en（默认中文）；蓝色主色 + 深色 rail + 暖纸面 Notes；窄屏布局                         |
| C1h | 质量门禁          | 完成 | 单测 484/35 通过；`notes.spec.ts` 5 passed；`sync.spec.ts` 5 passed；构建通过                 |

### WP6-C1.1 加固与跨平台验收（已完成，2026-12-09）

| #     | 工作包       | 状态 | 产物 / 证据                                                                                     |
| ----- | ------------ | ---- | ----------------------------------------------------------------------------------------------- |
| C1.1a | 依赖安全审计 | 完成 | `docs/SECURITY_AUDIT.md`：12 条逐条 GHSA + 依赖路径 + 可达性；修到 **0 条**（`overrides` 四条） |
| C1.1b | 功能回归     | 完成 | 单测 484、E2E 14、构建通过；`dist` 41 MB → 28 MB，mermaid 链整体移出                            |
| C1.1c | 桌面真实验收 | 完成 | 安装版 15 步真实点击；四层结论见 `DESKTOP.md` §2.8；截图 `docs/screenshots/desktop-*.png`       |
| C1.1d | 视觉修正     | 完成 | 深色/浅色对比度逐项实测，修掉 3 个 token；≤720px 工具栏改换行 + 无越界断言                      |
| C1.1e | 质量门禁     | 完成 | `npm run verify`、`playwright test`、`npm run security`、`cargo test --lib`（29）全绿           |

WP6-C1 的已知缺口（**未完成，不得视为已交付**）：

- ~~**Desktop 未验证**~~ **已补**（C1.1c）：安装版 15 步点击通过；仍有点不到的部分（滚轮缩放、
  右键菜单、原生文件对话框、系统深色主题），如实列在 `DESKTOP.md` §2.8 末尾。
- **块级多选 / 嵌套块内拖拽**未做；单块拖拽可用。**明确推迟到 WP6-C3**，理由：两者都要改
  ProseMirror 的选区模型（`NodeSelection` 扩展 + 跨节点事务），属于编辑器内核级改动，
  和「基础架构（搜索/命令面板）」不是一个风险等级，不该塞进加固包。
- **白板内图片**：Excalidraw `files` 计入文档大小，超过 1.2 MB 时丢弃并提示。
- **正文并发冲突副本**仍是历史技术债（同字段 LWW 取其一）。
- **`overrides` 维护**：四条覆盖是审计绿色的前提，上游升级 Excalidraw 时必须复查并重跑
  `npm run security` + 白板 E2E，否则会静默回退到带漏洞的版本。

## WP6 研究与规划（进行中，2026-12）

| #   | 工作包                                          | 状态 | 产物 / 证据                                                             |
| --- | ----------------------------------------------- | ---- | ----------------------------------------------------------------------- |
| A   | 竞品深度研究（Notion/Excalidraw/Folo/Obsidian） | 完成 | `docs/WP6_COMPETITOR_RESEARCH.md`                                       |
| B   | 现有实现全面审计                                | 完成 | `docs/WP6_EXISTING_IMPLEMENTATION_AUDIT.md`（数据层完备、差距在 UI 层） |
| C   | 能力差距矩阵                                    | 完成 | `docs/WP6_CAPABILITY_MATRIX.md`（P0：搜索/阅读模式/i18n）               |
| D   | 开源项目与技术方案评估                          | 完成 | `docs/WP6_OPEN_SOURCE_LANDSCAPE.md` + `docs/WP6_TECHNICAL_DECISIONS.md` |
| E   | 实施架构与工作包计划                            | 完成 | `docs/WP6_IMPLEMENTATION_ROADMAP.md`                                    |

## WP6-B 技术原型验证（进行中，2026-12）

| #   | 原型方向                 | 状态 | 核心结论                                                                                                    |
| --- | ------------------------ | ---- | ----------------------------------------------------------------------------------------------------------- |
| 1   | Notes 块编辑器与存储格式 | 完成 | Markdown 存储基本无损（唯一硬伤：块级公式转义）；Tiptap 首选（`docs/WP6B_NOTES_EDITOR_PROTOTYPE.md`）       |
| 2   | Excalidraw 白板集成      | 完成 | `Canvas.document` 能承载信封；需浏览器环境+懒加载（`docs/WP6B_CANVAS_PROTOTYPE.md`）                        |
| 3   | Library 进阶能力         | 完成 | **关键发现：Canvas/Field/Value/Template 缺 store CRUD，补法是机械工作**（`docs/WP6B_LIBRARY_PROTOTYPE.md`） |
| 4   | World 体验原型           | 完成 | Readability 正文提取实测可用；Connector 架构就绪（`docs/WP6B_WORLD_PROTOTYPE.md`）                          |
| 5   | 共享基础设施             | 完成 | FTS5 中文需预分词（实测可行）；i18next 方案确定（`docs/WP6B_SHARED_INFRASTRUCTURE.md`）                     |
| 6   | 视觉原型                 | 完成 | 字体混合策略 + 四模块氛围定义（`docs/WP6B_DESIGN_PROTOTYPE.md`）                                            |

**WP6 后续**：~~Notes 块编辑器~~ **已完成（WP6-C1）**。下一步 = 基础架构（搜索/命令面板/组件库收敛）→ World（正文提取/阅读体验）→ Library（属性/图谱）→ 统一设计语言。详见 `docs/WP6B_FINAL_DECISIONS.md`。

## WP6-B2 真实交互与视觉原型（进行中，2026-12）

| #   | 原型方向                 | 状态 | 核心结论                                                    |
| --- | ------------------------ | ---- | ----------------------------------------------------------- |
| 1   | Notes 块编辑器（浏览器） | 完成 | Tiptap 可用；块级公式转义在浏览器实锤，数学块需原样保留源码 |
| 2   | Excalidraw 集成          | 完成 | 浏览器集成成功（需显式引 CSS + 懒加载，48M）                |
| 3   | Library 进阶（Graph 等） | 完成 | d3-force 图谱可交互；Table/Board/Properties 可用            |
| 4   | World 信息流与阅读       | 完成 | 三栏信息流 + 阅读器可用，基础牢固                           |
| 5   | 共享基础设施             | 完成 | i18next 中英文切换可用；sql.js FTS5 仍待验证                |
| 6   | 三模块视觉原型           | 完成 | 深浅交汇（方向 C）+ 三模块氛围，真实页面验证                |

产出：`docs/WP6B2_*.md`（8 份）+ `prototypes/app/`（可运行原型应用 + 截图）。见 `docs/WP6B2_FINAL_REPORT.md`。

## 历史缺口（逐项状态）

- ~~Web UI 尚未接线~~：**已关闭**，`#/sync` 可见，四条流程都在浏览器里跑过。
- ~~浏览器真实 passkey 仪式未自动化~~：**部分关闭**。Playwright + Chromium 虚拟认证器已进 CI；真机仍靠人工抽检。
- ~~Web 端设备私钥明文存储~~：**部分关闭**。改为 AES-GCM 包裹 + 不可导出密钥，但**不防同源脚本**（ADR-0016）；终点是桌面钥匙串。
- 附件仅单次上传，无断点续传；上限 32 MB。
- 撤销后不重加密历史（已下载的明文收不回）。
- 服务端无内建限流/配额，公网部署前必须在代理层补。
- ~~依赖漏洞审计未跑通~~：已跑通。`fast-xml-parser@4.5.7` 有一个可达的 DoS 公告，升级到 5.12.1 后 `found 0 vulnerabilities`；代价是依赖面从 1 个包变 7 个（全 MIT），见 `OPEN_SOURCE.md` §2.1。
- **撤销只断未来**：被撤销设备已下载的数据仍是明文，收回需要全量重加密（`SECURITY.md` §6.1）。
- **附件与 op log 的备份/清理**：备份只覆盖数据库；`ops` 只增不删。

## 下一批工作包

### 1. 签名与发布（下一步优先）

安装包已经能装、能升、能卸、能重装（见上一节）。剩下的都是**发布**问题，不是功能问题：

- **代码签名**：需要 OV/EV 证书（付费，本阶段不购买）。签名后 SmartScreen 才不拦；
  在此之前，发布说明必须带安装包 SHA-256。
- **自动更新**（Tauri updater）：需要签名密钥与更新端点；未接入。
- x86 / arm64 安装包：`installer_target` 与 cargo target 都要配，当前只做 x64。
- 可复现构建：固定时间戳（`SOURCE_DATE_EPOCH`）并验证 NSIS 是否配合，当前未验证。
- 发布渠道：没有下载页、没有更新日志格式；先决定分发方式（自建 / 对象存储 / GitHub Releases）。
- `npm run desktop:dev` 的开发体验（本机未跑过）。
- 文件系统附件、开机自启、全局快速捕获。

### 2. 推送式同步与账户脱离

- SSE 或长轮询替换 5s 轮询（当前最坏延迟 5s，切换设备时能感觉到）。
- 账户登出 / 切换入口：现在接上就出不去，只能清站点数据。
- 验证：两端在线时改名在 500ms 内互相可见；脱离后本地数据完整、不再产生网络请求。

### 3. Notes 搜索与编辑深化

- 本地全文搜索（FTS5），中文分词方案验证。
- 编辑器懒加载出主包（当前 CodeMirror 内核在主包，见 `OPEN_SOURCE.md` §2.4）。
- 验证：1 万字文档输入延迟 < 16ms；搜索 1000 条笔记 < 50ms。

### 4. World 可靠性

- ~~用 `fast-xml-parser` 重写解析层~~ **已完成**（OPEN_SOURCE.md §3.9，15 个畸形样本即验收）。
- ~~内容清理（DOMPurify）后再渲染外部 HTML~~ **已完成**（`sanitize.ts` + 9 个测试）。
- ~~抓取失败重试、错误可见（`Source.lastError`）~~ **已实现**：`refreshSource` 把解析失败转成 `lastError`，UI 显示「抓取失败」。
- **后台定时刷新**：`fetchIntervalMinutes` 字段已就位，但定时循环未接（当前手动刷新）。
- 验证：20 个真实源的成功率与错误分类（未做，需要真实网络与 CORS 边界之外的源）。

### 5. Library 深化

- 白板：Excalidraw 嵌入原型（ADR 待写）。
- 模板与字段：`Template` / `FieldDefinition` / `FieldValue` 的编辑 UI。
- 图谱视图：`Relation` 的可视化与导航。
- Notes / World 按 Design System v1 逐项对齐（工具栏、footer、字号、empty 引导）。
- 验证：白板数据存取往返；一条内容在三种视图下同一份数据。

### 6. AI 能力层

- 提供商抽象（本地 / 云端），逐次授权 UI。
- 建议-确认流程：AI 产出的整理建议以「待审」形式呈现，用户确认后才写库。
- 验证：关闭 AI 后核心路径零网络请求；拒绝授权时不读取正文。

### 7. 数据自主权

- 完整导出（Markdown + 附件 + 元数据 JSON）。
- 导入恢复、版本迁移演练。
- 验证：导出→清库→导入，内容与归属完全一致。

## 优先级判断

1. **打包与签名**决定「本地优先」能不能交到别人手里：代码已经能在真实桌面跑起来，但还没有安装包。
2. **推送式同步与账户脱离**决定多设备是否好用：轮询 5s 的延迟在切设备时是能感觉到的，而「接上就出不去」是产品缺口。
3. **搜索**与**编辑器**决定日常留存。
4. **World 可靠性**与**Library 深化**决定差异化。
5. **AI** 是可选的，排在核心闭环之后。

## 不排期的事

- 团队协作、公开分享页、社交功能。
- 移动原生应用（先用响应式 Web）。
- 插件市场/第三方连接器 SDK（先让内置连接器稳定）。
- 服务端渲染与 SEO。
