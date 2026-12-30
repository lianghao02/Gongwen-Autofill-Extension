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
  const isTnpdHost = String((window.location && window.location.hostname) || '').toLowerCase() === 'edoc.tnpd.gov.tw';
  const pathname = String((window.location && window.location.pathname) || '');
  if (isTnpdHost && (!/^\/speed30(?:\/|$)/i.test(pathname) || /^\/speed30\/superdesk\/superdesk\/eic/i.test(pathname))) return;

  if (window.__gwSpeed30Ui) return;
  window.__gwSpeed30Ui = true;

  const store = globalThis.GW_STORE;
  if (!store) return;

  // 若目前頁面為登入頁（含可見密碼輸入框且非報表／申請／清單畫面），不掛載浮動按鈕避免干擾
  function isLoginLikePage() {
    try {
      const pws = [...document.querySelectorAll('input[type="password"]')];
      const hasVisiblePw = pws.some((pw) => {
        const rect = pw.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      return hasVisiblePw && !document.getElementById('ApplyMonitorItem') && !document.getElementById('ToDoGrid');
    } catch (e) {
      return false;
    }
  }

  const IS_REPORT_VIEWER = /\/SPEED30\/ReportViewer\/PreviewReport/i.test(location.pathname);
  const IS_EDGE = /\bEdg\//.test(navigator.userAgent);
  const EXT_VER = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest)
    ? `v${chrome.runtime.getManifest().version}`
    : 'v2.5.0';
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
      .panel:not(.report-panel) { height: min(560px, calc(100vh - 76px)); }
      .panel.open { display: flex; flex-direction: column; }
      .panel > :not(.tab-sec):not(.card-box) { flex: none; }
      .panel .card-box { overflow-y: auto; overscroll-behavior: contain; min-height: 84px; align-content: start; }
      .param-group, .row2 { min-width: 0; }
      .card-box, .param-group { grid-template-columns: minmax(0, 1fr); }

      .head {
        display: flex; align-items: center; justify-content: space-between;
        gap: 6px; padding-bottom: 7px; border-bottom: 1.5px dashed #d8c8aa;
        cursor: move; user-select: none; margin-bottom: 8px;
      }
      .head-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
      .head h2 { margin: 0; font-size: 14px; font-weight: 800; color: #1e293b; white-space: nowrap; }
      .ver-tag {
        background: #efe6d2; color: #475569; border: 1px solid #d8c8aa;
        border-radius: 999px; padding: 0 6px; font-size: 10.5px; font-weight: 700;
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
      label.f[hidden] { display: none; }
      select, input[type="text"], input[type="number"], textarea {
        width: 100%; padding: 5px 8px; border: 1.5px solid #d8c8aa;
        border-radius: 7px; background: #fff; color: #1e293b; font-size: 13px;
      }
      select:focus, input:focus, textarea:focus {
        outline: none; border-color: #1f6640; box-shadow: 0 0 0 2px rgba(31, 102, 64, .18);
      }
      textarea { min-height: 70px; resize: vertical; line-height: 1.48; }

      .param-group {
        display: grid; gap: 6px;
        padding-top: 6px; border-top: 1px dashed #d8c8aa;
      }
      .param-hint {
        font-size: 11px; color: #64748b; font-weight: 700; line-height: 1.35;
      }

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
        white-space: pre-wrap; display: none; gap: 6px;
      }
      .status.show { display: grid; }
      .status.err { background: #fdeceb; border-color: #b3261e; color: #7f1d1d; }
      .status-dbg-btn {
        justify-self: end; border: 1px solid #b3261e; background: #fffdf7; color: #7f1d1d;
        border-radius: 6px; padding: 2px 7px; font-size: 11px; font-weight: 800;
      }
      .status-dbg-btn:hover { background: #fee2e2; }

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

      /* 主分頁切換（單筆專案管制申請｜批次作業中心） */
      .mode-tabs {
        display: grid; grid-template-columns: 1fr 1fr; gap: 5px;
        margin-bottom: 8px; padding: 3px;
        background: #efe6d2; border: 1px solid #d8c8aa; border-radius: 10px;
      }
      .mode-tab {
        border: 1px solid transparent; background: transparent; color: #475569;
        border-radius: 7px; padding: 5px 6px; font-weight: 800; font-size: .95em;
      }
      .mode-tab.active {
        background: #1f6640; color: #fff; border-color: #1e293b;
      }
      .tab-sec { display: none; }
      .tab-sec.active { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
      .tab-sec > .card-box { flex: 1 1 auto; min-height: 84px; }
      .tab-sec > :not(.card-box) { flex: none; }
      @media (max-height: 540px) {
        .tab-sec.active, .tab-sec > .card-box { flex: none; }
      }

      /* 批次作業中心專屬樣式 */
      .batch-grid {
        display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px;
      }
      .batch-type-btn {
        border: 1px solid #d8c8aa; background: #fff; color: #334155;
        border-radius: 7px; padding: 5px 4px; font-weight: 700; font-size: .88em;
        text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .batch-type-btn:hover { background: #f3ecd9; }
      .batch-type-btn.active {
        background: #1f6640; color: #fff; border-color: #1e293b;
      }
      .batch-banner {
        padding: 6px 8px; border-radius: 7px; font-size: .88em; line-height: 1.4;
        background: #f3ecd9; border: 1px dashed #c8b691; color: #334155;
      }
      .batch-banner.sim { background: #e6f3eb; border-color: #1f6640; color: #14432a; }
      .batch-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .batch-toolbar button {
        width: auto; border: 1px solid #1e293b; background: #fffdf7; color: #1e293b;
        border-radius: 8px; padding: 5px 12px; min-height: 30px;
        font-size: .88em; font-weight: 700; white-space: nowrap;
      }
      .batch-toolbar button#btn-batch-load-live {
        background: #eef8f1; border-color: #1f6640; color: #14532d;
      }
      .batch-toolbar button#btn-batch-load-live:hover:not(:disabled) { background: #ddf2e4; }
      .batch-toolbar button:hover:not(:disabled) { background: #f3ecd9; }
      .batch-table-wrap {
        min-height: 112px; max-height: 165px; overflow: auto;
        border: 1px solid #d8c8aa; border-radius: 7px; background: #fff;
      }
      .batch-table { width: 100%; border-collapse: collapse; font-size: .86em; }
      .batch-table th, .batch-table td {
        padding: 4px 5px; border-bottom: 1px solid #efe6d2; text-align: left; vertical-align: middle;
      }
      .batch-table th { background: #f5f0e2; color: #475569; font-weight: 800; position: sticky; top: 0; white-space: nowrap; }
      .batch-table tr.is-active td { background: #fef9c3; }
      .batch-table tr.is-done td { background: #eef8f1; }
      .batch-table tr.is-fail td { background: #fdeceb; }
      .batch-table tr.is-skip td { background: #f1f5f9; color: #64748b; }
      .batch-table tr.is-warn td { background: #fef3c7; color: #92400e; }
      .rv-batch-box {
        display: none; padding: 7px 9px; border-radius: 8px;
        background: #fef9c3; border: 1.5px solid #ca8a04; color: #713f12;
        font-size: .9em; gap: 6px; margin-bottom: 6px;
      }
      .rv-batch-box.show { display: grid; }
      .archive-top-row { display: grid; grid-template-columns: 1fr 78px; gap: 5px; align-items: end; }
      .archive-person-row { display: grid; grid-template-columns: 1fr 1fr auto; gap: 5px; align-items: end; }
      .archive-person-row button {
        border: 1px solid #1e293b; background: #fffdf7; color: #1e293b;
        border-radius: 7px; padding: 5px 8px; font-size: .86em; font-weight: 700; white-space: nowrap;
      }
      .archive-person-row button { background: #eef8f1; border-color: #1f6640; color: #14532d; padding: 5px 7px; }
      .archive-person-row button:hover:not(:disabled) { background: #ddf2e4; }
      .batch-docno { font-family: ui-monospace, monospace; font-size: .92em; white-space: nowrap; }
      .batch-subj { max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .batch-state { white-space: nowrap; }
      .batch-stats {
        display: flex; justify-content: space-between; gap: 6px; flex-wrap: wrap;
        font-size: .86em; font-weight: 700; color: #334155;
      }
      .batch-prog {
        height: 8px; border-radius: 999px; background: #e8dec8; overflow: hidden;
        border: 1px solid #d8c8aa;
      }
      .batch-prog-bar {
        height: 100%; width: 0%; background: #1f6640; transition: width .2s ease;
      }
      .single-actions {
        display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
        padding-top: 2px;
      }
      .single-actions .btn-pri, .single-actions .btn-sec {
        width: auto; margin-bottom: 0; border-radius: 8px;
        min-height: 33px; white-space: nowrap;
      }
      .single-actions .btn-pri { padding: 6px 15px; font-size: .92em; }
      .single-actions .btn-sec { padding: 6px 12px; font-size: .88em; }
      .batch-actions {
        display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
        padding-top: 2px;
      }
      .batch-actions .btn-pri, .batch-actions .btn-sec {
        width: auto; margin-bottom: 0; border-radius: 8px;
        min-height: 32px; white-space: nowrap;
      }
      .batch-actions .btn-pri { padding: 6px 15px; font-size: .92em; }
      .batch-actions .btn-sec { padding: 6px 12px; font-size: .88em; }
      .batch-actions .btn-danger-ghost {
        margin-left: auto; border-color: #d99b95; color: #991b1b; background: #fffdf7;
      }
      .batch-actions .btn-danger-ghost:hover:not(:disabled) {
        background: #fdeceb; border-color: #b3261e;
      }
      .batch-summary {
        max-height: 110px; overflow: auto; font-size: .84em; line-height: 1.45;
        padding: 6px 8px; border-radius: 7px; background: #faf5e8; border: 1px solid #d8c8aa;
        white-space: pre-wrap; display: none;
      }
      .batch-summary.show { display: block; }
    </style>

    <div class="drag-shield" id="drag-shield"></div>
    <div class="panel${IS_REPORT_VIEWER ? ' report-panel' : ''}" id="panel" role="dialog" aria-label="專案管制申請與批次作業中心">
      <div class="head" id="drag-head" title="按住可拖曳面板位置">
        <div class="head-title">
          <h2 id="panel-title">${IS_REPORT_VIEWER ? '⠿ 申請單列印' : '⠿ 公文小幫手'}</h2>
          <span class="ver-tag">${EXT_VER}</span>
        </div>
        <div class="head-act">
          <button type="button" class="icon-btn" id="btn-opts">⚙ 設定</button>
          <button type="button" class="icon-btn" id="btn-reset-pos" title="重設位置" aria-label="重設面板位置">歸位</button>
          <button type="button" class="icon-btn" id="btn-close" title="收合" aria-label="收合面板">－</button>
        </div>
      </div>

      ${IS_REPORT_VIEWER ? `
        <div class="rv-batch-box" id="rv-batch-box" role="region" aria-label="批次申請單進度">
          <div id="rv-batch-title" style="font-weight:800;">📦 批次作業進行中</div>
          <button type="button" class="btn-pri" id="btn-rv-batch-done" style="margin-bottom:0;padding:5px 8px;font-size:.92em;">✓ 已列印或匯出本筆</button>
        </div>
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
        <nav class="mode-tabs" role="tablist" aria-label="清單頁功能切換">
          <button type="button" class="mode-tab active" role="tab" aria-selected="true" data-mode="single">📋 專案管制申請</button>
          <button type="button" class="mode-tab" role="tab" aria-selected="false" data-mode="batch">📦 批次作業中心</button>
        </nav>

        <div class="tab-sec active" id="sec-single" role="tabpanel">
          <div class="card-box">
            <label class="f">常用申請原因範本
              <select id="ext-reason-sel"></select>
            </label>
            <label class="f">申請原因（同步帶入預定工作事項）
              <textarea id="ext-reason-text" placeholder="請輸入申請原因"></textarea>
            </label>
            <div class="param-group">
              <div class="row2">
                <label class="f">列管項目
                  <input type="text" id="ext-monitor" placeholder="非刑事類一般專案管制(30日曆天)">
                </label>
                <label class="f">限辦天數
                  <input type="number" id="ext-days" min="0" max="180" value="0" placeholder="0 依系統">
                </label>
              </div>
              <label class="f">申請事由勾選
                <select id="ext-reason-code">
                  ${REASON_OPTIONS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}
                </select>
              </label>
              <div class="param-hint" id="plan-summary"></div>
            </div>
          </div>
          <div class="single-actions">
            <button type="button" class="btn-pri" id="btn-fill-ext" title="自動填入並驗證表單，停在「申請」鈕前由承辦人親自送出">⚡ 填入申請表</button>
            <button type="button" class="btn-sec" id="btn-copy-ext">📋 複製原因</button>
          </div>
        </div>

        <div class="tab-sec" id="sec-batch" role="tabpanel">
          <div class="card-box">
            <div class="batch-grid" id="batch-type-grid" role="radiogroup" aria-label="選擇批次作業類型">
              <button type="button" class="batch-type-btn active" data-btype="sign">批次簽</button>
              <button type="button" class="batch-type-btn" data-btype="letter">批次函</button>
              <button type="button" class="batch-type-btn" data-btype="sign_letter">簽＋函</button>
              <button type="button" class="batch-type-btn" data-btype="project_control">專案管制申請</button>
              <button type="button" class="batch-type-btn" data-btype="archive">歸檔</button>
              <button type="button" class="batch-type-btn" data-btype="print">批次列印</button>
            </div>

            <div id="batch-opt-sign">
              <label class="f">套用「簽」範本
                <select id="batch-sign-tpl"></select>
              </label>
            </div>
            <div id="batch-opt-letter" hidden>
              <label class="f">套用「函」範本
                <select id="batch-letter-tpl"></select>
              </label>
            </div>
            <div id="batch-opt-print" hidden>
              <label class="f">批次列印目標格式
                <select id="batch-print-target">
                  <option value="簽">簽</option>
                  <option value="函稿">函稿（供核批）</option>
                  <option value="函">函（特殊列印・選受文者）</option>
                  <option value="申請單">專案管制申請單（列印／PDF）</option>
                </select>
              </label>
            </div>
            <div id="batch-opt-archive" hidden style="display:grid;gap:6px;">
              <div class="archive-top-row">
                <label class="f">決行類別
                  <select id="batch-archive-type">
                    <option value="">請選擇…</option>
                    <option value="6">單位檔案室(存查)</option>
                    <option value="3">單發（發）</option>
                  </select>
                </label>
                <label class="f">數量（頁）
                  <input type="number" id="batch-archive-qty" min="1" max="9999" step="1" placeholder="1">
                </label>
              </div>
                  <label class="f" id="archive-opinion" hidden>存查批示
                    <select id="batch-archive-note"><option>如擬</option><option>可</option></select>
                  </label>
              <div class="archive-person-row">
                <label class="f">決行單位
                  <input type="text" id="batch-archive-unit" placeholder="例：偵查隊">
                </label>
                <label class="f">決行人員
                  <input type="text" id="batch-archive-user" placeholder="例：王○○">
                </label>
                <button type="button" id="btn-archive-grab" title="從目前已開啟的歸檔視窗抓出決行單位、決行人員與數量並記住，後續整批自動套用">帶入並記住</button>
              </div>
            </div>
            <div id="batch-opt-note" class="batch-banner" hidden></div>

            <div class="batch-toolbar">
              <button type="button" id="btn-batch-load-live" title="讀取目前清單；若已在公文系統打勾會一併帶入，未打勾則維持不勾選">🔄 讀取清單</button>
              <button type="button" id="btn-batch-clear">清除勾選</button>
            </div>

            <div class="batch-table-wrap">
              <table class="batch-table" aria-label="批次待處理公文清單">
                <thead>
                  <tr>
                    <th style="width:24px;">選</th>
                    <th>文號</th>
                    <th>主旨</th>
                    <th>狀態</th>
                  </tr>
                </thead>
                <tbody id="batch-tbody">
                  <tr><td colspan="4" style="text-align:center;color:#64748b;padding:10px;">請先點「🔄 讀取清單」並勾選案件</td></tr>
                </tbody>
              </table>
            </div>

            <div class="batch-stats">
              <span id="batch-counts">已選 0 筆｜完成 0</span>
              <span id="batch-pct">0%</span>
            </div>
            <div class="batch-prog" aria-label="批次執行進度">
              <div class="batch-prog-bar" id="batch-prog-bar"></div>
            </div>
          </div>

          <div class="batch-actions">
            <button type="button" class="btn-pri" id="btn-batch-start">▶ 開始批次</button>
            <button type="button" class="btn-pri" id="btn-batch-next" hidden>✓ 完成並下一筆</button>
            <button type="button" class="btn-sec" id="btn-batch-skip" hidden title="略過目前這筆並自動接續下一筆">⏭ 略過本筆</button>
            <button type="button" class="btn-sec" id="btn-batch-pause" disabled>⏸ 暫停</button>
            <button type="button" class="btn-sec btn-danger-ghost" id="btn-batch-stop" disabled>⏹ 結束批次</button>
          </div>
          <div class="batch-summary" id="batch-summary" aria-live="polite"></div>
        </div>
      `}

      <div class="status" id="status" role="status" aria-live="polite">
        <div id="status-text"></div>
        <button type="button" class="status-dbg-btn" id="btn-status-debug" hidden title="複製去識別化步驟除錯 LOG（不含公文文號、主旨與個資）">🪲 複製LOG</button>
      </div>

      <div class="foot">
        <span class="foot-guard">🔒 純本機・不自動送出・遇 PIN 強制停止</span>
        <button type="button" class="icon-btn" id="btn-copy-debug" title="複製去識別化步驟與畫面狀態">🪲 複製LOG</button>
      </div>
    </div>

    <div class="wrap" id="wrap">
      <button type="button" class="fab" id="fab" aria-expanded="false">
        <span>${IS_REPORT_VIEWER ? '🖨 申請單列印' : '📋 公文小幫手'}</span>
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
  const statusTextEl = $('#status-text');
  const btnStatusDebug = $('#btn-status-debug');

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
  let lastSpeedDebug = { action: '', error: '', issues: [], runLog: [], snapshot: null };

  function setStatus(msg, isErr = false, hasIssues = false) {
    statusTextEl.textContent = msg;
    const flagged = Boolean(isErr || hasIssues);
    statusBox.classList.toggle('err', flagged);
    statusBox.classList.add('show');
    if (btnStatusDebug) {
      const hasLog = Boolean((lastSpeedDebug.runLog && lastSpeedDebug.runLog.length) || lastSpeedDebug.error || (lastSpeedDebug.issues && lastSpeedDebug.issues.length));
      btnStatusDebug.hidden = !(flagged && hasLog);
    }
    statusBox.scrollTop = 0;
    if (panel.classList.contains('open')) statusBox.scrollIntoView({ block: 'nearest' });
  }

  const copySpeedDebugLog = () => globalThis.GW_PANEL_LOG.copyLog(EXT_VER, 'speed30', lastSpeedDebug,
    () => callMain('GW_SPEED30_INSPECT_LOG'), setStatus);
  $('#btn-copy-debug').addEventListener('click', copySpeedDebugLog);

  function isAuxiliaryRequest(type) {
    return ['GW_SPEED30_INSPECT_LOG', 'GW_SPEED30_READ_GRID', 'GW_SPEED30_READ_ARCHIVE_MODAL',
      'GW_SPEED30_TOGGLE_HELPER_COL', 'GW_SPEED30_STOP_ARCHIVE_WATCH', 'GW_SPEED30_VERIFY_ARCHIVE'].includes(type);
  }
  if (btnStatusDebug) btnStatusDebug.addEventListener('click', copySpeedDebugLog);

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
    if (!isAuxiliaryRequest(rec.type) || ev.data.pinGuard) {
      lastSpeedDebug = {
        action: rec.type || '',
        error: ev.data.ok ? '' : String(ev.data.error || ''),
        issues: Array.isArray(ev.data.issues) ? ev.data.issues : [],
        runLog: Array.isArray(ev.data.runLog) ? ev.data.runLog : [{ step: 'result', ok: Boolean(ev.data.ok) }],
        snapshot: ev.data.snapshot || null,
      };
    }
    rec.resolve(ev.data);
  });

  function callMain(type, payload = {}) {
    return new Promise((resolve) => {
      const reqId = `ext-${Date.now()}-${++seq}`;
      const timer = setTimeout(() => {
        pending.delete(reqId);
        if (!isAuxiliaryRequest(type)) {
          lastSpeedDebug = { action: type, error: '回應逾時', issues: [], runLog: [] };
          try {
            window.postMessage({ type: 'GW_SPEED30_EXT_ABORT', reqId }, targetOrigin);
          } catch (e) {
            resolve({ ok: false, error: '回應逾時且無法通知頁面中止，請先確認畫面狀態。' });
            return;
          }
        }
        resolve({ ok: false, error: '頁面引擎回應逾時，請先確認畫面狀態。' });
      }, 12000);
      pending.set(reqId, { resolve, timer, type });
      window.postMessage({ type, reqId, payload }, targetOrigin);
    });
  }

  const fabBadge = $('.fab-badge');
  function setPanelOpen(open, { persist = true } = {}) {
    panel.classList.toggle('open', open);
    if (persist) {
      try { localStorage.setItem(OPEN_KEY, String(open)); } catch (_) {}
    }
    fab.setAttribute('aria-expanded', String(open));
    if (open) applySavedPos();
  }

  fab.addEventListener('click', () => {
    if (fabJustDragged) return;
    setPanelOpen(!panel.classList.contains('open'), { persist: true });
  });
  $('#btn-close').addEventListener('click', () => {
    setPanelOpen(false, { persist: true });
    fab.focus();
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
        if (res.pinGuard && batchApiRv) {
          const rvQueue = batchApiRv.createQueueStore();
          if (batchApiRv.isSessionActive(await rvQueue.load())) await batchApiRv.createRunner({ store: rvQueue }).stop(res.error);
        }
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

    // v2.5.0：若由「專案管制申請」送出後自動跳轉至報表頁，顯示持久化批次進度並主動協助標示 PDF／列印
    const batchApiRv = globalThis.GW_BATCH;
    const rvBatchBox = $('#rv-batch-box');
    const rvBatchTitle = $('#rv-batch-title');
    const btnRvBatchDone = $('#btn-rv-batch-done');
    if (batchApiRv && rvBatchBox) {
      const rvStore = batchApiRv.createQueueStore();
      let autoAssisted = false;
        let reportKey = '';
        let confirming = false;
        function matchesReport(docNumber) {
          const candidates = new Set();
          const field = document.getElementById('DocNumber');
          if (field) candidates.add(String(field.value || field.textContent || '').trim());
          for (const m of document.body.innerText.matchAll(/(?:公文文號|文號)\s*[：:]?\s*(\d{9,11})(?!\d)/g)) candidates.add(m[1]);
          return candidates.size === 1 && candidates.has(docNumber);
        }
      const syncRvBatch = async () => {
        const sess = await rvStore.load();
          const key = batchApiRv.waitingKey(sess);
          const relevant = key && (!reportKey || key === reportKey)
            && (sess.type === 'project_control' || (sess.type === 'print' && sess.options.printTarget === '申請單'));
          rvBatchBox.classList.toggle('show', Boolean(relevant));
          btnRvBatchDone.disabled = !relevant || confirming;
          if (relevant) reportKey = key;
        if (!relevant) return;
        const stats = batchApiRv.getStats(sess);
        const cur = sess.currentIndex >= 0 ? sess.items[sess.currentIndex] : null;
        rvBatchTitle.textContent = `📦 申請單報表（${stats.processed + (cur ? 1 : 0)}/${stats.total}${cur ? `｜${cur.docNumber}` : ''}）`;
        if (!autoAssisted) {
          autoAssisted = true;
          if (!panel.classList.contains('open')) fab.click();
            setTimeout(() => {
              if (rvBatchBox.classList.contains('show') && matchesReport(cur.docNumber)) runReport(IS_EDGE ? 'print' : 'pdf');
            }, 600);
        }
      };
      btnRvBatchDone.addEventListener('click', async () => {
          if (!reportKey || confirming || btnRvBatchDone.disabled) return;
          confirming = true;
          btnRvBatchDone.disabled = true;
          try {
            const r = batchApiRv.createRunner({ store: rvStore });
            const current = await rvStore.load();
            if (reportKey !== batchApiRv.waitingKey(current)) throw new Error('這份報表已非目前案件。');
            const guard = await callMain('GW_SPEED30_INSPECT_LOG');
            if (guard.pinGuard || guard.snapshot?.hasPin) {
              await r.stop('憑證防護已停止批次。');
              throw new Error('憑證防護已停止批次。');
            }
            if (!guard.ok || !matchesReport(current.items[current.currentIndex].docNumber)) {
              throw new Error('無法核對報表文號，已停止換筆。請開啟目前案件的報表。');
            }
            const next = await r.confirmCurrentAndNext({ expected: reportKey, pauseBeforeNext: true, message: '已於報表頁確認列印或匯出' });
          setStatus(next && next.lastMessage ? `✓ ${next.lastMessage}` : '✓ 已標記完成，請返回清單頁接續下一筆。', false);
        } catch (err) {
          setStatus(`✗ ${formatExtError(err)}`, true);
          } finally {
            confirming = false;
            await syncRvBatch();
          }
      });
      store.ready.then(syncRvBatch);
      globalThis.addEventListener('gw-batch-changed', syncRvBatch);
    }
  } else {
    const monitorInp = $('#ext-monitor');
    const daysInp = $('#ext-days');
    const reasonCodeSel = $('#ext-reason-code');
    const reasonSel = $('#ext-reason-sel');
    const reasonTxt = $('#ext-reason-text');
    const fillBtn = $('#btn-fill-ext');
    let userEditedReason = false;
    let userEditedParams = false;
    let lastReasonIdx = '0';
    const daysError = '請輸入 0～180 的整數天數，0 代表依系統帶算。';

    daysInp.addEventListener('input', () => {
      if (daysInp.validity.valid && statusTextEl.textContent === daysError) statusBox.classList.remove('show');
    });
    reasonTxt.addEventListener('input', () => { userEditedReason = true; });
    function showPlanSummary() {
      const days = Number(daysInp.value);
      const daysText = daysInp.validity.valid ? (days ? days + ' 天' : '天數依系統') : '請核對天數';
      $('#plan-summary').textContent = daysText + ' · 預定工作事項同申請原因';
    }
    [monitorInp, daysInp, reasonCodeSel].forEach((el) => {
      el.addEventListener('input', () => { userEditedParams = true; showPlanSummary(); });
      el.addEventListener('change', () => { userEditedParams = true; showPlanSummary(); });
    });

    const renderConfig = (force = false) => {
      const ext = (store.getConfig().extensionPrefs) || {};
      if (force || !userEditedParams) {
        monitorInp.value = ext.monitorItemKeyword || '';
        daysInp.value = String(ext.defaultDays != null ? ext.defaultDays : 0);
        reasonCodeSel.value = ext.reasonCode || 'ReasonsZ';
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
        const fold = daysInp.closest('details');
        if (fold) fold.open = true;
        daysInp.focus();
        setStatus(daysError, true);
        return;
      }
      actionBusy = true;
      fillBtn.disabled = true;
      const cfgExt = (store.getConfig().extensionPrefs) || {};
      const reasonVal = reasonTxt.value.trim();
      if (!reasonVal) {
        setStatus('請輸入申請原因。', true);
        reasonTxt.focus();
        actionBusy = false;
        fillBtn.disabled = false;
        return;
      }
      const payload = {
        applyType: cfgExt.applyType || 'Paper',
        monitorItemKeyword: monitorInp.value.trim(),
        days: rawDays,
        reasonCode: reasonCodeSel.value,
        reason: reasonVal,
      };
      setStatus('⏳ 正在填入專案管制申請表單與預定工作事項…', false);
      try {
        const res = await callMain('GW_SPEED30_EXT_FILL', payload);
        const extIssues = Array.isArray(res && res.issues) ? res.issues : [];
        if (res.warning) {
          setStatus(`⚠ ${res.warning}`, true, true);
        } else if (res.ok) {
          const issueNote = extIssues.length
            ? `\n🔎 自動檢查發現異常：${extIssues.map((x) => `${x.field}（${x.reason}）`).join('；')}`
            : '';
          setStatus(`✓ 已填入：${(res.filled || []).join('、')}${issueNote}\n🔒 已紅框標示「申請」按鈕，請核對後親自點擊送出。`, false, extIssues.length > 0);
          if (extIssues.length === 0) setPanelOpen(false, { persist: false });
        } else {
          setStatus(`⚠ ${res.error}`, true, true);
        }
      } finally {
        actionBusy = false;
        fillBtn.disabled = false;
      }
    });

    store.ready.then(() => renderConfig(true));
    globalThis.addEventListener('gw-config-changed', () => renderConfig(false));

    // ---------- 雙主分頁切換（單筆專案管制申請｜批次作業中心，記住上次停留分頁） ----------
    const MODE_TAB_KEY = 'gw_speed30_mode_tab_v1';
    const modeTabs = [...shadow.querySelectorAll('.mode-tab')];
    const secSingle = $('#sec-single');
    const secBatch = $('#sec-batch');
    function switchModeTab(mode, persist = true) {
      const isBatch = mode === 'batch';
      modeTabs.forEach((btn) => {
        const on = btn.dataset.mode === (isBatch ? 'batch' : 'single');
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', String(on));
      });
      if (secSingle) secSingle.classList.toggle('active', !isBatch);
      if (secBatch) secBatch.classList.toggle('active', isBatch);
      if (persist) {
        try { localStorage.setItem(MODE_TAB_KEY, isBatch ? 'batch' : 'single'); } catch (_) {}
      }
    }
    modeTabs.forEach((btn) => {
      btn.addEventListener('click', () => switchModeTab(btn.dataset.mode, true));
    });
    try {
      const savedMode = localStorage.getItem(MODE_TAB_KEY);
      if (savedMode === 'batch' || savedMode === 'single') switchModeTab(savedMode, false);
    } catch (_) {}

    // ---------- 批次作業中心（共用排隊引擎 GW_BATCH） ----------
    const batchApi = globalThis.GW_BATCH;
    if (batchApi) {
      const queueStore = batchApi.createQueueStore();
      const bTypeBtns = [...shadow.querySelectorAll('[data-btype]')];
      const bOptSign = $('#batch-opt-sign');
      const bOptLetter = $('#batch-opt-letter');
      const bOptPrint = $('#batch-opt-print');
      const bOptArchive = $('#batch-opt-archive');
      const bOptNote = $('#batch-opt-note');
      const bSignSel = $('#batch-sign-tpl');
      const bLetterSel = $('#batch-letter-tpl');
      const bPrintTargetSel = $('#batch-print-target');
      const bArchiveTypeSel = $('#batch-archive-type');
      const bArchiveNoteInp = $('#batch-archive-note');
      const bArchiveUnitInp = $('#batch-archive-unit');
      const bArchiveUserInp = $('#batch-archive-user');
      const bArchiveQtyInp = $('#batch-archive-qty');
      const btnArchiveGrab = $('#btn-archive-grab');
      const bTbody = $('#batch-tbody');
      const bCounts = $('#batch-counts');
      const bPct = $('#batch-pct');
      const bProgBar = $('#batch-prog-bar');
      const bSummary = $('#batch-summary');
      const btnLoadLive = $('#btn-batch-load-live');
      const btnClear = $('#btn-batch-clear');
      const btnStart = $('#btn-batch-start');
      const btnNext = $('#btn-batch-next');
      const btnSkip = $('#btn-batch-skip');
      const btnPause = $('#btn-batch-pause');
      const btnStop = $('#btn-batch-stop');

      let activeBatchType = 'sign';
      let listItems = [];
      let activeSession = null;
      let archiveAutoAdvancing = false;
      let userEditedArchiveExtra = false;
      const beforeArchiveSnapshots = new Map();
      let manualArchive = false;

      function persistArchiveDefaults(patch = {}) {
        store.patchConfig((latest) => ({
          ...latest,
          batchPrefs: {
            ...(latest.batchPrefs || {}),
            ...patch,
          },
        })).catch(() => {});
      }

      function buildCurrentExtPayload() {
        const cfgExt = (store.getConfig().extensionPrefs) || {};
        const rawDays = Number(daysInp.value);
        const reasonVal = reasonTxt.value.trim();
        return {
          applyType: cfgExt.applyType || 'Paper',
          monitorItemKeyword: monitorInp.value.trim() || cfgExt.monitorItemKeyword || '',
          days: Number.isInteger(rawDays) && rawDays >= 0 && rawDays <= 180 ? rawDays : (cfgExt.defaultDays || 0),
          reasonCode: reasonCodeSel.value || cfgExt.reasonCode || 'ReasonsZ',
          reason: reasonVal,
        };
      }

      function syncArchiveNoteFromType(force = false) {
        const t = bArchiveTypeSel.value;
        const bp = (store.getConfig().batchPrefs) || {};
        $('#archive-opinion').hidden = t !== '6';
        if (t === '6' && (force || !bArchiveNoteInp.value)) {
          bArchiveNoteInp.value = batchApi.resolveArchiveNote(t, '', bp);
        }
      }

      bArchiveTypeSel.addEventListener('change', () => syncArchiveNoteFromType(true));

      [bArchiveUnitInp, bArchiveUserInp, bArchiveQtyInp].forEach((el) => {
        el.addEventListener('input', () => { userEditedArchiveExtra = true; });
        el.addEventListener('change', () => {
          userEditedArchiveExtra = true;
          persistArchiveDefaults({
            archiveDecisionUnit: bArchiveUnitInp.value.trim(),
            archiveDecisionUser: bArchiveUserInp.value.trim(),
            archiveQuantity: bArchiveQtyInp.value.trim(),
          });
        });
      });

      btnArchiveGrab.addEventListener('click', async () => {
        try {
          const res = await callMain('GW_SPEED30_READ_ARCHIVE_MODAL', {});
          if (!res || !res.ok) {
            setStatus(`⚠ ${(res && res.error) || '無法讀取目前歸檔視窗'}`, true);
            return;
          }
          const picked = [];
          if (res.decisionType && !bArchiveTypeSel.value) {
            bArchiveTypeSel.value = res.decisionType;
            syncArchiveNoteFromType(false);
            picked.push(res.decisionType === '3' ? '單發' : '單位檔案室(存查)');
          }
          if (res.decisionType === '6' && ['如擬', '可'].includes(res.opinionText)) bArchiveNoteInp.value = res.opinionText;
          if (res.decisionUnit) {
            bArchiveUnitInp.value = res.decisionUnit;
            picked.push(`單位「${res.decisionUnit}」`);
          }
          if (res.decisionUser) {
            bArchiveUserInp.value = res.decisionUser;
            picked.push(`人員「${res.decisionUser}」`);
          }
          if (res.quantity) {
            bArchiveQtyInp.value = res.quantity;
            picked.push(`數量 ${res.quantity} 頁`);
          }
          if (!picked.length) {
            setStatus('⚠ 目前歸檔視窗的決行單位、決行人員與數量尚未選填，請先在視窗內挑好一次再點抓取。', true);
            return;
          }
          userEditedArchiveExtra = true;
          persistArchiveDefaults({
            archiveDecisionUnit: bArchiveUnitInp.value.trim(),
            archiveDecisionUser: bArchiveUserInp.value.trim(),
            archiveQuantity: bArchiveQtyInp.value.trim(),
          });
          // 若批次歸檔正在進行中，同步寫入佇列選項讓下一筆立即沿用
          if (activeSession && activeSession.type === 'archive' && batchApi.isSessionActive(activeSession)) {
            const latestSess = await queueStore.load();
            if (latestSess && latestSess.id === activeSession.id) {
              latestSess.options = {
                ...(latestSess.options || {}),
                archiveDecisionUnit: bArchiveUnitInp.value.trim(),
                archiveDecisionUser: bArchiveUserInp.value.trim(),
                archiveQuantity: bArchiveQtyInp.value.trim(),
              };
              activeSession = await queueStore.save(latestSess);
            }
          }
          setStatus(`✓ 已記住：${picked.join('、')}，後續歸檔將自動套用。`, false);
        } catch (err) {
          setStatus(`⚠ ${formatExtError(err)}`, true);
        }
      });

      function createLiveSpeed30Adapter() {
        return {
          isLiveReady: true,
          async checkPinGuard() {
            try {
              const title = String(document.title || '');
              if (/HiPKI|憑證|PIN/i.test(title)) return '偵測到自然人憑證或 PIN 碼視窗，已強制停止。';
              const pwds = [...document.querySelectorAll('input[type="password"]')];
              if (pwds.some((el) => el.offsetParent !== null)) return '偵測到密碼或憑證 PIN 欄位，已強制停止。';
            } catch (e) { /* ignore */ }
            return '';
          },
          async verifyDocNumber(item) {
            const res = await callMain('GW_SPEED30_READ_GRID', {});
            if (!res || !res.ok) {
              if (res && res.pinGuard) return { ok: false, pinGuard: true, error: res.error };
              return { ok: false, error: (res && res.error) || '無法讀取目前 SPEED30 清單' };
            }
            const hit = (res.rows || []).find((r) => r.docNumber === item.docNumber);
            if (!hit) {
              return { ok: false, error: `目前清單頁面找不到文號 ${item.docNumber}，請確認所在分頁後按「繼續」。` };
            }
            return { ok: true, actualDocNumber: hit.docNumber };
          },
          async processItem(item, session) {
            if (session.type === 'project_control') {
              const extPayload = buildCurrentExtPayload();
              if (!extPayload.reason) return { outcome: 'failed', message: '請先輸入申請原因。' };
              const res = await callMain('GW_SPEED30_OPEN_PROJECT_CONTROL', {
                docNumber: item.docNumber,
                extPayload,
              });
              if (!res?.ok || res.pinGuard || res.warning || res.issues?.length || !res.filled?.length) {
                return { outcome: 'failed', pinGuard: Boolean(res?.pinGuard),
                  message: res?.error || res?.warning || res?.issues?.[0]?.reason || '申請表未填妥，請核對工作事項。' };
              }
              setPanelOpen(false, { persist: false });
              return {
                outcome: 'waiting_user',
                message: '請核對後親自申請，列印或匯出後在報表頁確認。',
              };
            }

            if (session.type === 'archive') {
              const decType = (session.options && session.options.archiveDecisionType) || bArchiveTypeSel.value;
              const opText = batchApi.resolveArchiveNote(decType, session.options?.archiveOpinionText);
              const decUnit = (session.options && session.options.archiveDecisionUnit) || bArchiveUnitInp.value.trim();
              const decUser = (session.options && session.options.archiveDecisionUser) || bArchiveUserInp.value.trim();
              const qtyVal = (session.options && session.options.archiveQuantity !== undefined && session.options.archiveQuantity !== '')
                ? session.options.archiveQuantity
                : bArchiveQtyInp.value.trim();
              const autoAdvance = !(session.prefs && session.prefs.executionMode === 'step');
              const res = await callMain('GW_SPEED30_OPEN_ARCHIVE', {
                docNumber: item.docNumber,
                archiveOpts: {
                  decisionType: decType,
                  opinionText: opText,
                  decisionUnit: decUnit,
                  decisionUser: decUser,
                  quantity: qtyVal,
                  batch: true,
                  watchConfirm: autoAdvance,
                },
              });
              if (!res || !res.ok) {
                return { outcome: 'failed', pinGuard: Boolean(res && res.pinGuard), message: (res && res.error) || '開啟或填入歸檔視窗失敗' };
              }
              manualArchive = !autoAdvance;
              if (res.beforeSnapshot) beforeArchiveSnapshots.set(session.id + ':' + item.docNumber, res.beforeSnapshot);
              const arcIssues = Array.isArray(res.issues) ? res.issues : [];
              const issueNote = arcIssues.length
                ? `\n🔎 尚有未就緒項目：${arcIssues.map((x) => `${x.field}（${x.reason}）`).join('；')}`
                : '';
              if (arcIssues.length === 0) setPanelOpen(false, { persist: false });
              else setPanelOpen(true, { persist: false });
              const nextHint = autoAdvance
                ? '請核對後親自按紅框「確定」，送出成功會自動驗證並開啟下一筆。'
                : '請核對後親自按紅框「確定」，送出完成後再按「完成並下一筆」。';
              return {
                outcome: 'waiting_user',
                message: `文號 ${item.docNumber} ${res.summary || '已開啟歸檔視窗'}。${nextHint}${issueNote}`,
              };
            }

            if (session.type === 'print' && session.options && session.options.printTarget === '申請單') {
              return {
                outcome: 'waiting_user',
                message: '請開啟本案申請單，列印或匯出後在報表頁確認。',
              };
            }

            // v2.4.0 批次簽／函／簽＋函 & v2.5.0 批次列印（簽／函稿／函）：具 User Activation 單筆開文至 /EIC 接力
            const openRes = await callMain('GW_SPEED30_OPEN_DOC', { docNumber: item.docNumber });
            if (!openRes || !openRes.ok) {
              return { outcome: 'failed', pinGuard: Boolean(openRes && openRes.pinGuard), message: (openRes && openRes.error) || `無法開啟公文 ${item.docNumber}` };
            }
            const actionHint = session.type === 'print'
              ? `批次列印「${session.options.printTarget}」（不修改文稿）`
              : '自動切換並填入範本（停在公文資料上傳前，不自動列印）';
            return {
              outcome: 'waiting_user',
              message: `已開啟文號 ${item.docNumber} 編輯分頁：進入後將核對文號並執行${actionHint}。完成後請在編輯頁按「✓ 下一筆」或「✓ 完成最後一筆」。`,
            };
          },
        };
      }

      function ensureRunner() {
        return batchApi.createRunner({
          store: queueStore,
          adapter: createLiveSpeed30Adapter(),
          onChange(sess) {
            activeSession = sess;
            renderBatchState();
          },
        });
      }

      const STATE_LABELS = {
        pending: '待處理',
        active: '執行中',
        waiting_user: '待確認',
        completed: '✓ 完成',
        skipped: '已略過',
        failed: '⚠ 異常',
      };

      function syncBatchTemplates() {
        const cfg = store.getConfig();
        const tpls = cfg.templates || [];
        const sList = tpls.filter((t) => t.docKind === '簽');
        const lList = tpls.filter((t) => t.docKind !== '簽');
        const fillSelect = (sel, list, emptyTxt) => {
          const prev = sel.value;
          sel.innerHTML = '';
          if (!list.length) {
            const opt = document.createElement('option');
            opt.value = '';
            opt.textContent = emptyTxt;
            sel.appendChild(opt);
            return;
          }
          list.forEach((t) => {
            const opt = document.createElement('option');
            opt.value = t.id;
            opt.textContent = (t.isDefault ? '★ ' : '') + t.label;
            sel.appendChild(opt);
          });
          if (prev && list.some((t) => t.id === prev)) sel.value = prev;
          else sel.value = (list.find((t) => t.isDefault) || list[0]).id;
        };
        fillSelect(bSignSel, sList, '（尚無簽範本）');
        fillSelect(bLetterSel, lList, '（尚無函範本）');
        const bp = cfg.batchPrefs || {};
        if (bp.defaultPrintTarget && !activeSession) {
          bPrintTargetSel.value = bp.defaultPrintTarget;
        }
        if (!activeSession && !bArchiveTypeSel.value && bp.archiveDecisionType) {
          bArchiveTypeSel.value = bp.archiveDecisionType;
        }
        if (!activeSession && !userEditedArchiveExtra) {
          bArchiveUnitInp.value = bp.archiveDecisionUnit || '';
          bArchiveUserInp.value = bp.archiveDecisionUser || '';
          bArchiveQtyInp.value = bp.archiveQuantity != null ? String(bp.archiveQuantity) : '1';
        }
        syncArchiveNoteFromType(!activeSession && !userEditedArchiveExtra);
        callMain('GW_SPEED30_TOGGLE_HELPER_COL', { enabled: bp.showGridHelperColumn !== false }).catch(() => {});
      }

      function renderBatchOptions() {
        const spec = batchApi.BATCH_TYPES[activeBatchType] || batchApi.BATCH_TYPES.sign;
        bTypeBtns.forEach((btn) => {
          btn.classList.toggle('active', btn.dataset.btype === activeBatchType);
        });
        bOptSign.hidden = !spec.needsSignTemplate;
        bOptLetter.hidden = !spec.needsLetterTemplate;
        bOptPrint.hidden = !spec.needsPrintTarget;
        const isArchive = activeBatchType === 'archive';
        bOptArchive.hidden = !isArchive;
        bOptArchive.style.display = isArchive ? 'grid' : 'none';
        if (!spec.needsSignTemplate && !spec.needsLetterTemplate && !spec.needsPrintTarget && !isArchive) {
          bOptNote.hidden = false;
          bOptNote.textContent = spec.description;
        } else {
          bOptNote.hidden = true;
        }
      }

      function renderBatchState() {
        const locked = !!(activeSession && batchApi.isSessionActive(activeSession));
        bTypeBtns.forEach((b) => { b.disabled = locked; });
        bSignSel.disabled = locked;
        bLetterSel.disabled = locked;
        bPrintTargetSel.disabled = locked;
        bArchiveTypeSel.disabled = locked;
        bArchiveNoteInp.disabled = locked;
        bArchiveUnitInp.disabled = locked;
        bArchiveUserInp.disabled = locked;
        bArchiveQtyInp.disabled = locked;
        const canGrabWhileWaiting = Boolean(activeSession && activeSession.type === 'archive' && activeSession.status === batchApi.SESSION_STATUS.WAITING_USER);
        btnArchiveGrab.disabled = locked && !canGrabWhileWaiting;
        btnClear.textContent = activeSession ? '↺ 重設' : '清除勾選';
        btnClear.title = activeSession ? '重設本次批次佇列並清除勾選' : '取消目前所有勾選';

        // 決定顯示清單（若有持久化佇列則顯示佇列內案件狀態，否則顯示手動勾選清單）
        const rows = activeSession ? activeSession.items : listItems;
        bTbody.innerHTML = '';
        if (!rows.length) {
          const tr = document.createElement('tr');
          const td = document.createElement('td');
          td.colSpan = 4;
          td.style.cssText = 'text-align:center;color:#64748b;padding:10px;';
          td.textContent = '請先點「🔄 讀取清單」並勾選案件';
          tr.appendChild(td);
          bTbody.appendChild(tr);
        } else {
          rows.forEach((item, idx) => {
            const tr = document.createElement('tr');
            if (activeSession) {
              if (item.state === 'active' || item.state === 'waiting_user') tr.className = 'is-active';
              else if (item.state === 'completed') tr.className = 'is-done';
              else if (item.state === 'failed') tr.className = 'is-fail';
              else if (item.state === 'skipped') tr.className = 'is-skip';
            } else if (activeBatchType === 'archive' && item.opinionAudit && item.opinionAudit.status === 'warning') {
              tr.className = 'is-warn';
            }

            const tdChk = document.createElement('td');
            const chk = document.createElement('input');
            chk.type = 'checkbox';
            chk.checked = activeSession ? true : Boolean(item.selected);
            chk.disabled = Boolean(activeSession);
            chk.setAttribute('aria-label', `勾選文號 ${item.docNumber}`);
            chk.addEventListener('change', () => {
              if (!activeSession && listItems[idx]) {
                listItems[idx].selected = chk.checked;
                renderBatchState();
              }
            });
            tdChk.appendChild(chk);

            const tdNo = document.createElement('td');
            tdNo.className = 'batch-docno';
            tdNo.textContent = item.docNumber;

            const tdSubj = document.createElement('td');
            tdSubj.className = 'batch-subj';
            tdSubj.title = item.subject || '';
            tdSubj.textContent = item.subject || '—';

            const tdSt = document.createElement('td');
            tdSt.className = 'batch-state';
            tdSt.textContent = activeSession ? (STATE_LABELS[item.state] || item.state) : (item.docStatus || '待辦');

            tr.append(tdChk, tdNo, tdSubj, tdSt);
            bTbody.appendChild(tr);
          });
        }

        if (activeSession) {
          const stats = batchApi.getStats(activeSession);
          const extraStats = (stats.skipped > 0 ? `｜略過 ${stats.skipped}` : '')
            + (stats.failed > 0 ? `｜異常 ${stats.failed}` : '');
          bCounts.textContent = `已選 ${stats.total} 筆｜完成 ${stats.completed}${extraStats}`;
          bPct.textContent = `${stats.percent}%`;
          bProgBar.style.width = `${stats.percent}%`;

          const st = activeSession.status;
          const isWaiting = st === batchApi.SESSION_STATUS.WAITING_USER;
          const isPaused = st === batchApi.SESSION_STATUS.PAUSED;
          const isRunning = st === batchApi.SESSION_STATUS.RUNNING;
          const isTerminal = st === batchApi.SESSION_STATUS.COMPLETED || st === batchApi.SESSION_STATUS.STOPPED;
          if (fabBadge) {
            fabBadge.textContent = isTerminal
              ? EXT_VER
              : `${Math.min(stats.completed + (isWaiting || isRunning ? 1 : 0), stats.total)}/${stats.total}`;
          }

          btnStart.hidden = !isTerminal;
          btnStart.disabled = !isTerminal;
          const manual = isWaiting && activeSession.type === 'archive'
            && (manualArchive || activeSession.prefs.executionMode === 'step');
          btnNext.hidden = !manual;
          btnNext.disabled = !manual || archiveAutoAdvancing;
          const canSkip = (isWaiting || isPaused)
            && activeSession.currentIndex >= 0
            && activeSession.currentIndex < activeSession.items.length;
          btnSkip.hidden = !canSkip;
          btnSkip.disabled = !canSkip || archiveAutoAdvancing;
          btnPause.disabled = isTerminal || isRunning;
          btnClear.disabled = isRunning || archiveAutoAdvancing;
          btnPause.textContent = isPaused ? '▶ 繼續' : '⏸ 暫停';
          btnStop.disabled = isTerminal;

          const lines = [];
          if (activeSession.lastMessage) lines.push(activeSession.lastMessage);
          if (isTerminal || stats.failed > 0 || stats.skipped > 0 || stats.waiting > 0) {
            const detailLines = activeSession.items.map((it) => {
              const tag = STATE_LABELS[it.state] || it.state;
              return `${tag}｜${it.docNumber}${it.message ? `：${it.message}` : ''}`;
            });
            lines.push(detailLines.join('\n'));
          }
          bSummary.textContent = lines.join('\n');
          bSummary.classList.toggle('show', lines.length > 0);
        } else {
          if (fabBadge) fabBadge.textContent = EXT_VER;
          const selectedCount = listItems.filter((it) => it.selected).length;
          bCounts.textContent = `已選 ${selectedCount} 筆｜完成 0`;
          bPct.textContent = '0%';
          bProgBar.style.width = '0%';
          btnStart.hidden = false;
          btnStart.disabled = selectedCount === 0;
          btnNext.hidden = true;
          btnSkip.hidden = true;
          btnSkip.disabled = true;
          btnPause.disabled = true;
          btnPause.textContent = '⏸ 暫停';
          btnStop.disabled = true;
          bSummary.textContent = '';
          bSummary.classList.remove('show');
        }
      }

      bTypeBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          if (activeSession && batchApi.isSessionActive(activeSession)) return;
          activeBatchType = btn.dataset.btype;
          renderBatchOptions();
        });
      });

      async function loadLiveRows() {
        if (activeSession && batchApi.isSessionActive(activeSession)) {
          setStatus('請先結束或重設進行中的批次，再重新讀取清單。', true);
          return;
        }
        const origLabel = btnLoadLive.textContent;
        btnLoadLive.disabled = true;
        btnLoadLive.textContent = '⏳ 讀取中…';
        try {
          const res = await callMain('GW_SPEED30_READ_GRID', {});
          if (!res || !res.ok) {
            setStatus(`⚠ ${(res && res.error) || '目前頁面找不到公文清單'}`, true);
            return;
          }
          activeSession = null;
          await queueStore.clear();
          listItems = (res.rows || []).map((row, idx) => {
            const norm = batchApi.normalizeListItem(row, idx);
            // 若使用者已在系統表格手動打勾，直接承接；否則維持全部不勾選
            if (row.checkedInGrid === true) norm.selected = true;
            return norm;
          });
          renderBatchState();
          const pickedCount = listItems.filter((it) => it.selected).length;
          if (!listItems.length) {
            setStatus('⚠ 目前讀取到 0 筆公文：若剛切換頁籤請等畫面表格載入完成，再按一次「讀取清單」。', true);
            return;
          }
          setStatus(
            pickedCount > 0
              ? `✓ 已讀取 ${listItems.length} 筆，並帶入您已勾選的 ${pickedCount} 筆。`
              : `✓ 已讀取 ${listItems.length} 筆，請勾選要執行的案件。`,
            false
          );
        } catch (err) {
          setStatus(`⚠ ${formatExtError(err)}`, true);
        } finally {
          btnLoadLive.disabled = false;
          btnLoadLive.textContent = origLabel;
        }
      }

      btnLoadLive.addEventListener('click', () => loadLiveRows());

      btnClear.addEventListener('click', async () => {
        try {
          if (activeSession) {
            await callMain('GW_SPEED30_STOP_ARCHIVE_WATCH', {});
            beforeArchiveSnapshots.clear();
            await ensureRunner().reset();
            activeSession = null;
            listItems.forEach((it) => { it.selected = false; });
            renderBatchState();
            setStatus('已重設批次並清除勾選。', false);
            return;
          }
          listItems.forEach((it) => { it.selected = false; });
          renderBatchState();
        } catch (err) {
          setStatus(`⚠ ${formatExtError(err)}`, true);
        }
      });

      btnStart.addEventListener('click', async () => {
        try {
          const cfg = store.getConfig();
          if (activeBatchType === 'project_control' && !reasonTxt.value.trim()) {
            switchModeTab('single');
            reasonTxt.focus();
            setStatus('請先填寫申請原因，再開始批次。', true);
            return;
          }
          if (activeBatchType === 'archive' && !['3', '6'].includes(bArchiveTypeSel.value)) {
            setStatus('⚠ 請先選擇歸檔決行類別：「單位檔案室(存查)」或「單發」。', true);
            bArchiveTypeSel.focus();
            return;
          }
          const signTpl = (cfg.templates || []).find((t) => t.id === bSignSel.value);
          const letterTpl = (cfg.templates || []).find((t) => t.id === bLetterSel.value);
          const session = batchApi.createSession({
            type: activeBatchType,
            items: listItems,
            batchPrefs: cfg.batchPrefs,
            options: {
              signTemplateId: signTpl ? signTpl.id : '',
              signTemplateLabel: signTpl ? signTpl.label : '',
              letterTemplateId: letterTpl ? letterTpl.id : '',
              letterTemplateLabel: letterTpl ? letterTpl.label : '',
              printTarget: bPrintTargetSel.value,
              archiveDecisionType: bArchiveTypeSel.value,
              archiveOpinionText: batchApi.resolveArchiveNote(bArchiveTypeSel.value, bArchiveNoteInp.value),
              archiveDecisionUnit: bArchiveUnitInp.value.trim(),
              archiveDecisionUser: bArchiveUserInp.value.trim(),
              archiveQuantity: bArchiveQtyInp.value.trim(),
            },
          });
          if (activeBatchType === 'archive') {
            persistArchiveDefaults({
              archiveDecisionUnit: bArchiveUnitInp.value.trim(),
              archiveDecisionUser: bArchiveUserInp.value.trim(),
              archiveQuantity: bArchiveQtyInp.value.trim(),
            });
          }
          const res = await ensureRunner().start(session);
          activeSession = res;
          renderBatchState();
          const hasBatchIssues = Boolean(lastSpeedDebug.issues && lastSpeedDebug.issues.length);
          setStatus(res.lastMessage || '已開始執行批次佇列。', hasBatchIssues || res.status === batchApi.SESSION_STATUS.STOPPED || batchApi.getStats(res).failed > 0, hasBatchIssues);
        } catch (err) {
          setStatus(`⚠ ${formatExtError(err)}`, true);
        }
      });

      btnNext.addEventListener('click', async () => {
        const expected = batchApi.waitingKey(activeSession);
        if (!expected || activeSession.type !== 'archive' || btnNext.hidden || archiveAutoAdvancing) return;
        archiveAutoAdvancing = true;
        btnNext.disabled = true;
        try {
          const cur = activeSession.items[activeSession.currentIndex];
          const snapshotKey = activeSession.id + ':' + cur.docNumber;
          const ver = await callMain('GW_SPEED30_VERIFY_ARCHIVE', {
            docNumber: cur.docNumber,
            beforeSnapshot: beforeArchiveSnapshots.get(snapshotKey) || null,
          });
          if (expected !== batchApi.waitingKey(await queueStore.load())) throw new Error('目前案件已變更，已停止換筆。');
          if (!ver?.ok || !ver.verified) {
            const msg = (ver && ver.error) || `無法確認文號 ${cur.docNumber} 歸檔狀態，已安全暫停。`;
            if (ver && ver.pinGuard) {
              const stopped = await ensureRunner().stop(msg);
              activeSession = stopped;
              renderBatchState();
            } else {
              const paused = await ensureRunner().pause(msg);
              activeSession = paused;
              renderBatchState();
            }
            setStatus(`⚠ ${msg}`, true);
            return;
          }
          const res = await ensureRunner().confirmCurrentAndNext({ expected });
          beforeArchiveSnapshots.delete(snapshotKey);
          activeSession = res;
          renderBatchState();
          setStatus(res.lastMessage || '已接續下一筆。', res.status === batchApi.SESSION_STATUS.STOPPED);
        } catch (err) {
          setStatus(`⚠ ${formatExtError(err)}`, true);
        } finally {
          archiveAutoAdvancing = false;
          renderBatchState();
        }
      });

      // 接收清單「主旨」下方小幫手單列快捷按鈕動作（📋 專案管制 / 📁 歸檔）
      window.addEventListener('message', async (ev) => {
        if (ev.source !== window || ev.origin !== targetOrigin || !ev.data || ev.data.type !== 'GW_SPEED30_ROW_ACTION') return;
        const { docNumber, action } = ev.data;
        if (!docNumber || actionBusy) return;
        actionBusy = true;
        try {
          if (action === 'project_control') {
            switchModeTab('single');
            setStatus(`⏳ 正在開啟並填入文號 ${docNumber} 的專案管制申請表…`, false);
            const res = await callMain('GW_SPEED30_OPEN_PROJECT_CONTROL', {
              docNumber,
              extPayload: buildCurrentExtPayload(),
            });
            if (res && res.warning) {
              setStatus(`⚠ ${res.warning}`, true);
              setPanelOpen(true, { persist: false });
            } else if (res && res.ok) {
              setStatus(`✓ 文號 ${docNumber} 已填入：${(res.filled || []).join('、')}\n🔒 已紅框停在「申請」前，請核對後親自送出。`, false);
              setPanelOpen(false, { persist: false });
            } else {
              setStatus(`⚠ ${(res && res.error) || '開啟專案管制申請失敗'}`, true);
              setPanelOpen(true, { persist: false });
            }
          } else if (action === 'archive') {
            switchModeTab('batch');
            activeBatchType = 'archive';
            renderBatchOptions();
            const cfgBp = (store.getConfig().batchPrefs) || {};
            const decType = bArchiveTypeSel.value || cfgBp.archiveDecisionType || '';
            if (!['3', '6'].includes(decType)) {
              setPanelOpen(true, { persist: false });
              setStatus(`📌 請先在下方選擇文號 ${docNumber} 的決行類別（「單位檔案室(存查)」或「單發」），再點一次該列「📁 歸檔」。`, true);
              bArchiveTypeSel.focus();
              return;
            }
            const opText = batchApi.resolveArchiveNote(decType, bArchiveNoteInp.value, cfgBp);
            const decUnit = bArchiveUnitInp.value.trim() || cfgBp.archiveDecisionUnit || '';
            const decUser = bArchiveUserInp.value.trim() || cfgBp.archiveDecisionUser || '';
            const qtyVal = bArchiveQtyInp.value.trim() || (cfgBp.archiveQuantity != null ? String(cfgBp.archiveQuantity) : '1');
            setStatus(`⏳ 正在開啟並填入文號 ${docNumber} 的歸檔視窗…`, false);
            const res = await callMain('GW_SPEED30_OPEN_ARCHIVE', {
              docNumber,
              archiveOpts: {
                decisionType: decType,
                opinionText: opText,
                decisionUnit: decUnit,
                decisionUser: decUser,
                quantity: qtyVal,
                watchConfirm: false,
                strictNewModal: true,
              },
            });
            const rowIssues = Array.isArray(res && res.issues) ? res.issues : [];
            const rowIssueNote = rowIssues.length
              ? `\n🔎 尚有未就緒項目：${rowIssues.map((x) => `${x.field}（${x.reason}）`).join('；')}`
              : '';
            const cleanOk = Boolean(res && res.ok && rowIssues.length === 0);
            setStatus(
              res && res.ok ? `✓ 文號 ${docNumber} ${res.summary}${rowIssueNote}` : `⚠ ${(res && res.error) || '開啟歸檔視窗失敗'}`,
              !(res && res.ok),
              rowIssues.length > 0
            );
            setPanelOpen(!cleanOk, { persist: false });
          }
        } finally {
          actionBusy = false;
        }
      });

      // 實機批次歸檔：承辦人親自點擊紅框「確定」且驗證送出完成後，自動接續開啟並預填下一筆（半自動連貫）
      window.addEventListener('message', async (ev) => {
        if (ev.source !== window || ev.origin !== targetOrigin || !ev.data || ev.data.type !== 'GW_SPEED30_ARCHIVE_CONFIRMED') return;
        if (archiveAutoAdvancing || !activeSession) return;
        if (activeSession.mode !== 'live' || activeSession.type !== 'archive') return;
        if (activeSession.status !== batchApi.SESSION_STATUS.WAITING_USER || activeSession.currentIndex < 0) return;
        const cur = activeSession.items[activeSession.currentIndex];
        if (!cur || cur.docNumber !== String(ev.data.docNumber || '').trim()) return;

        const expected = batchApi.waitingKey(activeSession);
        const snapshotKey = activeSession.id + ':' + cur.docNumber;
        if (!expected || !beforeArchiveSnapshots.has(snapshotKey)) return;
        archiveAutoAdvancing = true;
        try {
          if (expected !== batchApi.waitingKey(await queueStore.load())) return;
          const verified = ev.data.verified ? await callMain('GW_SPEED30_VERIFY_ARCHIVE', {
            docNumber: cur.docNumber, beforeSnapshot: beforeArchiveSnapshots.get(snapshotKey),
          }) : ev.data;
          if (expected !== batchApi.waitingKey(await queueStore.load())) return;
          if (!verified.ok || !verified.verified) {
            manualArchive = true;
            const msg = verified.error || `無法確認文號 ${cur.docNumber} 歸檔狀態，已安全暫停。`;
            activeSession = verified.pinGuard
              ? await ensureRunner().stop(msg)
              : await ensureRunner().pause(msg);
            renderBatchState();
            setStatus(`⚠ ${msg}`, true);
            setPanelOpen(true, { persist: false });
            return;
          }

          // 歸檔驗收確實通過後，才記住承辦人本次在視窗中手選的決行單位／人員／數量供後續批次沿用
          const cap = ev.data.capturedFields;
          if (cap && typeof cap === 'object') {
            const nextUnit = bArchiveUnitInp.value.trim() || cap.decisionUnit || '';
            const nextUser = bArchiveUserInp.value.trim() || cap.decisionUser || '';
            const nextQty = bArchiveQtyInp.value.trim() || cap.quantity || '';
            const changed = nextUnit !== bArchiveUnitInp.value.trim()
              || nextUser !== bArchiveUserInp.value.trim()
              || nextQty !== bArchiveQtyInp.value.trim();
            if (changed) {
              bArchiveUnitInp.value = nextUnit;
              bArchiveUserInp.value = nextUser;
              if (nextQty) bArchiveQtyInp.value = nextQty;
              userEditedArchiveExtra = true;
              persistArchiveDefaults({
                archiveDecisionUnit: nextUnit,
                archiveDecisionUser: nextUser,
                archiveQuantity: nextQty,
              });
              const latestSess = await queueStore.load();
              if (expected === batchApi.waitingKey(latestSess)) {
                latestSess.options = {
                  ...(latestSess.options || {}),
                  archiveDecisionUnit: nextUnit,
                  archiveDecisionUser: nextUser,
                  archiveQuantity: nextQty,
                };
                activeSession = await queueStore.save(latestSess);
              }
            }
          }

          const res = await ensureRunner().confirmCurrentAndNext({
            expected,
            message: ev.data.summary || `文號 ${cur.docNumber} 已確認歸檔完成`,
          });
          beforeArchiveSnapshots.delete(snapshotKey);
          activeSession = res;
          renderBatchState();
          const hasNextIssues = Boolean(lastSpeedDebug.issues && lastSpeedDebug.issues.length);
          setStatus(res.lastMessage || '已自動接續下一筆歸檔。', res.status === batchApi.SESSION_STATUS.STOPPED, hasNextIssues);
          if (hasNextIssues || res.status !== batchApi.SESSION_STATUS.WAITING_USER) {
            setPanelOpen(true, { persist: false });
          }
        } catch (err) {
          setStatus(`⚠ ${formatExtError(err)}`, true);
          setPanelOpen(true, { persist: false });
        } finally {
          archiveAutoAdvancing = false;
          renderBatchState();
        }
      });

      btnSkip.addEventListener('click', async () => {
        if (!activeSession || btnSkip.hidden || archiveAutoAdvancing) return;
        archiveAutoAdvancing = true;
        btnSkip.disabled = true;
        try {
          const cur = activeSession.items[activeSession.currentIndex];
          if (activeSession.type === 'archive') {
            await callMain('GW_SPEED30_STOP_ARCHIVE_WATCH', {});
            if (cur) beforeArchiveSnapshots.delete(activeSession.id + ':' + cur.docNumber);
            manualArchive = false;
          }
          const res = await ensureRunner().skipCurrent('使用者手動略過', { autoAdvance: true });
          activeSession = res;
          renderBatchState();
          const hasBatchIssues = Boolean(lastSpeedDebug.issues && lastSpeedDebug.issues.length);
          const isErr = hasBatchIssues
            || res.status === batchApi.SESSION_STATUS.STOPPED
            || (res.currentIndex >= 0 && res.items[res.currentIndex]?.state === batchApi.ITEM_STATE.FAILED);
          setStatus(res.lastMessage || '已略過本筆。', isErr, hasBatchIssues);
        } catch (err) {
          setStatus(`⚠ ${formatExtError(err)}`, true);
        } finally {
          archiveAutoAdvancing = false;
          renderBatchState();
        }
      });

      btnPause.addEventListener('click', async () => {
        try {
          if (!activeSession) return;
          if (activeSession.type === 'archive') manualArchive = true;
          await callMain('GW_SPEED30_STOP_ARCHIVE_WATCH', {});
          const r = ensureRunner();
          const res = activeSession.status === batchApi.SESSION_STATUS.PAUSED
            ? await r.resume()
            : await r.pause();
          activeSession = res;
          renderBatchState();
          setStatus(res.lastMessage || '已更新佇列狀態。', false);
        } catch (err) {
          setStatus(`⚠ ${formatExtError(err)}`, true);
        }
      });

      btnStop.addEventListener('click', async () => {
        try {
          if (!activeSession) return;
          await callMain('GW_SPEED30_STOP_ARCHIVE_WATCH', {});
          const res = await ensureRunner().stop('使用者手動結束批次作業');
          activeSession = res;
          renderBatchState();
          setStatus(res.lastMessage || '已結束批次作業。', true);
        } catch (err) {
          setStatus(`⚠ ${formatExtError(err)}`, true);
        }
      });

      const reloadPersistedQueue = async () => {
        const saved = await queueStore.load();
        activeSession = saved;
        if (saved && saved.type) {
          activeBatchType = saved.type;
          if (saved.type === 'print' && saved.options && saved.options.printTarget) {
            bPrintTargetSel.value = saved.options.printTarget;
          }
          renderBatchOptions();
        }
        renderBatchState();
      };

      store.ready.then(async () => {
        if (isLoginLikePage()) return;
        syncBatchTemplates();
        renderBatchOptions();
        await reloadPersistedQueue();
      });
      globalThis.addEventListener('gw-config-changed', syncBatchTemplates);
      globalThis.addEventListener('gw-batch-changed', reloadPersistedQueue);
    }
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
