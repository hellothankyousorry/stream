# 架构决策记录

一个决策一个文件，按编号递增。格式：背景 → 决策 → 考虑的替代方案 → 后果 → 迁移/验证。

**不要修改已接受的 ADR 的结论。** 改变主意时新写一个 ADR，标注 `取代 ADR-XXXX`，并在旧文件顶部加一行指回。

| 编号                                            | 决策                                                  | 状态                               |
| ----------------------------------------------- | ----------------------------------------------------- | ---------------------------------- |
| [0001](./0001-monorepo-and-layering.md)         | Monorepo、严格类型与模块分层                          | 已接受                             |
| [0002](./0002-sqlite-persistence.md)            | SQLite 作为唯一持久层，驱动可替换                     | 已接受                             |
| [0003](./0003-field-level-lww-hlc.md)           | 操作日志 + 字段级 LWW + HLC                           | 已接受                             |
| [0004](./0004-tombstone-deletion.md)            | 删除是墓碑，不是物理删除                              | 已接受                             |
| [0005](./0005-hlc-absorbs-remote.md)            | HLC 吸收远端时钟                                      | 已接受                             |
| [0006](./0006-attachment-content-addressing.md) | 附件元数据同步，字节内容寻址                          | 已接受                             |
| [0007](./0007-minimal-sync-transport.md)        | 同步传输层只有两个方法                                | 已接受                             |
| [0008](./0008-space-node-membership.md)         | Space / Node 分离，Membership 与 Relation 分离        | 已接受                             |
| [0009](./0009-reuse-before-reinventing.md)      | 复用优先                                              | 已接受                             |
| [0010](./0010-web-frontend-stack.md)            | Web 前端栈选择                                        | 已接受                             |
| [0011](./0011-e2ee-envelope.md)                 | 端到端加密批次信封与分层密钥                          | 已接受                             |
| [0012](./0012-sync-service-single-process.md)   | 同步服务：单进程 Hono + SQLite 中继                   | 已接受                             |
| [0013](./0013-attachment-addressing.md)         | 附件：密钥化内容寻址 + 密文 blob                      | 已接受                             |
| [0014](./0014-device-enrollment.md)             | 设备加入、授权与撤销轮换                              | 已接受                             |
| [0015](./0015-local-backup.md)                  | 本地备份 = SQLite 字节，不含密钥                      | 已接受                             |
| [0016](./0016-web-key-storage.md)               | Web 密钥存储：AES-GCM 包裹 + 不可导出密钥             | 已接受                             |
| [0017](./0017-association-uniqueness.md)        | 业务唯一性归应用层，不归数据库约束                    | 已接受                             |
| [0018](./0018-desktop-shell-tauri.md)           | 桌面外壳选 Tauri 2（对比 Electron / 原生）            | 已接受                             |
| [0019](./0019-desktop-database.md)              | 桌面数据库：先复用 WASM 驱动 + 原子写文件             | 已接受                             |
| [0020](./0020-desktop-keychain.md)              | 桌面密钥存系统钥匙串（Credential Manager）            | 已接受                             |
| [0021](./0021-desktop-vault.md)                 | 桌面密钥库：根密钥进钥匙串，密文放文件                | 已接受                             |
| [0022](./0022-chromium-sandbox.md)              | 从不关闭 Chromium 沙箱（`--no-sandbox` 仅限诊断）     | 已接受                             |
| [0023](./0023-windows-installer.md)             | Windows 安装包：NSIS per-user，卸载保留数据           | 已接受                             |
| [0024](./0024-note-editor-codemirror.md)        | 笔记编辑器选 CodeMirror 6 + KaTeX（Markdown 存储）    | 已接受（编辑内核部分由 0028 取代） |
| [0025](./0025-world-data-model.md)              | World 数据模型：Article 本地缓存、ArticleState 同步   | 已接受                             |
| [0026](./0026-feed-fetching.md)                 | Feed 抓取架构：Desktop Rust 命令 + Web CORS 边界      | 已接受                             |
| [0027](./0027-article-reference.md)             | World 文章进 Library 用 Article Reference，不复制正文 | 已接受                             |
| [0028](./0028-note-block-editor.md)             | 笔记编辑器：Tiptap 块编辑，Markdown 仍是唯一规范存储  | 已接受                             |

| [0029](./0029-readable-library-export.md) | 整库可读 ZIP 导出 | 已接受 |

## 待决策

- 正文协同层（Yjs vs Automerge vs Loro）——WP6-B 结论：**不默认引入 CRDT**，正文协同是独立后继工作（见 `docs/WP6B_NOTES_EDITOR_PROTOTYPE.md` §3.4）。
- 搜索（SQLite FTS5 + 中文分词方案 vs 前端索引）——**WP6-B 已实测**：FTS5 默认分词对中文不可用，预分词（segmentit）+ unicode61 可行。Web 端 sql.js FTS5 支持待验证。见 `docs/WP6B_SHARED_INFRASTRUCTURE.md`。
- 白板引擎（Excalidraw 集成）——**WP6-B 已确认** `Canvas.document` 能无损承载 Excalidraw 信封；**WP6-C1 已在真实产品里跑通创建/编辑/保存/重开与预览**，信封格式记在 `docs/DATA_MODEL.md` 与 ADR-0028。是否单独立 ADR 取决于是否还要引入第二个白板引擎。
- 国际化方案（i18next）——WP6-B 维持倾向（i18next + react-i18next），低风险工程工作。

> ADR 编号即决策顺序，不预留空号：新增决策取当前最大编号 + 1，并在上表追加一行。
> WP6-B 已把多项决策从「理论判断」推进到「实测结论」，正式接受需在重建阶段结合 UI 原型落地后新写 ADR。
