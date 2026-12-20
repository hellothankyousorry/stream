# WP10-A1 · 新图标原稿与试装

日期：2026-12-19。状态：**B1「一笔」已接入试装源文件和 Windows 安装包，C1「青墨」保留作备选，品牌方向仍待用户定稿。** 本次以上一轮 WP8-I 合并后的工作树为基础，打包时 WP9 的独立工作正在进行，安装包仅用于本工作包图标检查。

## 1. 设计输入

| 用途                        | 本次取值                                                      |
| --------------------------- | ------------------------------------------------------------- |
| 16px 标题栏、浏览器 favicon | Dot 重画的 16px 网格版，保留原 SVG、PNG 及 ICO 里的原始图像帧 |
| 24、32、48、64px            | Tauri 补齐 24/64px，原稿包提供 32/48px                        |
| 256px 和普通大尺寸          | 原稿的 1024px PNG，经 Tauri 统一缩放                          |
| 32px Rail 品牌标记          | master SVG，沿用现有深色 Rail 的尺寸和移动端隐藏规则          |
| C1 备选                     | 同样生成完整六帧 ICO，原稿与 B1 同目录，随时可试装            |

完整原稿在 `apps/desktop/icons/sources/`，含两个原始 ZIP 的内容和 SHA-256 来源记录。Web favicon 使用专用 16px 网格 SVG，Rail 使用 master SVG，品牌接入与导航功能图标分开。

WP7 决策台账 I-03/I-04/I-05 待用户确认，I-06/I-07 与 R-07 给出小尺寸光学修订方向。WP10-A1 使用用户提供的新候选，延续 WP7 的深浅交汇和现行蓝色交互 token。当前 Rail 的纸色底与深墨标记能在深色背景上辨认，C1 的青色底一致性更好但内部装饰在小尺寸更易合并。B1 在 16px 仍有独立水滴与下方弧线，淡色桌面背景上的外框辨识度较低，仍应在真实任务栏对比。

在 WP10-A 的全局布局中可直接复用 master SVG 和 mono SVG。品牌颜色限于品牌标记，保持蓝色的交互反馈、功能图标线条、现有 Notes 暖纸面与字体 token。首页实际浏览器预览见下方证据。

## 2. 生态调研与接入

