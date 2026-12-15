# WorkFlow 工作流录制与蒸馏（Workday Distiller）

> 目标：录制员工一天的真实操作，自动拆解成可复用的知识库、流程和 Agent，让“怎么做”变成“自动做”。
>
> 原则：本地优先、最小采集、可见可控、人类确认。不是做监控，是做能力沉淀。

## 1. 产品定义

输入：员工在电脑上的一天（窗口、点击、输入、浏览、文件、应用切换）。
输出：

1. **知识库文章**：这件事是什么、什么时候做、步骤、判断点、异常处理。
2. **流程定义**：结构化 JSON，可编辑、可版本化。
3. **可执行 Skill**：WorkFlow/OpenClaw 能直接调用的能力。
4. **Agent 草稿**：带触发条件、工具、校验和人工确认点的数字员工。

关键区别：不做“录屏回放”，做“语义级理解 + 可验证自动化”。

## 2. 核心原则

- **语义事件优先**：窗口、控件、点击目标、URL、文件、字段值；视频只作为证据，不存全量。
- **默认脱敏**：密码框、支付、身份证、聊天内容默认不采集；文本输入只保留字段语义。
- **员工可见可控**：托盘录制状态、暂停热键、时间线可查看/删除、应用/网站黑名单。
- **自动化必须可验证**：每个 Skill 先在影子模式跑，和录制结果对比，人工确认后才发布。
- **本地优先**：原始事件本地加密存储；蒸馏可使用本地模型，云端只上传脱敏后的步骤。
- **不做隐蔽监控**：录制必须显式开始、显式提示、可审计。

## 3. 采集层

### 3.1 事件类型

| 事件 | 采集方式 | 说明 |
| --- | --- | --- |
| 前台窗口切换 | Win32 `GetForegroundWindow` / macOS `NSWorkspace` | 进程名、窗口标题、开始/结束时间 |
| 控件树 | Windows UIAutomation / macOS Accessibility | 按钮、输入框、菜单、列表项、角色、名称、边界 |
| 鼠标 | 全局钩子 | 点击、双击、右键、拖拽、滚轮；命中控件 |
| 键盘 | 全局钩子 + 焦点控件 | 快捷键；普通输入只保留“字段被填写”，原文默认不落盘 |
| 剪贴板 | 监听 | 默认关闭或只记录类型/长度 |
| 文件 | 文件对话框、最近文件、应用事件 | 打开/保存/重命名/上传 |
| 浏览器 | 扩展或 DevTools 协议 | URL、标题、DOM 快照、表单字段语义 |
| 屏幕 | 点击触发截图 + 低频关键帧 | 用于视觉 grounding，不存全量视频 |
| 应用日志/API | 可选连接器 | 有 API 的系统优先走 API，降低 UI 依赖 |

### 3.2 采样策略

- 每次点击/快捷键：截一张当前窗口（可配置）。
- 无操作超过 N 秒：停止截图。
- 窗口切换：记录窗口元数据 + 可选截图。
- 每 30–60 秒：一张低分辨率关键帧，用于时间线预览。
- 所有截图本地加密，按天分桶，默认保留 7–30 天。

### 3.3 隐私与合规

- 密码框、支付页、银行、医疗、聊天类应用默认进入黑名单。
- 提供“隐私模式”：只记录应用/窗口/耗时，不记录内容和截图。
- 录制前展示采集范围，员工确认后开始。
- 员工可查看自己的时间线，可删除单条 episode 或整天数据。
- 管理员只能看到“已发布”的知识/Skill，不能直接浏览原始录屏。
- 符合 PIPL/公司制度：目的限定、最小必要、保存期限、访问审计。

## 4. 数据模型

```text
Session（一天）
  └─ Episode（一个任务，例如“处理客户退款”）
       ├─ Goal（目标）
       ├─ Preconditions（前置条件）
       ├─ Steps[]
       │    ├─ Action（点击/输入/切换/读取）
       │    ├─ Target（应用、窗口、控件选择器、bbox）
       │    ├─ Value（脱敏后的输入/输出）
       │    └─ Evidence（截图引用、UIA 快照）
       ├─ Decisions（判断点与分支）
       ├─ Exceptions（异常与处理）
       ├─ Outputs（产出物、系统状态）
       └─ Confidence（置信度）
```

Action 示例：

