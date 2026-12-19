# WP8-B · 工作树治理与合并准备

2026-12-19 · 基线审阅记录 · Windows / Git 2.56.0.windows.3 / Node 24.21.0 / npm 11.19.0

**结论：B1–B3 的盘点、独立候选、双亲合并预演和新检出文件完整性检查已交付。正式 master 合并暂停。** 原工作树的质量门禁复现 A-01/A-02；全新检出的 `npm ci` 另有锁文件缺项，且 S-13 仍待裁定。以下候选提交和合并仅存在于独立本地仓库及 bundle，用于后续复核、回退与重新验收。

## 1. B1 · 两条历史与远端

| 项目                   | 主线                                                                               | WP7 设计                                   |
| ---------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------ |
| 工作树                 | `C:/Users/dada/Desktop/stream`                                                     | `C:/Users/dada/Desktop/stream-wp7`         |
| 分支                   | `master`                                                                           | `design/wp7-stream-design-language`        |
| HEAD                   | `5f2641fc8d6d51aea6fa0e86067f6b69e130db19`                                         | `b6043bf9920a1557e88d3e9fa97a86fa04a61c49` |
| 相对共同祖先的独有提交 | 12                                                                                 | 15                                         |
| 同步状态               | 较本地 `origin/master`（`e6decf76381cebaf8101caf5a07e7ed508eaed07`）领先 25 个提交 | 无 upstream                                |

共同祖先为 `1b97510db0182066c655ea7647686bc7ba580240`。两棵源工作树索引起初为空，HEAD 与 A 审计一致。主线领先远端跟踪引用的 25 个提交中，13 个从 WP6 发现审计推进到共同祖先，另 12 个含依赖审计修复、对比度、桌面验收、文字 scale、搜索索引、命令注册、块操作、备份、SSE 与恢复围栏。WP7 独有 15 个提交主要记录设计规格、研究、决策提案、截图和 HTML/SVG 原型。

实际远端查询执行两次：

- `git ls-remote --symref origin HEAD` 失败，schannel `SEC_E_NO_CREDENTIALS (0x8009030e)`。
- 仅本次切换 Git 的 TLS 实现为 OpenSSL，`git -c http.sslBackend=openssl ls-remote --symref origin HEAD` 退出 128，凭据存储无法写入，交互用户名提示不可用。

未变更全局 Git 配置，也未运行 fetch 或 push。源仓库无 `refs/remotes/origin/HEAD`。实际托管默认分支及远端最新提交仍未获知，本地跟踪引用只能证明此前的 master 状态。CI 的 push/PR 过滤器均为 `[main]`，留给 F 在正常授权的网络环境核对实际默认分支与触发策略。A-04 尚未关闭。

### 原生 Git 能力选择

采用 Git 自带的 `clone --no-hardlinks`、`merge-tree --write-tree`、`merge --no-ff`、`bundle create/verify`、`hash-object` 和 `fsck`。这些命令在现有 Git 版本均已实测。Git 是成熟的 GPL-2.0-only 版本管理工具，项目已使用 git；本次仅调用既有 CLI，无应用依赖、无自建版本管理代码。独立 clone 的对象库不共享硬链接，预演产生的 index、refs 和对象与原两工作树隔离。

## 2. B2 · 原候选归属及提交顺序

起初主线共有 18 个已跟踪修改、23 个未跟踪文件。与 A 审计的 22 个未跟踪文件相比，新增计数为 A 审计报告本身。对 41 个文件全部记录 SHA-256；候选纳入其中 40 个。下面提交均在独立 clone 中产生，提交身份为本地候选标记 `WP8 candidate`。

