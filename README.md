# Stream

Stream 是一个本地优先（local-first）的个人数字环境：笔记、阅读、知识空间与可选的 AI 层，运行在你自己的设备上。

当前仓库处于 **Foundation 阶段**：领域模型、同步引擎、持久层、订阅解析与一个可运行的最小应用已经落地，并配有自动化质量门禁。产品功能仍在早期，但架构与数据模型已经是可演进的基础，而不是演示原型。

```
npm install
npm run dev      # http://localhost:5173
npm run verify   # format + lint + typecheck + test + build
```

要求 Node >= 22（使用了内置 `node:sqlite` 作为桌面/服务端驱动）。

## 这个仓库里有什么

| 路径                  | 内容                                                                 |
| --------------------- | -------------------------------------------------------------------- |
| `packages/core`       | 领域模型：实体 schema、ID、排序键、端口接口。零 I/O。                |
| `packages/sync`       | 同步内核：混合逻辑时钟、操作日志、字段级合并、快照、协议。           |
| `packages/db`         | SQLite 持久层：迁移、通用 op 应用、实体仓库；双驱动（WASM / 原生）。 |
| `packages/feeds`      | RSS / Atom / JSON Feed 解析与归一化。                                |
| `packages/connectors` | 连接器接口与内置类别注册表。                                         |
| `apps/web`            | React + Vite 最小应用：首页、笔记、世界、书房、AI、连接器。          |

## 关键设计

- **本地优先不是「加个云数据库」。** 每次写入都产生一条不可变的操作记录（op），携带混合逻辑时钟；同步是把 op 搬运到别的设备并按字段合并。参见 `docs/SYNC.md`。
- **Space 与 Node 是两类实体。** 空间可以嵌套，一条内容可以同时属于多个空间；归属（Membership）与关系（Relation）是两件事。参见 `docs/DATA_MODEL.md`。
- **AI 是可选层。** 关掉 AI，笔记、书房、世界照常工作。
- **复用优于自研。** 基础设施优先采用成熟开源项目，Stream 自己掌握领域模型与用户数据。参见 `docs/OPEN_SOURCE.md`。

## 文档

| 文档                   | 作用                              |
| ---------------------- | --------------------------------- |
| `docs/PRODUCT.md`      | 产品边界：做什么、不做什么        |
| `docs/ARCHITECTURE.md` | 分层、模块边界、端口与适配器      |
| `docs/DATA_MODEL.md`   | 实体、关系、不变量                |
| `docs/SYNC.md`         | 同步与冲突解决设计 + 原型验证结果 |
| `docs/OPEN_SOURCE.md`  | 开源生态调研与依赖策略            |
| `docs/DESIGN.md`       | 界面与交互原则                    |
| `docs/ROADMAP.md`      | 阶段计划与当前状态                |
| `docs/adr/`            | 架构决策记录                      |
| `AGENTS.md`            | 人与 AI agent 的工程约定          |

## 开发者命令

```bash
npm run dev            # 启动 Web 应用
npm run build          # 构建所有 workspace
npm run test           # 全部单元/集成测试
npm run test:watch     # 监听模式
npm run typecheck      # tsc --noEmit（严格模式）
npm run lint           # ESLint（type-aware）
npm run format         # Prettier 写入
npm run verify         # CI 等价的全套检查
```

## 现状

- 120 个测试通过（core / sync / db / feeds / connectors），覆盖多设备离线编辑、并发冲突、乱序到达、删除传播、序列化往返与迁移。
- Web 应用可在浏览器内离线运行，数据保存在 IndexedDB 中的 SQLite 快照。
- 尚未实现：真实同步端点、白板编辑器、附件二进制传输、桌面与移动外壳、AI 执行层。这些在 `docs/ROADMAP.md` 中列为后续工作包。
