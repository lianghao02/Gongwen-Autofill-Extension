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
    const origin = 'https://fixture.test';
    await ctx.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const name = url.pathname;
      if (name === '/edms' || name === '/odis') {
        return route.fulfill({ contentType: 'text/html', body:
          '<!doctype html><meta charset="utf-8"><body>' +
          ['edition', 'sign-templates', 'batch-engine', name.slice(1)].map(n => `<script src="/extension/${n}.js"></script>`).join('') });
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
        writeText: async text => { window.copied = JSON.parse(text); },
      } });
      window.addEventListener('message', ({ data }) => {
        if (!data.type?.startsWith('GW_DOCNET_REQ_')) return;
        window.lastRequest = data;
        const result = data.type === 'GW_DOCNET_REQ_PRINT'
          ? { forcedStopReason: '格式不符', pausedAtConfirm: true } : {};
        window.postMessage({ type: 'GW_DOCNET_RES', reqId: data.reqId, ok: true, data: result }, location.origin);
      });
    });
    const page = await ctx.newPage();
    const el = selector => page.locator(selector);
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
    await el(sign + '[data-k=caseNo]').fill('007');
    await el(sign + '[data-k=fileClass]').fill('123');
    await el(sign + '.preview summary').click();
    await el(sign + 'textarea').fill('{單位} <b>測試</b>');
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
    await el('#s-case').fill('009');
    page.once('dialog', dialog => dialog.accept());
    await el('#btn-fill-sign').click();
    await el('#status').getByText(/已寫入/).waitFor();
    assert.equal(await page.evaluate(() => window.lastRequest.payload.caseNo), '009');
    await el('[data-tab=letter]').click();
    await el('#l-case').fill('010');
    await el('#docno summary').click();
    await el('#l-word').fill('測試字');
    await el('#docno summary').click();
    assert.equal(await el('#docno-summary').innerText(), '測試字');
    await el('#sec-letter .zoom').click();
    assert.equal(await el('#l-case').isVisible(), false);
    await el('#sec-letter .zoom').click();
    await capture(el('#panel'), 'letter');
    await el('#btn-fill-letter').click();
    await el('#status').getByText(/已寫入/).waitFor();
    assert.equal(await page.evaluate(() => window.lastRequest.payload.caseNo), '010');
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
    assert.equal(await el('#docno-summary').innerText(), '選填');
    await el('[data-tab=print]').click();
    assert.match(await el('#print-info').innerText(), /固定單面/);
    await el('#chk-auto-print').uncheck();
    await el('[data-print="函"]').click();
    await el('#status.err').getByText(/格式不符/).waitFor();
    await capture(el('#panel'), 'print');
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
    await el('#btn-save-letter-tpl').click();
    await el('#status').getByText(/已存入/).waitFor();
    await el('#letter-tpl-select').selectOption({ index: 0 });
    assert.equal(await el('#l-case').inputValue(), '');
    await el('#letter-tpl-select').selectOption({ label: '測試函範本' });
    assert.equal(await el('#l-case').inputValue(), '777');
    await page.goto(origin + '/odis');
    await el('#fab').click();
    await el('.param-fold summary').click();
    await el('#ext-days').fill('1.5');
    await el('#btn-fill-ext').click();
    await el('#status.err').getByText(/整數/).waitFor();
    await el('#ext-days').fill('15');
    assert.equal(await el('#status').isVisible(), false);
    await el('#ext-work-tpl').fill('測試');
    await el('.param-fold summary').click();
    assert.match(await el('#plan-summary').innerText(), /15 天.*自訂工作事項/);
    await capture(el('#panel'), 'project');
    await el('[data-mode=batch]').click();
    await el('#btn-batch-load-sim').click();
    assert.equal(await el('#btn-batch-start').isDisabled(), true);
    await el('#batch-tbody input[type=checkbox]').nth(0).check();
    await el('#batch-tbody input[type=checkbox]').nth(1).check();
    assert.match(await el('#batch-counts').innerText(), /已選 2 筆/);
    await el('#btn-batch-start').click();
    await el('#btn-batch-next').waitFor();
    await el('#btn-batch-next').click();
    await el('#btn-batch-skip').click();
    assert.equal(await el('#batch-pct').innerText(), '100%');
    await el('#btn-batch-reset').click();
    await page.goto(origin + '/recorder-extension/popup.html');
    assert.equal(await el('#eventCount').innerText(), '1');
    assert.doesNotMatch(await el('#logPreview').innerText(), /舊紀錄/);
    await el('#btnCopy').click();
    const copied = await page.evaluate(() => window.copied);
    assert.deepEqual(copied.events.map(e => e.seq), [2]);
    assert.ok(!('session' in copied.events[0]));
    const downloaded = page.waitForEvent('download');
    await el('#btnDownload').click();
    const file = await downloaded;
    assert.deepEqual(JSON.parse(fs.readFileSync(await file.path())).events, copied.events);
    await capture(el('body'), 'recorder');
    await el('#exportScope').selectOption('all');
    await el('#btnCopy').click();
    assert.equal(await page.evaluate(() => window.copied.eventCount), 3);
    await el('#btnToggleRec').click();
    assert.equal(await el('#exportScope').inputValue(), 'current');
    assert.equal(await el('#btnDownload').isDisabled(), true);
    assert.equal(await el('#btnCopy').isDisabled(), true);
    assert.deepEqual(errors, []);
    console.log('ALL local UI checks passed!');
  } finally {
    await browser.close();
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