| 顺序 / 候选提交 | 归属及文件（相对仓库根）                                                                                                                                                                                                              | 内容核对与正式接收条件                                                                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 / `eb8e4d3`   | `tests/clock-floor.test.ts`、`tests/support/test-server.ts`                                                                                                                                                                           | WP6-A2 A→B 备份、附件字节、A 后续写入的收敛测试；辅助函数参数改为只依赖 client。同组保留。原工作区该套件实测 6/6。                                                                                               |
| 2 / `a467fd1`   | `apps/web/src/App.tsx`、`components/{Rail.tsx,icons.tsx,rail.css}`、`i18n/resources.ts`、`lib/router.ts`、`styles.css`、`views/{Sync,SyncBackup,Settings}.tsx`（均在该 src 下）；`tests/browser/{backup,notes,sync,settings}.spec.ts` | WP7-B 设置入口、备份迁移、同步推送状态、安全文案；Settings 新文件与全部引用及浏览器断言同组。包含 CDP detach 和截图输出隔离。S-13 及实际浏览器门禁待闭合。                                                       |
| 3 / `b5043b9`   | `docs/{PROJECT_STATUS,ROADMAP,TESTING}.md`、`docs/screenshots/{sync-backup,settings-sync}.png`                                                                                                                                        | 用户已有状态记录、历史安装证据及截图；文档同时含设置/恢复两类事实和重复复验段，先完整保存，C 按证据整理。两个 PNG 原字节保留，未重新生成。                                                                       |
| 4 / `8c25f0e`   | `design/`（15 个 Markdown）                                                                                                                                                                                                           | 用户全产品设计资料。保留 README、adoption-roadmap、cross-module、decision-and-validation、design-system-and-type、product-design，8 个模块方案和 research/product-patterns。与 WP7 提案共存，决策状态交 C 核对。 |
| 5 / `f3216d9`   | `HANDOFF_FOR_NEW_AGENT.md`、`docs/{NEXT_WORK_PACKAGES,WP8_A_AUDIT,WP8_WORK_PACKAGES}.md`                                                                                                                                              | 交接和工作包治理资料，原样保存。C 区分历史快照与当前入口。                                                                                                                                                       |
| 本机文件        | `Stream.lnk`                                                                                                                                                                                                                          | 原处保留、进行哈希核对；未读取目标、未纳入源候选。                                                                                                                                                               |

候选组 1–5 分别含 2、14、5、15、4 个文件，总计 40 个文件。设置组的 `App.tsx` 引用与新增 `Settings.tsx`、路由、Rail、语言资源、样式和测试同步落入候选；新检出中三份新增关键文件（Settings、settings.spec、settings-sync.png）均由 Git 跟踪。测试脚本的截图改为 `test-results/`，与旧的历史截图路径已分开。

原 WP7 工作树另有以下文件，均保持原处：

| 归属                     | 文件                                                                                    | 处理                                               |
| ------------------------ | --------------------------------------------------------------------------------------- | -------------------------------------------------- |
| 可能可复用的设计生成脚本 | `tmp/g0.py`、`g1.py`、`g2.py`                                                           | 保留，尚未确认脚本的源码归档价值。                 |
| 可能的设计证据           | `tmp/final-home.png`、`tmp/wp7/{home,library,notes-focus,palette,worlds-immersive}.png` | 保留，正式证据归属待设计评审确认，不覆盖已跟踪图。 |
| 生成缓存和本机日志       | `tmp/__pycache__/g{0,1,2}.cpython-314.pyc`、`tmp/wb-ext-debug.log`                      | 保留；前 3 个未跟踪，日志已由 `*.log` 忽略。       |

WP7 的 12 个未跟踪文件与 1 个已忽略日志共 13 个均逐字节核对。后续在主线出现的 `docs/WP8_F_TEST_STABILITY.md`、`tests/support/service-process.test.ts` 及 CI、服务进程、设备目录与三个跨设备套件的修改，属于 F 的后续工作；`docs/WP8_E_RESEARCH.md` 属 E 的调查。这些并行工作均未纳入本次历史候选。后续正式基线需重新盘点这些增量。

### 设计权威与暂缓事项

