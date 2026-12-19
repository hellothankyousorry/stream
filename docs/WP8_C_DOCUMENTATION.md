# WP8-C · 文档导航与决策治理

2026-12-19 · 主工作树 `master @ 5f2641f`（含未提交的 WP7-B、WP8 等候选修改）；WP7 独立设计树 `design/wp7-stream-design-language @ b6043bf`。此句所述为 C 交付时的历史状态。12-19 WP8-I 已验证最终合并候选，见 [综合验收](WP8_I_ACCEPTANCE.md)。

## 1. 权威来源与阅读顺序

| 问题                   | 入口                                                                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 产品承诺、工程约束     | [PRODUCT](PRODUCT.md)、[AGENTS](../AGENTS.md)                                                                                                      |
| 运行边界、数据与协议   | [ARCHITECTURE](ARCHITECTURE.md)、[DATA_MODEL](DATA_MODEL.md)、[SYNC](SYNC.md)、[SYNC_SERVICE](SYNC_SERVICE.md)                                     |
| 已接受的技术决定       | [ADR 索引](adr/README.md)；旧 ADR 若被取代，读新 ADR                                                                                               |
| 安全承诺、实际密钥存储 | [SECURITY](SECURITY.md)、[ADR-0016](adr/0016-web-key-storage.md)、[SECURITY_AUDIT](SECURITY_AUDIT.md)                                              |
| 当前用户流程           | [DESIGN](DESIGN.md)、[WEB_SYNC](WEB_SYNC.md)、[COMMANDS](COMMANDS.md)、[DESKTOP](DESKTOP.md)、对应生产代码                                         |
| 本阶段工作与门禁       | [PROJECT_STATUS](PROJECT_STATUS.md)、[ROADMAP](ROADMAP.md)、[WP8 工作包](WP8_WORK_PACKAGES.md)、[TESTING](TESTING.md)；具体结果读 A/B/E/F 专项报告 |
| 后续优先级             | [NEXT_WORK_PACKAGES](NEXT_WORK_PACKAGES.md)、ROADMAP                                                                                               |
| 设计建议与用户裁定     | [全产品设计资料](../design/README.md)、WP7 独立决策台账（见 §3）                                                                                   |

以代码和可重现验证确认实现事实；以产品定义、已接受 ADR、明确用户裁定确认设计承诺。发生不一致时保留证据、查适用版本及决策状态。阶段报告内的门禁数字、截图及性能结果只适用于当时构建。

## 2. A-05 / A-13 事实核对

| 事项         | 当前事实及边界                                                                                                                                                 | 核对入口                                                                                                                                                              |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 安装版       | 0.1.0→0.1.1 历史生命周期 96 项；12-18 生命周期超时后 Explorer 手动覆盖到 0.1.1，库和 vault 哈希不变。两次 Save As 未保存；安装版恢复、坏文件拒绝及回滚还待验。 | [DESKTOP](DESKTOP.md)、[TESTING](TESTING.md) WP6-A2                                                                                                                   |
| SSE          | 通知触发独立同步；5 秒定时器及 60 秒兜底仍在。WebView2 后台行为、500ms 端到端指标待验。                                                                        | [同步控制器](../apps/web/src/lib/sync.ts)、[SSE 集成](../tests/sync-push.test.ts)、[WEB_SYNC](WEB_SYNC.md)                                                            |
| C2 搜索      | 归一化标题及正文的 `instr()` 子串查询；支持中文两字查询。FTS5、面板 UI 与 C3 等级属其他范围。                                                                  | [SQL Store](../packages/db/src/store.ts)、[COMMANDS](COMMANDS.md)、[ROADMAP](ROADMAP.md) C2                                                                           |
| 备份 vs 导出 | SQLite 库含附件字节；守卫、恢复时钟栅栏；跨设备 A→B 定向 6/6。单笔记 Markdown 可导出；整库 Markdown + 附件 + 元数据 JSON 尚未实现。                            | [备份实现](../apps/web/src/lib/backup.ts)、[时钟测试](../tests/clock-floor.test.ts)、[WP6-A2](WP6_A2_BACKUP_DESIGN.md)                                                |
| 设置与旧地址 | 候选 Settings 只有数据与同步页；`#/sync` 映射并改写到 `#/settings/sync`；`#/ai`、`#/connectors` 仍可作为顶层路由。S-13 尚未确认。                              | [路由](../apps/web/src/lib/router.ts)、[Settings](../apps/web/src/views/Settings.tsx)、[设置测试](../tests/browser/settings.spec.ts)                                  |
| Web 密钥     | 生产入口 `platform/web.ts → createBrowserVault → EncryptedVault`；不可导出包装密钥不能阻止同源脚本。历史 WebStorageVault 仍公开且可测试，兼容接口保留。        | [WebPlatform](../apps/web/src/platform/web.ts)、[vault 适配](../apps/web/src/lib/vault.ts)、[历史接口](../packages/identity/src/vault.ts)、[SECURITY](SECURITY.md) §5 |

