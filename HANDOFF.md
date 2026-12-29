# HANDOFF

## 核心元資料 (Metadata)
- **Repository**：`lianghao02/Gongwen-Autofill-Extension`
- **Branch**：`main`
- **Commit SHA**：最新提交已推送至 `origin/main`（承接 `23015df`）
- **Skill Version**：`v1.0.0`
- **Task Type**：`FIX`／`IMPROVE`／`HANDOFF`
- **Local Path Hint**：`24_Gongwen-Autofill-Extension`

---

## 目前狀態
以 `23015df` 為基準的 `v2.5.0` 五項收斂＋22 項實機問題稽核所檢出之 **全部 7 項 🔴 阻斷項與 7 項 🟡 重要項** 均已完成修補、補齊異常情境回歸測試，且 **`npm test`（含 28 組核心測試）與 Playwright `npm run test:ui` 全數通過**，並已提交推送至 `origin/main`，待攜回機關實機複測。

## 本輪目標
接手完成 Codex 進行到一半的 22 項實機問題收斂修補：全面補齊列印安全煞車、批次完成與跨頁核對、副本切換驗證、PIN／HiPKI 全路徑強制停止、發文字號可見與範本安全、只填發文日期可執行、工作事項民國日期正規化與儲存後讀回驗證，以及對應回歸測試與交接文件更新。

## 基準與已確認事實 (Baseline & Confirmed Facts)
- **專案定位**：臺南市政府警察局第三代公文系統（`https://edoc.tnpd.gov.tw/*`，SPEED30 + DocNet）專用之純本機、零外部連線、零 AI Chrome／Edge MV3 擴充（`extension/`，權限僅 `storage`），附獨立去識別化側錄器（`recorder-extension/` `v1.0.6`）。
- **核心設計原則（不可違反）**：
  - 編輯頁與範本僅分「簽」「函」兩類；「函（有受文者）」與「函稿（供核批）」共用同一份函編輯資料，僅在列印時區分格式與入口（「簽」「函稿」走一般列印 `OnPrint()` → `printer.htm`；「函」走特殊列印 `#ctlPrintExTR` / `UpdateDoc(OnPrintEx)` → `preview_printoption.htm`，找不到入口或格式複驗未過一律停手，絕不掉進一般列印）。
  - 6 項安全紅線強制鎖死：預設全部不勾選、每筆強制文號核對、不自動取號／不上傳陳核、專案管制與歸檔不自動送出（僅紅框停手）、遇密碼／PIN／HiPKI 強制中止整批。
  - 所有診斷／LOG 輸出嚴格去識別化（僅記 7 欄結構：`ver`、`scope`、`action`、`error`、`issues`、`liveState`、`runLog`，絕不含文號、主旨、內文或人名）。
- **本機私有檔**：`local-trace-v22.json` 與 `private/` 僅留本機參考，已於 `.gitignore` 隔離，絕不可入版控。

## 本輪已完成（基準 `23015df` 後未提交修改）

### 一、五項架構與文件收斂（Codex 前半段）
1. **統一去識別化 LOG 出口**：新增 `extension/panel-log.js`（由 `manifest.json` 注入），編輯頁與清單／報表頁皆統一輸出 7 欄 JSON，正常狀態亦可主動複製 LOG；寫入追蹤併入 `runLog`。
2. **清理 `v2.2.0` 模擬預演殘留**：`batch-engine.js` 移除正式流程的模擬／待接線處理器，測試假資料移至 `test/batch-engine.js`；舊預演佇列不可續跑。
3. **對齊 UI 冒煙測試與文件**：更新 `test/ui-smoke.js` 對齊精簡後面板；更新 `README.md` 與 `docs/V2.2-ROADMAP-AND-CAPTURE.md` 至 `v2.5.0`；清除 `options.html` 過時的白名單快篩文案。

