/*
 * 背景服務（Service Worker）：
 * 統一管理側錄開關、白名單網域、目前步驟標籤與去識別化事件紀錄，
 * 讓多層 iframe 與 window.open 彈出視窗的操作都能依序串接。
 */
'use strict';

const MAX_EVENTS = 2000;
const DEFAULT_STATE = {
  recording: false,
  allowlist: [],
  activeTag: '導航：切換簽／函與創簽稿',
  startedAt: null,
};

let writeChain = Promise.resolve();
function enqueue(fn) {
  writeChain = writeChain.then(fn, fn);
  return writeChain;
}

async function getState() {
  const data = await chrome.storage.local.get(['recState']);
  return Object.assign({}, DEFAULT_STATE, data.recState || {});
}

async function setState(patch) {
  return enqueue(async () => {
    const cur = await getState();
    const next = Object.assign({}, cur, patch);
    await chrome.storage.local.set({ recState: next });
    await syncBadge(next);
    return next;
  });
}

async function syncBadge(state) {
  try {
    if (state && state.recording) {
      await chrome.action.setBadgeText({ text: 'REC' });
      await chrome.action.setBadgeBackgroundColor({ color: '#d93025' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch (e) { /* ignore */ }
}

async function appendEvent(evt, sender) {
  return enqueue(async () => {
    const data = await chrome.storage.local.get(['recEvents', 'recState']);
    const state = Object.assign({}, DEFAULT_STATE, data.recState || {});
    if (!state.recording && evt.kind !== 'snapshot') {
      return { ok: false, ignored: true };
    }
    const events = Array.isArray(data.recEvents) ? data.recEvents : [];
    const seq = events.length ? (events[events.length - 1].seq || events.length) + 1 : 1;
    const record = Object.assign({}, evt, {
      seq,
      ts: new Date().toISOString(),
      tag: evt.tag || state.activeTag || '其他',
      tabId: sender && sender.tab ? sender.tab.id : null,
      windowId: sender && sender.tab ? sender.tab.windowId : null,
      frameId: sender && typeof sender.frameId === 'number' ? sender.frameId : null,
    });
    events.push(record);
    if (events.length > MAX_EVENTS) {
      events.splice(0, events.length - MAX_EVENTS);
    }
    await chrome.storage.local.set({ recEvents: events });
    return { ok: true, count: events.length, seq };
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  const st = await getState();
  await syncBadge(st);
});

chrome.runtime.onStartup.addListener(async () => {
  const st = await getState();
  await syncBadge(st);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'GW_REC_GET_ALL') {
    (async () => {
      const data = await chrome.storage.local.get(['recState', 'recEvents']);
      sendResponse({
        state: Object.assign({}, DEFAULT_STATE, data.recState || {}),
        events: Array.isArray(data.recEvents) ? data.recEvents : [],
      });
    })();
    return true;
  }

  if (msg.type === 'GW_REC_UPDATE_STATE') {
    (async () => {
      const next = await setState(msg.patch || {});
      sendResponse({ ok: true, state: next });
    })();
    return true;
  }

  if (msg.type === 'GW_REC_ADD_EVENT') {
    (async () => {
      const res = await appendEvent(msg.event || {}, sender);
      sendResponse(res);
    })();
    return true;
  }

  if (msg.type === 'GW_REC_CLEAR_EVENTS') {
    (async () => {
      await enqueue(async () => {
        await chrome.storage.local.set({ recEvents: [] });
      });
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'GW_REC_TRIGGER_SNAPSHOT') {
    (async () => {
      let targetTabId = msg.tabId || (sender && sender.tab ? sender.tab.id : null);
      if (!targetTabId) {
        const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (tabs && tabs[0]) targetTabId = tabs[0].id;
      }
      if (!targetTabId) {
        sendResponse({ ok: false, error: '找不到目前作用中的分頁' });
        return;
      }
      try {
        await chrome.tabs.sendMessage(targetTabId, {
          type: 'GW_REC_TAKE_SNAPSHOT',
          tag: msg.tag || null,
        });
        sendResponse({ ok: true, tabId: targetTabId });
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message || e) });
      }
    })();
    return true;
  }
});
