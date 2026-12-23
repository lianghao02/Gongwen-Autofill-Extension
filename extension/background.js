/*
 * 純本機背景服務（Service Worker）
 * 僅負責工具列點擊開啟設定頁、初次安裝引導與開啟設定頁訊息路由；
 * 不連線外部 API、不讀寫自然人憑證或任何系統敏感資料。
 */
'use strict';

const STORAGE_KEY = 'gwDocnetConfig';

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason !== 'install') return;
  try {
    const res = await chrome.storage.local.get(STORAGE_KEY);
    if (!res || !res[STORAGE_KEY]) {
      chrome.runtime.openOptionsPage();
    }
  } catch (e) {
    /* 忽略初始化錯誤 */
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;
  if (msg.type === 'GW_OPEN_OPTIONS') {
    chrome.runtime.openOptionsPage()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err && err.message || err) }));
    return true;
  }
  return false;
});
