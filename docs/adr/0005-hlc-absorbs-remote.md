# ADR-0005 — HLC 吸收远端时钟

- 状态：已接受
- 日期：2026-12-03

## 背景

设备时钟不可信：用户手动改时间、NTP 回拨、设备从休眠恢复。若直接用 `Date.now()` 排序，一台时钟快一天的设备会永远赢下冲突，且它的写入会排到未来。

## 决策

1. `HlcClock.receive(remote)` 在每次应用远端 op 前被调用：本地 `wall = max(local.wall, remote.wall)`，若相等则 `counter = max(local.counter, remote.counter)`。
2. 之后的本机写入一定排在已知历史之后（`tick()` 保证严格大于上一个值）。
3. HLC 的最后一个值持久化在 `meta.hlc.last`，重启后 `observe()` 恢复，不会倒退。
4. 排序使用编码字符串的字典序（`wall` 高位在前），避免每次比较都解析。

## 考虑的替代方案

| 方案               | 否决原因                                         |
| ------------------ | ------------------------------------------------ |
| 纯物理时间戳       | 时钟回拨即乱序                                   |
| 纯 Lamport 计数    | 无法近实时排序，长离线设备计数落后却可能「更新」 |
| 服务端分配序列号   | 离线不可用                                       |
| 无时钟、靠因果向量 | 需要为每个冲突做用户裁决；元数据层面过重         |

## 后果

- 正面：时钟快一天或慢一天的设备都收敛到相同结果（有测试）。
- 负面：吸收远端后，本地时钟可能被推到未来；HLC 编码中 `counter` 只 16 位，同一毫秒内超过 65535 次写入需要进位上溢（已按 HLC 规范处理）。
- 负面：HLC 不代表真实时间，只用于排序；UI 显示时间用 `createdAt/updatedAt`。

## 验证

- `adopts a remote clock and stays ahead of it`
- `never goes backwards when the wall clock jumps back`
- `restores a persisted value without regressing`
- `remains deterministic when one device clock is a day ahead`
