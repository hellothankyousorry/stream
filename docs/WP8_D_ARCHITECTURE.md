# WP8-D · 架构与代码质量

2026-12-19 · 主工作树 master，含其他工作包的并行候选修改。

## 1. 范围与拟验证契约

按 WP8-A 的 A-08、A-09、A-10、A-13 收窄 D1–D3。唯一候选产品改动为连接器展示目录收敛；卡片、下拉列表和实例选择行为均保留。新增验证场景登记如下：

- 静态依赖边界：core 只允许内部相对导入和现有 Zod schema 依赖；sync 禁止依赖 db；crypto 禁止依赖其它 Stream 包，libsodium 入口只允许在 crypto；服务端 Stream 包导入只允许 core 与 db；Tauri 模块的直接导入限定在 platform。保留已有服务端密码学检查、桌面 IPC 契约验证。
- Chromium 连接器页面：五张卡片的文案、能力标签、选项顺序、默认选项、空名称禁用、选择并添加实例、启用/停用及重载持久化。测试不写入产品截图、不读取用户数据库。
- 连接器库：现有注册目录顺序、公开 descriptor、未知类型与 HTTP 错误行为均保持。

## 2. 调研与设计

仓库已有 TypeScript、ESLint/typescript-eslint、Vitest 和 Playwright。TypeScript 自带的 `preProcessFile` 能识别模块引用，Node 的 `globSync` 可枚举文件；无需额外通用依赖或手写 import 解析器。ESLint 内置 no-restricted-imports 适合未来把简单禁止导入规则前移到 lint，但现阶段将规则留在可定向运行的 Vitest 边界测试中，以免改动共享 lint 配置。既有服务端密码学检查和 IPC 契约用例继续承担运行时与跨语言约束。

连接器库已经提供 `listConnectorDescriptors()`，且 Web 清单直接声明 `@stream/connectors`。UI 的旧五类描述与库名称、类型一致，但卡片中文、顺序（Newsletter → YouTube → Podcast → 网页 → arXiv）以及 YouTube/Podcast 能力标签顺序不同。保留公开注册目录顺序和描述，UI 仅保留原有展示差异，通过库目录生成卡片及下拉项。新增注册类型应自然显示，使用库描述和能力顺序作默认值。其余实例操作、权限与网络执行保持已有语义。

## 3. 保留理由

- A-09：`notes/links.ts` 的旧 shorthand helper 目前只见测试调用；`NotePicker.tsx` 对输入 trim + lowerCase，按原候选顺序匹配，截断 20 条；旧 `matchNoteTitles` 不 trim、优先 exact 和 prefix、默认截断 8 条。强行复用会改变用户搜索体验。两组行为及按 ID 寻址的链接格式保留，待编辑器设计确认后重新评估。
- A-10：保留 styles、Sync 视图、store 与同步控制器的大文件边界，等待可独立验证的职责或 H 性能瓶颈证据。
- A-13：生产 Web vault 路径为 `platform/web.ts → createBrowserVault → EncryptedVault`；旧 `WebStorageVault` 仍由 identity 公开导出，并有测试覆盖，外部使用者未知。本轮保留 API（参见 WP8-C 的事实核对）。

## 4. D1 边界审查

- `tests/architecture.test.ts` 采用已安装的 TypeScript 预处理接口以及 Node 文件枚举。原型用例实测类型导入、再导出、字面量动态导入均能识别，注释不误判；测试还覆盖相对路径跨 Stream 包导入。未扩展到运行时计算的模块名、全局 I/O、第三方传递依赖或语义级业务逻辑检测。
- 现行服务端使用 Node 的 hash/randomBytes/timingSafeEqual 做认证相关处理；历史 server.test.ts 继续守住黑箱中继的原语禁令。新增检查补充拒绝服务端直接导入 crypto、identity、sync，包括对应子路径。
- Web 源码中唯一 platform 以外的 `isDesktop()` 调用位于 `lib/store-context.tsx`，用于数据库打开失败时的用户指导文案，符合 AGENTS 的文案例外。Tauri 的 invoke 位于 `platform/desktop.ts`。Rust 当前模块为 commands、diagnostics、feed、storage、vault；命令与已存在 IPC 契约对应，本轮未扩展 Rust 语义的自动检查或运行桌面实机验收。

## 5. 验证与回退

H 已在独立 `build/wp8-h-dist` 完成基准构建，之后才改动 `Connectors.tsx`。

目录库、旧链接 helper 与新增边界测试首轮 31/31 通过；修改 UI 与收窄生产源码枚举之后再次执行，3 个文件 31/31 通过（2026-12-19 09:04:22，Vitest 3.2.7，16.74 秒）。命令：

```powershell
node node_modules/vitest/vitest.mjs run tests/architecture.test.ts packages/connectors/src/index.test.ts apps/web/src/notes/links.test.ts --maxWorkers=1 --minWorkers=1
```

四个改动文件的 Prettier 检查通过，三个 TypeScript/TSX 文件定向 ESLint 通过，生产 diff 的 git diff --check 通过。此次尚未测量改动后的构建包字节与首屏请求。

新增 `tests/browser/connectors.spec.ts` 固定旧页面交互，计划由 WP8-I 在真实 Chromium 中运行（单测无浏览器 UI 证据）。可独立复跑 `npm run test:e2e -- tests/browser/connectors.spec.ts --output=test-results/wp8-d-connectors`，不会写入 docs/screenshots。按协调安排将本轮的全量 `npm run verify` 留给 I，避免与 F/H 并发争抢构建、测试及测量资源。

产品差异限定在 `apps/web/src/views/Connectors.tsx`，DB 实体、SQLite 迁移、同步格式、库公开导出和依赖版本均无改动。回退时撤销该文件中展示映射改动，并按需单独撤去新增边界与浏览器测试、本文；不涉及数据库迁移或数据清理。
