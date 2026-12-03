# SYNC_OPEN_SOURCE_REVIEW.md — 同步基础设施的开源方案审查

> 适用原则：`AGENTS.md` §0「复用优于重造」与 ADR-0009。
> 本文只覆盖 **同步基础设施**（认证、加密、密钥管理、传输、存储）。产品侧（编辑器、白板、搜索）见 `OPEN_SOURCE.md`。

## 0. 方法与证据边界

- 版本与许可证：本次评估通过 `npm view <pkg> version license` 与 `node_modules/<pkg>/package.json` **实际查询**，不是凭记忆。
- 「维护状态」：基于当前主版本号与本仓库的实际安装/运行结果判断。**未**统计 GitHub star、commit 频率、issue 响应时间——这些数据本次没有采集，因此不做断言。
- 「可用性」：凡是写「已验证」的，都有对应的测试或实际运行记录；写「未验证」的如实标注。

## 1. 结论速览

| 能力                     | 采用                                             | 版本 / 许可证          | 自研？                    |
| ------------------------ | ------------------------------------------------ | ---------------------- | ------------------------- |
| 密码学原语               | `libsodium-wrappers-sumo`                        | 0.8.4 / ISC            | 否                        |
| 恢复短语编码             | `@scure/bip39`                                   | 2.4.0 / MIT            | 否                        |
| WebAuthn 服务端验证      | `@simplewebauthn/server`                         | 14.1.0 / MIT           | 否                        |
| WebAuthn 浏览器仪式      | `@simplewebauthn/browser`                        | 14.0.0 / MIT           | 否（已封装，尚未接入 UI） |
| HTTP 服务框架            | `hono` + `@hono/node-server`                     | 4.13.23 / 2.1.11 · MIT | 否                        |
| CBOR（仅测试）           | `@levischuck/tiny-cbor`                          | 0.4.2 / MIT            | 否                        |
| 运行 TS 服务             | `tsx`                                            | 4.23.15 / MIT          | 否                        |
| 服务端数据库             | `node:sqlite`（Node 内置，复用 ADR-0002 的驱动） | Node 22.23.4           | 否                        |
| CRDT 文本                | 暂不引入                                         | —                      | —                         |
| 同步引擎 / op log / 合并 | **Stream 自研**（`packages/sync`）               | —                      | 是（见 §3）               |

结论：**同步基础设施中所有"成熟能力"都走了开源；Stream 只保留自己的领域语义（op 结构、字段级 LWW、密钥层次与设备生命周期规则）。**

## 2. 逐项评估

### 2.1 密码学原语：libsodium（`libsodium-wrappers-sumo`）

| 项        | 内容                                                                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 官方资料  | https://doc.libsodium.org/ ；https://github.com/jedisct1/libsodium                                                                                 |
| 许可证    | ISC（宽松，可商用，无 copyleft 传染）                                                                                                              |
| 维护状态  | 0.8.4；libsodium 是 NaCl 的后继，密码学社区长期维护的事实标准之一                                                                                  |
| 平台/功能 | 纯 JS + WASM 构建，Node 与浏览器同一份代码；`crypto_box_seal`、XChaCha20-Poly1305、BLAKE2b KDF、HMAC、SHA-256 全都有                               |
| 架构兼容  | 与"服务端零密码学"相容：只有客户端 import 它                                                                                                       |
| 集成成本  | 低。一次性 `await sodium.ready`，已封装在 `packages/crypto/src/sodium.ts`                                                                          |
| 升级成本  | 低。函数名是稳定的 libsodium ABI                                                                                                                   |
| 替换成本  | 中。`sodium.ts` 是唯一入口，换成 `@noble/*` 或 WebCrypto 只改这一层；但 `crypto_box_seal` 在 WebCrypto 里没有等价物，需要自己组合 X25519+HKDF+AEAD |
| 已知限制  | sumo 变体体积较大（浏览器打包约 1 MB 级）；`await ready` 是异步的                                                                                  |
| 退出策略  | 保持 `packages/crypto` 为唯一调用点；领域模型不出现任何 libsodium 类型                                                                             |

