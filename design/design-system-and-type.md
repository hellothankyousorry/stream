# 设计系统与字体提案

状态：研究建议；字体 family 的最终决定待样稿比较。与仓库 `docs/DESIGN_SYSTEM.md` 的当前 token 分开维护，本文件不直接授权改动代码。

## 视觉方向

WP7 Decision Log P-06 已确认“深浅交汇、蓝色主色、Apple 式克制”。仓库 Design System 进一步规定内容优先、留白优先语义分割线、暖纸 Notes 面与深色 Rail。沿用这些已确认方向；界面借鉴 macOS 任务栏的“快速到达、低视觉噪音”，表现为纵向 Rail，而非另加固定底部栏。

## 字体研究结论

Apple HIG 建议 Apple 平台界面采用系统字体及合适的动态文字变体；Microsoft Fluent 2 说明使用 native system fonts 带来平台熟悉感。Notion 提供 Default / Serif / Mono 页面字体风格及 Full width，体现了“界面默认简洁，阅读偏好可选”的产品模式。

Stream 的当前状态不同于用户提出的新方向：`docs/DESIGN_SYSTEM.md` 是现行规范来源，界面栈以 Inter 开头、正文和长文另设衬线栈。不要仅凭参考就全局改掉它。推荐制作两套同内容样稿：

A. **Native sans**：系统界面无衬线用于导航、控件和默认 Notes 正文；长文阅读仍用同一 sans，测试更统一、贴近 Apple 原生感。
B. **Native UI + optional serif reading**：界面系统无衬线，阅读模式可按笔记选择 Serif，编辑仍 sans；借鉴 Notion 页面级 typography，同时保留编辑工具清晰度。

建议优先用 B 做对比，但首选默认依然是平台系统无衬线。理由：跨设备无需随应用打包字体；用户可选择长文气质；以笔记级偏好避免改变其它模块。最终应根据中英文段落样稿而非抽象喜好确定。

## 字体栈原则

- 不打包或显式分发 San Francisco；让 Apple 系统在 Apple 设备使用其系统字体。
- Windows 使用 Segoe UI / Segoe UI Variable 与本机 CJK fallback；macOS 使用系统 sans 与 PingFang SC 等系统 CJK fallback。
- 按语言分配 fallback，避免将英文字体放在 CJK 字体后面导致字形混用；检查全角标点、数字、英文混排和粗体覆盖。
- 保留独立 mono 栈用于代码和技术标识；不要让小字号 meta 过细或过淡。
- 不用中文负字距制造高级感；字号/行距/字重的变化比字体切换更稳定。

## 样稿验收矩阵

至少覆盖：macOS Safari/WebView、Windows WebView2；简体中文为主、中文夹英文产品名/URL/数字；Notes 标题、长段落、列表、引用、代码块、公式、链接、白板引用卡片。每版分别用浅/深主题检查。

评估：正文舒适度、字形缺失/错误 fallback、行高与段落密度、换行/标题高度、笔记标题与正文层级、字体载入是否导致布局跳动、缩放与高对比可读性。未做真实平台对比不得声称 Apple 与 Windows“视觉一致”，目标是层级和阅读舒适度一致。

## 规范化验收后再改 token

确认后才能更新 `DESIGN_SYSTEM.md`、`:root` tokens 和 DesignSystem 展示页；同时更新视觉快照并核对所有模块，而非只改 Notes。字体属于系统级决策，应与 WP7 用户决定、主题/语言偏好作用域一起审阅。

## 参考来源

- [Apple Human Interface Guidelines — Typography](https://developer.apple.com/design/human-interface-guidelines/typography)
- [Microsoft Fluent 2 — Typography](https://fluent2.microsoft.design/typography/)
- [Microsoft Learn — Typography in Windows](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/typography)
- [Notion Help — Customize and style your content](https://www.notion.com/help/customize-and-style-your-content)
