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
  function isEdmsEditorPath(pathname) {
    return /^\/speed30\/superdesk\/superdesk\/eic/i.test(String(pathname || ''));
  }
  const IS_TNPD_HOST = IS_BROWSER && String((window.location && window.location.hostname) || '').toLowerCase() === 'edoc.tnpd.gov.tw';
  if (IS_BROWSER && IS_TNPD_HOST && !isEdmsEditorPath(window.location && window.location.pathname)) return;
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
  let lastRunLog = [];
  let runLogT0 = 0;

  function resetRunLog(action, meta = {}) {
    runLogT0 = Date.now();
    lastRunLog = [{ ms: 0, step: `start:${action}`, ...meta }];
  }

  function logRunStep(step, meta = {}) {
    if (lastRunLog.length >= 90) return;
    lastRunLog.push({ ms: runLogT0 ? (Date.now() - runLogT0) : 0, step, ...meta });
  }

  function describeSafeNode(el) {
    if (!el) return null;
    const SAFE_TREE_RE = /^(簽|便簽|函|函\(稿\)|函稿|書函|公文資料\(可點選新增\)|公文資料|參考資料|新增一筆|確定|取消|創簽稿|簽\(上行簽\)|上行簽|機關內部用簽|內部用簽)$/;
    const rawTxt = String(el.textContent || el.value || '').replace(/\s+/g, '').trim();
    const safeLabel = SAFE_TREE_RE.test(rawTxt) ? rawTxt : (rawTxt ? `<txt:${rawTxt.length}字>` : '');
    const p = el.parentElement;
    return {
      tag: String(el.tagName || '').toLowerCase(),
      id: el.id ? String(el.id).slice(0, 40) : '',
      cls: String(el.className || '').trim().slice(0, 50),
      onclick: sanitizeOnclickAttr(el.getAttribute && el.getAttribute('onclick')),
      label: safeLabel,
      parent: p ? {
        tag: String(p.tagName || '').toLowerCase(),
        cls: String(p.className || '').trim().slice(0, 40),
        onclick: sanitizeOnclickAttr(p.getAttribute && p.getAttribute('onclick')),
      } : null,
    };
  }

  function snapshotDocStateSafe(rootWin) {
    const main = findLatestFrame(/\/file_system\/docnet\/module\/Main2\.aspx$/i, null, rootWin);
    const mainTxt = String((main && main.doc && main.doc.body && main.doc.body.textContent) || '');
    const mKind = mainTxt.match(/範本檔\s*[:：]\s*([^\s]{1,8})/);
    const mCnt = mainTxt.match(/共\s*[:：]\s*(\d+)\s*稿/);
    const docForm = findLatestFrame(/\/file_system\/docnet\/frame\/DocForm\.htm$/i, null, rootWin);
    const formLbls = docForm
      ? [...docForm.doc.querySelectorAll('span[name="label"]')].map((e) => String(e.textContent || '').replace(/\s+/g, '')).filter(Boolean)
      : [];
    const formHasLetter = formLbls.some((t) => /受文者|發文字號|正本/.test(t));
    const formHasSign = formLbls.some((t) => /敬陳|擬辦方式/.test(t));
    const docTree = findLatestFrame(/\/file_system\/docnet\/frame\/DocTree\.htm$/i, null, rootWin);
    const treeNodes = [];
    if (docTree && docTree.doc && docTree.doc.querySelectorAll) {
      const root = docTree.doc.getElementById('elmTree') || docTree.doc;
      const els = [...(root.querySelectorAll ? root.querySelectorAll('b, span, a') : [])];
      for (const el of els) {
        if (treeNodes.length >= 25) break;
        if (!isVisible(el)) continue;
        const txt = String(el.textContent || '').replace(/\s+/g, '').trim();
        if (!txt || txt.length > 24) continue;
        if (!/^(簽|便簽|函|函\(稿\)|函稿|書函|公文資料.*|參考資料)$/.test(txt)) continue;
        treeNodes.push(describeSafeNode(el));
      }
    }
    const openDialogs = walkFrames(rootWin)
      .map((f) => f.path)
      .filter((p) => /\/file_system\/docnet\/(dialog|instance)\//i.test(p) && !/paraeditx\.htm$/i.test(p));
    return {
      detectedKind: detectCurrentDocKind(rootWin),
      mainHeaderKind: mKind ? mKind[1] : '',
      mainDraftCount: mCnt ? Number(mCnt[1]) : null,
      formLabelCount: formLbls.length,
      formHasLetter,
      formHasSign,
      hasDocTree: !!docTree,
      treeNodes,
      openDialogs,
    };
  }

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
  const PIN_TITLE = /憑證|密碼|PIN\s*碼|\bPIN\b|讀卡機|HiPKI/i;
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
          if (isVisible(t) && PIN_TITLE.test(t.textContent || '')) {
            return '偵測到憑證或 PIN 碼對話框，已停止操作。';
          }
        }
        const title = String(f.doc.title || '');
        if (PIN_TITLE.test(title)) {
          return '偵測到憑證簽章視窗，已依安全護欄自動停止操作，請人工親自完成簽章。';
        }
      } catch (e) {
        return '無法檢查憑證或密碼視窗，已停止操作。';
      }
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
    const labeledDeleg = findInputByRowLabel(d, /^分層負責[：:]?$/);
    const labeledLevel = findInputByRowLabel(d, /^決行層級[：:]?$/);
    const hasTwoVisible = Boolean(inp1 && isVisible(inp1));
    const delegInput = labeledDeleg || (hasTwoVisible ? inp0 : null);
    const levelInput = labeledLevel || (hasTwoVisible ? inp1 : inp0);

    if (delegInput && levelInput && delegInput !== levelInput) {
      // 雙欄視窗（函或便簽）：分層負責＋決行層級；「函」選第一層且分層負責為空時主動清空避免殘留，簽／便簽無此欄時不清空既有值
      if (delegation || job?.docKind !== '簽') setFieldValue(delegInput, delegation);
      if (level) setFieldValue(levelInput, level);
    } else if (levelInput && level) {
      // 單欄視窗（簽）：優先點下拉清單 div
      clickSafe(levelInput);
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
      if (!picked) setFieldValue(levelInput, level);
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

  function splitCaseDocNumber(raw) {
    const digits = String(raw || '').replace(/\D+/g, '');
    if (/^\d{10}$/.test(digits)) {
      return { year: digits.slice(0, 3), number: digits.slice(3) };
    }
    if (/^\d{9}$/.test(digits)) {
      return { year: digits.slice(0, 2), number: digits.slice(2) };
    }
    if (/^1\d{2}\d{5,8}$/.test(digits)) {
      return { year: digits.slice(0, 3), number: digits.slice(3) };
    }
    return null;
  }

  async function fillDocNo(job, opts = {}) {
    const rawDocNo = (job && job.docNo && typeof job.docNo === 'object') ? job.docNo : {};
    let pageParts = null;
    try {
      const curDocNo = readDocNumber(opts.rootWin);
      if (curDocNo) pageParts = splitCaseDocNumber(curDocNo);
    } catch (e) { /* 忽略讀取失敗 */ }

    const docNo = { ...rawDocNo };
    const hasConfigured = ['agency', 'word', 'year', 'number', 'subNo'].some((k) => String(docNo[k] || '').trim());
    // 若範本有設發文字號欄位但未手填「文號」，自動帶入本案文號（例如 1150001234 → 年度 115、文號 0001234）
    if (pageParts && (hasConfigured || job?.autoFillPageDocNo)) {
      if (!String(docNo.number || '').trim()) {
        docNo.number = pageParts.number;
        if (!String(docNo.year || '').trim()) docNo.year = pageParts.year;
      }
      if (!String(docNo.year || '').trim()) docNo.year = pageParts.year;
    }

    const hasAny = ['agency', 'word', 'year', 'number', 'subNo'].some((k) => String(docNo[k] || '').trim());
    if (job?.autoFillPageDocNo && !docNo.number) throw new Error('讀不到本案文號，請確認公文載入完成後重試。');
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

  // ---------- 1C-2. 發文日期（date.htm + 內層 calendarbean.htm：預設當天民國日期） ----------
  function parseDocDateParts(raw, now = new Date()) {
    const str = String(raw || '').trim();
    if (!str) {
      return {
        rocYear: now.getFullYear() - 1911,
        month: now.getMonth() + 1,
        day: now.getDate(),
      };
    }
    const m = str.match(/^(\d{2,4})[\/\-年.](\d{1,2})[\/\-月.](\d{1,2})日?$/);
    if (m) {
      const y = parseInt(m[1], 10);
      const mo = parseInt(m[2], 10);
      const da = parseInt(m[3], 10);
      if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
        return { rocYear: y > 1911 ? y - 1911 : y, month: mo, day: da };
      }
    }
    const compact = str.replace(/\D+/g, '');
    if (/^\d{7}$/.test(compact)) {
      const y = parseInt(compact.slice(0, 3), 10);
      const mo = parseInt(compact.slice(3, 5), 10);
      const da = parseInt(compact.slice(5, 7), 10);
      if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
        return { rocYear: y, month: mo, day: da };
      }
    }
    return null;
  }

  function selectNumericOption(sel, targetNum) {
    if (!sel || !sel.options) return null;
    const n = Number(targetNum);
    const raw = String(n);
    const pad2 = String(n).padStart(2, '0');
    return selectOptionByMatcher(sel, (txt, val) => {
      const tNum = String(txt || '').replace(/[^\d]/g, '');
      const vNum = String(val || '').replace(/[^\d]/g, '');
      return val === raw || val === pad2 || vNum === raw || vNum === pad2 || tNum === raw || tNum === pad2;
    });
  }

  async function fillDocDate(job, opts = {}) {
    if (job && job.docDate === false) return { skipped: true, reason: '未啟用發文日期' };
    const rawDate = String((job && job.docDate) || '').trim();
    if (/^(略過|不填|-)$/.test(rawDate)) return { skipped: true, reason: '已設定略過發文日期' };
    const parts = parseDocDateParts(rawDate, opts.now || new Date());
    if (!parts) throw new Error(`發文日期格式不符（請輸入如 115/12/28，或留空預設今天）：${rawDate}`);

    const outer = await openDocFormDialog(
      /^發文日期[：:]?$/,
      /\/file_system\/docnet\/instance\/date\.htm$/i,
      null,
      opts
    );
    if (!outer) return { skipped: true, reason: '本份公文無發文日期欄' };

    assertFillSafe(opts);
    const cal = await waitFor(
      () => findLatestFrame(
        /\/file_system\/docnet\/instance\/calendarbean\.htm$/i,
        (f) => f.doc && (f.doc.getElementById('selYear') || f.doc.getElementById('selMonth') || f.doc.getElementById('selDay')),
        outer.win
      ) || findLatestFrame(
        /\/file_system\/docnet\/instance\/calendarbean\.htm$/i,
        (f) => f.doc && (f.doc.getElementById('selYear') || f.doc.getElementById('selMonth') || f.doc.getElementById('selDay')),
        opts.rootWin
      ),
      4000,
      120,
      opts
    );
    assertFillSafe(opts);
    if (cal && cal.doc) {
      const selY = cal.doc.getElementById('selYear');
      const selM = cal.doc.getElementById('selMonth');
      const selD = cal.doc.getElementById('selDay');
      if (selY) selectNumericOption(selY, parts.rocYear);
      if (selM) selectNumericOption(selM, parts.month);
      if (selD) selectNumericOption(selD, parts.day);
      await sleep(100);
    }

    const okBtn = outer.doc.getElementById('elmOK')
      || outer.doc.querySelector('input[onclick*="OnOK"]')
      || [...outer.doc.querySelectorAll('input[type="button"], button')].find((b) => String(b.value || b.textContent || '').trim() === '確定');
    const summaryDate = `${parts.rocYear}/${String(parts.month).padStart(2, '0')}/${String(parts.day).padStart(2, '0')}`;
    if (opts.stopOnDialog) {
      highlightFinalButton(outer.doc, okBtn, `🔒 已選好發文日期（${summaryDate}），請核對後親自按紅框「確定」。`);
      return { ok: true, pausedAtConfirm: true, summary: `發文日期 ${summaryDate}` };
    }
    if (okBtn) {
      assertFillSafe(opts);
      clickSafe(okBtn);
      const closed = await waitFor(
        () => !findLatestFrame(/\/file_system\/docnet\/instance\/date\.htm$/i, (f) => f.doc === outer.doc, opts.rootWin),
        4000,
        120,
        opts
      );
      if (!closed) throw new Error('發文日期視窗未能自動關閉，請查看系統提示。');
    }
    return { ok: true, summary: `發文日期 ${summaryDate}` };
  }

  // ---------- 1D. 受文者：正本、副本（acceptersx.htm） ----------
  function findAccepterKindSelect(doc) {
    const selects = [...doc.querySelectorAll('select')];
    return selects.find((s) => {
      const opts = [...s.options].map((o) => String(o.textContent || '').trim());
      return opts.includes('正本') && opts.includes('副本');
    }) || null;
  }

  function isAccepterTabActive(el) {
    if (!el) return false;
    try {
      const cls = `${el.className || ''} ${(el.parentElement && el.parentElement.className) || ''}`;
      if (el.getAttribute?.('aria-selected') === 'true') return true;
      if (/\b(active|selected|current|tabon|selectover)\b/i.test(cls)) return true;
      const win = el.ownerDocument && el.ownerDocument.defaultView;
      const colorStr = String(
        (el.style && el.style.color)
        || (win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle(el).color : '')
        || ''
      ).trim();
      const rgb = colorStr.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
      if (rgb) {
        const r = Number(rgb[1]);
        const g = Number(rgb[2]);
        const b = Number(rgb[3]);
        // DocNet 使用橘色／暖色高亮目前啟用的【正本】或【副本】頁籤
        if (r >= 160 && r - b >= 60 && g < 220) return true;
      }
      if (/orange|#[ef][0-9a-f]{5}|#[ef][0-9a-f]{2}\b/i.test(colorStr)) return true;
    } catch (e) { /* ignore */ }
    return false;
  }

  function findAccepterKindTab(doc, kindLabel) {
    if (!doc || !doc.querySelectorAll) return null;
    const targetRe = new RegExp(`^【?${kindLabel}】?$`);
    const els = [...doc.querySelectorAll('a, span, td, div, label')];
    const matches = [];
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      const txt = String(el.textContent || '').replace(/\s+/g, '');
      if (!targetRe.test(txt) || !isVisible(el)) continue;
      const tag = String(el.tagName || '').toUpperCase();
      const hasOnclick = !!(el.getAttribute && el.getAttribute('onclick'));
      let hasPointer = false;
      try {
        const win = doc.defaultView;
        if (win && typeof win.getComputedStyle === 'function') {
          hasPointer = win.getComputedStyle(el).cursor === 'pointer';
        }
      } catch (e) { /* ignore */ }
      const isClickable = hasOnclick || tag === 'A' || tag === 'BUTTON' || !!el.id || hasPointer;
      if (!isClickable) continue;
      // 優先選擇具 onclick／<a>／內層控制項，避免誤點外層靜態 <td id>／<div id> 容器
      let score = 0;
      if (hasOnclick) score += 100;
      if (tag === 'A' || tag === 'BUTTON') score += 50;
      else if (tag === 'SPAN' || tag === 'LABEL') score += 20;
      if (hasPointer) score += 15;
      if (el.id) score += 5;
      matches.push({ el, score, order: i });
    }
    if (!matches.length) return null;
    // 若外層元素包含同樣符合的內層候選元素，排除外層容器
    const leafMatches = matches.filter((m) => !matches.some((other) => other.el !== m.el && typeof m.el.contains === 'function' && m.el.contains(other.el)));
    const pool = leafMatches.length ? leafMatches : matches;
    pool.sort((a, b) => (b.score - a.score) || (b.order - a.order));
    return pool[0].el;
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

  async function fillAccepterDialogGroups(dlg, groups, opts = {}) {
    assertFillSafe(opts);
    const d = dlg.doc;
    // 等待受文者視窗內部元件與初始 XML 載入完成，避免過早點擊新增觸發 cloneNode 錯誤
    await waitFor(() => d.getElementById('elmInput') && (d.getElementById('elmAddnew') || d.querySelector('input[onclick*="DoMultipleAddnew"]')), 4000, 120, opts);
    assertFillSafe(opts);
    await sleep(320);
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

    for (const grp of groups) {
      const { kindLabel, list, openedByOwnLabel } = grp;
      if (!list || !list.length) continue;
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
        const otherLabel = kindLabel === '正本' ? '副本' : '正本';
        const otherTab = findAccepterKindTab(d, otherLabel);
        if (openedByOwnLabel) {
          // 由 DocForm.htm 的「正本：」或「副本：」直接開啟：若目標頁籤已亮起則不重複點，若仍停在另一頁籤則切換過去
          const targetActive = isAccepterTabActive(tabEl);
          const otherActive = isAccepterTabActive(otherTab);
          if (tabEl && (!targetActive && (otherActive || kindLabel === '副本'))) {
            clickSafe(tabEl);
            await sleep(220);
          }
          switched = true;
        } else if (tabEl) {
          clickSafe(tabEl);
          switched = true;
          await sleep(220);
        }
      }

      // 點擊不代表已切換。重新讀取頁籤，避免慢載入時把副本加到正本。
      const isTarget = () => {
        const sel = findAccepterKindSelect(d);
        if (sel) return String(sel.options[sel.selectedIndex]?.textContent || '').trim() === kindLabel;
        const other = kindLabel === '正本' ? '副本' : '正本';
        return isAccepterTabActive(findAccepterKindTab(d, kindLabel))
          && !isAccepterTabActive(findAccepterKindTab(d, other));
      };
      const requireTarget = () => {
        assertFillSafe(opts);
        if (!isTarget()) throw new Error(`無法確認「${kindLabel}」已切換，已停止新增受文者。`);
      };
      if (switched) await waitFor(isTarget, 1500, 100, opts);
      requireTarget();
      const curInp = d.getElementById('elmInput') || inp;
      const curAddBtn = d.getElementById('elmAddnew') || d.querySelector('input[onclick*="DoMultipleAddnew"]') || addBtn;
      if (!curInp || !curAddBtn) {
        throw new Error(`受文者視窗內找不到輸入框或新增按鈕（${kindLabel}）`);
      }

      if (list.length > 1 && !multiModeOn) {
        for (const item of list) {
          requireTarget();
          setFieldValue(curInp, item);
          await sleep(100);
          requireTarget();
          clickSafe(curAddBtn);
          await sleep(280);
        }
      } else {
        setFieldValue(curInp, list.join('、'));
        await sleep(100);
        requireTarget();
        clickSafe(curAddBtn);
        await sleep(340);
      }
    }

    const okBtn = d.querySelector('input[onclick*="OnOK"]')
      || [...d.querySelectorAll('input[type="button"], button')].find((b) => String(b.value || b.textContent || '').trim() === '確定');
    if (opts.pauseAtConfirm) {
      highlightFinalButton(d, okBtn, '🔒 已新增受文者，請核對正／副本對應機關後親自按紅框「確定」。');
      return { ok: true, pausedAtConfirm: true };
    }
    if (okBtn) {
      assertFillSafe(opts);
      clickSafe(okBtn);
      const closed = await waitFor(() => !findLatestFrame(/\/file_system\/docnet\/instance\/acceptersx\.htm$/i, (f) => f.doc === d, opts.rootWin), 4500, 120, opts);
      if (!closed) throw new Error('受文者視窗未能自動關閉，請核對對應機關或系統提示。');
    }
    return { ok: true };
  }

  async function fillRecipients(job, opts = {}) {
    const toList = splitRecipientList(job.recipientsTo);
    const ccList = splitRecipientList(job.recipientsCc);
    if (!toList.length && !ccList.length) return { skipped: true, reason: '範本未填受文者' };

    const accRe = /\/file_system\/docnet\/instance\/acceptersx\.htm$/i;
    const existingDlg = findLatestFrame(accRe, null, opts.rootWin);
    const docForm = !existingDlg
      ? findLatestFrame(/\/file_system\/docnet\/frame\/DocForm\.htm$/i, null, opts.rootWin)
      : null;
    const hasSeparateTo = !!(docForm && findDocFormLabel(docForm.doc, /^正本[：:]?$/));
    const hasSeparateCc = !!(docForm && findDocFormLabel(docForm.doc, /^副本[：:]?$/));

    // 若 DocForm.htm 有獨立「正本：」與「副本：」標籤，分別點對應標籤開啟受文者視窗，避免頁籤未切換導致副本誤寫入正本
    if (!existingDlg && hasSeparateTo && hasSeparateCc) {
      if (toList.length) {
        const toDlg = await openDocFormDialog(/^正本[：:]?$/, accRe, null, opts);
        if (!toDlg) return { skipped: true, reason: '本份公文無正本受文者欄' };
        const resTo = await fillAccepterDialogGroups(
          toDlg,
          [{ kindLabel: '正本', list: toList, openedByOwnLabel: true }],
          { ...opts, pauseAtConfirm: Boolean(opts.stopOnDialog && !ccList.length) }
        );
        if (resTo.pausedAtConfirm) {
          return { ok: true, pausedAtConfirm: true, summary: `正本 ${toList.length} 筆、副本 0 筆` };
        }
        await sleep(180);
      }
      if (ccList.length) {
        const ccDlg = await openDocFormDialog(/^副本[：:]?$/, accRe, null, opts);
        if (!ccDlg) throw new Error('找不到「副本」受文者欄，已中止以避免誤寫入正本。');
        const resCc = await fillAccepterDialogGroups(
          ccDlg,
          [{ kindLabel: '副本', list: ccList, openedByOwnLabel: true }],
          { ...opts, pauseAtConfirm: Boolean(opts.stopOnDialog) }
        );
        if (resCc.pausedAtConfirm) {
          return { ok: true, pausedAtConfirm: true, summary: `正本 ${toList.length} 筆、副本 ${ccList.length} 筆` };
        }
      }
      return { ok: true, summary: `正本 ${toList.length} 筆、副本 ${ccList.length} 筆` };
    }

    const dlg = await openDocFormDialog(/受文者|正本|副本/, accRe, null, opts);
    if (!dlg) return { skipped: true, reason: '本份公文無受文者欄' };
    const res = await fillAccepterDialogGroups(
      dlg,
      [
        { kindLabel: '正本', list: toList, openedByOwnLabel: false },
        { kindLabel: '副本', list: ccList, openedByOwnLabel: false },
      ],
      { ...opts, pauseAtConfirm: Boolean(opts.stopOnDialog) }
    );
    return {
      ok: true,
      ...(res.pausedAtConfirm ? { pausedAtConfirm: true } : {}),
      summary: `正本 ${toList.length} 筆、副本 ${ccList.length} 筆`,
    };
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

    // 等待彈窗內文字編輯元件載入（支援傳統 #elmTextarea / textarea、contenteditable，或新版內嵌 jdocs2/jdoc.htm）
    const findAttachEditor = () => {
      const ta = d.getElementById('elmTextarea') || d.querySelector('textarea');
      if (ta) return { kind: 'textarea', el: ta };
      const jdoc = findLatestFrame(/\/file_system\/docnet\/jdocs2\/jdoc\.htm$/i, null, dlg.win);
      if (jdoc) return { kind: 'jdoc', frame: jdoc };
      if (dlg.win && dlg.win.TreeEditor && typeof dlg.win.TreeEditor.insertString === 'function') {
        return { kind: 'treeEditor', treeEditor: dlg.win.TreeEditor };
      }
      const ce = d.querySelector('[contenteditable="true"]');
      if (ce) return { kind: 'contenteditable', el: ce };
      const txtInp = d.querySelector('input[type="text"]');
      if (txtInp) return { kind: 'input', el: txtInp };
      return null;
    };

    const editor = await waitFor(findAttachEditor, 3500, 120, opts);
    if (!editor) {
      throw new Error('附件說明視窗內找不到輸入欄位（請保持視窗開啟並點「🔍 檢查畫面」回報結構）');
    }
    assertFillSafe(opts);

    if (editor.kind === 'textarea' || editor.kind === 'input') {
      setFieldValue(editor.el, desc);
    } else if (editor.kind === 'contenteditable') {
      editor.el.focus && editor.el.focus();
      try {
        d.execCommand && d.execCommand('selectAll', false, null);
        if (!d.execCommand || !d.execCommand('insertText', false, desc)) {
          editor.el.textContent = desc;
        }
      } catch (e) {
        editor.el.textContent = desc;
      }
      const Ev = (dlg.win && dlg.win.Event) || Event;
      editor.el.dispatchEvent(new Ev('input', { bubbles: true }));
      editor.el.dispatchEvent(new Ev('change', { bubbles: true }));
    } else {
      // jdocs2（textarea.htm 內嵌 jdoc.htm 或 TreeEditor）：清空後優先以 insertString 寫入，再備援 paste
      const jFrame = editor.frame || null;
      const jd = (jFrame && jFrame.doc) || d;
      const jw = (jFrame && jFrame.win) || dlg.win;
      const te = editor.treeEditor || (dlg.win && dlg.win.TreeEditor) || jw || null;
      const area = jd.getElementById('doc_edit_area') || jd.body;
      const ime = jd.getElementById('input_elem');
      const targetPage = jd.querySelector('#doc_edit_area .kix-page > div:nth-of-type(2) > div') || area;
      const compactDesc = desc.replace(/\s+/g, '');
      const hasDesc = () => String((area && area.textContent) || '').replace(/\s+/g, '').includes(compactDesc);

      await clearJdocEditor(jd, jw, te, ime, targetPage, opts);
      let wrote = false;
      if (te && typeof te.insertString === 'function') {
        focusJdocEditor(te, ime, targetPage);
        await sleep(50);
        const lines = desc.replace(/\r\n/g, '\n').split('\n');
        const focusTarget = ime || targetPage || jd.body;
        for (let i = 0; i < lines.length; i++) {
          assertFillSafe(opts);
          if (lines[i]) te.insertString(lines[i]);
          if (i < lines.length - 1) {
            dispatchSingleKey(focusTarget, jw, jd, 'Enter', 'Enter', 13, false);
            await sleep(25);
          }
        }
        await sleep(180);
        wrote = hasDesc();
      }
      if (!wrote) {
        focusJdocEditor(te, ime, targetPage);
        await sleep(40);
        const evWin = (jw && jw.ClipboardEvent) ? jw : (jd && jd.defaultView) || jw;
        const ClipEv = (evWin && evWin.ClipboardEvent) || (typeof ClipboardEvent === 'function' ? ClipboardEvent : null);
        const DataTr = (evWin && evWin.DataTransfer) || (typeof DataTransfer === 'function' ? DataTransfer : null);
        if (ClipEv && DataTr) {
          const dt = new DataTr();
          dt.setData('text/plain', desc);
          (ime || targetPage || jd).dispatchEvent(new ClipEv('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
          await sleep(200);
          wrote = hasDesc();
        }
      }
      if (!wrote) {
        throw new Error('附件說明 jdocs2 編輯器無法自動寫入（請保持視窗開啟並點「🔍 檢查畫面」回報結構）');
      }
    }

    const okBtn = d.getElementById('elmOK')
      || d.querySelector('input[onclick*="OnOK"]')
      || [...d.querySelectorAll('input[type="button"], button')].find((b) => String(b.value || b.textContent || '').trim() === '確定');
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

  function stripLeadingOrd(s) {
    return String(s || '').replace(/^([一二三四五六七八九十]+、|（[一二三四五六七八九十]+）|\([一二三四五六七八九十]+\)|\d+、)\s*/, '');
  }

  function extractLineProbes(body) {
    const lines = String(body || '')
      .split(/\r?\n/)
      .map((s) => s.replace(/\s+/g, ''))
      .filter((s) => s.length >= 2);
    if (!lines.length) {
      const compact = String(body || '').replace(/\s+/g, '');
      const p = compact.slice(0, Math.min(10, compact.length));
      return { first: p, firstAlt: p, last: p, lastAlt: p };
    }
    const firstLine = lines[0];
    const lastLine = lines[lines.length - 1];
    const firstNoOrd = stripLeadingOrd(firstLine) || firstLine;
    const lastNoOrd = stripLeadingOrd(lastLine) || lastLine;
    return {
      first: firstLine.slice(0, Math.min(10, firstLine.length)),
      firstAlt: firstNoOrd.slice(0, Math.min(10, firstNoOrd.length)),
      last: lastLine.slice(0, Math.min(10, lastLine.length)),
      lastAlt: lastNoOrd.slice(0, Math.min(10, lastNoOrd.length)),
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
    const jdocFrame = (paraFrame && findLatestFrame(/\/file_system\/docnet\/jdocs2\/jdoc\.htm$/i, null, paraFrame.win))
      || findLatestFrame(/\/file_system\/docnet\/jdocs2\/jdoc\.htm$/i, null, opts.rootWin);
    if (!jdocFrame) {
      pushTrace('no_jdoc_frame', { hasParaFrame: !!paraFrame });
      lastFillTrace = trace;
      return { ok: true, fallbackClipboard: true, text: body, trace, summary: '尚未載入 jdoc.htm 內文編輯器，已備妥剪貼簿' };
    }

    const d = jdocFrame.doc;
    const w = jdocFrame.win;
    const paraWin = paraFrame && paraFrame.win;
    const treeEditor = (paraWin && paraWin.TreeEditor) || w || null;
    const xmlHost = (w && typeof w.xml2doc === 'function')
      ? w
      : ((treeEditor && typeof treeEditor.xml2doc === 'function') ? treeEditor : null);
    const doc2xmlHost = (w && typeof w.doc2xml === 'function')
      ? w
      : ((treeEditor && typeof treeEditor.doc2xml === 'function') ? treeEditor : null);
    const insertHost = (treeEditor && typeof treeEditor.insertString === 'function')
      ? treeEditor
      : ((w && typeof w.insertString === 'function') ? w : null);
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
      hasXml2doc: !!xmlHost,
      hasDoc2xml: !!doc2xmlHost,
      hasInsertString: !!insertHost,
      before: snapshotJdocSafe(d, area, treeEditor),
    });

    const verifyWritten = (baselineLen) => {
      const domText = String((area && area.textContent) || '').replace(/\s+/g, '');
      let xmlText = '';
      try {
        if (doc2xmlHost && typeof doc2xmlHost.doc2xml === 'function') {
          xmlText = String(doc2xmlHost.doc2xml() || '').replace(/<[^>]+>/g, '').replace(/\s+/g, '');
        }
      } catch (e) { /* ignore */ }
      const combined = domText.length >= xmlText.length ? domText : xmlText;
      const matchProbe = (rawP, altP) => {
        if (!rawP) return true;
        return domText.includes(rawP)
          || (altP && domText.includes(altP))
          || (xmlText && (xmlText.includes(rawP) || (altP && xmlText.includes(altP))));
      };
      const hasFirst = matchProbe(probes.first, probes.firstAlt);
      const hasLast = matchProbe(probes.last, probes.lastAlt);
      return { text: combined, hasFirst, hasLast, grew: combined.length > baselineLen };
    };

    const waitVerifyXml = async (maxMs = 700) => {
      const end = Date.now() + maxMs;
      let res = verifyWritten(0);
      while (!(res.hasFirst && res.hasLast) && Date.now() < end) {
        await sleep(140);
        res = verifyWritten(0);
      }
      return res;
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
        if (doc2xmlHost && typeof doc2xmlHost.doc2xml === 'function') {
          existingXml = String(doc2xmlHost.doc2xml() || '');
        }
      } catch (e) {
        pushTrace('doc2xml_err', { errType: String((e && e.name) || 'Error') });
      }
      const targetXml = buildDocnetParaXml(body, existingXml);
      pushTrace('xml_built', { existingXmlLen: existingXml.length, targetXmlLen: targetXml.length });

      if (paraWin && typeof paraWin.ParaEditorLoad === 'function') {
        try {
          assertFillSafe(opts);
          paraWin.ParaEditorLoad(paraWin.g_sPara, targetXml);
          await sleep(180);
          const xmlCheck = await waitVerifyXml(600);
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

      if (xmlHost && typeof xmlHost.xml2doc === 'function') {
        try {
          assertFillSafe(opts);
          xmlHost.xml2doc(targetXml);
          if (paraWin && typeof paraWin.DoSavePara === 'function') {
            try { paraWin.DoSavePara(); } catch (e) { /* ignore */ }
          }
          await sleep(180);
          const xmlCheck = await waitVerifyXml(600);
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
      if (insertHost && typeof insertHost.insertString === 'function') {
        if (typeof insertHost.focus === 'function') insertHost.focus();
        if (typeof insertHost.Focus === 'function') insertHost.Focus();
        if (ime && typeof ime.focus === 'function') ime.focus();
        await sleep(40);

        assertFillSafe(opts);
        insertHost.insertString(body);
        await sleep(200);

        let check = verifyWritten(afterClearLen);
        const pCnt = readParaCount(insertHost);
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
          if (typeof insertHost.focus === 'function') insertHost.focus();
          if (typeof insertHost.Focus === 'function') insertHost.Focus();
          if (ime && typeof ime.focus === 'function') ime.focus();
          await sleep(40);
          const focusTarget = ime || targetPage || d.body;
          for (let i = 0; i < bodyLines.length; i++) {
            assertFillSafe(opts);
            if (bodyLines[i]) insertHost.insertString(bodyLines[i]);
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

  // ---------- 1G. 輔助開新文稿（創簽稿：優先走 DocTree 公文資料 → prjdoclist_edit → #elmAddnew → files_dlg_newfile，嚴禁在已有文稿時誤點 NewHdnProject 清空原稿） ----------
  function findPrjDocListTrigger(docTreeDoc) {
    if (!docTreeDoc) return null;
    const allSpans = [...(docTreeDoc.querySelectorAll ? docTreeDoc.querySelectorAll('#elmTree span, span') : [])];
    const byText = allSpans.find((s) => isVisible(s) && /公文資料|可點選新增|文稿清單|編輯清單/.test(String(s.textContent || '')));
    if (byText) return byText;
    const direct = docTreeDoc.querySelector
      && (docTreeDoc.querySelector('#elmTree > div > div:nth-of-type(5) > span:nth-of-type(2)')
        || docTreeDoc.querySelector('#elmTree > div > div:nth-of-type(5) > span.cssMenuOver:nth-of-type(2)'));
    if (direct && isVisible(direct)) return direct;
    return allSpans.find((s) => isVisible(s) && /新增|創簽|維護/.test(String(s.textContent || ''))) || null;
  }

  function matchDocRowText(kind, text) {
    const t = String(text || '').replace(/\s+/g, '').trim();
    if (!t) return false;
    if (kind === '便簽') return /便簽/.test(t) && !/函/.test(t);
    if (kind === '簽') return /(^簽$|內部用簽|簽呈|簽辦|簽\()/.test(t) && !/便簽|函/.test(t);
    return /(^函$|函\(稿\)|函稿|^稿$|書函)/.test(t) && !/簽/.test(t);
  }

  function findDocTreeDocNode(docTreeDoc, kind, preferLast = false) {
    if (!docTreeDoc) return null;
    const treeRoot = docTreeDoc.getElementById('elmTree') || docTreeDoc;
    const qScope = (treeRoot && typeof treeRoot.querySelectorAll === 'function') ? treeRoot : docTreeDoc;
    if (!qScope || typeof qScope.querySelectorAll !== 'function') return null;
    // 優先抓最內層 <b>、<span>、<a>（對齊實機側錄 span.cssMenuOver > b），絕不先點到外層靜態 <div>
    const candidates = [...qScope.querySelectorAll('b, span, a')].filter((el) => {
      if (!isVisible(el)) return false;
      const txt = String(el.textContent || '').replace(/\s+/g, '').trim();
      if (!txt || txt.length > 24) return false;
      if (/顯示擬稿|依文別排|創簽稿|新增|公文資料|參考資料/.test(txt)) return false;
      return matchDocRowText(kind, txt);
    });
    if (!candidates.length) return null;
    const leaves = candidates.filter((el) => !candidates.some((other) => other !== el && typeof el.contains === 'function' && el.contains(other)));
    const pool = leaves.length ? leaves : candidates;
    return preferLast ? pool[pool.length - 1] : pool[0];
  }

  async function clickDocTreeToSwitch(kind, opts = {}, preferLast = false) {
    const docTree = findLatestFrame(/\/file_system\/docnet\/frame\/DocTree\.htm$/i, null, opts.rootWin);
    if (!docTree || !docTree.doc) {
      logRunStep('docTree_missing', { kind, preferLast });
      return false;
    }
    const targetNode = findDocTreeDocNode(docTree.doc, kind, preferLast);
    if (!targetNode) {
      logRunStep('docTree_node_not_found', { kind, preferLast, state: snapshotDocStateSafe(opts.rootWin) });
      return false;
    }
    const check = opts.checkDocument || (() => {});
    check();
    logRunStep('docTree_click_node', { kind, preferLast, node: describeSafeNode(targetNode) });
    clickSafe(targetNode);
    const ok1 = await waitFor(() => isCurrentDocMatching(opts.rootWin, kind), 1800, 120, opts);
    if (ok1) {
      logRunStep('docTree_switch_ok', { kind, via: 'node' });
      return true;
    }
    // 若點在內層 <b> 未冒泡觸發外層 <span> 的 onclick，補點一層父 <span>
    const parentSpan = targetNode.parentElement && String(targetNode.parentElement.tagName || '').toUpperCase() === 'SPAN'
      ? targetNode.parentElement
      : null;
    if (parentSpan && isVisible(parentSpan)) {
      check();
      logRunStep('docTree_click_parent_span', { kind, node: describeSafeNode(parentSpan) });
      clickSafe(parentSpan);
      const ok2 = await waitFor(() => isCurrentDocMatching(opts.rootWin, kind), 2500, 120, opts);
      if (ok2) {
        logRunStep('docTree_switch_ok', { kind, via: 'parent_span' });
        return true;
      }
    }
    const finalOk = isCurrentDocMatching(opts.rootWin, kind);
    logRunStep('docTree_switch_result', { kind, ok: finalOk, state: snapshotDocStateSafe(opts.rootWin) });
    return finalOk;
  }

  function getPrjListDataRows(doc) {
    if (!doc || !doc.querySelectorAll) return [];
    const rows = [...doc.querySelectorAll('#elmTable tr.cssTD, #elmTable tr')];
    return rows.filter((tr) => {
      const tds = typeof tr.querySelectorAll === 'function' ? [...tr.querySelectorAll('td')] : [];
      if (tds.length < 2) return false;
      const c0 = String((tds[0] && tds[0].textContent) || '').replace(/\s+/g, '').trim();
      const c1 = String((tds[1] && tds[1].textContent) || '').replace(/\s+/g, '').trim();
      if (!c1 || /^序號$/.test(c0) || /^名稱$/.test(c1)) return false;
      return true;
    });
  }

  function isDocComplete(doc) {
    return !!(doc && (!doc.readyState || doc.readyState === 'complete'));
  }

  async function switchToDocKind(targetKind, opts = {}) {
    const kind = targetKind === '便簽' ? '便簽' : (targetKind === '簽' ? '簽' : '函');
    const check = opts.checkDocument || createDocumentGuard(opts);
    check();

    const main = findLatestFrame(/\/file_system\/docnet\/module\/Main2\.aspx$/i, null, opts.rootWin);
    if (isCurrentDocMatching(opts.rootWin, kind)) {
      if (main) await ensureEditModeForPrint(main.doc, opts);
      if (isCurrentDocMatching(opts.rootWin, kind)) {
        return { ok: true, switched: false, docKind: kind, summary: `已在「${kind}」編輯畫面` };
      }
    }

    if (main) {
      check();
      await ensureEditModeForPrint(main.doc, opts);
      check();
      if (isCurrentDocMatching(opts.rootWin, kind)) {
        return { ok: true, switched: true, docKind: kind, summary: `已切換回「${kind}」編輯模式` };
      }
    }

    // 1. 優先透過右側 DocTree.htm 樹狀節點直接點擊對應「簽」或「函（稿）」最內層節點
    const docTree = findLatestFrame(/\/file_system\/docnet\/frame\/DocTree\.htm$/i, null, opts.rootWin);
    if (docTree && docTree.doc) {
      const switched = await clickDocTreeToSwitch(kind, { ...opts, checkDocument: check }, false);
      check();
      if (switched) {
        return { ok: true, switched: true, docKind: kind, summary: `已透過公文樹切換至「${kind}」` };
      }
    }

    // 2. 次要路徑：開啟 prjdoclist_edit.htm（專案文稿清單）比對 #elmTable 並點選切換
    const prjPath = /\/file_system\/docnet\/dialog\/prjdoclist_edit\.htm$/i;
    let prjDlg = findLatestFrame(prjPath, null, opts.rootWin);
    let openedPrjByUs = false;
    if (!prjDlg && docTree && docTree.doc) {
      const trigger = findPrjDocListTrigger(docTree.doc);
      if (trigger) {
        check();
        clickSafe(trigger);
        prjDlg = await waitFor(
          () => findLatestFrame(prjPath, (f) => isDocComplete(f.doc) && getPrjListDataRows(f.doc).length > 0, opts.rootWin),
          4500,
          120,
          opts
        ) || findLatestFrame(prjPath, null, opts.rootWin);
        if (prjDlg) openedPrjByUs = true;
      }
    }

    if (prjDlg && prjDlg.doc) {
      check();
      const rows = getPrjListDataRows(prjDlg.doc);
      let matchedCell = null;
      for (const tr of rows) {
        const tds = [...(tr.querySelectorAll ? tr.querySelectorAll('td') : [])];
        if (tds.length < 2) continue;
        const typeTxt = String((tds[1] && tds[1].textContent) || '').trim();
        const memoTxt = String((tds[2] && tds[2].textContent) || '').trim();
        if (matchDocRowText(kind, typeTxt) || matchDocRowText(kind, memoTxt)) {
          matchedCell = tds[1] || tr;
          break;
        }
      }
      if (matchedCell) {
        clickSafe(matchedCell);
        await sleep(160);
        check();
        const okBtn = prjDlg.doc.getElementById('elmOK') || prjDlg.doc.querySelector('input[onclick*="OnOK"]');
        if (okBtn) {
          clickSafe(okBtn);
          const switched = await waitFor(
            () => !findLatestFrame(prjPath, (f) => f.doc === prjDlg.doc, opts.rootWin) && isCurrentDocMatching(opts.rootWin, kind),
            4000,
            120,
            opts
          );
          check();
          if (switched) {
            return { ok: true, switched: true, docKind: kind, summary: `已透過文稿清單切換至「${kind}」` };
          }
        }
      } else {
        // 本案尚未建立該文稿：若為我們代開，保留或供上層進入創簽稿
        if (openedPrjByUs && !opts.keepPrjListOpen) {
          const cancelBtn = prjDlg.doc.getElementById('elmCancel') || prjDlg.doc.querySelector('input[onclick*="OnClose"]');
          if (cancelBtn) clickSafe(cancelBtn);
        }
        return { ok: false, missingDocKind: kind, hasPrjDocList: !!(opts.keepPrjListOpen && prjDlg) };
      }
    }

    return { ok: false, missingDocKind: kind };
  }

  function findTemplateRowInNewFile(doc, keyword, fallbackKind) {
    if (!doc || !doc.querySelectorAll) return null;
    // 實機 files_dlg_newfile.htm 主表格為 #elmTable（注意其 class="cssBorder hide unselect" 的 hide 僅為列印隱藏，畫面上仍可見），並相容 #FDelmTable
    const rawRows = [
      ...doc.querySelectorAll('#elmTable tr.cssTD, #elmTable tbody tr, #elmTable tr'),
      ...doc.querySelectorAll('#FDelmTable tr.cssTD, #FDelmTable tbody tr, #FDelmTable tr'),
      ...doc.querySelectorAll('table.cssBorder tr.cssTD, tbody tr.cssTD'),
    ];
    const seen = new Set();
    const rows = [];
    for (const tr of rawRows) {
      if (!tr || seen.has(tr)) continue;
      seen.add(tr);
      if (!isVisible(tr)) continue;
      rows.push(tr);
    }
    const rowEntries = rows.map((tr) => {
      const tds = typeof tr.querySelectorAll === 'function' ? [...tr.querySelectorAll('td')] : [];
      const cells = tds.map((td) => ({
        td,
        text: String(td.textContent || '').replace(/\s+/g, '').trim(),
      }));
      const allTxt = String(tr.textContent || '').replace(/\s+/g, '').trim();
      return { tr, cells, allTxt };
    }).filter((r) => r.allTxt && !/^NO範本名稱/.test(r.allTxt) && !/範本名稱有交換規範/.test(r.allTxt));

    const pickFrom = (entry, matcher) => {
      if (!entry) return null;
      const hitCell = entry.cells.find((c) => c.text && matcher(c.text));
      const clickTarget = (hitCell && ((hitCell.td.querySelector && hitCell.td.querySelector('span')) || hitCell.td))
        || (entry.tr.querySelector && (entry.tr.querySelector('td.tdBorderL:nth-of-type(3) > span') || entry.tr.querySelector('td.tdBorderL:nth-of-type(3)')))
        || entry.tr;
      return { tr: entry.tr, clickTarget };
    };

    const kw = String(keyword || '').trim();
    const isGenericKind = !kw || /^(簽|函|函稿|函\(稿\))$/.test(kw);
    if (!isGenericKind) {
      const byExact = rowEntries.find((r) => r.cells.some((c) => c.text === kw));
      if (byExact) return pickFrom(byExact, (t) => t === kw);
      const bySub = rowEntries.find((r) => r.cells.some((c) => c.text.includes(kw)) || r.allTxt.includes(kw));
      if (bySub) return pickFrom(bySub, (t) => t.includes(kw));
    }

    const kind = fallbackKind === '便簽' ? '便簽' : (fallbackKind === '簽' ? '簽' : '函');
    if (kind === '函') {
      const exactLetter = rowEntries.find((r) => r.cells.some((c) => c.text === '函' || c.text === '函(稿)'));
      if (exactLetter) return pickFrom(exactLetter, (t) => t === '函' || t === '函(稿)');
    } else if (kind === '便簽') {
      const pureMemo = rowEntries.find((r) => r.cells.some((c) => c.text === '便簽'));
      if (pureMemo) return pickFrom(pureMemo, (t) => t === '便簽');
      const typedMemo = rowEntries.find((r) => r.cells.some((c) => /便簽/.test(c.text) && !/函/.test(c.text)));
      if (typedMemo) return pickFrom(typedMemo, (t) => /便簽/.test(t) && !/函/.test(t));
    } else {
      const pureSign = rowEntries.find((r) => r.cells.some((c) => c.text === '簽'));
      if (pureSign) return pickFrom(pureSign, (t) => t === '簽');
      const typedSign = rowEntries.find((r) => r.cells.some((c) => /^簽[（(]/.test(c.text) || /^(上行簽|機關內部用簽|內部用簽)$/.test(c.text)));
      if (typedSign) return pickFrom(typedSign, (t) => /^簽[（(]/.test(t) || /^(上行簽|機關內部用簽|內部用簽)$/.test(t));
    }
    const fallback = rowEntries.find((r) => r.cells.some((c) => matchDocRowText(kind, c.text)) || matchDocRowText(kind, r.allTxt));
    return fallback ? pickFrom(fallback, (t) => matchDocRowText(kind, t)) : null;
  }

  async function openNewDocDialog(docKind, opts = {}) {
    assertSafeNoPin(opts.rootWin);
    const main = findLatestFrame(/\/file_system\/docnet\/module\/Main2\.aspx$/i, null, opts.rootWin);
    if (!main) throw new Error('找不到 Main2.aspx 主控台框架');
    const newPrjPath = /\/file_system\/docnet\/dialog\/files_dlg_newprj\.htm$/i;
    const prjListPath = /\/file_system\/docnet\/dialog\/prjdoclist_edit\.htm$/i;
    const newFilePath = /\/file_system\/docnet\/dialog\/files_dlg_newfile\.htm$/i;
    const check = opts.checkDocument || createDocumentGuard(opts);

    const kw = String(docKind || '').trim().slice(0, 60);
    const fallbackKind = (/便簽/.test(kw) || opts.targetKind === '便簽')
      ? '便簽'
      : (/簽/.test(kw) && !/函|稿/.test(kw) ? '簽' : (opts.targetKind === '簽' ? '簽' : '函'));

    let newFileDlg = findLatestFrame(newFilePath, null, opts.rootWin);
    let prjListDlg = findLatestFrame(prjListPath, null, opts.rootWin);
    let dlg = findLatestFrame(newPrjPath, null, opts.rootWin);

    // 1. 優先檢查實機側錄之 DocTree「公文資料(可點選新增)」→ prjdoclist_edit.htm → #elmAddnew → files_dlg_newfile.htm
    let docTree = findLatestFrame(/\/file_system\/docnet\/frame\/DocTree\.htm$/i, null, opts.rootWin);
    if (!docTree && main) {
      await ensureEditModeForPrint(main.doc, opts);
      docTree = findLatestFrame(/\/file_system\/docnet\/frame\/DocTree\.htm$/i, null, opts.rootWin);
    }
    const mainDraftCountMatch = String((main && main.doc && main.doc.body && main.doc.body.textContent) || '').match(/共\s*[:：]\s*([1-9]\d*)\s*稿/);
    const hasExistingDraft = Boolean(docTree || detectCurrentDocKind(opts.rootWin) || mainDraftCountMatch);
    logRunStep('newDoc_start', { fallbackKind, hasExistingDraft, hasDocTree: !!docTree, state: snapshotDocStateSafe(opts.rootWin) });
    let beforePrjRowCount = 0;
    if (!newFileDlg && !dlg) {
      if (!prjListDlg && docTree) {
        const treeTrigger = findPrjDocListTrigger(docTree.doc);
        logRunStep('newDoc_tree_trigger', { found: !!treeTrigger, node: describeSafeNode(treeTrigger) });
        if (treeTrigger) {
          check();
          clickSafe(treeTrigger);
          prjListDlg = await waitFor(() => findLatestFrame(prjListPath, (f) => isDocComplete(f.doc), opts.rootWin), 4500, 120, opts);
          logRunStep('newDoc_prjList_wait', { opened: !!prjListDlg });
        }
      }
      if (prjListDlg) {
        check();
        // 關鍵防呆：必須等 prjdoclist_edit.htm 的 onload 將原本既有文稿（如「簽」）載入 #elmTable 後，才能按「新增一筆」
        // 若在 0 筆時就搶按新增一筆，送出確定會將原本的簽洗掉！
        if (hasExistingDraft) {
          await waitFor(
            () => isDocComplete(prjListDlg.doc) && getPrjListDataRows(prjListDlg.doc).length > 0,
            5000,
            120,
            opts
          );
          await sleep(220);
        }
        const initialRows = getPrjListDataRows(prjListDlg.doc);
        beforePrjRowCount = initialRows.length;
        const addBtn = prjListDlg.doc.getElementById('elmAddnew') || prjListDlg.doc.querySelector('input[onclick*="OnAddnew"]');
        logRunStep('newDoc_prjList_addnew', { beforePrjRowCount, hasAddBtn: !!(addBtn && isVisible(addBtn)) });
        if (hasExistingDraft && beforePrjRowCount === 0) {
          throw new Error('「文件內容設定」尚未載入既有公文列表（0 筆），已安全中止以避免覆蓋原本的簽／函，請稍候再試。');
        }
        if (addBtn && isVisible(addBtn)) {
          clickSafe(addBtn);
          newFileDlg = await waitFor(() => findLatestFrame(newFilePath, (f) => isDocComplete(f.doc), opts.rootWin), 4500, 120, opts);
          logRunStep('newDoc_newFile_wait', { opened: !!newFileDlg });
        }
      }
    }

    // 2. 安全護欄：若本案已有公文資料（例如已有「簽」），嚴禁改點 Main2.aspx #elmCreateHdn（NewHdnProject 會清空原本公文資料！）
    if (!newFileDlg && !dlg) {
      if (hasExistingDraft) {
        throw new Error('本案已有既有的公文資料，但未能開啟「文件內容設定（公文資料→新增一筆）」，已中止操作以避免誤觸「創簽稿」清空原稿。請先手動點右側「公文資料(可點選新增)」後重試。');
      }
      const buttons = [...main.doc.querySelectorAll('#elmCreateHdn input[type="button"]')]
        .filter((b) => !b.disabled && isVisible(b) && /創簽稿/.test(b.value || ''));
      if (buttons.length !== 1) throw new Error('無法確認唯一的「創簽稿」按鈕，請手動開啟。');
      check();
      clickSafe(buttons[0]);
      const opened = await waitFor(
        () => findLatestFrame(newPrjPath, null, opts.rootWin)
          || findLatestFrame(newFilePath, null, opts.rootWin)
          || findLatestFrame(prjListPath, null, opts.rootWin),
        5000,
        120,
        opts
      );
      if (opened) {
        if (newFilePath.test(opened.path)) newFileDlg = opened;
        else if (prjListPath.test(opened.path)) prjListDlg = opened;
        else dlg = opened;
      }
    }

    check();

    // 處理實機 files_dlg_newfile.htm（樣板清單，僅簽／函）
    if (newFileDlg) {
      const matched = await waitFor(
        () => findTemplateRowInNewFile(newFileDlg.doc, kw, fallbackKind),
        3000,
        120,
        opts
      );
      const matchedRow = matched && matched.tr;
      const targetCell = (matched && matched.clickTarget)
        || (matchedRow
          ? (matchedRow.querySelector('td.tdBorderL:nth-of-type(3) > span')
            || matchedRow.querySelector('td.tdBorderL:nth-of-type(3)')
            || matchedRow.querySelector('td:nth-of-type(2) > span')
            || matchedRow.querySelector('td:nth-of-type(2)')
            || matchedRow)
          : (newFileDlg.doc.getElementById('elmTable') || newFileDlg.doc.body));
      const okBtn = newFileDlg.doc.getElementById('elmOK')
        || newFileDlg.doc.querySelector('input[onclick*="OnOK"]')
        || [...newFileDlg.doc.querySelectorAll('input[type="button"], button')].find((b) => String(b.value || b.textContent || '').trim() === '確定');

      // 直接選取目標「函」或「簽」樣板並自動確定，不需再手動按確定
      logRunStep('newDoc_newFile_match', {
        matched: !!matchedRow,
        hasOk: !!okBtn,
        targetCell: describeSafeNode(targetCell),
      });
      if (matchedRow && okBtn && opts.autoConfirm !== false) {
        check();
        clickSafe(targetCell);
        await sleep(180);
        check();
        clickSafe(okBtn);
        const nfClosed = await waitFor(
          () => !findLatestFrame(newFilePath, (f) => f.doc === newFileDlg.doc, opts.rootWin),
          4500,
          120,
          opts
        );
        logRunStep('newDoc_newFile_closed', { nfClosed: !!nfClosed });
        const kindDisplay = (fallbackKind === '簽' || fallbackKind === '便簽') ? fallbackKind : '函（稿）';
        if (nfClosed) {
          await sleep(250);
          const curPrj = findLatestFrame(prjListPath, null, opts.rootWin);
          let prjHandled = false;
          if (curPrj && curPrj.doc) {
            check();
            if (beforePrjRowCount > 0) {
              const rowAdded = await waitFor(
                () => getPrjListDataRows(curPrj.doc).length > beforePrjRowCount,
                4000,
                120,
                opts
              );
              if (!rowAdded) {
                logRunStep('newDoc_prjList_row_timeout', { beforePrjRowCount, afterPrjRowCount: getPrjListDataRows(curPrj.doc).length });
                return {
                  ok: true,
                  created: false,
                  pausedAtConfirm: true,
                  dialogType: 'prjdoclist_edit',
                  summary: `等待新「${kindDisplay}」加入文稿清單逾時，已停手避免誤覆蓋舊稿，請手動確認清單並切換。`,
                };
              }
            }
            const prjRows = getPrjListDataRows(curPrj.doc);
            let lastMatchedCell = null;
            for (const tr of prjRows) {
              const tds = typeof tr.querySelectorAll === 'function' ? [...tr.querySelectorAll('td')] : [];
              if (tds.length < 2) continue;
              const typeTxt = String((tds[1] && tds[1].textContent) || '').trim();
              const memoTxt = String((tds[2] && tds[2].textContent) || '').trim();
              if (matchDocRowText(fallbackKind, typeTxt) || matchDocRowText(fallbackKind, memoTxt)) {
                // 點擊序號欄（SetActive）或名稱欄，避免誤觸內部 DoEditDocMemo
                lastMatchedCell = tds[1] || tds[0] || tr;
              }
            }
            logRunStep('newDoc_prjList_after', {
              beforePrjRowCount,
              afterPrjRowCount: prjRows.length,
              pickedCell: describeSafeNode(lastMatchedCell),
            });
            if (lastMatchedCell) {
              clickSafe(lastMatchedCell);
              await sleep(160);
            }
            const prjOk = curPrj.doc.getElementById('elmOK')
              || curPrj.doc.querySelector('input[onclick*="OnOK"]')
              || [...curPrj.doc.querySelectorAll('input[type="button"], button')].find((b) => String(b.value || b.textContent || '').trim() === '確定');
            if (prjOk) {
              check();
              clickSafe(prjOk);
              const prjClosed = await waitFor(
                () => !findLatestFrame(prjListPath, (f) => f.doc === curPrj.doc, opts.rootWin),
                4500,
                120,
                opts
              );
              logRunStep('newDoc_prjList_closed', { prjClosed: !!prjClosed });
              if (!prjClosed) {
                return {
                  ok: true,
                  created: false,
                  pausedAtConfirm: true,
                  dialogType: 'prjdoclist_edit',
                  summary: '「文件內容設定」視窗未能自動關閉，已停手避免誤寫入舊稿，請手動確認後繼續。',
                };
              }
              prjHandled = true;
            }
          }
          // 關閉文件內容設定後，先等 DocTree 重新渲染出新稿節點；若原本已有同類稿（forceCreateNew / beforePrjRowCount > 0），主動切向最後一筆新稿避免誤覆蓋舊稿
          await sleep(300);
          let switchedKind = null;
          if (opts.forceCreateNew || (beforePrjRowCount > 0 && prjHandled)) {
            await waitFor(() => {
              const dt = findLatestFrame(/\/file_system\/docnet\/frame\/DocTree\.htm$/i, null, opts.rootWin);
              return !!(dt && dt.doc && findDocTreeDocNode(dt.doc, fallbackKind, true));
            }, 2200, 120, opts);
            switchedKind = await clickDocTreeToSwitch(fallbackKind, { ...opts, checkDocument: check }, true);
          }
          if (!switchedKind) {
            switchedKind = await waitFor(() => isCurrentDocMatching(opts.rootWin, fallbackKind), 1200, 120, opts);
          }
          logRunStep('newDoc_post_close_state', { autoSwitched: !!switchedKind, state: snapshotDocStateSafe(opts.rootWin) });
          if (!switchedKind) {
            await waitFor(() => {
              const dt = findLatestFrame(/\/file_system\/docnet\/frame\/DocTree\.htm$/i, null, opts.rootWin);
              return !!(dt && dt.doc && findDocTreeDocNode(dt.doc, fallbackKind, true));
            }, 3000, 120, opts);
            switchedKind = await clickDocTreeToSwitch(fallbackKind, { ...opts, checkDocument: check }, true);
          }
          if (!switchedKind) {
            switchedKind = await waitFor(() => isCurrentDocMatching(opts.rootWin, fallbackKind), 2500, 140, opts);
          }
          logRunStep('newDoc_done', { finalKind: detectCurrentDocKind(opts.rootWin), switched: !!switchedKind, state: snapshotDocStateSafe(opts.rootWin) });
          if (!switchedKind) {
            return {
              ok: true,
              created: false,
              pausedAtConfirm: true,
              dialogType: 'files_dlg_newfile',
              summary: `已建立新「${kindDisplay}」，但尚未確認編輯區切至新稿，已停手避免誤覆蓋舊稿，請手動切換後再按寫入。`,
            };
          }
          await sleep(360);
          return {
            ok: true,
            created: true,
            pausedAtConfirm: false,
            dialogType: 'files_dlg_newfile',
            summary: `已自動新增並切換至「${fallbackKind}」`,
          };
        }
      }

      const kindDisplay = (fallbackKind === '簽' || fallbackKind === '便簽') ? fallbackKind : '函（稿）';
      highlightFinalButton(
        newFileDlg.doc,
        matchedRow ? targetCell : (okBtn || targetCell),
        matchedRow
          ? `🔒 已定位「${kw || fallbackKind}」樣板列，請親自點選（或雙擊）該列後按確定。`
          : `🔒 已開啟「新增文稿（樣板清單）」，請親自挑選「${kindDisplay}」樣板後按確定。`
      );
      return {
        ok: true,
        pausedAtConfirm: true,
        dialogType: 'files_dlg_newfile',
        summary: matchedRow
          ? `已開啟樣板清單並紅框標示「${kw || fallbackKind}」，請親自點選確認。`
          : `已開啟樣板清單，請手動挑選「${kindDisplay}」樣板後按確定。`,
      };
    }

    if (prjListDlg && !dlg) {
      const kindDisplay = (fallbackKind === '簽' || fallbackKind === '便簽') ? fallbackKind : '函（稿）';
      const addBtn = prjListDlg.doc.getElementById('elmAddnew') || prjListDlg.doc.querySelector('input[onclick*="OnAddnew"]');
      highlightFinalButton(prjListDlg.doc, addBtn || prjListDlg.doc.getElementById('elmOK'), `🔒 已開啟文稿清單，請點紅框「新增一筆」挑選「${kindDisplay}」樣板。`);
      return { ok: true, pausedAtConfirm: true, dialogType: 'prjdoclist_edit', summary: '已開啟文稿清單，請點「新增一筆」挑選樣板。' };
    }

    if (!dlg) throw new Error('未偵測到「開新文件對話盒」');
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
    highlightFinalButton(dlg.doc, okBtn, `🔒 已開啟「開新文件對話盒」，請挑選「${kw || fallbackKind}」樣板後親自按紅框「確定」。`);
    return { ok: true, pausedAtConfirm: true, dialogType: 'files_dlg_newprj', summary: searched ? '已送出樣板搜尋，請手動挑選樣板並確認。' : '請手動搜尋、挑選樣板並確認。' };
  }

  // ---------- 2. 一鍵列印引擎（函／函稿／簽）—— 智慧頁數單／雙面＋可選自動送印 ----------
  function findPreviewPageSelect(previewDoc) {
    if (!previewDoc) return null;
    try {
      const byId = previewDoc.getElementById && previewDoc.getElementById('ctlPageSelect');
      if (byId && byId.options && byId.options.length > 0) return byId;
    } catch (e) { /* ignore */ }
    try {
      const all = previewDoc.querySelectorAll ? [...previewDoc.querySelectorAll('select')] : [];
      for (const s of all) {
        if (!s || !s.options || !s.options.length) continue;
        const box = (s.closest && s.closest('div.MenuVtxt, td, span')) || s.parentElement;
        const boxTxt = String((box && box.textContent) || '').replace(/\s+/g, '');
        if (/第.*頁/.test(boxTxt)) {
          const allNum = [...s.options].every((o) => /^\d+$/.test(String(o.textContent || o.value || '').trim()));
          if (allNum) return s;
        }
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  function detectPreviewPageCountDetail(previewDoc, previewWin = null) {
    if (!previewDoc) {
      return { count: null, fromText: null, fromSelect: null, fromChild: null, agree: true, childLoading: false };
    }
    let fromText = null;
    try {
      // 優先讀取工具列可見短節點中的「共 N 頁」，避免誤抓隱藏殘留節點或正文內文字
      if (previewDoc.querySelectorAll) {
        const nodes = [...previewDoc.querySelectorAll('div.MenuVtxt, span, td, div')];
        for (const el of nodes) {
          if (!isVisible(el)) continue;
          const t = String(el.textContent || '').trim();
          if (!t || t.length > 48) continue;
          const m = t.match(/共\s*(\d+)\s*頁/);
          if (m) {
            const n = parseInt(m[1], 10);
            if (Number.isFinite(n) && n >= 1) fromText = n;
          }
        }
      }
      if (fromText == null) {
        const bodyTxt = String((previewDoc.body && previewDoc.body.textContent) || '');
        const matches = [...bodyTxt.matchAll(/共\s*(\d+)\s*頁/g)];
        if (matches.length) {
          const n = parseInt(matches[matches.length - 1][1], 10);
          if (Number.isFinite(n) && n >= 1) fromText = n;
        }
      }
    } catch (e) { /* ignore */ }

    let fromSelect = null;
    try {
      const pageSel = findPreviewPageSelect(previewDoc);
      if (pageSel && pageSel.options && pageSel.options.length > 0) {
        let maxNum = pageSel.options.length;
        for (const o of [...pageSel.options]) {
          const n = parseInt(String(o.textContent || o.value || '').trim(), 10);
          if (Number.isFinite(n) && n > maxNum) maxNum = n;
        }
        fromSelect = maxNum;
      }
    } catch (e) { /* ignore */ }

    let fromChild = null;
    let childLoading = false;
    try {
      const win = previewWin || previewDoc.defaultView || null;
      const scanChild = (w, depth) => {
        if (!w || depth > 3 || !w.frames || !w.frames.length) return;
        for (let i = 0; i < w.frames.length; i++) {
          try {
            const cw = w.frames[i];
            const cd = cw && cw.document;
            if (!cd) continue;
            if (cd.readyState && cd.readyState !== 'complete') childLoading = true;
            const cTxt = String((cd.body && cd.body.textContent) || '');
            const mFooter = cTxt.match(/第\s*\d+\s*頁\s*共\s*(\d+)\s*頁/);
            const mAny = mFooter || cTxt.match(/共\s*(\d+)\s*頁/);
            if (mAny) {
              const n = parseInt(mAny[1], 10);
              if (Number.isFinite(n) && n >= 1) {
                fromChild = fromChild == null ? n : Math.max(fromChild, n);
              }
            }
            scanChild(cw, depth + 1);
          } catch (e) { /* ignore cross-origin */ }
        }
      };
      scanChild(win, 0);
    } catch (e) { /* ignore */ }

    const present = [fromText, fromSelect, fromChild].filter((v) => typeof v === 'number' && v >= 1);
    let agree = true;
    if (fromText != null && fromSelect != null && fromText !== fromSelect) agree = false;
    if (fromText != null && fromChild != null && fromText !== fromChild) agree = false;
    if (fromSelect != null && fromChild != null && fromSelect !== fromChild) agree = false;

    let count = null;
    if (present.length) {
      if (agree) {
        count = present[0];
      } else if (fromChild != null && (fromChild === fromText || fromChild === fromSelect)) {
        count = fromChild;
      } else {
        // 來源暫不一致時寧採較大頁數（2 頁以上走雙面，避免多頁公文誤印成多張單面）
        count = Math.max(...present);
      }
    }
    return { count, fromText, fromSelect, fromChild, agree, childLoading };
  }

  function detectPreviewPageCount(previewDoc, previewWin = null) {
    return detectPreviewPageCountDetail(previewDoc, previewWin).count;
  }

  function verifiedPageCount(detail) {
    return detail.agree && !detail.childLoading && detail.count > 0 ? detail.count : null;
  }

  async function waitForStablePageCount(pdoc, pwin, { changed = false, openedPreviewByUs = false, pageBeforeSwitch = null, opts = {} } = {}) {
    const startTs = Date.now();
    if (changed) {
      const settleDeadline = startTs + 4500;
      const minSameCountWait = (pageBeforeSwitch === 1) ? 2200 : 1200;
      let lastObserved = null;
      let stableTicks = 0;
      while (Date.now() < settleDeadline) {
        assertNotAborted(opts);
        await sleep(200);
        const detail = detectPreviewPageCountDetail(pdoc, pwin);
        if (detail.childLoading || detail.count == null || !detail.agree) {
          stableTicks = 0;
          lastObserved = detail.count;
          continue;
        }
        if (detail.count !== pageBeforeSwitch) {
          if (detail.count === lastObserved) {
            stableTicks += 1;
            if (stableTicks >= 2) return detail;
          } else {
            stableTicks = 1;
          }
        } else if (Date.now() - startTs >= minSameCountWait) {
          if (detail.count === lastObserved) {
            stableTicks += 1;
            if (stableTicks >= 3) return detail;
          } else {
            stableTicks = 1;
          }
        }
        lastObserved = detail.count;
      }
      return { ...detectPreviewPageCountDetail(pdoc, pwin), count: null };
    }

    await waitFor(() => {
      const d = detectPreviewPageCountDetail(pdoc, pwin);
      return !d.childLoading && d.count != null && d.agree;
    }, 2800, 120, opts);

    let first = detectPreviewPageCountDetail(pdoc, pwin);
    await sleep(openedPreviewByUs ? 260 : 180);
    let second = detectPreviewPageCountDetail(pdoc, pwin);
    if (verifiedPageCount(first) == null || second.count !== first.count || !second.agree || second.childLoading) {
      const extraEnd = Date.now() + 2000;
      while (Date.now() < extraEnd) {
        assertNotAborted(opts);
        await sleep(200);
        const cur = detectPreviewPageCountDetail(pdoc, pwin);
        if (verifiedPageCount(second) != null && !cur.childLoading && cur.count != null && cur.agree && cur.count === second.count) {
          return cur;
        }
        second = cur;
      }
      return { ...second, count: null };
    }
    return second;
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

    // 1. 優先依實機外層容器文字（「文稿」vs「格式」，對應 div.MenuVtxt）精準辨識
    for (const s of allSelects) {
      if (s === docSelect || s === formatSelect || s.id === 'ctlPageSelect' || s.id === 'ctlScale') continue;
      const box = (s.closest && s.closest('div.MenuVtxt'))
        || (s.parentElement && s.parentElement.parentElement)
        || s.parentElement;
      const boxTxt = String((box && box.textContent) || '').trim();
      if (!docSelect && /^文稿/.test(boxTxt) && !/^格式/.test(boxTxt)) {
        docSelect = s;
      } else if (!formatSelect && /^格式/.test(boxTxt) && !/^文稿/.test(boxTxt)) {
        formatSelect = s;
      }
    }

    // 2. 次依選項內容特徵辨識（避開選項數為 0 的 #ctlDocList/#ctlFormatList，也避免將「簽／簽稿會核單」誤判為文稿選單）
    for (const s of allSelects) {
      if (s === docSelect || s === formatSelect || s.id === 'ctlPageSelect' || s.id === 'ctlScale') continue;
      const texts = [...s.options].map((o) => String(o.textContent || o.label || '').trim());
      const hasNumberedDoc = texts.some((t) => /^\d+\s*[.、]/.test(t));
      const hasFormatWord = texts.some((t) => /^(函稿|簽稿|清稿)$/.test(t) || /函稿|簽稿會核單|印信蓋用/.test(t));
      const allPureFormatNames = texts.length > 0 && texts.every((t) => /^(函稿|函|簽|簽稿|清稿)$/.test(t));
      if (!docSelect && (hasNumberedDoc || (texts.some((t) => /(簽|函|書函|開會通知)/.test(t)) && !hasFormatWord && !allPureFormatNames))) {
        docSelect = s;
      } else if (!formatSelect && (hasFormatWord || (!hasNumberedDoc && texts.some((t) => /^(函稿|函|簽|簽稿|清稿)$/.test(t))))) {
        formatSelect = s;
      }
    }

    // 3. 備援：依側錄的 MenuVtxt 位置回退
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

  function selectLastMatchingOption(sel, matcher) {
    if (!sel || !sel.options) return null;
    const win = sel.ownerDocument && sel.ownerDocument.defaultView;
    const Ev = (win && win.Event) || Event;
    // 若目前已選項目就符合目標種類，保留該項（不跳去其他同類稿）並維持事件通知
    if (sel.selectedIndex >= 0 && sel.options[sel.selectedIndex]) {
      const curOpt = sel.options[sel.selectedIndex];
      const curTxt = String(curOpt.textContent || curOpt.label || '').trim();
      const curVal = String(curOpt.value || '').trim();
      if (matcher(curTxt, curVal, sel.selectedIndex)) {
        sel.value = curOpt.value;
        sel.dispatchEvent(new Ev('input', { bubbles: true }));
        sel.dispatchEvent(new Ev('change', { bubbles: true }));
        return { index: sel.selectedIndex, text: curTxt, value: curVal, unchanged: true };
      }
    }
    let lastHit = -1;
    let lastTxt = '';
    let lastVal = '';
    for (let i = 0; i < sel.options.length; i++) {
      const opt = sel.options[i];
      const txt = String(opt.textContent || opt.label || '').trim();
      const val = String(opt.value || '').trim();
      if (matcher(txt, val, i)) {
        lastHit = i;
        lastTxt = txt;
        lastVal = val;
      }
    }
    if (lastHit < 0) return null;
    sel.selectedIndex = lastHit;
    sel.value = sel.options[lastHit].value;
    sel.dispatchEvent(new Ev('input', { bubbles: true }));
    sel.dispatchEvent(new Ev('change', { bubbles: true }));
    return { index: lastHit, text: lastTxt, value: lastVal, unchanged: false };
  }

  function cleanPreviewDocLabel(txt) {
    return String(txt || '').replace(/^\d+\s*[.、]\s*/, '').trim();
  }

  function matchDocOption(targetKind, strictSignOnly = false) {
    return (txt) => {
      const clean = cleanPreviewDocLabel(txt);
      if (targetKind === '便簽') return clean === '便簽';
      if (targetKind === '簽') return strictSignOnly ? clean === '簽' : (clean === '簽' || clean === '便簽');
      return clean === targetKind;
    };
  }

  function matchFormatOption(targetKind, chosenDocLabel = '', hasMemoFmtOpt = false) {
    if (targetKind === '函稿' || targetKind === '函') return (txt) => txt === targetKind;
    if (targetKind === '便簽') return (txt) => txt === '便簽';
    const chosenClean = cleanPreviewDocLabel(chosenDocLabel);
    if (chosenClean === '便簽') return (txt) => (hasMemoFmtOpt ? txt === '便簽' : (txt === '便簽' || txt === '簽'));
    if (chosenClean === '簽') return (txt) => txt === '簽';
    return (txt) => txt === '簽' || txt === '便簽';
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

    // 進入 printer.htm 後再即時複驗一次預覽總頁數，避免預覽剛切完文稿慢半拍時沿用舊的 1 頁誤判成單面
    let effectivePageCount = opts.pageCount;
    if (opts.previewFrame && opts.previewFrame.doc) {
      const liveDetail = detectPreviewPageCountDetail(opts.previewFrame.doc, opts.previewFrame.win);
      if (effectivePageCount != null && verifiedPageCount(liveDetail) != null) {
        if (liveDetail.count !== effectivePageCount) {
          logRunStep('print_page_recheck', {
            prev: effectivePageCount,
            updated: liveDetail.count,
            fromText: liveDetail.fromText,
            fromSelect: liveDetail.fromSelect,
            fromChild: liveDetail.fromChild,
            agree: liveDetail.agree,
          });
        }
        effectivePageCount = liveDetail.count;
      } else {
        effectivePageCount = null;
      }
    }

    const duplexPlan = resolveTargetDuplex(prefs, effectivePageCount);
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

    // 任一條件不安全即強制紅框停手。
    let forcedStopReason = opts.forceStopReason || '';
    if (!forcedStopReason && printerMissing) {
      forcedStopReason = `找不到符合「${prefs.printerKeyword}」的印表機，已安全改為紅框停手，請核對後親自按「確定」。`;
    }
    if (!forcedStopReason && effectivePageCount == null) {
      forcedStopReason = '無法確認最新頁數，請重新預覽並核對單雙面。';
    }

    if (!forcedStopReason && !okBtn) forcedStopReason = '找不到列印確認按鈕，請核對視窗。';
    const shouldAutoPrint = prefs?.autoPrint === true && !forcedStopReason && !!okBtn;
    if (shouldAutoPrint) {
      opts.checkDocument();
      await sleep(150);
      opts.checkDocument();
      if (opts.checkFormat) forcedStopReason = opts.checkFormat();
      const live = opts.previewFrame && detectPreviewPageCountDetail(opts.previewFrame.doc, opts.previewFrame.win);
      if (!forcedStopReason && (!live || [live.fromText, live.fromSelect, live.fromChild].filter(Boolean).length < 2
        || verifiedPageCount(live) !== effectivePageCount)) {
        forcedStopReason = '預覽頁數已改變或來源不一致，請重新預覽。';
      }
      if (!forcedStopReason && (!duplexChk || duplexChk.disabled || pd.getElementById('elmDuplex') !== duplexChk
        || duplexChk.checked !== duplexPlan.duplex)) {
        forcedStopReason = '無法確認單雙面設定，請核對印表機。';
      }
      if (!forcedStopReason && (okBtn.disabled || okBtn.isConnected === false
        || (kw && (pd.getElementById('elmPrinter') !== printerSel || !String(printerSel?.options[printerSel.selectedIndex]?.textContent || '').toLowerCase().includes(kw))))) {
        forcedStopReason = '印表機或確認按鈕已變更，請重新核對。';
      }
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
          pageCount: effectivePageCount != null ? effectivePageCount : null,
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
        pageCount: effectivePageCount != null ? effectivePageCount : null,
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
      pageCount: effectivePageCount != null ? effectivePageCount : null,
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

  function findSpecialPrintButton(pdoc) {
    if (!pdoc || !pdoc.querySelector) return null;
    return pdoc.querySelector('#ctlPrintExTR input.ActBtn')
      || pdoc.querySelector('input[onclick*="OnPrintEx"]')
      || [...pdoc.querySelectorAll('input[type="button"]')].find((b) => String(b.value || '').trim() === '特殊列印')
      || null;
  }

  function hasSpecialPrintTrigger(preview) {
    if (!preview) return false;
    if (findSpecialPrintButton(preview.doc)) return true;
    return Boolean(preview.win && typeof preview.win.UpdateDoc === 'function' && typeof preview.win.OnPrintEx === 'function');
  }

  async function triggerPreviewSpecialPrint(preview, rootWin, opts) {
    opts.checkDocument();
    const pdoc = preview.doc;
    const pwin = preview.win;
    const findPrintOpt = () => findLatestFrame(/\/file_system\/docnet\/dialog\/preview_printoption\.htm$/i, null, rootWin);

    // 1. 優先直接點擊實機 #ctlPrintExTR > td.center > input.ActBtn（onclick="UpdateDoc(OnPrintEx)"）
    const specialBtn = findSpecialPrintButton(pdoc);
    if (specialBtn) {
      opts.checkDocument();
      clickSafe(specialBtn);
      const d1 = await waitFor(findPrintOpt, 2800, 120, opts);
      if (d1) return d1;
    }

    // 2. 備援：直接呼叫原生 UpdateDoc(OnPrintEx)
    if (pwin && typeof pwin.UpdateDoc === 'function' && typeof pwin.OnPrintEx === 'function') {
      try {
        opts.checkDocument();
        pwin.UpdateDoc(pwin.OnPrintEx);
      } catch (e) { /* ignore */ }
      const d2 = await waitFor(findPrintOpt, 2800, 120, opts);
      if (d2) return d2;
    }

    // 3. 備援：展開工具列「選項」下拉選單後重查並點「特殊列印」
    const optionMenu = [...pdoc.querySelectorAll('span.MenuVsub, span, a, div, td')]
      .find((el) => isVisible(el) && /^選項$/.test(String(el.textContent || el.value || '').trim()));
    if (optionMenu) {
      opts.checkDocument();
      clickSafe(optionMenu);
      await sleep(220);
      opts.checkDocument();
      const refreshedBtn = findSpecialPrintButton(pdoc);
      if (refreshedBtn) clickSafe(refreshedBtn);
      const d3 = await waitFor(findPrintOpt, 2800, 120, opts);
      if (d3) return d3;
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
    if (!['函', '函稿', '簽', '便簽'].includes(targetKind)) {
      throw new Error('不支援的列印目標，請指定「簽」、「便簽」、「函稿」或「函」。');
    }
    const kind = targetKind;
    const docKind = kind === '函稿' ? '函' : kind;
    resetRunLog('PRINT', { targetKind: kind, docKind, autoPrint: Boolean(printPrefs && printPrefs.autoPrint) });

    // 若已開啟 printer.htm，無法透過預覽確認目前文稿與格式是否相符，強制紅框停手避免誤印
    const existingPrinter = findLatestFrame(/\/file_system\/docnet\/dialog\/printer\.htm$/i, null, opts.rootWin);
    if (existingPrinter) {
      logRunStep('print_existing_printer');
      if (kind === '函') throw new Error('請先關閉一般列印視窗，再執行函的特殊列印。');
      const existingPreview = findLatestFrame(/\/file_system\/docnet\/dialog\/preview\.htm$/i, null, opts.rootWin);
      const inlinePreview = findLatestFrame(/\/file_system\/docnet\/frame\/PreviewDoc\.htm$/i, null, opts.rootWin);
      const pageCount = (existingPreview && detectPreviewPageCount(existingPreview.doc))
        || (inlinePreview && detectPreviewPageCount(inlinePreview.doc))
        || null;
      const r = await applyPrinterPreferencesAndPrint(existingPrinter, printPrefs, `目前視窗（目標：${kind}）`, {
        ...opts,
        pageCount,
        openedPreviewByUs: false,
        previewFrame: existingPreview,
        forceStopReason: '列印視窗原已開啟，無法確認文稿與格式是否相符，已改為紅框停手。',
      });
      return { ...r, issues: r.forcedStopReason ? [{ field: '列印', reason: r.forcedStopReason }] : [], runLog: lastRunLog };
    }

    // 1. 尋找或開啟 preview.htm（才能精準區分 函／函稿／簽／便簽 並準確偵測總頁數決定單／雙面）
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
        if (kind === '函') throw new Error('無法開啟預覽，已停止函的特殊列印。');
        const printMenu = findMainMenuButton(main.doc, /^列印$/);
        if (printMenu) {
          checkDocument();
          clickSafe(printMenu);
          const directPrinter = await waitFor(() => findLatestFrame(/\/file_system\/docnet\/dialog\/printer\.htm$/i, null, opts.rootWin), 5000, 140, opts);
          if (directPrinter) {
            const r = await applyPrinterPreferencesAndPrint(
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
            return { ...r, issues: r.forcedStopReason ? [{ field: '列印', reason: r.forcedStopReason }] : [], runLog: lastRunLog };
          }
        }
        throw new Error('找不到「預覽」或「列印」選單入口，請確認公文頁面已載入完成');
      }
    }

    // 清除前一步草稿填入可能殘留的浮動紅框提示，避免遮擋預覽工具列
    try {
      for (const { doc } of walkFrames(opts.rootWin)) {
        for (const tipId of ['gw-final-guard-tip', 'gw-docnet-guard-tip']) {
          const oldTip = doc && doc.getElementById && doc.getElementById(tipId);
          if (oldTip && oldTip.remove) oldTip.remove();
        }
      }
    } catch (e) { /* ignore */ }

    // 2. 等待預覽「文稿／格式」下拉選單真正建立完成（不可被靜態 #ctlPageSelect 提前放行！）
    const pdoc = preview.doc;
    const waitSelectStart = Date.now();
    await waitFor(() => {
      const s = locatePreviewSelects(pdoc);
      if (s.docSelect && s.formatSelect) return true;
      if ((s.docSelect || s.formatSelect) && (Date.now() - waitSelectStart) >= 1500) return true;
      return false;
    }, 4500, 120, opts);
    assertNotAborted(opts);

    const { docSelect, formatSelect } = locatePreviewSelects(pdoc);
    logRunStep('print_selects_found', {
      openedByUs: openedPreviewByUs,
      totalSelects: pdoc.querySelectorAll ? pdoc.querySelectorAll('select').length : 0,
      hasDocSelect: Boolean(docSelect),
      docOptCount: docSelect && docSelect.options ? docSelect.options.length : 0,
      hasFormatSelect: Boolean(formatSelect),
      formatOptCount: formatSelect && formatSelect.options ? formatSelect.options.length : 0,
      hasSpecialPrint: hasSpecialPrintTrigger(preview),
    });
    let chosenDoc = '';
    let chosenDocValue = '';
    let chosenFormat = '';
    let docChanged = false;
    let fmtChanged = false;
    let mismatchReason = '';
    const pageBeforeSwitch = detectPreviewPageCount(pdoc);
    // 同案同時含「簽」與「便簽」時，目標為「簽」只精準比對一般「簽」，絕不誤印便簽
    const hasExactSignInDocSelect = Boolean(docSelect && docSelect.options
      && [...docSelect.options].some((o) => cleanPreviewDocLabel(o.textContent || o.label || '') === '簽'));
    const strictSignDoc = docKind === '簽' && hasExactSignInDocSelect;

    if (!docSelect && !formatSelect) {
      mismatchReason = `預覽視窗找不到文稿與格式選單，無法核對目標是否為「${kind}」，已改為紅框停手。`;
    }

    if (docSelect && !mismatchReason) {
      checkDocument();
      const hitDoc = selectLastMatchingOption(docSelect, matchDocOption(docKind, strictSignDoc));
      logRunStep('print_switch_doc', { matched: Boolean(hitDoc), unchanged: Boolean(hitDoc && hitDoc.unchanged) });
      if (hitDoc) {
        chosenDoc = hitDoc.text;
        chosenDocValue = hitDoc.value;
        if (!hitDoc.unchanged) {
          docChanged = true;
          await sleep(320);
          // 切換文稿後等待格式選單重新載入並出現對應格式選項（至多 2.2 秒）
          await waitFor(() => {
            const fs = locatePreviewSelects(pdoc).formatSelect;
            if (!fs || !fs.options || !fs.options.length) return false;
            const hasMemoFmt = [...fs.options].some((o) => String(o.textContent || o.label || '').trim() === '便簽');
            return [...fs.options].some((o) => matchFormatOption(kind, chosenDoc, hasMemoFmt)(String(o.textContent || o.label || '').trim()));
          }, 2200, 120, opts);
          await sleep(160);
        }
      } else {
        mismatchReason = `本份公文沒有「${docKind}」文稿可印，已改為紅框停手避免誤印其他文稿。`;
      }
    }

    // 切換文稿後系統可能重建選單，不能沿用舊節點。
    checkDocument();
    const fmtSel = locatePreviewSelects(pdoc).formatSelect;
    const hasMemoFmtOpt = Boolean(fmtSel && fmtSel.options
      && [...fmtSel.options].some((o) => String(o.textContent || o.label || '').trim() === '便簽'));
    if (!fmtSel && !mismatchReason) {
      mismatchReason = `找不到列印格式選單，無法核對「${kind}」，已改為紅框停手。`;
    }
    if (fmtSel && !mismatchReason) {
      const curFmtTxt = fmtSel.selectedIndex >= 0 ? String(fmtSel.options[fmtSel.selectedIndex].textContent || '').trim() : '';
      const hitFmt = selectOptionByMatcher(fmtSel, matchFormatOption(kind, chosenDoc, hasMemoFmtOpt));
      logRunStep('print_switch_format', { matched: Boolean(hitFmt), changed: Boolean(hitFmt && hitFmt.text !== curFmtTxt) });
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

    // 等待預覽頁數穩定：若切換過文稿／格式，絕不沿用切換前舊頁數（cachedPageCount），並二次採樣確認多來源頁數一致
    let pageDetail = await waitForStablePageCount(pdoc, preview.win, {
      changed: docChanged || fmtChanged,
      openedPreviewByUs,
      pageBeforeSwitch,
      opts,
    });
    let pageCount = verifiedPageCount(pageDetail);

    const checkFormat = () => {
      if (preview.win.document !== pdoc || !findLatestFrame(/\/dialog\/preview\.htm$/i, f => f.doc === pdoc, opts.rootWin)) {
        return '預覽已關閉或重新載入，請重新核對文稿。';
      }
      const { docSelect: curDoc, formatSelect: current } = locatePreviewSelects(pdoc);
      const selected = current?.options[current.selectedIndex];
      const label = String(selected?.textContent || selected?.label || '').trim();
      const actualDoc = curDoc?.options[curDoc.selectedIndex];
      const docLabel = String(actualDoc?.textContent || actualDoc?.label || '').trim();
      const curHasMemoFmt = Boolean(current && current.options
        && [...current.options].some((o) => String(o.textContent || o.label || '').trim() === '便簽'));
      const ok = Boolean(chosenDoc && docLabel === chosenDoc
        && String(actualDoc.value || '').trim() === chosenDocValue
        && matchDocOption(docKind, strictSignDoc)(docLabel)
        && matchFormatOption(kind, chosenDoc, curHasMemoFmt)(label));
      if (!ok) {
        const docOpt = curDoc && curDoc.selectedIndex >= 0 ? curDoc.options[curDoc.selectedIndex] : null;
        logRunStep('print_check_format_fail', {
          hasFmtSel: Boolean(current),
          fmtSelectedIdx: current ? current.selectedIndex : -1,
          fmtOptCount: current && current.options ? current.options.length : 0,
          fmtLabel: label.slice(0, 20),
          docSelectedIdx: curDoc ? curDoc.selectedIndex : -1,
          docOptCount: curDoc && curDoc.options ? curDoc.options.length : 0,
          docIsLetter: Boolean(docOpt && /函/.test(String(docOpt.textContent || ''))),
        });
      }
      return ok ? '' : `無法確認文稿及列印格式為「${kind}」（目前為「${label || '未選'}」），已改為紅框停手。`;
    };
    // 若 preview.htm 非同步初始化在切換後又把文稿／格式拉回預設值，先自動補切一次再複驗（並重測頁數！）
    if (!mismatchReason && checkFormat()) {
      logRunStep('print_format_retry');
      let retrySwitched = false;
      const beforeRetryPage = detectPreviewPageCount(pdoc, preview.win);
      const retrySels = locatePreviewSelects(pdoc);
      if (retrySels.docSelect) {
        const curDocOpt = retrySels.docSelect.options[retrySels.docSelect.selectedIndex];
        if (!curDocOpt || String(curDocOpt.textContent || '').trim() !== chosenDoc) {
          selectLastMatchingOption(retrySels.docSelect, matchDocOption(docKind, strictSignDoc));
          retrySwitched = true;
          await sleep(320);
          await waitFor(() => {
            const fs = locatePreviewSelects(pdoc).formatSelect;
            const retryHasMemo = Boolean(fs && fs.options && [...fs.options].some((o) => String(o.textContent || o.label || '').trim() === '便簽'));
            return Boolean(fs && fs.options && [...fs.options].some((o) => matchFormatOption(kind, chosenDoc, retryHasMemo)(String(o.textContent || o.label || '').trim())));
          }, 2000, 120, opts);
          await sleep(160);
        }
      }
      const retryFmt = locatePreviewSelects(pdoc).formatSelect;
      if (retryFmt) {
        const retryHasMemo = Boolean(retryFmt.options && [...retryFmt.options].some((o) => String(o.textContent || o.label || '').trim() === '便簽'));
        const retryHit = selectOptionByMatcher(retryFmt, matchFormatOption(kind, chosenDoc, retryHasMemo));
        if (retryHit) {
          chosenFormat = retryHit.text;
          retrySwitched = true;
          await sleep(360);
        }
      }
      if (retrySwitched) {
        pageDetail = await waitForStablePageCount(pdoc, preview.win, {
          changed: true,
          openedPreviewByUs,
          pageBeforeSwitch: beforeRetryPage,
          opts,
        });
        pageCount = verifiedPageCount(pageDetail);
      }
    }
    logRunStep('print_page_detect', {
      before: pageBeforeSwitch,
      final: pageCount,
      fromText: pageDetail.fromText,
      fromSelect: pageDetail.fromSelect,
      fromChild: pageDetail.fromChild,
      agree: pageDetail.agree,
      childLoading: pageDetail.childLoading,
      changed: docChanged || fmtChanged,
    });
    if (!mismatchReason) mismatchReason = checkFormat();

    // 3A. 實機規則：「函（有受文者）」必須走「特殊列印（UpdateDoc(OnPrintEx) → preview_printoption.htm）」才能印出受文者；
    //     若無法確認已切妥「函」格式（mismatchReason），一律直接停在預覽視窗警告，絕不可往下掉進一般列印印成「函稿」！
    //     「簽」與「函稿（供核批）」則直接走一般「列印（OnPrint() → printer.htm）」。
    checkDocument();
    if (kind === '函' && !hasSpecialPrintTrigger(preview) && !mismatchReason) {
      mismatchReason = '找不到特殊列印入口，已停止列印。';
    }
    if (kind === '函' || mismatchReason) {
      if (mismatchReason) {
        const fmtNow = locatePreviewSelects(pdoc).formatSelect || findSpecialPrintButton(pdoc);
        highlightFinalButton(pdoc, fmtNow, `⚠️ ${mismatchReason}`);
        logRunStep('print_finish', { specialPrint: kind === '函', blockedByMismatch: true });
        return {
          ok: true,
          pausedAtConfirm: true,
          autoClickedOk: false,
          specialPrint: kind === '函',
          pageCount,
          forcedStopReason: mismatchReason,
          issues: [{ field: '列印', reason: mismatchReason }],
          runLog: lastRunLog,
          summary: mismatchReason,
        };
      }
      const specialDlg = await triggerPreviewSpecialPrint(preview, opts.rootWin, opts);
      logRunStep('print_special_open', { opened: Boolean(specialDlg) });
      checkDocument();
      if (specialDlg) {
        await waitFor(
          () => specialDlg.doc.querySelector('input[onclick*="OnPrint"]')
            || [...specialDlg.doc.querySelectorAll('input[type="button"]')].find((b) => String(b.value || '').trim() === '列印'),
          3000,
          120,
          opts
        );
        const spPrintBtn = specialDlg.doc.querySelector('input[onclick*="OnPrint"]')
          || [...specialDlg.doc.querySelectorAll('input[type="button"]')].find((b) => String(b.value || '').trim() === '列印');
        checkDocument();
        const changed = checkFormat();
        if (changed || !spPrintBtn || spPrintBtn.disabled) throw new Error(changed || '特殊列印未就緒，請重新預覽。');
        highlightFinalButton(
          specialDlg.doc,
          spPrintBtn,
          `🔒 已切至「${chosenDoc || '函'}／函」並開啟「特殊列印」，請勾選受文者後親自點擊紅框「列印」。`
        );
        logRunStep('print_finish', { specialPrint: true, pausedAtConfirm: true, hasSpBtn: Boolean(spPrintBtn) });
        return {
          ok: true,
          pausedAtConfirm: true,
          autoClickedOk: false,
          specialPrint: true,
          pageCount,
          issues: [],
          runLog: lastRunLog,
          summary: `文稿「${chosenDoc || '函'}」・格式「函」→ 已開啟特殊列印（請勾選受文者後按列印）`,
        };
      }
      const spBtn = findSpecialPrintButton(pdoc);
      const spWarn = `已切至「${chosenDoc || '函'}／函」，但未能自動開啟特殊列印視窗，請點上方「選項 → 特殊列印」以印出受文者。`;
      highlightFinalButton(pdoc, spBtn, `⚠️ ${spWarn}`);
      logRunStep('print_finish', { specialPrint: true, opened: false });
      return {
        ok: true,
        pausedAtConfirm: true,
        autoClickedOk: false,
        specialPrint: true,
        pageCount,
        forcedStopReason: spWarn,
        issues: [{ field: '特殊列印', reason: spWarn }],
        runLog: lastRunLog,
        summary: spWarn,
      };
    }

    // 3B. 一般列印（「簽」與「函稿」）：觸發「直接列印」開啟 printer.htm（優先直接呼叫 OnPrint()）
    let printer = await triggerPreviewDirectPrint(preview, opts.rootWin, opts);
    logRunStep('print_direct_open', { opened: Boolean(printer), pageCount, hasMismatch: Boolean(mismatchReason) });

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
      logRunStep('print_finish', { openedPrinter: false, hasMismatch: Boolean(mismatchReason) });
      return {
        ok: true,
        pausedAtConfirm: true,
        autoClickedOk: false,
        pageCount,
        forcedStopReason: mismatchReason,
        issues: [{ field: '列印', reason: mismatchReason || '未能自動彈出印表機視窗，請手動點上方列印' }],
        runLog: lastRunLog,
        summary: mismatchReason || `已切換至「${chosenDoc || kind}／${chosenFormat || kind}」（請手動點上方列印）`,
      };
    }

    const finalRes = await applyPrinterPreferencesAndPrint(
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
    const printIssues = [];
    if (finalRes.forcedStopReason) printIssues.push({ field: '列印', reason: finalRes.forcedStopReason });
    else if (finalRes.printerMissing) printIssues.push({ field: '印表機', reason: '未命中指定印表機關鍵字' });
    logRunStep('print_finish', {
      autoClickedOk: Boolean(finalRes.autoClickedOk),
      pausedAtConfirm: Boolean(finalRes.pausedAtConfirm),
      issueCount: printIssues.length,
    });
    return { ...finalRes, issues: printIssues, runLog: lastRunLog };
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
    if (numbers.size === 1) return [...numbers][0];
    // 備援：若尚未讀到 #tempStorage，嘗試從 Main2.aspx 標題列「文號:1150001234」或「[1150001234]」擷取
    try {
      const main = findLatestFrame(/\/file_system\/docnet\/module\/Main2\.aspx$/i, null, rootWin);
      const txt = String((main && main.doc && main.doc.body && main.doc.body.textContent) || '');
      const m = txt.match(/文號\s*[:：]\s*(\d{9,11})/) || txt.match(/\[(\d{9,11})\]/);
      if (m && m[1]) return m[1];
    } catch (e) { /* ignore */ }
    return '';
  }

  function createDocumentGuard(opts, kind, subKind) {
    let locked = opts.expectedDocNumber || readDocNumber(opts.rootWin);
    return () => {
      assertNotAborted(opts);
      assertSafeNoPin(opts.rootWin);
      const current = readDocNumber(opts.rootWin);
      if (locked && locked !== current) throw new Error('文號變更或無法再確認，已停止，請核對已填欄位。');
      locked = current;
      const detected = kind && detectCurrentDocKind(opts.rootWin);
      if (detected && detected !== kind) throw new Error('文稿種類不符，請切換至正確的簽或函編輯頁。');
      if (subKind && kind === '簽') {
        const tplName = detectCurrentTemplateName(opts.rootWin);
        if (tplName && tplName !== subKind) {
          throw new Error(`文稿子類不符（目前為「${tplName}」，目標為「${subKind}」），請切換至正確文稿。`);
        }
      }
    };
  }

  function detectCurrentTemplateName(rootWin) {
    const main = findLatestFrame(/\/file_system\/docnet\/module\/Main2\.aspx$/i, null, rootWin);
    const mainText = String((main && main.doc && main.doc.body && main.doc.body.textContent) || '');
    const m = mainText.match(/範本檔\s*[:：]\s*([^\s]{1,16})/);
    if (m) {
      const raw = m[1];
      if (/便簽/.test(raw) && !/函/.test(raw)) return '便簽';
      if (/簽/.test(raw) && !/函/.test(raw)) return '簽';
      if (/函|書函/.test(raw)) return '函';
    }
    return '';
  }

  function detectCurrentDocKind(rootWin) {
    const tplName = detectCurrentTemplateName(rootWin);
    if (tplName) return (tplName === '簽' || tplName === '便簽') ? '簽' : '函';

    const docForm = findLatestFrame(/\/file_system\/docnet\/frame\/DocForm\.htm$/i, null, rootWin);
    if (docForm) {
      const labels = [...docForm.doc.querySelectorAll('span[name="label"]')].map((e) => String(e.textContent || ''));
      if (labels.some((t) => /受文者|發文字號|正本/.test(t))) return '函';
      if (labels.some((t) => /敬陳|擬辦方式/.test(t))) return '簽';
    }
    return '';
  }

  function isCurrentDocMatching(rootWin, targetSubKind) {
    const tplName = detectCurrentTemplateName(rootWin);
    if (targetSubKind === '便簽') return tplName === '便簽';
    if (targetSubKind === '簽') return tplName ? tplName === '簽' : detectCurrentDocKind(rootWin) === '簽';
    return detectCurrentDocKind(rootWin) === '函';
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

  function detectWorkspaceState(rootWin) {
    let docNumber = '';
    try { docNumber = readDocNumber(rootWin); } catch (e) { docNumber = ''; }
    const docKind = detectCurrentDocKind(rootWin);
    const tplName = detectCurrentTemplateName(rootWin);
    const hasPreviewDialog = !!findLatestFrame(/\/file_system\/docnet\/dialog\/preview\.htm$/i, null, rootWin);
    const hasPrinterDialog = !!findLatestFrame(/\/file_system\/docnet\/dialog\/printer\.htm$/i, null, rootWin);
    const hasPrjDocList = !!findLatestFrame(/\/file_system\/docnet\/dialog\/prjdoclist_edit\.htm$/i, null, rootWin);
    const hasNewFileDialog = !!findLatestFrame(/\/file_system\/docnet\/dialog\/files_dlg_(newfile|newprj)\.htm$/i, null, rootWin);
    const main = findLatestFrame(/\/file_system\/docnet\/module\/Main2\.aspx$/i, null, rootWin);
    const docForm = findLatestFrame(/\/file_system\/docnet\/frame\/DocForm\.htm$/i, null, rootWin);
    const hasDocForm = !!(docForm && docForm.doc && docForm.doc.querySelectorAll('span[name="label"]').length > 0);
    const hasPreviewFrame = !!findLatestFrame(/\/file_system\/docnet\/frame\/PreviewDoc\.htm$/i, null, rootWin);

    let location = 'unknown';
    let label = '未偵測到公文';
    if (hasPrinterDialog) {
      location = 'printer';
      label = '列印設定中';
    } else if (hasPreviewDialog) {
      location = 'preview_dialog';
      label = '列印預覽中';
    } else if (docKind === '簽') {
      location = 'sign_edit';
      label = tplName === '便簽' ? '便簽編輯' : '簽編輯';
    } else if (docKind === '函') {
      location = 'letter_edit';
      label = '函編輯';
    } else if (hasPreviewFrame) {
      location = 'preview';
      label = '預覽模式';
    } else if (main) {
      location = 'incoming';
      label = '來文／檢視';
    }

    return {
      location,
      label,
      docKind,
      docNumber,
      hasDocForm,
      hasPreviewDialog,
      hasPrinterDialog,
      hasPrjDocList,
      hasNewFileDialog,
    };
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
    const workspaceState = detectWorkspaceState(rootWin);
    const detectedKind = workspaceState.docKind;
    return {
      pinGuard: Boolean(detectPinOrPasswordGuard(rootWin)),
      frameCount: frames.length,
      paths,
      docFormLabels: labels,
      detectedKind,
      workspaceState,
      hasJdoc,
      hasPreview,
      hasPrinter,
      openDialogs: inspectOpenDialogs(frames),
      paraApis: listSafeEditorApis(paraFrame, 'para'),
      jdocApis: listSafeEditorApis(jdocFrame, 'jdoc'),
      lastFillTrace,
      lastRunLog,
      docState: snapshotDocStateSafe(rootWin),
    };
  }

  // ---------- 綜合執行入口（依 docKind 嚴格區分簽與函，支援自動導航切換，互不干擾） ----------
  async function runFillAll(job, opts = {}) {
    assertSafeNoPin(opts.rootWin);
    if (opts.expectedDocNumber) createDocumentGuard(opts)();
    resetRunLog('runFillAll', {
      docKind: job && job.docKind,
      forceCreateNew: Boolean(job && job.forceCreateNew),
      state: snapshotDocStateSafe(opts.rootWin),
    });
    const done = [];
    const skipped = [];
    let clipboardFallbackText = '';
    let bodyTrace = [];

    if (!['簽', '函', '函稿'].includes(job?.docKind)) throw new Error('請指定簽或函。');
    const targetKind = job.docKind === '簽' ? '簽' : '函';
    const targetSubKind = targetKind === '簽' && /便簽/.test(String(job.newDocKeyword || '')) ? '便簽' : targetKind;
    const baseCheck = createDocumentGuard(opts);
    baseCheck();

    // 若指定「新增一份」模式（forceCreateNew），一律保留舊稿並自動新增一份新的簽／便簽／函後直接接續寫入
    if (job.forceCreateNew) {
      const newRes = await openNewDocDialog(job.newDocKeyword || targetSubKind, {
        ...opts,
        targetKind: targetSubKind,
        autoConfirm: true,
        forceCreateNew: true,
        checkDocument: baseCheck,
      });
      if (newRes && newRes.created && !newRes.pausedAtConfirm) {
        done.push(newRes.summary || `已自動新增「${targetSubKind}」`);
      } else {
        return {
          ok: true,
          pausedAtConfirm: true,
          openedNewDoc: true,
          autoUploaded: false,
          done,
          skipped,
          summary: (newRes && newRes.summary) || `已開啟新增樣板視窗，請挑選「${targetSubKind}」後繼續。`,
        };
      }
    } else if (!isCurrentDocMatching(opts.rootWin, targetSubKind) && job.autoNavigate !== false) {
      // 覆蓋現有模式：尚未停在目標文稿時，先嘗試切換至既有簽／便簽／函；若本案尚無則自動新增（絕不清除舊稿）
      const hasNavContext = !!(
        findLatestFrame(/\/file_system\/docnet\/frame\/DocTree\.htm$/i, null, opts.rootWin)
        || findLatestFrame(/\/file_system\/docnet\/dialog\/prjdoclist_edit\.htm$/i, null, opts.rootWin)
      );
      if (hasNavContext) {
        const navRes = await switchToDocKind(targetSubKind, {
          ...opts,
          checkDocument: baseCheck,
          keepPrjListOpen: Boolean(job.autoCreateOnMissing),
        });
        if (navRes && navRes.ok && navRes.switched) {
          done.push(navRes.summary || `自動切換至「${targetSubKind}」`);
        } else if (navRes && navRes.missingDocKind && job.autoCreateOnMissing) {
          const newRes = await openNewDocDialog(job.newDocKeyword || targetSubKind, {
            ...opts,
            targetKind: targetSubKind,
            autoConfirm: true,
            checkDocument: baseCheck,
          });
          if (newRes && newRes.created && !newRes.pausedAtConfirm) {
            done.push(newRes.summary || `已自動新增「${targetSubKind}」`);
          } else {
            return {
              ok: true,
              pausedAtConfirm: true,
              openedNewDoc: true,
              autoUploaded: false,
              done,
              skipped,
              summary: (newRes && newRes.summary) || `本案尚無「${targetSubKind}」，已開啟新增樣板視窗請手動挑選。`,
            };
          }
        }
      }
    }

    const check = createDocumentGuard(opts, targetKind, targetSubKind);
    const issues = [];
    const BENIGN_SKIP_RE = /^(?:範本未填|未填檔號|未填內文|未啟用發文日期|已設定略過發文日期)/;
    const runStep = async (name, fn) => {
      check();
      logRunStep(`step_begin:${name}`);
      const r = await fn();
      check();
      if (r && r.skipped) {
        const reason = String(r.reason || '略過');
        logRunStep(`step_skip:${name}`, { reason });
        skipped.push(`${name}（${reason}）`);
        if (!BENIGN_SKIP_RE.test(reason)) {
          issues.push({ field: name, reason });
        }
      } else if (r && r.ok) {
        logRunStep(`step_ok:${name}`, { fallbackClipboard: Boolean(r.fallbackClipboard) });
        done.push(r.summary || name);
        if (r.fallbackClipboard && r.text) {
          clipboardFallbackText = r.text;
          issues.push({ field: name, reason: '原生寫入未生效，已改放剪貼簿供 Ctrl+V 貼上' });
        }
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
      await runStep('發文日期', () => fillDocDate(job, batchOpts));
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

    // 執行結束自動檢查：核對文稿種類是否仍與目標一致（純結構比對，不含公文內容）
    const finalDocKind = detectCurrentDocKind(opts.rootWin);
    const finalTplName = detectCurrentTemplateName(opts.rootWin);
    if (finalDocKind && finalDocKind !== targetKind) {
      issues.push({ field: '文稿種類', reason: `填完後畫面偵測為「${finalTplName || finalDocKind}」，與目標「${targetSubKind}」不符` });
    } else if (finalTplName && targetKind === '簽' && finalTplName !== targetSubKind) {
      issues.push({ field: '文稿種類', reason: `填完後畫面偵測為「${finalTplName}」，與目標「${targetSubKind}」不符` });
    }
    const finalSnap = snapshotDocStateSafe(opts.rootWin);
    logRunStep('fill_self_check', { doneCount: done.length, skippedCount: skipped.length, issueCount: issues.length });

    return {
      ok: true,
      pausedAtConfirm: true,
      autoUploaded: false,
      done,
      skipped,
      issues,
      clipboardFallbackText,
      trace: bodyTrace,
      runLog: lastRunLog,
      snapshot: finalSnap,
    };
  }

  // ---------- 4. 編輯頁點「✓ 下一筆」透過同源 window.opener 直接觸發清單頁開啟下一筆公文 ----------
  function openNextDocViaOpener(docNumber, rootWin = (IS_BROWSER ? window : null)) {
    const target = String(docNumber || '').trim();
    resetRunLog('OPEN_NEXT_DOC', { hasTarget: Boolean(target) });
    if (!target) {
      return { ok: false, fallbackToList: true, reason: '未指定下一筆公文文號', runLog: lastRunLog };
    }
    const selfPin = detectPinOrPasswordGuard(rootWin);
    if (selfPin) {
      logRunStep('open_next_pin_self');
      return { ok: false, pinGuard: true, error: selfPin, runLog: lastRunLog };
    }
    let opener = null;
    try {
      opener = rootWin && rootWin.opener;
    } catch (e) { opener = null; }
    if (!opener || opener.closed) {
      logRunStep('open_next_no_opener');
      return { ok: false, fallbackToList: true, reason: '找不到原公文清單分頁（可能已關閉或手動開啟此頁）', runLog: lastRunLog };
    }
    let openerDoc = null;
    try {
      openerDoc = opener.document;
    } catch (e) { openerDoc = null; }
    if (!openerDoc) {
      logRunStep('open_next_opener_inaccessible');
      return { ok: false, fallbackToList: true, reason: '原清單分頁已離開公文系統，請切回清單頁接續', runLog: lastRunLog };
    }
    const openerPin = detectPinOrPasswordGuard(opener);
    if (openerPin) {
      logRunStep('open_next_pin_opener');
      return { ok: false, pinGuard: true, error: openerPin, runLog: lastRunLog };
    }

    const gridEl = openerDoc.getElementById('ToDoGrid')
      || (openerDoc.querySelector && openerDoc.querySelector('[data-role="grid"], .k-grid'));
    if (!gridEl) {
      logRunStep('open_next_no_grid');
      return { ok: false, fallbackToList: true, reason: '原分頁目前不在公文清單畫面，請切回清單頁點「▶ 繼續」', runLog: lastRunLog };
    }

    let grid = null;
    try {
      const $ = opener.jQuery || opener.$;
      if ($ && typeof $(gridEl).data === 'function') grid = $(gridEl).data('kendoGrid') || null;
    } catch (e) { grid = null; }

    const contentTable = (gridEl.querySelector && (
      gridEl.querySelector('.k-grid-content table')
      || gridEl.querySelector('tbody')?.closest?.('table')
    )) || gridEl;
    const rows = [...(contentTable.querySelectorAll ? contentTable.querySelectorAll('tbody tr[data-uid], tbody tr.k-master-row, tbody tr') : [])];
    let matchedLink = null;
    for (const tr of rows) {
      if (tr.classList && (tr.classList.contains('k-grouping-row') || tr.classList.contains('k-detail-row'))) continue;
      let rowDocNo = '';
      if (grid && typeof grid.dataItem === 'function') {
        try {
          const di = grid.dataItem(tr);
          if (di && di.DocNumber != null) rowDocNo = String(di.DocNumber).trim();
        } catch (e) { /* ignore */ }
      }
      const link = tr.querySelector && tr.querySelector('a[data-speed-id="docNumber"]');
      if (!rowDocNo && link) rowDocNo = String(link.textContent || '').trim();
      if (rowDocNo === target) {
        matchedLink = link || null;
        break;
      }
    }

    if (!matchedLink) {
      logRunStep('open_next_row_not_found', { scannedRows: rows.length });
      return {
        ok: false,
        fallbackToList: true,
        reason: `原清單頁目前頁碼找不到文號 ${target}（可能位於其他分頁或已移出），請切回清單頁確認後按「▶ 繼續」。`,
        runLog: lastRunLog,
      };
    }

    try {
      matchedLink.click();
      logRunStep('open_next_clicked', { ok: true });
      return { ok: true, openedDocNumber: target, summary: `已觸發清單頁開啟下一筆文號 ${target}`, runLog: lastRunLog };
    } catch (err) {
      logRunStep('open_next_click_error');
      return { ok: false, fallbackToList: true, reason: `無法從編輯頁直接開啟下一筆（${(err && err.message) || err}），請切回清單頁按「▶ 繼續」。`, runLog: lastRunLog };
    }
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
          const out = { ...(res || {}) };
          if (type !== 'GW_DOCNET_REQ_INSPECT') {
            const pinNow = detectPinOrPasswordGuard(window);
            const dataPin = Boolean(out.data && out.data.pinGuard);
            const errStr = String(out.error || (out.data && out.data.error) || '');
            if (pinNow || out.pinGuard || dataPin || /PIN|憑證|HiPKI|密碼|讀卡機/i.test(errStr)) {
              out.ok = false;
              out.pinGuard = true;
              out.error = pinNow || errStr || '偵測到憑證簽章視窗，已依安全護欄中止自動作業。';
            }
          }
          window.postMessage({ type: 'GW_DOCNET_RES', reqId, ...out }, targetOrigin);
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
            result = await runFillAll(payload || {}, { rootWin: window, runToken, expectedDocNumber: payload?.expectedDocNumber });
          } else if (type === 'GW_DOCNET_REQ_FILL_FIELD') {
            const field = payload && payload.field;
            const job = (payload && payload.job) || {};
            const singleOpts = { rootWin: window, stopOnDialog: true, runToken };
            singleOpts.checkDocument = createDocumentGuard(singleOpts);
            singleOpts.checkDocument();
            if (field === 'fileNo') result = await fillFileNo(job, singleOpts);
            else if (field === 'level') result = await fillLevel(job, singleOpts);
            else if (field === 'docNo') result = await fillDocNo(job, singleOpts);
            else if (field === 'docDate') result = await fillDocDate(job, singleOpts);
            else if (field === 'recipients') result = await fillRecipients(job, singleOpts);
            else if (field === 'attachment') result = await fillAttachment(job, singleOpts);
            else if (field === 'body') result = await fillBody(job, singleOpts);
            else if (field === 'newDoc') result = await openNewDocDialog(job.docKind, { ...singleOpts, targetKind: job.targetKind });
            else throw new Error(`不支援的單項欄位動作：${field}`);
          } else if (type === 'GW_DOCNET_REQ_SWITCH_DOC') {
            result = await switchToDocKind(payload && payload.targetKind, { rootWin: window, runToken });
          } else if (type === 'GW_DOCNET_REQ_PRINT') {
            result = await preparePrint(payload && payload.targetKind, payload && payload.printPrefs, { rootWin: window, runToken, expectedDocNumber: payload?.expectedDocNumber });
          } else if (type === 'GW_DOCNET_REQ_OPEN_NEXT_DOC') {
            result = openNextDocViaOpener(payload && payload.docNumber, window);
          } else {
            throw new Error(`未知指令：${type}`);
          }
          reply({ ok: true, data: result, runLog: lastRunLog });
        } catch (err) {
          const errMsg = String(err && err.message || err);
          const isPin = Boolean((err && err.pinGuard) || detectPinOrPasswordGuard(window) || /PIN|憑證|HiPKI|密碼|讀卡機/i.test(errMsg));
          logRunStep('error', { errType: String((err && err.name) || 'Error'), pinGuard: isPin, state: snapshotDocStateSafe(window) });
          try {
            if (typeof console !== 'undefined' && console.info) {
              console.info('[GW_RUN_LOG]', JSON.stringify(lastRunLog));
            }
          } catch (e) { /* ignore */ }
          reply({ ok: false, pinGuard: isPin, error: errMsg, runLog: lastRunLog, snapshot: snapshotDocStateSafe(window) });
        } finally {
          busy = false;
          activeReqId = '';
        }
      });

      window.postMessage({ type: 'GW_DOCNET_MAIN_READY' }, targetOrigin);
    }
  }

  const exported = {
    isEdmsEditorPath,
    splitCaseDocNumber,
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
    fillDocDate,
    parseDocDateParts,
    fillRecipients,
    fillAttachment,
    buildDocnetParaXml,
    fillBody,
    readDocNumber,
    detectCurrentDocKind,
    detectWorkspaceState,
    switchToDocKind,
    openNewDocDialog,
    preparePrint,
    openNextDocViaOpener,
    runFillAll,
    inspectOpenDialogs,
    inspectWorkspace,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
