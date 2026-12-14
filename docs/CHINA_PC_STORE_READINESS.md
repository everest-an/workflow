# WorkFlow 国内 PC 商店上架差距清单

> 目标：Windows PC 应用商店（优先华为应用市场 Windows，其次联想、腾讯软件中心、360）。
> 说明：本文按公开审核要求整理，最终以各商店后台和属地网信办最新口径为准。
> 审计日期：2026-12-14

## 1. 当前产物

| 项 | 现状 |
|---|---|
| 安装包 | `packages/desktop/release/WorkFlow-0.5.0-x64.exe`，约 92 MB，NSIS，2026-12-14 04:20 |
| 签名 | Windows 安装包/主程序已用 Certum 签名并验证；macOS arm64/x64 DMG 已用 Developer ID 签名+公证 |
| 版本 | 0.5.0（Beta 版本号，商店建议 1.0.0） |
| 发布者 | `everest-an`（个人名，不是公司主体） |
| appId | `market.awareness.claw`（旧品牌，保留用于升级） |
| 安装方式 | per-user，NSIS，可选择目录关闭；安装本身不需要管理员 |
| 自动更新 | `app-update.yml` 指向 GitHub `everest-an/workflow` |
| 移动端 | 无 APK/IPA；本清单只覆盖 Windows PC |

## 2. 技术阻断项（P0，必须先解决）

### 2.0 自包含运行时进度（2026-12-14）

已完成 Windows 自包含运行时：

- 内置 Node **24.24.0**（`resources/runtime/win32-x64/node/node.exe`）
- 内置 OpenClaw **2026.12.10** + 生产依赖
- 内置 `@awareness-sdk/openclaw-memory` **0.6.16**
- `shell-utils` / setup handlers 优先使用内置运行时；`setup:install-nodejs`、`setup:install-openclaw`、`setup:install-plugin` 命中内置时直接返回，不再下载/提权
- 新安装包：`WorkFlow-0.5.0-x64.exe`，约 **312.7 MB**（298 MiB），已签名，`signtool verify /pa` 通过
- 静默安装到 `E:\workflow\test-install` 验证：`node.exe`、`openclaw.mjs`、`openclaw-memory/package.json` 均在
- 打包钩子：`scripts/after-pack.cjs`（`extraResources` 对大目录会漏拷，改为 afterPack 显式复制）
- 构建脚本：`scripts/prepare-bundled-runtime.mjs`（构建期联网，运行期不联网）

macOS 的 `workflow-package-macos-signed.yml` 已加入按 arch 准备 `darwin-arm64` / `darwin-x64` 运行时的步骤；2026-12-14 run `49220478479` 已成功产出带内置运行时的 arm64/x64 DMG（签名+公证+staple 通过）。

仍未完成：

- 本地模型 llama.cpp 运行时/权重仍走 GitHub/HuggingFace；需要国内 CDN 或内置
- 内容审核/uncensored 清理/隐私政策/备案/商店审核
- 干净 Windows VM 的安装/启动/卸载实测

### 2.1 首次运行要安装 Node.js 和 OpenClaw

当前 `setup:install-nodejs` 在 Windows 上会：

1. 尝试 `winget install OpenJS.NodeJS.LTS`；
2. 失败后从 `https://nodejs.org/dist/v24.24.0/node-v24.24.0-x64.msi` 下载并 `msiexec /i ... /qn`；
3. 需要管理员权限；
4. `setup:install-openclaw` 再执行 `npm install -g openclaw`（默认 npm registry，失败才切 npmmirror）；
5. `setup:install-plugin` 再安装 `@awareness-sdk/openclaw-memory`。

这会带来：

- 商店审核视为“安装器再次安装其他软件/提权”，高风险；
- 干净审核机没有 Node.js 时，首次启动依赖外网和 UAC；
- 国内网络访问 nodejs.org / npm 官方源不稳定，用户开箱即用失败；
- 全局安装会污染用户系统，卸载难以清理。

**必须改为自包含：**

