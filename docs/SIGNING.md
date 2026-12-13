# WorkFlow 签名与公证

> 证书来源：HyperCode 现有证书/账号。本文只写流程，不保存任何私钥、密码或 Token。

## 0. 验证记录（2026-12-14）

- **Windows**：`WorkFlow-0.5.0-x64.exe` 已用 Certum 证书签名，`signtool verify /pa` 通过；主程序 `WorkFlow.exe` 签名也通过。
  - 安装包：`E:\workflow\packages\desktop\release\WorkFlow-0.5.0-x64.exe`
  - 大小：91,952,448 bytes
  - 复制件：`E:\workflow\deliverables\windows\WorkFlow-0.5.0-x64-signed.exe`
  - 签名主体：`Shenzhen San Ti An Yuan Technology Co., Ltd.`
- **macOS**：arm64 + x64 均已签名、公证、staple 校验通过。
  - 构建 run：`everest-an/hypercode` #49177376531
  - 证书身份：`Developer ID Application: Shenzhen Sansi Dark Source Technology Co., Ltd`
  - 产物：`WorkFlow-0.5.0-arm64.dmg`、`WorkFlow-0.5.0-x64.dmg`（workflow artifact `workflow-macos-signed-157`）
  - 本地副本：`E:\workflow\deliverables\mac-signed\files\`
  - 注意：本次 `latest-mac.yml` 是 x64-only（第二次构建覆盖），自动更新前要合并 arm64/x64 两条；只做 DMG 直接分发不受影响。
  - 本次 Mac 包从 `main` 构建，`package.json` 的 author 变更尚未提交；正式发布前提交后重打一次。
- 两套签名都只解决“能安装、不被系统拦截”，**不解决首次运行还要装 Node/OpenClaw 的问题**；自包含运行时仍是 P0。

## 1. Windows（当前机器）

本机代码签名证书：

- 主体：`Shenzhen San Ti An Yuan Technology Co., Ltd.`
- 颁发者：`Certum Code Signing 2021 CA`
- 指纹：`12735E523A0CD1B5BA84CDC3BD0E92D13675B52C`
- 有效期：2027-12-02
- 私钥提供程序：`SimplySign CSP`（云签名，需要 SimplySign Desktop 登录）

签名前：

1. 打开 `C:\Program Files\Certum\SimplySign Desktop\SimplySignDesktop.exe`
2. 用你们的 SimplySign 账号登录
3. 在手机 SimplySign App 生成 **Token**，填到桌面端弹窗
4. 确认 `certutil -user -store My 12735E523A0CD1B5BA84CDC3BD0E92D13675B52C` 里私钥测试通过

打包：

```powershell
cd E:\workflow\packages\desktop
$env:CSC_IDENTITY_AUTO_DISCOVERY = "true"
npx electron-builder --win --publish never
```

`packages/desktop/package.json` 已配置：

- `win.signtoolOptions.publisherName`
- `win.signtoolOptions.certificateSubjectName`
- SHA256 + DigiCert RFC3161 时间戳
- `forceCodeSigning: true`（签名失败会直接让构建失败）

验证：

```powershell
Get-AuthenticodeSignature `
  E:\workflow\packages\desktop\release\WorkFlow-0.5.0-x64.exe |
  Format-List Status,StatusMessage,@{n='Subject';e={$_.SignerCertificate.Subject}}
```

如果 SimplySign 登录不上：HyperCode CI 用的是 **Azure Trusted Signing**，可以改成在 HyperCode 仓库里跑一个临时 workflow，用现有 Azure 身份签名 WorkFlow；不要在 WorkFlow 仓库里复制私钥。

## 2. macOS（Developer ID + 公证）

WorkFlow 仓库需要 5 个 GitHub Actions secrets（与 HyperCode 同名）：

| Secret | 内容 |
|---|---|
| `MAC_CERT_P12_BASE64` | Developer ID Application `.p12` 的 base64 |
| `MAC_CERT_PASSWORD` | 导出 `.p12` 时设的密码 |
| `APPLE_ID` | Apple Developer 账号邮箱 |
| `APPLE_APP_SPECIFIC_PASSWORD` | Apple ID 的 App 专用密码 |
| `APPLE_TEAM_ID` | Developer Team ID |

证书类型必须是 **Developer ID Application**，不能用 Apple Development 或 Mac App Distribution（后者只用于 Mac App Store）。

### 方式 A：用 HyperCode 的脚本写入 WorkFlow secrets

需要本机有 `.p12` 文件：

```powershell
pwsh -File E:\hypercode\script\setup-apple-signing.ps1 `
  -P12 <证书.p12路径> `
  -P12Password <导出密码> `
  -AppleId <APPLE_ID> `
  -TeamId <APPLE_TEAM_ID> `
  -AppPassword <app 专用密码> `
  -Repo everest-an/workflow
```

脚本会校验证书类型和 Team ID，然后写入 5 个 secrets。

### 方式 B：GitHub 后台手动加

`everest-an/workflow` → Settings → Secrets and variables → Actions → New repository secret，逐个添加。

### 打包 workflow

`.github/workflows/workflow-package-macos-signed.yml`

- 支持 arm64 + x64
- 自动导入证书、签名、公证、`codesign --verify`、`spctl --assess`、`xcrun stapler validate`
- 产物：`WorkFlow-0.5.0-arm64.dmg` / `x64.dmg`（以实际 artifactName 为准）

运行：

```powershell
gh workflow run workflow-package-macos-signed.yml -R everest-an/workflow `
  -f git_ref=main -f notarize=true
```

如果 secrets 没加，workflow 会在导入证书步骤明确失败，不会产出未签名包。

## 3. Mac App Store（暂不做）

WorkFlow 当前架构会在运行时下载 Node/OpenClaw、llama.cpp、GGUF 模型和插件，Mac App Store 审核会按 Guideline 2.5.2（不得下载/执行改变 App 功能的代码）拒绝。先做 Developer ID DMG 直接分发；Mac App Store 需要另做沙箱版，内置运行时并移除动态下载。

## 4. 主体一致性

- Windows 证书主体：`Shenzhen San Ti An Yuan Technology Co., Ltd.`
- Mac 证书身份：`Shenzhen Sansi Dark Source Technology Co., Ltd`

上架前要确认 WorkFlow 的软著/商店发布主体是哪一家，并保证：

1. 安装包签名主体
2. 软著登记人
3. 商店开发者/发布者
4. 隐私政策里的运营主体

四者一致，否则商店审核会要求补充关系证明。

## 5. 参考

- `docs/CHINA_PC_STORE_READINESS.md`
- `E:\hypercode-client\docs\macOS-签名与公证.md`
- `E:\hypercode\script\setup-apple-signing.ps1`
- `E:\hypercode\.github\workflows\build-desktop.yml`
- `E:\hypercode-client\.github\workflows\publish.yml`
