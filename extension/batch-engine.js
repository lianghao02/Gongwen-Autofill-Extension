/*
 * 共用批次作業排隊引擎與狀態持久化模組（純本機 chrome.storage.local，零外部連線、不需 tabs 權限）
 *
 * 設計原則：
 *  1. 編輯文稿僅分「簽」與「函」（函與函稿共用同一份資料），僅列印時區分「函（有受文者）」與「函稿（供核批）」。
 *  2. 鎖定安全護欄（LOCKED_GUARDRAILS）不可被設定或匯入覆寫：
 *     - 預設全部不勾選（公文一律由承辦人人工勾選）
 *     - 每筆強制核對文號（DocNumber 不符立即暫停／停止）
 *     - 絕不自動上傳陳核、不自動送出專案管制申請、不自動送出歸檔
 *     - 偵測到自然人憑證 PIN／HiPKI／密碼視窗立即強制停止整批
 *  3. 佇列狀態以純 JSON 結構持久化於 chrome.storage.local，可承受整頁跳轉（如專案管制申請報表頁）
 *     與跨分頁同步（SPEED30 清單頁 ↔ DocNet 編輯頁），並由獨立 Adapter 介面銜接實機 DOM。
 */
(function (root) {
  'use strict';

  const QUEUE_STORAGE_KEY = 'gwBatchQueueState';
  const MAX_BATCH_ITEMS = 100;

  const BATCH_TYPES = Object.freeze({
    sign: Object.freeze({
      id: 'sign',
      label: '批次簽',
      shortLabel: '批次簽',
      needsSignTemplate: true,
      needsLetterTemplate: false,
      needsPrintTarget: false,
      needsLiveCapture: true,
      targetVersion: 'v2.4.0',
      description: '多筆公文依序套用「簽」範本填入，不自動上傳陳核。',
    }),
    letter: Object.freeze({
      id: 'letter',
      label: '批次函',
      shortLabel: '批次函',
      needsSignTemplate: false,
      needsLetterTemplate: true,
      needsPrintTarget: false,
      needsLiveCapture: true,
      targetVersion: 'v2.4.0',
      description: '多筆公文依序套用「函」範本填入（函與函稿共用此份編輯資料），不自動上傳。',
    }),
    sign_letter: Object.freeze({
      id: 'sign_letter',
      label: '批次簽＋函',
      shortLabel: '簽＋函',
      needsSignTemplate: true,
      needsLetterTemplate: true,
      needsPrintTarget: false,
      needsLiveCapture: true,
      targetVersion: 'v2.4.0',
      description: '同一案件依序建立並填入「簽」與「函」，每筆等待人工核對。',
    }),
    project_control: Object.freeze({
      id: 'project_control',
      label: '批次專案管制申請',
      shortLabel: '專案管制申請',
      needsSignTemplate: false,
      needsLetterTemplate: false,
      needsPrintTarget: false,
      needsLiveCapture: true,
      targetVersion: 'v2.3.0',
      description: '逐筆開啟人工勾選案件的專案管制申請表並填入，紅框停在「申請」前。',
    }),
    archive: Object.freeze({
      id: 'archive',
      label: '批次歸檔',
      shortLabel: '歸檔',
      needsSignTemplate: false,
      needsLetterTemplate: false,
      needsPrintTarget: false,
      needsLiveCapture: true,
      targetVersion: 'v2.3.0',
      description: '逐筆開啟待歸檔視窗核對批示與決行類別，不自動送出。',
    }),
    print: Object.freeze({
      id: 'print',
      label: '批次列印',
      shortLabel: '批次列印',
      needsSignTemplate: false,
      needsLetterTemplate: false,
      needsPrintTarget: true,
      needsLiveCapture: true,
      targetVersion: 'v2.5.0',
      description: '多筆公文依序列印「簽」、「函稿（供核批）」、「函（有受文者）」或「申請單（PDF／列印）」。',
    }),
  });

  const BATCH_TYPE_ORDER = Object.freeze([
    'sign',
    'letter',
    'sign_letter',
    'project_control',
    'archive',
    'print',
  ]);

  const PRINT_TARGET_OPTIONS = Object.freeze([
    Object.freeze({ value: '簽', label: '簽' }),
    Object.freeze({ value: '函稿', label: '函稿（供核批）' }),
    Object.freeze({ value: '函', label: '函（有受文者）' }),
    Object.freeze({ value: '申請單', label: '專案管制申請單（列印／PDF）' }),
  ]);

  const ARCHIVE_DECISION_OPTIONS = Object.freeze([
    Object.freeze({ value: '6', label: '單位檔案室(存查)', defaultNote: '如擬', noteChoices: Object.freeze(['如擬', '可']) }),
    Object.freeze({ value: '3', label: '單發', defaultNote: '發', noteChoices: Object.freeze(['發']) }),
  ]);

  const DEFAULT_ARCHIVE_SAFE_WHITELIST = Object.freeze([
    '如擬', '可', '同意', '存查', '文陳閱後存查', '閱後存查', '發', '照辦',
  ]);

  const ARCHIVE_DANGER_OPINION_RE = /(不同意|不可|不准|不予|退回|退件|再議|暫緩|保留|補件|補正|補充|重擬|修正|修改|另有意見|有意見|但|惟|請先|應先|須先|再行|敘明|查明)/;
  const ARCHIVE_PUNCT_RE = /[\s，。、；：！？,.;:!?()（）「」『』【】\[\]—－\-~～‧·]/g;

  function normalizeOpinionSentence(raw) {
    return String(raw == null ? '' : raw).replace(ARCHIVE_PUNCT_RE, '').trim();
  }

  function evaluateArchiveOpinion(rawOpinion, safeWhitelist = DEFAULT_ARCHIVE_SAFE_WHITELIST) {
    const cleaned = normalizeOpinionSentence(rawOpinion);
    if (!cleaned) {
      return { status: 'unknown', safe: false, normalized: '', warning: '主清單無批示文字，請人工核對後勾選' };
    }
    if (ARCHIVE_DANGER_OPINION_RE.test(cleaned)) {
      return { status: 'warning', safe: false, normalized: cleaned, warning: '批示含否定或帶條件字眼，已標黃警示且絕不自動勾選' };
    }
    const list = Array.isArray(safeWhitelist) && safeWhitelist.length ? safeWhitelist : DEFAULT_ARCHIVE_SAFE_WHITELIST;
    const normSet = new Set(list.map((w) => normalizeOpinionSentence(w)).filter(Boolean));
    if (normSet.has(cleaned)) {
      return { status: 'safe', safe: true, normalized: cleaned, warning: '' };
    }
    return { status: 'review', safe: false, normalized: cleaned, warning: '批示非標準同意白名單，請人工核對' };
  }

  function resolveArchiveNote(decisionType, customNote = '', batchPrefs = {}) {
    const note = cleanText(customNote, 60);
    if (note) return note;
    if (decisionType === '3') return cleanText(batchPrefs.archiveSingleSendNote, 20) || '發';
    if (decisionType === '6') return cleanText(batchPrefs.archiveStoreNote, 20) || '如擬';
    return '';
  }

  const LOCKED_GUARDRAILS = Object.freeze({
    defaultSelectAll: false,
    verifyDocNumber: true,
    autoUploadSubmit: false,
    autoSubmitProjectControl: false,
    autoSubmitArchive: false,
    stopOnPin: true,
  });

  const SESSION_STATUS = Object.freeze({
    IDLE: 'idle',
    RUNNING: 'running',
    WAITING_USER: 'waiting_user',
    PAUSED: 'paused',
    STOPPED: 'stopped',
    COMPLETED: 'completed',
  });

  const ITEM_STATE = Object.freeze({
    PENDING: 'pending',
    ACTIVE: 'active',
    WAITING_USER: 'waiting_user',
    COMPLETED: 'completed',
    SKIPPED: 'skipped',
    FAILED: 'failed',
  });

  const VALID_SESSION_STATUSES = new Set(Object.values(SESSION_STATUS));
  const VALID_ITEM_STATES = new Set(Object.values(ITEM_STATE));

  function cleanText(v, maxLen = 120) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }

  function cloneJson(v) {
    return v == null ? null : JSON.parse(JSON.stringify(v));
  }

  function normalizeListItem(raw, idx = 0) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const docNumber = cleanText(src.docNumber, 40);
    const opinionText = cleanText(src.opinionText, 120);
    return {
      id: cleanText(src.id, 64) || `item-${idx + 1}-${docNumber || 'row'}`,
      uid: cleanText(src.uid, 64),
      docNumber,
      subject: cleanText(src.subject, 120),
      dueDate: cleanText(src.dueDate, 30),
      docStatus: cleanText(src.docStatus, 30),
      decisionDate: cleanText(src.decisionDate, 30),
      closeoutDate: cleanText(src.closeoutDate, 30),
      opinionText,
      checkedInGrid: Boolean(src.checkedInGrid),
      // 依安全原則：清單匯入時永遠預設不勾選，僅能由人工明確勾選
      selected: false,
    };
  }

  function normalizeQueueItem(raw, idx = 0) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const docNumber = cleanText(src.docNumber, 40);
    const state = VALID_ITEM_STATES.has(src.state) ? src.state : ITEM_STATE.PENDING;
    return {
      id: cleanText(src.id, 64) || `q-${idx + 1}-${docNumber || 'row'}`,
      uid: cleanText(src.uid, 64),
      docNumber,
      subject: cleanText(src.subject, 120),
      dueDate: cleanText(src.dueDate, 30),
      docStatus: cleanText(src.docStatus, 30),
      decisionDate: cleanText(src.decisionDate, 30),
      closeoutDate: cleanText(src.closeoutDate, 30),
      opinionText: cleanText(src.opinionText, 120),
      state,
      message: cleanText(src.message, 240),
      startedAt: cleanText(src.startedAt, 40),
      finishedAt: cleanText(src.finishedAt, 40),
    };
  }

  function normalizeBatchPrefsSafe(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const archiveDecisionType = ['', '6', '3'].includes(src.archiveDecisionType) ? src.archiveDecisionType : '';
    const archiveStoreNote = ['如擬', '可'].includes(cleanText(src.archiveStoreNote, 20)) ? cleanText(src.archiveStoreNote, 20) : '如擬';
    const archiveSingleSendNote = cleanText(src.archiveSingleSendNote, 20) || '發';
    const archiveDecisionUnit = cleanText(src.archiveDecisionUnit, 60);
    const archiveDecisionUser = cleanText(src.archiveDecisionUser, 60);
    const rawQty = src.archiveQuantity !== undefined ? cleanText(src.archiveQuantity, 10) : '1';
    const qtyNum = Number(rawQty);
    const archiveQuantity = rawQty === ''
      ? ''
      : (Number.isInteger(qtyNum) && qtyNum >= 1 && qtyNum <= 9999 ? String(qtyNum) : '1');
    const archiveSafeKeywords = Array.isArray(src.archiveSafeKeywords) && src.archiveSafeKeywords.length
      ? src.archiveSafeKeywords.map((w) => cleanText(w, 30)).filter(Boolean).slice(0, 30)
      : DEFAULT_ARCHIVE_SAFE_WHITELIST.slice();
    return {
      executionMode: src.executionMode === 'step' ? 'step' : 'semi-auto',
      autoFillDoc: src.autoFillDoc !== false,
      confirmBeforeBatchPrint: src.confirmBeforeBatchPrint !== false,
      onError: src.onError === 'stop' ? 'stop' : 'pause',
      defaultPrintTarget: PRINT_TARGET_OPTIONS.some((o) => o.value === src.defaultPrintTarget)
        ? src.defaultPrintTarget
        : '函稿',
      archiveDecisionType,
      archiveStoreNote,
      archiveSingleSendNote,
      archiveDecisionUnit,
      archiveDecisionUser,
      archiveQuantity,
      archiveSafeKeywords,
      showGridHelperColumn: src.showGridHelperColumn !== false,
      ...LOCKED_GUARDRAILS,
    };
  }

  function normalizeSession(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const type = BATCH_TYPES[raw.type] ? raw.type : 'sign';
    const status = VALID_SESSION_STATUSES.has(raw.status) ? raw.status : SESSION_STATUS.IDLE;
    const items = Array.isArray(raw.items)
      ? raw.items.slice(0, MAX_BATCH_ITEMS).map((it, i) => normalizeQueueItem(it, i)).filter((it) => it.docNumber)
      : [];
    const currentIndex = Number.isInteger(raw.currentIndex) && raw.currentIndex >= -1 && raw.currentIndex < items.length
      ? raw.currentIndex
      : -1;
    const opts = (raw.options && typeof raw.options === 'object') ? raw.options : {};
    const printTarget = PRINT_TARGET_OPTIONS.some((o) => o.value === opts.printTarget)
      ? opts.printTarget
      : '函稿';
    return {
      id: cleanText(raw.id, 64) || `batch-${Date.now()}`,
      type,
      mode: raw.mode === 'simulation' ? 'simulation' : 'live',
      status,
      currentIndex,
      options: {
        signTemplateId: cleanText(opts.signTemplateId, 80),
        signTemplateLabel: cleanText(opts.signTemplateLabel, 80),
        letterTemplateId: cleanText(opts.letterTemplateId, 80),
        letterTemplateLabel: cleanText(opts.letterTemplateLabel, 80),
        printTarget,
        extensionNote: cleanText(opts.extensionNote, 160),
        archiveDecisionType: ['', '6', '3'].includes(opts.archiveDecisionType) ? opts.archiveDecisionType : '',
        archiveOpinionText: cleanText(opts.archiveOpinionText, 60),
        archiveDecisionUnit: cleanText(opts.archiveDecisionUnit, 60),
        archiveDecisionUser: cleanText(opts.archiveDecisionUser, 60),
        archiveQuantity: (() => {
          const s = cleanText(opts.archiveQuantity, 10);
          if (!s) return '';
          const n = Number(s);
          return Number.isInteger(n) && n >= 1 && n <= 9999 ? String(n) : '';
        })(),
      },
      activeHandOff: (raw.activeHandOff && typeof raw.activeHandOff === 'object')
        ? {
            docNumber: cleanText(raw.activeHandOff.docNumber, 40),
            stage: cleanText(raw.activeHandOff.stage, 40),
            createdAt: cleanText(raw.activeHandOff.createdAt, 40),
          }
        : null,
      prefs: normalizeBatchPrefsSafe(raw.prefs),
      guardrails: { ...LOCKED_GUARDRAILS },
      items,
      lastMessage: cleanText(raw.lastMessage, 240),
      stopReason: cleanText(raw.stopReason, 240),
      createdAt: cleanText(raw.createdAt, 40) || new Date().toISOString(),
      updatedAt: cleanText(raw.updatedAt, 40) || new Date().toISOString(),
    };
  }

  function createSession({
    type,
    items,
    options = {},
    batchPrefs = {},
    mode = 'live',
  } = {}) {
    const spec = BATCH_TYPES[type];
    if (!spec) throw new Error('不支援的批次作業類型。');

    const rawList = Array.isArray(items) ? items : [];
    const picked = [];
    const seen = new Set();
    for (let i = 0; i < rawList.length; i++) {
      const it = rawList[i];
      if (!it || typeof it !== 'object') continue;
      // 若傳入清單項目具 selected 欄位，嚴格只納入人工勾選為 true 的案件
      if ('selected' in it && it.selected !== true) continue;
      const docNumber = cleanText(it.docNumber, 40);
      if (!docNumber) continue;
      if (seen.has(docNumber)) continue;
      seen.add(docNumber);
      picked.push(normalizeQueueItem({
        id: it.id,
        docNumber,
        subject: it.subject,
        dueDate: it.dueDate,
        docStatus: it.docStatus,
        state: ITEM_STATE.PENDING,
        message: '',
      }, picked.length));
      if (picked.length >= MAX_BATCH_ITEMS) break;
    }

    if (!picked.length) {
      throw new Error('請先手動勾選至少一筆含有效文號的公文。');
    }

    const cleanOpts = {
      signTemplateId: cleanText(options.signTemplateId, 80),
      signTemplateLabel: cleanText(options.signTemplateLabel, 80),
      letterTemplateId: cleanText(options.letterTemplateId, 80),
      letterTemplateLabel: cleanText(options.letterTemplateLabel, 80),
      printTarget: PRINT_TARGET_OPTIONS.some((o) => o.value === options.printTarget)
        ? options.printTarget
        : normalizeBatchPrefsSafe(batchPrefs).defaultPrintTarget,
      extensionNote: cleanText(options.extensionNote, 160),
      archiveDecisionType: ['', '6', '3'].includes(options.archiveDecisionType)
        ? options.archiveDecisionType
        : normalizeBatchPrefsSafe(batchPrefs).archiveDecisionType,
      archiveOpinionText: cleanText(options.archiveOpinionText, 60),
      archiveDecisionUnit: cleanText(
        options.archiveDecisionUnit !== undefined ? options.archiveDecisionUnit : normalizeBatchPrefsSafe(batchPrefs).archiveDecisionUnit,
        60
      ),
      archiveDecisionUser: cleanText(
        options.archiveDecisionUser !== undefined ? options.archiveDecisionUser : normalizeBatchPrefsSafe(batchPrefs).archiveDecisionUser,
        60
      ),
      archiveQuantity: cleanText(
        options.archiveQuantity !== undefined ? options.archiveQuantity : normalizeBatchPrefsSafe(batchPrefs).archiveQuantity,
        10
      ),
    };
    if (spec.id === 'archive' && cleanOpts.archiveDecisionType && !cleanOpts.archiveOpinionText) {
      cleanOpts.archiveOpinionText = resolveArchiveNote(cleanOpts.archiveDecisionType, '', batchPrefs);
    }

    if (spec.needsSignTemplate && !cleanOpts.signTemplateId) {
      throw new Error('請先選擇要套用的「簽」範本。');
    }
    if (spec.needsLetterTemplate && !cleanOpts.letterTemplateId) {
      throw new Error('請先選擇要套用的「函」範本。');
    }
    if (spec.needsPrintTarget && !PRINT_TARGET_OPTIONS.some((o) => o.value === cleanOpts.printTarget)) {
      throw new Error('請選擇有效的批次列印目標（簽、函稿、函或申請單）。');
    }

    const now = new Date().toISOString();
    return normalizeSession({
      id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type: spec.id,
      mode: mode === 'simulation' ? 'simulation' : 'live',
      status: SESSION_STATUS.IDLE,
      currentIndex: -1,
      options: cleanOpts,
      prefs: normalizeBatchPrefsSafe(batchPrefs),
      guardrails: { ...LOCKED_GUARDRAILS },
      items: picked,
      lastMessage: `已建立「${spec.label}」佇列（共 ${picked.length} 筆），等待開始執行。`,
      stopReason: '',
      createdAt: now,
      updatedAt: now,
    });
  }

  function getStats(session) {
    const items = (session && Array.isArray(session.items)) ? session.items : [];
    const total = items.length;
    let completed = 0;
    let skipped = 0;
    let failed = 0;
    let waiting = 0;
    let active = 0;
    let pending = 0;
    for (const it of items) {
      if (it.state === ITEM_STATE.COMPLETED) completed += 1;
      else if (it.state === ITEM_STATE.SKIPPED) skipped += 1;
      else if (it.state === ITEM_STATE.FAILED) failed += 1;
      else if (it.state === ITEM_STATE.WAITING_USER) waiting += 1;
      else if (it.state === ITEM_STATE.ACTIVE) active += 1;
      else pending += 1;
    }
    const processed = completed + skipped + failed;
    const percent = total > 0 ? Math.round((processed / total) * 100) : 0;
    return { total, completed, skipped, failed, waiting, active, pending, processed, percent };
  }

  function findNextPendingIndex(session, fromIndex = 0) {
    if (!session || !Array.isArray(session.items)) return -1;
    const start = Math.max(0, fromIndex);
    for (let i = start; i < session.items.length; i++) {
      if (session.items[i].state === ITEM_STATE.PENDING) return i;
    }
    return -1;
  }

  function isSessionActive(session) {
    return !!session && [
      SESSION_STATUS.RUNNING,
      SESSION_STATUS.WAITING_USER,
      SESSION_STATUS.PAUSED,
    ].includes(session.status);
  }

  // ---------- 持久化儲存（預設使用 chrome.storage.local，Node 測試可注入記憶體 storage） ----------
  function createQueueStore(customStorage = null) {
    let memState = null;

    function getBackend() {
      if (customStorage) return customStorage;
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        return {
          async get(key) {
            const res = await chrome.storage.local.get(key);
            return res ? res[key] : null;
          },
          async set(key, val) {
            await chrome.storage.local.set({ [key]: val });
          },
          async remove(key) {
            await chrome.storage.local.remove(key);
          },
        };
      }
      return {
        async get() { return cloneJson(memState); },
        async set(_k, val) { memState = cloneJson(val); },
        async remove() { memState = null; },
      };
    }

    async function load() {
      try {
        const raw = await getBackend().get(QUEUE_STORAGE_KEY);
        const normalized = normalizeSession(raw);
        memState = normalized;
        return cloneJson(normalized);
      } catch (e) {
        return null;
      }
    }

    async function save(session) {
      const normalized = normalizeSession(session);
      if (normalized) {
        normalized.updatedAt = new Date().toISOString();
        await getBackend().set(QUEUE_STORAGE_KEY, normalized);
        memState = cloneJson(normalized);
      } else {
        await getBackend().remove(QUEUE_STORAGE_KEY);
        memState = null;
      }
      return cloneJson(normalized);
    }

    async function clear() {
      await getBackend().remove(QUEUE_STORAGE_KEY);
      memState = null;
      return null;
    }

    return { load, save, clear };
  }

  // ---------- 實機待接線 Adapter（未接實機前絕不誤點未知 DOM） ----------
  function createPendingLiveAdapter() {
    return {
      isLiveReady: false,
      async checkPinGuard() {
        return '';
      },
      async verifyDocNumber() {
        return { ok: true };
      },
      async processItem(item, session) {
        const spec = BATCH_TYPES[session.type] || BATCH_TYPES.sign;
        return {
          outcome: 'not_wired',
          message: `「${spec.label}」尚未接上警局 SPEED30 實機清單選擇器（預定 ${spec.targetVersion}，請先完成實機側錄 local-trace-v22.json），已安全暫停未執行任何點擊。`,
        };
      },
    };
  }

  // ---------- 模擬預演案件與 Adapter（純本機去識別化測試資料，絕不觸碰真實公文系統） ----------
  function getSampleSimulationItems() {
    return [
      { id: 'sim-1', docNumber: '1150001001', subject: '模擬案件 A（一般簽辦／列印預演）', dueDate: '115/07/15', docStatus: '待辦' },
      { id: 'sim-2', docNumber: '1150001002', subject: '模擬案件 B（函與函稿共用資料預演）', dueDate: '115/07/16', docStatus: '待辦' },
      { id: 'sim-3', docNumber: '1150001003', subject: '模擬案件 C（專案管制申請／歸檔預演）', dueDate: '115/07/17', docStatus: '待辦' },
    ].map((row, idx) => normalizeListItem(row, idx));
  }

  function createSimulationAdapter(hooks = {}) {
    return {
      isLiveReady: false,
      isSimulation: true,
      async checkPinGuard(item, session) {
        if (typeof hooks.checkPinGuard === 'function') return hooks.checkPinGuard(item, session);
        return '';
      },
      async verifyDocNumber(item, session) {
        if (typeof hooks.verifyDocNumber === 'function') return hooks.verifyDocNumber(item, session);
        return { ok: true, actualDocNumber: item.docNumber };
      },
      async processItem(item, session) {
        if (typeof hooks.processItem === 'function') return hooks.processItem(item, session);
        const spec = BATCH_TYPES[session.type] || BATCH_TYPES.sign;
        let detail = `已完成「${spec.label}」模擬填入`;
        if (session.type === 'sign') {
          detail = `已套用簽範本「${session.options.signTemplateLabel || session.options.signTemplateId}」（未上傳陳核）`;
        } else if (session.type === 'letter') {
          detail = `已套用函範本「${session.options.letterTemplateLabel || session.options.letterTemplateId}」（函與函稿共用資料，未上傳）`;
        } else if (session.type === 'sign_letter') {
          detail = `已依序建立簽「${session.options.signTemplateLabel || '簽'}」與函「${session.options.letterTemplateLabel || '函'}」（未上傳）`;
        } else if (session.type === 'project_control') {
          detail = '已開啟並填入專案管制申請表（紅框停在「申請」前，不自動送出）';
        } else if (session.type === 'archive') {
          detail = '已核對批示與歸檔欄位（停在送出前，不自動歸檔）';
        } else if (session.type === 'print') {
          const targetTxt = session.options.printTarget === '函稿'
            ? '函稿（供核批）'
            : (session.options.printTarget === '函' ? '函（有受文者）' : session.options.printTarget);
          detail = session.prefs.confirmBeforeBatchPrint
            ? `已備妥列印格式「${targetTxt}」（停在紅框確定前）`
            : `已依單筆列印偏好套用「${targetTxt}」並通過核對`;
        }
        return {
          outcome: 'waiting_user',
          message: `【模擬】文號 ${item.docNumber} 核對相符：${detail}。請確認後按「完成並下一筆」。`,
        };
      },
    };
  }

  // ---------- 排隊執行器（狀態機：支援開始、暫停、繼續、確認下一筆、略過、停止與跨頁續接） ----------
  function createRunner({ store, adapter, onChange } = {}) {
    const queueStore = store || createQueueStore();
    const execAdapter = adapter || createPendingLiveAdapter();
    let busy = false;

    async function persist(session) {
      const saved = await queueStore.save(session);
      if (typeof onChange === 'function') {
        try { onChange(cloneJson(saved)); } catch (e) { /* ignore */ }
      }
      return saved;
    }

    async function failOrPauseOnError(session, item, errMsg, forceStop = false) {
      const now = new Date().toISOString();
      item.state = ITEM_STATE.FAILED;
      item.message = cleanText(errMsg, 240);
      item.finishedAt = now;
      const shouldStop = forceStop || session.prefs.onError === 'stop';
      session.status = shouldStop ? SESSION_STATUS.STOPPED : SESSION_STATUS.PAUSED;
      session.lastMessage = item.message;
      if (shouldStop) session.stopReason = item.message;
      return persist(session);
    }

    async function executeIndex(session, idx) {
      if (!session || idx < 0 || idx >= session.items.length) {
        if (session) {
          session.status = SESSION_STATUS.COMPLETED;
          session.currentIndex = -1;
          session.lastMessage = '全部已勾選案件皆已處理完成。';
          return persist(session);
        }
        return null;
      }

      const item = session.items[idx];
      session.currentIndex = idx;
      session.status = SESSION_STATUS.RUNNING;
      item.state = ITEM_STATE.ACTIVE;
      item.startedAt = new Date().toISOString();
      item.message = `正在核對文號 ${item.docNumber}…`;
      session.lastMessage = item.message;
      session = await persist(session);
      const curItem = session.items[idx];

      // 護欄 1：PIN／憑證偵測（遇 PIN 一律強制停止整批）
      try {
        const pinMsg = typeof execAdapter.checkPinGuard === 'function'
          ? await execAdapter.checkPinGuard(curItem, session)
          : '';
        if (pinMsg) {
          return failOrPauseOnError(session, curItem, pinMsg, true);
        }
      } catch (err) {
        return failOrPauseOnError(session, curItem, `憑證／PIN 檢核異常：${err.message || err}`, true);
      }

      // 護欄 2：每筆強制文號核對（不符即暫停／停止，絕不寫錯案件）
      try {
        if (typeof execAdapter.verifyDocNumber === 'function') {
          const check = await execAdapter.verifyDocNumber(curItem, session);
          if (!check || check.ok !== true) {
            const actual = check && check.actualDocNumber ? `（畫面文號：${check.actualDocNumber}）` : '';
            const reason = (check && check.error)
              || `文號核對不符：預期 ${curItem.docNumber}${actual}，已停止操作避免寫錯案件。`;
            return failOrPauseOnError(session, curItem, reason, false);
          }
        }
      } catch (err) {
        return failOrPauseOnError(session, curItem, `文號核對失敗：${err.message || err}`, false);
      }

      // 執行本筆動作
      try {
        const res = await execAdapter.processItem(curItem, session);
        // 動作完成後再複驗一次 PIN，防中途彈窗
        const pinAfter = typeof execAdapter.checkPinGuard === 'function'
          ? await execAdapter.checkPinGuard(curItem, session)
          : '';
        if (pinAfter) {
          return failOrPauseOnError(session, curItem, pinAfter, true);
        }

        if (!res || res.outcome === 'not_wired') {
          curItem.state = ITEM_STATE.PENDING;
          curItem.message = (res && res.message) || '此批次功能尚未接上實機選擇器，已暫停。';
          session.status = SESSION_STATUS.PAUSED;
          session.lastMessage = curItem.message;
          return persist(session);
        }

        if (res.outcome === 'failed') {
          return failOrPauseOnError(session, curItem, res.message || '本筆處理失敗', Boolean(res.pinGuard));
        }

        if (res.outcome === 'completed') {
          curItem.state = ITEM_STATE.COMPLETED;
          curItem.message = cleanText(res.message || '已完成', 240);
          curItem.finishedAt = new Date().toISOString();
          const nextIdx = findNextPendingIndex(session, idx + 1);
          if (nextIdx < 0) {
            session.status = SESSION_STATUS.COMPLETED;
            session.currentIndex = -1;
            session.lastMessage = '全部已勾選案件皆已處理完成。';
            return persist(session);
          }
          // 逐步模式下每筆完成都停下待人工點下一筆
          if (session.prefs.executionMode === 'step') {
            session.status = SESSION_STATUS.PAUSED;
            session.currentIndex = nextIdx;
            session.lastMessage = `文號 ${curItem.docNumber} 已完成，請按「繼續」處理下一筆（${session.items[nextIdx].docNumber}）。`;
            return persist(session);
          }
          session.lastMessage = curItem.message;
          session = await persist(session);
          return executeIndex(session, nextIdx);
        }

        // 預設最保守：waiting_user（等待承辦人人工確認後按「完成並下一筆」）
        curItem.state = ITEM_STATE.WAITING_USER;
        curItem.message = cleanText(res.message || `文號 ${curItem.docNumber} 已填入完成，請人工核對後接續下一筆。`, 240);
        session.status = SESSION_STATUS.WAITING_USER;
        session.lastMessage = curItem.message;
        return persist(session);
      } catch (err) {
        const msg = String((err && err.message) || err || '未知錯誤');
        const isPin = /PIN|憑證|HiPKI|密碼/.test(msg);
        return failOrPauseOnError(session, curItem, msg, isPin);
      }
    }

    async function withLock(fn) {
      if (busy) throw new Error('批次排隊引擎正忙碌中，請稍候。');
      busy = true;
      try {
        return await fn();
      } finally {
        busy = false;
      }
    }

    return {
      async start(newSession = null) {
        return withLock(async () => {
          const session = newSession ? await persist(newSession) : await queueStore.load();
          if (!session) throw new Error('尚未建立批次作業佇列。');
          if (session.status === SESSION_STATUS.STOPPED || session.status === SESSION_STATUS.COMPLETED) {
            return session;
          }
          const idx = findNextPendingIndex(session, 0);
          return executeIndex(session, idx);
        });
      },

      async confirmCurrentAndNext(opts = {}) {
        return withLock(async () => {
          const session = await queueStore.load();
          if (!session) throw new Error('找不到進行中的批次佇列。');
          const idx = session.currentIndex;
          if (idx < 0 || !session.items[idx]) {
            const nextIdx = findNextPendingIndex(session, 0);
            return executeIndex(session, nextIdx);
          }
          const cur = session.items[idx];
          if (cur.state === ITEM_STATE.WAITING_USER || cur.state === ITEM_STATE.ACTIVE) {
            cur.state = ITEM_STATE.COMPLETED;
            cur.finishedAt = new Date().toISOString();
            if (opts && opts.message) cur.message = cleanText(opts.message, 240);
            else if (!cur.message) cur.message = '已由人工確認完成';
          }
          const nextIdx = findNextPendingIndex(session, idx + 1);
          if (nextIdx < 0) {
            session.status = SESSION_STATUS.COMPLETED;
            session.currentIndex = -1;
            session.lastMessage = '全部已勾選案件皆已處理完成。';
            return persist(session);
          }
          // 跨分頁接力（如由 /EIC 編輯頁標記完成）：不於編輯頁直接開新窗，改暫停於下一筆待承辦人切回清單頁點擊開啟（防彈窗封鎖）
          if ((opts && opts.pauseBeforeNext) || session.prefs.executionMode === 'step') {
            session.status = SESSION_STATUS.PAUSED;
            session.currentIndex = nextIdx;
            session.lastMessage = `文號 ${cur.docNumber} 已完成；請切回清單頁按「▶ 繼續／開啟下一筆（${session.items[nextIdx].docNumber}）」。`;
            return persist(session);
          }
          return executeIndex(session, nextIdx);
        });
      },

      async pause(reason = '') {
        return withLock(async () => {
          const session = await queueStore.load();
          if (!session) return null;
          if ([SESSION_STATUS.COMPLETED, SESSION_STATUS.STOPPED].includes(session.status)) return session;
          session.status = SESSION_STATUS.PAUSED;
          session.lastMessage = cleanText(reason, 200) || '已暫停批次作業，核對後可按「繼續」。';
          return persist(session);
        });
      },

      async resume() {
        return withLock(async () => {
          const session = await queueStore.load();
          if (!session) throw new Error('找不到可繼續的批次佇列。');
          if (session.status === SESSION_STATUS.STOPPED) {
            throw new Error('此批次佇列已強制停止，請檢視原因後重新建立佇列。');
          }
          if (session.status === SESSION_STATUS.COMPLETED) return session;
          const curIdx = session.currentIndex;
          if (curIdx >= 0 && session.items[curIdx] && session.items[curIdx].state === ITEM_STATE.WAITING_USER) {
            session.status = SESSION_STATUS.WAITING_USER;
            session.lastMessage = `文號 ${session.items[curIdx].docNumber} 等待人工確認中，核對後請按「完成並下一筆」。`;
            return persist(session);
          }
          const nextIdx = findNextPendingIndex(session, curIdx >= 0 ? curIdx : 0);
          return executeIndex(session, nextIdx);
        });
      },

      async skipCurrent(reason = '使用者手動略過') {
        return withLock(async () => {
          const session = await queueStore.load();
          if (!session) return null;
          if ([SESSION_STATUS.COMPLETED, SESSION_STATUS.STOPPED].includes(session.status)) return session;
          let idx = session.currentIndex;
          if (idx < 0 || !session.items[idx] || [ITEM_STATE.COMPLETED, ITEM_STATE.SKIPPED].includes(session.items[idx].state)) {
            idx = findNextPendingIndex(session, Math.max(0, idx));
          }
          if (idx < 0) {
            session.status = SESSION_STATUS.COMPLETED;
            session.currentIndex = -1;
            session.lastMessage = '已無待處理案件。';
            return persist(session);
          }
          const cur = session.items[idx];
          cur.state = ITEM_STATE.SKIPPED;
          cur.message = cleanText(reason, 200) || '使用者手動略過';
          cur.finishedAt = new Date().toISOString();
          const nextIdx = findNextPendingIndex(session, idx + 1);
          if (nextIdx < 0) {
            session.status = SESSION_STATUS.COMPLETED;
            session.currentIndex = -1;
            session.lastMessage = `已略過 ${cur.docNumber}，佇列已全部結束。`;
            return persist(session);
          }
          if (session.status === SESSION_STATUS.PAUSED || session.prefs.executionMode === 'step') {
            session.status = SESSION_STATUS.PAUSED;
            session.currentIndex = nextIdx;
            session.lastMessage = `已略過 ${cur.docNumber}，按「繼續」可處理下一筆（${session.items[nextIdx].docNumber}）。`;
            return persist(session);
          }
          return executeIndex(session, nextIdx);
        });
      },

      async stop(reason = '使用者手動停止批次作業') {
        return withLock(async () => {
          const session = await queueStore.load();
          if (!session) return null;
          session.status = SESSION_STATUS.STOPPED;
          session.stopReason = cleanText(reason, 200) || '使用者手動停止批次作業';
          session.lastMessage = session.stopReason;
          return persist(session);
        });
      },

      async reset() {
        return withLock(async () => {
          await queueStore.clear();
          if (typeof onChange === 'function') {
            try { onChange(null); } catch (e) { /* ignore */ }
          }
          return null;
        });
      },
    };
  }

  // 跨分頁即時監聽佇列變化（使用既有 storage 權限）
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[QUEUE_STORAGE_KEY]) {
          if (typeof root.dispatchEvent === 'function') {
            try { root.dispatchEvent(new Event('gw-batch-changed')); } catch (e) { /* ignore */ }
          }
        }
      });
    }
  } catch (e) { /* ignore */ }

  const api = {
    QUEUE_STORAGE_KEY,
    MAX_BATCH_ITEMS,
    BATCH_TYPES,
    BATCH_TYPE_ORDER,
    PRINT_TARGET_OPTIONS,
    ARCHIVE_DECISION_OPTIONS,
    DEFAULT_ARCHIVE_SAFE_WHITELIST,
    LOCKED_GUARDRAILS,
    SESSION_STATUS,
    ITEM_STATE,
    normalizeOpinionSentence,
    evaluateArchiveOpinion,
    resolveArchiveNote,
    normalizeListItem,
    normalizeQueueItem,
    normalizeBatchPrefsSafe,
    normalizeSession,
    createSession,
    getStats,
    findNextPendingIndex,
    isSessionActive,
    createQueueStore,
    createPendingLiveAdapter,
    getSampleSimulationItems,
    createSimulationAdapter,
    createRunner,
  };

  root.GW_BATCH = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
