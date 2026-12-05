# ADR-0027 — World 文章进入 Library 的方式：Article Reference，而非复制正文

- 状态：已接受
- 日期：2026-12-05

## 背景

工作包 5 要求「收藏或保存文章时，可以将其作为 Article Reference 加入 Library」，且明确：

- 保留原始 Source、Article 的稳定引用信息；
- Article 正文仍遵循 World 的本地缓存策略，不因加入 Library 而自动进入同步；
- Library 中的 Article Reference 与 World 本地缓存之间必须有清晰的数据边界；
- 删除缓存不能误删用户明确保存的 Library 资源引用；
- `article_state.saved` 与 `Membership` 是两种不同关系，收藏状态不能等同于 Space Membership。

基线核实发现，前一工作包遗留的 `saveArticleToLibrary` 把文章**复制进一份 Note**（摘要 + 原文链接 + 来源拼成 Markdown），这违反上面的第 2、3 条：它制造了第二份正文，且把 World 的内容复制进了同步域。

## 决策

1. **新增 `Node.type = 'article'`**。Article Reference 是 Library 中的一个 Node，类型为 `article`，`origin` 固定为 `world`，`originRef` 存 `sourceId:externalId` 的稳定引用。它是一张「指向 World 文章」的名片，不是文章的副本。

2. **Article Reference 不带正文载荷**。与 `note`（有 Note 载荷）不同，`article` 类型没有自己的载荷实体。它唯一地指向 World 的本地缓存——正文仍在 `feed_items` 表里，每台设备各自抓取，不进入 op log。

3. **打开 Article Reference = 回 World 定位到原文**。Library 里点击 article 节点，跳转到 World 并定位到对应文章；若本机缓存已不存在（缓存被清或未抓取），则显示原始链接与来源，而不是凭空造一份正文。

4. **`article_state.saved` 与 Membership 彻底分离**：
   - `saved` 是 World 里的「收藏」标记（个人状态，`savedNodeId` 记下关联的 Library 节点 id，便于双向跳转）；
   - `Membership` 是 Library 里的「归属」关系；
   - 收藏一篇文章**可以但不必**产生一个 Article Reference 节点，反之加入 Library 也不必改变 `saved`。两者独立演进。

5. **删除 World 缓存不触碰 Article Reference**。清空 `feed_items`（本地缓存，物理删除）不影响 article 类型的 Node 及其 Membership；Article Reference 靠 `originRef` 的稳定引用存活，正文按需重抓。

6. **`moveSpace` 增加循环嵌套防护**：移动空间前在**应用层**（`SqlStore`）检查目标不是自身或自身后代，非法移动抛错，不依赖 UI 阻止。这是本工作包为 Library 可靠组织补上的唯一新写路径。

## 考虑的替代方案

| 方案                                       | 否决原因                                                        |
| ------------------------------------------ | --------------------------------------------------------------- |
| 保存为 Note（复制正文，前一工作包做法）    | 制造第二份正文，把 World 本地缓存内容复制进同步域，违反数据边界 |
| Article Reference 带全文载荷               | 冗余存储，且把「本地缓存」语义偷偷升级成「同步内容」            |
| 直接用 `article_state.saved` 当 Membership | 收藏状态与空间归属混淆，无法独立撤销/同步                       |
| 循环嵌套只在 UI 阻止                       | 换一个入口（同步、脚本、未来客户端）即可制造非法数据            |

## 后果

- 正面：World 的「本地缓存、不进入同步」原则不被破坏；Article Reference 是一个轻量、可同步的指针，正文语义清晰。
- 正面：删除缓存、重抓文章、多设备同步 Library 结构都不会产生孤儿正文或重复内容。
- 负面：`article` 类型 Node 需要 World 路由配合（打开 = 跳转定位），这是 UI 侧的一次性成本。
- 负面：`originRef` 指向 `sourceId:externalId`，若 Source 被删除，externalId 仍在 `feed_items`（冗余 `sourceTitle/sourceUrl` 已保留来源），引用仍可解析到原文链接。

## 迁移

- `nodeTypeSchema` 增加 `'article'`，纯扩展，不迁移已有行。
- `saveArticleToLibrary` 从「复制 Note」改为「创建 article Node + Membership + 写回 `savedNodeId`」，删除旧的正文复制逻辑。
- 已保存为 Note 的旧文章（若存在）不动，保持可读；新保存走 article 路径。

## 验证

- `saves an article as an article node, not a note`
- `article reference keeps originRef and no body payload`
- `clearing the world cache leaves the article reference intact`
- `moveSpace rejects cycles`
