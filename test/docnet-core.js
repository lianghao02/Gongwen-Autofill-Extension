'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const extDir = path.join(__dirname, '..', 'extension');
const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
const store = require('../extension/sign-templates.js');
const docnet = require('../extension/edms-main.js');
const speed30 = require('../extension/odis-main.js');

// 1. manifest.json 最小權限與網域鎖定驗證
{
  assert.deepStrictEqual(manifest.permissions, ['storage'], 'permissions 應收斂為僅 storage');
  assert.strictEqual(manifest.host_permissions, undefined, '不應宣告多餘的 host_permissions（僅由 content_scripts 鎖定）');
  for (const cs of manifest.content_scripts) {
    for (const m of cs.matches) {
      assert.ok(m.startsWith('https://edoc.tnpd.gov.tw/'), `不允許外部網域 match: ${m}`);
    }
    for (const jsFile of cs.js) {
      assert.ok(fs.existsSync(path.join(extDir, jsFile)), `缺少腳本檔案: ${jsFile}`);
    }
  }
}

// 舊設定與匯入偏好皆限制為支援的字級和寬度。
{
  const prefs = raw => store.normalizeConfig({ panelPrefs: raw }).panelPrefs;
  assert.deepStrictEqual(prefs(), { fontSize: 'standard', width: 'standard' });
  assert.deepStrictEqual(prefs({ fontSize: 'toString', width: '100vw' }), prefs());
  assert.deepStrictEqual(store.panelStyle(prefs({ fontSize: 'large', width: 'wide' })), { fontSize: '16px', width: '480px' });
  assert.deepStrictEqual(store.panelStyle(prefs({ fontSize: 'small', width: 'compact' })), { fontSize: '12px', width: '344px' });
  assert.strictEqual(store.validateImportConfig({ panelPrefs: { width: 'wide' } }).isPartial, true);
  assert.strictEqual(store.validateImportConfig({ panelPrefs: [] }).ok, false);
  assert.strictEqual(store.printRule('simplex'), '固定單面');
  assert.strictEqual(store.printRule('duplex'), '固定雙面');
  assert.match(store.printRule('auto'), /1 頁單面.*2 頁以上雙面/);
}

// 2. 多組範本資料層與純本機變數展開驗證
{
  const cfg = store.normalizeConfig({
    profile: { unit: '資訊室', title: '巡官' },
    templates: [
      {
        label: '常用函稿',
        docKind: '函稿',
        fileNo: '019/02',
        keepYears: '5',
        recipientsTo: '第一分局、第二分局',
        recipientsCc: '督察室',
        body: '{民國年}年{單位}{職稱}測試（{今日斜線}）',
      },
    ],
    printPrefs: { printerKeyword: 'SHARP', duplex: true, stopBeforeConfirm: false },
    extensionPrefs: { defaultDays: 14, reasons: ['測試專案管制申請原因'], stopBeforeConfirm: false },
  });

  assert.strictEqual(cfg.conservativeGuard, true);
  assert.strictEqual(cfg.printPrefs.duplexMode, 'auto', '預設列印應採依頁數自動單／雙面');
  assert.strictEqual(cfg.printPrefs.autoPrint, true, '預設列印應啟用自動送印');
  assert.strictEqual(cfg.extensionPrefs.stopBeforeConfirm, true, '專案管制申請最保守停手護欄不可關閉');
  assert.deepStrictEqual(store.splitFileNo('', '', '', '210299'), { year: '', cls: '210299', caseNo: '' });
  assert.deepStrictEqual(store.splitFileNo('115', '210299', '01', ''), { year: '115', cls: '210299', caseNo: '01' });
  assert.deepStrictEqual(store.splitRecipients('第一分局、第二分局, 第三分局'), ['第一分局', '第二分局', '第三分局']);

  const rendered = store.renderTemplateText(cfg.templates[0].body, cfg.profile, new Date(2026, 11, 23));
  assert.strictEqual(rendered, '115年資訊室巡官測試（115/12/23）');

  // 2B. 匯入格式驗證與清空範本不偷偷復活預設值
  assert.strictEqual(store.validateImportConfig({}).ok, false, '空物件必須被匯入檢核擋下');
  assert.strictEqual(store.validateImportConfig([]).ok, false, '陣列必須被匯入檢核擋下');
  assert.strictEqual(store.validateImportConfig({ templates: [{ label: '測試' }] }).ok, true);
  assert.strictEqual(store.normalizeConfig({ templates: [] }).templates.length, 0, '明確清空範本時不應偷偷還原預設範例');
  assert.strictEqual(speed30.parseRocSlashToDate('115/02/31'), null, '無效日曆日期（2月31日）必須回傳 null');
}

// 3. 輕量 DOM Stub 工具（模擬 DocNet 多層同源 iframe）
function makeEl(tag, opts = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    id: opts.id || '',
    name: opts.name || '',
    type: opts.type || '',
    value: opts.value || '',
    checked: !!opts.checked,
    textContent: opts.text || '',
    options: opts.options || [],
    selectedIndex: opts.selectedIndex != null ? opts.selectedIndex : (opts.options && opts.options.length ? 0 : -1),
    style: {},
    attrs: opts.attrs || {},
    clicks: 0,
    events: [],
    ownerDocument: null,
    getClientRects() { return [{ width: 100, height: 24 }]; },
    getAttribute(k) { return this.attrs[k] || ''; },
    focus() {},
    scrollIntoView() {},
    dispatchEvent(ev) { this.events.push(ev.type); return true; },
    click() {
      this.clicks += 1;
      if (this.type === 'checkbox') this.checked = !this.checked;
      if (typeof opts.onClick === 'function') opts.onClick(this);
    },
  };
  return el;
}

