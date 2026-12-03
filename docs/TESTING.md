# TESTING.md — 测试体系与"什么被真正验证了"

> 这份文档存在的唯一理由：让"通过了测试"这句话可核对。
> 每条断言属于哪一层、哪些组件是真实的、哪些是替身，都在这里写清楚。

## 1. 三层测试

| 层           | 位置                                                        | 真实的东西                                                               | 替身               | 用途                               |
| ------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------ | ---------------------------------- |
| 单元         | `packages/*/src/*.test.ts`                                  | 纯函数、密码学原语、合并规则、SQL 映射                                   | 无                 | 语义与边界，毫秒级                 |
| 服务/集成    | `apps/sync-server/src/server.test.ts`                       | Hono 应用、真实 SQLite、真实 WebAuthn 验签                               | 认证器（软件实现） | 权限分离、输入校验、协议形状       |
| 进程级端到端 | `tests/sync-e2ee.test.ts`、`tests/sync-two-devices.test.ts` | 真实 socket、真实服务**进程**、两个设备目录、真实 SQLite 文件、真实 AEAD | 认证器（软件实现） | 多设备生命周期、失败恢复、安全边界 |

```bash
npm run test          # 全部（单元 + 集成 + 端到端）
npm run test:sync     # 只跑同步相关（crypto / identity / sync / 服务 / 两个 e2e 文件）
npx vitest run tests/sync-two-devices.test.ts   # 单独跑两设备端到端
```

端到端测试自己启动服务进程（`node --import tsx apps/sync-server/src/cli.ts`）、自己分配端口、自己建临时目录，跑完清理，不依赖任何外部环境。

## 2. 真实 vs 模拟（必须先看这一节）

| 组件                | 状态                                                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 传输                | **真实**：真 HTTP 请求，真 socket，真子进程                                                                                        |
| 服务端存储          | **真实**：`node:sqlite` 文件；测试直接以只读 SQL 打开它做断言                                                                      |
| 客户端存储          | **真实**：每个设备一个目录、一个 SQLite 文件、一个 `FileVault` 目录                                                                |
| 加密                | **真实**：libsodium XChaCha20-Poly1305；断言从服务端库里取密文，用正确/错误密钥各试一次                                            |
| WebAuthn 验签       | **真实**：`@simplewebauthn/server` 校验签名、origin、rpId、挑战、计数器                                                            |
| 认证器（指纹/面容） | **模拟**：`tests/support/software-authenticator.ts` 生成真实 P-256 密钥并按规范签名，但它是 Node 里的代码，不是浏览器 + 系统认证器 |
| 网络故障            | **注入**：包一层 `fetch` 让 `/v1/sync/exchange` 失败一次；服务停止用真实 `kill`                                                    |
| 服务重启            | **真实**：杀掉子进程，用同一个数据库文件重新拉起，断言 pid 变了                                                                    |

**因此不能说"浏览器里的 passkey 已验证"。** 已验证的是"服务端会正确校验一个真实签名的 WebAuthn 断言"。浏览器仪式（Chrome 虚拟认证器或真机）仍未自动化，见 `PROJECT_STATUS.md`。

## 3. 需求 → 测试映射

### 3.1 身份与设备生命周期

| 要求                             | 测试                                                                        |
| -------------------------------- | --------------------------------------------------------------------------- |
| 新用户完成真实 Passkey 注册      | `registers an account with a real passkey ceremony and one device`          |
| 使用 Passkey 完成身份验证        | `authenticates with the passkey and keeps the two token kinds apart`        |
| 注册第一台设备                   | 同上（设备数 = 1，deviceId 匹配）                                           |
| 通过授权流程加入第二台设备       | `gives a joining device its own identity and the account history`           |
| 第二台设备获得必要的加密能力     | 同上（epoch 相等、epoch 0 密钥逐字节相等、能读加入前的笔记）                |
| 两台设备独立认证与同步           | `syncs edits in both directions`、`survives both devices editing…`          |
| 撤销一台设备                     | `revokes a device: token dies, key rotates, future data stays out of reach` |
| 被撤销设备无法继续访问受保护能力 | 同上（列表 401、同步 401、无新 epoch 密钥）                                 |
| passkey 不能代替密钥管理         | `keeps the two token kinds apart`（session 不能搬密文 → 403）               |

