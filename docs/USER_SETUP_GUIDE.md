# SPA01 作業版：GitHub、Firebase 與部署操作手冊

更新日期：2026-12-14（臺灣時間）

## 文件用途

這份文件只整理需要由專案擁有者親自完成的帳號、Firebase Console、密鑰與部署操作。程式已完成 React + Vite + TypeScript + Tailwind、Firebase Auth + Cloud Firestore 與 Firebase Hosting 架構。

原始 `dachikingdom` repository 不會被修改。作業版使用全新的 `daQingkingdom-spa01` repository 與全新的 Firebase 專案。

## 密鑰安全規則

1. Firebase Web App 的六個設定值放在 `.env.local`，不要直接寫入 TypeScript、HTML 或 Git commit。
2. `.env.local` 已被 `.gitignore` 排除，不應推送到 GitHub。
3. GitHub 密碼、2FA 驗證碼、Personal Access Token、Firebase Service Account 私鑰，不要貼入對話或一般文件。
4. Service Account JSON 應放在密碼管理器或受保護的本機資料夾。本文件只記錄檔名、保存位置與建立日期。
5. 若密鑰曾意外提交到 GitHub，僅刪除檔案不夠，必須立即撤銷並重新建立密鑰。

## 你需要完成的操作摘要

- [x] 建立空白公開 GitHub repository：`daQingkingdom-spa01`
- [ ] 建立 Firebase Spark 免費專案
- [ ] 註冊 Firebase Web App 並取得六個設定值
- [ ] Authentication 啟用 Google 與 Anonymous
- [ ] 建立 Cloud Firestore Database
- [ ] 建立 `.env.local` 與 `.firebaserc`
- [ ] 執行本機驗證
- [ ] 部署 Firestore Rules、Indexes 與 Hosting
- [ ] 驗收 Google 登入、五槽存檔、排行榜與 Hosting
- [ ] 視需要設定公告管理員

## 第一階段：建立空白 GitHub repository

1. 登入 GitHub。
2. 右上角選擇「＋」→「New repository」。
3. Owner 選擇 `dennischu0116-boop`。
4. Repository name 使用 `daQingkingdom-spa01`。
5. Visibility 選擇 Public。
6. 不要勾選 README、`.gitignore` 或 License，避免與已完成的本機 Git 歷史衝突。
7. 按下「Create repository」。
8. 建立完成後記錄 repository URL，並將網址回覆到目前對話，以便推送程式與核對 GitHub Actions。

預期網址：

```text
https://github.com/dennischu0116-boop/daQingkingdom-spa01
```

## 第二階段：建立 Firebase Spark 免費專案

1. 開啟 `https://console.firebase.google.com/`。
2. 選擇「建立專案」。
3. 專案顯示名稱可填 `daQingkingdom-spa01`。
4. 記錄 Firebase 自動產生的 Project ID。Project ID 是全域唯一值，可能會附加數字。
5. Google Analytics 可關閉；本作業不需要 Analytics。
6. 確認方案為 Spark，不要升級 Blaze，也不需要輸入信用卡。

## 第三階段：註冊 Firebase Web App

1. 在 Firebase 專案首頁點選 Web 圖示 `</>`。
2. App nickname 填 `daQingkingdom-spa01-web`。
3. 註冊完成後，Firebase 會顯示 `firebaseConfig`。
4. 將下列六個值填入 Word 文件的「Firebase Web App 設定整理表」：
   - `apiKey`
   - `authDomain`
   - `projectId`
   - `storageBucket`
   - `messagingSenderId`
   - `appId`
5. `measurementId` 只有啟用 Analytics 時才會出現，本作業不需要。

Firebase Web App 設定會出現在瀏覽器打包結果中，並不是伺服器私鑰；仍應依作業規範統一從 `.env.local` 載入，不要散落在程式碼裡。

## 第四階段：設定 Firebase Authentication

