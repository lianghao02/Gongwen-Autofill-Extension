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

  const FLOW_TAGS = [
    '導航：切換簽／函與創簽稿',
    '歸檔：單一與批次歸檔',
    '批次簽文：清單勾選與開文',
    '填寫：簽',
    '填寫：函 / 函稿',
    '檔號 / 文號 / 受文者 / 附件',
    '列印（函／函稿／簽）',
    '申請專案（一般公文轉專案）',
    '其他',
  ];

  let state = { recording: false, allowlist: [], activeTag: FLOW_TAGS[0] };
  let active = false;
  let barEl = null;
  let lastClickKey = '';
  let lastClickAt = 0;

  const isTop = (() => {
    try { return window === window.top; } catch (e) { return false; }
  })();

  function getFrameMeta() {
    let frameName = '';
    let frameId = '';
    let depth = 0;
    try { frameName = String(window.name || '').slice(0, 40); } catch (e) { /* ignore */ }
    try {
      if (window.frameElement) {
        frameId = String(window.frameElement.id || window.frameElement.name || '').slice(0, 40);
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
    return new Promise((resolve) => {
      const reqId = `p_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const timer = setTimeout(() => {
        window.removeEventListener('message', onMsg);
        resolve({});
      }, 250);
      function onMsg(ev) {
        if (ev.source !== window || !ev.data || ev.data.type !== 'GW_REC_PROBE_RES' || ev.data.reqId !== reqId) return;
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        resolve(ev.data.result || {});
      }
      window.addEventListener('message', onMsg);
      try {
        window.postMessage(Object.assign({ type: 'GW_REC_PROBE_REQ', reqId }, opts), '*');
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

  function buildSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return `#${cssEscape(el.id)}`;
    const tag = el.tagName.toLowerCase();
    const nameAttr = el.getAttribute('name');
    if (nameAttr) return `${tag}[name="${cssEscape(nameAttr)}"]`;

    const parts = [];
    let cur = el;
    for (let i = 0; i < 4 && cur && cur.nodeType === 1; i++) {
      const t = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift(`#${cssEscape(cur.id)}`);
        break;
      }
      const cls = S.filterClasses(cur.className, 2);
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

  function findLabelHint(el) {
    if (!el || el.nodeType !== 1) return '';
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
        if (lbl && lbl.textContent) candidates.push(lbl.textContent);
      } catch (e) { /* ignore */ }
    }
    const wrapLabel = el.closest && el.closest('label');
    if (wrapLabel && wrapLabel.textContent) candidates.push(wrapLabel.textContent);

    // 常見政府系統表格排版：<th>欄位名稱</th><td><input></td> 或 <td>欄位名稱</td><td><input></td>
    const td = el.closest && el.closest('td');
    if (td && td.previousElementSibling) {
      const prevText = td.previousElementSibling.textContent || '';
      if (prevText.trim()) candidates.push(prevText);
    }

    const tag = el.tagName.toLowerCase();
    if (tag === 'button' || tag === 'a' || tag === 'th' || tag === 'li' || tag === 'span' || tag === 'label') {
      candidates.push(el.textContent || '');
    } else if (tag === 'input' && /^(button|submit|reset)$/i.test(el.type || '')) {
      candidates.push(el.value || '');
    }

    for (const c of candidates) {
      const cleaned = S.sanitizeLabel(c, 22);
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
    try {
      const theadRow = table.querySelector('thead tr');
      const headerRow = theadRow || table.querySelector('tr');
      if (headerRow && headerRow.children[colIndex]) {
        headerText = S.sanitizeLabel(headerRow.children[colIndex].textContent || '', 18);
      }
    } catch (e) { /* ignore */ }

    return {
      tableId: table.id || '',
      tableClasses: S.filterClasses(table.className, 3),
      colIndex,
      headerHint: headerText,
    };
  }

  function isInteractiveOrForm(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (['a', 'button', 'input', 'select', 'textarea', 'label', 'option'].includes(tag)) return true;
    if (el.isContentEditable) return true;
    const role = (el.getAttribute('role') || '').toLowerCase();
    if (['button', 'tab', 'menuitem', 'option', 'checkbox', 'radio', 'combobox', 'listbox', 'link', 'treeitem'].includes(role)) return true;
    if (el.hasAttribute('onclick') || el.hasAttribute('data-role') || el.hasAttribute('data-bind')) return true;
    return false;
  }

  function resolveTargetElement(rawTarget) {
    if (!rawTarget || rawTarget.nodeType !== 1) return null;
    if (rawTarget.closest && rawTarget.closest('#gw-rec-floating-bar')) return null;

    let cur = rawTarget;
    for (let i = 0; i < 4 && cur && cur.nodeType === 1; i++) {
      if (isInteractiveOrForm(cur)) return cur;
      cur = cur.parentElement;
    }
    return rawTarget;
  }

  async function describeElement(el, withProbe) {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const desc = {
      tag,
      id: el.id || '',
      name: el.getAttribute('name') || '',
      type: type || undefined,
      role: el.getAttribute('role') || undefined,
      classes: S.filterClasses(el.className, 6),
      selector: buildSelector(el),
      labelHint: findLabelHint(el),
      dataAttrs: {},
    };

    for (const attr of ['data-role', 'data-bind', 'data-field', 'data-action', 'data-toggle', 'data-target']) {
      const v = el.getAttribute(attr);
      if (v) desc.dataAttrs[attr] = S.sanitizeLabel(v, 40);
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

    if (['input', 'select', 'textarea'].includes(tag) || el.isContentEditable) {
      desc.inputState = S.classifyInputState({
        tag,
        type,
        checked: el.checked,
        fileCount: el.files ? el.files.length : 0,
        selectedIndex: el.selectedIndex,
        optionCount: el.options ? el.options.length : 0,
        selectedLabel: (el.options && el.selectedIndex >= 0 && el.options[el.selectedIndex])
          ? el.options[el.selectedIndex].textContent
          : '',
        isContentEditable: Boolean(el.isContentEditable),
        valueLength: el.isContentEditable
          ? (el.textContent || '').trim().length
          : String(el.value || '').length,
      });
    }

    if (withProbe) {
      try {
        el.setAttribute('data-gw-rec-probe', '1');
        const probed = await probeMainWorld({ inspectMarked: true });
        if (probed && probed.elementInfo) {
          const info = probed.elementInfo;
          if ((info.kendoWidgets && info.kendoWidgets.length) || info.telerikControl || info.ckeditorInstance) {
            desc.widgets = info;
          }
        }
      } catch (e) {
        try { el.removeAttribute('data-gw-rec-probe'); } catch (e2) { /* ignore */ }
      }
    }

    return desc;
  }

  function sendEvent(payload) {
    try {
      chrome.runtime.sendMessage({
        type: 'GW_REC_ADD_EVENT',
        event: Object.assign({ frame: getFrameMeta(), tag: state.activeTag }, payload),
      });
    } catch (e) { /* extension reloaded */ }
  }

  async function onClick(ev) {
    if (!active) return;
    const el = resolveTargetElement(ev.target);
    if (!el) return;

    const key = `${el.tagName}|${el.id}|${el.getAttribute('name') || ''}|${(el.className || '').toString().slice(0, 30)}`;
    const now = Date.now();
    if (key === lastClickKey && now - lastClickAt < 250) return;
    lastClickKey = key;
    lastClickAt = now;

    const element = await describeElement(el, true);
    sendEvent({ kind: 'click', element });
  }

  async function onChange(ev) {
    if (!active) return;
    const el = resolveTargetElement(ev.target);
    if (!el) return;
    const element = await describeElement(el, true);
    sendEvent({ kind: 'change', element });
  }

  async function onFocusOut(ev) {
    if (!active) return;
    const el = resolveTargetElement(ev.target);
    if (!el) return;
    const tag = el.tagName.toLowerCase();
    if (!el.isContentEditable && tag !== 'textarea' && !(tag === 'input' && /^(text|search|date|datetime-local|number|email|url|tel|)$/i.test(el.type || ''))) {
      return;
    }
    const element = await describeElement(el, true);
    sendEvent({ kind: 'field_blur', element });
  }

  function onSubmit(ev) {
    if (!active) return;
    const form = ev.target;
    if (!form || form.nodeType !== 1) return;
    sendEvent({
      kind: 'form_submit',
      form: {
        id: form.id || '',
        name: form.getAttribute('name') || '',
        method: (form.getAttribute('method') || 'GET').toUpperCase(),
        action: form.action ? S.sanitizeUrl(form.action) : null,
      },
    });
  }

  async function takePageSnapshot(overrideTag) {
    if (!S.matchesAllowlist(location.hostname, state.allowlist)) return;

    const probed = await probeMainWorld({ includeFrameworks: true });
    const fields = [];
    const formNodes = document.querySelectorAll(
      'input:not([type="hidden"]), select, textarea, [contenteditable="true"], [role="combobox"], [role="listbox"]'
    );
    for (const el of formNodes) {
      if (el.closest && el.closest('#gw-rec-floating-bar')) continue;
      if (fields.length >= 120) break;
      fields.push(await describeElement(el, false));
    }

    const buttons = [];
    const btnNodes = document.querySelectorAll(
      'button, input[type="button"], input[type="submit"], a[onclick], [role="button"], [role="tab"]'
    );
    for (const el of btnNodes) {
      if (el.closest && el.closest('#gw-rec-floating-bar')) continue;
      if (buttons.length >= 120) break;
      const d = await describeElement(el, false);
      if (d.labelHint || d.id || d.name || d.onclickHint) buttons.push(d);
    }

    const tables = [];
    const tblNodes = document.querySelectorAll('table');
    for (const tbl of tblNodes) {
      if (tables.length >= 25) break;
      const ths = [...tbl.querySelectorAll('thead th, tr:first-child th')].slice(0, 20)
        .map((th) => S.sanitizeLabel(th.textContent || '', 18))
        .filter(Boolean);
      if (ths.length >= 2 || tbl.id) {
        tables.push({
          id: tbl.id || '',
          classes: S.filterClasses(tbl.className, 4),
          headers: ths,
        });
      }
    }

    const iframes = [...document.querySelectorAll('iframe, frame')].slice(0, 30).map((f) => ({
      id: f.id || '',
      name: f.name || '',
      src: f.src ? S.sanitizeUrl(f.src) : null,
    }));

    sendEvent({
      kind: 'snapshot',
      tag: overrideTag || state.activeTag,
      titleHint: S.sanitizeLabel(document.title || '', 24),
      frameworks: probed.frameworks || {},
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
    });

    if (isTop && barEl) {
      const msg = barEl.querySelector('.gw-rec-toast');
      if (msg) {
        msg.textContent = `已掃描表單快照（${fields.length} 欄位 / ${buttons.length} 按鈕）`;
        setTimeout(() => { if (msg) msg.textContent = ''; }, 3000);
      }
    }
  }

  function renderFloatingBar() {
    if (!isTop) return;
    if (!active) {
      if (barEl) {
        barEl.remove();
        barEl = null;
      }
      return;
    }

    if (!barEl) {
      barEl = document.createElement('div');
      barEl.id = 'gw-rec-floating-bar';
      barEl.style.cssText = [
        'position:fixed', 'right:12px', 'bottom:12px', 'z-index:2147483647',
        'background:#1e1e24', 'color:#fff', 'border:2px solid #d93025',
        'border-radius:10px', 'padding:8px 10px', 'box-shadow:0 6px 20px rgba(0,0,0,0.35)',
        'font:12px/1.4 "Microsoft JhengHei", system-ui, sans-serif', 'max-width:340px',
      ].join(';');

      barEl.innerHTML = `
        <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;">
          <span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#ff4d4f;"></span>
          <strong style="font-size:12px;">公文側錄中（已去識別化）</strong>
          <button type="button" data-act="snap" style="margin-left:auto;background:#1a73e8;color:#fff;border:none;border-radius:5px;padding:3px 7px;cursor:pointer;font-size:11px;">📸 掃描畫面</button>
          <button type="button" data-act="stop" style="background:#5f6368;color:#fff;border:none;border-radius:5px;padding:3px 7px;cursor:pointer;font-size:11px;">⏹ 停止</button>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <span style="opacity:.8;">步驟：</span>
          <select data-act="tag" style="flex:1;background:#2d2f36;color:#fff;border:1px solid #555;border-radius:5px;padding:3px 6px;font-size:12px;"></select>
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
      sel.addEventListener('change', () => {
        chrome.runtime.sendMessage({ type: 'GW_REC_UPDATE_STATE', patch: { activeTag: sel.value } });
      });
      barEl.querySelector('button[data-act="snap"]').addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'GW_REC_TRIGGER_SNAPSHOT', tag: sel.value });
      });
      barEl.querySelector('button[data-act="stop"]').addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'GW_REC_UPDATE_STATE', patch: { recording: false } });
      });

      (document.body || document.documentElement).appendChild(barEl);
    }

    const sel = barEl.querySelector('select[data-act="tag"]');
    if (sel && sel.value !== state.activeTag) {
      sel.value = state.activeTag || FLOW_TAGS[0];
    }
  }

  function applyState(nextState) {
    state = nextState || state;
    const shouldBeActive = Boolean(state.recording && S.matchesAllowlist(location.hostname, state.allowlist));

    if (shouldBeActive && !active) {
      active = true;
      document.addEventListener('click', onClick, true);
      document.addEventListener('change', onChange, true);
      document.addEventListener('focusout', onFocusOut, true);
      document.addEventListener('submit', onSubmit, true);
      window.postMessage({ type: 'GW_REC_SET_PRINT_HOOK', active: true }, '*');
      // 剛進入頁面時記錄一次輕量頁面載入事件（含框架偵測）
      probeMainWorld({ includeFrameworks: true }).then((probed) => {
        if (active) {
          sendEvent({
            kind: 'page_enter',
            titleHint: S.sanitizeLabel(document.title || '', 24),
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
      window.postMessage({ type: 'GW_REC_SET_PRINT_HOOK', active: false }, '*');
    }

    renderFloatingBar();
  }

  window.addEventListener('message', (ev) => {
    if (ev.source === window && ev.data && ev.data.type === 'GW_REC_PRINT_CALLED' && active) {
      sendEvent({ kind: 'window_print_called' });
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'GW_REC_TAKE_SNAPSHOT') {
      takePageSnapshot(msg.tag || null);
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.recState) {
      applyState(changes.recState.newValue);
    }
  });

  chrome.runtime.sendMessage({ type: 'GW_REC_GET_ALL' }, (res) => {
    if (chrome.runtime.lastError || !res) return;
    applyState(res.state);
  });
})();