### 3.2 E2EE 与威胁模型

| 要求                             | 测试                                                                             |
| -------------------------------- | -------------------------------------------------------------------------------- |
| 数据在客户端加密后才发送         | `never stores readable content or key material on the service`（扫服务端密文列） |
| 服务端不能读到明文内容或明文密钥 | 同上（批次 + blob + key_grants 三张表都扫）                                      |
| 未授权设备不能解密               | `rejects a caller that never authenticated`（无账户 → 本地拒绝）+ 撤销用例       |
| 密钥交换不泄漏已有密钥           | `gives a joining device…`（服务端库里搜不到 base64url 密钥）                     |
| 撤销有明确语义                   | `SECURITY.md` §6.1 三条边界 + 撤销用例的"正确密钥能开、被撤销密钥不能开"         |
| 恢复 / 丢失设备 / 密钥恢复有设计 | 撤销用例末尾的短语恢复段 + `refuses the recovery phrase of a different account`  |
| 完整性校验与防篡改               | `crypto.test.ts`（AAD 绑定、翻转比特）+ `BlobIntegrityError`                     |

### 3.3 两设备端到端（§4 逐条）

| 要求                                 | 测试                                                                                                            |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| A 创建、B 收到并解密                 | `syncs edits in both directions`                                                                                |
| B 修改、A 收到更新                   | 同上                                                                                                            |
| A 离线修改、恢复联网后正确同步       | `survives both devices editing while the service process is down`                                               |
| 双方同时修改同一对象，按确定规则解决 | `merges different fields and resolves the same field deterministically`                                         |
| 删除传播，重复请求不造成错误         | `propagates deletion, ignores replays and does not resurrect`                                                   |
| 重复请求 / 中断 / 服务重启不损坏数据 | 同上一节 + `recovers from a mid-flight network failure…` + `keeps identity and cursors across a client restart` |
| 附件完整性校验与失败恢复             | `transfers attachments with integrity checks and recovers a failed upload`                                      |
| 撤销后旧设备不能执行受保护操作       | `revokes a device…`                                                                                             |

### 3.4 数据可靠性（§5）

| 项                 | 落点                                                                         |
| ------------------ | ---------------------------------------------------------------------------- |
| 幂等性             | 批次 id 决定性 + `duplicate` 分支；测试断言重跑一轮不新增批次                |
| 版本与游标         | 向量时钟由 `ops` 派生；客户端重启后 op 数不变、无重传                        |
| 重试与断点恢复     | 注入一次网络失败后重试收敛；附件 3 次退避                                    |
| 并发写入           | 字段级合并（不同字段都保留）+ 同字段确定性收敛                               |
| 删除标记与清理策略 | `SYNC.md` §8.1：只增不删，理由与代价写明；测试断言墓碑不复活、新设备继承删除 |
| 本地备份与恢复     | `backs up and restores the local database without losing tombstones`         |
| 迁移兼容性         | `packages/db` 的迁移测试（两套驱动同套断言）+ 恢复后的库仍按当前 schema 打开 |

## 4. 如何手工复现（不跑测试时）

```bash
# 1. 起服务（自动建目录）
STREAM_SYNC_DATABASE=./.data/sync.sqlite npm run sync:serve

# 2. 另一个终端（注意用 127.0.0.1，localhost 可能解析到 ::1）
curl -s http://127.0.0.1:8787/v1/health

# 3. 未认证必须被拒
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8787/v1/devices   # 401
```

## 5. 这套测试**不**覆盖的东西

- 浏览器里的真实 passkey 仪式（需要 Chrome 虚拟认证器或人工操作）。
- 移动端 / 桌面外壳（Tauri）中的钥匙串行为。
- 网络的真实恶意行为：丢包重排、MTU、代理、中间人（TLS 由部署层负责）。
- 十万级 op 的性能与内存。
- 多进程并发写同一个客户端数据库（当前假设一台设备一个写者）。
- 服务端被入侵后的行为（威胁模型里明确不防：能改密文/删数据，但读不到内容）。

发现新的未覆盖场景时，先在这里加一行，再写测试——顺序反了就会出现"测试通过但没人知道测了什么"。
