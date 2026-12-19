# WP8-H · 性能基准（2026-12-19）

## 1. 口径与复跑

沿用仓库已有 Playwright、Vite、Node `perf_hooks`、SQLite 驱动和真实 HTTP 测试辅助设施（`tests/support`），无需添加依赖。Vitest 性能上限断言用于回归；本次原始测量另行执行，避免在并行测试的时间阈值上增加不稳定的 CI 门禁。

```powershell
# 从仓库根执行；构建输出独立于 apps/web/dist。
node node_modules/vite/bin/vite.js build apps/web --outDir ../../build/wp8-h-dist --emptyOutDir
node scripts/bench/browser.mjs
node --import tsx scripts/bench/storage.mjs
node --import tsx scripts/bench/sync.mjs
```

后三项脚本由 `import.meta.url` 定位根目录，每次产生 `build/wp8-h/<UTC 时间>-<场景>/result.json`，保留机器、运行时、HEAD、源码 SHA-256、固定种子 81219、原始毫秒值以及 nearest-rank p50/p95。高频存储和同步用 3 次预热、20 次采样；快照用 2 次预热、8 次采样。浏览器是独立临时 profile，5 次新 context、5 次同 context reload；首个可编辑定义为真实 Notes 路由出现可编辑 ProseMirror。gzip 数值为逐个请求的本地文件压缩估算，需区分远端健康检查和实际 HTTP 传输字节。同步使用真 passkey 验签、真 SQLite、真 HTTP 与加密客户端，认证器为已有软件实现。临时设备目录在退出时由既有设施清理。

本机 Windows，Intel Core i5-1035G1，约 8.16 GB RAM，Node v24.21.0、Vite 7.3.8。测量期间 F/E 和其它工程检查同时运行，不能视为独占机器基线。来源 HEAD `5f2641fc8d6d51aea6fa0e86067f6b69e130db19`，首轮源码散列 `d6ba8f13abf46d6ee205fd9bab72b8c473f5d03a51d3c363ea55941dc10a5322`。普通 Windows 会话用于 tsx / Chromium，因为受限会话复现 `uv_os_get_passwd ENOMEM`（同 WP8-F）。后续比较须先统一硬件、构建、数据、缓存、机器负荷与测量口径，再至少跑两轮。

## 2. H1 构建与启动

独立生产构建成功，Vite 内部报告 2m 55s（单次）。入口 `index-D3wO6z5I.js` 1,298.96 kB / gzip 435.76 kB，`BlockEditor-CptjG-X2.js` 166.30 / 52.73 kB，与 A/E 记录的入口哈希相同。独立目录 `build/wp8-h-dist`。首次浏览器实际进入编辑器后，脚本错误地尝试从 dist 打开健康检查 `/v1/health`，因此该次没有有效的启动样本。修正分类后重试。

## 3. H2/H3 存储、检索与保存

每种驱动通过 `createNote` 创建 1000 篇短中文笔记（含少量英文，标题、长度和选择性固定）；1 万及 10 万规模仅追加合成物化表行，再调用真实 `rebuildSearchIndex()`，因此这两组并不代表同规模完整历史 op 日志。检索走真实 `searchNotes`，30 条高频词、1 条唯一标题、0 条未命中。保存走 updateNote；快照单测 `store.export()`，Node 使用 `VACUUM INTO`，WASM 使用内存导出。浏览器实际 IndexedDB 提交另测。

首轮 Node 原生 SQLite 文件结果（ms）：

| 篇数 | 高频查询 p50/p95 | 唯一标题 p50 | 无匹配 p50 | 更新 p50 | 导出 p50 | 快照 B |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 33.59 / 49.95 | 1.11 | 0.85 | 18.07 | 2777.60 | 6,742,016 |
| 10,000 | 64.22 / 105.04 | 15.25 | 12.37 | 18.08 | 1694.69 | 10,313,728 |
| 100,000 | 265.91 / 1041.80 | 330.76 | 339.17 | 17.97 | 6377.32 | 46,989,312 |

原始数据 `build/wp8-h/2026-12-19T00-57-27-637Z-storage/result.json`（分规模检查点保存）。1000 篇实际创建总耗时 31.63 s。千篇查询历史目标 50 ms，当前这一轮原生驱动高频查询 p95 49.95 ms；不能直接拿 10 万篇历史 37.6 ms 与本轮不同驱动及负荷数值判退化。同一数据规模选择性对耗时影响很大。未发现可直接复用的生产搜索结果绘制入口（`searchNotes` 端口存在；当前命令层仍等待 palette UI）；本次查询值不包含结果绘制。

万字编辑、公式及 IndexedDB 持久化由浏览器脚本单列。输入反馈为 beforeinput 到两次 rAF 的保守代理，目标 16 ms 对比需另统一帧口径；保存时间从 beforeinput 到 snapshots 写事务完成，含设计上的 600 ms 防抖。

## 4. H3 真实同步

两个不同临时持久化客户端与真实 Hono/SQLite 中继，本机网络，软件认证器。在线改名由发送端写入开始，分别计 SSE 到达及接收端手动 syncNow 后仓库可读，不含 UI 防抖/绘制，因此 500 ms 的历史在线 UI 目标不能直接判定。

- 20 次在线改名：通知 p50/p95 63.09/359.91 ms，另一端仓库可读 160.80/862.18 ms。
- 分批关停中继、写入期间请求确认失败、用同一个中继数据库重启，再同步。10 篇 / 160 op：push 272.67 ms，仓库可读 961.78 ms。100 篇 / 1600 op：push 1008.18 ms，仓库可读 2662.17 ms。
- 1000 篇测量首次因 `listNotes()` 有 200 条产品上限导致断言失败（不能由该断言推断数据丢失）；复测脚本改为读取接收端 SQLite 实际计数以及验证最后一条检索命中。

原始数据 `build/wp8-h/2026-12-19T01-02-09-511Z-sync/result.json`。该轮 1000 篇无有效结果。

## 5. H4 与后续建议

脚本提供 50 次 Notes/Library 往返、每 10 次 CDP 内存/DOM/监听器计数、15 s 空闲及主动 GC 对照；同步脚本提供 20 次通知连接启停与中继订阅数断言。尚待完成的场景不得以脚本存在代替实际证据。

- `searchNotes` 的 SQL 对 body/title 使用 `instr`，每次扫描，候选上限 500，随后 JS 排序；原生驱动未命中从 0.85 ms（千篇）到 339.17 ms（十万篇），无命中仍有规模成本。若独占复测在目标库规模仍超过预算，优先度量查询计划、短文本/长文本及选择性，再原型比较现成全文检索引擎并考虑中文分词。当前不改引擎。
- 原生快照耗时高且随运行负荷明显波动；Web 路径还需要测 WASM 导出加 IndexedDB 事务，只有该路径在实际库规模稳定超过保存预算才评估 OPFS 或增量存盘。不能把原生 `VACUUM INTO` 的结果当成 Web 保存时间。
- 在线仓库可读的 p95 超过 500 ms，仍有并行运行和手动 syncNow 口径差异。下一轮单独拆写入、加密批次与推拉/应用，再采实际 UI 可见时刻，确认瓶颈后才调整同步策略。

本工作包只新增基准脚本及本文档，不改变生产行为；未把当前观测设成 CI 硬阈值。
