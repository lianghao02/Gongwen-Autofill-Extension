'use strict';

// Optional browser checks. All requests are fulfilled from local fixtures.
// Run with Playwright and Chromium installed: npm run test:ui
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

async function run() {
  const executablePath = process.env.CHROMIUM_PATH ||
    (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({ executablePath });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 757 } });
    ctx.setDefaultTimeout(4000);
    const errors = [];
    ctx.on('weberror', e => errors.push(e.error()));
    ctx.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    ctx.on('requestfailed', req => errors.push(req.url()));
    ctx.on('response', res => { if (res.status() >= 400) errors.push(res.url()); });
    const origin = 'https://fixture.test';
    await ctx.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const name = url.pathname.startsWith('/SPEED30/ReportViewer/') ? '/odis' : url.pathname;
      if (name === '/edms' || name === '/odis') {
        return route.fulfill({ contentType: 'text/html', body:
          '<!doctype html><meta charset="utf-8"><body>' +
            (url.pathname.includes('ReportViewer') ? '<span id="DocNumber">1150001001</span>' : '') +
          ['edition', 'sign-templates', 'batch-engine', 'panel-log', name.slice(1)].map(n => `<script src="/extension/${n}.js"></script>`).join('') });
      }
      if (!/^\/(extension|recorder-extension)\/[a-z-]+\.(html|js)$/.test(name)) return route.abort();
      return route.fulfill({ path: path.join(__dirname, '..', name) });
    });
    await ctx.addInitScript(() => {
      window.chrome = window.chrome || {};
      const state = { startedAt: 'current', recording: false, allowlist: ['fixture.test'] };
      const events = ['old', 'current', undefined].map((session, i) => ({
        kind: 'click', session, seq: i + 1, tag: '導航：切換簽／函與創簽稿',
        element: { tag: 'span', labelHint: i === 1 ? '簽' : '舊紀錄' },
      }));
      chrome.storage = {
        local: {
          get: async () => JSON.parse(localStorage.mockConfig || '{}'),
          set: async value => {
            const cur = JSON.parse(localStorage.mockConfig || '{}');
            localStorage.mockConfig = JSON.stringify({ ...cur, ...value });
          },
          remove: async key => {
            const cur = JSON.parse(localStorage.mockConfig || '{}');
            for (const k of (Array.isArray(key) ? key : [key])) delete cur[k];
            localStorage.mockConfig = JSON.stringify(cur);
          },
        },
        onChanged: { addListener() {} },
      };
      chrome.tabs = { query: (_, cb) => cb([{ id: 1, url: location.href }]) };
      chrome.runtime = {
        getManifest: () => ({ version: 'test' }),
        sendMessage: (msg, cb) => {
          if (msg.patch) Object.assign(state, msg.patch);
          cb({ ok: true, state: { ...state }, events });
        },
      };
      Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: async text => {
          if (window.denyClipboard) throw new Error('測試剪貼簿拒絕存取');
          if (text === '測試備援') { window.fallbackCopied = true; return; }
          window.copied = JSON.parse(text);
        },
      } });
      window.opened = [];
      window.addEventListener('message', ({ data }) => {
        if (data.type?.startsWith('GW_SPEED30_') && data.reqId && data.type !== 'GW_SPEED30_EXT_RESULT') {
          const result = { type: 'GW_SPEED30_EXT_RESULT', reqId: data.reqId, ok: true };
          if (data.type === 'GW_SPEED30_READ_GRID') {
            if (window.blockGrid) Object.assign(result, { ok: false, pinGuard: true, error: 'HiPKI 測試人員 1150001001' });
            result.rows = ['1150001001', '1150001002'].map(docNumber => ({ docNumber, subject: '測試主旨'.repeat(30) }));
          } else if (data.type === 'GW_SPEED30_OPEN_DOC') {
            window.opened.push(data.payload.docNumber);
          } else if (data.type === 'GW_SPEED30_REPORT_ASSIST') {
            result.summary = '已定位';
          } else if (data.type === 'GW_SPEED30_OPEN_PROJECT_CONTROL') {
            if (window.projectPin) Object.assign(result, { ok: false, error: 'HiPKI' });
            else Object.assign(result, { filled: ['申請原因'], warning: '工作事項未儲存', issues: [{ field: '預定工作事項', reason: '未儲存' }] });
          } else if (data.type === 'GW_SPEED30_EXT_FILL') {
            window.fillParams = data.payload;
            result.filled = ['預定工作事項'];
            result.runLog = [{ step: 'ext_self_check', issueCount: 0 }];
          } else if (data.type === 'GW_SPEED30_INSPECT_LOG') {
            result.snapshot = { hasGrid: true, path: '/測試人員/1150001001', extModal: { grid: { dsCount: 1 } } };
          } else if (data.type === 'GW_SPEED30_TOGGLE_HELPER_COL' || data.type === 'GW_SPEED30_STOP_ARCHIVE_WATCH') {
            result.ok = true;
          } else {
            throw new Error('未預期的清單請求 ' + data.type);
          }
          window.postMessage(result, location.origin);
          return;
        }
        if (!data.type?.startsWith('GW_DOCNET_REQ_')) return;
        window.lastRequest = data;
        if (data.type === 'GW_DOCNET_REQ_FILL_ALL') window.lastFill = data.payload;
        const result = data.type === 'GW_DOCNET_REQ_PRINT'
          ? { forcedStopReason: '格式不符', pausedAtConfirm: true, issues: [{ field: '列印', reason: '格式不符：測試人員' }] }
          : data.type === 'GW_DOCNET_REQ_INSPECT'
            ? { docState: { detectedKind: '簽', path: '/1150001001' } }
            : { trace: [{ step: 'try_xml2doc', ms: 7, body: '測試內文' }] };
        if (data.type === 'GW_DOCNET_REQ_INSPECT' && window.testDoc) {
          result.workspaceState = { docNumber: window.testDoc, hasDocForm: true };
          result.pinGuard = Boolean(window.testPin);
        }
        if (data.type === 'GW_DOCNET_REQ_FILL_ALL' && data.payload.expectedDocNumber) {
          (window.batchFills ||= []).push(data.payload.docKind);
          if (window.failBody) Object.assign(result, { done: [], issues: [{ field: '內文', reason: '改用剪貼簿' }], clipboardFallbackText: '測試備援' });
          else result.done = ['內文'];
        }
        if (data.type === 'GW_DOCNET_REQ_OPEN_NEXT_DOC') {
          window.opened.push(data.payload.docNumber);
          result.ok = true;
        }
        const runLog = [{ step: data.type === 'GW_DOCNET_REQ_PRINT' ? 'print_page_detect' : 'fill_self_check', ms: 8 }];
        window.postMessage({ type: 'GW_DOCNET_RES', reqId: data.reqId, ok: true, data: result, runLog }, location.origin);
      });
    });
    const page = await ctx.newPage();
    const el = selector => page.locator(selector);
    const copyLog = async (scope, action, selector = '#btn-copy-debug') => {
      await page.evaluate(() => { window.copied = null; });
      await el(selector).click();
      await page.waitForFunction(() => Boolean(window.copied));
      const log = await page.evaluate(() => window.copied);
      assert.deepEqual(Object.keys(log), ['ver', 'scope', 'action', 'error', 'issues', 'liveState', 'runLog']);
      assert.equal(log.scope, scope);
      assert.equal(log.action, action);
      assert.doesNotMatch(JSON.stringify(log), /1150001001|測試人員|測試內文|測試主旨/);
      return log;
    };
    const capture = async (locator, name) => {
      if (process.env.UI_SHOTS) await locator.screenshot({ path: path.join(process.env.UI_SHOTS, name + '.png') });
    };
    await page.goto(origin + '/extension/options.html');
    const sign = '#sign-tpl-list ';
    await el('#sign-search').fill('存查');
    assert.equal(await el('#sign-tpl-tabs .tpl-pill:visible').count(), 1);
    await el('#sign-search').fill('');
    const pills = el('#sign-tpl-tabs .tpl-pill');
    const first = await pills.first().getAttribute('data-tpl-id');
    await pills.first().dragTo(pills.last());
    assert.equal(await pills.last().getAttribute('data-tpl-id'), first);
    await el(sign + '[data-default]').check();
    assert.equal(await el(sign + '[data-k=delegation]').count(), 0);
    await el(sign + '[data-level-pick="第二層決行"]').click();
    assert.equal(await el(sign + '[data-level-pick="第二層決行"]').getAttribute('aria-pressed'), 'true');
    await el(sign + '[data-level-pick="第一層決行"]').click();
    await el(sign + '[data-k=caseNo]').fill('007');
    await el(sign + '[data-k=fileClass]').fill('123');
    await el(sign + '.preview summary').click();
    await el(sign + 'textarea').fill('{單位} <b>測試</b>');
    await el('[data-tab=letter]').click();
    const letterOpt = '#letter-tpl-list ';
    await el(letterOpt + '[data-level-pick="第二層決行"]').click();
    assert.equal(await el(letterOpt + '[data-k=delegation]').inputValue(), '本案依分層負責規定授權業務主管決行');
    await el(letterOpt + '[data-level-pick="第一層決行"]').click();
    assert.equal(await el(letterOpt + '[data-k=delegation]').inputValue(), '');
    await el('[data-tab=profile]').click();
    await el('#prof-unit').fill('測試室');
    await el('#panel-width').selectOption('wide');
    await el('#panel-size').selectOption('large');
    page.once('dialog', dialog => dialog.accept());
    await el('#reset-one').click();
    assert.equal(await el('#panel-width').inputValue(), 'standard');
    assert.equal(await el('#prof-unit').inputValue(), '測試室');
    await el('[data-tab=sign]').click();
    await el(sign + '.preview pre').getByText('測試室 <b>測試</b>').waitFor();
    await capture(el('body'), 'settings');
    await el('[data-tab=print]').click();
    for (const [value, rule] of [['duplex', '固定雙面'], ['auto', '2 頁以上雙面'], ['simplex', '固定單面']]) {
      await el('#print-duplex-mode').selectOption(value);
      assert.ok((await el('#rule-preview').innerText()).includes(rule));
    }
    await el('#btn-save').click();
    await el('#save-msg').getByText(/已儲存/).waitFor();
    await page.goto(origin + '/edms');
    await el('#fab').click();
    await page.waitForFunction(() => window.lastRequest?.type === 'GW_DOCNET_REQ_INSPECT');
    assert.equal(await el('#s-case').inputValue(), '007');
    await el('#s-class').fill('456');
    page.once('dialog', dialog => dialog.dismiss());
    await el('#btn-fill-sign').click();
    assert.equal(await page.evaluate(() => window.lastRequest.type), 'GW_DOCNET_REQ_INSPECT');
    assert.equal(await page.evaluate(() => window.lastFill), undefined);
    await el('#s-case').fill('009');
    assert.equal(await el('#sec-sign #l-delegation').count(), 0);
    await el('[data-level-group="sign"] [data-level="第二層決行"]').click();
    page.once('dialog', dialog => dialog.accept());
    await el('#btn-fill-sign').click();
    await el('#status-summary').getByText(/已寫入/).waitFor();
    assert.equal(await page.evaluate(() => window.lastFill.caseNo), '009');
    assert.equal(await page.evaluate(() => window.lastFill.level), '第二層決行');
    page.once('dialog', dialog => dialog.accept());
    await el('#sign-tpl-select').selectOption('tpl-sign-archive');
    assert.match(await el('#btn-fill-sign').innerText(), /便簽/);
    assert.match(await el('#btn-new-fill-sign').innerText(), /便簽/);
    await el('#btn-fill-sign').click();
    await el('#status-summary').getByText(/已寫入/).waitFor();
    assert.equal(await page.evaluate(() => window.lastFill.newDocKeyword), '便簽');
    await el('#sign-tpl-select').selectOption('tpl-sign-general');
    assert.match(await el('#btn-fill-sign').innerText(), /寫入現有「簽」/);
    await el('.tools summary').click();
    await el('#btn-inspect').click();
    await el('#status-summary').getByText(/目前文稿/).waitFor();
    const fillLog = await copyLog('docnet', 'GW_DOCNET_REQ_FILL_ALL');
    assert.equal(fillLog.runLog.at(-1).trace[0].step, 'try_xml2doc');
    assert.equal(fillLog.liveState.detectedKind, '簽');
    await el('.tools summary').click();
    await el('[data-tab=letter]').click();
    await el('#l-case').fill('010');
    await el('[data-level-group="letter"] [data-level="第二層決行"]').click();
    assert.equal(await el('#l-delegation').inputValue(), '本案依分層負責規定授權業務主管決行');
    assert.ok(await el('#l-number').isVisible());
    assert.ok(await el('#l-docYear').isVisible());
    // 低頻發文字／支號／發文機關預設收合，點開後即可填寫
    assert.equal(await el('#l-word').isVisible(), false);
    await el('#docno summary').click();
    await el('#l-word').fill('測試字');
    await el('#docno summary').click();
    await el('#sec-letter .zoom').click();
    assert.equal(await el('#l-case').isVisible(), false);
    await el('#sec-letter .zoom').click();
    await capture(el('#panel'), 'letter');
    await el('#btn-fill-letter').click();
    await el('#status-summary').getByText(/已寫入/).waitFor();
    assert.equal(await page.evaluate(() => window.lastFill.caseNo), '010');
    assert.equal(await page.evaluate(() => window.lastFill.level), '第二層決行');
    assert.equal(await page.evaluate(() => window.lastFill.delegation), '本案依分層負責規定授權業務主管決行');
    await el('[data-level-group="letter"] [data-level="第一層決行"]').click();
    assert.equal(await el('#l-delegation').inputValue(), '');
    await el('[data-level-group="letter"] [data-level="第一層決行"]').click();
    assert.equal(await el('[data-level-group="letter"] [data-level="第一層決行"]').getAttribute('aria-pressed'), 'false');
    await page.setViewportSize({ width: 940, height: 605 });
    await el('#docno summary').click();
    await el('#l-body').focus();
    await capture(el('#panel'), 'short');
    const checkLayout = async () => {
      const box = await el('#panel').boundingBox();
      const button = await el('#btn-fill-letter').boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= 606);
      assert.ok(button.y > box.y && button.y + button.height <= box.y + box.height);
      assert.ok(await el('#sec-letter .card-box').evaluate(node => node.scrollWidth <= node.clientWidth));
    };
    await checkLayout();
    await el('#btn-clear-letter').click();
    await el('#btn-clear-letter').click();
    assert.equal(await el('#l-case').inputValue(), '');
    assert.equal(await el('#l-number').inputValue(), '');
    await el('#l-docDate').fill('115/12/28');
    await el('#btn-fill-letter').click();
    await page.waitForFunction(() => window.lastFill.docDate === '115/12/28');
    await el('[data-tab=print]').click();
    assert.match(await el('#print-info').innerText(), /固定單面/);
    const edmsHPrint = (await el('#panel').boundingBox()).height;
    await el('[data-tab=sign]').click();
    const edmsHSign = (await el('#panel').boundingBox()).height;
    assert.ok(Math.abs(edmsHPrint - edmsHSign) <= 1, '編輯頁切換分頁時面板高度應固定不跳動');
    await el('[data-tab=print]').click();
    await el('#chk-auto-print').uncheck();
    await el('[data-print="函"]').click();
    await el('#status.err #status-detail').getByText(/格式不符/).waitFor();
    await capture(el('#panel'), 'print');
    const printLog = await copyLog('docnet', 'GW_DOCNET_REQ_PRINT', '#btn-status-debug');
    assert.deepEqual(printLog.issues, [{ field: '列印', reason: '格式不符' }]);
    assert.equal(printLog.runLog[0].step, 'print_page_detect');
    await page.reload();
    await el('#panel').waitFor();
    await el('[data-tab=print]').click();
    assert.equal(await el('#chk-auto-print').isChecked(), false);
    await el('#btn-close').click();
    await page.reload();
    assert.equal(await el('#panel').isVisible(), false);
    await page.goto(origin + '/extension/options.html');
    await el('[data-tab=profile]').click();
    await el('#panel-size').selectOption('large');
    await el('#panel-width').selectOption('compact');
    await el('#btn-save').click();
    await el('#save-msg').getByText(/已儲存/).waitFor();
    await page.goto(origin + '/edms');
    await el('#fab').click();
    await el('[data-tab=letter]').click();
    await el('#docno summary').click();
    await checkLayout();
    assert.equal((await el('#panel').boundingBox()).width, 344);
    assert.equal(await el('#panel').evaluate(e => getComputedStyle(e).fontSize), '16px');
    await capture(el('#panel'), 'large');
    page.once('dialog', dialog => dialog.accept('測試函範本'));
    await el('#l-case').fill('777');
    await el('#l-docYear').fill('115');
    await el('#l-number').fill('0000123');
    await el('#btn-save-letter-tpl').click();
    await el('#status-summary').getByText(/已存入/).waitFor();
    await el('#letter-tpl-select').selectOption({ index: 0 });
    assert.equal(await el('#l-case').inputValue(), '');
    await el('#letter-tpl-select').selectOption({ label: '測試函範本' });
    assert.equal(await el('#l-case').inputValue(), '777');
    assert.equal(await el('#l-number').inputValue(), '');
    assert.equal(await el('#l-docYear').inputValue(), '');
    await page.goto(origin + '/odis');
    await el('#fab').click();
    // 專案管制參數直接直列顯示，無須點開折疊
    assert.equal(await el('.param-fold').count(), 0);
    assert.equal(await el('#ext-monitor').isVisible(), true);
    assert.equal(await el('#ext-days').isVisible(), true);
    assert.equal(await el('#ext-reason-code').isVisible(), true);
    const odisHSingle = (await el('#panel').boundingBox()).height;
    await el('#ext-days').fill('1.5');
    await el('#btn-fill-ext').click();
    await el('#status.err').getByText(/整數/).waitFor();
    await el('#ext-days').fill('15');
    assert.equal(await el('#status').isVisible(), false);
    assert.match(await el('#plan-summary').innerText(), /15 天.*預定工作事項同申請原因/);
    await capture(el('#panel'), 'project');
    await el('#ext-reason-text').fill('');
    await el('#btn-fill-ext').click();
    await el('#status.err').getByText(/請輸入申請原因/).waitFor();
    assert.equal(await page.evaluate(() => window.fillParams), undefined);
    await el('#ext-reason-text').fill('測試內文');
    await el('#btn-fill-ext').click();
    // 填完無異常時面板自動收合讓路（不遮擋系統紅框「申請」按鈕），重開後仍看得到狀態與除錯LOG
    await el('#panel').waitFor({ state: 'hidden' });
    await el('#fab').click();
    await el('#status-text').getByText(/已填入/).waitFor();
    const params = await page.evaluate(() => window.fillParams);
    assert.equal(params.reason, '測試內文');
    assert.ok(!('workItemTemplate' in params));
    await page.evaluate(() => { window.denyClipboard = true; });
    await el('#btn-copy-debug').click();
    await el('#status.err').getByText(/剪貼簿權限/).waitFor();
    await page.evaluate(() => { window.denyClipboard = false; });
    const speedLog = await copyLog('speed30', 'GW_SPEED30_EXT_FILL');
    assert.equal(speedLog.runLog[0].step, 'ext_self_check');
    assert.equal(speedLog.liveState.extModal.grid.dsCount, 1);
    await el('[data-mode=batch]').click();
    const odisHBatch = (await el('#panel').boundingBox()).height;
    assert.ok(Math.abs(odisHSingle - odisHBatch) <= 1, '清單頁切換專案管制／批次作業時面板高度應固定不跳動');
    // 驗證精簡按鈕排版：讀取清單與批次控制按鈕不可拉成全寬長空條，且保有適當間距
    const btnMetrics = await el('#panel').evaluate((panel) => {
      const panelW = panel.getBoundingClientRect().width;
      const box = (sel) => {
        const n = panel.querySelector(sel);
        const r = n.getBoundingClientRect();
        return { w: r.width, left: r.left, right: r.right, top: r.top };
      };
      return {
        panelW,
        load: box('#btn-batch-load-live'),
        clear: box('#btn-batch-clear'),
        start: box('#btn-batch-start'),
        pause: box('#btn-batch-pause'),
        stop: box('#btn-batch-stop'),
      };
    });
    assert.ok(btnMetrics.load.w < btnMetrics.panelW * 0.5, '讀取清單按鈕不可拉成佔滿整排的長空條');
    assert.ok(btnMetrics.start.w < btnMetrics.panelW * 0.5, '開始批次按鈕不可拉成全寬長空條');
    assert.ok(btnMetrics.clear.left - btnMetrics.load.right >= 6, '讀取清單與清除勾選應保留適當間距');
    assert.ok(btnMetrics.pause.left - btnMetrics.start.right >= 6, '開始批次與暫停按鈕應並排且保有間距');
    assert.ok(btnMetrics.stop.left >= btnMetrics.pause.right + 6, '結束批次按鈕應與暫停拉開間距');
    await el('#btn-batch-load-live').click();
    const checks = el('#batch-tbody input[type=checkbox]');
    await checks.nth(1).waitFor();
    assert.equal(await el('#batch-tbody input:checked').count(), 0);
    assert.deepEqual(await el('.batch-table thead th').allTextContents(), ['選', '文號', '主旨', '狀態']);
    assert.equal(await el('.batch-subj').first().evaluate(s => getComputedStyle(s).whiteSpace), 'nowrap');
    assert.equal(await el('#btn-batch-start').isDisabled(), true);
    await checks.first().check();
    await checks.nth(1).check();
    assert.match(await el('#batch-counts').innerText(), /已選 2 筆/);
    const queue = () => page.evaluate(() => GW_BATCH.createQueueStore().load());
    const waitQueue = (status, index) => page.waitForFunction(([st, idx]) => {
      const q = JSON.parse(localStorage.mockConfig || '{}')[GW_BATCH.QUEUE_STORAGE_KEY];
      return q?.status === st && q.currentIndex === idx;
    }, [status, index]);
    await el('[data-btype=archive]').click();
    await el('#batch-archive-type').selectOption('3');
    assert.ok(await el('#archive-opinion').isHidden());
    assert.equal(await el('#batch-archive-qty').inputValue(), '1');
    await el('#batch-archive-type').selectOption('6');
    assert.deepEqual(await el('#batch-archive-note option').allTextContents(), ['如擬', '可']);
    await el('#batch-archive-note').selectOption({ label: '可' });
    await el('[data-btype=sign_letter]').click();
    await el('#btn-batch-start').click();
    await waitQueue('waiting_user', 0);
    assert.ok(await el('#btn-batch-next').isHidden());
    assert.ok(await el('#btn-batch-skip').isVisible());
    assert.deepEqual(await page.evaluate(() => window.opened), ['1150001001']);
    // 暫停卡在本筆時，可直接按「略過本筆」跳過並自動開啟下一筆
    await el('#btn-batch-pause').click();
    await waitQueue('paused', 0);
    await el('#btn-batch-skip').click();
    await waitQueue('waiting_user', 1);
    assert.match(await el('#batch-counts').innerText(), /略過 1/);
    assert.deepEqual(await page.evaluate(() => window.opened), ['1150001001', '1150001002']);
    // 重置回原 2 筆簽+函流程供後續編輯頁測試使用
    await el('#btn-batch-clear').click();
    await page.evaluate(() => { window.opened = []; });
    await el('#btn-batch-load-live').click();
    await checks.first().check();
    await checks.nth(1).check();
    await el('[data-btype=sign_letter]').click();
    await el('#btn-batch-start').click();
    await waitQueue('waiting_user', 0);
    assert.ok(await el('#btn-batch-next').isHidden());
    assert.deepEqual(await page.evaluate(() => window.opened), ['1150001001']);

    // 編輯頁需核對同一筆，內文失敗時不可接續填函或換筆。
    await page.goto(origin + '/edms');
    await page.evaluate(() => { window.testDoc = '1150001001'; window.failBody = true; });
    await el('#btn-edms-batch-run').click();
    await el('#status-summary').getByText(/未完成/).waitFor();
    const done = el('#btn-edms-batch-done');
    assert.ok(await done.isDisabled());
    assert.deepEqual(await page.evaluate(() => window.batchFills), ['簽']);
    assert.ok(await page.evaluate(() => window.fallbackCopied));
    await page.evaluate(() => { window.failBody = false; });
    await el('#btn-edms-batch-run').click();
    await el('#status-summary').getByText(/已填入/).waitFor();
    assert.deepEqual(await page.evaluate(() => window.batchFills), ['簽', '簽', '函']);
    assert.equal(await page.evaluate(() => window.lastFill.autoFillPageDocNo), true);
    await page.evaluate(() => { window.testDoc = ''; });
    await done.click();
    await el('#status-summary').getByText(/核對目前文號/).waitFor();
    assert.equal((await queue()).currentIndex, 0);
    await page.evaluate(() => { window.testDoc = '1150001001'; });
    await done.click();
    await waitQueue('waiting_user', 1);
    await page.waitForFunction(() => window.opened[0] === '1150001002');
    assert.ok(await done.isDisabled());
    await page.evaluate(() => { window.testDoc = '1150001002'; });
    await el('#btn-edms-batch-run').click();
    await done.click();
    await waitQueue('completed', -1);

    await page.goto(origin + '/odis');
    await el('[data-mode=batch]').click();
    await el('#batch-pct').getByText('100%').waitFor();
    await el('#btn-batch-clear').click();
    await el('#batch-pct').getByText('0%', { exact: true }).waitFor();
    assert.equal(await el('#btn-batch-start').isDisabled(), true);
    await el('#btn-batch-load-live').click();
    await checks.first().check();
    await page.evaluate(() => { window.blockGrid = true; });
    await el('#btn-batch-start').click();
    await el('#status.err').getByText(/HiPKI/).waitFor();
    assert.equal(await el('#btn-batch-pause').isDisabled(), true);
    assert.deepEqual(await page.evaluate(() => window.opened), []);
    const stopped = await copyLog('speed30', 'GW_SPEED30_READ_GRID', '#btn-status-debug');
    assert.equal(stopped.error, '憑證或密碼防護');
    await page.evaluate(() => { window.blockGrid = false; });
    for (const pin of [false, true]) {
      await el('#btn-batch-clear').click();
      await el('[data-mode=single]').click();
      await el('#ext-reason-text').fill('測試原因');
      await el('[data-mode=batch]').click();
      await el('[data-btype=project_control]').click();
      await checks.first().check();
      await page.evaluate(flag => { window.projectPin = flag; }, pin);
      await el('#btn-batch-start').click();
      await page.waitForFunction(() => JSON.parse(localStorage.mockConfig)[GW_BATCH.QUEUE_STORAGE_KEY]?.items[0].state === 'failed');
      assert.ok(await el('#btn-batch-next').isHidden());
      if (pin) assert.equal((await queue()).status, 'stopped');
    }

    const seedWaiting = type => page.evaluate(async type => {
      const sess = GW_BATCH.createSession({ type, options: { archiveDecisionType: '3' },
        items: ['1150001001', '1150001002'].map(docNumber => ({ docNumber, selected: true })) });
      sess.currentIndex = 0;
      sess.status = sess.items[0].state = 'waiting_user';
      await GW_BATCH.createQueueStore().save(sess);
    }, type);
    await seedWaiting('archive');
    await page.goto(origin + '/edms');
    await el('#panel').waitFor();
    assert.ok(await el('#batch-bar').isHidden());
    await seedWaiting('project_control');
    await page.goto(origin + '/SPEED30/ReportViewer/PreviewReport/test');
    const reportDone = el('#btn-rv-batch-done');
    await reportDone.waitFor();
    await el('#DocNumber').evaluate(n => { n.textContent = '1150001002'; });
    await reportDone.click();
    await el('#status.err').getByText(/核對報表文號/).waitFor();
    assert.equal((await queue()).currentIndex, 0);
    await el('#DocNumber').evaluate(n => { n.textContent = '1150001001'; });
    await reportDone.evaluate(button => { button.click(); button.click(); });
    await waitQueue('paused', 1);
    await reportDone.waitFor({ state: 'hidden' });
    assert.deepEqual((await queue()).items.map(i => i.state), ['completed', 'pending']);
    await page.goto(origin + '/recorder-extension/popup.html');
    assert.equal(await el('#guideBox').count(), 0);
    assert.equal(await el('#tagSelect').count(), 0);
    assert.equal(await el('#eventCount').innerText(), '1');
    assert.doesNotMatch(await el('#logPreview').innerText(), /舊紀錄/);
    assert.match(await el('#allowSummary').innerText(), /fixture\.test/);
    await el('#btnCopy').click();
    const copied = await page.evaluate(() => window.copied);
    assert.deepEqual(copied.events.map(e => e.seq), [2]);
    assert.ok(!('session' in copied.events[0]));
    const downloaded = page.waitForEvent('download');
    await el('#btnDownload').click();
    const file = await downloaded;
    assert.deepEqual(JSON.parse(fs.readFileSync(await file.path())).events, copied.events);
    await capture(el('body'), 'recorder');
    await el('#btnToggleRec').click();
    assert.equal(await el('#eventCount').innerText(), '0');
    assert.equal(await el('#btnDownload').isDisabled(), true);
    assert.equal(await el('#btnCopy').isDisabled(), true);
    assert.deepEqual(errors, []);
    console.log('ALL local UI checks passed!');
  } finally {
    await browser.close();
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
