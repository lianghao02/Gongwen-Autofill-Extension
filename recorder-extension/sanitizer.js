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

  function isPreviewFormatSelect(pathname, id, optionTexts) {
    if (!/\/file_system\/docnet\/dialog\/preview\.htm$/i.test(String(pathname || ''))) return false;
    if (/^ctlFormatList$/i.test(String(id || ''))) return true;
    const texts = Array.isArray(optionTexts)
      ? optionTexts.map((t) => String(t || '').trim()).filter(Boolean)
      : [];
    if (!texts.length || texts.length > 20) return false;
    const hasFormatWord = texts.some((t) => /^(函稿|函|簽|簽稿|清稿)$/.test(t) || /函稿|清稿/.test(t));
    const allShort = texts.every((t) => t.length <= 16);
    return hasFormatWord && allShort;
  }

  function captureHints(events) {
    const snaps = events.filter(e => e.kind === 'snapshot');
    const hasGrid = e => e.kendoSchemas?.grids?.some(g => g.columns?.length || g.dataItemKeys?.length)
      || e.tables?.some(t => t.headers?.some(h => h.dataField));
    const hasField = (e, id) => e.fields?.some(f => f.id === id);
    const hasBtnOrField = (e, id) => hasField(e, id) || e.buttons?.some(b => b.id === id);
    const isPreviewSnap = e => /\/file_system\/docnet\/(dialog\/preview|frame\/PreviewDoc)\.htm$/i.test(e.frame?.url?.pathname || '');
    const hasPreviewFmt = e => isPreviewSnap(e) && (
      e.fields?.some(f => f.inputState?.options?.some(o => /函稿|函|簽|清稿/.test(o.label || '')))
      || e.kendoSchemas?.dropDowns?.some(d => d.items?.some(o => /函稿|函|簽|清稿/.test(o.text || '')))
    );
    const isReportSnap = e => /\/ReportViewer\//i.test(e.frame?.url?.pathname || '')
      || hasBtnOrField(e, 'Ribbon_T0G0I0')
      || hasBtnOrField(e, 'Ribbon_T0G1I0')
      || hasBtnOrField(e, 'Ribbon_PM_DXI0_T');
    return [
      ['導航點擊', events.some(e => e.tag?.startsWith('導航：') && e.kind === 'click'
        && /簽|函|來文|編輯/.test(e.element?.labelHint || ''))],
      ['創簽稿視窗', snaps.some(e => hasField(e, 'rDesc_Inp') || /files_dlg_newprj\.htm$/i.test(e.frame?.url?.pathname))],
      ['列印預覽', snaps.some(isPreviewSnap)],
      ['列印格式', snaps.some(hasPreviewFmt)],
      ['歸檔清單', snaps.some(e => e.tag?.startsWith('歸檔：') && hasGrid(e))],
      ['決行選項', snaps.some(e => e.kendoSchemas?.dropDowns?.some(d => isDecisionSelect(d.id) && d.items?.length)
        || e.fields?.some(f => isDecisionSelect(f.id) && f.inputState?.options?.length))],
      ['管制表單', snaps.some(e => hasField(e, 'ApplyDescription') || hasField(e, 'ApplyMonitorItem'))],
      ['申請單報表', snaps.some(isReportSnap)],
      ['主辦清單', snaps.some(e => /^(?:批次作業|批次簽文)：/.test(e.tag || '') && hasGrid(e))],
      ['文號鍵名', snaps.some(e => e.kendoSchemas?.editorKeyInfoKeys?.includes('DocNumber'))],
    ];
  }

  const CAPTURE_STEPS = [
    {
      id: 'nav',
      index: 1,
      shortTitle: '切換導航',
      title: '步驟 1／7：切換「簽／函／來文」導航',
      tag: '導航：切換簽／函與創簽稿',
      hintKeys: ['導航點擊', '文號鍵名'],
      todo: '進一篇測試公文（/EIC）→ 點切換「簽／函／來文／編輯模式」→ 按「📸 掃描畫面」',
      caution: '不按公文資料上傳或陳核',
    },
    {
      id: 'newdoc',
      index: 2,
      shortTitle: '創簽稿',
      title: '步驟 2／7：創簽稿樣板視窗',
      tag: '導航：切換簽／函與創簽稿',
      hintKeys: ['創簽稿視窗'],
      todo: '點「創簽稿」→ 點一下常用「簽／函」樣板列 → 在樣板視窗按「📸 掃描畫面」',
      caution: '不要按確定建立，掃完關閉視窗即可',
    },
    {
      id: 'print_preview',
      index: 3,
      shortTitle: '列印預覽',
      title: '步驟 3／7：列印預覽（核對函／函稿／簽格式）',
      tag: '列印（函／函稿／簽）',
      hintKeys: ['列印預覽', '列印格式'],
      todo: '在同一篇公文按「預覽」→ 預覽視窗開啟後確認看得到「函／函稿／簽」格式選單 → 按「📸 掃描畫面」',
      caution: '不要按送印，掃完直接關閉預覽視窗',
    },
    {
      id: 'archive',
      index: 4,
      shortTitle: '歸檔',
      title: '步驟 4／7：歸檔清單與歸檔視窗',
      tag: '歸檔：單一與批次歸檔',
      hintKeys: ['歸檔清單', '決行選項'],
      todo: '回待歸檔清單按「📸 掃描畫面」→ 勾 1 筆點開歸檔視窗再按「📸 掃描畫面」',
      caution: '不要按歸檔送出；順便留意是否會跳憑證 PIN',
    },
    {
      id: 'project',
      index: 5,
      shortTitle: '專案管制',
      title: '步驟 5／7：專案管制申請視窗',
      tag: '專案管制申請',
      hintKeys: ['管制表單'],
      todo: '在待辦清單按「📸 掃描畫面」→ 勾 1 筆開「專案管制申請」再按「📸 掃描畫面」',
      caution: '不要按申請送出；記一下平常送出後會回清單還是跳報表頁',
    },
    {
      id: 'report_viewer',
      index: 6,
      shortTitle: '申請單報表',
      title: '步驟 6／7：專案管制申請單報表預覽',
      tag: '專案管制申請',
      hintKeys: ['申請單報表'],
      todo: '開一件既有申請單的「報表預覽」頁 → 按「📸 掃描畫面」（若目前無舊申請單可按 ▶ 先跳過）',
      caution: '不要新送申請或真的送印，掃完關閉報表頁即可',
    },
    {
      id: 'batch_sign',
      index: 7,
      shortTitle: '主辦開文',
      title: '步驟 7／7：主辦清單與開文進編輯頁',
      tag: '批次作業：清單勾選與開文',
      hintKeys: ['主辦清單'],
      todo: '在主辦公文清單按「📸 掃描畫面」→ 點 1 筆進 /EIC 等載入完成再按「📸 掃描畫面」',
      caution: '全部完成後按「⏹ 停止」→ 工具列下載「僅本次」JSON 並停用側錄器',
    },
  ];

  function hintsToMap(events) {
    const out = {};
    for (const [label, seen] of captureHints(Array.isArray(events) ? events : [])) {
      out[label] = Boolean(seen);
    }
    return out;
  }

  function getGuideStatus(eventsOrHintMap) {
    const map = Array.isArray(eventsOrHintMap)
      ? hintsToMap(eventsOrHintMap)
      : (eventsOrHintMap && typeof eventsOrHintMap === 'object' ? eventsOrHintMap : {});
    const steps = CAPTURE_STEPS.map((step) => {
      const missingHints = step.hintKeys.filter((k) => !map[k]);
      return Object.assign({}, step, {
        done: missingHints.length === 0,
        missingHints,
      });
    });
    const doneCount = steps.filter((s) => s.done).length;
    const nextIndex = steps.findIndex((s) => !s.done);
    return {
      steps,
      doneCount,
      totalCount: steps.length,
      nextIndex,
      allDone: doneCount === steps.length,
    };
  }

  function formatEventSummary(e) {
    if (!e || typeof e !== 'object') return '';
    const prefix = e.seq ? `#${e.seq} ` : '';
    const kindMap = {
      click: '點擊',
      change: '變更',
      field_blur: '輸入完畢',
      form_submit: '送出表單',
      page_enter: '進入頁面',
      snapshot: '畫面快照',
      snapshot_skipped_pin_guard: '已略過（PIN／密碼）',
      window_print_called: '呼叫列印',
    };
    if (e.kind === 'snapshot') {
      const c = e.counts || {};
      const parts = [
        `${Number(c.fields || 0)} 欄`,
        `${Number(c.buttons || 0)} 鈕`,
      ];
      if (Number(c.tables || 0) > 0) parts.push(`${c.tables} 表`);
      if (Number(c.iframes || 0) > 0) parts.push(`${c.iframes} 框架`);
      const extra = [];
      if (e.kendoSchemas?.grids?.length) extra.push(`Grid×${e.kendoSchemas.grids.length}`);
      if (e.kendoSchemas?.editorKeyInfoKeys?.includes('DocNumber')) extra.push('含文號鍵');
      return `${prefix}快照（${parts.join('／')}${extra.length ? '｜' + extra.join('、') : ''}）`;
    }
    if (e.element) {
      const tag = String(e.element.tag || '').toLowerCase();
      const id = e.element.id ? `#${sanitizeIdentifier(e.element.id, 30)}` : '';
      const hint = e.element.labelHint ? `「${sanitizeLabel(e.element.labelHint, 16)}」` : '';
      const act = kindMap[e.kind] || e.kind || '事件';
      return `${prefix}${act} ${tag}${id}${hint}`.trim();
    }
    const act = kindMap[e.kind] || e.kind || '事件';
    return `${prefix}${act}`;
  }

  const HINT_FIX_TIPS = {
    導航點擊: '先確認上方標籤為「導航：切換簽／函與創簽稿」，再點切換簽／函／來文的按鈕；若已點仍缺，按「🩺 回報缺漏」即可對齊警局按鈕。',
    文號鍵名: '進 /EIC 公文編輯頁等載入完成後按「📸 掃描畫面」；若仍缺可能是鍵名不同，按「🩺 回報缺漏」確認。',
    創簽稿視窗: '請在「創簽稿」開新文件彈窗開啟時，再按一次「📸 掃描畫面」。',
    列印預覽: '在公文編輯頁按「預覽」開啟 preview.htm 視窗後，再按「📸 掃描畫面」。',
    列印格式: '預覽視窗開啟後確認上方文稿／格式選單已載入，再按「📸 掃描畫面」；若已掃仍缺，按「🩺 回報缺漏」核對警局格式名稱。',
    歸檔清單: '切到「歸檔：單一與批次歸檔」並在待歸檔清單頁按「📸 掃描畫面」。',
    決行選項: '請在歸檔彈窗開啟中按「📸 掃描畫面」；若已掃仍缺，代表警局下拉 ID 非 DecisionType，按「🩺 回報缺漏」即可秒加白名單。',
    管制表單: '請在「專案管制申請」表單開啟中按「📸 掃描畫面」。',
    申請單報表: '開一件專案管制申請單的報表預覽頁（含列印／儲存至檔案工具列）按「📸 掃描畫面」；若目前無舊件可先跳過。',
    主辦清單: '切到「批次作業：清單勾選與開文」並在主辦公文清單按「📸 掃描畫面」。',
  };

  function collectObservedStructure(list) {
    const paths = new Set();
    const selectIds = new Set();
    const gridFields = new Set();
    const tempKeys = new Set();
    const editorKeys = new Set();
    const recentClicks = [];

    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      if (e.frame?.url?.pathname) paths.add(String(e.frame.url.pathname).slice(0, 80));
      if (Array.isArray(e.fields)) {
        for (const f of e.fields) {
          if (f && (f.tag === 'select' || f.inputState?.kind === 'select') && f.id) {
            selectIds.add(sanitizeIdentifier(f.id, 48));
          }
        }
      }
      if (Array.isArray(e.kendoSchemas?.dropDowns)) {
        for (const d of e.kendoSchemas.dropDowns) {
          if (d && d.id) selectIds.add(sanitizeIdentifier(d.id, 48));
        }
      }
      if (Array.isArray(e.kendoSchemas?.grids)) {
        for (const g of e.kendoSchemas.grids) {
          for (const c of (g.columns || [])) {
            if (c && c.field) gridFields.add(sanitizeIdentifier(c.field, 40));
          }
        }
      }
      for (const k of (e.kendoSchemas?.tempStorageKeys || [])) tempKeys.add(sanitizeIdentifier(k, 40));
      for (const k of (e.kendoSchemas?.editorKeyInfoKeys || [])) editorKeys.add(sanitizeIdentifier(k, 40));
      if (e.kind === 'click' && e.element) {
        recentClicks.push(formatEventSummary(e));
      }
    }

    return {
      paths: [...paths].slice(0, 10),
      selectIds: [...selectIds].slice(0, 15),
      gridFields: [...gridFields].slice(0, 15),
      tempKeys: [...tempKeys].slice(0, 10),
      editorKeys: [...editorKeys].slice(0, 10),
      recentClicks: recentClicks.slice(-5),
    };
  }

  function summarizeSession(events) {
    const list = Array.isArray(events) ? events : [];
    const hints = hintsToMap(list);
    let clicks = 0;
    let snapshots = 0;
    let skippedPin = 0;
    const frameKeys = new Set();
    const tech = new Set();

    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      if (e.kind === 'click') clicks += 1;
      else if (e.kind === 'snapshot') snapshots += 1;
      else if (e.kind === 'snapshot_skipped_pin_guard') skippedPin += 1;

      if (typeof e.frameId === 'number') frameKeys.add(`f:${e.frameId}`);
      else if (e.frame?.url?.pathname) frameKeys.add(`p:${e.frame.url.pathname}`);

      const fw = e.frameworks || {};
      if (fw.kendo) tech.add('Kendo UI');
      if (fw.jquery) tech.add('jQuery');
      if (fw.aspnetWebForms) tech.add('WebForms');
      if (fw.telerikOrAjaxControlToolkit) tech.add('Telerik');
      if (fw.ckeditor4 || fw.ckeditor5) tech.add('CKEditor');

      if (e.kendoSchemas?.grids?.some((g) => g.columns?.length || g.dataItemKeys?.length)) tech.add('清單 Grid');
      if (e.kendoSchemas?.editorKeyInfoKeys?.includes('DocNumber')) tech.add('#tempStorage 文號鍵');
      if (e.kendoSchemas?.dropDowns?.some((d) => isDecisionSelect(d.id) && d.items?.length)
          || e.fields?.some((f) => isDecisionSelect(f.id) && f.inputState?.options?.length)) {
        tech.add('決行下拉代碼');
      }
      if (e.fields?.some((f) => f.id === 'ApplyMonitorItem' || f.id === 'ApplyDescription')) {
        tech.add('專案管制表單');
      }
      if (e.fields?.some((f) => f.id === 'rDesc_Inp') || /files_dlg_newprj\.htm$/i.test(e.frame?.url?.pathname || '')) {
        tech.add('創簽稿視窗');
      }
      if (/\/file_system\/docnet\/(dialog\/preview|frame\/PreviewDoc)\.htm$/i.test(e.frame?.url?.pathname || '')) {
        tech.add('列印預覽');
      }
      if (/\/ReportViewer\//i.test(e.frame?.url?.pathname || '')
          || e.buttons?.some((b) => b.id === 'Ribbon_T0G0I0' || b.id === 'Ribbon_T0G1I0')) {
        tech.add('申請單報表');
      }
    }

    const recent = list
      .filter((e) => e && !String(e.kind || '').endsWith('_widget_hint'))
      .slice(-3)
      .map(formatEventSummary)
      .filter(Boolean);

    const obs = collectObservedStructure(list);

    return {
      count: list.length,
      clicks,
      snapshots,
      skippedPin,
      frameCount: frameKeys.size,
      detectedTech: [...tech].slice(0, 8),
      observedSelectIds: obs.selectIds.slice(0, 6),
      recent,
      hints,
    };
  }

  function diagnoseMissingHints(events, stepIndex = 0) {
    const list = Array.isArray(events) ? events : [];
    const guide = getGuideStatus(list);
    const sum = summarizeSession(list);
    const obs = collectObservedStructure(list);
    const idx = Math.min(Math.max(0, Number(stepIndex) || 0), guide.steps.length - 1);
    const curStep = guide.steps[idx];
    const allMissing = [];
    for (const s of guide.steps) {
      for (const h of s.missingHints) {
        if (!allMissing.includes(h)) allMissing.push(h);
      }
    }
    const primaryMissing = (curStep && curStep.missingHints[0]) || allMissing[0] || '';
    const fixTip = primaryMissing ? (HINT_FIX_TIPS[primaryMissing] || '') : '';

    const lines = [
      `[公文側錄器缺漏診斷・純結構去識別化]`,
      `目前步驟：${curStep ? curStep.title : '未指定'}（整體進度 ${guide.doneCount}/${guide.totalCount}）`,
      `本次統計：共 ${sum.count} 筆（點擊 ${sum.clicks}｜快照 ${sum.snapshots}｜框架 ${sum.frameCount}${sum.skippedPin ? `｜PIN略過 ${sum.skippedPin}` : ''}）`,
      `目前缺少線索：${allMissing.length ? allMissing.join('、') : '無（已全數命中）'}`,
      `已偵測特徵：${sum.detectedTech.length ? sum.detectedTech.join('、') : '無'}`,
      `已掃到路徑：${obs.paths.length ? obs.paths.join(' | ') : '無'}`,
      `已掃到下拉 ID：${obs.selectIds.length ? obs.selectIds.join(', ') : '無'}`,
      `已掃到 Grid 欄位：${obs.gridFields.length ? obs.gridFields.join(', ') : '無'}`,
      `#tempStorage 鍵：${obs.tempKeys.length ? obs.tempKeys.join(', ') : '無'}${obs.editorKeys.length ? ` / EditorKeyInfo: ${obs.editorKeys.join(', ')}` : ''}`,
      `最近點擊：${obs.recentClicks.length ? obs.recentClicks.join(' ; ') : '無'}`,
    ];

    return {
      missingCount: allMissing.length,
      allMissing,
      stepMissing: curStep ? curStep.missingHints : [],
      fixTip,
      observedSelectIds: obs.selectIds,
      reportText: lines.join('\n'),
    };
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
    CAPTURE_STEPS,
    HINT_FIX_TIPS,
    hintsToMap,
    getGuideStatus,
    formatEventSummary,
    summarizeSession,
    diagnoseMissingHints,
    selectEvents,
    exportEvents,
    isSystemCodeSelect,
    isPreviewFormatSelect,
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
