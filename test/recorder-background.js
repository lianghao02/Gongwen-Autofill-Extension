'use strict';

const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../recorder-extension/sanitizer');

async function test() {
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
  assert.equal((await save('one', 'other.test')).ok, false);
  assert.equal((await save('one')).ok, true);
  assert.equal(data.recEvents[0].frameId, 2);
  assert.equal((await send({ type: 'GW_REC_GET_STATE' })).events, undefined);
  await update({ recording: false });
  assert.equal((await save('one')).ok, false);
  await update({ recording: true, startedAt: 'two' });
  assert.equal((await save('one')).ok, false);
  assert.equal(data.recEvents.length, 1);
  storageError = true;
  assert.equal((await update({ recording: false })).ok, false);
  assert.equal(data.recState.recording, true);

  assert.ok(S.captureHints([]).every(([, seen]) => !seen));
  const hints = Object.fromEntries(S.captureHints([{
    kind: 'snapshot', tag: '歸檔：單一與批次歸檔',
    kendoSchemas: { grids: [{ columns: [{ field: 'DocNumber' }] }], editorKeyInfoKeys: ['DocNumber'] },
    fields: [{ id: 'DecisionType', inputState: { options: [{ value: '6' }] } }],
  }]));
  assert.ok(hints['決行選項'] && hints['歸檔清單'] && hints['文號鍵名']);
  assert.equal(hints['主辦清單'], false);
  console.log('ALL recorder-background tests passed!');
}
test().catch(err => { console.error(err); process.exitCode = 1; });
