# Stream 项目交接（2026-12-16）

这份文件用于把 Stream 交给未参与此前对话的 agent。仓库文档和实际 Git 状态优先于本文件；本文件只补足产品脉络、双工作树关系、当前未提交工作的风险和设计分支状态。先读根目录 `AGENTS.md`，再读下列项目文档，然后检查工作树；**不要先清理、重置、合并或覆盖任何改动**。

## 1. 首要操作

当前 `C:\Users\dada\Desktop\stream` 有用户工作区修改，必须原样保留并逐个审阅。先执行：

```powershell
git status --short --branch
git rev-parse HEAD
git diff --stat
git diff
git ls-files --others --exclude-standard
git worktree list
```

本次核查时（2026-12-16）：

| 工作树                             | 分支 / HEAD                                                                      | 状态与用途                                                                                                                         |
| ---------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `C:\Users\dada\Desktop\stream`     | `master` / `5f2641fc8d6d51aea6fa0e86067f6b69e130db19`                            | 主实现。15 个已跟踪文件有未提交改动，4 个新文件未跟踪；改动集中于设置与同步界面迁移。不可丢弃。                                    |
| `C:\Users\dada\Desktop\stream-wp7` | `design/wp7-stream-design-language` / `b6043bf9920a1557e88d3e9fa97a86fa04a61c49` | 设计工作树。本次 `git status --short` 干净；WP7 设计规范、决策台账和零依赖静态原型，无生产代码修改。不要从旧报告推断它与主线同步。 |

两树是 linked worktrees，共享 Git 元数据，但各有独立工作目录和分支。设计工作树始于较早的 master 基线；**不要直接把整条设计分支合入主线**：其中有大量历史设计文档与原型。按决策台账和明确批准的工作包选择性吸收。

主线当前未提交清单：

- 修改：`apps/web/src/App.tsx`、`components/Rail.tsx`、`components/icons.tsx`、`components/rail.css`、`i18n/resources.ts`、`lib/router.ts`、`styles.css`、`views/Sync.tsx`、`views/SyncBackup.tsx`。
- 修改：`docs/PROJECT_STATUS.md`、`docs/ROADMAP.md`、`docs/TESTING.md`、`docs/screenshots/sync-backup.png`、`tests/browser/backup.spec.ts`、`tests/browser/sync.spec.ts`。
- 未跟踪：`apps/web/src/views/Settings.tsx`、`docs/screenshots/settings-sync.png`、`tests/browser/settings.spec.ts`。

初步 diff 意图：Rail 底部加入设置入口；`#/settings/sync` 成为同步与备份入口；`#/sync` 被解析到新位置并用 `replaceState` 改写；`SyncView` 降为 Settings 内的 `SyncSections`；增加推送连接状态说明和设置 E2E。它是未完成的本地改动，需审阅完整 diff 和测试后才能判断是否完成。留意与 WP7 台账中 S-13「别名/重定向待用户确认」的冲突：实现改写 URL，但台账状态仍待确认，不能把实现反推为产品批准。

## 2. 新 agent 必读材料

在主线目录先读：

1. `AGENTS.md`（工程契约、门禁、产品升级条件）。
2. `docs/PRODUCT.md`（锁定产品定义；修改需显式确认）。
3. `docs/ARCHITECTURE.md` 与 `docs/DATA_MODEL.md`（分层与领域模型）。
4. `docs/PROJECT_STATUS.md`、`docs/ROADMAP.md`（最近验证过的事实与下一步；注意文件可能不含未提交改动）。
5. `docs/DESIGN.md`、`docs/DESIGN_SYSTEM.md`、`docs/COMMANDS.md`、`docs/TESTING.md`。
6. 相关 ADR、`docs/SECURITY.md`、`docs/WEB_SYNC.md`、`docs/SECURITY_AUDIT.md`。

在设计工作树读：

