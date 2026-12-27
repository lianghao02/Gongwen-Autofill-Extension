/*
 * 去識別化消毒模組（Privacy-by-Design）：
 * 強制過濾所有真實輸入值、長文字、文號數字、日期、電話、Email、身分證字號與 URL 參數值，
 * 確保側錄結果只保留網頁結構（DOM / 選擇器 / 前端框架 / 短介面標籤）。
 */
(function (root) {
  'use strict';

  function sanitizeUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') {
      return { origin: '', pathname: '', queryKeys: [], hashPresent: false };
    }
    try {
      const u = new URL(rawUrl);
      const cleanPath = u.pathname
        .split('/')
        .map((seg) => {
          if (!seg) return '';
          if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) {
            return '[UUID]';
          }
          if (/^[0-9a-f]{24,}$/i.test(seg)) return '[HEX_ID]';
          if (/\d{5,}/.test(seg)) return seg.replace(/\d{5,}/g, '[ID]');
          return seg;
        })
        .join('/');
      const queryKeys = [...new Set([...u.searchParams.keys()].slice(0, 30))];
      return {
        origin: u.origin,
        pathname: cleanPath,
        queryKeys,
        hashPresent: Boolean(u.hash && u.hash.length > 1),
      };
    } catch (e) {
      return { origin: '', pathname: '[INVALID_URL]', queryKeys: [], hashPresent: false };
    }
  }

  function sanitizeIdentifier(rawId, maxLen = 64) {
    if (rawId == null) return '';
    let s = String(rawId).replace(/\s+/g, ' ').trim();
    if (!s) return '';
    s = s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[UUID]');
    s = s.replace(/\d{5,}/g, '[ID]');
    return s.slice(0, maxLen);
  }

  function sanitizeLabel(rawText, maxLen = 20) {
    if (rawText == null) return '';
    let s = String(rawText).replace(/\s+/g, ' ').trim();
    if (!s) return '';

    // 遮罩 Email
    s = s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]');
    // 遮罩台灣身分證字號
    s = s.replace(/\b[A-Z][1289]\d{8}\b/gi, '[TWID]');
    // 遮罩西元或民國日期（如 2026/12/23、115-12-23、115年12月23日）
    s = s.replace(/\b(?:19|20)?\d{2,3}[\/.\-]\d{1,2}[\/.\-]\d{1,2}\b/g, '[DATE]');
    s = s.replace(/\d{2,4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/g, '[DATE]');
    // 遮罩電話格式
    s = s.replace(/(?:\(?0\d{1,3}\)?[\s\-]?)?\d{3,4}[\-\s]\d{3,4}/g, '[PHONE]');
    // 遮罩 4 位以上連續數字（文號、案號、統編、員工編號等）
    s = s.replace(/\d{4,}/g, '[NUM]');

    // 超過長度上限一律完全遮蔽（不保留前綴明文，防止主旨或人名外洩）
    if (s.length > maxLen) {
      return `[TEXT:LEN:${s.length}]`;
    }
    return s;
  }

  function sanitizeHandler(rawHandler) {
    if (!rawHandler || typeof rawHandler !== 'string') return '';
    let s = rawHandler.replace(/\s+/g, ' ').trim();
    if (!s) return '';
    // 遮罩單引號／雙引號／反引號字串（含跳脫引號）
    s = s.replace(/'(?:\\.|[^'\\])*'/g, "'[STR]'");
    s = s.replace(/"(?:\\.|[^"\\])*"/g, '"[STR]"');
    s = s.replace(/`(?:\\.|[^`\\])*`/g, '`[STR]`');
    // 遮罩連續數字參數
    s = s.replace(/\b\d{2,}\b/g, '[NUM]');
    if (s.length > 120) {
      s = `${s.slice(0, 120)}…`;
    }
    return s;
  }

  function lengthBucket(len) {
    if (!len || len <= 0) return '0';
    if (len <= 5) return '1-5';
    if (len <= 20) return '6-20';
    return '21+';
  }

  function classifyInputState(info) {
    const tag = String(info.tag || '').toLowerCase();
    const type = String(info.type || '').toLowerCase();

    if (type === 'password') {
      return { kind: 'password', redacted: true };
    }
    if (type === 'checkbox' || type === 'radio') {
      return { kind: type, checked: Boolean(info.checked) };
    }
    if (type === 'file') {
      return { kind: 'file', fileCount: Number(info.fileCount || 0) };
    }
    if (tag === 'select') {
      const out = {
        kind: 'select',
        selectedIndex: typeof info.selectedIndex === 'number' ? info.selectedIndex : -1,
        optionCount: Number(info.optionCount || 0),
        selectedLabel: sanitizeLabel(info.selectedLabel || '', 18),
      };
      if (Array.isArray(info.options) && info.options.length) {
        out.options = info.options.slice(0, 40).map((o) => ({
          value: sanitizeLabel(o && o.value != null ? String(o.value) : '', 24),
          label: sanitizeLabel(o && o.label != null ? String(o.label) : '', 20),
        }));
      }
      return out;
    }
    const len = Number(info.valueLength || 0);
    return {
      kind: info.isContentEditable ? 'contenteditable' : (type || tag || 'text'),
      valuePresent: len > 0,
      lengthBucket: lengthBucket(len),
    };
  }

  const BLOCKED_WILDCARDS = new Set([
    '*', '*.*', '*.tw', '*.gov.tw', '*.edu.tw', '*.com.tw', '*.org.tw', '*.idv.tw',
    '*.com', '*.org', '*.net', '*.io', '*.dev',
  ]);

  function normalizeHostPattern(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let s = raw.trim().toLowerCase();
    if (!s) return '';
    if (/^https?:\/\//.test(s)) {
      try {
        s = new URL(s).hostname.toLowerCase();
      } catch (e) {
        return '';
      }
    }
    // 去除路徑與埠號
    s = s.replace(/\/.*$/, '').replace(/:\d+$/, '').trim();
    // 禁止過寬規則
    if (BLOCKED_WILDCARDS.has(s)) {
      return '';
    }
    if (s.startsWith('*.')) {
      const rest = s.slice(2);
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(rest)) return '';
      return `*.${rest}`;
    }
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(s)) return '';
    return s;
  }

  function suggestWildcardPattern(hostname) {
    const clean = normalizeHostPattern(hostname);
    if (!clean || clean.startsWith('*.')) return '';
    const parts = clean.split('.');
    if (parts.length < 3) return '';
    const candidate = `*.${parts.slice(1).join('.')}`;
    return normalizeHostPattern(candidate);
  }

  function matchesAllowlist(hostname, allowlist) {
    if (!hostname || !Array.isArray(allowlist) || allowlist.length === 0) return false;
    const host = String(hostname).trim().toLowerCase();
    if (!host) return false;
    for (const rawPattern of allowlist) {
      const pat = normalizeHostPattern(rawPattern);
      if (!pat) continue;
      if (pat.startsWith('*.')) {
        const suffix = pat.slice(1); // ".xxx.gov.tw"
        const bare = pat.slice(2);   // "xxx.gov.tw"
        if (host === bare || host.endsWith(suffix)) return true;
      } else if (host === pat) {
        return true;
      }
    }
    return false;
  }

  function filterClasses(classList, maxCount = 6) {
    if (!classList) return [];
    let raw = classList;
    if (typeof raw === 'object' && !Array.isArray(raw) && typeof raw.baseVal === 'string') {
      raw = raw.baseVal;
    }
    const arr = Array.isArray(raw) ? raw : String(raw).trim().split(/\s+/);
    const out = [];
    for (const c of arr) {
      if (!c || c.length > 48) continue;
      if (c.startsWith('gw-rec-')) continue;
      // 略過明顯動態雜湊或純數字類名
      if (/^\d+$/.test(c)) continue;
      out.push(c);
      if (out.length >= maxCount) break;
    }
    return out;
  }

  // MAIN world 的 probe-main.js 也在讀取選項前套用相同規則。
  function isDecisionSelect(id) {
    return /DecisionType/i.test(id || '');
  }

  function isSystemCodeSelect(id) {
    return isDecisionSelect(id) || /^ApplyMonitorItem$/i.test(id || '');
  }

  function captureHints(events) {
    const snaps = events.filter(e => e.kind === 'snapshot');
    const hasGrid = e => e.kendoSchemas?.grids?.some(g => g.columns?.length || g.dataItemKeys?.length)
      || e.tables?.some(t => t.headers?.some(h => h.dataField));
    const hasField = (e, id) => e.fields?.some(f => f.id === id);
    return [
      ['導航點擊', events.some(e => e.tag?.startsWith('導航：') && e.kind === 'click'
        && /簽|函|來文|編輯/.test(e.element?.labelHint || ''))],
      ['創簽稿視窗', snaps.some(e => hasField(e, 'rDesc_Inp') || /files_dlg_newprj\.htm$/i.test(e.frame?.url?.pathname))],
      ['歸檔清單', snaps.some(e => e.tag?.startsWith('歸檔：') && hasGrid(e))],
      ['決行選項', snaps.some(e => e.kendoSchemas?.dropDowns?.some(d => isDecisionSelect(d.id) && d.items?.length)
        || e.fields?.some(f => isDecisionSelect(f.id) && f.inputState?.options?.length))],
      ['管制表單', snaps.some(e => hasField(e, 'ApplyDescription') || hasField(e, 'ApplyMonitorItem'))],
      ['主辦清單', snaps.some(e => e.tag?.startsWith('批次簽文：') && hasGrid(e))],
      ['文號鍵名', snaps.some(e => e.kendoSchemas?.editorKeyInfoKeys?.includes('DocNumber'))],
    ];
  }

  function selectEvents(events, startedAt, scope) {
    if (scope === 'all') return events;
    if (typeof startedAt !== 'string' || !startedAt) return [];
    return events.filter(e => e.session === startedAt);
  }

  function exportEvents(events, startedAt, scope) {
    return selectEvents(events, startedAt, scope).map(({ session, ...event }) => event);
  }

  const api = {
    selectEvents,
    exportEvents,
    isSystemCodeSelect,
    captureHints,
    sanitizeUrl,
    sanitizeIdentifier,
    sanitizeLabel,
    sanitizeHandler,
    lengthBucket,
    classifyInputState,
    normalizeHostPattern,
    suggestWildcardPattern,
    matchesAllowlist,
    filterClasses,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.GW_REC_SANITIZER = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
