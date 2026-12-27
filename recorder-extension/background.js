/*
 * 背景服務（Service Worker）：
 * 統一管理側錄開關、白名單網域、目前步驟標籤與去識別化事件紀錄，
 * 讓多層 iframe 與 window.open 彈出視窗的操作都能依序串接。
 */
'use strict';
importScripts('sanitizer.js');

const MAX_EVENTS = 1500;
const VALID_TAGS = [
  '導航：切換簽／函與創簽稿',
  '歸檔：單一與批次歸檔',
  '批次作業：清單勾選與開文',
  '填寫：簽',
  '填寫：函',
  '檔號 / 文號 / 受文者 / 附件',
  '列印（函／函稿／簽）',
  '專案管制申請',
  '其他',
];
const LEGACY_TAG_MAP = {
  '專案展期': '專案管制申請',
  '申請專案（一般公文轉專案）': '專案管制申請',
  '批次簽文：清單勾選與開文': '批次作業：清單勾選與開文',
  '填寫：函 / 函稿': '填寫：函',
};

const DEFAULT_SUMMARY = {
  count: 0,
  clicks: 0,
  snapshots: 0,
  skippedPin: 0,
  frameCount: 0,
  detectedTech: [],
  observedSelectIds: [],
  recent: [],
};

const DEFAULT_STATE = {
  recording: false,
  allowlist: [],
  activeTag: VALID_TAGS[0],
  startedAt: null,
  guideStep: 0,
  sessionHints: {},
  sessionSummary: Object.assign({}, DEFAULT_SUMMARY),
};

function normalizeTag(raw) {
  const mapped = LEGACY_TAG_MAP[raw] || raw;
  return VALID_TAGS.includes(mapped) ? mapped : VALID_TAGS[0];
}

function normalizeHints(raw) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (v === true) out[k] = true;
    }
  }
  return out;
}

function normalizeSummary(raw) {
  const s = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  return {
    count: Number(s.count || 0),
    clicks: Number(s.clicks || 0),
    snapshots: Number(s.snapshots || 0),
    skippedPin: Number(s.skippedPin || 0),
    frameCount: Number(s.frameCount || 0),
    detectedTech: Array.isArray(s.detectedTech) ? s.detectedTech.slice(0, 8).map(String) : [],
    observedSelectIds: Array.isArray(s.observedSelectIds) ? s.observedSelectIds.slice(0, 6).map(String) : [],
    recent: Array.isArray(s.recent) ? s.recent.slice(-3).map(String) : [],
  };
}

function normalizeState(raw) {
  const merged = Object.assign({}, DEFAULT_STATE, raw || {});
  merged.activeTag = normalizeTag(merged.activeTag);
  merged.allowlist = Array.isArray(merged.allowlist) ? merged.allowlist : [];
  merged.recording = Boolean(merged.recording);
  const maxStep = Math.max(0, (GW_REC_SANITIZER.CAPTURE_STEPS ? GW_REC_SANITIZER.CAPTURE_STEPS.length : 5) - 1);
  merged.guideStep = Number.isInteger(merged.guideStep) && merged.guideStep >= 0 && merged.guideStep <= maxStep
    ? merged.guideStep
    : 0;
  merged.sessionHints = normalizeHints(merged.sessionHints);
  merged.sessionSummary = normalizeSummary(merged.sessionSummary);
  return merged;
}

let writeChain = Promise.resolve();
function enqueue(fn) {
  writeChain = writeChain.then(fn, fn);
  return writeChain;
}

async function getState() {
  try {
    const data = await chrome.storage.local.get(['recState']);
    return normalizeState(data.recState);
  } catch (e) {
    return Object.assign({}, DEFAULT_STATE);
  }
}

