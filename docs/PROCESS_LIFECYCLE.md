# WorkFlow 进程生命周期与窗口可见性

> 2026-12-14 排查记录。目标：不重复拉起 OpenClaw，不弹终端窗口，退出后不留僵尸进程。

## 1. 为什么看起来一直在开 OpenClaw

OpenClaw 的 CLI 每次启动都会加载全部插件，`node openclaw.mjs ...` 会以新的 node 进程出现。启动阶段实际会跑：

- `openclaw --version`
- `openclaw node status`
- `openclaw channels list`
- `openclaw gateway status --json`
- `openclaw config schema`
- `openclaw channels login --channel whatsapp/signal/openclaw-weixin`（长驻 worker）

这些不是多个 Gateway，而是 CLI / 插件加载 / 渠道 worker。之前每次 CLI 都是 500 MB 左右的进程，所以看起来像“反复打开”。

## 2. 已修复

### 2.1 终端窗口

- `daemon-watchdog` 的 `netstat`/`taskkill` 是 `cmd.exe` 子进程，之前没有 `windowsHide`。它每 60 秒可能闪一个终端窗口。
  - 现在所有 `cmd.exe`/`powershell`/`taskkill` 都加 `windowsHide: true`。
- `runSpawn` 在 Windows 上强制 `windowsHide: true`，调用方不能覆盖。
- 启动、安装、渠道登录、daemon 重启、gateway 启动全部走隐藏路径。
- 启动后的实测：新出现的 `node.exe` / `cmd.exe` 进程 `MainWindowTitle` 均为空。

### 2.2 重复 Gateway / 重复 daemon

- `startGatewayInUserSession` 改成**单飞**（single-flight）：同一时刻只允许一个启动流程。
- 用户会话 Gateway 重启冷却从 **15 秒**提到 **60 秒**。
- Gateway 连续失败时指数退避：1 分钟 → 2 分钟 → 4 分钟 → 8 分钟 → 最多 10 分钟，避免无限重启。
- 健康监控启动修复前会检查是否已有 prebinding Gateway，避免“插件还在加载就再拉一个 `--force`”。
- 本地 memory daemon 启动加 in-flight 去重；watchdog 在重启前先检测 `@awareness.market/local` 进程，已经存在就不重复 spawn。

### 2.3 退出时清理

- 记录本 App 启动的 Gateway 子进程 PID。
- `before-quit` 现在会阻止退出直到清理完成（最多 4 秒），然后 `app.quit()`。
- 同步 `taskkill /F /T` 杀 Gateway 树；同步 PowerShell 扫描并 tree-kill 所有 `openclaw.mjs` / `@awareness.market/local` 进程；再异步兜底。
- 所有清理命令都 `windowsHide: true`。

## 3. 实测

- 启动自包含包，观察 60 秒：
  - 新出现 4 个 OpenClaw 相关进程（`channels list`、WhatsApp worker、2 个 worker 子进程）
  - 没有重复 gateway，没有重复 npx daemon
  - 所有进程 `MainWindowTitle` 为空
- 通过主进程 inspector 执行 `app.quit()`：
  - App 退出后 `openclaw` / `@awareness.market/local` 进程数为 **0**
  - 没有残留 node/cmd 子进程

## 4. 已知问题

- 当前配置里 WhatsApp worker 会因 OpenClaw 插件回执错误退出：
  `Plugin source receipt was not recorded ... run openclaw doctor --fix`
  这不是进程泄漏，但会让渠道反复重连；需要修 OpenClaw 插件状态或暂时关闭 WhatsApp。
- 如果用户手动在外部终端跑 OpenClaw，App 退出时的 orphan sweep 也会清掉它；这是“无僵尸”优先的取舍。

## 5. 验证命令

```powershell
# 查看当前 OpenClaw 进程
Get-CimInstance Win32_Process |
  Where-Object { $_.CommandLine -match 'openclaw|@awareness.market/local' } |
  Select-Object ProcessId,ParentProcessId,Name,CommandLine
```

```powershell
# 退出后应为空
Get-CimInstance Win32_Process |
  Where-Object { $_.CommandLine -match 'openclaw|@awareness.market/local' }
```