- `docs/WP7_DECISION_LOG.md`：唯一状态台账；优先级最高。状态有「已确认、设计提案、待用户确认、待工程验证、已实现（生产/原型）、已验收、已推翻」。
- `docs/WP7_DECISION_PROPOSAL.md`：为何有待决项和给用户的选项。
- `docs/WP7_FACT_MATRIX.md`：设计断言与工程证据对照。
- `docs/WP7_COORDINATION.md`：与主线工程事实同步记录。
- `docs/stream.design.md`：长篇设计语言与交互规范；部分建议不是已批准决定。
- 相关专题：`WP7_RAIL_A2.md`、`WP7_SETTINGS_IA.md`、`WP7_COMMAND_PALETTE.md`、`WP7_CONTROLS.md`、`WP7_ICONS.md`、`WP7_TOKEN_DECISIONS.md`。
- `WP7_FINAL_REPORT.md` 是第 1 轮报告，文件顶部明确标记有结论被推翻，**不可作为实施依据**。较早 `WP7_HANDOFF_*` 亦可能过期，按最新台账和当前代码校准。

用户要求新 agent 开始前执行 `npm run verify`。严格遵守根 `AGENTS.md`；若只是审阅/交接且用户未要求新增验证，先核对现有状态，任何新执行验证都应报告真实结果，不得声称未运行的检查通过。

## 3. Stream 是什么

Stream 是**本地优先的个人数字环境**，把读到的、写下的、整理的内容放在用户掌控的空间里；AI 是可关闭、可替换的能力层。六个面：Home、Notes、World、Library、AI、Connectors。核心产品承诺：离线可用、数据用户所有、默认不上传、可导出、自动行为可审查撤销、同步客户端定义冲突、中继只搬运密文。

已锁定重点：

- Notes 独立于 Library；Markdown 是唯一规范存储，`notes.text` 不因编辑器换代变更。当前编辑器是 Tiptap 块编辑器（ADR-0028），不是旧报告中的 CodeMirror。
- World 原生支持 RSS/Atom/JSON Feed；非 RSS 通过 connector 或 capture，不做任意网站爬虫核心。Article 进 Library 是引用，不复制/同步正文。
- Library 的 Space 与 Node 分离，一个 Node 可多空间归属；Membership 不等于 Relation；删除用 tombstone。
- AI 是 Core 之上的可选层，不能静默改写用户数据。
- 同步是端到端加密；密钥不落数据库、不进 op、不交给中继。服务端不读明文。
- 工程复用成熟生态，第三方库不得侵入领域模型；依赖、同步、安全、测试与文档约定看 `AGENTS.md`。

## 4. 用户协作与对话脉络

ChatGPT 项目 `stream` 下有两条互补对话线：

- **产品 / 设计线**（代表聊天：「Stream产品理念梳理」「设计灵感借鉴方式」及其编号续篇）：讨论产品定义、交互、竞品、视觉和决策。该线用户希望 agent 主动做大多数常规决策，但重大产品哲学、隐私安全、持续成本、不可逆操作或需求歧义必须升级；要把决定记入文档，避免反复讨论。
- **工程 / 实现线**（「策划Stream实现方案」及 (1)–(4)）：把确认的设计转换成工作包、实现、验证和记录。两个对话不能各自形成路线图；设计决策输入工程，工程约束和验收事实反馈设计。

讨论形成的重要方向：World 是 Information Flow 而不只是 RSS Reader，RSS 是开放基础、connector 扩展、Universal Capture 补充；AI 作为独立能力层，适度主动、需要可检查/暂停/干预，Memory 不能成为不透明第二知识库；界面先保证功能可达，再折叠界面，Esc 可逆退出层级，不采用自由拖拽面板。WP7 Rail 用户曾选择 B（4 个内容环境 + 独立 AI + 底部 Settings 的分组方向），但**具体品牌图标、控件圆角/高度、Settings 全 IA、主题和语言存储、单键快捷键等仍按台账待确认项处理**。

其它项目外聊天（数学、生活、工具等）与 Stream 无关，不应纳入产品决策。ChatGPT 历史检索覆盖本次可见的活动历史页；项目筛选识别到 `stream` 项目中的多条设计与实现对话。聊天读取 API 有返回长度限制，因此本交接是高价值决策摘要而非逐字档案；如某项有争议，回到对应聊天原文和台账核实。

## 5. 设计工作树的当前含义

WP7 是体验与设计语言工作包。交付物包括设计 token、Rail / Focus / Immersive 模式、布局、命令面板规范、Settings IA、图标/控件方案、参考研究、事实矩阵和多个可运行静态原型。原型不读生产数据、不参与构建，只证明交互构想。

重要规则：

