# 資安與隱私設計說明（Security Policy）

主擴充功能（`v2.1.1`）專為公務環境設計，遵循以下不可妥協的資安底線：

1. **純本機零外連**：所有範本、印表機與專案管制申請設定皆僅存於使用者本機瀏覽器 `chrome.storage.local`，不發送任何外部 HTTP 請求、不使用外部 AI 或第三方分析工具。
2. **嚴格最小權限**：`manifest.json` 僅申請 `storage` 權限，內容腳本鎖定於 `https://edoc.tnpd.gov.tw/SPEED30/*`，不讀取其他網站資料。
3. **同源通訊隔離**：`ISOLATED` 與 `MAIN` world 間 `window.postMessage` 全面鎖定 `window.location.origin`（拒絕 opaque `'null'` origin，絕不使用 `'*'`）並驗證來源；瀏覽器環境不對頁面全域暴露自動化引擎物件。
4. **自然人憑證與密碼零接觸**：跨層偵測可見 `input[type="password"]` 及憑證／PIN 碼視窗標題，高影響動作前皆複驗並立即中止操作；底層寫入函式亦強制拒絕寫入 `password` 欄位。
5. **獨立側錄器**：`recorder-extension/` 另用 `tabs`、`storage` 和 `<all_urls>`。僅測試期間啟用，限定白名單，使用測試案件。去識別化不能保證移除短標籤、路徑與欄位名稱中的敏感資料。匯出包含舊紀錄，請在本機檢查。

若發現安全疑慮或可能外洩風險，請直接於專案提交 Issue（請勿附上任何真實公文文字、人名或文號）。
