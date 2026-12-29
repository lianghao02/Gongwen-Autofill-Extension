/*
 * SPEED30 清單頁（/SPEED30/）與專案管制申請單報表預覽頁（/SPEED30/ReportViewer/PreviewReport/*）
 * 頁面世界（MAIN world）自動化引擎
 *
 * 實證 DOM 對應（edoc.tnpd.gov.tw）：
 *  - 專案管制申請表單（一般公文轉專案）：
 *    #Paper（紙本簽核）、#ApplyMonitorItem（Kendo DropDownList，如「非刑事類一般專案管制(30日曆天)」）、
 *    #ApplicationDays（變更後限辦天數）、#ApplicationDeadline（變更後限辦日期 YYY/MM/DD）、
 *    #Reasons1 ~ #Reasons6 / #ReasonsZ（申請事由核取方塊）、#ApplyDescription（申請原因）、
 *    #PlanWorkItemGrid（預定工作事項：#todo-PasswordPeriod 新增/儲存、#PlanWorkItemDesc、
 *      input[name="PlanWorkDateTimeStart"]、input[name="PlanWorkDateTimeEnd"]）、
 *    #ApplyProjectControl（最終「申請」按鈕——最保守護欄絕不自動點擊！）
 *  - 專案管制申請單報表預覽（DevExpress ReportViewer）：
 *    #Ribbon_T0G0I0（列印）、#Ribbon_T0G1I0（儲存至檔案）、#Ribbon_PM_DXI0_T（PDF）
 */