**为什么不用 `@noble/ciphers` + `@noble/curves`？** 它们更小、纯 TS、同步 API，但 `crypto_box_seal` 这种"匿名单接收方封装"需要自己用 X25519+HKDF+XChaCha20 拼出来。ADR-0009 要求"不自行设计未经验证的密码学算法"，直接调用一个有名字的构造比组合原语更可审计。**这是"少写代码"而不是"少用依赖"的选择。**

### 2.2 恢复短语：`@scure/bip39`

| 项            | 内容                                                                    |
| ------------- | ----------------------------------------------------------------------- |
| 官方资料      | https://github.com/paulmillr/scure-bip39                                |
| 许可证        | MIT                                                                     |
| 维护状态      | 2.4.0；同一作者的 `@noble/*` 系列是当前 JS 生态主流的审计过的密码学实现 |
| 功能          | 256 bit 熵 ↔ 24 词，带校验和；英文词表内置                              |
| 架构兼容      | 纯函数、无 I/O，只被 `packages/crypto/recovery.ts` 使用                 |
| 集成/替换成本 | 极低 / 极低（词表与算法都是标准，换实现不改变已生成的短语）             |
| 已知限制      | 只有编码，没有口令拉伸——这正是我们需要的（短语即密钥，不是口令）        |
| 退出策略      | 短语是标准 BIP-39，任何兼容实现都能读；用户数据不绑定本库               |

**没有自研词表**：自己造词表会立刻造成"换个实现就读不了"的锁定。

### 2.3 Passkey：`@simplewebauthn/server` (+ `browser`)

| 项       | 内容                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------- |
| 官方资料 | https://simplewebauthn.dev/ ；https://github.com/MasterKale/SimpleWebAuthn                                        |
| 许可证   | MIT                                                                                                               |
| 维护状态 | 14.1.0（主版本持续演进）；`@simplewebauthn/browser` 14.0.0                                                        |
| 功能     | 生成 options；验证 attestation 与 assertion；COSE/CBOR/ASN.1 解析；origin/rpId/挑战/计数器校验                    |
| 架构兼容 | 只出现在 `apps/sync-server`（验证）与 `packages/identity/browser`（仪式）；领域模型不依赖它                       |
| 集成成本 | 中。需要正确的 rpId/origin 配置，以及把 `credential.publicKey` 的 `Uint8Array` ↔ base64url 映射到数据库（已实现） |
| 升级成本 | 中。14.x 的 `credential: {id, publicKey, counter}` 形状与 13.x 不同，未来大版本仍需适配                           |
| 替换成本 | 中低。验证逻辑集中在 `auth.ts` 一个文件                                                                           |
| 已知限制 | 需要 HTTPS 或 `localhost` 才能用真机 passkey；测试环境用软件认证器（见 §4）                                       |
| 退出策略 | 数据库只存标准 WebAuthn 字段（credential id / 公钥 / counter），换库不迁移用户凭据                                |

**为什么不自研 WebAuthn 验证？** 它涉及 CBOR 解析、COSE 密钥格式、ASN.1 签名编码、origin 校验、计数器回滚检测——每一处都是安全边界上的细节。这正是 ADR-0009 明令禁止自研的类别。

### 2.4 HTTP 服务：`hono` + `@hono/node-server`

| 项       | 内容                                                                              |
| -------- | --------------------------------------------------------------------------------- |
| 官方资料 | https://hono.dev/                                                                 |
| 许可证   | MIT                                                                               |
| 维护状态 | hono 4.13.23；`@hono/node-server` 2.1.11                                          |
| 功能     | 路由、中间件、`app.request()` 可在进程内直接调用（测试无需监听端口）、Node 适配器 |
| 架构兼容 | 无全局状态，`createApp()` 是纯工厂，便于测试注入                                  |
| 集成成本 | 极低（约 300 行路由代码）                                                         |
| 替换成本 | 低。7 个路由组，换成 Fastify/Express 是机械改写                                   |
| 已知限制 | 未内建速率限制、请求体大小保护——我们在 zod schema 里手动设了上限                  |
| 退出策略 | 服务端不持有业务状态，换框架不影响数据                                            |

**为什么不用 `node:http` 手写？** 路由、方法分发、JSON 解析、错误处理、适配器都是通用能力，手写只是把 bug 搬进自己的代码。

