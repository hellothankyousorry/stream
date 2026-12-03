# SYNC_SERVICE.md — 同步服务的接口与运维

服务端是 **op 的搬运工**：它鉴权、路由、去重、存储密文，不解析、不合并、不理解内容。
冲突解决完全在客户端（`docs/SYNC.md`）。这不是简化，而是 E2EE 的前提。

## 1. 运行

```bash
# 本地起服务（默认 127.0.0.1:8787）
npm run sync:serve

# 自定义
STREAM_SYNC_PORT=8787 \
STREAM_SYNC_DATABASE=./.data/sync.sqlite \
STREAM_RP_ID=localhost \
STREAM_ORIGIN=http://localhost:5173 \
STREAM_RP_NAME=Stream \
npm run sync:serve
```

| 环境变量                 | 默认                    | 说明                                                     |
| ------------------------ | ----------------------- | -------------------------------------------------------- |
| `STREAM_SYNC_PORT`       | `8787`                  | 监听端口                                                 |
| `STREAM_HOST`            | `127.0.0.1`             | 监听地址（对外提供服务时改成 `0.0.0.0` 或反向代理）      |
| `STREAM_SYNC_DATABASE`   | `./.data/sync.sqlite`   | SQLite 文件路径；`:memory:` 用于测试                     |
| `STREAM_RP_ID`           | `localhost`             | **必须**是浏览器地址的有效域名后缀；passkey 绑定它       |
| `STREAM_ORIGIN`          | `http://localhost:5173` | 允许的 WebAuthn origin；生产必须是 `https://`            |
| `STREAM_ALLOWED_ORIGINS` | 空                      | 额外的 CORS 白名单（逗号分隔）；`STREAM_ORIGIN` 总是包含 |

首次启动会自动创建数据库所在目录（`mkdir -p`），不需要手工准备 `.data/`。

健康检查：`GET /v1/health` → `{ "ok": true, "at": 1796282353402 }`

> `rpId` 与 `origin` 是安全边界：配错会导致所有 passkey 校验失败（这是正确行为，不要放宽）。

> **本机排查提示（Windows）**：默认只监听 `127.0.0.1`，而 `localhost` 在 Windows 上常先解析到 `::1`。浏览器会自动回退，但命令行 `curl http://localhost:8787/v1/health` 可能返回空响应/`000`——这不代表服务没起来，改用 `curl http://127.0.0.1:8787/v1/health` 或设置 `STREAM_HOST=::` 即可。

### 1.1 跨源访问（浏览器必需）

Web 应用与中继通常不同源（例如 `localhost:5173` 与 `127.0.0.1:8787`），所以服务实现了 CORS：

- **只有白名单里的 Origin 会被回显**到 `access-control-allow-origin`。白名单 = `STREAM_ORIGIN` + `STREAM_ALLOWED_ORIGINS`。
- 允许 `GET, POST, PUT, DELETE, OPTIONS` 与 `authorization, content-type` 两个请求头，预检缓存 600 秒。
- 不在白名单的 Origin 仍会得到响应，但**没有 CORS 头**，浏览器不会把响应交给脚本。
- 没有启用 `credentials`（不用 cookie，只用 bearer token），因此不需要 `allow-credentials`，也不存在 CSRF 面。

实现是十几行手写中间件而不是引入 `hono/cors`：规则只有"回显名单内的源"一条，能一眼读全比省一个依赖重要。测试：`server.test.ts` 的 `browser access (CORS)` 三例（回显、拒绝、预检）。

> 部署注意：如果前面有反向代理，`Origin` 必须原样透传；把 `STREAM_ALLOWED_ORIGINS` 写成 `*` 是不支持的（也没有实现通配符），需要逐个列出。

## 2. 身份与凭据

两种 bearer token，权限不同：

| token       | 从哪里来              | 能做什么                             |
| ----------- | --------------------- | ------------------------------------ |
| **session** | passkey 注册/登录成功 | 注册设备、撤销设备、批准入网、读账户 |
| **device**  | 设备注册或领取出网码  | 同步收发、附件上传下载、领取密钥信封 |

- token 是 32 字节随机值，数据库只存 `sha256(token)`。
- session 默认 30 天过期；device token 无过期但可被撤销（撤销只写 `revoked_at`，**保留** token 哈希，这样服务端能回答 403「设备已撤销」而不是 401「token 无效」——两者对用户的含义完全不同）。
- 设备令牌**不能**撤销其他设备（防止被窃令牌把用户锁死）；会话令牌**不能**调用同步端点（防止浏览器会话直接读写密文）。

## 3. 接口

所有请求/响应均为 JSON。错误形状统一：

```json
{ "error": "unauthorised", "message": "device has been revoked" }
```