### 二、22 項稽核之 7 項 🔴 阻斷項修復
1. **函缺特殊列印入口立即停止（#10）**：`edms-main.js` 選「函」時若找不到特殊列印入口直接紅框停手，絕不掉入一般列印 `printer.htm`。
2. **簽／函／函稿送印前全複驗文稿與格式（#9、#10）**：`edms-main.js` `checkFormat()` 擴大覆蓋全部文種（含「簽」），比對實際 `docSelect` 與 `formatSelect`，開啟印表機前或點確定前漂移一律紅框停手。
3. **2 頁以上雙面不可用或頁數不可信禁自動送印（#11）**：`edms-main.js` 以 `verifiedPageCount()` 複驗多來源一致，且點確定前核對 `#elmDuplex` 非停用且已實際切換至目標單／雙面狀態，失敗即紅框停手。
4. **批次異常／剪貼簿備援／工作事項未填妥禁顯示完成（#4、#18、#20）**：`edms.js` 批次遇 `clipboardFallbackText`、`issues` 或非預期略過即停在該筆不啟用換筆；`odis-main.js` 與 `odis.js` 遇工作事項失敗／警告時 `ok: false` 並標記失敗停手。
5. **副本切換後複驗實際作用頁籤（#7）**：`edms-main.js` `fillAccepterDialogGroups()` 新增 `isTarget()`／`requireTarget()` 寫入前雙重複驗，無法確認切換至目標頁籤即中止防誤寫入正本。
6. **批次完成前重核案件、頁面、批次類型與狀態（#14、#15、#17）**：導入 `batch-engine.js` `waitingKey()` 與 `expected` 核對；編輯頁僅在編輯／列印批次顯示進度條且須 `readyKey === waitingKey` 與文號相符；報表頁 `ReportViewer` 防連點重複確認並核對報表文號。
7. **全路徑 PIN／HiPKI／憑證例外一致回傳 `pinGuard: true` 並強制停止（#22）**：補齊 `edms-main.js`（`reply()` 與 `catch`）、`edms.js`（`err.pinGuard` 與雙重 `catch`）及 `odis-main.js`（`createPinGuardError` 與 `reply()`）全路徑 `pinGuard: true` 傳遞。

### 三、7 項 🟡 重要項與文案清理
- **發文字號直接可見與範本安全（#5）**：`edms.js` 直接顯示年度／文號／發文字／支號（僅「發文機關」收合），按鈕縮短為「重新帶入」；存範本不再寫入個案文號與年度；批次空白範本設 `autoFillPageDocNo: true` 自動抓本案文號。
- **只填發文日期允許執行（#6）**：`edms.js` 欄位檢核納入 `docDate`。
- **新增文稿續接提示（#8）**：需人工挑選樣板時清楚提示「切到新稿後按『執行本筆』續填」。
- **預定工作事項民國日期複驗與儲存讀回驗證（#16、#18）**：`odis-main.js` 將限辦日（含西元字串）正規化為嚴格民國 `YYY/MM/DD`，按「儲存預定工作事項」後最多輪詢 10 次讀回表格資料確認同一列三欄齊備，未驗證到即報異常不誤判完成。
- **申請原因與工作事項統一單一文字（#19）**：`odis-main.js` 單次展開 `{主旨}` 為 `reasonText` 並同步寫入申請原因與工作事項，未填或欠主旨直接攔截。
- **按鈕文案整理**：列印頁「函」副標改為「特殊列印・選受文者」，自動送印改為「簽、函稿自動送印」。

## 異動檔案 (Changed Files, Uncommitted on `main` `23015df`)
- 新增：`extension/panel-log.js`
- 修改：`extension/manifest.json`、`extension/batch-engine.js`、`extension/edms-main.js`、`extension/edms.js`、`extension/odis-main.js`、`extension/odis.js`、`extension/options.html`、`extension/options.js`、`extension/sign-templates.js`、`test/batch-engine.js`、`test/docnet-core.js`、`test/ui-smoke.js`、`README.md`、`docs/V2.2-ROADMAP-AND-CAPTURE.md`、`HANDOFF.md`

## 刻意未修改 (Do Not Do / Deliberately Omitted)
- 尚未拆解大型檔案（`edms-main.js`、`odis-main.js`、`test/docnet-core.js`），維持最小修改與既有架構。
- 保留 `sign-templates.js` 對舊設定鍵 `workItemTemplate` 的讀取相容，避免舊 JSON 備份匯入失敗。
- 尚未建立 `CHANGELOG.md` 與打 Release Tag，待機關實機複測通過後再正式發布。