```json
{
  "ts": "2026-12-14T09:31:22.410+08:00",
  "app": "chrome.exe",
  "window": "客服后台 - 订单 #A1024",
  "url": "https://crm.example.com/orders/A1024",
  "action": "click",
  "target": {
    "role": "button",
    "name": "同意退款",
    "automationId": "refund-approve",
    "bbox": [812, 640, 96, 32]
  },
  "value": null,
  "screenshot": "blob://2026-12-14/093122-410.png"
}
```

## 5. 分割与理解

### 5.1 低层分割信号

- 空闲超过 2 分钟
- 窗口/应用大切换
- 文件保存、表单提交、消息发送
- 复制/粘贴大段内容
- 同一任务重复出现（如连续处理 10 个订单）

### 5.2 LLM 分割

把一天压缩成“时间线 + 关键截图 + 控件摘要”，让模型输出：

- episode 边界与标题
- 每个 episode 的目标、触发条件、前置条件
- 步骤序列与判断点
- 使用的系统/工具
- 产出与验收标准
- 可疑/缺失步骤（需要员工补充）

### 5.3 人工校正

时间线 UI 支持：

- 合并/拆分 episode
- 修改标题和目标
- 删除敏感步骤
- 标记“这是标准做法”/“这是例外”
- 一键“生成 Skill”

## 6. 蒸馏产物

### 6.1 知识库文章（SOP）

面向人：背景、触发、步骤、判断、异常、示例、负责人。

### 6.2 流程定义（JSON DSL）

面向系统：步骤、选择器、输入输出、分支、重试、人工确认点。

### 6.3 自动化实现

- **浏览器**：Playwright 脚本，优先用 `data-testid`/ARIA/文本选择器。
- **桌面**：Windows UIAutomation / macOS AX；必要时回退到图像匹配。
- **API**：如果录制中发现可替代的接口，优先生成 API 调用。
- **混合**：稳定步骤自动化，判断步骤交给 Agent + 人工确认。

### 6.4 Agent Skill

使用 WorkFlow 现有 skill 格式，包含：

- 触发词/定时/事件
- 输入参数与校验
- 工具与权限
- 步骤与分支
- 成功校验（对比录制的输出）
- 人工确认点
- 失败回滚

## 7. 生成与验证闭环

1. **草稿**：从 episode 生成 Skill 草稿。
2. **影子运行**：在沙箱/测试账号跑，不产生真实副作用。
3. **结果对比**：和录制中的输入/输出对比，计算差异。
4. **人工评审**：员工确认步骤、权限、异常处理。
5. **灰度发布**：先只读/建议模式，再自动执行。
6. **持续学习**：每次人工修正都回写知识库和选择器。

## 8. 系统架构

```text
┌──────────────── Capture Agent ────────────────┐
│ Win32 hooks + UIAutomation + screenshots      │
│ Browser extension (URL/DOM)                   │
└──────────────────┬────────────────────────────┘
                   │ encrypted local events
┌──────────────────▼────────────────────────────┐
│ Local Store: SQLite + encrypted blob store    │
│ Session / Episode / Step / Evidence           │
└──────────────────┬────────────────────────────┘
                   │ redacted timeline
┌──────────────────▼────────────────────────────┐
│ Segmenter + Distiller (local or cloud LLM)    │
│ SOP / Flow JSON / Selector candidates         │
└──────────────────┬────────────────────────────┘
                   │ review + edit
┌──────────────────▼────────────────────────────┐
│ Skill Compiler → WorkFlow Skill / Agent       │
│ Playwright / UIA / API adapters               │
└──────────────────┬────────────────────────────┘
                   │ shadow run + diff
┌──────────────────▼────────────────────────────┐
│ Runner + Validator + Approval + Audit         │
└───────────────────────────────────────────────┘
```

### 8.1 与 WorkFlow 现有能力结合

- 录制事件进入 **Awareness Memory**，成为团队知识库。
- 生成的 Skill 进入 WorkFlow 的技能库/市场。
- Agent 运行复用现有 Gateway、工具权限、审批、进程生命周期管理。
- 所有自动化执行都有日志、回放和撤销。

## 9. MVP 路线（建议 4–6 周）

### Phase 0：采集器 PoC（1 周）

- Windows：前台窗口、UIA 控件树、鼠标点击、快捷键、点击截图。
- 本地 SQLite + 加密截图。
- 简单时间线：按小时看应用切换和点击密度。

### Phase 1：Episode 分割 + SOP（1–2 周）

- 低层分割 + LLM 分割。
- 生成 episode 卡片：目标、步骤、系统、产出。
- 人工编辑/合并/删除。
- 导出 Markdown SOP。

### Phase 2：浏览器流程 → Playwright（1–2 周）