async function setState(patch) {
  return enqueue(async () => {
    const cur = await getState();
    const cleanPatch = Object.assign({}, patch || {});
    // 新一輪開始側錄時重設本次線索與摘要，避免殘留上一輪提示
    if (cleanPatch.startedAt && cleanPatch.startedAt !== cur.startedAt) {
      cleanPatch.sessionHints = {};
      cleanPatch.sessionSummary = Object.assign({}, DEFAULT_SUMMARY);
      if (!Number.isInteger(cleanPatch.guideStep)) cleanPatch.guideStep = 0;
    }
    const next = normalizeState(Object.assign({}, cur, cleanPatch));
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

async function persistEventsWithQuotaGuard(events) {
  try {
    await chrome.storage.local.set({ recEvents: events });
    return { ok: true, count: events.length };
  } catch (e) {
    // 若接近 chrome.storage.local 配額上限，自動裁切較早的事件再試一次
    const trimmed = events.slice(-Math.max(50, Math.floor(events.length / 2)));
    try {
      await chrome.storage.local.set({ recEvents: trimmed });
      return { ok: true, count: trimmed.length, trimmed: true };
    } catch (e2) {
      return { ok: false, error: 'storage_quota_exceeded' };
    }
  }
}

async function appendEvent(evt, sender) {
  return enqueue(async () => {
    try {
      const data = await chrome.storage.local.get(['recEvents', 'recState']);
      const state = normalizeState(data.recState);
      const url = new URL(sender.url);
      if (!state.recording || !sender.tab || !['http:', 'https:'].includes(url.protocol)
          || !GW_REC_SANITIZER.matchesAllowlist(url.hostname, state.allowlist)
          || evt.session !== state.startedAt) {
        return { ok: false, ignored: true };
      }
      const events = Array.isArray(data.recEvents) ? data.recEvents : [];
      const seq = events.length ? (events[events.length - 1].seq || events.length) + 1 : 1;
      const record = Object.assign({}, evt, {
        seq,
        ts: new Date().toISOString(),
        tag: normalizeTag(evt.tag || state.activeTag),
        tabId: sender && sender.tab ? sender.tab.id : null,
        windowId: sender && sender.tab ? sender.tab.windowId : null,
        frameId: sender && typeof sender.frameId === 'number' ? sender.frameId : null,
      });
      // 僅供本機精確分組。匯出時移除此欄，避免用時間先後猜測本次範圍。
      record.session = state.startedAt;
      events.push(record);
      if (events.length > MAX_EVENTS) {
        events.splice(0, events.length - MAX_EVENTS);
      }
      const saved = await persistEventsWithQuotaGuard(events);
      if (saved.ok && typeof GW_REC_SANITIZER.summarizeSession === 'function') {
        const sessionEvents = GW_REC_SANITIZER.selectEvents(events, state.startedAt, 'current');
        const summary = GW_REC_SANITIZER.summarizeSession(sessionEvents);
        const nextHints = normalizeHints(summary.hints);
        const nextSummary = normalizeSummary(summary);
        try {
          await chrome.storage.local.set({
            recState: Object.assign({}, state, {
              sessionHints: nextHints,
              sessionSummary: nextSummary,
            }),
          });
        } catch (e) { /* ignore summary sync error */ }
      }
      return Object.assign(saved, { seq });
    } catch (e) {
      return { ok: false, error: 'append_failed' };
    }
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  const st = await getState();
  await setState(st);
});

chrome.runtime.onStartup.addListener(async () => {
  const st = await getState();
  await syncBadge(st);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'GW_REC_GET_STATE') {
    getState().then(state => sendResponse({ state }));
    return true;
  }

  if (msg.type === 'GW_REC_GET_DIAG_REPORT') {
    (async () => {
      try {
        const data = await chrome.storage.local.get(['recState', 'recEvents']);
        const state = normalizeState(data.recState);
        const all = Array.isArray(data.recEvents) ? data.recEvents : [];
        const sessionEvents = GW_REC_SANITIZER.selectEvents(all, state.startedAt, 'current');
        const diag = GW_REC_SANITIZER.diagnoseMissingHints(sessionEvents, state.guideStep);
        sendResponse({ ok: true, diag });
      } catch (e) {
        sendResponse({ ok: false, error: 'diag_failed' });
      }
    })();
    return true;
  }

  if (msg.type === 'GW_REC_GET_ALL') {
    (async () => {
      try {
        const data = await chrome.storage.local.get(['recState', 'recEvents']);
        sendResponse({
          state: normalizeState(data.recState),
          events: Array.isArray(data.recEvents) ? data.recEvents : [],
        });
      } catch (e) {
        sendResponse({ state: Object.assign({}, DEFAULT_STATE), events: [], error: 'read_failed' });
      }
    })();
    return true;
  }

  if (msg.type === 'GW_REC_UPDATE_STATE') {
    (async () => {
      try {
        const next = await setState(msg.patch || {});
        sendResponse({ ok: true, state: next });
      } catch (e) {
        sendResponse({ ok: false, error: 'update_failed' });
      }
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
      try {
        await enqueue(async () => {
          const cur = await getState();
          await chrome.storage.local.set({
            recEvents: [],
            recState: Object.assign({}, cur, {
              sessionHints: {},
              sessionSummary: Object.assign({}, DEFAULT_SUMMARY),
            }),
          });
        });
        sendResponse({ ok: true });
      } catch (e) {
        sendResponse({ ok: false, error: 'clear_failed' });
      }
    })();
    return true;
  }

  if (msg.type === 'GW_REC_TRIGGER_SNAPSHOT') {
    (async () => {
      try {
        let targetTabId = msg.tabId || (sender && sender.tab ? sender.tab.id : null);
        if (!targetTabId) {
          const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          if (tabs && tabs[0]) targetTabId = tabs[0].id;
        }
        if (!targetTabId) {
          sendResponse({ ok: false, error: '找不到目前作用中的分頁' });
          return;
        }
        const state = await getState();
        let url;
        try {
          const tab = await chrome.tabs.get(targetTabId);
          if (tab?.url) url = new URL(tab.url);
        } catch { /* 分頁已關閉或網址無法解析 */ }
        if (!url || !['http:', 'https:'].includes(url.protocol)) {
          sendResponse({ ok: false, error: '請切換到 HTTP 或 HTTPS 公文網頁後再掃描' });
          return;
        }
        if (!state.recording || !GW_REC_SANITIZER.matchesAllowlist(url.hostname, state.allowlist)) {
          sendResponse({ ok: false, error: '請先在白名單分頁開始側錄' });
          return;
        }
        await chrome.tabs.sendMessage(targetTabId, {
          type: 'GW_REC_TAKE_SNAPSHOT',
          tag: msg.tag ? normalizeTag(msg.tag) : null,
        });
        sendResponse({ ok: true, tabId: targetTabId });
      } catch (e) {
        sendResponse({ ok: false, error: '請先在公文系統分頁按 F5 重新整理後再掃描' });
      }
    })();
    return true;
  }
});
