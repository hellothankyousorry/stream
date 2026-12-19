# WP8-F 测试稳定性

## 回归场景（实现前登记）

- 真实 CLI 启动失败时，拒绝原因包含退出信息与子进程输出，子进程已退出，端口可再次绑定。
- 真实 CLI 在健康检查期限耗尽后，调用方收到超时首错；进程已经结束，端口能再绑定，临时目录可移除。测试注入零毫秒启动期限以避免依赖机器快慢。
- 设备初始化过程中失败（例如只完成首台设备），清理已创建的存储、服务与临时目录；缺失的设备不能导致第二个异常。关闭过的设备（重新打开前关闭）可重复参与清理。
- 清理某个资源失败时，其他资源仍执行清理，Vitest 保留 setup 原始异常并报告独立清理错误。

## F1 · 单变量复现（2026-12-19）

工作树以 `5f2641f` 为 HEAD，包含同期候选设置界面及其他工作包尚未提交的内容。Node 为 `v24.21.0`（`C:\Program Files\nodejs\node.exe`），tsx `4.23.15`。普通 Windows 权限上下文由已获准的 `require_escalated` 命令提供，使用同一个工作目录和同一 Node，不加预加载、不修改依赖、不改变产品/浏览器的安全启动配置。

| 实验                                                                                | 受限会话                                                                                            | 普通权限 Windows                                                                          |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `node -e "require('node:os').userInfo()"`（只记录成功或异常类型，避免输出用户资料） | `ERR_SYSTEM_ERROR` / `uv_os_get_passwd` / `ENOMEM`                                                  | exit 0                                                                                    |
| `node --import tsx -e "console.log('tsx import OK')"`                               | tsx CJS loader 路径调用 `os.userInfo`，exit 1                                                       | exit 0                                                                                    |
| `node --import tsx/esm -e "console.log('esm hook OK')"`                             | tsx ESM temporary-directory 路径也调用 `os.userInfo`，exit 1                                        | 未另测                                                                                    |
| `node apps/sync-server/src/cli.ts`（仅去掉 tsx loader）                             | `ERR_MODULE_NOT_FOUND`，CLI 导入的 `./server.js` 尚没有对应 JS 产物                                 | 未另测                                                                                    |
| 修复前四套定向真实测试（下方命令）                                                  | 全量 verify 中三个进程级套件启动失败、603 passed / 26 skipped；World/Library 另报 `undefined.store` | 4 文件、32 项通过，26 个进程级用例全部运行，真实健康检查、HTTP、SQLite 和跨设备流程均成功 |

