/*
 * SPEED30／DocNet 文書編輯頁（/SPEED30/SUPERDESK/SUPERDESK/EIC）面板（ISOLATED world）
 * - 三純淨分頁：「✍ 簽」、「✉ 函」、「🖨 一鍵列印」，簽與函完全不混雜，開啟時自動依目前文稿切換。
 * - 右下角預設停靠＋跨 iframe 防卡死拖曳（PointerCapture + 全螢幕遮罩）。
 * - 檔號明確拆成「年度 + 分類號 + 案次號 + 保存年限」，內文先清空再貼上，最後絕不自動上傳／送印。
 */
(function () {
  'use strict';
  if (window.__gwDocnetUi) return;
  window.__gwDocnetUi = true;

  const store = globalThis.GW_STORE;
  if (!store) return;

  const POS_KEY = 'gwDocnetPanelPos';
  const FAB_POS_KEY = 'gwDocnetFabPos';
  const ROC_NOW = String(new Date().getFullYear() - 1911);
  const EXT_VER = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest)
    ? `v${chrome.runtime.getManifest().version}`
    : 'v2.1.2';

  const host = document.createElement('div');
  host.id = 'gw-docnet-host';
  const shadow = host.attachShadow({ mode: 'open' });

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

      /* 暖紙手帳觸感系 FAB */
      .fab {
        display: inline-flex; align-items: center; gap: 7px;
        border: 2px solid #1e293b;
        background: #1f6640;
        color: #fff; border-radius: 999px; padding: 7px 13px;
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
      .panel > :not(.sec) { flex: none; }
      .panel .sec.active { display: flex; flex-direction: column; min-height: 90px; }
      .sec > .card-box { overflow-y: auto; overscroll-behavior: contain; min-height: 84px; }
      .sec > button, .sec > .btn-row { flex: none; }
      .adv-box[open] > label { margin: 6px 0; }
      .file-fields { display: grid; gap: 6px; grid-template-columns: 1fr 1.4fr 1fr 1fr; }
      .file-fields input { padding-inline: 4px; }
      #docno-summary, .print-meta { overflow-wrap: anywhere; }
      @container (max-width: 22em) {
        .file-fields, .form-grid .row-4-docno { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .body-head { flex-wrap: wrap; }
      }
      .body-head { display: flex; align-items: center; justify-content: space-between; font-size: .95em; }
      .body-head label { font-weight: 700; }
      .panel .zoom { color: #175132; background: transparent; border: 0; padding: 4px; font-weight: 700; }
      .form-grid.zoomed > :not(.body-head):not(textarea) { display: none; }
      .form-grid.zoomed textarea { height: 48vh; font-size: 1.2em; }
      .panel .status.wait { background: #fff6d6; color: #774409; border-color: #b27412; }
      .tools[open] summary { margin-bottom: 6px; }
      .tools summary { font-size: .92em; }
      @media (max-height: 540px) {
        .panel .sec.active, .panel .sec > .card-box { flex: none; }
      }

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

      /* 三態導航列：簽｜函｜一鍵列印 */
      .tabs {
        display: grid; grid-template-columns: 1fr 1.15fr 1.1fr; gap: 6px;
        margin-bottom: 9px; padding: 4px;
        background: #f3ecd9; border: 1.5px solid #d8c8aa; border-radius: 10px;
      }
      .tab {
        border: 1.5px solid transparent; background: transparent; color: #334155;
        border-radius: 8px; padding: 6px 4px; font-weight: 800; font-size: 12.5px;
        transition: background-color .12s ease, transform .08s ease;
      }
      .tab:hover:not(.active) { background: #fffdf7; border-color: #d8c8aa; }
      .tab.active {
        background: #1f6640; border-color: #1e293b; color: #fff;
        box-shadow: 0 2px 0 #1e293b;
      }
      .tab[data-tab="print"].active {
        background: #1d4ed8; border-color: #1e293b; color: #fff;
      }

      .sec { display: none; }

      .card-box {
        background: #fffdf7; border: 1.5px solid #d8c8aa;
        border-radius: 10px; padding: 9px 10px; margin-bottom: 8px;
      }

      .tpl-bar { display: flex; gap: 6px; align-items: center; margin-bottom: 8px; }
      .tpl-select {
        flex: 1; min-width: 0; padding: 5px 8px;
        border: 1.5px solid #d8c8aa; border-radius: 8px;
        background: #fff; color: #1e293b; font-weight: 700; font-size: 12.5px;
      }
      .form-grid { display: grid; gap: 5px; container-type: inline-size; }
      .row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .row-4-docno { display: grid; grid-template-columns: 1.15fr .9fr 1.15fr .8fr; gap: 5px; }

      label.f { display: grid; gap: 2px; font-size: 11.5px; font-weight: 800; color: #334155; }
      input[type="text"], textarea {
        width: 100%; padding: 5px 8px; border: 1.5px solid #d8c8aa;
        border-radius: 7px; background: #fff; color: #1e293b; font-size: 13px;
      }
      input[type="text"]:focus, textarea:focus, select:focus {
        outline: none; border-color: #1f6640; box-shadow: 0 0 0 2px rgba(31, 102, 64, .18);
      }
      textarea { min-height: 98px; resize: vertical; line-height: 1.48; }
      textarea.compact { min-height: 76px; }

      .adv-box {
        border: 1.5px dashed #d8c8aa; border-radius: 8px; background: #faf5e8;
        padding: 6px 8px;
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

      .btn-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .btn-sm {
        border: 1.5px solid #1e293b; background: #fffdf7; color: #1e293b;
        border-radius: 8px; padding: 5px 6px; font-size: 12px; font-weight: 700;
        box-shadow: 0 2px 0 #1e293b;
      }
      [data-create] { width: 100%; margin-bottom: 6px; }
      .btn-sm:hover { background: #f3ecd9; }
      .btn-sm:active { transform: translateY(1.5px); box-shadow: none; }

      .print-meta {
        font-size: 12px; font-weight: 700; color: #334155;
        background: #f3ecd9; border: 1px solid #d8c8aa; border-radius: 8px;
        padding: 6px 9px; margin: 0 0 9px;
      }
      .grid-print { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
      .btn-print {
        border: 2px solid #1e293b; background: #eff6ff; color: #1e3a8a;
        border-radius: 10px; padding: 13px 6px; font-size: 14px; font-weight: 900;
        box-shadow: 0 3px 0 #1e293b;
        transition: transform .08s ease, box-shadow .08s ease;
      }
      .btn-print:hover:not(:disabled) { background: #dbeafe; }
      .btn-print:active:not(:disabled) { transform: translateY(2px); box-shadow: none; }
      .btn-print:disabled { opacity: .6; cursor: wait; box-shadow: none; }
      .btn-sm.confirming { background: #fee2e2; border-color: #b91c1c; color: #991b1b; }
      .print-toggle {
        margin-top: 9px; padding: 6px 8px; border-radius: 8px;
        background: #faf5e8; border: 1.5px dashed #d8c8aa;
        display: flex; align-items: center; gap: 7px; cursor: pointer;
        font-size: 11.5px; font-weight: 700; color: #334155;
      }
      .print-toggle input { width: 15px; height: 15px; accent-color: #1f6640; cursor: pointer; }

      .status {
        margin-top: 7px; padding: 7px 9px; border-radius: 8px; font-size: 12px; font-weight: 700;
        background: #e6f3eb; border: 1.5px solid #1f6640; color: #14432a;
        white-space: pre-wrap; display: none;
      }
      .status.show { display: block; }
      .status.err { background: #fdeceb; border-color: #b3261e; color: #7f1d1d; }

      .foot {
        margin-top: 7px; padding-top: 6px; border-top: 1.5px dashed #d8c8aa;
        display: flex; justify-content: space-between; align-items: center; gap: 6px;
      }
      .foot-guard { font-size: 11px; font-weight: 700; color: #64748b; }
      .panel .head-act button { font-size: .92em; padding-inline: 6px; }
      .panel button { box-shadow: none; border-width: 1px; font-size: 1em; }
      .panel label.f, .panel summary, .panel .status, .panel .print-meta, .panel .print-toggle { font-size: .96em; }
      .panel input:not([type=checkbox]), .panel textarea, .panel select { min-width: 0; font-size: 1em; }
      .panel label, .panel .card-box, .panel .form-grid { min-width: 0; }
      .panel .btn-pri, .panel .btn-print { font-size: 1.06em; }
      .panel .head, .panel .foot { flex-wrap: wrap; }
      .panel .head-act { margin-left: auto; }
      .panel .head-title { flex-shrink: 0; }
      .panel .card-box { overflow-wrap: anywhere; }
      .panel summary { cursor: pointer; color: #26563b; font-weight: 700; }
      .panel .status { overflow-wrap: anywhere; max-height: 18vh; overflow: auto; }
      .panel :focus-visible { outline: 2px solid #176339; outline-offset: 2px; }
      .panel .foot-guard { color: #475569; font-size: .9em; }
      .batch-bar {
        display: none; margin-bottom: 8px; padding: 7px 9px; border-radius: 9px;
        background: #fef9c3; border: 1.5px solid #ca8a04; color: #713f12;
        font-size: .9em; gap: 6px;
      }
      .batch-bar.show { display: grid; }
      .batch-bar-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-weight: 800; }
      .batch-bar-act { display: flex; gap: 5px; flex-wrap: wrap; }
      .batch-bar-act button {
        border: 1px solid #713f12; background: #fffdf7; color: #713f12;
        border-radius: 6px; padding: 3px 7px; font-size: .88em; font-weight: 700;
      }
      .batch-bar-act button.pri { background: #1f6640; color: #fff; border-color: #1e293b; }
    </style>

    <div class="drag-shield" id="drag-shield"></div>
    <div class="panel" id="panel" role="dialog" aria-label="公文快速填單與列印面板">
        <div class="head" id="drag-head" title="按住可拖曳面板位置">
          <div class="head-title">
            <h2>⠿ 公文小幫手</h2>
            <span class="ver-tag">${EXT_VER}</span>
          </div>
          <div class="head-act">
            <button type="button" class="icon-btn" id="btn-options">⚙ 設定</button>
            <button type="button" class="icon-btn" id="btn-reset-pos" title="重設位置">歸位</button>
            <button type="button" class="icon-btn" id="btn-close" title="收合" aria-label="收合面板">－</button>
          </div>
        </div>

        <div class="batch-bar" id="batch-bar" role="region" aria-label="批次作業進度">
          <div class="batch-bar-head">
            <span id="batch-bar-title">📦 批次進行中</span>
            <span id="batch-bar-pct">0%</span>
          </div>
          <div class="batch-bar-act">
            <button type="button" class="pri" id="btn-edms-batch-done">✓ 本筆完成</button>
            <button type="button" id="btn-edms-batch-skip">⏭ 略過</button>
            <button type="button" id="btn-edms-batch-pause">⏸ 暫停</button>
          </div>
        </div>

        <nav class="tabs" role="tablist" aria-label="功能導航">
          <button type="button" class="tab active" role="tab" aria-selected="true" data-tab="sign">✍ 簽</button>
          <button type="button" class="tab" role="tab" aria-selected="false" data-tab="letter">✉ 函</button>
          <button type="button" class="tab" role="tab" aria-selected="false" data-tab="print">🖨 一鍵列印</button>
        </nav>

        <!-- 分頁 1：簽（純粹只有簽的欄位） -->
        <div class="sec active" id="sec-sign" role="tabpanel">
          <div class="card-box">
            <div class="tpl-bar">
              <select class="tpl-select" id="sign-tpl-select" aria-label="套用簽範本"></select>
              <button type="button" class="icon-btn" id="btn-save-sign-tpl">💾 存範本</button>
            </div>
            <div class="form-grid">
              <div class="file-fields">
                <label class="f">檔號年度<input type="text" id="s-year" placeholder="自動 ${ROC_NOW}"></label>
                <label class="f">分類號<input type="text" id="s-class" placeholder="例如：210299"></label>
                <label class="f">案次號<input type="text" id="s-case" placeholder="選填" maxlength="20"></label>
                <label class="f">保存年限<input type="text" id="s-keep" placeholder="3"></label>
              </div>
              <label class="f">決行層級<input type="text" id="s-level" placeholder="第一層決行"></label>
              <div class="body-head">
                <label for="s-body">簽內文（先清空原預設字再貼上）</label>
                <button type="button" class="zoom" aria-pressed="false">放大編輯</button>
              </div>
              <textarea id="s-body" placeholder="輸入本件簽的內容；留空則不動原本內文"></textarea>
            </div>
          </div>
          <button type="button" class="btn-sm" data-create="sign">創簽稿・搜尋樣板</button>
          <button type="button" class="btn-pri" id="btn-fill-sign">⚡ 一鍵寫入「簽」（不自動上傳）</button>
          <div class="btn-row">
            <button type="button" class="btn-sm" id="btn-copy-sign">📋 複製簽內文</button>
            <button type="button" class="btn-sm" id="btn-clear-sign">🧹 清空欄位</button>
          </div>
        </div>

        <!-- 分頁 2：函（純粹只有函的欄位） -->
        <div class="sec" id="sec-letter" role="tabpanel">
          <div class="card-box">
            <div class="tpl-bar">
              <select class="tpl-select" id="letter-tpl-select" aria-label="套用函範本"></select>
              <button type="button" class="icon-btn" id="btn-save-letter-tpl">💾 存範本</button>
            </div>
            <div class="form-grid">
              <div class="file-fields">
                <label class="f">檔號年度<input type="text" id="l-year" placeholder="自動 ${ROC_NOW}"></label>
                <label class="f">分類號<input type="text" id="l-class" placeholder="例如：210299"></label>
                <label class="f">案次號<input type="text" id="l-case" placeholder="選填" maxlength="20"></label>
                <label class="f">保存年限<input type="text" id="l-keep" placeholder="5"></label>
              </div>
              <div class="row-2">
                <label class="f">決行層級<input type="text" id="l-level" placeholder="第一層決行"></label>
                <label class="f">分層負責<input type="text" id="l-delegation" placeholder="選填"></label>
              </div>
              <div class="row-2">
                <label class="f">正本受文者（頓號隔）<input type="text" id="l-to" placeholder="例如：本局各分局"></label>
                <label class="f">副本受文者<input type="text" id="l-cc" placeholder="選填"></label>
              </div>
              <label class="f">附件說明<input type="text" id="l-att" placeholder="例如：如說明（留空略過）"></label>
              <details class="adv-box" id="docno">
                <summary>發文字號（不自動取號）· <span id="docno-summary">選填</span></summary>
                <label class="f">發文機關<input type="text" id="l-agency" placeholder="留空維持原值"></label>
                <div class="row-4-docno">
                  <label class="f">發文字<input type="text" id="l-word" placeholder="選填"></label>
                  <label class="f">發文年度<input type="text" id="l-docYear" placeholder="${ROC_NOW}"></label>
                  <label class="f">文號<input type="text" id="l-number" placeholder="選填"></label>
                  <label class="f">支號<input type="text" id="l-subNo" placeholder="選填"></label>
                </div>
              </details>
              <div class="body-head">
                <label for="l-body">函內文（先清空原預設字再貼上）</label>
                <button type="button" class="zoom" aria-pressed="false">放大編輯</button>
              </div>
              <textarea id="l-body" class="compact" placeholder="輸入本件函的內容；留空則不動原本內文"></textarea>
            </div>
          </div>
          <button type="button" class="btn-sm" data-create="letter">創簽稿・搜尋樣板</button>
          <button type="button" class="btn-pri" id="btn-fill-letter">⚡ 一鍵寫入「函」（不自動上傳）</button>
          <div class="btn-row">
            <button type="button" class="btn-sm" id="btn-copy-letter">📋 複製函內文</button>
            <button type="button" class="btn-sm" id="btn-clear-letter">🧹 清空欄位</button>
          </div>
        </div>

        <!-- 分頁 3：單純一鍵列印 -->
        <div class="sec" id="sec-print" role="tabpanel">
          <div class="card-box">
            <p class="print-meta" id="print-info"></p>
            <div class="grid-print">
              <button type="button" class="btn-print" data-print="簽">🖨 簽</button>
              <button type="button" class="btn-print" data-print="函稿">🖨 函稿<br><small>供核批</small></button>
              <button type="button" class="btn-print" data-print="函">🖨 函<br><small>有受文者</small></button>
            </div>
            <label class="print-toggle">
              <input type="checkbox" id="chk-auto-print">
              <span>自動送印（變更立即儲存，往後列印也會套用）</span>
            </label>
          </div>
        </div>

        <div class="status" id="status" role="status" aria-live="polite"></div>

        <div class="foot">
          <details class="tools"><summary>進階工具</summary>
            <button type="button" class="icon-btn" id="btn-inspect">🔍 檢查畫面</button>
            <button type="button" class="icon-btn" id="btn-copy-trace" title="複製最近一次寫入的去識別化追蹤紀錄（不含公文內容）">📋 複製追蹤</button>
          </details>
          <span class="foot-guard">🔒 純本機・不自動上傳</span>
        </div>
      </div>

    <div class="wrap" id="wrap">
      <button type="button" class="fab" id="fab" aria-expanded="false">
        <span>✍ 公文小幫手</span>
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
  const signTplSel = $('#sign-tpl-select');
  const letterTplSel = $('#letter-tpl-select');
  const printInfo = $('#print-info');
  const chkAutoPrint = $('#chk-auto-print');
  const statusBox = $('#status');

  const signFields = {
    year: $('#s-year'),
    cls: $('#s-class'),
    caseNo: $('#s-case'),
    keep: $('#s-keep'),
    level: $('#s-level'),
    body: $('#s-body'),
  };
  const letterFields = {
    year: $('#l-year'),
    cls: $('#l-class'),
    caseNo: $('#l-case'),
    keep: $('#l-keep'),
    delegation: $('#l-delegation'),
    level: $('#l-level'),
    to: $('#l-to'),
    cc: $('#l-cc'),
    att: $('#l-att'),
    body: $('#l-body'),
    agency: $('#l-agency'),
    word: $('#l-word'),
    docYear: $('#l-docYear'),
    number: $('#l-number'),
    subNo: $('#l-subNo'),
  };

  let reqSeq = 0;
  let activeTab = 'sign';
  let hasAutoDetected = false;
  let userSelectedTab = false;
  let actionBusy = false;
  const dirtyForm = { sign: false, letter: false };
  const lastSelectedTplId = { sign: '', letter: '' };
  const pending = new Map();
  const targetOrigin = (window.location && window.location.origin && window.location.origin !== 'null')
    ? window.location.origin
    : null;
  if (!targetOrigin) return;

  function setStatus(msg, isErr = false) {
    statusBox.textContent = msg;
    statusBox.scrollTop = 0;
    statusBox.classList.toggle('wait', !isErr && /^(⏳|提示)/.test(msg));
    statusBox.classList.toggle('err', !!isErr);
    statusBox.classList.add('show');
    if (panel.classList.contains('open')) statusBox.scrollIntoView({ block: 'nearest' });
  }

  function formatExtError(err) {
    const msg = String((err && err.message) || err || '執行失敗');
    if (/context invalidated/i.test(msg)) {
      return '擴充功能已更新，請重新整理此公文分頁後再操作。';
    }
    return msg;
  }

  function switchTab(tab) {
    if (activeTab !== tab && !actionBusy) statusBox.classList.remove('show');
    activeTab = tab;
    shadow.querySelectorAll('.tab').forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    shadow.querySelectorAll('.sec').forEach((s) => s.classList.toggle('active', s.id === `sec-${tab}`));
  }

  function setActionLock(locked) {
    actionBusy = locked;
    const targets = [
      chkAutoPrint,
      $('#btn-fill-sign'),
      $('#btn-fill-letter'),
      ...shadow.querySelectorAll('[data-print], [data-create]'),
    ];
    targets.forEach((btn) => { if (btn) btn.disabled = locked; });
  }

  function callMain(type, payload, timeoutMs = 25000) {
    return new Promise((resolve, reject) => {
      const reqId = `gw-${Date.now()}-${++reqSeq}`;
      const timer = setTimeout(() => {
        pending.delete(reqId);
        // 唯讀檢查（INSPECT）逾時不應中止正在執行的寫入／列印任務
        if (type !== 'GW_DOCNET_REQ_INSPECT') {
          try { window.postMessage({ type: 'GW_DOCNET_REQ_ABORT', reqId }, targetOrigin); } catch (e) { /* ignore */ }
        }
        reject(new Error('頁面引擎回應逾時，已中止背景操作，請確認畫面狀態後重試。'));
      }, timeoutMs);
      pending.set(reqId, { resolve, reject, timer });
      window.postMessage({ type, reqId, payload }, targetOrigin);
    });
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data || ev.data.type !== 'GW_DOCNET_RES') return;
    if (ev.origin !== targetOrigin) return;
    const rec = pending.get(ev.data.reqId);
    if (!rec) return;
    pending.delete(ev.data.reqId);
    clearTimeout(rec.timer);
    if (ev.data.ok) rec.resolve(ev.data.data);
    else rec.reject(new Error(ev.data.error || '執行失敗'));
  });

  async function copyClipboardSafe(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      return false;
    }
  }

  // ---------- 跨 iframe 絲滑拖曳 ----------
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

  // ---------- 簽／函範本分離載入 ----------
  const loadedClass = { sign: '', letter: '' };
  function confirmCase(kind, fields) {
    const caseNo = fields.caseNo.value.trim();
    if (!caseNo || fields.cls.value.trim() === loadedClass[kind]) return true;
    if (window.confirm(`分類號已變更，仍要使用案次號「${caseNo}」嗎？取消可返回修改或清空案次號。`)) return true;
    setZoom(fields.body.closest('.form-grid'), false);
    fields.caseNo.focus();
    return false;
  }

  function updateDocNo() {
    const fields = ['agency', 'word', 'docYear', 'number', 'subNo'];
    const parts = fields.map(k => letterFields[k].value.trim()).filter(Boolean);
    $('#docno-summary').textContent = parts.length ? parts.join('／') : '選填';
  }
  $('#docno').addEventListener('input', updateDocNo);
  function setZoom(grid, zoomed) {
    grid.classList.toggle('zoomed', zoomed);
    const btn = grid.querySelector('.zoom');
    btn.setAttribute('aria-pressed', String(zoomed));
    btn.textContent = zoomed ? '返回欄位' : '放大編輯';
  }

  shadow.querySelectorAll('.zoom').forEach(btn => {
    btn.addEventListener('click', () => {
      const grid = btn.closest('.form-grid');
      setZoom(grid, !grid.classList.contains('zoomed'));
      grid.querySelector('textarea').focus();
    });
  });
  function getSignTemplates() {
    return (store.getConfig().templates || []).filter((t) => t.docKind === '簽');
  }
  function getLetterTemplates() {
    return (store.getConfig().templates || []).filter((t) => t.docKind !== '簽');
  }

  function loadSignForm(tpl) {
    if (!tpl) return;
    const cfg = store.getConfig();
    signFields.year.value = tpl.fileYear || '';
    signFields.cls.value = tpl.fileClass || '';
    loadedClass.sign = signFields.cls.value.trim();
    signFields.caseNo.value = tpl.caseNo || '';
    signFields.keep.value = tpl.keepYears || '';
    signFields.level.value = tpl.level || '';
    signFields.body.value = store.renderTemplateText(tpl.body || '', cfg.profile);
    dirtyForm.sign = false;
    lastSelectedTplId.sign = tpl.id || '';
  }

  function loadLetterForm(tpl) {
    if (!tpl) return;
    const cfg = store.getConfig();
    letterFields.year.value = tpl.fileYear || '';
    letterFields.cls.value = tpl.fileClass || '';
    loadedClass.letter = letterFields.cls.value.trim();
    letterFields.caseNo.value = tpl.caseNo || '';
    letterFields.keep.value = tpl.keepYears || '';
    letterFields.delegation.value = tpl.delegation || '';
    letterFields.level.value = tpl.level || '';
    letterFields.to.value = tpl.recipientsTo || '';
    letterFields.cc.value = tpl.recipientsCc || '';
    letterFields.att.value = store.renderTemplateText(tpl.attachmentDesc || '', cfg.profile);
    letterFields.body.value = store.renderTemplateText(tpl.body || '', cfg.profile);
    letterFields.agency.value = (tpl.docNo && tpl.docNo.agency) || '';
    letterFields.word.value = (tpl.docNo && tpl.docNo.word) || '';
    letterFields.docYear.value = (tpl.docNo && tpl.docNo.year) || '';
    letterFields.number.value = (tpl.docNo && tpl.docNo.number) || '';
    letterFields.subNo.value = (tpl.docNo && tpl.docNo.subNo) || '';
    updateDocNo();
    dirtyForm.letter = false;
    lastSelectedTplId.letter = tpl.id || '';
  }

  Object.values(signFields).forEach((el) => {
    el.addEventListener('input', () => { dirtyForm.sign = true; });
  });
  Object.values(letterFields).forEach((el) => {
    el.addEventListener('input', () => { dirtyForm.letter = true; });
  });

  function renderConfig(fillForms = false) {
    const cfg = store.getConfig();
    const sList = getSignTemplates();
    const lList = getLetterTemplates();

    const prevS = signTplSel.value || lastSelectedTplId.sign;
    signTplSel.innerHTML = '';
    if (!sList.length) {
      signTplSel.innerHTML = '<option value="">（尚無簽範本）</option>';
    } else {
      sList.forEach((t) => {
        const opt = document.createElement('option');
        opt.value = t.id;
        opt.textContent = (t.isDefault ? '★ ' : '') + t.label;
        signTplSel.appendChild(opt);
      });
      if (prevS && sList.some((t) => t.id === prevS)) signTplSel.value = prevS;
      else signTplSel.value = (sList.find((t) => t.isDefault) || sList[0]).id;
      if (fillForms || !dirtyForm.sign) {
        const picked = sList.find((t) => t.id === signTplSel.value) || sList[0];
        loadSignForm(picked);
      }
    }

    const prevL = letterTplSel.value || lastSelectedTplId.letter;
    letterTplSel.innerHTML = '';
    if (!lList.length) {
      letterTplSel.innerHTML = '<option value="">（尚無函範本）</option>';
    } else {
      lList.forEach((t) => {
        const opt = document.createElement('option');
        opt.value = t.id;
        opt.textContent = (t.isDefault ? '★ ' : '') + t.label;
        letterTplSel.appendChild(opt);
      });
      if (prevL && lList.some((t) => t.id === prevL)) letterTplSel.value = prevL;
      else letterTplSel.value = (lList.find((t) => t.isDefault) || lList[0]).id;
      if (fillForms || !dirtyForm.letter) {
        const picked = lList.find((t) => t.id === letterTplSel.value) || lList[0];
        loadLetterForm(picked);
      }
    }

    const p = cfg.printPrefs || {};
    const modeTxt = store.printRule(p.duplexMode);
    const actionTxt = p.autoPrint !== false ? '自動送印' : '手動確認送印';
    printInfo.textContent = `印表機：${p.printerKeyword || '系統預設'}｜${modeTxt}｜${actionTxt}`;
    if (chkAutoPrint) chkAutoPrint.checked = p.autoPrint !== false;
  }

  // ---------- 事件綁定 ----------
  window.addEventListener('resize', applySavedPos);

  fab.addEventListener('click', async () => {
    if (fabJustDragged) return;
    const open = !panel.classList.contains('open');
    panel.classList.toggle('open', open);
    try { localStorage.setItem(OPEN_KEY, String(open)); } catch (_) {}
    fab.setAttribute('aria-expanded', String(open));
    if (open) {
      applySavedPos();
      // 僅於首次展開時自動偵測目前文稿並切分頁，後續保留使用者自行切換的分頁
      if (!hasAutoDetected) {
        hasAutoDetected = true;
        try {
          const info = await callMain('GW_DOCNET_REQ_INSPECT', {}, 3000);
          if (userSelectedTab) return;
          if (info && info.detectedKind === '簽') switchTab('sign');
          else if (info && info.detectedKind === '函') switchTab('letter');
        } catch (e) { /* ignore */ }
      }
    }
  });

  $('#btn-close').addEventListener('click', () => {
    panel.classList.remove('open');
    try { localStorage.setItem(OPEN_KEY, 'false'); } catch (_) {}
    fab.focus();
    fab.setAttribute('aria-expanded', 'false');
  });

  $('#btn-options').addEventListener('click', () => {
    try {
      chrome.runtime.sendMessage({ type: 'GW_OPEN_OPTIONS' }).catch((err) => {
        setStatus(`✗ ${formatExtError(err)}`, true);
      });
    } catch (err) {
      setStatus(`✗ ${formatExtError(err)}`, true);
    }
  });

  shadow.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      userSelectedTab = true;
      switchTab(btn.dataset.tab);
    });
  });

  signTplSel.addEventListener('change', () => {
    const t = getSignTemplates().find((x) => x.id === signTplSel.value);
    if (!t) return;
    if (dirtyForm.sign && !window.confirm('您已手動修改過簽欄位內容，切換範本會覆蓋目前文字，確定要切換嗎？')) {
      signTplSel.value = lastSelectedTplId.sign;
      return;
    }
    loadSignForm(t);
  });
  letterTplSel.addEventListener('change', () => {
    const t = getLetterTemplates().find((x) => x.id === letterTplSel.value);
    if (!t) return;
    if (dirtyForm.letter && !window.confirm('您已手動修改過函欄位內容，切換範本會覆蓋目前文字，確定要切換嗎？')) {
      letterTplSel.value = lastSelectedTplId.letter;
      return;
    }
    loadLetterForm(t);
  });

  $('#btn-save-sign-tpl').addEventListener('click', async () => {
    if (!confirmCase('sign', signFields)) return;
    const name = window.prompt('請輸入「簽」範本名稱：', '常用簽辦');
    if (!name || !name.trim()) return;
    const newId = `tpl-sign-${Date.now()}`;
    try {
      await store.patchConfig((cfg) => ({
        ...cfg,
        templates: [...(cfg.templates || []), {
          id: newId,
          label: name.trim(),
          docKind: '簽',
          fileYear: signFields.year.value.trim(),
          fileClass: signFields.cls.value.trim(),
          caseNo: signFields.caseNo.value.trim(),
          keepYears: signFields.keep.value.trim(),
          level: signFields.level.value.trim(),
          body: signFields.body.value,
        }],
      }));
      renderConfig(false);
      signTplSel.value = newId;
      lastSelectedTplId.sign = newId;
      loadedClass.sign = signFields.cls.value.trim();
      dirtyForm.sign = false;
      setStatus(`✓ 已存入「簽」範本：${name.trim()}`, false);
    } catch (err) {
      setStatus(`✗ ${formatExtError(err)}`, true);
    }
  });

  $('#btn-save-letter-tpl').addEventListener('click', async () => {
    if (!confirmCase('letter', letterFields)) return;
    const name = window.prompt('請輸入「函」範本名稱：', '常用函復');
    if (!name || !name.trim()) return;
    const newId = `tpl-letter-${Date.now()}`;
    try {
      await store.patchConfig((cfg) => ({
        ...cfg,
        templates: [...(cfg.templates || []), {
          id: newId,
          label: name.trim(),
          docKind: '函',
          fileYear: letterFields.year.value.trim(),
          fileClass: letterFields.cls.value.trim(),
          caseNo: letterFields.caseNo.value.trim(),
          keepYears: letterFields.keep.value.trim(),
          delegation: letterFields.delegation.value.trim(),
          level: letterFields.level.value.trim(),
          recipientsTo: letterFields.to.value.trim(),
          recipientsCc: letterFields.cc.value.trim(),
          attachmentDesc: letterFields.att.value.trim(),
          docNo: {
            agency: letterFields.agency.value.trim(),
            word: letterFields.word.value.trim(),
            year: letterFields.docYear.value.trim(),
            number: letterFields.number.value.trim(),
            subNo: letterFields.subNo.value.trim(),
          },
          body: letterFields.body.value,
        }],
      }));
      renderConfig(false);
      letterTplSel.value = newId;
      lastSelectedTplId.letter = newId;
      loadedClass.letter = letterFields.cls.value.trim();
      dirtyForm.letter = false;
      setStatus(`✓ 已存入「函」範本：${name.trim()}`, false);
    } catch (err) {
      setStatus(`✗ ${formatExtError(err)}`, true);
    }
  });

  function bindSafeClear(btn, fieldsMap, kindKey) {
    let confirmTimer = null;
    const resetBtn = () => {
      btn.classList.remove('confirming');
      btn.textContent = '🧹 清空欄位';
      if (confirmTimer) { clearTimeout(confirmTimer); confirmTimer = null; }
    };
    btn.addEventListener('click', () => {
      const hasAny = Object.values(fieldsMap).some((el) => String(el.value || '').trim() !== '');
      if (!hasAny) {
        setStatus('目前欄位已是空的。', false);
        return;
      }
      if (!btn.classList.contains('confirming')) {
        btn.classList.add('confirming');
        btn.textContent = '⚠ 再按確認清空';
        confirmTimer = setTimeout(resetBtn, 3200);
        return;
      }
      resetBtn();
      Object.values(fieldsMap).forEach((el) => { el.value = ''; });
      loadedClass[kindKey] = '';
      if (kindKey === 'letter') updateDocNo();
      dirtyForm[kindKey] = true;
      setStatus('已清空所有欄位。', false);
    });
  }
  bindSafeClear($('#btn-clear-sign'), signFields, 'sign');
  bindSafeClear($('#btn-clear-letter'), letterFields, 'letter');

  $('#btn-copy-sign').addEventListener('click', async () => {
    const txt = signFields.body.value.trim();
    if (!txt) { setStatus('目前沒有簽內文可複製。', false); return; }
    const ok = await copyClipboardSafe(signFields.body.value);
    setStatus(ok ? '📋 已複製簽內文（Ctrl+A 後 Ctrl+V 貼上）' : '無法存取剪貼簿', !ok);
  });
  $('#btn-copy-letter').addEventListener('click', async () => {
    const txt = letterFields.body.value.trim();
    if (!txt) { setStatus('目前沒有函內文可複製。', false); return; }
    const ok = await copyClipboardSafe(letterFields.body.value);
    setStatus(ok ? '📋 已複製函內文（Ctrl+A 後 Ctrl+V 貼上）' : '無法存取剪貼簿', !ok);
  });

  shadow.querySelectorAll('[data-create]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (actionBusy) return;
      const sign = btn.dataset.create === 'sign';
      const selected = sign ? signTplSel.value : letterTplSel.value;
      const tpl = store.getConfig().templates.find((item) => item.id === selected);
      const keyword = tpl?.newDocKeyword || tpl?.docKind || (sign ? '簽' : '函');
      setActionLock(true);
      try {
        const res = await callMain('GW_DOCNET_REQ_FILL_FIELD', {
          field: 'newDoc', job: { docKind: keyword },
        }, 8000);
        setStatus(res.summary, false);
      } catch (err) {
        setStatus(`✗ ${formatExtError(err)}`, true);
      } finally {
        setActionLock(false);
      }
    });
  });

  let lastTraceList = [];

  async function executeFill(job) {
    if (actionBusy) return;
    setActionLock(true);
    setStatus(`⏳ 正在寫入「${job.docKind === '簽' ? '簽' : '函'}」…`);
    try {
      const res = await callMain('GW_DOCNET_REQ_FILL_ALL', job, 45000);
      if (Array.isArray(res.trace)) lastTraceList = res.trace;
      let msg = `✓ 已寫入：${(res.done || []).join('、') || '無'}`;
      if (res.skipped && res.skipped.length) {
        msg += `\nℹ️ 略過：${res.skipped.join('、')}`;
      }
      if (res.clipboardFallbackText) {
        const copied = await copyClipboardSafe(res.clipboardFallbackText);
        msg += copied ? '\n📋 內文已放進剪貼簿，請於編輯區 Ctrl+A 後 Ctrl+V。' : '';
      }
      msg += '\n🔒 請核對草稿後再親自按「公文資料上傳」。';
      setStatus(msg, false);
    } catch (err) {
      setStatus(`✗ ${formatExtError(err)}`, true);
    } finally {
      setActionLock(false);
    }
  }

  $('#btn-fill-sign').addEventListener('click', () => {
    if (!confirmCase('sign', signFields)) return;
    const cfg = store.getConfig();
    const job = {
      docKind: '簽',
      fileYear: signFields.year.value.trim(),
      fileClass: signFields.cls.value.trim(),
      caseNo: signFields.caseNo.value.trim(),
      keepYears: signFields.keep.value.trim(),
      level: signFields.level.value.trim(),
      body: store.renderTemplateText(signFields.body.value, cfg.profile),
    };
    const hasAny = job.fileYear || job.fileClass || job.caseNo || job.keepYears || job.level || job.body.trim();
    if (!hasAny) { setStatus('請先選擇範本或填寫至少一個欄位再寫入。', true); return; }
    executeFill(job);
  });

  $('#btn-fill-letter').addEventListener('click', () => {
    if (!confirmCase('letter', letterFields)) return;
    const cfg = store.getConfig();
    const job = {
      docKind: '函',
      fileYear: letterFields.year.value.trim(),
      fileClass: letterFields.cls.value.trim(),
      caseNo: letterFields.caseNo.value.trim(),
      keepYears: letterFields.keep.value.trim(),
      delegation: letterFields.delegation.value.trim(),
      level: letterFields.level.value.trim(),
      recipientsTo: letterFields.to.value.trim(),
      recipientsCc: letterFields.cc.value.trim(),
      attachmentDesc: store.renderTemplateText(letterFields.att.value.trim(), cfg.profile),
      docNo: {
        agency: letterFields.agency.value.trim(),
        word: letterFields.word.value.trim(),
        year: letterFields.docYear.value.trim(),
        number: letterFields.number.value.trim(),
        subNo: letterFields.subNo.value.trim(),
      },
      body: store.renderTemplateText(letterFields.body.value, cfg.profile),
    };
    const hasDocNo = Object.values(job.docNo).some(Boolean);
    const hasAny = job.fileYear || job.fileClass || job.caseNo || job.keepYears || job.delegation || job.level
      || job.recipientsTo || job.recipientsCc || job.attachmentDesc || hasDocNo || job.body.trim();
    if (!hasAny) { setStatus('請先選擇範本或填寫至少一個欄位再寫入。', true); return; }
    executeFill(job);
  });

  if (chkAutoPrint) {
    chkAutoPrint.addEventListener('change', async () => {
      if (actionBusy) return;
      const nextVal = chkAutoPrint.checked;
      setActionLock(true);
      try {
        await store.patchConfig((cfg) => ({
          ...cfg,
          printPrefs: {
            ...(cfg.printPrefs || {}),
            autoPrint: nextVal,
          },
        }));
        renderConfig(false);
        setStatus(nextVal ? '已儲存。往後列印會自動送印。' : '已儲存。往後列印會停在確認前。');
      } catch (err) {
        chkAutoPrint.checked = !nextVal;
        setStatus(`✗ ${formatExtError(err)}`, true);
      } finally {
        setActionLock(false);
      }
    });
  }

  shadow.querySelectorAll('[data-print]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (actionBusy) return;
      const targetKind = btn.dataset.print;
      const cfg = store.getConfig();
      const isAuto = !(cfg.printPrefs && cfg.printPrefs.autoPrint === false);
      setActionLock(true);
      setStatus(isAuto ? `⏳ 正在套用「${targetKind}」列印格式並準備送印…` : `⏳ 準備列印「${targetKind}」…`);
      try {
        const res = await callMain('GW_DOCNET_REQ_PRINT', { targetKind, printPrefs: cfg.printPrefs }, 35000);
        if (res && res.autoClickedOk) {
          setStatus(`✓ 已自動送印：${res.summary}`, false);
        } else if (res?.forcedStopReason) {
          setStatus(`⚠ 請核對列印狀態\n${res.forcedStopReason}`, true);
        } else if (res?.pausedAtConfirm) {
          setStatus(`提示 · 等待手動操作\n${res.summary}\n請核對紅框標示後再送印。`);
        } else {
          setStatus('無法確認送印結果，請先檢查列印佇列。', true);
        }
      } catch (err) {
        setStatus(`✗ ${formatExtError(err)}`, true);
      } finally {
        setActionLock(false);
      }
    });
  });

  $('#btn-copy-trace').addEventListener('click', async () => {
    let trace = lastTraceList;
    if (!trace || !trace.length) {
      try {
        const info = await callMain('GW_DOCNET_REQ_INSPECT', {}, 5000);
        if (info && Array.isArray(info.lastFillTrace)) trace = info.lastFillTrace;
      } catch (e) { /* ignore */ }
    }
    if (!trace || !trace.length) {
      setStatus('尚無寫入追蹤紀錄（請先點一次「一鍵寫入」後再複製）', false);
      return;
    }
    const text = `[GW_TRACE ${EXT_VER}]\n${JSON.stringify(trace, null, 2)}`;
    const ok = await copyClipboardSafe(text);
    setStatus(ok ? `📋 已複製去識別化寫入追蹤（共 ${trace.length} 步，不含任何公文文字）` : '無法存取剪貼簿', !ok);
  });

  $('#btn-inspect').addEventListener('click', async () => {
    setStatus('🔍 正在讀取去識別化畫面結構…', false);
    try {
      const info = await callMain('GW_DOCNET_REQ_INSPECT', {}, 8000);
      const lines = [
        `[GW_INSPECT ${EXT_VER}] 文稿判定：${info.detectedKind || '未判定'}｜框架數：${info.frameCount}`,
        `框架路徑：${(info.paths || []).join(' | ') || '無'}`,
        `標籤：${(info.docFormLabels || []).join('、') || '無'}`,
      ];
      if (info.openDialogs && info.openDialogs.length) {
        lines.push(`開啟中彈窗：\n${JSON.stringify(info.openDialogs, null, 2)}`);
      }
      if (info.paraApis && info.paraApis.length) lines.push(`paraeditx API：${info.paraApis.join(', ')}`);
      if (info.jdocApis && info.jdocApis.length) lines.push(`jdoc API：${info.jdocApis.join(', ')}`);
      const text = lines.join('\n');
      const copied = await copyClipboardSafe(text);
      const summary = copied
        ? (info.openDialogs && info.openDialogs.length
          ? `（已複製含 ${info.openDialogs.length} 個開啟中彈窗之純結構診斷，不含公文內容）`
          : '（已複製純結構與函式診斷結果，不含公文內容）')
        : '（已完成診斷，但瀏覽器拒絕自動寫入剪貼簿）';
      setStatus(`${lines[0]}\n${summary}`, !copied);
    } catch (err) {
      setStatus(`✗ ${err.message}`, true);
    }
  });

  // ---------- 跨分頁批次進度條（有進行中佇列時才顯示，不干擾日常單筆作業） ----------
  const batchApi = globalThis.GW_BATCH;
  const batchBar = $('#batch-bar');
  const batchBarTitle = $('#batch-bar-title');
  const batchBarPct = $('#batch-bar-pct');
  const btnEdmsBatchDone = $('#btn-edms-batch-done');
  const btnEdmsBatchSkip = $('#btn-edms-batch-skip');
  const btnEdmsBatchPause = $('#btn-edms-batch-pause');

  let refreshBatchBar = async () => {};
  if (batchApi && batchBar) {
    const queueStore = batchApi.createQueueStore();
    let curSession = null;

    const makeRunner = (mode) => batchApi.createRunner({
      store: queueStore,
      adapter: mode === 'simulation'
        ? batchApi.createSimulationAdapter()
        : batchApi.createPendingLiveAdapter(),
      onChange(sess) {
        curSession = sess;
        renderBatchBar(sess);
      },
    });

    function renderBatchBar(sess) {
      if (!sess || !batchApi.isSessionActive(sess)) {
        batchBar.classList.remove('show');
        return;
      }
      const stats = batchApi.getStats(sess);
      const spec = batchApi.BATCH_TYPES[sess.type] || { shortLabel: '批次' };
      const curItem = sess.currentIndex >= 0 ? sess.items[sess.currentIndex] : null;
      const curNo = curItem ? `｜${curItem.docNumber}` : '';
      const modeTag = sess.mode === 'simulation' ? '模擬・' : '';
      batchBarTitle.textContent = `📦 ${modeTag}${spec.shortLabel}（${stats.processed + (curItem ? 1 : 0)}/${stats.total}${curNo}）`;
      batchBarPct.textContent = `${stats.percent}%`;
      const isPaused = sess.status === batchApi.SESSION_STATUS.PAUSED;
      btnEdmsBatchPause.textContent = isPaused ? '▶ 繼續' : '⏸ 暫停';
      btnEdmsBatchDone.disabled = !curItem || isPaused;
      batchBar.classList.add('show');
    }

    refreshBatchBar = async () => {
      curSession = await queueStore.load();
      renderBatchBar(curSession);
    };

    btnEdmsBatchDone.addEventListener('click', async () => {
      if (!curSession) return;
      try {
        const res = await makeRunner(curSession.mode).confirmCurrentAndNext();
        setStatus(res.lastMessage || '已標記本筆完成。', false);
      } catch (err) {
        setStatus(`✗ ${formatExtError(err)}`, true);
      }
    });

    btnEdmsBatchSkip.addEventListener('click', async () => {
      if (!curSession) return;
      try {
        const res = await makeRunner(curSession.mode).skipCurrent('使用者於編輯頁略過');
        setStatus(res.lastMessage || '已略過本筆。', false);
      } catch (err) {
        setStatus(`✗ ${formatExtError(err)}`, true);
      }
    });

    btnEdmsBatchPause.addEventListener('click', async () => {
      if (!curSession) return;
      try {
        const r = makeRunner(curSession.mode);
        const res = curSession.status === batchApi.SESSION_STATUS.PAUSED
          ? await r.resume()
          : await r.pause('使用者於編輯頁暫停');
        setStatus(res.lastMessage || '已更新批次狀態。', false);
      } catch (err) {
        setStatus(`✗ ${formatExtError(err)}`, true);
      }
    });

    globalThis.addEventListener('gw-batch-changed', refreshBatchBar);
  }

  const OPEN_KEY = POS_KEY + 'Open';
  function mount() {
    if (!document.body) return;
    if (!document.getElementById(host.id)) document.body.appendChild(host);
    store.ready.then(() => {
      applyPanelPrefs();
      renderConfig(true);
      refreshBatchBar();
      try {
        if (localStorage.getItem(OPEN_KEY) === 'true' && !panel.classList.contains('open')) fab.click();
      } catch (_) {}
    });
    globalThis.addEventListener('gw-config-changed', applyPanelPrefs);
    globalThis.addEventListener('gw-config-changed', () => renderConfig(false));
  }

  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
