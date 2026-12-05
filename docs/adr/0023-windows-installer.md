# ADR-0023 — Windows 安装包：NSIS per-user，卸载保留数据

- 状态：已接受（2026-12-05）
- 关联：`docs/DESKTOP.md` §3、`docs/SECURITY.md` §11、`apps/desktop/scripts/{package,lifecycle,bundle-config,bundle-artifact}.mjs`

## 背景

桌面外壳、钥匙串、加密密钥库、原子写与 IPC 都已经跑通，但交付物只有一个 6.9 MB 的
`stream-desktop.exe`：没有卸载器、没有 Add/Remove Programs 条目、没有快捷方式、没有升级路径。
把 exe 复制到桌面在功能上"能跑"，但它不是安装。

三个约束决定了方案：

1. **目标用户没有管理员权限**（本机也没有）。per-machine 安装会要求 UAC，等于把产品挡在门外。
2. **用户数据在 `%APPDATA%\app.stream.desktop`，根密钥在凭据管理器**。安装/卸载/升级都必须
   明确各自的语义，否则"卸载后数据没了"或"重装后多出第二台设备"是必然发生的。
3. **数据库迁移是单向的**（`migrate()` 只应用 `version > user_version` 的迁移）。

## 决策

1. **用 Tauri 官方 bundler 产出 NSIS x64 安装包**，不自己拼 `.nsi`。安装/升级/卸载脚本由
   `tauri-bundler` 生成，版本差异由官方模板处理。
2. **`installMode: "currentUser"`**（`RequestExecutionLevel user`）：装到
   `%LOCALAPPDATA%\Stream`，ARP 写 `HKCU`，快捷方式在用户开始菜单/桌面。**不弹 UAC**。
   不提供 `perMachine`，也不提供 `both`。
3. **`allowDowngrades: false`**：低版本安装器直接拒绝并提示，退出码非 0。
   理由：旧代码打开新库会静默跳过迁移，按不认识的 schema 读写。
4. **卸载只删程序**：安装目录、快捷方式、`HKCU` ARP 项。**不删** `%APPDATA%\app.stream.desktop`，
   **不删** `vault-key.stream.desktop`。只有显式 `/DELETEAPPDATA` 才删数据。
5. **WebView2 运行时用 `downloadBootstrapper`**（`silent: true`）：机器已有运行时时不联网；
   没有时才从 Microsoft 下载。不把 130 MB 运行时塞进安装包。
6. **工具链按源码固定哈希校验**：NSIS 3.13 zip 的 SHA-1 与插件 0.6.1 zip 的 SHA-256 取自
   `tauri-bundler` 源码常量，构建时逐个校验。

## 理由

**为什么是 NSIS 而不是 MSI/MSIX。** MSI 需要 WiX 工具链（同样要联网获取），且 per-user MSI 的
卸载/升级语义更容易踩坑；MSIX 需要签名证书才能安装，而本阶段明确不买证书。NSIS 是 Tauri 的
默认目标，per-user 安装不需要管理员，脚本可审计（`installer.nsi` 就在 bundler 源码里）。

**为什么卸载不删数据。** 卸载器删数据看起来"干净"，但它让一次误操作变成不可逆的数据丢失，
而用户的账户还在服务端、恢复短语还在纸上——真正需要清除时，用户应该明确地做（`DESKTOP.md`
§3.6 的三步），而不是在卸载向导里顺手勾一个默认选中的复选框。

**为什么禁止降级。** `migrate()` 的语义是"只向前"。允许降级等于允许旧二进制读新 schema：
轻则功能异常，重则写入破坏性数据。Tauri 默认 `allowDowngrades: true`，所以这是显式收紧，
不是默认行为。

**为什么版本 0.1.1 用 `--config` 覆盖而不是改仓库版本。** 升级测试需要两个版本同时存在。
仓库的 `tauri.conf.json` 应当始终描述"要发布的那个版本"，测试版本是构建参数，不是产品状态。

## 后果

- 安装不需要管理员；代价是程序目录位于用户可写范围，同用户进程可修改它（不是提权，但也不是
  完整性保护）。见 `SECURITY.md` §11.1。
- 卸载后重装会复用同一数据库、同一根密钥、同一设备身份（96 项断言里覆盖）。
- 没有 WebView2 且离线的机器装不上：安装器会尝试下载而失败并中止，不是静默半装。
- 未签名：SmartScreen 会拦一次；安装包 SHA-256 是唯一可核对的东西。
- 安装包**不保证逐字节可复现**（NSIS 写入构建时间），本阶段不做 `SOURCE_DATE_EPOCH` 验证。

## 未解决

- **代码签名**：需要 OV/EV 证书（付费），本阶段不购买，也不假设已有。方案见 `ROADMAP.md`。
- **自动更新**：`tauri-plugin-updater` 未接入；升级目前靠用户重跑安装包。
- **安装后应用内的同步握手**：没有中继账户，WebView2 也没有可用自动化通道，因此安装包这一层
  没有验证同步；同步由浏览器 E2E 与进程级 E2E 覆盖。
- **x86 / arm64**：只做了 x64。
- **逐字节可复现**：未验证，不应对外声称。
