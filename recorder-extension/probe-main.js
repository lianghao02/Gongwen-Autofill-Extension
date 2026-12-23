/*
 * 頁面世界（MAIN world）唯讀偵測腳本：
 * 僅在收到隔離世界（content.js）的 postMessage 請求時，回報前端框架與目標元素的 UI 元件型別
 * （例如 Kendo UI、Telerik RadControls、CKEditor、TinyMCE、ASP.NET WebForms）。
 * 絕不讀取或回傳任何公文文字或欄位輸入值。
 */
(function () {
  'use strict';
  if (window.__gwRecProbeMain) return;
  window.__gwRecProbeMain = true;

  let printHookActive = false;
  let origPrint = null;

  function ensurePrintHook(enable) {
    printHookActive = Boolean(enable);
    if (printHookActive && !origPrint && typeof window.print === 'function') {
      origPrint = window.print;
      try {
        window.print = function () {
          if (printHookActive) {
            try {
              window.postMessage({ type: 'GW_REC_PRINT_CALLED' }, '*');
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
      if (window.jQuery) {
        fw.jquery = (window.jQuery.fn && window.jQuery.fn.jquery) || true;
      }
    } catch (e) { /* ignore */ }
    try {
      if (window.kendo) {
        fw.kendo = window.kendo.version || true;
      }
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
      if (document.querySelector('.ck-editor, .ck-content')) {
        fw.ckeditor5 = true;
      }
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

  function inspectMarkedElement() {
    const out = { kendoWidgets: [], telerikControl: null, ckeditorInstance: null };
    const el = document.querySelector('[data-gw-rec-probe="1"]');
    if (!el) return out;

    try {
      el.removeAttribute('data-gw-rec-probe');
    } catch (e) { /* ignore */ }

    // 1. 檢查 Kendo UI widget（從自身往上找最多 4 層）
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

    // 2. 檢查 Telerik / ASP.NET AJAX $find()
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

    // 3. 檢查是否在 CKEditor 4 容器內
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
    if (ev.source !== window || !ev.data || typeof ev.data !== 'object') return;
    if (ev.data.type === 'GW_REC_SET_PRINT_HOOK') {
      ensurePrintHook(Boolean(ev.data.active));
      return;
    }
    if (ev.data.type === 'GW_REC_PROBE_REQ') {
      const reqId = ev.data.reqId;
      const result = {
        frameworks: ev.data.includeFrameworks ? detectFrameworks() : undefined,
        elementInfo: ev.data.inspectMarked ? inspectMarkedElement() : undefined,
      };
      try {
        window.postMessage({ type: 'GW_REC_PROBE_RES', reqId, result }, '*');
      } catch (e) { /* ignore */ }
    }
  });
})();
