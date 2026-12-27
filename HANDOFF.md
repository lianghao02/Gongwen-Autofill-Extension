# HANDOFF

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
