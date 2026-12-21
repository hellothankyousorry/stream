# WP12-B — World 订阅可靠性、留存与沉浸阅读

## 1. 故障定位（2026-12-20）

普通 Windows 用户实际启用了 FlClash 回环 HTTP 系统代理，HTTP_PROXY/HTTPS_PROXY 环境变量未设置。桌面 Cargo 原配置关闭 reqwest 默认 feature，且实际 cargo tree 证实未启用 system-proxy。启用该 feature 后保持 TLS 校验与 Rust 网络边界；现有系统/环境代理由 reqwest 解析。

以下为普通 Windows 网络上下文中 curl Schannel 单次公开 GET 的观察（不使用账户、Cookie 或额外代理；代理对照使用用户已启用的代理）。未输出源页面中的会话数据。

| 地址                                                   | 直接访问                            | 现有系统代理                            | 响应含义                            |
| ------------------------------------------------------ | ----------------------------------- | --------------------------------------- | ----------------------------------- |
| BBC News RSS                                           | 18.01 秒，连接超时                  | HTTP 200，2.44 秒，text/xml             | 网络路径直接影响 Feed 可达性        |
| Folo GitHub releases.atom                              | 21.19 秒，连接失败                  | HTTP 200，0.70 秒，application/atom+xml | 同上                                |
| 阮一峰 Atom / 博客首页                                 | HTTP 403，0.80 / 0.33 秒，text/html | 未复测                                  | 实际 HTTP 拒绝，不能当成解析失败    |
| HNRSS                                                  | DNS 无法解析，9.80 秒               | 未复测                                  | 域名解析问题                        |
| 奇客 Solidot / index.rss                               | HTTP 200，4.04 秒                   | 无需代理测试                            | UTF-8 RSS，20 项                    |
| IT之家 / rss/                                          | HTTP 200，0.59 秒                   | 无需代理测试                            | UTF-8 RSS，60 项                    |
| B站罗翔说刑法空间 UID 517327498 /video                 | HTTP 200，0.40 秒，text/html        | HTTP 200，0.10 秒，text/html            | 投稿视频网页，无标准 alternate Feed |
| RSSHub 官方 B站投稿路由 /bilibili/user/video/517327498 | 21.28 秒，连接失败                  | HTTP 403，0.80 秒，text/html            | 公共实例访问拒绝，未获得 Feed       |

用实际公开响应经 @stream/feeds 和 addSourceByFetch + 隔离内存 SQLite 验证：Solidot 20/20、IT之家 60/60 条成功写入，中文标题正确；B站页面被识别为非 Feed，标准 alternate 链接为 0。无真实用户数据库访问。上述实测记录与公共响应在忽略目录 build/wp12b-probe/。

## 2. 对标与选型

