# HANDOFF

## 核心元資料 (Metadata)
- **Repository**：lianghao02/Gongwen-Autofill-Extension
- **Branch**：main
- **Commit SHA**：v2.0.14（本次提交並推送至 `origin/main`）
- **Skill Version**：v1.0.0
- **Task Type**：IMPROVE / FIX
- **Local Path Hint**：`24_Gongwen-Autofill-Extension`

---

## 目前狀態
可交付並已提交推送（`v2.0.14` 已完成設定中心與編輯頁浮動面板暖紙手帳改版、DocNet 原生 `<本文>` XML 載入引擎現場實測驗證通過、發文字號常駐展開、一鍵列印智慧頁數單／雙面＋清稿預覽自動切編輯模式＋可選自動送印、SPEED30 專案展期中華民國曆修正與去識別化診斷工具；本機自動化測試全數通過）

## 本輪目標
1. 重構 `options.html`／`options.js` 設定中心與 `edms.js` 公文編輯頁浮動面板為暖紙手帳風格，並取消「發文字號」折疊隱藏改為常駐顯示。
2. 根治 `jdocs2` 寫入簽／函內文吞首行、檔號誤植、發文機關資訊等待競態、受文者資訊頁籤與多筆模式切換等問題。
3. 升級一鍵列印：支援從「文件編輯／簽核預覽／清稿預覽」任一模式全自動直達印表機、自動依總頁數決定 1 頁單面／2 頁以上雙面、可選直接自動送印並印完返回編輯頁。
4. 修正 SPEED30 專案展期「預定工作事項」日期出現負數年（`-1797/-1796`）問題，改優先寫入中華民國曆並防呆校驗。

## 基準與已確認事實 (Baseline & Confirmed Facts)
- **目標網域與架構**：`https://edoc.tnpd.gov.tw`（SPEED30 + DocNet `Main2.aspx` + `paraeditx.htm` + `jdocs2/jdoc.htm`）。
- **現場實測已確認 OK 項目**：
  - 檔號及保存年限 `selectx.htm`：成功寫入 `115/210299 (保存年限：3)`。
  - 決行層級 `selectx.htm`：成功寫入「第一層決行」。
  - 簽與函內文 `ParaEditorLoad(g_sPara, xml)`：現場 `[GW_TRACE]` 實證 226～236ms 完整載入「主旨＋說明＋項次＋擬辦」，首尾行與總字數 100% 吻合、預覽列印排版正確。
- **安全護欄**：
  - 純本機運行（`chrome.storage.local`）、零外部連線、零外部 AI、權限鎖定 `storage` 與 `https://edoc.tnpd.gov.tw/*`。
  - 絕不碰自然人憑證 PIN 碼／密碼欄位；絕不點擊 `#elmCall`（取公文號）；「公文資料上傳」與 SPEED30 專案展期「申請」皆紅框停手由使用者親自點擊。
  - 列印自動送印可於浮動面板與設定頁隨時開關，且若指定印表機關鍵字未命中時強制停在紅框 `#elmOK` 前避免誤印。
  - 寫入追蹤與「🔍 檢查畫面」嚴格去識別化，絕不記錄真實公文文字、人名、機關名或文號。

## 已完成 (Completed)
1. **設定中心改版（`options.html`、`options.js`）**：暖紙手帳左側 5 分類導航、常駐展開「發文字號」五格、單／雙面模式下拉（預設 1 頁單面／2 頁以上雙面）與自動送印勾選開關。
2. **浮動面板改版與診斷工具（`edms.js`）**：暖紙手帳三態導航（`✍ 簽`｜`✉ 函／函稿`｜`🖨 一鍵列印`）、常駐發文字號、修正面板與 FAB 疊層、一鍵列印快速開關、去識別化「🔍 檢查畫面（含開啟中彈窗純結構）」與「📋 複製追蹤」。
3. **DocNet 編輯與列印引擎（`edms-main.js`、`edition.js`、`sign-templates.js`）**：
   - `buildDocnetParaXml()` + `ParaEditorLoad` 原生 `<本文>` XML 載入與去識別化追蹤。
   - 檔號／保存年限防呆、`fillDocNo` 欄位掛載等待與列標籤備援、`fillRecipients` `【正本】`/`【副本】` 頁籤與「多筆連續輸入」模式切換。
   - `preparePrint`：清稿／簽核預覽自動點「文件編輯」取回頂部選單、`detectPreviewPageCount`（1 頁自動單面／2 頁以上自動雙面）、`OnPrint()` 多段直達 `printer.htm`、印表機未命中強制停手防呆與印完自動關回編輯頁。
4. **SPEED30 專案展期修正（`odis-main.js`、`odis.js`）**：
   - `fillPlanWorkItem` 優先走原生「新增預定工作事項」編輯列寫入中華民國曆 `YYY/MM/DD` 並防呆校驗，避免 Kendo 重複減 1911 產生 `-1797/-1796` 負數年；無 `#Subject` 時優先退回申請原因；紅底提醒移至左下角支援點擊關閉。
5. **單元測試擴充（`test/docnet-core.js`）**：涵蓋 `4B`、`4C`、`6C`～`6I`、`7B` 等完整自動化驗證與零個資外洩斷言。

## 異動檔案 (Changed Files)
- `extension/manifest.json`（`v2.0.14`）
- `extension/background.js`
- `extension/edition.js`
- `extension/sign-templates.js`
- `extension/edms-main.js`
- `extension/edms.js`
- `extension/odis-main.js`
- `extension/odis.js`
- `extension/options.html`、`extension/options.js`
- `test/docnet-core.js`
- `HANDOFF.md`

## 刻意未修改 (Do Not Do / Deliberately Omitted)
- 未修改 `recorder-extension/` 與 `test/recorder-sanitizer.js`。
- 未更動 `odis.js` 整體視覺樣式（留待後續視需要統一暖紙手帳風格）。
- 未刪除 `extension/` 內舊版未載入檔案。

## 尚未完成 (Remaining Work)
- **🟡 重要（待現場收尾追蹤）**：
  - 若「發文機關資訊」或「受文者資訊」在 `v2.0.14` 現場實測仍有特定彈窗行為差異，可直接點「🔍 檢查畫面」取得去識別化彈窗結構後微調。
- **🟢 改善建議（暫緩）**：
  - 視需要讓 `odis.js` 對齊暖紙手帳風格、更新 `README.md` 與清理舊校網未使用檔案。

## 驗證結果 (Validation)
- `node --check`（`background.js`、`edition.js`、`sign-templates.js`、`edms.js`、`edms-main.js`、`odis.js`、`odis-main.js`、`options.js`）：通過。
- `node test/docnet-core.js`：**ALL docnet-core tests passed!**
- `node test/recorder-sanitizer.js`：**ALL recorder-sanitizer tests passed!**

## Git 狀態
- Branch：main
- Remote：`origin`（`https://github.com/lianghao02/Gongwen-Autofill-Extension.git`）
- Commit / Push：本輪已依使用者指示提交並推送至 `origin/main`

## 發布狀態 (Release Status)
已提交推送（`v2.0.14`）
