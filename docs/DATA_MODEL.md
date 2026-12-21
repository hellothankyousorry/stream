# DATA_MODEL.md — 领域模型

模型是产品哲学的编码结果。这里列出实体、关系与不变量；实现见 `packages/core/src/entities/`。

## 1. 共同约定

每个可同步实体都带同一组元数据（`entityMetaSchema`）：

| 字段        | 类型              | 说明                                   |
| ----------- | ----------------- | -------------------------------------- |
| `id`        | UUID v7（字符串） | 客户端生成，时间有序，不需要服务端分配 |
| `createdAt` | epoch ms          | UTC 毫秒，不是本地日期                 |
| `updatedAt` | epoch ms          | 每次字段写入更新                       |
| `deletedAt` | ms \| null        | **墓碑**，不是物理删除                 |

ID 由客户端生成（UUID v7），这样离线也能创建、合并时不需要重映射。时间统一 UTC 毫秒，避免时区与夏令时问题。

**删除是 tombstone。** 一行数据必须在本地保留足够久，才能把「它被删除了」传播给其它设备；物理删除会在一台设备离线时把删除丢掉，然后被旧数据「复活」。恢复只需把 `deletedAt` 置空并留下新 op。

## 2. 实体

### Library

#### Space

空间 = 容器 + 工作区 + 视图配置。

| 字段                                   | 说明                                                                                                                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `name`, `description`, `icon`, `color` | 呈现                                                                                                                                 |
| `parentId`                             | 父空间，`null` 为根；可嵌套                                                                                                          |
| `orderKey`                             | 分数排序键（可在任意两项之间插入，不必重排）                                                                                         |
| `templateId`                           | 默认模板                                                                                                                             |
| `container`                            | 容器能力：`acceptsSpaces`、`acceptsNodes`、`defaultNodeType`、`inheritTemplate`                                                      |
| `workspace`                            | 工作区状态：`defaultTemplateId`、`aiAssist`、`pinnedNodeIds`                                                                         |
| `view`                                 | 视图配置：`mode`（list/board/gallery/graph/canvas/timeline）、`sorts`、`filters`、`groupBy`、`visibleFields`、`cardField`、`density` |

视图属于 Space 而不是 Node：同一批内容在两个空间里可以一个用列表、一个用看板，数据只有一份。

#### Node

一条内容。`Node` 不持有正文——正文在 `Note`、`Canvas`、`Attachment` 等「载荷」实体里，按 `nodeId` 关联。

| 字段                                | 说明                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------ |
| `type`                              | `note` / `article` / `canvas` / `attachment` / `resource` / `collection` |
| `title`, `summary`, `icon`, `color` | 呈现                                                                     |
| `origin`                            | `library` / `notes` / `world` / `capture` / `import`：它从哪个入口来     |
| `originRef`                         | 来源引用（如 World 条目的 `sourceId:externalId` 或原始 URL）             |
| `archivedAt`                        | 归档时间，非删除                                                         |

`type` 与载荷分离，意味着新增一种内容形态（比如白板）不需要改 `nodes` 表结构，只需要新的载荷实体与渲染器。

**`article` 是「引用」不是「副本」（ADR-0027）**：从 World 把文章存进 Library 时，`type = article`、
`origin = world`、`originRef = sourceId:externalId`，**没有正文载荷**。正文仍在 `feed_items` 的本地缓存里，
每台设备各自抓取，不因加入 Library 而进入同步；删除缓存不破坏这条引用。

#### Membership（归属）

| 字段                | 说明             |
| ------------------- | ---------------- |
| `nodeId`, `spaceId` | 归属的一端       |
| `orderKey`          | 在该空间内的位置 |
| `pinned`, `addedAt` | 置顶与加入时间   |

一条内容可以有 N 条 Membership。**归属不是复制**：删掉一个 Membership 只是「从这个空间移出」，Node 与它的正文仍在。这是 Library 不退化成文件夹树的关键。

#### Relation（关系）

