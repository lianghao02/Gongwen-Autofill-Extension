/*
 * SPEED30 清單頁（/SPEED30/）與展期單報表頁（/SPEED30/ReportViewer/PreviewReport/*）
 * 浮動輔助面板（ISOLATED world）
 *
 * 功能：
 *  1. 在 SPEED30 專案管制／展期表單中一鍵填入：紙本簽核、列管項目、事由核取、申請原因與預定工作事項
 *     （嚴格停在紅框 #ApplyProjectControl「申請」前，絕不自動送出）。
 *  2. 在專案展期單報表預覽頁自動切換為「展期單列印／Chrome 匯出 PDF 輔助」，解決 Chrome 無法直接列印問題。
 */
(function () {
  'use strict';
  if (window.__gwSpeed30Ui) return;
  window.__gwSpeed30Ui = true;

  const store = globalThis.GW_STORE;
  if (!store) return;

  const IS_REPORT_VIEWER = /\/SPEED30\/ReportViewer\/PreviewReport/i.test(location.pathname);
  const IS_EDGE = /\bEdg\//.test(navigator.userAgent);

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
        position: fixed; right: 18px; bottom: 18px; z-index: 2147483000;
        font: 13.5px/1.5 "Microsoft JhengHei", "Noto Sans TC", system-ui, sans-serif;
        color: #1c2420;
      }
      button, select, input, textarea { font: inherit; }
      button { cursor: pointer; }
      .fab {
        display: inline-flex; align-items: center; gap: 7px;
        border: 2px solid rgba(255,255,255,.92);
        background: linear-gradient(135deg, #1d4ed8 0%, #2563eb 100%);
        color: #fff; border-radius: 999px; padding: 9px 15px;
        font-weight: 700; box-shadow: 0 6px 18px rgba(29, 78, 216, .35);
      }
      .panel {
        display: none; position: fixed; right: 18px; bottom: 64px; width: 372px;
        max-height: min(78vh, 640px); overflow-y: auto;
        background: #fffdf9; border: 2px solid #1d4ed8; border-radius: 14px;
        box-shadow: 0 14px 34px rgba(0, 0, 0, .25); padding: 12px;
      }
      .panel.open { display: block; }
      .head {
        display: flex; align-items: center; justify-content: space-between;
        padding-bottom: 8px; border-bottom: 1px solid #d9e2f2; margin-bottom: 8px;
        cursor: move; user-select: none;
      }
      .head h2 { margin: 0; font-size: 15px; color: #1e3a8a; }
      .btn-xs {
        border: 1px solid #c7d4ea; background: #eff5ff; color: #1e3a8a;
        border-radius: 8px; padding: 3px 8px; font-size: 12px; font-weight: 700;
      }
      .guard {
        padding: 6px 9px; border-radius: 8px; margin-bottom: 9px;
        background: #fef3c7; border: 1px solid #f59e0b; color: #78350f;
        font-size: 12px; font-weight: 700;
      }
      .tip-chrome {
        padding: 8px 10px; border-radius: 8px; margin-bottom: 9px;
        background: #eff6ff; border: 1px solid #93c5fd; color: #1e3a8a;
        font-size: 12.5px; line-height: 1.5;
      }
      label.f { display: grid; gap: 4px; font-size: 12px; font-weight: 700; color: #36475a; margin-bottom: 8px; }
      .row2 { display: grid; grid-template-columns: 1fr 110px; gap: 8px; }
      select, input[type="text"], input[type="number"], textarea {
        width: 100%; padding: 7px 9px; border: 1px solid #c4d1e2;
        border-radius: 8px; background: #fff; color: #1c2420;
      }
      textarea { min-height: 68px; resize: vertical; }
      .btn-pri {
        width: 100%; border: 0; border-radius: 10px; padding: 9px 12px;
        background: #1d4ed8; color: #fff; font-weight: 800; margin-bottom: 7px;
      }
      .btn-sec {
        width: 100%; border: 1px solid #b8cce4; border-radius: 10px; padding: 7px 10px;
        background: #eef5fc; color: #173d68; font-weight: 700; font-size: 12.5px; margin-bottom: 6px;
      }
      .status {
        margin-top: 8px; padding: 8px 10px; border-radius: 9px; font-size: 12.5px;
        background: #eef6f0; border: 1px solid #9cc7aa; color: #163e28;
        white-space: pre-wrap; display: none;
      }
      .status.show { display: block; }
      .status.err { background: #fef2f2; border-color: #f87171; color: #7f1d1d; }
    </style>

    <div class="drag-shield" id="drag-shield"></div>
    <div class="wrap" id="wrap">
      <div class="panel" id="panel" role="dialog" aria-label="專案展期與展期單輔助">
        <div class="head" id="drag-head" title="按住可拖曳面板位置">
          <h2 id="panel-title">${IS_REPORT_VIEWER ? '⠿ 展期單列印小幫手' : '⠿ 一鍵專案展期（可拖曳）'}</h2>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn-xs" id="btn-reset-pos" title="重設位置">↘</button>
            <button type="button" class="btn-xs" id="btn-opts">⚙ 設定</button>
            <button type="button" class="btn-xs" id="btn-close">－</button>
          </div>
        </div>

        <div class="guard">🔒 最保守護欄：填完欄位後停在紅框「申請／列印」前，由您親自點擊。</div>

        ${IS_REPORT_VIEWER ? `
          <div class="tip-chrome">
            ${IS_EDGE
              ? '偵測到目前為 <b>Edge</b>：可直接點報表列印鈕，或先存 PDF 備存後列印。'
              : '偵測到目前為 <b>Chrome</b>：本系統 DevExpress 報表直接列印常受內嵌 PDF 限制而無畫面，建議直接按下方「匯出 PDF」下載後列印（或於 <code>chrome://settings/content/pdfDocuments</code> 改為「在 Chrome 中開啟 PDF」並允許本網站彈出視窗）。'}
          </div>
          <button type="button" class="btn-pri" id="btn-rv-pdf">📄 展開「儲存至檔案 → PDF」（Chrome 推薦）</button>
          <button type="button" class="btn-sec" id="btn-rv-print">🖨 標示報表直接列印鈕（Edge 適用）</button>
        ` : `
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
          <label class="f">常用申請原因範本
            <select id="ext-reason-sel"></select>
          </label>
          <label class="f">申請原因內容（可微調）
            <textarea id="ext-reason-text"></textarea>
          </label>
          <label class="f">預定工作事項（支援 {主旨} 自動帶入本案主旨）
            <input type="text" id="ext-work-tpl" value="{主旨}">
          </label>
          <button type="button" class="btn-pri" id="btn-fill-ext">⚡ 一鍵填入專案展期表單（停在「申請」前）</button>
          <button type="button" class="btn-sec" id="btn-copy-ext">📋 複製申請原因（備用）</button>
        `}

        <div class="status" id="status" role="status" aria-live="polite"></div>
      </div>

      <button type="button" class="fab" id="fab" aria-expanded="false">
        ${IS_REPORT_VIEWER ? '🖨 展期單列印' : '📅 專案展期'}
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
    const w = (el && el.offsetWidth) || 372;
    const h = (el && el.offsetHeight) || 120;
    return {
      left: Math.min(Math.max(8, left), Math.max(8, window.innerWidth - w - 8)),
      top: Math.min(Math.max(8, top), Math.max(8, window.innerHeight - Math.min(h, 80) - 8)),
    };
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
    });
    const endDrag = (e) => {
      if (!dragging || e.pointerId !== dragging.pointerId) return;
      const wasMoved = dragging.moved;
      dragging = null;
      dragShield.classList.remove('on');
      try { handleEl.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (wasMoved) {
        try {
          const rect = targetEl.getBoundingClientRect();
          localStorage.setItem(storageKey, JSON.stringify({ left: rect.left, top: rect.top }));
        } catch (err) { /* ignore */ }
        if (opts.onDragged) opts.onDragged();
      }
    };
    handleEl.addEventListener('pointerup', endDrag);
    handleEl.addEventListener('pointercancel', endDrag);
  }
  let fabJustDragged = false;
  makeDraggable(dragHead, panel, POS_KEY, { ignoreButtons: true });
  makeDraggable(fab, wrap, FAB_POS_KEY, {
    clickAlso: true,
    onDragged: () => { fabJustDragged = true; setTimeout(() => { fabJustDragged = false; }, 120); },
  });
  $('#btn-reset-pos').addEventListener('click', () => {
    panel.style.left = '';
    panel.style.top = '';
    panel.style.right = '18px';
    panel.style.bottom = '64px';
    wrap.style.left = '';
    wrap.style.top = '';
    wrap.style.right = '18px';
    wrap.style.bottom = '18px';
    try {
      localStorage.removeItem(POS_KEY);
      localStorage.removeItem(FAB_POS_KEY);
    } catch (e) { /* ignore */ }
  });

  let seq = 0;
  const pending = new Map();

  function setStatus(msg, isErr = false) {
    statusBox.textContent = msg;
    statusBox.classList.toggle('err', !!isErr);
    statusBox.classList.add('show');
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data || ev.data.type !== 'GW_SPEED30_EXT_RESULT') return;
    const rec = pending.get(ev.data.reqId);
    if (!rec) return;
    pending.delete(ev.data.reqId);
    clearTimeout(rec.timer);
    rec.resolve(ev.data);
  });

  function callMain(type, extra = {}) {
    return new Promise((resolve) => {
      const reqId = `ext-${Date.now()}-${++seq}`;
      const timer = setTimeout(() => {
        pending.delete(reqId);
        resolve({ ok: false, error: '頁面引擎回應逾時' });
      }, 8000);
      pending.set(reqId, { resolve, timer });
      window.postMessage({ type, reqId, ...extra }, '*');
    });
  }

  fab.addEventListener('click', () => {
    if (fabJustDragged) return;
    const open = !panel.classList.contains('open');
    panel.classList.toggle('open', open);
    fab.setAttribute('aria-expanded', String(open));
    if (open) applySavedPos();
  });
  $('#btn-close').addEventListener('click', () => {
    panel.classList.remove('open');
    fab.setAttribute('aria-expanded', 'false');
  });
  $('#btn-opts').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'GW_OPEN_OPTIONS' }).catch(() => {});
  });

  if (IS_REPORT_VIEWER) {
    $('#btn-rv-pdf').addEventListener('click', async () => {
      const res = await callMain('GW_SPEED30_REPORT_ASSIST', { mode: 'pdf' });
      setStatus(res.ok ? `✓ ${res.summary}` : `✗ ${res.error}`, !res.ok);
    });
    $('#btn-rv-print').addEventListener('click', async () => {
      const res = await callMain('GW_SPEED30_REPORT_ASSIST', { mode: 'print' });
      setStatus(res.ok ? `✓ ${res.summary}` : `✗ ${res.error}`, !res.ok);
    });
  } else {
    const monitorInp = $('#ext-monitor');
    const daysInp = $('#ext-days');
    const reasonCodeSel = $('#ext-reason-code');
    const reasonSel = $('#ext-reason-sel');
    const reasonTxt = $('#ext-reason-text');
    const workTplInp = $('#ext-work-tpl');

    const renderConfig = () => {
      const ext = (store.getConfig().extensionPrefs) || {};
      monitorInp.value = ext.monitorItemKeyword || '';
      daysInp.value = String(ext.defaultDays != null ? ext.defaultDays : 0);
      reasonCodeSel.value = ext.reasonCode || 'ReasonsZ';
      workTplInp.value = ext.workItemTemplate || '{主旨}';
      const reasons = ext.reasons || [];
      reasonSel.innerHTML = '';
      reasons.forEach((r, i) => {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = r.length > 28 ? `${r.slice(0, 28)}…` : r;
        reasonSel.appendChild(opt);
      });
      if (reasons[0] && !reasonTxt.value) reasonTxt.value = reasons[0];
    };

    reasonSel.addEventListener('change', () => {
      const reasons = (store.getConfig().extensionPrefs && store.getConfig().extensionPrefs.reasons) || [];
      const r = reasons[Number(reasonSel.value)];
      if (r) reasonTxt.value = r;
    });

    $('#btn-copy-ext').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(reasonTxt.value.trim());
        setStatus('📋 已複製申請原因到剪貼簿。', false);
      } catch (e) {
        setStatus('無法自動複製，請手動選取上方文字。', true);
      }
    });

    $('#btn-fill-ext').addEventListener('click', async () => {
      const cfgExt = (store.getConfig().extensionPrefs) || {};
      const payload = {
        applyType: cfgExt.applyType || 'Paper',
        monitorItemKeyword: monitorInp.value.trim(),
        days: Number(daysInp.value) || 0,
        reasonCode: reasonCodeSel.value,
        reason: reasonTxt.value.trim(),
        workItemTemplate: workTplInp.value.trim() || '{主旨}',
      };
      setStatus('⏳ 正在填入專案展期表單與預定工作事項…', false);
      const res = await callMain('GW_SPEED30_EXT_FILL', { payload });
      if (res.ok) {
        setStatus(`✓ 已填入：${(res.filled || []).join('、')}\n🔒 已紅框標示「申請」按鈕，請核對後親自點擊送出。`, false);
      } else {
        setStatus(`⚠ ${res.error}`, true);
      }
    });

    store.ready.then(renderConfig);
    globalThis.addEventListener('gw-config-changed', renderConfig);
  }

  function mount() {
    if (!document.body) return;
    if (!document.getElementById(host.id)) document.body.appendChild(host);
    applySavedPos();
  }

  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