function makeDoc(elements, title = '') {
  const byId = new Map();
  const doc = {
    title,
    body: { appendChild() {}, textContent: '' },
    defaultView: {
      Event: class FakeEvent { constructor(type) { this.type = type; } },
      getComputedStyle() { return { display: 'block', visibility: 'visible', opacity: '1' }; },
    },
    getElementById(id) { return byId.get(id) || null; },
    createElement(tag) {
      const n = makeEl(tag);
      n.ownerDocument = doc;
      return n;
    },
    querySelectorAll(sel) {
      return elements.filter((el) => {
        if (sel.includes('input[type="password"]')) return el.tagName === 'INPUT' && el.type === 'password';
        if (sel === 'select') return el.tagName === 'SELECT';
        if (sel.includes('span[name="label"]')) return el.tagName === 'SPAN' && el.name === 'label';
        if (sel.includes('#elmSwitchMode')) return !!el.attrs['data-switch'];
        if (sel.includes('#elmDocMenu')) return !!el.attrs['data-menu'];
        if (sel.includes('input[type="button"]')) return el.tagName === 'INPUT' && el.type === 'button';
        if (sel.includes('#ctlPrintTR')) return el.id === 'directPrintBtn';
        if (sel.includes('input[onclick*="OnOK"]')) return /OnOK/.test(el.attrs.onclick || '');
        if (sel.includes('input[onclick*="DoMultipleAddnew"]')) return /DoMultipleAddnew/.test(el.attrs.onclick || '');
        if (sel === 'input, select, textarea, button') return ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(el.tagName);
        if (sel === 'a, span, td, div, label') return ['A', 'SPAN', 'TD', 'DIV', 'LABEL'].includes(el.tagName);
        return false;
      });
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
  };
  for (const el of elements) {
    el.ownerDocument = doc;
    if (el.id) byId.set(el.id, el);
  }
  return doc;
}

function makeFrame(pathname, doc, childFrames = []) {
  return {
    location: { pathname },
    document: doc,
    frames: childFrames,
  };
}

(async () => {
  // 相容舊版函稿、每組只設一個預設範本，匯入舊偏好時尊重手動確認。
  const cfg = store.normalizeConfig({ templates: [
    { docKind: '簽', isDefault: true },
    { docKind: '函稿', isDefault: true, newDocKeyword: ' 函(稿) ' },
    { docKind: '函', isDefault: true },
  ] });
  assert.deepStrictEqual(cfg.templates.map(t => t.isDefault), [true, true, false]);
  assert.deepStrictEqual(cfg.templates.map(t => t.docKind), ['簽', '函', '函']);
  assert.deepStrictEqual(store.normalizePrintPrefs({ defaultTargets: ['函稿', '函'] }).defaultTargets, ['函稿', '函']);
  assert.strictEqual(cfg.templates[1].newDocKeyword, '函(稿)');
  assert.strictEqual(store.validateImportConfig({ profile: {}, templates: {} }).ok, false);
  const partial = store.mergePrintPrefs({ autoPrint: true, duplexMode: 'auto', printerKeyword: 'Office' },
    { stopBeforeConfirm: true, duplex: false });
  assert.strictEqual(partial.autoPrint, false);
  assert.strictEqual(partial.duplexMode, 'simplex');
  assert.strictEqual(partial.printerKeyword, 'Office');
  await assert.rejects(store.saveConfig({ templates: Array(201).fill({}) }), /上限/);

  {
    const makeMeta = n => JSON.stringify({ data: JSON.stringify({ EditorKeyInfo: { DocNumber: n } }) });
    const meta = makeEl('input', { id: 'tempStorage', value: makeMeta('001') });
    const main = makeFrame('/file_system/docnet/module/Main2.aspx', makeDoc([]));
    const rootWin = makeFrame('/EIC', makeDoc([meta]), [main]);
    main.document.body.textContent = '範本檔：函稿';
    await assert.rejects(docnet.runFillAll({ docKind: '簽' }, { rootWin }), /文稿種類不符/);
    main.document.body.textContent = '';
    const kw = makeEl('input', { id: 'rDesc_Inp' });
    const search = makeEl('input', { type: 'button' });
    const ok = makeEl('input', { type: 'button', attrs: { onclick: 'OnOK()' } });
    const dialog = makeDoc([kw, search, ok]);
    dialog.querySelector = sel => sel.includes('rDo_FD_Search') ? search : ok;
    const create = makeEl('input', { type: 'button', value: '創簽稿', onClick() {
      main.frames.push(makeFrame('/file_system/docnet/dialog/files_dlg_newprj.htm', dialog));
    } });
    main.document = makeDoc([create]);
    await docnet.openNewDocDialog('簽(無稿)', { rootWin });
    assert.strictEqual(kw.value, '簽(無稿)');
    assert.strictEqual(search.clicks, 1);
    assert.strictEqual(ok.clicks, 0);
    kw.dispatchEvent = () => { meta.value = makeMeta('002'); };
    await assert.rejects(docnet.openNewDocDialog('函', { rootWin }), /文號變更/);
    assert.strictEqual(search.clicks, 1);
    assert.strictEqual(create.clicks, 1);
    assert.strictEqual(ok.clicks, 0);
  }
  // 單欄訊息的兩段輪詢都要在收到 ABORT 後退出，不等待原本的 4–5 秒。
  {
    const win = makeFrame('/EIC', makeDoc([]));
    win.location.origin = 'https://fixture.test';
    let receive;
    let reply;
    win.addEventListener = (type, fn) => { if (type === 'message') receive = fn; };
    win.postMessage = msg => { if (msg.type === 'GW_DOCNET_RES') reply = msg; };
    require('node:vm').runInNewContext(fs.readFileSync(path.join(extDir, 'edms-main.js'), 'utf8'),
      { window: win, document: win.document, setTimeout });
    const send = data => receive({ source: win, origin: win.location.origin, data });
    const form = makeDoc([makeEl('span', { name: 'label', text: '受文者' })]);
    const blank = makeDoc([]);
    for (const [reqId, child] of [
      ['opening', makeFrame('/file_system/docnet/frame/DocForm.htm', form)],
      ['loading', makeFrame('/file_system/docnet/instance/acceptersx.htm', blank)],
    ]) {
      win.frames = [child];
      const start = Date.now();
      const task = send({ type: 'GW_DOCNET_REQ_FILL_FIELD', reqId,
        payload: { field: 'recipients', job: { recipientsTo: '測試' } } });
      await new Promise(resolve => setTimeout(resolve, 20));
      await send({ type: 'GW_DOCNET_REQ_ABORT', reqId });
      await task;
      assert.strictEqual(reply.reqId, reqId);
      assert.match(reply.error, /逾時或取消/);
      assert.ok(Date.now() - start < 1500);
    }
    const meta = makeEl('input', { id: 'tempStorage', value: '{"EditorKeyInfo":{"DocNumber":"001"}}' });
    win.document = makeDoc([meta]);
    const field = makeEl('input', { id: 'SelectXObject_INPUT5' });
    const label = makeEl('span', { name: 'label', text: '檔號', onClick() {
      meta.value = '{"EditorKeyInfo":{"DocNumber":"002"}}';
      win.frames.push(makeFrame('/file_system/docnet/instance/selectx.htm', makeDoc([field])));
    } });
    win.frames = [makeFrame('/file_system/docnet/frame/DocForm.htm', makeDoc([label]))];
    await send({ type: 'GW_DOCNET_REQ_FILL_FIELD', reqId: 'changed',
      payload: { field: 'fileNo', job: { keepYears: '3' } } });
    assert.match(reply.error, /文號變更/);
    assert.strictEqual(field.value, '');
  }

  // 預定工作事項只在沒有任何輸入欄時使用 Grid。
  {
    function planFixture({ addButton = false, partial = false, grid = true, onAdd } = {}) {
      const apply = makeEl('a', { id: 'ApplyProjectControl' });
      const reason = makeEl('textarea', { id: 'ApplyDescription' });
      const desc = makeEl('input', { id: 'PlanWorkItemDesc' });
      const add = makeEl('a');
      const save = makeEl('a');
      const rows = [];
      const form = makeDoc([apply, reason, makeEl('input', { id: 'ApplicationDeadline', value: '116/03/01' }),
        ...(partial ? [desc] : []), ...(grid ? [makeEl('div', { id: 'PlanWorkItemGrid' })] : [])]);
      const query = form.querySelector.bind(form);
      form.querySelector = sel => {
        if (sel.includes('btn-default')) return addButton ? add : null;
        if (sel.includes('btn-primary')) return save;
        return query(sel);
      };
      const dataSource = {
        options: { schema: { model: { fields: { PlanWorkDateTimeStart: { type: 'date' } } } } },
        add(row) { rows.push(row); onAdd?.(form); },
      };
      form.defaultView.$ = () => ({ data: name => name === 'kendoGrid' ? { dataSource } : null });
      return { form, apply, reason, desc, add, save, rows };
    }
    const run = f => speed30.fillExtensionModal({ reason: '測試' }, f.form);
    const grid = planFixture({ addButton: true });
    const ok = await run(grid);
    assert.ok(ok.ok && !ok.warning);
    assert.strictEqual(grid.add.clicks, 1);
    assert.strictEqual(grid.rows.length, 1);
    assert.strictEqual(grid.rows[0].PlanWorkItemDesc, '測試');
    assert.ok(grid.rows[0].PlanWorkDateTimeStart instanceof Date);
    assert.strictEqual(grid.rows[0].PlanWorkDateTimeEnd, '116/03/01');
    assert.strictEqual(grid.save.clicks, 1);
    assert.strictEqual(grid.apply.clicks, 0);

    for (const f of [planFixture({ partial: true }), planFixture({ grid: false })]) {
      const res = await run(f);
      assert.ok(res.ok && res.pausedAtConfirm && !res.autoSubmitted);
      assert.strictEqual(res.warning, '基本欄位已填入，但預定工作事項欄位不齊已停手，請人工補填與核對');
      assert.strictEqual(f.reason.value, '測試');
      assert.strictEqual(f.desc.value, '');
      assert.strictEqual(f.rows.length, 0);
      assert.strictEqual(f.save.clicks, 0);
      assert.strictEqual(f.apply.clicks, 0);
      assert.match(f.apply.style.outline, /#dc2626/);
    }
    const pin = planFixture({ onAdd(form) { form.title = 'HiPKI'; } });
    await assert.rejects(run(pin), /憑證/);
    assert.strictEqual(pin.save.clicks, 0);
    assert.strictEqual(pin.apply.clicks, 0);
  }

  // 「函」與「函稿」必須核對格式，文號鎖從選稿前維持到印表機確認。
  {
    function previewFixture(format, hooks = {}) {
      const no = makeEl('input', { id: 'tempStorage' });
      const changeDoc = n => { no.value = JSON.stringify({ EditorKeyInfo: { DocNumber: n } }); };
      changeDoc('001');
      const ok = makeEl('input', { id: 'elmOK', type: 'button' });
      const printer = makeFrame('/file_system/docnet/dialog/printer.htm', makeDoc([ok]));
      const select = (id, textContent) => makeEl('select', { id, options: [{ value: '1', textContent }] });
      const doc = select('ctlDocList', '1.函');
      const fmt = select('ctlFormatList', format);
      const preview = makeFrame('/file_system/docnet/dialog/preview.htm',
        makeDoc([doc, ...(format ? [fmt] : []), select('ctlPageSelect', '1')]));
      preview.document.body.textContent = '共 1 頁';
      const rootWin = makeFrame('/EIC', makeDoc([no]), [preview]);
      const change = () => changeDoc('002');
      doc.dispatchEvent = () => hooks.onDoc?.(change);
      fmt.dispatchEvent = () => hooks.onFormat?.(change);
      preview.OnPrint = () => {
        rootWin.frames.push(printer);
        hooks.onPrint?.(change, printer.document, fmt);
      };
      const run = kind => docnet.preparePrint(kind, { autoPrint: true }, { rootWin });
      return { ok, run, rootWin };
    }
    for (const kind of ['函', '函稿']) {
      for (const fmt of [null, kind === '函' ? '函稿' : '函']) {
        const f = previewFixture(fmt);
        const res = await f.run(kind);
        assert.strictEqual(res.pausedAtConfirm, true);
        assert.strictEqual(res.autoClickedOk, false);
        assert.match(res.forcedStopReason, /格式/);
        assert.match(f.ok.style.outline, /#dc2626/);
        assert.strictEqual(f.ok.clicks, 0);
      }
    }
    for (const stage of ['onDoc', 'onFormat', 'onPrint']) {
      const f = previewFixture('函', { [stage]: change => change() });
      await assert.rejects(f.run('函'), /文號變更/);
      assert.strictEqual(f.ok.clicks, 0);
      if (stage !== 'onPrint') assert.strictEqual(f.rootWin.frames.length, 1);
    }
    const late = previewFixture('函', { onPrint(change) { setTimeout(change, 180); } });
    await assert.rejects(late.run('函'), /文號變更/);
    assert.strictEqual(late.ok.clicks, 0);
    const pin = previewFixture('函', { onPrint(change, doc) { doc.title = 'HiPKI'; } });
    await assert.rejects(pin.run('函'), /憑證/);
    assert.strictEqual(pin.ok.clicks, 0);
    const reset = previewFixture('函', { onPrint(change, doc, fmt) { fmt.selectedIndex = -1; } });
    assert.match((await reset.run('函')).forcedStopReason, /格式/);
    assert.strictEqual(reset.ok.clicks, 0);
  }

  // 4. 實測一鍵列印：避開空 #ctlDocList/#ctlFormatList、選「函稿」＋SHARP＋雙面，且絕不自動點擊 #elmOK
  const emptyDocList = makeEl('select', { id: 'ctlDocList', options: [] });
  const emptyFmtList = makeEl('select', { id: 'ctlFormatList', options: [] });
  const realDocList = makeEl('select', {
    options: [
      { value: '1', textContent: '1.簽' },
      { value: '2', textContent: '2.函' },
    ],
    selectedIndex: 0,
  });
  const realFmtList = makeEl('select', {
    options: [
      { value: 'a', textContent: '函' },
      { value: 'b', textContent: '函稿' },
      { value: 'c', textContent: '簽' },
    ],
    selectedIndex: 0,
  });

  const printerSel = makeEl('select', {
    id: 'elmPrinter',
    options: [
      { value: 'p0', textContent: 'Microsoft Print to PDF' },
      { value: 'p1', textContent: 'SHARP UD2 PCL6' },
    ],
    selectedIndex: 0,
  });
  const duplexChk = makeEl('input', { id: 'elmDuplex', type: 'checkbox', checked: false });
  const printerOk = makeEl('input', { id: 'elmOK', type: 'button', value: '確定', attrs: { onclick: 'OnOK()' } });
  const printerDoc = makeDoc([printerSel, duplexChk, printerOk], '選擇印表機');
  const printerFrame = makeFrame('/file_system/docnet/dialog/printer.htm', printerDoc);

  const mainChildren = [];
  const directPrintBtn = makeEl('input', {
    id: 'directPrintBtn',
    type: 'button',
    value: '直接列印',
    attrs: { onclick: 'OnPrint()' },
    onClick() {
      mainChildren.push(printerFrame);
    },
  });
  const previewDoc = makeDoc([emptyDocList, emptyFmtList, realDocList, realFmtList, directPrintBtn], '預覽');
  const previewFrame = makeFrame('/file_system/docnet/dialog/preview.htm', previewDoc);
  mainChildren.push(previewFrame);

  const mainFrame = makeFrame('/file_system/docnet/module/Main2.aspx', makeDoc([]), mainChildren);
  const rootWin = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [mainFrame]);

  const printRes = await docnet.preparePrint('函稿', { printerKeyword: 'sharp', duplexMode: 'duplex', autoPrint: false }, { rootWin });
  assert.strictEqual(printRes.ok, true);
  assert.strictEqual(printRes.pausedAtConfirm, true);
  assert.strictEqual(printRes.autoClickedOk, false);
  assert.strictEqual(realDocList.selectedIndex, 1, '應切換至 2.函');
  assert.strictEqual(realFmtList.selectedIndex, 1, '應切換至 函稿（而非 函）');
  assert.strictEqual(printerSel.selectedIndex, 1, '應選中 SHARP 印表機');
  assert.strictEqual(duplexChk.checked, true, '應勾選雙面列印');
  assert.strictEqual(printerOk.clicks, 0, '關閉自動送印時絕不可自動點擊 printer.htm #elmOK');
  assert.ok(String(printerOk.style.outline || '').includes('#dc2626'), '應紅框高亮確定鈕');

  // 「函稿」送核批，「函」列出受文者。兩種格式共用同一筆文稿。
  assert.strictEqual(mainChildren.pop(), printerFrame, '模擬關閉前一次列印視窗，保留同一份預覽');
  const finalPrint = await docnet.preparePrint('函', { printerKeyword: 'sharp', autoPrint: false }, { rootWin });
  assert.strictEqual(finalPrint.ok, true);
  assert.strictEqual(realDocList.selectedIndex, 1);
  assert.strictEqual(realFmtList.selectedIndex, 0);
  assert.strictEqual(printerOk.clicks, 0);

  // 4B. 實測智慧頁數單／雙面（1 頁自動單面、2 頁自動雙面）＋ OnPrint() 直觸自動送印並關回編輯頁
  {
    const runAutoPrintCase = async (pages, initDuplex, printerKeyword) => {
      const mChildren = [];
      let previewClosed = false;
      const pSel = makeEl('select', {
        id: 'elmPrinter',
        options: [
          { value: 'p0', textContent: 'Microsoft Print to PDF' },
          { value: 'p1', textContent: 'SHARP UD2 PCL6' },
        ],
        selectedIndex: 0,
      });
      const dChk = makeEl('input', { id: 'elmDuplex', type: 'checkbox', checked: initDuplex });
      const pOk = makeEl('input', {
        id: 'elmOK',
        type: 'button',
        value: '確定',
        attrs: { onclick: 'OnOK()' },
        onClick() {
          const idx = mChildren.indexOf(pFrame);
          if (idx >= 0) mChildren.splice(idx, 1);
        },
      });
      const pFrame = makeFrame('/file_system/docnet/dialog/printer.htm', makeDoc([pSel, dChk, pOk], '選擇印表機'));

      const pageSel = makeEl('select', {
        id: 'ctlPageSelect',
        options: Array.from({ length: pages }, (_, i) => ({ value: String(i + 1), textContent: String(i + 1) })),
      });
      const docSel = makeEl('select', {
        options: [{ value: '1', textContent: '1.簽' }],
        selectedIndex: 0,
      });
      const fmtSel = makeEl('select', {
        options: [{ value: 'c', textContent: '簽' }],
        selectedIndex: 0,
      });
      const pvDoc = makeDoc([pageSel, docSel, fmtSel], '預覽');
      pvDoc.body.textContent = `預覽列印 共 ${pages} 頁`;
      const pvFrame = makeFrame('/file_system/docnet/dialog/preview.htm', pvDoc);
      pvFrame.OnPrint = () => { mChildren.push(pFrame); };
      pvFrame.OnClose = () => {
        previewClosed = true;
        const idx = mChildren.indexOf(pvFrame);
        if (idx >= 0) mChildren.splice(idx, 1);
      };

      const menuPreview = makeEl('span', {
        text: '預覽',
        attrs: { 'data-menu': '1' },
        onClick() { mChildren.push(pvFrame); },
      });
      const mFrame = makeFrame('/file_system/docnet/module/Main2.aspx', makeDoc([menuPreview]), mChildren);
      const rWin = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [mFrame]);

      const res = await docnet.preparePrint('簽', {
        printerKeyword,
        duplexMode: 'auto',
        autoPrint: true,
        autoClosePreview: true,
      }, { rootWin: rWin });
      return { res, dChk, pOk, pSel, previewClosed };
    };

    // 1 頁（原本勾雙面）→ 必須取消勾選改單面，自動按確定並關回編輯頁
    const r1 = await runAutoPrintCase(1, true, 'sharp');
    assert.strictEqual(r1.res.ok, true);
    assert.strictEqual(r1.res.pageCount, 1);
    assert.strictEqual(r1.dChk.checked, false, '1 頁必須自動取消雙面改為單面');
    assert.strictEqual(r1.res.autoClickedOk, true, '應自動點擊確定送印');
    assert.strictEqual(r1.pOk.clicks, 1);
    assert.strictEqual(r1.previewClosed, true, '送印後應自動關閉預覽返回編輯頁');

    // 2 頁（原本單面）→ 必須勾選雙面，自動按確定並關回編輯頁
    const r2 = await runAutoPrintCase(2, false, 'sharp');
    assert.strictEqual(r2.res.ok, true);
    assert.strictEqual(r2.res.pageCount, 2);
    assert.strictEqual(r2.dChk.checked, true, '2 頁以上必須自動勾選雙面');
    assert.strictEqual(r2.res.autoClickedOk, true);
    assert.strictEqual(r2.pOk.clicks, 1);
    assert.strictEqual(r2.previewClosed, true);

    // 指定印表機關鍵字未命中 → 即使開啟 autoPrint 也絕不亂印，強制停在紅框確定前
    const rMiss = await runAutoPrintCase(1, true, 'NOT_EXIST_PRINTER');
    assert.strictEqual(rMiss.res.ok, true);
    assert.strictEqual(rMiss.res.pausedAtConfirm, true, '找不到指定印表機時必須安全停手');
    assert.strictEqual(rMiss.res.autoClickedOk, false);
    assert.strictEqual(rMiss.pOk.clicks, 0);
  }

  // 4C. 實測停在「清稿預覽」模式時，自動切回「文件編輯」取回頂部選單並一鍵自動送印（1 頁自動單面）
  {
    const mChildren = [];
    const mainEls = [];
    const pSel = makeEl('select', { id: 'elmPrinter', options: [{ value: 'p0', textContent: 'SHARP UD2' }], selectedIndex: 0 });
    const dChk = makeEl('input', { id: 'elmDuplex', type: 'checkbox', checked: true });
    const pOk = makeEl('input', {
      id: 'elmOK', type: 'button', value: '確定', attrs: { onclick: 'OnOK()' },
      onClick() {
        const idx = mChildren.indexOf(pFrame);
        if (idx >= 0) mChildren.splice(idx, 1);
      },
    });
    const pFrame = makeFrame('/file_system/docnet/dialog/printer.htm', makeDoc([pSel, dChk, pOk], '選擇印表機'));

    const inlinePreviewDoc = makeDoc([], '清稿預覽');
    inlinePreviewDoc.body.textContent = '共 1 頁';
    const inlinePreviewFrame = makeFrame('/file_system/docnet/frame/PreviewDoc.htm', inlinePreviewDoc);
    mChildren.push(inlinePreviewFrame);

    const pvDoc = makeDoc([
      makeEl('select', { id: 'ctlPageSelect', options: [{ value: '1', textContent: '1' }] }),
      makeEl('select', { options: [{ value: '1', textContent: '1.簽' }], selectedIndex: 0 }),
      makeEl('select', { options: [{ value: 'c', textContent: '簽' }], selectedIndex: 0 }),
    ], '預覽');
    pvDoc.body.textContent = '共 1 頁';
    const pvFrame = makeFrame('/file_system/docnet/dialog/preview.htm', pvDoc);
    pvFrame.OnPrint = () => { mChildren.push(pFrame); };
    pvFrame.OnClose = () => {
      const idx = mChildren.indexOf(pvFrame);
      if (idx >= 0) mChildren.splice(idx, 1);
    };

    const menuPreview = makeEl('span', {
      text: '預覽',
      attrs: { 'data-menu': '1' },
      onClick() { mChildren.push(pvFrame); },
    });
    const editModeBtn = makeEl('input', {
      type: 'button',
      value: '文件編輯',
      attrs: { 'data-switch': '1' },
      onClick() { mainEls.push(menuPreview); },
    });
    mainEls.push(editModeBtn);
    const mFrame = makeFrame('/file_system/docnet/module/Main2.aspx', makeDoc(mainEls), mChildren);
    const rWin = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [mFrame]);

    const res = await docnet.preparePrint('簽', {
      printerKeyword: 'sharp',
      duplexMode: 'auto',
      autoPrint: true,
      autoClosePreview: true,
    }, { rootWin: rWin });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(editModeBtn.clicks, 1, '停在清稿預覽時應自動點「文件編輯」切回編輯模式');
    assert.strictEqual(dChk.checked, false, '1 頁必須自動設為單面');
    assert.strictEqual(res.autoClickedOk, true, '必須自動送印');
    assert.strictEqual(pOk.clicks, 1);
  }

  // 5. 實測 PIN 碼／密碼視窗偵測護欄：必須立刻攔截停止
  const pwInput = makeEl('input', { id: 'pin', type: 'password' });
  const pwFrame = makeFrame('/SPEED30/SUPERDESK/pin', makeDoc([pwInput], '自然人憑證 PIN 碼'));
  const rootWithPin = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [mainFrame, pwFrame]);
  await assert.rejects(
    () => docnet.preparePrint('簽', { printerKeyword: 'sharp', duplex: true }, { rootWin: rootWithPin }),
    /PIN 碼|密碼/,
    '遇到密碼／PIN 視窗必須立刻阻斷'
  );

  // 6. 實測單項填文號：絕不點擊取公文號 #elmCall，且停在確定前
  const inpAgency = makeEl('input', { id: 'SelectXObject_INPUT0', type: 'text' });
  const inpWord = makeEl('input', { id: 'SelectXObject_INPUT1', type: 'text' });
  const inpYear = makeEl('input', { id: 'SelectXObject_INPUT2', type: 'text' });
  const inpNum = makeEl('input', { id: 'SelectXObject_INPUT3', type: 'text' });
  const callBtn = makeEl('input', { id: 'elmCall', type: 'button', value: '取公文號', attrs: { onclick: 'OnCall()' } });
  const corpOk = makeEl('input', { id: 'corpOk', type: 'button', value: '確定', attrs: { onclick: 'OnOK()' } });
  const corpInner = makeFrame('/file_system/docnet/instance/corpinfo_relativex.htm', makeDoc([inpAgency, inpWord, inpYear, inpNum]));
  const corpOuter = makeFrame('/file_system/docnet/instance/corpinfo.htm', makeDoc([callBtn, corpOk]), [corpInner]);
  const rootCorp = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [corpOuter]);

  const docNoRes = await docnet.fillDocNo({ docNo: { agency: '臺南市政府警察局', word: '南市警資', year: '115', number: '00001' } }, { rootWin: rootCorp, stopOnDialog: true });
  assert.strictEqual(docNoRes.ok, true);
  assert.strictEqual(docNoRes.pausedAtConfirm, true);
  assert.strictEqual(inpAgency.value, '臺南市政府警察局');
  assert.strictEqual(inpWord.value, '南市警資');
  assert.strictEqual(callBtn.clicks, 0, '絕不可自動點擊取公文號 #elmCall');
  assert.strictEqual(corpOk.clicks, 0, '單項模式應停在確定前由使用者點擊');

  // 6B. 實測檔號欄位映射：INPUT0=年度, INPUT1=分類號(210299), INPUT5=保存年限(3)
  const fYear = makeEl('input', { id: 'SelectXObject_INPUT0', type: 'text', value: '' });
  const fClass = makeEl('input', { id: 'SelectXObject_INPUT1', type: 'text', value: '' });
  const fCase = makeEl('input', { id: 'SelectXObject_INPUT2', type: 'text', value: '' });
  const fKeep = makeEl('input', { id: 'SelectXObject_INPUT5', type: 'text', value: '' });
  const fOk = makeEl('input', { id: 'elmOK', type: 'button', value: '確定', attrs: { onclick: 'OnOK()' } });
  const fileNoFrame = makeFrame('/file_system/docnet/instance/selectx.htm', makeDoc([fYear, fClass, fCase, fKeep, fOk]));
  const emptyDocFormFrame = makeFrame('/file_system/docnet/frame/DocForm.htm', makeDoc([]));
  const rootFileNo = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [emptyDocFormFrame, fileNoFrame]);

  const fnRes = await docnet.fillFileNo({ fileYear: '115', fileClass: '210299', keepYears: '3' }, { rootWin: rootFileNo, stopOnDialog: true });
  assert.strictEqual(fnRes.ok, true);
  assert.strictEqual(fYear.value, '115', 'INPUT0 必須是年度');
  assert.strictEqual(fClass.value, '210299', 'INPUT1 必須是分類號');
  assert.strictEqual(fKeep.value, '3', 'INPUT5 必須是保存年限');
  assert.strictEqual(fOk.clicks, 0, '單項模式應停在確定前');

  // 6C. 實測防誤植修復：若 INPUT0 原本卡著 6 碼「210299」且年度留空，應自動導正為今年民國年，並把分類號寫進 INPUT1
  fYear.value = '210299';
  fClass.value = '';
  fKeep.value = '';
  const expectedRocYear = String(new Date().getFullYear() - 1911);
  const fnFixRes = await docnet.fillFileNo({ fileYear: '', fileClass: '210299', keepYears: '3' }, { rootWin: rootFileNo, stopOnDialog: true });
  assert.strictEqual(fnFixRes.ok, true);
  assert.strictEqual(fYear.value, expectedRocYear, '原本誤填入年度欄的 6 碼數字應自動導正為今年民國年');
  assert.strictEqual(fClass.value, '210299', '分類號必須精準寫入 INPUT1');
  assert.strictEqual(fKeep.value, '3', '保存年限必須寫入 INPUT5');

  // 6D. 實測組合字串容錯與對話窗隔離：分類號欄填 115/210299/02 自動拆欄；決行層級絕不誤抓含 INPUT5 的檔號視窗
  fYear.value = '';
  fClass.value = '';
  fCase.value = '';
  const fnSplitRes = await docnet.fillFileNo({ fileYear: '', fileClass: '115/210299/02', keepYears: '5' }, { rootWin: rootFileNo, stopOnDialog: true });
  assert.strictEqual(fnSplitRes.ok, true);
  assert.strictEqual(fYear.value, '115');
  assert.strictEqual(fClass.value, '210299');
  assert.strictEqual(fCase.value, '02');
  assert.strictEqual(fKeep.value, '5');

  const lvlResWhenFileNoOpen = await docnet.fillLevel({ level: '第一層決行' }, { rootWin: rootFileNo, optionalField: true });
  assert.strictEqual(lvlResWhenFileNoOpen.skipped, true, '決行層級絕不可誤寫入仍開著的檔號視窗（含 INPUT5）');
  assert.strictEqual(fYear.value, '115', '檔號年度欄不可被決行層級覆寫');

  // 6E. 實測 jdocs2 內文清空再貼上：只送單次 Ctrl+A + Backspace，且嚴格驗證首行「主旨：」與尾段「擬辦：」皆存在
  {
    const keyLog = [];
    let pasteDropsFirstLine = false;
    const area = makeEl('div', { id: 'doc_edit_area', text: '主旨：\n說明：\n一、\n擬辦：' });
    const ime = makeEl('textarea', { id: 'input_elem', value: '' });
    ime.dispatchEvent = (ev) => {
      ime.events.push(ev.type);
      if (ev.type === 'keydown') {
        keyLog.push(`${ev.ctrlKey ? 'Ctrl+' : ''}${ev.key}`);
        if (ev.key === 'Backspace') area.textContent = '';
      } else if (ev.type === 'paste' && ev.clipboardData) {
        const pasted = ev.clipboardData.getData('text/plain');
        area.textContent = pasteDropsFirstLine ? pasted.split('\n').slice(1).join('\n') : pasted;
      }
      return true;
    };
    const jdocDoc = makeDoc([area, ime]);
    jdocDoc.defaultView.KeyboardEvent = class FakeKeyEv {
      constructor(type, init = {}) { Object.assign(this, { type }, init); }
    };
    jdocDoc.defaultView.DataTransfer = class FakeDT {
      constructor() { this._map = {}; }
      setData(k, v) { this._map[k] = v; }
      getData(k) { return this._map[k] || ''; }
    };
    jdocDoc.defaultView.ClipboardEvent = class FakeClipEv {
      constructor(type, init = {}) { Object.assign(this, { type }, init); }
    };
    const jdocFrame = makeFrame('/file_system/docnet/jdocs2/jdoc.htm', jdocDoc);
    const rootJdoc = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [jdocFrame]);
    const sampleBody = '主旨：有關本案專案管制申請案，簽請鈞核。\n說明：\n一、依據辦理。\n擬辦：陳核後列管。';

    const okBodyRes = await docnet.fillBody({ body: sampleBody }, { rootWin: rootJdoc });
    assert.strictEqual(okBodyRes.ok, true);
    assert.ok(!okBodyRes.fallbackClipboard, '首尾行皆存在時不應觸發剪貼簿降級');
    assert.deepStrictEqual(keyLog, ['Ctrl+a', 'Backspace'], '應只送單次 Ctrl+A 與單次 Backspace，避免破壞焦點');
    assert.ok(!ime.events.includes('blur'), '絕不可對 #input_elem 觸發會吞首行的 setFieldValue/blur');

    // 模擬首行被吞掉：必須偵測並轉剪貼簿備援，不可誤報成功
    pasteDropsFirstLine = true;
    area.textContent = '主旨：\n說明：';
    const partialRes = await docnet.fillBody({ body: sampleBody }, { rootWin: rootJdoc });
    assert.strictEqual(partialRes.fallbackClipboard, true, '若首行遺漏必須切換剪貼簿備援並明確提醒');

    // 6F. 實測原生 TreeEditor.insertString（含單段退回逐段 Enter 寫入）
    let paraLines = ['主旨：', '說明：'];
    let singleLineMode = false;
    const teArea = makeEl('div', { id: 'doc_edit_area', text: paraLines.join('\n') });
    const teIme = makeEl('textarea', { id: 'input_elem', value: '' });
    const teDoc = makeDoc([teArea, teIme]);
    teDoc.defaultView.KeyboardEvent = jdocDoc.defaultView.KeyboardEvent;
    teIme.dispatchEvent = (ev) => {
      if (ev.type === 'keydown' && ev.key === 'Backspace') {
        paraLines = [''];
        teArea.textContent = '';
      } else if (ev.type === 'keydown' && ev.key === 'Enter') {
        paraLines.push('');
        teArea.textContent = paraLines.join('\n');
      }
      return true;
    };
    const teFrame = makeFrame('/file_system/docnet/jdocs2/jdoc.htm', teDoc);
    teFrame.Focus = () => {};
    teFrame.focus = () => {};
    teFrame.g_edit = { paraCnt: () => paraLines.length };
    teFrame.insertString = (str) => {
      if (singleLineMode) {
        paraLines[paraLines.length - 1] += String(str).replace(/\n/g, '');
      } else {
        const parts = String(str).split('\n');
        paraLines[paraLines.length - 1] += parts[0];
        for (let i = 1; i < parts.length; i++) paraLines.push(parts[i]);
      }
      teArea.textContent = paraLines.join('\n');
    };
    const paraWrap = makeFrame('/file_system/docnet/instance/paraeditx.htm', makeDoc([]), [teFrame]);
    paraWrap.TreeEditor = teFrame;
    const rootTe = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [paraWrap]);

    const teOk = await docnet.fillBody({ body: sampleBody }, { rootWin: rootTe });
    assert.strictEqual(teOk.ok, true);
    assert.ok(!teOk.fallbackClipboard);
    assert.strictEqual(paraLines.length, 4, '原生 TreeEditor.insertString 應完整寫入 4 段');
    assert.ok(paraLines[0].startsWith('主旨：'), '第一段必須完整保留主旨');

    // 模擬 insertString 忽略換行：應自動退回逐段 insertString + Enter，同樣保留 4 段
    singleLineMode = true;
    paraLines = ['主旨：', '說明：'];
    teArea.textContent = paraLines.join('\n');
    const teLineByLine = await docnet.fillBody({ body: sampleBody }, { rootWin: rootTe });
    assert.strictEqual(teLineByLine.ok, true);
    assert.ok(!teLineByLine.fallbackClipboard);
    assert.strictEqual(paraLines.length, 4, '若 insertString 不吃換行，應自動逐段送 Enter 保留 4 段');
    assert.ok(paraLines[0].startsWith('主旨：'), '逐段寫入後首段主旨不可遺失');

    // 6G. 實測 DocNet 原生 <本文> XML 生成與 ParaEditorLoad / xml2doc 載入（零鍵盤模擬、完整保留主旨與縮排）
    const builtXml = docnet.buildDocnetParaXml(
      '主旨：有關本案專案管制申請案，簽請鈞核。\n說明：\n一、依據A & B函辦理。\n二、檢附資料。\n擬辦：陳核後列管。'
    );
    assert.ok(builtXml.startsWith('<本文 Pitch="2" FontStyle="false"><FONTS>'), '應輸出標準 DocNet <本文> XML');
    assert.ok(builtXml.includes('<段落 ORD="" FI="0" OI="6" VA="1">主旨：有關本案專案管制申請案，簽請鈞核。</段落>'), '主旨段應完整無漏');
    assert.ok(builtXml.includes('<段落 ORD="一、" FI="2" OI="6" VA="1">依據A &amp; B函辦理。</段落>'), '說明項次應正確拆出 ORD 並跳脫 XML 符號');
    assert.ok(builtXml.includes('<段落 ORD="" FI="0" OI="6" VA="1">擬辦：陳核後列管。</段落>'), '擬辦段應獨立成段');

    let loadedXml = '';
    const xmlArea = makeEl('div', { id: 'doc_edit_area', text: '主旨：\n說明：\n擬辦：' });
    const xmlJdocFrame = makeFrame('/file_system/docnet/jdocs2/jdoc.htm', makeDoc([xmlArea]));
    xmlJdocFrame.xml2doc = (xml) => {
      loadedXml = xml;
      xmlArea.textContent = xml.replace(/<[^>]+>/g, '\n');
    };
    const xmlParaFrame = makeFrame('/file_system/docnet/instance/paraeditx.htm', makeDoc([]), [xmlJdocFrame]);
    xmlParaFrame.TreeEditor = xmlJdocFrame;
    xmlParaFrame.g_sPara = 'SIGN_MAIN';
    xmlParaFrame.ParaEditorLoad = (_paraId, xml) => xmlJdocFrame.xml2doc(xml);
    const rootXml = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [xmlParaFrame]);

    const xmlRes = await docnet.fillBody({ body: sampleBody }, { rootWin: rootXml });
    assert.strictEqual(xmlRes.ok, true);
    assert.ok(!xmlRes.fallbackClipboard);
    assert.ok(loadedXml.includes('主旨：有關本案專案管制申請案'), 'ParaEditorLoad 必須收到含完整主旨之 XML');
    assert.ok(xmlRes.summary.includes('原生段落 XML'), '應優先走原生段落 XML 路徑');
    assert.ok(Array.isArray(xmlRes.trace) && xmlRes.trace.length >= 2, '應回傳去識別化寫入追蹤陣列');
    const traceStr = JSON.stringify(xmlRes.trace);
    assert.ok(!traceStr.includes('專案管制申請案') && !traceStr.includes('依據辦理'), '追蹤紀錄嚴禁外洩任何實際公文文字');
    assert.ok(traceStr.includes('主旨') && traceStr.includes('擬辦'), '追蹤紀錄應保留安全結構標籤便於診斷');
  }

  // 6H. 開啟中對話窗去識別化診斷：應抓出結構與純函式名，且嚴禁外洩真實欄位值、表格名、onclick 案號或系統原始碼
  {
    const secretAgency = makeEl('input', { id: 'SelectXObject_INPUT0', type: 'text', value: '機密警察局測試分局' });
    const secretTableCell = makeEl('td', { id: 'row1', text: '臺灣臺南地方檢察署' });
    const tabCc = makeEl('a', { id: 'tabCC', text: '【副本】', attrs: { onclick: "SwitchKind(2, '秘密案號1150999')" } });
    const modeMulti = makeEl('input', { id: 'rdoMulti', name: 'searchMode', type: 'radio', value: 'multi', checked: false, attrs: { onclick: 'ChangeMode(3)' } });
    const okBtn = makeEl('input', { id: 'elmOK', type: 'button', value: '確定', attrs: { onclick: 'OnOK(9988776655)' } });
    const accDoc = makeDoc([secretAgency, secretTableCell, tabCc, modeMulti, okBtn]);
    const accFrame = makeFrame('/file_system/docnet/instance/acceptersx.htm', accDoc);
    accFrame.DoMultipleAddnew = function DoMultipleAddnew() { return 'INTERNAL_PROPRIETARY_SECRET_BODY'; };
    const diagRoot = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [accFrame]);
    const ws = docnet.inspectWorkspace(diagRoot);
    assert.strictEqual(ws.openDialogs.length, 1, '應偵測到 1 個開啟中對話窗');
    const diagStr = JSON.stringify(ws.openDialogs);
    assert.ok(!diagStr.includes('機密警察局測試分局'), '對話窗診斷嚴禁外洩文字欄位內容');
    assert.ok(!diagStr.includes('臺灣臺南地方檢察署'), '對話窗診斷嚴禁外洩表格內受文者名稱');
    assert.ok(!diagStr.includes('秘密案號') && !diagStr.includes('9988776655'), 'onclick 內嵌字串與長數字必須遮罩');
    assert.ok(!diagStr.includes('INTERNAL_PROPRIETARY_SECRET_BODY'), '嚴禁傾印系統前端函式原始碼');
    assert.ok(diagStr.includes('SelectXObject_INPUT0') && diagStr.includes('valLen'), '應保留欄位 ID 與長度');
    assert.ok(diagStr.includes('【副本】'), '應保留安全頁籤文字');
    assert.ok(diagStr.includes('DoMultipleAddnew(0)'), '應只保留純函式名稱與參數數');
  }

  // 6I. 受文者頁籤切換（【正本】/【副本】非 select）＋自動切「多筆連續輸入」模式
  {
    const log = [];
    const tabTo = makeEl('a', { id: 'tabTo', text: '【正本】', attrs: { onclick: 'SwitchKind(1)' }, onClick: () => log.push('tab:正本') });
    const tabCc = makeEl('a', { id: 'tabCc', text: '【副本】', attrs: { onclick: 'SwitchKind(2)' }, onClick: () => log.push('tab:副本') });
    const rdoKw = makeEl('input', { id: 'rdoKw', name: 'mode', type: 'radio', value: 'kw', checked: true });
    const rdoMulti = makeEl('input', {
      id: 'rdoMulti', name: 'mode', type: 'radio', value: 'multi', checked: false,
      onClick: (self) => { rdoKw.checked = false; self.checked = true; log.push('mode:multi'); },
    });
    const inp = makeEl('input', { id: 'elmInput', type: 'text', value: '' });
    const addBtn = makeEl('input', {
      id: 'elmAddnew', type: 'button', value: '新增', attrs: { onclick: 'DoMultipleAddnew()' },
      onClick: () => log.push(`add:${inp.value}`),
    });
    const okBtn = makeEl('input', { id: 'elmOK', type: 'button', value: '確定', attrs: { onclick: 'OnOK()' } });
    const accDoc = makeDoc([tabTo, tabCc, rdoKw, rdoMulti, inp, addBtn, okBtn]);
    const accFrame = makeFrame('/file_system/docnet/instance/acceptersx.htm', accDoc);
    const rootAcc = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [accFrame]);

    const res = await docnet.fillRecipients({
      recipientsTo: '臺南地方檢察署',
      recipientsCc: '本分局偵查隊',
    }, { rootWin: rootAcc, stopOnDialog: true });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(rdoMulti.checked, true, '應先切到多筆連續輸入模式');
    assert.deepStrictEqual(log, ['mode:multi', 'tab:正本', 'add:臺南地方檢察署', 'tab:副本', 'add:本分局偵查隊']);
  }

  // 6J. 防呆實測：找不到「副本」切換頁籤時必拋錯中止（絕不誤塞進正本）、XML 非法控制字元過濾、文稿不符強制停印
  {
    const inp = makeEl('input', { id: 'elmInput', type: 'text', value: '' });
    const addBtn = makeEl('input', { id: 'elmAddnew', type: 'button', value: '新增' });
    const accNoTab = makeFrame('/file_system/docnet/instance/acceptersx.htm', makeDoc([inp, addBtn]));
    const rootNoTab = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [accNoTab]);
    await assert.rejects(
      () => docnet.fillRecipients({ recipientsCc: '本分局偵查隊' }, { rootWin: rootNoTab, stopOnDialog: true }),
      /副本/,
      '找不到副本頁籤時必須報錯中止，絕不可誤加入正本'
    );

    const cleanedXml = docnet.buildDocnetParaXml('主旨：含\u0000控制\u000B字元測試。');
    assert.ok(!/[\u0000\u000B]/.test(cleanedXml), 'buildDocnetParaXml 必須濾除 XML 1.0 非法控制字元');

    // 4D. 僅有「簽」卻誤點「函」列印 → 即使開啟 autoPrint 也必須強制紅框停手絕不送印
    const mKids = [];
    const pOk = makeEl('input', { id: 'elmOK', type: 'button', value: '確定', attrs: { onclick: 'OnOK()' } });
    const pFrame = makeFrame('/file_system/docnet/dialog/printer.htm', makeDoc([
      makeEl('select', { id: 'elmPrinter', options: [{ value: 'p0', textContent: 'SHARP' }], selectedIndex: 0 }),
      makeEl('input', { id: 'elmDuplex', type: 'checkbox', checked: false }),
      pOk,
    ], '選擇印表機'));
    const pvOnlySignDoc = makeDoc([
      makeEl('select', { id: 'ctlPageSelect', options: [{ value: '1', textContent: '1' }] }),
      makeEl('select', { options: [{ value: '1', textContent: '1.簽' }], selectedIndex: 0 }),
      makeEl('select', { options: [{ value: 'c', textContent: '簽' }], selectedIndex: 0 }),
    ], '預覽');
    pvOnlySignDoc.body.textContent = '共 1 頁';
    const pvOnlySign = makeFrame('/file_system/docnet/dialog/preview.htm', pvOnlySignDoc);
    pvOnlySign.OnPrint = () => { mKids.push(pFrame); };
    mKids.push(pvOnlySign);
    const mRoot = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [
      makeFrame('/file_system/docnet/module/Main2.aspx', makeDoc([]), mKids),
    ]);
    const mismatchRes = await docnet.preparePrint('函', {
      printerKeyword: 'sharp',
      duplexMode: 'auto',
      autoPrint: true,
    }, { rootWin: mRoot });
    assert.strictEqual(mismatchRes.pausedAtConfirm, true, '本份公文無「函」時必須強制停手');
    assert.strictEqual(mismatchRes.autoClickedOk, false, '絕不可自動送印錯誤文稿');
    assert.strictEqual(pOk.clicks, 0);
  }

  // 7. 實測 SPEED30 專案管制申請真實 DOM 填入與最保守護欄（絕不點擊 #ApplyProjectControl）
  const dt = speed30.computeTargetDate(7, new Date(2026, 11, 23));
  assert.strictEqual(dt.rocSlash, '115/12/30');

  const noModalRes = await speed30.fillExtensionModal({ days: 7, reason: '測試原因' }, makeDoc([]));
  assert.strictEqual(noModalRes.ok, false);
  assert.strictEqual(noModalRes.notOpen, true);

  const paperRadio = makeEl('input', { id: 'Paper', type: 'radio', checked: false });
  const monitorSel = makeEl('select', {
    id: 'ApplyMonitorItem',
    options: [
      { value: '0', textContent: '請選擇申請列管項目' },
      { value: '2', textContent: '非刑事類一般專案管制(30日曆天)' },
    ],
    selectedIndex: 0,
  });
  const appDays = makeEl('input', { id: 'ApplicationDays', type: 'number', value: '' });
  const appDeadline = makeEl('input', { id: 'ApplicationDeadline', type: 'text', value: '116/01/22' });
  const reasonsZ = makeEl('input', { id: 'ReasonsZ', type: 'checkbox', checked: false });
  const applyDesc = makeEl('textarea', { id: 'ApplyDescription', value: '' });
  const subjectEl = makeEl('textarea', { id: 'Subject', value: '有關專案查處辦理案' });
  const workDescEl = makeEl('input', { id: 'PlanWorkItemDesc', type: 'text', value: '' });
  const workStartEl = makeEl('input', { id: 'PlanWorkDateTimeStart', name: 'PlanWorkDateTimeStart', type: 'text', value: '' });
  const workEndEl = makeEl('input', { id: 'PlanWorkDateTimeEnd', name: 'PlanWorkDateTimeEnd', type: 'text', value: '' });
  const applyBtn = makeEl('a', { id: 'ApplyProjectControl', text: '申請' });

  const extDoc = makeDoc([
    paperRadio, monitorSel, appDays, appDeadline, reasonsZ, applyDesc,
    subjectEl, workDescEl, workStartEl, workEndEl, applyBtn,
  ]);
  const extRes = await speed30.fillExtensionModal({
    applyType: 'Paper',
    monitorItemKeyword: '非刑事類一般專案管制(30日曆天)',
    days: 0,
    reasonCode: 'ReasonsZ',
    reason: '案情複雜尚待彙整佐證資料。',
    workItemTemplate: '{主旨}',
  }, extDoc);

  assert.strictEqual(extRes.ok, true);
  assert.strictEqual(extRes.pausedAtConfirm, true);
  assert.strictEqual(extRes.autoSubmitted, false);
  assert.strictEqual(monitorSel.selectedIndex, 1, '應選中非刑事類一般專案管制(30日曆天)');
  assert.strictEqual(reasonsZ.checked, true, '應勾選 #ReasonsZ');
  assert.strictEqual(applyDesc.value, '案情複雜尚待彙整佐證資料。');
  assert.strictEqual(workDescEl.value, '有關專案查處辦理案', '應自動帶入公文主旨');
  assert.strictEqual(workEndEl.value, '116/01/22', '應自動帶入變更後限辦日期');
  assert.strictEqual(applyBtn.clicks, 0, '最保守安全護欄：絕不可自動點擊 #ApplyProjectControl');
  assert.ok(String(applyBtn.style.outline || '').includes('#dc2626'), '應紅框高亮申請鈕');

  // 7B. 實測預定作業時間維持中華民國曆（YYY/MM/DD）並安全相容 Kendo DatePicker（絕不變西元或 -1797 負數年）
  {
    const d1 = speed30.parseRocSlashToDate('115/12/23');
    assert.strictEqual(d1.getFullYear(), 2026);
    assert.strictEqual(d1.getMonth(), 11);
    assert.strictEqual(d1.getDate(), 23);

    const d2 = speed30.parseRocSlashToDate('116/02/01');
    assert.strictEqual(d2.getFullYear(), 2027);
    assert.strictEqual(d2.getMonth(), 1);
    assert.strictEqual(d2.getDate(), 1);

    // 案例 1：客製民國 DatePicker 若寫入西元 Date 會把輸入框改寫成西元 4 碼年 → 必須自動還原成中華民國曆字串
    const kStart = makeEl('input', { id: 'PlanWorkDateTimeStart', name: 'PlanWorkDateTimeStart', type: 'text', value: '' });
    const kEnd = makeEl('input', { id: 'PlanWorkDateTimeEnd', name: 'PlanWorkDateTimeEnd', type: 'text', value: '' });
    const kDesc = makeEl('input', { id: 'PlanWorkItemDesc', type: 'text', value: '' });
    const kDeadline = makeEl('input', { id: 'ApplicationDeadline', type: 'text', value: '116/02/01' });
    const kApplyDesc = makeEl('textarea', { id: 'ApplyDescription', value: '' });
    const kApplyBtn = makeEl('a', { id: 'ApplyProjectControl', text: '申請' });
    const kDoc = makeDoc([kStart, kEnd, kDesc, kDeadline, kApplyDesc, kApplyBtn]);
    kDoc.defaultView.$ = (el) => ({
      data(key) {
        if (key === 'kendoDatePicker' && (el === kStart || el === kEnd)) {
          return {
            value(v) {
              if (arguments.length === 0) return null;
              if (v instanceof Date) el.value = `${v.getFullYear()}/${v.getMonth() + 1}/${v.getDate()}`;
            },
            trigger() {},
          };
        }
        return null;
      },
      trigger() {},
    });

    const kRes = await speed30.fillExtensionModal({
      reasonCode: 'ReasonsZ',
      reason: '案情複雜尚待彙整佐證資料。',
      workItemTemplate: '{主旨}',
    }, kDoc);
    assert.strictEqual(kRes.ok, true);
    assert.ok(/^\d{3}\/\d{2}\/\d{2}$/.test(kStart.value), `起日輸入框必須保持中華民國曆，實際為 ${kStart.value}`);
    assert.strictEqual(kEnd.value, '116/02/01', '迄日輸入框必須保持中華民國曆 116/02/01');
    assert.strictEqual(kDesc.value, '案情複雜尚待彙整佐證資料。', '無 #Subject 時應退回申請原因而非空泛文字');
  }

  // 8. 實測 DevExpress 專案管制申請單報表預覽頁 Chrome PDF 輔助
  const rvSave = makeEl('span', { id: 'Ribbon_T0G1I0', text: '儲存至檔案' });
  const rvPdf = makeEl('span', { id: 'Ribbon_PM_DXI0_T', text: 'PDF' });
  const rvDoc = makeDoc([rvSave, rvPdf]);
  const rvRes = await speed30.assistReportViewer('pdf', rvDoc);
  assert.strictEqual(rvRes.ok, true);
  assert.strictEqual(rvSave.clicks, 1, '應展開儲存至檔案選單');
  assert.strictEqual(rvPdf.clicks, 0, '最保守護欄：只高亮 PDF 項目，不自動連點');
  assert.ok(String(rvPdf.style.outline || '').includes('#dc2626'));

  // 9A. 金魚審查回歸：reasonCode 白名單必擋 ApplyProjectControl，絕不誤點申請鈕
  {
    const descEl = makeEl('textarea', { id: 'ApplyDescription', value: '' });
    const applyBtn = makeEl('a', { id: 'ApplyProjectControl', text: '申請' });
    const rz = makeEl('input', { id: 'ReasonsZ', type: 'checkbox', checked: false });
    const gDoc = makeDoc([descEl, applyBtn, rz]);
    const res = await speed30.fillExtensionModal({
      reasonCode: 'ApplyProjectControl',
      reason: '白名單安全測試',
      workItemTemplate: '',
    }, gDoc);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(applyBtn.clicks, 0, '異常 reasonCode 絕不可觸發 #ApplyProjectControl 點擊');
    assert.strictEqual(rz.checked, true, '非法 reasonCode 應安全回退至 ReasonsZ 核取方塊');
  }

  // 9B. 金魚審查回歸：舊版 stopBeforeConfirm/duplex 遷移、匯入型別驗證與範本 ID 去重
  {
    const legacyStop = store.normalizePrintPrefs({ stopBeforeConfirm: true, duplex: false });
    assert.strictEqual(legacyStop.autoPrint, false, '舊版 stopBeforeConfirm:true 不得靜默翻轉為自動送印');
    assert.strictEqual(legacyStop.stopBeforeConfirm, true);
    assert.strictEqual(legacyStop.duplexMode, 'simplex', '舊版 duplex:false 應遷移為固定單面');

    assert.strictEqual(store.validateImportConfig({ profile: 'bad' }).ok, false, '非物件 profile 必須被拒絕');
    assert.strictEqual(store.validateImportConfig({ printPrefs: [] }).ok, false, '陣列 printPrefs 必須被拒絕');
    const partial = store.validateImportConfig({ printPrefs: { printerKeyword: 'SHARP' } });
    assert.strictEqual(partial.ok, true);
    assert.strictEqual(partial.isPartial, true, '不含 templates 的匯入應標記為部分匯入以保留既有範本');

    const dedupCfg = store.normalizeConfig({
      templates: [
        { id: 'dup-id', label: '第一筆', docKind: '簽' },
        { id: 'dup-id', label: '第二筆', docKind: '簽' },
      ],
    });
    assert.strictEqual(dedupCfg.templates.length, 2);
    assert.notStrictEqual(dedupCfg.templates[0].id, dedupCfg.templates[1].id, '重複範本 ID 必須自動去重');
  }

  // 9C. 金魚審查回歸：自動送印煞車（缺 #elmPrinter 與預覽缺選單皆強制紅框停手）
  {
    const pOk = makeEl('input', { id: 'elmOK', type: 'button', value: '確定' });
    const pDocNoSel = makeDoc([pOk], '選擇印表機');
    const pFrame = makeFrame('/file_system/docnet/dialog/printer.htm', pDocNoSel);
    const mKids = [];
    const pvDocNoSel = makeDoc([makeEl('span', { text: '共 1 頁' })], '預覽');
    const pvFrame = makeFrame('/file_system/docnet/dialog/preview.htm', pvDocNoSel);
    pvFrame.OnPrint = () => { mKids.push(pFrame); };
    mKids.push(pvFrame);
    const rWin = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [
      makeFrame('/file_system/docnet/module/Main2.aspx', makeDoc([]), mKids),
    ]);
    const res = await docnet.preparePrint('簽', {
      printerKeyword: 'SHARP',
      duplexMode: 'auto',
      autoPrint: true,
    }, { rootWin: rWin });
    assert.strictEqual(res.pausedAtConfirm, true, '預覽缺文稿與格式選單或印表機清單缺失時必須強制停手');
    assert.strictEqual(res.autoClickedOk, false);
    assert.strictEqual(pOk.clicks, 0);
  }

  console.log('ALL docnet-core tests passed!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