1. Firebase Console → Build → Authentication。
2. 按「Get started」。
3. Sign-in method 啟用 Google：
   - 選擇專案支援電子郵件。
   - 儲存設定。
4. Sign-in method 啟用 Anonymous：
   - 匿名帳號用於未登入玩家的安全排行榜識別。
5. Authentication → Settings → Authorized domains：
   - `localhost` 通常已存在。
   - Firebase Hosting 的 `PROJECT_ID.web.app` 與 `PROJECT_ID.firebaseapp.com` 通常自動加入。
   - 使用自訂網域時需手動加入。

## 第五階段：建立 Cloud Firestore

1. Firebase Console → Build → Firestore Database。
2. 選擇「Create database」。
3. 建議選 Production mode。
4. 選擇離主要使用者較近的位置，例如 `asia-east1`。Firestore 建立後通常不能更改地區。
5. 不要直接把規則改成公開讀寫；稍後由專案的 `firestore.rules` 部署正式權限。

專案使用的集合：

```text
users/{uid}/saves/{slot}   每位 Google 使用者自己的五槽存檔
leaderboards/{recordId}    公開排行榜
dynastyLeaderboards/{id}   王朝與遠征排行榜
rankedAttempts/{id}        王朝戰鬥回執（僅擁有者可讀寫）
announcements/{id}         公告
admins/{uid}               公告管理員權限
```

## 第六階段：填寫 `.env.local`

在專案根目錄複製 `.env.example`：

Windows PowerShell：

```powershell
Copy-Item .env.example .env.local
```

macOS／Linux：

```bash
cp .env.example .env.local
```

將 Firebase 六個設定值貼入 `.env.local`：

```env
VITE_FIREBASE_API_KEY=貼上_apiKey
VITE_FIREBASE_AUTH_DOMAIN=貼上_authDomain
VITE_FIREBASE_PROJECT_ID=貼上_projectId
VITE_FIREBASE_STORAGE_BUCKET=貼上_storageBucket
VITE_FIREBASE_MESSAGING_SENDER_ID=貼上_messagingSenderId
VITE_FIREBASE_APP_ID=貼上_appId
```

注意：等號後不要加引號、逗號或分號。修改 `.env.local` 後必須重新啟動 Vite 或重新建置。

## 第七階段：填寫 `.firebaserc`

Windows PowerShell：

```powershell
Copy-Item .firebaserc.example .firebaserc
```

macOS／Linux：

```bash
cp .firebaserc.example .firebaserc
```

將內容改為：

```json
{
  "projects": {
    "default": "貼上實際的 Firebase Project ID"
  }
}
```

## 第八階段：安裝、測試與本機預覽

確認已安裝 Node.js 18 或更新版本，再執行：

```bash
npm install
npm run verify
npm run dev
```

`npm run verify` 會依序執行 TypeScript 型別檢查、Vite 正式建置，以及 Firebase 與靜態素材檢查。

本機預覽通常是：

```text
http://localhost:5173
```

本機驗收：

- [ ] 開始畫面正常顯示
- [ ] 可建立本機新遊戲
- [ ] 人物圖片、音效與動畫素材可載入
- [ ] 點擊雲端存檔可開啟 Firebase Google 登入
- [ ] 登入後可看到五個槽位
- [ ] 瀏覽器重新整理後仍可進入 SPA

## 第九階段：部署 Firebase Rules、Indexes 與 Hosting

第一次使用 Firebase CLI：

```bash
npx firebase-tools login
```

瀏覽器登入完成後，在專案根目錄執行：

```bash
npm run verify
npx firebase-tools deploy --only firestore,hosting
```

成功時會顯示 Firebase Hosting 網址，例如：

```text
https://PROJECT_ID.web.app
```

## 第十階段：設定公告管理員（選用）

1. 先在遊戲內使用 Google 帳號登入一次。
2. Firebase Console → Authentication → Users，找到該帳號 UID。
3. Firestore Console 手動建立文件：`admins/{UID}`。
4. 新增布林欄位：`enabled = true`。
5. 玩家不能從瀏覽器自行新增或修改管理員文件。

