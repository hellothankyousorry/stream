# ADR-0030 — 关系图使用 d3-force 及原生 SVG

状态：采用（WP13-C），2026-12-21。

## 背景

已有 Space.view、Relation 和 Markdown 内链已满足存储及同步契约。现有一阶邻接卡片不呈现网络结构，也无法缩放。WP6B2 已运行 D3-force 小原型。

## 决策

在 Web Library 中固定 d3-force 3.0.1（ISC）、@types/d3-force 3.0.10（MIT，开发期）。使用库的 link、charge、collision、center、position forces 计算有界布局；SVG 负责可访问渲染、边方向及 viewBox。无需第二套画布、额外服务或持久化图模型。备选 React Flow 具有交互组件，需要另接布局算法，适合后续可编辑流程图，本轮较重。

当前显示上限 100 节点、350 有向边，按筛选后的空间顺序或当前焦点邻接顺序截取。显示截断计数。按稳定 Node ID 去重，Membership 不产生关系边；同向正文与显式关系可显示在同一边，反向边保留方向。布局只在客户端计算，未改变同步数据。

## 依赖与验证

官方 npm 生成包记录；保留既有锁中的可选平台记录与 Tiptap peer 标识。生产 npm audit 0 项漏洞。真实规模的布局回归覆盖 120 候选节点与数百条边，检查截断、确定性及坐标有限；运行证据见 [WP13-C](../WP13_C_LIBRARY_VISUAL.md)。升级时复测投影语义、布局、键盘和 Chromium。退出只需替换模块内 graph-model 布局计算，无数据库迁移。
