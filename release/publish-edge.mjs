#!/usr/bin/env node
/**
 * Microsoft Edge Add-ons Publish API (v1.1) 自動上傳與送審腳本
 * 僅使用 Node.js 內建 API（Node 20+），零外部套件相依，嚴禁輸出任何金鑰內容。
 *
 * 必要環境變數：
 *   EDGE_PRODUCT_ID  Partner Center 產品識別碼（GUID）
 *   EDGE_CLIENT_ID   Partner Center Publish API Client ID
 *   EDGE_API_KEY     Partner Center Publish API Key（約 72 天需輪替）
 *   EDGE_ZIP_PATH    待上傳之乾淨擴充套件 ZIP 路徑（根目錄須含 manifest.json）
 * 選填環境變數：
 *   EDGE_NOTES       自訂給審核員的備註（未提供時自動帶入預設內網認證說明）
 *   EDGE_DRY_RUN     設為 "1" 時僅驗證環境與 ZIP，不發送外部請求
 */
import fs from 'node:fs';
import path from 'node:path';

const API_BASE = 'https://api.addons.microsoftedge.microsoft.com/v1/products';

const DEFAULT_CERT_NOTES = [
  'This extension is an internal productivity helper designed exclusively for employees using the Tainan City Government Police Department\'s official electronic document management system (SPEED30 / DocNet) at https://edoc.tnpd.gov.tw/*.',
  '',
  '1. Restricted Intranet / Government Login:',
  'The target web application requires official government employee credentials and smartcard/certificate authentication, so a public test account cannot be provided. Accordingly, this extension is set to "Hidden" visibility for direct-link distribution to internal colleagues only.',
  '',
  '2. Testable Offline UI (Options Page):',
  'Reviewers can verify the extension\'s UI, local template editor, print preference rules, and locked safety guardrails without logging into the target system by clicking the extension toolbar icon (which opens options.html).',
  '',
  '3. Pure Local & Zero Network Activity:',
  'Only requests the minimal "storage" permission (chrome.storage.local), scopes content scripts strictly to https://edoc.tnpd.gov.tw/*, makes zero external network requests, loads no remote code, collects zero user data, and strictly aborts if any password input or smartcard PIN dialog is detected. All final submissions pause for manual confirmation.',
].join('\n');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractOperationId(locationHeader) {
  const raw = String(locationHeader || '').trim();
  if (!raw) return '';
  const cleaned = raw.replace(/\/+$/, '');
  const idx = cleaned.lastIndexOf('/');
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

function requireEnv(name) {
  const val = String(process.env[name] || '').trim();
  if (!val) throw new Error(`缺少必要環境變數：${name}（請於 GitHub Repository Secrets 設定）`);
  return val;
}

async function pollOperation(url, headers, label, maxAttempts = 36, intervalMs = 5000) {
  for (let i = 1; i <= maxAttempts; i += 1) {
    const res = await fetch(url, { method: 'GET', headers });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { /* ignore non-JSON */ }
    if (!res.ok) {
      throw new Error(`${label} 查詢失敗（HTTP ${res.status}）：${(data && data.message) || text.slice(0, 300)}`);
    }
    const status = String((data && data.status) || '').trim();
    console.log(`[${label}] 第 ${i}/${maxAttempts} 次狀態：${status || 'Unknown'}`);
    if (/^Succeeded$/i.test(status)) return data;
    if (/^Failed$/i.test(status)) {
      const detail = data && (data.message || JSON.stringify(data.errors || data));
      throw new Error(`${label} 失敗：${detail || '請至 Partner Center 檢視詳細錯誤'}`);
    }
    await sleep(intervalMs);
  }
  throw new Error(`${label} 輪詢逾時，請至 Partner Center 確認目前狀態。`);
}

async function main() {
  const dryRun = process.argv.includes('--dry-run') || process.env.EDGE_DRY_RUN === '1';
  const zipPath = path.resolve(process.env.EDGE_ZIP_PATH || '');
  if (!zipPath || !fs.existsSync(zipPath)) {
    throw new Error(`找不到套件壓縮檔（EDGE_ZIP_PATH）：${zipPath || '(未設定)'}`);
  }
  const zipBuf = fs.readFileSync(zipPath);
  if (zipBuf.length < 100 || zipBuf[0] !== 0x50 || zipBuf[1] !== 0x4b) {
    throw new Error('套件檔不是有效的 ZIP 格式。');
  }

  const notes = String(process.env.EDGE_NOTES || '').trim() || DEFAULT_CERT_NOTES;
  if (notes.length > 1950) {
    throw new Error(`認證備註超過長度限制（目前 ${notes.length} 字元，上限 2000）。`);
  }

  if (dryRun) {
    console.log(`DRY RUN OK: ZIP=${path.basename(zipPath)} (${Math.round(zipBuf.length / 1024)} KB), notes=${notes.length} chars`);
    return;
  }

  const productId = requireEnv('EDGE_PRODUCT_ID');
  const clientId = requireEnv('EDGE_CLIENT_ID');
  const apiKey = requireEnv('EDGE_API_KEY');

  const authHeaders = {
    Authorization: `ApiKey ${apiKey}`,
    'X-ClientID': clientId,
  };

  console.log(`1/4 正在上傳套件 ${path.basename(zipPath)}（${Math.round(zipBuf.length / 1024)} KB）至 Edge 商店草稿…`);
  const uploadUrl = `${API_BASE}/${encodeURIComponent(productId)}/submissions/draft/package`;
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/zip' },
    body: zipBuf,
  });
  if (uploadRes.status === 401 || uploadRes.status === 403) {
    throw new Error(`授權失敗（HTTP ${uploadRes.status}）：請確認 GitHub Secrets 的 EDGE_CLIENT_ID 與 EDGE_API_KEY（API Key 約 72 天過期，到期請至 Partner Center → Publish API 重新產生）。`);
  }
  if (uploadRes.status !== 202 && !uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`套件上傳失敗（HTTP ${uploadRes.status}）：${errText.slice(0, 400)}`);
  }
  const uploadOpId = extractOperationId(uploadRes.headers.get('location'));
  if (!uploadOpId) {
    throw new Error('上傳回應缺少 Location operationId，無法追蹤套件驗收狀態。');
  }

  console.log('2/4 等待 Edge 商店驗收套件結構…');
  await pollOperation(
    `${API_BASE}/${encodeURIComponent(productId)}/submissions/draft/package/operations/${encodeURIComponent(uploadOpId)}`,
    authHeaders,
    '套件驗收'
  );

  console.log('3/4 套件驗收通過，正在送出審核（Publish Submission）…');
  const publishUrl = `${API_BASE}/${encodeURIComponent(productId)}/submissions`;
  const pubRes = await fetch(publishUrl, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ notes }),
  });
  if (pubRes.status !== 202 && !pubRes.ok) {
    const errText = await pubRes.text();
    throw new Error(`送審失敗（HTTP ${pubRes.status}）：${errText.slice(0, 400)}`);
  }
  const pubOpId = extractOperationId(pubRes.headers.get('location'));
  if (pubOpId) {
    console.log('4/4 等待送審排程確認…');
    await pollOperation(
      `${API_BASE}/${encodeURIComponent(productId)}/submissions/operations/${encodeURIComponent(pubOpId)}`,
      authHeaders,
      '送審確認'
    );
  }
  console.log('✓ 已成功上傳並送出 Microsoft Edge 商店審核！');
}

main().catch((err) => {
  console.error('✗', err && err.message ? err.message : err);
  process.exit(1);
});
