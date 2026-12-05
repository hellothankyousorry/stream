# ADR-0022 — 从不关闭 Chromium 沙箱

- 状态：已接受（2026-12-05）
- 关联：`docs/DESKTOP.md` §2.6、`docs/SECURITY.md` §5.4、`apps/desktop/scripts/no-sandbox-guard.test.mjs`

## 背景

WebView2 在**本仓库的自动化执行上下文**里启动失败：进程起来后其子进程以
`ERROR_ACCESS_DENIED`（5）退出，Chromium 重试 GPU 进程 9 次后自毁：

```
ERROR:content\browser\gpu\gpu_process_host.cc:1114] GPU process exited unexpectedly: exit_code=5
FATAL:gpu_data_manager_impl_private.cc:436] GPU process isn't usable. Goodbye.
```

加 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--no-sandbox"` 后一切正常。**同一台机器、同一个
可执行文件，由 Explorer 启动（等同用户双击）时不需要任何参数即可正常工作**，见
`DESKTOP.md` §2.6 的对照表。

也就是说：这不是产品的启动缺陷，而是自动化上下文的限制；`--no-sandbox` 是针对该上下文的
诊断手段，不是修复。

## 决策

1. **产品配置不携带任何浏览器参数。** `tauri.conf.json` 里没有
   `additionalBrowserArgs`，Rust 侧不拼接这类字符串。
2. **`--no-sandbox` 只能出现在诊断脚本里**（`apps/desktop/scripts/sandbox-probe.mjs`），
   并且该脚本运行时会打印一行提示，说明这一轮不是常规配置下的验证。
3. **不允许静默降级。** 如果将来某个发布环境确实启动不了，正确做法是让启动失败并说清原因，
   而不是偷偷关掉渲染进程沙箱——用户不会知道自己的浏览器引擎失去了哪一层隔离。
4. **规则由测试守住**，不只是注释：`no-sandbox-guard.test.mjs` 扫描配置、Rust 源码与脚本，
   一旦有人把参数固化进产品就失败。

## 理由

`--no-sandbox` 关闭的是渲染进程的沙箱。对本产品而言这一层尤其重要：WebView 里运行的是
**能解密用户数据的代码**（`SECURITY.md` §5.2：同源脚本可以调用 `decrypt`）。沙箱不保护
密钥不被页面脚本读取，但它限制了一个被攻破的渲染进程能对系统做什么。为了迁就 CI/agent
环境而永久关掉它，是用所有用户的安全换开发者的方便。

对照实验中 `--disable-gpu` 与 `--disable-gpu-sandbox` 都不解决问题（子进程仍以 5 退出），
说明失败点在「创建任何沙箱化子进程」，不在 GPU。这也说明「加个关 GPU 的参数试试」这类
做法只能碰运气。

## 后果

- 在本仓库的自动化上下文里运行 `npm run desktop:smoke`（不加变量）会得到**退出码 2**并说明
  原因——这是预期行为，语义保留：2 = 环境跑不了，1 = 产品有问题。
- 需要在该上下文里做完整链路验证时，显式设置变量并接受文档中标注的降级，或改为在真实桌面
  会话里启动（`sandbox-probe.mjs --launch explorer`）。
- 发布前必须核对：安装包内不含任何 `--no-sandbox`（守卫测试在 `npm run test` 里）。

## 未解决

**自动化上下文里究竟是哪一层导致的拒绝，没有定位到具体 Win32 调用。** 已确认的事实：
该上下文把子进程放进一个 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` 的 Job Object，并向所有后代
注入 `tsbx.dll`（`WorkBuddy\...\sandbox\5.12.11\tsbx.dll`）；Explorer 启动的实例两者都没有。
由于带 `CREATE_BREAKAWAY_FROM_JOB` 启动后子进程**仍在 Job 内**（实测 `IsProcessInJob=True`），
无法用「脱离 Job」做隔离实验，所以「Job 成员身份」与「注入的 DLL」这两个候选原因未能分开。
两者都属于开发环境，不属于产品，因此不影响发布判断——但也不应被描述成已查清。