- [Tauri App Icons](https://v2.tauri.app/develop/icons/) 规定 Windows ICO 六档尺寸（16/24/32/48/64/256），提供官方 CLI 的 PNG/SVG 转换。本仓已有 `@tauri-apps/cli` 2.13.0，可直接复用。原脚本手工绘制三横线并只输出 256px ICO，不能保留专门重画的小图。本次移除旧脚本的手写光栅化、PNG 编码和压缩逻辑，保留最小 ICO 目录项组装逻辑以按原始字节替换 16/32/48 帧。
- [Windows 应用图标构建规范](https://learn.microsoft.com/windows/apps/design/iconography/app-icon-construction) 与 [Win32 图标尺寸约定](https://learn.microsoft.com/windows/win32/uxguide/vis-icons) 指出 Shell 按用途和 DPI 选择图标尺寸。标题栏 16px 设计参考 [Windows title bar](https://learn.microsoft.com/windows/apps/design/basics/titlebar-design)。
- 现有 Tauri 2.13.0、tauri-build/codegen 2.8.0 读取 `bundle.icon` 的 ICO 并将 Windows 默认窗口图标与应用资源关联。当前 `tauri.conf.json` 已让应用、NSIS 安装器、卸载器引用同一 ICO，实测无需改 manifest、配置或 Rust。
- 使用机器现有 7-Zip 通过 PE 资源和 NSIS 归档检查安装器，Windows System.Drawing 提取 Shell 关联图标。无新依赖或运行时成本。

## 3. 验证结果

| 检查项目                      | 实测结果                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------ |
| B1 / C1 六档 ICO              | 16/24/32/48/64/256，全部 32bit；16/32/48 直接保留原 ICO 中的 PNG 字节                            |
| B1 按正式入口再生成           | `npm run desktop:icons --workspace @stream/desktop -- b1` 成功，与预生成 ICO SHA-256 相同        |
| Vite 生产构建                 | 成功，输出 favicon 和 stream-brand SVG                                                           |
| Chromium 首页（1280×840，1x） | 新浏览器上下文使用示例数据；Rail 图片加载且布局为 32×32，favicon 请求 200                        |
| Windows NSIS 打包             | `npm run desktop:package` 成功，10.50 MiB，通过仓库既有配置、PE 头及 NSIS 实体检查               |
| PE/安装器资源                 | 7-Zip 解出裸 EXE、setup EXE、安装器内的应用 EXE 和卸载器，各六帧均与 B1 原始选定帧 SHA-256 相同  |
| Windows Shell 32px 关联图标   | 通过系统 `Icon.ExtractAssociatedIcon` 从应用与 setup EXE 真实提取，各 32×32，视觉审阅为 B1       |
| 标题栏、任务栏、安装向导 UI   | 尚未实机点击验收。小图 Shell 探针 `ExtractIconEx` 未返回成功，16px 仍有 PE 原始帧证据            |
| 实际安装、升级、用户数据      | 此轮未运行安装器或启动生产桌面应用，避免影响现用库；需在独立测试 Windows 用户下完成              |
| 代码门禁                      | 变更文件 Prettier、ESLint、git diff --check 已通过；同期 WP9 正在开发，未独占主树执行完整 verify |

B1 最终 ICO SHA-256：`E9B7890817E0F84696F8E73C7B83AD2D736E587D2EE3A82FBCD1F2B2ED47BEE7`。

打包日志包含已有代码的未使用项警告、Vite 大 chunk 警告及 GNU 链接器的 `.rsrc merge failure: multiple non-default manifests` 警告。打包实际返回 0，安装器与 EXE 六帧资源校验均通过。真实 Windows 启动仍待验证。

试装 EXE SHA-256：`6EE6C3823A8F9CDE0A3F4C0297DB5633BC003019F3B258CD7C7C918FEDB8AC7F`。

试装 setup SHA-256：`1913A1660DE8AC9FDC895229D5B91E9EEE73368746F482396C38E5FD1CB90539`。

所有原始证据独立存于忽略目录 `build/wp10-icon-trial/`：

- `size-review.png`：两方案在深浅底上的真实像素 16/24/32/48/64 对比，以及 16px 八倍放大。
- `rail-home.png`：真实生产 Web 构建的首页截图。
- `frame-sha256.txt`、`pe-verification.txt`、`verify-pe.mjs`、`package.log`。
- `artifacts/`：试装 EXE、setup EXE、解出的原始 PE 资源与安装器归档、两张系统关联图标 PNG。
- `pre-trial-artifacts/`：打包前的旧版 EXE 和 setup EXE 备份。

## 4. 复生成、回退、新机验收

```powershell
npm run desktop:icons --workspace @stream/desktop -- b1
npm run desktop:package
npm run desktop:package:check
```

改为 `c1` 即同步产生 C1 的桌面资源、favicon 和 Rail SVG；再次传入 `b1` 恢复 B1 试装。若回到 WP8 的品牌，按合并基线 `884da1e` 恢复本包的生成脚本及应用图标、favicon、Rail 组件中标记处和 Rail 对应 CSS。仅还原本包差异，保留来源原稿与并行工作包。

后续实机验收使用独立的 Windows 测试用户或隔离虚拟机，安装同一试装包，分别检查任务栏、标题栏、Alt+Tab、开始菜单、安装向导和卸载器。在 100% 与至少一个高 DPI 比例下观察 B1 和 C1，尤其关注 16px 图形辨识度和旧图标缓存。现用生产应用、已固定快捷方式与用户库的更新应待验收后再安排，不改 Chromium 安全配置。