| 字段                     | 说明                                                                              |
| ------------------------ | --------------------------------------------------------------------------------- |
| `fromNodeId`, `toNodeId` | 有向边                                                                            |
| `kind`                   | `references` / `derived-from` / `related` / `contradicts` / `supersedes` / 自定义 |
| `label`, `weight`        | 展示与强度                                                                        |

Membership 回答「在哪个空间里」，Relation 回答「和谁有关系」。把两者合并会导致「移动一个节点」和「改一条引用」变成同一个操作，无法分别同步与撤销。

#### Note（载荷）

`nodeId`、`text`（Markdown 原文）、`wordCount`、`updatedAt`。正文以 Markdown 存储：可读、可 diff、可迁移，不锁定在任何编辑器格式里。

**内部链接不单独建表**。正文里的 `[Title](stream://note/<id>)` 就是链接的唯一事实来源，反向链接由扫描正文得出（`packages/core/src/note-links.ts`）。不写 `relations` 行意味着：链接随正文这一个字段同步（ADR-0003），重命名笔记不会悬空引用，undo/paste/跨设备合并都不会产生第二份"链接副本"与正文打架。链接按 node id 寻址而非按标题，所以改名不会悄悄重定向所有引用。

#### Canvas（载荷，白板）

`nodeId`、`document`（JSON，编辑器原始数据）、`revision`。**保存原始可编辑数据**，导出图片只是附加产物。`revision` 是本地计数，用于发现陈旧标签页，不是同步版本。

**一个节点一块白板**：`id = deterministicId('canvas:' + nodeId)`（`canvasIdFor`）。两台设备各自
为同一条笔记建白板时，第二次创建会合并成同一条，而不是变成两块。

**`document` 的信封**（`apps/web/src/canvas/document.ts`）：

```json
{
  "format": "excalidraw",
  "version": 2,
  "elements": [/* Excalidraw 元素，原样保存 */],
  "appState": { "viewBackgroundColor": "...", "scrollX": 0, "scrollY": 0, "zoom": 1 },
  "files": {/* 白板内的图片，dataURL；受文档大小上限约束 */},
  "preview": "<svg …>"
}
```

- `elements` / `files` 是用户内容；`appState` 只保留能让白板「重开时长得一样」的键。
- `preview` 是**派生数据**：保存时由 `exportToSvg` 生成，用于笔记里的预览卡片，上限 60 KB，
  可以丢弃。缺失时笔记显示「打开白板」占位，不报错。
- 整个文档超过 1.2 MB 时丢弃 `files` 并给出提示：宁可有可见的限制，也不写一个同步层搬不动的字段。
- 笔记侧只存标准 Markdown 图片引用 `![白板](stream://canvas/<nodeId>)`，不复制画布数据。

#### Attachment / Template / FieldDefinition / FieldValue

- `Attachment`：元数据同步，字节不同步。字节按 `sha256` 内容寻址（`blobKey`），单独传输，重复文件只存一份。
- `Template`：`appliesTo`、`nodeType`、`definition`、`revision`。
- `FieldDefinition`：属于某个 Space 的字段定义（`key`、`label`、`dataType`、`options`、`required`）。
- `FieldValue`：`nodeId` + `fieldId` + `value`。结构化数据不塞进正文。

### World