- 从 Chrome/Edge 录制 URL + DOM 快照。
- 生成 Playwright 脚本草稿。
- 影子运行 + 结果对比。
- 先支持 3 个高频流程（如订单处理、数据录入、报表下载）。

### Phase 3：桌面流程 → UIA + Agent Skill（1–2 周）

- Windows UIA 选择器生成。
- 生成 WorkFlow Skill 草稿。
- 人工确认点、异常分支、回滚。

### Phase 4：团队化（后续）

- 权限、分享、版本、审计。
- 团队知识库搜索。
- 自动化成功率看板。

## 10. 第一版明确不做

- 不做全量屏幕录像。
- 不做原始键盘内容记录。
- 不做隐蔽录制。
- 不自动发布未经人工确认的 Agent。
- 不承诺 100% 无人值守；先做“人机协同”。

## 11. 风险与对策

| 风险 | 对策 |
| --- | --- |
| 隐私/合规 | 本地优先、默认脱敏、员工可见、保留期、审计 |
| UI 选择器脆弱 | 多选择器策略、视觉回退、失败告警、自动修复 |
| Canvas/远程桌面/游戏 | 第一版不支持，标记为“仅知识库” |
| 数据量大 | 事件优先、截图压缩、按天分桶、自动清理 |
| 员工抵触 | 明确“沉淀能力而不是监控”、可暂停、可删除 |
| 自动化误操作 | 影子运行、人工确认、权限最小化、回滚 |

## 12. 成功指标

- 录制 → 可用 Skill 的转化率
- 影子运行通过率
- 自动执行成功率
- 平均人工修正次数
- 每个流程节省的时间
- 员工主动使用率（周活）

## 13. 下一步

1. 选定 1 个岗位、3 个高频流程做试点。
2. 先做 Windows 采集器 + 时间线，不做蒸馏。
3. 用人工方式标注 2–3 天数据，验证 episode 分割准确率。
4. 再接入 LLM 蒸馏和 Playwright 生成。
5. 用“建议模式”跑两周，收集修正数据后再开放自动执行。

## 14. 已实现 MVP（2026-12-14）

WorkFlow 桌面端已经接入第一版 Recorder：

- 左侧导航新增 **录制 / Record** 页面。
- Windows 采集器：全局鼠标点击、快捷键、文本输入事件（脱敏）、前台窗口切换、UIA 控件信息、点击截图。
- 隐私：密码框不采集 target 名称/截图；默认黑名单包含密码管理器、支付、银行；支持自定义黑名单。
- 本地存储：会话、事件 JSONL、截图、episodes、蒸馏产物。
- 自动切分：空闲、窗口切换、动作密度；内置常见流程模板（电商退款、发票、对账、商品上架、日报、CRM、IT 工单、入职）。
- 生成物：`sop.md`、`workflow.json`、`SKILL.md`；一键安装到 `~/.openclaw/skills/<slug>`。
- 所有 Skill 默认 `humanApproval: true`，不自动执行退款/付款等高风险动作。

当前限制（截至 0.6.0）：

- macOS 采集与回放适配器未实现（UI/数据模型已通用）。
- 选择器以 UIA role/name/automationId 为主，首次定位失败会在 2.5 秒内重试，尚无视觉回退。
- 浏览器流程的 Playwright 脚本生成仍在路线中；当前先用 UIA 回放覆盖可访问的桌面与浏览器控件。

## 15. DeepSeek Flash 语义蒸馏 + UIA 回放（2026-12-15，v0.6.1 开发中）

### 15.1 语义蒸馏（替代人评估）

- 点击「录制」→ 选中流程片段 →「生成」时，先调用 **DeepSeek Flash**（`deepseek-flash`，`thinking.disabled`）对 episode 做语义蒸馏；约 2–4 秒。
- 输入只包含脱敏后的步骤（action、description、app、window、控件 role/name/automationId），不含截图、不含输入原文。
- 输出并写入 `semantic.json`，同时生成：
  - `sop.md`：目标、前置条件、合并后的步骤、判断点、异常处理、验收标准、替代人评估。
  - `workflow.json`：结构化步骤（`click/type/key/scroll/wait/verify/branch`）、`target`、`value` 变量占位（如 `{{退款备注}}`）、`verifyText`、`humanApproval`、`automation { preferred, risk, variables }`、`humanReplacement { score, canAutomate, needsHuman, reason }`、`distillEngine: "deepseek-flash"`。
  - `SKILL.md`：更完整的 Skill 草稿，带输入变量、判断点、异常、验收与替代人评分。
