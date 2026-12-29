'use strict';

const assert = require('node:assert/strict');
const store = require('../extension/sign-templates');
const batch = require('../extension/batch-engine');

function getSampleSimulationItems() {
  return [1, 2, 3].map(n => batch.normalizeListItem({ docNumber: '115000100' + n, subject: '測試案件' }, n - 1));
}

// 僅供測試注入，正式擴充不攜帶假案件或預演操作。
function createSimulationAdapter(hooks = {}) {
  return {
    async checkPinGuard() { return ''; },
    async verifyDocNumber(item) { return { ok: true, actualDocNumber: item.docNumber }; },
    async processItem(item, session) {
      const target = session.options.printTarget;
      return { outcome: 'waiting_user', message: target === '函稿' ? '函稿（供核批）' : target };
    },
    ...hooks,
  };
}

function makeMemStorage() {
  const map = new Map();
  return {
    async get(key) {
      return map.has(key) ? JSON.parse(map.get(key)) : null;
    },
    async set(key, val) {
      map.set(key, JSON.stringify(val));
    },
    async remove(key) {
      map.delete(key);
    },
  };
}

async function run() {
  // 1. batchPrefs 預設值與鎖定安全護欄（匯入竄改亦不可解開）
  {
    const defCfg = store.normalizeConfig(null);
    assert.strictEqual(defCfg.batchPrefs.executionMode, 'semi-auto');
    assert.strictEqual(defCfg.batchPrefs.onError, 'pause');
    assert.strictEqual(defCfg.batchPrefs.autoFillDoc, true);
    assert.strictEqual(defCfg.batchPrefs.confirmBeforeBatchPrint, true);
    assert.strictEqual(defCfg.batchPrefs.defaultPrintTarget, '函稿');
    assert.strictEqual(defCfg.batchPrefs.defaultSelectAll, false);
    assert.strictEqual(defCfg.batchPrefs.verifyDocNumber, true);
    assert.strictEqual(defCfg.batchPrefs.autoUploadSubmit, false);
    assert.strictEqual(defCfg.batchPrefs.autoSubmitProjectControl, false);
    assert.strictEqual(defCfg.batchPrefs.autoSubmitArchive, false);
    assert.strictEqual(defCfg.batchPrefs.stopOnPin, true);

    const tampered = store.normalizeBatchPrefs({
      executionMode: 'step',
      onError: 'stop',
      autoFillDoc: false,
      confirmBeforeBatchPrint: false,
      defaultPrintTarget: '函',
      // 嘗試關閉安全護欄，必須全部被強制重設回安全值
      defaultSelectAll: true,
      verifyDocNumber: false,
      autoUploadSubmit: true,
      autoSubmitProjectControl: true,
      autoSubmitArchive: true,
      stopOnPin: false,
    });
    assert.strictEqual(tampered.executionMode, 'step');
    assert.strictEqual(tampered.onError, 'stop');
    assert.strictEqual(tampered.autoFillDoc, false);
    assert.strictEqual(tampered.confirmBeforeBatchPrint, false);
    assert.strictEqual(tampered.defaultPrintTarget, '函');
    assert.strictEqual(tampered.defaultSelectAll, false, '預設勾選公文必須鎖死為全部不勾選');
    assert.strictEqual(tampered.verifyDocNumber, true, '每筆文號核對必須鎖死開啟');
    assert.strictEqual(tampered.autoUploadSubmit, false, '自動上傳陳核必須鎖死關閉');
    assert.strictEqual(tampered.autoSubmitProjectControl, false, '專案管制自動送出必須鎖死關閉');
    assert.strictEqual(tampered.autoSubmitArchive, false, '歸檔自動送出必須鎖死關閉');
    assert.strictEqual(tampered.stopOnPin, true, '遇 PIN 強制停止必須鎖死開啟');

    const partialCheck = store.validateImportConfig({ batchPrefs: { executionMode: 'step' } });
    assert.strictEqual(partialCheck.ok, true);
    assert.strictEqual(partialCheck.isPartial, true);
    assert.strictEqual(store.validateImportConfig({ batchPrefs: 'bad' }).ok, false);
  }

  // 2. 模擬案件預設全部不勾選、createSession 嚴格驗證人工勾選與去重
  {
    const samples = getSampleSimulationItems();
    assert.strictEqual(samples.length, 3);
    assert.ok(samples.every((it) => it.selected === false), '載入清單必須預設全部不勾選');

    assert.throws(
      () => batch.createSession({ type: 'sign', items: samples, options: { signTemplateId: 'tpl-sign-general' } }),
      /手動勾選/
    );

    samples[0].selected = true;
    samples[2].selected = true;
    // 加上重複文號應自動去重
    const withDup = [...samples, { ...samples[0], id: 'dup-1', selected: true }];
    const sess = batch.createSession({
      type: 'sign_letter',
      items: withDup,
      options: {
        signTemplateId: 'tpl-sign-general',
        signTemplateLabel: '一般簽辦',
        letterTemplateId: 'tpl-letter-reply',
        letterTemplateLabel: '一般函復',
      },
    });
    assert.strictEqual(sess.items.length, 2);
    assert.deepStrictEqual(sess.items.map((x) => x.docNumber), ['1150001001', '1150001003']);
    assert.strictEqual(sess.guardrails.defaultSelectAll, false);
    assert.strictEqual(sess.guardrails.stopOnPin, true);

    assert.throws(
      () => batch.createSession({ type: 'sign_letter', items: samples, options: { signTemplateId: 'tpl-sign-general' } }),
      /「函」範本/
    );
  }

  // 3. 完整半自動排隊流程：開始 → 等待人工確認 → 完成下一筆 → 暫停 → 繼續 → 略過 → 完成 + 持久化驗證
  {
    const storage = makeMemStorage();
    const qStore = batch.createQueueStore(storage);
    const samples = getSampleSimulationItems();
    samples.forEach((it) => { it.selected = true; });
    const session = batch.createSession({
      type: 'print',
      items: samples,
      options: { printTarget: '函稿' },
      batchPrefs: { executionMode: 'semi-auto', confirmBeforeBatchPrint: true, onError: 'pause' },
    });

    const runner = batch.createRunner({
      store: qStore,
      adapter: createSimulationAdapter(),
    });

    const s1 = await runner.start(session);
    assert.strictEqual(s1.status, 'waiting_user');
    assert.strictEqual(s1.currentIndex, 0);
    assert.strictEqual(s1.items[0].state, 'waiting_user');
    assert.match(s1.items[0].message, /函稿（供核批）/);
    assert.strictEqual(batch.getStats(s1).percent, 0);

    // 模擬跨頁重載：使用全新 QueueStore 實例讀取同一份持久化資料
    const reloaded = await batch.createQueueStore(storage).load();
    assert.strictEqual(reloaded.id, s1.id);
    assert.strictEqual(reloaded.currentIndex, 0);
    assert.strictEqual(reloaded.status, 'waiting_user');

    // 確認第 1 筆完成 → 自動進入第 2 筆並等待確認
    const s2 = await runner.confirmCurrentAndNext({ expected: batch.waitingKey(s1) });
    assert.strictEqual(s2.items[0].state, 'completed');
    assert.strictEqual(s2.currentIndex, 1);
    assert.strictEqual(s2.status, 'waiting_user');
    assert.strictEqual(batch.getStats(s2).percent, 33);
    await assert.rejects(runner.confirmCurrentAndNext({ expected: batch.waitingKey(s1) }), /停止換筆/);
    assert.strictEqual((await qStore.load()).currentIndex, 1);

    // 暫停再繼續，仍停在第 2 筆待確認
    const paused = await runner.pause('人工檢視中');
    assert.strictEqual(paused.status, 'paused');
    const resumed = await runner.resume();
    assert.strictEqual(resumed.status, 'waiting_user');

    // 略過第 2 筆 → 進入第 3 筆
    const s3 = await runner.skipCurrent('本筆改採人工處理');
    assert.strictEqual(s3.items[1].state, 'skipped');
    assert.strictEqual(s3.currentIndex, 2);
    assert.strictEqual(s3.status, 'waiting_user');

    // 完成第 3 筆 → 整批完成
    const done = await runner.confirmCurrentAndNext({ expected: batch.waitingKey(s3) });
    assert.strictEqual(done.status, 'completed');
    assert.strictEqual(done.currentIndex, -1);
    const stats = batch.getStats(done);
    assert.strictEqual(stats.completed, 2);
    assert.strictEqual(stats.skipped, 1);
    assert.strictEqual(stats.failed, 0);
    assert.strictEqual(stats.percent, 100);
  }

  // 4. 逐步手動模式（step）：每筆確認後暫停，不自動跳進下一筆
  {
    const qStore = batch.createQueueStore(makeMemStorage());
    const samples = getSampleSimulationItems().slice(0, 2);
    samples.forEach((it) => { it.selected = true; });
    const session = batch.createSession({
      type: 'letter',
      items: samples,
      options: { letterTemplateId: 'tpl-letter-reply', letterTemplateLabel: '一般函復' },
      batchPrefs: { executionMode: 'step' },
    });
    const runner = batch.createRunner({ store: qStore, adapter: createSimulationAdapter() });
    const first = await runner.start(session);
    const afterFirst = await runner.confirmCurrentAndNext({ expected: batch.waitingKey(first) });
    assert.strictEqual(afterFirst.status, 'paused');
    assert.strictEqual(afterFirst.currentIndex, 1);
    assert.strictEqual(afterFirst.items[1].state, 'pending');
    await assert.rejects(runner.confirmCurrentAndNext({ expected: batch.waitingKey(first) }), /停止換筆/);
    assert.strictEqual((await qStore.load()).items[1].state, 'pending');
    const stepTwo = await runner.resume();
    assert.strictEqual(stepTwo.status, 'waiting_user');
    assert.strictEqual(stepTwo.items[1].state, 'waiting_user');
  }

  // 5. 文號核對不符時暫停（不執行 processItem），且 PIN／憑證觸發時即使 onError=pause 也強制停止不可續跑
  {
    let processedCalls = 0;
    const qStore = batch.createQueueStore(makeMemStorage());
    const samples = getSampleSimulationItems().slice(0, 2);
    samples.forEach((it) => { it.selected = true; });
    const sess = batch.createSession({
      type: 'project_control',
      items: samples,
      batchPrefs: { onError: 'pause' },
    });
    const mismatchRunner = batch.createRunner({
      store: qStore,
      adapter: createSimulationAdapter({
        async verifyDocNumber(item) {
          return { ok: false, actualDocNumber: '9999999999' };
        },
        async processItem() {
          processedCalls += 1;
          return { outcome: 'waiting_user' };
        },
      }),
    });
    const failed = await mismatchRunner.start(sess);
    assert.strictEqual(processedCalls, 0, '文號不符時絕不可呼叫 processItem');
    assert.strictEqual(failed.status, 'paused');
    assert.strictEqual(failed.items[0].state, 'failed');
    assert.match(failed.items[0].message, /文號核對不符/);
    const retry = await mismatchRunner.resume();
    assert.strictEqual(retry.status, 'paused');
    assert.strictEqual(retry.currentIndex, 0, '失敗後繼續不可跳過原筆');
    assert.strictEqual(processedCalls, 0);
    // PIN 視窗觸發 → 強制停止整批且禁止 resume
    const pinStore = batch.createQueueStore(makeMemStorage());
    const pinSess = batch.createSession({
      type: 'archive',
      items: samples,
      batchPrefs: { onError: 'pause' },
    });
    const pinRunner = batch.createRunner({
      store: pinStore,
      adapter: createSimulationAdapter({
        async checkPinGuard() {
          return '偵測到自然人憑證 HiPKI PIN 視窗，已強制停止。';
        },
      }),
    });
    const stopped = await pinRunner.start(pinSess);
    assert.strictEqual(stopped.status, 'stopped');
    assert.match(stopped.stopReason, /HiPKI/);
    await assert.rejects(pinRunner.resume(), /已強制停止/);
  }

  // 6. 沒有清單處理器時安全暫停，舊預演佇列不可續跑，核對時遇 PIN 必須停止。
  {
    const qStore = batch.createQueueStore(makeMemStorage());
    const items = [{ docNumber: '1150099001', subject: '待接線測試', selected: true }];
    const sess = batch.createSession({ type: 'archive', items, mode: 'live' });
    const runner = batch.createRunner({ store: qStore });
    const res = await runner.start(sess);
    assert.strictEqual(res.status, 'paused');
    assert.strictEqual(res.items[0].state, 'pending');
    assert.match(res.lastMessage, /回到 SPEED30 清單頁/);
    assert.equal(batch.normalizeSession({ ...sess, mode: 'simulation' }), null);
    const guarded = batch.createRunner({ store: qStore, adapter: {
      async verifyDocNumber() { return { ok: false, pinGuard: true, error: 'HiPKI' }; },
      async processItem() { throw new Error('不應開文'); },
    } });
    assert.equal((await guarded.start(sess)).status, 'stopped');
  }

  // 7. v2.3.0 歸檔批示去標點整句白名單與危險詞攔截＋預設批示文字對應
  {
    assert.strictEqual(batch.evaluateArchiveOpinion('如擬。').safe, true);
    assert.strictEqual(batch.evaluateArchiveOpinion('可！').safe, true);
    assert.strictEqual(batch.evaluateArchiveOpinion('發').safe, true);
    assert.strictEqual(batch.evaluateArchiveOpinion('').status, 'unknown');
    assert.strictEqual(batch.evaluateArchiveOpinion('').safe, false);
    const danger1 = batch.evaluateArchiveOpinion('不同意，退回重擬');
    assert.strictEqual(danger1.status, 'warning');
    assert.strictEqual(danger1.safe, false);
    const danger2 = batch.evaluateArchiveOpinion('如擬，但請先補正附件說明');
    assert.strictEqual(danger2.status, 'warning');
    assert.strictEqual(danger2.safe, false);
    assert.strictEqual(batch.resolveArchiveNote('3'), '發');
    assert.strictEqual(batch.resolveArchiveNote('6'), '如擬');
    assert.strictEqual(batch.resolveArchiveNote('6', '', { archiveStoreNote: '可' }), '可');

    // batchPrefs 歸檔偏好檢核：禁止非法的決行代碼（如 5 取消決行）並維持鎖定護欄，同時檢核決行單位／人員／數量
    const normArch = store.normalizeBatchPrefs({
      archiveDecisionType: '5',
      archiveStoreNote: '可',
      archiveDecisionUnit: '偵查隊',
      archiveDecisionUser: '王隊長',
      archiveQuantity: '2',
      autoSubmitArchive: true,
    });
    assert.strictEqual(normArch.archiveDecisionType, '');
    assert.strictEqual(normArch.archiveStoreNote, '可');
    assert.strictEqual(normArch.archiveDecisionUnit, '偵查隊');
    assert.strictEqual(normArch.archiveDecisionUser, '王隊長');
    assert.strictEqual(normArch.archiveQuantity, '2');
    assert.strictEqual(normArch.autoSubmitArchive, false);

    // 數量允許空白（代表不修改），但 0 或非正整數自動回退預設 '1'
    assert.strictEqual(store.normalizeBatchPrefs({ archiveQuantity: '' }).archiveQuantity, '');
    assert.strictEqual(store.normalizeBatchPrefs({ archiveQuantity: '0' }).archiveQuantity, '1');
    assert.strictEqual(store.normalizeBatchPrefs({ archiveQuantity: 'abc' }).archiveQuantity, '1');

    // createSession 歸檔佇列正確帶入決行單位／人員／數量（含從 batchPrefs 繼承）
    const archSamples = getSampleSimulationItems().slice(0, 1);
    archSamples[0].selected = true;
    const archSess = batch.createSession({
      type: 'archive',
      items: archSamples,
      batchPrefs: normArch,
      options: { archiveDecisionType: '3' },
    });
    assert.strictEqual(archSess.options.archiveDecisionUnit, '偵查隊');
    assert.strictEqual(archSess.options.archiveDecisionUser, '王隊長');
    assert.strictEqual(archSess.options.archiveQuantity, '2');
    assert.strictEqual(archSess.options.archiveOpinionText, '發');
  }

  // 中途發生憑證例外，即使轉傳時漏掉旗標，也不得只暫停。
  for (const result of [{ outcome: 'failed', message: 'HiPKI' }, { outcome: 'waiting_user', pinGuard: true }]) {
    const session = batch.createSession({ type: 'print', items: [{ docNumber: '001', selected: true }],
      options: { printTarget: '簽' }, batchPrefs: { onError: 'pause' } });
    const runner = batch.createRunner({ store: batch.createQueueStore(makeMemStorage()),
      adapter: createSimulationAdapter({ async processItem() { return result; } }) });
    assert.strictEqual((await runner.start(session)).status, 'stopped');
  }

  // 8. v2.4.0／v2.5.0 跨分頁接力（pauseBeforeNext 避免背景 window.open 遭瀏覽器封鎖）
  {
    const qStore = batch.createQueueStore(makeMemStorage());
    const samples = getSampleSimulationItems().slice(0, 2);
    samples.forEach((it) => { it.selected = true; });
    let processCount = 0;
    const runner = batch.createRunner({
      store: qStore,
      adapter: createSimulationAdapter({
        async processItem() {
          processCount += 1;
          return { outcome: 'waiting_user', message: '已開啟編輯頁' };
        },
      }),
    });
    const sess = batch.createSession({
      type: 'sign',
      items: samples,
      options: { signTemplateId: 'tpl-sign-general', signTemplateLabel: '一般簽辦' },
    });
    const started = await runner.start(sess);
    assert.strictEqual(processCount, 1);
    const afterEdmsDone = await runner.confirmCurrentAndNext({ expected: batch.waitingKey(started), pauseBeforeNext: true });
    assert.strictEqual(processCount, 1, '由編輯頁標記完成不可在背景自動開啟下一筆分頁');
    assert.strictEqual(afterEdmsDone.status, 'paused');
    assert.strictEqual(afterEdmsDone.currentIndex, 1);
    assert.strictEqual(afterEdmsDone.items[0].state, 'completed');
    assert.strictEqual(afterEdmsDone.items[1].state, 'pending');
  }

  console.log('ALL batch-engine tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
