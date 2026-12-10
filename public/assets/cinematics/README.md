# 奉天承運・開局動畫

- `opening-v1.6.7.mp4`：15 秒、1280×720、H.264、無音軌。正式遊戲使用現有開場配樂及玩家的音量設定。
- `landscape.webp`、`forbidden-city.webp`、`coronation.webp`、`edict-background.webp`、`title-background.webp`、`jade-seal.webp`：正式遊戲使用的五幕插畫與玉璽，由介面以交叉淡化、運鏡、晨光薄霧、粒子、落印及片尾文字動態演出，避免行動瀏覽器的影片自動播放限制；單張載入失敗不會中斷整段動畫。
- `opening-poster.webp`：插畫無法載入或玩家設定減少動態效果時使用的靜態背景。標題與繼續按鈕由遊戲介面顯示。
- `source/`：經玩家確認的五幕原始插畫、透明玉璽及 FFmpeg 分鏡濾鏡。圖片由 OpenAI image generation 為本專案重新產生；不含第三方電影或遊戲素材。

正式 GitHub Pages 發布 MP4 與壓縮 WebP，原始插畫保留在 repository 供後續調整。MP4 保留供單獨預覽；遊戲內使用 WebP 轉場及現有開場配樂。先前供討論的有聲預覽使用現有 `assets/audio/music/title-gorgeous-entrance.mp3`，MP4 不重複嵌入該音訊。