- **防编造**：模型输出的 `target` 必须与原始录制步骤的 `automationId` 或 `name` 完全匹配，否则被丢弃为 `null`。
- **保守评分**：评分仅为“替代人评估”，规则稳定、低风险、控件明确才可能 ≥80；资金/审批/沟通类流程会显著降低。它不是实测准确率。
- 未配置 DeepSeek Key 或调用失败时，自动回退到本地规则蒸馏（`distillEngine: "rules"`），界面明确标注回退原因。
- API Key 解析顺序：环境变量 `DEEPSEEK_API_KEY` → `~/.openclaw/openclaw.json` 的 deepseek provider → opencode `auth.json` → WorkFlow Live 设置（「实时」页填写的 Key）→ 录制器设置。

### 15.2 UIA 回放执行器

- 脚本：`resources/workflow-recorder/replay-windows.ps1`（嵌入 C# + UIAutomation，Windows PowerShell 5.1 可直接运行，无额外依赖）。
- 服务：`electron/workflow-recorder/replay-service.ts`； IPC：`workflow-recorder:replay` / `replay-approve` / `replay-stop` / `replay-report`。
- 两种模式：
  - **影子检查（dry-run）**：只读取 UIA 控件树、定位每一步的目标控件，**不点击、不输入、不按键**；报告每一步是否可定位、缺少哪些变量。
  - **回放执行（run）**：真实操作当前电脑；按 `index` 逐条执行并持久化 `replay-report.json`。
- 步骤支持：
  - `click`：优先 automationId → name+role → name；支持 `ScrollItemPattern.ScrollIntoView`，取 `BoundingRectangle` 中心发送真实鼠标点击（左键/右键）。
  - `type`：拒绝密码框；优先 `ValuePattern.SetValue`，否则点击聚焦 + 剪贴板粘贴（支持中文）；值支持 `{{变量}}`，变量缺失时该步失败并提示。
  - `key`：`SendKeys` 映射 Enter/Tab/Esc/方向键/F1–F12 及 Ctrl/Alt/Shift 组合。
  - `scroll`：滚轮；`wait`：最多 10 秒；`verify`：按 `target` 或 `verifyText` 核对界面文字；`branch`：暂停交给人工判断。
- 安全边界：
  - **人工确认门**：`humanApproval=true` 的步骤在 run 模式下必须暂停（状态 `awaiting_approval`），界面点「批准并继续」后才执行该步；`branch` 同样暂停。
  - **密码框永不自动填写**（`IsPassword` 检查 → 失败）。
  - **停止开关**：`replay-stop.flag` 在步骤间检查，「停止回放」后剩余步骤标记为跳过。
  - 写死的本地执行，不发网络请求；报告写在本地 `distilled/<episodeId>/replay-report.json`。
  - 执行前 UI 二次确认，说明回放会真实操作电脑。
- 错误诊断在服务层本地化成中文（未找到目标控件、缺少变量、已拒绝填写密码框、等待人工确认等）。

### 15.3 实测结果（2026-12-15）

- 真实 WinForms 测试窗口（Button `agreeBtn` / Edit `refundNote` / Label `statusLabel`）：
  - 影子检查 3/3 步定位，耗时约 1.6 秒；
  - 回放执行：点击「同意退款」→ 在备注框填写「已核对物流，同意退款」→ 再次点击 → 核对「退款成功」出现，4/4 通过；
  - 人工确认门：命中 `humanApproval` 返回 `awaiting_approval`，批准后从该步继续，4/4 通过。
- 演示退款会话（`rec-demo-refund-051`）DeepSeek 蒸馏约 3 秒，输出 7 步、1 个判断点、替代人评分 45/100，`type` 步骤自动带上 `{{退款备注}}`。

### 15.4 离“真正替代人”还差什么

1. **Playwright 浏览器适配器**：当前浏览器流程走 UIA，遇到不暴露可访问性树的页面会定位失败；下一步从录制 URL/DOM 生成 Playwright 脚本并影子回放。
2. **多选择器 + 视觉回退**：name 变化（例如订单号）时用相对/模糊匹配、截图模板匹配兜底。
3. **验证更多是“检查文本”**：还没有结构化输出对比（下载文件、数据库状态、接口返回）。
4. **无人值守的异常恢复**：目前失败即停并转人工，没有自动重试/回滚。
5. **用真实岗位数据做基准**：录 10–20 个真实任务，统计定位成功率、回放成功率、人工修正次数，而不是用演示分数下结论。
