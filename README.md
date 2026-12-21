# 日本機票比價（Cloudflare 版）

台灣出發（桃園 TPE／台北松山 TSA／台中 RMQ）飛日本各航點的直飛含稅票價比價。
顯示未來 9 個月每月最低、各天數（4–10 天）最低組合，標註是否含托運行李，
可切換「包含來回托運」。票價來源 Kiwi.com，每日自動抓取。

架構：Cloudflare Workers（API＋排程抓價）＋ D1（票價資料庫）＋ Workers
Static Assets（前端網頁），全部在免費方案額度內設計。

## 部署步驟（推薦：Cloudflare 後台接 GitHub，手機就能做）

### 1. 註冊 Cloudflare 帳號
到 <https://dash.cloudflare.com/sign-up> 用 email 註冊，免費方案不用綁卡。

### 2. 建立 D1 資料庫
1. 後台左邊選單 **Storage & Databases → D1 SQL Database**
2. **Create database**，名稱填 `japan-flight-fares`
3. 建好後複製它的 **Database ID**（一串 UUID）

### 3. 把 Database ID 填進 wrangler.toml
在 GitHub 網頁（手機瀏覽器也行）打開 repo 的 `wrangler.toml`，把
`database_id = "REPLACE_WITH_YOUR_D1_DATABASE_ID"` 換成上一步的 ID，commit。

### 4. 連接 GitHub repo 自動部署
1. 後台 **Workers & Pages → Create → Import a repository**（或 Connect Git）
2. 授權 GitHub，選 `Usprie/japan-flight-fare-compare`
3. Build 設定：
   - **Build command**：`npm run build`
   - **Deploy command**：
     `npx wrangler d1 migrations apply japan-flight-fares --remote && npx wrangler deploy`
     （前半段是建資料表，之後每次部署重跑也沒關係，已套用的 migration 會跳過）
4. 按 **Save and Deploy**，等幾分鐘，拿到 `*.workers.dev` 網址就是你的網站。

之後每次 push 到 GitHub 都會自動重新部署。

### 5. 設定手動抓價密鑰（REFRESH_SECRET，選配）
網頁上的「重新抓價」任何人都能按，但全站每 1.5 秒只能抓一次
（冷卻中會回 429 並顯示還要等幾分鐘），避免陌生人亂打吃額度。
帶正確密鑰的呼叫可以繞過冷卻、連續抓（例如下面的 PowerShell 迴圈），
所以建議還是設。自己想一串長密碼
（例如 32 字元隨機字串），然後：
後台 **Workers & Pages → japan-flight-fare-compare → Settings →
Variables and Secrets → Add**，名稱 `REFRESH_SECRET`，值貼上你的密碼，
類型選 **Secret**，存檔。不要把這個值寫進任何檔案或 commit。

### 6. 第一次抓價
部署完資料庫是空的。排程會從每天台北時間 07:56 開始，每分鐘抓一小批，
全部 1,241 個區間約 4 小時抓完（近月份先抓，網頁會逐漸有資料）。
想立刻抓滿，用 Windows PowerShell 跑這個迴圈（把網址和密鑰換成你的）：

```powershell
$secret = "你的密鑰"
do {
  $r = Invoke-RestMethod -Method Post `
    -Uri "https://japan-flight-fare-compare.你的帳號.workers.dev/api/refresh" `
    -Headers @{ "X-Refresh-Secret" = $secret } `
    -ContentType "application/json" -Body '{"limit":5}'
  $r
} while ($r.remaining -gt 0)
```

## 替代方式：Windows 電腦用 wrangler CLI

```powershell
npm install
npx wrangler login
npx wrangler d1 create japan-flight-fares   # 把輸出的 database_id 填進 wrangler.toml
npm run db:migrate:remote
npx wrangler secret put REFRESH_SECRET
npm run deploy
```

本機開發：`npm run db:migrate:local` 後 `npx wrangler dev`（前端另開
`npm run dev`，已設定 proxy 到 8787）。

## 免費方案注意事項

- Workers 免費版單次執行 CPU 10ms、子請求 50 個，所以抓價是**分段**的：
  每分鐘處理 5 個區間。每日 07:56（台北）開始，約中午前全部更新完；
  這是免費版的取捨，不是 bug。升級 Workers Paid（US$5/月）後可把
  `src/worker/index.ts` 的 `DEFAULT_CHUNK` 調大、cron 改回每日一次。
- D1 免費版每日寫入 10 萬列；程式只寫有變動的票價列，正常使用不會超。
- 網頁上的「重新抓價」按鈕任何人都能按，但全站每 1.5 秒限一次、
  每次只抓一小批（5 個區間）且不強制重抓新鮮資料；冷卻中回 429。
  帶 `X-Refresh-Secret` 密鑰的呼叫不受冷卻限制。日常主要靠排程。
- 想再加一層防護：後台 **Security → WAF → Rate limiting rules**，
  對 `/api/refresh` 設每 IP 每分鐘上限。

## 檔案結構

- `src/worker/index.ts` — Worker：`/api/board`、`/api/refresh`（1.5 秒冷卻限流、密鑰繞過）、
  cron 抓價、Kiwi GraphQL 查詢、D1 差異寫入
- `src/client/` — React 前端（App.tsx 沿用原版 UI）
- `migrations/0001_init.sql` — D1 資料表
- `wrangler.toml` — 部署設定（assets、D1 binding、cron）

<!-- redeploy -->
