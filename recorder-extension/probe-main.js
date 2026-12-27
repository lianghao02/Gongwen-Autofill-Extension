/*
 * 頁面世界（MAIN world）唯讀偵測腳本：
 * 僅在同源 postMessage 請求時回報前端框架、Kendo DropDownList 選項清單、
 * Kendo Grid 欄位結構、#tempStorage 鍵名結構與目標元素的 UI 元件型別。
 * 絕不讀取或回傳任何公文文字、密碼／PIN 或欄位輸入值。
 */
(function () {
  'use strict';
  if (window.__gwRecProbeMain) return;
  window.__gwRecProbeMain = true;

  const ORIGIN = (location && location.origin && location.origin !== 'null') ? location.origin : null;
  if (!ORIGIN) return;

  let printHookActive = false;
  let origPrint = null;

  function safeShortText(raw, maxLen = 20) {
    if (raw == null) return '';
    let s = String(raw).replace(/\s+/g, ' ').trim();
    if (!s) return '';
    s = s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]');
    s = s.replace(/\b[A-Z][1289]\d{8}\b/gi, '[TWID]');
    s = s.replace(/\b(?:19|20)?\d{2,3}[\/.\-]\d{1,2}[\/.\-]\d{1,2}\b/g, '[DATE]');
    s = s.replace(/\d{2,4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/g, '[DATE]');
    s = s.replace(/\d{4,}/g, '[NUM]');
    if (s.length > maxLen) return `[TEXT:LEN:${s.length}]`;
    return s;
  }

  function ensurePrintHook(enable) {
    printHookActive = Boolean(enable);
    if (printHookActive && !origPrint && typeof window.print === 'function') {
      origPrint = window.print;
      try {
        window.print = function () {
          if (printHookActive) {
            try {
              window.postMessage({ type: 'GW_REC_PRINT_CALLED' }, ORIGIN);
            } catch (e) { /* ignore */ }
          }
          return origPrint.apply(this, arguments);
        };
      } catch (e) { /* ignore if non-writable */ }
    }
  }

  function detectFrameworks() {
    const fw = {};
    try {
      if (window.jQuery) fw.jquery = (window.jQuery.fn && window.jQuery.fn.jquery) || true;
    } catch (e) { /* ignore */ }
    try {
      if (window.kendo) fw.kendo = window.kendo.version || true;
    } catch (e) { /* ignore */ }
    try {
      if (typeof window.$find === 'function' || window.Telerik || (window.Sys && window.Sys.Application)) {
        fw.telerikOrAjaxControlToolkit = true;
      }
    } catch (e) { /* ignore */ }
    try {
      if (window.CKEDITOR) {
        fw.ckeditor4 = {
          version: window.CKEDITOR.version || true,
          instanceNames: Object.keys(window.CKEDITOR.instances || {}).slice(0, 20),
        };
      }
    } catch (e) { /* ignore */ }
    try {
      if (document.querySelector('.ck-editor, .ck-content')) fw.ckeditor5 = true;
    } catch (e) { /* ignore */ }
    try {
      if (window.tinymce) {
        fw.tinymce = {
          editorIds: (window.tinymce.editors || []).map((ed) => ed && ed.id).filter(Boolean).slice(0, 20),
        };
      }
    } catch (e) { /* ignore */ }
    try {
      if (typeof window.__doPostBack === 'function' || document.getElementById('__VIEWSTATE')) {
        fw.aspnetWebForms = true;
      }
    } catch (e) { /* ignore */ }
    try {
      if (window.Ext && window.Ext.version) fw.extjs = String(window.Ext.version);
    } catch (e) { /* ignore */ }
    try {
      if (window.jQuery && window.jQuery.fn && window.jQuery.fn.datagrid) fw.easyui = true;
    } catch (e) { /* ignore */ }
    try {
      if (window.Vue || document.querySelector('[data-v-app]')) fw.vue = true;
      if (window.React || document.querySelector('[data-reactroot]')) fw.react = true;
      if (window.angular || document.querySelector('[ng-version]')) fw.angular = true;
    } catch (e) { /* ignore */ }
    return fw;
  }

  function collectKendoSchemas() {
    const out = { dropDowns: [], grids: [], tempStorageKeys: [] };
    const $ = window.jQuery || window.$;

    // 1. Kendo DropDownList / ComboBox 選項代碼（只取鍵值結構與去識別化短標籤）
    try {
      if ($ && window.kendo) {
        const nodes = document.querySelectorAll('select, input[data-role="dropdownlist"], input[data-role="combobox"]');
        for (const el of nodes) {
          if (out.dropDowns.length >= 25) break;
          if (el.type === 'password' || el.closest('#gw-rec-floating-bar')) continue;
          const ddl = $(el).data('kendoDropDownList') || $(el).data('kendoComboBox');
          if (!ddl) continue;
          const valField = (ddl.options && ddl.options.dataValueField) || 'value';
          const textField = (ddl.options && ddl.options.dataTextField) || 'text';
          const rawItems = (ddl.dataSource && typeof ddl.dataSource.data === 'function')
            ? (ddl.dataSource.data() || [])
            : [];
          // 只保留系統代碼選單，以及 preview.htm 內的短列印格式選單（函／函稿／簽）。
          const isPreview = /\/file_system\/docnet\/dialog\/preview\.htm$/i.test(String(location.pathname || ''));
          const allowed = /DecisionType|^ApplyMonitorItem$/i.test(el.id || '')
            || (isPreview && /^ctlFormatList$/i.test(el.id || ''));
          const items = (allowed ? Array.prototype.slice.call(rawItems, 0, 40) : []).map((it) => {
            if (it && typeof it === 'object') {
              return {
                value: safeShortText(it[valField], 24),
                text: safeShortText(it[textField], 20),
              };
            }
            return { value: safeShortText(it, 24), text: safeShortText(it, 20) };
          });
          out.dropDowns.push({
            id: safeShortText(el.id, 64),
            name: safeShortText(el.getAttribute('name'), 48),
            dataSpeedId: safeShortText(el.getAttribute('data-speed-id'), 48),
            hasOptionLabel: Boolean(ddl.options && ddl.options.optionLabel),
            itemCount: rawItems.length,
            items,
          });
        }
      }
    } catch (e) { /* ignore */ }

    // 2. Kendo Grid 欄位結構（絕不讀取資料列實際公文內容）
    try {
      if ($ && window.kendo) {
        const gridEls = document.querySelectorAll('[data-role="grid"], .k-grid');
        const seen = new Set();
        for (const el of gridEls) {
          if (out.grids.length >= 10) break;
          const grid = $(el).data('kendoGrid');
          if (!grid || seen.has(grid)) continue;
          seen.add(grid);
          const cols = (grid.columns || []).slice(0, 40).map((c) => ({
            field: c && c.field ? String(c.field).slice(0, 48) : '',
            title: safeShortText(c && c.title, 20),
            hidden: Boolean(c && c.hidden),
            locked: Boolean(c && c.locked),
          }));
          const sampleKeys = [];
          try {
            const ds = grid.dataSource && typeof grid.dataSource.data === 'function' ? grid.dataSource.data() : null;
            if (ds && ds.length > 0 && ds[0]) {
              const first = typeof ds[0].toJSON === 'function' ? ds[0].toJSON() : ds[0];
              if (first && typeof first === 'object') {
                for (const k of Object.keys(first).slice(0, 40)) sampleKeys.push(k);
              }
            }
          } catch (e) { /* ignore */ }
          out.grids.push({
            id: safeShortText(el.id, 64),
            rowCount: (grid.dataSource && typeof grid.dataSource.total === 'function')
              ? Number(grid.dataSource.total() || 0)
              : 0,
            columns: cols,
            dataItemKeys: sampleKeys,
          });
        }
      }
    } catch (e) { /* ignore */ }

    // 3. #tempStorage JSON 鍵名結構（僅列鍵名，絕不輸出文號或承辦人值）
    try {
      const ts = document.getElementById('tempStorage');
      if (ts && ts.type !== 'password') {
        const raw = (ts.textContent || ts.value || '').trim();
        if (raw) {
          const outer = JSON.parse(raw);
          const keys = Object.keys(outer || {}).slice(0, 20);
          let nestedKeys = [];
          if (outer) {
            const inner = typeof outer.data === 'string' ? JSON.parse(outer.data) : (outer.data || outer);
            nestedKeys = Object.keys(inner || {}).slice(0, 20);
            if (inner && inner.EditorKeyInfo && typeof inner.EditorKeyInfo === 'object') {
              out.editorKeyInfoKeys = Object.keys(inner.EditorKeyInfo).slice(0, 20);
            }
          }
          out.tempStorageKeys = keys;
          if (nestedKeys.length) out.tempStorageDataKeys = nestedKeys;
        }
      }
    } catch (e) { /* ignore */ }

    return out;
  }

  function inspectMarkedElement(probeToken) {
    const out = { kendoWidgets: [], telerikControl: null, ckeditorInstance: null };
    if (!probeToken) return out;
    const selector = `[data-gw-rec-probe="${String(probeToken).replace(/[^a-zA-Z0-9_-]/g, '')}"]`;
    const el = document.querySelector(selector);
    if (!el) return out;

    try { el.removeAttribute('data-gw-rec-probe'); } catch (e) { /* ignore */ }
    if (String(el.type || '').toLowerCase() === 'password') return out;

    try {
      const $ = window.jQuery;
      if ($ && typeof $.fn === 'object') {
        let cur = el;
        for (let depth = 0; depth < 4 && cur; depth++) {
          const data = $(cur).data();
          if (data && typeof data === 'object') {
            for (const key of Object.keys(data)) {
              if (/^kendo[A-Z]/.test(key) && !out.kendoWidgets.includes(key)) {
                out.kendoWidgets.push(key);
              }
            }
          }
          cur = cur.parentElement;
        }
      }
    } catch (e) { /* ignore */ }

    try {
      if (typeof window.$find === 'function') {
        let cur = el;
        for (let depth = 0; depth < 4 && cur; depth++) {
          if (cur.id) {
            const ctrl = window.$find(cur.id);
            if (ctrl) {
              const typeName = (ctrl.constructor && ctrl.constructor.__typeName)
                || (ctrl.get_id ? 'AjaxControl' : 'UnknownControl');
              out.telerikControl = { id: cur.id, type: String(typeName).slice(0, 80) };
              break;
            }
          }
          cur = cur.parentElement;
        }
      }
    } catch (e) { /* ignore */ }

    try {
      if (window.CKEDITOR && window.CKEDITOR.instances) {
        const ckeWrap = el.closest && el.closest('[id^="cke_"]');
        if (ckeWrap && ckeWrap.id) {
          const instName = ckeWrap.id.replace(/^cke_/, '');
          if (window.CKEDITOR.instances[instName]) {
            out.ckeditorInstance = instName;
          }
        }
      }
    } catch (e) { /* ignore */ }

    return out;
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || ev.origin !== ORIGIN || !ev.data || typeof ev.data !== 'object') return;
    if (ev.data.type === 'GW_REC_SET_PRINT_HOOK') {
      ensurePrintHook(Boolean(ev.data.active));
      return;
    }
    if (ev.data.type === 'GW_REC_PROBE_REQ') {
      const reqId = ev.data.reqId;
      const result = {
        frameworks: ev.data.includeFrameworks ? detectFrameworks() : undefined,
        kendoSchemas: ev.data.includeKendoSchemas ? collectKendoSchemas() : undefined,
        elementInfo: ev.data.probeToken ? inspectMarkedElement(ev.data.probeToken) : undefined,
      };
      try {
        window.postMessage({ type: 'GW_REC_PROBE_RES', reqId, result }, ORIGIN);
      } catch (e) { /* ignore */ }
    }
  });
})();