12-18 安装记录的初次超时、旧安装版对话框取消、静默安装未覆盖、Explorer 成功覆盖、新版 Save As 访问失败及浏览器清理挂起，汇总保存在 TESTING 的 WP6-A2 复验段落，ROADMAP 与 PROJECT_STATUS 引用该证据。12-17 和 12-18 的门禁结果仍属于历史，当前执行由 F/E 报告负责。

## 3. WP7 设计树及未决事项

WP7 设计台账与材料已纳入 WP8-I 合并候选，可直接读取 [决策台账](WP7_DECISION_LOG.md)、[决策提案](WP7_DECISION_PROPOSAL.md)、[设置 IA](WP7_SETTINGS_IA.md) 和 [命令面板](WP7_COMMAND_PALETTE.md)。历史固定版本也可从同级 `stream-wp7/docs/` 或本地 Git 读取：

```powershell
git show b6043bf:docs/WP7_DECISION_LOG.md
git show b6043bf:docs/WP7_DECISION_PROPOSAL.md
git show b6043bf:docs/WP7_SETTINGS_IA.md
git show b6043bf:docs/WP7_COMMAND_PALETTE.md
```

B 阶段历史 [候选与预演记录](WP8_B_REPOSITORY.md) 与 WP8-I 的最终验收共同提供来源。以下材料仍按决策台账所列状态解释。

- 决策优先读 `WP7_DECISION_LOG.md`（版本 b6043bf），提案与编号映射见 `WP7_DECISION_PROPOSAL.md`；`stream.design.md` 为设计规格，按决策台账解释状态。
- Settings 待用户裁定 S-01（六页 IA）、S-02（诊断高级折叠）、S-07（分组）、S-08（语言开关）、S-09（密度/减少动效）、S-10/S-11（主题/语言作用域）、S-12（整库导出位置）、S-13（旧路由别名或改写）。当前候选布局不升级台账状态。
- WP7-G 待用户裁定 G-08（最近项是否固定）、G-09（搜索结果预览）、G-18（单键快捷键），另 G-11 能力等级暴露待工程验证；C2e 面板 UI 仍阻塞。
- 另有 A-11（审查记录存储）、T-08（圆角）、T-09b（按钮高度）、I-03/I-04/I-05/I-12/I-13（图标形态、大小、Rail 关系及配色）待用户裁定。完整列表及工程待验证项见决策台账 §0.1、§1–6、§9.2。R1–R4 的「接受推荐」方式未成为已确认决定。
- `WP7_FINAL_REPORT.md` 是 2026-12-09 第一轮、基线 `1b97510` 的历史报告；其中旧 faint 值、图标 B 首选及无全文搜索等结论已被后续证据更新。交接 `WP7_HANDOFF_2026-12-09*.md` 为各轮快照，以最新台账为准。原型、截图只说明当时原型效果。

## 4. 阶段资料索引（保留原路径）

