# HANDOFF

## `v2.2.0` 交付版（分支 `main`，整合 `v2.1.2` `afde71c`＋批次作業共用架構）

1. **已審查並整合 `v2.1.2`（`afde71c`）**：主擴充單筆 UI／UX 優化（案次號編輯、內文放大、設定頁搜尋／拖曳排序／變數預覽／字級寬度與單分類還原）＋側錄器 `v1.0.2`（預設僅匯出本次側錄、自動移除內部 `session` 鍵）。
2. **新增 `v2.2.0` 共用批次排隊架構（`extension/batch-engine.js`）**：
   - 統一納入全部 6 種批次類型：`批次簽`、`批次函`、`批次簽＋函`、`批次專案管制申請`、`批次歸檔`、`批次列印`（支援 `簽`、`函稿（供核批）`、`函（有受文者）`、`申請單（列印／PDF）`）；嚴守「編輯僅分簽／函、函與函稿共用資料、僅列印區分」原則。
   - 佇列狀態以純 JSON 持久化於 `chrome.storage.local`（`gwBatchQueueState`），零新增權限（維持僅 `storage`），支援整頁跳轉續接與跨分頁即時同步。
   - 6 項安全紅線（預設全部不勾選、每筆文號核對、不自動上傳陳核、專案管制與歸檔不自動送出、遇 PIN 強制停止）鎖死於資料層與設定頁，任何匯入或設定修改皆不可解除。
   - 實機 SPEED30 清單與操作抽離為獨立 Adapter（待實機側錄 `local-trace-v22.json` 接線前採安全暫停 `createPendingLiveAdapter` 絕不誤點，並附去識別化模擬預演 `createSimulationAdapter` 供操作演練）。
3. **新增批次設定中心與批次作業中心 UI**：
   - `options.html` / `options.js` 新增第 6 分頁「📦 批次作業」（6 項唯讀鎖定護欄＋可調批次偏好，完整納入 `Ctrl+S`、單分類還原與 JSON 備份還原）。
   - `odis.js` 整合雙分頁「📋 專案管制申請（預設開啟，不干擾日常操作）」與「📦 批次作業中心」；`edms.js` 新增跨分頁批次進度條（無進行中佇列時自動隱藏）。
4. **自動化驗證**：`npm test`（`check` + `docnet-core` + `batch-engine` + `recorder-sanitizer` + `recorder-background`）全數通過。下一步請依 [`docs/V2.2-ROADMAP-AND-CAPTURE.md`](docs/V2.2-ROADMAP-AND-CAPTURE.md) 完成實機側錄 `local-trace-v22.json` 後，依序接上 `v2.2.1` → `v2.5.0` 實機 Adapter。

## AGY 介面複驗（基準 `2ba07b3`，分支 `codex/agy-review`）

主擴充功能 `2.1.2`、側錄器 `1.0.2`。以 `git diff 2ba07b3...HEAD` 檢查本輪。僅更新審查分支，未合併或推送 main。未變更 MAIN world 的填文、申請及列印引擎，也未增加瀏覽器權限。

### 建議複驗順序

1. **填文**　簽、函的案次號改由可見欄位讀寫。驗證帶入、修改、另存範本、切換、清空。變更分類號且案次號非空時，按寫入或存範本需確認，取消應回到案次號欄位。函和函稿仍共用一份函資料，只在列印時選格式。
2. **列印**　分別選固定單面、固定雙面及依頁數自動，核對設定頁和面板文案。面板自動送印開關立即儲存，儲存中鎖定列印，失敗還原。分辨手動確認、強制停手和送印成功。若已點確定但印表機視窗未關，應先核對佇列以免重印。
3. **面板**　驗證發文字號收合摘要、內文放大、進階工具、拖曳歸位及重開狀態。面板位置和展開狀態只記在該網站本機儲存，未新增公文草稿持久化。以短視窗、精簡寬度及大字驗證表單捲動、主按鈕和提示。專案管制收合可見天數與工作事項來源，小數天數會攔截，修正後應清除該警告。
4. **設定**　驗證名稱或關鍵字搜尋、同類範本拖曳、前移後移及變數預覽。個人與備份提供字級、寬度、上次要求下載備份的本機時間，以及個別分類還原。還原單一分類只改草稿，按儲存後生效，既有「重設全部設定」則經確認後直接儲存。舊設定缺少 `panelPrefs` 時採標準字級與寬度。
5. **側錄**　用兩輪虛構資料測試。「僅本次」依保留事件的 session 與本次 startedAt 完整比對，停錄後仍可選用。舊版無標記資料只列入「全部紀錄」。切換範圍時筆數、預覽、辨識提示、複製與下載須一致。匯出移除 session，保留既有 JSON 格式。新一輪重設範圍，本次零筆禁止匯出。「清空全部」經確認後仍刪除所有批次。