从 b6043bf 的 `WP7_DECISION_LOG.md` 核对，S-01 六页 IA、S-07 三组导航、S-12 导出所在页、S-13 旧地址均写为待用户确认。S-13 提案推荐别名，当前候选实际通过 `replaceState` 改写 `#/sync`。候选保存当前行为和完整设计稿，正式接收设置组前需明确 S-13。未从设计文档导出生产 UI，未更改待确认的设计条目。

WP7 对 `docs/DESIGN_SYSTEM.md` 的变更在文件开头增加视觉层/交互层和文字 token 的权威说明；主线独有改动在 §6/§7 增加真实对比度、响应式和验收证据。Git 自动合并两段，C 需校对其仍宣称的“单一事实来源”及 `stream.design.md` 内提案状态。

## 3. B3 · 独立本地基线、合并模拟和文件完整性

| 阶段             | 证据                                                                                                                                                      |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 独立仓库         | `C:/Users/dada/AppData/Local/Temp/stream-wp8-b-de4d2098`，本地 no-hardlinks clone                                                                         |
| 原始字节复制     | 40 个候选文件 SHA-256 比对全部一致                                                                                                                        |
| 已提交历史预演   | `merge-tree --write-tree master origin/design/wp7-stream-design-language`，退出 0，tree `9cdf26c96a3908607a4aecdc972255988294066c`                        |
| 候选快照         | `codex/wp8-b-candidate` = `f3216d9b29669a57d50f2193087b4c4fa40cd037`，5 个独立提交；索引和工作区干净                                                      |
| 候选合并预演     | `merge-tree --write-tree HEAD origin/design/wp7-stream-design-language`，退出 0，tree `0d3045e97d0ff146d8c19e03bbb7e3db59a9f1c5`                          |
| 实际双亲模拟合并 | 独立分支 `codex/wp8-b-merge-preview` = `8a3d55e4f57463c737f145dac71043280012eb5e`，双亲为 f3216d9 与 b6043bf，tree 与预演相同                             |
| 再检出           | `C:/Users/dada/AppData/Local/Temp/stream-wp8-b-clean-de4d2098`，重新 clone 预演分支，428 个跟踪文件，工作区干净                                           |
| 内容验证         | 40 个候选文件按 Git 的路径过滤器计算 blob，均与新检出 HEAD 对应 blob 一致。两原 HEAD 皆为模拟合并祖先，`merge-base --is-ancestor` 均退出 0                |
| WP7 内容验证     | `docs/WP7*`、D1、rail-a2 截图和 `prototypes/wp7` 相对 b6043bf 无差异；预演相对候选仅新增/合并 54 个 WP7 文档与原型文件，生产源码、测试、锁文件、CI 无差异 |
| 仓库完整性       | 独立仓库 `git fsck --no-dangling` 退出 0；两源工作树 54 个原始记录文件（41+13）复查 SHA-256 无差异                                                        |

原候选的两份 Markdown（`design/README.md:25`、`design/decision-and-validation.md:20`）含尾部空行，`git diff --check master..codex/wp8-b-candidate` 退出 2。按原样保存，后续由 C 或设计整理时独立修正；WP7 模拟合并增量的 diff check 无报错。Git 的 LF/CRLF 过滤属于原仓库规则；原文件字节保持不变，候选提交及再检出验证采用规范化 blob。

### 可回退本地基线

独立 clone 的完整 Git 历史另打包为 `build/wp8-b-de4d2098/repository.bundle`，位于主工作树已有的忽略目录中。bundle 含 master、WP7 历史与两个候选分支；`git bundle verify` 确认完整历史、8 个引用、SHA-1 对象格式。

- bundle 文件 SHA-256 为 `80C2FA57C70F48E01E3A1C6A4ACBEF1EE597B7D57F3C228AC73624CB6E6DFF13`。
- `build/wp8-b-de4d2098/original-sha256.json` 保存 54 个原始文件的路径、所属工作树及字节哈希。
- 系统临时目录也保有原 bundle 和独立 clone。请在最终合并验收前保留上述基线；本机文件和 WP7 tmp 的原始内容仍在原工作树，bundle 不包含这些 14 个本机文件。

