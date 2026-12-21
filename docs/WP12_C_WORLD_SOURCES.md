# WP12-C — World 多类型公开来源

2026-12-21，基线 3690d89，回流 0.1.4。

## 官方方案与真实网络

复核 [Folo](https://github.com/RSSNext/Folo)、[RSSHub B站投稿源码](https://github.com/DIYgod/RSSHub/blob/master/lib/routes/bilibili/video.ts)、[YouTube 官方 Atom 频道通知](https://developers.google.com/youtube/data/guides/push_notifications)、[arXiv 分类 Feed](https://info.arxiv.org/help/rss.html)、[Talk Python 官方订阅](https://talkpython.fm/subscribe-options)、[RSS enclosure](https://www.rssboard.org/rss-specification#ltenclosuregtSubelementOfLtitemgt) 和 [JSON Feed attachments](https://www.jsonfeed.org/version/1.1/)。继续使用现有连接器、fast-xml-parser、SQLite、reqwest 与原生外链；没有新增依赖、外部服务、账号或 Cookie。

在普通 Windows 用户上下文，沿用已经启用的系统代理，以直接 curl HTTPS GET 获取公开响应；使用当前回流独立 reqwest 探针再验证成功来源（既有探针复用真实桌面 HTTP 代码，无个人资料库访问）。保存公开响应到 build/wp12c-probe/，经真实 addSourceByFetch、解析、分类和隔离 SQLite 验证。

| 来源                                         | HTTP/格式                                 | 真实解析与本地缓存                                  |
| -------------------------------------------- | ----------------------------------------- | --------------------------------------------------- |
| YouTube 3Blue1Brown UCYO_jab_esuFRV4b17AJtAw | 200，Atom，0.90 秒；原生探针 200，792 ms  | 15 条视频，首项摘要 400 字符                        |
| YouTube Veritasium UCHnyfMqiRRG1u-2MsSQLbXA  | 200，Atom，0.87 秒                        | 15 条视频                                           |
| NASA 示例频道                                | 200，Atom，2.57 秒                        | 0 条，不能作为有内容的例证                          |
| arXiv cs.AI 分类                             | 200，Atom，3.53 秒；原生探针 200，2363 ms | 399 项，按既有 200 项上限缓存，均归论文             |
| Talk Python RSS                              | 200，RSS，5.99 秒；原生探针 200，1763 ms  | 572 项，缓存 200，全部有公开音频 enclosure 且归播客 |
| Talk Python 官方 /rss                        | 302 后 200，RSS，4.55 秒                  | 与 /episodes/rss 同一公开 Feed                      |
| B站 UP 主 517327498 /video                   | 200，HTML，0.23 秒                        | 无可解析 Feed，alt link 0                           |
| RSSHub 公共 B站投稿 517327498                | 403，HTML，0.63 秒                        | 公共服务拒绝请求；未获得视频 Feed                   |

YouTube、arXiv、Talk Python 的原生探针均退出 0。B站沿用用户明确选择的 RSSHub 实例；官方公共路由连续两轮 403，未使用第三方代理、Cookie、风控绕过或登录尝试。用户需提供合法可用实例。

## 交付范围

- World 的「文章 / 视频 / 播客 / 论文」四个独立入口，分别筛选来源和文章，支持全部订阅、状态筛选、收藏、沉浸与留存。列表分类基于本地条目实际音视频 MIME 与公开来源 URL，不混淆 RSS/Atom 协议。
- 订阅类型选择支持网站/Feed、YouTube 频道 ID 或 /channel/ 地址、播客 RSS、arXiv 分类；复用连接器 URL 构造和原有抓取管线。YouTube handle 尚不支持直接转换；arXiv 使用官方分类 Atom（不另建服务器）。
- Feed 解析增加 RSS/Atom/JSON Feed 声明的 audio/video enclosure，YouTube Media RSS 群组描述与缩略图元数据。保留原文 URL，丢弃非法本机/内网等媒体地址。
- 新增两个可空本地 FeedItem 字段 mediaUrl、mediaType，迁移 5、映射、双驱动及快照测试。Source/Node、同步实体及 Article Reference 契约维持原样；旧数据媒体字段为 null，刷新后补齐真实数据。只写本地 FeedItem，不生成同步 op。
- 读者显示类型、观看视频/阅读论文/节目页面和显式音频外链。保持桌面 CSP、SSRF、TLS 及响应上限。播放器通过用户点击公开媒体外链在浏览器消费；完整 in-app 播放、下载、音视频文件保存未实施。自动刷新未扩张。
- 尚未有本地缓存的通用播客来源在刷新之前可能暂归文章；已知平台 URL 的类型可在无缓存时识别。缩略图仅保留元数据，没有打开桌面远程图片网络策略。

## 验证与冻结

来源真实请求、实际原生探针、隔离数据库验证均完成。定向 Vitest 六文件 104/104 通过，含双驱动 V4→V5 旧缓存迁移、媒体 URL 及快照导入、解析、连接器和抓取。Chromium 新多类型场景 1/1 通过，验证四类筛选、三种订阅入口、原文及音频链接、刷新后缓存保留；截图已查看播客布局，目录 build/wp12c-browser-results/world-subscribes-to-offici-7c902-r-entries-in-separate-views/。首次 TypeScript 在 E2E fixture 元组推导处报 TS2345，已改为 readonly 元组；Prettier 定向复核及 git diff --check 通过。新跨设备媒体缓存断言和全仓复验交协调会话统一完成，不另启动重型构建、发行或安装。本轮未暂存或提交。
