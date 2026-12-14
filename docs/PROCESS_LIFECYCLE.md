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

### 2.4 启动阶段不再误杀正在迁移的 Gateway

OpenClaw 2026.12 在绑定 18789 之前会先做状态迁移、加载 80+ 插件；实测首次绑定需要 **65 秒**。之前启动逻辑有两个问题：

- 端口 46 秒没起来就判断“插件加载失败”，提前退出等待。
- 退出等待后执行 `killZombieGatewayProcesses()`，把仍在迁移的 Gateway 杀掉，留下 `gateway.state.lock`，下一个 Gateway 又被锁挡住，于是日志反复出现
  `Plugin source receipt was not recorded ... offline maintenance`。

修复：

- 用户会话 Gateway 等待上限从 90 秒提到 **120 秒**；只在**自己启动的子进程已退出**时提前结束，不再按“端口关闭时长”判断。
- 僵尸 Gateway 清理只处理**创建超过 3 分钟**的进程；3 分钟内的 Gateway 视为“仍在启动”，不杀。
- 如果 120 秒后子进程仍活着但没绑定端口，返回“仍在启动”，不再落入 service 安装路径去拉第二个 Gateway。
- 冷却时间只在子进程仍存活时生效；进程已退出则允许下一次重试重新 spawn。
- 内存 daemon 不再和 Gateway 并行抢状态库：先让 Gateway 就绪，再启动 daemon；node host 改为后台初始化。
- Gateway WebSocket 客户端协议上限从 3 提到 4，兼容 OpenClaw 2026.12 的 protocol 4 握手（之前会出现 `protocol mismatch`，WS 一直连不上）。
- `openclaw approvals set` 迁移超时从 20 秒提到 45 秒，避免慢机器上迁移被中断。

### 2.5 终端窗口彻底隐藏（npm/cmd 闪窗）

用户不需要登录、也没有打开终端，但 npm/cmd 窗口仍会一闪而过。根因有两层：

1. Windows 上 `detached: true` 会给控制台子进程创建新的 console window；只加 `windowsHide` 不够。
2. `windowsHide` 只作用于 WorkFlow 直接 spawn 的第一个进程。OpenClaw/npm 自己再 spawn 的 `cmd`/`node` 默认 `windowsHide: false`，于是 npm 的孙子进程继续闪窗。

修复：

- 所有 Windows 后台 spawn 去掉 `detached: true`（Gateway、memory daemon、watchdog、gateway restart、node host）。这些进程本来就用 `unref()` 保活，不依赖 detached。
- 新增 `resources/hide-console.cjs` 预加载脚本，patch `spawn`/`spawnSync`/`fork`/`exec`/`execSync`/`execFile`/`execFileSync`，在 Windows 上强制 `windowsHide: true` 并关闭 `detached`。
- 通过 `NODE_OPTIONS=--require <hide-console.cjs>` 注入到所有 OpenClaw / npm / npx / memory daemon 子进程；NODE_OPTIONS 会被这些进程的孙子进程继承，所以 npm → cmd → node 整条链都不再创建可见窗口。
- Electron 主进程启动时也安装同样的 child_process patch，覆盖所有漏传 `windowsHide` 的调用。
- `afterPack` 会把 `hide-console.cjs` 放进 `resources/runtime/`，打包后路径固定。

### 2.6 启动顺序：先 Gateway，后所有 CLI 重活

之前启动时并行跑这些任务，每个都要加载 80+ 插件（约 500 MB）：

- `openclaw gateway status`（Windows stale-listener 检测）
- CLI / Gateway 版本检查
- node host 状态检查与安装
- `openclaw channels list` 预热
- schema 预热
- 本地模型启动

结果 Gateway 自己要和 3–5 个 CLI 抢 CPU/磁盘/状态库，首次绑定被拖到 2 分钟以上，看起来就是“反复开 OpenClaw”。

现在：

- Windows stale-listener 检测改为 `netstat` 端口 owner + `taskkill`，不再跑 `gateway status` CLI。
- 冷启动时如果没有端口 owner，不再做 15 秒空等，直接 spawn Gateway。
- 版本检查、node host、channels list、schema 预热、本地模型全部进入 `onGatewayReady()` 队列，等 Gateway WebSocket 真正连上后再执行。
- 渠道 worker 只在 Gateway WS 就绪后启动；删除了 45 秒固定定时器。
- `gatewayHasStackSize` 不再每次启动重置，避免每次启动都强制重启一个本来健康的 Gateway。
- WS 客户端改用 `gateway-client` + `backend`，不再伪装成浏览器 Control UI，也不发送 `Origin`。这样在 loopback + shared token 下走 OpenClaw 的 local backend 自配对路径，不需要设备身份；协议声明为 3–4，自动协商到 4。
- 新增 `recover-gateway-lock.mjs`：在启动 Gateway 前调用 OpenClaw 自己的 lock recovery，清理被强杀进程留下的 state lease。之前这个 lease 会让 `process.bootstrap` 空等 **146 秒**；清理后同一台机器实测 **56 秒**绑定端口。

## 3. 实测

- 启动自包含包（Windows，已有 80+ 插件、5 个 agent 的机器）：
  - `recover-gateway-lock.mjs` 清理了 3 个残留 lease
  - Gateway 端口在 **37.9 秒**绑定
  - WebSocket 在 **43.3 秒**连接，**第 1 次尝试成功**
  - 没有再出现 `protocol mismatch` / `Plugin source receipt was not recorded` / `offline maintenance`
- 终端窗口监视器（50ms 轮询 `ConsoleWindowClass` / `CASCADIA_HOSTING_WINDOW_CLASS` / `PseudoConsoleWindow`，带基线过滤）：
  - 启动、Gateway 加载、渠道 worker、daemon 安装过程 **没有新增可见 console 窗口**
- 通过主进程 inspector 执行 `app.quit()`：
  - App 退出后 `openclaw` / `@awareness.market/local` 进程数为 **0**
  - 没有残留 node/cmd 子进程

## 4. 已知问题

- WhatsApp worker 在 Gateway WS 就绪后延迟 30 秒启动；未登录 WhatsApp 时 worker 仍可能退出（正常，等待用户在 Channels 页面扫码）。
- memory daemon 在 Gateway 就绪后才开始安装/启动；首次安装依赖网络，可能比 Gateway 晚几分钟。它不阻塞聊天。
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
