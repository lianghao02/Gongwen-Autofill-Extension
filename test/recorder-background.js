'use strict';

const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../recorder-extension/sanitizer');

// 執行兩個實際腳本，經由 postMessage 和 runtime 取得送往背景的事件。
async function testRecorderScripts() {
  const location = new URL('https://fixture.test/EIC');
  const handlers = {};
  const messages = new Set();
  const events = [];
  const options = Array.from({ length: 42 }, (_, i) => ({
    value: i ? String(i) : '12345678', textContent: i ? '存查' : 'test@example.test',
  }));
  function element(tagName, id, attrs = {}, parent = '') {
    return {
      tagName, id, nodeType: 1, textContent: '簽',
      getAttribute: key => attrs[key] || null,
      setAttribute() {}, removeAttribute() {}, querySelector: () => null,
      closest: sel => parent && sel.split(', ').includes(parent) ? {} : null,
      matches: sel => sel.split(', ').some(s => s === 'span.Menu' && attrs.class === 'Menu'
        || s === '[onclick]' && !!attrs.onclick || s === `[role="${attrs.role}"]`),
    };
  }
  const controls = ['ddlDecisionType', 'ARCHIVEdecisionTYPE_1', 'ApplyMonitorItem', 'Staff', 'Department'].map((id, i) => ({
    ...element('SELECT', id), selectedIndex: 0,
    options: i < 3 ? options : [{ value: 'private', textContent: '測試人名' }],
  }));
  const document = {
    addEventListener(type, fn) { handlers[type] = fn; },
    querySelector: () => null, getElementById: () => null,
    querySelectorAll: sel => sel.startsWith('select, input') || sel.startsWith('input:not') ? controls : [],
  };
  const window = {
    GW_REC_SANITIZER: S, kendo: {}, $: el => ({ data: () => ({ dataSource: {
      data: () => el.options.map(o => ({ value: o.value, text: o.textContent })),
    } }) }),
    addEventListener(type, fn) { if (type === 'message') messages.add(fn); },
    removeEventListener(type, fn) { messages.delete(fn); },
    postMessage(data, origin) {
      for (const fn of [...messages]) fn({ source: window, origin, data });
    },
  };
  const chrome = {
    storage: { onChanged: { addListener() {} } },
    runtime: {
      onMessage: { addListener(fn) { handlers.snapshot = fn; } },
      sendMessage(msg, cb) {
        if (msg.type === 'GW_REC_GET_STATE') return cb({ state: { recording: true, allowlist: [location.hostname] } });
        if (msg.type === 'GW_REC_ADD_EVENT') events.push(msg.event);
        cb({ ok: true });
      },
    },
  };
  const context = vm.createContext({ window, document, location, chrome, URL, setTimeout, clearTimeout, GW_REC_SANITIZER: S });
  for (const file of ['probe-main.js', 'content.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../recorder-extension', file), 'utf8'), context);
  }
  const click = target => {
    handlers.click({ target });
    return events.at(-1);
  };
  const attrs = { class: 'Menu', onclick: 'selectDoc()' };
  const nav = click(element('SPAN', 'menu', attrs));
  assert.equal(nav.element.labelHint, '簽');
  assert.ok(Object.fromEntries(S.captureHints([nav]))['導航點擊']);
  for (const parent of ['.k-grid-content', 'tr[data-uid]', '[role="option"]', '.k-list-container']) {
    const row = click(element('SPAN', parent, attrs, parent));
    assert.equal(row.element.labelHint, '');
    assert.equal(Object.fromEntries(S.captureHints([row]))['導航點擊'], false);
  }
  const menu = element('DIV', 'change', { role: 'menuitem' });
  menu.textContent = '編輯 12345678';
  assert.equal(click(menu).element.labelHint, '編輯 [NUM]');
  document.title = 'HiPKI';
  const count = events.length;
  click(element('DIV', 'blocked', attrs));
  assert.equal(events.length, count);
  document.title = '';
  handlers.snapshot({ type: 'GW_REC_TAKE_SNAPSHOT' }, {}, () => {});
  await new Promise(resolve => setImmediate(resolve));
  const snap = events.find(e => e.kind === 'snapshot');
  assert.ok(snap);
  assert.doesNotMatch(JSON.stringify(snap), /12345678|test@example|private|測試人名/);
  for (const [i, field] of snap.fields.entries()) {
    const ddl = snap.kendoSchemas.dropDowns[i];
    if (i < 3) {
      assert.equal(field.inputState.options.length, 40);
      assert.equal(ddl.items.length, 40);
      assert.equal(field.inputState.options[0].value, '[NUM]');
      assert.equal(ddl.items[0].text, '[EMAIL]');
    } else {
      assert.equal(field.inputState.options, undefined);
      assert.equal(field.inputState.selectedLabel, '');
      assert.equal(ddl.items.length, 0);
    }
    for (const part of [{ fields: [field] }, { kendoSchemas: { dropDowns: [ddl] } }]) {
      const hints = Object.fromEntries(S.captureHints([{ kind: 'snapshot', ...part }]));
      assert.equal(hints['決行選項'], i < 2);
    }
  }
}

