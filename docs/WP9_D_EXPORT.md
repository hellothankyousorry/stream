# WP9-D — 整库可读导出

设置 → 数据与同步 → 整库可读导出。生成 `stream-export-<UTC 时间>.zip`，ZIP 明文、由现有平台保存接口保存。无需联网。

## 格式 stream-library/1

```text
Stream-export/
  README.md
  notes/          # 标题 + Markdown 原文
  canvases/       # 原始 Canvas.document JSON，可供后续编辑或转换
  attachments/    # 本机通过长度和 SHA-256 校验的原始字节
  metadata.json
```

JSON 包含原 ID、相对归档路径、笔记内部链接、节点 origin/originRef、空间与嵌套、Membership（保留多空间及并发产生的独立记录）、Relation、来源、缓存文章与文章状态、模板与自定义字段，以及采集标题/笔记。正文内原始 stream:// 引用保留，使用 ID 对照 metadata 查找对应文件。附件不可用时路径为 null，并标注 missing、unreadable 或 invalid；README 同样列出。不导出墓碑行及已删除节点的正文和画布。

导出快照通过现有平台 scratch 完成，独立模块不改变持久层或同步端口。文件名为固定目录、顺序编号与清理后的用户标题，原始标题和文件名留在 metadata。系统密钥、账户凭据、数据库文件、op 日志、connector config / credentialsRef、settings 与 capture.raw 均未纳入资料字段清单。用户自己写进正文、附件或来源 URL 的内容按资料原样导出，请妥善保管。ZIP 用于阅读与迁移资料，完整恢复使用原有备份。

## 复跑

```powershell
npx vitest run apps/web/src/lib/library-export.test.ts --maxWorkers=1
npx playwright test tests/browser/library-export.spec.ts
```

单测使用真实 SQLite WASM、合成 205 篇 Markdown、同名与安全路径、多空间、Relation、来源、可编辑画布、存在和缺失的附件及明确的系统数据排除断言。浏览器测试使用独立 Chromium profile、设置入口和真实下载，打开实际 ZIP。完整质量门禁由 WP9-I 统一执行。原生 Windows 安装版 Save As 和超大库下的内存峰值尚未验收。

## 本轮实测

- 真实 SQLite WASM 专测通过（1/1）。205 篇笔记及两种重名危险路径，白板、来源、归属、关系和附件检查均通过。
- 独立 5187 端口 Chromium UI 专测通过（1/1），设置面板实际生成下载 ZIP，解包后读取 metadata、README 与各笔记文件。
- 测试数据均为合成数据或独立首次运行示例；没有访问用户资料库。
