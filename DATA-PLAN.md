# Data Plan

## Context provenance
- `做一個這種 不過主要在樂桃 長榮 酷航跟亞航 獅航` + 三張截圖（prior user statement + design reference）：截圖為台灣虎航 TPE→FUK 比價介面——月份 pills（總覽/12月…）、天數 pills（全部天數/4–10天）、假期篩選（全部日期/只看碰到假期/避開日本連假）、「每月最低一覽」綠→紅熱力卡（最便宜徽章）、「全期間各天數最低」卡（價格/日期/假期標籤/需請假天數/看更多共N組）、頂部 TPE→FUK 大字與全期間最便宜卡、查價時間與重新抓價按鈕。版面與互動照此複刻，航空公司換成樂桃 MM、長榮 BR、酷航 TR、亞航（AK/FD/D7/XJ/QZ）、獅航 SL。
- `桃園飛日本各航點都能選，五家一起比`（prior user statement）：出發固定桃園 TPE，目的地為五家有飛的日本航點可切換，五家一起比最低價。
- 截圖價格為「推估含稅/未稅」；本 artifact 來源 Kiwi 為含稅總價，UI 改標「含稅價」，不假造未稅拆分。

## Tested sources
### Kiwi.com GraphQL (api.skypicker.com/umbrella/v2/graphql)
**Used by**: refreshFares（每日 cron + 手動重新抓價 + 首次 post-submit 填充）、getFares 讀取彙整
**Test command**: python3 urllib POST，featureName=SearchOnewayItinerariesQuery / SearchReturnItinerariesQuery，variables 含 search.itinerary.source/destination Airport:TPE→Airport:NRT、outboundDepartureDate 區間、passengers 1 成人、cabinClass ECONOMY、filter {maxStopsCount:0, carriers:[...], enableSelfTransfer:false, limit:50}、options {currency:twd, market:tw, sortBy:PRICE}
**Sample output**: 單程 TPE→NRT 2027-02-10 直飛：TR874 NT$3,995 14:25→18:30、MM628 NT$4,054、MM622 NT$4,512；來回 2/10–2/15 直飛組合 NT$11,418 起（TR+IT，IT 非五家會被濾掉）、TR+MM NT$12,171、MM+SL NT$12,651。整月區間搜尋回傳上限 50 組（limit 200/500 仍回 50）。
**Processing**:
- 廉航四家（MM/TR/SL/亞航）：單程搜尋，半月窗（1–14、15–月底），雙向（TPE→航點、航點→TPE），carriers 篩選 + maxStopsCount:0；每窗取回最便宜 50 班，存每（航點,方向,日期,航空公司）最低價。實測 TPE→NRT 2027-02 半月窗覆蓋 10/14 與 13/14 天（缺的是春節高價日），對「每月/各天數最低」足夠，UI 標示為抓取到的最低組合、不宣稱完整日曆。
- 長榮 BR：單程價失真（TPE→NRT 2027-02 單程 NT$9,895 起，約來回票 1.2 倍），改用來回搜尋：出發整月窗、回程窗為出發月+3天至+9天（天數 4–10），carriers:[BR]、直飛；實測 TPE→NRT 2027-02 各天數最低皆 NT$16,012、TPE→FUK NT$14,914 起、TPE→HND NT$17,869 起。存每組（出發日,回程日）最低價。
- 組合計算：廉航去程+回程單程加總（可跨航空公司混搭，卡片標示兩段航空公司；選單一航空公司時限同家來回），長榮用來回票價；全部五家時合併比最低。天數 4–10 天（回程日-出發日+1）。
- 行李標註（2026-12-15 使用者要求「標註有沒有含行李」後新增）：Kiwi itinerary 的 `bagsInfo { includedHandBags includedCheckedBags }` 隨票價存入 oneway_fares / return_fares 的 hand_bags / checked_bags（null=舊資料待補抓、-1=Kiwi 未提供）。實測 TPE→NRT/KIX/OKA 2027-02：樂桃/酷航/亞航/獅航最低價皆手提 1 件、托運 0 件；長榮來回票手提 1 件、托運 1 件。UI 每組標「含托運行李 N 件／不含托運行李／單程含托運」＋手提件數，去回程明細各標；舊資料（checked_bags 為 null）的窗在刷新時視為過期補抓，頁面開啟時 baggageReady=false 也會自動觸發。
- 航點（2027-02 實測五家直飛有售）：NRT 東京成田（MM/TR/SL）、HND 東京羽田（MM/BR）、KIX 大阪關西（MM/SL/亞航AK）、NGO 名古屋（MM）、FUK 福岡（亞航AK/BR）、OKA 沖繩那霸（MM/SL/亞航FD）、CTS 札幌新千歲（TR/亞航FD/BR）、SDJ 仙台（BR）、AOJ 青森（BR）、MYJ 松山（BR）、KMQ 小松（BR）。KMJ/HKD/AKJ/HIJ/TAK/NGS/KOJ 實測無五家直飛，不列入。長榮來回查詢涵蓋其 11 航點（含 NRT/KIX/NGO/OKA，單程 top50 未出現但來回查詢會確認）。
- 期間：當月起 9 個月（同截圖 12月–8月）。每輪刷新約 350 次查詢（廉航 7 航點×2 向×18 半月窗=252 + 長榮 11 航點×9 月=99），併發 8–10、逐窗寫入、可中斷續跑（refresh_state 記錄每窗 fetched_at，跳過 20 小時內已抓窗）。

