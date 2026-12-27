'use strict';

const assert = require('assert');
const S = require('../recorder-extension/sanitizer');

// Session identity, not timestamp order, determines the default export.
{
  const events = [
    { seq: 1, session: 'prior', ts: '2099-01-01' },
    { seq: 2, session: 'now', ts: '2025-01-01' },
    { seq: 3, ts: '2099-01-02' },
  ];
  assert.deepStrictEqual(S.exportEvents(events, 'now'), [{ seq: 2, ts: '2025-01-01' }]);
  assert.deepStrictEqual(S.exportEvents(events, 'now', 'invalid'), S.exportEvents(events, 'now'));
  assert.deepStrictEqual(S.exportEvents(events, null), []);
  assert.deepStrictEqual(S.exportEvents(events, 'next'), []);
  const all = S.exportEvents(events, 'now', 'all');
  assert.deepStrictEqual(all.map(e => e.seq), [1, 2, 3]);
  assert.ok(all.every(e => !('session' in e)));
  assert.equal(events[1].session, 'now');
}

// 1. URL sanitization: strips query values, UUIDs, and 5+ digit numeric path IDs
{
  const u = S.sanitizeUrl('https://odm.example.gov.tw/Doc/1150012345/550e8400-e29b-41d4-a716-446655440000/edit?docNo=1150012345&user=wang&mode=sign#top');
  assert.strictEqual(u.origin, 'https://odm.example.gov.tw');
  assert.strictEqual(u.pathname, '/Doc/[ID]/[UUID]/edit');
  assert.deepStrictEqual(u.queryKeys, ['docNo', 'user', 'mode']);
  assert.strictEqual(u.hashPresent, true);
  assert.ok(!JSON.stringify(u).includes('1150012345'), 'docNo must not appear');
  assert.ok(!JSON.stringify(u).includes('wang'), 'query value must not appear');

  const badUrl = S.sanitizeUrl('not-a-valid-url');
  assert.strictEqual(badUrl.pathname, '[INVALID_URL]');
}

// 2. Identifier & Label sanitization: masks doc numbers, dates, emails, TWIDs, phones, and fully redacts long text
{
  assert.strictEqual(S.sanitizeIdentifier('doc_1150012345_row'), 'doc_[ID]_row');
  assert.strictEqual(S.sanitizeLabel('  批次歸檔  '), '批次歸檔');
  assert.strictEqual(S.sanitizeLabel('函稿'), '函稿');
  assert.strictEqual(S.sanitizeLabel('文號 1150012345'), '文號 [NUM]');
  assert.strictEqual(S.sanitizeLabel('限辦 115/12/23'), '限辦 [DATE]');
  assert.strictEqual(S.sanitizeLabel('115年12月23日'), '[DATE]');
  assert.strictEqual(S.sanitizeLabel('test.user@gov.tw'), '[EMAIL]');
  assert.strictEqual(S.sanitizeLabel('A123456789'), '[TWID]');
  assert.strictEqual(S.sanitizeLabel('02-2345-6789'), '[PHONE]');

  const longSubject = '有關本局辦理一一五年度資訊安全稽核與教育訓練實施計畫案請查照';
  const sanitizedLong = S.sanitizeLabel(longSubject, 20);
  assert.strictEqual(sanitizedLong, `[TEXT:LEN:${longSubject.length}]`, 'long text must be fully redacted without prefix leakage');
  assert.ok(!sanitizedLong.includes('有關本局'), 'prefix of long subject must not leak');
}

// 3. Handler sanitization: redacts string (including escaped quotes & backticks) and numeric arguments
{
  const h = S.sanitizeHandler("openDoc('1150012345', '王\\'小明', `內部主旨`, 98765)");
  assert.strictEqual(h, "openDoc('[STR]', '[STR]', `[STR]`, [NUM])");
  assert.ok(!h.includes('小明'));
  assert.ok(!h.includes('內部主旨'));
  assert.ok(!h.includes('1150012345'));
}

