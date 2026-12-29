// 只在擴充功能的隔離環境組裝報告。頁面回傳的訊息、選項文字與網址均不可直接複製。
(function (root) {
  'use strict';

  function reasonCode(message) {
    if (!message) return '';
    const text = String(message);
    if (/憑證|密碼|PIN|HiPKI|讀卡機/i.test(text)) return '憑證或密碼防護';
    if (/逾時/.test(text)) return '回應逾時';
    if (/格式/.test(text)) return '格式不符';
    if (/文號/.test(text)) return '文號核對失敗';
    if (/未命中|尚未選取/.test(text)) return '未命中或尚未選取';
    if (/剪貼簿/.test(text)) return '改用剪貼簿';
    if (/找不到|未偵測|未載入/.test(text)) return '找不到元件';
    return '執行異常';
  }

  // 僅保留結構、步驟與受限的識別碼。避免把任意 DOM 字串、參數或例外原文帶出。
  function structure(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 6) return null;
    if (Array.isArray(value)) return value.slice(0, 100).map(item => structure(item, depth + 1)).filter(Boolean);
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(key) || /\d{5}/.test(key)) continue;
      if (typeof v === 'boolean' || v === null) out[key] = v;
      else if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1000000) out[key] = v;
      else if (Array.isArray(v) && ['inputLineTags', 'lineTags', 'lines'].includes(key)) {
        out[key] = v.filter(tag => /^#[1-8]:(主旨|說明|擬辦|辦法|空白|文字|項次\(一二三\)|子項\(\(一\)\))\(\d{1,5}字\)$/.test(tag));
      }
      else if (Array.isArray(v) && ['schemaFields', 'candidateGrids'].includes(key)) {
        out[key] = v.filter(id => typeof id === 'string' && /^PlanWork[A-Za-z_]+$/.test(id));
      }
      else if (typeof v === 'object') out[key] = structure(v, depth + 1);
      else if (typeof v === 'string') {
        if (key === 'step' && /^(?:[a-zA-Z_2]+(?::[a-zA-Z_]+)?|step_(?:begin|skip|ok):(?:檔號|決行層級|文號|發文日期|受文者|附件|內文))$/.test(v)) out.step = v;
        else if (/^(?:id|parentId|via|tag|errType)$/.test(key) && /^[a-zA-Z_][a-zA-Z0-9_-]{0,49}$/.test(v) && !/\d{5}/.test(v)) out[key] = v;
        else if (/^(?:kind|docKind|targetKind|detectedKind|mainHeaderKind|finalKind|fallbackKind|label)$/.test(key) && /^(簽|便簽|函|函稿|書函|函\(稿\)|來文|預覽|公文資料|參考資料)$/.test(v)) out[key] = v;
        else if (key === 'reason') out.reason = reasonCode(v);
      }
    }
    return out;
  }

  async function copyClipboardSafe(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      return false;
    }
  }

  async function copyLog(ver, scope, last, inspect, setStatus) {
    let live;
    try {
      live = await inspect();
    } catch (e) {
      live = null;
    }
    const unavailable = !live || live.ok === false;
    const snapshot = structure(unavailable ? last.snapshot : live.docState || live.snapshot || last.snapshot);
    if (!unavailable && scope === 'docnet' && snapshot) {
      snapshot.frameCount = Number(live.frameCount || 0);
      snapshot.hasJdoc = Boolean(live.hasJdoc);
      snapshot.hasPreview = Boolean(live.hasPreview);
      snapshot.hasPrinter = Boolean(live.hasPrinter);
      snapshot.dialogCount = Array.isArray(live.openDialogs) ? live.openDialogs.length : 0;
    }
    const steps = last.action ? last.runLog : live?.lastRunLog || live?.runLog;
    const runLog = structure(Array.isArray(steps) ? steps : []);
    const trace = last.trace || (!last.action && live?.lastFillTrace);
    if (Array.isArray(trace) && trace.length) runLog.push({ step: 'fill_trace', trace: structure(trace) });
    if (unavailable) runLog.push({ step: 'inspect_failed' });
    const report = {
      ver, scope, action: last.action || '', error: reasonCode(last.error),
      issues: (last.issues || []).map(issue => ({
        field: /^(檔號|決行層級|文號|發文日期|受文者|附件|內文|文稿種類|列印|特殊列印|印表機|預定工作事項|列管項目|歸檔欄位|決行單位|決行人員|數量)$/.test(issue?.field) ? issue.field : '其他',
        reason: reasonCode(issue?.reason),
      })),
      liveState: snapshot,
      runLog,
    };
    const ok = await copyClipboardSafe(JSON.stringify(report, null, 2));
    if (!ok) setStatus('無法複製 LOG，請確認剪貼簿權限。', true);
    else setStatus('已複製去識別化 LOG（' + runLog.length + ' 步）' + (unavailable ? '，未取得即時畫面。' : '。'));
  }

  root.GW_PANEL_LOG = Object.freeze({ copyClipboardSafe, copyLog });
})(globalThis);