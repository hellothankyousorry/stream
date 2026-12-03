# PROJECT_STATUS.md — 当前状态

> 只记录**验证过**的事实。写「已实现」的都有对应测试或可运行产物；写「未实现」的确实没做。
> 更新时间：2026-12-03（Web 同步接线与浏览器 Passkey E2E 工作包完成后）

## 1. 一句话

Stream 现在**可以在界面里管理同步**：建立账户、展示一次恢复短语、加入第二台设备、看设备列表、撤销设备、用短语恢复，全部由真实浏览器驱动真实服务跑通；Web 端的私钥不再是明文躺在 IndexedDB 里，而是被一把不可导出的 Web Crypto 密钥包裹——**这不等于防住了页面内的恶意脚本**，边界写在 `docs/SECURITY.md` §5 与 ADR-0016。

## 2. 验证结果（本次实际执行）

| 检查                                                   | 结果                                                  |
| ------------------------------------------------------ | ----------------------------------------------------- |
| Prettier                                               | 通过（`All matched files use Prettier code style!`）  |
| ESLint（type-aware，0 warning/error）                  | 通过（exit 0）                                        |
| `tsc --noEmit`（strict + noUncheckedIndexedAccess）    | 通过                                                  |
| 全量测试 `npm run test`                                | **209 passed / 16 files**（上一工作包 193 / 15）      |
| 专项同步门禁 `npm run test:sync`                       | **121 passed / 10 files**（上一工作包 107 / 9）       |
| 浏览器 E2E `npm run test:e2e`（Playwright + Chromium） | **5 passed**（27.3s，串行）                           |
| 依赖漏洞审计 `npm run security`                        | 本次复跑**失败**（registry 502），见 §2.1             |
| 生产构建 `npm run build`                               | 通过（`✓ built in 6.43s`，js 1,133 kB / gzip 379 kB） |

### 2.1 依赖审计：一次通过 + 一次网络失败

本工作包内 `npm run security` 跑过一次成功、一次失败，两次都记在这里：

| 时间点         | 结果                                                                                                              |
| -------------- | ----------------------------------------------------------------------------------------------------------------- |
| 实现完成时     | **`found 0 vulnerabilities`**（这是有效结论）                                                                     |
| 收尾复跑（×3） | `npm error audit endpoint returned an error`：`502 Bad Gateway` + `upstream connect failed: connection timed out` |

失败的不是审计结果，是 registry 的审计端点——本环境此前两个工作包也撞过同样的网络问题。**为了不把「网络挂了」写成「没有问题」，补两条可离线核对的证据**：

- `npm run security` 是 `npm audit --audit-level=high --omit=dev`，**只看生产依赖**。
- 本工作包的生产依赖集合**没有变化**：根 `package.json` 的 `dependencies` 仍为 `{}`；唯一新增的依赖是 `@playwright/test@^1.65.2`，在 `devDependencies` 里；`packages/identity/package.json` 只改了 `exports` 字段（`./browser` 指向新文件），`dependencies` 一字未动。

所以那次 `found 0 vulnerabilities` 覆盖的正是当前这棵生产依赖树。CI 会在网络正常时重新验证这件事（`.github/workflows/ci.yml` 里 `security` 是独立步骤）。

逐文件测试分布（`vitest --reporter=json` 原始输出）：

```
  16 apps/sync-server/src/server.test.ts
  15 packages/feeds/src/parse.test.ts
  15 packages/crypto/src/crypto.test.ts
  14 tests/sync-e2ee.test.ts
  13 packages/identity/src/identity.test.ts
  13 packages/sync/src/merge.test.ts
  13 tests/sync-two-devices.test.ts
  11 packages/identity/src/vault-crypto.test.ts   ← 新增文件
  11 packages/sync/src/protocol.test.ts
  10 packages/connectors/src/index.test.ts
  10 packages/core/src/entities.test.ts
  10 packages/sync/src/hlc.test.ts
   8 packages/core/src/order-key.test.ts
   5 packages/core/src/ids.test.ts
   5 packages/crypto/src/codec.test.ts
  40 packages/db/src/store.test.ts
----
 209 total / 16 files
```

