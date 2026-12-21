# SECURITY_AUDIT.md — 生产依赖审计记录

> 只记录**实际跑过**的审计。命令：`npm audit --omit=dev`（与 `npm run security` 等价）。
> 记录时间：2026-12-09（WP6-C1.1）。

## 1. 结论

| 时间点                    | `npm run security`（生产依赖）           | `npm audit`（含 dev）                |
| ------------------------- | ---------------------------------------- | ------------------------------------ |
| WP6-C1 结束（2026-12-08） | **12 条**（9 high / 1 moderate / 2 low） | 15 条（含 `tinypool` dev-only 3 条） |
| WP6-C1.1（2026-12-09）    | **0 条**                                 | 3 条（仅 `tinypool`，dev-only）      |

生产依赖告警从 12 条降到 0 条。剩下 3 条是 `vitest` 的传递依赖 `tinypool`（dev-only，
不随产品发布），修复需要 vitest 3→5 的破坏性升级，单独列为任务（`OPEN_SOURCE.md` §2.3）。

## 2. 逐条记录（修复前）

全部 12 条都来自同一条依赖链：

```
@excalidraw/excalidraw@0.18.1
└── @excalidraw/mermaid-to-excalidraw@2.2.2
    ├── mermaid@11.17.2
    │   ├── katex@0.16.47            (low)
    │   └── @mermaid-js/parser@0.6.3 (high)
    │       └── langium@3.3.1        (high)
    │           └── chevrotain@11.0.3 (high)
    │               ├── @chevrotain/gast@11.x (high)
    │               ├── @chevrotain/cst-dts-gen@11.x (high)
    │               ├── chevrotain-allstar@0.3.1 (high)
    │               └── lodash-es@4.17.21 (high)
    └── nanoid@4.0.2                 (high)
```

| #    | 漏洞                                                                                                                                                          | 受影响包 / 版本                 | 依赖路径                                                      | 修复版本           | 修复状态 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------- | ------------------ | -------- |
| 1    | GHSA-r5fr-rjxr-66jc（`_.template` 代码注入，CVSS 8.1，high）                                                                                                  | `lodash-es` 4.17.21             | excalidraw → bridge → mermaid → parser → langium → chevrotain | > 4.17.23（4.18+） | 已修复   |
| 2    | GHSA-xxjr-mmjv-4gpg（原型污染：`unset`/`omit`/`pullAt`，moderate）                                                                                            | `lodash-es` 4.17.21             | 同上                                                          | 4.17.23+           | 已修复   |
| 3    | GHSA-mwcw-c2x4-8c55（nanoid 非整数长度可预测，moderate）                                                                                                      | `nanoid` 3.3.3 / 4.0.2          | excalidraw 自身；bridge 自身                                  | 3.3.8+ / 5.0.9+    | 已修复   |
| 4    | GHSA-28wg-ghj8-5hjv（非安全生成器负长度无限循环，high）                                                                                                       | `nanoid` 3.3.3 / 4.0.2          | 同上                                                          | 3.3.16+ / 5.1.16+  | 已修复   |
| 5    | GHSA-2v37-7h3g-55p8（长度为 0 时无限循环，high）                                                                                                              | `nanoid` 3.3.3 / 4.0.2          | 同上                                                          | 3.3.18+ / 5.1.6+   | 已修复   |
| 6    | GHSA-xwg4-73v4-xw9w（整数溢出，CVSS 7.4，high）                                                                                                               | `nanoid` 3.3.3 / 4.0.2          | 同上                                                          | 3.3.12+ / 5.1.11+  | 已修复   |
| 7    | GHSA-238p-pmpm-9mq7（KaTeX 原型污染可绕过 trust 限制，low）                                                                                                   | `katex` 0.16.47（mermaid 自带） | excalidraw → bridge → mermaid                                 | 0.18.2+            | 已修复   |
| 8–12 | **传递聚合**：`chevrotain` / `@chevrotain/*` / `langium` / `@mermaid-js/parser` / `mermaid` / bridge / excalidraw 被 npm 标为「受影响」，因为它们依赖上面 1–7 | 随 1–7 变化                     | 同链                                                          | 随上游             | 已修复   |

