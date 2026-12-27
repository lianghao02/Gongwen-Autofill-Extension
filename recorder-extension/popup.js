/*
 * Popup 控制介面腳本：管理白名單網域、啟停側錄、主動快照與匯出去識別化 JSON。
 */
(function () {
  'use strict';

  const S = window.GW_REC_SANITIZER;
  const $ = (id) => document.getElementById(id);

  const DEFAULT_TAG = '導航：切換簽／函與創簽稿';
  const LEGACY_TAG_MAP = {
    '專案展期': '專案管制申請',
    '申請專案（一般公文轉專案）': '專案管制申請',
  };

  let currentState = { recording: false, allowlist: [], activeTag: DEFAULT_TAG };
  let currentEvents = [];
  let currentTabHost = '';
  let currentTabId = null;

  function normalizeTag(raw) {
    const mapped = LEGACY_TAG_MAP[raw] || raw;
    const sel = $('tagSelect');
    if (sel && [...sel.options].some((o) => o.value === mapped)) return mapped;
    return DEFAULT_TAG;
  }

  function setStatus(msg, isErr) {
    const el = $('statusMsg');
    el.textContent = msg || '';
    el.style.color = isErr ? '#b91c1c' : '#0f766e';
  }

  function formatLocalTimestamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  }

  function buildExportPayload() {
    return {
      schemaVersion: '1.1',
      tool: 'Gongwen-Autofill-Extension Safe DOM Recorder',
      exportedAt: new Date().toISOString(),
      privacyNote: 'Review locally before sharing. Structural metadata and short UI labels may contain sensitive information.',
      allowlist: currentState.allowlist || [],
      eventCount: currentEvents.length,
      events: currentEvents,
    };
  }

  function render() {
    const badge = $('statusBadge');
    const btnToggle = $('btnToggleRec');
    if (currentState.recording) {
      badge.textContent = '● 側錄中';
      badge.className = 'badge rec';
      btnToggle.textContent = '⏹ 停止側錄';
      btnToggle.className = 'stop';
    } else {
      badge.textContent = '待命中';
      badge.className = 'badge';
      btnToggle.textContent = '🔴 開始側錄';
      btnToggle.className = 'primary';
    }

    $('tagSelect').value = normalizeTag(currentState.activeTag);
    $('btnSnapshot').disabled = !currentState.recording;
    $('eventCount').textContent = String(currentEvents.length);

    const sessionEvents = currentEvents.filter(e => e.ts >= currentState.startedAt);
    const hints = S.captureHints(sessionEvents);
    $('coverage').textContent = currentState.startedAt
      ? (sessionEvents.length < currentEvents.length ? '注意：匯出會包含舊紀錄。' : '')
        + '本次側錄的結構線索（仍須人工核對） ' + hints.map(([label, seen]) => (seen ? '✓ ' : '？') + label).join(' · ')
      : '';

    const chips = $('hostChips');
    chips.innerHTML = '';
    const list = currentState.allowlist || [];
    if (list.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'hint';
      empty.textContent = '尚未設定白名單網域（請先點上方按鈕加入公文系統網域）';
      chips.appendChild(empty);
    } else {
      for (const h of list) {
        const chip = document.createElement('span');
        chip.className = 'chip';
        chip.textContent = h;
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = '×';
        del.title = '移除';
        del.addEventListener('click', () => removeHost(h));
        chip.appendChild(del);
        chips.appendChild(chip);
      }
    }

    const wild = S.suggestWildcardPattern(currentTabHost);
    $('btnAddCurrent').disabled = !currentTabHost;
    $('btnAddCurrent').textContent = currentTabHost ? `＋ 加入 ${currentTabHost}` : '＋ 加入目前網域';
    $('btnAddWildcard').disabled = !wild;
    $('btnAddWildcard').textContent = wild ? `＋ 加入 ${wild}` : '＋ 加入同系子網域';
    $('currentHostHint').textContent = currentTabHost
      ? `目前分頁網域：${currentTabHost}`
      : '目前分頁非一般網頁（請先切到公文系統分頁再點開此視窗）';

    const preview = $('logPreview');
    if (currentEvents.length === 0) {
      preview.textContent = '尚無側錄紀錄。加入網域並按「開始側錄」後，即可正常操作公文系統。';
    } else {
      const recent = currentEvents.slice(-8).map((e) => {
        const target = e.element
          ? `${e.element.tag}${e.element.id ? '#' + e.element.id : ''} [${e.element.labelHint || e.element.selector}]`
          : (e.kind === 'snapshot'
            ? `表單快照 (${e.counts.fields} 欄位 / ${e.counts.buttons} 按鈕 / ${e.counts.iframes} 框架)`
            : e.kind);
        return `#${e.seq} [${e.tag}] ${e.kind} → ${target}`;
      });
      preview.textContent = recent.join('\n');
      preview.scrollTop = preview.scrollHeight;
    }
  }

  function updateState(patch, cb) {
    chrome.runtime.sendMessage({ type: 'GW_REC_UPDATE_STATE', patch }, (res) => {
      if (chrome.runtime.lastError) {
        setStatus('擴充功能背景連線失敗，請重新開啟視窗。', true);
        return;
      }
      if (res && res.state) {
        currentState = res.state;
        render();
        if (cb) cb(res.state);
      } else {
        setStatus('無法儲存側錄狀態，請確認儲存空間與 REC 標記。', true);
      }
    });
  }

  function addHost(raw) {
    const clean = S.normalizeHostPattern(raw);
    if (!clean) {
      setStatus('網域格式無效或過於寬泛（請輸入完整網域如 edoc.tnpd.gov.tw）', true);
      return;
    }
    const list = [...(currentState.allowlist || [])];
    if (!list.includes(clean)) {
      list.push(clean);
      updateState({ allowlist: list }, () => setStatus(`已加入白名單：${clean}`));
    } else {
      setStatus(`已在白名單中：${clean}`);
    }
  }

  function removeHost(host) {
    const list = (currentState.allowlist || []).filter((h) => h !== host);
    updateState({ allowlist: list }, () => setStatus(`已移除：${host}`));
  }

  function refreshAll() {
    chrome.runtime.sendMessage({ type: 'GW_REC_GET_ALL' }, (res) => {
      if (chrome.runtime.lastError || !res) return;
      currentState = res.state || currentState;
      currentEvents = res.events || [];
      render();
    });
  }

  chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
    const tab = tabs && tabs[0];
    if (tab) {
      currentTabId = tab.id;
      try {
        const u = new URL(tab.url || '');
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          currentTabHost = u.hostname.toLowerCase();
        }
      } catch (e) { /* ignore */ }
    }
    refreshAll();
  });

  $('btnAddCurrent').addEventListener('click', () => addHost(currentTabHost));
  $('btnAddWildcard').addEventListener('click', () => addHost(S.suggestWildcardPattern(currentTabHost)));
  $('btnAddManual').addEventListener('click', () => {
    addHost($('hostInput').value);
    $('hostInput').value = '';
  });
  $('hostInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      addHost($('hostInput').value);
      $('hostInput').value = '';
    }
  });

  $('tagSelect').addEventListener('change', () => {
    updateState({ activeTag: normalizeTag($('tagSelect').value) });
  });

  $('btnToggleRec').addEventListener('click', () => {
    if (!currentState.recording) {
      let nextAllowlist = [...(currentState.allowlist || [])];
      if (nextAllowlist.length === 0) {
        const cleanCurrent = S.normalizeHostPattern(currentTabHost);
        if (!cleanCurrent) {
          setStatus('請先新增至少一個有效公文系統網域再開始側錄！', true);
          return;
        }
        nextAllowlist = [cleanCurrent];
      }
      updateState({
        recording: true,
        allowlist: nextAllowlist,
        activeTag: normalizeTag($('tagSelect').value),
        startedAt: new Date().toISOString(),
      }, () => setStatus('開始側錄！若公文頁面剛剛已開啟，請先按一次 F5 重新整理再操作。'));
    } else {
      updateState({ recording: false }, () => setStatus('已停止側錄，可複製或下載去識別化 JSON。'));
    }
  });

  $('btnSnapshot').addEventListener('click', () => {
    if (!currentTabHost || !S.matchesAllowlist(currentTabHost, currentState.allowlist)) {
      setStatus('目前分頁網域不在白名單中，請先按「＋ 加入目前網域」再掃描。', true);
      return;
    }
    chrome.runtime.sendMessage({
      type: 'GW_REC_TRIGGER_SNAPSHOT',
      tabId: currentTabId,
      tag: normalizeTag($('tagSelect').value),
    }, (res) => {
      if (chrome.runtime.lastError) {
        setStatus('掃描失敗：請先重新整理公文分頁（F5）再試。', true);
        return;
      }
      if (res && res.ok) {
        setStatus('已送出全框架表單掃描指令，稍候自動更新…');
        setTimeout(refreshAll, 700);
      } else {
        setStatus(`掃描失敗：${(res && res.error) || '請先按 F5 重新整理公文分頁'}`, true);
      }
    });
  });

  $('btnCopy').addEventListener('click', async () => {
    if (currentEvents.length === 0) {
      setStatus('目前沒有可複製的紀錄。', true);
      return;
    }
    const text = JSON.stringify(buildExportPayload(), null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setStatus(`已複製 ${currentEvents.length} 筆去識別化 JSON 到剪貼簿！`);
    } catch (e) {
      setStatus('剪貼簿權限受限，請改按「💾 下載 JSON」。', true);
    }
  });

  $('btnDownload').addEventListener('click', () => {
    if (currentEvents.length === 0) {
      setStatus('目前沒有可下載的紀錄。', true);
      return;
    }
    const text = JSON.stringify(buildExportPayload(), null, 2);
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gongwen-dom-trace-${formatLocalTimestamp()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`已下載 ${currentEvents.length} 筆去識別化 JSON 檔案！`);
  });

  $('btnClear').addEventListener('click', () => {
    if (currentEvents.length > 0 && !window.confirm(`確定要清空全部 ${currentEvents.length} 筆側錄紀錄嗎？`)) {
      return;
    }
    chrome.runtime.sendMessage({ type: 'GW_REC_CLEAR_EVENTS' }, (res) => {
      if (chrome.runtime.lastError || !res?.ok) {
        setStatus('清空失敗，請重試。', true);
        return;
      }
      currentEvents = [];
      render();
      setStatus('已清空側錄紀錄。');
    });
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.recState || changes.recEvents)) {
      refreshAll();
    }
  });
})();
