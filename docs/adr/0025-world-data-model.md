# ADR-0025：World 数据模型与同步边界

- 状态：已接受
- 日期：2026-12-05

## 背景

World 是个人信息获取与消费空间。用户订阅 RSS / Atom / JSON Feed，抓取文章，标记已读，收藏。这些数据跨越两个性质完全不同的类别：

1. **来源内容**（订阅源元数据、文章标题/正文/摘要/图片）——来自外部站点，量大，且每台设备抓取会得到相同的内容。
2. **用户状态**（订阅了谁、读没读、收藏没收藏）——用户自己的决策，量小，必须跨设备一致。

如果把两者混成一个实体（之前的 `FeedItem` 把 `readAt`/`starredAt` 内嵌在 feed_item 里），就会被迫在两个方向之一犯错：

- 要么把整篇文章正文塞进同步 envelope，导致大量重复传输、op 膨胀、隐私面扩大；
- 要么让用户状态只留在本机，导致换设备后已读/收藏全部丢失。

## 决策

把 World 拆成三个实体，按"内容 vs 状态"划清同步边界：

### 1. `Source`（实体名 `source`，**进入同步**）

订阅源 = 用户订阅行为，属于用户数据。补足抓取缓存字段：

- 现有：`kind`、`url`、`title`、`siteUrl`、`description`、`iconUrl`、`enabled`、`fetchIntervalMinutes`、`lastFetchedAt`、`lastError`。
- 新增：`canonicalUrl`（解析后的规范地址，用于 Feed 自动发现）、`format`（rss / atom / jsonfeed）、`etag`、`lastModified`（HTTP 条件请求缓存）、`lastSuccessfulFetchAt`。

### 2. `FeedItem`（实体名 `feed_item`，即"文章内容"，**本地缓存，不进入同步**）

来源发布的内容，每台设备各自抓取、各自缓存：

- `sourceId`、`guid`（来源提供的稳定标识，无则回退到内容哈希）、`url`、`title`、`author`、`summary`、`contentHtml`、`contentType`、`imageUrl`、`publishedAt`、`updatedAt`、`firstSeenAt`、`fetchedAt`。
- **唯一键**：`(sourceId, guid)`——这是跨设备对齐的锚点。
- **不产生同步 op**：正文是本工作包最大的数据量来源，且每台设备都能独立抓到相同内容，没有同步的必要，也不应把用户抓取的第三方内容上传到同步中继。

### 3. `ArticleState`（实体名 `article_state`，**进入同步**）

用户对某篇文章的个人状态，与来源内容彻底解耦：

- `read`（bool）、`saved`（bool）、`readAt`、`savedAt`、`savedNodeId`（存进 Library 后的回链）。
- **确定性 id**：`deterministicId(sourceId + ':' + guid)`——一个从稳定键派生的 UUIDv5 布局 id。这是本决策的关键——两台设备各自抓取同一篇文章时，`FeedItem` 的本地 id 不同，但 `sourceId` 与 `guid` 稳定，因此 `ArticleState` 用稳定键做实体 id，字段级 HLC 才能在同一 entityId 上正确收敛，不会产生"同一篇文章两套状态"的分裂。

### 关键权衡：为什么不用 FeedItem 的本地 id 关联

若 `ArticleState` 引用 `FeedItem.id`（本地随机生成），则设备 A 抓取得到的 `FeedItem(A1)` 与设备 B 的 `FeedItem(B1)` 无法对齐，同步后状态会指向不存在的本地文章。用 `(sourceId, guid)` 做锚点，等价于把"文章身份"从"本地行"提升为"来源定义的身份"，这是唯一能让"内容本地、状态同步"成立的方案。

## 考虑的替代方案

- **方案 B：文章内容也进入同步**。好处是设备 B 不用重新抓取。代价是：第三方全文进入同步中继（隐私面扩大）、op 体积随订阅数线性膨胀、blob 传输与去重逻辑需要为此专门设计。违背"文章内容属于来源数据"的默认倾向。**否决**。
- **方案 C：完全不拆，保持 feed_item 内嵌状态并同步**。实现最简单，但要么全文同步（回到方案 B 的代价），要么状态丢本地（换设备丢失）。**否决**。
- **方案 D：ArticleState 用随机 id + 客户端去重合并**。需要在 merge 层做 `(sourceId, guid)` 的二次归并，复杂且易错，而确定性 id 让 HLC 天然收敛。**否决**。

## 后果

- `feed_item` 表是本地缓存，同步协议对它无感知；清除策略可以只在本机做（见 ADR-0026 / 缓存策略）。
- 换设备后，订阅源、已读、收藏状态立即收敛；文章正文由新设备在下次刷新时自行抓取（离线前已缓存的内容不受影响）。
- `saveFeedItemToLibrary` 语义从"内嵌 savedNodeId"改为"写 `article_state.savedNodeId`"，World → Library 的回链得以保留且同步。
- 现有 `feed_item` 表的 `readAt`/`starredAt`/`savedNodeId` 列移入新的 `article_state` 表；旧数据通过一次数据库迁移搬运。

## 迁移 / 验证

- 数据库 MIGRATION_3：建 `article_state` 表，把 `feed_items` 的状态列搬入，删除旧列。
- 验证：两设备同步后，订阅源一致、已读/收藏状态一致、文章列表按本地缓存渲染、重复同步幂等。
