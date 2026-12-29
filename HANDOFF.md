# HANDOFF

## 核心元資料 (Metadata)
- **Repository**：`lianghao02/Gongwen-Autofill-Extension`
- **Branch**：`main`
- **Current Version**：主擴充 `v2.5.1`／側錄器 `v1.0.6`
- **Task Type**：`FIX`／`SECURITY`／`DOCS`／`HANDOFF`

---

## 目前狀態
已完成 `v2.5.0` 全線唯讀稽核後的 **`v2.5.1`** 全面修復與收斂：清除疑似真實文號／分局單位與開發機個人路徑、強化「簽／便簽」寫入與列印區分、補齊清單小幫手欄錯位清理與跨 `iframe`／鎖定欄支援、強化單列快捷鈕舊視窗防呆與歸檔驗收順序，以及補強 Windows 安裝精靈防誤刪／重試／CRLF＋BOM 相容性。全套單元測試（含新增第 31 組回歸測試）皆通過。

## 本輪已完成（`v2.5.1`，承接 `e2614a3`）
1. **去識別化與資料潔淨**
   - 清除 `extension/edms-main.js` 註解與 `test/docnet-core.js` 中疑似真實 10 碼文號與實名分局單位，全面替換為明顯假文號（`1150001234`～`1150001237`）與 `測試分局`。
   - 清除 `HANDOFF.md` 開發機個人目錄路徑，同步更新 `README.md`、`SECURITY.md`、`CHANGELOG.md`。
2. **公文編輯／便簽／智慧列印與去識別化 LOG 強化**
   - `extension/edms-main.js`：`createDocumentGuard` 與 `runFillAll` 強制核對「簽 vs 便簽」子類；`openNewDocDialog` 確認清單新增列數、視窗關閉與切至新稿後才回傳完成，並修正「便簽」手動挑選提示字樣；`fillLevel` 於雙欄決行視窗對簽／便簽不再清空原有「分層負責」。
   - `extension/edms-main.js`：`preparePrint` 拒絕不支援的列印目標、同案並存「簽」與「便簽」時精準鎖定文稿與格式不互印、修正清除殘留紅框 ID（`#gw-final-guard-tip`）、補齊直接列印退回分支的 `issues`/`runLog`。
   - `extension/panel-log.js`、`extension/edition.js`、`extension/edms.js`：白名單補列 `便簽`、`lines`、`特殊列印`、`印表機`；`edition.js` 同步 `version: 3`；「存範本」依實際關鍵字顯示「簽」或「便簽」。
3. **清單小幫手欄、跨 `iframe`／鎖定欄與歸檔防呆**
   - `extension/odis-main.js`：`renderGridHelperColumn` 切至無按鈕分頁自動清除舊 `<th>`/`<col>`、無文號列補齊空 `<td>`、隱藏欄自動換算 `<colgroup>` 索引；`findRowByDocNumber`、`selectOnlyRowCheckbox`、`openDocFromGrid`、`openAndFillArchiveModal`、`verifyArchiveCompleted`、`openProjectControlForDoc` 全面支援同源 `iframe` 與 `.k-grid-content-locked`。
   - `extension/odis-main.js`、`extension/odis.js`：單列快捷「📁 歸檔」與「專案管制申請」遇舊視窗未關閉一律拒填；歸檔 `capturedFields` 改於 `GW_SPEED30_VERIFY_ARCHIVE` 驗收通過後才寫入記憶；`readToDoGridRowsWithWait` 遇 loading 期間不因舊 `dataSource` 提前跳出；補齊 `checkPinGuard` 實作與登入頁背景輪詢守衛。
4. **安裝精靈、Windows 編碼與側錄器收斂**
   - 新增 `.gitattributes` 鎖定 `*.bat` 與 `release/installer/*.txt` 為 CRLF；`安裝與更新說明.txt` 轉為 UTF-8 BOM + CRLF 並補入舊自訂資料夾移轉提醒；`點我安裝或更新.bat` 補 GPO 阻擋 PowerShell 提示。
   - `release/installer/install-helper.ps1`：新增同目錄與非預設非空目錄防誤刪保護、檔案鎖定 3 次重試與繁中錯誤引導。
   - `recorder-extension/popup.js`、`content.js`：修正 `DEFAULT_TAG` 對齊 `VALID_TAGS`、補浮動條移除時解除 `window` `blur` 監聽並更新剪貼簿失敗文案。
5. **回歸測試補齊**
   - `test/docnet-core.js`：新增第 31 組測試（涵蓋無按鈕分頁清除小幫手欄、單列快捷舊視窗阻擋、同案簽／便簽列印精準分流、雙欄決行保留分層負責、寫入護欄阻擋跨子類覆蓋）。

## 驗證結果 (Validation)
- `npm test`（`npm run check` + `test/docnet-core.js` 全 31 組 + `test/batch-engine.js` + `test/recorder-sanitizer.js` + `test/recorder-background.js`）：**全數通過**。
- `node --check test/ui-smoke.js`：**通過**。

## 下一步建議動作 (Next Recommended Action)
1. 若準備對外發布 `v2.5.1` 安裝包，可於 Windows 本機執行 `release/build-github-release.ps1` 重新打包 `Gongwen-Autofill-v2.5.1.zip` 並建立 `v2.5.1` Release。
2. 機關日常實機持續試用新介面與 `速／密` 旁歸檔小按鈕；若有微調回饋再開新對話承接本檔。
