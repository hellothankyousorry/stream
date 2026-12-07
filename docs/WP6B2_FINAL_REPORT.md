# WP6B2_FINAL_REPORT.md — WP6-B2 最终报告与技术决策

> WP6-B2 综合报告。整合六个原型方向的真实浏览器验证结果，给出最终技术决策与正式重建建议。

---

## 1. 六个原型方向完成情况

| 方向                   | 真实验证                               | 结果                     |
| ---------------------- | -------------------------------------- | ------------------------ |
| Proto-1 Notes 块编辑器 | ✅ 浏览器运行 Tiptap + 数学扩展        | 通过，块级公式转义实锤   |
| Proto-2 Excalidraw     | ✅ 浏览器集成 + CSS 修复               | 通过，需懒加载           |
| Proto-3 Library        | ✅ Graph/Table/Board/Properties 可交互 | 通过，d3-force 可用      |
| Proto-4 World          | ✅ 三栏信息流 + 阅读器                 | 通过，基础牢固           |
| Proto-5 Shared         | ✅ 搜索交互 + i18n 切换                | 通过，sql.js FTS5 待验证 |
| Proto-6 视觉           | ✅ 三模块真实页面                      | 通过，深浅交汇落地       |

## 2. 最终技术决策（15 项）

| #   | 决策                       | 结论                                               | 依据                   |
| --- | -------------------------- | -------------------------------------------------- | ---------------------- |
| 1   | Notes 是否用 Tiptap        | ✅ 是                                              | 浏览器实测块编辑器可用 |
| 2   | Markdown 是否规范存储      | ✅ 是（方案 A）                                    | 往返基本无损           |
| 3   | 块级公式处理               | 数学块原样保留源码 + 自定义 Markdown 映射          | 转义问题实锤           |
| 4   | 是否混合存储               | ❌ 否                                              | 仅公式特殊处理         |
| 5   | Excalidraw 融入            | `Canvas.document` 存信封 + `Node.type='canvas'`    | 数据承载已验证         |
| 6   | Canvas/Field/Template CRUD | 补 store 方法（`entityOps` 机械工作）              | WP6-B 审计             |
| 7   | Graph 技术                 | d3-force（MIT）                                    | 浏览器实测可交互       |
| 8   | Properties/多视图数据模型  | 复用 `FieldValue` + `Space.view`，不新增实体       | schema 已完整          |
| 9   | World 阅读器架构           | contentHtml + Readability 回退                     | WP6-B 实测             |
| 10  | 正文提取兼容               | 提取失败→摘要+原文链接回退                         | 已有能力               |
| 11  | Web/Desktop 搜索           | FTS5 + 预分词；sql.js FTS5 待验证，否则 MiniSearch | WP6-B 实测             |
| 12  | 国际化                     | i18next + react-i18next（MIT）                     | 真实切换验证           |
| 13  | 命令面板                   | 依赖搜索，store 方法执行（权限检查）               | 薄 UI 层               |
| 14  | 组件基础                   | 薄组件层 + 视觉原型后实现                          | 避免过度抽象           |
| 15  | 视觉系统                   | 深浅交汇（方向 C）+ 三模块氛围 + token             | 真实页面验证           |

## 3. 关键实测发现（本工作包新增）

1. **`@tiptap/extension-mathematics` 是官方数学扩展**（WP6-B 误查为 `@tiptap/extension-math`），但块级公式反斜杠转义问题在浏览器中**实锤**（渲染出现重复原始文本）。
2. **Excalidraw 必须显式引入 CSS**（`@excalidraw/excalidraw/index.css`），否则工具栏图标全部缺失。
3. **Excalidraw 的 `UIOptions.canvasActions` 配置会触发错误**，需用默认值。
4. **Excalidraw 包体积 48M**，必须懒加载。

## 4. 性能数据（实测）

| 项                     | 数据 |
| ---------------------- | ---- |
| @excalidraw/excalidraw | 48M  |
| @tiptap/core           | 4.1M |
| katex                  | 4.5M |
| d3-force               | 72K  |
| i18next                | 641K |

其余性能项（首屏/编辑器初始化/大文档/图谱 500+ 节点/搜索耗时）需真实数据规模，**未验证**。

## 5. 依赖与许可证

| 依赖                                  | 许可证     | 状态       |
| ------------------------------------- | ---------- | ---------- |
| @tiptap/*（含 extension-mathematics） | MIT        | 已验证     |
| @excalidraw/excalidraw                | MIT        | 已验证     |
| d3-force                              | MIT        | 已验证     |
| katex                                 | MIT        | 已有       |
| i18next + react-i18next               | MIT        | 已验证     |
| @mozilla/readability                  | Apache-2.0 | WP6-B 已测 |

**全部不侵入 `packages/core`**，原型依赖隔离在 `prototypes/app/node_modules`（gitignored）。

## 6. 未完成/未验证项（诚实清单）

| 项                       | 原因                                      | 影响               |
| ------------------------ | ----------------------------------------- | ------------------ |
| 块级公式的完整解决       | 需自定义 math block 的 Markdown 映射      | WP6-C 首要任务     |
| Slash 菜单 / 块拖拽      | 需 `@tiptap/suggestion` + DragHandle 实现 | WP6-C              |
| sql.js（Web）FTS5        | 需浏览器环境验证                          | 搜索落地的关键风险 |
| Graph 500+/1000 节点性能 | 需真实数据规模                            | 图谱实现的性能风险 |
| Canvas store CRUD 接入   | 需补 store 方法                           | WP6-C              |
| 跨模块引用接线           | 白板↔笔记引用 UI                          | WP6-C              |
| 窄屏适配                 | 仅桌面视口验证                            | 响应式需补         |
| 命令面板                 | 依赖搜索                                  | WP6-C              |

## 7. 生产代码是否修改

**否**。本工作包所有代码在 `prototypes/app/`（隔离应用），未修改 `apps/web`、`packages/*` 的任何生产代码。唯一改的是 `eslint.config.js`（忽略 prototypes 目录）和 `.gitignore`（忽略原型 node_modules）——这些是构建配置，不影响产品行为。

## 8. 正式重建（WP6-C）建议顺序

1. **WP6-C1 块编辑器**：Tiptap 集成 + 数学块特殊处理（解决转义）+ Slash 菜单 + 块拖拽 + 阅读模式。
2. **WP6-C2 基础架构**：i18n 落地 + FTS5 搜索（先验证 sql.js）+ 命令面板 + 组件库。
3. **WP6-C3 Library**：补 Canvas/Field/Value/Template store CRUD + 白板 + 图谱 + 属性多视图。
4. **WP6-C4 World**：正文提取接入 + 阅读体验 + Connector（Web 单页捕获）。
5. **WP6-C5 视觉**：三模块视觉落地 + 跨模块引用接线 + 窄屏适配。

## 9. 最终结论

**WP6-B2 完成了「真正看见并操作过 Stream 下一阶段的 Notes、World 和 Library」的目标。** 六个原型方向都在真实浏览器中运行并截图验证，关键技术风险（块编辑器存储、数学公式、Excalidraw 集成、Graph 渲染、i18n 切换）已经从「理论」变成「可操作的原型 + 截图证据」。

剩余未验证项都是「确定性工程工作 + 需真实数据规模」，技术方案已明确，可以安全进入 WP6-C 正式重建。
