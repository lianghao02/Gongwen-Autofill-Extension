# HANDOFF

## 核心元資料 (Metadata)
- **Repository**：`lianghao02/Gongwen-Autofill-Extension`
- **Branch**：`main`
- **Commit SHA**：本輪文件更新（承接 `2bbcff4`）
- **Skill Version**：`v1.0.0`
- **Task Type**：`DOCS`／`RELEASE`／`HANDOFF`
- **Local Path Hint**：`24_Gongwen-Autofill-Extension`

---

## 目前狀態
**`v2.5.1` 已通過 Microsoft Edge 附加元件商店（隱藏／Hidden 版）審核並正式上架**，同仁可透過專屬商店連結一鍵安裝與自動更新；GitHub Actions 自動發布工作流（`.github/workflows/publish-edge.yml` + `release/publish-edge.mjs`）已就緒，待設定 Partner Center Publish API v1.1 Secrets 後即可啟用推 Tag 自動發布。

- **Edge 商店 Product ID**：`aa326f21-13a5-4037-9952-9fa26c8293b2`
- **Edge 商店 Extension ID**：`gbignedlhhhpdmdibpinkelgidfnclhl`
- **Edge 商店專屬安裝連結（隱藏上架）**：`https://microsoftedge.microsoft.com/addons/detail/%E5%85%AC%E6%96%87%E8%87%AA%E5%8B%95%E5%A1%AB%E5%85%A5%E5%B0%8F%E5%B9%AB%E6%89%8B%EF%BC%88speed30%EF%BC%8Fdocnet%EF%BC%89/gbignedlhhhpdmdibpinkelgidfnclhl`

## 本輪已完成（承接 `2bbcff4`）
1. **Microsoft Edge 商店上架文件與移轉指引更新**
   - `README.md`：新增「方法一：Microsoft Edge 附加元件商店一鍵安裝（Edge 推薦，自動更新）」，補上隱藏上架專屬連結與舊版手動載入移轉 3 步驟（匯出設定 JSON → 移除舊版避免雙小幫手衝突 → 裝商店版並匯入），原安裝包精靈與純手動載入順移為方法二、方法三；同步補齊 `release/` 目錄說明。
   - `HANDOFF.md`：更新為已上架狀態、紀錄 Extension ID 與專屬安裝連結，並補齊承接 Commit SHA（`2bbcff4`）。

## 異動檔案
- `README.md`、`HANDOFF.md`

## 驗證結果 (Validation)
- `git diff --check`：**通過（零異常）**。
- `extension/options.html` 按鈕文案比對確認（`👤 個人與備份`、`⬇ 匯出設定 JSON`、`⬆ 匯入設定 JSON`）：**與文件完全一致**。
- 程式碼未異動；前次 `2bbcff4` 完整測試（`npm test` + Playwright `test/ui-smoke.js`）全數通過。

## 下一步建議動作 (Next Recommended Action)
1. 於 Partner Center → **發佈 API（Publish API）** 啟用 v1.1 API 取得 `Client ID` 與 `API Key`，並於 GitHub Repo → **Settings → Secrets and variables → Actions** 新增 `EDGE_PRODUCT_ID`、`EDGE_CLIENT_ID`、`EDGE_API_KEY` 三組 Secret（提醒：API Key 約 72 天到期須輪替）。
2. 到 GitHub Actions 手動觸發 `自動發布至 Microsoft Edge 商店` 並勾選 `dry_run: true`，驗證憑證與打包腳本運作正常。
3. 本機實測透過 Edge 商店專屬連結安裝 `v2.5.1`（先移轉舊版避免重複注入），確認商店版於公文系統運作正常後即可分享安裝連結給同事。