- 把 Node 24 便携版（`node.exe`）放进 `resources/runtime/node/`；
- 把 OpenClaw 及其依赖放进 `resources/runtime/openclaw/`；
- 把 `@awareness-sdk/openclaw-memory` 预置进安装包；
- 首次启动只做“复制到用户数据目录 + 写配置”，不联网、不提权；
- 保留“使用系统 Node/OpenClaw”作为高级选项，但默认走内置运行时。

### 2.2 本地模型运行时/权重要从 GitHub/HuggingFace 下载

当前 `LocalModelManager` 首次启动从 GitHub Releases 下载 llama.cpp，从 HuggingFace 下载 GGUF。国内网络下这是主要失败点。

建议：

- PC 商店版内置 CPU/主流 CUDA 运行时（体积可控时），或改用国内 CDN；
- 模型权重走国内对象存储/CDN，断点续传、校验、失败降档；
- 审核机如果无法访问外网，至少保证“安装后可启动、可进入主界面、可配置云端模型”。

### 2.3 uncensored / abliterated 模型

当前模型目录默认包含 `Nanbeige4.3-3B-Uncensored`、`Mythos 9B Unhinged`、`Qwen4 35B-A3B abliterated` 等，并在 UI/README 中宣传“去审查/零拒绝”。

国内商店和监管对 AIGC 内容安全要求明确，这类命名和模型属于高风险项。

建议：

- 中国版移除 uncensored/abliterated 模型与文案；
- 默认使用已备案的国内模型（Qwen/DeepSeek/GLM 等）或对齐版本地模型；
- 增加输入/输出内容审核、AIGC 标识、举报入口。

### 2.4 内容审核 / AIGC 标识 / 未成年人保护

当前代码中没有内容审核模块，也没有 AIGC 标识和举报入口。

PC 商店（尤其 AI 类应用）通常会核验：

- 生成式 AI 服务备案/登记或第三方已备案模型的关联材料；
- 算法备案/安全评估（如适用）；
- AIGC 内容标识；
- 内容审核、举报、未成年人保护；
- 隐私政策、用户协议、账号注销/数据导出（如有账号）。

### 2.5 代码签名

当前 Windows 安装包和主程序已用 Certum 证书签名并通过 `signtool verify /pa`；macOS arm64/x64 DMG 已用 Developer ID 签名、公证并通过 `stapler validate`。

仍需注意：

- Windows 签名依赖 SimplySign 云签名，构建机需要登录/Token；CI 上建议改用 Azure Trusted Signing 或固定签名机。
- macOS 直接分发用 Developer ID DMG；Mac App Store 仍需单独的 MAS 证书和沙箱改造。
- 上架时签名主体、软著登记人、商店开发者、隐私政策运营主体要一致。

### 2.6 自动更新与商店审核

当前通过 GitHub Releases / `app-update.yml` 检查更新。

- PC 商店版建议关闭自更新，或只提示“去商店更新”；
- 避免绕过商店审核下载并执行新版本；
- 如果保留，必须签名、校验、可回滚，并符合商店政策。

### 2.7 运行时安装 npm 插件 / 动态代码

OpenClaw 插件市场、skills、`npm install` 能力会被商店视为动态代码加载。

建议中国版：

- 默认关闭运行时插件安装；
- 只允许签名/白名单插件；
- 或提供“企业版”单独开关，消费版不开放。

## 3. 合规材料清单

| 材料 | 用途 | 当前状态 |
|---|---|---|
| 营业执照/企业主体 | 开发者账号、商店合同、发布者信息 | 未确认（当前发布者为 `everest-an`） |
| 软件著作权 | 华为/小米/OPPO/腾讯等商店常要；名称需与 App 名称一致 | 未见 |
| ICP 备案 | 官网/后端/下载域名 | 未见 |
| APP 备案 | 如发行移动端；PC 在线服务按商店要求 | 不适用/待确认 |
| 生成式 AI 备案/登记 | AI 对话/生成功能 | 未见 |
| 算法备案/安全评估 | 如涉及推荐/生成合成 | 未见 |
| AIGC 标识 | 生成内容标识 | 未见 |
| 隐私政策 | 商店必填，需公网 HTTPS | 未见桌面端专用版本（Awareness 平台有隐私政策） |
| 用户协议/EULA | 商店必填 | 未见 |
| 权限说明/隐私弹窗 | 文件、网络、命令行、账号 | 待补 |
| 账号注销/数据导出 | 如有账号体系 | 待确认 |
| 商标/名称查重 | 商店名称、软著名称一致 | 待确认 |
| 代码签名证书 | Windows 安装包/主程序 | 未见 |
| 开源许可证/NOTICE | OpenClaw MIT、llama.cpp MIT 等 | 待整理 |
| 商店素材 | 图标、截图、描述、分类、客服邮箱 | 待准备 |

