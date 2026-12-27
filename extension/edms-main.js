/*
 * SPEED30／DocNet 文書編輯頁（/SPEED30/SUPERDESK/SUPERDESK/EIC）頁面世界（MAIN world）引擎
 * 適用系統：edoc.tnpd.gov.tw（SPEED30 + DocNet Main2.aspx + jdocs2）
 *
 * 安全護欄：
 *  1. 純本機運作，零外部網路請求、零外部 AI。
 *  2. 絕不讀取、填寫或自動送出任何自然人憑證 PIN 碼／密碼欄位（每次高影響動作前均複驗）。
 *  3. 一鍵填入完成後絕不自動按「公文資料上傳」「如擬」「批註」「陳核／傳送」；
 *     單項填入時直接停在子彈窗「確定」前紅框高亮供人工核對。
 *  4. 一鍵列印（函／函稿／簽）支援智慧頁數單／雙面與可選自動送印；
 *     凡遇未命中目標文稿／格式、未經預覽確認文稿、無法判定頁數、或找不到指定印表機時，
 *     一律強制紅框停在確定按鈕前，嚴禁誤印。
 *  5. 絕不自動點擊取公文號按鈕，避免誤佔機關發文流水號。
 */
(function (root) {
  'use strict';

  const IS_BROWSER = typeof window !== 'undefined' && typeof document !== 'undefined';
  if (IS_BROWSER && window.__gwDocnetMain) return;
  if (IS_BROWSER) window.__gwDocnetMain = true;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function isVisible(el) {
    if (!el) return false;
    try {
      if (typeof el.getClientRects === 'function' && !el.getClientRects().length) return false;
      const win = el.ownerDocument && el.ownerDocument.defaultView;
      if (win && typeof win.getComputedStyle === 'function') {
        const cs = win.getComputedStyle(el);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) return false;
      }
      return true;
    } catch (e) {
      return true;
    }
  }

  let currentRunToken = 0;

  function isRunAborted(opts) {
    return !!(opts && opts.runToken && opts.runToken !== currentRunToken);
  }

  function assertNotAborted(opts) {
    if (isRunAborted(opts)) {
      throw new Error('操作已逾時或取消，已停止背景執行。');
    }
  }

  async function waitFor(fn, timeout = 8000, step = 140, opts = null) {
    const end = Date.now() + timeout;
    for (;;) {
      if (isRunAborted(opts)) return null;
      let val = null;
      try { val = fn(); } catch (e) { val = null; }
      if (val) return val;
      if (Date.now() >= end) return null;
      await sleep(step);
    }
  }

  // ---------- 跨 5 層同源 iframe 遍歷工具 ----------
  function walkFrames(rootWin) {
    const out = [];
    const seen = new Set();
    function visit(w, depth) {
      if (!w || depth > 7) return;
      if (seen.has(w)) return;
      seen.add(w);
      let doc = null;
      let path = '';
      try {
        doc = w.document;
        path = (w.location && w.location.pathname) || '';
      } catch (e) {
        return; // 跨網域框架安全略過
      }
      if (!doc) return;
      out.push({ win: w, doc, path, depth });
      try {
        const len = w.frames ? w.frames.length : 0;
        for (let i = 0; i < len; i++) {
          visit(w.frames[i], depth + 1);
        }
      } catch (e) { /* ignore */ }
    }
    visit(rootWin || (IS_BROWSER ? window : null), 0);
    return out;
  }

  function findFramesByPath(re, rootWin) {
    return walkFrames(rootWin).filter((f) => re.test(f.path));
  }

  function findLatestFrame(re, predicate, rootWin) {
    const list = findFramesByPath(re, rootWin);
    for (let i = list.length - 1; i >= 0; i--) {
      if (!predicate || predicate(list[i])) return list[i];
    }
    return null;
  }

  // ---------- 安全護欄：PIN 碼偵測與最終按鈕紅框標示 ----------
  function detectPinOrPasswordGuard(rootWin) {
    const frames = walkFrames(rootWin);
    for (const f of frames) {
      try {
        const pwInputs = f.doc.querySelectorAll('input[type="password"]');
        for (const inp of pwInputs) {
          if (isVisible(inp)) {
            return '偵測到密碼或自然人憑證 PIN 碼視窗，已依安全護欄自動停止操作，請人工親自輸入。';
          }
        }
        for (const t of f.doc.querySelectorAll('.k-window-title, .modal-title, .ui-dialog-title')) {
          if (isVisible(t) && /自然人憑證|憑證密碼|PIN\s*碼|讀卡機|HiPKI/i.test(t.textContent || '')) {
            return '偵測到憑證或 PIN 碼對話框，已停止操作。';
          }
        }
        const title = String(f.doc.title || '');
        if (/自然人憑證|憑證密碼|PIN\s*碼|讀卡機|HiPKI/i.test(title)) {
          return '偵測到憑證簽章視窗，已依安全護欄自動停止操作，請人工親自完成簽章。';
        }
      } catch (e) { /* ignore */ }
    }
    return '';
  }

  function assertSafeNoPin(rootWin) {
    const reason = detectPinOrPasswordGuard(rootWin);
    if (reason) throw new Error(reason);
  }

  function highlightFinalButton(doc, btn, tipText) {
    if (!doc || !btn) return;
    try {
      btn.style.outline = '4px solid #dc2626';
      btn.style.outlineOffset = '2px';
      btn.style.boxShadow = '0 0 0 6px rgba(220, 38, 38, 0.28)';
      if (typeof btn.scrollIntoView === 'function') {
        btn.scrollIntoView({ block: 'center', inline: 'center' });
      }
      const id = 'gw-final-guard-tip';
      let tip = doc.getElementById(id);
      const rect = typeof btn.getBoundingClientRect === 'function' ? btn.getBoundingClientRect() : null;
      const nearTop = rect && rect.top >= 0 && rect.top < 160;
      const posCss = nearTop ? 'top:48px;right:14px;' : 'bottom:68px;right:14px;';
      if (!tip && doc.body) {
        tip = doc.createElement('div');
        tip.id = id;
        tip.style.cssText = `position:fixed;${posCss}z-index:2147483600;max-width:340px;padding:9px 28px 9px 12px;border-radius:10px;background:#7f1d1d;color:#fff;border:2px solid #fca5a5;font:700 12.5px/1.45 "Microsoft JhengHei",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);cursor:pointer;`;
        tip.title = '點擊關閉提示';
        if (typeof tip.addEventListener === 'function') {
          tip.addEventListener('click', () => { try { tip.remove(); } catch (e) {} });
        }
        doc.body.appendChild(tip);
      }
      if (tip) {
        tip.textContent = `${tipText || '🔒 已備妥，請核對無誤後親自點擊紅框按鈕。'}（點此關閉）`;
      }
    } catch (e) { /* ignore */ }
  }

  // ---------- 基礎輸入／事件派發工具 ----------
  function setFieldValue(el, value) {
    if (!el) return false;
    if (String(el.type || '').toLowerCase() === 'password') return false;
    const str = String(value == null ? '' : value);
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    try {
      el.focus && el.focus();
      const proto = el.tagName === 'TEXTAREA'
        ? (win && win.HTMLTextAreaElement && win.HTMLTextAreaElement.prototype)
        : (win && win.HTMLInputElement && win.HTMLInputElement.prototype);
      const desc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && typeof desc.set === 'function') {
        desc.set.call(el, str);
      } else {
        el.value = str;
      }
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

  function selectOptionByMatcher(sel, matcher) {
    if (!sel || !sel.options) return null;
    const win = sel.ownerDocument && sel.ownerDocument.defaultView;
    for (let i = 0; i < sel.options.length; i++) {
      const opt = sel.options[i];
      const txt = String(opt.textContent || opt.label || '').trim();
      const val = String(opt.value || '').trim();
      if (matcher(txt, val, i)) {
        sel.selectedIndex = i;
        sel.value = opt.value;
        const Ev = (win && win.Event) || Event;
        sel.dispatchEvent(new Ev('input', { bubbles: true }));
        sel.dispatchEvent(new Ev('change', { bubbles: true }));
        return { index: i, text: txt, value: val };
      }
    }
    return null;
  }

  function clickSafe(el) {
    if (!el) return false;
    try { el.focus && el.focus(); } catch (e) { /* ignore */ }
    el.click();
    return true;
  }

  function resolveFileNoFields(job) {
    let year = String((job && job.fileYear) || '').trim();
    let cls = String((job && job.fileClass) || '').trim();
    let caseNo = String((job && job.caseNo) || '').trim();
    const legacy = String((job && job.fileNo) || '').trim();
    // 若使用者誤把「115/210299」整段貼進分類號欄，自動拆成年度＋分類號（＋案次號）
    if (cls && /[\/\-_\s]/.test(cls)) {
      const parts = cls.split(/[\/\-_\s]+/).map((s) => s.trim()).filter(Boolean);
      if (parts.length >= 2 && /^\d{2,3}$/.test(parts[0])) {
        if (!year) year = parts[0];
        cls = parts[1];
        if (!caseNo && parts[2]) caseNo = parts[2];
      } else if (parts.length >= 2) {
        cls = parts[0];
        if (!caseNo) caseNo = parts[1];
      }
    }
    if (!cls && legacy) {
      const parts = legacy.split(/[\/\-_\s]+/).map((s) => s.trim()).filter(Boolean);
      if (parts.length === 1) {
        cls = parts[0];
      } else if (parts.length >= 2) {
        if (/^\d{2,3}$/.test(parts[0]) && !year) {
          year = parts[0];
          cls = parts[1];
          if (!caseNo && parts[2]) caseNo = parts[2];
        } else {
          cls = parts[0];
          if (!caseNo) caseNo = parts[1];
        }
      }
    }
    return { year, cls, caseNo };
  }

  function splitRecipientList(raw) {
    if (Array.isArray(raw)) return raw.map((x) => String(x || '').trim()).filter(Boolean);
    return String(raw || '').split(/[、，,;\r\n]+/).map((s) => s.trim()).filter(Boolean);
  }

  // ---------- DocForm 標籤定位與開啟對應對話窗 ----------
  function findDocFormLabel(docFormDoc, pattern) {
    if (!docFormDoc) return null;
    // 優先嚴格比對側錄實證之表單欄位標籤 span[name="label"]，避免誤點無關文字或一般儲存格
    const strictLabels = [...docFormDoc.querySelectorAll('span[name="label"]')];
    for (const el of strictLabels) {
      const txt = String(el.textContent || '').replace(/\s+/g, '');
      if (txt && pattern.test(txt) && isVisible(el)) return el;
    }
    // 次要備援：只看有明確點擊行為的短標籤（排除普通 td）
    const clickableLabels = [...docFormDoc.querySelectorAll('span[onclick], a[onclick], label[onclick]')];
    for (const el of clickableLabels) {
      const txt = String(el.textContent || '').replace(/\s+/g, '');
      if (txt && txt.length <= 16 && pattern.test(txt) && isVisible(el)) return el;
    }
    return null;
  }

  async function openDocFormDialog(labelPattern, framePathRe, framePred, opts) {
    const { rootWin, optionalField } = opts;
    assertFillSafe(opts);
    const existing = findLatestFrame(framePathRe, framePred, rootWin);
    if (existing) return existing;

    const docForm = findLatestFrame(/\/file_system\/docnet\/frame\/DocForm\.htm$/i, null, rootWin);
    if (!docForm) {
      throw new Error('找不到 DocForm 公文表單框架（請先確認已進入「公文文稿編輯模式」並開啟一份簽或函）');
    }
    const lbl = findDocFormLabel(docForm.doc, labelPattern);
    if (!lbl) {
      if (optionalField) return null;
      throw new Error('本份公文沒有對應欄位（例如「簽」通常不含受文者或發文字號）');
    }
    clickSafe(lbl);
    const dlg = await waitFor(() => findLatestFrame(framePathRe, framePred, rootWin), 5000, 120, opts);
    assertFillSafe(opts);
    if (!dlg) {
      if (optionalField) return null;
      throw new Error('點擊欄位標籤後未開啟對應設定視窗，請先確認目前文稿是否支援該欄位');
    }
    return dlg;
  }

  function assertFillSafe(opts) {
    if (opts.checkDocument) return opts.checkDocument();
    assertNotAborted(opts);
    assertSafeNoPin(opts.rootWin);
  }

  // ---------- 1A. 檔號與保存年限（selectx.htm：INPUT0=年度, INPUT1=分類號, INPUT2=案次號, INPUT5=保存年限） ----------
  async function fillFileNo(job, opts = {}) {
    const { year, cls, caseNo } = resolveFileNoFields(job);
    const keepYears = String((job && job.keepYears) || '').trim();
    if (!year && !cls && !caseNo && !keepYears) return { skipped: true, reason: '未填檔號與保存年限' };

    const dlg = await openDocFormDialog(
      /檔號/,
      /\/file_system\/docnet\/instance\/selectx\.htm$/i,
      (f) => !!f.doc.getElementById('SelectXObject_INPUT5'),
      opts
    );
    if (!dlg) return { skipped: true, reason: '本份公文無檔號欄' };

    assertFillSafe(opts);
    const d = dlg.doc;
    const yearEl = d.getElementById('SelectXObject_INPUT0');
    const clsEl = d.getElementById('SelectXObject_INPUT1');
    const caseEl = d.getElementById('SelectXObject_INPUT2');
    const keepEl = d.getElementById('SelectXObject_INPUT5');

    // 年度：若使用者有填就寫入；若留空且彈窗原本空白或為不合法值（例如曾誤填入 6 碼分類號），自動補今年民國年（例如 115）
    const existingYear = yearEl ? String(yearEl.value || '').trim() : '';
    const hasValidExistingYear = /^\d{2,3}$/.test(existingYear);
    const effectiveYear = year || (hasValidExistingYear ? '' : String(new Date().getFullYear() - 1911));
    if (yearEl && effectiveYear) setFieldValue(yearEl, effectiveYear);
    if (clsEl && cls) setFieldValue(clsEl, cls);
    if (caseEl && caseNo) setFieldValue(caseEl, caseNo);
    if (keepEl && keepYears) setFieldValue(keepEl, keepYears);

    const shownYear = effectiveYear || (hasValidExistingYear ? existingYear : '');
    const summary = `檔號 ${[shownYear, cls, caseNo].filter(Boolean).join('/') || '（略）'}／保存年限 ${keepYears || '（略）'}`;
    const okBtn = d.getElementById('elmOK') || d.querySelector('input[onclick*="OnOK"]');
    if (opts.stopOnDialog) {
      highlightFinalButton(d, okBtn, '🔒 已填入年度、分類號與保存年限，請核對後親自按紅框「確定」。');
      return { ok: true, pausedAtConfirm: true, summary };
    }
    if (okBtn) {
      assertFillSafe(opts);
      clickSafe(okBtn);
      const closed = await waitFor(() => !findLatestFrame(/\/file_system\/docnet\/instance\/selectx\.htm$/i, (f) => f.doc === d, opts.rootWin), 4000, 120, opts);
      if (!closed) throw new Error('檔號與保存年限視窗未能自動關閉，請查看系統是否有檢核提示。');
    }
    return { ok: true, summary };
  }

  // ---------- 1B. 決行層級／分層負責（selectx.htm） ----------
  async function fillLevel(job, opts = {}) {
    const level = String(job.level || '').trim();
    const delegation = String(job.delegation || '').trim();
    if (!level && !delegation) return { skipped: true, reason: '範本未填決行層級' };

    const dlg = await openDocFormDialog(
      /決行層級|分層負責/,
      /\/file_system\/docnet\/instance\/selectx\.htm$/i,
      (f) => !!f.doc.getElementById('SelectXObject_INPUT0') && !f.doc.getElementById('SelectXObject_INPUT5'),
      opts
    );
    if (!dlg) return { skipped: true, reason: '本份公文無決行層級欄' };

    assertFillSafe(opts);
    const d = dlg.doc;
    const inp0 = d.getElementById('SelectXObject_INPUT0');
    const inp1 = d.getElementById('SelectXObject_INPUT1');

    if (inp1) {
      // 函：INPUT0=分層負責，INPUT1=決行層級
      if (delegation && inp0) setFieldValue(inp0, delegation);
      if (level) setFieldValue(inp1, level);
    } else if (inp0 && level) {
      // 簽：INPUT0=決行層級（優先點下拉清單 div）
      clickSafe(inp0);
      await sleep(120);
      const list = d.getElementById('SelectXObject_SELECT0');
      let picked = false;
      if (list) {
        const item = [...list.querySelectorAll('div')].find((el) => String(el.textContent || '').trim() === level)
          || [...list.querySelectorAll('div')].find((el) => String(el.textContent || '').includes(level));
        if (item) {
          clickSafe(item);
          picked = true;
        }
      }
      if (!picked) setFieldValue(inp0, level);
    }

    const okBtn = d.getElementById('elmOK') || d.querySelector('input[onclick*="OnOK"]');
    if (opts.stopOnDialog) {
      highlightFinalButton(d, okBtn, '🔒 已填入決行層級，請核對後親自按紅框「確定」。');
      return { ok: true, pausedAtConfirm: true, summary: [delegation, level].filter(Boolean).join('／') };
    }
    if (okBtn) {
      assertFillSafe(opts);
      clickSafe(okBtn);
      const closed = await waitFor(() => !findLatestFrame(/\/file_system\/docnet\/instance\/selectx\.htm$/i, (f) => f.doc === d, opts.rootWin), 4000, 120, opts);
      if (!closed) throw new Error('決行層級視窗未能自動關閉，請查看系統是否有檢核提示。');
    }
    return { ok: true, summary: [delegation, level].filter(Boolean).join('／') };
  }

  // ---------- 1C. 發文機關與文號（corpinfo.htm + corpinfo_relativex.htm） ----------
  function findInputByRowLabel(doc, labelRe) {
    if (!doc || !doc.querySelectorAll) return null;
    const rows = [...doc.querySelectorAll('tr')];
    for (const tr of rows) {
      const cells = [...(tr.querySelectorAll ? tr.querySelectorAll('td, th') : [])];
      if (cells.length < 2) continue;
      const lbl = String(cells[0].textContent || '').replace(/\s+/g, '');
      if (!labelRe.test(lbl)) continue;
      const inp = tr.querySelector ? tr.querySelector('input[type="text"], input:not([type])') : null;
      if (inp) return inp;
    }
    return null;
  }

  async function fillDocNo(job, opts = {}) {
    const docNo = (job && job.docNo && typeof job.docNo === 'object') ? job.docNo : {};
    const hasAny = ['agency', 'word', 'year', 'number', 'subNo'].some((k) => String(docNo[k] || '').trim());
    if (!hasAny) return { skipped: true, reason: '範本未填發文字號' };

    const outer = await openDocFormDialog(
      /發文字號|發文機關|文號/,
      /\/file_system\/docnet\/instance\/corpinfo\.htm$/i,
      null,
      opts
    );
    if (!outer) return { skipped: true, reason: '本份公文無發文字號欄' };

    // 等待內層 corpinfo_relativex.htm 且輸入框真正掛載完成，避免 iframe 剛建立尚空時就略過寫入
    const isDocReady = (d) => !d.readyState || d.readyState === 'complete' || d.readyState === 'interactive';
    const hasCorpInputs = (d) => !!(
      d && (
        d.getElementById('SelectXObject_INPUT0')
        || d.getElementById('SelectXObject_INPUT1')
        || findInputByRowLabel(d, /^字$|^文號$/)
      )
    );
    const inner = await waitFor(
      () => findLatestFrame(
        /\/file_system\/docnet\/instance\/corpinfo_relativex\.htm$/i,
        (f) => isDocReady(f.doc) && hasCorpInputs(f.doc),
        opts.rootWin
      ),
      5000,
      120,
      opts
    );
    assertFillSafe(opts);
    const fallbackInner = inner || findLatestFrame(/\/file_system\/docnet\/instance\/corpinfo_relativex\.htm$/i, null, opts.rootWin);
    const targetDoc = (fallbackInner && hasCorpInputs(fallbackInner.doc))
      ? fallbackInner.doc
      : (hasCorpInputs(outer.doc) ? outer.doc : (fallbackInner && fallbackInner.doc));
    if (!targetDoc) throw new Error('已開啟文號視窗，但找不到內層 corpinfo_relativex.htm 欄位框');

    await sleep(120);
    assertFillSafe(opts);
    const mapping = [
      ['SelectXObject_INPUT0', /^發文機關[：:]?$/, docNo.agency],
      ['SelectXObject_INPUT1', /^(發文字|字)[：:]?$/, docNo.word],
      ['SelectXObject_INPUT2', /^年度[：:]?$/, docNo.year],
      ['SelectXObject_INPUT3', /^文號[：:]?$/, docNo.number],
      ['SelectXObject_INPUT4', /^支號[：:]?$/, docNo.subNo],
    ];
    let filledCount = 0;
    for (const [id, lblRe, val] of mapping) {
      if (!String(val || '').trim()) continue;
      const el = targetDoc.getElementById(id) || findInputByRowLabel(targetDoc, lblRe);
      if (el) {
        setFieldValue(el, val);
        filledCount += 1;
      }
    }
    if (filledCount === 0) {
      throw new Error('已開啟「發文機關資訊」視窗，但未找到對應輸入框（請保持彈窗開啟並點左下「🔍 檢查畫面」回報結構）');
    }
    await sleep(120);

    // 絕不自動點擊 #elmCall（取公文號），只處理確定鈕
    const findOkIn = (doc) => doc && (
      doc.querySelector('input[onclick*="OnOK"]')
      || [...doc.querySelectorAll('input[type="button"]')].find((b) => String(b.value || '').trim() === '確定')
    );
    const okBtn = findOkIn(outer.doc) || findOkIn(targetDoc);
    if (opts.stopOnDialog) {
      highlightFinalButton(outer.doc, okBtn, '🔒 已填入文號欄位（未自動取號），請核對後親自按紅框「確定」。');
      return { ok: true, pausedAtConfirm: true, summary: '文號已帶入（未取號）' };
    }
    if (okBtn) {
      assertFillSafe(opts);
      clickSafe(okBtn);
      const closed = await waitFor(() => !findLatestFrame(/\/file_system\/docnet\/instance\/corpinfo\.htm$/i, (f) => f.doc === outer.doc, opts.rootWin), 4000, 120, opts);
      if (!closed) throw new Error('發文機關／文號視窗未能自動關閉，請檢查欄位內容或系統提示。');
    }
    return { ok: true, summary: '文號已帶入' };
  }

  // ---------- 1D. 受文者：正本、副本（acceptersx.htm） ----------
  function findAccepterKindSelect(doc) {
    const selects = [...doc.querySelectorAll('select')];
    return selects.find((s) => {
      const opts = [...s.options].map((o) => String(o.textContent || '').trim());
      return opts.includes('正本') && opts.includes('副本');
    }) || null;
  }

  function findAccepterKindTab(doc, kindLabel) {
    if (!doc || !doc.querySelectorAll) return null;
    const targetRe = new RegExp(`^【?${kindLabel}】?$`);
    const els = [...doc.querySelectorAll('a, span, td, div, label')];
    return els.find((el) => {
      const txt = String(el.textContent || '').replace(/\s+/g, '');
      if (!targetRe.test(txt)) return false;
      const hasClick = !!(el.getAttribute && el.getAttribute('onclick')) || el.tagName === 'A' || !!el.id;
      return hasClick && isVisible(el);
    }) || null;
  }

  function selectMultiInputMode(doc) {
    if (!doc || !doc.querySelectorAll) return false;
    const radios = [...doc.querySelectorAll('input, select, textarea, button')].filter((el) => {
      const tag = String(el.tagName || '').toLowerCase();
      const type = String(el.type || (el.getAttribute && el.getAttribute('type')) || '').toLowerCase();
      return tag === 'input' && type === 'radio';
    });
    if (!radios.length) return false;
    const target = radios.find((r) => {
      const idName = `${r.id || ''} ${r.name || ''} ${r.value || ''} ${(r.getAttribute && r.getAttribute('onclick')) || ''}`;
      if (/multi|連續|多筆/i.test(idName)) return true;
      const parentTxt = String((r.parentElement && r.parentElement.textContent) || '');
      const nextTxt = String((r.nextSibling && r.nextSibling.textContent) || '');
      return /多筆連續輸入/.test(nextTxt) || (/多筆連續輸入/.test(parentTxt) && radios.indexOf(r) === radios.length - 1);
    });
    if (target && !target.checked) {
      clickSafe(target);
      return true;
    }
    return !!target;
  }

  async function fillRecipients(job, opts = {}) {
    const toList = splitRecipientList(job.recipientsTo);
    const ccList = splitRecipientList(job.recipientsCc);
    if (!toList.length && !ccList.length) return { skipped: true, reason: '範本未填受文者' };

    const dlg = await openDocFormDialog(
      /受文者|正本|副本/,
      /\/file_system\/docnet\/instance\/acceptersx\.htm$/i,
      null,
      opts
    );
    if (!dlg) return { skipped: true, reason: '本份公文無受文者欄' };

    assertFillSafe(opts);
    const d = dlg.doc;
    // 等待受文者視窗內部元件與初始 XML 載入完成，避免過早點擊新增觸發 cloneNode 錯誤
    await waitFor(() => d.getElementById('elmInput') && (d.getElementById('elmAddnew') || d.querySelector('input[onclick*="DoMultipleAddnew"]')), 4000, 120, opts);
    assertFillSafe(opts);
    await sleep(250);
    assertFillSafe(opts);

    const kindSel = findAccepterKindSelect(d);
    const inp = d.getElementById('elmInput');
    const addBtn = d.getElementById('elmAddnew') || d.querySelector('input[onclick*="DoMultipleAddnew"]');
    if (!inp || !addBtn) {
      throw new Error('受文者視窗內找不到 #elmInput 或「新增」按鈕');
    }

    // 若介面有「多筆連續輸入(以全形 、 隔開)」radio，先切換過去以配合頓號批次加入
    const multiModeOn = selectMultiInputMode(d);
    if (multiModeOn) {
      await sleep(120);
    }

    const addGroup = async (kindLabel, list) => {
      if (!list.length) return;
      assertFillSafe(opts);

      let switched = false;
      if (kindSel) {
        const hit = selectOptionByMatcher(kindSel, (txt) => txt === kindLabel);
        if (hit) {
          switched = true;
          await sleep(120);
        }
      } else {
        const tabEl = findAccepterKindTab(d, kindLabel);
        if (tabEl) {
          clickSafe(tabEl);
          switched = true;
          await sleep(180);
        }
      }
      // 嚴格防呆：寫入「副本」卻找不到切換控制項時，絕不靜默塞進正本
      if (kindLabel === '副本' && !switched) {
        throw new Error('找不到受文者「副本」切換頁籤，已中止以避免誤加入正本，請手動補填副本。');
      }

      assertFillSafe(opts);
      // 切換模式／頁籤後重新抓取輸入框與新增鈕，避免操作到失效節點
      const curInp = d.getElementById('elmInput') || inp;
      const curAddBtn = d.getElementById('elmAddnew') || d.querySelector('input[onclick*="DoMultipleAddnew"]') || addBtn;
      if (!curInp || !curAddBtn) {
        throw new Error(`受文者視窗內找不到輸入框或新增按鈕（${kindLabel}）`);
      }

      if (list.length > 1 && !multiModeOn) {
        // 找不到多筆連續輸入模式時，改為逐筆新增避免頓號整串對應失敗
        for (const item of list) {
          assertFillSafe(opts);
          setFieldValue(curInp, item);
          await sleep(100);
          assertFillSafe(opts);
          clickSafe(curAddBtn);
          await sleep(280);
        }
      } else {
        setFieldValue(curInp, list.join('、'));
        await sleep(100);
        assertFillSafe(opts);
        clickSafe(curAddBtn);
        await sleep(320);
      }
    };

    await addGroup('正本', toList);
    await addGroup('副本', ccList);

    const okBtn = d.querySelector('input[onclick*="OnOK"]')
      || [...d.querySelectorAll('input[type="button"]')].find((b) => String(b.value || '').trim() === '確定');
    if (opts.stopOnDialog) {
      highlightFinalButton(d, okBtn, '🔒 已新增正／副本受文者，請核對對應機關後親自按紅框「確定」。');
      return { ok: true, pausedAtConfirm: true, summary: `正本 ${toList.length} 筆、副本 ${ccList.length} 筆` };
    }
    if (okBtn) {
      assertFillSafe(opts);
      clickSafe(okBtn);
      const closed = await waitFor(() => !findLatestFrame(/\/file_system\/docnet\/instance\/acceptersx\.htm$/i, (f) => f.doc === d, opts.rootWin), 4500, 120, opts);
      if (!closed) throw new Error('受文者視窗未能自動關閉，請核對對應機關或系統提示。');
    }
    return { ok: true, summary: `正本 ${toList.length} 筆、副本 ${ccList.length} 筆` };
  }

  // ---------- 1E. 附件說明（textarea.htm）或實體附件清單（attchx.htm） ----------
  async function fillAttachment(job, opts = {}) {
    const desc = String(job.attachmentDesc || '').trim();
    if (!desc) return { skipped: true, reason: '範本未填附件說明' };

    const dlg = await openDocFormDialog(
      /^附件[：:]?$|^附件說明/,
      /\/file_system\/docnet\/instance\/(textarea|attchx)\.htm$/i,
      null,
      opts
    );
    if (!dlg) return { skipped: true, reason: '本份公文無附件說明欄' };

    assertFillSafe(opts);
    const d = dlg.doc;
    if (/attchx\.htm$/i.test(dlg.path)) {
      if (opts.optionalField) {
        const cancelBtn = d.getElementById('elmCancel') || d.querySelector('input[onclick*="Cancel"]');
        if (cancelBtn) clickSafe(cancelBtn);
        return { skipped: true, reason: '此欄為實體附件檔（請手動上傳檔案）' };
      }
      const addFileBtn = d.getElementById('elmAddnew') || d.querySelector('input[onclick*="DoSelectFile"]');
      highlightFinalButton(d, addFileBtn, '🔒 已開啟實體附件視窗，因瀏覽器安全規範，請親自按紅框「新增」挑選檔案。');
      return { ok: true, pausedAtConfirm: true, summary: '已開啟實體附件視窗（請手動選檔）' };
    }

    const ta = d.getElementById('elmTextarea') || d.querySelector('textarea');
    if (!ta) throw new Error('附件說明視窗內找不到 #elmTextarea');
    setFieldValue(ta, desc);

    const okBtn = d.getElementById('elmOK') || d.querySelector('input[onclick*="OnOK"]');
    if (opts.stopOnDialog) {
      highlightFinalButton(d, okBtn, '🔒 已填入附件說明，請核對後親自按紅框「確定」。');
      return { ok: true, pausedAtConfirm: true, summary: '附件說明已填入' };
    }
    if (okBtn) {
      assertFillSafe(opts);
      clickSafe(okBtn);
      const closed = await waitFor(() => !findLatestFrame(/\/file_system\/docnet\/instance\/textarea\.htm$/i, (f) => f.doc === d, opts.rootWin), 4000, 120, opts);
      if (!closed) throw new Error('附件說明視窗未能自動關閉，請查看系統提示。');
    }
    return { ok: true, summary: '附件說明已填入' };
  }

  // ---------- 1F. 內文注入（jdocs2/jdoc.htm：優先使用 DocNet 原生 <本文> XML 載入，零鍵盤模擬、不遺失主旨） ----------
  const DEFAULT_DOCNET_FONTS_XML = '<FONTS><FONT ID="1" FACE="新細明體" HEIGHT="16" WIDTH="8" WEIGHT="400" ITA="0" ULINE="0" STYLE="-2147483648" FONTSIZE="16" ESC="0" ORI="0" STR="0" CHAR="136" OUT="0" CLIP="0" QUALITY="0" PITCHANDFAMILY="0" FORECOLOR="0"/></FONTS>';

  function escapeXmlText(s) {
    return String(s == null ? '' : s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function escapeXmlAttr(s) {
    return escapeXmlText(s).replace(/"/g, '&quot;');
  }

  function buildDocnetParaXml(plainText, existingXml = '') {
    const raw = String(plainText || '').replace(/\r\n/g, '\n');
    const lines = raw.split('\n').map((l) => l.replace(/\s+$/g, '')).filter((l) => l.trim().length > 0);
    const fontsMatch = String(existingXml || '').match(/<FONTS>[\s\S]*?<\/FONTS>/i);
    const fontsXml = fontsMatch ? fontsMatch[0] : DEFAULT_DOCNET_FONTS_XML;

    const topNodes = [];
    let currentSection = null; // 當進入「說明：／辦法：」時，後續子項目巢狀掛入該段落內

    for (const line of lines) {
      const trimmed = line.trim();
      const isHeading = /^(主旨|說明|擬辦|辦法)[：:]/.test(trimmed);
      if (isHeading) {
        const node = { ord: '', fi: '0', oi: '6', text: trimmed, children: [] };
        topNodes.push(node);
        // 僅「說明：」或「辦法：」在無同段長文時作為父段，收納後續項次
        currentSection = /^(說明|辦法)[：:]\s*$/.test(trimmed) ? node : null;
        continue;
      }

      if (currentSection) {
        const ordMatch = trimmed.match(/^([一二三四五六七八九十]+、|（[一二三四五六七八九十]+）|\([一二三四五六七八九十]+\)|\d+、)\s*(.*)$/);
        if (ordMatch) {
          currentSection.children.push({
            ord: ordMatch[1],
            fi: '2',
            oi: '6',
            text: ordMatch[2],
            children: [],
          });
        } else {
          currentSection.children.push({
            ord: '',
            fi: '2',
            oi: '6',
            text: trimmed,
            children: [],
          });
        }
      } else {
        topNodes.push({ ord: '', fi: '0', oi: '6', text: trimmed, children: [] });
      }
    }

    const renderNode = (n) => {
      const childrenXml = n.children.map(renderNode).join('');
      return `<段落 ORD="${escapeXmlAttr(n.ord)}" FI="${n.fi}" OI="${n.oi}" VA="1">${escapeXmlText(n.text)}${childrenXml}</段落>`;
    };

    return `<本文 Pitch="2" FontStyle="false">${fontsXml}${topNodes.map(renderNode).join('')}</本文>`;
  }

  function dispatchSingleKey(el, w, d, key, code, keyCode, ctrlKey = false) {
    if (!el) return;
    const evWin = (w && w.KeyboardEvent) ? w : (d && d.defaultView) || w;
    const KeyEv = (evWin && evWin.KeyboardEvent) || (typeof KeyboardEvent === 'function' ? KeyboardEvent : null);
    if (!KeyEv) return;
    const init = { key, code, keyCode, which: keyCode, ctrlKey, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyEv('keydown', init));
    el.dispatchEvent(new KeyEv('keyup', init));
  }

  function focusJdocEditor(treeEditor, ime, targetPage) {
    try {
      if (targetPage && typeof targetPage.click === 'function') targetPage.click();
      if (treeEditor && typeof treeEditor.focus === 'function') treeEditor.focus();
      if (treeEditor && typeof treeEditor.Focus === 'function') treeEditor.Focus();
      if (ime && typeof ime.focus === 'function') ime.focus();
    } catch (e) { /* ignore */ }
  }

  async function clearJdocEditor(d, w, treeEditor, ime, targetPage, opts) {
    try {
      focusJdocEditor(treeEditor, ime, targetPage);
      await sleep(70);
      const focusTarget = ime || targetPage || d.body;
      assertFillSafe(opts);
      dispatchSingleKey(focusTarget, w, d, 'a', 'KeyA', 65, true);
      await sleep(90);
      assertFillSafe(opts);
      dispatchSingleKey(focusTarget, w, d, 'Backspace', 'Backspace', 8, false);
      await sleep(160);
    } catch (e) { assertFillSafe(opts); }
  }

  function extractLineProbes(body) {
    const lines = String(body || '')
      .split(/\r?\n/)
      .map((s) => s.replace(/\s+/g, ''))
      .filter((s) => s.length >= 2);
    if (!lines.length) {
      const compact = String(body || '').replace(/\s+/g, '');
      const p = compact.slice(0, Math.min(10, compact.length));
      return { first: p, last: p };
    }
    const firstLine = lines[0];
    const lastLine = lines[lines.length - 1];
    return {
      first: firstLine.slice(0, Math.min(10, firstLine.length)),
      last: lastLine.slice(0, Math.min(10, lastLine.length)),
    };
  }

  function readParaCount(treeEditor) {
    try {
      const ge = treeEditor && treeEditor.g_edit;
      if (ge && typeof ge.paraCnt === 'function') {
        const n = Number(ge.paraCnt());
        if (Number.isFinite(n)) return n;
      }
    } catch (e) { /* ignore */ }
    return -1;
  }

  let lastFillTrace = [];

  function safeLineTag(rawLine) {
    const t = String(rawLine || '').trim();
    if (!t) return '空白';
    if (/^主旨[：:]/.test(t)) return '主旨';
    if (/^說明[：:]/.test(t)) return '說明';
    if (/^擬辦[：:]/.test(t)) return '擬辦';
    if (/^辦法[：:]/.test(t)) return '辦法';
    if (/^[一二三四五六七八九十]+、/.test(t)) return '項次(一二三)';
    if (/^[（(][一二三四五六七八九十]+[）)]/.test(t)) return '子項((一))';
    return '文字';
  }

  function snapshotJdocSafe(d, area, treeEditor) {
    const rawText = String((area && (area.innerText || area.textContent)) || '');
    const lines = rawText.replace(/\r\n/g, '\n').split('\n').slice(0, 8);
    const lineTags = lines.map((l, idx) => `#${idx + 1}:${safeLineTag(l)}(${l.trim().length}字)`);
    let scrollTop = 0;
    try {
      scrollTop = (area && area.scrollTop) || (d && d.documentElement && d.documentElement.scrollTop) || 0;
    } catch (e) { /* ignore */ }
    return {
      paraCnt: readParaCount(treeEditor),
      totalLen: rawText.replace(/\s+/g, '').length,
      scrollTop,
      lines: lineTags,
    };
  }

  async function fillBody(job, opts = {}) {
    const body = String((job && job.body) || '').replace(/\r\n/g, '\n');
    if (!body.trim()) return { skipped: true, reason: '未填內文' };
    assertSafeNoPin(opts.rootWin);

    const t0 = Date.now();
    const trace = [];
    const pushTrace = (step, info = {}) => {
      trace.push({ ms: Date.now() - t0, step, ...info });
    };

    const paraFrame = findLatestFrame(/\/file_system\/docnet\/instance\/paraeditx\.htm$/i, null, opts.rootWin);
    const jdocFrame = findLatestFrame(/\/file_system\/docnet\/jdocs2\/jdoc\.htm$/i, null, opts.rootWin);
    if (!jdocFrame) {
      pushTrace('no_jdoc_frame', { hasParaFrame: !!paraFrame });
      lastFillTrace = trace;
      return { ok: true, fallbackClipboard: true, text: body, trace, summary: '尚未載入 jdoc.htm 內文編輯器，已備妥剪貼簿' };
    }

    const d = jdocFrame.doc;
    const w = jdocFrame.win;
    const paraWin = paraFrame && paraFrame.win;
    const treeEditor = (paraWin && paraWin.TreeEditor) || w || null;
    const area = d.getElementById('doc_edit_area') || d.body;
    const ime = d.getElementById('input_elem');
    const targetPage = d.querySelector('#doc_edit_area .kix-page > div:nth-of-type(2) > div') || area;
    const probes = extractLineProbes(body);
    const bodyLines = body.split('\n');

    pushTrace('start', {
      inputLines: bodyLines.length,
      inputLen: body.replace(/\s+/g, '').length,
      inputLineTags: bodyLines.slice(0, 8).map((l, i) => `#${i + 1}:${safeLineTag(l)}(${l.trim().length}字)`),
      hasParaFrame: !!paraFrame,
      hasParaEditorLoad: !!(paraWin && typeof paraWin.ParaEditorLoad === 'function'),
      hasGlobalParaVar: !!(paraWin && paraWin.g_sPara != null),
      hasXml2doc: !!(treeEditor && typeof treeEditor.xml2doc === 'function'),
      hasDoc2xml: !!(treeEditor && typeof treeEditor.doc2xml === 'function'),
      hasInsertString: !!(treeEditor && typeof treeEditor.insertString === 'function'),
      before: snapshotJdocSafe(d, area, treeEditor),
    });

    const verifyWritten = (baselineLen) => {
      const text = String((area && area.textContent) || '').replace(/\s+/g, '');
      const hasFirst = !probes.first || text.includes(probes.first);
      const hasLast = !probes.last || text.includes(probes.last);
      return { text, hasFirst, hasLast, grew: text.length > baselineLen };
    };

    const finish = (res) => {
      lastFillTrace = trace;
      try {
        if (IS_BROWSER && typeof console !== 'undefined' && console.info) {
          console.info('[GW_TRACE]', JSON.stringify(trace));
        }
      } catch (e) { /* ignore */ }
      return { ...res, trace };
    };

    try {
      // 0. 優先使用 DocNet 原生 <本文> XML 載入介面（由 Edge Console 實證：xml2doc / ParaEditorLoad）
      //    完全不靠模擬鍵盤或剪貼簿，直接整份替換段落樹，保證「主旨：」「說明：」「擬辦：」不遺失且縮排正確
      let existingXml = '';
      try {
        if (treeEditor && typeof treeEditor.doc2xml === 'function') {
          existingXml = String(treeEditor.doc2xml() || '');
        }
      } catch (e) {
        pushTrace('doc2xml_err', { errType: String((e && e.name) || 'Error') });
      }
      const targetXml = buildDocnetParaXml(body, existingXml);
      pushTrace('xml_built', { existingXmlLen: existingXml.length, targetXmlLen: targetXml.length });

      if (paraWin && typeof paraWin.ParaEditorLoad === 'function' && paraWin.g_sPara != null) {
        try {
          assertFillSafe(opts);
          paraWin.ParaEditorLoad(paraWin.g_sPara, targetXml);
          await sleep(220);
          const xmlCheck = verifyWritten(0);
          pushTrace('try_ParaEditorLoad', {
            hasFirst: xmlCheck.hasFirst,
            hasLast: xmlCheck.hasLast,
            snap: snapshotJdocSafe(d, area, treeEditor),
          });
          if (xmlCheck.hasFirst && xmlCheck.hasLast) {
            return finish({ ok: true, summary: '內文已透過 DocNet 原生段落 XML 完整載入（首尾行驗證通過）' });
          }
        } catch (e) {
          assertFillSafe(opts);
          pushTrace('err_ParaEditorLoad', { errType: String((e && e.name) || 'Error') });
        }
      }

      if (treeEditor && typeof treeEditor.xml2doc === 'function') {
        try {
          assertFillSafe(opts);
          treeEditor.xml2doc(targetXml);
          if (paraWin && typeof paraWin.DoSavePara === 'function') {
            try { paraWin.DoSavePara(); } catch (e) { /* ignore */ }
          }
          await sleep(220);
          const xmlCheck = verifyWritten(0);
          pushTrace('try_xml2doc', {
            hasFirst: xmlCheck.hasFirst,
            hasLast: xmlCheck.hasLast,
            snap: snapshotJdocSafe(d, area, treeEditor),
          });
          if (xmlCheck.hasFirst && xmlCheck.hasLast) {
            return finish({ ok: true, summary: '內文已透過 jdocs2 原生 xml2doc 完整載入（首尾行驗證通過）' });
          }
        } catch (e) {
          assertFillSafe(opts);
          pushTrace('err_xml2doc', { errType: String((e && e.name) || 'Error') });
        }
      }

      // 1. 先單次 Ctrl+A + Backspace 清空原本預設骨架文字（主旨：／說明：／一、／擬辦：）
      assertFillSafe(opts);
      await clearJdocEditor(d, w, treeEditor, ime, targetPage, opts);
      const afterClearLen = String((area && area.textContent) || '').replace(/\s+/g, '').length;
      pushTrace('after_clear', { afterClearLen, snap: snapshotJdocSafe(d, area, treeEditor) });

      // 2. 優先呼叫 DocNet 原生 TreeEditor.insertString（與工具列 SetSymbol 相同底層介面）
      if (treeEditor && typeof treeEditor.insertString === 'function') {
        if (typeof treeEditor.focus === 'function') treeEditor.focus();
        if (typeof treeEditor.Focus === 'function') treeEditor.Focus();
        if (ime && typeof ime.focus === 'function') ime.focus();
        await sleep(40);

        assertFillSafe(opts);
        treeEditor.insertString(body);
        await sleep(200);

        let check = verifyWritten(afterClearLen);
        const pCnt = readParaCount(treeEditor);
        pushTrace('try_insertString', {
          hasFirst: check.hasFirst,
          hasLast: check.hasLast,
          grew: check.grew,
          paraCnt: pCnt,
          snap: snapshotJdocSafe(d, area, treeEditor),
        });

        // 若多行輸入被 insertString 擠成單一段落（paraCnt === 1），自動清空改採「逐行 insertString + Enter」
        if (check.hasFirst && check.hasLast && bodyLines.length > 1 && pCnt === 1) {
          assertFillSafe(opts);
          await clearJdocEditor(d, w, treeEditor, ime, targetPage, opts);
          if (typeof treeEditor.focus === 'function') treeEditor.focus();
          if (typeof treeEditor.Focus === 'function') treeEditor.Focus();
          if (ime && typeof ime.focus === 'function') ime.focus();
          await sleep(40);
          const focusTarget = ime || targetPage || d.body;
          for (let i = 0; i < bodyLines.length; i++) {
            assertFillSafe(opts);
            if (bodyLines[i]) treeEditor.insertString(bodyLines[i]);
            if (i < bodyLines.length - 1) {
              dispatchSingleKey(focusTarget, w, d, 'Enter', 'Enter', 13, false);
              await sleep(25);
            }
          }
          await sleep(200);
          check = verifyWritten(0);
          pushTrace('try_lineByLine', {
            hasFirst: check.hasFirst,
            hasLast: check.hasLast,
            snap: snapshotJdocSafe(d, area, treeEditor),
          });
          if (check.hasFirst && check.hasLast) {
            return finish({ ok: true, summary: '內文已清空並逐段寫入（原生 TreeEditor，首尾行驗證通過）' });
          }
        }

        if (check.hasFirst && check.hasLast && check.grew) {
          return finish({ ok: true, summary: '內文已清空並完整寫入（原生 TreeEditor，首尾行驗證通過）' });
        }
      }

      // 3. 備援：若無 TreeEditor.insertString，嘗試原生 ClipboardEvent('paste')
      if (ime && typeof ime.focus === 'function') ime.focus();
      await sleep(40);
      assertFillSafe(opts);
      let dispatchedPaste = false;
      const evWin = (w && w.ClipboardEvent) ? w : (d && d.defaultView) || w;
      const ClipEv = (evWin && evWin.ClipboardEvent) || (typeof ClipboardEvent === 'function' ? ClipboardEvent : null);
      const DataTr = (evWin && evWin.DataTransfer) || (typeof DataTransfer === 'function' ? DataTransfer : null);
      if (ClipEv && DataTr) {
        const dt = new DataTr();
        dt.setData('text/plain', body);
        const pev = new ClipEv('paste', { bubbles: true, cancelable: true, clipboardData: dt });
        (ime || targetPage || d).dispatchEvent(pev);
        dispatchedPaste = true;
      }
      await sleep(260);

      const pasteCheck = verifyWritten(afterClearLen);
      pushTrace('try_paste', {
        dispatchedPaste,
        hasFirst: pasteCheck.hasFirst,
        hasLast: pasteCheck.hasLast,
        grew: pasteCheck.grew,
        snap: snapshotJdocSafe(d, area, treeEditor),
      });
      if (dispatchedPaste && pasteCheck.hasFirst && pasteCheck.hasLast && pasteCheck.grew) {
        return finish({ ok: true, summary: '內文已清空並完整寫入（貼上事件，首尾行驗證通過）' });
      }
      if (dispatchedPaste && (!pasteCheck.hasFirst || !pasteCheck.hasLast) && pasteCheck.grew) {
        return finish({
          ok: true,
          fallbackClipboard: true,
          text: body,
          summary: '偵測到 jdocs2 編輯器遺漏首行或尾段，已將完整內文放入剪貼簿（請點編輯區 Ctrl+A → Ctrl+V）',
        });
      }
    } catch (e) {
      assertFillSafe(opts);
      pushTrace('fatal_err', { errType: String((e && e.name) || 'Error') });
    }

    return finish({
      ok: true,
      fallbackClipboard: true,
      text: body,
      summary: 'jdocs2 編輯器未接收寫入，已將完整內文放入剪貼簿（請點編輯區 Ctrl+A → Ctrl+V）',
    });
  }

  // ---------- 1G. 輔助開新文稿（創簽稿） ----------
  async function openNewDocDialog(docKind, opts = {}) {
    assertSafeNoPin(opts.rootWin);
    const main = findLatestFrame(/\/file_system\/docnet\/module\/Main2\.aspx$/i, null, opts.rootWin);
    if (!main) throw new Error('找不到 Main2.aspx 主控台框架');
    const dialogPath = /\/file_system\/docnet\/dialog\/files_dlg_newprj\.htm$/i;
    const check = opts.checkDocument || createDocumentGuard(opts);
    let dlg = findLatestFrame(dialogPath, null, opts.rootWin);
    if (!dlg) {
      const buttons = [...main.doc.querySelectorAll('#elmCreateHdn input[type="button"]')]
        .filter((b) => !b.disabled && isVisible(b) && /創簽稿/.test(b.value || ''));
      if (buttons.length !== 1) throw new Error('無法確認唯一的「創簽稿」按鈕，請手動開啟。');
      check();
      clickSafe(buttons[0]);
      dlg = await waitFor(() => findLatestFrame(dialogPath, null, opts.rootWin), 5000, 120, opts);
    }
    check();
    if (!dlg) throw new Error('未偵測到「開新文件對話盒」');
    const kw = String(docKind || '').trim().slice(0, 60);
    let searched = false;
    if (kw) {
      const descInp = dlg.doc.getElementById('rDesc_Inp');
      const searchBtn = dlg.doc.querySelector('input[onclick*="rDo_FD_Search"]');
      if (descInp && searchBtn && !searchBtn.disabled && isVisible(descInp) && isVisible(searchBtn)
          && setFieldValue(descInp, kw) && descInp.value === kw) {
        check();
        clickSafe(searchBtn);
        searched = true;
      }
    }
    const okBtn = dlg.doc.querySelector('input[onclick*="OnOK"]');
    highlightFinalButton(dlg.doc, okBtn, `🔒 已開啟「開新文件對話盒」，請挑選「${kw || '簽／函'}」樣板後親自按紅框「確定」。`);
    return { ok: true, pausedAtConfirm: true, summary: searched ? '已送出樣板搜尋，請手動挑選樣板並確認。' : '請手動搜尋、挑選樣板並確認。' };
  }

  // ---------- 2. 一鍵列印引擎（函／函稿／簽）—— 智慧頁數單／雙面＋可選自動送印 ----------
  function detectPreviewPageCount(previewDoc) {
    if (!previewDoc) return null;
    let fromText = null;
    try {
      const bodyTxt = String((previewDoc.body && previewDoc.body.textContent) || '');
      const m = bodyTxt.match(/共\s*(\d+)\s*頁/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n >= 1) fromText = n;
      }
    } catch (e) { /* ignore */ }

    let fromSelect = null;
    try {
      const pageSel = previewDoc.getElementById('ctlPageSelect');
      if (pageSel && pageSel.options && pageSel.options.length > 0) {
        fromSelect = pageSel.options.length;
      }
    } catch (e) { /* ignore */ }

    if (fromText != null) return fromText;
    if (fromSelect != null) return fromSelect;
    return null;
  }

  function resolveTargetDuplex(prefs, pageCount) {
    const p = (prefs && typeof prefs === 'object') ? prefs : {};
    const mode = p.duplexMode || 'auto';
    if (mode === 'simplex') return { duplex: false, label: '單面列印（固定）' };
    if (mode === 'duplex') return { duplex: true, label: '雙面列印（固定）' };
    // auto：1 頁單面、2 頁以上雙面
    if (typeof pageCount === 'number' && pageCount >= 1) {
      if (pageCount === 1) return { duplex: false, label: '共 1 頁 → 自動單面' };
      return { duplex: true, label: `共 ${pageCount} 頁 → 自動雙面` };
    }
    const fallback = p.duplex !== false;
    return { duplex: fallback, label: fallback ? '雙面列印（未測得頁數）' : '單面列印（未測得頁數）' };
  }

  function locatePreviewSelects(previewDoc) {
    const allSelects = [...previewDoc.querySelectorAll('select')].filter((s) => s.options && s.options.length > 0);
    let docSelect = allSelects.find(s => s.id === 'ctlDocList') || null;
    let formatSelect = allSelects.find(s => s.id === 'ctlFormatList') || null;

    // 優先依側錄實證特徵辨識（避開選項數為 0 的 #ctlDocList / #ctlFormatList）
    for (const s of allSelects) {
      if (s === docSelect || s === formatSelect || s.id === 'ctlPageSelect' || s.id === 'ctlScale') continue;
      const texts = [...s.options].map((o) => String(o.textContent || '').trim());
      if (!docSelect && texts.some((t) => /^\d+\s*[.、]/.test(t) || /(簽|函|書函|開會通知)/.test(t)) && !texts.some((t) => t === '函稿')) {
        docSelect = s;
      } else if (!formatSelect && texts.some((t) => /^(函稿|函|簽|簽稿|清稿)$/.test(t) || /函稿/.test(t))) {
        formatSelect = s;
      }
    }

    // 備援：依側錄的 MenuVtxt 位置回退
    if (!docSelect) {
      const s1 = previewDoc.querySelector('div.MenuVtxt:nth-of-type(1) select');
      if (s1 && s1 !== formatSelect && s1.options && s1.options.length > 0) docSelect = s1;
    }
    if (!formatSelect) {
      const s2 = previewDoc.querySelector('div.MenuVtxt:nth-of-type(2) select');
      if (s2 && s2 !== docSelect && s2.options && s2.options.length > 0) formatSelect = s2;
    }

    return { docSelect, formatSelect };
  }

  function matchDocOption(targetKind) {
    if (targetKind === '簽') return (txt) => /簽/.test(txt);
    return (txt) => /函/.test(txt);
  }

  function matchFormatOption(targetKind) {
    if (targetKind === '函稿' || targetKind === '函') return (txt) => txt === targetKind;
    return (txt) => txt === '簽' || /簽/.test(txt);
  }

  async function applyPrinterPreferencesAndPrint(printerFrame, prefs, notePrefix, opts = {}) {
    const pd = printerFrame.doc;
    await waitFor(() => pd.getElementById('elmOK') || pd.querySelector('input[onclick*="OnOK"]'), 3500, 100, opts);
    assertNotAborted(opts);
    await sleep(120);
    opts.checkDocument();

    const printerSel = pd.getElementById('elmPrinter');
    const duplexChk = pd.getElementById('elmDuplex');
    const okBtn = pd.getElementById('elmOK') || pd.querySelector('input[onclick*="OnOK"]');

    let chosenPrinter = '';
    let printerMissing = false;
    const kw = String((prefs && prefs.printerKeyword) || '').trim().toLowerCase();
    if (printerSel && printerSel.options && printerSel.options.length) {
      if (kw) {
        const hit = selectOptionByMatcher(printerSel, (txt) => txt.toLowerCase().includes(kw));
        if (hit) {
          chosenPrinter = hit.text;
        } else {
          printerMissing = true;
        }
      }
      if (!chosenPrinter && printerSel.selectedIndex >= 0) {
        chosenPrinter = String(printerSel.options[printerSel.selectedIndex].textContent || '').trim();
      }
    } else if (kw) {
      // 指定了印表機關鍵字，但印表機下拉選單缺失或空白 → 強制觸發未命中煞車
      printerMissing = true;
    }

    const duplexPlan = resolveTargetDuplex(prefs, opts.pageCount);
    let duplexState = null;
    if (duplexChk && !duplexChk.disabled) {
      if (duplexChk.checked !== duplexPlan.duplex) {
        clickSafe(duplexChk);
      }
      duplexState = duplexChk.checked;
    }

    const summaryParts = [
      notePrefix,
      duplexPlan.label,
      chosenPrinter ? `印表機「${chosenPrinter}」` : '',
    ].filter(Boolean);

    // 5 道強制防誤印煞車：任一條件不安全即強制紅框停手，嚴禁自動送印
    let forcedStopReason = opts.forceStopReason || '';
    if (!forcedStopReason && printerMissing) {
      forcedStopReason = `找不到符合「${prefs.printerKeyword}」的印表機，已安全改為紅框停手，請核對後親自按「確定」。`;
    }
    const needPageForAuto = !prefs || !prefs.duplexMode || prefs.duplexMode === 'auto';
    if (!forcedStopReason && needPageForAuto && opts.pageCount == null) {
      forcedStopReason = '無法確認本份公文頁數以自動切換單／雙面，已安全改為紅框停手，請核對後親自按「確定」。';
    }

    const shouldAutoPrint = prefs?.autoPrint === true && !forcedStopReason && !!okBtn;
    if (shouldAutoPrint) {
      opts.checkDocument();
      await sleep(150);
      opts.checkDocument();
      if (opts.checkFormat) forcedStopReason = opts.checkFormat();
    }
    if (shouldAutoPrint && !forcedStopReason) {
      clickSafe(okBtn);
      const closed = await waitFor(
        () => !findLatestFrame(/\/file_system\/docnet\/dialog\/printer\.htm$/i, (f) => f.doc === pd, opts.rootWin),
        5000,
        140,
        opts
      );
      if (!closed) {
        const notClosedReason = '已點擊列印「確定」，但印表機視窗未關閉，請檢視視窗提示並人工確認。';
        highlightFinalButton(pd, okBtn, `⚠️ ${notClosedReason}`);
        return {
          ok: true,
          pausedAtConfirm: true,
          autoClickedOk: false,
          forcedStopReason: notClosedReason,
          pageCount: opts.pageCount != null ? opts.pageCount : null,
          duplex: duplexState,
          summary: summaryParts.join('／'),
        };
      }

      // 若本次是由編輯頁自動代開預覽，印完自動關閉預覽返回編輯頁
      if (opts.openedPreviewByUs && opts.previewFrame && prefs.autoClosePreview !== false && !isRunAborted(opts)) {
        await sleep(180);
        try {
          if (opts.previewFrame.win && typeof opts.previewFrame.win.OnClose === 'function') {
            opts.previewFrame.win.OnClose();
          } else {
            const closeBtn = opts.previewFrame.doc && (
              opts.previewFrame.doc.getElementById('elmCancel')
              || opts.previewFrame.doc.querySelector('input[onclick*="OnClose"]')
            );
            if (closeBtn) clickSafe(closeBtn);
          }
        } catch (e) { /* ignore */ }
      }

      return {
        ok: true,
        pausedAtConfirm: false,
        autoClickedOk: true,
        pageCount: opts.pageCount != null ? opts.pageCount : null,
        duplex: duplexState,
        summary: summaryParts.join('／'),
      };
    }

    const stopReason = forcedStopReason
      ? `⚠️ ${forcedStopReason}`
      : `🔒 已準備列印（${summaryParts.join('／')}），請確認無誤後親自點擊紅框「確定」送印。`;

    highlightFinalButton(pd, okBtn, stopReason);

    return {
      ok: true,
      pausedAtConfirm: true,
      autoClickedOk: false,
      printerMissing,
      forcedStopReason,
      pageCount: opts.pageCount != null ? opts.pageCount : null,
      duplex: duplexState,
      summary: summaryParts.join('／'),
    };
  }

  async function triggerPreviewDirectPrint(preview, rootWin, opts) {
    opts.checkDocument();
    const pdoc = preview.doc;
    const pwin = preview.win;
    const findPrinter = () => findLatestFrame(/\/file_system\/docnet\/dialog\/printer\.htm$/i, null, rootWin);
    const findDirectBtn = () => pdoc.querySelector('#ctlPrintTR input.ActBtn')
      || pdoc.querySelector('input[onclick*="OnPrint()"]')
      || [...pdoc.querySelectorAll('input[type="button"]')].find((b) => String(b.value || '').trim() === '直接列印');

    // 1. 優先直接呼叫 preview.htm 原生 OnPrint()（不受頂部「列印」下拉選單隱藏影響）
    if (pwin && typeof pwin.OnPrint === 'function') {
      try {
        pwin.OnPrint();
      } catch (e) { /* ignore */ }
      const p1 = await waitFor(findPrinter, 2400, 120, opts);
      if (p1) return p1;
    }

    // 2. 備援：點擊隱藏或可見的「直接列印」按鈕（input[onclick*="OnPrint()"]）
    const directPrintBtn = findDirectBtn();
    if (directPrintBtn) {
      opts.checkDocument();
      clickSafe(directPrintBtn);
      const p2 = await waitFor(findPrinter, 2600, 120, opts);
      if (p2) return p2;
    }

    // 3. 備援：點工具列上的「列印」展開下拉，再重查並點「直接列印」
    const toolbarPrint = [...pdoc.querySelectorAll('span, a, div, td, input[type="button"], button')]
      .find((el) => isVisible(el) && /^列印$/.test(String(el.textContent || el.value || '').trim()));
    if (toolbarPrint) {
      opts.checkDocument();
      clickSafe(toolbarPrint);
      await sleep(220);
      opts.checkDocument();
      const refreshedBtn = findDirectBtn();
      if (refreshedBtn) clickSafe(refreshedBtn);
      const p3 = await waitFor(findPrinter, 2600, 120, opts);
      if (p3) return p3;
    }

    return null;
  }

  function findMainMenuButton(mainDoc, pattern) {
    if (!mainDoc || !mainDoc.querySelectorAll) return null;
    const items = [...mainDoc.querySelectorAll('#elmDocMenu span.Menu, #elmDocMenu div')];
    return items.find((el) => isVisible(el) && pattern.test(String(el.textContent || el.value || '').trim())) || null;
  }

  async function ensureEditModeForPrint(mainDoc, opts = null) {
    if (!mainDoc) return false;
    if (findMainMenuButton(mainDoc, /^預覽$|^列印$/)) return true;
    const modeBtns = [...mainDoc.querySelectorAll('#elmSwitchMode input[type="button"], #elmSwitchMode input.ModeBtn')];
    const editBtn = modeBtns.find((b) => /文件編輯|文稿編輯/.test(`${b.value || ''} ${b.title || ''}`))
      || mainDoc.querySelector('#elmSwitchMode > input.ModeBtn:nth-of-type(1)');
    if (!editBtn) return false;
    clickSafe(editBtn);
    const restored = await waitFor(() => !!findMainMenuButton(mainDoc, /^預覽$|^列印$/), 4000, 140, opts);
    if (restored) await sleep(200);
    return !!restored;
  }

  async function preparePrint(targetKind, printPrefs = {}, opts = {}) {
    const checkDocument = createDocumentGuard(opts);
    checkDocument();
    opts = { ...opts, checkDocument };
    const kind = ['函', '函稿', '簽'].includes(targetKind) ? targetKind : '簽';
    const docKind = kind === '函稿' ? '函' : kind;

    // 若已開啟 printer.htm，無法透過預覽確認目前文稿與格式是否相符，強制紅框停手避免誤印
    const existingPrinter = findLatestFrame(/\/file_system\/docnet\/dialog\/printer\.htm$/i, null, opts.rootWin);
    if (existingPrinter) {
      const existingPreview = findLatestFrame(/\/file_system\/docnet\/dialog\/preview\.htm$/i, null, opts.rootWin);
      const inlinePreview = findLatestFrame(/\/file_system\/docnet\/frame\/PreviewDoc\.htm$/i, null, opts.rootWin);
      const pageCount = (existingPreview && detectPreviewPageCount(existingPreview.doc))
        || (inlinePreview && detectPreviewPageCount(inlinePreview.doc))
        || null;
      return applyPrinterPreferencesAndPrint(existingPrinter, printPrefs, `目前視窗（目標：${kind}）`, {
        ...opts,
        pageCount,
        openedPreviewByUs: false,
        previewFrame: existingPreview,
        forceStopReason: '列印視窗原已開啟，無法確認文稿與格式是否相符，已改為紅框停手。',
      });
    }

    // 1. 尋找或開啟 preview.htm（才能精準區分 函／函稿／簽 並準確偵測總頁數決定單／雙面）
    let preview = findLatestFrame(/\/file_system\/docnet\/dialog\/preview\.htm$/i, null, opts.rootWin);
    let openedPreviewByUs = false;
    let cachedPageCount = null;
    if (!preview) {
      const main = findLatestFrame(/\/file_system\/docnet\/module\/Main2\.aspx$/i, null, opts.rootWin);
      if (!main) throw new Error('找不到公文主編輯畫面，請確認已開啟公文頁');

      const inlinePreview = findLatestFrame(/\/file_system\/docnet\/frame\/PreviewDoc\.htm$/i, null, opts.rootWin);
      if (inlinePreview) {
        cachedPageCount = detectPreviewPageCount(inlinePreview.doc);
      }

      await ensureEditModeForPrint(main.doc, opts);
      checkDocument();

      const previewMenu = findMainMenuButton(main.doc, /^預覽$|^列印預覽$/)
        || findMainMenuButton(main.doc, /預覽/);

      if (previewMenu) {
        clickSafe(previewMenu);
        preview = await waitFor(
          () => findLatestFrame(
            /\/file_system\/docnet\/dialog\/preview\.htm$/i,
            (f) => !f.doc.readyState || f.doc.readyState === 'complete',
            opts.rootWin
          ),
          5500,
          140,
          opts
        );
        if (preview) openedPreviewByUs = true;
      }

      // 若無法開啟 preview.htm 而改點頂部「列印」，因未確認文稿與格式，強制紅框停手不自動送印
      if (!preview) {
        const printMenu = findMainMenuButton(main.doc, /^列印$/);
        if (printMenu) {
          checkDocument();
          clickSafe(printMenu);
          const directPrinter = await waitFor(() => findLatestFrame(/\/file_system\/docnet\/dialog\/printer\.htm$/i, null, opts.rootWin), 5000, 140, opts);
          if (directPrinter) {
            return applyPrinterPreferencesAndPrint(
              directPrinter,
              printPrefs,
              `直接列印（目標：${kind}）`,
              {
                ...opts,
                pageCount: cachedPageCount,
                openedPreviewByUs: false,
                forceStopReason: `未經預覽視窗核對文稿是否為「${kind}」，已安全改為紅框停手，請確認後親自按「確定」。`,
              }
            );
          }
        }
        throw new Error('找不到「預覽」或「列印」選單入口，請確認公文頁面已載入完成');
      }
    }

    // 2. 等待預覽下拉選單與頁數載入，切換文稿與格式（函／函稿／簽）
    const pdoc = preview.doc;
    await waitFor(() => {
      const s = locatePreviewSelects(pdoc);
      return !!(s.docSelect || s.formatSelect || pdoc.getElementById('ctlPageSelect'));
    }, 3500, 120, opts);
    assertNotAborted(opts);

    const { docSelect, formatSelect } = locatePreviewSelects(pdoc);
    let chosenDoc = '';
    let chosenFormat = '';
    let docChanged = false;
    let fmtChanged = false;
    let mismatchReason = '';
    const pageBeforeSwitch = detectPreviewPageCount(pdoc);

    if (!docSelect && !formatSelect) {
      mismatchReason = `預覽視窗找不到文稿與格式選單，無法核對目標是否為「${kind}」，已改為紅框停手。`;
    }

    if (docSelect && !mismatchReason) {
      const curDocTxt = docSelect.selectedIndex >= 0 ? String(docSelect.options[docSelect.selectedIndex].textContent || '').trim() : '';
      checkDocument();
      const hitDoc = selectOptionByMatcher(docSelect, matchDocOption(docKind));
      if (hitDoc) {
        chosenDoc = hitDoc.text;
        if (hitDoc.text !== curDocTxt) {
          docChanged = true;
          await sleep(480);
        }
      } else {
        mismatchReason = `本份公文沒有「${docKind}」文稿可印，已改為紅框停手避免誤印其他文稿。`;
      }
    }

    // 切換文稿後系統可能重建選單，不能沿用舊節點。
    checkDocument();
    const fmtSel = locatePreviewSelects(pdoc).formatSelect;
    if (!fmtSel && docKind === '函' && !mismatchReason) {
      mismatchReason = `找不到列印格式選單，無法核對「${kind}」，已改為紅框停手。`;
    }
    if (fmtSel && !mismatchReason) {
      const curFmtTxt = fmtSel.selectedIndex >= 0 ? String(fmtSel.options[fmtSel.selectedIndex].textContent || '').trim() : '';
      const hitFmt = selectOptionByMatcher(fmtSel, matchFormatOption(kind));
      if (hitFmt) {
        chosenFormat = hitFmt.text;
        if (hitFmt.text !== curFmtTxt) {
          fmtChanged = true;
          await sleep(480);
        }
      } else {
        mismatchReason = `找不到「${kind}」對應列印格式，已改為紅框停手請人工核對。`;
      }
    }

    // 等待預覽頁數穩定：若切換過文稿／格式，絕不沿用切換前舊頁數（cachedPageCount），並二次採樣確認頁數穩定
    if (docChanged || fmtChanged) {
      const settleDeadline = Date.now() + 1800;
      let lastObserved = detectPreviewPageCount(pdoc);
      let stableTicks = 0;
      while (Date.now() < settleDeadline) {
        assertNotAborted(opts);
        await sleep(220);
        const curObserved = detectPreviewPageCount(pdoc);
        if (curObserved != null && curObserved !== pageBeforeSwitch) {
          if (curObserved === lastObserved) {
            stableTicks += 1;
            if (stableTicks >= 2) break;
          } else {
            stableTicks = 1;
          }
        }
        lastObserved = curObserved;
      }
    }
    await waitFor(() => detectPreviewPageCount(pdoc) != null, 2400, 120, opts);
    await sleep(180);
    const pageCount = detectPreviewPageCount(pdoc) || ((!docChanged && !fmtChanged) ? cachedPageCount : null);

    const checkFormat = () => {
      if (docKind !== '函') return '';
      const current = locatePreviewSelects(pdoc).formatSelect;
      const selected = current?.options[current.selectedIndex];
      const label = String(selected?.textContent || selected?.label || '').trim();
      return matchFormatOption(kind)(label) ? '' : `無法確認目前列印格式為「${kind}」，已改為紅框停手。`;
    };
    if (!mismatchReason) mismatchReason = checkFormat();

    // 3. 觸發「直接列印」開啟 printer.htm（優先直接呼叫 OnPrint()，不再受下拉選單收合阻礙）
    let printer = await triggerPreviewDirectPrint(preview, opts.rootWin, opts);

    checkDocument();

    // 3B. 若在單稿且未切換格式狀態下 preview.htm 的 OnPrint() 仍未跳出 printer.htm，關閉預覽改點頂部「列印」
    //     若曾切換文稿或格式（docChanged || fmtChanged），走頂部列印無法保證套用切換後的格式，一律強制紅框停手
    if (!printer && openedPreviewByUs && !mismatchReason) {
      const main = findLatestFrame(/\/file_system\/docnet\/module\/Main2\.aspx$/i, null, opts.rootWin);
      const printMenu = main && findMainMenuButton(main.doc, /^列印$/);
      if (printMenu && (!docSelect || docSelect.options.length <= 1)) {
        try {
          if (preview.win && typeof preview.win.OnClose === 'function') preview.win.OnClose();
          else {
            const closeBtn = pdoc.getElementById('elmCancel') || pdoc.querySelector('input[onclick*="OnClose"]');
            if (closeBtn) clickSafe(closeBtn);
          }
        } catch (e) { /* ignore */ }
        await sleep(220);
        checkDocument();
        clickSafe(printMenu);
        printer = await waitFor(() => findLatestFrame(/\/file_system\/docnet\/dialog\/printer\.htm$/i, null, opts.rootWin), 5000, 140, opts);
        if (printer) {
          openedPreviewByUs = false;
          if (docKind === '函' || fmtChanged || docChanged) {
            mismatchReason = `預覽視窗未能直接開啟列印，改由頂部列印無法保證已套用「${kind}」格式，已安全改為紅框停手。`;
          }
        }
      }
    }

    if (!printer) {
      const directPrintBtn = pdoc.querySelector('#ctlPrintTR input.ActBtn')
        || pdoc.querySelector('input[onclick*="OnPrint()"]')
        || [...pdoc.querySelectorAll('input[type="button"]')].find((b) => String(b.value || '').trim() === '直接列印');
      highlightFinalButton(pdoc, directPrintBtn, mismatchReason || `🔒 已切換為「${chosenDoc || kind}／${chosenFormat || kind}」，未能自動彈出印表機視窗，請點上方「列印」→「直接列印」。`);
      return {
        ok: true,
        pausedAtConfirm: true,
        autoClickedOk: false,
        pageCount,
        forcedStopReason: mismatchReason,
        summary: mismatchReason || `已切換至「${chosenDoc || kind}／${chosenFormat || kind}」（請手動點上方列印）`,
      };
    }

    return applyPrinterPreferencesAndPrint(
      printer,
      printPrefs,
      `文稿「${chosenDoc || kind}」・格式「${chosenFormat || kind}」`,
      {
        ...opts,
        pageCount,
        openedPreviewByUs,
        previewFrame: preview,
        checkFormat,
        forceStopReason: mismatchReason,
      }
    );
  }

  // ---------- 3. 畫面診斷工具（純唯讀，同時回傳目前開啟為「簽」或「函」） ----------
  // 文號僅在本次操作的閉包中比對，不寫入設定或診斷輸出。
  function readDocNumber(rootWin) {
    const numbers = new Set();
    for (const { doc } of walkFrames(rootWin)) {
      const node = doc.getElementById?.('tempStorage');
      if (!node || node.type === 'password') continue;
      try {
        const outer = JSON.parse(node.value || node.textContent || '{}');
        const inner = typeof outer?.data === 'string' ? JSON.parse(outer.data) : (outer?.data || outer);
        const no = inner?.EditorKeyInfo?.DocNumber;
        if (typeof no === 'string' || Number.isSafeInteger(no)) {
          if (String(no).trim()) numbers.add(String(no).trim());
        }
      } catch { /* 舊版可能未提供可解析的文號 */ }
    }
    if (numbers.size > 1) throw new Error('各框架文號不一致，請核對公文後重試。');
    return [...numbers][0] || '';
  }

  function createDocumentGuard(opts, kind) {
    let locked = readDocNumber(opts.rootWin);
    return () => {
      assertNotAborted(opts);
      assertSafeNoPin(opts.rootWin);
      const current = readDocNumber(opts.rootWin);
      if (locked && locked !== current) throw new Error('文號變更或無法再確認，已停止，請核對已填欄位。');
      locked = current;
      const detected = kind && detectCurrentDocKind(opts.rootWin);
      if (detected && detected !== kind) throw new Error('文稿種類不符，請切換至正確的簽或函編輯頁。');
    };
  }

  function detectCurrentDocKind(rootWin) {
    const main = findLatestFrame(/\/file_system\/docnet\/module\/Main2\.aspx$/i, null, rootWin);
    const mainText = String((main && main.doc && main.doc.body && main.doc.body.textContent) || '');
    const m = mainText.match(/範本檔\s*[:：]\s*(簽|函|書函)/);
    if (m) return m[1] === '簽' ? '簽' : '函';

    const docForm = findLatestFrame(/\/file_system\/docnet\/frame\/DocForm\.htm$/i, null, rootWin);
    if (docForm) {
      const labels = [...docForm.doc.querySelectorAll('span[name="label"]')].map((e) => String(e.textContent || ''));
      if (labels.some((t) => /受文者|發文字號|正本/.test(t))) return '函';
      if (labels.some((t) => /敬陳|擬辦方式/.test(t))) return '簽';
    }
    return '';
  }

  function listObjectMethods(obj, max = 80) {
    if (!obj || typeof obj !== 'object') return [];
    const out = [];
    try {
      const seen = new Set();
      let cur = obj;
      for (let depth = 0; cur && cur !== Object.prototype && depth < 3; depth++) {
        for (const m of Object.getOwnPropertyNames(cur)) {
          if (seen.has(m) || m === 'constructor') continue;
          seen.add(m);
          try {
            if (typeof obj[m] === 'function') out.push(`${m}(${obj[m].length})`);
          } catch (e) { /* ignore */ }
        }
        cur = Object.getPrototypeOf(cur);
      }
    } catch (e) { /* ignore */ }
    return out.slice(0, max);
  }

  function sanitizeOnclickAttr(raw) {
    return String(raw || '')
      .replace(/\s+/g, ' ')
      .replace(/'[^']*'/g, "'[STR]'")
      .replace(/"[^"]*"/g, '"[STR]"')
      .replace(/\b\d{2,}\b/g, '[NUM]')
      .trim()
      .slice(0, 120);
  }

  function listSafeEditorApis(frame, kind) {
    if (!frame || !frame.win) return [];
    const out = [];
    try {
      if (kind === 'para') {
        const fnNames = ['ParaEditorLoad', 'DoSavePara', 'Focus', 'SetSymbol', 'TreeEditorCut', 'TreeEditorPaste', 'AiContent', 'ReviseParaData', 'ReviseParaXml'];
        for (const fnName of fnNames) {
          if (typeof frame.win[fnName] === 'function') {
            out.push(`${fnName}(${frame.win[fnName].length})`);
          }
        }
      } else if (kind === 'jdoc') {
        const ge = frame.win.g_edit;
        if (typeof frame.win.xml2doc === 'function') {
          out.push(`xml2doc(${frame.win.xml2doc.length})`);
        }
        if (ge) {
          out.push(`g_edit_methods=[${listObjectMethods(ge, 90).join(', ')}]`);
        }
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  // 去識別化檢視開啟中的 DocNet 對話窗（corpinfo / acceptersx / selectx / textarea / attchx 等）
  // 嚴格遵守安全護欄：絕不輸出 text/textarea 內容、資料表格機關名、onclick 內嵌字串或系統前端原始碼
  function inspectOpenDialogs(frames) {
    const SAFE_UI_TEXT_RE = /^(【?(正本|副本|抄本)】?|確定|取消|離開|關閉|新增|新增一筆|刪除|查詢|搜尋|逐字|關鍵字|多筆連續輸入.*|發文機關|字|年度|文號|支號|稿署名|署名|地址|檔號|分類號|案次號|保存年限|決行層級|分層負責|匯出|匯入|常用機關|進階|附件清單|受文者資訊|自訂群組|列印|預覽|直接列印|全部列印|上一頁|下一頁|放大|縮小)$/;
    const API_NAME_RE = /(ok|cancel|add|multi|save|tab|kind|type|corp|accept|select|search|find|load|init|click|change|check|submit|del|row|clone|mode|input|set|get|do)/i;
    const BUILTIN_WIN_KEYS = new Set([
      'window', 'self', 'document', 'name', 'location', 'customElements', 'history', 'navigation',
      'locationbar', 'menubar', 'personalbar', 'scrollbars', 'statusbar', 'toolbar', 'status',
      'closed', 'frames', 'length', 'top', 'opener', 'parent', 'frameElement', 'navigator', 'origin',
      'external', 'screen', 'innerWidth', 'innerHeight', 'scrollX', 'pageXOffset', 'scrollY', 'pageYOffset',
      'visualViewport', 'screenX', 'screenY', 'outerWidth', 'outerHeight', 'devicePixelRatio', 'clientInformation',
      'screenLeft', 'screenTop', 'styleMedia', 'onsearch', 'isSecureContext', 'trustedTypes', 'performance',
      'crypto', 'indexedDB', 'sessionStorage', 'localStorage', 'alert', 'confirm', 'prompt', 'print',
      'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'fetch', 'postMessage', 'open', 'close',
      'focus', 'blur', 'getComputedStyle', 'matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame',
      'addEventListener', 'removeEventListener', 'dispatchEvent', 'atob', 'btoa', 'eval', 'jQuery', '$',
    ]);
    const dialogRe = /\/file_system\/docnet\/(instance|dialog)\//i;
    const skipRe = /\/paraeditx\.htm$/i;
    const out = [];

    for (const f of (frames || [])) {
      const p = String((f && f.path) || '');
      if (!dialogRe.test(p) || skipRe.test(p)) continue;
      const d = f.doc;
      const w = f.win;
      if (!d) continue;

      const controls = [];
      const formEls = [...(d.querySelectorAll ? d.querySelectorAll('input, select, textarea, button') : [])];
      for (const el of formEls.slice(0, 45)) {
        const tag = String(el.tagName || '').toLowerCase();
        const type = String(el.type || (el.getAttribute && el.getAttribute('type')) || '').toLowerCase();
        const id = String(el.id || '');
        const name = String(el.name || (el.getAttribute && el.getAttribute('name')) || '');
        const onclick = sanitizeOnclickAttr(el.getAttribute && el.getAttribute('onclick'));
        const item = { tag };
        if (type) item.type = type;
        if (id) item.id = id;
        if (name && name !== id) item.name = name;
        if (tag === 'input' && (type === 'button' || type === 'submit' || type === 'reset')) {
          const btnTxt = String(el.value || '').trim();
          if (btnTxt) item.btn = SAFE_UI_TEXT_RE.test(btnTxt) ? btnTxt : `<btn:${btnTxt.length}字>`;
        } else if (tag === 'button') {
          const btnTxt = String(el.textContent || '').trim();
          if (btnTxt) item.btn = SAFE_UI_TEXT_RE.test(btnTxt) ? btnTxt : `<btn:${btnTxt.length}字>`;
        } else if (tag === 'input' && (type === 'radio' || type === 'checkbox')) {
          item.checked = !!el.checked;
        } else if (tag === 'select') {
          item.optCount = el.options ? el.options.length : 0;
          if (el.options && el.options.length <= 8) {
            item.opts = [...el.options].map((o) => {
              const t = String(o.textContent || '').trim();
              return SAFE_UI_TEXT_RE.test(t) ? t : `<opt:${t.length}字>`;
            });
          }
        } else {
          // 文字欄位絕不輸出 value，僅記長度
          item.valLen = String(el.value || '').length;
        }
        if (onclick) item.onclick = onclick;
        controls.push(item);
      }

      const tabs = [];
      const tabEls = [...(d.querySelectorAll ? d.querySelectorAll('a, span, td, div, label') : [])];
      for (const el of tabEls) {
        if (tabs.length >= 25) break;
        const rawTxt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!rawTxt || rawTxt.length > 26 || !SAFE_UI_TEXT_RE.test(rawTxt)) continue;
        const onclick = sanitizeOnclickAttr(el.getAttribute && el.getAttribute('onclick'));
        const id = String(el.id || '');
        const tag = String(el.tagName || '').toLowerCase();
        const isClickable = !!onclick || tag === 'a' || tag === 'label' || !!id;
        if (!isClickable) continue;
        const entry = { tag, text: rawTxt };
        if (id) entry.id = id;
        if (onclick) entry.onclick = onclick;
        tabs.push(entry);
      }

      const apis = [];
      if (w) {
        try {
          const names = Object.getOwnPropertyNames(w).filter((k) => {
            if (BUILTIN_WIN_KEYS.has(k) || k.startsWith('on') || k.startsWith('webkit')) return false;
            try { return typeof w[k] === 'function'; } catch (e) { return false; }
          });
          const ranked = [
            ...names.filter((k) => API_NAME_RE.test(k)),
            ...names.filter((k) => !API_NAME_RE.test(k)),
          ];
          for (const k of ranked.slice(0, 14)) {
            try {
              const src = Function.prototype.toString.call(w[k]);
              if (src.includes('[native code]')) continue;
              apis.push(`${k}(${w[k].length})`);
            } catch (e) { /* ignore */ }
          }
        } catch (e) { /* ignore */ }
      }

      out.push({
        path: p,
        depth: f.depth,
        readyState: String(d.readyState || ''),
        controls,
        tabs,
        apis,
      });
    }
    return out;
  }

  function inspectWorkspace(rootWin) {
    const SAFE_FORM_LABEL_RE = /^(單位|發文機關|地址|聯絡方式|密等及解密條件或保密期限|速別|發文字號|發文日期|附件|附件檔名|檔號及保存年限|管理整合資訊|擬辦方式|本文|正本|副本|抄本|署名|承辦人署名|會辦單位|決行層級|敬陳抬頭|敬陳|年月日)[：:]?$/;
    const frames = walkFrames(rootWin);
    const paths = frames.map((f) => `${f.path || '(blank)'} (d${f.depth})`);
    const docForm = findLatestFrame(/\/file_system\/docnet\/frame\/DocForm\.htm$/i, null, rootWin);
    const labels = docForm
      ? [...docForm.doc.querySelectorAll('span[name="label"]')]
        .map((el) => String(el.textContent || '').trim())
        .filter(Boolean)
        .map((t) => (SAFE_FORM_LABEL_RE.test(t) ? t : `<label:${t.length}字>`))
        .slice(0, 30)
      : [];
    const paraFrame = findLatestFrame(/\/file_system\/docnet\/instance\/paraeditx\.htm$/i, null, rootWin);
    const jdocFrame = findLatestFrame(/\/file_system\/docnet\/jdocs2\/jdoc\.htm$/i, null, rootWin);
    const hasJdoc = !!jdocFrame;
    const hasPreview = !!findLatestFrame(/\/file_system\/docnet\/dialog\/preview\.htm$/i, null, rootWin);
    const hasPrinter = !!findLatestFrame(/\/file_system\/docnet\/dialog\/printer\.htm$/i, null, rootWin);
    const detectedKind = detectCurrentDocKind(rootWin);
    return {
      frameCount: frames.length,
      paths,
      docFormLabels: labels,
      detectedKind,
      hasJdoc,
      hasPreview,
      hasPrinter,
      openDialogs: inspectOpenDialogs(frames),
      paraApis: listSafeEditorApis(paraFrame, 'para'),
      jdocApis: listSafeEditorApis(jdocFrame, 'jdoc'),
      lastFillTrace,
    };
  }

  // ---------- 綜合執行入口（依 docKind 嚴格區分簽與函，互不干擾） ----------
  async function runFillAll(job, opts = {}) {
    assertSafeNoPin(opts.rootWin);
    const done = [];
    const skipped = [];
    let clipboardFallbackText = '';
    let bodyTrace = [];

    if (!['簽', '函', '函稿'].includes(job?.docKind)) throw new Error('請指定簽或函。');
    const check = createDocumentGuard(opts, job.docKind === '簽' ? '簽' : '函');
    const runStep = async (name, fn) => {
      check();
      const r = await fn();
      check();
      if (r && r.skipped) skipped.push(`${name}（${r.reason || '略過'}）`);
      else if (r && r.ok) {
        done.push(r.summary || name);
        if (r.fallbackClipboard && r.text) clipboardFallbackText = r.text;
        if (Array.isArray(r.trace)) bodyTrace = r.trace;
      }
      return r;
    };

    const batchOpts = { ...opts, checkDocument: check, stopOnDialog: false, optionalField: true };
    const isSign = (job && job.docKind) === '簽';

    await runStep('檔號', () => fillFileNo(job, batchOpts));
    await runStep('決行層級', () => fillLevel(job, batchOpts));
    if (!isSign) {
      await runStep('文號', () => fillDocNo(job, batchOpts));
      await runStep('受文者', () => fillRecipients(job, batchOpts));
      await runStep('附件', () => fillAttachment(job, batchOpts));
    }
    await runStep('內文', () => fillBody(job, batchOpts));

    // 填完後高亮「公文資料上傳」按鈕提醒人工核對，絕不自動點擊
    const main = findLatestFrame(/\/file_system\/docnet\/module\/Main2\.aspx$/i, null, opts.rootWin);
    if (main) {
      const uploadBtn = [...main.doc.querySelectorAll('#mgr_menu input[type="button"]')].find((b) => /公文資料上傳/.test(b.value || ''));
      if (uploadBtn) {
        highlightFinalButton(main.doc, uploadBtn, '🔒 草稿已填入完成，請目視核對各欄位無誤後，親自按紅框「公文資料上傳」。');
      }
    }

    return {
      ok: true,
      pausedAtConfirm: true,
      autoUploaded: false,
      done,
      skipped,
      clipboardFallbackText,
      trace: bodyTrace,
    };
  }

  // ---------- 瀏覽器 postMessage 介面（鎖定同源 origin、支援逾時中止且不對網頁全域暴露引擎） ----------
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
        if (!String(type || '').startsWith('GW_DOCNET_REQ_')) return;

        const reply = (res) => {
          window.postMessage({ type: 'GW_DOCNET_RES', reqId, ...res }, targetOrigin);
        };

        if (type === 'GW_DOCNET_REQ_ABORT') {
          if (!reqId || reqId === activeReqId) {
            currentRunToken += 1;
          }
          return;
        }

        if (type === 'GW_DOCNET_REQ_INSPECT') {
          try {
            reply({ ok: true, data: inspectWorkspace(window) });
          } catch (err) {
            reply({ ok: false, error: String(err && err.message || err) });
          }
          return;
        }

        if (busy) {
          reply({ ok: false, error: '目前已有自動填入或列印作業進行中，請稍候再試。' });
          return;
        }

        busy = true;
        activeReqId = String(reqId || '');
        const runToken = ++currentRunToken;
        try {
          let result;
          if (type === 'GW_DOCNET_REQ_FILL_ALL') {
            result = await runFillAll(payload || {}, { rootWin: window, runToken });
          } else if (type === 'GW_DOCNET_REQ_FILL_FIELD') {
            const field = payload && payload.field;
            const job = (payload && payload.job) || {};
            const singleOpts = { rootWin: window, stopOnDialog: true, runToken };
            singleOpts.checkDocument = createDocumentGuard(singleOpts);
            singleOpts.checkDocument();
            if (field === 'fileNo') result = await fillFileNo(job, singleOpts);
            else if (field === 'level') result = await fillLevel(job, singleOpts);
            else if (field === 'docNo') result = await fillDocNo(job, singleOpts);
            else if (field === 'recipients') result = await fillRecipients(job, singleOpts);
            else if (field === 'attachment') result = await fillAttachment(job, singleOpts);
            else if (field === 'body') result = await fillBody(job, singleOpts);
            else if (field === 'newDoc') result = await openNewDocDialog(job.docKind, singleOpts);
            else throw new Error(`不支援的單項欄位動作：${field}`);
          } else if (type === 'GW_DOCNET_REQ_PRINT') {
            result = await preparePrint(payload && payload.targetKind, payload && payload.printPrefs, { rootWin: window, runToken });
          } else {
            throw new Error(`未知指令：${type}`);
          }
          reply({ ok: true, data: result });
        } catch (err) {
          reply({ ok: false, error: String(err && err.message || err) });
        } finally {
          busy = false;
          activeReqId = '';
        }
      });

      window.postMessage({ type: 'GW_DOCNET_MAIN_READY' }, targetOrigin);
    }
  }

  const exported = {
    walkFrames,
    detectPinOrPasswordGuard,
    detectPreviewPageCount,
    resolveTargetDuplex,
    locatePreviewSelects,
    matchDocOption,
    matchFormatOption,
    fillFileNo,
    fillLevel,
    fillDocNo,
    fillRecipients,
    fillAttachment,
    buildDocnetParaXml,
    fillBody,
    openNewDocDialog,
    preparePrint,
    runFillAll,
    inspectOpenDialogs,
    inspectWorkspace,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