从主工作树可恢复独立候选，不需要访问远端：

```powershell
git bundle verify build/wp8-b-de4d2098/repository.bundle
$bundle = (Resolve-Path build/wp8-b-de4d2098/repository.bundle).Path
$review = Join-Path ([IO.Path]::GetTempPath()) ('stream-wp8-review-' + [guid]::NewGuid().ToString('N'))
git clone --branch codex/wp8-b-merge-preview $bundle $review
git -C $review log -1 --format='%H %P %T'
git -C $review status --short
```

## 4. 忽略策略与新检出验证

现有 `.gitignore` 已覆盖 `node_modules/`、`dist/`、`build/`、`coverage/`、`.vite/`、`.env`、`.env.local`、Playwright 产物、桌面诊断/生命周期结果、Rust target 与 gen、`*.log`。实际 `git check-ignore -v` 核对命中。

主线与合并新检出的跟踪清单均未发现数据库、快捷方式、pyc、依赖目录、构建目录、tmp、test-results 或 env 文件。候选/预演没有纳入上述本机资料。对合并树的 apps、packages、tests、design、WP7/WP8 文档及原型进行 Windows 绝对路径筛查，命中仅为 `HANDOFF_FOR_NEW_AGENT.md`、`WP7_COORDINATION.md`、`WP7_HANDOFF_2026-12-09_R5.md` 和 `WP8_A_AUDIT.md` 的交接/历史路径记录，生产源码及测试无该类命中。未发现被筛查的 docs/design/prototype 对 `tmp/wp7` 或 tmp 生成脚本的直接引用。

忽略规则对 `Stream.lnk`、`tmp/probe.py`、`data.sqlite` 与 `data.db` 均未命中。建议后续经主仓库 Git 写权限，针对本机文件设置局部忽略（例如在 Git common dir 的 `info/exclude` 记录 `/Stream.lnk`、`/tmp/**/__pycache__/`），避免使用全量 `git add .`。设计脚本及图片仍可见，待确认归属后逐个归档。SQLite 业务数据已有 AGENTS 禁提交约定；实际项目内若产生数据，按确定的运行目录/后缀制定规则，避免意外屏蔽测试夹具。此次原忽略配置未改动。

### 验证实录

| 运行位置 / 命令                                                                     | 实际结果                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 原主工作树 `npm run verify`                                                         | 退出 1；Prettier、ESLint、tsc 通过。Vitest 44 文件通过、3 文件失败，603 项通过、26 项跳过。构建未进入。                                                                                                                  |
| 原主工作树 Vitest 失败细节                                                          | `sync-library`、`sync-two-devices`、`sync-world` 的 tsx 启动遇 `uv_os_get_passwd returned ENOMEM`，另 library/world teardown 读 undefined.store。与 A-01/A-02 一致，交 F 修复。该次运行 `clock-floor.test.ts` 6/6 通过。 |
| 独立新检出 `npm ci --offline --no-audit --fund=false`                               | 退出 1，EUSAGE，锁文件缺 esbuild 跨平台可选依赖。                                                                                                                                                                        |
| 独立新检出 `npm ci --no-audit --fund=false --fetch-retries=0 --fetch-timeout=15000` | 同样退出 1，EUSAGE。候选仍干净，未改 lock。                                                                                                                                                                              |
| 独立新检出 `npm run verify`、`npm run test:e2e`                                     | 安装未成功，未执行；不可用原工作区依赖冒充干净安装。                                                                                                                                                                     |

