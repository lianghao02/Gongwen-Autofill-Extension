# HANDOFF

## 核心元資料 (Metadata)
- **Repository**：`lianghao02/Gongwen-Autofill-Extension`
- **Branch**：`main`
- **Commit SHA**：待本輪提交推送後更新為最新提交（承接 `360bf84`）
- **Skill Version**：`v1.0.0`
- **Task Type**：`DESIGN`／`IMPROVE`／`CI`／`RELEASE`／`HANDOFF`
- **Local Path Hint**：`24_Gongwen-Autofill-Extension`

---

## 目前狀態
已完成 **`v2.5.1` 實機介面微調與避讓優化**、**Microsoft Edge 附加元件商店（隱藏／Hidden 版）首次送審**（產品識別碼 `aa326f21-13a5-4037-9952-9fa26c8293b2`，審查中），並建立 **GitHub Actions 自動發布至 Edge 商店工作流**（`.github/workflows/publish-edge.yml` + `release/publish-edge.mjs`）。所有語法、核心單元測試與 Playwright 本機 UI 測試皆通過。

## 本輪已完成（承接 `360bf84`）
1. **介面高度固定與專案管制直列化**
   - `extension/odis.js`、`extension/edms.js`：鎖定清單頁（`min(560px, calc(100vh - 76px))`）與編輯頁（`min(580px, calc(100vh - 76px))`）外框高度，切分頁與顯示狀態不再跳動；批次清單表格補 `min-height: 112px` 避免小視窗大字體塌縮。
   - `extension/odis.js`：移除「列管項目與事由設定」`<details>` 折疊框，直接直列顯示 `列管項目`、`限辦天數`、`申請事由勾選`。
2. **清單快捷鈕移至「主旨」下方＋紅框自動收合讓路**
   - `extension/odis-main.js`：移除獨立插入的「小幫手」欄位，改將 `.gw-helper-inline`（`📁 歸檔`／`📋 專案`）直接附掛在各列「主旨」儲存格正下方，完全不動系統原生表頭、欄數與寬度；`readToDoGridRows` 自動過濾 `.gw-helper-inline` 避免污染主旨文字。
   - `extension/odis.js`：單筆與批次歸檔／專案管制成功預填且零異常時，自動暫時收合面板讓路（不遮擋右下角紅框「確定／申請」），批次中於膠囊徽章顯示進度（如 `1/3`）；缺設定、異常或批次結束時自動展開。
   - 同步更新 `extension/options.html`、`README.md`、`CHANGELOG.md`、`test/docnet-core.js`（第 30、31A 組）與 `test/ui-smoke.js`。
3. **Microsoft Edge 商店上架（Hidden）與 GitHub Actions 自動發布**
   - 產出乾淨商店套件 `release/dist/Gongwen-Autofill-Edge-v2.5.1.zip`（15 檔，根目錄含 `manifest.json`）與 300×300 圖示、3 張 1280×800 去識別化假資料截圖，已完成首次「隱藏（Hidden）」可見度送審。
   - 新增零依賴 Edge Publish API v1.1 腳本 `release/publish-edge.mjs` 與 `.github/workflows/publish-edge.yml`（支援 `v*.*.*` Tag 自動發布與 `workflow_dispatch` 手動觸發，發布前強制先跑 `npm test`）。

## 異動檔案
- `extension/odis.js`、`extension/edms.js`、`extension/odis-main.js`、`extension/options.html`
- `release/publish-edge.mjs`、`.github/workflows/publish-edge.yml`
- `test/docnet-core.js`、`test/ui-smoke.js`
- `README.md`、`CHANGELOG.md`、`HANDOFF.md`

## 驗證結果 (Validation)
- `npm run check`（語法與 Manifest 驗證）＋ `node release/publish-edge.mjs --dry-run`：**通過**。
- `node test/docnet-core.js`（全 31 組）＋ `node test/batch-engine.js` ＋ `node test/recorder-sanitizer.js` ＋ `node test/recorder-background.js`：**全數通過**。
- Playwright 本機 UI 實測（`test/ui-smoke.js`，含高度固定、直列顯示、紅框自動收合驗證）：**`ALL local UI checks passed!`**。
- `git diff --check`：**通過（零異常）**。

## 下一步建議動作 (Next Recommended Action)
1. 待微軟 Partner Center 通知 `v2.5.1` 過審後，於「擴充功能概觀」取得隱藏版專屬安裝 URL 分享給同事。
2. 於 Partner Center → **發佈 API（Publish API）** 啟用 v1.1 API 取得 `Client ID` 與 `API Key`，並於 GitHub Repo → **Settings → Secrets and variables → Actions** 新增 `EDGE_PRODUCT_ID`、`EDGE_CLIENT_ID`、`EDGE_API_KEY` 三組 Secret，即可啟用推 Tag 自動發布（提醒：API Key 約 72 天到期須輪替）。
