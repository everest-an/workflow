# WorkFlow 绛惧悕涓庡叕璇?
> 璇佷功鏉ユ簮锛欻yperCode 鐜版湁璇佷功/璐﹀彿銆傛湰鏂囧彧鍐欐祦绋嬶紝涓嶄繚瀛樹换浣曠閽ャ€佸瘑鐮佹垨 Token銆?
## 0. 楠岃瘉璁板綍锛?026-12-14锛?
- **Windows**锛歚WorkFlow-0.5.0-x64.exe` 宸茬敤 Certum 璇佷功绛惧悕锛宍signtool verify /pa` 閫氳繃锛涗富绋嬪簭 `WorkFlow.exe` 绛惧悕涔熼€氳繃銆?  - 瀹夎鍖咃細`E:\workflow\packages\desktop\release\WorkFlow-0.5.0-x64.exe`
  - 澶у皬锛?1,952,448 bytes
  - 澶嶅埗浠讹細`E:\workflow\deliverables\windows\WorkFlow-0.5.0-x64-signed.exe`
  - 绛惧悕涓讳綋锛歚Shenzhen San Ti An Yuan Technology Co., Ltd.`
- **macOS**锛歛rm64 + x64 鍧囧凡绛惧悕銆佸叕璇併€乻taple 鏍￠獙閫氳繃銆?  - 鏋勫缓 run锛歚everest-an/hypercode` #49177376531
  - 璇佷功韬唤锛歚Developer ID Application: Shenzhen Sansi Dark Source Technology Co., Ltd`
  - 浜х墿锛歚WorkFlow-0.5.0-arm64.dmg`銆乣WorkFlow-0.5.0-x64.dmg`锛坵orkflow artifact `workflow-macos-signed-157`锛?  - 鏈 Mac 鍖呬粠 `main` 鏋勫缓锛宍package.json` 鐨?author 鍙樻洿灏氭湭鎻愪氦锛涙寮忓彂甯冨墠鎻愪氦鍚庨噸鎵撲竴娆°€?- 涓ゅ绛惧悕閮藉彧瑙ｅ喅鈥滆兘瀹夎銆佷笉琚郴缁熸嫤鎴€濓紝**涓嶈В鍐抽娆¤繍琛岃繕瑕佽 Node/OpenClaw 鐨勯棶棰?*锛涜嚜鍖呭惈杩愯鏃朵粛鏄?P0銆?
## 1. Windows锛堝綋鍓嶆満鍣級

鏈満浠ｇ爜绛惧悕璇佷功锛?
- 涓讳綋锛歚Shenzhen San Ti An Yuan Technology Co., Ltd.`
- 棰佸彂鑰咃細`Certum Code Signing 2021 CA`
- 鎸囩汗锛歚12735E523A0CD1B5BA84CDC3BD0E92D13675B52C`
- 鏈夋晥鏈燂細2027-12-02
- 绉侀挜鎻愪緵绋嬪簭锛歚SimplySign CSP`锛堜簯绛惧悕锛岄渶瑕?SimplySign Desktop 鐧诲綍锛?
绛惧悕鍓嶏細

1. 鎵撳紑 `C:\Program Files\Certum\SimplySign Desktop\SimplySignDesktop.exe`
2. 鐢?`anmuning@awareliquid.ai` 鐧诲綍锛堟垨浣犱滑鐨勫疄闄呰处鍙凤級
3. 鍦ㄦ墜鏈?SimplySign App 鐢熸垚 **Token**锛屽～鍒版闈㈢寮圭獥
4. 纭 `certutil -user -store My 12735E523A0CD1B5BA84CDC3BD0E92D13675B52C` 閲岀閽ユ祴璇曢€氳繃

鎵撳寘锛?
```powershell
cd E:\workflow\packages\desktop
$env:CSC_IDENTITY_AUTO_DISCOVERY = "true"
npx electron-builder --win --publish never
```

`packages/desktop/package.json` 宸查厤缃細

- `win.publisherName`
- `win.signtoolOptions.certificateSubjectName`
- SHA256 + DigiCert RFC3161 鏃堕棿鎴?- `forceCodeSigning: true`锛堢鍚嶅け璐ヤ細鐩存帴璁╂瀯寤哄け璐ワ級

楠岃瘉锛?
```powershell
Get-AuthenticodeSignature `
  E:\workflow\packages\desktop\release\WorkFlow-0.5.0-x64.exe |
  Format-List Status,StatusMessage,@{n='Subject';e={$_.SignerCertificate.Subject}}
```

濡傛灉 SimplySign 鐧诲綍涓嶄笂锛欻yperCode CI 鐢ㄧ殑鏄?**Azure Trusted Signing**锛屽彲浠ユ敼鎴愬湪 HyperCode 浠撳簱閲岃窇涓€涓复鏃?workflow锛岀敤鐜版湁 Azure 韬唤绛惧悕 WorkFlow锛涗笉瑕佸湪 WorkFlow 浠撳簱閲屽鍒剁閽ャ€?
## 2. macOS锛圖eveloper ID + 鍏瘉锛?
WorkFlow 浠撳簱闇€瑕?5 涓?GitHub Actions secrets锛堜笌 HyperCode 鍚屽悕锛夛細