(function (root) {
  'use strict';

  const IS_BROWSER = typeof window !== 'undefined' && typeof document !== 'undefined';
  function isSpeed30ListPath(pathname) {
    const p = String(pathname || '');
    return /^\/speed30(?:\/|$)/i.test(p) && !/^\/speed30\/superdesk\/superdesk\/eic/i.test(p);
  }
  const IS_TNPD_HOST = IS_BROWSER && String((window.location && window.location.hostname) || '').toLowerCase() === 'edoc.tnpd.gov.tw';
  if (IS_BROWSER && IS_TNPD_HOST && !isSpeed30ListPath(window.location && window.location.pathname)) return;
  if (IS_BROWSER && window.__gwSpeed30Main) return;
  if (IS_BROWSER) window.__gwSpeed30Main = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- 去識別化執行追蹤 LOG（僅記步驟、毫秒耗時、元件狀態與選項數，絕不記文號、主旨或人名） ----------
  let lastRunLog = [];
  let runLogT0 = 0;
  function resetRunLog(action, meta = {}) {
    runLogT0 = Date.now();
    lastRunLog = [{ ms: 0, step: `start:${action}`, ...meta }];
  }
  function logRunStep(step, meta = {}) {
    if (lastRunLog.length >= 80) return;
    lastRunLog.push({ ms: runLogT0 ? (Date.now() - runLogT0) : 0, step, ...meta });
  }
  function snapshotSpeed30StateSafe(doc) {
    if (!doc) return { hasDoc: false };
    const gridEl = getToDoGridElement(doc);
    const grid = getKendoGridInstance(doc, gridEl);
    const dsTotal = (grid && grid.dataSource && typeof grid.dataSource.total === 'function')
      ? Number(grid.dataSource.total() || 0)
      : null;
    const decSel = doc.getElementById('DecisionType');
    const decWrap = decSel && (decSel.closest?.('.k-window, .modal, .form-box') || decSel);
    const hasArchiveModal = Boolean(decSel && isVisible(decWrap));
    const unitSel = doc.getElementById('DecisionDecisionUnitId');
    const userSel = doc.getElementById('DecisionUserId');
    const qtyEl = doc.getElementById('Quantity');
    const clsSel = doc.getElementById('ClassificationNumberIdentityList');
    const fldSel = doc.getElementById('FolderNumber');
    const qtyNum = Number(cleanCellText(qtyEl && qtyEl.value));
    const hasExtModal = Boolean(doc.getElementById('ApplyMonitorItem') || doc.getElementById('ApplyProjectControl'));
    return {
      path: String((doc.location && doc.location.pathname) || ''),
      hasGrid: Boolean(gridEl),
      gridTotal: dsTotal,
      hasArchiveModal,
      decisionTypeVal: hasArchiveModal ? String((getKendoDropDownWidget(doc, decSel)?.value?.() ?? decSel.value) || '').trim() : '',
      unitOptCount: hasArchiveModal && unitSel ? listDropDownEntries(doc, unitSel).length : 0,
      unitSelected: hasArchiveModal && unitSel ? Boolean(readDropDownSelectedText(doc, unitSel)) : false,
      userOptCount: hasArchiveModal && userSel ? listDropDownEntries(doc, userSel).length : 0,
      userSelected: hasArchiveModal && userSel ? Boolean(readDropDownSelectedText(doc, userSel)) : false,
      quantityValid: hasArchiveModal && qtyEl ? (Number.isInteger(qtyNum) && qtyNum >= 1) : false,
      classOptCount: hasArchiveModal && clsSel && clsSel.options ? clsSel.options.length : 0,
      folderOptCount: hasArchiveModal && fldSel && fldSel.options ? fldSel.options.length : 0,
      hasExtModal,
      extModal: hasExtModal ? inspectExtModalSafe(doc) : null,
      hasPin: Boolean(hasPinGuard(doc)),
    };
  }

  function formatRocSlash(dateObj) {
    const rocY = dateObj.getFullYear() - 1911;
    const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
    const dd = String(dateObj.getDate()).padStart(2, '0');
    return `${String(rocY).padStart(3, '0')}/${mm}/${dd}`;
  }

  // 民國年 YYY/MM/DD（或西元 YYYY/MM/DD）安全轉為本地西元 Date 物件
  // 防止將民國年字串直接塞入 Kendo DatePicker / DataSource 後再被減一次 1911 變成負數年（如 -1797/12/23）
  function parseRocSlashToDate(raw) {
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
    const str = String(raw || '').trim();
    const m = str.match(/^(\d{2,4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
    if (!m) return null;
    const rawYear = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const day = parseInt(m[3], 10);
    if (!Number.isFinite(rawYear) || month < 1 || month > 12 || day < 1 || day > 31) return null;
    if (rawYear === 0 || (rawYear > 999 && rawYear <= 1911) || rawYear > 2910) return null;
    const adYear = rawYear < 1911 ? rawYear + 1911 : rawYear;
    const dt = new Date(adYear, month - 1, day);
    dt.setFullYear(adYear);
    // 嚴格驗證未發生月底自動進位（例如拒絕 115/02/31 變 3 月）
    if (dt.getFullYear() !== adYear || dt.getMonth() !== month - 1 || dt.getDate() !== day) return null;
    return dt;
  }

  function computeTargetDate(days = 7, baseDate = new Date()) {
    const n = Number(days);
    const add = Number.isFinite(n) ? Math.min(180, Math.max(0, Math.round(n))) : 7;
    const d = new Date(baseDate.getTime() + add * 86400000);
    return {
      days: add,
      todayRocSlash: formatRocSlash(baseDate),
      rocSlash: formatRocSlash(d),
      iso: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    };
  }

  function isVisible(el) {
    if (!el) return false;
    try {
      if (typeof el.getClientRects === 'function' && !el.getClientRects().length) return false;
      const win = el.ownerDocument && el.ownerDocument.defaultView;
      if (win && typeof win.getComputedStyle === 'function') {
        const cs = win.getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
      }
      return true;
    } catch (e) {
      return true;
    }
  }

  let currentRunToken = 0;
  function isAborted(opts) {
    return !!(opts && typeof opts.runToken === 'number' && opts.runToken !== currentRunToken);
  }
  function assertNotAborted(opts) {
    if (isAborted(opts)) throw new Error('作業已因逾時或中止而取消');
  }

  const PIN_TITLE = /憑證|密碼|PIN\s*碼|\bPIN\b|讀卡機|HiPKI/i;
  function hasPinGuard(doc) {
    const visited = new Set();
    const scanDoc = (d, depth) => {
      if (!d || depth > 7 || visited.has(d)) return '';
      visited.add(d);
      try {
        const title = String(d.title || '');
        if (PIN_TITLE.test(title)) {
          return '偵測到憑證簽章視窗，已依安全護欄中止自動填入，請人工親自操作。';
        }
        const modalTitles = [...(d.querySelectorAll ? d.querySelectorAll('.k-window-title, .modal-title, .ui-dialog-title') : [])];
        if (modalTitles.some((t) => isVisible(t) && PIN_TITLE.test(String(t.textContent || '')))) {
          return '偵測到憑證簽章對話窗，已依安全護欄中止自動填入，請人工親自操作。';
        }
        const pw = [...(d.querySelectorAll ? d.querySelectorAll('input[type="password"]') : [])].find((el) => isVisible(el));
        if (pw) return '偵測到密碼或自然人憑證 PIN 碼輸入框，已依安全護欄中止自動填入。';
        const win = d.defaultView;
        const len = (win && win.frames) ? win.frames.length : 0;
        for (let i = 0; i < len; i++) {
          try {
            const sub = win.frames[i] && win.frames[i].document;
            const hit = scanDoc(sub, depth + 1);
            if (hit) return hit;
          } catch (e) { /* 跨網域略過 */ }
        }
      } catch (e) {
        return '無法檢查憑證或密碼視窗，已停止操作。';
      }
      return '';
    };
    return scanDoc(doc, 0);
  }

  function createPinGuardError(msg) {
    const err = new Error(msg || '偵測到憑證或密碼視窗，已停止操作。');
    err.pinGuard = true;
    return err;
  }

  function setFieldValue(el, val) {
    if (!el) return false;
    if (String(el.type || '').toLowerCase() === 'password') return false;
    const str = String(val == null ? '' : val);
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    try {
      el.focus && el.focus();
      const proto = el.tagName === 'TEXTAREA'
        ? (win && win.HTMLTextAreaElement && win.HTMLTextAreaElement.prototype)
        : (win && win.HTMLInputElement && win.HTMLInputElement.prototype);
      const desc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && typeof desc.set === 'function') desc.set.call(el, str);
      else el.value = str;
      const Ev = (win && win.Event) || Event;
      el.dispatchEvent(new Ev('input', { bubbles: true }));
      el.dispatchEvent(new Ev('change', { bubbles: true }));
      el.dispatchEvent(new Ev('blur', { bubbles: true }));
      return true;
    } catch (e) {
      el.value = str;
      return true;
    }
  }

  function highlightGuard(doc, btn, text) {
    if (!doc || !btn) return;
    try {
      btn.style.outline = '4px solid #dc2626';
      btn.style.outlineOffset = '2px';
      btn.style.boxShadow = '0 0 0 6px rgba(220, 38, 38, .28)';
      if (typeof btn.scrollIntoView === 'function') btn.scrollIntoView({ block: 'center', inline: 'center' });
      let tip = doc.getElementById('gw-ext-guard-tip');
      if (!tip && doc.body) {
        tip = doc.createElement('div');
        tip.id = 'gw-ext-guard-tip';
        tip.style.cssText = 'position:fixed;left:18px;bottom:18px;z-index:2147483600;max-width:360px;padding:10px 12px;border-radius:10px;background:#7f1d1d;color:#fff;border:2px solid #fca5a5;font:700 13px/1.5 "Microsoft JhengHei",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);cursor:pointer;';
        tip.title = '點擊關閉提示';
        tip.addEventListener && tip.addEventListener('click', () => { try { tip.remove(); } catch (e) { /* ignore */ } });
        doc.body.appendChild(tip);
      }
      if (tip) tip.textContent = `${text}（點此關閉）`;
    } catch (e) { /* ignore */ }
  }

  async function selectMonitorItem(doc, keyword, opts = null) {
    const kw = String(keyword || '').trim();
    const sel = doc.getElementById('ApplyMonitorItem');
    if (!sel || !kw) return '';

    const win = doc.defaultView || (IS_BROWSER ? window : null);
    const $ = win && (win.jQuery || win.$);
    if ($ && typeof $(sel).data === 'function') {
      const ddl = $(sel).data('kendoDropDownList');
      if (ddl && ddl.dataSource) {
        const waitEnd = Date.now() + 1500;
        let items = typeof ddl.dataSource.data === 'function' ? ddl.dataSource.data() : [];
        while ((!items || !items.length) && Date.now() < waitEnd) {
          assertNotAborted(opts);
          await sleep(120);
          items = typeof ddl.dataSource.data === 'function' ? ddl.dataSource.data() : [];
        }
        let matchedIdx = -1;
        let matchedText = '';
        let matchedVal = undefined;
        const valField = (ddl.options && ddl.options.dataValueField) || 'Value';
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          const txt = String((it && (it.Text || it.text || it.Name || it.name || it)) || '').trim();
          if (txt && txt.includes(kw)) {
            matchedIdx = i;
            matchedText = txt;
            if (it && typeof it === 'object') {
              matchedVal = it[valField] !== undefined ? it[valField] : (it.value !== undefined ? it.value : it.Value);
            }
            break;
          }
        }
        if (matchedIdx >= 0) {
          assertNotAborted(opts);
          const guard = hasPinGuard(doc);
          if (guard) throw createPinGuardError(guard);
          if (matchedVal !== undefined && typeof ddl.value === 'function') {
            ddl.value(matchedVal);
          } else {
            const hasOptionLabel = Boolean(ddl.options && ddl.options.optionLabel);
            ddl.select(hasOptionLabel ? matchedIdx + 1 : matchedIdx);
          }
          ddl.trigger && ddl.trigger('change');
          $(sel).trigger && $(sel).trigger('change');
          return matchedText;
        }
      }
    }

    assertNotAborted(opts);
    const guard = hasPinGuard(doc);
    if (guard) throw createPinGuardError(guard);
    // 備援：原生 <select> options 比對
    if (sel.options && sel.options.length) {
      for (let i = 0; i < sel.options.length; i++) {
        const txt = String(sel.options[i].textContent || '').trim();
        if (txt.includes(kw)) {
          sel.selectedIndex = i;
          sel.value = sel.options[i].value;
          const Ev = (win && win.Event) || Event;
          sel.dispatchEvent(new Ev('change', { bubbles: true }));
          return txt;
        }
      }
    }
    return '';
  }

  function setDatePickerValue(inp, rocStr, adDate, $) {
    if (!adDate || !/^\d{3}\/\d{2}\/\d{2}$/.test(rocStr) || !setFieldValue(inp, rocStr)) return false;
    const widget = $ && $(inp);
    widget?.trigger?.('change');
    const dp = widget?.data?.('kendoDatePicker') || widget?.data?.('kendoDateTimePicker');
    if (typeof dp?.value === 'function') {
      const cur = parseRocSlashToDate(dp.value());
      if (!cur || formatRocSlash(cur) !== rocStr) {
        dp.value(adDate);
        dp.trigger?.('change');
      }
    }
    if (inp.value !== rocStr) setFieldValue(inp, rocStr);
    return inp.value === rocStr;
  }

  function getExtModalRoot(doc) {
    if (!doc) return null;
    const anchor = doc.getElementById('ApplyProjectControl')
      || doc.getElementById('ApplyMonitorItem')
      || doc.getElementById('ApplyDescription');
    if (!anchor) return doc;
    try {
      if (typeof anchor.closest === 'function') {
        const rootEl = anchor.closest('.k-window, .modal-dialog, .modal, .k-window-content, form');
        if (rootEl) return rootEl;
      }
    } catch (e) { /* ignore */ }
    return doc;
  }

  function findPlanActionButton(doc, modalRoot, labelRe, legacySelector) {
    const scope = (modalRoot && typeof modalRoot.querySelectorAll === 'function') ? modalRoot : doc;
    const matchText = (el) => {
      if (!el) return false;
      const txt = String(el.textContent || el.value || '').replace(/\s+/g, '');
      return labelRe.test(txt);
    };
    const pickVisibleFrom = (rootNode) => {
      if (!rootNode || typeof rootNode.querySelectorAll !== 'function') return null;
      const list = [...rootNode.querySelectorAll('a, button, input[type="button"], input[type="submit"]')];
      return list.find((el) => isVisible(el) && matchText(el)) || null;
    };

    if (scope && scope !== doc) {
      const inModal = pickVisibleFrom(scope);
      if (inModal) return { el: inModal, via: 'modal_text' };
    }
    const legacyEl = doc.querySelector ? doc.querySelector(legacySelector) : null;
    if (legacyEl && matchText(legacyEl) && isVisible(legacyEl)) return { el: legacyEl, via: 'legacy_sel' };
    const legacyList = doc.querySelectorAll ? [...doc.querySelectorAll('#todo-PasswordPeriod a, #todo-PasswordPeriod button')] : [];
    const legacyText = legacyList.find((el) => isVisible(el) && matchText(el));
    if (legacyText) return { el: legacyText, via: 'legacy_text' };
    const inDoc = pickVisibleFrom(doc);
    if (inDoc) return { el: inDoc, via: 'doc_text' };
    return { el: null, via: 'none' };
  }

  function findPlanGridElement(doc, modalRoot) {
    const pickGrid = (rootNode) => {
      if (!rootNode) return null;
      if (typeof rootNode.querySelectorAll === 'function') {
        const byId = [...rootNode.querySelectorAll('#PlanWorkItemGrid')];
        const visId = byId.find((el) => isVisible(el));
        if (visId) return visId;
        const grids = [...rootNode.querySelectorAll('[data-role="grid"], .k-grid')];
        const byHeader = grids.find((g) => {
          if (!isVisible(g)) return false;
          const ths = g.querySelectorAll ? [...g.querySelectorAll('th')] : [];
          return ths.some((th) => /預定工作事項/.test(String(th.textContent || '')));
        });
        if (byHeader) return byHeader;
      }
      return null;
    };
    if (modalRoot && modalRoot !== doc) {
      const inModal = pickGrid(modalRoot);
      if (inModal) return inModal;
    }
    return pickGrid(doc) || (doc.getElementById ? doc.getElementById('PlanWorkItemGrid') : null);
  }

  function isEditableVisiblePlanInput(el) {
    if (!el) return false;
    const t = String(el.type || '').toLowerCase();
    if (t === 'hidden' || t === 'button' || t === 'submit') return false;
    return isVisible(el);
  }

  function findPlanInputs(doc, modalRoot) {
    const pick = (selList, idFallback) => {
      const scopes = (modalRoot && modalRoot !== doc && typeof modalRoot.querySelectorAll === 'function')
        ? [modalRoot, doc]
        : [doc];
      for (const sc of scopes) {
        if (typeof sc.querySelectorAll === 'function') {
          for (const sel of selList) {
            const list = [...sc.querySelectorAll(sel)];
            const vis = list.find((el) => isEditableVisiblePlanInput(el));
            if (vis) return vis;
          }
        }
      }
      if (idFallback && typeof doc.getElementById === 'function') {
        const byId = doc.getElementById(idFallback);
        if (isEditableVisiblePlanInput(byId)) return byId;
      }
      for (const sel of selList) {
        if (typeof doc.querySelector === 'function') {
          const el = doc.querySelector(sel);
          if (isEditableVisiblePlanInput(el)) return el;
        }
      }
      return null;
    };
    return {
      descInp: pick(['#PlanWorkItemDesc', 'input[name="PlanWorkItemDesc"]', 'textarea[name="PlanWorkItemDesc"]'], 'PlanWorkItemDesc'),
      startInp: pick(['input[name="PlanWorkDateTimeStart"]', '#PlanWorkDateTimeStart'], 'PlanWorkDateTimeStart'),
      endInp: pick(['input[name="PlanWorkDateTimeEnd"]', '#PlanWorkDateTimeEnd'], 'PlanWorkDateTimeEnd'),
    };
  }

  function inspectExtModalSafe(doc) {
    if (!doc) return null;
    const modalRoot = getExtModalRoot(doc);
    const addFound = findPlanActionButton(doc, modalRoot, /新增預定工作事項/, '#todo-PasswordPeriod > a.btn.btn-default');
    const saveFound = findPlanActionButton(doc, modalRoot, /儲存預定工作事項/, '#todo-PasswordPeriod > a.btn.btn-primary');
    const gridEl = findPlanGridElement(doc, modalRoot);
    const grid = getKendoGridInstance(doc, gridEl);
    const inputs = findPlanInputs(doc, modalRoot);
    const countHidden = (sel) => {
      if (!doc.querySelectorAll) return 0;
      return [...doc.querySelectorAll(sel)].filter((el) => !isEditableVisiblePlanInput(el)).length;
    };
    const ds = grid && grid.dataSource;
    const fields = (ds && ds.options && ds.options.schema && ds.options.schema.model && ds.options.schema.model.fields) || {};
    const tbodyRows = (gridEl && typeof gridEl.querySelectorAll === 'function')
      ? (gridEl.querySelectorAll('.k-grid-content tbody tr:not(.k-grouping-row)').length
        || gridEl.querySelectorAll('tbody tr:not(.k-grouping-row)').length)
      : 0;
    const editableRaw = grid && grid.options ? grid.options.editable : undefined;
    const editableMode = typeof editableRaw === 'object' && editableRaw
      ? String(editableRaw.mode || 'object')
      : String(editableRaw == null ? '' : editableRaw);
    const candidateGrids = (modalRoot && typeof modalRoot.querySelectorAll === 'function')
      ? [...modalRoot.querySelectorAll('[data-role="grid"], .k-grid')].map((g) => String(g.id || '(no-id)')).slice(0, 5)
      : [];
    return {
      addBtn: {
        found: Boolean(addFound.el),
        via: addFound.via,
        tag: addFound.el ? String(addFound.el.tagName || '') : '',
        id: addFound.el ? String(addFound.el.id || '') : '',
        parentId: (addFound.el && addFound.el.parentElement) ? String(addFound.el.parentElement.id || '') : '',
        visible: Boolean(addFound.el && isVisible(addFound.el)),
        disabled: Boolean(addFound.el && (addFound.el.disabled || (addFound.el.classList && addFound.el.classList.contains('k-state-disabled')))),
      },
      saveBtn: {
        found: Boolean(saveFound.el),
        via: saveFound.via,
        visible: Boolean(saveFound.el && isVisible(saveFound.el)),
      },
      grid: {
        found: Boolean(gridEl),
        id: gridEl ? String(gridEl.id || '') : '',
        hasKendoGrid: Boolean(grid),
        editable: editableMode,
        dsCount: (ds && typeof ds.data === 'function') ? ds.data().length : null,
        tbodyRows,
        schemaFields: Object.keys(fields).slice(0, 8),
      },
      inputs: {
        desc: Boolean(inputs.descInp),
        start: Boolean(inputs.startInp),
        end: Boolean(inputs.endInp),
      },
      hiddenInputs: {
        desc: countHidden('#PlanWorkItemDesc, input[name="PlanWorkItemDesc"], textarea[name="PlanWorkItemDesc"]'),
        start: countHidden('input[name="PlanWorkDateTimeStart"], #PlanWorkDateTimeStart'),
        end: countHidden('input[name="PlanWorkDateTimeEnd"], #PlanWorkDateTimeEnd'),
      },
      candidateGrids,
    };
  }

  function findPlanRowBlankDescCell(gridEl) {
    if (!gridEl || typeof gridEl.querySelectorAll !== 'function') return null;
    const ths = [...gridEl.querySelectorAll('thead th')];
    let descColIdx = ths.findIndex((th) => /預定工作事項/.test(String(th.textContent || '')));
    const contentTrs = [...gridEl.querySelectorAll('.k-grid-content tbody tr:not(.k-grouping-row)')];
    const trs = contentTrs.length ? contentTrs : [...gridEl.querySelectorAll('tbody tr:not(.k-grouping-row)')];
    for (let i = trs.length - 1; i >= 0; i--) {
      const tr = trs[i];
      const tds = [...tr.querySelectorAll('td')];
      if (!tds.length) continue;
      const idx = (descColIdx >= 0 && descColIdx < tds.length) ? descColIdx : (tds.length >= 5 ? 2 : -1);
      if (idx < 0 || idx + 2 >= tds.length) continue;
      const dTxt = String(tds[idx].textContent || '').trim();
      const sTxt = String(tds[idx + 1].textContent || '').trim();
      const eTxt = String(tds[idx + 2].textContent || '').trim();
      if (!dTxt && !sTxt && !eTxt) {
        return { tr, descTd: tds[idx], startTd: tds[idx + 1], endTd: tds[idx + 2], cellIdx: idx, rowCount: trs.length };
      }
    }
    return null;
  }

  async function waitForCellInput(doc, td, specificSelectors, timeoutMs = 700, opts = null) {
    const start = Date.now();
    const pick = () => {
      if (td && typeof td.querySelectorAll === 'function') {
        const insideList = [...td.querySelectorAll('input, textarea')];
        const insideVis = insideList.find((el) => isEditableVisiblePlanInput(el));
        if (insideVis) return insideVis;
      } else if (td && typeof td.querySelector === 'function') {
        const inside = td.querySelector('input:not([type="hidden"]):not([type="button"]):not([type="submit"]), textarea');
        if (isEditableVisiblePlanInput(inside)) return inside;
      }
      for (const sel of specificSelectors) {
        if (typeof doc.querySelectorAll === 'function') {
          const vis = [...doc.querySelectorAll(sel)].find((el) => isEditableVisiblePlanInput(el));
          if (vis) return vis;
        } else if (typeof doc.querySelector === 'function') {
          const el = doc.querySelector(sel);
          if (isEditableVisiblePlanInput(el)) return el;
        }
      }
      return null;
    };
    while (Date.now() - start <= timeoutMs) {
      assertNotAborted(opts);
      const found = pick();
      if (found) return found;
      await sleep(70);
    }
    return pick();
  }

  async function openGridCellForEdit(grid, td, $) {
    if (!td) return;
    if (grid && typeof grid.editCell === 'function') {
      try {
        grid.editCell($ ? $(td) : td);
      } catch (e) { /* ignore */ }
    }
    await sleep(60);
    const hasInp = td.querySelector && td.querySelector('input:not([type="hidden"]):not([type="button"]), textarea');
    if (!hasInp && typeof td.click === 'function') {
      try { td.click(); } catch (e) { /* ignore */ }
    }
  }

  async function waitForPlanInputs(doc, timeoutMs = 1500, opts = null, modalRoot = null) {
    const start = Date.now();
    let firstInCellSeenAt = 0;
    let blankRowSeenAt = 0;
    while (Date.now() - start <= timeoutMs) {
      assertNotAborted(opts);
      const found = findPlanInputs(doc, modalRoot);
      if (found.descInp && found.startInp && found.endInp) return found;
      // Kendo Grid incell 模式點新增後只展開單一儲存格（#PlanWorkItemDesc），短暫確認非 inline 後即返回進入逐格填寫
      const descTd = found.descInp && typeof found.descInp.closest === 'function' ? found.descInp.closest('td') : null;
      const descTr = descTd && typeof descTd.closest === 'function' ? descTd.closest('tr') : null;
      if (found.descInp && descTr && !found.startInp && !found.endInp) {
        if (!firstInCellSeenAt) firstInCellSeenAt = Date.now();
        else if (Date.now() - firstInCellSeenAt >= 240) return found;
      } else if (!found.descInp && !found.startInp && !found.endInp) {
        const g = findPlanGridElement(doc, modalRoot);
        if (findPlanRowBlankDescCell(g)) {
          if (!blankRowSeenAt) blankRowSeenAt = Date.now();
          else if (Date.now() - blankRowSeenAt >= 320) return found;
        }
      }
      await sleep(100);
    }
    return findPlanInputs(doc, modalRoot);
  }

  class IncompletePlanError extends Error {}

  function createPinGuardError(msg) {
    const err = new Error(String(msg || '偵測到憑證簽章視窗，已依安全護欄中止自動填入。'));
    err.pinGuard = true;
    return err;
  }

  async function fillPlanInCellRow(doc, grid, rowTr, descTd, descInp, descText, startRoc, startDate, endRoc, endDate, $, opts) {
    if (!rowTr || !descTd || !descInp) return false;
    const tds = typeof rowTr.querySelectorAll === 'function' ? [...rowTr.querySelectorAll('td')] : [];
    const descIdx = tds.indexOf(descTd);
    const startTd = descIdx >= 0 ? tds[descIdx + 1] : null;
    const endTd = descIdx >= 0 ? tds[descIdx + 2] : null;
    if (!startTd || !endTd) return false;
    if (descInp.disabled || String(descInp.type || '').toLowerCase() === 'password') {
      throw new IncompletePlanError();
    }

    const getRowItem = () => {
      try { return (grid && typeof grid.dataItem === 'function') ? grid.dataItem(rowTr) : null; } catch (e) { return null; }
    };
    const fields = (grid && grid.dataSource && grid.dataSource.options && grid.dataSource.options.schema && grid.dataSource.options.schema.model && grid.dataSource.options.schema.model.fields) || {};
    const startVal = fields.PlanWorkDateTimeStart?.type === 'date' ? startDate : startRoc;
    const endVal = fields.PlanWorkDateTimeEnd?.type === 'date' ? endDate : endRoc;

    // 1. 預定工作事項儲存格
    setFieldValue(descInp, descText);
    if (grid && typeof grid.closeCell === 'function') {
      try { grid.closeCell(); } catch (e) { /* ignore */ }
    }
    await sleep(90);
    assertNotAborted(opts);
    const pin1 = hasPinGuard(doc);
    if (pin1) throw createPinGuardError(pin1);

    // 2. 預定作業時間起儲存格
    await openGridCellForEdit(grid, startTd, $);
    const startInp = await waitForCellInput(doc, startTd, ['input[name="PlanWorkDateTimeStart"]', '#PlanWorkDateTimeStart'], 700, opts);
    if (startInp && !startInp.disabled && String(startInp.type || '').toLowerCase() !== 'password') {
      logRunStep('plan_incell_start', {
        opened: true,
        id: String(startInp.id || ''),
        name: String(startInp.name || ''),
      });
      if (!setDatePickerValue(startInp, startRoc, startDate, $)) throw new IncompletePlanError();
      if (grid && typeof grid.closeCell === 'function') {
        try { grid.closeCell(); } catch (e) { /* ignore */ }
      }
    } else {
      const item = getRowItem();
      if (!startInp && item && typeof item.set === 'function') {
        item.set('PlanWorkDateTimeStart', startVal);
        logRunStep('plan_incell_start', { opened: false, usedDataItem: true });
      } else {
        logRunStep('plan_incell_start', { opened: Boolean(startInp), blocked: true });
        throw new IncompletePlanError();
      }
    }
    await sleep(90);
    assertNotAborted(opts);
    const pin2 = hasPinGuard(doc);
    if (pin2) throw createPinGuardError(pin2);

    // 3. 預定作業時間迄儲存格
    await openGridCellForEdit(grid, endTd, $);
    const endInp = await waitForCellInput(doc, endTd, ['input[name="PlanWorkDateTimeEnd"]', '#PlanWorkDateTimeEnd'], 700, opts);
    if (endInp && !endInp.disabled && String(endInp.type || '').toLowerCase() !== 'password') {
      logRunStep('plan_incell_end', {
        opened: true,
        id: String(endInp.id || ''),
        name: String(endInp.name || ''),
      });
      if (!setDatePickerValue(endInp, endRoc, endDate, $)) throw new IncompletePlanError();
      if (grid && typeof grid.closeCell === 'function') {
        try { grid.closeCell(); } catch (e) { /* ignore */ }
      }
    } else {
      const item = getRowItem();
      if (!endInp && item && typeof item.set === 'function') {
        item.set('PlanWorkDateTimeEnd', endVal);
        logRunStep('plan_incell_end', { opened: false, usedDataItem: true });
      } else {
        logRunStep('plan_incell_end', { opened: Boolean(endInp), blocked: true });
        throw new IncompletePlanError();
      }
    }
    await sleep(90);

    // 4. 若 Kendo DataItem 可存取且部分欄位未成功寫回模型，補齊該筆 dataItem（維持民國／Date 型別一致）
    const item = getRowItem();
    if (item) {
      try {
        if (typeof item.set === 'function') {
          if (!String(item.PlanWorkItemDesc || '').trim()) item.set('PlanWorkItemDesc', descText);
          if (!item.PlanWorkDateTimeStart) item.set('PlanWorkDateTimeStart', startVal);
          if (!item.PlanWorkDateTimeEnd) item.set('PlanWorkDateTimeEnd', endVal);
        }
        logRunStep('plan_incell_verify', {
          hasItem: true,
          hasDesc: Boolean(item.PlanWorkItemDesc),
          hasStart: Boolean(item.PlanWorkDateTimeStart),
          hasEnd: Boolean(item.PlanWorkDateTimeEnd),
        });
      } catch (e) { throw new IncompletePlanError('工作事項資料列無法更新，請人工核對。'); }
    }
    return true;
  }

  async function fillPlanWorkItem(doc, descText, startRoc, endRoc, opts = null) {
    assertNotAborted(opts);
    const pinErr1 = hasPinGuard(doc);
    if (pinErr1) throw createPinGuardError(pinErr1);

    const win = doc.defaultView || (IS_BROWSER ? window : null);
    const $ = win && (win.jQuery || win.$);
    const startDate = parseRocSlashToDate(startRoc);
    const endDate = parseRocSlashToDate(endRoc);
    if (!descText.trim() || !startDate || !endDate) throw new IncompletePlanError();

    const modalRoot = getExtModalRoot(doc);
    let gridEl = findPlanGridElement(doc, modalRoot);
    let grid = getKendoGridInstance(doc, gridEl);
    const existingBlankBeforeAdd = findPlanRowBlankDescCell(gridEl);
    const matchesDate = (value, roc) => value instanceof Date
      ? formatRocSlash(value) === roc : String(value || '').trim() === roc;
    const matchesRow = row => row && !row.dirty && String(row.PlanWorkItemDesc || '').trim() === descText
      && matchesDate(row.PlanWorkDateTimeStart, startRoc) && matchesDate(row.PlanWorkDateTimeEnd, endRoc);
    const before = Array.from(grid?.dataSource?.data?.() || []);
    if (before.some(matchesRow)) {
      logRunStep('plan_already_saved');
      return;
    }
    const addFound = findPlanActionButton(doc, modalRoot, /新增預定工作事項/, '#todo-PasswordPeriod > a.btn.btn-default');
    const addBtn = addFound.el;
    logRunStep('plan_add_btn', {
      found: Boolean(addBtn),
      via: addFound.via,
      tag: addBtn ? String(addBtn.tagName || '') : '',
      id: addBtn ? String(addBtn.id || '') : '',
      parentId: (addBtn && addBtn.parentElement) ? String(addBtn.parentElement.id || '') : '',
      visible: Boolean(addBtn && isVisible(addBtn)),
      reusedBlankRow: Boolean(existingBlankBeforeAdd),
    });

    if (addBtn && !existingBlankBeforeAdd && !before.some(row => row && !String(row.PlanWorkItemDesc || '').trim())) {
      if (addBtn.disabled || addBtn === doc.getElementById('ApplyProjectControl')) throw new IncompletePlanError();
      try { addBtn.scrollIntoView && addBtn.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) { /* ignore */ }
      addBtn.click();
      await sleep(180);
    }

    const { descInp, startInp, endInp } = await waitForPlanInputs(doc, (addBtn && !existingBlankBeforeAdd) ? 1500 : 120, opts, modalRoot);
    assertNotAborted(opts);
    const pinErr2 = hasPinGuard(doc);
    if (pinErr2) throw createPinGuardError(pinErr2);

    gridEl = findPlanGridElement(doc, modalRoot);
    grid = getKendoGridInstance(doc, gridEl);
    const descTd = descInp && typeof descInp.closest === 'function' ? descInp.closest('td') : null;
    const descTr = descTd && typeof descTd.closest === 'function' ? descTd.closest('tr') : null;
    logRunStep('plan_inputs_wait', {
      hasDesc: Boolean(descInp),
      hasStart: Boolean(startInp),
      hasEnd: Boolean(endInp),
      descInTd: Boolean(descTd && descTr),
      gridId: gridEl ? String(gridEl.id || '') : '',
      hasKendoGrid: Boolean(grid),
    });

    if (descInp && startInp && endInp) {
      if (![descInp, startInp, endInp].every(el => el && !el.disabled && el.type !== 'password')) {
        throw new IncompletePlanError();
      }
      setFieldValue(descInp, descText);
      if (!setDatePickerValue(startInp, startRoc, startDate, $)) throw new IncompletePlanError();
      if (!setDatePickerValue(endInp, endRoc, endDate, $)) throw new IncompletePlanError();
    } else if (descInp && descTd && descTr && !startInp && !endInp) {
      // Kendo Grid incell 模式：逐格開啟並填寫「預定工作事項 → 起日 → 迄日」
      const okInCell = await fillPlanInCellRow(doc, grid, descTr, descTd, descInp, descText, startRoc, startDate, endRoc, endDate, $, opts);
      if (!okInCell) throw new IncompletePlanError();
    } else if (descInp || startInp || endInp) {
      // 非 Grid 逐格情境之部分渲染時不可新增 Grid 列，避免重複或儲存半筆。
      throw new IncompletePlanError();
    } else {
      // 無已展開輸入欄：先檢查是否已有空白資料列可點擊進入 incell 編輯
      let handledViaCell = false;
      const blankRow = findPlanRowBlankDescCell(gridEl);
      if (blankRow) {
        await openGridCellForEdit(grid, blankRow.descTd, $);
        const openedDesc = await waitForCellInput(doc, blankRow.descTd, ['#PlanWorkItemDesc', 'input[name="PlanWorkItemDesc"]', 'textarea[name="PlanWorkItemDesc"]'], 600, opts);
        logRunStep('plan_open_blank_cell', {
          opened: Boolean(openedDesc),
          cellIdx: blankRow.cellIdx,
          rowCount: blankRow.rowCount,
        });
        if (openedDesc) {
          handledViaCell = await fillPlanInCellRow(doc, grid, blankRow.tr, blankRow.descTd, openedDesc, descText, startRoc, startDate, endRoc, endDate, $, opts);
        }
      }
      if (!handledViaCell) {
        const source = grid && grid.dataSource;
        const dsData = (source && typeof source.data === 'function') ? source.data() : [];
        const fields = source?.options?.schema?.model?.fields || {};
        const startVal = fields.PlanWorkDateTimeStart?.type === 'date' ? startDate : startRoc;
        const endVal = fields.PlanWorkDateTimeEnd?.type === 'date' ? endDate : endRoc;
        const blankItem = Array.isArray(dsData) || (dsData && typeof dsData.length === 'number')
          ? [...dsData].find((it) => it && typeof it.set === 'function' && !String(it.PlanWorkItemDesc || '').trim())
          : null;
        if (blankItem) {
          blankItem.set('PlanWorkItemDesc', descText);
          blankItem.set('PlanWorkDateTimeStart', startVal);
          blankItem.set('PlanWorkDateTimeEnd', endVal);
          logRunStep('plan_grid_fallback', { mode: 'update_blank', dsCount: dsData.length, schemaFields: Object.keys(fields).slice(0, 8) });
        } else if (typeof source?.add === 'function') {
          source.add({
            PlanWorkItemDesc: descText,
            PlanWorkDateTimeStart: startVal,
            PlanWorkDateTimeEnd: endVal,
          });
          logRunStep('plan_grid_fallback', { mode: 'add', dsCount: dsData.length, schemaFields: Object.keys(fields).slice(0, 8) });
        } else {
          logRunStep('plan_grid_fallback', { mode: 'none', hasGridEl: Boolean(gridEl), hasKendoGrid: Boolean(grid) });
          throw new IncompletePlanError();
        }
      }
    }

    await sleep(160);
    assertNotAborted(opts);
    const guard = hasPinGuard(doc);
    if (guard) throw createPinGuardError(guard);
    const saveFound = findPlanActionButton(doc, modalRoot, /儲存預定工作事項/, '#todo-PasswordPeriod > a.btn.btn-primary');
    logRunStep('plan_save_btn', { found: Boolean(saveFound.el), via: saveFound.via });
    if (!saveFound.el || saveFound.el.disabled || saveFound.el === doc.getElementById('ApplyProjectControl')) {
      throw new IncompletePlanError('找不到可用的「儲存預定工作事項」，請人工儲存並核對。');
    }
    saveFound.el.click();
    // 核對同一列的三個欄位。既有列不一定在最後，不能只看筆數。
    for (let attempt = 0; attempt < 10; attempt++) {
      await sleep(160);
      assertNotAborted(opts);
      const pin = hasPinGuard(doc);
      if (pin) throw createPinGuardError(pin);
      if ([...doc.querySelectorAll('.k-notification-error, .field-validation-error, .alert-danger')]
        .some(el => isVisible(el) && el.textContent.trim())) break;
      const source = getKendoGridInstance(doc, findPlanGridElement(doc, modalRoot))?.dataSource;
      const rows = Array.from(source?.data?.() || []);
      const saved = rows.some(matchesRow);
      if (saved) {
        logRunStep('plan_after_save', { dsCount: rows.length, hasDesc: true, hasStart: true, hasEnd: true });
        return;
      }
    }
    logRunStep('plan_save_unverified');
    throw new IncompletePlanError('無法核對儲存後的工作事項及起迄日，請檢查表格，勿重複新增。');
  }

  const VALID_REASON_RE = /^Reasons([1-6]|Z)$/;

  async function fillExtensionModal(payload = {}, doc = (IS_BROWSER ? document : null), opts = null) {
    resetRunLog('EXT_FILL', { hasMonitorKw: Boolean(payload && payload.monitorItemKeyword), days: Number((payload && payload.days) || 0) });
    if (!doc) return { ok: false, error: '找不到文件環境', runLog: lastRunLog };
    assertNotAborted(opts);
    const pinErr = hasPinGuard(doc);
    if (pinErr) {
      logRunStep('ext_pin_guard');
      return { ok: false, error: pinErr, pinGuard: true, runLog: lastRunLog, snapshot: snapshotSpeed30StateSafe(doc) };
    }

    // 確認專案管制申請表單已開啟（使用側錄實證之精確 ID）
    const monitorSel = doc.getElementById('ApplyMonitorItem');
    const descEl = doc.getElementById('ApplyDescription');
    const applyBtn = doc.getElementById('ApplyProjectControl');
    if (!monitorSel && !descEl && !applyBtn) {
      const target = computeTargetDate(payload.days || 30);
      return {
        ok: false,
        notOpen: true,
        target,
        error: '目前畫面尚未開啟「專案管制申請」表單。請先在待辦清單點進案件的「專案管制申請」畫面後，再按一次填入。',
      };
    }

    const subject = doc.getElementById('Subject');
    const subjectText = String(subject?.value || subject?.textContent || '').trim();
    const rawReason = String(payload.reason || '').trim();
    const reasonText = rawReason.replace(/\{主旨\}/g, () => subjectText).trim();
    if (!reasonText || (!subjectText && rawReason.includes('{主旨}')) || !descEl || !applyBtn) {
      return { ok: false, autoSubmitted: false, error: '請確認申請表、申請原因及所需主旨均已備妥。' };
    }
    const filled = [];
    const now = new Date();
    const todayRoc = formatRocSlash(now);

    // 1. 簽核方式（預設紙本簽核 #Paper）
    if (payload.applyType !== 'Electronic') {
      const paperRadio = doc.getElementById('Paper');
      if (paperRadio && !paperRadio.checked) {
        paperRadio.click();
        filled.push('紙本簽核');
      }
    }

    // 2. 擬修正列管管制（#ApplyMonitorItem）
    const deadlineEl = doc.getElementById('ApplicationDeadline');
    const prevDeadline = String((deadlineEl && deadlineEl.value) || '').trim();
    if (payload.monitorItemKeyword) {
      const picked = await selectMonitorItem(doc, payload.monitorItemKeyword, opts);
      if (picked) {
        filled.push(`列管項目「${picked}」`);
        const waitEnd = Date.now() + 1500;
        while (deadlineEl && Date.now() < waitEnd) {
          assertNotAborted(opts);
          const curVal = String(deadlineEl.value || '').trim();
          if (curVal && curVal !== prevDeadline) break;
          await sleep(120);
        }
        await sleep(150);
      }
    }

    assertNotAborted(opts);
    const pinErrMid = hasPinGuard(doc);
    if (pinErrMid) return { ok: false, pinGuard: true, error: pinErrMid };

    // 3. 變更後限辦天數／日期（若使用者有指定 > 0 天數才覆寫；否則沿用系統帶出值）
    const customDays = Number(payload.days || 0);
    const daysEl = doc.getElementById('ApplicationDays');
    const win = doc.defaultView || (IS_BROWSER ? window : null);
    const $ = win && (win.jQuery || win.$);
    if (Number.isFinite(customDays) && customDays > 0 && customDays <= 365) {
      const target = computeTargetDate(customDays, now);
      if (daysEl) setFieldValue(daysEl, String(target.days));
      if (deadlineEl && !setDatePickerValue(deadlineEl, target.rocSlash, parseRocSlashToDate(target.rocSlash), $)) {
        return { ok: false, error: '變更後限辦日未正確寫入，請人工核對。' };
      }
      filled.push(`變更後限辦 ${target.days} 天（${target.rocSlash}）`);
    }

    // 4. 申請事由核取方塊（嚴格白名單 #Reasons1 ~ #Reasons6 / #ReasonsZ 且限定 INPUT checkbox，絕不誤點申請鈕）
    const rawReasonCode = String(payload.reasonCode || 'ReasonsZ').trim();
    const reasonCode = VALID_REASON_RE.test(rawReasonCode) ? rawReasonCode : 'ReasonsZ';
    const reasonChk = doc.getElementById(reasonCode);
    if (
      reasonChk &&
      reasonChk !== applyBtn &&
      String(reasonChk.tagName || '').toUpperCase() === 'INPUT' &&
      String(reasonChk.type || '').toLowerCase() === 'checkbox'
    ) {
      if (!reasonChk.checked) reasonChk.click();
      filled.push(`事由勾選（${reasonCode}）`);
    }

    // 5. 申請原因（#ApplyDescription）
    if (descEl.disabled || !setFieldValue(descEl, reasonText) || descEl.value.trim() !== reasonText) {
      return { ok: false, error: '申請原因未正確寫入，請人工核對。' };
    }
    filled.push('申請原因');
    const rawEnd = String(doc.getElementById('ApplicationDeadline')?.value || '').trim();
    const endDate = parseRocSlashToDate(rawEnd || (customDays > 0 ? computeTargetDate(customDays, now).rocSlash : ''));
    const endRoc = endDate ? formatRocSlash(endDate) : '';

    let warning = '';
    try {
      if (!/^\d{3}\/\d{2}\/\d{2}$/.test(endRoc)) throw new IncompletePlanError('限辦日期空白或無效，請先核對。');
      await fillPlanWorkItem(doc, reasonText, todayRoc, endRoc, opts);
      if (descEl.value.trim() !== reasonText) throw new IncompletePlanError('申請原因已變動，請核對工作事項。');
      filled.push(`預定工作事項（${todayRoc}～${endRoc}）`);
    } catch (err) {
      if (!(err instanceof IncompletePlanError)) throw err;
      warning = err.message || (filled.length ? '基本欄位已填入，但' : '') + '預定工作事項欄位不齊已停手，請人工補填與核對';
    }
    assertNotAborted(opts);
    const finalGuard = hasPinGuard(doc);
    if (finalGuard) throw createPinGuardError(finalGuard);

    // 🔒 最保守護欄：絕不自動點擊 #ApplyProjectControl（申請），改以紅框高亮停手！
    if (applyBtn) {
      highlightGuard(
        doc,
        applyBtn,
        warning || '🔒 專案管制申請欄位與預定工作事項已填入完成，請目視核對日期與原因無誤後，親自按紅框「申請」。'
      );
    }

    const extIssues = [];
    if (warning) extIssues.push({ field: '預定工作事項', reason: warning });
    if (payload.monitorItemKeyword && !filled.some((s) => s.startsWith('列管項目'))) {
      extIssues.push({ field: '列管項目', reason: `未命中關鍵字「${payload.monitorItemKeyword}」` });
    }
    const extSnap = snapshotSpeed30StateSafe(doc);
    logRunStep('ext_self_check', { filledCount: filled.length, issueCount: extIssues.length });

    return {
      ok: filled.length > 0 && !extIssues.length,
      pausedAtConfirm: true,
      autoSubmitted: false,
      endRoc,
      filled,
      warning,
      issues: extIssues,
      runLog: lastRunLog,
      snapshot: extSnap,
      error: warning || extIssues[0]?.reason || (filled.length ? '' : '未找到可寫入的專案管制申請欄位'),
    };
  }

  // ---------- 專案管制申請單報表預覽頁（DevExpress ReportViewer）列印／匯出 PDF 輔助 ----------
  async function assistReportViewer(mode = 'pdf', doc = (IS_BROWSER ? document : null)) {
    if (!doc) return { ok: false, error: '找不到報表頁面' };
    const pinErr = hasPinGuard(doc);
    if (pinErr) return { ok: false, pinGuard: true, error: pinErr };

    if (mode === 'print') {
      const printBtn = doc.getElementById('Ribbon_T0G0I0');
      if (!printBtn) return { ok: false, error: '找不到報表列印按鈕，請確認專案管制申請單預覽畫面已完全載入。' };
      highlightGuard(doc, printBtn, '🔒 請親自點擊紅框「列印」圖示（若 Chrome 沒跳出列印視窗，請改用右側「匯出 PDF」按鈕）。');
      return { ok: true, pausedAtConfirm: true, autoClicked: false, summary: '已紅框標示報表列印按鈕' };
    }

    const saveMenu = doc.getElementById('Ribbon_T0G1I0');
    if (!saveMenu) return { ok: false, error: '找不到報表「儲存至檔案」按鈕，請確認專案管制申請單預覽畫面已完全載入。' };
    saveMenu.click();
    await sleep(220);

    const pdfItem = doc.getElementById('Ribbon_PM_DXI0_T')
      || [...doc.querySelectorAll('span, a, li')].find((el) => isVisible(el) && /^PDF$/i.test(String(el.textContent || '').trim()));
    if (pdfItem) {
      highlightGuard(doc, pdfItem, '🔒 已展開「儲存至檔案」，請點紅框「PDF」下載專案管制申請單後直接列印。');
      return { ok: true, pausedAtConfirm: true, autoClicked: false, summary: '已展開「儲存至檔案」並標示 PDF 選項' };
    }

    highlightGuard(doc, saveMenu, '🔒 請點擊紅框「儲存至檔案」→「PDF」下載專案管制申請單後列印。');
    return { ok: true, pausedAtConfirm: true, autoClicked: false, summary: '已標示「儲存至檔案」按鈕' };
  }

  // ---------- SPEED30 主辦／待辦清單（#ToDoGrid）實機讀取、快捷欄、單筆／批次歸檔與專案管制 ----------
  function collectCandidateDocs(doc) {
    const out = [];
    const seen = new Set();
    const walk = (d, depth) => {
      if (!d || depth > 3 || seen.has(d)) return;
      seen.add(d);
      out.push(d);
      let frames = [];
      try {
        frames = d.querySelectorAll ? [...d.querySelectorAll('iframe, frame')] : [];
      } catch (e) { frames = []; }
      for (const fr of frames) {
        try {
          if (!isVisible(fr)) continue;
          const fd = fr.contentDocument || (fr.contentWindow && fr.contentWindow.document);
          if (fd) walk(fd, depth + 1);
        } catch (e) { /* cross-origin */ }
      }
    };
    walk(doc, 0);
    return out;
  }

  function isExcludedSubGrid(el) {
    if (!el) return true;
    const id = String(el.id || '');
    if (id === 'PlanWorkItemGrid') return true;
    try {
      const inModal = el.closest && el.closest('.k-window, .modal');
      if (inModal && !(el.querySelector && el.querySelector('a[data-speed-id="docNumber"]'))) {
        return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  function isGridLoading(gridEl) {
    if (!gridEl || !gridEl.querySelectorAll) return false;
    try {
      const masks = [...gridEl.querySelectorAll('.k-loading-mask, .k-loading-image')];
      return masks.some((m) => isVisible(m));
    } catch (e) {
      return false;
    }
  }

  function scoreToDoGridCandidate(d, el) {
    if (!el || isExcludedSubGrid(el)) return -1;
    let score = 0;
    const vis = isVisible(el);
    if (vis) score += 1000;
    if (String(el.id || '') === 'ToDoGrid') score += 100;
    const hasDocLink = Boolean(el.querySelector && el.querySelector('a[data-speed-id="docNumber"]'));
    if (hasDocLink) score += 500;
    const grid = getKendoGridInstance(d, el);
    let dsCount = 0;
    let dsHasDocNo = false;
    if (grid && grid.dataSource) {
      try {
        const view = (typeof grid.dataSource.view === 'function' ? grid.dataSource.view() : null)
          || (typeof grid.dataSource.data === 'function' ? grid.dataSource.data() : null)
          || [];
        dsCount = view.length || 0;
        dsHasDocNo = Array.prototype.some.call(view, (x) => x && x.DocNumber != null && cleanCellText(x.DocNumber));
      } catch (e) { /* ignore */ }
    }
    if (dsHasDocNo) score += 450;
    else if (dsCount > 0) score += 120;
    const trCount = el.querySelectorAll
      ? [...el.querySelectorAll('tbody tr[data-uid], tbody tr.k-master-row')].filter(
          (tr) => !(tr.classList && (tr.classList.contains('k-grouping-row') || tr.classList.contains('k-detail-row')))
        ).length
      : 0;
    if (trCount > 0) score += 200;
    if (!isGridLoading(el)) score += 20;
    return score;
  }

  function getToDoGridElement(doc) {
    if (!doc) return null;
    const docs = collectCandidateDocs(doc);
    let bestEl = null;
    let bestScore = -1;
    const seen = new Set();

    for (const d of docs) {
      const candidates = [];
      const byId = d.getElementById ? d.getElementById('ToDoGrid') : null;
      if (byId) candidates.push(byId);
      if (d.querySelectorAll) {
        try {
          d.querySelectorAll('[data-role="grid"], .k-grid').forEach((g) => candidates.push(g));
        } catch (e) { /* ignore */ }
      } else if (d.querySelector) {
        const one = d.querySelector('[data-role="grid"], .k-grid');
        if (one) candidates.push(one);
      }
      for (const el of candidates) {
        if (!el || seen.has(el)) continue;
        seen.add(el);
        const sc = scoreToDoGridCandidate(d, el);
        if (sc > bestScore) {
          bestScore = sc;
          bestEl = el;
        }
      }
    }
    if (bestEl) return bestEl;
    return (doc.getElementById && doc.getElementById('ToDoGrid'))
      || (doc.querySelector && doc.querySelector('[data-role="grid"], .k-grid'))
      || null;
  }

  function getKendoGridInstance(doc, gridEl) {
    if (!gridEl) return null;
    const ownerDoc = (gridEl && gridEl.ownerDocument) || doc;
    const win = ownerDoc && (ownerDoc.defaultView || (IS_BROWSER ? window : null));
    const $ = win && (win.jQuery || win.$);
    if (!$ || typeof $(gridEl).data !== 'function') return null;
    try {
      return $(gridEl).data('kendoGrid') || null;
    } catch (e) {
      return null;
    }
  }

  function cleanCellText(v) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  }

  function getUnlockedGridTables(gridEl) {
    if (!gridEl || !gridEl.querySelector) return { headerTable: null, contentTable: null };
    const headerTable = gridEl.querySelector('.k-grid-header-wrap table')
      || gridEl.querySelector('.k-grid-header table')
      || gridEl.querySelector('thead')?.closest('table')
      || null;
    const contentTable = gridEl.querySelector('.k-grid-content table')
      || gridEl.querySelector('tbody')?.closest('table')
      || null;
    return { headerTable, contentTable };
  }

  function getLockedRowMap(gridEl) {
    const lockedByUid = new Map();
    const lockedTable = gridEl && gridEl.querySelector
      ? (gridEl.querySelector('.k-grid-content-locked table') || null)
      : null;
    if (lockedTable && lockedTable.querySelectorAll) {
      [...lockedTable.querySelectorAll('tbody tr[data-uid]')].forEach((ltr) => {
        const u = cleanCellText(ltr.getAttribute && ltr.getAttribute('data-uid'));
        if (u) lockedByUid.set(u, ltr);
      });
    }
    return lockedByUid;
  }

  function findRowByDocNumber(doc, docNumber) {
    const target = cleanCellText(docNumber);
    if (!doc || !target) return null;
    const gridEl = getToDoGridElement(doc);
    if (!gridEl) return null;
    const gridDoc = gridEl.ownerDocument || doc;
    const grid = getKendoGridInstance(gridDoc, gridEl);
    const { contentTable } = getUnlockedGridTables(gridEl);
    const lockedByUid = getLockedRowMap(gridEl);
    const scope = contentTable || gridEl;
    const rows = [...scope.querySelectorAll('tbody tr[data-uid], tbody tr.k-master-row, tbody tr')];
    for (const tr of rows) {
      if (tr.classList && (tr.classList.contains('k-grouping-row') || tr.classList.contains('k-detail-row'))) continue;
      let rowDocNo = '';
      let uid = cleanCellText(tr.getAttribute && tr.getAttribute('data-uid'));
      if (grid && typeof grid.dataItem === 'function') {
        try {
          const di = grid.dataItem(tr);
          if (di && di.DocNumber != null) rowDocNo = cleanCellText(di.DocNumber);
          if (!uid && di && di.uid) uid = cleanCellText(di.uid);
        } catch (e) { /* ignore */ }
      }
      const ltr = uid ? (lockedByUid.get(uid) || null) : null;
      if (!rowDocNo) {
        for (const rowNode of [tr, ltr]) {
          if (!rowNode || !rowNode.querySelector) continue;
          const link = rowNode.querySelector('a[data-speed-id="docNumber"]');
          if (link && cleanCellText(link.textContent)) { rowDocNo = cleanCellText(link.textContent); break; }
          const td = rowNode.querySelector('td[data-field="DocNumber"]');
          if (td && cleanCellText(td.textContent)) { rowDocNo = cleanCellText(td.textContent); break; }
        }
      }
      if (rowDocNo === target) {
        return { tr, ltr, gridEl, gridDoc, grid, docNumber: rowDocNo };
      }
    }
    return null;
  }

  function readToDoGridRows(doc = (IS_BROWSER ? document : null)) {
    if (!doc) return { ok: false, error: '找不到頁面環境', rows: [], totalCount: 0 };
    const pinErr = hasPinGuard(doc);
    if (pinErr) return { ok: false, pinGuard: true, error: pinErr, rows: [], totalCount: 0 };

    const gridEl = getToDoGridElement(doc);
    if (!gridEl) {
      return { ok: false, error: '目前畫面找不到公文清單（#ToDoGrid），請切換至「待辦理／主辦公文清單」後再讀取。', rows: [], totalCount: 0 };
    }
    const gridDoc = gridEl.ownerDocument || doc;
    const grid = getKendoGridInstance(gridDoc, gridEl);
    const { contentTable } = getUnlockedGridTables(gridEl);
    const lockedByUid = getLockedRowMap(gridEl);

    const scope = contentTable || gridEl;
    const trList = [...scope.querySelectorAll('tbody tr[data-uid], tbody tr.k-master-row, tbody tr')].filter((tr) => {
      if (tr.classList && (tr.classList.contains('k-grouping-row') || tr.classList.contains('k-detail-row'))) return false;
      return true;
    });

    const extractDocNumberFromRow = (tr, ltr, item) => {
      const fromItem = cleanCellText(item && item.DocNumber);
      if (fromItem) return fromItem;
      for (const rowNode of [tr, ltr]) {
        if (!rowNode || !rowNode.querySelector) continue;
        const docLink = rowNode.querySelector('a[data-speed-id="docNumber"]');
        if (docLink && cleanCellText(docLink.textContent)) return cleanCellText(docLink.textContent);
        const docTd = rowNode.querySelector('td[data-field="DocNumber"]');
        if (docTd && cleanCellText(docTd.textContent)) return cleanCellText(docTd.textContent);
      }
      return '';
    };

    const rows = [];
    const seen = new Set();
    for (const tr of trList) {
      let item = null;
      if (grid && typeof grid.dataItem === 'function') {
        try { item = grid.dataItem(tr); } catch (e) { item = null; }
      }
      const trUid = cleanCellText((item && item.uid) || (tr.getAttribute && tr.getAttribute('data-uid')));
      const ltr = trUid ? (lockedByUid.get(trUid) || null) : null;
      const docNumber = extractDocNumberFromRow(tr, ltr, item);
      if (!docNumber || seen.has(docNumber)) continue;
      seen.add(docNumber);

      const chk = (ltr && ltr.querySelector && ltr.querySelector('input[type="checkbox"]'))
        || (tr.querySelector && tr.querySelector('input[type="checkbox"]'));
      const subject = cleanCellText(
        (item && (item.SubjectDisplay || item.Subject))
        || (tr.querySelector && (tr.querySelector('a.page-slide-click') || tr.querySelector('td[data-field="SubjectDisplay"]'))?.textContent)
      );
      const dueDate = cleanCellText(item && item.Deadline);
      const decisionDate = cleanCellText(item && item.DecisionDate);
      const closeoutDate = cleanCellText(item && item.CloseoutDate);
      const docStatus = closeoutDate ? '已結' : (decisionDate ? '已決行' : '待辦');

      rows.push({
        id: trUid || `row-${docNumber}`,
        uid: trUid,
        docNumber,
        subject,
        dueDate,
        decisionDate,
        closeoutDate,
        docStatus,
        opinionText: '',
        checkedInGrid: Boolean(chk && chk.checked),
        hasProjectControlBtn: Boolean(
          (tr.querySelector && tr.querySelector('a[data-speed-id="applyDocToProjectControl"]'))
          || (ltr && ltr.querySelector && ltr.querySelector('a[data-speed-id="applyDocToProjectControl"]'))
        ),
      });
    }

    // 若 DOM 尚未畫出列但 Kendo dataSource 已有目前頁資料，補讀 dataSource.view()
    let fromDataSourceFallback = false;
    if (!rows.length && grid && grid.dataSource) {
      try {
        const dsList = (typeof grid.dataSource.view === 'function' ? grid.dataSource.view() : null)
          || (typeof grid.dataSource.data === 'function' ? grid.dataSource.data() : null)
          || [];
        for (const item of Array.prototype.slice.call(dsList)) {
          const docNumber = cleanCellText(item && item.DocNumber);
          if (!docNumber || seen.has(docNumber)) continue;
          seen.add(docNumber);
          fromDataSourceFallback = true;
          const decisionDate = cleanCellText(item && item.DecisionDate);
          const closeoutDate = cleanCellText(item && item.CloseoutDate);
          rows.push({
            id: cleanCellText(item && item.uid) || `row-${docNumber}`,
            uid: cleanCellText(item && item.uid),
            docNumber,
            subject: cleanCellText(item && (item.SubjectDisplay || item.Subject)),
            dueDate: cleanCellText(item && item.Deadline),
            decisionDate,
            closeoutDate,
            docStatus: closeoutDate ? '已結' : (decisionDate ? '已決行' : '待辦'),
            opinionText: '',
            checkedInGrid: false,
            hasProjectControlBtn: false,
          });
        }
      } catch (e) { /* ignore */ }
    }

    const totalCount = (grid && grid.dataSource && typeof grid.dataSource.total === 'function')
      ? Number(grid.dataSource.total() || rows.length)
      : rows.length;

    return { ok: true, totalCount, rows, loading: isGridLoading(gridEl), fromDataSourceFallback };
  }

  async function readToDoGridRowsWithWait(doc = (IS_BROWSER ? document : null)) {
    let res = readToDoGridRows(doc);
    if (!res || res.pinGuard) return res;
    if (res.ok && res.rows && res.rows.length > 0 && !(res.loading && res.fromDataSourceFallback)) return res;
    for (let i = 0; i < 8; i += 1) {
      const gridEl = getToDoGridElement(doc);
      const shouldWait = !gridEl || isGridLoading(gridEl)
        || (res.ok && Number(res.totalCount || 0) > 0 && res.rows.length === 0);
      if (!shouldWait) break;
      await sleep(200);
      res = readToDoGridRows(doc);
      if (!res || res.pinGuard || (res.ok && res.rows && res.rows.length > 0 && !(res.loading && res.fromDataSourceFallback))) break;
    }
    return res;
  }

  function snapshotGridState(doc, docNumber) {
    const gridEl = getToDoGridElement(doc);
    const gridDoc = (gridEl && gridEl.ownerDocument) || doc;
    const grid = getKendoGridInstance(gridDoc, gridEl);
    const ds = grid && grid.dataSource;
    const total = (ds && typeof ds.total === 'function') ? Number(ds.total() || 0) : null;
    const dataArr = (ds && typeof ds.data === 'function') ? Array.prototype.slice.call(ds.data() || []) : [];
    const target = cleanCellText(docNumber);
    const matched = dataArr.find((x) => x && cleanCellText(x.DocNumber) === target) || null;
    return {
      total,
      hasDataSource: Boolean(ds && typeof ds.data === 'function'),
      presentInDataSource: Boolean(matched),
      decisionDate: cleanCellText(matched && matched.DecisionDate),
      closeoutDate: cleanCellText(matched && matched.CloseoutDate),
      presentInDom: Boolean(findRowByDocNumber(doc, target)),
    };
  }

  function selectOnlyRowCheckbox(doc, docNumber) {
    const gridEl = getToDoGridElement(doc);
    if (!gridEl) return { ok: false, error: '找不到公文清單（#ToDoGrid）' };
    const found = findRowByDocNumber(doc, docNumber);
    if (!found) return { ok: false, error: `目前清單頁找不到文號「${docNumber}」，請確認頁碼或篩選條件。` };

    // 先取消其他列勾選，避免誤對他案執行歸檔或專案管制
    const checkAll = gridEl.querySelector('input[data-speed-id="checkall"]');
    if (checkAll && checkAll.checked) {
      checkAll.click();
    }
    const allChecks = [...gridEl.querySelectorAll('tbody tr input[type="checkbox"]')];
    const targetChk = (found.ltr && found.ltr.querySelector && found.ltr.querySelector('input[type="checkbox"]'))
      || (found.tr.querySelector && found.tr.querySelector('input[type="checkbox"]'));
    for (const c of allChecks) {
      if (c !== targetChk && c.checked) {
        c.click();
      }
    }
    if (!targetChk) return { ok: false, error: `文號「${docNumber}」該列找不到勾選方塊` };
    if (!targetChk.checked) targetChk.click();
    if (!targetChk.checked) {
      targetChk.checked = true;
      const win = (found.gridDoc && found.gridDoc.defaultView) || (doc && doc.defaultView) || (IS_BROWSER ? window : null);
      const Ev = (win && win.Event) || Event;
      targetChk.dispatchEvent(new Ev('change', { bubbles: true }));
    }
    return { ok: true, row: found };
  }

  function getKendoDropDownWidget(doc, selEl) {
    if (!selEl) return null;
    const win = (doc && doc.defaultView) || (IS_BROWSER ? window : null);
    const $ = win && (win.jQuery || win.$);
    if (!$ || typeof $(selEl).data !== 'function') return null;
    const $el = $(selEl);
    try {
      if (win && win.kendo && typeof win.kendo.widgetInstance === 'function') {
        const inst = win.kendo.widgetInstance($el);
        if (inst && typeof inst.value === 'function') return inst;
      }
    } catch (e) { /* ignore */ }
    const direct = $el.data('kendoSpeedDropDownList') || $el.data('kendoDropDownList');
    if (direct && typeof direct.value === 'function') return direct;
    try {
      const allData = $el.data() || {};
      for (const [k, v] of Object.entries(allData)) {
        if (/dropdownlist/i.test(k) && v && typeof v.value === 'function') return v;
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  function isPlaceholderOptionText(txt) {
    const s = cleanCellText(txt);
    return !s || /^請選擇/.test(s);
  }

  function listDropDownEntries(doc, selEl) {
    if (!selEl) return [];
    const ddl = getKendoDropDownWidget(doc, selEl);
    const entries = [];
    if (ddl && ddl.dataSource && typeof ddl.dataSource.data === 'function') {
      let raw = [];
      try { raw = Array.prototype.slice.call(ddl.dataSource.data() || []); } catch (e) { raw = []; }
      const txtField = (ddl.options && ddl.options.dataTextField) || 'Text';
      const valField = (ddl.options && ddl.options.dataValueField) || 'Value';
      for (let i = 0; i < raw.length; i++) {
        const it = raw[i];
        let text = '';
        let val = '';
        if (it && typeof it === 'object') {
          text = cleanCellText(it[txtField] ?? it.Text ?? it.text ?? it.Name ?? it.name ?? it.Label ?? '');
          const rawV = it[valField] !== undefined ? it[valField] : (it.Value !== undefined ? it.Value : (it.value !== undefined ? it.value : it.Id));
          val = rawV == null ? '' : String(rawV).trim();
        } else {
          text = cleanCellText(it);
          val = text;
        }
        if (isPlaceholderOptionText(text) && !val) continue;
        if (isPlaceholderOptionText(text)) continue;
        entries.push({ idx: i, text, val, source: 'kendo' });
      }
      if (entries.length) return entries;
    }
    if (selEl.options && selEl.options.length) {
      for (let i = 0; i < selEl.options.length; i++) {
        const opt = selEl.options[i];
        const text = cleanCellText(opt.textContent);
        const val = String(opt.value || '').trim();
        if (isPlaceholderOptionText(text)) continue;
        entries.push({ idx: i, text, val, source: 'native' });
      }
    }
    return entries;
  }

  function readDropDownSelectedText(doc, selEl) {
    if (!selEl) return '';
    const ddl = getKendoDropDownWidget(doc, selEl);
    if (ddl) {
      const val = typeof ddl.value === 'function' ? String(ddl.value() ?? '').trim() : '';
      const txt = typeof ddl.text === 'function' ? cleanCellText(ddl.text()) : '';
      if (txt && !isPlaceholderOptionText(txt) && val !== '') return txt;
      if (txt && !isPlaceholderOptionText(txt)) return txt;
    }
    if (selEl.options && selEl.selectedIndex >= 0 && selEl.options[selEl.selectedIndex]) {
      const opt = selEl.options[selEl.selectedIndex];
      const txt = cleanCellText(opt.textContent);
      if (txt && !isPlaceholderOptionText(txt)) return txt;
    }
    try {
      const wrap = selEl.closest && selEl.closest('.k-dropdown, .k-widget');
      const kInp = wrap && wrap.querySelector && wrap.querySelector('.k-input');
      const txt = cleanCellText(kInp && kInp.textContent);
      if (txt && !isPlaceholderOptionText(txt)) return txt;
    } catch (e) { /* ignore */ }
    return '';
  }

  async function selectKendoDropdownByValue(doc, selEl, value, opts = null) {
    if (!selEl) return '';
    const targetVal = String(value || '').trim();
    const win = doc.defaultView || (IS_BROWSER ? window : null);
    const $ = win && (win.jQuery || win.$);
    const ddl = getKendoDropDownWidget(doc, selEl);
    if (ddl && typeof ddl.value === 'function') {
      assertNotAborted(opts);
      const guard = hasPinGuard(doc);
      if (guard) throw createPinGuardError(guard);
      ddl.value(targetVal);
      if (typeof ddl.trigger === 'function') ddl.trigger('change');
      if ($ && typeof $(selEl).trigger === 'function') $(selEl).trigger('change');
      try {
        const Ev = (win && win.Event) || Event;
        selEl.dispatchEvent(new Ev('change', { bubbles: true }));
      } catch (e) { /* ignore */ }
      const txt = typeof ddl.text === 'function' ? cleanCellText(ddl.text()) : targetVal;
      return txt || targetVal;
    }
    if (selEl.options && selEl.options.length) {
      for (let i = 0; i < selEl.options.length; i++) {
        if (String(selEl.options[i].value || '').trim() === targetVal) {
          selEl.selectedIndex = i;
          selEl.value = selEl.options[i].value;
          const Ev = (win && win.Event) || Event;
          selEl.dispatchEvent(new Ev('change', { bubbles: true }));
          return cleanCellText(selEl.options[i].textContent) || targetVal;
        }
      }
    }
    return '';
  }

  async function selectKendoDropdownByMatch(doc, selEl, keyword, opts = null) {
    const kw = cleanCellText(keyword);
    if (!selEl || !kw) return { ok: false, skipped: true, text: '' };
    assertNotAborted(opts);
    const guard = hasPinGuard(doc);
    if (guard) throw createPinGuardError(guard);

    const entries = listDropDownEntries(doc, selEl);
    const match = entries.find((e) => e.val && e.val === kw)
      || entries.find((e) => e.text === kw)
      || entries.find((e) => e.text.includes(kw));

    const win = (doc && doc.defaultView) || (IS_BROWSER ? window : null);
    const $ = win && (win.jQuery || win.$);
    const ddl = getKendoDropDownWidget(doc, selEl);

    if (match) {
      if (ddl && match.source === 'kendo') {
        let applied = false;
        if (match.val !== '' && typeof ddl.value === 'function') {
          ddl.value(match.val);
          const curVal = String(ddl.value() ?? '').trim();
          if (curVal === match.val) applied = true;
        }
        if (!applied && typeof ddl.select === 'function') {
          const hasOptLabel = Boolean(ddl.options && ddl.options.optionLabel);
          ddl.select(hasOptLabel ? match.idx + 1 : match.idx);
        }
        if (typeof ddl.trigger === 'function') ddl.trigger('change');
        if ($ && typeof $(selEl).trigger === 'function') $(selEl).trigger('change');
        try {
          const Ev = (win && win.Event) || Event;
          selEl.dispatchEvent(new Ev('change', { bubbles: true }));
        } catch (e) { /* ignore */ }
        return { ok: true, text: match.text, value: match.val };
      }
      if (selEl.options && selEl.options[match.idx]) {
        selEl.selectedIndex = match.idx;
        selEl.value = selEl.options[match.idx].value;
        if (ddl && typeof ddl.value === 'function' && match.val !== '') {
          try { ddl.value(match.val); } catch (e) { /* ignore */ }
          if (typeof ddl.trigger === 'function') {
            try { ddl.trigger('change'); } catch (e) { /* ignore */ }
          }
        }
        if ($ && typeof $(selEl).trigger === 'function') $(selEl).trigger('change');
        const Ev = (win && win.Event) || Event;
        selEl.dispatchEvent(new Ev('change', { bubbles: true }));
        return { ok: true, text: match.text, value: match.val };
      }
    }

    // 最後備援：直接比對 Kendo listbox DOM（#<id>_listbox li）
    if (selEl.id && doc.getElementById) {
      const lb = doc.getElementById(`${selEl.id}_listbox`);
      if (lb && lb.querySelectorAll) {
        const lis = [...lb.querySelectorAll('li')].filter((li) => !isPlaceholderOptionText(li.textContent));
        const hitLi = lis.find((li) => cleanCellText(li.textContent) === kw)
          || lis.find((li) => cleanCellText(li.textContent).includes(kw));
        if (hitLi) {
          if (ddl && typeof ddl.select === 'function') {
            try {
              ddl.select($ ? $(hitLi) : hitLi);
              if (typeof ddl.trigger === 'function') ddl.trigger('change');
            } catch (e) { hitLi.click && hitLi.click(); }
          } else if (hitLi.click) {
            hitLi.click();
          }
          if ($ && typeof $(selEl).trigger === 'function') $(selEl).trigger('change');
          return { ok: true, text: cleanCellText(hitLi.textContent), value: '' };
        }
      }
    }
    return { ok: false, notFound: true, text: '' };
  }

  function readArchiveModalState(doc) {
    if (!doc) return { ok: false, error: '找不到文件環境' };
    const decisionSel = doc.getElementById('DecisionType');
    const modalWrap = decisionSel && (decisionSel.closest?.('.k-window, .modal, .form-box') || decisionSel);
    if (!decisionSel || !isVisible(modalWrap)) {
      return { ok: false, error: '目前畫面尚未開啟「決行歸檔註記」視窗，請先打開任一筆歸檔視窗並選好決行單位／人員／數量後再抓。' };
    }
    const decDdl = getKendoDropDownWidget(doc, decisionSel);
    const rawDecVal = decDdl && typeof decDdl.value === 'function'
      ? String(decDdl.value() ?? '').trim()
      : String(decisionSel.value || '').trim();
    const decisionType = ['3', '6'].includes(rawDecVal) ? rawDecVal : '';
    const unitSel = doc.getElementById('DecisionDecisionUnitId');
    const userSel = doc.getElementById('DecisionUserId');
    const descEl = doc.getElementById('DecisionDescription');
    const qtyEl = doc.getElementById('Quantity');
    const rawQty = cleanCellText(qtyEl && qtyEl.value);
    const qtyNum = Number(rawQty);
    const quantity = (rawQty && Number.isInteger(qtyNum) && qtyNum >= 1 && qtyNum <= 9999) ? String(qtyNum) : '';
    return {
      ok: true,
      decisionType,
      opinionText: cleanCellText(descEl && descEl.value),
      decisionUnit: readDropDownSelectedText(doc, unitSel),
      decisionUser: readDropDownSelectedText(doc, userSel),
      quantity,
    };
  }

  let activeArchiveWatcherCleanup = null;
  function stopArchiveConfirmWatcher() {
    if (typeof activeArchiveWatcherCleanup === 'function') {
      try { activeArchiveWatcherCleanup(); } catch (e) { /* ignore */ }
    }
    activeArchiveWatcherCleanup = null;
  }

  function attachArchiveConfirmWatcher(doc, confirmBtn, docNumber, beforeSnapshot, origin) {
    stopArchiveConfirmWatcher();
    if (!doc || !confirmBtn || !origin || !IS_BROWSER) return;
    let active = true;
    let checking = false;

    const onConfirmClick = () => {
      if (!active || checking) return;
      checking = true;
      // 在視窗關閉前先讀取承辦人本次選擇的決行單位／人員／數量（若前面空白可供後續批次沿用）
      const snapState = readArchiveModalState(doc);
      const capturedFields = snapState && snapState.ok
        ? {
            decisionUnit: snapState.decisionUnit || '',
            decisionUser: snapState.decisionUser || '',
            quantity: snapState.quantity || '',
          }
        : null;

      (async () => {
        try {
          // 1. 等歸檔彈窗確實關閉（若驗證失敗未關閉則不動作，允許承辦人修正後再按確定）
          const closeEnd = Date.now() + 6000;
          let closed = false;
          while (active && Date.now() < closeEnd) {
            await sleep(180);
            if (!active) return;
            const pinErr = hasPinGuard(doc);
            if (pinErr) {
              stopArchiveConfirmWatcher();
              window.postMessage({
                type: 'GW_SPEED30_ARCHIVE_CONFIRMED',
                docNumber: cleanCellText(docNumber),
                verified: false,
                pinGuard: true,
                error: pinErr,
              }, origin);
              return;
            }
            const decEl = doc.getElementById('DecisionType');
            const wrap = decEl && (decEl.closest?.('.k-window, .modal, .form-box') || decEl);
            if (!decEl || !isVisible(wrap)) {
              closed = true;
              break;
            }
          }
          if (!active || !closed) {
            checking = false;
            return;
          }

          // 2. 等候清單 dataSource 重新載入後執行避坑 3 驗證（至多 3 秒）
          await sleep(420);
          const verifyEnd = Date.now() + 2600;
          let lastVer = null;
          while (active && Date.now() < verifyEnd) {
            lastVer = verifyArchiveCompleted(doc, docNumber, beforeSnapshot);
            if (lastVer.ok || lastVer.pinGuard || lastVer.hasError) break;
            await sleep(260);
          }
          if (!active) return;
          stopArchiveConfirmWatcher();
          window.postMessage({
            type: 'GW_SPEED30_ARCHIVE_CONFIRMED',
            docNumber: cleanCellText(docNumber),
            verified: Boolean(lastVer && lastVer.ok),
            pinGuard: Boolean(lastVer && lastVer.pinGuard),
            summary: (lastVer && lastVer.summary) || '',
            error: (lastVer && lastVer.error) || '',
            capturedFields,
          }, origin);
        } catch (err) {
          stopArchiveConfirmWatcher();
          window.postMessage({ type: 'GW_SPEED30_ARCHIVE_CONFIRMED', docNumber: cleanCellText(docNumber),
            verified: false, pinGuard: Boolean(hasPinGuard(doc)), error: '歸檔複驗發生異常，已停止換筆。' }, origin);
        }
      })();
    };

    confirmBtn.addEventListener('click', onConfirmClick, true);
    activeArchiveWatcherCleanup = () => {
      active = false;
      try { confirmBtn.removeEventListener('click', onConfirmClick, true); } catch (e) { /* ignore */ }
    };
  }

  async function waitForElement(doc, finder, timeoutMs = 5000, opts = null) {
    const end = Date.now() + timeoutMs;
    while (Date.now() <= end) {
      assertNotAborted(opts);
      const pinErr = hasPinGuard(doc);
      if (pinErr) throw createPinGuardError(pinErr);
      let el = null;
      try { el = finder(); } catch (e) { el = null; }
      if (el) return el;
      await sleep(120);
    }
    return null;
  }

  function candidateDocsForGrid(doc) {
    const out = [];
    if (doc) out.push(doc);
    const gridEl = getToDoGridElement(doc);
    const gridDoc = gridEl && gridEl.ownerDocument;
    if (gridDoc && !out.includes(gridDoc)) out.push(gridDoc);
    return out;
  }

  function findElementAcrossDocs(docs, finder) {
    for (const d of docs) {
      if (!d) continue;
      try {
        const el = finder(d);
        if (el) return { el, doc: d };
      } catch (e) { /* ignore */ }
    }
    return null;
  }

  async function openAndFillArchiveModal(doc, docNumber, archiveOpts = {}, opts = null) {
    resetRunLog('ARCHIVE_FILL', {
      decisionType: String((archiveOpts && archiveOpts.decisionType) || '').trim(),
      hasUnitKw: Boolean(archiveOpts && archiveOpts.decisionUnit),
      hasUserKw: Boolean(archiveOpts && archiveOpts.decisionUser),
      hasQty: Boolean(archiveOpts && archiveOpts.quantity),
      watchConfirm: Boolean(archiveOpts && archiveOpts.watchConfirm),
    });
    if (!doc) return { ok: false, error: '找不到文件環境', runLog: lastRunLog };
    assertNotAborted(opts);
    const pinErr = hasPinGuard(doc);
    if (pinErr) {
      logRunStep('archive_pin_guard');
      return { ok: false, pinGuard: true, error: pinErr, runLog: lastRunLog, snapshot: snapshotSpeed30StateSafe(doc) };
    }

    const decisionType = String(archiveOpts.decisionType || '').trim();
    if (!['3', '6'].includes(decisionType)) {
      logRunStep('archive_invalid_type');
      return { ok: false, error: '請先選擇歸檔決行類別：「單發（3）」或「單位檔案室(存查)（6）」。', runLog: lastRunLog };
    }
    const opinionText = cleanCellText(archiveOpts.opinionText || (decisionType === '3' ? '發' : '如擬'));
    if (decisionType === '3' ? opinionText !== '發' : !['如擬', '可'].includes(opinionText)) {
      return { ok: false, error: '決行類別與批示不符，已停止填寫。' };
    }

    const beforeSnapshot = snapshotGridState(doc, docNumber);
    const searchDocs = candidateDocsForGrid(doc);

    // 若歸檔彈窗尚未開啟，則勾選指定文號列並點工具列「決行歸檔註記」
    let decisionHit = findElementAcrossDocs(searchDocs, (d) => d.getElementById('DecisionType'));
    let decisionSel = decisionHit && decisionHit.el;
    let modalDoc = (decisionHit && decisionHit.doc) || doc;
    const isDecisionModalOpen = Boolean(decisionSel && isVisible(decisionSel.closest?.('.k-window, .modal, .form-box') || decisionSel));
    if (archiveOpts.batch && (!beforeSnapshot.presentInDataSource || isDecisionModalOpen)) {
      return { ok: false, error: '請先關閉舊歸檔視窗並核對清單上的本案文號。' };
    }
    if (archiveOpts.strictNewModal && isDecisionModalOpen) {
      return { ok: false, error: '偵測到先前開啟的歸檔視窗尚未關閉，請先關閉該視窗再點新案件，避免填錯公文。' };
    }
    if (!isDecisionModalOpen) {
      const picked = selectOnlyRowCheckbox(doc, docNumber);
      logRunStep('archive_select_row', { ok: picked.ok });
      if (!picked.ok) return { ok: false, error: picked.error, runLog: lastRunLog, snapshot: snapshotSpeed30StateSafe(doc) };

      const btnHit = findElementAcrossDocs(candidateDocsForGrid(doc), (d) => {
        const b = d.querySelector && d.querySelector('a[data-speed-id="DecisionArchiveNotes"]');
        return b && isVisible(b) ? b : null;
      });
      const archiveBtn = btnHit && btnHit.el;
      if (!archiveBtn) {
        logRunStep('archive_trigger_missing');
        return { ok: false, error: '找不到工具列「決行歸檔註記」按鈕，請確認目前位於待辦／待歸檔清單頁。', runLog: lastRunLog, snapshot: snapshotSpeed30StateSafe(doc) };
      }
      await sleep(120);
      assertNotAborted(opts);
      const pinBeforeClick = hasPinGuard(doc);
      if (pinBeforeClick) return { ok: false, pinGuard: true, error: pinBeforeClick, runLog: lastRunLog };
      archiveBtn.click();

      decisionHit = await waitForElement(
        doc,
        () => findElementAcrossDocs(candidateDocsForGrid(doc), (d) => d.getElementById('DecisionType')),
        5000,
        opts
      );
      decisionSel = decisionHit && decisionHit.el;
      modalDoc = (decisionHit && decisionHit.doc) || doc;
      logRunStep('archive_modal_wait', { opened: Boolean(decisionSel) });
      if (!decisionSel) {
        return { ok: false, error: '點擊「決行歸檔註記」後未偵測到歸檔彈窗（#DecisionType），請檢查系統是否有提示訊息。', runLog: lastRunLog, snapshot: snapshotSpeed30StateSafe(doc) };
      }
    } else {
      logRunStep('archive_modal_already_open');
    }

    assertNotAborted(opts);
    const pinMid = hasPinGuard(doc);
    if (pinMid) return { ok: false, pinGuard: true, error: pinMid };

    const pickedLabel = await selectKendoDropdownByValue(modalDoc, decisionSel, decisionType, opts);
    if (!pickedLabel) {
      return { ok: false, error: `無法設定決行類別代碼「${decisionType}」，請人工核對歸檔表單。` };
    }

    // 等待分類號／案次號連動載入穩定（至多 1.6 秒）
    const folderSel = modalDoc.getElementById('FolderNumber');
    const classSel = modalDoc.getElementById('ClassificationNumberIdentityList');
    const waitEnd = Date.now() + 1600;
    while (Date.now() < waitEnd) {
      assertNotAborted(opts);
      const hasClass = classSel && classSel.options && classSel.options.length > 0;
      const hasFolder = folderSel && folderSel.options && folderSel.options.length > 0;
      if (hasClass || hasFolder) break;
      await sleep(140);
    }
    await sleep(160);

    const descEl = modalDoc.getElementById('DecisionDescription');
    if (descEl && opinionText) {
      setFieldValue(descEl, opinionText);
    }

    const filledParts = [pickedLabel, opinionText ? `批示「${opinionText}」` : ''].filter(Boolean);
    const warnings = [];
    const decisionUnitKw = cleanCellText(archiveOpts.decisionUnit);
    const decisionUserKw = cleanCellText(archiveOpts.decisionUser);
    const rawQty = cleanCellText(archiveOpts.quantity);
    const qtyNum = Number(rawQty);
    const quantityStr = (rawQty && Number.isInteger(qtyNum) && qtyNum >= 1 && qtyNum <= 9999) ? String(qtyNum) : '';

    // 決行單位（#DecisionDecisionUnitId，data-role="speeddropdownlist"）→ 連動等待決行人員載入
    const unitSel = modalDoc.getElementById('DecisionDecisionUnitId');
    const userSel = modalDoc.getElementById('DecisionUserId');
    let pickedUnitText = '';
    if (decisionUnitKw && unitSel) {
      // 等待單位清單載入完成（至多 1.5 秒）
      const unitWaitEnd = Date.now() + 1500;
      while (Date.now() < unitWaitEnd && listDropDownEntries(modalDoc, unitSel).length === 0) {
        assertNotAborted(opts);
        await sleep(120);
      }
      const unitRes = await selectKendoDropdownByMatch(modalDoc, unitSel, decisionUnitKw, opts);
      logRunStep('archive_set_unit', {
        optCount: listDropDownEntries(modalDoc, unitSel).length,
        hasWidget: Boolean(getKendoDropDownWidget(modalDoc, unitSel)),
        matched: unitRes.ok,
      });
      if (unitRes.ok) {
        pickedUnitText = unitRes.text;
        filledParts.push(`單位「${pickedUnitText}」`);
        // 選完決行單位後等待連動之「決行人員」清單載入（至多 2.5 秒）
        if (userSel) {
          const userWaitEnd = Date.now() + 2500;
          while (Date.now() < userWaitEnd) {
            assertNotAborted(opts);
            const userEntries = listDropDownEntries(modalDoc, userSel);
            if (userEntries.length > 0 && (!decisionUserKw || userEntries.some((e) => e.val === decisionUserKw || e.text === decisionUserKw || e.text.includes(decisionUserKw)))) {
              break;
            }
            await sleep(140);
          }
          await sleep(120);
          logRunStep('archive_wait_users', { optCount: listDropDownEntries(modalDoc, userSel).length });
        }
      } else {
        warnings.push(`決行單位未命中「${decisionUnitKw}」`);
      }
    }

    // 決行人員（#DecisionUserId，data-role="speeddropdownlist"）
    let pickedUserText = '';
    if (decisionUserKw && userSel) {
      const userRes = await selectKendoDropdownByMatch(modalDoc, userSel, decisionUserKw, opts);
      logRunStep('archive_set_user', {
        optCount: listDropDownEntries(modalDoc, userSel).length,
        hasWidget: Boolean(getKendoDropDownWidget(modalDoc, userSel)),
        matched: userRes.ok,
      });
      if (userRes.ok) {
        pickedUserText = userRes.text;
        filledParts.push(`人員「${pickedUserText}」`);
      } else {
        warnings.push(`決行人員未命中「${decisionUserKw}」`);
      }
    }

    // 數量（#Quantity，預設 0 屬必填欄）
    const qtyEl = modalDoc.getElementById('Quantity');
    let filledQty = '';
    if (quantityStr && qtyEl && !qtyEl.disabled) {
      setFieldValue(qtyEl, quantityStr);
      const win = modalDoc.defaultView || (IS_BROWSER ? window : null);
      const $ = win && (win.jQuery || win.$);
      if ($ && typeof $(qtyEl).trigger === 'function') {
        try { $(qtyEl).trigger('change'); } catch (e) { /* ignore */ }
      }
      filledQty = quantityStr;
      filledParts.push(`數量 ${quantityStr} 頁`);
      logRunStep('archive_set_qty', { applied: true });
    }

    // 執行結束自動檢查：核對必填欄（決行單位、決行人員、數量）是否確實就定位
    const archiveIssues = warnings.map((w) => ({ field: '歸檔欄位', reason: w }));
    if (unitSel && !readDropDownSelectedText(modalDoc, unitSel) && !warnings.some((w) => w.includes('決行單位'))) {
      archiveIssues.push({ field: '決行單位', reason: '尚未選取（可先在視窗選一次再按「📌 抓視窗」記住）' });
    }
    if (userSel && !readDropDownSelectedText(modalDoc, userSel) && !warnings.some((w) => w.includes('決行人員'))) {
      archiveIssues.push({ field: '決行人員', reason: '尚未選取' });
    }
    if (qtyEl) {
      const curQtyNum = Number(cleanCellText(qtyEl.value));
      if (!Number.isInteger(curQtyNum) || curQtyNum < 1) {
        archiveIssues.push({ field: '數量', reason: '目前為 0（屬必填欄，請填入頁數）' });
      }
    }

    const pinFinal = hasPinGuard(doc);
    if (pinFinal) return { ok: false, pinGuard: true, error: pinFinal, runLog: lastRunLog, snapshot: snapshotSpeed30StateSafe(modalDoc) };

    const archiveSnap = snapshotSpeed30StateSafe(modalDoc);
    logRunStep('archive_self_check', { issueCount: archiveIssues.length, unitSelected: archiveSnap.unitSelected, userSelected: archiveSnap.userSelected, quantityValid: archiveSnap.quantityValid });

    // 🔒 安全護欄：絕不自動點擊確定送出！改以紅框標示 a[data-speed-control="Confirmed"]
    const confirmBtn = modalDoc.querySelector('a[data-speed-control="Confirmed"]')
      || [...modalDoc.querySelectorAll('.form-footer a.btn-primary, .k-window a.btn-primary')].find((a) => isVisible(a) && /確定/.test(a.textContent || ''));
    const warnSuffix = warnings.length ? `（⚠ ${warnings.join('、')}，請人工補選）` : '';
    const autoNextHint = archiveOpts.watchConfirm ? '，送出成功後將自動開啟下一筆' : '';
    if (!confirmBtn && archiveOpts.batch) return { ok: false, error: '找不到歸檔確認按鈕，請核對視窗。' };
    if (confirmBtn) {
      highlightGuard(
        modalDoc,
        confirmBtn,
        `🔒 已備妥：${filledParts.join('／')}${warnSuffix}。請核對無誤後親自點擊紅框「確定」${autoNextHint}。`
      );
      if (archiveOpts.watchConfirm && opts && opts.origin) {
        attachArchiveConfirmWatcher(doc, confirmBtn, docNumber, beforeSnapshot, opts.origin);
      } else {
        stopArchiveConfirmWatcher();
      }
    }

    return {
      ok: true,
      pausedAtConfirm: true,
      autoSubmitted: false,
      docNumber: cleanCellText(docNumber),
      decisionType,
      decisionLabel: pickedLabel,
      opinionText,
      decisionUnit: pickedUnitText,
      decisionUser: pickedUserText,
      quantity: filledQty,
      warnings,
      issues: archiveIssues,
      runLog: lastRunLog,
      snapshot: archiveSnap,
      beforeSnapshot,
      summary: `已備妥歸檔：${filledParts.join('／')}${warnSuffix}（停在確定前，不自動送出）`,
    };
  }

  function verifyArchiveCompleted(doc, docNumber, beforeSnapshot = null) {
    if (!doc) return { ok: false, error: '找不到頁面環境' };
    const pinErr = hasPinGuard(doc);
    if (pinErr) return { ok: false, pinGuard: true, error: pinErr };

    const searchDocs = candidateDocsForGrid(doc);
    // 1. 檢查歸檔彈窗是否仍開啟（含同源 iframe）
    const openModalHit = findElementAcrossDocs(searchDocs, (d) => {
      const sel = d.getElementById('DecisionType');
      const wrap = sel && (sel.closest?.('.k-window, .modal, .form-box') || sel);
      return wrap && isVisible(wrap) ? wrap : null;
    });
    if (openModalHit) {
      return { ok: false, stillOpen: true, error: `文號 ${docNumber} 的歸檔彈窗尚未關閉，請先完成送出或取消後再繼續。` };
    }

    // 2. 檢查是否有可見錯誤訊息（含同源 iframe）
    const errHit = findElementAcrossDocs(searchDocs, (d) => {
      const nodes = [...(d.querySelectorAll ? d.querySelectorAll('.k-notification-error, .alert-danger, .validation-summary-errors, .field-validation-error') : [])];
      return nodes.find((el) => isVisible(el) && cleanCellText(el.textContent)) || null;
    });
    if (errHit && errHit.el) {
      return { ok: false, hasError: true, error: `偵測到系統錯誤提示（${cleanCellText(errHit.el.textContent).slice(0, 60)}），已暫停請人工核對。` };
    }

    // 3. 避坑 3：不得單憑 DOM 找不到就判成功，須驗證 dataSource 確無該文號且筆數減少，或該筆決行／結案狀態已更新
    const after = snapshotGridState(doc, docNumber);
    if (!after.hasDataSource) {
      return { ok: false, uncertain: true, error: `無法讀取清單資料源（dataSource）以核對文號 ${docNumber} 歸檔狀態，已安全暫停請人工確認。` };
    }

    if (!beforeSnapshot?.hasDataSource || !beforeSnapshot.presentInDataSource) {
      return { ok: false, uncertain: true, error: '缺少歸檔前的案件紀錄，已停止換筆。' };
    }
    const prevTotal = beforeSnapshot && typeof beforeSnapshot.total === 'number' ? beforeSnapshot.total : null;
    if (!after.presentInDataSource) {
      if (prevTotal != null && typeof after.total === 'number' && after.total < prevTotal) {
        return { ok: true, verified: true, summary: `文號 ${docNumber} 已確認從清單移除（總筆數 ${prevTotal ?? '—'} → ${after.total}）。` };
      }
      return {
        ok: false,
        uncertain: true,
        error: `目前頁資料源未見文號 ${docNumber}，但清單總筆數未減少（仍為 ${after.total}，可能位於其他分頁），已安全暫停請人工核對。`,
      };
    }

    const prevDec = cleanCellText(beforeSnapshot && beforeSnapshot.decisionDate);
    const prevClose = cleanCellText(beforeSnapshot && beforeSnapshot.closeoutDate);
    if ((!prevDec && after.decisionDate) || (!prevClose && after.closeoutDate)) {
      return { ok: true, verified: true, summary: `文號 ${docNumber} 決行／結案註記狀態已更新。` };
    }

    return {
      ok: false,
      uncertain: true,
      error: `文號 ${docNumber} 仍存在於清單且決行／結案狀態未變化，無法確認歸檔是否成功，已安全暫停請人工確認。`,
    };
  }

  async function openProjectControlForDoc(doc, docNumber, payload = {}, opts = null) {
    if (!doc) return { ok: false, error: '找不到頁面環境' };
    assertNotAborted(opts);
    const pinErr = hasPinGuard(doc);
    if (pinErr) return { ok: false, pinGuard: true, error: pinErr };

    // 防呆：若已有專案管制申請表單開啟中，先請承辦人關閉避免填錯公文
    const existingForm = findElementAcrossDocs(candidateDocsForGrid(doc), (d) => {
      const el = d.getElementById('ApplyMonitorItem') || d.getElementById('ApplyDescription') || d.getElementById('ApplyProjectControl');
      return el && isVisible(el.closest?.('.k-window, .modal, form') || el) ? el : null;
    });
    if (existingForm) {
      return { ok: false, error: '偵測到先前開啟的專案管制申請視窗尚未關閉，請先關閉後再開啟新案件，避免填錯公文。' };
    }

    const found = findRowByDocNumber(doc, docNumber);
    if (!found) {
      return { ok: false, error: `目前清單找不到文號「${docNumber}」，請先切至對應頁面後重試。` };
    }
    const triggerBtn = (found.tr.querySelector && found.tr.querySelector('a[data-speed-id="applyDocToProjectControl"]'))
      || (found.ltr && found.ltr.querySelector && found.ltr.querySelector('a[data-speed-id="applyDocToProjectControl"]'));
    if (!triggerBtn) {
      return {
        ok: false,
        error: `文號「${docNumber}」該列未顯示「專案管制申請」按鈕（applyDocToProjectControl），請先切換至「表單作業 → 專案管制案件申請」清單再操作。`,
      };
    }
    triggerBtn.click();

    const openedHit = await waitForElement(
      doc,
      () => findElementAcrossDocs(candidateDocsForGrid(doc), (d) => d.getElementById('ApplyMonitorItem') || d.getElementById('ApplyDescription') || d.getElementById('ApplyProjectControl')),
      5500,
      opts
    );
    if (!openedHit || !openedHit.el) {
      return { ok: false, error: `點擊文號「${docNumber}」專案管制申請鈕後表單未載入，請檢查系統提示。` };
    }
    await sleep(160);
    return fillExtensionModal(payload, openedHit.doc || doc, opts);
  }

  function openDocFromGrid(doc, docNumber) {
    if (!doc) return { ok: false, error: '找不到頁面環境' };
    const pinErr = hasPinGuard(doc);
    if (pinErr) return { ok: false, pinGuard: true, error: pinErr };
    const found = findRowByDocNumber(doc, docNumber);
    if (!found) {
      return { ok: false, error: `目前清單頁面找不到文號「${docNumber}」，請翻至該文號所在分頁後再試。` };
    }
    const link = (found.tr.querySelector && found.tr.querySelector('a[data-speed-id="docNumber"]'))
      || (found.ltr && found.ltr.querySelector && found.ltr.querySelector('a[data-speed-id="docNumber"]'));
    if (!link) {
      return { ok: false, error: `文號「${docNumber}」該列找不到開文連結（a[data-speed-id="docNumber"]）。` };
    }
    link.click();
    return { ok: true, docNumber: cleanCellText(docNumber), summary: `已開啟公文 ${docNumber}` };
  }

  // ---------- Kendo Grid「小幫手」快捷欄（置於「速／密」左側，同步對齊 colgroup／thead／tbody） ----------
  let helperColEnabled = true;

  function findHelperInsertIndex(headerTable) {
    if (!headerTable || !headerTable.querySelector) return -1;
    const hRow = headerTable.querySelector('thead tr:not(.k-filter-row)') || headerTable.querySelector('thead tr');
    if (!hRow || !hRow.children) return -1;
    const cells = Array.prototype.slice.call(hRow.children);
    const existingIdx = cells.findIndex((c) => c.classList && c.classList.contains('gw-helper-th'));
    if (existingIdx >= 0) return existingIdx;
    const findByText = (re) => cells.findIndex((c) => re.test(cleanCellText(c.textContent)));
    const idxSu = findByText(/^速$/);
    if (idxSu >= 0) return idxSu;
    const idxMi = findByText(/^密$/);
    if (idxMi >= 0) return idxMi;
    const idxDoc = findByText(/公文文號/);
    if (idxDoc >= 0) return idxDoc;
    return -1;
  }

  function isHiddenHeaderCell(cell) {
    if (!cell || !cell.style) return false;
    return String(cell.style.display || '').toLowerCase() === 'none'
      || Boolean(cell.hidden);
  }

  function mapHeaderIdxToColgroupIdx(headerTable, cg, insertIdx) {
    if (insertIdx < 0 || !cg || !cg.children) return insertIdx;
    const hRow = headerTable && headerTable.querySelector
      ? (headerTable.querySelector('thead tr:not(.k-filter-row)') || headerTable.querySelector('thead tr'))
      : null;
    if (!hRow || !hRow.children) return insertIdx;
    const ths = Array.prototype.slice.call(hRow.children);
    if (cg.children.length < ths.length) {
      let vis = 0;
      for (let i = 0; i < Math.min(insertIdx, ths.length); i += 1) {
        if (!isHiddenHeaderCell(ths[i])) vis += 1;
      }
      return vis;
    }
    return insertIdx;
  }

  function adjustHelperTableWidth(table, nextAddedPx) {
    if (!table || !table.style) return;
    const prevAdded = Number((table.dataset && table.dataset.gwHelperAddedPx) || 0);
    const delta = nextAddedPx - prevAdded;
    if (!delta) return;
    const rawW = String(table.style.width || '').trim();
    const m = rawW.match(/^(\d+(?:\.\d+)?)px$/i);
    if (m) {
      const cur = Number(m[1]);
      if (Number.isFinite(cur) && cur + delta > 0) {
        table.style.width = `${Math.round(cur + delta)}px`;
      }
    }
    if (table.dataset) {
      if (nextAddedPx > 0) table.dataset.gwHelperAddedPx = String(nextAddedPx);
      else delete table.dataset.gwHelperAddedPx;
    }
  }

  function syncHelperColgroup(doc, table, insertIdx, colWidth, headerTable = null) {
    if (!table || !table.querySelector) return;
    const cg = table.querySelector('colgroup');
    if (!cg) return;
    let col = cg.querySelector('col.gw-helper-col');
    if (!col) {
      col = doc.createElement('col');
      col.className = 'gw-helper-col';
      const colIdx = mapHeaderIdxToColgroupIdx(headerTable || table, cg, insertIdx);
      const refCol = colIdx >= 0 && cg.children && cg.children[colIdx] ? cg.children[colIdx] : null;
      if (refCol && cg.insertBefore) cg.insertBefore(col, refCol);
      else cg.appendChild(col);
    }
    col.style.width = `${colWidth}px`;
    adjustHelperTableWidth(table, colWidth);
  }

  function clearGridHelperColumn(gridEl) {
    if (!gridEl || !gridEl.querySelectorAll) return;
    const { headerTable, contentTable } = getUnlockedGridTables(gridEl);
    gridEl.querySelectorAll('.gw-helper-col, .gw-helper-th, .gw-helper-td').forEach((n) => {
      try { n.remove(); } catch (e) {}
    });
    adjustHelperTableWidth(headerTable, 0);
    adjustHelperTableWidth(contentTable, 0);
  }

  function renderGridHelperColumn(doc, origin) {
    if (!doc) return { ok: false, inserted: 0, insertIdx: -1 };
    const gridEl = getToDoGridElement(doc);
    if (!gridEl) return { ok: false, inserted: 0, insertIdx: -1 };
    const gridDoc = gridEl.ownerDocument || doc;
    const grid = getKendoGridInstance(gridDoc, gridEl);
    const { headerTable, contentTable } = getUnlockedGridTables(gridEl);
    if (!contentTable) return { ok: false, inserted: 0, insertIdx: -1 };

    if (!helperColEnabled) {
      clearGridHelperColumn(gridEl);
      return { ok: true, inserted: 0, insertIdx: -1, removed: true };
    }

    const trs = [...contentTable.querySelectorAll('tbody tr[data-uid]')].filter((tr) => {
      if (tr.classList && (tr.classList.contains('k-grouping-row') || tr.classList.contains('k-detail-row'))) return false;
      if (tr.closest && tr.closest('.k-grid-content-locked')) return false;
      return true;
    });

    const hasArchiveToolbar = Boolean(
      findElementAcrossDocs(candidateDocsForGrid(doc), (d) => d.querySelector && d.querySelector('a[data-speed-id="DecisionArchiveNotes"]'))
    );
    const lockedByUid = getLockedRowMap(gridEl);
    const hasAnyProjectBtn = trs.some((tr) => {
      const uid = cleanCellText(tr.getAttribute && tr.getAttribute('data-uid'));
      const ltr = uid ? (lockedByUid.get(uid) || null) : null;
      return Boolean(
        (tr.querySelector && tr.querySelector('a[data-speed-id="applyDocToProjectControl"]'))
        || (ltr && ltr.querySelector && ltr.querySelector('a[data-speed-id="applyDocToProjectControl"]'))
      );
    });
    if (!hasArchiveToolbar && !hasAnyProjectBtn) {
      clearGridHelperColumn(gridEl);
      return { ok: true, inserted: 0, insertIdx: -1, removed: true };
    }
    const colWidth = (hasArchiveToolbar && hasAnyProjectBtn) ? 118 : 68;
    const insertIdx = findHelperInsertIndex(headerTable);

    if (headerTable) {
      syncHelperColgroup(gridDoc, headerTable, insertIdx, colWidth, headerTable);
      const hRow = headerTable.querySelector('thead tr:not(.k-filter-row)') || headerTable.querySelector('thead tr');
      if (hRow) {
        let th = hRow.querySelector('.gw-helper-th');
        if (!th) {
          th = gridDoc.createElement('th');
          th.className = 'k-header gw-helper-th';
          th.textContent = '小幫手';
          const refTh = insertIdx >= 0 && hRow.children && hRow.children[insertIdx] ? hRow.children[insertIdx] : null;
          if (refTh && hRow.insertBefore) hRow.insertBefore(th, refTh);
          else hRow.appendChild(th);
        }
        th.style.cssText = `width:${colWidth}px;text-align:center;font-weight:800;color:#14532d;background:#eef8f1;padding:4px 2px;white-space:nowrap;`;
      }
      const fRow = headerTable.querySelector('thead tr.k-filter-row');
      if (fRow && !fRow.querySelector('.gw-helper-th')) {
        const fTh = gridDoc.createElement('th');
        fTh.className = 'gw-helper-th';
        const refF = insertIdx >= 0 && fRow.children && fRow.children[insertIdx] ? fRow.children[insertIdx] : null;
        if (refF && fRow.insertBefore) fRow.insertBefore(fTh, refF);
        else fRow.appendChild(fTh);
      }
    }
    syncHelperColgroup(gridDoc, contentTable, insertIdx, colWidth, headerTable);

    let inserted = 0;
    for (const tr of trs) {
      if (tr.querySelector('.gw-helper-td')) continue;

      let docNo = '';
      const uid = cleanCellText(tr.getAttribute && tr.getAttribute('data-uid'));
      const ltr = uid ? (lockedByUid.get(uid) || null) : null;
      if (grid && typeof grid.dataItem === 'function') {
        try {
          const di = grid.dataItem(tr);
          if (di && di.DocNumber != null) docNo = cleanCellText(di.DocNumber);
        } catch (e) { /* ignore */ }
      }
      if (!docNo) {
        for (const rowNode of [tr, ltr]) {
          if (!rowNode || !rowNode.querySelector) continue;
          const a = rowNode.querySelector('a[data-speed-id="docNumber"]');
          if (a && cleanCellText(a.textContent)) { docNo = cleanCellText(a.textContent); break; }
        }
      }

      const td = gridDoc.createElement('td');
      td.className = 'gw-helper-td';
      td.style.cssText = `width:${colWidth}px;white-space:nowrap;text-align:center;padding:2px 3px;`;

      if (docNo) {
        const makeBtn = (txt, action, title) => {
          const b = gridDoc.createElement('button');
          b.type = 'button';
          b.textContent = txt;
          b.title = title;
          b.style.cssText = 'margin:0 1px;padding:2px 5px;border:1px solid #1f6640;border-radius:5px;background:#f4fbf6;color:#14532d;font:700 11px/1.3 "Microsoft JhengHei",sans-serif;cursor:pointer;';
          b.addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            if (origin && IS_BROWSER) {
              window.postMessage({ type: 'GW_SPEED30_ROW_ACTION', docNumber: docNo, action }, origin);
            }
          });
          return b;
        };

        const rowHasProjectBtn = Boolean(
          (tr.querySelector && tr.querySelector('a[data-speed-id="applyDocToProjectControl"]'))
          || (ltr && ltr.querySelector && ltr.querySelector('a[data-speed-id="applyDocToProjectControl"]'))
        );
        if (rowHasProjectBtn) {
          td.appendChild(makeBtn('📋 專案', 'project_control', `一鍵開啟並填入 ${docNo} 專案管制申請（不自動送出）`));
        }
        if (hasArchiveToolbar) {
          td.appendChild(makeBtn('📁 歸檔', 'archive', `一鍵開啟並填入 ${docNo} 決行歸檔註記（不自動送出）`));
        }
        inserted += 1;
      }
      const refTd = insertIdx >= 0 && tr.children && tr.children[insertIdx] ? tr.children[insertIdx] : null;
      if (refTd && tr.insertBefore) tr.insertBefore(td, refTd);
      else tr.appendChild(td);
    }

    if (grid && !grid.__gwHelperBound && typeof grid.bind === 'function') {
      grid.__gwHelperBound = true;
      grid.bind('dataBound', () => {
        setTimeout(() => renderGridHelperColumn(doc, origin), 60);
      });
    }
    return { ok: true, inserted, insertIdx, colWidth };
  }

  if (IS_BROWSER) {
    let busy = false;
    let activeReqId = '';
    const targetOrigin = (window.location && window.location.origin && window.location.origin !== 'null')
      ? window.location.origin
      : null;

    if (targetOrigin) {
      window.addEventListener('message', async (ev) => {
        if (ev.source !== window || ev.origin !== targetOrigin || !ev.data || typeof ev.data !== 'object') return;
        const { type, reqId, payload } = ev.data;
        if (type === 'GW_SPEED30_EXT_ABORT') {
          if (!reqId || reqId === activeReqId) currentRunToken += 1;
          return;
        }
        const VALID_TYPES = new Set([
          'GW_SPEED30_EXT_FILL',
          'GW_SPEED30_REPORT_ASSIST',
          'GW_SPEED30_READ_GRID',
          'GW_SPEED30_OPEN_PROJECT_CONTROL',
          'GW_SPEED30_OPEN_ARCHIVE',
          'GW_SPEED30_READ_ARCHIVE_MODAL',
          'GW_SPEED30_STOP_ARCHIVE_WATCH',
          'GW_SPEED30_INSPECT_LOG',
          'GW_SPEED30_VERIFY_ARCHIVE',
          'GW_SPEED30_OPEN_DOC',
          'GW_SPEED30_TOGGLE_HELPER_COL',
        ]);
        if (!VALID_TYPES.has(type)) return;

        const reply = (res) => {
      const pin = hasPinGuard(document);
      if (pin || res.pinGuard || /PIN|憑證|HiPKI|密碼|讀卡機/i.test(res.error || '')) {
        res = { ...res, ok: false, pinGuard: true, error: pin || res.error || '憑證防護已停止操作。' };
      }
      window.postMessage({ type: 'GW_SPEED30_EXT_RESULT', reqId, ...res }, targetOrigin);
        };

        if (type === 'GW_SPEED30_READ_GRID') {
          try {
            const readRes = await readToDoGridRowsWithWait(document);
            renderGridHelperColumn(document, targetOrigin);
            reply(readRes);
          } catch (err) {
            reply({ ok: false, error: String((err && err.message) || err) });
          }
          return;
        }
        if (type === 'GW_SPEED30_TOGGLE_HELPER_COL') {
          helperColEnabled = !(payload && payload.enabled === false);
          renderGridHelperColumn(document, targetOrigin);
          reply({ ok: true, enabled: helperColEnabled });
          return;
        }
        if (type === 'GW_SPEED30_VERIFY_ARCHIVE') {
          try {
            stopArchiveConfirmWatcher();
            reply(verifyArchiveCompleted(document, payload && payload.docNumber, payload && payload.beforeSnapshot));
          } catch (err) {
            reply({ ok: false, error: String((err && err.message) || err) });
          }
          return;
        }
        if (type === 'GW_SPEED30_READ_ARCHIVE_MODAL') {
          try {
            const modalHit = findElementAcrossDocs(candidateDocsForGrid(document), (d) => d.getElementById('DecisionType'));
            reply(readArchiveModalState((modalHit && modalHit.doc) || document));
          } catch (err) {
            reply({ ok: false, error: String((err && err.message) || err) });
          }
          return;
        }
        if (type === 'GW_SPEED30_STOP_ARCHIVE_WATCH') {
          stopArchiveConfirmWatcher();
          reply({ ok: true });
          return;
        }
        if (type === 'GW_SPEED30_INSPECT_LOG') {
          const modalHit = findElementAcrossDocs(candidateDocsForGrid(document), (d) => d.getElementById('DecisionType'));
          reply({ ok: true, runLog: lastRunLog, snapshot: snapshotSpeed30StateSafe((modalHit && modalHit.doc) || document) });
          return;
        }
        if (type === 'GW_SPEED30_OPEN_DOC') {
          try {
            reply(openDocFromGrid(document, payload && payload.docNumber));
          } catch (err) {
            reply({ ok: false, error: String((err && err.message) || err) });
          }
          return;
        }

        if (busy) {
          reply({ ok: false, error: '目前已有專案管制申請或歸檔作業執行中，請稍候再試。' });
          return;
        }

        busy = true;
        activeReqId = String(reqId || '');
        const runToken = ++currentRunToken;
        try {
          let res;
          if (type === 'GW_SPEED30_EXT_FILL') {
            res = await fillExtensionModal(payload || {}, document, { runToken });
          } else if (type === 'GW_SPEED30_REPORT_ASSIST') {
            res = await assistReportViewer((payload && payload.mode) || ev.data.mode || 'pdf', document);
          } else if (type === 'GW_SPEED30_OPEN_PROJECT_CONTROL') {
            res = await openProjectControlForDoc(document, payload && payload.docNumber, (payload && payload.extPayload) || {}, { runToken });
          } else if (type === 'GW_SPEED30_OPEN_ARCHIVE') {
            res = await openAndFillArchiveModal(document, payload && payload.docNumber, (payload && payload.archiveOpts) || {}, { runToken, origin: targetOrigin });
          }
          reply(res || { ok: false, error: '未收到執行結果' });
        } catch (err) {
          logRunStep('error', { errType: String((err && err.name) || 'Error') });
          reply({ ok: false, error: String(err && err.message || err), runLog: lastRunLog, snapshot: snapshotSpeed30StateSafe(document) });
        } finally {
          busy = false;
          activeReqId = '';
        }
      });

      // 清單載入與切換分頁後自動掛載「小幫手」快捷欄（登入頁不啟動背景輪詢）
      const isLoginLike = () => /\/(?:login|account\/logon|signin)/i.test(window.location.pathname || '')
        || Boolean(document.querySelector('input[type="password"]'));
      if (!isLoginLike()) {
        let gridBindTries = 0;
        let helperSyncTimer = null;
        const scheduleHelperSync = (delayMs = 500) => {
          if (!helperColEnabled || isLoginLike()) return;
          if (helperSyncTimer) clearTimeout(helperSyncTimer);
          helperSyncTimer = setTimeout(() => {
            helperSyncTimer = null;
            const gEl = getToDoGridElement(document);
            if (gEl) renderGridHelperColumn(document, targetOrigin);
          }, delayMs);
        };
        const bindClickOnDoc = (d) => {
          if (!d || d.__gwHelperClickBound || !d.addEventListener) return;
          d.__gwHelperClickBound = true;
          d.addEventListener('click', (ev) => {
            const t = ev.target;
            if (t && t.closest && (t.closest('.k-tabstrip-items, .nav-tabs, .k-pager-wrap, [role="tab"], a, button'))) {
              scheduleHelperSync(700);
            }
          }, true);
        };
        bindClickOnDoc(document);
        const tryBindHelper = () => {
          if (isLoginLike()) return;
          gridBindTries += 1;
          const gEl = getToDoGridElement(document);
          if (gEl) {
            const gDoc = gEl.ownerDocument || document;
            bindClickOnDoc(gDoc);
            if (getKendoGridInstance(gDoc, gEl)) {
              renderGridHelperColumn(document, targetOrigin);
              return;
            }
          }
          if (gridBindTries < 10) setTimeout(tryBindHelper, 1500);
        };
        setTimeout(tryBindHelper, 900);
      }
    }
  }

  const exported = {
    isSpeed30ListPath,
    formatRocSlash,
    parseRocSlashToDate,
    computeTargetDate,
    selectMonitorItem,
    fillExtensionModal,
    assistReportViewer,
    getToDoGridElement,
    readToDoGridRows,
    findHelperInsertIndex,
    renderGridHelperColumn,
    getKendoDropDownWidget,
    selectKendoDropdownByMatch,
    readArchiveModalState,
    snapshotSpeed30StateSafe,
    openAndFillArchiveModal,
    verifyArchiveCompleted,
    openProjectControlForDoc,
    openDocFromGrid,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