### 本輪測試與限制

- `npm test` 涵蓋語法、Manifest、DocNet 核心、側錄遮罩和背景測試，新增顯示偏好與匯入、列印規則、批次隔離和舊資料案例。
- `npm run test:ui` 為獨立的 Playwright 測試，需要可載入的 `playwright` 套件與 Chromium，可用 `CHROMIUM_PATH` 指定執行檔。測試攔截網路請求，只用本機 HTML、模擬儲存、訊息及測試資料。已驗證 1180 × 757 與 940 × 605 視窗，以及複製和實際產生的下載 JSON 事件一致。
- 仍待機關環境確認 MV3 整合、DocNet 格式選單實際文字、Kendo 控制項和實體印表機。未操作真實公文、送件或送印。`local-trace-v22.json` 只留本機，不入版控。

## AGY 獨立審查修復（基準 `e875a1f`，分支 `codex/agy-review`）

本次未合併 `main`。請以 `git diff e875a1f...HEAD` 檢視本輪變更。編輯仍只有簽、函兩類，函（有受文者）和函稿（供核批）共用同一份資料，只在列印時選格式。

1. **列印**　`preparePrint` 在切換文稿、格式、呼叫 `OnPrint()`、備援列印及按下 `printer.htm #elmOK` 前複驗文號、取消狀態與 PIN。切換後重新讀取選單，不沿用舊節點。函與函稿比對完整格式名稱，缺選單、未命中、送印前選取失效或退回頂部列印時一律紅框停手。已讀到的文號變更、消失或各框架不一致時中止。若全程讀不到文號，仍無法核對案件身分。
2. **專案管制申請**　說明、起日、迄日三欄皆未渲染時，即使有新增鈕，資料齊全且 Grid 可用仍可透過 `dataSource.add()` 新增。部分渲染或無可用備援時不儲存工作事項，保留已填基本欄位，在面板及申請鈕紅框提示人工補填。僅捕捉欄位不齊的例外，PIN、取消或其他錯誤仍中止。兩條路徑均在儲存前檢查憑證，不自動按申請。
3. **側錄**　導航標籤涵蓋 DocNet 選單、按鈕、樹狀項目及有互動屬性的節點。一般 div 只辨認已知導航詞。排除資料列和選項區，短標籤仍經遮罩。原生與 Kendo 選單只匯出 ID 包含 `DecisionType` 或等於 `ApplyMonitorItem` 的前 40 筆遮罩選項。「決行選項」提示只計入前者，避免把專案管制項目當成歸檔證據。
4. **取消與單欄操作**　傳遞操作參數至表單、文號及受文者等待迴圈，收到相符的 `GW_DOCNET_REQ_ABORT` 即於下次輪詢退出。單欄操作共用文號鎖。
5. **HiPKI**　編輯、專案管制及側錄腳本均補上 HiPKI 標題辨識。
6. **掃描提示**　分頁網址缺失、無法解析或非 HTTP(S) 時拒絕掃描，浮動條顯示背景回覆或連線錯誤。
7. **介面**　預設範本加上 ★，創簽稿搜尋按鈕改為滿寬並留出下方間距。

### 本輪驗證

- `npm test` 全數通過，涵蓋語法與 Manifest、`docnet-core`、`recorder-sanitizer`、`recorder-background`。新增測試含列印缺格式、選項失效、文號變更、中止等待、Grid 備援、部分填入、HiPKI、導航與資料列隔離、下拉遮罩及非網頁分頁拒絕。
- Chromium 使用本機虛構頁面及模擬 Chrome API，確認預設星號、搜尋按鈕間距、樣板搜尋、三層框架掃描、導航及決行提示、掃描失敗訊息及停錄。未連線實際公文系統、送印或送出申請。
- 仍須在獲准環境以測試案件確認實際 MV3 通訊、格式選單名稱及 Kendo 欄位。若實際格式名稱與「函」「函稿」不同，請先人工核對，保留停手機制。

