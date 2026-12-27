/*
 * SPEED30 清單頁（/SPEED30/）與專案管制申請單報表頁（/SPEED30/ReportViewer/PreviewReport/*）
 * 浮動輔助面板（ISOLATED world）— 統一暖紙手帳＋公文森林綠觸感風格
 *
 * 功能：
 *  1. 在 SPEED30 專案管制申請表單（一般公文轉專案）中一鍵填入：紙本簽核、列管項目、事由核取、申請原因與預定工作事項
 *     （嚴格停在紅框「申請」前，絕不自動送出）。
 *  2. 在專案管制申請單報表預覽頁自動切換為「申請單列印／Chrome 匯出 PDF 輔助」，解決 Chrome 無法直接列印問題。
 */
(function () {
  'use strict';
  if (window.__gwSpeed30Ui) return;
  window.__gwSpeed30Ui = true;

  const store = globalThis.GW_STORE;
  if (!store) return;

  // 若目前頁面為登入頁（含可見密碼輸入框且非報表／申請畫面），不掛載浮動按鈕避免干擾
  function isLoginLikePage() {
    try {
      const pws = [...document.querySelectorAll('input[type="password"]')];
      const hasVisiblePw = pws.some((pw) => {
        const rect = pw.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      return hasVisiblePw && !document.getElementById('ApplyMonitorItem');
    } catch (e) {
      return false;
    }
  }

  const IS_REPORT_VIEWER = /\/SPEED30\/ReportViewer\/PreviewReport/i.test(location.pathname);
  const IS_EDGE = /\bEdg\//.test(navigator.userAgent);
  const EXT_VER = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest)
    ? `v${chrome.runtime.getManifest().version}`
    : 'v2.1.2';
  const targetOrigin = (window.location && window.location.origin && window.location.origin !== 'null')
    ? window.location.origin
    : null;
  if (!targetOrigin) return;

  const host = document.createElement('div');
  host.id = 'gw-speed30-host';
  const shadow = host.attachShadow({ mode: 'open' });

  const REASON_OPTIONS = [
    ['Reasons1', '因涉及政策，需核定後始可核辦'],
    ['Reasons2', '因涉法令釋疑，尚需協商之案件'],
    ['Reasons3', '需定期審查之案件'],
    ['Reasons4', '需經會議審定後始可核辦之案件'],
    ['Reasons5', '需深入調查，研究之計畫'],
    ['Reasons6', '需彙集其他機關表示意見之案件'],
    ['ReasonsZ', '其他'],
  ];

  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; }
      .drag-shield {
        display: none; position: fixed; inset: 0; z-index: 2147483500;
        cursor: move; background: transparent;
      }
      .drag-shield.on { display: block; }
      .wrap {
        position: fixed; right: 16px; bottom: 14px; z-index: 2147483000;
        font: 13px/1.45 system-ui, -apple-system, "Segoe UI", "Microsoft JhengHei", "Noto Sans TC", sans-serif;
        color: #1e293b;
      }
      button, select, input, textarea { font: inherit; color: inherit; }
      button { cursor: pointer; }

      /* 暖紙手帳觸感系 FAB（對齊公文編輯頁） */
      .fab {
        display: inline-flex; align-items: center; gap: 7px;
        border: 2px solid #1e293b;
        background: #1f6640; color: #fff;
        border-radius: 999px; padding: 7px 13px;
        font-size: 13px; font-weight: 800;
        box-shadow: 0 3px 0 #1e293b;
        transition: transform .08s ease, box-shadow .08s ease;
      }
      .fab:hover { background: #175132; }
      .fab:active { transform: translateY(2px); box-shadow: none; }
      .fab-badge {
        background: #ffd23f; color: #1e293b; border: 1.5px solid #1e293b;
        border-radius: 999px; padding: 0 7px; font-size: 11px; font-weight: 900;
      }

      /* 暖紙手帳觸感系浮動工作面板 */
      .panel {
        display: none; position: fixed; right: 16px; bottom: 64px; z-index: 2147483010;
        width: 376px; max-width: calc(100vw - 16px);
        max-height: calc(100vh - 76px); overflow-y: auto; overscroll-behavior: contain;
        font: 13px/1.45 system-ui, -apple-system, "Segoe UI", "Microsoft JhengHei", "Noto Sans TC", sans-serif;
        color: #1e293b;
        background-color: #faf5e8;
        background-image: radial-gradient(#e4d7be 1.1px, transparent 1.1px);
        background-size: 20px 20px;
        border: 1px solid #47594e; border-radius: 14px;
        box-shadow: 0 6px 24px rgba(15, 23, 42, .18);
        padding: 10px 11px 9px;
      }
      .panel.open { display: flex; flex-direction: column; }
      .panel > :not(.card-box) { flex: none; }
      .panel .card-box { overflow-y: auto; overscroll-behavior: contain; min-height: 100px; }
      .param-fold, .param-body, .row2 { min-width: 0; }
      .card-box, .param-body { grid-template-columns: minmax(0, 1fr); }

      .head {
        display: flex; align-items: center; justify-content: space-between;
        gap: 6px; padding-bottom: 7px; border-bottom: 1.5px dashed #d8c8aa;
        cursor: move; user-select: none; margin-bottom: 8px;
      }
      .head-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
      .head h2 { margin: 0; font-size: 14px; font-weight: 800; color: #1e293b; white-space: nowrap; }
      .ver-tag {
        background: #ffd23f; color: #1e293b; border: 1.5px solid #1e293b;
        border-radius: 999px; padding: 0 6px; font-size: 10.5px; font-weight: 900;
      }
      .head-act { display: flex; gap: 4px; }
      .icon-btn {
        border: 1.5px solid #1e293b; background: #fffdf7; color: #1e293b;
        border-radius: 8px; padding: 3px 8px; font-size: 11.5px; font-weight: 700;
        box-shadow: 0 1.5px 0 #1e293b;
      }
      .icon-btn:hover { background: #f3ecd9; }
      .icon-btn:active { transform: translateY(1.5px); box-shadow: none; }

      .card-box {
        background: #fffdf7; border: 1.5px solid #d8c8aa;
        border-radius: 10px; padding: 9px 10px; margin-bottom: 8px;
        display: grid; gap: 7px;
      }
      .tip-box {
        padding: 8px 10px; border-radius: 8px;
        background: #f3ecd9; border: 1.5px solid #d8c8aa; color: #334155;
        font-size: 12px; line-height: 1.5;
      }
      .row2 { display: grid; grid-template-columns: 1fr 96px; gap: 6px; }
      label.f { display: grid; gap: 2px; font-size: 11.5px; font-weight: 800; color: #334155; }
      select, input[type="text"], input[type="number"], textarea {
        width: 100%; padding: 5px 8px; border: 1.5px solid #d8c8aa;
        border-radius: 7px; background: #fff; color: #1e293b; font-size: 13px;
      }
      select:focus, input:focus, textarea:focus {
        outline: none; border-color: #1f6640; box-shadow: 0 0 0 2px rgba(31, 102, 64, .18);
      }
      textarea { min-height: 70px; resize: vertical; line-height: 1.48; }

      details.param-fold {
        border: 1.5px dashed #d8c8aa; border-radius: 8px; background: #faf5e8;
        padding: 6px 8px;
      }
      details.param-fold summary {
        cursor: pointer; font-size: 11.5px; font-weight: 800; color: #475569;
        user-select: none;
      }
      details.param-fold .param-body { display: grid; gap: 6px; margin-top: 7px; }

      .btn-pri {
        width: 100%; border: 2px solid #1e293b; border-radius: 10px; padding: 8px 10px;
        background: #1f6640; color: #fff; font-weight: 800; font-size: 13.5px;
        box-shadow: 0 3px 0 #1e293b; margin-bottom: 6px;
        transition: transform .08s ease, box-shadow .08s ease;
      }
      .btn-pri:hover:not(:disabled) { background: #175132; }
      .btn-pri:active:not(:disabled) { transform: translateY(2px); box-shadow: none; }
      .btn-pri:disabled { opacity: .6; cursor: wait; box-shadow: none; }

      .btn-sec {
        width: 100%; border: 1.5px solid #1e293b; border-radius: 8px; padding: 6px 8px;
        background: #fffdf7; color: #1e293b; font-weight: 700; font-size: 12px;
        box-shadow: 0 2px 0 #1e293b; margin-bottom: 6px;
      }
      .btn-sec:hover:not(:disabled) { background: #f3ecd9; }
      .btn-sec:active:not(:disabled) { transform: translateY(1.5px); box-shadow: none; }
      .btn-sec:disabled { opacity: .6; cursor: wait; box-shadow: none; }

      .status {
        margin-top: 6px; padding: 7px 9px; border-radius: 8px; font-size: 12px; font-weight: 700;
        background: #e6f3eb; border: 1.5px solid #1f6640; color: #14432a;
        white-space: pre-wrap; display: none;
      }
      .status.show { display: block; }
      .status.err { background: #fdeceb; border-color: #b3261e; color: #7f1d1d; }

      .foot {
        margin-top: 6px; padding-top: 6px; border-top: 1.5px dashed #d8c8aa;
        display: flex; justify-content: space-between; align-items: center; gap: 6px;
      }
      .foot-guard { font-size: 11px; font-weight: 700; color: #64748b; }
      .panel .head-act button { font-size: .92em; padding-inline: 6px; }
      .panel button { box-shadow: none; border-width: 1px; font-size: 1em; }
      .panel label.f, .panel summary, .panel .status { font-size: .96em; }
      .panel input:not([type=checkbox]), .panel textarea, .panel select { min-width: 0; font-size: 1em; }
      .panel label, .panel .card-box, .panel .form-grid { min-width: 0; }
      .panel .btn-pri { font-size: 1.06em; }
      .panel .head, .panel .foot { flex-wrap: wrap; }
      .panel .head-act { margin-left: auto; }
      .panel .head-title { flex-shrink: 0; }
      .panel .card-box { overflow-wrap: anywhere; }
      .panel summary { cursor: pointer; color: #26563b; font-weight: 700; }
      .panel .status { overflow-wrap: anywhere; max-height: 18vh; overflow: auto; }
      .panel :focus-visible { outline: 2px solid #176339; outline-offset: 2px; }
      .panel .foot-guard { color: #475569; font-size: .9em; }
    </style>

    <div class="drag-shield" id="drag-shield"></div>
    <div class="panel" id="panel" role="dialog" aria-label="專案管制申請與申請單輔助">
      <div class="head" id="drag-head" title="按住可拖曳面板位置">
        <div class="head-title">
          <h2 id="panel-title">${IS_REPORT_VIEWER ? '⠿ 申請單列印' : '⠿ 專案管制申請'}</h2>
          <span class="ver-tag">${EXT_VER}</span>
        </div>
        <div class="head-act">
          <button type="button" class="icon-btn" id="btn-opts">⚙ 設定</button>
          <button type="button" class="icon-btn" id="btn-reset-pos" title="重設位置" aria-label="重設面板位置">歸位</button>
          <button type="button" class="icon-btn" id="btn-close" title="收合" aria-label="收合面板">－</button>
        </div>
      </div>

      ${IS_REPORT_VIEWER ? `
        <div class="card-box">
          <div class="tip-box">
            ${IS_EDGE
              ? '目前為 <b>Edge</b>：可直接點報表列印按鈕，或先匯出 PDF 留存後列印。'
              : '目前為 <b>Chrome</b>：直接列印專案管制申請單常受瀏覽器限制無畫面，建議直接點下方「匯出 PDF」下載後列印。'}
          </div>
          <button type="button" class="btn-pri" id="btn-rv-pdf">📄 展開「儲存至檔案 → PDF」（Chrome 推薦）</button>
          <button type="button" class="btn-sec" id="btn-rv-print">🖨 標示報表直接列印按鈕（Edge 適用）</button>
          ${IS_EDGE ? '' : '<button type="button" class="btn-sec" id="btn-copy-pdf-url">📋 複製 Chrome PDF 顯示設定網址</button>'}
        </div>
      ` : `
        <div class="card-box">
          <label class="f">常用申請原因範本
            <select id="ext-reason-sel"></select>
          </label>
          <label class="f">申請原因內容（可微調）
            <textarea id="ext-reason-text" placeholder="請輸入本次專案管制申請原因"></textarea>
          </label>
          <details class="param-fold">
            <summary>列管項目與工作事項<br><span id="plan-summary"></span></summary>
            <div class="param-body">
              <div class="row2">
                <label class="f">擬修正列管項目關鍵字
                  <input type="text" id="ext-monitor" placeholder="非刑事類一般專案管制(30日曆天)">
                </label>
                <label class="f">自訂天數（0=依系統）
                  <input type="number" id="ext-days" min="0" max="180" value="0">
                </label>
              </div>
              <label class="f">申請事由勾選
                <select id="ext-reason-code">
                  ${REASON_OPTIONS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}
                </select>
              </label>
              <label class="f">預定工作事項（{主旨} 自動帶入本案主旨或原因）
                <input type="text" id="ext-work-tpl" value="{主旨}">
              </label>
            </div>
          </details>
        </div>
        <button type="button" class="btn-pri" id="btn-fill-ext">一鍵填入（停在「申請」前）</button>
        <button type="button" class="btn-sec" id="btn-copy-ext">📋 複製申請原因（備用）</button>
      `}

      <div class="status" id="status" role="status" aria-live="polite"></div>

      <div class="foot">
        <span class="foot-guard">🔒 純本機・停在紅框「申請／列印」前</span>
      </div>
    </div>

    <div class="wrap" id="wrap">
      <button type="button" class="fab" id="fab" aria-expanded="false">
        <span>${IS_REPORT_VIEWER ? '🖨 申請單列印' : '📋 專案管制申請'}</span>
        <span class="fab-badge">${EXT_VER}</span>
      </button>
    </div>
  `;

  const $ = (sel) => shadow.querySelector(sel);
  const panel = $('#panel');
  const wrap = $('#wrap');
  const fab = $('#fab');
  const dragHead = $('#drag-head');
  const dragShield = $('#drag-shield');
  const statusBox = $('#status');

  const POS_KEY = 'gwSpeed30PanelPos';
  const FAB_POS_KEY = 'gwSpeed30FabPos';

  function clampBox(left, top, el) {
    const w = (el && el.offsetWidth) || 376;
    // 拖至視窗下方仍保留可操作的表單區，浮動按鈕則完整留在視窗內。
    const h = el === panel ? 440 : (el.offsetHeight || 48);
    return {
      left: Math.min(Math.max(8, left), Math.max(8, window.innerWidth - w - 8)),
      top: Math.min(Math.max(8, top), Math.max(8, window.innerHeight - h - 8)),
    };
  }
  function syncPanelMaxHeight(topPx) {
    if (typeof topPx === 'number' && Number.isFinite(topPx)) {
      const avail = Math.max(0, Math.floor(window.innerHeight - topPx - 10));
      panel.style.maxHeight = `${avail}px`;
    } else {
      panel.style.maxHeight = '';
    }
  }
  function applyPanelPrefs() {
    const style = store.panelStyle(store.getConfig().panelPrefs);
    panel.style.width = style.width;
    panel.style.fontSize = style.fontSize;
    applySavedPos();
  }
  function applySavedPos() {
    try {
      const raw = localStorage.getItem(POS_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (typeof p.left === 'number' && typeof p.top === 'number') {
          const c = clampBox(p.left, p.top, panel);
          panel.style.left = `${c.left}px`;
          panel.style.top = `${c.top}px`;
          panel.style.right = 'auto';
          panel.style.bottom = 'auto';
          syncPanelMaxHeight(c.top);
        }
      }
      const fraw = localStorage.getItem(FAB_POS_KEY);
      if (fraw) {
        const fp = JSON.parse(fraw);
        if (typeof fp.left === 'number' && typeof fp.top === 'number') {
          const c = clampBox(fp.left, fp.top, wrap);
          wrap.style.left = `${c.left}px`;
          wrap.style.top = `${c.top}px`;
          wrap.style.right = 'auto';
          wrap.style.bottom = 'auto';
        }
      }
    } catch (e) { /* ignore */ }
  }
  function makeDraggable(handleEl, targetEl, storageKey, opts = {}) {
    let dragging = null;
    handleEl.style.touchAction = 'none';
    const forceRelease = () => {
      if (!dragging) return;
      const pid = dragging.pointerId;
      dragging = null;
      dragShield.classList.remove('on');
      try { handleEl.releasePointerCapture(pid); } catch (err) { /* ignore */ }
    };
    handleEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (opts.ignoreButtons && e.target.closest('button')) return;
      const rect = targetEl.getBoundingClientRect();
      dragging = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        dx: e.clientX - rect.left,
        dy: e.clientY - rect.top,
        moved: false,
      };
      try { handleEl.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (!opts.clickAlso) dragShield.classList.add('on');
    });
    handleEl.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== dragging.pointerId) return;
      const dist = Math.hypot(e.clientX - dragging.startX, e.clientY - dragging.startY);
      if (!dragging.moved && dist < 4) return;
      dragging.moved = true;
      dragShield.classList.add('on');
      const c = clampBox(e.clientX - dragging.dx, e.clientY - dragging.dy, targetEl);
      targetEl.style.left = `${c.left}px`;
      targetEl.style.top = `${c.top}px`;
      targetEl.style.right = 'auto';
      targetEl.style.bottom = 'auto';
      if (targetEl === panel) syncPanelMaxHeight(c.top);
    });
    const endDrag = (e) => {
      if (!dragging || (e && typeof e.pointerId === 'number' && e.pointerId !== dragging.pointerId)) return;
      const wasMoved = dragging.moved;
      const pid = dragging.pointerId;
      dragging = null;
      dragShield.classList.remove('on');
      try { handleEl.releasePointerCapture(pid); } catch (err) { /* ignore */ }
      if (wasMoved) {
        try {
          const rect = targetEl.getBoundingClientRect();
          localStorage.setItem(storageKey, JSON.stringify({ left: rect.left, top: rect.top }));
          if (targetEl === panel) syncPanelMaxHeight(rect.top);
        } catch (err) { /* ignore */ }
        if (opts.onDragged) opts.onDragged();
      }
    };
    handleEl.addEventListener('pointerup', endDrag);
    handleEl.addEventListener('pointercancel', endDrag);
    handleEl.addEventListener('lostpointercapture', forceRelease);
    window.addEventListener('blur', forceRelease);
  }
  let fabJustDragged = false;
  makeDraggable(dragHead, panel, POS_KEY, { ignoreButtons: true });
  makeDraggable(fab, wrap, FAB_POS_KEY, {
    clickAlso: true,
    onDragged: () => { fabJustDragged = true; setTimeout(() => { fabJustDragged = false; }, 120); },
  });
  window.addEventListener('resize', applySavedPos);

  $('#btn-reset-pos').addEventListener('click', () => {
    panel.style.left = '';
    panel.style.top = '';
    panel.style.right = '16px';
    panel.style.bottom = '64px';
    syncPanelMaxHeight(null);
    wrap.style.left = '';
    wrap.style.top = '';
    wrap.style.right = '16px';
    wrap.style.bottom = '14px';
    try {
      localStorage.removeItem(POS_KEY);
      localStorage.removeItem(FAB_POS_KEY);
    } catch (e) { /* ignore */ }
  });

  let seq = 0;
  let actionBusy = false;
  const pending = new Map();

  function setStatus(msg, isErr = false) {
    statusBox.textContent = msg;
    statusBox.classList.toggle('err', !!isErr);
    statusBox.classList.add('show');
    statusBox.scrollTop = 0;
    if (panel.classList.contains('open')) statusBox.scrollIntoView({ block: 'nearest' });
  }

  function formatExtError(err) {
    const msg = String((err && err.message) || err || '執行失敗');
    if (/context invalidated/i.test(msg)) {
      return '擴充功能已更新，請重新整理此頁面後再操作。';
    }
    return msg;
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || ev.origin !== targetOrigin || !ev.data || ev.data.type !== 'GW_SPEED30_EXT_RESULT') return;
    const rec = pending.get(ev.data.reqId);
    if (!rec) return;
    pending.delete(ev.data.reqId);
    clearTimeout(rec.timer);
    rec.resolve(ev.data);
  });

  function callMain(type, payload = {}) {
    return new Promise((resolve) => {
      const reqId = `ext-${Date.now()}-${++seq}`;
      const timer = setTimeout(() => {
        pending.delete(reqId);
        try { window.postMessage({ type: 'GW_SPEED30_EXT_ABORT', reqId }, targetOrigin); } catch (e) { /* ignore */ }
        resolve({ ok: false, error: '頁面引擎回應逾時，已中止背景操作，請確認畫面已載入完成。' });
      }, 12000);
      pending.set(reqId, { resolve, timer });
      window.postMessage({ type, reqId, payload }, targetOrigin);
    });
  }

  fab.addEventListener('click', () => {
    if (fabJustDragged) return;
    const open = !panel.classList.contains('open');
    panel.classList.toggle('open', open);
    try { localStorage.setItem(OPEN_KEY, String(open)); } catch (_) {}
    fab.setAttribute('aria-expanded', String(open));
    if (open) applySavedPos();
  });
  $('#btn-close').addEventListener('click', () => {
    panel.classList.remove('open');
    try { localStorage.setItem(OPEN_KEY, 'false'); } catch (_) {}
    fab.focus();
    fab.setAttribute('aria-expanded', 'false');
  });
  $('#btn-opts').addEventListener('click', () => {
    try {
      chrome.runtime.sendMessage({ type: 'GW_OPEN_OPTIONS' }).catch((err) => {
        setStatus(`✗ ${formatExtError(err)}`, true);
      });
    } catch (err) {
      setStatus(`✗ ${formatExtError(err)}`, true);
    }
  });

  if (IS_REPORT_VIEWER) {
    const btnPdf = $('#btn-rv-pdf');
    const btnPrint = $('#btn-rv-print');
    const btnCopyUrl = $('#btn-copy-pdf-url');
    const runReport = async (mode) => {
      if (actionBusy) return;
      actionBusy = true;
      btnPdf.disabled = true;
      btnPrint.disabled = true;
      setStatus('⏳ 正在定位報表列印／PDF 選項…', false);
      try {
        const res = await callMain('GW_SPEED30_REPORT_ASSIST', { mode });
        setStatus(res.ok ? `✓ ${res.summary}` : `✗ ${res.error}`, !res.ok);
      } finally {
        actionBusy = false;
        btnPdf.disabled = false;
        btnPrint.disabled = false;
      }
    };
    btnPdf.addEventListener('click', () => runReport('pdf'));
    btnPrint.addEventListener('click', () => runReport('print'));
    if (btnCopyUrl) {
      btnCopyUrl.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText('chrome://settings/content/pdfDocuments');
          setStatus('📋 已複製 Chrome PDF 設定網址，請貼到網址列開啟。', false);
        } catch (e) {
          setStatus('無法自動複製，請手動於網址列輸入 chrome://settings/content/pdfDocuments', true);
        }
      });
    }
  } else {
    const monitorInp = $('#ext-monitor');
    const daysInp = $('#ext-days');
    const reasonCodeSel = $('#ext-reason-code');
    const reasonSel = $('#ext-reason-sel');
    const reasonTxt = $('#ext-reason-text');
    const workTplInp = $('#ext-work-tpl');
    const fillBtn = $('#btn-fill-ext');
    let userEditedReason = false;
    let userEditedParams = false;
    let lastReasonIdx = '0';
    const daysError = '請輸入 0～180 的整數天數，0 代表依系統帶算。';

    daysInp.addEventListener('input', () => {
      if (daysInp.validity.valid && statusBox.textContent === daysError) statusBox.classList.remove('show');
    });
    reasonTxt.addEventListener('input', () => { userEditedReason = true; });
    function showPlanSummary() {
      const days = Number(daysInp.value);
      const daysText = daysInp.validity.valid ? (days ? days + ' 天' : '天數依系統') : '請核對天數';
      const work = workTplInp.value.trim() || '{主旨}';
      $('#plan-summary').textContent = daysText + ' · ' + (work === '{主旨}' ? '帶入主旨或原因' : '自訂工作事項');
    }
    [monitorInp, daysInp, reasonCodeSel, workTplInp].forEach((el) => {
      el.addEventListener('input', () => { userEditedParams = true; showPlanSummary(); });
      el.addEventListener('change', () => { userEditedParams = true; showPlanSummary(); });
    });

    const renderConfig = (force = false) => {
      const ext = (store.getConfig().extensionPrefs) || {};
      if (force || !userEditedParams) {
        monitorInp.value = ext.monitorItemKeyword || '';
        daysInp.value = String(ext.defaultDays != null ? ext.defaultDays : 0);
        reasonCodeSel.value = ext.reasonCode || 'ReasonsZ';
        workTplInp.value = ext.workItemTemplate || '{主旨}';
      }
      showPlanSummary();
      const reasons = ext.reasons || [];
      reasonSel.innerHTML = '';
      reasons.forEach((r, i) => {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = r.length > 28 ? `${r.slice(0, 28)}…` : r;
        reasonSel.appendChild(opt);
      });
      const keepIdx = Number(lastReasonIdx);
      const validIdx = (Number.isInteger(keepIdx) && keepIdx >= 0 && keepIdx < reasons.length) ? keepIdx : 0;
      if (reasons.length) reasonSel.value = String(validIdx);
      if (reasons[validIdx] && (force || !userEditedReason || !reasonTxt.value)) {
        reasonTxt.value = reasons[validIdx];
        userEditedReason = false;
        lastReasonIdx = String(validIdx);
      }
    };

    reasonSel.addEventListener('change', () => {
      const reasons = (store.getConfig().extensionPrefs && store.getConfig().extensionPrefs.reasons) || [];
      const r = reasons[Number(reasonSel.value)];
      if (!r) return;
      if (userEditedReason && reasonTxt.value.trim() && !window.confirm('您已手動修改申請原因，切換範本會覆蓋目前文字，確定要切換嗎？')) {
        reasonSel.value = lastReasonIdx;
        return;
      }
      reasonTxt.value = r;
      userEditedReason = false;
      lastReasonIdx = reasonSel.value;
    });

    $('#btn-copy-ext').addEventListener('click', async () => {
      const txt = reasonTxt.value.trim();
      if (!txt) { setStatus('目前沒有申請原因可複製。', false); return; }
      try {
        await navigator.clipboard.writeText(txt);
        setStatus('📋 已複製申請原因到剪貼簿。', false);
      } catch (e) {
        setStatus('無法自動複製，請手動選取上方文字。', true);
      }
    });

    fillBtn.addEventListener('click', async () => {
      if (actionBusy) return;
      const rawDays = Number(daysInp.value);
      if (!daysInp.validity.valid || !Number.isInteger(rawDays) || rawDays < 0 || rawDays > 180) {
        daysInp.closest('details').open = true;
        daysInp.focus();
        setStatus(daysError, true);
        return;
      }
      actionBusy = true;
      fillBtn.disabled = true;
      const cfgExt = (store.getConfig().extensionPrefs) || {};
      const payload = {
        applyType: cfgExt.applyType || 'Paper',
        monitorItemKeyword: monitorInp.value.trim(),
        days: rawDays,
        reasonCode: reasonCodeSel.value,
        reason: reasonTxt.value.trim(),
        workItemTemplate: workTplInp.value.trim() || '{主旨}',
      };
      setStatus('⏳ 正在填入專案管制申請表單與預定工作事項…', false);
      try {
        const res = await callMain('GW_SPEED30_EXT_FILL', payload);
        if (res.warning) {
          setStatus(`⚠ ${res.warning}`, true);
        } else if (res.ok) {
          setStatus(`✓ 已填入：${(res.filled || []).join('、')}\n🔒 已紅框標示「申請」按鈕，請核對後親自點擊送出。`, false);
        } else {
          setStatus(`⚠ ${res.error}`, true);
        }
      } finally {
        actionBusy = false;
        fillBtn.disabled = false;
      }
    });

    store.ready.then(() => renderConfig(true));
    globalThis.addEventListener('gw-config-changed', () => renderConfig(false));
  }

  const OPEN_KEY = POS_KEY + (IS_REPORT_VIEWER ? 'ReportOpen' : 'Open');
  function mount() {
    if (!document.body || isLoginLikePage()) return;
    if (!document.getElementById(host.id)) document.body.appendChild(host);
    store.ready.then(() => {
      applyPanelPrefs();
      try {
        if (localStorage.getItem(OPEN_KEY) === 'true' && !panel.classList.contains('open')) fab.click();
      } catch (_) {}
    });
    globalThis.addEventListener('gw-config-changed', applyPanelPrefs);
  }

  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
