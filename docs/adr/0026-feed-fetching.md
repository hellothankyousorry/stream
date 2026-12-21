# ADR-0026：Feed 抓取架构（Web / Desktop 能力边界）

- 状态：已接受
- 日期：2026-12-05

## 背景

World 需要从第三方站点抓取 RSS / Atom / JSON Feed。这带来三个难点：

1. **CORS**：浏览器 Web 端直接 `fetch()` 抓取 RSS 源，绝大多数源站不返回 `Access-Control-Allow-Origin`，请求会被浏览器拦截。
2. **SSRF**：如果未来引入远程抓取服务，或现在就在桌面端提供抓取命令，必须防止被抓取地址指向私有网段、localhost、云元数据地址（`169.254.169.254` 等）。
3. **安全与资源边界**：恶意或异常源可能返回超大响应、无限重定向、非预期 MIME、畸形 XML，抓取逻辑必须设限，且不得把抓取的 HTML 当可信内容直接渲染。

## 决策

### FeedFetcher 抽象

在 `AppPlatform` 上新增一个 `feedFetcher` 端口，把"如何抓取一个 URL"从 UI 与领域逻辑里隔离出来：

```ts
interface FeedFetcher {
  /** 抓取一个 URL 的原始字节。失败时抛出带明确分类的错误。 */
  fetch(
    url: string,
  ): Promise<{ body: string; status: number; etag: string | null; lastModified: string | null }>;
  /** 抓取前先声明能力：Web 端受 CORS 限制，桌面端不受。 */
  readonly capabilities: { corsBypass: boolean; sizeLimit: number };
}
```

两个实现：

- **Desktop**：走 Rust 侧 `fetch_feed` 命令（reqwest），不受 CORS 限制，是完整可靠的能力。
- **Web**：走 `fetch()`，受 CORS 限制。无法抓取时**如实报错**，绝不回退到未授权、不可控的公共 CORS 代理，也绝不为绕过 CORS 把用户 Feed URL 发给未知第三方。

### Desktop 侧：Rust `fetch_feed` 命令

用 reqwest（0.13，MIT）在 Rust 侧完成抓取，把字节以 base64 传回前端（与现有 `db_load`/`attachment_read` 的 IPC 模式一致）。Rust 侧强制以下边界，**不信任前端传入的任意 URL**：

- **SSRF 防护**：解析 URL，拒绝 `localhost`、`127.0.0.0/8`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16`（含云元数据）、`[::1]`、`0.0.0.0` 等；只允许 `http`/`https` scheme。
- **响应大小上限**：默认 8 MiB，超出即截断并报错。
- **超时**：连接 + 总体超时（默认 20 s）。
- **重定向限制**：最多 5 跳，超出报错。
- **TLS**：使用系统证书，绝不关闭 TLS 验证。
- **返回 `etag`/`last-modified`** 供前端做 HTTP 条件请求缓存（304 处理）。

### Web 侧：能力边界诚实化

Web 端 `fetch()` 成功时正常解析；因 CORS 失败时，UI 明确提示"该源不允许浏览器直接访问，桌面版可抓取"，**不创建看似成功却无法更新的空订阅**。

### HTTP 缓存与刷新

- `Source` 存 `etag` / `lastModified`，下次抓取带上 `If-None-Match` / `If-Modified-Since`；304 时复用本地文章，不重复写库。
- 第一阶段只提供**手动刷新**和明确的刷新状态；不做常驻后台轮询。`fetchIntervalMinutes` 字段保留，未来自动刷新时作为频率上限与退避依据。

### HTML 安全

Feed 中的 HTML 是不可信输入。渲染前用 DOMPurify（3.x，MPL-2.0 / Apache-2.0）清理：剥离脚本、事件处理器、危险 URL scheme、`iframe`、`<object>` 等；外链在明确策略下新窗口打开。抓取的 HTML 只作为"阅读视图的内容"渲染，绝不作为应用 HTML 注入。

## 考虑的替代方案

- **方案 B：Web 端接入一个自建的 CORS 代理**。需要部署与维护服务、承担运营成本与隐私风险（用户 Feed URL 流经代理）。本工作包范围明确"不得依赖未经授权、不可控的公共 CORS 代理"，自建代理亦超出范围。**留作未来可选能力，本包不做**。
- **方案 C：Web 端用 `rss2json` 之类的公共 API**。把用户订阅数据交给未知第三方，违背隐私边界。**否决**。
- **方案 D：Desktop 端用 `tauri-plugin-http`**。功能可行，但引入额外插件配置面，且 SSRF 防护、大小限制、重定向限制仍需自己在调用侧实现；自写 `fetch_feed` 命令能把这些边界集中在一处、与现有 IPC 模式一致。**否决**（记为此决策的一部分）。

## 后果

- Desktop 端 World 功能完整可靠；Web 端有明确的能力边界，两者差异在文档与 UI 中如实呈现。
- 抓取边界（SSRF/大小/超时/重定向/TLS）在 Rust 侧单点强制，未来引入远程抓取服务时可直接复用同一套校验。
- 新增 Rust 依赖 `reqwest`（含 `rustls-tls` 或系统 TLS），需在 OPEN_SOURCE.md 记录许可证与替换策略。

## 迁移 / 验证

- `fetch_feed` 命令单元测试：正常 200、304、ETag、超时、重定向、无效 URL、SSRF 地址拒绝、TLS 错误、HTTP 错误、非预期 MIME、大小限制。
- 前端 `feedFetcher` 双实现 + 能力提示 E2E。

## WP12-B 补充

桌面抓取复用 reqwest 的 system-proxy 和压缩 feature，遵循当前 Windows 系统/环境代理；HTTP 错误与 Feed 格式错误分别报告。响应字节流执行真实 8 MiB 限制，经 IPC 保留原始字节和 Content-Type，再由平台 TextDecoder 解码 HTML/XML。重定向目标重复验证 URL。Feed discovery 使用 parse5 标准 alternate link，规范地址写入现有 canonicalUrl；不继承用户账户 Cookie，不默认接入公共代理。B站可显式输入用户选用 RSSHub 服务，遇到403或超时维持真实失败状态。见 [WP12-B](../WP12_B_WORLD_RELIABILITY.md)。