// 4. Input state classification: NEVER retains raw text or passwords; preserves sanitized select options
{
  const pw = S.classifyInputState({ tag: 'input', type: 'password', valueLength: 8 });
  assert.deepStrictEqual(pw, { kind: 'password', redacted: true });

  const cb = S.classifyInputState({ tag: 'input', type: 'checkbox', checked: true });
  assert.deepStrictEqual(cb, { kind: 'checkbox', checked: true });

  const file = S.classifyInputState({ tag: 'input', type: 'file', fileCount: 2 });
  assert.deepStrictEqual(file, { kind: 'file', fileCount: 2 });

  const txt = S.classifyInputState({ tag: 'input', type: 'text', valueLength: 12 });
  assert.deepStrictEqual(txt, { kind: 'text', valuePresent: true, lengthBucket: '6-20' });

  const sel = S.classifyInputState({
    tag: 'select',
    selectedIndex: 1,
    optionCount: 2,
    selectedLabel: '單位檔案室(存查)',
    options: [
      { value: '3', label: '單發' },
      { value: '6', label: '單位檔案室(存查)' },
    ],
  });
  assert.strictEqual(sel.selectedLabel, '單位檔案室(存查)');
  assert.deepStrictEqual(sel.options, [
    { value: '3', label: '單發' },
    { value: '6', label: '單位檔案室(存查)' },
  ]);
}

// 5. Allowlist matching, overly-broad pattern rejection, and SVG className handling
{
  assert.strictEqual(S.normalizeHostPattern('*'), '');
  assert.strictEqual(S.normalizeHostPattern('*.gov.tw'), '');
  assert.strictEqual(S.normalizeHostPattern('*.com.tw'), '');
  assert.strictEqual(S.normalizeHostPattern('*.org.tw'), '');
  assert.strictEqual(S.normalizeHostPattern('https://edoc.tnpd.gov.tw:8443/path'), 'edoc.tnpd.gov.tw');
  assert.strictEqual(S.suggestWildcardPattern('edoc.tnpd.gov.tw'), '*.tnpd.gov.tw');
  assert.strictEqual(S.matchesAllowlist('edoc.tnpd.gov.tw', ['*.tnpd.gov.tw']), true);
  assert.strictEqual(S.matchesAllowlist('evil.com', ['*.tnpd.gov.tw']), false);
  assert.strictEqual(S.matchesAllowlist('edoc.tnpd.gov.tw', ['edoc.tnpd.gov.tw']), true);
  assert.strictEqual(S.matchesAllowlist('other.tnpd.gov.tw', ['edoc.tnpd.gov.tw']), false);

  assert.deepStrictEqual(S.filterClasses({ baseVal: 'k-button gw-rec-x 12345 btn-primary' }), ['k-button', 'btn-primary']);
}

for (const id of ['DecisionType', 'ddlDecisionType', 'ctl00_decisiontype_code', 'ApplyMonitorItem']) {
  assert.strictEqual(S.isSystemCodeSelect(id), true);
}
for (const id of [null, '', 'Officer', 'Unit', 'ApplyMonitorItemStaff']) {
  assert.strictEqual(S.isSystemCodeSelect(id), false);
}

// 6. 7-step one-shot capture guide status calculation (both events array & boolean hint map)
{
  assert.strictEqual(S.CAPTURE_STEPS.length, 7);
  const empty = S.getGuideStatus([]);
  assert.strictEqual(empty.doneCount, 0);
  assert.strictEqual(empty.totalCount, 7);
  assert.strictEqual(empty.nextIndex, 0);
  assert.strictEqual(empty.allDone, false);

  const partial = S.getGuideStatus({ 導航點擊: true, 文號鍵名: true, 創簽稿視窗: true });
  assert.strictEqual(partial.doneCount, 2);
  assert.strictEqual(partial.steps[0].done, true);
  assert.strictEqual(partial.steps[1].done, true);
  assert.strictEqual(partial.steps[2].done, false);
  assert.strictEqual(partial.nextIndex, 2);

  const all = S.getGuideStatus({
    導航點擊: true, 文號鍵名: true, 創簽稿視窗: true,
    列印預覽: true, 列印格式: true,
    歸檔清單: true, 決行選項: true,
    管制表單: true, 申請單報表: true, 主辦清單: true,
  });
  assert.strictEqual(all.doneCount, 7);
  assert.strictEqual(all.allDone, true);
  assert.strictEqual(all.nextIndex, -1);

  // preview.htm 短格式下拉白名單：僅限 preview.htm，非預覽頁與人員選單一律拒絕
  assert.strictEqual(S.isPreviewFormatSelect('/file_system/docnet/dialog/preview.htm', '', ['函稿', '函']), true);
  assert.strictEqual(S.isPreviewFormatSelect('/file_system/docnet/dialog/preview.htm', 'ctlFormatList', []), true);
  assert.strictEqual(S.isPreviewFormatSelect('/SPEED30/List', '', ['函稿', '函']), false);
  assert.strictEqual(S.isPreviewFormatSelect('/file_system/docnet/dialog/preview.htm', 'Staff', ['王小明', '林大華']), false);
}