### 台灣與日本假期（靜態參考資料，build 時查證後寫入常數）
**Used by**: 假期標籤（行憲紀念日連假/春節/和平紀念日/端午等）、需請假天數、只看碰到假期/避開日本連假篩選
**Checked with**: build 階段以 browser.search 查 2026-12 至 2027-08 台灣國定假日與日本祝日/連假（年末年始、GW、盂蘭盆等），逐日列入常數表並註明來源；查不到的日期不猜。

## Long-term data behavior
- **Refresh policy**: 每日 cron 觸發 refreshFares；頁面「重新抓價」手動觸發；開啟時若資料逾 26 小時未更新，讀取同時背景補抓過期窗。顯示查價時間（台北時間）。
- **Growth**: oneway_fares / return_fares 以（航點,方向/日期,航空公司）upsert 覆蓋，過期日期（已出發）定期清除，表大小有界（約數千列）。
- **Ordering**: 組合依含稅總價升冪；每月最低依月份；各天數最低依天數。
- **Time semantics**: 航班日期/時刻為當地時間字串（Kiwi localTime），不做時區換算；查價時間以 Asia/Taipei 顯示。

## Rejected approaches
- **Tried**: Skyscanner indicative-prices API（www.skyscanner.com.tw / .net POST /g/indicative-prices/search）
  **Why rejected**: PerimeterX 403 擋下。
- **Tried**: Travelpayouts/Aviasales API 無 token
  **Why rejected**: Unauthorized，需註冊 token。
- **Tried**: Google Flights 頁面抓取與 FlightsFrontendService RPC
  **Why rejected**: 頁面為 JS 殼；RPC 自 2026-08 起需 x-goog-batchexecute-bgr 簽章，無法從伺服器重放；tfs 頁面每組日期需一次抓取，矩陣規模（11 航點×270 天×7 天數）不可行。
- **Tried**: Kiwi 來回區間搜尋做全部五家
  **Why rejected**: 每窗只回最便宜 50 組且偏向長天數（實測 2027-02 NRT 僅 8 天以上），4–7 天最低會缺失；改廉航單程加總（同截圖虎航做法）+ 長榮來回搜尋。
- **Tried**: 長榮單程加總
  **Why rejected**: 單程價約來回票 1.2 倍，會系統性高估長榮。