- [Folo 官方](https://github.com/RSSNext/Folo) 聚合原生 Feed 和 RSSHub，并按内容类型提供视图、快捷键等。其服务架构可统一服务器抓取；Stream 保持本地抓取，在用户明确输入 RSSHub 服务器时才发出对应请求。
- [RSSHub B 站官方源码](https://github.com/DIYgod/RSSHub/blob/master/lib/routes/bilibili/video.ts) 声明 UP 主投稿路由及其 Radar 频道匹配，当前实现依赖浏览器与上游站点条件。AGPL-3.0，持续维护，是独立服务；本轮仅使用标准 Feed URL，不引入代码或部署。官方实例返回 403 是实测边界。用户可以提供自己控制且合法可访问的服务地址和 UID/公开空间链接；仍遵循现有公网站点安全规则，本机/内网源暂未放开。
- [WHATWG feed discovery](https://html.spec.whatwg.org/multipage/links.html#link-type-alternate) 与 [parse5](https://github.com/inikulin/parse5) 采用标准 HTML alternate 链接，允许相对路径和 HTML 实体，限制最多三个候选。parse5 8.1.1 已作为 jsdom 的依赖存在，MIT，活跃的 HTML 标准实现，无新增服务、数据库或权限。原型实测大小写混合、无引号属性及 script 节点解析；正式单测覆盖实体解码、base、去重、非法协议、脚本不执行。直接依赖仅在 feeds，退出时替换 discover.ts；锁文件已有同版本，offline npm 元数据缓存缺失，因此复用了现有锁定完整性记录并调整生产依赖标记，未改版本。
- [reqwest 0.13.1 官方源码](https://docs.rs/crate/reqwest/0.13.1/source/src/lib.rs) 和 [feature 列表](https://docs.rs/crate/reqwest/latest/features) 支持系统代理和环境代理、TLS、流式响应、重定向策略和压缩，MIT/Apache-2.0。复用已有客户端，新增 system-proxy、gzip、brotli、deflate 功能；锁文件新增官方依赖链，Cargo tree 已核实。未引入其他 HTTP 客户端。

## 3. 实际实现

- Feed 或网页均可提交，先验证成功 HTTP 状态，再解析或发现公开 alternate Feed。规范 Feed 地址用于后续刷新，直接地址与发现地址重复订阅时复用同一来源。HTTP 401/403/412/429/404/5xx 单独显示。TLS、DNS、代理、超时分类保留。
- 桌面 IPC 将原始字节保留为 Base64，前端通过 TextDecoder 解码 UTF-8/声明编码，修复 atob 字节字符串导致中文乱码。桌面和 Web 对流式响应按字节上限读取；Web 将超时覆盖正文读取。桌面重新检查重定向目标并保留 TLS、5 次重定向、8 MiB、20 秒总超时。原有禁止本机/内网、非法协议、URL 凭据的规则保留或加强；尚未实现对所有域名 DNS 重绑定和代理远端解析的强校验。浏览器仍有 CORS 差异。
- B 站投稿独立入口要求显式输入 RSSHub 服务地址，不发送账户、Cookie 或猜测公共代理。接口映射与失败响应已测试。
- 「留存」子模块按书房 Space 组织 Article Reference，支持新建自定义文件夹、文件夹内留存和移出、加载已有引用。文章收藏仍是独立用户状态。文件夹就是可同步的 Space，入库使用现有 saveArticleToLibrary，重复入库复用引用和 Membership。正文仍是设备本地缓存；另一设备、退订或清缓存后可能只有引用摘要。完整离线文章快照及已删除源的原文链接增强需要明确后续数据契约。
- 阅读区沉浸模式暂时收起订阅/时间轴，Escape 退出，切换文章保留本次打开 World 的阅读滚动位置；窄屏沿用三面切换。中英文界面控件根据当前语言切换，源内容、文件夹名称、历史错误不翻译。

## 4. 验证与交接

- npm run typecheck 通过。
- 定向 Vitest 6 文件、37 项通过（Feed discovery、RSSHub 映射、抓取/状态/缓存、字节编码、流量上限与 IPC）。
- 定向 Chromium 4/4 通过，包含网页发现、RSSHub 明确路由的 HTTP 503、独立留存文件夹、收藏独立、沉浸模式、英文界面及原 World/Library 往返。截图位于 build/wp12b-browser-results/ 各用例目录，已检查 world-retained.png，文件夹列表、独立收藏与阅读区布局正常。
- 桌面实际 reqwest 诊断入口 examples/feed_probe.rs 复用 fetch_feed 的内部网络路径，无数据目录访问，首次 debug 诊断构建发现 PATH 缺少 MinGW dlltool；按既有桌面构建约定临时加入本机工具目录后，release 构建及诊断命令均退出 0。实际 reqwest 桌面 HTTP 路径（正常 Windows 用户，现有系统代理）返回 BBC 200、IT之家 200、RSSHub B站 403。全仓 verify 由协调会话统一验收。
- 未承诺 B 站官方 RSSHub 公共实例可用性。实际实验中代理改善 BBC 和 GitHub，但 B 站公共路由 403。后续若用户提供可用的 RSSHub 服务，可按明确入口直接验收真实 Feed。

### 原生桌面诊断结果

2026-12-20，实际 reqwest 0.13.1、已启用 system-proxy，以普通用户运行 release 探针（未启动 Tauri 窗口或访问个人数据库），无需额外指定 HTTP 代理。编译 5 分 24 秒，退出码 0。

| 公开目标                  | HTTP 状态 | Content-Type             | 耗时    |
| ------------------------- | --------- | ------------------------ | ------- |
| BBC News RSS              | 200       | text/xml; charset=utf-8  | 1554 ms |
| IT之家 RSS                | 200       | text/xml; charset=utf-8  | 123 ms  |
| RSSHub B站投稿 /517327498 | 403       | text/html; charset=UTF-8 | 326 ms  |

这证明桌面 HTTP 实现可以利用当前 Windows 系统代理。B站公共实例拒绝访问，仍需合法可用的用户选择实例。Release 探针复用与 fetch_feed IPC 等同的 HTTP 实现；真实 WebView2 重新安装与用户界面取源验收由协调会话执行。原生链接出现项目既有的非默认 manifest 合并警告及未使用函数警告。