## 4. 商店差异（公开要求，供准备）

### 华为应用市场 Windows

- 企业开发者认证；
- 软件著作权/版权证明；
- 应用包、图标、截图、描述、隐私政策；
- 安全检测；
- AI 生成类应用通常还要算法/生成式 AI 备案、内容安全材料；
- 具体以华为开发者联盟后台为准。

### 联想应用商店 / 腾讯软件中心 / 360 软件管家

- 通常要求企业主体、软著、隐私政策、签名安装包；
- 安全扫描（360/火绒/Defender）；
- 不接受捆绑安装、静默安装、提权安装；
- AI 功能可能追加备案/内容审核材料。

### Microsoft Store（可选）

- 需要 MSIX 打包（当前是 NSIS）；
- 有独立 AI 内容政策；
- 不是国内商店重点，但可作为海外/补充渠道。

## 5. 测试计划（上架前必须做）

- [ ] 干净 Windows 10/11 虚拟机，**不安装 Node.js / OpenClaw**，安装后能直接启动；
- [ ] 断网首次启动：能进入主界面并给出可理解的提示，不白屏/不卡死；
- [ ] 联网首次启动：不触发 UAC，不安装全局 npm 包；
- [ ] 本地模型：下载/校验/启动/对话/失败降档；
- [ ] 云端模型：国内 provider 首次配置可对话；
- [ ] 权限：文件/命令执行有明确授权提示；
- [ ] 卸载：无残留服务/进程/计划任务；用户数据可选择保留或删除；
- [ ] 升级：0.5.0 → 商店版，配置和记忆不丢；
- [ ] 安全扫描：Defender、360、火绒无拦截；
- [ ] 多语言/DPI：中文、英文、暗色 UI；
- [ ] 日志/隐私：不记录 API Key、不默认上传聊天内容；
- [ ] 4 个既有失败测试清零（`openclaw-capabilities`、`register-chat-handlers` ×2、`user-flows`）；
- [ ] 本地模型 E2E 拿到 CUDA 13.5 下的真实 tok/s，并验证看门狗。

## 6. 建议顺序

1. **P0 自包含运行时**（1–2 周）：Node 24 + OpenClaw + memory 插件进安装包，干净 VM 验证。
2. **P0 国内可用性**（1–2 周）：本地模型国内 CDN/内置 runtime；断网可启动。
3. **P1 中国版内容安全**（2–4 周）：去 uncensored、加审核/AIGC 标识、关海外通道/插件市场。
4. **P1 合规材料**（并行）：软著 1–3 个月、ICP/APP 备案 2–4 周、生成式 AI 备案/登记 2–6 个月。
5. **P1 签名与商店包**（1–2 周）：代码签名、版本 1.0.0、商店素材、安装/卸载测试。
6. **P2 送审**：华为 Windows 优先，再联想/腾讯/360；审核 1–2 周，预留整改时间。

顺利的话，PC 商店 2–4 个月；如果 AI 备案耗时更长，以备案为准。

## 7. 需要你确认/提供

- 首发商店：华为 Windows？还是联想/腾讯/360 一起？
- 公司主体/营业执照：用哪家公司作为发布者？
- 是否已有软著、ICP 备案、域名？
- 是否有 Windows 代码签名证书？没有的话是否购买 OV/EV 或走微软 Trusted Signing？
- 中国版是否同意移除 uncensored/abliterated 模型与海外通道？
- 中文产品名/商标是否已定？