## 2026-12-15 追加：三出發地 + 華航/ANA/星宇
- 使用者要求出發可選台中、標示 TPE=桃園國際機場/TSA=台北松山/RMQ=台中，並加入華航 CI、ANA NH、星宇 JX 一起比價（傳統航空來回票價＋行李標註＋官網訂票連結）。
- Kiwi 實測（2027-02 區間，unfiltered + carriers 篩選 + 來回搜尋）：
  - RMQ 台中：原五家（MM/BR/TR/AK/SL）無任何日本直飛。實際直飛：星宇 JX（NRT/NGO/OKA/CTS/KMJ 熊本/TAK 高松/SHI 下地島，來回搜尋、含托運 1 件）、虎航 IT（NGO/OKA，單程加總、不含托運）、華航 CI（OKA，來回、含托運）。
  - TSA 松山：僅直飛 HND。長榮 BR、華航 CI、全日空 NH 來回搜尋皆有票（2027-02 最低 BR NT$17,870、CI NT$16,666、NH NT$16,350；NH 最低價 bagsInfo 托運 0 件，BR/CI 托運 1 件）。日航 JL 在 Kiwi 無票，不列入。
  - TPE 桃園新增：華航 CI 來回（NRT/KIX/NGO/FUK/OKA/CTS/KMJ/TAK/HIJ 廣島/KOJ 鹿兒島，含托運 1 件）、星宇 JX 來回（NRT/KIX/NGO/FUK/OKA/CTS/SDJ/KMJ/SHI/HKD 函館，含托運 1 件）。TPE 航點因此擴為 17 個。
  - ANA NH 從 TPE 無自營日本線，Kiwi 只賣長榮執飛的 NH58xx 共掛班號、來回約 NT$58,000 起，屬失真價格，不列入 TPE；NH 僅列 TSA（其唯一台灣—日本航線）。
- Schema：oneway_fares / return_fares 加 origin 欄（舊資料 default TPE），return_fares 加 carrier 欄（舊資料 default BR），unique index 改含 origin（return 另含 carrier）。refresh window key 改含 origin 與 carrier，舊 key 自然失效、首輪全抓。
- 官網訂票連結（2026-12-15 web search 查證）：CI https://www.china-airlines.com/ 、NH https://www.ana.co.jp/zh/tw/ 、JX https://www.starlux-airlines.com/ 、IT https://www.tigerairtw.com/zh-tw/
- 每輪刷新窗數約 700（TPE 廉航 252 + BR 99 + CI 90 + JX 90；TSA 27；RMQ 虎航 72 + JX 63 + CI 9），併發 10、單次 action 100 秒預算，client 自動連續呼叫至 remaining=0，cron 每日續抓未完成窗。

## 2026-12-15 追加：北陸機場 + 虎航 IT 全面加入
- 使用者問「北陸的機場呢」並要求加入台灣虎航 IT 一起比價（三出發地、廉航單程加總可混搭、行李標註、官網連結）。
- Kiwi 實測（2027-02 單程 unfiltered 掃 44 個日本機場 + 2027-04 補查空缺航點 + 來回搜尋確認）：
  - 北陸：KMQ 小松 BR（來回含托運）＋ IT（單程 NT$5,928 起、不含托運）；KIJ 新潟僅 IT（NT$6,698 起，4 月亦有、7 月尚無票，季節/未開賣窗回空值）；TOY 富山僅 CI（來回 NT$14,825 起、含托運 1 件，2 月與 7 月皆有）；NTQ 能登三出發地皆無直飛，不列入。TSA/RMQ 到北陸皆無直飛。
  - 虎航 IT 從 TPE 直飛 21 航點：NRT/HND/KIX/NGO/FUK/OKA/CTS/SDJ/KMQ/HKD/KIJ/OKJ 岡山/KCZ 高知/YGJ 米子/HNA 花卷/FKS 福島/AXT 秋田/KMI 宮崎/OIT 大分/HSG 佐賀/ISG 石垣，皆手提 1 件、托運 0 件。TSA 無 IT；RMQ IT 僅 NGO/OKA（原設定不變）。AKJ/IBR/MMY/FSZ/NGS/UBJ/MMJ 及 TAK/HIJ/KOJ/KMJ/SHI/AOJ/MYJ 於 2 月與 4 月皆無 IT 票，不列入 IT。
  - 掃描順帶發現 UKB 神戶有 BR＋JX 直飛（來回搜尋確認：BR NT$15,380 起、JX NT$15,815 起，皆含托運 1 件），先前清單漏列，一併補入。GK/ZG/VZ 亦有 TPE 日本線但使用者未要求，不列入。