Node 24 官方 TypeScript 文档支持 `--import=tsx`，原生类型擦除则要求运行时的实际文件扩展名，且不解释 tsconfig 路径映射。本仓库约定 ESM `.js` 相对导入，原生直接运行 CLI 的失败与该约束一致。tsx 包公开的 ESM-only loader 也不能解决此环境的账号查询失败。保持已验证的 `node --import tsx` 和应用 CLI，可避免改写整个模块树或另外维护一个只用于测试的运行时。没有引入新依赖。参考 [Node 24 TypeScript 文档](https://nodejs.org/docs/latest-v24.x/api/typescript.html)、本机 `node_modules/tsx/package.json` 的 `exports` 以及 [tsx 官方仓库](https://github.com/privatenumber/tsx)。

复验（同一 Node 分别在受限会话和普通权限 Windows 中执行）：

```powershell
node --version
node -e "try { require('node:os').userInfo(); console.log('os.userInfo OK') } catch(e) { console.error(e.code,e.info?.syscall,e.info?.code); process.exitCode=1 }"
node --import tsx -e "console.log('tsx import OK')"
npx vitest run tests/sync-two-devices.test.ts tests/sync-world.test.ts tests/sync-library.test.ts tests/clock-floor.test.ts
```

没有证据将 `ENOMEM` 归因于真实内存耗尽。改变权限上下文就能恢复账号查询及 tsx 启动，已确认当前受限环境触发此错误。没有降低 Windows 或 Chromium 沙箱配置。

## F2 · 修复与回归

- `startServiceProcess` 从创建子进程时开始拥有其生命周期，监听 `error`、`close`，在拒绝健康检查前回收进程（TERM，再限时 KILL），健康请求也受总期限约束。采集末尾 4000 字符，并记录 PID、退出码、信号。回收发生异常时用 `AggregateError` 保留启动首错。
- `cleanupDiskSuite` 针对部分初始化，统一尝试已存在服务、设备和临时目录的清理。重新打开设备前已关闭的句柄可再次参与清理；存储初始化失败时释放已经取得的驱动。两设备套件的测试内临时加入设备通过 Vitest `onTestFinished` 兜底关闭。原有同步、密文、撤销和附件断言保留。
- `tests/support/service-process.test.ts` 先运行三项回归，当时 3 项全部失败（未能注入超时、启动错误缺少 PID、重复关闭导致数据库未打开）；修复后加上资源清理失败的故障注入，4 项通过。测试实际检查 PID 不存在（`ESRCH`）、原端口重新绑定及测试目录不存在（`ENOENT`）。注入的停止失败只测试清理协调逻辑，其余使用真实 CLI、真实 SQLite 设备。
- 普通权限 Windows 修复后定向测试 5 文件、36 项通过（原有 32 项加 4 项）；受限会话相同故障回归 4 项通过，三个真实进程套件仍因 ENOMEM 跳过 26 项，只有三个启动首错，没有 `undefined.store` teardown 异常。后者是预期的环境失败记录。

```powershell
npx vitest run tests/support/service-process.test.ts tests/sync-two-devices.test.ts tests/sync-world.test.ts tests/sync-library.test.ts tests/clock-floor.test.ts
```

## F3 · CI 与标准门禁

`git branch -avv` 显示本地 master 跟踪 origin/master。受限环境的 `git ls-remote --symref origin HEAD` 因 Schannel `SEC_E_NO_CREDENTIALS` 失败，普通权限只读查询成功，返回 `ref: refs/heads/master HEAD` 与 `e6decf76381cebaf8101caf5a07e7ed508eaed07`。因此 CI 的 `push.branches` 和 `pull_request.branches` 均包含 master 并保留原有 main，分支没有改名。按 [GitHub Actions 官方分支过滤规则](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax) 推送到 master 和以 master 为目标的 PR 均可触发。

Node 22/24 Ubuntu 矩阵、`npm ci`、format/lint/typecheck/test/test:sync/build、Node 22 Chromium 安装和 E2E、独立生产依赖安全审计的配置继续适用。当前没有授权推送、提交或实际触发 CI，远端 Node 22/24 作业和安全审计结果尚未验证；安全审计由 WP8-E 独立处理。

浏览器运行前确认 `backup.spec.ts`、`notes.spec.ts`、`settings.spec.ts` 的所有截图路径均指向 gitignored `test-results/`，没有重定向到 `docs/screenshots/`。

### 普通 Windows 权限上下文的标准命令

第一轮 `verify` 在 Prettier 阻塞，B、E 并行新增的 `WP8_B_REPOSITORY.md` 和 `WP8_E_RESEARCH.md` 当时未格式化；F 的文件无格式警告。第一轮 `test:sync` 完成，19 文件、203 项全部通过（exit 0，41.71 s）。第一轮 E2E 也完成，28 项全部通过（exit 0，192.16 s）。

| 普通 Windows 标准命令 | 第一轮                                  | 第二轮                                                                          |
| --------------------- | --------------------------------------- | ------------------------------------------------------------------------------- |
| `npm run verify`      | exit 1（并行文档格式未就绪，13.10 s）   | exit 0，48 文件 / 633 项通过，Web build 完成（239.00 s）                        |
| `npm run test:sync`   | exit 0，19 文件 / 203 项通过（41.71 s） | exit 1，15 文件通过、4 文件失败；176 passed / 1 failed / 26 skipped（154.20 s） |
| `npm run test:e2e`    | exit 0，28 项通过（192.16 s）           | exit 0，28 项通过（482.65 s）                                                   |

第二轮同步专项在普通权限上下文出现与 ENOMEM **不同**的失败：三个 CLI 子进程 30 秒内没有健康响应且未输出启动信息，故障注入的启动失败用例同时触及 Vitest 30 秒超时。同期其他工作包正在批量安装/验证，机器 8 逻辑核、7.60 GiB 总内存，失败后观测可用内存仅 1.27 GiB；该轮 Vitest 报 transform 95.75 s（首轮 3.86 s）、总时长 136.26 s（首轮 37.92 s）。这些证据与竞争负载导致的启动延迟一致，但没有同一负载条件下的可控反事实实验；不能确认 CPU、内存或 I/O 中哪一项独立决定失败，也不能把失败记成通过。保留 30 秒服务启动期限和业务断言。故障用例自身应容纳 30 秒启动期限与清理期限，因此仅把该用例的外层超时设为 60 秒；同时在健康期限边界先读进程退出状态，并限制等待输出管道关闭的时间，避免覆盖已发生的启动首错。

协调会话已决定暂停竞争负载下更多全仓反复测试，由 WP8-I 在独立稳定环境顺序完成两轮全绿门禁。本次仍完成现有第二轮浏览器命令、针对上述小范围修补的轻量回归，并提供实际结果，不以一次全绿替代两轮验收。

### 失败后的单 worker 定向核对与直接健康检查

- 普通 Windows 确认 `os.userInfo` 成功、tsx 导入成功（1.77 s），当时可用内存 1.68 GiB。`npx vitest run tests/support/service-process.test.ts tests/sync-library.test.ts --maxWorkers=1`：4 个故障回归全部通过，Library 仍在 30 秒启动期限失败而跳过 7 项（exit 1，Vitest 95.93 s）。无 ENOMEM 或 teardown 二次错误。即使 Vitest 自身仅单 worker，外部竞争负载仍在，因此不再将多轮重复失败归作产品同步行为失败。
- 同一普通权限 Windows 随后在 Vitest 外，使用 `node:child_process.spawn` 原有 `--import tsx apps/sync-server/src/cli.ts` 及相同 env 参数，新建独立 SQLite 和空闲端口，直接每 100 ms 检查真实 `/v1/health`，诊断观察上限 60 秒。16.7 s 获得健康响应（exit 0），子进程关闭，临时目录删除。这次只改变测试运行器上下文，机器负载未能固定，支持健康启动仍可成功及启动耗时具有波动的判断，不能证明 Vitest 运行器单独导致失败。
- 两轮 E2E 均正常退出，Chromium 虚拟认证器下的设置（6）、备份（4）、同步（5）、World、Library、Notes 场景均执行，第二轮耗时增至 482.65 s。两轮后端口 8799、5174 可重新绑定，`docs/screenshots/sync-backup.png` 和 `settings-sync.png` SHA-256 与首次 E2E 前一致；截图证据未被覆盖。
- 最后修订后的 F 专有文件 Prettier、ESLint、`git diff --check` 通过，4 项失败回归通过。全量绿的 633 项证据发生在最后小范围首错/回归期限调整之前；该调整没有改变正常服务启动 30 秒预算。最后快照需 WP8-I 独立再跑完整两轮，不能用既有通过的部分作为最后快照门禁全绿。

## 交接结论

A-01 的受限 `uv_os_get_passwd ENOMEM` 已定位并取得普通环境成功的对照；真实同步链路原有断言运行通过的证据已获得。A-02 的部分初始化及失败后清理修复已实现并由 4 项故障回归验证，受限复现的首错未丢失。A-04 已根据在线远端 HEAD 确认修正 CI 分支触发配置，尚未实际运行 GitHub Actions。

F 交付包含本报告、独立故障回归及专有的进程/设备测试支持与 CI 修订；没有暂存、提交、推送或修改其他工作包负责的文件。`docs/TESTING.md` 由并行 C 文档治理负责，建议在进程级端到端层及需求映射中登记 `tests/support/service-process.test.ts` 四项故障回归和本报告链接，说明清理验证及受限环境与普通 Windows 的边界。

WP8-I 尚须在干净依赖与稳定、隔离的测试环境中运行两轮 `npm run verify`、`npm run test:sync`、`npm run test:e2e`，并确认 CI 的 Node 22/24、浏览器和安全作业。此处浏览器结论仅为真实 Chromium + 虚拟认证器流程，安装版和硬件认证器另行验收。
