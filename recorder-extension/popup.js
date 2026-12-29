/*
 * 極簡診斷版 Popup 控制腳本：網域白名單、開始／停止側錄、主動掃描表單與匯出本次去識別化 JSON。
 */
(function () {
  'use strict';

  const S = window.GW_REC_SANITIZER;
  const $ = (id) => document.getElementById(id);
  const DEFAULT_TAG = '導航：切換簽／函與創簽稿';

  let currentState = { recording: false, allowlist: [], activeTag: DEFAULT_TAG };
  let currentEvents = [];
  let currentTabHost = '';
  let currentTabId = null;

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
    const events = S.exportEvents(currentEvents, currentState.startedAt, 'current');
    return {
      schemaVersion: '1.1',
      tool: 'Gongwen-Autofill-Extension Safe DOM Recorder',
      exportedAt: new Date().toISOString(),
      privacyNote: 'Review locally before sharing. Structural metadata and short UI labels may contain sensitive information.',
      allowlist: currentState.allowlist || [],
      eventCount: events.length,
      events,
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

    $('btnSnapshot').disabled = !currentState.recording;
    const sessionEvents = S.selectEvents(currentEvents, currentState.startedAt, 'current');
    $('eventCount').textContent = String(sessionEvents.length);
    $('btnCopy').disabled = $('btnDownload').disabled = !sessionEvents.length;
    $('btnClear').disabled = !currentEvents.length;

    const list = currentState.allowlist || [];
    const allowSummary = $('allowSummary');
    const hostAllowed = Boolean(currentTabHost && S.matchesAllowlist(currentTabHost, list));
    if (!list.length) {
      allowSummary.textContent = '尚未設定（請展開加入）';
      allowSummary.className = 'allow-state warn';
      $('allowFold').open = true;
    } else if (currentTabHost && !hostAllowed) {
      allowSummary.textContent = `已設 ${list.length} 組・目前頁未允許`;
      allowSummary.className = 'allow-state warn';
    } else {
      allowSummary.textContent = hostAllowed ? `已允許 ${currentTabHost}` : `已設 ${list.length} 組`;
      allowSummary.className = 'allow-state';
    }

    const chips = $('hostChips');
    chips.innerHTML = '';
    if (!list.length) {
      const empty = document.createElement('span');
      empty.className = 'hint';
      empty.textContent = '尚未設定白名單網域。';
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
      : '目前分頁非一般網頁（請先切到公文分頁）';

    const preview = $('logPreview');
    if (!sessionEvents.length) {
      preview.textContent = '尚無本次側錄紀錄。按「開始側錄」後操作公文頁，再點「掃描畫面表單」或直接下載 JSON。';
    } else {
      const recent = sessionEvents.slice(-6).map((e) => {
        const target = e.element
          ? `${e.element.tag}${e.element.id ? '#' + e.element.id : ''} [${e.element.labelHint || e.element.selector}]`
          : (e.kind === 'snapshot'
            ? `表單快照 (${e.counts.fields} 欄 / ${e.counts.buttons} 鈕 / ${e.counts.iframes} 框)`
            : e.kind);
        return `#${e.seq} ${e.kind} → ${target}`;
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
        setStatus('無法儲存側錄狀態，請確認瀏覽器儲存空間。', true);
      }
    });
  }

  function addHost(raw) {
    const clean = S.normalizeHostPattern(raw);
    if (!clean) {
      setStatus('網域格式無效或過於寬泛（請輸入完整網域如 edoc.tnpd.gov.tw）。', true);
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
      if (chrome.runtime.lastError || !res || res.error) {
        currentEvents = [];
        render();
        setStatus('讀取紀錄失敗，請重新開啟視窗。', true);
        return;
      }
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

  $('btnToggleRec').addEventListener('click', () => {
    if (!currentState.recording) {
      let nextAllowlist = [...(currentState.allowlist || [])];
      if (!nextAllowlist.length) {
        const cleanCurrent = S.normalizeHostPattern(currentTabHost);
        if (!cleanCurrent) {
          setStatus('請先展開白名單新增公文系統網域再開始側錄。', true);
          $('allowFold').open = true;
          return;
        }
        nextAllowlist = [cleanCurrent];
      }
      updateState({
        recording: true,
        allowlist: nextAllowlist,
        activeTag: DEFAULT_TAG,
        startedAt: new Date().toISOString(),
      }, () => setStatus('開始側錄！若公文頁原本已開著，請先按一次 F5 再操作。'));
    } else {
      updateState({ recording: false }, () => setStatus('已停止側錄，可直接下載或複製 JSON。'));
    }
  });

  $('btnSnapshot').addEventListener('click', () => {
    if (!currentTabHost || !S.matchesAllowlist(currentTabHost, currentState.allowlist)) {
      setStatus('目前分頁網域不在白名單中，請先加入白名單再掃描。', true);
      $('allowFold').open = true;
      return;
    }
    chrome.runtime.sendMessage({
      type: 'GW_REC_TRIGGER_SNAPSHOT',
      tabId: currentTabId,
      tag: DEFAULT_TAG,
    }, (res) => {
      if (chrome.runtime.lastError) {
        setStatus('掃描失敗：請先重新整理公文分頁（F5）再試。', true);
        return;
      }
      if (res && res.ok) {
        setStatus('已掃描畫面表單，稍候自動更新…');
        setTimeout(refreshAll, 700);
      } else {
        setStatus(`掃描失敗：${(res && res.error) || '請先按 F5 重新整理公文分頁'}`, true);
      }
    });
  });

  $('btnCopy').addEventListener('click', async () => {
    const payload = buildExportPayload();
    if (!payload.eventCount) {
      setStatus('目前沒有可複製的紀錄。', true);
      return;
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setStatus(`已複製 ${payload.eventCount} 筆去識別化 JSON！`);
    } catch (e) {
      setStatus('剪貼簿權限受限，請改按「💾 下載 JSON」。', true);
    }
  });

  $('btnDownload').addEventListener('click', () => {
    const payload = buildExportPayload();
    if (!payload.eventCount) {
      setStatus('目前沒有可下載的紀錄。', true);
      return;
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gongwen-dom-trace-${formatLocalTimestamp()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`已下載 ${payload.eventCount} 筆去識別化 JSON。`);
  });

  $('btnClear').addEventListener('click', () => {
    if (!currentEvents.length || !window.confirm(`確定要清空全部 ${currentEvents.length} 筆側錄紀錄嗎？`)) {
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
