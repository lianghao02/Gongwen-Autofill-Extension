/*
 * 多組公文範本、列印偏好與專案管制申請設定資料層（純本機 chrome.storage.local）
 * 支援瀏覽器（ISOLATED content script / options page）與 Node 單元測試。
 */
(function (root) {
  'use strict';

  const EDITION = root.GW_EDITION || (typeof require === 'function' ? (() => {
    try { return require('./edition.js'); } catch (e) { return {}; }
  })() : {});

  const STORAGE_KEY = EDITION.storageKey || 'gwDocnetConfig';
  const VALID_KINDS = ['簽', '函'];
  const PRINT_TARGETS = ['簽', '函稿', '函'];
  const DECISION_LEVELS = ['第一層決行', '第二層決行'];
  const SECOND_LEVEL_DELEGATION = '本案依分層負責規定授權業務主管決行';

  function cleanStr(v, maxLen = 4000) {
    return String(v == null ? '' : v).trim().slice(0, maxLen);
  }

  function splitRecipients(raw) {
    if (Array.isArray(raw)) {
      return raw.map((x) => cleanStr(x, 120)).filter(Boolean);
    }
    return String(raw || '')
      .split(/[、，,;\r\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function splitFileNo(fileYear, fileClass, caseNo, legacyFileNo) {
    let year = cleanStr(fileYear, 10);
    let cls = cleanStr(fileClass, 40);
    let cno = cleanStr(caseNo, 20);
    const legacy = cleanStr(legacyFileNo, 80);
    // 向後相容舊版只填 fileNo（例如 "210299" 或 "115/210299"）
    if (!cls && legacy) {
      const parts = legacy.split(/[\/\-_\s]+/).map((s) => s.trim()).filter(Boolean);
      if (parts.length === 1) {
        cls = parts[0];
      } else if (parts.length >= 2) {
        if (/^\d{2,3}$/.test(parts[0]) && !year) {
          year = parts[0];
          cls = parts[1];
          if (!cno && parts[2]) cno = parts[2];
        } else {
          cls = parts[0];
          if (!cno) cno = parts[1];
        }
      }
    }
    return { year, cls, caseNo: cno };
  }

  function normalizeDocNo(docNo) {
    const d = (docNo && typeof docNo === 'object') ? docNo : {};
    return {
      agency: cleanStr(d.agency, 120),
      word: cleanStr(d.word, 40),
      // 年度與文號只屬本案，舊範本及匯入資料也不沿用。
      year: '',
      number: '',
      subNo: cleanStr(d.subNo, 20),
    };
  }

  function normalizeTemplate(t, idx = 0) {
    const src = (t && typeof t === 'object') ? t : {};
    // 舊備份的「函稿」沿用同一份函資料，只有列印格式分開。
    const docKind = src.docKind === '函稿' || src.docKind === '函' ? '函' : '簽';
    const parsed = splitFileNo(src.fileYear, src.fileClass, src.caseNo, src.fileNo);
    const base = {
      id: cleanStr(src.id, 60) || `tpl-${idx + 1}`,
      label: cleanStr(src.label, 80) || `未命名範本 ${idx + 1}`,
      docKind,
      newDocKeyword: cleanStr(src.newDocKeyword, 60),
      isDefault: src.isDefault === true,
      fileYear: parsed.year,
      fileClass: parsed.cls,
      caseNo: parsed.caseNo,
      keepYears: cleanStr(src.keepYears, 10),
      level: src.level == null ? '第一層決行' : cleanStr(src.level, 40),
      body: String(src.body == null ? '' : src.body).replace(/\r\n/g, '\n').slice(0, 8000),
    };
    if (docKind === '簽') {
      return {
        ...base,
        proposeMode: cleanStr(src.proposeMode, 40),
      };
    }
    return {
      ...base,
      delegation: cleanStr(src.delegation, 60),
      docNo: normalizeDocNo(src.docNo),
      recipientsTo: splitRecipients(src.recipientsTo).join('、'),
      recipientsCc: splitRecipients(src.recipientsCc).join('、'),
      attachmentDesc: cleanStr(src.attachmentDesc, 500),
    };
  }

  const VALID_DUPLEX_MODES = ['auto', 'duplex', 'simplex'];

  function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }

  function mergePrintPrefs(current, patch) {
    const merged = { ...current, ...patch };
    // 部分匯入舊格式時，既有新版欄位不可蓋過本次明確指定的偏好。
    if (typeof patch.stopBeforeConfirm === 'boolean' && typeof patch.autoPrint !== 'boolean') delete merged.autoPrint;
    if (typeof patch.duplex === 'boolean' && !VALID_DUPLEX_MODES.includes(patch.duplexMode)) delete merged.duplexMode;
    return normalizePrintPrefs(merged);
  }

  function normalizePrintPrefs(p) {
    const src = isPlainObject(p) ? p : {};
    const defPrint = (EDITION.defaults && EDITION.defaults.printPrefs) || {};
    const targets = Array.isArray(src.defaultTargets)
      ? src.defaultTargets.filter((x) => PRINT_TARGETS.includes(x))
      : ['簽', '函稿', '函'];
    let duplexMode;
    if (VALID_DUPLEX_MODES.includes(src.duplexMode)) {
      duplexMode = src.duplexMode;
    } else if (src.duplex === false) {
      duplexMode = 'simplex';
    } else {
      duplexMode = defPrint.duplexMode || 'auto';
    }
    let autoPrint;
    if (typeof src.autoPrint === 'boolean') {
      autoPrint = src.autoPrint;
    } else if (typeof src.stopBeforeConfirm === 'boolean') {
      autoPrint = !src.stopBeforeConfirm;
    } else {
      autoPrint = defPrint.autoPrint !== false;
    }
    const autoClosePreview = typeof src.autoClosePreview === 'boolean'
      ? src.autoClosePreview
      : (defPrint.autoClosePreview !== false);
    return {
      printerKeyword: cleanStr(src.printerKeyword, 120),
      duplexMode,
      duplex: duplexMode === 'simplex' ? false : (src.duplex !== false),
      autoPrint,
      autoClosePreview,
      defaultTargets: targets.length ? targets : ['簽', '函稿', '函'],
      stopBeforeConfirm: !autoPrint,
    };
  }

  const VALID_REASON_CODES = ['Reasons1', 'Reasons2', 'Reasons3', 'Reasons4', 'Reasons5', 'Reasons6', 'ReasonsZ'];

  function normalizeExtensionPrefs(e) {
    const src = isPlainObject(e) ? e : {};
    const defExt = (EDITION.defaults && EDITION.defaults.extensionPrefs) || {};
    const days = Number(src.defaultDays);
    const validDays = Number.isFinite(days) && days >= 0 && days <= 180 ? Math.round(days) : (defExt.defaultDays || 0);
    const rawReasons = Array.isArray(src.reasons)
      ? src.reasons
      : String(src.reasons || '').split(/\r?\n/);
    const reasons = rawReasons.map((r) => cleanStr(r, 300)).filter(Boolean).slice(0, 20);
    const fallback = defExt.reasons || [];
    const reasonCode = VALID_REASON_CODES.includes(src.reasonCode) ? src.reasonCode : (defExt.reasonCode || 'ReasonsZ');
    return {
      monitorItemKeyword: cleanStr(src.monitorItemKeyword != null ? src.monitorItemKeyword : defExt.monitorItemKeyword, 100),
      applyType: src.applyType === 'Electronic' ? 'Electronic' : 'Paper',
      reasonCode,
      defaultDays: validDays,
      // 僅保留舊版備份匯入相容性。面板一律以 reason 同步填入兩欄。
      workItemTemplate: cleanStr(src.workItemTemplate != null ? src.workItemTemplate : (defExt.workItemTemplate || '{主旨}'), 300),
      reasons: reasons.length ? reasons : fallback.slice(),
      stopBeforeConfirm: true,
    };
  }

  const MAX_TEMPLATES = 200;

  function deduplicateTemplates(list) {
    const seen = new Set();
    const defaults = new Set();
    return list.slice(0, MAX_TEMPLATES).map((tpl) => {
      const group = tpl.docKind;
      if (tpl.isDefault && defaults.has(group)) tpl.isDefault = false;
      if (tpl.isDefault) defaults.add(group);
      let id = tpl.id || 'tpl';
      if (seen.has(id)) {
        let n = 2;
        while (seen.has(`${id}-${n}`)) n += 1;
        id = `${id}-${n}`;
      }
      seen.add(id);
      return id === tpl.id ? tpl : { ...tpl, id };
    });
  }

  function panelStyle(prefs) {
    const size = { small: 12, standard: 13, large: 16 }[prefs.fontSize];
    const width = { compact: 344, standard: 376, wide: 480 }[prefs.width];
    return { fontSize: size + 'px', width: width + 'px' };
  }

  function printRule(mode) {
    if (mode === 'simplex') return '固定單面';
    if (mode === 'duplex') return '固定雙面';
    return '1 頁單面，2 頁以上雙面';
  }

  const VALID_BATCH_MODES = ['semi-auto', 'step'];
  const VALID_BATCH_ERRORS = ['pause', 'stop'];
  const VALID_BATCH_PRINT_TARGETS = ['簽', '函稿', '函', '申請單'];
  const VALID_ARCHIVE_DECISION_TYPES = ['', '6', '3'];
  const DEFAULT_ARCHIVE_SAFE_KEYWORDS = ['如擬', '可', '同意', '存查', '文陳閱後存查', '閱後存查', '發', '照辦'];

  function normalizeBatchPrefs(b) {
    const src = isPlainObject(b) ? b : {};
    const defBatch = (EDITION.defaults && EDITION.defaults.batchPrefs) || {};
    const executionMode = VALID_BATCH_MODES.includes(src.executionMode)
      ? src.executionMode
      : (VALID_BATCH_MODES.includes(defBatch.executionMode) ? defBatch.executionMode : 'semi-auto');
    const onError = VALID_BATCH_ERRORS.includes(src.onError)
      ? src.onError
      : (VALID_BATCH_ERRORS.includes(defBatch.onError) ? defBatch.onError : 'pause');
    const defaultPrintTarget = VALID_BATCH_PRINT_TARGETS.includes(src.defaultPrintTarget)
      ? src.defaultPrintTarget
      : (VALID_BATCH_PRINT_TARGETS.includes(defBatch.defaultPrintTarget) ? defBatch.defaultPrintTarget : '函稿');
    const archiveDecisionType = VALID_ARCHIVE_DECISION_TYPES.includes(src.archiveDecisionType)
      ? src.archiveDecisionType
      : (VALID_ARCHIVE_DECISION_TYPES.includes(defBatch.archiveDecisionType) ? defBatch.archiveDecisionType : '');
    const archiveStoreNote = ['如擬', '可'].includes(cleanStr(src.archiveStoreNote, 20))
      ? cleanStr(src.archiveStoreNote, 20)
      : (cleanStr(defBatch.archiveStoreNote, 20) || '如擬');
    const archiveSingleSendNote = '發';
    const archiveDecisionUnit = cleanStr(src.archiveDecisionUnit != null ? src.archiveDecisionUnit : defBatch.archiveDecisionUnit, 60);
    const archiveDecisionUser = cleanStr(src.archiveDecisionUser != null ? src.archiveDecisionUser : defBatch.archiveDecisionUser, 60);
    const rawQty = src.archiveQuantity !== undefined ? src.archiveQuantity : defBatch.archiveQuantity;
    const rawQtyStr = cleanStr(rawQty, 10);
    const qtyNum = Number(rawQtyStr);
    const archiveQuantity = rawQtyStr === ''
      ? ''
      : (Number.isInteger(qtyNum) && qtyNum >= 1 && qtyNum <= 9999 ? String(qtyNum) : '1');
    const rawSafeKw = Array.isArray(src.archiveSafeKeywords)
      ? src.archiveSafeKeywords
      : (typeof src.archiveSafeKeywords === 'string' ? src.archiveSafeKeywords.split(/[\r\n、，,]+/) : null);
    const cleanedSafeKw = rawSafeKw
      ? [...new Set(rawSafeKw.map((w) => cleanStr(w, 30)).filter(Boolean))].slice(0, 30)
      : null;
    const defSafeKw = Array.isArray(defBatch.archiveSafeKeywords) && defBatch.archiveSafeKeywords.length
      ? defBatch.archiveSafeKeywords.slice()
      : DEFAULT_ARCHIVE_SAFE_KEYWORDS.slice();
    return {
      executionMode,
      autoFillDoc: typeof src.autoFillDoc === 'boolean' ? src.autoFillDoc : (defBatch.autoFillDoc !== false),
      confirmBeforeBatchPrint: typeof src.confirmBeforeBatchPrint === 'boolean'
        ? src.confirmBeforeBatchPrint
        : (defBatch.confirmBeforeBatchPrint !== false),
      onError,
      defaultPrintTarget,
      archiveDecisionType,
      archiveStoreNote,
      archiveSingleSendNote,
      archiveDecisionUnit,
      archiveDecisionUser,
      archiveQuantity,
      archiveSafeKeywords: cleanedSafeKw && cleanedSafeKw.length ? cleanedSafeKw : defSafeKw,
      showGridHelperColumn: typeof src.showGridHelperColumn === 'boolean'
        ? src.showGridHelperColumn
        : (defBatch.showGridHelperColumn !== false),
      // 強制鎖定之安全護欄，任何匯入或修改皆不可覆寫
      defaultSelectAll: false,
      verifyDocNumber: true,
      autoUploadSubmit: false,
      autoSubmitProjectControl: false,
      autoSubmitArchive: false,
      stopOnPin: true,
    };
  }

  function normalizeConfig(raw) {
    const def = isPlainObject(EDITION.defaults) ? EDITION.defaults : {};
    const src = isPlainObject(raw) ? raw : {};
    const hasExplicitTemplates = Array.isArray(src.templates);
    const isPreMemoMigration = Number(src.version || 0) < 3;
    const rawTpls = hasExplicitTemplates
      ? src.templates
      : (Array.isArray(def.templates) ? def.templates : []);
    const templates = deduplicateTemplates(
      rawTpls
        .slice(0, MAX_TEMPLATES)
        .map((t, i) => {
          const norm = normalizeTemplate(t, i);
          // 舊版預設「簡易存查（擬存參）」一次性升級為「便簽」，不覆寫使用者既有自訂關鍵字
          if (isPreMemoMigration && norm.id === 'tpl-sign-archive' && norm.docKind === '簽' && !norm.newDocKeyword) {
            return { ...norm, newDocKeyword: '便簽' };
          }
          return norm;
        })
        .filter((t) => t.label)
    );
    const profileSrc = isPlainObject(src.profile) ? src.profile : {};
    return {
      version: 3,
      conservativeGuard: true,
      panelPrefs: {
        fontSize: ['small', 'large'].includes(src.panelPrefs?.fontSize) ? src.panelPrefs.fontSize : 'standard',
        width: ['compact', 'wide'].includes(src.panelPrefs?.width) ? src.panelPrefs.width : 'standard',
      },
      profile: {
        unit: cleanStr(profileSrc.unit, 80),
        title: cleanStr(profileSrc.title, 80),
      },
      templates: hasExplicitTemplates
        ? templates
        : (templates.length ? templates : deduplicateTemplates((def.templates || []).map((t, i) => normalizeTemplate(t, i)))),
      printPrefs: normalizePrintPrefs(src.printPrefs || def.printPrefs),
      extensionPrefs: normalizeExtensionPrefs(src.extensionPrefs || def.extensionPrefs),
      batchPrefs: normalizeBatchPrefs(src.batchPrefs || def.batchPrefs),
      updatedAt: cleanStr(src.updatedAt, 40) || '',
    };
  }

  function validateImportConfig(parsed) {
    if (!isPlainObject(parsed)) {
      return { ok: false, error: '設定檔根層必須為 JSON 物件' };
    }
    const hasTemplates = Array.isArray(parsed.templates);
    if (parsed.templates !== undefined && !hasTemplates) {
      return { ok: false, error: 'templates 必須為陣列' };
    }
    const sectionKeys = ['printPrefs', 'extensionPrefs', 'batchPrefs', 'profile', 'panelPrefs'];
    for (const key of sectionKeys) {
      if (parsed[key] !== undefined && !isPlainObject(parsed[key])) {
        return { ok: false, error: `${key} 欄位格式必須為 JSON 物件` };
      }
    }
    const hasKnownSection = sectionKeys.some((key) => isPlainObject(parsed[key]));
    if (!hasTemplates && !hasKnownSection) {
      return { ok: false, error: '檔案不含本擴充功能的範本或設定欄位，已拒絕匯入以免覆蓋現有設定' };
    }
    if (hasTemplates) {
      if (parsed.templates.length > MAX_TEMPLATES) {
        return { ok: false, error: `範本數量超過上限（最多 ${MAX_TEMPLATES} 組）` };
      }
      if (parsed.templates.some((t) => !isPlainObject(t))) {
        return { ok: false, error: 'templates 欄位格式異常，請確認檔案未受損' };
      }
    }
    return { ok: true, isPartial: !hasTemplates };
  }

  function formatRocDate(now = new Date()) {
    const rocYear = now.getFullYear() - 1911;
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return {
      rocYear: String(rocYear),
      adYear: String(now.getFullYear()),
      zhDate: `${rocYear}年${now.getMonth() + 1}月${now.getDate()}日`,
      slashDate: `${rocYear}/${m}/${d}`,
    };
  }

  function renderTemplateText(text, profile = {}, now = new Date()) {
    const dt = formatRocDate(now);
    const unit = cleanStr(profile && profile.unit, 80);
    const title = cleanStr(profile && profile.title, 80);
    return String(text || '')
      .replace(/\{民國年\}/g, dt.rocYear)
      .replace(/\{西元年\}/g, dt.adYear)
      .replace(/\{今日\}/g, dt.zhDate)
      .replace(/\{今日斜線\}/g, dt.slashDate)
      .replace(/\{單位\}/g, unit)
      .replace(/\{職稱\}/g, title);
  }

  let currentConfig = normalizeConfig(null);

  function getConfig() {
    return currentConfig;
  }

  async function loadConfig() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      try {
        const res = await chrome.storage.local.get(STORAGE_KEY);
        currentConfig = normalizeConfig(res && res[STORAGE_KEY]);
      } catch (e) {
        currentConfig = normalizeConfig(null);
      }
    }
    return currentConfig;
  }

  async function saveConfig(next) {
    if (next?.templates?.length > MAX_TEMPLATES) throw new Error('範本上限為 200 組，請先刪除不需要的範本。');
    const normalized = normalizeConfig({
      ...next,
      updatedAt: new Date().toISOString(),
    });
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ [STORAGE_KEY]: normalized });
    }
    currentConfig = normalized;
    return normalized;
  }

  async function patchConfig(updater) {
    const latest = await loadConfig();
    const next = typeof updater === 'function' ? updater(latest) : { ...latest, ...(updater || {}) };
    return saveConfig(next);
  }

  const ready = loadConfig();

  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[STORAGE_KEY]) {
          currentConfig = normalizeConfig(changes[STORAGE_KEY].newValue);
          if (typeof root.dispatchEvent === 'function') {
            try { root.dispatchEvent(new Event('gw-config-changed')); } catch (e) { /* ignore */ }
          }
        }
      });
    }
  } catch (e) { /* ignore */ }

  const api = {
    MAX_TEMPLATES,
    STORAGE_KEY,
    VALID_KINDS,
    DECISION_LEVELS,
    SECOND_LEVEL_DELEGATION,
    splitRecipients,
    splitFileNo,
    normalizeDocNo,
    normalizeTemplate,
    mergePrintPrefs,
    normalizePrintPrefs,
    normalizeExtensionPrefs,
    normalizeBatchPrefs,
    panelStyle,
    printRule,
    normalizeConfig,
    validateImportConfig,
    formatRocDate,
    renderTemplateText,
    getConfig,
    loadConfig,
    saveConfig,
    patchConfig,
    ready,
  };

  root.GW_STORE = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
