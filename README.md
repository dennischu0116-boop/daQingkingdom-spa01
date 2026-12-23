# 大清帝國 v1.7.10 SPA01 作業版

這是從原始《大清帝國》主線 v1.7.10 獨立同步的作業專案。原始 repository 不會被此專案的提交、部署或 Firebase 設定修改。

## 作業架構

- SPA：Vite + TypeScript
- UI：React 18 + Tailwind CSS
- 身分驗證：Firebase Authentication（Google、Anonymous）
- 資料庫：Cloud Firestore
- 部署：Firebase Hosting
- 本機資料：`localStorage` 自動存檔與匯入／匯出備份

所有使用到的 Firebase 服務皆可在 Spark 免費方案使用。專案沒有 Cloud Functions、Cloud Storage 上傳或其他必須綁定 Blaze 帳單的功能。

## 保留的遊戲內容

治國、年度結算、官員與科舉、後宮、皇室、區域戰爭、十國外交、國策、遠征司、城市景觀、皇家寶庫 v2、挑戰模式、戰鬥回執、人物立繪、音效、開局動畫、本機存檔、備份匯出／匯入、五槽雲端存檔、王朝排行榜及公告中心均保留。

Cloudflare Pages、AdSense 與獎勵廣告沒有納入作業版；免費模式不會載入任何廣告 SDK。

原本依賴 Google Apps Script、Google Drive、Google Sheets 與 Apps Script OAuth 的部分，已改由 Firebase Auth 與 Firestore 實作。

## 本機執行

需求：Node.js 18 或更新版本。

```bash
npm install
cp .env.example .env.local
npm run dev
```

未設定 `.env.local` 時，遊戲仍可使用本機存檔遊玩；Firebase 登入、雲端存檔、線上排行榜及公告資料會顯示為尚未設定。

## 建立免費 Firebase 專案

1. 在 Firebase Console 建立專案，不需要啟用 Google Analytics 或 Blaze 方案。
2. 新增 Web App，將 Web App 設定填入 `.env.local`。
3. Authentication → Sign-in method 啟用 `Google` 與 `Anonymous`。
4. 建立 Firestore Database。測試／正式模式皆可，接著部署本專案的規則。
5. 將 `.firebaserc.example` 複製為 `.firebaserc`，填入 Firebase project ID。
6. 執行：

```bash
npm run verify
npx -y firebase-tools@latest login
npx -y firebase-tools@latest deploy --only firestore,hosting
```

Firebase Hosting 已設定所有未知路徑回到 `index.html`，符合 SPA 作業要求。

## GitHub 一鍵部署

Repository 的 Actions Secrets 設定完成後，不需要在本機執行 Firebase CLI：

1. GitHub repository → Actions。
2. 左側選擇 `Deploy Firebase`。
3. 右上角選擇 `Run workflow`，branch 保持 `main`。
4. 再按一次綠色的 `Run workflow`。

工作流程會依序執行 TypeScript 檢查、正式建置，並部署 Firestore Rules、Indexes 與 Firebase Hosting。需要以下 GitHub Actions Secrets：

```text
VITE_FIREBASE_API_KEY
VITE_FIREBASE_AUTH_DOMAIN
VITE_FIREBASE_PROJECT_ID
VITE_FIREBASE_STORAGE_BUCKET
VITE_FIREBASE_MESSAGING_SENDER_ID
VITE_FIREBASE_APP_ID
FIREBASE_SERVICE_ACCOUNT
```

`FIREBASE_SERVICE_ACCOUNT` 必須是 Firebase 專案服務帳戶的完整 JSON，只能存入 GitHub Secret，不可提交到 repository。

## 公告管理員

一般玩家無法自行取得公告管理權。先用 Google 登入一次，從 Authentication 找到該帳號的 UID，再由 Firebase Console 手動建立：

```text
admins/{UID}
  enabled: true
```

Firestore Rules 禁止瀏覽器自行建立或修改 `admins` 文件。

## 指令

```bash
npm run generate  # 將既有 React 片段組成 Vite TSX 入口
npm run dev       # 本機開發伺服器
npm run typecheck # 產生 TSX 並執行 TypeScript 型別檢查
npm run build     # 產生 dist/
npm run verify    # 建置並檢查 SPA、Firebase 設定與素材
npm run deploy:firebase -- --project PROJECT_ID # 部署 Firestore 與 Hosting
npm run preview   # 預覽正式建置
```

## 目錄

```text
src/firebase/bridge.ts   Firebase Auth／Firestore TypeScript 相容資料層
src/generated/           建置時產生的 React TSX 與 CSS
public/assets/            人物、城市、外國、皇家寶庫、音效與動畫素材
*.html                    原遊戲 React 功能片段
firestore.rules           存檔隔離、排行榜與公告權限
firebase.json             Hosting SPA rewrite 與快取設定
```

詳細搬移對照請見 [docs/FIREBASE_MIGRATION.md](docs/FIREBASE_MIGRATION.md)。
