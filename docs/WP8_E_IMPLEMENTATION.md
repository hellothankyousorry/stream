# WP8-E3 · 依赖锁修复与安全复审

日期：2026-12-19。目标是先恢复 A-07a 的干净安装，随后最小修复 A-06 和复审 A-07b。依据 [WP8-E 调研](WP8_E_RESEARCH.md)、[WP8-A 审计](WP8_A_AUDIT.md) 与 [WP8-B 基线预演](WP8_B_REPOSITORY.md)。本机 Windows、Node 24.21.0、npm 11.19.0，官方 registry。

## 1. 候选差异

| 指标                           |      原锁 | 锁修复候选 | A-06 组合候选 |
| ------------------------------ | --------: | ---------: | ------------: |
| `packages` 条目                |       584 |        591 |           591 |
| 外部非 link 条目               |       563 |        570 |           570 |
| 缺 `resolved` / 缺 `integrity` | 211 / 211 |      0 / 0 |         0 / 0 |
| 原条目删除                     |         — |          0 |             0 |
| 原锁解析版本变化               |         — |          0 |             0 |

原锁 SHA256 `8E3085831464E3B502646CB21B88D95DCE441FF20E5C578B9576CB4ED279DE62`；锁修复候选 `E391C019D3BD3435C239E549A65FB61A88E34DF6C3EE6170C6460745AA6D211A`；组合候选 `6AEFD4906E5BF64410197D21409FFC741B07357820399D72AF656F56E52DEBE0`。

1. 在 `%TEMP%/stream-wp8-e3-b2ca3641` 仅复制十个 workspace 清单、根清单及锁。默认权限 `npm ping --fetch-retries=0 --fetch-timeout=10000` 返回 EACCES。独立普通权限命令成功访问官方 registry，`npm install --package-lock-only --ignore-scripts --no-audit --fund=false` 返回 0。
2. npm 原生输出新增 7 项缺失的 `@esbuild/*@0.28.2`（aix-ppc64、android-arm、android-arm64、android-x64、darwin-arm64、darwin-x64、freebsd-arm64），但同时删除 root optional Sass 及 watcher 等 19 项原锁记录，还改变一项 Tiptap peer 标记。为限制改动，将原生生成的七项完整记录与原锁合并，保留全部原有非 dist 元数据。
3. 使用 npm 随附的 `pacote.manifest(name@exactVersion)` 从官方 registry 查询原 211 项缺失的 `dist.tarball` / `dist.integrity`，逐项检查版本、registry URL、已有元数据一致性。211/211 成功，未猜测或生成 hash，没有应用层新依赖。对原记录逐项比较，除补充 dist 字段之外，无删除或元数据差异。
4. 在 `%TEMP%/stream-wp8-e3-a06-b2ca3641` 建立第二候选，保留同一外部解析树，添加四个已存在的依赖声明并同步锁里对应 workspace 的声明。复制主树当前源文件到隔离目录，以支持后续验证；没有复制现有 `node_modules`、`dist` 或用户库。

| 清单                               | 增加声明                                   | 锁定解析版本            |
| ---------------------------------- | ------------------------------------------ | ----------------------- |
| `packages/connectors/package.json` | `@stream/feeds: 0.1.0`                     | workspace 0.1.0         |
| `apps/web/package.json`            | `@stream/crypto: 0.1.0`；`sql.js: ^1.12.0` | workspace 0.1.0；1.17.0 |
| `packages/db/package.json`         | `zod: ^4.0.0`                              | 4.6.7                   |

这些声明与现有 import 和依赖边界相符，复用已有 Feed 解析器、密码学入口、SQLite WASM 资源及类型验证。没有新增外部组件或改动平台、同步协议、数据模型及安全配置，因此不新设架构 ADR。保留现有安全 overrides 与 Web UI 根集中声明。回退以清单和锁为一批，恢复原版本并重新验收；原锁已知不能洁净安装。

## 2. 隔离验证

