'use strict';

const assert = require('assert');
const S = require('../recorder-extension/sanitizer');

// 1. URL sanitization: strips query values, UUIDs, and 5+ digit numeric path IDs
{
  const u = S.sanitizeUrl('https://odm.example.gov.tw/Doc/1150012345/550e8400-e29b-41d4-a716-446655440000/edit?docNo=1150012345&user=wang&mode=sign#top');
  assert.strictEqual(u.origin, 'https://odm.example.gov.tw');
  assert.strictEqual(u.pathname, '/Doc/[ID]/[UUID]/edit');
  assert.deepStrictEqual(u.queryKeys, ['docNo', 'user', 'mode']);
  assert.strictEqual(u.hashPresent, true);
  assert.ok(!JSON.stringify(u).includes('1150012345'), 'docNo must not appear');
  assert.ok(!JSON.stringify(u).includes('wang'), 'query value must not appear');
}

// 2. Label sanitization: masks doc numbers, dates, emails, TWIDs, phones, and truncates long text
{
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
  assert.ok(sanitizedLong.includes('…[LEN:'), 'long subject must be truncated');
  assert.ok(!sanitizedLong.includes('教育訓練實施計畫'), 'full subject must not leak');
}

// 3. Handler sanitization: redacts string and numeric arguments while keeping function name
{
  const h = S.sanitizeHandler("openDoc('1150012345', '王小明', 98765)");
  assert.strictEqual(h, "openDoc('[STR]', '[STR]', [NUM])");
  assert.ok(!h.includes('王小明'));
  assert.ok(!h.includes('1150012345'));
}

// 4. Input state classification: NEVER retains raw text or passwords
{
  const pw = S.classifyInputState({ tag: 'input', type: 'password', valueLength: 8 });
  assert.deepStrictEqual(pw, { kind: 'password', redacted: true });

  const txt = S.classifyInputState({ tag: 'input', type: 'text', valueLength: 12 });
  assert.deepStrictEqual(txt, { kind: 'text', valuePresent: true, lengthBucket: '6-20' });

  const sel = S.classifyInputState({
    tag: 'select',
    selectedIndex: 1,
    optionCount: 4,
    selectedLabel: '專案展期 1150012345',
  });
  assert.strictEqual(sel.selectedLabel, '專案展期 [NUM]');
}

// 5. Allowlist matching and overly-broad pattern rejection
{
  assert.strictEqual(S.normalizeHostPattern('*'), '');
  assert.strictEqual(S.normalizeHostPattern('*.gov.tw'), '');
  assert.strictEqual(S.normalizeHostPattern('https://odm.tainan.gov.tw:8443/path'), 'odm.tainan.gov.tw');
  assert.strictEqual(S.suggestWildcardPattern('odm.tainan.gov.tw'), '*.tainan.gov.tw');
  assert.strictEqual(S.matchesAllowlist('edms.tainan.gov.tw', ['*.tainan.gov.tw']), true);
  assert.strictEqual(S.matchesAllowlist('evil.com', ['*.tainan.gov.tw']), false);
  assert.strictEqual(S.matchesAllowlist('odm.tainan.gov.tw', ['odm.tainan.gov.tw']), true);
  assert.strictEqual(S.matchesAllowlist('other.tainan.gov.tw', ['odm.tainan.gov.tw']), false);
}

console.log('ALL recorder-sanitizer tests passed!');
