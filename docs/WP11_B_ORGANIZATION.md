# WP11-B · 笔记整理与沉浸写作

2026-12-21，基线 `d024760`（0.1.3 候选）。本次增量针对用户《升级指南.md》中笔记整理、双语、沉浸的要求。上一轮已合并重复双链入口，本轮保留该入口和正文历史、公式、附件、白板及 Markdown 契约。

## 调研与设计

- [Obsidian File explorer](https://help.obsidian.md/plugins/file-explorer) 提供层级、当前文件定位、目标文件夹选择与收起导航；[Search](https://help.obsidian.md/plugins/search) 提供标题、正文和路径检索；[Outline](https://help.obsidian.md/plugins/outline) 支持长文跳转。回流在既有双栏笔记界面内采用全部、未整理和空间树，保持已有书房的 Space/Membership 同源。
- 使用已有 Tiptap、i18next、SqlStore 端口、组件及青墨语义 token。无新 Notes 依赖、数据库表、付费服务或额外路径标识。笔记可在不同空间同时出现，全部笔记仍按稳定 Node ID 唯一显示。

## 实现范围

- 侧栏全部笔记、未整理、空间直接归属范围、嵌套层级和数量；可收起空间树。搜索及排序适用于当前范围。选择空间后创建子空间；在可包含内容的空间中新建笔记会添加该归属，来源仍为 Notes。
- 选中笔记的标题下方提供可折叠整理面板，显示实际空间路径。添加归属、从所选空间移动到目标、单独移出均保留正文及其它归属。移动先确保目标归属，再移出所选来源；若目标已有该笔记，仍可解除原归属。全部移出后可在未整理找到原笔记。
- 选中状态绑定稳定 ID。Notes 实例跨路由保持挂载时，新深链接先等待当前笔记的待保存标题/正文，之后切换。输入法组合期间暂不执行路由切换；Slash、Wiki 候选和专注退出尊重组合按键。
- 既有专注按钮提供退出状态，Escape 退出；活动编辑弹层优先处理 Escape。窄屏采用列表/写作的独立完整表面，解除公共侧栏高度上限造成的列表裁切。
- 持久层 `listNotes({ all: true })` 使 Notes 可读取超过 200 条的完整集合，旧调用保留近期 200 条契约。读取节点按 200 条分批。在设备独立添加同一归属的情况下，移出 tombstone 当前所有匹配的有效 Membership；读取依然按 ID 去重，已归属时不会再恢复重复的旧 tombstone。

## 验收及差距

- 2026-12-21，`node node_modules/vitest/vitest.mjs run packages/db/src/store.test.ts --maxWorkers=1 --minWorkers=1 -t 'merges associations|complete note collection'`：4/4 通过，两套驱动分别验证 201 条笔记可访问、离线并发重复归属合并后移出及另一端收敛；其它空间归属保持。
- Chromium 独立端口 5236、5237 的首轮检查确认空间整理和安装候选所含旧编辑能力通过；另发现 Escape 被编辑器处理及窄屏侧栏裁切，已分别修正局部键盘捕获和 Notes 专属布局。最终 `node node_modules/@playwright/test/cli.js test --config build/wp11b-notes-verified.config.ts wp11-organization.spec.ts wp11-notes.spec.ts editor-ime.spec.ts --workers=1` 在 5238 测得 **7/7 通过，退出码 0**（2.3 分钟，包含手动关闭残留的本轮独立 Vite 测试服务）。组合输入用的是 Chromium 合成事件，非系统输入法真机。
- 实际 Chromium 截图位于 `build/wp11b-notes-verified/`：`notes-organization-desktop.png`、`notes-organization-english.png`、`notes-focus.png`、`notes-organization-narrow-editor.png`、`notes-organization-narrow-list.png`。宽屏归属面板和窄屏列表、写作均已逐图检查。
- 全仓 TypeScript 类型检查通过；本次文件定向 ESLint、Prettier 格式化以及 `git diff --check` 通过。未运行完整 verify，等待协调者的联合门禁。
- 当前仍是空间直接归属范围；未加入自定义标签、模糊查询/全局路径语法、单空间的全部后代聚合与多选归类。大库全集合读取仅验证 201 条，尚无大库性能基准。未运行整仓门禁或桌面安装版，交由联合验收。
