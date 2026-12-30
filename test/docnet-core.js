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
          docNo: { year: '115', number: '0012345', word: '測試字' },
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

    assert.strictEqual(cfg.templates[0].docNo.year, '');
    assert.strictEqual(cfg.templates[0].docNo.number, '');
    assert.strictEqual(cfg.templates[0].docNo.word, '測試字');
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
      const add = makeEl('a', { text: '新增預定工作事項' });
      const save = makeEl('a', { text: '儲存預定工作事項' });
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
      data: () => rows,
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
    assert.ok((await run(grid)).ok);
    assert.strictEqual(grid.add.clicks, 1, '重試時相同工作事項不可重複新增');
    assert.strictEqual(grid.save.clicks, 1);

    for (const f of [planFixture({ partial: true }), planFixture({ grid: false })]) {
      const res = await run(f);
      assert.ok(!res.ok && res.pausedAtConfirm && !res.autoSubmitted);
      assert.match(res.warning, /人工核對|限辦日期|人工補填/);
      assert.strictEqual(f.reason.value, '測試');
      assert.strictEqual(f.desc.value, '');
      assert.strictEqual(f.rows.length, 0);
      assert.strictEqual(f.save.clicks, 0);
      assert.strictEqual(f.apply.clicks, 0);
      assert.match(f.apply.style.outline, /#dc2626/);
    }
    const empty = planFixture({ addButton: true });
    assert.strictEqual((await speed30.fillExtensionModal({ reason: ' ' }, empty.form)).ok, false);
    assert.strictEqual(empty.add.clicks, 0);
    const badDate = planFixture({ addButton: true });
    badDate.form.getElementById('ApplicationDeadline').value = '-1797/01/01';
    assert.strictEqual((await run(badDate)).ok, false);
    assert.strictEqual(badDate.save.clicks, 0);
    const western = planFixture({ addButton: true });
    western.form.getElementById('ApplicationDeadline').value = '2027/03/01';
    assert.ok((await run(western)).ok);
    assert.strictEqual(western.rows[0].PlanWorkDateTimeEnd, '116/03/01');
    const lost = planFixture({ addButton: true });
    lost.save.click = () => { lost.rows[0].PlanWorkItemDesc = '未更新'; };
    const failed = await run(lost);
    assert.ok(!failed.ok && failed.issues.length && !failed.autoSubmitted);
    assert.strictEqual(lost.apply.clicks, 0);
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
      const duplex = makeEl('input', { id: 'elmDuplex', type: 'checkbox' });
      const printer = makeFrame('/file_system/docnet/dialog/printer.htm', makeDoc([ok, duplex]));
      const select = (id, textContent) => makeEl('select', { id, options: [{ value: '1', textContent }] });
      const doc = select('ctlDocList', format === '簽' ? '1.簽' : '1.函');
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
      return { ok, run, rootWin, doc, fmt, preview, duplex };
    }
    for (const kind of ['函', '函稿']) {
      for (const fmt of [null, kind === '函' ? '函稿' : '函']) {
        const f = previewFixture(fmt);
        const res = await f.run(kind);
        assert.strictEqual(res.pausedAtConfirm, true);
        assert.strictEqual(res.autoClickedOk, false);
        assert.match(res.forcedStopReason, /格式/);
        assert.strictEqual(f.rootWin.frames.length, 1, '格式不符不得開啟一般列印');
        assert.strictEqual(f.ok.clicks, 0);
      }
    }
    const missing = previewFixture('函');
    assert.match((await missing.run('函')).forcedStopReason, /特殊列印/);
    assert.strictEqual(missing.rootWin.frames.length, 1);
    assert.strictEqual(missing.ok.clicks, 0);
    for (const mode of ['換格式', '換稿', '雙面停用', '頁數衝突', '頁數消失', '單一來源', '同名換稿']) {
      const f = previewFixture('簽', { onPrint() {
        if (mode === '換格式') f.fmt.options[0].textContent = '函稿';
        if (mode === '換稿') f.doc.options[0].textContent = '2.簽';
        if (mode === '雙面停用') f.duplex.disabled = true;
        if (mode === '同名換稿') f.doc.options[0].value = '9';
        if (mode === '單一來源') f.preview.document.body.textContent = '';
        if (mode === '頁數衝突') f.preview.document.body.textContent = '共 3 頁';
        if (mode === '頁數消失') {
          f.preview.document.body.textContent = '';
          f.preview.document.getElementById('ctlPageSelect').options = [];
        }
      } });
      f.preview.document.body.textContent = '共 2 頁';
      f.preview.document.getElementById('ctlPageSelect').options.push({ value: '2', textContent: '2' });
      const blocked = await f.run('簽');
      assert.ok(blocked.forcedStopReason, mode);
      assert.strictEqual(f.ok.clicks, 0, mode);
    }
    for (const stage of ['onDoc', 'onFormat', 'onPrint']) {
      const f = previewFixture('函稿', { [stage]: change => change() });
      await assert.rejects(f.run('函稿'), /文號變更/);
      assert.strictEqual(f.ok.clicks, 0);
      if (stage !== 'onPrint') assert.strictEqual(f.rootWin.frames.length, 1);
    }
    const late = previewFixture('函稿', { onPrint(change) { setTimeout(change, 180); } });
    await assert.rejects(late.run('函稿'), /文號變更/);
    assert.strictEqual(late.ok.clicks, 0);
    const pin = previewFixture('函稿', { onPrint(change, doc) { doc.title = 'HiPKI'; } });
    await assert.rejects(pin.run('函稿'), /憑證/);
    assert.strictEqual(pin.ok.clicks, 0);
    const reset = previewFixture('函稿', { onPrint(change, doc, fmt) { fmt.selectedIndex = -1; } });
    assert.match((await reset.run('函稿')).forcedStopReason, /格式/);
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

  // 兩頁都要掃到第七層同源框架，涵蓋視窗標題、彈窗與可見密碼欄。
  function checkBothGuards(doc, expected) {
    let frame = makeFrame('/', doc);
    for (let i = 0; i < 7; i++) {
      const parent = makeDoc([]);
      parent.defaultView.frames = [frame];
      frame = makeFrame('/', parent, [frame]);
    }
    assert.equal(Boolean(docnet.detectPinOrPasswordGuard(frame)), expected);
    assert.equal(Boolean(speed30.readToDoGridRows(frame.document).pinGuard), expected);
  }
  for (const title of ['PIN', 'PIN 碼', '憑證', '密碼', '讀卡機', 'hipki', '一般公文']) {
    const expected = title !== '一般公文';
    checkBothGuards(makeDoc([], title), expected);
    const modal = makeDoc([]);
    modal.querySelectorAll = sel => sel === '.k-window-title, .modal-title, .ui-dialog-title' ? [{ textContent: title }] : [];
    checkBothGuards(modal, expected);
  }
  checkBothGuards(makeDoc([pwInput]), true);
  checkBothGuards(makeDoc([{ ...pwInput, getClientRects: () => [] }]), false);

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

  // 6D-2. 函決行層級／分層負責連動寫入與清空防殘留：選第二層寫兩欄、切回第一層主動清空分層負責、兩者皆空略過不動
  {
    const dDeleg = makeEl('input', { id: 'SelectXObject_INPUT0', type: 'text', value: '' });
    const dLevel = makeEl('input', { id: 'SelectXObject_INPUT1', type: 'text', value: '' });
    const dOk = makeEl('input', { id: 'elmOK', type: 'button', value: '確定', attrs: { onclick: 'OnOK()' } });
    const levelFrame = makeFrame('/file_system/docnet/instance/selectx.htm', makeDoc([dDeleg, dLevel, dOk]));
    const rootLevel = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [emptyDocFormFrame, levelFrame]);

    const lv2 = await docnet.fillLevel(
      { level: '第二層決行', delegation: store.SECOND_LEVEL_DELEGATION },
      { rootWin: rootLevel, stopOnDialog: true }
    );
    assert.strictEqual(lv2.ok, true);
    assert.strictEqual(dDeleg.value, '本案依分層負責規定授權業務主管決行', '第二層決行應寫入分層負責');
    assert.strictEqual(dLevel.value, '第二層決行', '第二層決行應寫入決行層級');

    const lv1 = await docnet.fillLevel(
      { level: '第一層決行', delegation: '' },
      { rootWin: rootLevel, stopOnDialog: true }
    );
    assert.strictEqual(lv1.ok, true);
    assert.strictEqual(dDeleg.value, '', '切回第一層決行時須主動清空原本殘留的分層負責');
    assert.strictEqual(dLevel.value, '第一層決行');

    dDeleg.value = '保留原值';
    const lvSkip = await docnet.fillLevel({ level: '', delegation: '' }, { rootWin: rootLevel, stopOnDialog: true });
    assert.strictEqual(lvSkip.skipped, true, '決行與分層負責皆留空時應略過不動');
    assert.strictEqual(dDeleg.value, '保留原值');

    assert.strictEqual(store.normalizeTemplate({ docKind: '簽' }).level, '第一層決行', '舊範本缺 level 欄位應預設第一層決行');
    assert.strictEqual(store.normalizeTemplate({ docKind: '簽', level: '' }).level, '', '明確清空決行層級時應保留空字串');
  }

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
    const tabTo = makeEl('a', { id: 'tabTo', text: '【正本】', attrs: { onclick: 'SwitchKind(1)' }, onClick: self => { self.className = 'active'; log.push('tab:正本'); } });
    const tabCc = makeEl('a', { id: 'tabCc', text: '【副本】', attrs: { onclick: 'SwitchKind(2)' }, onClick: self => { tabTo.className = ''; self.className = 'active'; log.push('tab:副本'); } });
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
    tabTo.className = 'active';
    tabCc.className = '';
    tabCc.click = () => {};
    const before = addBtn.clicks;
    await assert.rejects(docnet.fillRecipients({ recipientsCc: '測試' }, { rootWin: rootAcc, stopOnDialog: true }), /副本/);
    assert.strictEqual(addBtn.clicks, before, '切換失敗時不得加入正本');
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

    assert.ok(!extRes.ok && /儲存/.test(extRes.warning), '缺儲存鈕不得宣告完成');
  assert.strictEqual(extRes.pausedAtConfirm, true);
  assert.strictEqual(extRes.autoSubmitted, false);
  assert.strictEqual(monitorSel.selectedIndex, 1, '應選中非刑事類一般專案管制(30日曆天)');
  assert.strictEqual(reasonsZ.checked, true, '應勾選 #ReasonsZ');
  assert.strictEqual(applyDesc.value, '案情複雜尚待彙整佐證資料。');
    assert.strictEqual(workDescEl.value, applyDesc.value, '舊工作事項範本不得蓋過申請原因');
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
    assert.ok(!kRes.ok && /儲存/.test(kRes.warning));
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
    assert.strictEqual(res.ok, false, '缺工作事項不可回報成功');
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

  // 10. v2.2.1 實機自動導航（prjdoclist_edit.htm）與創簽稿（files_dlg_newfile.htm）及位置狀態機
  {
    const meta = makeEl('input', {
      id: 'tempStorage',
      value: JSON.stringify({ data: JSON.stringify({ EditorKeyInfo: { DocNumber: '1150008888' } }) }),
    });
    const modeEditBtn = makeEl('input', { type: 'button', value: '公文文稿編輯模式' });
    const mainDoc = makeDoc([modeEditBtn]);
    mainDoc.body.textContent = '範本檔：簽';

    let mainFrame = null;
    const letterRowCell1 = makeEl('td', { text: '2' });
    const letterRowCell2 = makeEl('td', { text: '函', onClick() { pickedLetter = true; } });
    const letterRowCell3 = makeEl('td', { text: '函(稿)' });
    let pickedLetter = false;
    const letterRow = makeEl('tr', { text: '2 函 函(稿)' });
    letterRow.querySelectorAll = () => [letterRowCell1, letterRowCell2, letterRowCell3];

    const treeTrigger = makeEl('span', { text: '文稿清單', onClick() {
      mainFrame.frames.push(makeFrame('/file_system/docnet/dialog/prjdoclist_edit.htm', prjDoc));
    } });
    const treeDoc = makeDoc([treeTrigger]);
    treeDoc.querySelector = (sel) => (sel.includes('#elmTree') ? treeTrigger : null);
    const treeFrame = makeFrame('/file_system/docnet/frame/DocTree.htm', treeDoc);

    const prjOk = makeEl('input', {
      id: 'elmOK',
      type: 'button',
      value: '確定',
      attrs: { onclick: 'OnOK()' },
      onClick() {
        if (pickedLetter) {
          mainDoc.body.textContent = '範本檔：函';
          mainFrame.frames = [treeFrame];
        }
      },
    });
    const prjAdd = makeEl('input', {
      id: 'elmAddnew',
      type: 'button',
      value: '新增一筆',
      attrs: { onclick: 'OnAddnew()' },
      onClick() {
        const signCell = makeEl('td', { text: '機關內部用簽' });
        const signRow = makeEl('tr', { text: '4 簽 機關內部用簽' });
        signRow.querySelector = () => signCell;
        const nfOk = makeEl('input', { id: 'elmOK', type: 'button', value: '確定', attrs: { onclick: 'OnOK()' } });
        const nfDoc = makeDoc([nfOk]);
        nfDoc.querySelectorAll = (sel) => (sel.includes('#elmTable') ? [signRow] : (sel.includes('password') || sel.includes('title') ? [] : [nfOk]));
        mainFrame.frames.push(makeFrame('/file_system/docnet/dialog/files_dlg_newfile.htm', nfDoc));
      },
    });
    const prjDoc = makeDoc([prjOk, prjAdd]);
    prjDoc.querySelectorAll = (sel) => (sel.includes('#elmTable') ? [letterRow] : (sel.includes('password') || sel.includes('title') ? [] : [prjOk, prjAdd]));

    mainFrame = makeFrame('/file_system/docnet/module/Main2.aspx', mainDoc, [treeFrame]);

    const rootWin = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([meta]), [mainFrame]);
    const st1 = docnet.detectWorkspaceState(rootWin);
    assert.strictEqual(st1.location, 'sign_edit');
    assert.strictEqual(st1.docNumber, '1150008888');

    const swRes = await docnet.switchToDocKind('函', { rootWin });
    assert.strictEqual(swRes.ok, true, '應能透過 prjdoclist_edit 切換至函');
    assert.strictEqual(swRes.switched, true);
    assert.strictEqual(docnet.detectCurrentDocKind(rootWin), '函');

    const newRes = await docnet.openNewDocDialog('簽', { rootWin, targetKind: '簽', autoConfirm: false });
    assert.strictEqual(newRes.ok, true);
    assert.strictEqual(newRes.dialogType, 'files_dlg_newfile');
    assert.strictEqual(newRes.pausedAtConfirm, true);

    // 10B. 預設 autoConfirm=true：選取「簽」或「函」樣板後直接確定並關閉文稿清單，免手動點確定
    const nfCloseLog = [];
    const nfFrame = mainFrame.frames.find((f) => f.location && /files_dlg_newfile\.htm$/i.test(f.location.pathname));
    assert.ok(nfFrame, '應已開啟 files_dlg_newfile.htm');
    const nfOkEl = nfFrame.document.getElementById('elmOK');
    nfOkEl.click = () => {
      nfOkEl.clicks += 1;
      nfCloseLog.push('nf:ok');
      mainFrame.frames = [treeFrame];
      mainDoc.body.textContent = '範本檔：簽';
    };
    const autoNewRes = await docnet.openNewDocDialog('簽', { rootWin, targetKind: '簽' });
    assert.strictEqual(autoNewRes.ok, true);
    assert.strictEqual(autoNewRes.created, true);
    assert.strictEqual(autoNewRes.pausedAtConfirm, false);
    assert.ok(nfCloseLog.includes('nf:ok'));
  }

  // 11. v2.3.0 SPEED30 實機清單讀取、歸檔彈窗（單發=3/存查=6）、避坑 3 分頁防誤判與專案管制
  {
    const row1Data = { uid: 'u1', DocNumber: '1150001111', SubjectDisplay: '測試公文一', Deadline: '115/08/01', DecisionDate: '', CloseoutDate: '' };
    const row2Data = { uid: 'u2', DocNumber: '1150002222', SubjectDisplay: '測試公文二', Deadline: '115/08/02', DecisionDate: '', CloseoutDate: '' };
    let gridItems = [row1Data, row2Data];
    let gridTotal = 2;

    const makeRowEl = (it, withProjectBtn = true) => {
      const chk = makeEl('input', { type: 'checkbox', checked: false });
      const docLink = makeEl('a', { text: it.DocNumber, attrs: { 'data-speed-id': 'docNumber' } });
      const pcBtn = makeEl('a', { text: '專案管制', attrs: { 'data-speed-id': 'applyDocToProjectControl' } });
      const tr = makeEl('tr', { attrs: { 'data-uid': it.uid } });
      tr.classList = { contains: () => false };
      tr.querySelector = (sel) => {
        if (sel.includes('checkbox')) return chk;
        if (sel.includes('docNumber')) return docLink;
        if (sel.includes('applyDocToProjectControl')) return withProjectBtn ? pcBtn : null;
        return null;
      };
      return { tr, chk, docLink, pcBtn };
    };

    const r1 = makeRowEl(gridItems[0], true);
    const r2 = makeRowEl(gridItems[1], true);
    const groupRow = makeEl('tr', {});
    groupRow.classList = { contains: (c) => c === 'k-grouping-row' };

    const gridEl = makeEl('div', { id: 'ToDoGrid' });
    gridEl.querySelector = () => null;
    gridEl.querySelectorAll = (sel) => {
      if (sel.includes('checkbox')) return [r1.chk, r2.chk];
      return [groupRow, r1.tr, r2.tr];
    };

    let archiveModalOpen = false;
    const decSel = makeEl('select', {
      id: 'DecisionType',
      options: [
        { value: '', textContent: '請選擇決行類別' },
        { value: '3', textContent: '單發' },
        { value: '6', textContent: '單位檔案室(存查)' },
      ],
    });
    decSel.closest = () => (archiveModalOpen ? decSel : null);
    const decDesc = makeEl('textarea', { id: 'DecisionDescription', value: '' });
    const folderSel = makeEl('select', { id: 'FolderNumber', options: [{ value: '01', textContent: '01' }] });
    const confirmBtn = makeEl('a', { text: '確定', attrs: { 'data-speed-control': 'Confirmed' } });
    const archiveTrigger = makeEl('a', {
      text: '決行歸檔註記',
      attrs: { 'data-speed-id': 'DecisionArchiveNotes' },
      onClick() { archiveModalOpen = true; },
    });

    const sDoc = makeDoc([gridEl, archiveTrigger, decDesc, folderSel, confirmBtn]);
    const origGetById = sDoc.getElementById.bind(sDoc);
    sDoc.getElementById = (id) => {
      if (id === 'DecisionType') return archiveModalOpen ? decSel : null;
      return origGetById(id);
    };
    const origQS = sDoc.querySelector.bind(sDoc);
    sDoc.querySelector = (sel) => {
      if (sel.includes('DecisionArchiveNotes')) return archiveTrigger;
      if (sel.includes('Confirmed')) return archiveModalOpen ? confirmBtn : null;
      return origQS(sel);
    };
    sDoc.defaultView.$ = (el) => ({
      data(key) {
        if (key === 'kendoGrid' && el === gridEl) {
          return {
            dataItem: (tr) => (tr === r1.tr ? row1Data : (tr === r2.tr ? row2Data : null)),
            dataSource: {
              data: () => gridItems,
              total: () => gridTotal,
            },
          };
        }
        return null;
      },
      trigger() {},
    });

    const listRes = speed30.readToDoGridRows(sDoc);
    assert.strictEqual(listRes.ok, true);
    assert.strictEqual(listRes.rows.length, 2, '應略過 .k-grouping-row 並讀出 2 筆實機公文');
    assert.strictEqual(listRes.rows[0].docNumber, '1150001111');

    // 未選決行類別必須擋下
    const badArc = await speed30.openAndFillArchiveModal(sDoc, '1150001111', { decisionType: '' });
    assert.strictEqual(badArc.ok, false);
    assert.strictEqual((await speed30.openAndFillArchiveModal(sDoc, '1150001111', {
      decisionType: '3', opinionText: '如擬',
    })).ok, false);
    // 選擇「單發（3）」預設批示「發」，且絕不自動按確定
    const arcRes = await speed30.openAndFillArchiveModal(sDoc, '1150001111', { decisionType: '3' });
    assert.strictEqual(arcRes.ok, true);
    assert.strictEqual(decSel.value, '3');
    assert.strictEqual(decDesc.value, '發');
    assert.strictEqual(confirmBtn.clicks, 0, '安全護欄：絕不可自動點擊歸檔確定鈕');
    assert.ok(String(confirmBtn.style.outline || '').includes('#dc2626'));

    // 彈窗未關閉前 verifyArchiveCompleted 必須回傳失敗
    assert.strictEqual(speed30.verifyArchiveCompleted(sDoc, '1150001111', arcRes.beforeSnapshot).stillOpen, true);

    // 避坑 3：彈窗關閉但 total 未減少（模擬換頁 DOM 找不到）→ 必須判定 uncertain 暫停
    archiveModalOpen = false;
    gridItems = [gridItems[1]];
    const fakeRemoved = speed30.verifyArchiveCompleted(sDoc, '1150001111', arcRes.beforeSnapshot);
    assert.strictEqual(fakeRemoved.ok, false, '總筆數未減不可誤判歸檔成功');
    assert.strictEqual(fakeRemoved.uncertain, true);

    // total 確實減少後才判定成功
    gridTotal = 1;
    assert.strictEqual(speed30.verifyArchiveCompleted(sDoc, '1150001111').ok, false);
    const realRemoved = speed30.verifyArchiveCompleted(sDoc, '1150001111', arcRes.beforeSnapshot);
    assert.strictEqual(realRemoved.ok, true);
    assert.strictEqual(realRemoved.verified, true);

    // 開文連結測試
    const openRes = speed30.openDocFromGrid(sDoc, '1150002222');
    assert.strictEqual(openRes.ok, true);
    assert.strictEqual(r2.docLink.clicks, 1);

    // 12. 大小寫與無結尾斜線網址路徑比對（修正 https://edoc.tnpd.gov.tw/speed30 無法掛載問題）
    assert.strictEqual(speed30.isSpeed30ListPath('/speed30'), true);
    assert.strictEqual(speed30.isSpeed30ListPath('/speed30/'), true);
    assert.strictEqual(speed30.isSpeed30ListPath('/SPEED30'), true);
    assert.strictEqual(speed30.isSpeed30ListPath('/SPEED30/ReportViewer/PreviewReport/abc'), true);
    assert.strictEqual(speed30.isSpeed30ListPath('/speed30/SUPERDESK/SUPERDESK/EIC'), false);
    assert.strictEqual(speed30.isSpeed30ListPath('/SPEED30/SUPERDESK/SUPERDESK/EIC'), false);
    assert.strictEqual(speed30.isSpeed30ListPath('/speed30other'), false);
    assert.strictEqual(speed30.isSpeed30ListPath('/'), false);
    assert.strictEqual(docnet.isEdmsEditorPath('/SPEED30/SUPERDESK/SUPERDESK/EIC'), true);
    assert.strictEqual(docnet.isEdmsEditorPath('/speed30/superdesk/superdesk/eic'), true);
    assert.strictEqual(docnet.isEdmsEditorPath('/speed30'), false);

    // 13. 附件說明彈窗內嵌 jdocs2/jdoc.htm（無 #elmTextarea）應自動以 TreeEditor.insertString 寫入
    const attArea = makeEl('div', { id: 'doc_edit_area', text: '' });
    const attJdocDoc = makeDoc([attArea]);
    const attJdocFrame = makeFrame('/file_system/docnet/jdocs2/jdoc.htm', attJdocDoc);
    attJdocFrame.insertString = (s) => { attArea.textContent += s; };
    const attOkBtn = makeEl('input', { type: 'button', id: 'elmOK', value: '確定' });
    const attDlgDoc = makeDoc([attOkBtn]);
    const attDlgFrame = makeFrame('/file_system/docnet/instance/textarea.htm', attDlgDoc, [attJdocFrame]);
    const attFormLbl = makeEl('span', { name: 'label', text: '附件：' });
    const attDocForm = makeFrame('/file_system/docnet/frame/DocForm.htm', makeDoc([attFormLbl]));
    const attRoot = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [attDocForm, attDlgFrame]);
    const attRes = await docnet.fillAttachment({ attachmentDesc: '如主旨' }, { rootWin: attRoot, stopOnDialog: true });
    assert.strictEqual(attRes.ok, true);
    assert.strictEqual(attArea.textContent, '如主旨');
    assert.strictEqual(attOkBtn.clicks, 0);

    // 14. 受文者獨立「正本：」「副本：」標籤分別開啟填寫（避免副本誤寫入正本）＋ 內層可點頁籤優先
    const sepLog = [];
    const sepFrames = [];
    const makeAccModal = (mode) => {
      const inp = makeEl('input', { id: 'elmInput', type: 'text', value: '' });
      const addBtn = makeEl('input', {
        id: 'elmAddnew',
        type: 'button',
        value: '新增',
        onClick: () => sepLog.push(`${mode}:add:${inp.value}`),
      });
      const tabTo = makeEl('span', { id: 'tabTo', text: '【正本】', attrs: { onclick: 'Switch(1)' } });
      tabTo.style.color = mode === '正本' ? 'rgb(255, 102, 0)' : 'rgb(0, 0, 0)';
      const tabCc = makeEl('span', { id: 'tabCc', text: '【副本】', attrs: { onclick: 'Switch(2)' } });
      tabCc.style.color = mode === '副本' ? 'rgb(255, 102, 0)' : 'rgb(0, 0, 0)';
      const okBtn = makeEl('input', {
        type: 'button',
        value: '確定',
        attrs: { onclick: 'OnOK()' },
        onClick: () => {
          sepLog.push(`${mode}:ok`);
          sepFrames.splice(1);
        },
      });
      return makeFrame('/file_system/docnet/instance/acceptersx.htm', makeDoc([tabTo, tabCc, inp, addBtn, okBtn]));
    };
    const lblTo = makeEl('span', { name: 'label', text: '正本：', onClick: () => { sepLog.push('open:正本'); sepFrames[1] = makeAccModal('正本'); } });
    const lblCc = makeEl('span', { name: 'label', text: '副本：', onClick: () => { sepLog.push('open:副本'); sepFrames[1] = makeAccModal('副本'); } });
    sepFrames.push(makeFrame('/file_system/docnet/frame/DocForm.htm', makeDoc([lblTo, lblCc])));
    const sepRoot = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), sepFrames);
    const sepRes = await docnet.fillRecipients({
      recipientsTo: '臺灣臺南地方檢察署',
      recipientsCc: '本分局偵查隊',
    }, { rootWin: sepRoot, stopOnDialog: false });
    assert.strictEqual(sepRes.ok, true);
    assert.deepStrictEqual(sepLog, [
      'open:正本', '正本:add:臺灣臺南地方檢察署', '正本:ok',
      'open:副本', '副本:add:本分局偵查隊', '副本:ok',
    ]);

    // 14B. 單一受文者視窗若外層 <td id> 包覆內層 <span onclick>【副本】，必須點內層可點節點而非靜態外層
    const nestedLog = [];
    const innerCc = makeEl('span', { text: '【副本】', attrs: { onclick: 'Switch(2)' }, onClick: self => { self.className = 'active'; nestedLog.push('inner:cc'); } });
    const outerTdCc = makeEl('td', { id: 'tdCcWrap', text: '【副本】', onClick: () => nestedLog.push('outer:td') });
    outerTdCc.contains = (child) => child === innerCc;
    const nestedInp = makeEl('input', { id: 'elmInput', type: 'text', value: '' });
    const nestedAdd = makeEl('input', { id: 'elmAddnew', type: 'button', value: '新增', onClick: () => nestedLog.push(`add:${nestedInp.value}`) });
    const nestedFrame = makeFrame('/file_system/docnet/instance/acceptersx.htm', makeDoc([outerTdCc, innerCc, nestedInp, nestedAdd]));
    const nestedRoot = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [nestedFrame]);
    await docnet.fillRecipients({ recipientsCc: '本分局偵查隊' }, { rootWin: nestedRoot, stopOnDialog: true });
    assert.deepStrictEqual(nestedLog, ['inner:cc', 'add:本分局偵查隊']);

    // 15. 發文字號自動從本案文號（如 1150001234）拆出年度 115 與文號 0001234（保留前導零）
    assert.deepStrictEqual(docnet.splitCaseDocNumber('1150001234'), { year: '115', number: '0001234' });
    assert.deepStrictEqual(docnet.splitCaseDocNumber('[1150001236]'), { year: '115', number: '0001236' });
    assert.strictEqual(docnet.splitCaseDocNumber('abc'), null);

    const autoYearInp = makeEl('input', { id: 'SelectXObject_INPUT2', type: 'text' });
    const autoNumInp = makeEl('input', { id: 'SelectXObject_INPUT3', type: 'text' });
    const autoWordInp = makeEl('input', { id: 'SelectXObject_INPUT1', type: 'text' });
    const autoCorpInner = makeFrame('/file_system/docnet/instance/corpinfo_relativex.htm', makeDoc([autoWordInp, autoYearInp, autoNumInp]));
    const autoCorpOuter = makeFrame('/file_system/docnet/instance/corpinfo.htm', makeDoc([]), [autoCorpInner]);
    const autoMeta = makeEl('input', { id: 'tempStorage', value: JSON.stringify({ data: { EditorKeyInfo: { DocNumber: '1150001234' } } }) });
    const autoDocRoot = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([autoMeta]), [autoCorpOuter]);
    const autoDocRes = await docnet.fillDocNo({ docNo: { word: '南市警化偵', year: '', number: '' } }, { rootWin: autoDocRoot, stopOnDialog: true });
    assert.strictEqual(autoDocRes.ok, true);
    assert.strictEqual(autoWordInp.value, '南市警化偵');
    assert.strictEqual(autoYearInp.value, '115');
    assert.strictEqual(autoNumInp.value, '0001234');

    // 16. 函內文尾段為「二、...」且 g_sPara 為 undefined、TreeEditor 未掛 xml2doc 時，仍應走原生 XML 保留主旨不漏
    const letterBody = '主旨：檢還受刑人拘票及執行報告書1份，請查照。\n說明：\n一、依據函辦理。\n二、經本分局派員依限按址執行拘提未獲。';
    const lXmlArea = makeEl('div', { id: 'doc_edit_area', text: '主旨：\n說明：' });
    let lLoadedXml = '';
    const lJdoc = makeFrame('/file_system/docnet/jdocs2/jdoc.htm', makeDoc([lXmlArea]));
    lJdoc.xml2doc = (xml) => {
      lLoadedXml = xml;
      // 模擬 jdocs2 渲染：ORD="二、" 在屬性中，DOM textContent 不含「二、」前綴
      lXmlArea.textContent = xml.replace(/<[^>]+>/g, '\n');
    };
    const lPara = makeFrame('/file_system/docnet/instance/paraeditx.htm', makeDoc([]), [lJdoc]);
    lPara.TreeEditor = {}; // 無 xml2doc，驗證不會遮蔽 lJdoc.xml2doc
    // g_sPara 刻意維持 undefined，驗證不會跳過 ParaEditorLoad
    lPara.ParaEditorLoad = (_p, xml) => lJdoc.xml2doc(xml);
    const lRoot = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [lPara]);
    const lBodyRes = await docnet.fillBody({ body: letterBody }, { rootWin: lRoot });
    assert.strictEqual(lBodyRes.ok, true);
    assert.ok(!lBodyRes.fallbackClipboard, '不可誤判遺漏尾段而退回剪貼簿並清空主旨');
    assert.ok(lLoadedXml.includes('主旨：檢還受刑人拘票及執行報告書1份'), '主旨段必須完整保留');

    // 17. 實機 files_dlg_newfile.htm（#elmTable 隱藏、#FDelmTable 顯示）＋ 防誤觸 NewHdnProject 清空原簽
    const safeNewLog = [];
    const safeMainDoc = makeDoc([]);
    safeMainDoc.body.textContent = '範本檔：簽';
    const dangerCreateBtn = makeEl('input', {
      type: 'button',
      value: '創簽稿',
      attrs: { onclick: 'NewHdnProject()' },
      onClick: () => safeNewLog.push('DANGER:NewHdnProject'),
    });
    const safeTreeSpan = makeEl('span', { text: '公文資料(可點選新增)', onClick: () => safeNewLog.push('tree:open') });
    const safeTreeDoc = makeDoc([safeTreeSpan]);
    safeTreeDoc.querySelectorAll = (sel) => (sel.includes('span') ? [safeTreeSpan] : []);
    const safeTreeFrame = makeFrame('/file_system/docnet/frame/DocTree.htm', safeTreeDoc);

    // 17A. 即使 prjdoclist_edit 未開啟，只要已有既有公文資料，絕不可退回點擊 NewHdnProject 清空原稿
    safeMainDoc.querySelectorAll = (sel) => (sel.includes('#elmCreateHdn') ? [dangerCreateBtn] : []);
    const safeMainFrameA = makeFrame('/file_system/docnet/module/Main2.aspx', safeMainDoc, [safeTreeFrame]);
    const safeRootA = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [safeMainFrameA]);
    await assert.rejects(
      () => docnet.openNewDocDialog('函', { rootWin: safeRootA, targetKind: '函' }),
      /清空原稿/,
      '已有公文資料時絕不可退回點擊 NewHdnProject'
    );
    assert.strictEqual(dangerCreateBtn.clicks, 0, '嚴禁點擊會清空原稿的創簽稿按鈕');

    // 17B. 實機 #elmTable 帶 class="cssBorder hide unselect" 且欄位含前置隱藏欄（colIndex=2 才是範本名稱「函」）→ 仍須命中並自動點選確定
    const printHideTbl = { classList: { contains: (c) => c === 'hide' } };
    const fdCellHidden = makeEl('td', { text: '' });
    const fdCellNo = makeEl('td', { text: '3' });
    const fdSpanName = makeEl('span', { text: '函', onClick: () => safeNewLog.push('fd:pick:函') });
    const fdCellName = makeEl('td', { text: '函' });
    fdCellName.querySelector = (sel) => (sel === 'span' ? fdSpanName : null);
    const fdCellEx = makeEl('td', { text: 'v' });
    const fdCellDesc = makeEl('td', { text: '函(稿)' });
    const fdRow = makeEl('tr', { text: '3 函 v 函(稿)' });
    fdRow.closest = () => printHideTbl;
    fdRow.querySelectorAll = () => [fdCellHidden, fdCellNo, fdCellName, fdCellEx, fdCellDesc];
    const fdMainFrames = [safeTreeFrame];
    const fdOk = makeEl('input', {
      type: 'button',
      value: '確定',
      attrs: { onclick: 'OnOK()' },
      onClick: () => {
        safeNewLog.push('fd:ok');
        fdMainFrames.splice(1);
        safeMainDoc.body.textContent = '範本檔：函';
      },
    });
    const fdNfDoc = makeDoc([fdOk]);
    fdNfDoc.querySelectorAll = (sel) => {
      if (sel.includes('#elmTable')) return [fdRow];
      if (sel.includes('password') || sel.includes('title')) return [];
      if (sel.includes('input[type="button"]')) return [fdOk];
      return [];
    };
    fdMainFrames.push(makeFrame('/file_system/docnet/dialog/files_dlg_newfile.htm', fdNfDoc));
    const safeMainFrameB = makeFrame('/file_system/docnet/module/Main2.aspx', safeMainDoc, fdMainFrames);
    const safeRootB = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [safeMainFrameB]);
    const fdRes = await docnet.openNewDocDialog('函', { rootWin: safeRootB, targetKind: '函' });
    assert.strictEqual(fdRes.ok, true);
    assert.strictEqual(fdRes.created, true);
    assert.ok(safeNewLog.includes('fd:pick:函') && safeNewLog.includes('fd:ok'), '應自動點選 #elmTable（即使帶 hide 類別與前置隱藏欄）的「函」並確定');

    // 18. 發文日期自動預設今天（date.htm + calendarbean.htm #selYear/#selMonth/#selDay + #elmOK）
    assert.deepStrictEqual(docnet.parseDocDateParts('', new Date(2026, 11, 28)), { rocYear: 115, month: 12, day: 28 });
    assert.deepStrictEqual(docnet.parseDocDateParts('115/01/05'), { rocYear: 115, month: 1, day: 5 });
    assert.deepStrictEqual(docnet.parseDocDateParts('1151228'), { rocYear: 115, month: 12, day: 28 });

    const selY = makeEl('select', { id: 'selYear', options: [{ value: '114', textContent: '114' }, { value: '115', textContent: '115' }] });
    const selM = makeEl('select', { id: 'selMonth', options: [{ value: '11', textContent: '11' }, { value: '12', textContent: '12' }] });
    const selD = makeEl('select', { id: 'selDay', options: [{ value: '27', textContent: '27' }, { value: '28', textContent: '28' }] });
    const calFrame = makeFrame('/file_system/docnet/instance/calendarbean.htm', makeDoc([selY, selM, selD]));
    const dateFrames = [];
    const dateOk = makeEl('input', {
      id: 'elmOK',
      type: 'button',
      value: '確定',
      attrs: { onclick: 'OnOK()' },
      onClick: () => { dateFrames.splice(1); },
    });
    const dateDlg = makeFrame('/file_system/docnet/instance/date.htm', makeDoc([dateOk]), [calFrame]);
    const dateLbl = makeEl('span', { name: 'label', text: '發文日期：', onClick: () => { dateFrames[1] = dateDlg; } });
    dateFrames.push(makeFrame('/file_system/docnet/frame/DocForm.htm', makeDoc([dateLbl])));
    const dateRoot = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), dateFrames);
    const dateRes = await docnet.fillDocDate({}, { rootWin: dateRoot, now: new Date(2026, 11, 28), stopOnDialog: false });
    assert.strictEqual(dateRes.ok, true);
    assert.strictEqual(selY.value, '115');
    assert.strictEqual(selM.value, '12');
    assert.strictEqual(selD.value, '28');
    assert.strictEqual(dateOk.clicks, 1);

    // 19. forceCreateNew=true：即使案件已有簽＋函，仍強制透過公文資料清單新增一份新函並選中最後一筆新稿，保留所有舊稿並直接接續填寫
    const fcLog = [];
    const fcMainDoc = makeDoc([]);
    fcMainDoc.body.textContent = '範本檔：函';
    const fcPrjRows = [];
    const makePrjRow = (idx, kindTxt, tag) => {
      const c0 = makeEl('td', { text: String(idx) });
      const c1 = makeEl('td', { text: kindTxt, onClick: () => fcLog.push(`pick:${tag}`) });
      const c2 = makeEl('td', { text: `${kindTxt}(稿)` });
      const tr = makeEl('tr', { text: `${idx} ${kindTxt}` });
      tr.querySelectorAll = () => [c0, c1, c2];
      return tr;
    };
    fcPrjRows.push(makePrjRow(1, '簽', 'old-sign'));
    fcPrjRows.push(makePrjRow(2, '函', 'old-letter'));

    const fcFrames = [];
    const fcPrjOk = makeEl('input', {
      id: 'elmOK',
      type: 'button',
      value: '確定',
      attrs: { onclick: 'OnOK()' },
      onClick: () => {
        fcLog.push('prj:ok');
        fcFrames.splice(1);
        fcMainDoc.body.textContent = '範本檔：函';
      },
    });
    const fcPrjAdd = makeEl('input', {
      id: 'elmAddnew',
      type: 'button',
      value: '新增一筆',
      attrs: { onclick: 'OnAddnew()' },
      onClick: () => {
        fcLog.push('prj:addnew');
        const td0 = makeEl('td', { text: '3' });
        const td1 = makeEl('td', { text: '函', onClick: () => fcLog.push('nf:pick:函') });
        const td2 = makeEl('td', { text: 'v' });
        const td3 = makeEl('td', { text: '函(稿)', onClick: () => fcLog.push('nf:pick:函') });
        const tr = makeEl('tr', { text: '3 函 v 函(稿)' });
        tr.querySelectorAll = () => [td0, td1, td2, td3];
        tr.querySelector = () => td3;
        const nfOk = makeEl('input', {
          type: 'button',
          value: '確定',
          attrs: { onclick: 'OnOK()' },
          onClick: () => {
            fcLog.push('nf:ok');
            fcPrjRows.push(makePrjRow(3, '函', 'new-letter-3'));
            fcFrames.pop();
          },
        });
        const nfDoc = makeDoc([nfOk]);
        nfDoc.querySelectorAll = (sel) => {
          if (sel.includes('#FDelmTable')) return [tr];
          if (sel.includes('password') || sel.includes('title')) return [];
          if (sel.includes('input[type="button"]')) return [nfOk];
          return [];
        };
        fcFrames.push(makeFrame('/file_system/docnet/dialog/files_dlg_newfile.htm', nfDoc));
      },
    });
    const fcPrjDoc = makeDoc([fcPrjOk, fcPrjAdd]);
    fcPrjDoc.querySelectorAll = (sel) => {
      if (sel.includes('#elmTable')) return fcPrjRows;
      if (sel.includes('password') || sel.includes('title')) return [];
      return [fcPrjOk, fcPrjAdd];
    };
    const fcTreeTrigger = makeEl('span', {
      text: '公文資料(可點選新增)',
      onClick: () => {
        fcLog.push('tree:open');
        fcFrames.push(makeFrame('/file_system/docnet/dialog/prjdoclist_edit.htm', fcPrjDoc));
      },
    });
    const fcTreeDoc = makeDoc([fcTreeTrigger]);
    fcTreeDoc.querySelectorAll = (sel) => (sel.includes('span') ? [fcTreeTrigger] : []);
    fcFrames.push(makeFrame('/file_system/docnet/frame/DocTree.htm', fcTreeDoc));
    const fcMain = makeFrame('/file_system/docnet/module/Main2.aspx', fcMainDoc, fcFrames);
    const fcRoot = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [fcMain]);
    const fcRes = await docnet.runFillAll({ docKind: '函', forceCreateNew: true, docDate: false }, { rootWin: fcRoot });
    assert.strictEqual(fcRes.ok, true);
    assert.strictEqual(fcRes.openedNewDoc, undefined, '新增完成應直接接續填寫，不應卡在一半');
    assert.strictEqual(fcPrjRows.length, 3, '原有簽與舊函皆須保留，並多出第 3 筆新函');
    assert.deepStrictEqual(fcLog, ['tree:open', 'prj:addnew', 'nf:pick:函', 'nf:ok', 'pick:new-letter-3', 'prj:ok']);

    // 20. DocTree 切換必須點最內層 <b>（不可點外層靜態 <div>），且新增文稿後若編輯區仍停在「簽」，應自動補點 DocTree 新稿切換
    const dtLog = [];
    const dtMainDoc = makeDoc([]);
    dtMainDoc.body.textContent = '範本檔：簽';
    const dtInnerB = makeEl('b', { text: '函', onClick: () => { dtLog.push('click:b'); dtMainDoc.body.textContent = '範本檔：函'; } });
    const dtOuterSpan = makeEl('span', { text: '函', onClick: () => dtLog.push('click:span') });
    dtOuterSpan.contains = (c) => c === dtInnerB;
    dtInnerB.parentElement = dtOuterSpan;
    const dtOuterDiv = makeEl('div', { text: '函', onClick: () => dtLog.push('click:div') });
    dtOuterDiv.contains = (c) => c === dtOuterSpan || c === dtInnerB;
    const dtTreeDoc = makeDoc([dtOuterDiv, dtOuterSpan, dtInnerB]);
    dtTreeDoc.querySelectorAll = (sel) => {
      if (sel.includes('password') || sel.includes('title')) return [];
      return sel.includes('b') ? [dtOuterSpan, dtInnerB] : [dtOuterDiv, dtOuterSpan, dtInnerB];
    };
    const dtMain = makeFrame('/file_system/docnet/module/Main2.aspx', dtMainDoc, [
      makeFrame('/file_system/docnet/frame/DocTree.htm', dtTreeDoc),
    ]);
    const dtRoot = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [dtMain]);
    const dtSw = await docnet.switchToDocKind('函', { rootWin: dtRoot });
    assert.strictEqual(dtSw.ok, true);
    assert.strictEqual(docnet.detectCurrentDocKind(dtRoot), '函');
    assert.deepStrictEqual(dtLog, ['click:b']);

    // 21. 除錯執行紀錄（runLog）與去識別化狀態快照（絕不外洩公文內容）
    assert.ok(Array.isArray(fcRes.runLog) && fcRes.runLog.length >= 5, 'runFillAll 應回傳逐步去識別化除錯 LOG');
    const logSteps = fcRes.runLog.map((x) => x.step);
    assert.ok(logSteps.includes('start:runFillAll') && logSteps.includes('newDoc_done'), 'LOG 應涵蓋啟動至新增完成關鍵節點');
    const inspWithLog = docnet.inspectWorkspace(dtRoot);
    assert.ok(inspWithLog.docState && Array.isArray(inspWithLog.docState.treeNodes), 'inspectWorkspace 應附帶去識別化 docState');

    // 22. prjdoclist_edit.htm 剛開啟時 #elmTable 為 0 筆（onload 延遲載入既有「簽」），必須等既有列載入完成才按「新增一筆」
    const delayLog = [];
    const delayMainDoc = makeDoc([]);
    delayMainDoc.body.textContent = '範本檔：簽';
    const delayPrjRows = [];
    const delayFrames = [];
    const makeDelayRow = (idx, k) => {
      const c0 = makeEl('td', { text: String(idx) });
      const c1 = makeEl('td', { text: k });
      const c2 = makeEl('td', { text: `${k}(稿)` });
      const tr = makeEl('tr', { text: `${idx} ${k}` });
      tr.querySelectorAll = () => [c0, c1, c2];
      return tr;
    };
    const delayPrjOk = makeEl('input', {
      id: 'elmOK',
      type: 'button',
      value: '確定',
      attrs: { onclick: 'OnOK()' },
      onClick: () => {
        delayLog.push(`ok:rows=${delayPrjRows.length}`);
        delayFrames.splice(1);
        delayMainDoc.body.textContent = '範本檔：函';
      },
    });
    const delayPrjAdd = makeEl('input', {
      id: 'elmAddnew',
      type: 'button',
      value: '新增一筆',
      attrs: { onclick: 'OnAddnew()' },
      onClick: () => {
        delayLog.push(`addnew:before=${delayPrjRows.length}`);
        const d0 = makeEl('td', { text: '3' });
        const d1 = makeEl('td', { text: '函' });
        const d2 = makeEl('td', { text: 'v' });
        const d3 = makeEl('td', { text: '函(稿)' });
        const dtr = makeEl('tr', { text: '3 函 v 函(稿)' });
        dtr.querySelectorAll = () => [d0, d1, d2, d3];
        const dnfOk = makeEl('input', {
          type: 'button',
          value: '確定',
          attrs: { onclick: 'OnOK()' },
          onClick: () => {
            delayPrjRows.push(makeDelayRow(delayPrjRows.length + 1, '函'));
            delayFrames.pop();
          },
        });
        const dnfDoc = makeDoc([dnfOk]);
        dnfDoc.querySelectorAll = (sel) => {
          if (sel.includes('#elmTable')) return [dtr];
          if (sel.includes('password') || sel.includes('title')) return [];
          if (sel.includes('input[type="button"]')) return [dnfOk];
          return [];
        };
        delayFrames.push(makeFrame('/file_system/docnet/dialog/files_dlg_newfile.htm', dnfDoc));
      },
    });
    const delayPrjDoc = makeDoc([delayPrjOk, delayPrjAdd]);
    delayPrjDoc.querySelectorAll = (sel) => {
      if (sel.includes('#elmTable')) return delayPrjRows;
      if (sel.includes('password') || sel.includes('title')) return [];
      return [delayPrjOk, delayPrjAdd];
    };
    const delayTreeBtn = makeEl('span', {
      text: '公文資料(可點選新增)',
      onClick: () => {
        delayFrames.push(makeFrame('/file_system/docnet/dialog/prjdoclist_edit.htm', delayPrjDoc));
        // 模擬實機 onload 延遲 240ms 才把原本的「簽」載入 #elmTable
        setTimeout(() => { delayPrjRows.push(makeDelayRow(1, '簽')); }, 240);
      },
    });
    const delayTreeDoc = makeDoc([delayTreeBtn]);
    delayTreeDoc.querySelectorAll = (sel) => (sel.includes('span') ? [delayTreeBtn] : []);
    delayFrames.push(makeFrame('/file_system/docnet/frame/DocTree.htm', delayTreeDoc));
    const delayMain = makeFrame('/file_system/docnet/module/Main2.aspx', delayMainDoc, delayFrames);
    const delayRoot = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [delayMain]);
    const delayRes = await docnet.openNewDocDialog('函', { rootWin: delayRoot, targetKind: '函' });
    assert.strictEqual(delayRes.ok, true);
    assert.strictEqual(delayRes.created, true);
    assert.deepStrictEqual(delayLog, ['addnew:before=1', 'ok:rows=2'], '必須等到既有「簽」(1 筆) 載入完成後才按新增一筆，最後保留簽＋函共 2 筆');
  }

  // 23. SPEED30 歸檔彈窗自動填入決行單位／決行人員（speeddropdownlist 連動非同步載入）與數量（#Quantity）＋ readArchiveModalState 抓取
  {
    const decSel = makeEl('select', { id: 'DecisionType', value: '' });
    decSel.options = [
      { value: '', textContent: '請選擇決行類別' },
      { value: '3', textContent: '單發' },
      { value: '6', textContent: '單位檔案室(存查)' },
    ];
    const decDesc = makeEl('textarea', { id: 'DecisionDescription', value: '' });
    const unitSel = makeEl('select', { id: 'DecisionDecisionUnitId', value: '' });
    const userSel = makeEl('select', { id: 'DecisionUserId', value: '' });
    const qtyInp = makeEl('input', { id: 'Quantity', type: 'number', value: '0' });
    const clsSel = makeEl('select', { id: 'ClassificationNumberIdentityList', value: '210299' });
    clsSel.options = [{ value: '210299', textContent: '210299 (其他,3年)' }];
    const confirmBtn = makeEl('a', { text: '確定' });

    const unitItems = [
      { Value: '', Text: '請選擇決行單位' },
      { Value: 'U01', Text: '測試分局 偵查隊' },
      { Value: 'U02', Text: '測試分局 分局長室' },
    ];
    let userItems = [{ Value: '', Text: '請選擇決行人員' }];
    let curUnitVal = '';
    let curUserVal = '';

    const unitWidget = {
      options: { dataTextField: 'Text', dataValueField: 'Value', optionLabel: '' },
      dataSource: { data: () => unitItems },
      value(v) {
        if (arguments.length) curUnitVal = String(v);
        return curUnitVal;
      },
      text() {
        const hit = unitItems.find((x) => x.Value === curUnitVal);
        return hit ? hit.Text : '請選擇決行單位';
      },
      trigger(ev) {
        if (ev === 'change' && curUnitVal === 'U01') {
          // 模擬選完決行單位後非同步 120ms 才載入決行人員清單
          setTimeout(() => {
            userItems = [
              { Value: '', Text: '請選擇決行人員' },
              { Value: 'P01', Text: '偵查隊長 王大明' },
              { Value: 'P02', Text: '副隊長 陳小華' },
            ];
          }, 120);
        }
      },
    };
    const userWidget = {
      options: { dataTextField: 'Text', dataValueField: 'Value', optionLabel: '' },
      dataSource: { data: () => userItems },
      value(v) {
        if (arguments.length) curUserVal = String(v);
        return curUserVal;
      },
      text() {
        const hit = userItems.find((x) => x.Value === curUserVal);
        return hit ? hit.Text : '請選擇決行人員';
      },
      trigger() {},
    };

    const aDoc = makeDoc([decSel, decDesc, unitSel, userSel, qtyInp, clsSel, confirmBtn]);
    const origQS = aDoc.querySelector.bind(aDoc);
    aDoc.querySelector = (sel) => {
      if (sel.includes('Confirmed')) return confirmBtn;
      return origQS(sel);
    };
    aDoc.defaultView.$ = (el) => ({
      data(key) {
        // 僅掛載於 kendoSpeedDropDownList（非 kendoDropDownList），驗證實機 data-role="speeddropdownlist" 相容性
        if (key === 'kendoSpeedDropDownList' && el === unitSel) return unitWidget;
        if (key === 'kendoSpeedDropDownList' && el === userSel) return userWidget;
        if (key === undefined) {
          if (el === unitSel) return { kendoSpeedDropDownList: unitWidget };
          if (el === userSel) return { kendoSpeedDropDownList: userWidget };
        }
        return null;
      },
      trigger() {},
    });

    const arcRes = await speed30.openAndFillArchiveModal(aDoc, '1150001237', {
      decisionType: '3',
      opinionText: '發',
      decisionUnit: '偵查隊',
      decisionUser: '王大明',
      quantity: '2',
    });
    assert.strictEqual(arcRes.ok, true);
    assert.strictEqual(curUnitVal, 'U01', '應支援 kendoSpeedDropDownList 並關鍵字命中決行單位');
    assert.strictEqual(curUserVal, 'P01', '應等待連動載入後關鍵字命中決行人員');
    assert.strictEqual(qtyInp.value, '2', '應將預設數量 0 更新為指定頁數 2');
    assert.strictEqual(arcRes.decisionUnit, '測試分局 偵查隊');
    assert.strictEqual(arcRes.decisionUser, '偵查隊長 王大明');
    assert.strictEqual(arcRes.quantity, '2');
    assert.strictEqual(arcRes.warnings.length, 0);
    assert.strictEqual(arcRes.issues.length, 0, '必填欄均已填妥時自動檢查不應回報異常');
    assert.ok(Array.isArray(arcRes.runLog) && arcRes.runLog.length >= 4, '應產出去識別化 runLog');
    assert.strictEqual(JSON.stringify(arcRes.runLog).includes('1150001237'), false, 'runLog 嚴禁外洩文號');
    assert.strictEqual(JSON.stringify(arcRes.runLog).includes('王大明'), false, 'runLog 嚴禁外洩人員姓名');
    assert.strictEqual(arcRes.snapshot.unitSelected, true);
    assert.strictEqual(arcRes.snapshot.userSelected, true);
    assert.strictEqual(arcRes.snapshot.quantityValid, true);
    assert.strictEqual(confirmBtn.clicks, 0, '安全護欄：絕不可自動點擊歸檔確定鈕');

    // readArchiveModalState 應能讀回目前視窗已選之單位／人員／數量供「📌 抓目前視窗並記住」使用
    const grabbed = speed30.readArchiveModalState(aDoc);
    assert.strictEqual(grabbed.ok, true);
    assert.strictEqual(grabbed.decisionType, '3');
    assert.strictEqual(grabbed.decisionUnit, '測試分局 偵查隊');
    assert.strictEqual(grabbed.decisionUser, '偵查隊長 王大明');
    assert.strictEqual(grabbed.quantity, '2');

    // 未命中之人員關鍵字不得中斷或清除已填欄位，僅附明確 warnings
    const missRes = await speed30.openAndFillArchiveModal(aDoc, '1150001237', {
      decisionType: '3',
      decisionUnit: '偵查隊',
      decisionUser: '不存在人員',
      quantity: '1',
    });
    assert.strictEqual(missRes.ok, true);
    assert.strictEqual(missRes.warnings.length, 1);
    assert.match(missRes.warnings[0], /決行人員未命中/);
    assert.ok(missRes.issues.some((x) => /決行人員未命中/.test(x.reason)), '未命中項目須進入自動檢查 issues 清單');
    assert.strictEqual(qtyInp.value, '1');
  }

  // 24. 預覽列印實機排雷：#ctlPageSelect 先存在時須等文稿／格式選單載入；「簽」「函稿」走一般列印，「函」走特殊列印（preview_printoption.htm）
  {
    const frames = [];
    let onPrintCount = 0;
    let onPrintExCount = 0;
    const pageSel = makeEl('select', { id: 'ctlPageSelect', options: [{ value: '1', textContent: '1' }], selectedIndex: 0 });
    const emptyDoc = makeEl('select', { id: 'ctlDocList', options: [] });
    const emptyFmt = makeEl('select', { id: 'ctlFormatList', options: [] });
    const pPrinterSel = makeEl('select', { id: 'elmPrinter', options: [{ value: 'p1', textContent: 'SHARP UD2 PCL6' }], selectedIndex: 0 });
    const pDuplex = makeEl('input', { id: 'elmDuplex', type: 'checkbox', checked: false });
    const pOk = makeEl('input', { id: 'elmOK', type: 'button', value: '確定', attrs: { onclick: 'OnOK()' } });
    const pFrame = makeFrame('/file_system/docnet/dialog/printer.htm', makeDoc([pPrinterSel, pDuplex, pOk], '選擇印表機'));
    const spPrintBtn = makeEl('input', { type: 'button', value: '列印', attrs: { onclick: 'OnPrint()' } });
    const spFrame = makeFrame('/file_system/docnet/dialog/preview_printoption.htm', makeDoc([spPrintBtn], '特殊列印'));

    let toolbarReady = false;
    const docSel = makeEl('select', {
      options: [
        { value: '1', textContent: '1.簽' },
        { value: '2', textContent: '2.簽' },
        { value: '3', textContent: '3.函' },
      ],
      selectedIndex: 2,
    });
    const fmtSel = makeEl('select', {
      options: [
        { value: '函稿', textContent: '函稿' },
        { value: '函', textContent: '函' },
        { value: '簽稿會核單', textContent: '簽稿會核單' },
      ],
      selectedIndex: 0,
    });
    // 切換文稿為「簽」時重建格式清單為「簽／簽稿會核單」；切回「函」時重建為「函稿／函」
    const origDispatch = docSel.dispatchEvent.bind(docSel);
    docSel.dispatchEvent = (ev) => {
      origDispatch(ev);
      if (ev && ev.type === 'change') {
        const cur = docSel.options[docSel.selectedIndex].textContent;
        if (/簽/.test(cur)) {
          fmtSel.options = [
            { value: '簽', textContent: '簽' },
            { value: '簽稿會核單', textContent: '簽稿會核單' },
          ];
          fmtSel.selectedIndex = 0;
        } else {
          fmtSel.options = [
            { value: '函稿', textContent: '函稿' },
            { value: '函', textContent: '函' },
            { value: '簽稿會核單', textContent: '簽稿會核單' },
          ];
          fmtSel.selectedIndex = 0;
        }
      }
    };
    const spTriggerBtn = makeEl('input', {
      type: 'button',
      value: '特殊列印',
      attrs: { onclick: 'UpdateDoc(OnPrintEx)' },
      onClick() {
        onPrintExCount += 1;
        frames.push(spFrame);
      },
    });
    const prevDoc = makeDoc([pageSel, emptyDoc, emptyFmt, spTriggerBtn], '預覽列印');
    const origQSA = prevDoc.querySelectorAll.bind(prevDoc);
    prevDoc.querySelectorAll = (sel) => {
      if (sel === 'select') {
        return toolbarReady ? [pageSel, emptyDoc, emptyFmt, docSel, fmtSel] : [pageSel, emptyDoc, emptyFmt];
      }
      return origQSA(sel);
    };
    const origQS2 = prevDoc.querySelector.bind(prevDoc);
    prevDoc.querySelector = (sel) => {
      if (sel.includes('ctlPrintExTR')) return spTriggerBtn;
      return origQS2(sel);
    };
    const prevFrame = makeFrame('/file_system/docnet/dialog/preview.htm', prevDoc);
    prevFrame.OnPrint = () => {
      onPrintCount += 1;
      frames.push(pFrame);
    };
    frames.push(prevFrame);
    const root24 = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), frames);

    // 模擬實機預覽視窗：#ctlPageSelect 在 0ms 即存在，但文稿／格式選單延遲 220ms 才載入
    setTimeout(() => { toolbarReady = true; }, 220);

    // (a) 選「簽」：必須等到文稿／格式選單載入，自動切到 2.簽 + 格式「簽」，並走一般列印（OnPrint）
    const signRes = await docnet.preparePrint('簽', { autoPrint: false, duplexMode: 'auto' }, { rootWin: root24 });
    assert.strictEqual(signRes.ok, true);
    assert.strictEqual(signRes.forcedStopReason || '', '', '等到文稿與格式選單後不應誤報找不到選單');
    assert.strictEqual(docSel.options[docSel.selectedIndex].textContent, '2.簽');
    assert.strictEqual(fmtSel.options[fmtSel.selectedIndex].textContent, '簽');
    assert.strictEqual(onPrintCount, 1, '列印「簽」應走一般列印 OnPrint()');
    assert.strictEqual(onPrintExCount, 0, '列印「簽」不可點特殊列印');
    frames.pop(); // 關閉 printer.htm

    // (b) 選「函稿」：應切回 3.函 + 格式「函稿」，並走一般列印（OnPrint）
    const draftRes = await docnet.preparePrint('函稿', { autoPrint: false, duplexMode: 'auto' }, { rootWin: root24 });
    assert.strictEqual(draftRes.ok, true);
    assert.strictEqual(draftRes.forcedStopReason || '', '');
    assert.strictEqual(docSel.options[docSel.selectedIndex].textContent, '3.函');
    assert.strictEqual(fmtSel.options[fmtSel.selectedIndex].textContent, '函稿');
    assert.strictEqual(onPrintCount, 2, '列印「函稿」應走一般列印 OnPrint()');
    assert.strictEqual(onPrintExCount, 0, '列印「函稿」不可點特殊列印');
    frames.pop(); // 關閉 printer.htm

    // (c) 選「函（有受文者）」：應切至 3.函 + 格式「函」，並改走「特殊列印」開啟 preview_printoption.htm
    const letterRes = await docnet.preparePrint('函', { autoPrint: true, duplexMode: 'auto' }, { rootWin: root24 });
    assert.strictEqual(letterRes.ok, true);
    assert.strictEqual(letterRes.specialPrint, true);
    assert.strictEqual(letterRes.pausedAtConfirm, true);
    assert.strictEqual(docSel.options[docSel.selectedIndex].textContent, '3.函');
    assert.strictEqual(fmtSel.options[fmtSel.selectedIndex].textContent, '函');
    assert.strictEqual(onPrintExCount, 1, '列印「函」必須走特殊列印才能印出受文者');
    assert.strictEqual(onPrintCount, 2, '列印「函」不可改走一般列印');
    assert.ok(Array.isArray(letterRes.runLog) && letterRes.runLog.some((e) => e.step === 'print_special_open'), '列印流程須寫入去識別化 runLog');
    assert.deepStrictEqual(letterRes.issues, []);
    assert.ok(String(spPrintBtn.style.outline || '').includes('#dc2626'), '應紅框標示特殊列印視窗的列印鈕');
  }

  // 25. 編輯頁點「✓ 下一筆」透過同源 window.opener 直接開下一筆公文＋無 opener／不同分頁／PIN 安全降級
  {
    const link5 = makeEl('a', { text: '1150001234', attrs: { 'data-speed-id': 'docNumber' } });
    const tr5 = makeEl('tr', { attrs: { 'data-uid': 'u5' } });
    tr5.classList = { contains: () => false };
    tr5.querySelector = (sel) => (sel.includes('docNumber') ? link5 : null);
    const gridEl = makeEl('div', { id: 'ToDoGrid' });
    gridEl.querySelector = () => null;
    gridEl.querySelectorAll = () => [tr5];
    const openerDoc = makeDoc([gridEl]);
    const openerWin = {
      closed: false,
      document: openerDoc,
      frames: [],
      $: () => ({ data: () => null }),
    };
    const eicWin = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]));
    eicWin.opener = openerWin;

    const okNext = docnet.openNextDocViaOpener('1150001234', eicWin);
    assert.strictEqual(okNext.ok, true);
    assert.strictEqual(link5.clicks, 1, '應直接點擊原清單頁中下一筆文號的開文連結');

    const missNext = docnet.openNextDocViaOpener('1150999999', eicWin);
    assert.strictEqual(missNext.ok, false);
    assert.strictEqual(missNext.fallbackToList, true, '找不到該文號時應回報安全降級回清單頁');

    eicWin.opener = null;
    const noOpener = docnet.openNextDocViaOpener('1150001234', eicWin);
    assert.strictEqual(noOpener.ok, false);
    assert.strictEqual(noOpener.fallbackToList, true, '無 opener 時應安全降級');

    openerDoc.title = '自然人憑證 PIN 碼驗證';
    eicWin.opener = openerWin;
    const pinNext = docnet.openNextDocViaOpener('1150001234', eicWin);
    assert.strictEqual(pinNext.ok, false);
    assert.strictEqual(pinNext.pinGuard, true, '清單頁出現憑證 PIN 視窗必須立即攔截');
  }

  // 26. 專案管制申請：非 #todo-PasswordPeriod 容器之新增鈕＋Kendo Grid incell 逐格填寫（預定工作事項→起日→迄日）與空白列沿用
  {
    const applyBtn26 = makeEl('a', { id: 'ApplyProjectControl', text: '申請' });
    const desc26 = makeEl('textarea', { id: 'ApplyDescription', value: '' });
    const deadline26 = makeEl('input', { id: 'ApplicationDeadline', value: '116/02/11' });
    const subj26 = makeEl('textarea', { id: 'Subject', value: '機密主旨絕不可寫進LOG' });
    const addBtn26 = makeEl('a', { text: '新增預定工作事項' });
    const saveBtn26 = makeEl('a', { text: '儲存預定工作事項' });

    let activeCell = -1;
    let rowCreated = false;
    const cellInputs = {
      2: makeEl('input', { id: 'PlanWorkItemDesc', name: 'PlanWorkItemDesc', value: '' }),
      3: makeEl('input', { id: 'PlanWorkDateTimeStart', name: 'PlanWorkDateTimeStart', value: '' }),
      4: makeEl('input', { id: 'PlanWorkDateTimeEnd', name: 'PlanWorkDateTimeEnd', value: '' }),
    };
    const tds = [0, 1, 2, 3, 4].map((idx) => {
      const td = makeEl('td', { text: idx === 0 ? '1' : (idx === 1 ? '刪除' : '') });
      td.querySelector = (sel) => (activeCell === idx && /input|textarea/i.test(sel) ? cellInputs[idx] : null);
      td.click = () => { td.clicks += 1; activeCell = idx; };
      return td;
    });
    const rowTr = makeEl('tr');
    rowTr.querySelectorAll = (sel) => (sel === 'td' ? tds : []);
    tds.forEach((td, idx) => {
      td.closest = (sel) => (sel === 'tr' ? rowTr : (sel === 'td' ? td : null));
      if (cellInputs[idx]) {
        cellInputs[idx].closest = (sel) => (sel === 'td' ? td : (sel === 'tr' ? rowTr : null));
      }
    });

    const thTexts = ['123', '功能', '預定工作事項', '預定作業時間起', '預定作業時間迄'];
    const ths = thTexts.map((t) => makeEl('th', { text: t }));
    const grid26 = makeEl('div', { id: 'CustomWorkItemGrid' });
    grid26.querySelectorAll = (sel) => {
      if (sel === 'th' || sel.includes('thead th')) return ths;
      if (sel.includes('tbody tr')) return rowCreated ? [rowTr] : [];
      return [];
    };

    const origAddClick = addBtn26.click.bind(addBtn26);
    addBtn26.click = () => {
      origAddClick();
      rowCreated = true;
      activeCell = 2; // incell 模式點擊新增後只展開第一格（預定工作事項）
    };

    const modal26 = makeEl('div', { id: 'ApplyModalBox' });
    modal26.querySelectorAll = (sel) => {
      if (sel.includes('a, button')) return [addBtn26, saveBtn26, applyBtn26];
      if (sel.includes('data-role="grid"') || sel.includes('.k-grid')) return [grid26];
      if (sel.includes('PlanWorkItemDesc')) return activeCell === 2 ? [cellInputs[2]] : [];
      if (sel.includes('PlanWorkDateTimeStart')) return activeCell === 3 ? [cellInputs[3]] : [];
      if (sel.includes('PlanWorkDateTimeEnd')) return activeCell === 4 ? [cellInputs[4]] : [];
      return [];
    };
    applyBtn26.closest = (sel) => (sel.includes('.k-window') ? modal26 : null);

    const doc26 = makeDoc([applyBtn26, desc26, deadline26, subj26, addBtn26, saveBtn26, grid26]);
    const origQ = doc26.querySelector.bind(doc26);
    const origQA = doc26.querySelectorAll.bind(doc26);
    const origById = doc26.getElementById.bind(doc26);
    doc26.getElementById = (id) => {
      if (id === 'PlanWorkItemDesc') return activeCell === 2 ? cellInputs[2] : null;
      if (id === 'PlanWorkDateTimeStart') return activeCell === 3 ? cellInputs[3] : null;
      if (id === 'PlanWorkDateTimeEnd') return activeCell === 4 ? cellInputs[4] : null;
      return origById(id);
    };
    doc26.querySelector = (sel) => {
      if (sel.includes('PlanWorkItemDesc')) return activeCell === 2 ? cellInputs[2] : null;
      if (sel.includes('PlanWorkDateTimeStart')) return activeCell === 3 ? cellInputs[3] : null;
      if (sel.includes('PlanWorkDateTimeEnd')) return activeCell === 4 ? cellInputs[4] : null;
      return origQ(sel);
    };
    doc26.querySelectorAll = (sel) => {
      if (sel.includes('a, button')) return [addBtn26, saveBtn26, applyBtn26];
      if (sel.includes('data-role="grid"') || sel.includes('.k-grid')) return [grid26];
      if (sel.includes('PlanWorkItemDesc')) return activeCell === 2 ? [cellInputs[2]] : [];
      if (sel.includes('PlanWorkDateTimeStart')) return activeCell === 3 ? [cellInputs[3]] : [];
      if (sel.includes('PlanWorkDateTimeEnd')) return activeCell === 4 ? [cellInputs[4]] : [];
      return origQA(sel);
    };
    const savedItem = {
      PlanWorkItemDesc: '',
      PlanWorkDateTimeStart: '',
      PlanWorkDateTimeEnd: '',
      set(k, v) { this[k] = v; },
    };
    const kendoGrid26 = {
      options: { editable: 'incell' },
      dataSource: { options: { schema: { model: { fields: {} } } }, data: () => (rowCreated ? [savedItem] : []) },
      editCell(el) {
        const target = el && el[0] ? el[0] : el;
        const idx = tds.indexOf(target);
        if (idx >= 2) activeCell = idx;
      },
      closeCell() {
        if (activeCell === 2) savedItem.PlanWorkItemDesc = cellInputs[2].value;
        if (activeCell === 3) savedItem.PlanWorkDateTimeStart = cellInputs[3].value;
        if (activeCell === 4) savedItem.PlanWorkDateTimeEnd = cellInputs[4].value;
        activeCell = -1;
      },
      dataItem: () => savedItem,
    };
    doc26.defaultView.$ = (el) => {
      if (el === grid26) return { data: (k) => (k === 'kendoGrid' ? kendoGrid26 : null) };
      return { 0: el, data: () => null, trigger() {} };
    };

    const res26 = await speed30.fillExtensionModal({
      reason: '{主旨}',
    }, doc26);
    assert.strictEqual(res26.ok, true);
    assert.strictEqual(res26.warning, '', 'incell 逐格填寫完成不應報欄位不齊警告');
    assert.strictEqual(addBtn26.clicks, 1, '應命中 modal 內非 #todo-PasswordPeriod 的新增預定工作事項按鈕');
    assert.strictEqual(saveBtn26.clicks, 1, '應點擊儲存預定工作事項');
    assert.strictEqual(applyBtn26.clicks, 0, '最保守護欄：絕不自動點擊申請');
    assert.strictEqual(cellInputs[2].value, '機密主旨絕不可寫進LOG');
    assert.strictEqual(desc26.value, cellInputs[2].value);
    assert.ok(/^\d{3}\/\d{2}\/\d{2}$/.test(cellInputs[3].value), '應填入中華民國曆起日');
    assert.strictEqual(cellInputs[4].value, '116/02/11', '應填入變更後限辦日期');
    assert.ok(res26.runLog.some((e) => e.step === 'plan_add_btn' && e.via === 'modal_text'));
    assert.ok(res26.runLog.some((e) => e.step === 'plan_incell_start' && e.opened === true));
    assert.ok(res26.runLog.some((e) => e.step === 'plan_incell_end' && e.opened === true));
    assert.ok(!JSON.stringify(res26.runLog).includes('機密主旨'), 'runLog 嚴禁洩漏主旨文字');
    assert.ok(!JSON.stringify(res26.snapshot).includes('機密主旨'), 'snapshot 嚴禁洩漏主旨文字');

    // (b) 若畫面上已有一列完全空白的預定工作事項（例如前次未填完），重按不應再重複點新增疊出第 2 筆空白列，且未另傳 workItemTemplate 時應同步使用申請原因
    activeCell = -1;
    cellInputs[2].value = '';
    cellInputs[3].value = '';
    cellInputs[4].value = '';
    savedItem.PlanWorkItemDesc = '';
    savedItem.PlanWorkDateTimeStart = '';
    savedItem.PlanWorkDateTimeEnd = '';
    const res26b = await speed30.fillExtensionModal({
      reason: '案情複雜申請專案管制。',
    }, doc26);
    assert.strictEqual(res26b.ok, true);
    assert.strictEqual(res26b.warning, '');
    assert.strictEqual(addBtn26.clicks, 1, '已有空白列時應直接編輯該列，不可重複點擊新增疊出多筆空白列');
    assert.strictEqual(saveBtn26.clicks, 2);
    assert.strictEqual(cellInputs[2].value, '案情複雜申請專案管制。', '未另指定 workItemTemplate 時預定工作事項應直接同步採用申請原因');
    assert.strictEqual(cellInputs[4].value, '116/02/11');

    // (c) 實機重現：畫面上存在隱藏的 PlanWorkDateTimeStart / PlanWorkDateTimeEnd（type=hidden），
    //     且點新增後建立空白列（無預開輸入框）時，必須忽略隱藏欄位、開啟空白列逐格填入並儲存
    const hiddenStart = makeEl('input', { id: 'PlanWorkDateTimeStart', name: 'PlanWorkDateTimeStart', type: 'hidden' });
    const hiddenEnd = makeEl('input', { id: 'PlanWorkDateTimeEnd', name: 'PlanWorkDateTimeEnd', type: 'hidden' });
    activeCell = -1;
    rowCreated = false;
    cellInputs[2].value = '';
    cellInputs[3].value = '';
    cellInputs[4].value = '';
    savedItem.PlanWorkItemDesc = '';
    savedItem.PlanWorkDateTimeStart = '';
    savedItem.PlanWorkDateTimeEnd = '';
    addBtn26.click = () => {
      origAddClick();
      rowCreated = true;
      activeCell = -1; // 模擬實機點擊新增後產生空白列但未自動展開儲存格輸入框
    };
    const prevDocQA = doc26.querySelectorAll;
    const prevModalQA = modal26.querySelectorAll;
    modal26.querySelectorAll = (sel) => {
      if (sel.includes('PlanWorkDateTimeStart')) return activeCell === 3 ? [hiddenStart, cellInputs[3]] : [hiddenStart];
      if (sel.includes('PlanWorkDateTimeEnd')) return activeCell === 4 ? [hiddenEnd, cellInputs[4]] : [hiddenEnd];
      return prevModalQA(sel);
    };
    doc26.querySelectorAll = (sel) => {
      if (sel.includes('PlanWorkDateTimeStart')) return activeCell === 3 ? [hiddenStart, cellInputs[3]] : [hiddenStart];
      if (sel.includes('PlanWorkDateTimeEnd')) return activeCell === 4 ? [hiddenEnd, cellInputs[4]] : [hiddenEnd];
      return prevDocQA(sel);
    };
    const res26c = await speed30.fillExtensionModal({
      reason: '忽略隱藏欄位並填寫空白列測試。',
    }, doc26);
    assert.strictEqual(res26c.ok, true);
    assert.strictEqual(res26c.warning, '', '隱藏的日期欄位絕不可觸發「預定工作事項欄位不齊」誤判');
    assert.strictEqual(cellInputs[2].value, '忽略隱藏欄位並填寫空白列測試。');
    assert.ok(/^\d{3}\/\d{2}\/\d{2}$/.test(cellInputs[3].value));
    assert.strictEqual(cellInputs[4].value, '116/02/11');
    assert.strictEqual(saveBtn26.clicks, 3, '填完三格後必須點擊儲存預定工作事項');
    assert.ok(res26c.runLog.some((e) => e.step === 'plan_after_save' && e.hasDesc && e.hasStart && e.hasEnd));
  }

  // 27. 列印總頁數慢載入／延遲更新防誤判單面：從 1 頁簽切到 2 頁函稿（超過 1.8 秒才更新為共 2 頁）＋進 printer.htm 即時複驗頁數
  {
    const docSel27 = makeEl('select', {
      options: [
        { value: '1', textContent: '1.簽' },
        { value: '2', textContent: '2.函' },
      ],
      selectedIndex: 0,
    });
    const fmtSel27 = makeEl('select', {
      options: [
        { value: 's', textContent: '簽' },
      ],
      selectedIndex: 0,
    });
    const pageSel27 = makeEl('select', {
      options: [{ value: '1', textContent: '1' }],
      selectedIndex: 0,
    });
    const docBox27 = makeEl('div', { text: '文稿' });
    const fmtBox27 = makeEl('div', { text: '格式' });
    const pageBox27 = makeEl('div', { text: '第 1 頁' });
    docSel27.closest = () => docBox27;
    fmtSel27.closest = () => fmtBox27;
    pageSel27.closest = () => pageBox27;

    const pvDoc27 = makeDoc([docSel27, fmtSel27, pageSel27], '預覽列印');
    pvDoc27.body.textContent = '選項 列印 共 1 頁 第 1 頁';
    const childPreviewDoc27 = makeDoc([], '內嵌預覽');
    childPreviewDoc27.body.textContent = '第1頁 共1頁';
    const childFrame27 = makeFrame('/file_system/docnet/frame/PreviewDoc.htm', childPreviewDoc27);
    const pvFrame27 = makeFrame('/file_system/docnet/dialog/preview.htm', pvDoc27, [childFrame27]);

    const origDocDispatch27 = docSel27.dispatchEvent.bind(docSel27);
    docSel27.dispatchEvent = (ev) => {
      origDocDispatch27(ev);
      if (ev && ev.type === 'change' && docSel27.selectedIndex === 1) {
        fmtSel27.options = [
          { value: 'd', textContent: '函稿' },
          { value: 'l', textContent: '函' },
        ];
        fmtSel27.selectedIndex = 0;
        // 模擬實機 DocNet 切換文稿後延遲 2.1 秒（超過舊版 1.8 秒上限）才完成 2 頁預覽渲染
        childPreviewDoc27.readyState = 'loading';
        setTimeout(() => {
          pvDoc27.body.textContent = '選項 列印 共 2 頁 第 1 頁';
          pageSel27.options = [
            { value: '1', textContent: '1' },
            { value: '2', textContent: '2' },
          ];
          childPreviewDoc27.body.textContent = '第1頁 共2頁';
          childPreviewDoc27.readyState = 'complete';
        }, 2100);
      }
    };

    const pSel27 = makeEl('select', {
      id: 'elmPrinter',
      options: [{ value: '0', textContent: 'SHARP UD2 PCL6 (黑白)' }],
      selectedIndex: 0,
    });
    const duplex27 = makeEl('input', { id: 'elmDuplex', type: 'checkbox', checked: false });
    const ok27 = makeEl('input', { id: 'elmOK', type: 'button', value: '確定' });
    const pDoc27 = makeDoc([pSel27, duplex27, ok27], '列印');
    const pFrame27 = makeFrame('/file_system/docnet/dialog/printer.htm', pDoc27);
    const frames27 = [pvFrame27];
    ok27.click = () => { ok27.clicks += 1; frames27.pop(); };
    pvFrame27.OnPrint = () => { frames27.push(pFrame27); };
    const root27 = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), frames27);

    const res27 = await docnet.preparePrint('函稿', {
      printerKeyword: 'SHARP',
      duplexMode: 'auto',
      autoPrint: true,
    }, { rootWin: root27 });

    assert.strictEqual(res27.ok, true);
    assert.strictEqual(res27.pageCount, 2, '超過 1.8 秒才載入完成的 2 頁公文必須準確測得 2 頁，絕不可誤判為 1 頁');
    assert.strictEqual(duplex27.checked, true, '共 2 頁必須自動勾選雙面列印');
    assert.match(res27.summary, /共 2 頁 → 自動雙面/);
    assert.ok(res27.runLog.some((e) => e.step === 'print_page_detect' && e.final === 2 && e.agree === true));
  }

  // 28. Codex 稽核 7 項紅燈阻斷＋重要缺口回歸測試（函缺特殊列印禁掉一般列印、簽格式漂移、雙面停用禁送印、副本切換失敗中止、中途 HiPKI 帶 pinGuard、西元限辦日轉民國與儲存讀回驗證）
  {
    const makePrintScenario = ({ docOpts, fmtOpts, pages = 2, duplexDisabled = false, hasSpecial = false, onPrintHook = null }) => {
      const docSel = makeEl('select', { options: docOpts, selectedIndex: 0 });
      const fmtSel = makeEl('select', { options: fmtOpts, selectedIndex: 0 });
      const pageSel = makeEl('select', {
        id: 'ctlPageSelect',
        options: Array.from({ length: pages }, (_, i) => ({ value: String(i + 1), textContent: String(i + 1) })),
        selectedIndex: 0,
      });
      const dBox = makeEl('div', { text: '文稿' });
      const fBox = makeEl('div', { text: '格式' });
      docSel.closest = () => dBox;
      fmtSel.closest = () => fBox;
      const pvEls = [docSel, fmtSel, pageSel];
      if (hasSpecial) pvEls.push(makeEl('tr', { id: 'ctlPrintExTR', text: '特殊列印' }));
      const pvDoc = makeDoc(pvEls, '預覽列印');
      pvDoc.body.textContent = `選項 列印 共 ${pages} 頁 第 1 頁`;
      const pvFrame = makeFrame('/file_system/docnet/dialog/preview.htm', pvDoc);
      const pSel = makeEl('select', { id: 'elmPrinter', options: [{ value: '0', textContent: 'SHARP' }], selectedIndex: 0 });
      const duplex = makeEl('input', { id: 'elmDuplex', type: 'checkbox', checked: false });
      duplex.disabled = Boolean(duplexDisabled);
      const ok = makeEl('input', { id: 'elmOK', type: 'button', value: '確定' });
      const pDoc = makeDoc([pSel, duplex, ok], '列印');
      const pFrame = makeFrame('/file_system/docnet/dialog/printer.htm', pDoc);
      const frames = [pvFrame];
      let onPrintCalls = 0;
      ok.click = () => { ok.clicks += 1; frames.pop(); };
      pvFrame.OnPrint = () => {
        onPrintCalls += 1;
        frames.push(pFrame);
        if (onPrintHook) onPrintHook({ docSel, fmtSel, pDoc });
      };
      const root = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), frames);
      return { root, ok, duplex, getOnPrintCalls: () => onPrintCalls };
    };

    // 28(a) 選「函」但找不到特殊列印入口 → 必須直接紅框停手，絕不呼叫一般列印 OnPrint()
    const s28a = makePrintScenario({
      docOpts: [{ value: '2', textContent: '2.函' }],
      fmtOpts: [{ value: 'l', textContent: '函' }, { value: 'd', textContent: '函稿' }],
      pages: 1,
      hasSpecial: false,
    });
    const r28a = await docnet.preparePrint('函', { printerKeyword: 'SHARP', duplexMode: 'auto', autoPrint: true }, { rootWin: s28a.root });
    assert.strictEqual(r28a.autoClickedOk, false, '函找不到特殊列印入口時絕不可自動送印');
    assert.strictEqual(s28a.getOnPrintCalls(), 0, '函找不到特殊列印入口時絕不可掉進一般列印');
    assert.strictEqual(s28a.ok.clicks, 0);
    assert.match(r28a.forcedStopReason, /特殊列印/);

    // 28(b) 選「簽」但進印表機視窗前格式被切成「函稿」→ 必須在點擊確定前複驗攔截
    const s28b = makePrintScenario({
      docOpts: [{ value: '1', textContent: '1.簽' }, { value: '2', textContent: '2.函' }],
      fmtOpts: [{ value: 's', textContent: '簽' }, { value: 'd', textContent: '函稿' }],
      pages: 1,
      onPrintHook({ fmtSel }) { fmtSel.selectedIndex = 1; },
    });
    const r28b = await docnet.preparePrint('簽', { printerKeyword: 'SHARP', duplexMode: 'auto', autoPrint: true }, { rootWin: s28b.root });
    assert.strictEqual(r28b.autoClickedOk, false, '簽於送印前格式漂移為函稿時必須停手');
    assert.strictEqual(s28b.ok.clicks, 0);
    assert.match(r28b.forcedStopReason, /格式|文稿/);

    // 28(c) 確認為 2 頁但雙面選項被停用（disabled）→ 必須紅框停手，絕不以單面自動送印
    const s28c = makePrintScenario({
      docOpts: [{ value: '2', textContent: '2.函' }],
      fmtOpts: [{ value: 'd', textContent: '函稿' }],
      pages: 2,
      duplexDisabled: true,
    });
    const r28c = await docnet.preparePrint('函稿', { printerKeyword: 'SHARP', duplexMode: 'auto', autoPrint: true }, { rootWin: s28c.root });
    assert.strictEqual(r28c.autoClickedOk, false, '2 頁公文雙面選項停用時不可自動點擊確定');
    assert.strictEqual(s28c.ok.clicks, 0);
    assert.match(r28c.forcedStopReason, /單雙面/);

    // 28(d) 受文者視窗點擊「副本」頁籤但實際未切換成功（仍停留在正本）→ 必須中止，絕不將副本加入正本
    const toTab = makeEl('a', { text: '正本', attrs: { class: 'TabSelected' } });
    const ccTab = makeEl('a', { text: '副本', attrs: { class: 'TabNormal' } });
    const accInp = makeEl('input', { id: 'elmInput', value: '' });
    const accAdd = makeEl('input', { id: 'elmAddnew', type: 'button', value: '新增' });
    const accOk = makeEl('input', { type: 'button', value: '確定', attrs: { onclick: 'OnOK()' } });
    const accDoc = makeDoc([toTab, ccTab, accInp, accAdd, accOk]);
    const accFrame = makeFrame('/file_system/docnet/instance/acceptersx.htm', accDoc);
    const accRoot = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [accFrame]);
    await assert.rejects(
      () => docnet.fillRecipients({ recipientsCc: '本分局偵查隊' }, { rootWin: accRoot }),
      /無法確認「副本」已切換/,
      '副本頁籤未實際切換成功時必須立即中止防誤寫入正本'
    );
    assert.strictEqual(accAdd.clicks, 0, '副本未切換成功前絕不可點擊新增受文者');

    // 28(e) 專案管制：西元限辦日（2027/02/11）須正規化為民國 116/02/11；儲存後若讀回無該筆列須報錯且 ok=false；中途 HiPKI 例外須帶 pinGuard=true
    const apply28 = makeEl('a', { id: 'ApplyProjectControl', text: '申請' });
    const desc28 = makeEl('textarea', { id: 'ApplyDescription', value: '' });
    const dead28 = makeEl('input', { id: 'ApplicationDeadline', value: '2027/02/11' });
    const save28 = makeEl('a', { text: '儲存預定工作事項' });
    const grid28 = makeEl('div', { id: 'PlanWorkItemGrid' });
    const dsRows28 = [];
    const doc28 = makeDoc([apply28, desc28, dead28, save28, grid28]);
    const origQA28 = doc28.querySelectorAll.bind(doc28);
    doc28.querySelectorAll = (sel) => {
      if (sel.includes('a, button')) return [save28, apply28];
      return origQA28(sel);
    };
    doc28.defaultView.$ = (el) => (el === grid28 ? {
      data: (k) => (k === 'kendoGrid' ? {
        dataSource: {
          options: { schema: { model: { fields: {} } } },
          data: () => dsRows28,
          add(row) { dsRows28.push(row); },
        },
      } : null),
    } : { data: () => null, trigger() {} });

    const r28eOk = await speed30.fillExtensionModal({ reason: '西元轉民國驗證' }, doc28);
    assert.strictEqual(r28eOk.ok, true);
    assert.strictEqual(r28eOk.endRoc, '116/02/11', '西元限辦日應正規化為民國 116/02/11');
    assert.strictEqual(dsRows28[0].PlanWorkDateTimeEnd, '116/02/11');

    // 儲存後 dataSource 清空（模擬儲存驗證失敗）→ ok 必為 false 且回報 issues
    save28.click = () => { save28.clicks += 1; dsRows28.length = 0; };
    const r28eFail = await speed30.fillExtensionModal({ reason: '儲存讀回失敗測試' }, doc28);
    assert.strictEqual(r28eFail.ok, false, '儲存後讀回不到該筆工作事項時不可回報 ok=true');
    assert.ok(r28eFail.issues.length > 0);

    // 執行中途跳出 HiPKI → 拋出例外必帶 pinGuard=true
    save28.click = () => { doc28.title = 'HiPKI 憑證驗證'; };
    await assert.rejects(
      () => speed30.fillExtensionModal({ reason: '中途 HiPKI 測試' }, doc28),
      (err) => Boolean(err && err.pinGuard === true && /憑證/.test(err.message)),
      '專案管制中途出現 HiPKI 必須拋出 pinGuard=true 例外'
    );
  }

  // 29. 簡易存查改用「便簽」：預設範本與舊版 v2 自動遷移、便簽偵測與切換不誤覆蓋「簽」、新增樣板精準選「便簽」
  {
    const defArchive = store.normalizeConfig(null).templates.find((t) => t.id === 'tpl-sign-archive');
    assert.strictEqual(defArchive.newDocKeyword, '便簽', '預設簡易存查範本應使用「便簽」');

    const migrated = store.normalizeConfig({
      version: 2,
      templates: [{ id: 'tpl-sign-archive', label: '簡易存查（擬存參）', docKind: '簽', newDocKeyword: '', level: '第二層決行' }],
    });
    assert.strictEqual(migrated.version, 3);
    assert.strictEqual(migrated.templates[0].newDocKeyword, '便簽', 'v2 舊設定之預設簡易存查應自動升級為便簽');

    const keptCustom = store.normalizeConfig({
      version: 3,
      templates: [{ id: 'tpl-sign-archive', label: '簡易存查（擬存參）', docKind: '簽', newDocKeyword: '', level: '第二層決行' }],
    });
    assert.strictEqual(keptCustom.templates[0].newDocKeyword, '', 'v3 使用者主動清空樣板關鍵字時不可強迫覆寫');

    // 停在「簽」畫面時切往「便簽」須點 DocTree 的便簽節點，絕不誤判已在目標
    const mainDoc29 = makeDoc([]);
    mainDoc29.body.textContent = '範本檔：簽';
    const treeSign = makeEl('span', { text: '簽', onClick() { mainDoc29.body.textContent = '範本檔：簽'; } });
    const treeMemo = makeEl('span', { text: '便簽', onClick() { mainDoc29.body.textContent = '範本檔：便簽'; } });
    const treeDoc29 = makeDoc([treeSign, treeMemo]);
    treeDoc29.querySelectorAll = (sel) => (sel === 'b, span, a' ? [treeSign, treeMemo] : []);
    const mainFrame29 = makeFrame('/file_system/docnet/module/Main2.aspx', mainDoc29);
    const treeFrame29 = makeFrame('/file_system/docnet/frame/DocTree.htm', treeDoc29);
    const root29 = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [mainFrame29, treeFrame29]);

    const swMemo = await docnet.switchToDocKind('便簽', { rootWin: root29 });
    assert.strictEqual(swMemo.ok, true);
    assert.strictEqual(swMemo.switched, true, '停在簽時必須切換至便簽而非誤判已在目標');
    assert.strictEqual(treeMemo.clicks, 1);
    assert.strictEqual(docnet.detectCurrentDocKind(root29), '簽', '便簽大類應歸為簽以相容既有護欄');
    assert.strictEqual(docnet.detectWorkspaceState(root29).label, '便簽編輯', '狀態列應顯示便簽編輯');

    const swBackSign = await docnet.switchToDocKind('簽', { rootWin: root29 });
    assert.strictEqual(swBackSign.ok, true);
    assert.strictEqual(swBackSign.switched, true, '停在便簽時切一般簽必須切回簽節點');
    assert.strictEqual(treeSign.clicks, 1);

    // 新增樣板視窗同時有「簽」與「便簽」兩列時，以 keyword='便簽' 必須精準點選便簽列
    const tdSign29 = makeEl('td', { text: '簽' });
    const trSign29 = makeEl('tr', { text: '1 簽', attrs: { class: 'cssTD' } });
    trSign29.querySelectorAll = () => [makeEl('td', { text: '1' }), tdSign29];
    const tdMemo29 = makeEl('td', { text: '便簽' });
    const trMemo29 = makeEl('tr', { text: '23 便簽', attrs: { class: 'cssTD' } });
    trMemo29.querySelectorAll = () => [makeEl('td', { text: '23' }), tdMemo29];
    const nfOk29 = makeEl('input', {
      id: 'elmOK',
      type: 'button',
      value: '確定',
      attrs: { onclick: 'OnOK()' },
      onClick() {
        const idx = rootNf29.frames.indexOf(nfFrame29);
        if (idx >= 0) rootNf29.frames.splice(idx, 1);
        mainDoc29.body.textContent = '範本檔：便簽';
      },
    });
    const nfDoc29 = makeDoc([nfOk29]);
    nfDoc29.querySelectorAll = (sel) => (sel.includes('#elmTable') ? [trSign29, trMemo29] : []);
    const nfFrame29 = makeFrame('/file_system/docnet/dialog/files_dlg_newfile.htm', nfDoc29);
    const rootNf29 = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [mainFrame29, nfFrame29]);
    const newMemoRes = await docnet.openNewDocDialog('便簽', { rootWin: rootNf29, targetKind: '便簽', autoConfirm: true });
    assert.strictEqual(newMemoRes.created, true);
    assert.strictEqual(tdMemo29.clicks, 1, '新增便簽時必須精準點選便簽樣板列');
    assert.strictEqual(tdSign29.clicks, 0, '新增便簽時絕不可點到一般簽樣板列');
    assert.strictEqual(nfOk29.clicks, 1);

    // 30. 單列快捷鈕改附掛於「主旨」下方（不動原生表頭／欄寬／欄位索引）＋多 Grid 優先挑選可見公文清單
    const makeDomNode = (tag, text = '', cls = '') => {
      const node = {
        tagName: tag.toUpperCase(),
        textContent: text,
        className: cls,
        style: {},
        dataset: {},
        children: [],
        attributes: {},
        classList: {
          contains(c) { return String(node.className || '').split(/\s+/).includes(c); },
          add(c) { if (!this.contains(c)) node.className = (node.className ? `${node.className} ${c}` : c); },
        },
        setAttribute(k, v) { node.attributes[k] = String(v); },
        getAttribute(k) { return node.attributes[k] || null; },
        appendChild(ch) { ch.parentNode = node; node.children.push(ch); return ch; },
        insertBefore(ch, ref) {
          ch.parentNode = node;
          const idx = ref ? node.children.indexOf(ref) : -1;
          if (idx >= 0) node.children.splice(idx, 0, ch);
          else node.children.push(ch);
          return ch;
        },
        remove() {
          if (node.parentNode) {
            const idx = node.parentNode.children.indexOf(node);
            if (idx >= 0) node.parentNode.children.splice(idx, 1);
          }
        },
        addEventListener() {},
        querySelector(sel) {
          const all = node.querySelectorAll(sel);
          return all[0] || null;
        },
        querySelectorAll(sel) {
          const out = [];
          const match = (el) => {
            if (sel === 'colgroup') return el.tagName === 'COLGROUP';
            if (sel === 'col.gw-helper-col') return el.tagName === 'COL' && el.classList.contains('gw-helper-col');
            if (sel === 'thead tr' || sel === 'thead tr:not(.k-filter-row)') return el.tagName === 'TR' && el.parentNode && el.parentNode.tagName === 'THEAD';
            if (sel === '.gw-helper-inline') return el.classList.contains('gw-helper-inline');
            if (sel === '.gw-helper-th') return el.classList.contains('gw-helper-th');
            if (sel === '.gw-helper-td') return el.classList.contains('gw-helper-td');
            if (sel === 'a.page-slide-click') return el.tagName === 'A' && el.classList.contains('page-slide-click');
            if (sel.includes('data-field="SubjectDisplay"')) return el.tagName === 'TD' && (el.getAttribute('data-field') === 'SubjectDisplay' || el.getAttribute('data-field') === 'Subject');
            if (sel.includes('tbody tr')) return el.tagName === 'TR' && el.parentNode && el.parentNode.tagName === 'TBODY' && Boolean(el.getAttribute('data-uid'));
            if (sel === 'a[data-speed-id="docNumber"]') return el.tagName === 'A' && el.getAttribute('data-speed-id') === 'docNumber';
            if (sel === 'a[data-speed-id="applyDocToProjectControl"]') return el.tagName === 'A' && el.getAttribute('data-speed-id') === 'applyDocToProjectControl';
            if (sel.includes('.gw-helper-inline') || sel.includes('.gw-helper-col')) {
              return (sel.includes('.gw-helper-inline') && el.classList.contains('gw-helper-inline'))
                || el.classList.contains('gw-helper-col')
                || el.classList.contains('gw-helper-th')
                || el.classList.contains('gw-helper-td');
            }
            return false;
          };
          const walk = (cur) => {
            for (const ch of cur.children) {
              if (match(ch)) out.push(ch);
              walk(ch);
            }
          };
          walk(node);
          return out;
        },
      };
      return node;
    };

    const hCols = makeDomNode('colgroup');
    const cCols = makeDomNode('colgroup');
    const hTr = makeDomNode('tr');
    const bTr = makeDomNode('tr');
    bTr.setAttribute('data-uid', 'u-30');
    const headers30 = ['序', '選', '文', '速', '密', '公文文號', '主旨'];
    headers30.forEach((lbl) => {
      hCols.appendChild(makeDomNode('col'));
      cCols.appendChild(makeDomNode('col'));
      hTr.appendChild(makeDomNode('th', lbl));
      const cell = makeDomNode('td', '');
      if (lbl === '公文文號') {
        const a = makeDomNode('a', '1150001235');
        a.setAttribute('data-speed-id', 'docNumber');
        cell.appendChild(a);
      } else if (lbl === '主旨') {
        cell.setAttribute('data-field', 'SubjectDisplay');
        const subjA = makeDomNode('a', '拘解測試案', 'page-slide-click');
        cell.appendChild(subjA);
      }
      bTr.appendChild(cell);
    });
    const hTable = makeDomNode('table');
    hTable.style.width = '1000px';
    const thead30 = makeDomNode('thead');
    thead30.appendChild(hTr);
    hTable.appendChild(hCols);
    hTable.appendChild(thead30);

    const cTable = makeDomNode('table');
    cTable.style.width = '1000px';
    const tbody30 = makeDomNode('tbody');
    tbody30.appendChild(bTr);
    cTable.appendChild(cCols);
    cTable.appendChild(tbody30);

    const visibleGrid30 = {
      id: 'AltActiveGrid',
      className: 'k-grid',
      getClientRects: () => [{ width: 1000, height: 300 }],
      querySelector(sel) {
        if (sel === '.k-grid-header-wrap table' || sel === '.k-grid-header table') return hTable;
        if (sel === '.k-grid-content table') return cTable;
        if (sel === 'a[data-speed-id="docNumber"]') return cTable.querySelector(sel);
        return null;
      },
      querySelectorAll(sel) {
        if (sel.includes('.gw-helper-inline') || sel.includes('.gw-helper-col')) {
          return [...hTable.querySelectorAll(sel), ...cTable.querySelectorAll(sel)];
        }
        if (sel.includes('tbody tr')) return [bTr];
        return [];
      },
    };
    const hiddenOldGrid30 = {
      id: 'ToDoGrid',
      className: 'k-grid',
      getClientRects: () => [],
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    const modalPlanGrid30 = {
      id: 'PlanWorkItemGrid',
      className: 'k-grid',
      getClientRects: () => [{ width: 500, height: 150 }],
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    const archiveToolbarBtn30 = makeDomNode('a', '決行歸檔註記');
    archiveToolbarBtn30.setAttribute('data-speed-id', 'DecisionArchiveNotes');
    const doc30 = {
      getElementById(id) { return id === 'ToDoGrid' ? hiddenOldGrid30 : null; },
      querySelector(sel) {
        if (sel === 'a[data-speed-id="DecisionArchiveNotes"]') return archiveToolbarBtn30;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === '[data-role="grid"], .k-grid') return [hiddenOldGrid30, modalPlanGrid30, visibleGrid30];
        return [];
      },
      createElement(tag) { return makeDomNode(tag); },
    };
    visibleGrid30.ownerDocument = doc30;

    // 必須略過隱藏舊 #ToDoGrid 與彈窗 #PlanWorkItemGrid，挑中可見公文清單
    assert.strictEqual(speed30.getToDoGridElement(doc30), visibleGrid30, '應優先挑選可見且含公文的 Kendo Grid');
    const read30 = speed30.readToDoGridRows(doc30);
    assert.strictEqual(read30.ok, true);
    assert.strictEqual(read30.rows.length, 1);
    assert.strictEqual(read30.rows[0].docNumber, '1150001235');
    assert.strictEqual(read30.rows[0].subject, '拘解測試案');

    // 小幫手快捷鈕必須附掛在「主旨」儲存格內（索引 6），完全不動原生表頭、欄數與表寬
    const helperRes = speed30.renderGridHelperColumn(doc30, 'https://edoc.tnpd.gov.tw');
    assert.strictEqual(helperRes.ok, true);
    assert.strictEqual(helperRes.subjectIdx, 6, '應定位至「主旨」欄（索引 6）');
    assert.strictEqual(helperRes.inserted, 1);
    assert.strictEqual(hTr.children.length, 7, '不可改動原生表頭欄數');
    assert.strictEqual(bTr.children.length, 7, '不可改動原生內容欄數');
    assert.strictEqual(hTable.style.width, '1000px', '不可改動原生表頭寬度');
    assert.strictEqual(cTable.style.width, '1000px', '不可改動原生內容寬度');
    const subjCell30 = bTr.children[6];
    const inlineBar30 = subjCell30.querySelector('.gw-helper-inline');
    assert.ok(inlineBar30, '主旨儲存格下方應插入 .gw-helper-inline 按鈕列');
    assert.strictEqual(inlineBar30.children.length, 1);
    assert.strictEqual(inlineBar30.children[0].textContent, '📁 歸檔');

    // 附掛按鈕後再讀清單，主旨不可被「📁 歸檔」按鈕字樣污染
    const read30After = speed30.readToDoGridRows(doc30);
    assert.strictEqual(read30After.rows[0].subject, '拘解測試案');

    // 重複呼叫必須冪等，不重複插入按鈕列
    const helperRes2 = speed30.renderGridHelperColumn(doc30, 'https://edoc.tnpd.gov.tw');
    assert.strictEqual(helperRes2.inserted, 0);
    assert.strictEqual(subjCell30.querySelectorAll('.gw-helper-inline').length, 1);

    // 31. v2.5.1 稽核修復回歸測試
    // 31A. 切換至無歸檔／專案管制按鈕的分頁時，renderGridHelperColumn 必須移除主旨下方殘留按鈕列
    const origQ30 = doc30.querySelector;
    doc30.querySelector = () => null;
    const cleanupRes = speed30.renderGridHelperColumn(doc30, 'https://edoc.tnpd.gov.tw');
    assert.strictEqual(cleanupRes.removed, true, '無按鈕分頁應清除主旨下方快捷鈕');
    assert.strictEqual(subjCell30.querySelectorAll('.gw-helper-inline').length, 0);
    assert.strictEqual(hTr.children.length, 7);
    assert.strictEqual(bTr.children.length, 7);
    assert.strictEqual(hTable.style.width, '1000px');
    doc30.querySelector = origQ30;

    // 31B. 單列快捷歸檔 strictNewModal 與專案管制開啟前，若舊視窗仍開必須拒填
    const openDecSel31 = makeEl('select', { id: 'DecisionType', options: [{ value: '6', textContent: '單位檔案室(存查)' }] });
    const docOpenArc31 = makeDoc([openDecSel31]);
    const strictArcRes = await speed30.openAndFillArchiveModal(docOpenArc31, '1150001235', {
      decisionType: '6', opinionText: '如擬', strictNewModal: true,
    });
    assert.strictEqual(strictArcRes.ok, false, 'strictNewModal 遇到已開歸檔視窗應拒填防覆蓋他案');
    assert.match(strictArcRes.error, /尚未關閉/);

    const openProjEl31 = makeEl('select', { id: 'ApplyMonitorItem' });
    const docOpenProj31 = makeDoc([openProjEl31]);
    const strictProjRes = await speed30.openProjectControlForDoc(docOpenProj31, '1150001235', { reason: '測試' });
    assert.strictEqual(strictProjRes.ok, false, '已有專案管制視窗開啟時應拒開新案');
    assert.match(strictProjRes.error, /尚未關閉/);

    // 31C. 列印拒絕不支援目標，且同案並存「簽」與「便簽」時精準區分不互印
    const rootBadPrint = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]));
    await assert.rejects(
      () => docnet.preparePrint('無效格式', { autoPrint: false }, { rootWin: rootBadPrint }),
      /不支援的列印目標/
    );
    const docSel31 = makeEl('select', {
      id: 'ctlDocList',
      options: [
        { value: '1', textContent: '1. 簽' },
        { value: '2', textContent: '2. 便簽' },
      ],
      selectedIndex: 1,
    });
    const fmtSel31 = makeEl('select', {
      id: 'ctlFormatList',
      options: [
        { value: 'f1', textContent: '便簽' },
        { value: 'f2', textContent: '簽' },
      ],
      selectedIndex: 0,
    });
    const pageSel31 = makeEl('select', { id: 'ctlPageSelect', options: [{ value: '1', textContent: '1' }], selectedIndex: 0 });
    const pOk31 = makeEl('input', { id: 'elmOK', type: 'button', value: '確定' });
    const pDuplex31 = makeEl('input', { id: 'elmDuplex', type: 'checkbox', checked: false });
    const prtFrame31 = makeFrame('/file_system/docnet/dialog/printer.htm', makeDoc([pOk31, pDuplex31]));
    let rootPrint31;
    const pPrintBtn31 = makeEl('input', {
      type: 'button',
      value: '列印',
      attrs: { onclick: 'OnPrint()' },
      onClick() {
        if (!rootPrint31.frames.includes(prtFrame31)) rootPrint31.frames.push(prtFrame31);
      },
    });
    const pDoc31 = makeDoc([docSel31, fmtSel31, pageSel31, pPrintBtn31]);
    pDoc31.body.textContent = '共 1 頁';
    const prevFrame31 = makeFrame('/file_system/docnet/dialog/preview.htm', pDoc31);
    rootPrint31 = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [prevFrame31]);
    const signPrint31 = await docnet.preparePrint('簽', { autoPrint: false }, { rootWin: rootPrint31 });
    assert.strictEqual(signPrint31.ok, true);
    assert.strictEqual(docSel31.selectedIndex, 0, '同案有簽與便簽時，印「簽」必須切回 1. 簽而非停在便簽');
    assert.strictEqual(fmtSel31.selectedIndex, 1, '同案有簽與便簽格式時，印「簽」必須選「簽」而非「便簽」');

    // 31D. 雙欄決行視窗對便簽（docKind='簽'）不得清空原有「分層負責」
    const delegInp31 = makeEl('input', { id: 'SelectXObject_INPUT0', value: '既有分層負責文字' });
    const levelInp31 = makeEl('input', { id: 'SelectXObject_INPUT1', value: '' });
    let rootLevel31;
    let selFrame31;
    const selOk31 = makeEl('input', {
      id: 'elmOK',
      type: 'button',
      value: '確定',
      onClick() {
        const i = rootLevel31.frames.indexOf(selFrame31);
        if (i >= 0) rootLevel31.frames.splice(i, 1);
      },
    });
    const selDoc31 = makeDoc([delegInp31, levelInp31, selOk31]);
    selFrame31 = makeFrame('/file_system/docnet/instance/selectx.htm', selDoc31);
    rootLevel31 = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [selFrame31]);
    await docnet.fillLevel({ docKind: '簽', level: '第二層決行', delegation: '' }, { rootWin: rootLevel31 });
    assert.strictEqual(delegInp31.value, '既有分層負責文字', '簽／便簽無分層負責輸入時不得清空既有欄位');
    assert.strictEqual(levelInp31.value, '第二層決行');

    // 31E. 寫入護欄應阻擋在「簽」畫面直接覆蓋「便簽」子類
    const mainGuardDoc31 = makeDoc([]);
    mainGuardDoc31.body.textContent = '範本檔：簽';
    const rootGuard31 = makeFrame('/SPEED30/SUPERDESK/SUPERDESK/EIC', makeDoc([]), [
      makeFrame('/file_system/docnet/module/Main2.aspx', mainGuardDoc31),
    ]);
    await assert.rejects(
      () => docnet.runFillAll({ docKind: '簽', newDocKeyword: '便簽', autoNavigate: false, body: '主旨：測試' }, { rootWin: rootGuard31 }),
      /文稿子類不符/
    );
  }

  console.log('ALL docnet-core tests passed!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

