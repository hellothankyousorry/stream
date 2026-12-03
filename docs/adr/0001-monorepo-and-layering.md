# ADR-0001 — Monorepo、严格类型与模块分层

- 状态：已接受
- 日期：2026-12-03

## 背景

Stream 需要同时支持浏览器、桌面与移动；领域模型、同步、持久化、解析、UI 都要能在不同运行时复用。首版必须避免两个极端：单文件原型（无法演进）与过度工程（微服务、插件系统、事件总线）。

## 决策

1. 使用 **npm workspaces monorepo**，五个库包（core / sync / db / feeds / connectors）+ 一个应用（web）。
2. 依赖方向严格单向：`apps → db | feeds | connectors → sync → core`，`core` 零依赖。
3. TypeScript **strict**，并开启 `noUncheckedIndexedAccess`、`noUnusedLocals`、`noImplicitOverride`、`verbatimModuleSyntax`、`isolatedModules`。
4. 每个包通过 `exports` 直接暴露 `src/*.ts`（无构建步骤）：消费方用 Vite/Vitest 直接编译 TypeScript，避免「先 build 再引用」的陈旧产物问题。
5. 不引入微服务、事件总线、依赖注入容器、状态管理库。

## 考虑的替代方案

| 方案                        | 否决原因                                               |
| --------------------------- | ------------------------------------------------------ |
| 单一 `src/` 目录            | 无法在包级别强制依赖方向，边界会腐化                   |
| Nx / Turborepo              | 当前规模无需任务图缓存，增加配置与心智负担             |
| pnpm workspaces             | 更快，但需要额外安装 pnpm；npm 已足够                  |
| 每包独立构建（tsup/rollup） | 增加「构建产物与源码不一致」的失败模式，且开发体验更差 |
| 微服务拆分                  | 过早；没有容量或团队边界证据                           |

## 后果

- 正面：依赖方向可用 ESLint/评审强制；测试可以直接 import 源码；新增平台外壳不需要改领域包。
- 负面：无构建步骤意味着消费方必须能编译 TypeScript（Vite、Vitest、tsx 都可以；纯 Node 需要 `--experimental-strip-types` 或预编译）。
- 迁移：若将来需要发布到 npm，再为需要的包加构建产物，不改分层。

## 风险

包边界靠约定与评审维持，ESLint 没有强制「core 不能 import db」。已在 `AGENTS.md` 写明红线；后续可用 `eslint-plugin-boundaries` 自动检查。