| 时间 / 适用版本                                      | 历史阅读入口                                                                                                                                                                                                                                                                                                            | 当前解释来源                                                  |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 2026-12，WP5 完成基线 `366c5c9`、WP6-A 发现研究      | [发现审计](WP6_DISCOVERY.md)、[实现审计](WP6_EXISTING_IMPLEMENTATION_AUDIT.md)、[竞品](WP6_COMPETITOR_RESEARCH.md)、[能力矩阵](WP6_CAPABILITY_MATRIX.md)、[开源景观](WP6_OPEN_SOURCE_LANDSCAPE.md)、[技术决定](WP6_TECHNICAL_DECISIONS.md)、[实现路线](WP6_IMPLEMENTATION_ROADMAP.md)                                   | PRODUCT、ROADMAP、已接受 ADR；属于调研与工作计划              |
| 2026-12，WP6-B 原型阶段                              | [综合评估](WP6B_FINAL_DECISIONS.md)、[Notes](WP6B_NOTES_EDITOR_PROTOTYPE.md)、[Canvas](WP6B_CANVAS_PROTOTYPE.md)、[Library](WP6B_LIBRARY_PROTOTYPE.md)、[World](WP6B_WORLD_PROTOTYPE.md)、[共享基础](WP6B_SHARED_INFRASTRUCTURE.md)、[视觉](WP6B_DESIGN_PROTOTYPE.md)                                                   | WP6-B2 浏览器原型、后续实施与 ADR                             |
| 2026-12，WP6-B2 真实交互原型（正式重建前）           | [最终报告](WP6B2_FINAL_REPORT.md)、[跨模块](WP6B2_CROSS_MODULE_VALIDATION.md)、[Notes](WP6B2_NOTES_EDITOR_PROTOTYPE.md)、[白板](WP6B2_EXCALIDRAW_PROTOTYPE.md)、[Library](WP6B2_LIBRARY_PROTOTYPE.md)、[World](WP6B2_WORLD_PROTOTYPE.md)、[共享基础](WP6B2_SHARED_INFRASTRUCTURE.md)、[视觉](WP6B2_VISUAL_PROTOTYPE.md) | ADR-0028、ROADMAP WP6-C2（FTS5 不可用后的 C2 实现）、生产代码 |
| 2026-12-09 至 12-18，WP6-C1/C3、A2/A3 实施与桌面验证 | [桌面验收](WP6_DESKTOP_VALIDATION.md)、[备份设计](WP6_A2_BACKUP_DESIGN.md)、[推送设计](WP6_A3_SYNC_DESIGN.md)、[块选区设计](WP6_C3_DESIGN.md)                                                                                                                                                                           | PROJECT_STATUS 分阶段记录、TESTING、DESKTOP、WEB_SYNC         |
| 2026-12-18/19，WP8 主工作树与独立候选                | [A 基线审计](WP8_A_AUDIT.md)、[B 候选及合并预演](WP8_B_REPOSITORY.md)、[E 依赖研究](WP8_E_RESEARCH.md)、[F 稳定性](WP8_F_TEST_STABILITY.md)、[交接快照](../HANDOFF_FOR_NEW_AGENT.md)                                                                                                                                    | 各工作包的最新实际门禁与 PROJECT_STATUS                       |

历史截图留在 [screenshots](screenshots/)；不移动原文件，不重新生成图片，也不改变历史报告的原结论。维护时将新的事实写入对应权威文档并链接证据；如技术决策改变，按 ADR 索引规则新增替代决策。

## 5. 文档导航与链接检查工具调研

仓库已有 Prettier、GitHub Markdown 及 `marked`（编辑器的传递依赖），没有专门的 CI 链接检查任务。

- [GitHub Markdown 规范](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax)：本轮直接使用相对文件链接，避开跨工作树及容易随标题变化而失效的锚点。
- [remark-validate-links](https://github.com/remarkjs/remark-validate-links)（MIT，unified 生态维护，13.x 支持 Node 16+）：CLI 支持 Git 仓库本地链接、图片及跨文档标题；需引入 remark CLI 与插件，适合未来固定离线 CI 门禁。
- [lychee](https://github.com/lycheeverse/lychee)（MIT/Apache-2.0，Rust CLI 及 GitHub Action，项目仍有维护文档）：可查本地文件、片段与网络链接；本轮额外二进制/Action 会增加工具链与配置，广泛网络检查也会遇到当前环境限制。

本轮最小维护方案为相对文件链接、现有 Prettier 及以现有 Markdown 解析器进行一次本地检查。无新增生产依赖、开发依赖或 CI 任务。持续门禁若有需求，优先原型验证 remark CLI 的离线行为，再决定是否引入，避免费用及外网波动影响当前门禁。

## 6. C1–C3 验收（2026-12-19）

- 文档范围 Prettier 检查通过；全仓 `npm run verify` 的格式阶段也通过。协调方要求 I 统一进行最终全量门禁，本轮在 lint 阶段结束等待，未记录后续 lint、类型检查、测试或构建通过。
- 使用当前安装的 `marked` 解析 README、C 文档、此次修订的权威文档、ADR 及设计入口等 12 份 Markdown；168 条本地文件或目录链接均存在，0 断链。3 条外部链接未作联网存活门禁；生态候选来自其官方资料。没有本地标题片段需要检查。
- `git cat-file -e` 核实固定设计提交 `b6043bf` 中的决策台账、裁定提案、Settings IA 和命令面板规范均存在；`git diff --check` 通过，未暂存或提交文件。
- 本轮更新 README、PROJECT_STATUS、ROADMAP、TESTING 历史段落、WEB_SYNC、SECURITY、DESIGN、OPEN_SOURCE、WP8_WORK_PACKAGES，并新增本文。历史安装证据和截图原路径保留，未变更业务实现或 F/E 专项报告。A-05/A-13 文档处置完成，设计裁定、安装验收及正式合并仍按对应工作包办理。