- **Source**：一条订阅。`kind` ∈ `rss|atom|jsonfeed|connector`，`url`、`title`、`siteUrl`、`connectorId`、`enabled`、`fetchIntervalMinutes`、`lastFetchedAt`、`lastSuccessfulFetchAt`、`lastError`。抓取元数据（`etag` / `lastModified`）用于 HTTP 条件请求，`format` 记录实际检测到的方言，`canonicalUrl` 记录重定向/自动发现后的规范地址（用于去重）。
- **FeedItem**（**本地缓存，不进入同步**）：`sourceId` + `externalId` 唯一。带 `link`、`author`、`summary`、`contentHtml`、`contentType`、`imageUrl`、`publishedAt`、`sourceUpdatedAt`、`firstSeenAt`、`fetchedAt`，以及**冗余的 `sourceTitle` / `sourceUrl`**——即使源被删除，条目仍能说明自己从哪来。每台设备各自抓取并缓存正文，正文不进 op log。
- **ArticleState**（**进入同步**）：用户对单篇文章的个人状态 `read` / `saved`（及 `readAt` / `savedAt` / `savedNodeId`）。与 `FeedItem` 分离（ADR-0025），id 由 `deterministicId(sourceId:externalId)` 派生，使两台各自读同一篇文章的设备收敛到同一实体，而不是分叉。`savedNodeId` 记录 World → Library 的 Article Reference 节点 id；`saved` 与「是否属于某空间（Membership）」是两种独立关系（ADR-0027）。
- **Connector**：`type`、`name`、`config`（非敏感）、`credentialsRef`（指向钥匙串的引用，**不存凭据本身**）、`enabled`、`lastRunAt`、`lastError`、`scopes`。
- **Capture**：通用捕获。`url`、`title`、`note`、`raw`、`status`（inbox/triaged/archived）、`capturedAt`。

### System

- **Settings**（单例，固定 ID）：`aiEnabled`、`aiMode`（local/hybrid/cloud）、`aiPolicy`（允许哪些 AI 动作）、`theme`、`locale`、`syncEndpoint`、`telemetry`。

`aiPolicy` 现在只有存储与开关，没有执行代码；它是为「逐次授权」预留的策略字段，不是已经生效的权限系统。

## 3. 关系图

```
Space ──parentId──▶ Space            （嵌套）
  ▲
  │ spaceId
Membership ──nodeId──▶ Node ──nodeId──▶ Note / Canvas / Attachment
                        │
                        ├──▶ FieldValue ──fieldId──▶ FieldDefinition ──spaceId──▶ Space
                        └──▶ Relation ──▶ Node
Node ──templateId──▶ Template
Source ──▶ FeedItem ──▶ ArticleState ──savedNodeId──▶ Node
Connector ──▶ Source
```

## 4. 不变量

1. **Membership 唯一**：`(nodeId, spaceId)` 至多一条有效归属。重复加入是幂等的，不会产生第二条。
2. **删除可传播**：任何实体删除都是 `deletedAt` 写入 + op，不允许 `DELETE FROM`。
3. **删除空间级联的是归属，不是内容**：删除 Space 会 tombstone 该空间及其子空间、以及它们的 Membership，但**不删除 Node 与正文**——内容可能还属于别的空间。
4. **正文与节点同生共死**：删除 Node 会一并删除它的 Note/Canvas/Attachment 元数据。
5. **外部来源可追溯**：`FeedItem.sourceUrl` 与 `Node.originRef` 一旦写入不再被覆盖。
6. **凭据不进数据库**：`Connector` 只存 `credentialsRef`。
7. **内容本地、状态同步**：`FeedItem` 是本地缓存（`localUpsert` 直写表，不产 op）；`ArticleState` 是同步实体（走 op log，HLC 字段级收敛）。两者以 `(sourceId, externalId)` 关联。
8. **Article Reference 不带正文**：`type = article` 的 Node 只存稳定引用（`originRef`），正文仍在 World 本地缓存；清缓存不破坏引用（ADR-0027）。
9. **Space 移动防循环**：`moveSpace` 在应用层拒绝「移到自己或后代之下」，非法移动抛错，不依赖 UI 阻止（ADR-0027）。

## 5. 排序：分数索引

`orderKey` 是 base-62 分数键（`packages/core/src/order-key.ts`）：在任意两个键之间总能再插入一个，插入不需要改写兄弟节点的键。`null` 表示起点/终点。极端密集时抛出 `OrderKeyError`，由上层触发重排——这是有意的显式失败，而不是静默产生错误顺序。

## 6. SQLite 映射

表由 `packages/db/src/schema.ts` 的 `TableSpec` 声明式描述：字段 → 列、列类型、是否 JSON 编码。`mapping.ts` 负责编解码，`apply.ts` 负责把 op 应用成行的部分更新。

约定：

