/*
 * 台南 SPEED30 清單頁（odm.tn.edu.tw）頁面世界（MAIN world）輔助程式：
 * 操作 Kendo UI DropDownList 與 Kendo MVVM（ISOLATED world 摸不到 jQuery / kendoDropDownList）。
 * 由 odis.js 透過 window.postMessage 呼叫。
 */
(function () {
  'use strict';
  if (window.__gwOdisMain) return;
  window.__gwOdisMain = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, timeout = 10000, step = 150) {
    const end = Date.now() + timeout;
    for (;;) {
      let v = null;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return v;
      if (Date.now() > end) return null;
      await sleep(step);
    }
  }

  let busy = false;
  window.addEventListener('message', async (ev) => {
    if (ev.source !== window || !ev.data || ev.data.type !== 'GW_TN_ARCHIVE_FILL' || busy) return;
    busy = true;
    const expectedDocNo = String(ev.data.docNo || '').trim();
    const reply = (ok, msg) => window.postMessage({ type: 'GW_TN_ARCHIVE_DONE', docNo: expectedDocNo, ok, msg }, '*');
    try {
      // 1. 等待「決行歸檔註記」彈窗表單載入完成
      const form = await waitFor(() => {
        const f = document.querySelector('form#NoteDecisionAndSendArchiveInfo');
        if (!f) return null;
        const dt = f.querySelector('#DecisionType');
        const saveBtn = f.closest('.form-box, .k-window')?.querySelector('a[data-speed-control="Save"]');
        if (!dt || !saveBtn) return null;
        if (expectedDocNo) {
          const dn = (f.querySelector('#DocNumber') || {}).value || '';
          if (dn && dn.trim() !== expectedDocNo) return null;
        }
        return f;
      }, 10000, 150);
      if (!form) return reply(false, '等不到「決行歸檔註記」表單開啟');

      const $ = window.jQuery || window.$;
      const dtEl = form.querySelector('#DecisionType');
      const ddl = $ && dtEl && $(dtEl).data('kendoDropDownList');
      if (!ddl) return reply(false, '找不到「決行類別」Kendo 下拉選單');

      // 2. 選擇「單位檔案室(存查)」(value = "6")
      ddl.value('6');
      ddl.trigger('change');
      if ($ && dtEl) $(dtEl).trigger('change');

      // 3. 等待系統自動帶入分類號、案次號與保存年限
      const reqCls = (document.querySelector('input[data-speed-id="RequiredClassificationNumber"]') || {}).value === 'True';
      const reqFolder = (document.querySelector('input[data-speed-id="RequiredFolderNumber"]') || {}).value === 'True';
      const ready = await waitFor(() => {
        const clsOk = !reqCls || !!((form.querySelector('#ClassificationNumberIdentity') || {}).value || (form.querySelector('#ClassificationNumberIdentityList') || {}).value);
        const folderOk = !reqFolder || !!((form.querySelector('#FolderNumber') || {}).value);
        const retOk = !!((form.querySelector('#RetentionPeriod') || {}).value);
        return clsOk && folderOk && retOk;
      }, 6000, 150);

      if (!ready) {
        return reply(false, '已選「單位檔案室(存查)」，但分類號／案次號／保存年限尚未自動帶入，請確認後手動按「送出」');
      }

      // 4. 點擊「送出」
      await sleep(200);
      const saveBtn = form.closest('.form-box, .k-window')?.querySelector('a[data-speed-control="Save"]');
      if (!saveBtn) return reply(false, '找不到「送出」按鈕');
      saveBtn.click();
      reply(true, '已選「單位檔案室(存查)」並自動送出');
    } catch (err) {
      reply(false, String(err && err.message || err));
    } finally {
      busy = false;
    }
  });
})();