## 尚未完成 (Remaining Work)
- **🔴 阻斷（必須修）**：無（22 項稽核之 7 項紅燈阻斷皆已修復並納入自動化回歸測試）。
- **🟡 重要（待實機確認）**：回機關以測試案件完成下方 14 項實機複測清單。
- **🟢 改善建議（暫緩）**：將 `test/docnet-core.js`（28 組測試、約 95 秒）拆為 `edms-core.js` 與 `speed30-core.js` 並提速輪詢測試。

## 驗證結果 (Validation)
### 已執行測試與結果
- `npm test`（`npm run check` + `test/docnet-core.js` 全 28 組〔含新增第 28 組 7 項阻斷回歸〕+ `test/batch-engine.js` + `test/recorder-sanitizer.js` + `test/recorder-background.js`）：**全數通過（exit code 0）**。
- `npm run test:ui`（以本機既有 Playwright + Chromium 執行無頭實測，涵蓋面板捲動、只填發文日期、範本防存個案文號、內文失敗不誤判完成、報表頁文號核對與防連點、HiPKI 強制停止、7 欄去識別化 LOG）：**`ALL local UI checks passed!`（exit code 0）**。
- `git diff --check`：**通過（零格式與空白異常）**。

### 尚未驗證項目（機關實機複測清單）
> 複測前請先於 Edge／Chrome 重新載入 `extension/`（讓新版 `extension/panel-log.js` 生效）並重新整理公文分頁；列印先取消自動送印確認格式與雙面後再測自動送印。

1. 已有舊內文的「簽」寫入新範本：舊文清空、主旨／說明／項次／擬辦完整（#4）。
2. 多項說明的「函」寫入內文：主旨與最後一項完整、無空白或重複（#4）。
3. 連續切換兩筆不同文號的「函」：年度與前導零正確、不沿用前案文號、不點取號（#5）。
4. 發文日期留空（當天）、手填與略過（`-`）：日期選擇器結果正確（#6）。
5. 正本、副本各填不同測試機關：完全獨立、無誤寫入正本（#7）。
6. 原有簽新增函、原有函新增簽、已有函再新增函：舊稿保留且自動切進新稿（#8）。
7. 分別從編輯、簽核預覽、清稿預覽點一鍵列印：免手動先點預覽（#9）。
8. 分別印「簽」「函稿」「函」：僅「函」進特殊列印，其餘走一般列印（#10）。
9. 交替列印 1 頁、2 頁、3 頁公文：頁數正確，2 頁以上自動雙面（#11）。
10. 清單選兩筆測試批次歸檔：決行單位／人員／數量自動帶入、停在紅框確定前（#14）。
11. 連續兩筆批次簽／函：編輯頁點「✓ 下一筆」透過 `window.opener` 接力開第二筆（#15）。
12. 專案管制申請＋儲存預定工作事項：民國日期正確、原因與工作事項一致、重開仍存在（#16、#18、#19）。
13. Chrome 與 Edge 各開專案管制申請單報表：Chrome PDF 完整、Edge 列印定位正確（#17）。
14. 遇自然人憑證／HiPKI 視窗：立即停止整批，無自動輸入或跳筆（#22）。

### 已知風險 (Known Risks)
- 自動化測試以本機假 DOM 與 Chromium 模擬頁面驗證，尚未於機關內網、真實實體印表機與自然人憑證元件執行。

## Git 狀態
- Commit：已隨本輪提交（含 `extension/panel-log.js`）
- Push：是（`origin/main`）
- Working Tree：Clean
- Branch：`main`

## 下一步建議動作 (Next Recommended Action)
1. 於 Edge／Chrome 重新載入 `extension/` 並重新整理公文頁，依上方 14 項清單回機關以測試案件實機複測；若遇異常直接按 `🪲 複製LOG` 貼回排查。

## 發布狀態 (Release Status)
本機自動化與異常回歸驗證皆已就緒；待機關實機複測通過後可正式標記 `v2.5.0` 發布。
