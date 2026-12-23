# Firebase 搬移對照

| 原始服務 | SPA01 作業版 | 說明 |
|---|---|---|
| GAS `doGet()` 與 HTML include | Vite + TypeScript SPA | 建置時把既有 React 片段編譯成單一 TSX SPA |
| Apps Script OAuth2 | Firebase Authentication | Google 登入由 Firebase SDK 處理 |
| Drive JSON 雲端存檔 | `users/{uid}/saves/{slot}` | 五槽、revision 與 slot identity 衝突保護皆保留 |
| Google Sheets 世界排行榜 | `leaderboards/{recordId}` | 公開讀取，寫入者只能更新自己的遊戲編號 |
| Google Sheets 王朝／遠征排行榜 | `dynastyLeaderboards/{dynastyId}` | 保存 v1.7.10 王朝累積紀錄，遠征榜由王朝資料產生 |
| Google Sheets 王朝挑戰回執 | `rankedAttempts/{dynastyId}` | 保存免費版的連續戰鬥序號與雜湊，不公開王朝密鑰 |
| Script Properties 公告 | `announcements/{id}` | 公開只讀已發布公告；管理操作需 admin 文件 |
| GAS 正式部署 | Firebase Hosting | `** → /index.html` SPA rewrite |

## 免費方案取捨

- 不使用 Cloud Functions，所有互動直接透過 Firestore Security Rules 保護。
- 不使用付費圖片或檔案儲存服務；人物、音效與動畫隨 Hosting 靜態發布。
- Firestore 單一文件上限為 1 MiB。一般存檔直接保存；較大存檔會先以瀏覽器內建 gzip 壓縮。壓縮後仍超過限制時會明確拒絕，不會覆蓋舊版本。
- 本機自動存檔始終保留，因此 Firebase 尚未設定或暫時離線時仍能遊玩及匯出備份。

## 安全模型

- 雲端存檔只能由同一個 Google UID 讀寫。
- 存檔更新必須讓 revision 恰好加一，並維持原 slot identity。
- 排行榜可以公開讀取；寫入必須登入，且既有紀錄只能由原 author UID 更新。
- 王朝排行榜以 `dynastyId` 合併歷代皇帝資料，且只能由最初寫入的 Firebase UID 更新。
- 戰鬥回執只能由同一個 Firebase UID 讀寫，王朝密鑰只保存 SHA-256 雜湊。
- 公告草稿只對管理員可見。
- `admins` 文件不能由前端建立或修改。