| 运行                                                                                                            | 结果                                                                            |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 原锁两次 npm ci（B/E1）                                                                                         | exit 1 / EUSAGE，缺 7 项平台可选包                                              |
| 锁修复候选 `npm ci --no-audit --no-fund --fetch-retries=1 --fetch-timeout=30000`                                | 已越过 EUSAGE，进入下载/解包；exit 1 / ECONNRESET，Windows 清理时部分目录 EPERM |
| 组合候选 `npm ci --no-audit --no-fund --prefer-offline --maxsockets=8 --fetch-retries=3 --fetch-timeout=120000` | exit 0，安装 501 项（8 min）                                                    |
| `npm audit --omit=dev --json`（锁修复候选）                                                                     | exit 0，0 项漏洞                                                                |
| `npm audit --json`（锁修复候选）                                                                                | exit 1，3 个受影响包（2 critical、1 moderate）                                  |

两次安装均保留 optional 和默认安装脚本，未替换或删改主树依赖。普通权限网络用于 registry 元数据、tarball 拉取和官方安全 API；缓存仍用 npm 原生缓存。原生生成的锁及原始 JSON 审计保存在忽略目录 `build/wp8-e3-b2ca3641/`，包含锁修复候选、组合候选和三个对应清单，可检查 SHA256 后接续（不包含原主树用户数据）。

生产审计实际为 0。全量审计为 `tinypool@1.1.1`、`vitest@3.2.7`、`@vitest/mocker@3.2.7` 三个 dev-only 包，涉及四条 GHSA。逐条公告、路径、可达性与修复范围见 [SECURITY_AUDIT.md](SECURITY_AUDIT.md) §6。npm 建议 Vitest 5.1.2；v4 去除 tinypool，仍需验证 ≥4.1.12 对 mocker 两条公告的实际修复。未执行 `audit fix`、未切换测试框架版本。KaTeX 0.18.11 下载时提示误发了 breaking change，需后续单独评估 0.19.0 与 Tiptap peer 及公式回归；本轮没有改变已锁版本。

F 的主树普通权限 verify 第二轮已全绿（48 文件 / 633 项以及 Web build），但其随后同步专项因竞争负载出现超时，候选的依赖修复尚未参与该验证。依据 F 的当前协调记录，暂停并发整仓门禁，后续由 WP8-I 在独立稳定候选顺序完成两个全绿轮次。Node 22/24 Ubuntu CI 和新依赖候选 verify 均待单独验收。

## 3. 主工作树接收

组合候选正常 npm ci 完成（exit 0，501 packages，8 min），npm 11 提示 esbuild 的 postinstall 尚未列入 allowScripts。未修改脚本策略。首次下载失败后，同一候选的原始 TypeScript 5.9.3 tarball 最终成功从官方 registry 获取并验收。安装前后候选锁 SHA256 一致。

随后先核对主锁仍为原始 SHA256、三个清单未被其他工作改动，再同步四个文件（package-lock.json、apps/web/package.json、packages/connectors/package.json、packages/db/package.json）。主锁 SHA256 与成功安装的组合候选完全一致。没有主树 npm ci、build/test、截图、Git 暂存、提交或推送。

组合候选实际安装树 npm ls @stream/feeds @stream/crypto sql.js zod esbuild --all（exit 0），四项新增声明均解析至预期版本，tsx 和 Vite 共同解析 esbuild 0.28.2。使用 esbuild.transformSync 编译 TypeScript 得到 const x = 1;，确认 Windows 二进制能够执行，Vite 版本为 7.3.8。主树四文件与文档 git diff --check 通过。

组合候选在干净安装后再次访问官方 audit：生产 exit 0，各严重度均为 0；全量 exit 1，`@vitest/mocker`、`tinypool`、`vitest` 三包合计 2 critical / 1 moderate，与锁修复候选一致。原始第二轮 JSON 同样保留在证据目录。相关四个清单/锁文件及三份变更文档的 Prettier 检查通过。

A-07a 已在本机 Windows Node 24/npm 11 的独立目录恢复干净安装，并且主树已接收同一锁；A-06 的四项最小依赖声明已接收并验证实际解析；A-07b 的当前生产审计已通过。Ubuntu Node 22/24 CI、WP8-I 的两轮门禁、根 UI 依赖所有权与测试工具 major 升级仍为后续验收项，当前未授予整个 WP8 发布资格。