## 前一輪 AGY 審查版（分支 `codex/agy-review`，基於 `f632932`）

請先執行 `git diff f632932...HEAD --stat` 與 `npm test`，再核對下列行為。請列出問題的檔案、行號與重現步驟，並分開標示已驗證及待實機確認的項目。

1. 編輯頁與範本只分「簽」和「函」。同一筆函僅在列印時依用途選格式，不根據核批狀態自動切換。請用模擬預覽確認「函」與「函稿」切換時只變更格式、文稿不變。
2. 檢查跨步驟文號變更、PIN 視窗、工作事項欄位不齊，以及舊版列印偏好部分匯入時的停手機制。
3. 在獲准的測試環境用虛構資料核對側錄器的跨框架快照、白名單、停止後延遲事件和匯出遮罩。不要上傳側錄檔或實際送印、送出公文。

### 本次變更與驗證範圍

- 編輯文稿只有簽、函兩類。舊範本的「函」與「函稿」都沿用 `docKind: '函'`，保留原有各組範本內容與 ID。列印同一筆資料時，選「函」印出受文者，選「函稿」送核批。
- 主擴充沿用 2.1.1 版號。設定頁可分別為簽、函指定預設範本，並設定創簽稿樣板關鍵字。編輯面板「創簽稿・搜尋樣板」只協助搜尋，需人工選取、確認和切換至正確編輯頁。
- 一鍵寫入在能辨識簽／函時攔截不符的種類。可讀取 `EditorKeyInfo.DocNumber` 時，跨步驟核對文號，發現不一致或消失即停止，先前欄位不會回滾。全程無文號時仍保留舊版手動單件功能。未開放自動選稿、批次或送出。
- 修復部分匯入舊版列印偏好、範本超量儲存、工作事項欄位未齊仍嘗試儲存等問題。側錄器 1.0.1 加強遮罩、背景白名單與工作階段檢核，並提示七項結構線索。
- 驗證方式為 `npm test` 和 Chromium 模擬網頁與 Chrome API。尚未以實際 MV3 安裝或內網案件驗證。依 [側錄清單](docs/V2.2-ROADMAP-AND-CAPTURE.md) 取得介面結構後再開發自動導航和批次。送出後流程仍需由有權限者以測試環境確認。

## 以下為原版交接紀錄

## 核心元資料 (Metadata)
- **Repository**：`lianghao02/Gongwen-Autofill-Extension`
- **Branch**：`main`
- **Version**：`v2.1.1`（3 視角金魚全專案評估＋方案 C 全餐修復後推送至 `origin/main`）
- **Task Type**：AUDIT / FIX / CLEANUP
- **Local Path Hint**：`24_Gongwen-Autofill-Extension`

---

## 目前狀態
可交付並已通過 `npm test`（語法與 Manifest 檢查＋`test/docnet-core.js`＋`test/recorder-sanitizer.js` 全數通過）。本輪完成 3 視角金魚體檢後，已將 `recorder-extension/` 與 `extension/` 全部阻斷項、安全護欄強化、用語統一正名（「專案管制申請」）與舊桃園殘留檔案清理一次落地。

---

## 本輪完成重點（`v2.1.0` → `v2.1.1`）

### 1. 去識別化側錄器（`recorder-extension/`）全面排雷
- **修正快照必敗（MV3）**：`content.js` 收到 `GW_REC_TAKE_SNAPSHOT` 立即呼叫 `sendResponse({ ok: true })`，並於頂層控制條明確提示全框架掃描。
- **補齊 SPEED30／DocNet 關鍵結構擷取**：新增擷取 `data-speed-id`、`data-speed-control`、`data-speed-url`（僅路徑）、`<a class="k-button">` 工具列按鈕、`<select>` 全部 `<option>` 選項清單、MAIN world Kendo DropDownList `dataSource` 選項代碼、Kendo Grid `columns`/`th[data-field]`（絕不退回取資料列當表頭）與 `#tempStorage` JSON 鍵名結構。
- **零掉事件與嚴格去識別化**：`click`/`change`/`focusout` 改採同步即刻送出，避免關窗／PostBack 漏錄；超長文字一律全遮蔽為 `[TEXT:LEN:N]`（不留前綴明文）；強制排除 `input[type="password"]` 讀取與可見 PIN／憑證視窗；所有 `postMessage` 鎖定 `location.origin` 並以唯一 `probeToken` 消除併發汙染。
- **體驗與防呆**：修復舊版 `'專案展期'` 標籤遷移避免下拉空白；清空紀錄加 `confirm`；開始側錄單次原子寫入白名單；掃描前核對目前分頁是否命中白名單；浮動條移至左下角避免與主擴充右下 FAB 重疊；`background.js` 補齊 `try/catch` 與儲存配額自動裁切。

