# 本地小模型下载与启动排障（2026-12-15）

## 现象

- 模型页显示「下载中 / Downloading」很久，或下载完显示「运行中」但聊天时模型只会重复输出乱码（如「下学期下学期…」）。
- 重启后 provider 地址仍指向旧端口，聊天调用失败。

## 根因（本次实测确认）

1. **权重损坏**：D 盘上的 `Nanbeige4.3-3B-Uncensored-Q4_K_M.gguf` 大小正确（2,574,808,256 字节），但 SHA256 为 `fcc3e8ea…`，与 Hugging Face LFS 公布的 `d93feb61…` 不一致；文件在 422 MB 附近存在约 9 MB 的零字节空洞。llama-server 能加载这种文件，但输出退化成重复 token。
2. **下载器并发竞争**：`LocalModelManager.ensure()` 没有并发保护。App 启动时的 `autoStartLocalModelIfConfigured()`、首启向导里的 `localModelEnsure()` 和用户点击「启动本地模型」可能同时执行，两个下载流写同一个 `.part` 文件导致损坏。
3. **断点续传未校验 Content-Range**：服务器返回 206 但起始偏移不匹配时仍按追加写入；出错时写流未完全关闭就进入重试。
4. **端口漂移**：llama-server 每次启动用随机端口，`openclaw.json` 里的 `workflow-local` baseUrl 随之变化；回放/重调参（retune）后未同步，且界面不会在 provider 写入后刷新模型列表。

## 修复（0.6.1）

- `electron/local-model/manager.ts`
  - `ensure()` 合并并发调用，共享同一个进行中的 Promise；已 ready 且健康检查通过时直接返回，不重启。
  - 下载模型前从 Hugging Face API 取 LFS `sha256`；下载完成后校验 SHA256 + GGUF 文件头（`GGUF` 魔数），不一致则删除并从头重下（最多 5 次）。
  - 已有模型文件首次使用前也做一次 SHA256 校验（通过后写 `<file>.verified` 标记，之后秒过）；损坏的旧文件自动重新下载。
  - 206 响应必须匹配请求的起始偏移，否则丢弃 `.part` 从 0 重下；写入流 `close` 后才 resolve/reject，避免重试竞态。
  - 本地服务端口固定从 `51888` 起选空闲端口（重试/retune 顺延），provider URL 跨重启稳定；`retune()` 后同步写回 `openclaw.json`。
  - 下载/解压阶段状态文案区分 runtime、CUDA runtime、权重。
- `register-local-model-handlers.ts` / `preload.ts` / `store.ts`：provider 写入后广播 `local-model:provider-ready`，模型选择器与 Models 页立即刷新，无需重启 App。
- `LocalModelPanel.tsx`：显示下载百分比；运行中提示可在「聊天」页模型选择器选择 `workflow-local`。
- `Dashboard.tsx`：选中 `workflow-local` 时 `chatSend` 的 `thinkingLevel` 改为 `off`（此前固定发送本地配置里的 `low`，网关每次都会拒绝：`Thinking level "low" is not supported ... Use one of: off, ultra.`）。
- `tuner.ts`：llama-server 启动参数增加 `--chat-template-kwargs {"enable_thinking":false}`（provider 声明 `reasoning: false`）。此前 Nanbeige 模板默认开启思考，回答全部落在 `reasoning_content`、`content` 为空；关闭后正常输出在 `content`。小模型（≤6 GB）在显存 ≥6 GB 时上下文下限提升到 32768（CPU 机器为 16384），因为 OpenClaw 的 Agent 基础提示词（工具 + 技能 + 记忆召回）即使最小工具集也有约 14–19k tokens，而预算只有窗口的 75%，16384 会直接触发 context overflow / 压缩循环。8 GB 显卡上 32k KV cache 会占满显存导致首次回复较慢（约 1–2 分钟），16 GB 以上显卡正常。
- `tuner.ts`：GPU 启动参数增加 `-fa on -ctk q8_0 -ctv q8_0`（Flash Attention + q8 KV cache）。实测 32k 上下文的显存占用从 ~7.7 GB 降到 ~5.6 GB，9048 token 的 prompt eval 从 ~90 tok/s 提升到 ~1658 tok/s（8 GB RTX 5060 Laptop 上首次本地模型 Agent 回复从数分钟降到数秒）。本地模型作为主模型时，`syncToOpenClaw()` 与主进程 `writeLocalProvider()` 都会把 `tools.profile` 设为 `minimal`（仅保留 exec 与 Awareness 工具），把首答 prompt 从约 25k tokens 降到可放进 16k 窗口的范围；`writeLocalProvider()` 同时写 `thinkingDefault: "off"`，自动启动路径也无需依赖渲染层同步。
- `store.ts`：`syncToOpenClaw()` 不再丢弃 `workflow-local` provider（带固定 `apiKey: "local"`、`api: "openai-completions"`，保留模型 `contextWindow`）；切换模型后本地模型仍可用。动态 provider 在模型选择器中显示为「本地模型 · WorkFlow Local」，且 `needsKey: false`，可直接选中使用，不再被引导去配置 API Key。选中本地模型时 `agents.defaults.thinkingDefault` 写为 `off`（OpenClaw 对不支持 thinking 级别的模型只接受 `off`/`ultra`，否则聊天会报 `Thinking level "low" is not supported`）。
- 新增单测 `src/test/local-model-download.test.ts`：覆盖正常下载、Range 不匹配回退、正确续传、校验失败自动重下、持续校验失败报错。

## 验证

- 删除/识别损坏文件后自动重下，`sha256` 与上游一致，llama-server `/v1/chat/completions` 返回正常文本而非重复乱码。
- 本地单测 42 项通过（local-model、local-model-download、workflow-recorder、workflow-replay）。

## 手动修复旧版本（0.6.0 用户）

删除以下任一损坏权重后点击「重新检测」即可重新下载（新版会自动校验并重下）：

- `%APPDATA%\workflow-desktop\local-model\models\Nanbeige4.3-3B-Uncensored-Q4_K_M.gguf`
- `D:\WorkFlowData\local-model\models\Nanbeige4.3-3B-Uncensored-Q4_K_M.gguf`（C 盘空间不足时数据目录会自动迁到其他盘）