### 2.5 服务端存储：`node:sqlite`（复用现有驱动）

| 项       | 内容                                                                        |
| -------- | --------------------------------------------------------------------------- |
| 来源     | Node 22 内置（`node:sqlite`），复用 `packages/db/src/driver/node-sqlite.ts` |
| 许可证   | Node 本身 MIT；SQLite 为 public domain                                      |
| 维护状态 | Node 官方模块，标记为 experimental（我们的驱动层已把它隔离并有测试覆盖）    |
| 功能     | 单文件、事务、WAL；对"追加密文 + 按序号查询"完全够用                        |
| 替换成本 | 低。`ServiceDb` 只依赖 `SqlDriver` 四个方法                                 |
| 已知限制 | 单写入者（SQLite 语义）；水平扩展需要换 Postgres，但当前负载远未到          |
| 退出策略 | `ServiceDb` 是唯一 SQL 出口                                                 |

**没有引入 Postgres / Redis / 消息队列**：当前负载是"个人账户的追加写入"，引入它们只会增加运维面（AGENTS.md §7 禁止过早微服务化）。

### 2.6 客户端同步：为什么仍然自研

评估过的候选与拒绝理由（与 `SYNC.md` 一致，此处补充与 E2EE 的关系）：

| 候选                       | 许可证                     | 拒绝理由                                                                                                                         |
| -------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **Yjs**                    | MIT                        | CRDT 文本，解决"同一段文字并发编辑"；不解决实体级 LWW、设备身份、密钥分发。适合作为 `Note.text` 的**载荷内部**方案，不是全库方案 |
| **Automerge**              | MIT                        | 同上，且文档体积增长快；需要整个文档作为一个 op 单位，与"字段级 op"模型冲突                                                      |
| **Loro**                   | MIT                        | 同上，生态较新                                                                                                                   |
| **PouchDB / CouchDB 复制** | Apache-2.0                 | 复制协议绑定"整文档 + 修订树"，冲突以 `_conflict` 副本暴露；与字段级合并语义冲突，且会强制文档形状                               |
| **RxDB**                   | Apache-2.0（部分插件商业） | 复制插件需付费；把 schema/存储/复制绑在一起，退出成本高                                                                          |
| **ElectricSQL**            | Apache-2.0                 | 依赖 Postgres 与服务端影子表，服务端必须**看得懂**数据 → 与 E2EE 直接冲突                                                        |
| **PowerSync**              | 商业许可（free tier 有限） | 同上，服务端参与合并                                                                                                             |
| **Dolt / 数据库级同步**    | Apache-2.0                 | 绑定单一数据库引擎，冲突语义不可控                                                                                               |

关键判据不是"有没有名"，而是 **E2EE 要求服务端看不懂数据**。凡是"服务端参与合并"的方案（ElectricSQL、PowerSync、CouchDB 校验函数）都被这一条直接排除。剩下的 CRDT 库解决的是另一个问题层（文本协同），因此并存而非替代。

代价（诚实记录）：自研的合并引擎需要自己保证收敛性、幂等性与删除语义。这部分已有 20+ 条针对性测试（`packages/sync/src/*.test.ts`），并且是本项目的核心差异化所在，不是"重复实现已有能力"。

### 2.7 附件同步

| 候选                          | 结论                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------ |
| tus（可续传上传协议）         | **计划采用**，当前未接：单次上传 + 重试已满足小文件；大文件断点续传需要服务端 `PATCH` 语义 |
| S3 兼容对象存储               | **暂不采用**：需要云厂商账户与持续成本，当前密文批次量级用 SQLite BLOB 足够                |
| IPFS / content-addressed 网络 | 拒绝：隐私（内容可被第三方按哈希探测）与可用性都不可控                                     |

附件地址采用 `HMAC(spaceKey, sha256(content))`，见 ADR-0013。

## 3. 依赖清单（版本 + 许可证，本仓库实际安装）