| 方法   | 路径                                 | 鉴权           | 说明                                                                                |
| ------ | ------------------------------------ | -------------- | ----------------------------------------------------------------------------------- |
| POST   | `/v1/passkey/registration/options`   | —              | `{userName}` → `{challengeId, options}`                                             |
| POST   | `/v1/passkey/registration/verify`    | —              | `{challengeId, response}` → `{accountId, token}`                                    |
| POST   | `/v1/account/lookup`                 | —              | `{userName}` → `{accountId}`                                                        |
| POST   | `/v1/passkey/authentication/options` | —              | `{accountId}` → `{challengeId, options}`                                            |
| POST   | `/v1/passkey/authentication/verify`  | —              | `{challengeId, response}` → `{accountId, token}`                                    |
| GET    | `/v1/account`                        | session/device | `AccountRecord`（含 `keyEpoch`、`recoveryPublicKey`）                               |
| POST   | `/v1/account/recovery-key`           | session/device | `{publicKey}`，只能设置一次（再设 409）                                             |
| POST   | `/v1/devices`                        | **session**    | 注册设备 → `{token, device}`                                                        |
| GET    | `/v1/devices`                        | session/device | `{devices}`                                                                         |
| DELETE | `/v1/devices/:id`                    | **session**    | 撤销设备（标记 `revoked_at`，token 从此返回 403）                                   |
| POST   | `/v1/key-epoch`                      | session/device | `{epoch}`，只前进不回退                                                             |
| POST   | `/v1/join-requests`                  | —              | 新设备申请：`{deviceId,name,platform,publicKey}` → `{code, expiresAt}`              |
| POST   | `/v1/join-requests/approve`          | **session**    | `{code}` → 待加入设备信息                                                           |
| POST   | `/v1/join-requests/claim`            | —              | `{code}` → `{status:'pending'}` 或 `{status:'approved', accountId, token, device}`  |
| PUT    | `/v1/key-grants`                     | session/device | `{grants:[{recipientDeviceId, epoch, grantedBy, sealed}]}`                          |
| GET    | `/v1/key-grants`                     | device         | 本设备的信封 + 发给 `recovery` 的信封                                               |
| POST   | `/v1/sync/handshake`                 | **device**     | `{clocks}` → `{accountId, keyEpoch, clocks}`                                        |
| POST   | `/v1/sync/exchange`                  | **device**     | `{clocks, batches}` → `{keyEpoch, clocks, batches, accepted, rejected, rejections}` |
| PUT    | `/v1/blobs/:address`                 | **device**     | `{size, nonce, ciphertext}` → `{address, stored}`                                   |
| GET    | `/v1/blobs/:address`                 | **device**     | `{address, size, nonce, ciphertext}`                                                |

### 输入上限

| 项                   | 上限  |
| -------------------- | ----- |
| 单批次密文           | 4 MB  |
| 单次 exchange 批次数 | 200   |
| 单附件密文           | 32 MB |
| 单次密钥信封数       | 20    |

超限直接 `400 invalid_request`，不做静默截断。

## 4. 数据表

服务端只有"传输与身份"相关的表，**没有任何领域表**（没有 notes/spaces/nodes）：

```
accounts(id, user_handle, rp_id, key_epoch, recovery_public_key, created_at)
credentials(id, account_id, public_key, counter, transports, device_type, backed_up, ...)
devices(id, account_id, name, platform, public_key, key_epoch, token_hash, revoked_at, ...)
sessions(token_hash, account_id, created_at, expires_at)
join_requests(code_hash, device_id, name, platform, public_key, account_id, approved_by, expires_at, consumed_at)
key_grants(account_id, recipient_device_id, epoch, granted_by, sealed)   -- sealed 是密文，每 epoch 一条
batches(account_id, device_id, seq_from, seq_to, epoch, nonce, ciphertext)
blobs(account_id, address, size, nonce, ciphertext)
```

一台设备通常有多条信封：加入时授权设备交付**整个密钥环**（每个 epoch 一条），之后每次轮换再补一条新 epoch 的。服务端只按 `(account, recipient, epoch)` 去重，不关心里面包了几个。"

`clocks` 不单独存表：`vectorClock` 由 `batches` 的 `MAX(seq_to) GROUP BY device_id` 现算，少一份可能不一致的状态。

`batches` 的 `seq_from/seq_to` 是明文，因为服务端必须回答"这台设备缺什么"。这泄露的是**数量与位置**，不是内容。

## 5. 幂等与冲突