独立安装新增阻塞的具体输出为缺 `@esbuild/aix-ppc64`、`android-arm`、`android-arm64`、`android-x64`、`darwin-arm64`、`darwin-x64`、`freebsd-arm64` 等（均属 @esbuild scope）。进一步直接读取主线锁文件，`node_modules/esbuild` 为 0.28.2，声明 26 项平台可选依赖，根锁树中只找到 `node_modules/@esbuild/win32-x64`；合并候选 lock 与主线 5f2641f 相同。这是已实测的干净安装失败，需 E 与 F 协调在独立新检出修复和复验 npm ci（Windows、CI Node 22/24），保持依赖安全检查。当前未修改依赖。

## 5. 正式合并、验收与回退

建议在 F 修复实际门禁、E 恢复干净安装、S-13 获裁定、C 审阅文档后，以现有 master 为正式落点，使用原生双亲合并接入设计分支。两棵源工作树仍为最原始的复核位置。

1. 重新运行 `git status --porcelain=v1 --untracked-files=all`、`git diff --cached --stat`、`git worktree list --porcelain`，将本报告中未包含的 F/C/E 后续增量按归属记录。用 bundle 和原 SHA-256 清单核对既有候选，然后更新新的独立候选。任何已批准的修订以新的独立提交保留差异来源。
2. 在主线按 §2 分组显式暂存、复核 `git diff --cached --stat`、`git diff --cached --check` 后提交；或在独立候选继续审阅现有 5 个提交。原工作区仍有待保存的修改时，勿直接 cherry-pick 候选覆盖它。执行正式 Git 写操作需要可写的主仓库 `.git` 权限。本次无需申请该权限即可完成预演。
3. 在新的独立验证目录对拟合并的两端运行 `merge-tree --write-tree <候选主线> design/wp7-stream-design-language`。检查无 unmerged 路径，比较两端提交差异、截图、设计文档和有效源码，再模拟 `merge --no-ff`。
4. 对最终的模拟合并提交另行 clone，`npm ci` 成功后依次执行 `npm run verify`、`npm run test:sync`、`npm run test:e2e`。按 F 的要求跑标准门禁两轮，独立运行生产安全审计。确认相应文档约束和设计状态，CI 触发及默认分支由 F 核实。
5. 主线工作区干净且上述门禁符合 AGENTS 后，确认分支与预演一致，执行 `git merge --no-ff design/wp7-stream-design-language`。若目标涉及额外集成提交，应先核对正式提交与预演的树一致。验证 `git merge-base --is-ancestor b6043bf master`，确认 WP7 与主线历史均存在，最终重跑门禁。保留 `stream-wp7` 工作树、其分支及 tmp；推送另行授权。

回退采用独立检出和 Git 原生提交历史。尚未正式合并时可直接继续原工作树，或从 bundle 新建检出。如正式 merge 已产生且需要撤回，先确认首亲为 master、工作区干净并完成备份，再用 `git revert -m 1 <正式merge提交>` 追加回退提交。普通业务/文档组按对应提交逆序 revert、重新验证。保留独立分支和原始资料供后续复核。

## 6. 交付状态与交接

| 项目                      | 状态                                                               |
| ------------------------- | ------------------------------------------------------------------ |
| B1 历史分叉/分支策略      | 本地证据完成；实际远端 HEAD 未能验证（A-04）                       |
| B2 归属、候选完整性       | 完成，40 个候选文件、5 个独立本地提交，S-13 和提案归属注明待决     |
| B3 忽略、合并预演、再检出 | 完成，双亲提交与文件完整性实测；干净安装因锁文件错误失败           |
| A-03 候选遗漏风险         | 已隔离保存并可再检出，正式主线尚未接收；新工作增量另行盘点         |
| 正式 master 合并          | 待 A-01/A-02、干净安装和 S-13 等前置条件完成，再经主仓库写权限执行 |

B 本次交付为本记录、忽略目录中的完整历史 bundle 与哈希清单。原主线与 WP7 HEAD 保持原值，原候选和临时文件全部保留。没有修改业务代码、CI、用户截图或设计内容。本报告也不将候选保存、自动合并无冲突或安装失败解释为生产验收通过。
