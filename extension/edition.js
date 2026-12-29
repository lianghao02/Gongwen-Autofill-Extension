/*
 * SPEED30／DocNet 專用預設設定（純本機、去識別化範例）
 * 簽與函分別管理範本；安全護欄 CONSERVATIVE_GUARD 強制啟用。
 */
(function (root) {
  'use strict';

  const DEFAULT_TEMPLATES = [
    {
      id: 'tpl-sign-general',
      label: '一般簽辦（擬陳核）',
      docKind: '簽',
      fileYear: '',
      fileClass: '',
      caseNo: '',
      keepYears: '3',
      level: '第一層決行',
      proposeMode: '',
      body: '主旨：有關本案辦理情形，簽請鈞核。\n說明：\n一、依據相關規定辦理。\n二、檢附相關資料供參。\n擬辦：奉核後依規定續辦。',
    },
    {
      id: 'tpl-sign-archive',
      label: '簡易存查（擬存參）',
      docKind: '簽',
      newDocKeyword: '便簽',
      fileYear: '',
      fileClass: '',
      caseNo: '',
      keepYears: '1',
      level: '第二層決行',
      proposeMode: '',
      body: '文陳閱後存查。',
    },
    {
      id: 'tpl-letter-reply',
      label: '一般函復',
      docKind: '函',
      fileYear: '',
      fileClass: '',
      caseNo: '',
      keepYears: '5',
      delegation: '',
      level: '第一層決行',
      docNo: {
        agency: '',
        word: '',
        year: '',
        number: '',
        subNo: '',
      },
      recipientsTo: '',
      recipientsCc: '',
      attachmentDesc: '如說明',
      body: '主旨：有關貴單位函詢事項，復如說明，請查照。\n說明：\n一、復貴單位{民國年}年函。\n二、案經查處結果如次：',
    },
  ];

  const DEFAULT_PRINT_PREFS = {
    printerKeyword: '',
    duplexMode: 'auto', // 'auto' (1頁單面 / 2頁以上雙面) | 'duplex' | 'simplex'
    duplex: true,
    autoPrint: true,
    autoClosePreview: true,
    defaultTargets: ['簽', '函稿', '函'],
  };

  const DEFAULT_EXTENSION_PREFS = {
    monitorItemKeyword: '非刑事類一般專案管制(30日曆天)',
    applyType: 'Paper',
    reasonCode: 'ReasonsZ',
    defaultDays: 0,
    workItemTemplate: '{主旨}',
    reasons: [
      '案情複雜尚待彙整相關佐證資料，擬請准予改列專案管制辦理。',
      '尚須會辦相關單位提供意見，未能於一般限辦期限內辦結，擬請准予改列專案管制。',
      '配合相關會議或現場勘查期程，擬請准予改列專案管制續辦。',
    ],
  };

  const DEFAULT_BATCH_PREFS = {
    executionMode: 'semi-auto', // 'semi-auto' | 'step'
    autoFillDoc: true,
    confirmBeforeBatchPrint: true,
    onError: 'pause', // 'pause' | 'stop'
    defaultPrintTarget: '函稿', // '簽' | '函稿' | '函' | '申請單'
    archiveDecisionType: '', // ''（每次自選）| '6'（單位檔案室(存查)）| '3'（單發）
    archiveStoreNote: '如擬', // '如擬' | '可'
    archiveSingleSendNote: '發',
    archiveDecisionUnit: '',
    archiveDecisionUser: '',
    archiveQuantity: '1',
    archiveSafeKeywords: ['如擬', '可', '同意', '存查', '文陳閱後存查', '閱後存查', '發', '照辦'],
    showGridHelperColumn: true,
    // 以下為鎖定安全護欄（不可透過設定解開）
    defaultSelectAll: false,
    verifyDocNumber: true,
    autoUploadSubmit: false,
    autoSubmitProjectControl: false,
    autoSubmitArchive: false,
    stopOnPin: true,
  };

  const EDITION = {
    id: 'tnpd-speed30-docnet',
    label: 'SPEED30／DocNet 公文輔助版',
    targetOrigin: 'https://edoc.tnpd.gov.tw',
    storageKey: 'gwDocnetConfig',
    conservativeGuard: true,
    defaults: {
      version: 3,
      profile: {
        unit: '',
        title: '',
      },
      templates: DEFAULT_TEMPLATES,
      printPrefs: DEFAULT_PRINT_PREFS,
      extensionPrefs: DEFAULT_EXTENSION_PREFS,
      batchPrefs: DEFAULT_BATCH_PREFS,
    },
  };

  root.GW_EDITION = EDITION;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EDITION;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
