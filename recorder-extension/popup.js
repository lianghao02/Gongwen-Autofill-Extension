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
    '批次簽文：清單勾選與開文': '批次作業：清單勾選與開文',
    '填寫：函 / 函稿': '填寫：函',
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

  let shownSession;
  function buildExportPayload() {
    const events = S.exportEvents(currentEvents, currentState.startedAt, $('exportScope').value);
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

    $('tagSelect').value = normalizeTag(currentState.activeTag);
    $('btnSnapshot').disabled = !currentState.recording;
    const { startedAt } = currentState;
    const scope = $('exportScope');
    if (shownSession !== startedAt) {
      shownSession = startedAt;
      scope.value = 'current';
      setStatus('');
    }
    const sessionEvents = S.selectEvents(currentEvents, startedAt, 'current');
    const selected = scope.value === 'all' ? currentEvents : sessionEvents;
    $('scopeCurrent').textContent = `僅本次（${sessionEvents.length} 筆）`;
    $('scopeAll').textContent = `全部紀錄（${currentEvents.length} 筆）`;
    $('eventCount').textContent = String(selected.length);
    $('btnCopy').disabled = $('btnDownload').disabled = !selected.length;
    $('btnClear').disabled = !currentEvents.length;
    $('scopeNotice').textContent = scope.value === 'all'
      ? '將包含所有保留的舊紀錄，請在本機核對。'
      : currentEvents.length > sessionEvents.length ? '已排除舊紀錄與無法確認所屬批次的資料。' : '';
    const hints = S.captureHints(selected);
    const labels = seen => hints.filter(([, hit]) => hit === seen).map(([label]) => label).join('、') || '無';
    $('coverage').textContent = selected.length
      ? `已辨識（仍須人工核對） ${labels(true)}
尚未辨識 ${labels(false)}` : '';

    if (typeof S.getGuideStatus === 'function' && $('guidePills')) {
      const guide = S.getGuideStatus(sessionEvents);
      const stepIdx = Math.min(Math.max(0, Number(currentState.guideStep) || 0), guide.steps.length - 1);
      const curStep = guide.steps[stepIdx];
      const prog = $('guideProg');
      prog.textContent = guide.allDone ? `✓ ${guide.doneCount} / ${guide.totalCount} 完成` : `${guide.doneCount} / ${guide.totalCount}`;
      prog.className = `guide-prog${guide.allDone ? ' done' : ''}`;
      const pills = $('guidePills');
      pills.innerHTML = '';
      guide.steps.forEach((step, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `guide-pill${idx === stepIdx ? ' active' : ''}${step.done ? ' done' : ''}`;
        btn.textContent = `${step.done ? '✓ ' : `${step.index}.`}${step.shortTitle}`;
        btn.addEventListener('click', () => {
          updateState({ guideStep: idx, activeTag: step.tag });
        });
        pills.appendChild(btn);
      });
      if (curStep) {
        $('guideTodo').textContent = `${curStep.title}：${curStep.todo}`;
        $('guideCaution').textContent = `⚠ ${curStep.caution}`;
        $('guideCaution').style.color = '#b91c1c';
      }
      if (typeof S.summarizeSession === 'function' && $('guideDetected')) {
        const sum = S.summarizeSession(sessionEvents);
        const hitKeys = curStep ? curStep.hintKeys.filter((k) => sum.hints[k]) : [];
        if (guide.allDone) {
          $('guideDetected').textContent = '✓ 7 步目標線索已全部偵測完成！';
          $('guideDetected').style.color = '#166534';
        } else if (curStep && curStep.done) {
          $('guideDetected').textContent = `✓ 本步已偵測：${hitKeys.join('、')}（可切下一步）`;
          $('guideDetected').style.color = '#166534';
        } else if (curStep) {
          const hitTxt = hitKeys.length ? `已偵測：${hitKeys.join('、')}｜` : '';
          $('guideDetected').textContent = `${hitTxt}還缺：${curStep.missingHints.join('、')}`;
          $('guideDetected').style.color = '#1e293b';
        }
        if (typeof S.diagnoseMissingHints === 'function' && $('guideFix')) {
          const diag = S.diagnoseMissingHints(sessionEvents, stepIdx);
          const selNote = (diag.stepMissing[0] === '決行選項' && diag.observedSelectIds.length)
            ? `（已掃到下拉 ID：${diag.observedSelectIds.slice(0, 6).join(', ')}）`
            : '';
          $('guideFix').textContent = (!curStep?.done && diag.fixTip) ? `💡 ${diag.fixTip}${selNote}` : '';
          const diagBtn = $('btnCopyDiag');
          if (diagBtn) diagBtn.style.display = (!guide.allDone && sum.count > 0) ? 'inline-block' : 'none';
        }
        $('guideTech').textContent = sum.detectedTech.length
          ? `已偵測畫面特徵：${sum.detectedTech.join(' · ')}`
          : '尚未掃描到畫面特徵';
        const recentTxt = sum.recent.length ? `｜最近：${sum.recent[sum.recent.length - 1]}` : '';
        $('guideRecorded').textContent = sum.count
          ? `本次共 ${sum.count} 筆（點擊 ${sum.clicks}｜快照 ${sum.snapshots}${sum.frameCount ? `｜${sum.frameCount} 框架` : ''}）${recentTxt}`
          : '本次尚未錄到任何事件';
      }
    }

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
    if (!selected.length) {
      preview.textContent = currentEvents.length ? '本次沒有可匯出的紀錄。' : '尚無側錄紀錄。加入網域並按「開始側錄」後，即可正常操作公文系統。';
    } else {
      const recent = selected.slice(-8).map((e) => {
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

  $('exportScope').addEventListener('change', () => {
    setStatus('');
    render();
  });

  $('btnCopy').addEventListener('click', async () => {
    const payload = buildExportPayload();
    if (!payload.eventCount) {
      setStatus('目前沒有可複製的紀錄。', true);
      return;
    }
    const text = JSON.stringify(payload, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setStatus(`已複製 ${payload.eventCount} 筆去識別化 JSON 到剪貼簿！`);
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
    const text = JSON.stringify(payload, null, 2);
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gongwen-dom-trace-${formatLocalTimestamp()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`已要求下載 ${payload.eventCount} 筆去識別化 JSON 檔案！`);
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

  if ($('btnCopyDiag')) {
    $('btnCopyDiag').addEventListener('click', async () => {
      const sessionEvents = S.selectEvents(currentEvents, currentState.startedAt, 'current');
      const diag = S.diagnoseMissingHints(sessionEvents, currentState.guideStep || 0);
      try {
        await navigator.clipboard.writeText(diag.reportText);
        setStatus('🩺 已複製去識別化缺漏診斷，直接貼給 AGY 即可立即對齊修正！');
      } catch (e) {
        setStatus('剪貼簿權限受限，請改用「💾 下載 JSON」匯出檢視。', true);
      }
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.recState || changes.recEvents)) {
      refreshAll();
    }
  });
})();