本工作包新增 16 个进程内测试 + 5 个浏览器测试：

| 文件                                         | 数量 | 覆盖                                                                                                                                                                                        |
| -------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/identity/src/vault-crypto.test.ts` | 11   | 往返、缺失返回 `null`、**密文里搜不到明文**、包裹密钥 `exportKey` 被拒、每次写入换 nonce、换密钥 → `decrypt-failed`、改名复用 → `decrypt-failed`、篡改、截断、删除、无 WebCrypto 时拒绝构造 |
| `apps/sync-server/src/server.test.ts`        | +3   | CORS 白名单回显 + `vary: origin`、陌生 origin 预检无 ACAO、允许 origin 的预检列出 DELETE                                                                                                    |
| `packages/db/src/store.test.ts`              | +2   | 迁移链到版本 2；**两台设备各自独立创建的关联能在合并后读成一条**                                                                                                                            |
| `tests/browser/sync.spec.ts`                 | 5    | 见 §4                                                                                                                                                                                       |

## 3. 基线核对（先验证再动手）

开工前重新核对，声明与事实一致：

| 声明                    | 实际                                                                  | 结论        |
| ----------------------- | --------------------------------------------------------------------- | ----------- |
| HEAD `7785ece`          | `git log` 一致，工作区干净                                            | ✅          |
| `npm run verify` 193    | 一致                                                                  | ✅          |
| `npm run test:sync` 107 | 一致                                                                  | ✅          |
| `npm run security` 0    | 一致                                                                  | ✅          |
| 两设备 E2E 已验证       | `tests/sync-two-devices.test.ts` 13 个场景全通过                      | ✅          |
| **Web UI 未接同步**     | Web 只有 7 个路由（home/notes/world/library/ai/connectors），无设置页 | ✅ 描述准确 |

核对时还发现一件声明里没写、但会直接决定接线成败的事：`apps/web/src/lib/db.ts` 用 `localStorage` 里一个**与同步身份无关的随机 id** 打开 `SqlStore`。`ops.device_id` 记的是操作作者设备，如果它和同步身份不一致，用户在本机写的每一次编辑都**永远推不上去**——同步会「成功」但什么也没传。接线第一件事是让同步身份拥有 store 的 device id，不是写界面。

## 4. 浏览器里真的做了什么

`tests/browser/sync.spec.ts` 跑在 Playwright + **Chromium 虚拟认证器**上，两个独立 browser context 模拟两台设备，中继服务是真实子进程（`node apps/sync-server/src/cli.ts`），WebAuthn 是真签名 + `@simplewebauthn/server` 真验签。

| #   | 场景              | 断言要点                                                                                                                                                                                  |
| --- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 建立账户          | 浏览器产生 passkey → 服务端验签通过 → 短语显示一次 → `localStorage` 里搜不到短语任一词 → **故意填错第 4 个词被拒** → 刷新后短语不再出现                                                   |
| 2   | 第二台设备加入    | 生成 `ABCD-2345` → 在 A 上批准 → B 领取密钥环 → 双向同步（A→B、B→A 都读到）→ 两台设备各看到 2 行设备                                                                                      |
| 3   | 撤销设备          | 就地确认区**原样显示"只保证未来"那段话** → 确认后 B 端收到 **403** 并显示「已被撤销」而不是"登录已失效"                                                                                   |
| 4   | 清数据 + 短语恢复 | `Storage.clearDataForOrigin(indexeddb,local_storage)` → 平台 passkey 幸存（凭据从 A 复制到 B，模拟系统钥匙串同步）→ passkey 登录 → 24 词恢复 → 读到轮换前写下的笔记 → A 端设备列表变 3 行 |
| 5   | 不可读 epoch 可见 | 直接往中继库塞一个 epoch 9 的批次 → 界面诊断面板显示 `unreadable-epochs = 9`                                                                                                              |

### 4.1 虚拟认证器验证了什么、没验证什么

| 能说                                           | 不能说                                 |
| ---------------------------------------------- | -------------------------------------- |
| 浏览器侧 WebAuthn JS API 调用序列正确          | 真实 Touch ID / Windows Hello 的行为   |
| 服务端对真实签名的验签、challenge 生命周期正确 | 厂商认证器的 attestation 策略          |
| 凭据在 origin 上的绑定、`rpId` 配置正确        | 跨设备 passkey（iCloud/Google）同步    |
| 撤销后 token 语义、UI 与服务器状态一致         | 硬件密钥（YubiKey）的 UV 位与 PIN 流程 |

虚拟认证器是 CTAP2 的规范实现，取代不了真机——但**它跑的是真实浏览器、真实 origin、真实 WebAuthn 栈**，比进程内软件认证器（上一工作包用的那个）更接近生产。

## 5. 这个工作包真正改动了行为的地方

前四条不是"顺手重构"，是浏览器把两台设备真跑起来之后才暴露的 bug；只有真实浏览器 + 两个 profile 才能撞到。

| #   | 问题                                                                           | 影响                                                                                                                                | 修复                                                              |
| --- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 1   | `sources` / `memberships` / `field_values` / `feed_items` 上有业务 UNIQUE 索引 | 两个全新 profile 都种了同一份示例 feed → 第二台设备同步时 `UNIQUE constraint failed`，**整个 `applyRemote` 事务回滚，同步彻底卡死** | 迁移 2 去掉四个业务唯一索引，改普通索引 + 应用层去重（ADR-0017）  |
| 2   | 笔记自动保存用新 patch **替换** 待发 patch                                     | 标题和正文在 600ms 防抖窗口内先后输入 → **标题静默丢失**                                                                            | 合并 pending patch                                                |
| 3   | `revokeDevice` 把 `token_hash` 置空                                            | 被撤销设备拿到 401 → 界面说"登录已失效，请重新登录"，把用户推向一个**永远无效的动作**                                               | 保留哈希，服务端据此回 403；两套同步测试的期望值同步从 401 改 403 |
| 4   | 设备列表只在挂载与批准时刷新                                                   | 第二台设备加入后，A 端看到的还是 1 台                                                                                               | 每次同步成功后都 `refreshDevices()`                               |
| 5   | 客户端一次请求上传全部密钥信封                                                 | 撤销次数多时超过服务端 20 条上限                                                                                                    | （上一工作包已修）`publishGrants` 按 10 条分块                    |
| 6   | `join code` 前端二次格式化                                                     | 服务端已返回 `ABCD-2345`，前端又插一次连字符 → 显示成 `AWC9--8EDZ`                                                                  | 原样渲染                                                          |

## 6. Web 密钥存储：结论

上一版 `PROJECT_STATUS` 把「私钥静态明文」列为最弱环节。本次把它收掉了**一半**：

| 项                     | 之前      | 现在                                                                            |
| ---------------------- | --------- | ------------------------------------------------------------------------------- |
| IndexedDB 里的私钥形态 | 明文 JSON | `[version][iv][AES-GCM 密文]`，AAD 绑定条目名                                   |
| 包裹密钥               | 无        | `extractable: false` 的 `CryptoKey`，只存在 IndexedDB，**`exportKey` 直接拒绝** |
| 每次写入               | —         | 新 12 字节随机 nonce                                                            |
| 字节被搬到另一个条目   | —         | AAD 不匹配 → `decrypt-failed`                                                   |
| 浏览器没有 WebCrypto   | —         | 构造即失败（`no-webcrypto`），**不降级为明文**                                  |

**边界必须说清楚**（`SECURITY.md` §5.2、ADR-0016）：不可导出 ≠ 不能用。运行在**同一 origin** 下的脚本（XSS、恶意扩展的 content script、被投毒的依赖）可以直接调用 `decrypt`，拿到明文；把整个浏览器 profile 目录拷走的人也一样，因为包裹密钥就在同一个 IndexedDB 里。它防的是**离线读取存储文件**这一类：磁盘镜像、备份、别人的 `indexeddb` 导出。**这不是 OS 钥匙串等级的防护**，本工作包没有、也不能声称达到。

## 7. 明确的未完成项

| 项                     | 状态   | 影响                                                           |
| ---------------------- | ------ | -------------------------------------------------------------- |
| 桌面外壳 + 系统钥匙串  | 未开始 | 风险 1 只收掉一半；钥匙串才是终点（ADR-0016 已指明方向）       |
| 硬件认证器自动化       | 未做   | 虚拟认证器验不了真机 UV / attestation（§4.1）                  |
| 撤销后历史重加密       | 未实现 | 被撤销设备已下载数据收不回（`SECURITY.md` §6.1），界面上明说了 |
| 口令包裹的 vault       | 未做   | 目前无法用「用户额外记得的一个口令」加固，见 ADR-0016 被否方案 |
| 服务端限流 / 配额      | 未实现 | 公网部署前必须在代理层补                                       |
| 附件分块 / 断点续传    | 未实现 | 大文件弱网整体重传；上限 32 MB                                 |
| 附件字节备份           | 未实现 | 备份只覆盖数据库，附件目录要一起复制                           |
| op log 压缩 / 墓碑清理 | 未实现 | 长期离线设备首次同步批次偏大                                   |
| 正文同字段冲突副本     | 未实现 | 正文仍会二选一                                                 |
| 多人共享空间           | 未实现 | `Membership` 目前是单用户语义                                  |
| 推送式同步             | 未实现 | 靠 5s 轮询 + 脏标记，最坏 5s 延迟                              |
| 账户切换 / 登出        | 未实现 | 一个浏览器 profile 只能接一个账户，界面未提供脱离入口          |

## 8. 关键取舍

| 决策                                                        | ADR      |
| ----------------------------------------------------------- | -------- |
| 批次级 E2EE + AAD 绑定路由元数据；epoch0 派生、epoch≥1 随机 | 0011     |
| 单进程 + SQLite 的搬运工服务，服务端零密码学                | 0012     |
| 附件地址 = HMAC(空间密钥, sha256)，双重完整性校验           | 0013     |
| 短码入网 + 封装修封 + 撤销即轮换（加入时交付整个密钥环）    | 0014     |
| 备份 = 一份 SQLite 字节，不含密钥与 token                   | 0015     |
| **Web 密钥：AES-GCM 包裹 + 不可导出密钥，明确不防同源脚本** | **0016** |
| **业务唯一性归应用层，数据库不建业务 UNIQUE**               | **0017** |

## 9. 已知风险

1. **同源脚本可解密**：XSS / 恶意扩展 = 全量明文。这是 Web 平台的硬边界（`SECURITY.md` §5.2）。
2. **本地数据库本身是明文**：备份文件的安全等级等于存放位置。
3. **恢复短语是单点**：丢了不可恢复；当前也没有"重新生成短语"流程。
4. **服务端元数据**：设备数、写入频率、数据量可见。
5. **`node:sqlite` experimental**：Node 升级可能需要适配。
6. **单点服务**：同步服务挂了多设备不收敛（本地完全可用）。
7. **撤销只断未来**：已下载内容收不回。
8. **虚拟认证器 ≠ 真机**：CI 绿灯不代表 Touch ID 路径已验（§4.1）。

## 10. 下一步（按优先级）

1. **桌面外壳（Tauri）**：把 `SecretVault` 接到系统钥匙串，风险 1 才真正关掉。ADR-0016 的方向已定。
2. **推送式同步**：SSE 或长轮询，替掉 5s 轮询（当前最坏延迟 5s，切换设备时能感觉到）。
3. **账户脱离 / 切换**：现在接上就出不去，卸载数据得靠清站点数据——这是产品的缺口。
4. **附件分块上传** + 摘要进元数据 op。
5. **正文冲突副本**：把败方版本落成 `conflict copy` Node。
6. **服务端运维补齐**：限流、配额、指标。
7. **真机 passkey 抽检**：手动在 macOS / Windows 各跑一次，补 §4.1 的空白。
