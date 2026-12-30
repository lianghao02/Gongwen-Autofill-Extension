/*
 * SPEED30／DocNet 文書編輯頁（/SPEED30/SUPERDESK/SUPERDESK/EIC）面板（ISOLATED world）
 * - 三純淨分頁：「✍ 簽」、「✉ 函」、「🖨 一鍵列印」，簽與函完全不混雜，開啟時自動依目前文稿切換。
 * - 右下角預設停靠＋跨 iframe 防卡死拖曳（PointerCapture + 全螢幕遮罩）。
 * - 檔號明確拆成「年度 + 分類號 + 案次號 + 保存年限」，內文先清空再貼上，最後絕不自動上傳／送印。
 */
(function () {
  'use strict';
  const isTnpdHost = String((window.location && window.location.hostname) || '').toLowerCase() === 'edoc.tnpd.gov.tw';
  const pathname = String((window.location && window.location.pathname) || '');
  if (isTnpdHost && !/^\/speed30\/superdesk\/superdesk\/eic/i.test(pathname)) return;

  if (window.__gwDocnetUi) return;
  window.__gwDocnetUi = true;

  const store = globalThis.GW_STORE;
  if (!store) return;

  const POS_KEY = 'gwDocnetPanelPos';
  const FAB_POS_KEY = 'gwDocnetFabPos';
  const ROC_NOW = String(new Date().getFullYear() - 1911);
  const EXT_VER = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest)
    ? `v${chrome.runtime.getManifest().version}`
    : 'v2.5.0';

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
        height: min(580px, calc(100vh - 76px));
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
      .panel .sec.active { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
      .sec > .card-box { flex: 1 1 auto; overflow-y: auto; overscroll-behavior: contain; min-height: 84px; }
      .sec > :not(.card-box) { flex: none; }
      .adv-box[open] > label { margin: 6px 0; }
      .file-fields { display: grid; gap: 6px; grid-template-columns: 1fr 1.4fr 1fr 1fr; }
      .file-fields input { padding-inline: 4px; }
      .print-meta { overflow-wrap: anywhere; }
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
        background: #1f6640; border-color: #1e293b; color: #fff;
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
      .level-field { display: grid; gap: 3px; font-size: 11.5px; font-weight: 800; color: #334155; }
      .level-group { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .level-btn {
        border: 1.5px solid #d8c8aa; background: #fff; color: #334155;
        border-radius: 7px; padding: 5px 4px; font-size: 12.5px; font-weight: 800;
        white-space: nowrap; transition: background-color .12s ease, border-color .12s ease;
      }
      .level-btn:hover { background: #f3ecd9; border-color: #1e293b; }
      .level-btn.is-active { background: #1f6640; border-color: #1e293b; color: #fff; }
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

      .act-primary {
        display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
        margin-bottom: 6px;
      }
      .btn-pri {
        flex: 1 1 auto; border: 1.5px solid #1e293b; border-radius: 9px; padding: 7px 14px;
        background: #1f6640; color: #fff; font-weight: 800; font-size: 13px;
        white-space: nowrap; min-height: 34px;
        transition: transform .08s ease, background-color .12s ease;
      }
      .btn-pri:hover:not(:disabled) { background: #175132; }
      .btn-pri:active:not(:disabled) { transform: translateY(1px); }
      .btn-pri:disabled { opacity: .6; cursor: wait; }
      .btn-add {
        flex: 0 1 auto; border: 1.5px solid #1f6640; border-radius: 9px; padding: 7px 12px;
        background: #eef8f1; color: #14532d; font-weight: 800; font-size: 12.5px;
        white-space: nowrap; min-height: 34px;
        transition: transform .08s ease, background-color .12s ease;
      }
      .btn-add:hover:not(:disabled) { background: #ddf2e4; }
      .btn-add:active:not(:disabled) { transform: translateY(1px); }
      .btn-add:disabled { opacity: .6; cursor: wait; }

      .btn-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .btn-sm {
        width: auto; border: 1px solid #1e293b; background: #fffdf7; color: #1e293b;
        border-radius: 8px; padding: 4px 11px; min-height: 29px;
        font-size: 12px; font-weight: 700; white-space: nowrap;
      }
      .btn-sm:hover { background: #f3ecd9; }
      .btn-sm:active { transform: translateY(1px); }
      .btn-sm.btn-danger-ghost {
        margin-left: auto; border-color: #d99b95; color: #991b1b; background: #fffdf7;
      }
      .btn-sm.btn-danger-ghost:hover { background: #fdeceb; border-color: #b3261e; }

      .print-meta {
        font-size: 12px; font-weight: 700; color: #334155;
        background: #f3ecd9; border: 1px solid #d8c8aa; border-radius: 8px;
        padding: 6px 9px; margin: 0 0 9px;
      }
      .grid-print { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
      .btn-print {
        border: 1.5px solid #1f6640; background: #eef8f1; color: #14532d;
        border-radius: 10px; padding: 12px 6px; font-size: 13.5px; font-weight: 800;
        transition: transform .08s ease, background-color .12s ease;
      }
      .btn-print:hover:not(:disabled) { background: #ddf2e4; }
      .btn-print:active:not(:disabled) { transform: translateY(1px); }
      .btn-print:disabled { opacity: .6; cursor: wait; }
      .btn-sm.confirming { background: #fee2e2; border-color: #b91c1c; color: #991b1b; }
      .print-toggle {
        margin-top: 9px; padding: 6px 8px; border-radius: 8px;
        background: #faf5e8; border: 1.5px dashed #d8c8aa;
        display: flex; align-items: center; gap: 7px; cursor: pointer;
        font-size: 11.5px; font-weight: 700; color: #334155;
      }
      .print-toggle input { width: 15px; height: 15px; accent-color: #1f6640; cursor: pointer; }

      .status {
        margin-top: 7px; padding: 5px 8px; border-radius: 8px; font-size: 12px; font-weight: 700;
        background: #e6f3eb; border: 1.5px solid #1f6640; color: #14432a;
        display: none;
      }
      .status.show { display: block; }
      .status.err { background: #fdeceb; border-color: #b3261e; color: #7f1d1d; }
      .status-bar { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      .status-summary { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .status-toggle {
        flex: none; border: 1px solid currentColor; background: rgba(255,255,255,.65);
        color: inherit; border-radius: 6px; padding: 1px 7px; font-size: 11px; font-weight: 800;
        cursor: pointer;
      }
      .status-detail {
        margin-top: 5px; padding-top: 5px; border-top: 1px dashed rgba(20, 67, 42, .3);
        white-space: pre-wrap; max-height: 16vh; overflow: auto; font-weight: 600; line-height: 1.42;
      }
      .status.err .status-detail { border-top-color: rgba(127, 29, 29, .3); }
      .docno-head-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: 4px; }
      .docno-sync-btn {
        border: 1px solid #1e293b; background: #fffdf7; color: #1f6640;
        border-radius: 6px; padding: 2px 7px; font-size: 11px; font-weight: 800; cursor: pointer;
      }
      .docno-sync-btn:hover { background: #e6f3eb; }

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
      .loc-pill {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        margin-bottom: 7px; padding: 4px 8px; border-radius: 8px;
        background: #efe6d2; border: 1px solid #d8c8aa; font-size: .88em; font-weight: 700; color: #334155;
      }
      .loc-pill.ok { background: #e6f3eb; border-color: #86efac; color: #14532d; }
      .loc-pill button {
        border: 1px solid #94a3b8; background: #fffdf7; color: #334155;
        border-radius: 6px; padding: 1px 6px; font-size: .88em; font-weight: 700;
      }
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
          <div id="batch-bar-msg" style="font-size:.86em;line-height:1.35;"></div>
          <div class="batch-bar-act">
            <button type="button" class="pri" id="btn-edms-batch-run">⚡ 執行本筆</button>
            <button type="button" class="pri" id="btn-edms-batch-done">✓ 下一筆</button>
            <button type="button" id="btn-edms-batch-pause">⏸ 暫停</button>
          </div>
        </div>

        <div class="loc-pill" id="loc-pill" aria-live="polite">
          <span id="loc-text">📍 目前位置：偵測中…</span>
          <button type="button" id="btn-refresh-loc" title="重新偵測目前位置">↻ 更新</button>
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
              <div class="level-field">
                <span>決行層級</span>
                <div class="level-group" role="group" aria-label="簽決行層級" data-level-group="sign">
                  <button type="button" class="level-btn" data-level="第一層決行" aria-pressed="false">第一層決行</button>
                  <button type="button" class="level-btn" data-level="第二層決行" aria-pressed="false">第二層決行</button>
                </div>
                <input type="hidden" id="s-level" value="">
              </div>
              <div class="body-head">
                <label for="s-body">簽內文</label>
                <button type="button" class="zoom" aria-pressed="false">放大編輯</button>
              </div>
              <textarea id="s-body" placeholder="輸入簽內文（會先清空原預設字；留空則不動原文）"></textarea>
            </div>
          </div>
          <div class="act-primary">
            <button type="button" class="btn-pri" id="btn-fill-sign" title="覆蓋目前同類文稿；若本案尚無此文稿則自動引導新增">⚡ 寫入現有「簽」</button>
            <button type="button" class="btn-add" id="btn-new-fill-sign" title="保留既有舊稿，新建一份同類文稿並寫入">➕ 新增「簽」</button>
          </div>
          <div class="btn-row">
            <button type="button" class="btn-sm" id="btn-copy-sign">📋 複製內文</button>
            <button type="button" class="btn-sm btn-danger-ghost" id="btn-clear-sign">🧹 清空欄位</button>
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
              <div class="level-field">
                <span>決行層級</span>
                <div class="level-group" role="group" aria-label="函決行層級" data-level-group="letter">
                  <button type="button" class="level-btn" data-level="第一層決行" aria-pressed="false">第一層決行</button>
                  <button type="button" class="level-btn" data-level="第二層決行" aria-pressed="false">第二層決行</button>
                </div>
                <input type="hidden" id="l-level" value="">
              </div>
              <label class="f">分層負責<input type="text" id="l-delegation" placeholder="點第二層決行自動帶入；第一層留空"></label>
              <div class="row-2">
                <label class="f">正本受文者<input type="text" id="l-to" placeholder="多機關用頓號隔開"></label>
                <label class="f">副本受文者<input type="text" id="l-cc" placeholder="選填"></label>
              </div>
              <div class="row-2">
                <label class="f">附件說明<input type="text" id="l-att" placeholder="如說明（留空略過）"></label>
                <label class="f">發文日期<input type="text" id="l-docDate" placeholder="留空今天，填 - 略過"></label>
              </div>
              <div id="docno">
                <div class="docno-head-row">
                  <strong>發文字號（不取號）</strong>
                  <button type="button" class="docno-sync-btn" id="btn-sync-docno" title="從本案重新帶入年度與文號">重新帶入</button>
                </div>
                <div class="row-2">
                  <label class="f">年度<input type="text" id="l-docYear" placeholder="${ROC_NOW}"></label>
                  <label class="f">文號<input type="text" id="l-number" placeholder="自動帶入"></label>
                </div>
                <details class="adv-box" id="docno-adv">
                  <summary>發文字／支號／發文機關（選填）</summary>
                  <div class="row-2" style="margin-top:5px;">
                    <label class="f">發文字<input type="text" id="l-word" placeholder="選填"></label>
                    <label class="f">支號<input type="text" id="l-subNo" placeholder="選填"></label>
                  </div>
                  <label class="f" style="margin-top:5px;">發文機關<input type="text" id="l-agency" placeholder="留空維持原值"></label>
                </details>
              </div>
              <div class="body-head">
                <label for="l-body">函內文</label>
                <button type="button" class="zoom" aria-pressed="false">放大編輯</button>
              </div>
              <textarea id="l-body" class="compact" placeholder="輸入函內文（會先清空原預設字；留空則不動原文）"></textarea>
            </div>
          </div>
          <div class="act-primary">
            <button type="button" class="btn-pri" id="btn-fill-letter" title="覆蓋目前同類文稿；若本案尚無此文稿則自動引導新增">⚡ 寫入現有「函」</button>
            <button type="button" class="btn-add" id="btn-new-fill-letter" title="保留既有舊稿，新建一份函並寫入">➕ 新增「函」</button>
          </div>
          <div class="btn-row">
            <button type="button" class="btn-sm" id="btn-copy-letter">📋 複製內文</button>
            <button type="button" class="btn-sm btn-danger-ghost" id="btn-clear-letter">🧹 清空欄位</button>
          </div>
        </div>

        <!-- 分頁 3：單純一鍵列印 -->
        <div class="sec" id="sec-print" role="tabpanel">
          <div class="card-box">
            <p class="print-meta" id="print-info"></p>
            <div class="grid-print">
              <button type="button" class="btn-print" data-print="簽">🖨 簽</button>
              <button type="button" class="btn-print" data-print="函稿">🖨 函稿<br><small>供核批</small></button>
              <button type="button" class="btn-print" data-print="函">🖨 函<br><small>特殊列印・選受文者</small></button>
            </div>
            <label class="print-toggle">
              <input type="checkbox" id="chk-auto-print">
              <span>簽、函稿自動送印</span>
            </label>
          </div>
        </div>

        <div class="status" id="status" role="status" aria-live="polite">
          <div class="status-bar">
            <span class="status-summary" id="status-summary"></span>
            <button type="button" class="status-toggle" id="btn-status-debug" hidden title="複製去識別化步驟除錯 LOG（不含公文內容）">🪲 複製LOG</button>
            <button type="button" class="status-toggle" id="btn-status-toggle" hidden aria-expanded="false">詳情 ▾</button>
          </div>
          <div class="status-detail" id="status-detail" hidden></div>
        </div>

        <div class="foot">
          <details class="tools"><summary>進階工具</summary>
            <button type="button" class="icon-btn" id="btn-inspect">🔍 檢查畫面</button>
            <button type="button" class="icon-btn" id="btn-copy-debug" title="複製去識別化步驟、寫入追蹤與畫面狀態">🪲 複製LOG</button>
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
  const statusSummary = $('#status-summary');
  const statusDetail = $('#status-detail');
  const btnStatusToggle = $('#btn-status-toggle');
  const btnStatusDebug = $('#btn-status-debug');
  const btnSyncDocNo = $('#btn-sync-docno');
  const locPill = $('#loc-pill');
  const locText = $('#loc-text');
  const btnRefreshLoc = $('#btn-refresh-loc');

  let currentPageDocNumber = '';
  let autoFilledDocNo = '';
  let autoFilledDocYear = '';

  function splitCaseDocNumber(raw) {
    const digits = String(raw || '').replace(/\D+/g, '');
    if (/^\d{10}$/.test(digits)) return { year: digits.slice(0, 3), number: digits.slice(3) };
    if (/^\d{9}$/.test(digits)) return { year: digits.slice(0, 2), number: digits.slice(2) };
    if (/^1\d{2}\d{5,8}$/.test(digits)) return { year: digits.slice(0, 3), number: digits.slice(3) };
    return null;
  }

  function applyPageDocNumberToForm(rawDocNo, force = false) {
    const parts = splitCaseDocNumber(rawDocNo);
    if (!parts) return false;
    let changed = false;
    const curNum = letterFields.number.value.trim();
    const curYear = letterFields.docYear.value.trim();
    if (force || !curNum || curNum === autoFilledDocNo) {
      letterFields.number.value = parts.number;
      autoFilledDocNo = parts.number;
      changed = true;
    }
    if (force || !curYear || curYear === autoFilledDocYear) {
      letterFields.docYear.value = parts.year;
      autoFilledDocYear = parts.year;
      changed = true;
    }
    return changed;
  }

  function updateLocationPill(info) {
    if (!locPill || !locText) return;
    const ws = info && info.workspaceState;
    const label = (ws && ws.label) || (info && info.detectedKind ? `${info.detectedKind}編輯` : '未偵測到公文');
    const pageDocNo = String((ws && ws.docNumber) || '').trim();
    locText.textContent = pageDocNo ? `📍 ${label}｜${pageDocNo}` : `📍 目前位置：${label}`;
    locPill.classList.toggle('ok', !!(ws && (ws.location === 'sign_edit' || ws.location === 'letter_edit')));
    if (currentPageDocNumber && pageDocNo !== currentPageDocNumber) {
      letterFields.number.value = letterFields.docYear.value = '';
      autoFilledDocNo = autoFilledDocYear = currentPageDocNumber = '';
    }
    if (pageDocNo) {
      currentPageDocNumber = pageDocNo;
      applyPageDocNumberToForm(pageDocNo, false);
    }
  }

  async function refreshWorkspaceLocation() {
    try {
      const info = await callMain('GW_DOCNET_REQ_INSPECT', {}, 3500);
      updateLocationPill(info);
      return info;
    } catch (e) {
      if (locText) locText.textContent = '📍 目前位置：待頁面載入';
      return null;
    }
  }
  if (btnRefreshLoc) btnRefreshLoc.addEventListener('click', refreshWorkspaceLocation);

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
    docDate: $('#l-docDate'),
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

  let lastRunDebug = { action: '', error: '', issues: [], runLog: [], snapshot: null };

  function setStatus(msg, isErr = false, hasIssues = false) {
    const full = String(msg || '').trim();
    const lines = full.split('\n').map((s) => s.trim()).filter(Boolean);
    const firstLine = lines[0] || full;
    const isLong = lines.length > 1 || firstLine.length > 36;
    let shortLine = firstLine;
    if (!isErr && !hasIssues && isLong) {
      if (firstLine.startsWith('✓ 已寫入')) {
        shortLine = full.includes('剪貼簿')
          ? '✓ 已寫入（內文已放剪貼簿，Ctrl+A→V）'
          : '✓ 已寫入完成（紅框已標示公文資料上傳）';
      } else if (firstLine.length > 36) {
        shortLine = `${firstLine.slice(0, 34)}…`;
      }
    }
    statusSummary.textContent = shortLine;
    statusDetail.textContent = full;
    const showExpandBtn = isLong;
    btnStatusToggle.hidden = !showExpandBtn;
    const showDebugBtn = Boolean((isErr || hasIssues) && lastRunDebug.action);
    if (btnStatusDebug) btnStatusDebug.hidden = !showDebugBtn;
    const autoOpen = Boolean((isErr || hasIssues) && isLong);
    statusDetail.hidden = !autoOpen;
    btnStatusToggle.textContent = autoOpen ? '收合 ▴' : '詳情 ▾';
    btnStatusToggle.setAttribute('aria-expanded', String(autoOpen));
    statusDetail.scrollTop = 0;
    statusBox.classList.toggle('wait', !isErr && !hasIssues && /^(⏳|提示)/.test(full));
    statusBox.classList.toggle('err', Boolean(isErr || hasIssues));
    statusBox.classList.add('show');
    if (panel.classList.contains('open')) statusBox.scrollIntoView({ block: 'nearest' });
  }

  const { copyClipboardSafe, copyLog } = globalThis.GW_PANEL_LOG;
  const copyDebugLogToClipboard = () => copyLog(EXT_VER, 'docnet', lastRunDebug,
    () => callMain('GW_DOCNET_REQ_INSPECT', {}, 5000), setStatus);
  if (btnStatusDebug) btnStatusDebug.addEventListener('click', copyDebugLogToClipboard);
  if ($('#btn-copy-debug')) $('#btn-copy-debug').addEventListener('click', copyDebugLogToClipboard);

  btnStatusToggle.addEventListener('click', () => {
    const opening = statusDetail.hidden;
    statusDetail.hidden = !opening;
    btnStatusToggle.textContent = opening ? '收合 ▴' : '詳情 ▾';
    btnStatusToggle.setAttribute('aria-expanded', String(opening));
  });

  if (btnSyncDocNo) {
    btnSyncDocNo.addEventListener('click', async () => {
      const info = await refreshWorkspaceLocation();
      const docNo = String((info && info.workspaceState && info.workspaceState.docNumber) || '').trim();
      if (!docNo || !applyPageDocNumberToForm(docNo, true)) {
        setStatus('⚠ 目前畫面尚未讀到公文文號，請確認公文已載入後再試。', true);
        return;
      }
      setStatus(`✓ 已帶入本案文號：${letterFields.docYear.value} / ${letterFields.number.value}`, false);
    });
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
      $('#btn-new-fill-sign'),
      $('#btn-fill-letter'),
      $('#btn-new-fill-letter'),
      ...shadow.querySelectorAll('[data-print]'),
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
          lastRunDebug = { action: type, error: '回應逾時', issues: [], runLog: [] };
          try {
            window.postMessage({ type: 'GW_DOCNET_REQ_ABORT', reqId }, targetOrigin);
          } catch (e) {
            reject(new Error('回應逾時且無法通知頁面中止，請先確認畫面狀態。'));
            return;
          }
        }
        reject(new Error('頁面引擎回應逾時，已中止背景操作，請確認畫面狀態後重試。'));
      }, timeoutMs);
      pending.set(reqId, { resolve, reject, timer, type });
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
    if (rec.type !== 'GW_DOCNET_REQ_INSPECT') {
      const data = ev.data.data || {};
      lastRunDebug = {
        action: rec.type,
        error: !ev.data.ok || data.ok === false ? ev.data.error || data.error || data.reason || '執行失敗' : '',
        issues: Array.isArray(data.issues) ? data.issues : [],
        runLog: Array.isArray(ev.data.runLog) ? ev.data.runLog : [],
        trace: Array.isArray(data.trace) ? data.trace : [],
        snapshot: data.snapshot || ev.data.snapshot || null,
      };
    }
    if (ev.data.ok) rec.resolve(ev.data.data);
    else {
      const err = new Error(ev.data.error || '執行失敗');
      if (ev.data.pinGuard) err.pinGuard = true;
      rec.reject(err);
    }
  });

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

  const SECOND_LEVEL_DELEGATION = store.SECOND_LEVEL_DELEGATION || '本案依分層負責規定授權業務主管決行';

  function syncLevelButtons(kindKey) {
    const val = (kindKey === 'sign' ? signFields.level.value : letterFields.level.value).trim();
    shadow.querySelectorAll(`[data-level-group="${kindKey}"] .level-btn`).forEach((btn) => {
      const active = btn.dataset.level === val;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  shadow.querySelectorAll('[data-level-group]').forEach((group) => {
    const kindKey = group.dataset.levelGroup;
    group.querySelectorAll('.level-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetField = kindKey === 'sign' ? signFields.level : letterFields.level;
        const nextVal = targetField.value.trim() === btn.dataset.level ? '' : btn.dataset.level;
        targetField.value = nextVal;
        if (kindKey === 'letter') {
          letterFields.delegation.value = nextVal === '第二層決行' ? SECOND_LEVEL_DELEGATION : '';
        }
        syncLevelButtons(kindKey);
        dirtyForm[kindKey] = true;
      });
    });
  });

  const btnFillSign = $('#btn-fill-sign');
  const btnNewFillSign = $('#btn-new-fill-sign');
  function syncSignActionLabels(tpl) {
    const labelKind = /便簽/.test(String((tpl && tpl.newDocKeyword) || '')) ? '便簽' : '簽';
    if (btnFillSign) btnFillSign.textContent = `⚡ 寫入現有「${labelKind}」`;
    if (btnNewFillSign) btnNewFillSign.textContent = `➕ 新增「${labelKind}」`;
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
    syncLevelButtons('sign');
    syncSignActionLabels(tpl);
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
    letterFields.level.value = tpl.level || '';
    letterFields.delegation.value = tpl.delegation || (tpl.level === '第二層決行' ? SECOND_LEVEL_DELEGATION : '');
    syncLevelButtons('letter');
    letterFields.to.value = tpl.recipientsTo || '';
    letterFields.cc.value = tpl.recipientsCc || '';
    letterFields.att.value = store.renderTemplateText(tpl.attachmentDesc || '', cfg.profile);
    letterFields.docDate.value = '';
    letterFields.body.value = store.renderTemplateText(tpl.body || '', cfg.profile);
    letterFields.agency.value = (tpl.docNo && tpl.docNo.agency) || '';
    letterFields.word.value = (tpl.docNo && tpl.docNo.word) || '';
    letterFields.docYear.value = '';
    letterFields.number.value = '';
    letterFields.subNo.value = (tpl.docNo && tpl.docNo.subNo) || '';
    const docnoAdv = $('#docno-adv');
    if (docnoAdv) {
      docnoAdv.open = Boolean(letterFields.word.value.trim() || letterFields.subNo.value.trim() || letterFields.agency.value.trim());
    }
    autoFilledDocNo = '';
    autoFilledDocYear = '';
    if (currentPageDocNumber) applyPageDocNumberToForm(currentPageDocNumber, false);
    dirtyForm.letter = false;
    lastSelectedTplId.letter = tpl.id || '';
  }

  letterFields.number.addEventListener('input', () => {
    if (letterFields.number.value.trim() !== autoFilledDocNo) autoFilledDocNo = '';
  });
  letterFields.docYear.addEventListener('input', () => {
    if (letterFields.docYear.value.trim() !== autoFilledDocYear) autoFilledDocYear = '';
  });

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
    const actionTxt = p.autoPrint !== false ? '簽、函稿自動送印' : '手動確認送印';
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
      // 首次展開自動偵測目前文稿並切換分頁，後續每次展開更新位置膠囊但不強搶分頁
      try {
        const info = await callMain('GW_DOCNET_REQ_INSPECT', {}, 3000);
        updateLocationPill(info);
        if (!hasAutoDetected) {
          hasAutoDetected = true;
          if (!userSelectedTab) {
            if (info && info.detectedKind === '簽') switchTab('sign');
            else if (info && info.detectedKind === '函') switchTab('letter');
          }
        }
      } catch (e) { /* ignore */ }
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
    const curTpl = getSignTemplates().find((t) => t.id === signTplSel.value);
    const curKw = (curTpl && curTpl.newDocKeyword) || '';
    const isMemo = /便簽/.test(curKw);
    const kindLbl = isMemo ? '便簽' : '簽';
    const name = window.prompt(`請輸入「${kindLbl}」範本名稱：`, isMemo ? '常用便簽' : '常用簽辦');
    if (!name || !name.trim()) return;
    const newId = `tpl-sign-${Date.now()}`;
    try {
      await store.patchConfig((cfg) => ({
        ...cfg,
        templates: [...(cfg.templates || []), {
          id: newId,
          label: name.trim(),
          docKind: '簽',
          newDocKeyword: curKw,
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
      setStatus(`✓ 已存入「${kindLbl}」範本：${name.trim()}`, false);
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
      syncLevelButtons(kindKey);
      loadedClass[kindKey] = '';
      if (kindKey === 'letter') autoFilledDocNo = autoFilledDocYear = '';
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

  async function executeFill(job) {
    if (actionBusy) return;
    setActionLock(true);
    const kindLabel = job.docKind === '簽'
      ? (/便簽/.test(String(job.newDocKeyword || '')) ? '便簽' : '簽')
      : '函';
    setStatus(`⏳ 正在定位並寫入「${kindLabel}」…`);
    try {
      const res = await callMain('GW_DOCNET_REQ_FILL_ALL', { autoNavigate: true, autoCreateOnMissing: true, ...job }, 45000);
      if (res && res.openedNewDoc) {
        setStatus(`${res.summary || '請手動選取對應樣板並確認。'}\n切到新稿後按「寫入現有」續填，勿再次新增。`, false);
        return res;
      }
      const issues = Array.isArray(res.issues) ? res.issues : [];
      let msg = issues.length
        ? `⚠ 寫入後發現 ${issues.length} 項異常（已寫入：${(res.done || []).join('、') || '無'}）`
        : `✓ 已寫入：${(res.done || []).join('、') || '無'}`;
      if (issues.length) {
        msg += `\n🔎 異常項目：${issues.map((x) => `${x.field}（${x.reason}）`).join('；')}`;
      }
      if (res.skipped && res.skipped.length) {
        msg += `\nℹ️ 略過：${res.skipped.join('、')}`;
      }
      if (res.clipboardFallbackText) {
        const copied = await copyClipboardSafe(res.clipboardFallbackText);
        msg += copied ? '\n📋 內文已放進剪貼簿，請於編輯區 Ctrl+A 後 Ctrl+V。'  : '\n剪貼簿無法使用，請手動複製內文。';
      }
      if (!issues.length) msg += '\n請核對後親自上傳。';
      setStatus(msg, issues.length > 0, issues.length > 0);
      return res;
    } catch (err) {
      setStatus(`✗ ${formatExtError(err)}`, true);
      return null;
    } finally {
      setActionLock(false);
      refreshWorkspaceLocation();
    }
  }

  function runSignFill(forceCreateNew = false) {
    if (!confirmCase('sign', signFields)) return;
    const cfg = store.getConfig();
    const curTpl = getSignTemplates().find((t) => t.id === signTplSel.value);
    const job = {
      docKind: '簽',
      forceCreateNew,
      newDocKeyword: (curTpl && curTpl.newDocKeyword) || '',
      fileYear: signFields.year.value.trim(),
      fileClass: signFields.cls.value.trim(),
      caseNo: signFields.caseNo.value.trim(),
      keepYears: signFields.keep.value.trim(),
      level: signFields.level.value.trim(),
      body: store.renderTemplateText(signFields.body.value, cfg.profile),
    };
    const hasAny = job.fileYear || job.fileClass || job.caseNo || job.keepYears || job.level || job.body.trim();
    if (!forceCreateNew && !hasAny) { setStatus('請先選擇範本或填寫至少一個欄位再寫入。', true); return; }
    executeFill(job);
  }
  $('#btn-fill-sign').addEventListener('click', () => runSignFill(false));
  $('#btn-new-fill-sign').addEventListener('click', () => runSignFill(true));

  function runLetterFill(forceCreateNew = false) {
    if (!confirmCase('letter', letterFields)) return;
    const cfg = store.getConfig();
    const curTpl = getLetterTemplates().find((t) => t.id === letterTplSel.value);
    const job = {
      docKind: '函',
      forceCreateNew,
      newDocKeyword: (curTpl && curTpl.newDocKeyword) || '',
      fileYear: letterFields.year.value.trim(),
      fileClass: letterFields.cls.value.trim(),
      caseNo: letterFields.caseNo.value.trim(),
      keepYears: letterFields.keep.value.trim(),
      delegation: letterFields.delegation.value.trim(),
      level: letterFields.level.value.trim(),
      recipientsTo: letterFields.to.value.trim(),
      recipientsCc: letterFields.cc.value.trim(),
      attachmentDesc: store.renderTemplateText(letterFields.att.value.trim(), cfg.profile),
      docDate: letterFields.docDate.value.trim(),
      autoFillPageDocNo: Boolean(currentPageDocNumber),
      docNo: {
        agency: letterFields.agency.value.trim(),
        word: letterFields.word.value.trim(),
        year: letterFields.docYear.value.trim() === autoFilledDocYear ? '' : letterFields.docYear.value.trim(),
        number: letterFields.number.value.trim() === autoFilledDocNo ? '' : letterFields.number.value.trim(),
        subNo: letterFields.subNo.value.trim(),
      },
      body: store.renderTemplateText(letterFields.body.value, cfg.profile),
    };
    const hasDocNo = Object.values(job.docNo).some(Boolean);
    const hasAny = job.fileYear || job.fileClass || job.caseNo || job.keepYears || job.delegation || job.level
      || job.recipientsTo || job.recipientsCc || job.attachmentDesc || job.docDate || letterFields.number.value.trim() || hasDocNo || job.body.trim();
    if (!forceCreateNew && !hasAny) { setStatus('請先選擇範本或填寫至少一個欄位再寫入。', true); return; }
    executeFill(job);
  }
  $('#btn-fill-letter').addEventListener('click', () => runLetterFill(false));
  $('#btn-new-fill-letter').addEventListener('click', () => runLetterFill(true));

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
        setStatus(nextVal ? '已儲存。簽、函稿會自動送印。' : '已儲存。往後列印會停在確認前。');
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
      const isAuto = targetKind !== '函' && !(cfg.printPrefs && cfg.printPrefs.autoPrint === false);
      setActionLock(true);
      setStatus(isAuto ? `⏳ 正在套用「${targetKind}」列印格式並準備送印…` : `⏳ 準備列印「${targetKind}」…`);
      try {
        const res = await callMain('GW_DOCNET_REQ_PRINT', { targetKind, printPrefs: cfg.printPrefs }, 35000);
        const printIssues = Array.isArray(res && res.issues) ? res.issues : [];
        if (res && res.autoClickedOk) {
          setStatus(`✓ 已自動送印：${res.summary}`, false);
        } else if (res?.forcedStopReason) {
          setStatus(`⚠ 請核對列印狀態\n${res.forcedStopReason}`, true, true);
        } else if (res?.pausedAtConfirm) {
          setStatus(`提示 · 等待手動操作\n${res.summary}\n請核對紅框標示後再送印。`, false, printIssues.length > 0);
        } else {
          setStatus('無法確認送印結果，請先檢查列印佇列。', true, true);
        }
      } catch (err) {
        setStatus(`✗ ${formatExtError(err)}`, true);
      } finally {
        setActionLock(false);
      }
    });
  });

  $('#btn-inspect').addEventListener('click', async () => {
    setStatus('🔍 正在讀取去識別化畫面結構…', false);
    try {
      const info = await callMain('GW_DOCNET_REQ_INSPECT', {}, 8000);
      const dialogs = Array.isArray(info.openDialogs) ? info.openDialogs.length : 0;
      setStatus(`目前文稿：${info.detectedKind || '未判定'}｜框架 ${info.frameCount || 0} 個｜彈窗 ${dialogs} 個\n需要回報時請按「複製LOG」。`);
    } catch (err) {
      setStatus(`✗ ${err.message}`, true);
    }
  });

  // ---------- 跨分頁批次進度條與 v2.4.0／v2.5.0 實機接力（嚴格強制文號核對，填入與列印完全分離） ----------
  const batchApi = globalThis.GW_BATCH;
  const batchBar = $('#batch-bar');
  const batchBarTitle = $('#batch-bar-title');
  const batchBarPct = $('#batch-bar-pct');
  const batchBarMsg = $('#batch-bar-msg');
  const btnEdmsBatchRun = $('#btn-edms-batch-run');
  const btnEdmsBatchDone = $('#btn-edms-batch-done');
  const btnEdmsBatchPause = $('#btn-edms-batch-pause');

  function buildJobFromTemplate(tpl, cfg) {
    if (!tpl) return null;
    if (tpl.docKind === '簽') {
      return {
        docKind: '簽',
        newDocKeyword: tpl.newDocKeyword || '',
        autoNavigate: true,
        autoCreateOnMissing: true,
        fileYear: tpl.fileYear || '',
        fileClass: tpl.fileClass || '',
        caseNo: tpl.caseNo || '',
        keepYears: tpl.keepYears || '',
        level: tpl.level || '',
        body: store.renderTemplateText(tpl.body || '', cfg.profile),
      };
    }
    return {
      docKind: '函',
      newDocKeyword: tpl.newDocKeyword || '',
      autoNavigate: true,
      autoCreateOnMissing: true,
      fileYear: tpl.fileYear || '',
      fileClass: tpl.fileClass || '',
      caseNo: tpl.caseNo || '',
      keepYears: tpl.keepYears || '',
      delegation: tpl.delegation || (tpl.level === '第二層決行' ? SECOND_LEVEL_DELEGATION : ''),
      level: tpl.level || '',
      recipientsTo: tpl.recipientsTo || '',
      recipientsCc: tpl.recipientsCc || '',
      attachmentDesc: store.renderTemplateText(tpl.attachmentDesc || '', cfg.profile),
      autoFillPageDocNo: true,
      docNo: { ...(tpl.docNo || {}), year: '', number: '' },
      body: store.renderTemplateText(tpl.body || '', cfg.profile),
    };
  }

  let refreshBatchBar = async () => {};
  if (batchApi && batchBar) {
    const queueStore = batchApi.createQueueStore();
    let curSession = null;
    let batchExecBusy = false;
    let lastHandedOffDocNo = '';
    let readyKey = '';
    let confirming = false;
    const isEditorBatch = sess => ['sign', 'letter', 'sign_letter', 'print'].includes(sess?.type)
      && !(sess.type === 'print' && sess.options?.printTarget === '申請單');

    async function checkCurrent(expected) {
      const live = await queueStore.load();
      if (!expected || expected !== batchApi.waitingKey(live) || !isEditorBatch(live)) {
        throw new Error('批次已暫停或案件已變更，請回清單確認。');
      }
      return live;
    }

    const makeRunner = (adapter) => batchApi.createRunner({
      store: queueStore,
      adapter,
      onChange(sess) {
        curSession = sess;
        renderBatchBar(sess);
      },
    });

    async function runLiveEdmsBatchItem(sess, isAuto = false) {
      if (!sess || sess.mode !== 'live' || batchExecBusy || actionBusy) return;
      const expected = batchApi.waitingKey(sess);
      if (!expected || !isEditorBatch(sess) || confirming) return;
      const curItem = sess.currentIndex >= 0 ? sess.items[sess.currentIndex] : null;
      if (!curItem || sess.status === batchApi.SESSION_STATUS.PAUSED) return;

      const onceKey = `gwBatchRan:${sess.id}:${curItem.docNumber}`;
      if (isAuto) {
        try {
          const state = sessionStorage.getItem(onceKey);
          if (state === '1' || state === expected) {
            if (state === expected) {
              const info = await callMain('GW_DOCNET_REQ_INSPECT', {}, 6000);
              if (info?.pinGuard) {
                await makeRunner().stop('憑證防護已停止批次。');
              } else if (info?.workspaceState?.docNumber === curItem.docNumber) {
                readyKey = expected;
                renderBatchBar(curSession);
              }
            }
            return;
          }
        } catch (err) {
          setStatus('無法核對本頁執行紀錄，請確認後手動執行。', true);
          return;
        }
      }

      batchExecBusy = true;
      setActionLock(true);
      try {
        let info = await callMain('GW_DOCNET_REQ_INSPECT', {}, 6000);
        if (info?.pinGuard) throw new Error('偵測到憑證視窗，已停止批次。');
        if (isAuto) {
          const deadline = Date.now() + 8000;
          while (Date.now() < deadline) {
            const ws = info && info.workspaceState;
            const readyDocNo = String((ws && ws.docNumber) || '').trim();
            if (readyDocNo && (ws.hasDocForm || ws.docKind || info.hasJdoc)) break;
            await new Promise((r) => setTimeout(r, 500));
            info = await callMain('GW_DOCNET_REQ_INSPECT', {}, 6000);
            if (info?.pinGuard) throw new Error('偵測到憑證視窗，已停止批次。');
          }
        }
        updateLocationPill(info);
        const pageDocNo = String((info && info.workspaceState && info.workspaceState.docNumber) || '').trim();
        if (!pageDocNo || pageDocNo !== curItem.docNumber) {
          // 若剛由本分頁交棒開出下一筆新分頁，本舊分頁不要誤報紅色文號不符
          if (isAuto && lastHandedOffDocNo && pageDocNo === lastHandedOffDocNo) {
            if (batchBarMsg) batchBarMsg.textContent = `✓ 已交棒至下一筆（${curItem.docNumber}），此舊分頁可關閉。`;
            return;
          }
          const errTxt = `⚠ 文號核對不符（本頁：${pageDocNo || '未讀到'}｜佇列目標：${curItem.docNumber}），已拒絕自動執行避免寫錯或誤印！`;
          if (batchBarMsg) batchBarMsg.textContent = errTxt;
          setStatus(errTxt, true);
          return;
        }

        await checkCurrent(expected);
        readyKey = '';
        try { sessionStorage.setItem(onceKey, '1'); }
        catch (err) { throw new Error('無法保存本筆執行紀錄，已停止以避免重複執行。'); }
        const cfg = store.getConfig();

        // v2.5.0：批次列印（純列印、不改動公文內容，預設每筆紅框停在確定前）
        if (sess.type === 'print') {
          const targetKind = (sess.options && sess.options.printTarget) || '函稿';
          const confirmFirst = sess.prefs ? sess.prefs.confirmBeforeBatchPrint !== false : true;
          const effPrintPrefs = {
            ...(cfg.printPrefs || {}),
            autoPrint: confirmFirst ? false : (cfg.printPrefs && cfg.printPrefs.autoPrint !== false),
          };
          setStatus(`⏳ [批次列印] 文號 ${pageDocNo} 核對相符，正在準備「${targetKind}」…`, false);
          const res = await callMain('GW_DOCNET_REQ_PRINT', { expectedDocNumber: pageDocNo, targetKind, printPrefs: effPrintPrefs }, 35000);
          if (res?.pinGuard) throw new Error('憑證防護已停止批次。');
          if (res && !res.forcedStopReason && !res.issues?.length && (res.autoClickedOk || res.pausedAtConfirm)) {
            sessionStorage.setItem(onceKey, expected);
            readyKey = expected;
          } else {
            setStatus(res?.forcedStopReason || res?.issues?.[0]?.reason || '無法確認列印結果，請核對後重試。', true, true);
            return;
          }
          if (res && res.autoClickedOk) {
            setStatus(`✓ 已送印「${targetKind}」，請確認結果後再換筆。`, false);
          } else {
            setStatus(`請親自完成列印再換筆。\n${res.summary || ''}`, false);
          }
          return;
        }

        // v2.4.0：批次簽／批次函／批次簽＋函（只填入不自動上傳、不自動列印）
        const steps = [];
        if (sess.type === 'sign' || sess.type === 'sign_letter') {
          const tpl = (cfg.templates || []).find((t) => t.id === (sess.options && sess.options.signTemplateId));
          if (!tpl) throw new Error('找不到批次設定的「簽」範本。');
          steps.push({ label: '簽', job: buildJobFromTemplate(tpl, cfg) });
        }
        if (sess.type === 'letter' || sess.type === 'sign_letter') {
          const tpl = (cfg.templates || []).find((t) => t.id === (sess.options && sess.options.letterTemplateId));
          if (!tpl) throw new Error('找不到批次設定的「函」範本。');
          steps.push({ label: '函', job: buildJobFromTemplate(tpl, cfg) });
        }

        const summaries = [];
        for (const st of steps) {
          setStatus(`⏳ [批次填入] 文號 ${pageDocNo} 核對相符，正在切換並填入「${st.label}」…`, false);
          await checkCurrent(expected);
          const res = await callMain('GW_DOCNET_REQ_FILL_ALL', { ...st.job, expectedDocNumber: pageDocNo }, 45000);
          if (res?.pinGuard) throw new Error('憑證防護已停止批次。');
          if (res && res.openedNewDoc) {
            setStatus(`${res.summary || '請選取對應樣板並確認。'}\n切到新稿後按「執行本筆」續填。`, false);
            return;
          }
          const unexpectedSkip = res?.skipped?.some(item => !/（(?:範本未填|未填檔號|未填內文|未啟用發文日期|已設定略過發文日期)/.test(item));
          if (!res || res.ok === false || !res.done?.length || res.issues?.length || unexpectedSkip || res.clipboardFallbackText) {
            const copied = res?.clipboardFallbackText && await copyClipboardSafe(res.clipboardFallbackText);
            const note = copied ? '內文已複製，請人工核對後貼上。' : (res?.issues?.[0]?.reason || '請核對未完成欄位。');
            setStatus(`「${st.label}」未完成，已停止接續。\n${note}`, true, true);
            return;
          }
          summaries.push(`${st.label}（${res.done.join('、')}）`);
        }
        sessionStorage.setItem(onceKey, expected);
        readyKey = expected;
        setStatus(`✓ 已填入：${summaries.join(' ＋ ')}\n請核對並親自上傳，再換筆。`, false);
      } catch (err) {
        const msg = formatExtError(err);
        if ((err && err.pinGuard) || /PIN|憑證|HiPKI|密碼|讀卡機/i.test(msg)) {
          await makeRunner().stop(msg);
        }
        setStatus(`✗ ${msg}`, true);
      } finally {
        batchExecBusy = false;
        setActionLock(false);
        renderBatchBar(curSession);
        refreshWorkspaceLocation();
      }
    }

    function renderBatchBar(sess) {
      if (!isEditorBatch(sess) || !batchApi.isSessionActive(sess)) {
        batchBar.classList.remove('show');
        return;
      }
      const stats = batchApi.getStats(sess);
      const spec = batchApi.BATCH_TYPES[sess.type] || { shortLabel: '批次' };
      const curItem = sess.currentIndex >= 0 ? sess.items[sess.currentIndex] : null;
      const curNo = curItem ? `｜${curItem.docNumber}` : '';
      batchBarTitle.textContent = `📦 ${spec.shortLabel}（${stats.processed + (curItem ? 1 : 0)}/${stats.total}${curNo}）`;
      batchBarPct.textContent = `${stats.percent}%`;
      if (batchBarMsg) {
        batchBarMsg.textContent = sess.type === 'print'
          ? `目標格式：${(sess.options && sess.options.printTarget) || '函稿'}（純列印，不改公文內容）`
          : '核對內容並親自上傳後才能換筆。';
      }
      const isPaused = sess.status === batchApi.SESSION_STATUS.PAUSED;
      const canRunLive = sess.mode === 'live' && ['sign', 'letter', 'sign_letter', 'print'].includes(sess.type);
      const hasNextPending = sess.currentIndex >= 0
        && batchApi.findNextPendingIndex(sess, sess.currentIndex + 1) >= 0;
      btnEdmsBatchRun.hidden = !canRunLive;
      btnEdmsBatchRun.disabled = !batchApi.waitingKey(sess) || batchExecBusy || confirming;
      btnEdmsBatchPause.textContent = isPaused ? '▶ 繼續' : '⏸ 暫停';
      btnEdmsBatchDone.textContent = hasNextPending ? '✓ 下一筆' : '✓ 完成最後一筆';
      btnEdmsBatchDone.disabled = !readyKey || readyKey !== batchApi.waitingKey(sess) || batchExecBusy || confirming;
      btnEdmsBatchPause.disabled = batchExecBusy || confirming || (isPaused && curItem?.state !== batchApi.ITEM_STATE.WAITING_USER);
      batchBar.classList.add('show');
    }

    refreshBatchBar = async () => {
      curSession = await queueStore.load();
      renderBatchBar(curSession);
      if (curSession && curSession.mode === 'live' && curSession.status === batchApi.SESSION_STATUS.WAITING_USER) {
        const shouldAuto = curSession.type === 'print'
          ? true
          : !(curSession.prefs && curSession.prefs.autoFillDoc === false);
        if (shouldAuto && isEditorBatch(curSession)) {
          if (!panel.classList.contains('open')) fab.click();
          setTimeout(() => runLiveEdmsBatchItem(curSession, true), 900);
        }
      }
    };

    btnEdmsBatchRun.addEventListener('click', () => {
      if (curSession) runLiveEdmsBatchItem(curSession, false);
    });

    btnEdmsBatchDone.addEventListener('click', async () => {
      const expected = batchApi.waitingKey(curSession);
      if (!expected || expected !== readyKey || batchExecBusy || actionBusy || confirming) return;
      confirming = true;
      renderBatchBar(curSession);
      try {
        const session = await checkCurrent(expected);
        const curItem = session.items[session.currentIndex];
        const info = await callMain('GW_DOCNET_REQ_INSPECT', {}, 6000);
        if (info?.pinGuard) {
          await makeRunner().stop('偵測到憑證視窗，已停止批次。');
          throw new Error('偵測到憑證視窗，已停止批次。');
        }
        if (info?.workspaceState?.docNumber !== curItem.docNumber) throw new Error('無法核對目前文號，已停止換筆。');
        const nextIdx = batchApi.findNextPendingIndex(session, session.currentIndex + 1);
        const nextItem = session.items[nextIdx];

        const canDirectRelay = nextItem && session.prefs.executionMode !== 'step';

        if (!canDirectRelay) {
          const res = await makeRunner().confirmCurrentAndNext({
            expected, pauseBeforeNext: true,
            message: '已於編輯頁完成並人工確認',
          });
          setStatus(res.lastMessage || '已標記本筆完成，請切回 SPEED30 清單頁開啟下一筆。', false);
          return;
        }

        // 先將佇列安全持久化為「下一筆待處理（WAITING_USER）」，避免若公文系統重用同分頁立即跳轉導致寫入中斷
        if (curItem && curItem.docNumber) lastHandedOffDocNo = curItem.docNumber;
        const handoffAdapter = {
          isLiveReady: true,
          async checkPinGuard() { return ''; },
          async verifyDocNumber(item) { return { ok: true, actualDocNumber: item.docNumber }; },
          async processItem(item) {
            return {
              outcome: 'waiting_user',
              message: `正在透過清單頁開啟下一筆文號 ${item.docNumber}，載入後將自動核對並執行。`,
            };
          },
        };
        const advanced = await makeRunner(handoffAdapter).confirmCurrentAndNext({
          expected, pauseBeforeNext: false,
          message: '已於編輯頁完成並交棒下一筆',
        });

        // 緊接著在同一次使用者點擊手勢內，透過同源 window.opener 觸發清單頁開啟下一筆公文
        if (!batchApi.waitingKey(advanced) || advanced.currentIndex !== nextIdx) throw new Error('下一筆尚未就緒，請回清單核對。');
        await checkCurrent(batchApi.waitingKey(advanced));
        const openRes = await callMain('GW_DOCNET_REQ_OPEN_NEXT_DOC', { docNumber: nextItem.docNumber }, 8000);
        if (openRes && openRes.ok) {
          setStatus(`✓ 已開啟下一筆（${nextItem.docNumber}），新頁面載入後將自動接續執行。`, false);
          return;
        }
        if (openRes && openRes.pinGuard) {
          await makeRunner().stop(openRes.error || '偵測到憑證 PIN 視窗，已停止整批。');
          setStatus(`⚠ ${openRes.error || '偵測到憑證 PIN 視窗，已停止整批。'}`, true, true);
          return;
        }

        // 安全降級：若 opener 已關閉或下一筆不在清單當前頁，將下一筆退回 PENDING＋PAUSED 供切回清單按「▶ 繼續」
        const latest = await queueStore.load();
        if (batchApi.waitingKey(latest) === batchApi.waitingKey(advanced)) {
          latest.items[nextIdx].state = batchApi.ITEM_STATE.PENDING;
          latest.items[nextIdx].message = (openRes && openRes.reason) || '請切回清單頁按「▶ 繼續」開啟下一筆';
          latest.status = batchApi.SESSION_STATUS.PAUSED;
          latest.currentIndex = nextIdx;
          latest.lastMessage = `文號 ${curItem ? curItem.docNumber : ''} 已完成；${(openRes && openRes.reason) || '請切回 SPEED30 清單頁按「▶ 繼續」開啟下一筆。'}`;
          curSession = await queueStore.save(latest);
          renderBatchBar(curSession);
        }
        setStatus(`📌 ${(openRes && openRes.reason) || '無法直接從編輯頁開啟下一筆，請切回 SPEED30 清單頁按「▶ 繼續」。'}`, false);
      } catch (err) {
        const msg = formatExtError(err);
        if ((err && err.pinGuard) || /PIN|憑證|HiPKI|密碼|讀卡機/i.test(msg)) {
          await makeRunner().stop(msg);
        }
        setStatus(`✗ ${msg}`, true);
      } finally {
        confirming = false;
        await refreshBatchBar();
      }
    });

    btnEdmsBatchPause.addEventListener('click', async () => {
      if (!curSession) return;
      try {
        const r = makeRunner();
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