| 情况                                       | 行为                                                                             |
| ------------------------------------------ | -------------------------------------------------------------------------------- |
| 同一 `batch.id` 重复上传                   | `stored` → 视为重复，计入 `accepted`，不重复写                                   |
| 同一设备、不同 id、序号区间重叠            | 拒绝，`rejections[] = {id, reason:'sequence range already used by this device'}` |
| 同一 `(recipient, epoch)` 重复信封         | `UPSERT`，后写覆盖（同一 epoch 的密钥应当相同）                                  |
| 同一附件地址重复上传                       | `{stored:false}`，返回 200                                                       |
| join code 重复领取                         | 第二次 `409 already_used`                                                        |
| 同一账户重复 publish recovery key 且值不同 | `409 recovery_key_locked`                                                        |

**为什么重叠要拒绝而不是合并？** 序号区间重叠意味着两台设备共用了同一个 device id，此时向量时钟已经不可信；静默接受会让两台设备的数据互相"踩踏"，宁可失败也不污染。

## 6. 客户端如何使用（`@stream/sync/service`）

```ts
import { SyncClient } from '@stream/sync/service';

const client = await SyncClient.create({
  endpoint: 'https://sync.example.com',
  vault, // SecretVault：桌面用系统钥匙串，Web 用浏览器存储
  deviceName: 'Laptop',
  platform: 'desktop',
});

// 1) 建账户（口令短语只返回一次，必须让用户抄下来）
const { challengeId, options } = await client.beginAccountCreation('me@example.com');
const response = await ceremony.register(options); // 浏览器/测试的 passkey 仪式
const { recoveryPhrase } = await createRecoveryPhrase();
await client.completeAccountCreation({ challengeId, response, recoveryPhrase });

// 2) 新设备加入
const { code } = await newDevice.client.createJoinCode(); // 新设备显示
await existingDevice.client.approveJoinCode(code); // 已授权设备批准 + 封装密钥
await newDevice.client.claimJoinCode(code); // 新设备领取 token
await newDevice.client.claimKeyGrants(); // 打开密钥信封

// 3) 同步
const report = await client.syncNow(store); // store 实现 SyncStore
console.log(report.diagnostics); // unreadableEpochs / rejections

// 4) 撤销与轮换
await client.revokeDevice(otherDeviceId); // 撤销 + 轮换 + 分发
```

`syncNow` 的返回值里 `diagnostics` 是刻意暴露的：`unreadableEpochs` 非空说明这台设备缺某个 epoch 的密钥，`rejections` 非空说明服务端拒绝了批次。**同步失败不静默**。

## 7. 失败与恢复

| 故障                 | 表现                                                              | 恢复                                                     |
| -------------------- | ----------------------------------------------------------------- | -------------------------------------------------------- |
| 网络断开             | `SyncHttpError{status:0, code:'network_error'}`；本地写入不受影响 | 下次 `syncNow` 自动补传（op log 还在）                   |
| 服务端 5xx           | `isTransient = true`                                              | 重试；附件上传内建 3 次指数退避                          |
| 服务端重启           | 会话/设备 token 仍在 SQLite 里，继续可用                          | 无需操作（有 e2e 测试覆盖）                              |
| 设备被撤销           | `403`（`device has been revoked`）                                | 重新入网（需要另一台授权设备或恢复短语）                 |
| 缺 epoch 密钥        | `diagnostics.unreadableEpochs` 非空，批次被跳过不应用             | `claimKeyGrants()`；若仍缺，需要一台授权设备补发信封     |
| 批次被拒（区间重叠） | `diagnostics.rejections` 非空                                     | 说明设备 id 复用，需要人工介入（数据未损坏，只是不上传） |

## 8. 备份与运维

- **备份**：服务端只有 SQLite 单文件。停服或 `VACUUM INTO` 即可得到一致性快照。备份里全是密文，但仍应视为敏感（元数据）。
- **恢复**：把文件放回原位重启即可；设备不需要重新配对（token 与信封都在文件里）。
- **迁移**：`SERVICE_SCHEMA` 用 `CREATE TABLE IF NOT EXISTS`，新增列通过 `ensureColumn` 惰性添加。真正的结构变更应改为显式迁移并记录 ADR。
- **监控建议**：`/v1/health`、批次数增长速度、单账户存储量、401/403 比例（突增通常意味着 token 失效或被撤销设备仍在重试）。
- **成本**：无第三方服务；成本 = 一个进程 + 一个磁盘文件。密文批次通常几 KB 量级。

## 9. 部署注意（未在代码中解决，必须在部署层解决）

- **TLS 必须由反向代理提供**：E2EE 保护内容，但元数据与 token 需要传输层保护。
- **`STREAM_ORIGIN` / `STREAM_RP_ID` 必须与真实域名一致**，否则 passkey 全盘失败。
- **速率限制**：当前没有内建限流。暴露到公网前必须在代理层限制 `POST /v1/join-requests` 与 `/v1/passkey/*`（防枚举与洪水）。
- **磁盘配额**：单账户容量没有上限，公开服务前需要配额与清理策略。
