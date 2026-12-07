# WP6B2_CROSS_MODULE_VALIDATION.md — 跨模块体验验证

> WP6-B2 阶段产物。验证三模块能否组成统一的 Flow Experience。

---

## 跨模块流程验证

| 流程       | 步骤                                                        | 状态 | 说明                                                               |
| ---------- | ----------------------------------------------------------- | ---- | ------------------------------------------------------------------ |
| A 创作     | Home → Notes → 建笔记 → 插公式 → 阅读模式 → 保存            | ⚠️   | Notes 编辑器 + 公式 + 阅读模式已验证；Home 入口未接线              |
| B 信息消费 | Home → World → 读文章 → 收藏 → 存 Library → 返回            | ⚠️   | World 信息流 + 阅读器已验证；存 Library 复用已有 Article Reference |
| C 知识组织 | Library → 建 Space → 加 Node → 内部链接 → Backlinks → Graph | ⚠️   | Graph/Table/Board/Properties 已验证；内部链接复用已有 `[[Title]]`  |
| D 白板     | Library → 建 Canvas → 绘图 → 保存 → Notes 引用              | ⚠️   | Excalidraw 集成已验证；跨模块引用未接线                            |
| E 全局操作 | 命令面板 → 搜索 → 跳转 → 切语言                             | ⚠️   | i18n 已验证；命令面板未做                                          |

**结论**：各模块的独立能力已验证，但「跨模块引用接线」（白板↔笔记引用、命令面板统一入口）是正式重建的工作。核心判断是**三模块的数据模型已经统一**（Space/Node/Membership/Relation + Article Reference），跨模块连接的基础牢固，只是 UI 层的引用接线未完成。

---

## 统一 Flow Experience 的判断

Stream 三模块**不是**独立工具的简单拼接，因为：

1. **统一数据模型**：Space/Node/Membership/Relation 贯穿三模块。
2. **统一引用机制**：`stream://note/<id>` 稳定 id 寻址 + Article Reference。
3. **统一设计 token**：深浅交汇 + 三模块氛围（已验证）。
4. **统一同步**：op log + 字段级 LWW + tombstone。

正式重建的「跨模块接线」只需：白板/笔记/文章之间的引用 UI + 命令面板统一入口。
