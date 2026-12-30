# HANDOFF

## 核心元資料 (Metadata)
- **Repository**：`lianghao02/Gongwen-Autofill-Extension`
- **Branch**：`main`
- **Commit SHA**：本輪收尾更新（承接 `047da67`）
- **Skill Version**：`v1.0.0`
- **Task Type**：`DOCS`／`CI`／`RELEASE`／`HANDOFF`
- **Local Path Hint**：`24_Gongwen-Autofill-Extension`

---

## 目前狀態
**`v2.5.1` 已通過 Microsoft Edge 附加元件商店（隱藏／Hidden 版）審核並正式上架**，同仁可透過專屬商店連結一鍵安裝與自動更新；**GitHub Actions 自動發布至 Edge 商店管線已全線就緒**（Partner Center Publish API v1.1 Secrets 已於 `2026/12/30` 設定完成，且 `dry_run=true` CI 流程實測綠燈通過）。未來發新版只需更新版本號並推送 `v*.*.*` Tag 即可自動測試、打包並送審。

- **Edge 商店 Product ID**：`aa326f21-13a5-4037-9952-9fa26c8293b2`
- **Edge 商店 Extension ID**：`gbignedlhhhpdmdibpinkelgidfnclhl`
- **Edge 商店專屬安裝連結（隱藏上架）**：`https://microsoftedge.microsoft.com/addons/detail/%E5%85%AC%E6%96%87%E8%87%AA%E5%8B%95%E5%A1%AB%E5%85%A5%E5%B0%8F%E5%B9%AB%E6%89%8B%EF%BC%88speed30%EF%BC%8Fdocnet%EF%BC%89/gbignedlhhhpdmdibpinkelgidfnclhl`
- **Publish API Key 輪替提醒**：目前金鑰建立於 `2026/12/30`，到期日為 **`2027/3/12`**（72 天效期），屆期請至 Partner Center → 發佈 API 重新產生並更新 GitHub Secret `EDGE_API_KEY`（**嚴禁將金鑰寫入任何檔案或 Git**）。

## 本輪已完成（承接 `2bbcff4`）
1. **Microsoft Edge 商店上架文件與移轉指引更新（`047da67`）**
   - `README.md`：新增「方法一：Microsoft Edge 附加元件商店一鍵安裝（Edge 推薦，自動更新）」，補上隱藏上架專屬連結與舊版手動載入移轉 3 步驟（匯出設定 JSON → 移除舊版避免雙小幫手衝突 → 裝商店版並匯入），原安裝包精靈與純手動載入順移為方法二、方法三；同步補齊 `release/` 目錄說明。
2. **GitHub Actions Edge Publish API v1.1 Secrets 設定與 CI 驗證**
   - 已於 GitHub Repository Secrets 建立 `EDGE_PRODUCT_ID`、`EDGE_CLIENT_ID`、`EDGE_API_KEY` 三組設定，並以 `gh secret list` 確認名稱一致。
   - 已於 GitHub Actions 執行 `自動發布至 Microsoft Edge 商店`（`workflow_dispatch`, `dry_run=true`, Run `#52686354849`），全程通過語法／核心單元測試、乾淨 ZIP 打包與腳本乾跑驗證。

## 異動檔案
- `README.md`、`HANDOFF.md`

## 驗證結果 (Validation)
- `git diff --check`：**通過（零異常）**。
- `extension/options.html` 按鈕文案比對確認（`👤 個人與備份`、`⬇ 匯出設定 JSON`、`⬆ 匯入設定 JSON`）：**與文件完全一致**。
- `gh secret list -R lianghao02/Gongwen-Autofill-Extension`：確認 `EDGE_PRODUCT_ID`、`EDGE_CLIENT_ID`、`EDGE_API_KEY` 三組 Secret 皆已到位。
- GitHub Actions `publish-edge.yml`（`dry_run=true`，Run `52686354849`）：**通過（1m48s 全步綠燈）**。
- 程式碼未異動；前次 `2bbcff4` 完整測試（`npm test` + Playwright `test/ui-smoke.js`）全數通過。

## 下一步建議動作 (Next Recommended Action)
1. 本機實測透過 Edge 商店專屬連結安裝 `v2.5.1`（若原已載入開發人員未封裝版，先匯出設定 JSON → 移除舊版避免雙小幫手注入 → 安裝商店版並匯入設定），確認商店版於公文系統正常運作。
2. 下次功能改版或修復完成後，同步更新 `extension/manifest.json` 與 `package.json` 版本號並推送對應 `v*.*.*` Tag，即可首次實測 Edge Publish API v1.1 自動上傳送審（請留意 `EDGE_API_KEY` 須於 `2027/3/12` 前輪替）。
