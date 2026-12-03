# DESKTOP.md — 桌面外壳（Tauri 2）

> 面向：构建、发布或改这个桌面端的人。产品与同步语义在 `docs/PRODUCT.md` / `docs/SYNC.md`，
> 威胁模型在 `docs/SECURITY.md`，界面在 `docs/WEB_SYNC.md`。

## 1. 它是什么，不是什么

桌面端**不是**把网页塞进窗口。它是同一个应用多出来的两件能力：**系统钥匙串**与**真实文件系统**。

| 项                              | Web                                          | Desktop                                   |
| ------------------------------- | -------------------------------------------- | ----------------------------------------- |
| UI / 领域模型 / 同步 / 存储逻辑 | 共享                                         | **同一份代码**                            |
| 设备密钥                        | 被不可导出密钥包裹后存 IndexedDB（ADR-0016） | **Windows 凭据管理器**（ADR-0020）        |
| 数据库                          | WASM SQLite + IndexedDB 快照                 | 同一驱动 + 原子写入的本机文件（ADR-0019） |
| 备份落点                        | 浏览器下载目录                               | 原生「另存为」对话框                      |

只有这两个差异被抽象成 `AppPlatform`（`apps/web/src/platform/types.ts`）。窗口、托盘、菜单这些**没有**进 TypeScript 接口——它们没有产品语义，不随实现变化。

## 2. 构建

### 2.1 前置

| 依赖                             | 说明                                                     |
| -------------------------------- | -------------------------------------------------------- |
| Rust（`x86_64-pc-windows-msvc`） | 通过 [rustup.rs](https://rustup.rs) 安装，默认工具链即可 |
| Visual Studio Build Tools        | 勾选「使用 C++ 的桌面开发」（含 MSVC 与 Windows SDK）    |
| WebView2 运行时                  | Windows 11 自带；本机已装 153.0.4234.32                  |
| 磁盘                             | `target/` + 工具链约需 6–8 GB                            |

### 2.2 命令

```bash
npm install
npm run desktop:dev      # 开发：Vite 5173 + 原生窗口，热更新
npm run desktop:build    # 正式构建
npm run desktop:icons    # 从代码重新生成图标
```

产物：

```
apps/desktop/src-tauri/target/release/stream-desktop.exe
apps/desktop/src-tauri/target/release/bundle/nsis/Stream_0.1.0_x64-setup.exe
```

`beforeBuildCommand` 会先构建 `@stream/web`，`frontendDist` 指向 `apps/web/dist`。
**一个 `dist/` 同时服务两种形态**：运行时靠 `__TAURI_INTERNALS__` 是否存在来选择平台实现。

### 2.3 本机未完成的部分

写入这份文档时，这台机器**没有 Rust、没有 MSVC、没有 Windows SDK，且非管理员**，
实测带宽 70–160 KB/s、磁盘剩余 6.8 GB。因此：

- `apps/desktop/src-tauri` 的 Rust 代码**从未编译过**；
- 没有产生任何 `.exe`；
- 钥匙串的真机存取与权限边界**未验证**。

`cargo check` 一旦能跑，第一件事应当是验证 `storage.rs` 的错误分类与 `keyring` 版本的
特征名（`windows-native`），这两处是最可能因版本差异而需要调整的地方。

## 3. Rust 侧只有七个命令

```
data_dir()                       -> String          数据目录绝对路径
db_load()                        -> Option<String>  数据库（base64），首次启动为 null
db_save(data)                    -> ()              原子替换数据库文件
keychain_get(name)               -> Option<String>  缺失返回 null，失败抛错
keychain_set(name, secret)       -> ()
keychain_delete(name)            -> ()
save_backup(name, data)          -> Option<String>  用户取消返回 null
```

**没有第八个命令**。任何业务规则出现在 Rust 里，就意味着 Web 与 Desktop 会开始分叉。

错误一律是 `{ code, message }`，`code ∈ unavailable | denied | corrupt | foreign-profile | io`。
`message` 永远不含密钥内容。

## 4. 数据布局

```
%APPDATA%\app.stream.desktop\
  stream.sqlite        当前数据库（原子替换：先写 stream.tmp，再 rename）
  stream.tmp           写入过程中的临时文件，正常情况下不存在
```

刻意**没有** `vault.json` 之类的文件：密钥在凭据管理器里，不在数据目录里。
把数据目录整个拷到另一台机器，得到的是数据库（本来就明文，见 `SECURITY.md` §5.3）
和一堆解不开的凭据引用——但**不是**密钥。

### 4.1 异常退出后怎么恢复

写入是「临时文件 → `sync_all` → `rename`」。任何一次崩溃只会留下：
旧数据库完好，或新数据库完好，或一个多余的 `.tmp`（下次写入覆盖）。

没有 WAL，所以不存在「热日志需要回滚」的状态。代价是每次持久化都要写整库，
这也是 ADR-0019 把原生驱动列为下一步的原因。

## 5. 单实例

`tauri-plugin-single-instance` 在启动时抢锁；第二次启动不建窗口，而是把已有窗口
`unminimize` + `setFocus`。这不是体验优化：**两个进程写同一个 SQLite 文件**
是存储设计里唯一不能接受的状态。

## 6. CSP

```
default-src 'self'; script-src 'self' 'wasm-unsafe-eval';
style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;
connect-src 'self' ipc: http://ipc.localhost http://127.0.0.1:* http://localhost:*
```

两条理由：

1. `script-src` 没有 `unsafe-inline`、没有远端源。既然同源脚本能解开 vault
   （`SECURITY.md` §5.2），挡住脚本注入就是这一层唯一真正有效的防线。
2. `connect-src` 只放行回环地址。使用远端中继需要在这里加一行——**这是刻意的**，
   默认策略不为了兼容任意部署而放开。

`'wasm-unsafe-eval'` 是 sql.js 必需的；换成原生驱动后可以去掉。

## 7. 已知限制

| 项                                            | 影响                                                         |
| --------------------------------------------- | ------------------------------------------------------------ |
| 凭据管理器单条上限 2400 字节（系统上限 2560） | 反复撤销设备导致密钥环膨胀到极限时会明确报错，而不是静默截断 |
| 数据库整库读写                                | 库很大时每次修改都有可观 IO，见 ADR-0019                     |
| 设备名来自 User-Agent                         | 授权设备列表里显示「Windows · Edge」，不是机器名             |
| 无托盘 / 无开机自启                           | 产品未决定，故未实现                                         |
| 未签名                                        | 用户会看到 SmartScreen 提示；签名需要证书，不在本工作包内    |