- 設定變更：TPE 航點 17→30；TPE 廉航單程窗航點 7→21（carriers/groups 加 IT，IT 與其他廉航同窗查詢、top50 彙整）；BR 來回航點加 UKB（12）、CI 加 TOY（11）、JX 加 UKB（11）；TPE 航空公司 pill 加虎航（共八家）。每輪刷新窗數約 1,233（TPE 廉航 756＋來回 306；TSA 27；RMQ 144），client 自動連續呼叫至 remaining=0、cron 每日續抓未完成窗。

## 2026-12-15 追加：捷星 GK + 越捷 VZ
- 使用者要求加入捷星、越捷一起比價。
- Kiwi 實測（2026-12 下旬、2027-02、2027-04、2027-07 區間，carriers GK/JQ/3K/VJ/VZ 掃三出發地 × 39 航點，雙向）：
  - 捷星日本 GK：僅 TPE↔NRT（單程 NT$3,735 起）、TPE↔KIX（NT$3,724 起），手提 1 件、托運 0 件；2027-07 區間尚無票（班表未開賣，窗回空值）。JQ/3K 無台灣—日本直飛。
  - 泰越捷 VZ：僅 TPE↔KIX（NT$3,915 起）、TPE↔OKA（NT$2,957 起）、TPE↔CTS（NT$6,072 起），手提 1 件、托運 0 件，全年有票。越南越捷 VJ 無台灣—日本直飛。
  - TSA/RMQ 兩家皆無日本直飛，不列入；兩家航點皆已在 TPE 廉航窗航點內，不新增航點。
- 設定變更：TPE 廉航 carriers/groups 加 GK、VZ（window key 含 groups，舊窗自動失效重抓）；TPE 航空公司 pill 加捷星・越捷（共十家），廉航單程加總可與其他廉航混搭。
- 官網訂票連結（2026-12-15 web search 查證並實際開啟確認）：GK https://www.jetstar.com/tw/zh/home 、VZ https://www.vietjetair.com/zh-TW/

## 2026-12-15 追加：日航 JL + 國泰 CX
- 使用者要求加入日航與國泰一起比價。
- Kiwi 實測（2026-12 下旬、2027-01/02/04/07 區間，來回＋單程搜尋，carriers 篩選，掃三出發地）：
  - 國泰 CX：僅 TPE↔NRT（CX450/451，2027-02 來回 NT$15,287 起）、TPE↔KIX（CX564/565，NT$15,595 起）、TPE↔NGO（CX530/531，NT$16,275 起），皆手提 1 件、托運 1 件，全年有票。TSA/RMQ 無日本直飛。
  - 日航 JL：Kiwi 完全不販售——TPE↔NRT/NGO/OKA/KIX/HND、TSA↔HND 來回與單程搜尋在所有實測月份皆回 0 組（unfiltered 搜尋亦不見 JL）。處理：JL 仍列入 TPE（NRT/NGO）與 TSA（HND）來回抓價窗，每日照常查詢，Kiwi 一開始販售即自動出現票價；在此之前介面選日航時誠實標示抓不到票價並附官網連結，不假造價格。
- 設定變更：TPE 來回 carriers 加 JL（NRT/NGO）、CX（NRT/KIX/NGO），航空公司 pill 加日航・國泰（共十二家）；TSA 來回加 JL（HND），pill 共四家。新增窗為新 key，開啟頁面自動補抓。
- 官網訂票連結（2026-12-15 web search 查證並實際開啟確認）：JL https://www.jal.co.jp/tw/zhtw/ 、CX https://www.cathaypacific.com/cx/zh_TW.html?cm_sp=Change+Language-_-TW-_-zh

## 2026-12-19 追加：「包含來回托運」篩選選項
- 使用者要求機票查詢加一個選項包含來回托運。介面在行李說明下加「全部票價／包含來回托運」切換，開啟後只顯示去程與回程都含托運行李的組合，套用於全期間最便宜卡、每月最低一覽、各天數最低與目的地選單起價。
- 資料沿用既有 Kiwi bagsInfo（checked_bags）：client buildCombos 在挑每日最低價前先濾掉不含托運（或未標示 null/-1）的票價，server cheapestOverall 加 onlyCheckedBaggage 參數，getBoard 目的地摘要新增 cheapestWithCheckedBaggage。無新外部來源、不需重抓；廉航最低價多半不含托運，開啟後通常只剩傳統航空來回票，無組合時顯示說明並可一鍵切回全部票價。
