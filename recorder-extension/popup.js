/*
 * Popup 控制介面腳本：管理白名單網域、啟停側錄、主動快照與匯出去識別化 JSON。
 */
(function () {
  'use strict';

  const S = window.GW_REC_SANITIZER;
  const $ = (id) => document.getElementById(id);

  let currentState = { recording: false, allowlist: [], activeTag: '導航：切換簽／函與創簽稿' };
  let currentEvents = [];
  let currentTabHost = '';
  let currentTabId = null;

  function setStatus(msg, isErr) {
    const el = $('statusMsg');
    el.textContent = msg || '';
    el.style.color = isErr ? '#b91c1c' : '#0f766e';
  }

  function buildExportPayload() {
    return {
      schemaVersion: '1.0',
      tool: 'Gongwen-Autofill-Extension Safe DOM Recorder',
      exportedAt: new Date().toISOString(),
      privacyNote: 'All input values, query parameter values, long text, and numeric IDs are redacted.',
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

    $('tagSelect').value = currentState.activeTag || '導航：切換簽／函與創簽稿';
    $('eventCount').textContent = String(currentEvents.length);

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
          : (e.kind === 'snapshot' ? `表單快照 (${e.counts.fields} 欄位 / ${e.counts.buttons} 按鈕)` : e.kind);
        return `#${e.seq} [${e.tag}] ${e.kind} → ${target}`;
      });
      preview.textContent = recent.join('\n');
      preview.scrollTop = preview.scrollHeight;
    }
  }

  function updateState(patch, cb) {
    chrome.runtime.sendMessage({ type: 'GW_REC_UPDATE_STATE', patch }, (res) => {
      if (res && res.state) {
        currentState = res.state;
        render();
        if (cb) cb(res.state);
      }
    });
  }

  function addHost(raw) {
    const clean = S.normalizeHostPattern(raw);
    if (!clean) {
      setStatus('網域格式無效或過於寬泛（請輸入完整網域如 odm.xxx.gov.tw）', true);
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
      if (!res) return;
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
    updateState({ activeTag: $('tagSelect').value });
  });

  $('btnToggleRec').addEventListener('click', () => {
    if (!currentState.recording) {
      if (!currentState.allowlist || currentState.allowlist.length === 0) {
        if (currentTabHost) {
          addHost(currentTabHost);
        } else {
          setStatus('請先新增至少一個公文系統網域再開始側錄！', true);
          return;
        }
      }
      updateState({
        recording: true,
        allowlist: (currentState.allowlist && currentState.allowlist.length)
          ? currentState.allowlist
          : (currentTabHost ? [currentTabHost] : []),
        startedAt: new Date().toISOString(),
      }, () => setStatus('開始側錄！若公文頁面剛剛已開啟，可直接開始點擊操作。'));
    } else {
      updateState({ recording: false }, () => setStatus('已停止側錄，可複製或下載去識別化 JSON。'));
    }
  });

  $('btnSnapshot').addEventListener('click', () => {
    if (!currentState.allowlist || currentState.allowlist.length === 0) {
      setStatus('請先將目前網域加入白名單再掃描畫面表單。', true);
      return;
    }
    chrome.runtime.sendMessage({
      type: 'GW_REC_TRIGGER_SNAPSHOT',
      tabId: currentTabId,
      tag: $('tagSelect').value,
    }, (res) => {
      if (res && res.ok) {
        setStatus('已送出表單掃描指令，稍候 1 秒自動更新…');
        setTimeout(refreshAll, 600);
      } else {
        setStatus(`掃描失敗（請確認公文分頁已重新整理）：${(res && res.error) || ''}`, true);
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
    a.download = `gongwen-dom-trace-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`已下載 ${currentEvents.length} 筆去識別化 JSON 檔案！`);
  });

  $('btnClear').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'GW_REC_CLEAR_EVENTS' }, () => {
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
