# HANDOFF

## 核心元資料 (Metadata)
- **Repository**：lianghao02/Gongwen-Autofill-Extension
- **Branch**：main
- **Commit SHA**：v2.1.0（本輪金魚全專案審查修復後提交並推送至 `origin/main`）
- **Skill Version**：v1.0.0
- **Task Type**：IMPROVE / FIX
- **Local Path Hint**：`24_Gongwen-Autofill-Extension`

---

## 目前狀態
可交付並已提交推送（`v2.1.0` 完成 3 視角金魚全專案體檢後之全部阻斷項、重要項與專案潔淨修復：`npm test` 全數通過、全檔案語法通過、機敏／個資掃描零命中）

## 本輪完成重點（v2.0.14 → v2.1.0）
1. **核心安全與防呆強化（`edms-main.js`、`odis-main.js`）**：
   - 一鍵自動送印新增 5 道強制紅框煞車（未命中目標文稿／未命中目標格式／未經預覽確認文稿／無法判定頁數／指定印表機未命中 → 一律紅框停手不送印），並解決切文稿後讀到舊頁數的競態問題。
   - 5 個 DocNet 彈窗按「確定」後強制驗證關窗成功，未關立即報錯中止；`fillRecipients` 找不到「副本」切換頁籤時中止防誤加正本、無多筆模式改逐筆新增；`buildDocnetParaXml` 濾除 XML 1.0 非法控制字元。
   - 補齊逾時背景任務中止機制（`GW_DOCNET_REQ_ABORT`）、`odis-main.js` 跨層 PIN 碼檢查、`busy` 互斥鎖與 `try/catch`、以及選完列管項目輪詢等待 `#ApplicationDeadline` 更新穩定。
   - 去識別化「🔍 檢查畫面」徹底移除系統前端原始碼傾印、對 `onclick` 字串與長數字遮罩、按鈕與標籤白名單化；所有 `window.postMessage` 鎖定 `location.origin` 並移除瀏覽器全域引擎物件暴露。
2. **資料層與設定中心防呆（`sign-templates.js`、`options.html`、`options.js`）**：
   - 新增 `patchConfig()` 防跨分頁覆寫與 `validateImportConfig()` 嚴格驗證匯入 JSON；刪除範本／匯入覆蓋加確認、新增 `beforeunload` 未存警示、`store.ready` 前防呆、`collectDraft()` 保留隱藏設定、`normalizeConfig` 不再偷偷復活已刪光範本。
   - 全面移除介面工程黑話與 DOM ID，修正 960px 窄螢幕 RWD 遮擋、安全護欄文案對齊現行行為。
3. **浮動面板優化與風格統一（`edms.js`、`odis.js`、`manifest.json`）**：
   - `edms.js` 發文字號常駐區補齊「支號（`subNo`）」4 格單列完整串接；補上執行中全域按鈕鎖定、雙次確認清空、空白複製／寫入防呆、範本改以 `tpl.id` 綁定與手動編輯切換確認、展開不強切「一鍵列印」分頁與 `window.resize` 夾邊。
   - `odis.js` 全面重構為暖紙手帳＋公文森林綠觸感系＋版本徽章，頂欄順序對齊 `edms.js`、常用申請原因提至最上方、登入頁自動隱藏 FAB、報表頁附 Chrome PDF 設定網址一鍵複製。
   - `manifest.json` 升版至 `2.1.0` 並移除未使用 `host_permissions`。
4. **專案清理與文件對齊**：
   - 移除 `extension/` 未載入之 4 支舊桃園 JS、`extension/native/`、`extension/vendor/` 與 `test/` 21 支舊版失效測試檔。
   - 修正 `package.json` 亂碼描述與 `npm test` 腳本，收緊 `release/release.ps1` 排除清單並移除舊商店 ID；全面更新 `README.md` 與 `SECURITY.md` 對齊 `v2.1.0`。

## 驗證結果 (Validation)
- `node --check`（全部 8 支 `extension/*.js`）：通過。
- `npm test`（`node test/docnet-core.js && node test/recorder-sanitizer.js`）：**ALL tests passed!**（含 `2B`、`4B`、`4C`、`4D`、`6C`～`6J`、`7B`）。
- 機敏／個資與 `postMessage('*')` 全專案掃描：零命中。

## Git 狀態
- Branch：`main`
- Remote：`origin`（`https://github.com/lianghao02/Gongwen-Autofill-Extension.git`）
- Commit / Push：本輪已依使用者指示提交並推送 `v2.1.0` 至 `origin/main`

## 發布狀態 (Release Status)
已提交推送（`v2.1.0`）