- 布尔存 `0/1`，JSON 存文本，时间存整数毫秒。
- 列不设 `NOT NULL`：本地优先意味着「领先后到达」的行可能是残缺的；完整性由读取时的 zod 校验保证，不满足 schema 的行不会被返回给 UI。
- `ops` 表是只追加的日志，`ops.id` 是主键，重复投递幂等。
- 正文历史从单篇笔记的 `note/text` 操作读取，包含 LWW 未胜出的写入；恢复历史正文产生新的普通写入（正文、字数、更新时间）。无需新增实体或表。
- `peers` 记录已知设备与游标（当前仅用于诊断）。

实体表与 op 表在同一个事务内更新，见 `ARCHITECTURE.md` 第 3 节。

## 7. 同步相关状态：哪些进数据库，哪些不进

同步基础设施引入了新的持久化状态，**它们全部不是领域实体**，不进 `packages/core` 的实体 schema，也不产生 op：

| 状态                                         | 存放位置                                                                                         | 为什么不在数据库里                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| 设备密钥对（`DeviceIdentity`）               | `SecretVault`：Web = `EncryptedVault`（IndexedDB 密文），Desktop = `KeychainVault`（系统钥匙串） | 私钥一旦进库就会随 SQLite 快照一起被同步或备份，等同于泄露                |
| 空间密钥环（`SpaceKeyRing`）                 | 同上                                                                                             | 同上；环里是明文密钥，必须在数据库之外                                    |
| 恢复密钥对（`RECOVERY_RECIPIENT`）           | 同上                                                                                             | 同上                                                                      |
| 账号 ID、端点、设备/会话 token、密钥环序列化 | `PersistedState`（同一 vault，单条 JSON）                                                        | 它们是「本机的登录状态」，换机不该继承                                    |
| 同步游标（每设备已拉取到哪个 seq）           | `peers` 表                                                                                       | 这是可重算的派生数据；丢了大不了重拉一遍，放进库更省事                    |
| 待上传 op                                    | `ops` 表本身（按 `seq`/`deviceId` 过滤）                                                         | 不为上传另建队列：outbox 与 op log 同源才能保证「写入即持久」             |
| 附件密文缓存                                 | 平台文件系统 + 地址索引（`BlobClient`）                                                          | 与 `Attachment` 元数据分离：元数据同步，字节按需下载                      |
| 搜索索引（`note_search`）                    | `note_search` 表（迁移 4）                                                                       | 纯派生数据：可由 `notes` + `nodes` 随时重建，进同步只会放大数据量与泄露面 |

**`note_search` 为什么是一张表而不是实体**（WP6-C2c）：它不在 `TABLE_SPECS` 里，所以不产生 op、不进 op log、不进加密批次、不参与 LWW。每台设备用自己已有的笔记重建它。这样做的代价是「索引可能落后于正文」——所以写入路径上由 `persistOp` 收集脏 id、事务提交后立即重算（`flushSearchIndex`），首次打开时若索引为空则从现有笔记回填（`backfillSearchIndexIfEmpty`），另有 `rebuildSearchIndex()` 兜底。三处都在 `packages/db/src/store.ts`。

它存的是**归一化后的文本**（`toLowerCase`），不是原文：搜索用 `instr()` 扫描，没有 FTS5 可用（sql.js 只编译了 FTS3/FTS4）。中文不需要分词也能命中任意长度子串，代价是 O(n) 扫描——实测 10 万条 / 41.7 MB 全表扫描 37 ms，对个人笔记规模足够。

**备份覆盖的范围**（WP6-A2，2026-12-13 起）：备份是**一个 SQLite 文件**——数据库本体加上两张只存在于备份里的表，`backup_meta`（格式/时间/版本/行数）与 `backup_blobs`（附件字节）。所以它覆盖上表全部内容，**包括「附件密文缓存」的字节**；密钥与 token 在 vault 里，不在备份内（ADR-0015），这是结构保证而非过滤。备份是**明文**，保护它的是存放位置。格式、校验与回滚见 `docs/WP6_A2_BACKUP_DESIGN.md`。