## 第十一階段：GitHub Actions 一鍵部署

專案已包含 `.github/workflows/deploy-hosting.yml`。這個工作流程會自動完成 TypeScript 檢查、正式建置、Firestore Rules、Indexes 與 Firebase Hosting 部署。第一次使用前，需在 GitHub repository → Settings → Secrets and variables → Actions 建立：

```text
VITE_FIREBASE_API_KEY
VITE_FIREBASE_AUTH_DOMAIN
VITE_FIREBASE_PROJECT_ID
VITE_FIREBASE_STORAGE_BUCKET
VITE_FIREBASE_MESSAGING_SENDER_ID
VITE_FIREBASE_APP_ID
FIREBASE_SERVICE_ACCOUNT
```

`FIREBASE_SERVICE_ACCOUNT` 是完整 JSON，屬於敏感伺服器憑證，只能存入 GitHub Actions Secret，不可提交成檔案，也不要貼入本文件。

七筆 Secrets 完成後：

1. 開啟 GitHub repository 上方的 `Actions`。
2. 左側點選 `Deploy Firebase`。
3. 右側點選 `Run workflow`。
4. Branch 保持 `main`。
5. 按綠色的 `Run workflow`。
6. 點進新產生的執行紀錄，等待所有步驟出現綠色勾勾。

以後程式更新時，只要先把更新推送到 GitHub，再重複上述六個步驟，不需要從本機執行 Firebase 部署指令。

## 第十二階段：正式驗收

- [x] GitHub repo 是新的 `daQingkingdom-spa01`
- [ ] 原 `dachikingdom` 沒有任何修改
- [ ] `AGENTS.md` 存在且內容符合課堂規則
- [ ] React + Vite + TypeScript + Tailwind 建置成功
- [ ] Firebase Authentication 的 Google 與 Anonymous 已啟用
- [ ] Firestore Rules 與 Indexes 已部署
- [ ] Google 登入成功
- [ ] 建立、讀取、改名與刪除五槽存檔正常
- [ ] 排行榜可讀取與提交
- [ ] 未登入使用者無法讀取其他玩家存檔
- [ ] Firebase Hosting 網址可直接開啟與重新整理
- [ ] Firebase 方案仍為 Spark，未啟用付費功能

## 常見問題

### 顯示「Firebase 尚未設定」

確認 `.env.local` 位於專案根目錄、名稱沒有變成 `.env.local.txt`，並重新啟動 `npm run dev`。

### `auth/unauthorized-domain`

到 Authentication → Settings → Authorized domains 加入目前網域。

### `Missing or insufficient permissions`

確認已部署 `firestore.rules`，且 Google／Anonymous 登入已啟用。

### 修改環境變數後網頁仍是舊值

停止 Vite 後重新執行 `npm run dev`；正式網站則需重新執行 build 與 deploy。

### Hosting 重新整理出現 404

確認已使用專案內的 `firebase.json` 部署。此檔已設定 `**` 重寫到 `/index.html`。

### GitHub 無法建立 repository

目前整合權杖可能只能操作既有 repository。請由 GitHub 網頁手動建立空白 repository，再將網址回覆到對話。

## 密鑰與設定整理表

請使用 Word 版本填寫。建議填完後另存到 repository 以外的受保護位置。

| 項目 | 值 |
|---|---|
| GitHub Repository URL |  |
| Firebase 顯示名稱 |  |
| Firebase Project ID |  |
| Firebase Console URL |  |
| Firebase Hosting URL |  |
| Firebase Web App nickname |  |
| `apiKey` |  |
| `authDomain` |  |
| `projectId` |  |
| `storageBucket` |  |
| `messagingSenderId` |  |
| `appId` |  |
| Service Account 檔名／保存位置 | 不要貼完整私鑰 |
| Service Account 建立／輪替日期 |  |

