# WP13-B — 持久化数据库视图、属性与模板

## 基线与范围

基于 7634e0b（回流 0.1.2 已安装，协调验收 662 全仓、214 同步、44 Chromium），当前工作仅在仓库源码与隔离测试库。未安装、未触碰现用桌面数据。对照 [Notion 数据库视图](https://www.notion.com/help/views-filters-and-sorts)、[Obsidian 属性](https://obsidian.md/help/properties) 及 [图谱](https://obsidian.md/help/plugins/graph)。复用 WP6-B2 原型与现有 Space、FieldDefinition、FieldValue、Template；未引入新依赖或数据库迁移。

## 实现范围

- Space.view 的 list/gallery/graph、标题/更新时间/自定义字段排序、类型/来源以及按属性过滤，真实写入 SQLite/op。每空间独立，重载恢复。临时内容搜索、含子空间开关仍在会话中。
- 空间属性支持文本、数字、日期、复选、单选、多选、HTTP(S) URL 与关联节点；节点在多个空间可分别填写各自字段，列表/卡片显示实际值。新增/保存/清空、字段移除均使用受控交互。
- FieldValue 采用确定性 (nodeId, fieldId) ID，普通更新不隐式恢复删除。清空 tombstone，重新填写明确 restore；删除定义隐藏其值并保留历史。旧非 canonical 行可读取，canonical 行（含墓碑）优先，防止旧值复活。
- 将当前空间字段结构及视图保存为模板，指定为子空间默认模板或解除默认；建立子空间时克隆字段定义，重映射配置指向的新字段 ID，保留原始数据及多归属。无模板时沿用原流程。
- 原有同步协议、Membership、World 文章引用、白板、Markdown 反链继续使用。Space.view 与 workspace 内部字段遵循既有 JSON 字段级 LWW，配置内部并发整体择胜。

## 真实验收

- 全仓 TypeScript 检查退出 0（含新增测试）。
- 最终定向 Vitest 62/62 通过（双驱动 store.test.ts 60，Library model.test.ts 2），含字段值校验、多空间分离、模板克隆、跨驱动反序/重复投递、离线同属性首写、墓碑与显式恢复。
- 真实 HTTP sync-library.test.ts 首次启动服务失败，Node/tsx 的 uv_os_get_passwd 返回 ENOMEM，未进入 8 条测试业务断言。在正常 Windows 进程上下文重跑 8/8 通过，包含新加的真实 HTTP 字段及模板收敛场景。
- 定向 ESLint 首次报 6 处 eqeqeq，已修复，定向复跑退出 0。
- Chromium 场景已添加，验证新属性、数字 0、视图和属性条件、模板、重载、截图；正常 Windows 进程上下文 Chromium 新场景 1/1 通过（18.3 秒，真实 SQLite/WASM，本次属性交互验证为数字类型）；已查看截图，纸白与青墨布局、评分 0 与排序、子空间和卡片均显示正常。完整 Library 模块回归 5/5 通过（36.4 秒），证据目录 build/wp13-b-library-regression。截图 build/wp13-b-browser/library-persists-database--249b0-ld-templates-across-reloads-chromium/database-view.png。

## 后续与限制

- 一空间保存一个 ViewConfig；尚不支持多个命名视图、看板/时间线、复杂嵌套过滤组合、自由分组、列显隐、模板版本编辑/删除和既有空间模板套用。模板默认仅作用于新建子空间，可解除。
- 自定义字段结构只提供创建和 tombstone 移除，尚无重命名/类型迁移、选项编辑与已删除定义恢复 UI。字段值可清空并重新填写。全局字段及既有 relation 类型可读取，关联节点从已加载知识索引选择。
- 显式 Relation 删除/编辑和全局力导向图按协调要求留待后续。没有完成大库性能、桌面 WebView2、全量 verify 和生产构建；独立回归结果按出具时的实际状态记录。
- 新增测试命令：`node node_modules/vitest/vitest.mjs run packages/db/src/store.test.ts tests/sync-library.test.ts --maxWorkers=1 --minWorkers=1`；Chromium：`node node_modules/@playwright/test/cli.js test tests/browser/library.spec.ts --grep "persists database" --workers=1`。证据目录 build/wp13-b-browser。

## 后续联合验证

2026-12-20，协调会话在继续下一轮升级前以普通 Windows 进程上下文执行 `npm run verify`，格式、ESLint、TypeScript、53 个测试文件共 667 项、生产构建均通过，退出码 0。此阶段尚未重新打包或安装桌面版。