async function test() {
  await testRecorderScripts();
  let receive;
  let storageError = false;
  const data = {};
  const chrome = {
    runtime: {
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onMessage: { addListener(fn) { receive = fn; } },
    },
    storage: { local: {
      async get() { return structuredClone(data); },
      async set(next) {
        if (storageError) throw new Error('quota');
        Object.assign(data, structuredClone(next));
      },
    } },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {} },
  };
  const sandbox = vm.createContext({ chrome, URL });
  function load(file) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../recorder-extension', file), 'utf8'), sandbox);
  }
  sandbox.importScripts = load;
  load('background.js');
  const send = (msg, sender = {}) => new Promise(resolve => receive(msg, sender, resolve));
  const update = patch => send({ type: 'GW_REC_UPDATE_STATE', patch });
  const save = (session, host = 'fixture.test') => send({
    type: 'GW_REC_ADD_EVENT', event: { kind: 'snapshot', session },
  }, { url: 'https://' + host, tab: { id: 1 }, frameId: 2 });

  await update({ recording: true, startedAt: 'one', allowlist: ['fixture.test'] });
  let tab;
  let scans = 0;
  chrome.tabs = {
    async get() { return tab; },
    async sendMessage() { scans++; },
  };
  const scan = () => send({ type: 'GW_REC_TRIGGER_SNAPSHOT', tabId: 1 });
  for (const url of [undefined, '', 'bad url', 'chrome://fixture.test', 'file:///a', 'ftp://fixture.test/']) {
    tab = { url };
    const rejected = await scan();
    assert.equal(rejected.ok, false);
    assert.match(rejected.error, /HTTP/);
    assert.doesNotMatch(rejected.error, /F5/);
  }
  tab = { url: 'https://other.test' };
  assert.equal((await scan()).ok, false);
  assert.equal(scans, 0);
  for (const url of ['http://fixture.test', 'https://fixture.test']) {
    tab = { url };
    assert.equal((await scan()).ok, true);
  }
  assert.equal(scans, 2);
  assert.equal((await save('one', 'other.test')).ok, false);
  assert.equal((await save('one')).ok, true);
  assert.equal(data.recEvents[0].frameId, 2);
  assert.equal((await send({ type: 'GW_REC_GET_STATE' })).events, undefined);
  await update({ recording: false });
  assert.equal(S.selectEvents(data.recEvents, data.recState.startedAt).length, 1);
  assert.equal((await save('one')).ok, false);
  await update({ recording: true, startedAt: 'two' });
  assert.equal((await save('one')).ok, false);
  assert.equal(data.recEvents.length, 1);
  assert.equal(S.selectEvents(data.recEvents, 'two').length, 0);
  assert.equal((await save('two')).ok, true);
  assert.deepEqual(S.exportEvents(data.recEvents, 'two').map(e => e.seq), [2]);
  // 儲存命中線索的事件應同步更新 recState.sessionHints（僅布林摘要，不把 events 傳進網頁）
  assert.equal((await send({
    type: 'GW_REC_ADD_EVENT',
    event: { kind: 'snapshot', session: 'two', fields: [{ id: 'ApplyMonitorItem' }] },
  }, { url: 'https://fixture.test', tab: { id: 1 }, frameId: 0 })).ok, true);
  const stWithHints = await send({ type: 'GW_REC_GET_STATE' });
  assert.equal(stWithHints.events, undefined);
  assert.equal(stWithHints.state.sessionHints['管制表單'], true);
  assert.equal(stWithHints.state.sessionSummary.count, 2);
  assert.equal(stWithHints.state.sessionSummary.snapshots, 2);
  assert.ok(stWithHints.state.sessionSummary.detectedTech.includes('專案管制表單'));
  assert.ok(stWithHints.state.sessionSummary.recent.length >= 1);
  await update({ recording: true, startedAt: 'three' });
  assert.deepEqual(data.recState.sessionHints, {});
  assert.equal(data.recState.sessionSummary.count, 0);
  assert.equal((await send({
    type: 'GW_REC_ADD_EVENT',
    event: { kind: 'snapshot', session: 'three', fields: [{ id: 'rDesc_Inp' }] },
  }, { url: 'https://fixture.test', tab: { id: 1 }, frameId: 0 })).ok, true);
  assert.equal(data.recState.sessionHints['創簽稿視窗'], true);
  assert.ok(data.recState.sessionSummary.detectedTech.includes('創簽稿視窗'));
  const diagRes = await send({ type: 'GW_REC_GET_DIAG_REPORT' });
  assert.equal(diagRes.ok, true);
  assert.match(diagRes.diag.reportText, /缺漏診斷/);
  assert.ok(diagRes.diag.allMissing.includes('決行選項'));
  assert.ok(diagRes.diag.allMissing.includes('列印格式'));
  assert.ok(diagRes.diag.allMissing.includes('申請單報表'));
  // 驗證 ReportViewer 與 preview.htm 快照會更新 sessionHints 與 detectedTech
  assert.equal((await send({
    type: 'GW_REC_ADD_EVENT',
    event: {
      kind: 'snapshot', session: 'three',
      frame: { url: { pathname: '/file_system/docnet/dialog/preview.htm' } },
      fields: [{ id: 'ctlFormatList', inputState: { options: [{ value: '1', label: '函稿' }, { value: '2', label: '函' }] } }],
    },
  }, { url: 'https://fixture.test/file_system/docnet/dialog/preview.htm', tab: { id: 1 }, frameId: 0 })).ok, true);
  assert.equal((await send({
    type: 'GW_REC_ADD_EVENT',
    event: {
      kind: 'snapshot', session: 'three',
      frame: { url: { pathname: '/SPEED30/ReportViewer/PreviewReport/abc' } },
      fields: [],
    },
  }, { url: 'https://fixture.test/SPEED30/ReportViewer/PreviewReport/abc', tab: { id: 1 }, frameId: 0 })).ok, true);
  assert.equal(data.recState.sessionHints['列印預覽'], true);
  assert.equal(data.recState.sessionHints['列印格式'], true);
  assert.equal(data.recState.sessionHints['申請單報表'], true);
  assert.ok(data.recState.sessionSummary.detectedTech.includes('列印預覽'));
  assert.ok(data.recState.sessionSummary.detectedTech.includes('申請單報表'));
  assert.equal((await send({ type: 'GW_REC_CLEAR_EVENTS' })).ok, true);
  assert.deepEqual(data.recState.sessionHints, {});
  assert.equal(data.recState.sessionSummary.count, 0);
  storageError = true;
  assert.equal((await update({ recording: false })).ok, false);
  assert.equal(data.recState.recording, true);

  // 實測 preview.htm 下 content.js + probe-main.js 只放行 ctlFormatList，仍擋住 Staff
  await (async function testPreviewFormatCapture() {
    const loc = new URL('https://fixture.test/file_system/docnet/dialog/preview.htm');
    const h = {};
    const msgs = new Set();
    const evs = [];
    const mkSel = (id, opts) => ({
      tagName: 'SELECT', id, nodeType: 1, textContent: '', selectedIndex: 0, options: opts,
      getAttribute: () => null, setAttribute() {}, removeAttribute() {},
      querySelector: () => null, closest: () => null, matches: () => false,
    });
    const ctrls = [
      mkSel('ctlFormatList', [{ value: '1', textContent: '函稿' }, { value: '2', textContent: '函' }, { value: '3', textContent: '簽' }]),
      mkSel('Staff', [{ value: 'p1', textContent: '王小明' }]),
    ];
    const doc = {
      title: '列印預覽', addEventListener(t, fn) { h[t] = fn; },
      querySelector: () => null, getElementById: () => null,
      querySelectorAll: sel => sel.startsWith('select, input') || sel.startsWith('input:not') ? ctrls : [],
    };
    const win = {
      GW_REC_SANITIZER: S, kendo: {},
      $: el => ({ data: () => ({ dataSource: { data: () => el.options.map(o => ({ value: o.value, text: o.textContent })) } }) }),
      addEventListener(t, fn) { if (t === 'message') msgs.add(fn); },
      removeEventListener(t, fn) { msgs.delete(fn); },
      postMessage(d, origin) { for (const fn of [...msgs]) fn({ source: win, origin, data: d }); },
    };
    const chr = {
      storage: { onChanged: { addListener() {} } },
      runtime: {
        onMessage: { addListener(fn) { h.snapshot = fn; } },
        sendMessage(msg, cb) {
          if (msg.type === 'GW_REC_GET_STATE') return cb({ state: { recording: true, allowlist: [loc.hostname] } });
          if (msg.type === 'GW_REC_ADD_EVENT') evs.push(msg.event);
          cb({ ok: true });
        },
      },
    };
    const ctx = vm.createContext({ window: win, document: doc, location: loc, chrome: chr, URL, setTimeout, clearTimeout, GW_REC_SANITIZER: S });
    for (const file of ['probe-main.js', 'content.js']) {
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../recorder-extension', file), 'utf8'), ctx);
    }
    h.snapshot({ type: 'GW_REC_TAKE_SNAPSHOT' }, {}, () => {});
    await new Promise(resolve => setImmediate(resolve));
    const snap = evs.find(e => e.kind === 'snapshot');
    assert.ok(snap);
    assert.doesNotMatch(JSON.stringify(snap), /王小明|p1/);
    const fmtField = snap.fields.find(f => f.id === 'ctlFormatList');
    const staffField = snap.fields.find(f => f.id === 'Staff');
    assert.deepEqual(Array.from(fmtField.inputState.options, o => o.label), ['函稿', '函', '簽']);
    assert.equal(staffField.inputState.options, undefined);
    const fmtDdl = snap.kendoSchemas.dropDowns.find(d => d.id === 'ctlFormatList');
    const staffDdl = snap.kendoSchemas.dropDowns.find(d => d.id === 'Staff');
    assert.deepEqual(Array.from(fmtDdl.items, o => o.text), ['函稿', '函', '簽']);
    assert.equal(staffDdl.items.length, 0);
    const pHints = Object.fromEntries(S.captureHints([snap]));
    assert.equal(pHints['列印預覽'], true);
    assert.equal(pHints['列印格式'], true);
  })();

  assert.ok(S.captureHints([]).every(([, seen]) => !seen));
  const hints = Object.fromEntries(S.captureHints([{
    kind: 'snapshot', tag: '歸檔：單一與批次歸檔',
    kendoSchemas: { grids: [{ columns: [{ field: 'DocNumber' }] }], editorKeyInfoKeys: ['DocNumber'] },
    fields: [{ id: 'DecisionType', inputState: { options: [{ value: '6' }] } }],
  }]));
  assert.ok(hints['決行選項'] && hints['歸檔清單'] && hints['文號鍵名']);
  assert.equal(hints['主辦清單'], false);
  // 驗證新舊步驟 7 標籤皆可亮起「主辦清單」
  for (const tag of ['批次作業：清單勾選與開文', '批次簽文：清單勾選與開文']) {
    const hBatch = Object.fromEntries(S.captureHints([{
      kind: 'snapshot', tag, kendoSchemas: { grids: [{ columns: [{ field: 'DocNumber' }] }] },
    }]));
    assert.equal(hBatch['主辦清單'], true);
  }
  console.log('ALL recorder-background tests passed!');
}
test().catch(err => { console.error(err); process.exitCode = 1; });