// 7. Live session summary (detectedTech, counts, recent sanitized summaries)
{
  const sum = S.summarizeSession([
    {
      seq: 1,
      kind: 'click',
      tag: '導航：切換簽／函與創簽稿',
      frameId: 0,
      element: { tag: 'span', id: 'nav_123456', labelHint: '簽' },
    },
    {
      seq: 2,
      kind: 'snapshot',
      tag: '歸檔：單一與批次歸檔',
      frameId: 1,
      frameworks: { kendo: '2024', jquery: '3.7' },
      counts: { fields: 12, buttons: 8, tables: 1, iframes: 2 },
      kendoSchemas: {
        grids: [{ columns: [{ field: 'DocNumber' }] }],
        editorKeyInfoKeys: ['DocNumber'],
      },
      fields: [{ id: 'ddlDecisionType', inputState: { options: [{ value: '6', label: '存查' }] } }],
    },
    {
      seq: 3,
      kind: 'snapshot',
      tag: '列印（函／函稿／簽）',
      frameId: 2,
      frame: { url: { pathname: '/file_system/docnet/dialog/preview.htm' } },
      fields: [{ id: 'fmtSel', inputState: { options: [{ value: '1', label: '函稿' }, { value: '2', label: '函' }] } }],
    },
    {
      seq: 4,
      kind: 'snapshot',
      tag: '專案管制申請',
      frameId: 3,
      frame: { url: { pathname: '/SPEED30/ReportViewer/PreviewReport/123' } },
      buttons: [{ id: 'Ribbon_T0G1I0' }],
    },
  ]);
  assert.strictEqual(sum.count, 4);
  assert.strictEqual(sum.clicks, 1);
  assert.strictEqual(sum.snapshots, 3);
  assert.strictEqual(sum.frameCount, 4);
  assert.ok(sum.detectedTech.includes('Kendo UI'));
  assert.ok(sum.detectedTech.includes('清單 Grid'));
  assert.ok(sum.detectedTech.includes('#tempStorage 文號鍵'));
  assert.ok(sum.detectedTech.includes('決行下拉代碼'));
  assert.ok(sum.detectedTech.includes('列印預覽'));
  assert.ok(sum.detectedTech.includes('申請單報表'));
  assert.strictEqual(sum.hints['列印預覽'], true);
  assert.strictEqual(sum.hints['列印格式'], true);
  assert.strictEqual(sum.hints['申請單報表'], true);
  assert.strictEqual(sum.recent.length, 3);
  assert.ok(sum.recent[0].includes('#2 快照（12 欄／8 鈕／1 表／2 框架｜Grid×1、含文號鍵）'));
}

// 8. Missing-hint diagnosis report (actionable fix tip + observed select IDs, zero PII)
{
  const diag = S.diagnoseMissingHints([
    {
      seq: 1,
      kind: 'snapshot',
      tag: '歸檔：單一與批次歸檔',
      frame: { url: { pathname: '/SPEED30/Archive/Dialog' } },
      kendoSchemas: {
        dropDowns: [{ id: 'ArchiveMethodCode', items: [] }],
        grids: [{ columns: [{ field: 'DocNumber' }] }],
      },
      fields: [{ id: 'ArchiveMethodCode', tag: 'select', inputState: { kind: 'select' } }],
    },
  ], 3);
  assert.ok(diag.stepMissing.includes('決行選項'));
  assert.ok(diag.observedSelectIds.includes('ArchiveMethodCode'));
  assert.match(diag.fixTip, /DecisionType/);
  assert.match(diag.reportText, /ArchiveMethodCode/);
  assert.match(diag.reportText, /\/SPEED30\/Archive\/Dialog/);
  assert.match(diag.reportText, /缺漏診斷/);
}

console.log('ALL recorder-sanitizer tests passed!');
