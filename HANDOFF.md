# HANDOFF

## 核心元資料 (Metadata)
- **Repository**：`lianghao02/Gongwen-Autofill-Extension`
- **Branch**：`main`
- **Commit SHA**：待本輪推送後更新為最新提交（承接 `3ee8e81`）
- **Skill Version**：`v1.0.0`
- **Task Type**：`IMPROVE`／`FIX`／`DOCS`／`HANDOFF`
- **Local Path Hint**：`24_Gongwen-Autofill-Extension`

---

## 目前狀態
基於實機測試回饋完成四項體驗與容錯升級（決行層級改按鈕＋函分層負責自動連動、簡易存查改用「便簽」、批次作業補上「略過本筆」、側錄器瘦身為極簡診斷版），同步更新主 `README.md` 使用摘要與 `recorder-extension/README.md`，全套自動化測試（29 組核心測試＋批次＋側錄器＋Playwright UI 實測）皆已通過並準備推送至 `origin/main`。

## 本輪目標
依實機測試截圖、側錄檔與 `🪲 複製LOG` 回饋收斂四項現場痛點並補齊使用摘要文件：
1. 決行層級由手打改為按鈕，且僅「函」於第二層決行自動帶入分層負責。
2. 「簡易存查（擬存參）」改以「便簽」樣板作業，操作邏輯與「簽」一致且不互蓋。
3. 批次歸檔遇到已決行或待確認卡住的案件時，提供「略過本筆」直接續跑下一筆。
4. 側錄器瘦身為極簡診斷版，並於 `README.md` 補上快速使用摘要。

## 基準與已確認事實 (Baseline & Confirmed Facts)
- **專案定位**：臺南市政府警察局第三代公文系統（`https://edoc.tnpd.gov.tw/*`，SPEED30 + DocNet）專用之純本機、零外部連線、零 AI Chrome／Edge MV3 擴充（`extension/`，權限僅 `storage`），附獨立去識別化極簡側錄器（`recorder-extension/` `v1.0.6`）。
- **核心設計原則（不可違反）**：
  - 編輯頁維持「簽」「函」「一鍵列印」三分頁；「簡易存查（擬存參）」置於「簽」分頁下並以 `newDocKeyword: '便簽'` 精準區分「便簽」與「簽」。
  - 決行層級僅設「第一層決行」「第二層決行」（機關不用第三層決行），系統 `☑ 顯示決行層級框` 維持預設打勾；分層負責僅限「函」使用。
  - 6 項安全紅線強制鎖死：預設全部不勾選、每筆強制文號核對、不自動取號／不上傳陳核、專案管制與歸檔不自動送出（僅紅框停手）、遇密碼／PIN／HiPKI 強制中止整批。
  - 所有診斷／LOG 輸出嚴格去識別化（7 欄結構 JSON）。
- **本機私有檔**：`local-trace-v22.json` 與 `private/` 僅留本機參考，已於 `.gitignore` 隔離，絕不可入版控。

## 本輪已完成（承接 `3ee8e81`）
1. **決行層級改按鈕＋函分層負責自動連動**
   - `extension/sign-templates.js`：集中匯出 `DECISION_LEVELS`、`SECOND_LEVEL_DELEGATION`（`本案依分層負責規定授權業務主管決行`），並保留明確清空之空值。
   - `extension/edms.js`、`extension/options.html`、`extension/options.js`：簽與函同步改為 `[ 第一層決行 ]` `[ 第二層決行 ]` 單選按鈕（再點取消＝略過不動）；「函」選第二層自動帶入分層負責，選第一層或取消自動清空；「簽」無分層負責欄位。
   - `extension/edms-main.js`：修正「函」切回第一層時主動清空系統 `SelectXObject_INPUT0` 避免殘留，並強化 `selectx.htm` 優先依列文字標籤定位欄位。
2. **簡易存查改用「便簽」**
   - `extension/edition.js`、`extension/sign-templates.js`：預設 `tpl-sign-archive` 加上 `newDocKeyword: '便簽'`，`normalizeConfig` 升至 `version: 3` 自動一次性升級既有舊設定（保留原檔號／內文／個人設定，v3 後尊重手動修改）。
   - `extension/edms-main.js`、`extension/edms.js`：精準辨識 `範本檔：便簽`（狀態列顯示「便簽編輯」）、切換與新增樣板不與一般「簽」互蓋、一鍵列印「簽」相容便簽；面板執行鈕動態顯示「便簽」。
3. **批次作業補上「⏭ 略過本筆（換下一筆）」**
   - `extension/batch-engine.js`：`skipCurrent()` 支援 `{ autoAdvance: true }`，半自動模式因卡住暫停時略過可直接進下一筆。
   - `extension/odis.js`：批次待確認或暫停時顯示 `⏭ 略過本筆（換下一筆）`，清掉前筆歸檔監聽與快照並自動開下一筆；進度列同步顯示 `略過 N`。
4. **側錄器瘦身為極簡診斷版＋README 使用摘要**
   - `recorder-extension/popup.html`、`recorder-extension/popup.js`：移除 7 步引導盒、9 項標籤、覆蓋率與全紀錄範圍下拉；改為「開始／停止側錄＋掃描畫面表單＋下載／複製／清空＋折疊白名單」，保留完整 `sanitizer.js` 去識別化。
   - 更新 `README.md`（新增頂部快速使用摘要並對齊最新功能）與 `recorder-extension/README.md`。

## 異動檔案
- `extension/batch-engine.js`、`extension/edition.js`、`extension/edms-main.js`、`extension/edms.js`、`extension/odis.js`、`extension/options.html`、`extension/options.js`、`extension/sign-templates.js`
- `recorder-extension/popup.html`、`recorder-extension/popup.js`、`recorder-extension/README.md`
- `test/batch-engine.js`、`test/docnet-core.js`、`test/ui-smoke.js`
- `README.md`、`HANDOFF.md`

## 刻意未修改 (Do Not Do / Deliberately Omitted)
- 保留 `recorder-extension/sanitizer.js` 既有導出函式與全部去識別化規則，確保最小異動與既有測試穩定。
- 尚未建立 `CHANGELOG.md` 與打 Release Tag，待後續使用者確認要正式發布時再辦理。

## 驗證結果 (Validation)
- `npm test`（`npm run check` + `test/docnet-core.js` 全 29 組 + `test/batch-engine.js` + `test/recorder-sanitizer.js` + `test/recorder-background.js`）：**全數通過（exit code 0）**。
- `npm run test:ui`（Playwright + Chromium 本機實測，涵蓋決行按鈕、函分層負責連動、簡易存查便簽切換、批次暫停略過本筆自動進下一筆、極簡版側錄器）：**`ALL local UI checks passed!`（exit code 0）**。
- `git diff --check`：**通過（零異常）**。

## 下一步建議動作 (Next Recommended Action)
1. 機關日常持續實機使用；若遇異常直接按 `🪲 複製LOG`，或遇新視窗再臨時開啟精簡版 `recorder-extension/` 掃描匯出排查。
2. 若後續需要正式發布 `v2.5.0`，再補齊 `CHANGELOG.md` 並打 Git Tag。
