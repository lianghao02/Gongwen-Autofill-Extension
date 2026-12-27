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
  if (IS_BROWSER && window.__gwSpeed30Main) return;
  if (IS_BROWSER) window.__gwSpeed30Main = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function formatRocSlash(dateObj) {
    const rocY = dateObj.getFullYear() - 1911;
    const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
    const dd = String(dateObj.getDate()).padStart(2, '0');
    return `${rocY}/${mm}/${dd}`;
  }

  // 民國年 YYY/MM/DD（或西元 YYYY/MM/DD）安全轉為本地西元 Date 物件
  // 防止將民國年字串直接塞入 Kendo DatePicker / DataSource 後再被減一次 1911 變成負數年（如 -1797/12/23）
  function parseRocSlashToDate(raw) {
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
    const str = String(raw || '').trim();
    const m = str.match(/^(\d{2,4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
    if (!m) return null;
    const rawYear = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const day = parseInt(m[3], 10);
    if (!Number.isFinite(rawYear) || month < 1 || month > 12 || day < 1 || day > 31) return null;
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

  function hasPinGuard(doc) {
    const visited = new Set();
    const scanDoc = (d, depth) => {
      if (!d || depth > 5 || visited.has(d)) return '';
      visited.add(d);
      try {
        const title = String(d.title || '');
        if (/自然人憑證|憑證密碼|PIN\s*碼|讀卡機/i.test(title)) {
          return '偵測到憑證簽章視窗，已依安全護欄中止自動填入，請人工親自操作。';
        }
        const modalTitles = [...(d.querySelectorAll ? d.querySelectorAll('.k-window-title, .modal-title, .ui-dialog-title') : [])];
        if (modalTitles.some((t) => isVisible(t) && /自然人憑證|憑證密碼|PIN\s*碼|讀卡機/i.test(String(t.textContent || '')))) {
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
      } catch (e) { /* ignore */ }
      return '';
    };
    return scanDoc(doc, 0);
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
          if (guard) throw new Error(guard);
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
    if (guard) throw new Error(guard);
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
    if (!setFieldValue(inp, rocStr)) return false;
    if ($ && typeof $(inp).trigger === 'function') {
      try { $(inp).trigger('change'); } catch (e) { /* ignore */ }
    }

    if ($ && typeof $(inp).data === 'function' && adDate) {
      const dp = $(inp).data('kendoDatePicker') || $(inp).data('kendoDateTimePicker');
      if (dp && typeof dp.value === 'function') {
        let cur = null;
        try { cur = dp.value(); } catch (e) { /* ignore */ }
        const curOk = (cur instanceof Date && !Number.isNaN(cur.getTime()) && cur.getFullYear() >= 1911)
          || (typeof cur === 'string' && /^\d{2,3}\/\d{1,2}\/\d{1,2}/.test(cur.trim()));
        if (!curOk) {
          try {
            dp.value(adDate);
            if (typeof dp.trigger === 'function') dp.trigger('change');
            if (typeof $(inp).trigger === 'function') $(inp).trigger('change');
          } catch (e) { /* ignore */ }
          if (/^\d{4}[\/\-]/.test(String(inp.value || '').trim())) {
            setFieldValue(inp, rocStr);
            if (typeof $(inp).trigger === 'function') {
              try { $(inp).trigger('change'); } catch (e) { /* ignore */ }
            }
          }
        }
      }
    }
    return true;
  }

  async function waitForPlanInputs(doc, timeoutMs = 1500, opts = null) {
    const start = Date.now();
    const findAll = () => {
      const descInp = doc.getElementById('PlanWorkItemDesc')
        || doc.querySelector('input[name="PlanWorkItemDesc"], textarea[name="PlanWorkItemDesc"]');
      const startInp = doc.querySelector('input[name="PlanWorkDateTimeStart"]') || doc.getElementById('PlanWorkDateTimeStart');
      const endInp = doc.querySelector('input[name="PlanWorkDateTimeEnd"]') || doc.getElementById('PlanWorkDateTimeEnd');
      return { descInp, startInp, endInp };
    };
    while (Date.now() - start <= timeoutMs) {
      assertNotAborted(opts);
      const found = findAll();
      if (found.descInp && found.startInp && found.endInp) return found;
      await sleep(100);
    }
    return findAll();
  }

  async function fillPlanWorkItem(doc, descText, startRoc, endRoc, opts = null) {
    assertNotAborted(opts);
    const pinErr1 = hasPinGuard(doc);
    if (pinErr1) throw new Error(pinErr1);

    const gridEl = doc.getElementById('PlanWorkItemGrid');
    const win = doc.defaultView || (IS_BROWSER ? window : null);
    const $ = win && (win.jQuery || win.$);
    const startDate = parseRocSlashToDate(startRoc);
    const endDate = parseRocSlashToDate(endRoc);

    const addBtn = doc.querySelector('#todo-PasswordPeriod > a.btn.btn-default')
      || [...doc.querySelectorAll('#todo-PasswordPeriod a')].find((a) => /新增預定工作事項/.test(a.textContent || ''));
    if (addBtn) {
      addBtn.click();
      await sleep(180);
    }

    const { descInp, startInp, endInp } = await waitForPlanInputs(doc, addBtn ? 1500 : 120, opts);
    assertNotAborted(opts);
    const pinErr2 = hasPinGuard(doc);
    if (pinErr2) throw new Error(pinErr2);

    if (addBtn || descInp || startInp || endInp) {
      if (![descInp, startInp, endInp].every(el => el && !el.disabled && el.type !== 'password')) {
        throw new Error('預定工作事項欄位不齊，已停止儲存，請人工核對說明、起日和迄日。');
      }
      setFieldValue(descInp, descText);
      setDatePickerValue(startInp, startRoc, startDate, $);
      setDatePickerValue(endInp, endRoc, endDate, $);
      await sleep(160);
      assertNotAborted(opts);
      const pinErr3 = hasPinGuard(doc);
      if (pinErr3) throw new Error(pinErr3);
      const saveBtn = doc.querySelector('#todo-PasswordPeriod > a.btn.btn-primary')
        || [...doc.querySelectorAll('#todo-PasswordPeriod a')].find((a) => /儲存預定工作事項/.test(a.textContent || ''));
      if (saveBtn) saveBtn.click();
      return true;
    }

    if (gridEl && $ && typeof $(gridEl).data === 'function') {
      const grid = $(gridEl).data('kendoGrid');
      if (grid && grid.dataSource && typeof grid.dataSource.add === 'function') {
        const fields = (grid.dataSource.options && grid.dataSource.options.schema && grid.dataSource.options.schema.model && grid.dataSource.options.schema.model.fields) || {};
        const startIsDate = fields.PlanWorkDateTimeStart && fields.PlanWorkDateTimeStart.type === 'date';
        const endIsDate = fields.PlanWorkDateTimeEnd && fields.PlanWorkDateTimeEnd.type === 'date';
        grid.dataSource.add({
          PlanWorkItemDesc: descText,
          PlanWorkDateTimeStart: startIsDate ? (startDate || startRoc) : startRoc,
          PlanWorkDateTimeEnd: endIsDate ? (endDate || endRoc) : endRoc,
        });
        await sleep(160);
        assertNotAborted(opts);
        const guard = hasPinGuard(doc);
        if (guard) throw new Error(guard);
        const saveBtn = doc.querySelector('#todo-PasswordPeriod > a.btn.btn-primary')
          || [...doc.querySelectorAll('#todo-PasswordPeriod a')].find((a) => /儲存預定工作事項/.test(a.textContent || ''));
        if (saveBtn) saveBtn.click();
        return true;
      }
    }

    return false;
  }

  const VALID_REASON_RE = /^Reasons([1-6]|Z)$/;

  async function fillExtensionModal(payload = {}, doc = (IS_BROWSER ? document : null), opts = null) {
    if (!doc) return { ok: false, error: '找不到文件環境' };
    assertNotAborted(opts);
    const pinErr = hasPinGuard(doc);
    if (pinErr) return { ok: false, error: pinErr };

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
    if (pinErrMid) return { ok: false, error: pinErrMid };

    // 3. 變更後限辦天數／日期（若使用者有指定 > 0 天數才覆寫；否則沿用系統帶出值）
    const customDays = Number(payload.days || 0);
    const daysEl = doc.getElementById('ApplicationDays');
    const win = doc.defaultView || (IS_BROWSER ? window : null);
    const $ = win && (win.jQuery || win.$);
    if (Number.isFinite(customDays) && customDays > 0 && customDays <= 365) {
      const target = computeTargetDate(customDays, now);
      if (daysEl) setFieldValue(daysEl, String(target.days));
      if (deadlineEl) setDatePickerValue(deadlineEl, target.rocSlash, parseRocSlashToDate(target.rocSlash), $);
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
    const reasonText = String(payload.reason || '').trim();
    if (descEl && reasonText) {
      setFieldValue(descEl, reasonText);
      filled.push('申請原因');
    }

    // 6. 預定工作事項（優先帶入 #Subject 主旨，找不到時退回申請原因，起日為今日、迄日為 #ApplicationDeadline）
    const subjNode = doc.getElementById('Subject');
    const subjectVal = String((subjNode && (subjNode.value || subjNode.textContent)) || '').trim();
    const workTpl = String(payload.workItemTemplate || '{主旨}').trim();
    const workDesc = workTpl.replace(/\{主旨\}/g, subjectVal || reasonText || '辦理本案相關作業');
    const endRoc = String((deadlineEl && deadlineEl.value) || '').trim() || computeTargetDate(customDays || 30, now).rocSlash;

    if (workDesc) {
      const workOk = await fillPlanWorkItem(doc, workDesc, todayRoc, endRoc, opts);
      if (workOk) filled.push(`預定工作事項（${todayRoc}～${endRoc}）`);
    }

    // 🔒 最保守護欄：絕不自動點擊 #ApplyProjectControl（申請），改以紅框高亮停手！
    if (applyBtn) {
      highlightGuard(
        doc,
        applyBtn,
        '🔒 專案管制申請欄位與預定工作事項已填入完成，請目視核對日期與原因無誤後，親自按紅框「申請」。'
      );
    }

    return {
      ok: filled.length > 0,
      pausedAtConfirm: true,
      autoSubmitted: false,
      endRoc,
      filled,
      error: filled.length ? '' : '未找到可寫入的專案管制申請欄位',
    };
  }

  // ---------- 專案管制申請單報表預覽頁（DevExpress ReportViewer）列印／匯出 PDF 輔助 ----------
  async function assistReportViewer(mode = 'pdf', doc = (IS_BROWSER ? document : null)) {
    if (!doc) return { ok: false, error: '找不到報表頁面' };
    const pinErr = hasPinGuard(doc);
    if (pinErr) return { ok: false, error: pinErr };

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
        if (type !== 'GW_SPEED30_EXT_FILL' && type !== 'GW_SPEED30_REPORT_ASSIST') return;

        const reply = (res) => {
          window.postMessage({ type: 'GW_SPEED30_EXT_RESULT', reqId, ...res }, targetOrigin);
        };

        if (busy) {
          reply({ ok: false, error: '目前已有專案管制申請或報表作業執行中，請稍候再試。' });
          return;
        }

        busy = true;
        activeReqId = String(reqId || '');
        const runToken = ++currentRunToken;
        try {
          const res = type === 'GW_SPEED30_EXT_FILL'
            ? await fillExtensionModal(payload || {}, document, { runToken })
            : await assistReportViewer((payload && payload.mode) || ev.data.mode || 'pdf', document);
          reply(res);
        } catch (err) {
          reply({ ok: false, error: String(err && err.message || err) });
        } finally {
          busy = false;
          activeReqId = '';
        }
      });
    }
  }

  const exported = {
    formatRocSlash,
    parseRocSlashToDate,
    computeTargetDate,
    selectMonitorItem,
    fillExtensionModal,
    assistReportViewer,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