**关于「12 条」的构成**：直接命中公告的只有 7 条（上面 1–7，去 npm registry 的 bulk advisory
接口逐条核对过，含 CVSS 与 `vulnerable_versions`），另外 5 条是 npm 对「依赖了受影响包的包」
的计数。这个区分很重要——把 12 条都说成 12 个独立漏洞，下次审计时会对不上账。

**可达性（修复前的判断）**：这些代码只在 `#/canvas/<nodeId>` 路由的懒加载 chunk 里，笔记与同步路径
不加载；Excalidraw 只在用户点开白板时运行。但「懒加载」不等于「没有攻击面」——白板是正式功能，
用户会打开它，所以按可达处理，不以此为由忽略。

## 3. 修复方式

全部通过根 `package.json` 的 `overrides` 完成，没有删除检查脚本、没有 suppress、没有改测试断言。

| 覆盖项                              | 值         | 原因                                                                                                                |
| ----------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------- |
| `react` / `react-dom`               | `^19.3.1`  | 不是安全修复，是 WP6-C1 的运行前提：Excalidraw 的 radix 依赖会带进 React 18，双 React 让所有 hook 报错。            |
| `lodash-es`                         | `4.18.1`   | 4.17.21 同时命中两条 high；4.18 是同一大版本内的补丁级移动，chevrotain 只用它的工具函数。                           |
| `katex`                             | `^0.18.11` | 与直接依赖同 spec（npm 要求一致），把 mermaid 自带的 0.16.47 拉到已修复的 0.18 线；`renderToString` API 未变。      |
| `nanoid`                            | `3.3.20`   | 树里三个副本（3.3.3 / 4.0.2 / 3.3.20）统一到已修复的 3.3.20。API 在 3.x/4.x 间一致，且 3.x 保留 CJS 入口。          |
| `@excalidraw/mermaid-to-excalidraw` | `3.6.0`    | **这是让告警归零的一步**：3.6.0 不再依赖 mermaid，整条 `mermaid → langium → chevrotain → lodash` 链从依赖树里消失。 |

为什么敢把 bridge 从 2.2.2 提到 3.6.0：它是 Excalidraw 内部「Mermaid 转图」用的可选能力，本项目
不使用该对话框；风险在于「模块加载即崩」，所以用真实浏览器回归（见 §4）验证了白板页面、工具栏、
绘制、保存、预览、重开全部正常。**未验证**的是 Excalidraw 内置的 Mermaid 转图对话框本身。

## 4. 验证（实际执行）

| 检查                      | 结果                                                                         |
| ------------------------- | ---------------------------------------------------------------------------- |
| `npm run security`        | **found 0 vulnerabilities**                                                  |
| `npm audit`（含 dev）     | 3 条，全部 `tinypool`（dev-only，vitest 传递依赖，已单独记录）               |
| 单元测试                  | 484 项 / 35 文件通过                                                         |
| `tsc` / ESLint / Prettier | 通过                                                                         |
| 生产构建                  | 通过；`mermaid` 相关 chunk 从产物中消失，`dist` 41 MB → 28 MB                |
| 浏览器 E2E（14 项）       | 全过，含白板：创建 → 绘制 → 保存 → 预览 → 重开                               |
| 依赖树                    | `npm ls nanoid` 只剩 3.3.20；`mermaid`、`lodash-es`、`chevrotain` 已不在树中 |

## 5. 剩余风险

1. **`tinypool`（dev-only，2 critical + 1 moderate）**：只影响本地/CI 的测试进程池，不进产品包；
   修复需 vitest 3→5。保留为已知项（`OPEN_SOURCE.md` §2.3）。
