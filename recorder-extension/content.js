/*
 * 內容腳本（ISOLATED world, all_frames: true）：
 * 預設完全休眠；僅在使用者手動開啟「側錄」且目前網址符合白名單網域時，
 * 才掛載事件監聽與頂層控制條。所有事件皆透過 sanitizer.js 強制去識別化。
 */
(function () {
  'use strict';
  if (window.__gwRecContentLoaded) return;
  window.__gwRecContentLoaded = true;

  const S = window.GW_REC_SANITIZER;
  if (!S) return;

  const ORIGIN = (location && location.origin && location.origin !== 'null') ? location.origin : null;

  const FLOW_TAGS = [
    '導航：切換簽／函與創簽稿',
    '歸檔：單一與批次歸檔',
    '批次作業：清單勾選與開文',
    '填寫：簽',
    '填寫：函',
    '檔號 / 文號 / 受文者 / 附件',
    '列印（函／函稿／簽）',
    '專案管制申請',
    '其他',
  ];
  const LEGACY_TAG_MAP = {
    '專案展期': '專案管制申請',
    '申請專案（一般公文轉專案）': '專案管制申請',
    '批次簽文：清單勾選與開文': '批次作業：清單勾選與開文',
    '填寫：函 / 函稿': '填寫：函',
  };
  function normalizeTag(raw) {
    const mapped = LEGACY_TAG_MAP[raw] || raw;
    return FLOW_TAGS.includes(mapped) ? mapped : FLOW_TAGS[0];
  }

  let state = { recording: false, allowlist: [], activeTag: FLOW_TAGS[0] };
  let active = false;
  let barEl = null;
  let dragShieldEl = null;
  let lastClickKey = '';
  let lastClickAt = 0;
  const REC_BAR_POS_KEY = 'gwRecBarPos';

  const isTop = (() => {
    try { return window === window.top; } catch (e) { return false; }
  })();

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    try {
      if (!el.getClientRects || el.getClientRects().length === 0) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
    } catch (e) {
      return false;
    }
  }

  // 安全護欄：若目前畫面有可見密碼欄或自然人憑證 PIN 視窗，暫停記錄敏感互動
  function hasVisiblePinOrPassword() {
    try {
      if (/PIN\s*碼|自然人憑證|憑證密碼|讀卡機|HiPKI/i.test(document.title)) return true;
      const pws = document.querySelectorAll('input[type="password"]');
      for (const el of pws) {
        if (isVisible(el)) return true;
      }
      const titles = document.querySelectorAll('.k-window-title, .modal-title, .ui-dialog-title');
      for (const t of titles) {
        if (isVisible(t) && /PIN|自然人憑證|憑證簽章|HiPKI/i.test(t.textContent || '')) return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  function getFrameMeta() {
    let frameName = '';
    let frameId = '';
    let depth = 0;
    try { frameName = S.sanitizeIdentifier(window.name || '', 40); } catch (e) { /* ignore */ }
    try {
      if (window.frameElement) {
        frameId = S.sanitizeIdentifier(window.frameElement.id || window.frameElement.name || '', 40);
      }
    } catch (e) { /* cross-origin parent */ }
    try {
      let cur = window;
      while (cur && cur !== cur.parent && depth < 10) {
        depth++;
        cur = cur.parent;
      }
    } catch (e) { /* ignore */ }

    return {
      isTop,
      depth,
      frameName,
      frameId,
      url: S.sanitizeUrl(location.href),
    };
  }

  function probeMainWorld(opts) {
    if (!ORIGIN) return Promise.resolve({});
    return new Promise((resolve) => {
      const reqId = `p_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const timer = setTimeout(() => {
        window.removeEventListener('message', onMsg);
        resolve({});
      }, 250);
      function onMsg(ev) {
        if (ev.source !== window || ev.origin !== ORIGIN || !ev.data || ev.data.type !== 'GW_REC_PROBE_RES' || ev.data.reqId !== reqId) return;
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        resolve(ev.data.result || {});
      }
      window.addEventListener('message', onMsg);
      try {
        window.postMessage(Object.assign({ type: 'GW_REC_PROBE_REQ', reqId }, opts), ORIGIN);
      } catch (e) {
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        resolve({});
      }
    });
  }

  function cssEscape(str) {
    if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(str);
    return String(str).replace(/([!"#$%&'()*+,.\/:;<=>?@\[\\\]^`{|}~])/g, '\\$1');
  }

  function getClassString(el) {
    if (!el) return '';
    return el.getAttribute ? (el.getAttribute('class') || '') : '';
  }

  function buildSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    const speedId = el.getAttribute && el.getAttribute('data-speed-id');
    if (el.id) return `#${cssEscape(S.sanitizeIdentifier(el.id, 64))}`;
    if (speedId) return `${el.tagName.toLowerCase()}[data-speed-id="${cssEscape(S.sanitizeIdentifier(speedId, 48))}"]`;
    const tag = el.tagName.toLowerCase();
    const nameAttr = el.getAttribute('name');
    if (nameAttr) return `${tag}[name="${cssEscape(S.sanitizeIdentifier(nameAttr, 48))}"]`;

    const parts = [];
    let cur = el;
    for (let i = 0; i < 4 && cur && cur.nodeType === 1; i++) {
      const t = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift(`#${cssEscape(S.sanitizeIdentifier(cur.id, 64))}`);
        break;
      }
      const cls = S.filterClasses(getClassString(cur), 2);
      let seg = t + (cls.length ? '.' + cls.map(cssEscape).join('.') : '');
      const parent = cur.parentElement;
      if (parent) {
        const siblings = [...parent.children].filter((c) => c.tagName === cur.tagName);
        if (siblings.length > 1) {
          const idx = siblings.indexOf(cur) + 1;
          seg += `:nth-of-type(${idx})`;
        }
      }
      parts.unshift(seg);
      cur = parent;
      if (t === 'body' || t === 'form') break;
    }
    return parts.join(' > ');
  }

  const PRIVATE_ROW = '.k-grid-content, tbody tr.k-master-row, tr[data-uid], [role="option"], .k-list-item, .k-list-container';
  const NAV_CONTROLS = 'span.Menu, div.Menu, #elmDocMenu div, #elmSwitchMode div, [role="button"], [role="tab"], [role="menuitem"], [role="treeitem"], [onclick], [data-speed-id]';

  function findLabelHint(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.closest(PRIVATE_ROW) || el.isContentEditable) return '';
    const candidates = [];

    const aria = el.getAttribute('aria-label');
    if (aria) candidates.push(aria);
    const title = el.getAttribute('title');
    if (title) candidates.push(title);
    const ph = el.getAttribute('placeholder');
    if (ph) candidates.push(ph);

    if (el.id) {
      try {
        const lbl = document.querySelector(`label[for="${cssEscape(el.id)}"]`);
        if (lbl && !lbl.querySelector('select, textarea, [contenteditable]') && lbl.textContent) candidates.push(lbl.textContent);
      } catch (e) { /* ignore */ }
    }
    const wrapLabel = el.closest && el.closest('label');
    if (wrapLabel && !wrapLabel.querySelector('select, textarea, [contenteditable]') && wrapLabel.textContent) candidates.push(wrapLabel.textContent);

    // 表格排版僅從 <th> 取得欄位標籤，不從資料 <td> 取值避免帶入公文文字
    const td = el.closest && el.closest('td');
    if (td && td.previousElementSibling && td.previousElementSibling.tagName === 'TH') {
      const prevText = td.previousElementSibling.textContent || '';
      if (prevText.trim()) candidates.push(prevText);
    }

    const tag = el.tagName.toLowerCase();
    // 不擷取整個容器的表單值、資料列或選項。無互動屬性的 div 只認已知導航短詞。
    const isNav = el.matches(NAV_CONTROLS) || (tag === 'div' && !el.childElementCount
      && /^(簽|函|函稿|來文|編輯|文件編輯|文稿編輯|創簽稿)$/.test((el.textContent || '').trim()));
    if ((['button', 'a', 'th', 'label'].includes(tag) || isNav)
        && !['input', 'select', 'textarea', 'option'].includes(tag)
        && !el.querySelector(`${PRIVATE_ROW}, select, textarea, [contenteditable]`)) {
      candidates.push(el.textContent || '');
    } else if (tag === 'input' && /^(button|submit|reset)$/i.test(el.type || '')) {
      candidates.push(el.value || '');
    }

    for (const c of candidates) {
      const cleaned = S.sanitizeLabel(c, 20);
      if (cleaned) return cleaned;
    }
    return '';
  }

  function getTableContext(el) {
    const cell = el.closest && el.closest('td, th');
    if (!cell) return null;
    const tr = cell.parentElement;
    const table = cell.closest('table');
    if (!tr || !table) return null;

    const colIndex = Array.prototype.indexOf.call(tr.children, cell);
    let headerText = '';
    let dataField = '';
    try {
      // Kendo Grid 表頭在同 .k-grid 下的 .k-grid-header thead th，絕不退回取資料列 <td>
      const kGrid = table.closest('.k-grid');
      const headerRow = (kGrid && kGrid.querySelector('.k-grid-header thead tr'))
        || table.querySelector('thead tr');
      if (headerRow && headerRow.children[colIndex]) {
        const th = headerRow.children[colIndex];
        headerText = S.sanitizeLabel(th.textContent || '', 18);
        dataField = S.sanitizeIdentifier(th.getAttribute('data-field') || '', 40);
      }
    } catch (e) { /* ignore */ }

    return {
      tableId: S.sanitizeIdentifier(table.id || '', 48),
      tableClasses: S.filterClasses(getClassString(table), 3),
      colIndex,
      dataField: dataField || undefined,
      headerHint: headerText,
    };
  }

  function isInteractiveOrForm(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (['a', 'button', 'input', 'select', 'textarea', 'label', 'option'].includes(tag)) return true;
    if (el.isContentEditable || el.matches(NAV_CONTROLS)) return true;
    const role = (el.getAttribute('role') || '').toLowerCase();
    if (['button', 'tab', 'menuitem', 'option', 'checkbox', 'radio', 'combobox', 'listbox', 'link', 'treeitem'].includes(role)) return true;
    if (
      el.hasAttribute('data-role') ||
      el.hasAttribute('data-bind') ||
      el.hasAttribute('data-speed-control')
    ) return true;
    const cls = getClassString(el);
    if (/\b(k-button|ModeBtn|MgrBtn|btn)\b/.test(cls)) return true;
    return false;
  }

  function resolveTargetElement(rawTarget) {
    if (!rawTarget || rawTarget.nodeType !== 1) return null;
    if (rawTarget.closest && rawTarget.closest('#gw-rec-floating-bar, #gw-rec-drag-shield')) return null;

    let cur = rawTarget;
    for (let i = 0; i < 4 && cur && cur.nodeType === 1; i++) {
      if (isInteractiveOrForm(cur)) return cur;
      cur = cur.parentElement;
    }
    return rawTarget;
  }

  // 同步建立完整去識別化描述（絕不讀取 password 欄位 value）
  function describeElementSync(el) {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const isPassword = tag === 'input' && type === 'password';

    const desc = {
      tag,
      id: S.sanitizeIdentifier(el.id || '', 64),
      name: S.sanitizeIdentifier(el.getAttribute('name') || '', 48),
      type: type || undefined,
      role: el.getAttribute('role') || undefined,
      classes: S.filterClasses(getClassString(el), 6),
      selector: buildSelector(el),
      labelHint: isPassword ? '[PASSWORD_FIELD]' : findLabelHint(el),
      dataAttrs: {},
    };

    for (const attr of [
      'data-speed-id',
      'data-speed-control',
      'data-speed-funcid',
      'data-role',
      'data-bind',
      'data-field',
      'data-action',
      'data-toggle',
      'data-target',
    ]) {
      const v = el.getAttribute(attr);
      if (v) desc.dataAttrs[attr] = S.sanitizeLabel(v, 48);
    }
    const speedUrl = el.getAttribute('data-speed-url');
    if (speedUrl) {
      try {
        desc.dataAttrs['data-speed-url'] = S.sanitizeUrl(new URL(speedUrl, location.href).href).pathname;
      } catch (e) { /* ignore */ }
    }
    if (Object.keys(desc.dataAttrs).length === 0) delete desc.dataAttrs;

    const onclickRaw = el.getAttribute('onclick');
    if (onclickRaw) desc.onclickHint = S.sanitizeHandler(onclickRaw);
    if (tag === 'a') {
      const href = el.getAttribute('href') || '';
      if (href.startsWith('javascript:')) {
        desc.hrefHint = S.sanitizeHandler(href);
      } else if (href && href !== '#') {
        try {
          desc.hrefUrl = S.sanitizeUrl(new URL(href, location.href).href);
        } catch (e) { /* ignore */ }
      }
    }

    const tbl = getTableContext(el);
    if (tbl) desc.table = tbl;

    if (isPassword) {
      desc.inputState = { kind: 'password', redacted: true };
    } else if (['input', 'select', 'textarea'].includes(tag) || el.isContentEditable) {
      const optTexts = tag === 'select' && el.options
        ? [...el.options].slice(0, 20).map((o) => o.textContent || '')
        : [];
      const allowSelectOpts = tag === 'select' && el.options && (
        S.isSystemCodeSelect(el.id)
        || (typeof S.isPreviewFormatSelect === 'function' && S.isPreviewFormatSelect(location.pathname, el.id, optTexts))
      );
      const selectOpts = allowSelectOpts
        ? [...el.options].slice(0, 40).map((o) => ({ value: o.value, label: o.textContent || '' }))
        : undefined;
      desc.inputState = S.classifyInputState({
        tag,
        type,
        checked: el.checked,
        fileCount: el.files ? el.files.length : 0,
        selectedIndex: el.selectedIndex,
        optionCount: el.options ? el.options.length : 0,
        selectedLabel: (selectOpts && el.selectedIndex >= 0 && el.options[el.selectedIndex])
          ? el.options[el.selectedIndex].textContent
          : '',
        options: selectOpts,
        isContentEditable: Boolean(el.isContentEditable),
        valueLength: el.isContentEditable
          ? (el.textContent || '').trim().length
          : String(el.value || '').length,
      });
    }

    return desc;
  }

  function sendEvent(payload, onResult) {
    try {
      chrome.runtime.sendMessage({
        type: 'GW_REC_ADD_EVENT',
        event: Object.assign({ session: state.startedAt, frame: getFrameMeta(), tag: normalizeTag(state.activeTag) }, payload),
      }, res => {
        const error = chrome.runtime.lastError;
        if (onResult) onResult(error ? null : res);
      });
    } catch (e) { if (onResult) onResult(null); }
  }

  function maybeProbeWidgetAsync(el, kind) {
    if (!ORIGIN || !el || (el.tagName === 'INPUT' && String(el.type || '').toLowerCase() === 'password')) return;
    const session = state.startedAt;
    const probeToken = `t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      el.setAttribute('data-gw-rec-probe', probeToken);
      probeMainWorld({ probeToken }).then((probed) => {
        try { el.removeAttribute('data-gw-rec-probe'); } catch (e) { /* ignore */ }
        const info = probed && probed.elementInfo;
        if (!active || session !== state.startedAt || !info || hasVisiblePinOrPassword()) return;
        if ((info.kendoWidgets && info.kendoWidgets.length) || info.telerikControl || info.ckeditorInstance) {
          sendEvent({
            kind: `${kind}_widget_hint`,
            selector: buildSelector(el),
            widgets: info,
          });
        }
      });
    } catch (e) {
      try { el.removeAttribute('data-gw-rec-probe'); } catch (e2) { /* ignore */ }
    }
  }

  // 立即同步送出事件，不等待 postMessage 往返，避免關閉彈窗或 PostBack 漏錄
  function onClick(ev) {
    if (!active || hasVisiblePinOrPassword()) return;
    const el = resolveTargetElement(ev.target);
    if (!el || (el.tagName === 'INPUT' && String(el.type || '').toLowerCase() === 'password')) return;

    const key = `${el.tagName}|${el.id}|${el.getAttribute('name') || ''}|${el.getAttribute('data-speed-id') || ''}|${getClassString(el).slice(0, 30)}`;
    const now = Date.now();
    if (key === lastClickKey && now - lastClickAt < 250) return;
    lastClickKey = key;
    lastClickAt = now;

    const element = describeElementSync(el);
    sendEvent({ kind: 'click', element });
    maybeProbeWidgetAsync(el, 'click');
  }

  function onChange(ev) {
    if (!active || hasVisiblePinOrPassword()) return;
    const el = resolveTargetElement(ev.target);
    if (!el || (el.tagName === 'INPUT' && String(el.type || '').toLowerCase() === 'password')) return;
    const element = describeElementSync(el);
    sendEvent({ kind: 'change', element });
    maybeProbeWidgetAsync(el, 'change');
  }

  function onFocusOut(ev) {
    if (!active || hasVisiblePinOrPassword()) return;
    const el = resolveTargetElement(ev.target);
    if (!el) return;
    const tag = el.tagName.toLowerCase();
    const type = String(el.type || '').toLowerCase();
    if (tag === 'input' && type === 'password') return;
    if (!el.isContentEditable && tag !== 'textarea' && !(tag === 'input' && /^(text|search|date|datetime-local|number|email|url|tel|)$/i.test(type))) {
      return;
    }
    const element = describeElementSync(el);
    sendEvent({ kind: 'field_blur', element });
  }

  function onSubmit(ev) {
    if (!active || hasVisiblePinOrPassword()) return;
    const form = ev.target;
    if (!form || form.nodeType !== 1) return;
    sendEvent({
      kind: 'form_submit',
      form: {
        id: S.sanitizeIdentifier(form.id || '', 64),
        name: S.sanitizeIdentifier(form.getAttribute('name') || '', 48),
        method: (form.getAttribute('method') || 'GET').toUpperCase(),
        action: form.action ? S.sanitizeUrl(form.action) : null,
      },
    });
  }

  async function takePageSnapshot(overrideTag) {
    if (!active) return;
    const session = state.startedAt;
    const tag = normalizeTag(overrideTag || state.activeTag);
    if (hasVisiblePinOrPassword()) {
      showNotice('偵測到密碼或憑證，本框架已略過。');
      sendEvent({
        kind: 'snapshot_skipped_pin_guard',
        tag,
      });
      return;
    }

    const probed = await probeMainWorld({ includeFrameworks: true, includeKendoSchemas: true });

    if (!active || session !== state.startedAt || hasVisiblePinOrPassword()) return;
    const fields = [];
    const formNodes = document.querySelectorAll(
      'input:not([type="hidden"]):not([type="password"]), select, textarea, [contenteditable="true"], [role="combobox"], [role="listbox"]'
    );
    for (const el of formNodes) {
      if (el.matches('input[type="password"]') || el.closest('#gw-rec-floating-bar')) continue;
      if (fields.length >= 120) break;
      fields.push(describeElementSync(el));
    }

    const buttons = [];
    const btnNodes = document.querySelectorAll(
      `button, input[type="button"], input[type="submit"], a[data-speed-control], a.k-button, a.btn, ${NAV_CONTROLS}`
    );
    const seenBtn = new Set();
    for (const el of btnNodes) {
      if (seenBtn.has(el)) continue;
      seenBtn.add(el);
      if (el.matches('input[type="password"]') || el.closest('#gw-rec-floating-bar')) continue;
      if (buttons.length >= 140) break;
      const d = describeElementSync(el);
      if (d.labelHint || d.id || d.name || d.onclickHint || d.dataAttrs) buttons.push(d);
    }

    const tables = [];
    const tblNodes = document.querySelectorAll('table');
    for (const tbl of tblNodes) {
      if (tables.length >= 25) break;
      const thNodes = [...tbl.querySelectorAll('thead th, tr:first-child th')].slice(0, 25);
      const headers = thNodes.map((th) => ({
        title: S.sanitizeLabel(th.textContent || '', 18),
        dataField: S.sanitizeIdentifier(th.getAttribute('data-field') || '', 40) || undefined,
      })).filter((h) => h.title || h.dataField);
      if (headers.length >= 2 || tbl.id) {
        tables.push({
          id: S.sanitizeIdentifier(tbl.id || '', 48),
          classes: S.filterClasses(getClassString(tbl), 4),
          headers,
        });
      }
    }

    const iframes = [...document.querySelectorAll('iframe, frame')].slice(0, 30).map((f) => ({
      id: S.sanitizeIdentifier(f.id || '', 48),
      name: S.sanitizeIdentifier(f.name || '', 48),
      src: f.src ? S.sanitizeUrl(f.src) : null,
    }));

    sendEvent({
      kind: 'snapshot',
      tag,
      frameworks: probed.frameworks || {},
      kendoSchemas: probed.kendoSchemas || undefined,
      counts: {
        fields: fields.length,
        buttons: buttons.length,
        tables: tables.length,
        iframes: iframes.length,
      },
      fields,
      buttons,
      tables,
      iframes,
    }, res => {
      if (!res?.ok) showNotice('此框架未儲存，請檢查側錄狀態與儲存空間。');
      else if (res.trimmed) showNotice('空間不足，較早的紀錄已裁切。');
      else showNotice('主畫面已儲存，請在工具列核對各框架紀錄。');
    });
  }

  function showNotice(text) {
    const msg = barEl?.querySelector('.gw-rec-toast');
    if (!msg) return;
    msg.textContent = text;
    setTimeout(() => { if (msg.textContent === text) msg.textContent = ''; }, 4500);
  }

  let guideCollapsed = false;

  function clampBarPosition(left, top, el) {
    const w = (el && el.offsetWidth) || 332;
    const h = (el && el.offsetHeight) || 120;
    const maxL = Math.max(8, window.innerWidth - w - 8);
    const maxT = Math.max(8, window.innerHeight - h - 8);
    return {
      left: Math.min(Math.max(8, left), maxL),
      top: Math.min(Math.max(8, top), maxT),
    };
  }

  function applySavedBarPosition() {
    if (!barEl) return;
    try {
      const raw = localStorage.getItem(REC_BAR_POS_KEY);
      if (!raw) return;
      const pos = JSON.parse(raw);
      if (typeof pos.left === 'number' && typeof pos.top === 'number') {
        const c = clampBarPosition(pos.left, pos.top, barEl);
        barEl.style.left = `${c.left}px`;
        barEl.style.top = `${c.top}px`;
        barEl.style.right = 'auto';
        barEl.style.bottom = 'auto';
      }
    } catch (e) { /* ignore */ }
  }

  function resetBarPosition() {
    if (!barEl) return;
    barEl.style.left = '12px';
    barEl.style.bottom = '12px';
    barEl.style.top = 'auto';
    barEl.style.right = 'auto';
    try { localStorage.removeItem(REC_BAR_POS_KEY); } catch (e) { /* ignore */ }
  }

  function renderFloatingBar() {
    if (!isTop) return;
    if (!active) {
      if (barEl) {
        if (typeof barEl.__gwCleanup === 'function') {
          try { barEl.__gwCleanup(); } catch (e) { /* ignore */ }
        }
        barEl.remove();
        barEl = null;
      }
      if (dragShieldEl) {
        dragShieldEl.remove();
        dragShieldEl = null;
      }
      return;
    }

    if (!barEl) {
      dragShieldEl = document.createElement('div');
      dragShieldEl.id = 'gw-rec-drag-shield';
      dragShieldEl.style.cssText = 'display:none;position:fixed;inset:0;z-index:2147483646;cursor:move;background:transparent;';

      barEl = document.createElement('div');
      barEl.id = 'gw-rec-floating-bar';
      // 預設左下角避免與主擴充功能（右下角 FAB）重疊，標題列支援自由拖曳避開表單欄位
      barEl.style.cssText = [
        'position:fixed', 'left:12px', 'bottom:12px', 'z-index:2147483647',
        'background:#1e1e24', 'color:#fff', 'border:2px solid #d93025',
        'border-radius:10px', 'padding:8px 10px', 'box-shadow:0 6px 20px rgba(0,0,0,0.35)',
        'font:12px/1.4 "Microsoft JhengHei", system-ui, sans-serif', 'width:332px', 'max-width:calc(100vw - 24px)',
      ].join(';');

      barEl.innerHTML = `
        <div data-el="drag-head" title="按住標題列可拖曳移動，雙擊歸位" style="display:flex;align-items:center;gap:5px;margin-bottom:6px;cursor:move;user-select:none;touch-action:none;">
          <span style="opacity:.75;font-size:12px;line-height:1;">⠿</span>
          <span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#ff4d4f;flex:none;"></span>
          <strong style="font-size:12px;white-space:nowrap;">公文側錄中</strong>
          <span data-el="prog" style="font-size:11px;padding:1px 6px;border-radius:999px;background:#2d2f36;color:#93c5fd;font-weight:700;">0/7</span>
          <button type="button" data-act="reset-pos" title="回到左下角預設位置" style="margin-left:auto;background:transparent;color:#d1d5db;border:1px solid #4b5563;border-radius:5px;padding:2px 5px;cursor:pointer;font-size:10.5px;">歸位</button>
          <button type="button" data-act="snap" style="background:#1a73e8;color:#fff;border:none;border-radius:5px;padding:3px 7px;cursor:pointer;font-size:11px;">📸 掃描畫面</button>
          <button type="button" data-act="stop" style="background:#5f6368;color:#fff;border:none;border-radius:5px;padding:3px 7px;cursor:pointer;font-size:11px;">⏹ 停止</button>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <span style="opacity:.8;">標籤：</span>
          <select data-act="tag" style="flex:1;background:#2d2f36;color:#fff;border:1px solid #555;border-radius:5px;padding:3px 6px;font-size:12px;"></select>
        </div>
        <div data-el="guide-box" style="margin-top:6px;padding:6px 8px;border-radius:7px;background:#272a33;border:1px solid #3c4252;">
          <div style="display:flex;align-items:center;gap:4px;">
            <strong data-el="guide-title" style="font-size:11.5px;color:#fde68a;flex:1;min-width:0;">🎯 現在要什麼</strong>
            <button type="button" data-act="prev" title="上一步" style="background:#383c4a;color:#fff;border:none;border-radius:4px;padding:1px 6px;cursor:pointer;font-size:11px;">◀</button>
            <button type="button" data-act="next" title="下一步" style="background:#383c4a;color:#fff;border:none;border-radius:4px;padding:1px 6px;cursor:pointer;font-size:11px;">▶</button>
            <button type="button" data-act="toggle-guide" style="background:transparent;color:#9ca3af;border:1px solid #4b5563;border-radius:4px;padding:1px 5px;cursor:pointer;font-size:10.5px;">收合</button>
          </div>
          <div data-el="guide-body" style="margin-top:5px;font-size:11.5px;line-height:1.45;display:grid;gap:5px;">
            <div>
              <div style="font-size:10.5px;color:#fde68a;font-weight:700;">🎯 現在要什麼</div>
              <div data-el="guide-todo" style="color:#f3f4f6;"></div>
              <div data-el="guide-caution" style="margin-top:2px;color:#fca5a5;font-size:11px;"></div>
            </div>
            <div style="padding-top:4px;border-top:1px dashed #3c4252;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">
                <span style="font-size:10.5px;color:#93c5fd;font-weight:700;">🔎 偵測到什麼</span>
                <div style="display:flex;gap:4px;">
                  <button type="button" data-act="copy-diag" title="複製去識別化缺漏診斷，貼給 AGY 立即對齊修正" style="display:none;background:#b45309;color:#fff;border:none;border-radius:4px;padding:1px 6px;cursor:pointer;font-size:10.5px;font-weight:700;">🩺 回報缺漏</button>
                  <button type="button" data-act="jump-next" style="display:none;background:#16a34a;color:#fff;border:none;border-radius:4px;padding:1px 7px;cursor:pointer;font-size:10.5px;font-weight:700;">前往下一步 ▶</button>
                </div>
              </div>
              <div data-el="guide-state" style="font-size:11px;color:#bfdbfe;"></div>
              <div data-el="guide-fix" style="display:none;font-size:10.5px;color:#fcd34d;margin-top:2px;"></div>
              <div data-el="guide-tech" style="font-size:10.5px;color:#9ca3af;margin-top:1px;"></div>
            </div>
            <div style="padding-top:4px;border-top:1px dashed #3c4252;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">
                <span style="font-size:10.5px;color:#86efac;font-weight:700;">📝 錄到了什麼</span>
                <span data-el="rec-counts" style="font-size:10.5px;color:#d1d5db;">0 筆</span>
              </div>
              <div data-el="rec-recent" style="margin-top:2px;font-size:10.5px;color:#e5e7eb;white-space:pre-line;font-family:ui-monospace,Consolas,monospace;">尚未錄到事件</div>
            </div>
          </div>
        </div>
        <div class="gw-rec-toast" style="margin-top:4px;font-size:11px;color:#8ab4f8;min-height:14px;"></div>
      `;

      const sel = barEl.querySelector('select[data-act="tag"]');
      for (const t of FLOW_TAGS) {
        const opt = document.createElement('option');
        opt.value = t;
        opt.textContent = t;
        sel.appendChild(opt);
      }

      const selectStep = (nextIdx) => {
        const steps = Array.isArray(S.CAPTURE_STEPS) ? S.CAPTURE_STEPS : [];
        if (!steps.length) return;
        const idx = ((nextIdx % steps.length) + steps.length) % steps.length;
        const step = steps[idx];
        chrome.runtime.sendMessage({
          type: 'GW_REC_UPDATE_STATE',
          patch: { guideStep: idx, activeTag: step.tag },
        }, () => { void chrome.runtime.lastError; });
      };

      sel.addEventListener('change', () => {
        const steps = Array.isArray(S.CAPTURE_STEPS) ? S.CAPTURE_STEPS : [];
        const curStep = steps[state.guideStep || 0];
        const patch = { activeTag: sel.value };
        if (curStep && curStep.tag !== sel.value) {
          const matched = steps.findIndex((s) => s.tag === sel.value);
          if (matched >= 0) patch.guideStep = matched;
        }
        chrome.runtime.sendMessage({ type: 'GW_REC_UPDATE_STATE', patch }, () => { void chrome.runtime.lastError; });
      });
      barEl.querySelector('button[data-act="prev"]').addEventListener('click', () => {
        selectStep((state.guideStep || 0) - 1);
      });
      barEl.querySelector('button[data-act="next"]').addEventListener('click', () => {
        selectStep((state.guideStep || 0) + 1);
      });
      barEl.querySelector('button[data-act="jump-next"]').addEventListener('click', () => {
        const guide = S.getGuideStatus ? S.getGuideStatus(state.sessionHints) : null;
        if (guide && guide.nextIndex >= 0) selectStep(guide.nextIndex);
      });
      barEl.querySelector('button[data-act="copy-diag"]').addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'GW_REC_GET_DIAG_REPORT' }, async (res) => {
          if (chrome.runtime.lastError || !res?.ok || !res.diag?.reportText) {
            showNotice('無法產生缺漏診斷，請點工具列匯出本次 JSON。');
            return;
          }
          try {
            await navigator.clipboard.writeText(res.diag.reportText);
            showNotice('✓ 已複製去識別化缺漏診斷！直接貼給 AGY 即可立即對齊修正。');
          } catch {
            showNotice('剪貼簿權限受限，請改在工具列按「📋 複製 JSON」或「💾 下載 JSON」。');
          }
        });
      });
      barEl.querySelector('button[data-act="toggle-guide"]').addEventListener('click', () => {
        guideCollapsed = !guideCollapsed;
        renderFloatingBar();
        requestAnimationFrame(() => applySavedBarPosition());
      });
      barEl.querySelector('button[data-act="reset-pos"]').addEventListener('click', () => {
        resetBarPosition();
      });

      // 跨 iframe 安全拖曳（PointerCapture + 全螢幕透明遮罩，避免拖進公文框架卡死）
      const dragHead = barEl.querySelector('[data-el="drag-head"]');
      if (dragHead) {
        let dragging = null;
        const releaseDrag = () => {
          if (!dragging) return;
          const pid = dragging.pointerId;
          dragging = null;
          if (dragShieldEl) dragShieldEl.style.display = 'none';
          try { dragHead.releasePointerCapture(pid); } catch (e) { /* ignore */ }
        };
        dragHead.addEventListener('dblclick', (e) => {
          if (e.target.closest('button')) return;
          resetBarPosition();
        });
        dragHead.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 || e.target.closest('button')) return;
          const rect = barEl.getBoundingClientRect();
          dragging = {
            pointerId: e.pointerId,
            dx: e.clientX - rect.left,
            dy: e.clientY - rect.top,
          };
          if (dragShieldEl) dragShieldEl.style.display = 'block';
          try { dragHead.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
          e.preventDefault();
        });
        dragHead.addEventListener('pointermove', (e) => {
          if (!dragging || e.pointerId !== dragging.pointerId) return;
          const c = clampBarPosition(e.clientX - dragging.dx, e.clientY - dragging.dy, barEl);
          barEl.style.left = `${c.left}px`;
          barEl.style.top = `${c.top}px`;
          barEl.style.right = 'auto';
          barEl.style.bottom = 'auto';
        });
        const finishDrag = (e) => {
          if (!dragging || (e && e.pointerId != null && e.pointerId !== dragging.pointerId)) return;
          releaseDrag();
          const rect = barEl.getBoundingClientRect();
          try {
            localStorage.setItem(REC_BAR_POS_KEY, JSON.stringify({
              left: Math.round(rect.left),
              top: Math.round(rect.top),
            }));
          } catch (err) { /* ignore */ }
        };
        dragHead.addEventListener('pointerup', finishDrag);
        dragHead.addEventListener('pointercancel', releaseDrag);
        dragHead.addEventListener('lostpointercapture', releaseDrag);
        window.addEventListener('blur', releaseDrag);
        barEl.__gwCleanup = () => {
          releaseDrag();
          window.removeEventListener('blur', releaseDrag);
        };
      }

      barEl.querySelector('button[data-act="snap"]').addEventListener('click', () => {
        const failure = '掃描失敗，請重新整理公文分頁後再試。';
        try {
          chrome.runtime.sendMessage({ type: 'GW_REC_TRIGGER_SNAPSHOT', tag: sel.value }, res => {
            if (chrome.runtime.lastError || !res?.ok) showNotice(res?.error || failure);
          });
        } catch { showNotice(failure); }
      });
      barEl.querySelector('button[data-act="stop"]').addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'GW_REC_UPDATE_STATE', patch: { recording: false } }, res => {
          if (chrome.runtime.lastError || !res?.ok) showNotice('停止失敗，請在工具列確認 REC 狀態。');
        });
      });

      const rootParent = document.body || document.documentElement;
      rootParent.appendChild(dragShieldEl);
      rootParent.appendChild(barEl);
      requestAnimationFrame(() => applySavedBarPosition());
    }

    const sel = barEl.querySelector('select[data-act="tag"]');
    const validTag = normalizeTag(state.activeTag);
    if (sel && sel.value !== validTag) {
      sel.value = validTag;
    }

    if (typeof S.getGuideStatus === 'function') {
      const guide = S.getGuideStatus(state.sessionHints);
      const summary = state.sessionSummary || {};
      const idx = Math.min(Math.max(0, Number(state.guideStep) || 0), guide.steps.length - 1);
      const step = guide.steps[idx];
      const progEl = barEl.querySelector('[data-el="prog"]');
      const titleEl = barEl.querySelector('[data-el="guide-title"]');
      const bodyEl = barEl.querySelector('[data-el="guide-body"]');
      const todoEl = barEl.querySelector('[data-el="guide-todo"]');
      const cautionEl = barEl.querySelector('[data-el="guide-caution"]');
      const stateEl = barEl.querySelector('[data-el="guide-state"]');
      const fixEl = barEl.querySelector('[data-el="guide-fix"]');
      const techEl = barEl.querySelector('[data-el="guide-tech"]');
      const countsEl = barEl.querySelector('[data-el="rec-counts"]');
      const recentEl = barEl.querySelector('[data-el="rec-recent"]');
      const jumpBtn = barEl.querySelector('button[data-act="jump-next"]');
      const diagBtn = barEl.querySelector('button[data-act="copy-diag"]');
      const toggleBtn = barEl.querySelector('button[data-act="toggle-guide"]');

      if (progEl) {
        progEl.textContent = guide.allDone ? `✓ ${guide.doneCount}/${guide.totalCount}` : `${guide.doneCount}/${guide.totalCount}`;
        progEl.style.background = guide.allDone ? '#14532d' : '#2d2f36';
        progEl.style.color = guide.allDone ? '#86efac' : '#93c5fd';
      }
      if (titleEl && step) titleEl.textContent = step.title;
      if (bodyEl) bodyEl.style.display = guideCollapsed ? 'none' : 'grid';
      if (toggleBtn) toggleBtn.textContent = guideCollapsed ? '展開' : '收合';
      if (todoEl && step) todoEl.textContent = step.todo;
      if (cautionEl && step) cautionEl.textContent = `⚠ ${step.caution}`;
      if (stateEl && step) {
        const hitKeys = step.hintKeys.filter((k) => state.sessionHints && state.sessionHints[k]);
        if (guide.allDone) {
          stateEl.textContent = '✓ 7 步目標線索已全數偵測到！可按「⏹ 停止」下載 JSON';
          stateEl.style.color = '#86efac';
        } else if (step.done) {
          stateEl.textContent = `✓ 本步已偵測：${hitKeys.join('、')}`;
          stateEl.style.color = '#86efac';
        } else {
          const hitTxt = hitKeys.length ? `已偵測：${hitKeys.join('、')}｜` : '';
          stateEl.textContent = `${hitTxt}還缺：${step.missingHints.join('、')}`;
          stateEl.style.color = '#bfdbfe';
        }
      }
      if (fixEl && step) {
        const firstMissing = !step.done ? step.missingHints[0] : '';
        const tip = firstMissing && S.HINT_FIX_TIPS ? S.HINT_FIX_TIPS[firstMissing] : '';
        const selIds = Array.isArray(summary.observedSelectIds) ? summary.observedSelectIds : [];
        const extraSel = (firstMissing === '決行選項' && selIds.length)
          ? `（已掃到下拉 ID：${selIds.join(', ')}）`
          : '';
        fixEl.style.display = tip ? 'block' : 'none';
        fixEl.textContent = tip ? `💡 ${tip}${extraSel}` : '';
      }
      if (diagBtn) {
        diagBtn.style.display = (!guide.allDone && Number(summary.count || 0) > 0) ? 'inline-block' : 'none';
      }
      if (techEl) {
        const techList = Array.isArray(summary.detectedTech) ? summary.detectedTech : [];
        techEl.textContent = techList.length ? `畫面特徵：${techList.join(' · ')}` : '畫面特徵：尚未掃描或偵測到特徵';
      }
      if (countsEl) {
        const c = Number(summary.count || 0);
        const cl = Number(summary.clicks || 0);
        const sn = Number(summary.snapshots || 0);
        const fr = Number(summary.frameCount || 0);
        countsEl.textContent = `共 ${c} 筆（點擊 ${cl}｜快照 ${sn}${fr ? `｜${fr} 框架` : ''}）`;
      }
      if (recentEl) {
        const rec = Array.isArray(summary.recent) ? summary.recent : [];
        recentEl.textContent = rec.length ? rec.join('\n') : '尚未錄到事件（請點擊或按「📸 掃描畫面」）';
      }
      if (jumpBtn) {
        const showJump = Boolean(step && step.done && !guide.allDone && guide.nextIndex >= 0);
        jumpBtn.style.display = showJump ? 'inline-block' : 'none';
        if (showJump) {
          const nextStep = guide.steps[guide.nextIndex];
          jumpBtn.textContent = `前往步驟 ${nextStep.index}（${nextStep.shortTitle}）▶`;
        }
      }
    }
  }

  function applyState(nextState) {
    state = Object.assign({}, state, nextState || {});
    state.activeTag = normalizeTag(state.activeTag);
    const shouldBeActive = Boolean(ORIGIN && state.recording && S.matchesAllowlist(location.hostname, state.allowlist));

    if (shouldBeActive && !active) {
      active = true;
      document.addEventListener('click', onClick, true);
      document.addEventListener('change', onChange, true);
      document.addEventListener('focusout', onFocusOut, true);
      document.addEventListener('submit', onSubmit, true);
      window.postMessage({ type: 'GW_REC_SET_PRINT_HOOK', active: true }, ORIGIN);
      const session = state.startedAt;
      probeMainWorld({ includeFrameworks: true }).then((probed) => {
        if (active && session === state.startedAt && !hasVisiblePinOrPassword()) {
          sendEvent({
            kind: 'page_enter',
            frameworks: probed.frameworks || {},
          });
        }
      });
    } else if (!shouldBeActive && active) {
      active = false;
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('change', onChange, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('submit', onSubmit, true);
      if (ORIGIN) window.postMessage({ type: 'GW_REC_SET_PRINT_HOOK', active: false }, ORIGIN);
    }

    renderFloatingBar();
  }

  window.addEventListener('message', (ev) => {
    if (ev.source === window && ORIGIN && ev.origin === ORIGIN && ev.data && ev.data.type === 'GW_REC_PRINT_CALLED' && active) {
      if (!hasVisiblePinOrPassword()) sendEvent({ kind: 'window_print_called' });
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'GW_REC_TAKE_SNAPSHOT') {
      // 立即回應避免 MV3 tabs.sendMessage 關閉連線報錯，同時各框架非同步完成掃描
      try { sendResponse({ ok: true, isTop }); } catch (e) { /* ignore */ }
      takePageSnapshot(msg.tag || null);
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.recState) {
      applyState(changes.recState.newValue);
    }
  });

  chrome.runtime.sendMessage({ type: 'GW_REC_GET_STATE' }, (res) => {
    if (chrome.runtime.lastError || !res) return;
    applyState(res.state);
  });
})();