| 包                      | 版本    | 许可证 | 用途                     | 位置                       |
| ----------------------- | ------- | ------ | ------------------------ | -------------------------- |
| libsodium-wrappers-sumo | 0.8.4   | ISC    | 全部密码学原语           | `@stream/crypto`           |
| @scure/bip39            | 2.4.0   | MIT    | 恢复短语                 | `@stream/crypto`           |
| @noble/hashes           | 2.4.0   | MIT    | bip39 的传递依赖         | 传递                       |
| @simplewebauthn/server  | 14.1.0  | MIT    | passkey 验证             | `apps/sync-server`         |
| @simplewebauthn/browser | 14.0.0  | MIT    | passkey 仪式（浏览器）   | `@stream/identity/browser` |
| hono                    | 4.13.23 | MIT    | HTTP 框架                | `apps/sync-server`         |
| @hono/node-server       | 2.1.11  | MIT    | Node 适配器              | `apps/sync-server`         |
| zod                     | 4.6.7   | MIT    | 请求校验                 | core / server              |
| @levischuck/tiny-cbor   | 0.4.2   | MIT    | 仅测试：构造 attestation | 根 devDependencies         |
| tsx                     | 4.23.15 | MIT    | 运行 TS 服务             | 根 devDependencies         |

全部为 MIT / ISC / Apache 兼容的宽松许可，**无 copyleft，无商业条款限制**，可闭源分发与 SaaS 运营。

整棵树的全量核对（同次执行的离线清点，非逐项列举）：生产依赖共 48 个包，其中 workspace 包 11 个、外部依赖 37 个；逐个读取 `license` 字段的结果为 MIT 33 / ISC 2 / BSD-3-Clause 1 / 0BSD 1 / Apache-2.0 1，**缺失或非宽松许可 0 个**。`@simplewebauthn/server` 会带入 `@peculiar/x509`、`asn1js` 与 `fast-xml-parser`（均为 MIT），这是当前唯一的"依赖传染面"——可接受，但它们是升级时的主要变数。

**漏洞审计未执行**：`npm audit` 在本机访问不到审计端点（502 超时；镜像未实现该接口），详见 `docs/PROJECT_STATUS.md` §2.1。这不等于"审计通过"，上线前必须在联网环境补跑。

## 4. 原型验证结果（不是"文档说它行"）

| 验证项                                         | 方式                               | 结果                    |
| ---------------------------------------------- | ---------------------------------- | ----------------------- |
| libsodium 在 Node ESM 下可用                   | `packages/crypto` 20 个测试        | 通过                    |
| `crypto_box_seal` 只对目标设备可解             | 测试：正确/错误密钥、篡改          | 通过                    |
| AEAD AAD 绑定有效                              | 改 deviceId/seq/epoch 后解密失败   | 通过                    |
| BIP-39 往返 + 错词/坏校验和                    | 测试                               | 通过                    |
| SimpleWebAuthn 接受我们的软件认证器            | `server.test.ts` 注册 + 断言       | 通过                    |
| 拒绝伪造 origin 的断言                         | 同一凭据伪造 clientDataJSON.origin | 通过（400，且不是 500） |
| 挑战一次性                                     | 重放同一 challenge                 | 通过                    |
| hono 在进程内 `app.request()` 与真实监听都可用 | 前者用于单测，后者用于 e2e         | 通过                    |
| `node:sqlite` 承载服务端表                     | e2e 全程 + 重启后仍可用            | 通过                    |

**未验证**：真实浏览器 passkey 仪式（需要 Chrome 虚拟认证器或人工点击）。当前用软件认证器，它执行的是真实 WebAuthn 签名流程，由真实库验证——但"浏览器 + 系统认证器"这一段没有被自动化覆盖，记录在 `PROJECT_STATUS.md`。

## 5. 需要持续关注的依赖风险

| 风险                            | 影响                   | 缓解                                                               |
| ------------------------------- | ---------------------- | ------------------------------------------------------------------ |
| `node:sqlite` 仍是 experimental | Node 升级可能改 API    | 驱动层隔离 + 双驱动测试（ADR-0002）                                |
| SimpleWebAuthn 大版本 API 变动  | 验证代码需适配         | 集中在 `auth.ts`，有端到端测试兜底                                 |
| libsodium sumo 体积             | 首屏包体               | 通过 `@stream/sync/e2ee` 子路径按需引入；Web 端接入时做动态 import |
| BIP-39 词表语言                 | 用户母语非英文时体验差 | 短语是恢复用的低频操作，暂不做多语言（记录为待决策）               |