2. **`@excalidraw/mermaid-to-excalidraw` 3.6.0 与 Excalidraw 0.18.1 的组合未被上游测试**：
   我们只验证了白板主路径。若上游发布修正版，应回到官方配套版本并重新审计。
3. **覆盖深层依赖的长期成本**：每次升级 Excalidraw 都要检查这些 override 是否仍然必要，
   否则会出现「为了安全而锁死，最后不敢升级」的反效果。升级检查清单见 `OPEN_SOURCE.md` §6。

## 6. WP8-E3 复审（2026-12-19）

Node 24.21.0、npm 11.19.0，使用官方 registry。隔离候选恢复 7 项 esbuild 平台记录并从 registry 获取 211 项原有精确版本的完整性元数据，既有外部解析版本相同。普通权限上下文实测：

| 命令                          | 退出码 | 结果                                   |
| ----------------------------- | ------ | -------------------------------------- |
| `npm audit --omit=dev --json` | 0      | 0 项（各严重度均为 0）                 |
| `npm audit --json`            | 1      | 3 个受影响包（2 critical、1 moderate） |

以下公告与依赖路径来自本次全量审计的 `via` 和 `nodes`。两个 critical 包含直接告警的 tinypool 及被它影响的 Vitest；moderate 为 mocker。一条公告同时影响 Vitest 和 mocker。

| 公告                                                                     | 依赖路径                                               | 修复范围及可达性                                                                                          |
| ------------------------------------------------------------------------ | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| [GHSA-5gmw-xhrv-c9v3](https://github.com/advisories/GHSA-5gmw-xhrv-c9v3) | root dev → vitest 3.2.7 → tinypool 1.1.1               | critical，tinypool ≥2.1.1；worker options 原型污染 gadget，测试进程中可执行，尚无 Stream 可控污染入口证据 |
| [GHSA-85c8-ppgw-ccpr](https://github.com/advisories/GHSA-85c8-ppgw-ccpr) | 同上                                                   | critical，tinypool ≥2.1.2；已污染的 worker 调度参数可能触发 RCE                                           |
| [GHSA-82fw-gwwq-j7x9](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) | root dev → vitest 3.2.7；vitest → @vitest/mocker 3.2.7 | moderate，两包 ≥4.1.11；redirect mock 路径穿越与任意文件读取，未验证 Stream 有可利用入口                  |
| [GHSA-qxg6-89mg-rqv8](https://github.com/advisories/GHSA-qxg6-89mg-rqv8) | root dev → vitest → @vitest/mocker 3.2.7               | moderate，mocker ≥4.1.12；未经认证的手工 mock 注册可能注入代码，未验证 Stream 有可利用入口                |

四条公告所涉包均为 dev-only。npm 建议将 Vitest 更新至 5.1.2（major 迁移）。4.1.12 或更新的 v4 也是候选，因为 v4 已移除 tinypool；需另行验证可用版本、实际审计和测试行为。保持现有五组 overrides，具体原因及退出条件见 [WP8-E 调研](WP8_E_RESEARCH.md) §3.3。生产审计结果仅对应此次隔离锁候选，干净安装及质量门禁仍需单独核实；不以零生产告警代表完整发布验收。

A-06 组合候选 501 项干净安装成功后，使用同一官方 API 再跑两种审计，生产 exit 0（总计 0），全量 exit 1（2 critical、1 moderate；同样三个包）。该候选与当前主树锁 SHA256 相同。完整过程与证据位置见 [WP8-E3 实施记录](WP8_E_IMPLEMENTATION.md)。

2026-12-21，0.1.6 发布候选运行 `npm run security`，退出 0，生产依赖 0 项已知漏洞；未变更依赖清单或锁文件。此前开发工具告警与未完成的 Vitest major 迁移仍见上文，不以生产审计代替完整安全审查。