| Secret | 鍐呭 |
|---|---|
| `MAC_CERT_P12_BASE64` | Developer ID Application `.p12` 鐨?base64 |
| `MAC_CERT_PASSWORD` | 瀵煎嚭 `.p12` 鏃惰鐨勫瘑鐮?|
| `APPLE_ID` | Apple Developer 璐﹀彿閭 |
| `APPLE_APP_SPECIFIC_PASSWORD` | Apple ID 鐨?App 涓撶敤瀵嗙爜 |
| `APPLE_TEAM_ID` | Developer Team ID |

HyperCode 鏂囨。閲岀殑璐﹀彿鏄?`<APPLE_ID>` / Team `<APPLE_TEAM_ID>`锛岃瘉涔︾被鍨嬪繀椤绘槸 **Developer ID Application**锛屼笉鑳界敤 Apple Development 鎴?Mac App Distribution锛堝悗鑰呭彧鐢ㄤ簬 Mac App Store锛夈€?
### 鏂瑰紡 A锛氱敤 HyperCode 鐨勮剼鏈啓鍏?WorkFlow secrets

闇€瑕佹湰鏈烘湁 `.p12` 鏂囦欢锛?
```powershell
pwsh -File E:\hypercode\script\setup-apple-signing.ps1 `
  -P12 <璇佷功.p12璺緞> `
  -P12Password <瀵煎嚭瀵嗙爜> `
  -AppleId <APPLE_ID> `
  -TeamId <APPLE_TEAM_ID> `
  -AppPassword <app 涓撶敤瀵嗙爜> `
  -Repo everest-an/workflow
```

鑴氭湰浼氭牎楠岃瘉涔︾被鍨嬪拰 Team ID锛岀劧鍚庡啓鍏?5 涓?secrets銆?
### 鏂瑰紡 B锛欸itHub 鍚庡彴鎵嬪姩鍔?
`everest-an/workflow` 鈫?Settings 鈫?Secrets and variables 鈫?Actions 鈫?New repository secret锛岄€愪釜娣诲姞銆?
### 鎵撳寘 workflow

`.github/workflows/workflow-package-macos-signed.yml`

- 鏀寔 arm64 + x64
- 鑷姩瀵煎叆璇佷功銆佺鍚嶃€佸叕璇併€乣codesign --verify`銆乣spctl --assess`銆乣xcrun stapler validate`
- 浜х墿锛歚WorkFlow-0.5.0-arm64.dmg` / `x64.dmg`锛堜互瀹為檯 artifactName 涓哄噯锛?
杩愯锛?
```powershell
gh workflow run workflow-package-macos-signed.yml -R everest-an/workflow `
  -f git_ref=main -f notarize=true
```

濡傛灉 secrets 娌″姞锛寃orkflow 浼氬湪瀵煎叆璇佷功姝ラ鏄庣‘澶辫触锛屼笉浼氫骇鍑烘湭绛惧悕鍖呫€?
## 3. Mac App Store锛堟殏涓嶅仛锛?
WorkFlow 褰撳墠鏋舵瀯浼氬湪杩愯鏃朵笅杞?Node/OpenClaw銆乴lama.cpp銆丟GUF 妯″瀷鍜屾彃浠讹紝Mac App Store 瀹℃牳浼氭寜 Guideline 2.5.2锛堜笉寰椾笅杞?鎵ц鏀瑰彉 App 鍔熻兘鐨勪唬鐮侊級鎷掔粷銆傚厛鍋?Developer ID DMG 鐩存帴鍒嗗彂锛汳ac App Store 闇€瑕佸彟鍋氭矙绠辩増锛屽唴缃繍琛屾椂骞剁Щ闄ゅ姩鎬佷笅杞姐€?
## 4. 涓讳綋涓€鑷存€?
- Windows 璇佷功涓讳綋锛歚Shenzhen San Ti An Yuan Technology Co., Ltd.`
- Mac 鏂囨。閲岀殑 Apple Team锛歚Beijing VGO Co;Ltd (<APPLE_TEAM_ID>)`
- HyperCode MAS 瀹夎鍖呯鍚嶉噷杩樺嚭鐜拌繃 `Shenzhen Sansi Dark Source Technology Co., Ltd (YSVQQ3T73G)`

涓婃灦鍓嶈纭 WorkFlow 鐨勮蒋钁?鍟嗗簵鍙戝竷涓讳綋鏄摢涓€瀹讹紝骞朵繚璇侊細

1. 瀹夎鍖呯鍚嶄富浣?2. 杞憲鐧昏浜?3. 鍟嗗簵寮€鍙戣€?鍙戝竷鑰?4. 闅愮鏀跨瓥閲岀殑杩愯惀涓讳綋

鍥涜€呬竴鑷达紝鍚﹀垯鍟嗗簵瀹℃牳浼氳姹傝ˉ鍏呭叧绯昏瘉鏄庛€?
## 5. 鍙傝€?
- `docs/CHINA_PC_STORE_READINESS.md`
- `E:\hypercode-client\docs\macOS-绛惧悕涓庡叕璇?md`
- `E:\hypercode\script\setup-apple-signing.ps1`
- `E:\hypercode\.github\workflows\build-desktop.yml`
- `E:\hypercode-client\.github\workflows\publish.yml`

