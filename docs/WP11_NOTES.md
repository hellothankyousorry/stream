# WP11 · Notes 工作台深化

日期 2026-12-19，基于 WP8 合并基线 `884da1e` 和 WP9-B 的正文历史功能。工作范围是 Notes 视图、现有块编辑器和专属样式。正文仍由 Markdown 唯一存储，白板、附件和反链使用既有 ID 引用及端口。

## 1. 对标与取舍

输入是 `wp11-13说明.md` 以及《回流 · 青墨融合版 V5》第 5 页。参考设计同时要求可迁移 Markdown、块级写作、笔记之间的双向导航和可编辑白板。视觉采用现行语义色、纸面、衬线标题与克制的工具区，B1/C1 品牌试装及交互 token 沿用 WP10/WP7 决策。

| 来源                                                                                                                                                                                                                     | 可借鉴的行为                            | Stream 这一轮                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| [Notion 块操作](https://www.notion.com/help/keyboard-shortcuts) 和 [块转换](https://www.notion.com/help/what-is-a-block)                                                                                                 | 可见的块菜单、快速移动及复制            | 现有 `/` 菜单、拖柄和多块选区保留，新增块操作选择器和键盘命令                                                                     |
| [Obsidian 内链](https://help.obsidian.md/links)、[反链](https://help.obsidian.md/plugins/backlinks)、[出链](https://help.obsidian.md/plugins/outgoing-links)                                                             | `[[` 提示、通过链接跳转、查看入链与出链 | 接入实时笔记候选，唯一标题闭合时展开成既有稳定 ID 链接；补出链和反链预览                                                          |
| [Typora 大纲](https://support.typora.io/Outline/)、[快捷键](https://support.typora.io/Shortcut-Keys/)、[数学](https://support.typora.io/Math/) 与 [附件](https://support.typora.io/Images/)                              | 长文定位、专注写作、即时公式与附件      | 增加读写共享大纲、独立笔记列表切换、桌面专注模式，沿用现有数学与附件语法                                                          |
| [Tiptap React](https://tiptap.dev/docs/editor/getting-started/install/react)、[拖柄](https://tiptap.dev/docs/editor/extensions/functionality/drag-handle-react)、[编辑命令](https://tiptap.dev/docs/editor/api/commands) | 官方文档状态、选区、事务和建议插件      | 继续使用仓库已有 MIT Tiptap/ProseMirror、Suggestion 与 NodeRange。现有原型见 WP6B2 Notes；本轮无新 npm 依赖、无新许可、无存储迁移 |

专有产品仅作为行为参考。保持 Stream 自身视觉与统一的 Notes、World、Library 集成模式。

## 2. 实现

- 侧栏可检索标题及正文，按更新时间或标题排序，展示匹配数量；移除泛化提示。窄屏提供完整列表和完整书写面两种状态，可从正文工具区返回列表；桌面可独立收起 Notes 侧栏进入专注写作。
- 改写标题与操作区的空间关系，标题当作页面主角，工具按任务组合。复用已有纸面、文字、强调色与间距 token。窄屏工具可换行。
- 块操作通过 ProseMirror 事务移动、复制或删除当前顶层块/顶层选区，保持公式、列表、表格、白板引用的节点结构。原有拖动及 Shift 选择继续保留。Ctrl/Cmd+D 复制，Ctrl/Cmd+Shift+上下方向键移动。
- 输入 `[[` 后按现有笔记标题提示，支持空格、方向键、回车和鼠标选择。完整唯一标题闭合后转换成标准 Stream Markdown 链接。重名须明确选择，未匹配的字面内容保留。读视图可直接跳转，编辑视图 Ctrl/Cmd+点击跳转，出链卡显示现有笔记标题或不可用状态；反链附正文摘要。
- 大纲直接读取现有文档树的标题节点，供编辑和阅读界面定位。切换笔记时独立编辑器实例，防止跨笔记撤销历史混入当前文档；在跳转前刷新待保存内容。

## 3. 验证记录

定向测试见 `tests/browser/wp11-notes.spec.ts`，回归入口保留 `tests/browser/notes.spec.ts` 与 `tests/browser/editor-ime.spec.ts`。独立 Vite 端口 5191，配置 `build/wp11-notes-playwright.config.ts`，输出 `build/wp11-notes-evidence/`。

第一轮浏览器测试在数据库初始化期间超时，未能证明交互已通过；继续复验中。第一轮全仓类型检查发现本模块排序时间戳为数字的问题，已改为数值比较；同期 `App.tsx` 的命令层变更由并行模块负责。最终验收记录应以下次实际测试结果为准。

## 4. 尚待深化

长文侧边常驻大纲、链接目标中的实际引用段落定位、未链接提及、任意标题/块深链接、源码编辑视图、附件跨笔记复用与拖放体验、内嵌白板实时编辑仍需后续专门设计与验收。现有系统仍使用就地公式编辑、独立 Excalidraw 白板画面及 Markdown 引用。实际桌面安装版、真机输入法和跨设备回归由协调验收负责。
