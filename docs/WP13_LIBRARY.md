# WP13 — Library 工作区与知识关系探索

## 目标与对标

参照《回流 · 青墨融合版 V5》第 7 页，书房聚合外部阅读与个人表达，从共享节点和关系形成个人知识库。沿用 B1/C1 品牌试装的现状，书房纸白背景、青墨重点、浅青分区、暖色笔记标识及衬线主标题均在模块内通过语义 token 生成。

| 产品/方案                                                                    | 可借鉴的工作流                 | 本轮实现及差距                                              |
| ---------------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------- |
| [Obsidian Graph](https://obsidian.md/help/plugins/graph)                     | 全局及局部关联、节点过滤、导航 | 逐节点邻接探索、类型和方向标识；未做全局力导向、缩放和拖动  |
| [Obsidian Backlinks](https://obsidian.md/help/plugins/backlinks)             | 从当前笔记追溯引用             | 双向正文链接、已存在的 Relation；未链接提及与段落上下文待做 |
| [Obsidian Properties](https://obsidian.md/help/properties)                   | 结构化属性可检索               | 内建真实属性与快速筛选；自定义属性编辑待 port 支持          |
| [Notion 数据库视图](https://www.notion.com/help/guides/using-database-views) | 同源多视图、过滤与排序         | 空间内列表、卡片、关系视图；未做持久化多视图、分组和模板    |
| [d3-force](https://d3js.org/d3-force/simulation)                             | 独立力导向布局模块             | WP6-B2 四节点原型已经验证；主应用未安装，未做大规模性能验证 |

WP6B2 已有原型的选择与约束继续有效。d3-force 3.0.1 为 ISC（[许可证](https://github.com/d3/d3-force/blob/main/LICENSE)），可在 UI 层通过独立适配接入，不要求服务端或领域模型修改。当前主依赖未安装且需共享修改协调；本轮不新增依赖，邻接视图通过 HTML/CSS 布局，无独立图数据、无布局引擎自研。

## 实现

- 空间树、路径及工作区子空间卡片，保留空间嵌套、移动、重命名与删除入口。
- 空间内容列表/卡片/邻接关系图，类型与来源筛选，笔记正文关键词搜索，标题及更新时间排序。
- 含子空间的递归查询按节点 ID 去重。加入另一空间及加入已有内容复用 Membership，不复制正文。
- 属性面板显示类型、来源、时间、摘要、空间和关系。关系方向区分引用对象、引用此项、双向；正文链接按现有稳定 ID 扫描；显式 Relation 使用既有接口写入，删除目标标为不可用。
- 文章、笔记与白板深链接分别进入 World、Notes、既有 Excalidraw 编辑器。新白板使用既有 Canvas 文档信封，独立 Node 与 Membership。
- 桌面三栏、窄屏工作区加可关闭属性浮层；视图、图节点与空间按钮使用原生键盘可访问控件。

## 边界与后续

- FieldDefinition/FieldValue/Template 目前仅有表结构与 schema，缺持久层 CRUD。Space.view 缺更新端口，当前视图覆盖保存在本组件会话，不跨重载或设备同步。需要协调共享 port/store 后按现有实体补齐，禁止引入重复的本地属性模型。
- Relation 尚无删除与更新接口，当前只支持添加及探索。全局图和大型数据集性能、关系深度、缩放、未链接提及、属性过滤组合、多保存视图和模板尚未达标。
- 现有空间枚举与各空间成员查询用作工作区索引，规模扩展需真实大库性能测量。没有未归属文章/白板的全量枚举端口，加入已有内容覆盖已归属节点和全部笔记。
- 真实浏览器测试使用独立 5193/5194 端口和 build/wp13-library 输出，完整 verify 由并行协调验收统一执行。

## 验收记录

全库 typecheck 首次只报并行的 App.tsx CommandLayerNav.openPalette 与 Notes.tsx number.localeCompare 两处；Library 相关文件未报告类型错误。定向 Vitest：model.test.ts 两条断言通过（来源/类型/正文筛选、正文链接和 Relation 合并及方向）。首次 Chromium 三条场景全部在页面加载阶段超过 60 秒，未进入业务断言；错误上下文保留于 build/wp13-library/test-results。