- `WP7_DECISION_LOG.md` 是决定状态唯一来源。设计提案不能写成用户确认；「已实现（原型）」不证明生产已实现；未决项不得凭视觉稿进入不可逆生产决策。
- `stream.design.md` 主视觉方向写为暖纸 + 深色 rail + 蓝色强调，但具体方案须检查台账决策状态。
- 设计主张“先有键盘/命令/上下文菜单，再收起 chrome”；内容列优先、索引可收起；Esc 层级退出；Focus/Immersive 交互规则见规范。
- 搜索现在已在主线实现（C2c），命令注册表已实现（C2d）；早期报告的“搜索未实现”是过期事实。搜索是子串匹配，分数不是 BM25，不返回总数，前端不应二次截断 snippet。
- `WP7_FINAL_REPORT.md` 第 1 轮中的 icon B 推荐、ghost 数值等部分判断被后续证据推翻，文件自身有警告。
- 当前主线 `stream` HEAD 已晚于设计文档工程核查基线 `9a95144`；任何实施前需重新核对真实代码与台账的工程事实，不可照抄旧行号/旧状态。

## 6. 主线进展与风险（以本次事实为准）

已落地：同步基础设施 / E2EE 服务与跨设备测试、Tauri 桌面基础、World、Library、Tiptap Notes、搜索 C2c、命令注册表 C2d、WP6-C3 块级多选与拖拽。项目状态文档记载 WP6-C1.1 安装版验收、生产依赖 audit 归零；dev-only `tinypool` 风险仍记录待处理。所有这些都应在接手时从最新 `PROJECT_STATUS.md` 与代码核实，不照搬旧工作包总结。

最近已知下一批讨论有数据自主权备份/恢复（已有备份机制但 UI 入口曾缺）、推送同步、发布工程以及 WP7 收敛后的 C2e；优先级需以当前 `ROADMAP.md` 和未提交改动为准，不自动把旧建议当现在的指令。

## 7. 新 agent 的安全接手步骤

1. 检查两个工作树状态、未跟踪文件、HEAD、分支和 `git worktree list`；任何状态变化都记录下来。
2. 不覆盖 `stream` 未提交改动，不切换或清理工作树；如果需要编辑，先区分用户已有 diff 与新改动。
3. 读主线项目文档和 WP7 决策台账；按需查看相关 ChatGPT 原对话，而非要求用户重复已经记录的信息。
4. 对 Settings/Synchronization 当前改动逐文件审阅，核对它是否越过未决 IA 或旧路由决策；给出差异事实而非猜测。
5. 对任何待用户确认的产品决策先继续独立的可逆调研与实现准备；不能静默更改锁定产品承诺。
6. 按根 `AGENTS.md` 的测试、文档和安全门禁执行工作。修 bug 先加复现测试；用户流程改动在真实浏览器验证；同步/跨设备需真实链路。
7. 最终报告区分：已观察事实、推断、已确认决策、设计提案、待确认、未验证项；给出绝对路径、实际测试结果与剩余风险。

## 8. 可直接贴给新 agent 的启动提示

> 你接手的是 Stream 项目。先完整读 `AGENTS.md`、`docs/PRODUCT.md`、`docs/ARCHITECTURE.md`、`docs/DATA_MODEL.md`、`docs/PROJECT_STATUS.md`、`docs/ROADMAP.md`，再读 `HANDOFF_FOR_NEW_AGENT.md` 和设计工作树 `C:\Users\dada\Desktop\stream-wp7\docs\WP7_DECISION_LOG.md`。主工作树 `C:\Users\dada\Desktop\stream` 的 `master` 在 HEAD `5f2641f` 附近且存在用户未提交设置/同步迁移改动；设计工作树 `C:\Users\dada\Desktop\stream-wp7` 的 `design/wp7-stream-design-language` 是独立且较旧基线的设计分支。第一件事核验当前真实状态与未跟踪文件，保护所有既有改动；不要 reset、clean、合并整条设计分支或把设计提案当成用户批准。设计/产品与工程对话是两条协同线，重大产品、隐私、安全、成本或不可逆决定需升级。`WP7_DECISION_LOG.md` 是设计决定状态唯一来源；旧报告可能过时。完成状态分析后，从主线最新路线图和当前工作区改动推导下一步，先陈述可验证事实、差异和风险，再实施获授权且符合契约的工作。