服务端（中继）的表结构与本地库**完全无关**：`accounts` / `credentials` / `devices` / `sessions` / `join_requests` / `key_grants` / `batches` / `blobs`，只存名册与密文。它们不是领域模型的一部分，见 `docs/SYNC_SERVICE.md`；跨端传输的形状定义在 `packages/core/src/wire.ts`，不属于实体 schema。

**一条不变量**：`packages/core` 只描述「用户的数据是什么」，不描述「这台设备怎么登录、密钥放在哪」。后者属于 `packages/identity` 与 `packages/sync`。这条边界一旦打破，领域层就会被迫理解会话、token 与密钥生命周期。

### 7.1 数据落在哪：Web 与 Desktop 是两个独立库

|            | Web                           | Desktop                                               |
| ---------- | ----------------------------- | ----------------------------------------------------- |
| 数据库文件 | IndexedDB 里的一条快照记录    | `%APPDATA%\app.stream.desktop\stream.sqlite`          |
| 模式版本   | `PRAGMA user_version`         | **同一个** `PRAGMA user_version`，同一套 `MIGRATIONS` |
| 附件字节   | 服务器按需下载（无本地目录）  | 后续：数据目录下的附件子目录                          |
| 密钥       | IndexedDB（`EncryptedVault`） | 系统钥匙串（`KeychainVault`）                         |

两条必须成立的规则：

1. **两份数据是独立的，不共享文件。** 浏览器与桌面各自是一个设备：各自的 device id、各自的 op 作者、各自的密钥。它们通过**同步**收敛，不通过共享存储。把桌面库文件放进浏览器读、或反之，都会造出「同一个 device id 出现在两台机器上」的状态，HLC 会因此失去因果意义。
2. **同一时刻只有一个写者。** SQLite 文件由桌面进程独占；`tauri-plugin-single-instance` 保证第二次启动不会开出第二个进程。浏览器以同一 origin 的 Web Locks 独占锁保护从读取 IndexedDB 快照到页面关闭的整个生命周期。等待中的标签页不打开业务数据库，关页或刷新后由下一标签页接管最新持久化数据。**不要**在两者之间共享数据库文件——这是 `DESKTOP.md` §5 记下的原因。

从 Web 迁移到 Desktop 的正确做法是**同步**，不是拷文件：在桌面端用 passkey + 恢复短语接入同一账户，内容随第一次同步到达。这样设备身份与密钥生命周期都符合既有安全模型（`SECURITY.md` §7），不需要任何绕过 E2EE 的通道。

两端共享 WP6-A2 的备份格式和恢复保护机制。恢复保护副本 `restore-guard`、待恢复标记 `restore-pending` 位于 IndexedDB 的 `snapshots`，为设备本地临时状态。成功恢复时保留原有 `ops.seq` 与 `hlc.last` 下限，同设备恢复沿用 `ops.clockFloor`；WP9-A 未增加实体、迁移或同步字段。Web 端只在 `main` 键确实不存在时将快照视为缺失，空字节、错误类型（包括已存储的 `undefined`）及读取失败均显式报错。

## WP13-B 结构化属性与模板

Space.view 已接入持久层，保存布局、排序和过滤；类型、来源及自定义字段的过滤作用于同一批 Membership 节点。搜索和含子空间开关仍为当前页面的临时条件。自定义值以确定性 (nodeId, fieldId) 身份写入现有 FieldValue 实体；字段定义归属 Space，值保留于节点，即使移出空间也可在重新归属后读取。字段删除和数值清空均使用 tombstone。空间默认模板保存在 workspace.defaultTemplateId，新建子空间时复制模板的字段结构并重映射 view 引用，模板不会复制内容或既有字段值。

### WP12-C 媒体 enclosure（迁移 5）

FeedItem 新增可空 mediaUrl / mediaType，来自 RSS enclosure、Atom enclosure 或 JSON Feed attachments，独立于 link 原文地址和 contentType 正文 MIME。迁移增加本地缓存列，旧记录为 null，刷新后补齐；不产生 op、不进入同步。Source 与 Article Reference 的稳定身份、原文及留存语义维持不变。
