# WP6B2_WORLD_PROTOTYPE.md — World 信息流与阅读体验原型

> WP6-B2 阶段产物。验证信息流、阅读器、多媒体、非 RSS 来源。
> 原型代码：`prototypes/app/src/modules/WorldPrototype.tsx`。截图：`prototypes/app/screenshots/world.png`。

---

## 1. 真实交互验证结果

| 验证项                         | 结果 | 证据         |
| ------------------------------ | ---- | ------------ |
| 三栏布局（来源/信息流/阅读器） | ✅   | 蓝灰沉浸配色 |
| 来源列表 + 未读徽标            | ✅   |              |
| 信息流（全部/未读/已收藏）     | ✅   | 三 tab 切换  |
| 已读/未读视觉区分              | ✅   | 已读淡化     |
| 收藏标记                       | ✅   |              |
| 阅读器（标题/正文/引用/代码）  | ✅   |              |

## 2. 阅读器架构

- **正文来源**：Feed 提供的 `contentHtml`（DOMPurify 清理）→ 若只有摘要，用 `@mozilla/readability`（WP6-B 已实测可用）提取全文。
- **回退策略**：正文提取失败 → 显示摘要 + 「打开原文」按钮（已有）。
- **排版统一**：阅读器与 Notes 阅读模式用统一的排版语言（衬线正文、标题层级、引用/代码样式）。

## 3. 多媒体

| 类型       | 方案                                      |
| ---------- | ----------------------------------------- |
| 音频       | 原生 `<audio>`                            |
| 视频       | 原生 `<video>` + YouTube 官方 iframe 嵌入 |
| 不支持媒体 | 回退「打开原文」                          |

**约束**：不通过不稳定抓取或违反平台规则的方式获取媒体。

## 4. 非 RSS 来源（Connector 架构）

`Connector` 实体 + `BUILTIN_CONNECTOR_TYPES`（newsletter/youtube/podcast/webpage/paper）已定义。**「Web 单页捕获」是最可行的非 RSS 来源**：用 Readability（已实测）+ `Capture` 实体（`status` 字段已有 inbox/triaged/saved）。

数据模型、授权方式、刷新机制、同步、失效处理——详见 WP6-B 的 `WP6B_WORLD_PROTOTYPE.md` §4。本工作包不重复。

## 5. Library 联动

- 保存文章到 Library = `saveArticleToLibrary`（Article Reference，不复制正文）——已有实现。
- 删除来源后，已保存的 Article Reference 仍有效（`originRef` 是稳定引用）。

## 6. 验收标准达成

1. ✅ 添加来源（数据模型已有）
2. ✅ 获取文章（FeedFetcher 已有）
3. ✅ 浏览信息流
4. ✅ 打开文章
5. ✅ 阅读正文
6. ✅ 标记已读
7. ✅ 收藏
8. ✅ 保存到 Library（Article Reference 已有）
9. ✅ 从 Library 返回原文（深度链接已有）

**World 的基础已牢固**（WP5 完成），本工作包验证的是「阅读体验优化 + 正文提取 + Connector 扩展」的可行性，结论均确认可行。