### 2. 主擴充功能（`extension/`）阻斷項修復與正名 `v2.1.1`
- **`odis-main.js` 安全護欄與穩定度**：
  - `reasonCode` 鎖定嚴格白名單 `/^Reasons([1-6]|Z)$/` 且驗證為 `INPUT[type="checkbox"]`（杜絕異常 ID 誤點 `#ApplyProjectControl`）。
  - 補齊 `setFieldValue` 拒絕密碼欄、`isVisible` 檢查 `opacity: 0`、跨步驟複驗 `hasPinGuard`、Kendo DropDownList 優先以 `ddl.value()` / `optionLabel` 偏移選取、`waitForPlanInputs` 等待三欄齊備、`GW_SPEED30_EXT_ABORT` 逾時中止與拒絕 opaque `'null'` origin。
- **`edms-main.js` 自動列印 4 煞車與追蹤消毒**：
  - 補齊「印表機清單缺失／空白時觸發未命中煞車」、「預覽缺文稿與格式選單即強制停手」、「切文稿／格式後二次採樣確認頁數穩定」、「走頂部列印備援且曾切文稿／格式時強制停手」、「點擊列印確定後驗證 `printer.htm` 關閉才關預覽」。
  - `GW_DOCNET_REQ_ABORT` 改比對 `activeReqId`（避免 3 秒 `INSPECT` 逾時誤殺執行中任務）；`fillBody` 錯誤追蹤僅記 `errType` 絕不輸出原始錯誤字串；`setFieldValue` 拒絕密碼欄；拒絕 opaque `'null'` origin。
- **`sign-templates.js`、`options.js`、`options.html`、`edms.js`、`odis.js`**：
  - 修復舊版 `printPrefs.stopBeforeConfirm: true` 遷移不再翻轉為自動送印、舊版 `duplex: false` 正確遷移為 `simplex`、範本 ID 自動去重與上限 200 組、`validateImportConfig` 嚴格檢核物件型別並區分部分匯入（保留既有範本）。
  - 設定頁與編輯頁完整支援並保留 `caseNo`（案次號）；設定頁跨分頁更新衝突警示防靜默覆蓋；修復浮動面板拖曳遮罩缺 `lostpointercapture`/`window.blur` 鎖頁與拖曳後動態 `maxHeight` 裁切；`edms.js` 不再於重開時強搶分頁、未修改表單隨設定即時同步。
  - 全介面與設定用語統一正名為「**專案管制申請**」（一般公文轉專案），保留底層儲存鍵向下相容。

### 3. 專案潔淨化與藍圖對齊
- 移除舊桃園／石門國小殘留檔：`docs/store/`（含衝突的 `privacy-policy.html`）、`docs/ADAPTATION-GUIDE.md`、`docs/simulator/`、`CONTRIBUTING.md`、`.github/ISSUE_TEMPLATE/` 與過期 `package-lock.json`。
- `package.json` 清除未使用的 `axe-core`、`jsdom`、`pdfjs-dist` 達成零外部相依，`npm test` 納入全部 `.js` 與 `manifest.json` 語法檢核；更新 `README.md`、`SECURITY.md` 與 `docs/V2.2-ROADMAP-AND-CAPTURE.md`（納入 4 項架構避坑）。

---

## 下一階段（`v2.2`～`v2.4`）
請見 [`docs/V2.2-ROADMAP-AND-CAPTURE.md`](docs/V2.2-ROADMAP-AND-CAPTURE.md)，內含 5 步側錄清單、分階段藍圖與本機開工指令。
