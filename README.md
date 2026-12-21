# 日本機票比價 (Japan Flight Fare Compare)

台灣出發（桃園 TPE／台北松山 TSA／台中 RMQ）飛日本各航點的直飛含稅票價比價工具。
顯示未來 9 個月每月最低、各天數（4–10 天）最低組合，並標註票價是否含手提／托運行李，
可切換「包含來回托運」只看去回程都含托運的組合。

- 廉航（樂桃、酷航、亞航、獅航、虎航、捷星、越捷）：單程價去＋回加總，可跨航空公司混搭。
- 傳統航空（長榮、華航、星宇、ANA、日航、國泰）：來回票價。
- 票價來源：Kiwi.com（api.skypicker.com GraphQL），新台幣含稅、1 位成人經濟艙、直飛。
  不需要任何 API key 或帳號密碼；程式內沒有密鑰。

## 資料更新

Server action `refreshFares` 依「窗」抓價：廉航半月窗雙向、傳統航空整月來回窗，
每窗結果存入 SQLite（`oneway_fares` / `return_fares`），`refresh_windows` 記錄每窗抓取時間，
20 小時內的窗會跳過，可中斷續跑。原本以每日排程＋頁面手動「重新抓價」觸發。
`getBoard` 讀取已存票價並彙整各航點最低組合。資料表結構見 `server/src/schema.ts` 與 `drizzle/` migrations。
設計與實測紀錄見 `DATA-PLAN.md`。

## 結構

- `client/` — React 前端（`src/App.tsx` 為主畫面）
- `server/src/actions.ts` — 抓價與讀取邏輯（zod 驗證輸入、drizzle-orm 參數化查詢）
- `server/src/schema.ts`、`drizzle/` — 資料表與 migrations
- `space.json` — 原平台（Muse space）的設定

## 注意

本專案原本是 Muse 平台的 TypeScript space，依賴 `@hatch/space-sdk`
（`defineAction`、typed RPC client、SQLite 注入）。該 SDK 未公開發行，
`package.json` 中以 `file:./vendor/space-sdk.tgz` 佔位；要在 Muse 以外執行，
需自行替換 actions 層（例如改成一般 HTTP API + SQLite）並提供對應的 client 傳輸層。
票價為抓取當下 Kiwi.com 顯示價格，實際訂票價格以航空公司／售票平台為準。
