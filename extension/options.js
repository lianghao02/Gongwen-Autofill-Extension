/*
 * 設定中心前端邏輯（純本機 chrome.storage.local，零外部連線）
 * 採左側分類導航＋單組範本 Master-Detail 切換編輯，避免長頁面重複捲動。
 */
(function () {
  'use strict';
  const store = globalThis.GW_STORE;
  if (!store) return;

  const $ = (id) => document.getElementById(id);
  const signTabsEl = $('sign-tpl-tabs');
  const signListEl = $('sign-tpl-list');
  const letterTabsEl = $('letter-tpl-tabs');
  const letterListEl = $('letter-tpl-list');
  const saveMsgEl = $('save-msg');
  const saveBtnEl = $('btn-save');
  const navCountSignEl = $('nav-count-sign');
  const navCountLetterEl = $('nav-count-letter');
  const profilePreviewEl = $('profile-preview');

  const TAB_STORAGE_KEY = 'gwOptionsActiveTab';
  const VALID_TABS = ['sign', 'letter', 'print', 'ext', 'batch', 'profile'];
  const VAR_TOKENS = ['{民國年}', '{今日}', '{今日斜線}', '{單位}', '{職稱}'];
  const DECISION_LEVELS = store.DECISION_LEVELS || ['第一層決行', '第二層決行'];
  const SECOND_LEVEL_DELEGATION = store.SECOND_LEVEL_DELEGATION || '本案依分層負責規定授權業務主管決行';

  function renderLevelPickerHtml(curLevel, label) {
    const cur = String(curLevel || '').trim();
    const btns = DECISION_LEVELS.map((lv) => {
      const active = cur === lv;
      return `<button type="button" class="level-btn${active ? ' is-active' : ''}" data-level-pick="${lv}" aria-pressed="${active ? 'true' : 'false'}">${lv}</button>`;
    }).join('');
    return `<div class="level-field"><span>決行層級</span><div class="level-group" role="group" aria-label="${label}">${btns}</div></div>`;
  }

  let draftConfig = null;
  let isDirty = false;
  let activeTab = 'sign';
  const selectedIdByKind = { 簽: '', 函: '' };

  function setMsg(text, mode = 'ok') {
    saveMsgEl.textContent = text;
    saveMsgEl.classList.toggle('err', mode === 'err');
    saveMsgEl.classList.toggle('dirty', mode === 'dirty');
  }

  function markDirty(hintText) {
    isDirty = true;
    saveBtnEl.classList.add('is-dirty');
    setMsg(hintText || '● 有尚未儲存的變更（按右上角或 Ctrl+S 儲存）', 'dirty');
  }

  function clearDirty(okText) {
    isDirty = false;
    saveBtnEl.classList.remove('is-dirty');
    setMsg(okText || '就緒', 'ok');
  }

  function switchTab(tabName) {
    const next = VALID_TABS.includes(tabName) ? tabName : 'sign';
    activeTab = next;
    document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
      const on = btn.dataset.tab === next;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    VALID_TABS.forEach((t) => {
      const panel = $(`panel-${t}`);
      if (panel) panel.hidden = t !== next;
    });
    try {
      sessionStorage.setItem(TAB_STORAGE_KEY, next);
    } catch (_) {}
  }

  function insertAtCursor(el, token) {
    if (!el) return;
    const start = typeof el.selectionStart === 'number' ? el.selectionStart : el.value.length;
    const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : el.value.length;
    el.value = el.value.slice(0, start) + token + el.value.slice(end);
    const nextPos = start + token.length;
    el.focus();
    if (typeof el.setSelectionRange === 'function') {
      el.setSelectionRange(nextPos, nextPos);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function updateBodyPreview(card) {
    card.querySelector('.preview pre').textContent = store.renderTemplateText(card.querySelector('textarea[data-k="body"]').value, {
      unit: $('prof-unit').value, title: $('prof-title').value,
    }) || '尚未填寫內文';
  }

  function updateProfilePreview() {
    if (!profilePreviewEl) return;
    const unit = $('prof-unit').value.trim() || '（未填單位）';
    const title = $('prof-title').value.trim() || '（未填職稱）';
    const sample = store.renderTemplateText(
      '變數預覽：{民國年}年｜{今日}｜{今日斜線}｜{單位} {職稱}',
      { unit, title }
    );
    profilePreviewEl.textContent = sample;
    document.querySelectorAll('.preview[open]').forEach(el => updateBodyPreview(el.closest('.editor-box')));
  }

  function makeNewTemplate(docKind, count) {
    if (docKind === '簽') {
      return store.normalizeTemplate({
        id: `tpl-sign-${Date.now()}-${count}`,
        label: `新簽範本 ${count}`,
        docKind: '簽',
        fileYear: '',
        fileClass: '',
        keepYears: '3',
        level: '第一層決行',
        body: '',
      }, count);
    }
    return store.normalizeTemplate({
      id: `tpl-letter-${Date.now()}-${count}`,
      label: `新函範本 ${count}`,
      docKind: '函',
      fileYear: '',
      fileClass: '',
      keepYears: '5',
      level: '第一層決行',
      recipientsTo: '',
      recipientsCc: '',
      attachmentDesc: '',
      body: '',
    }, count);
  }

  function hasAnyDocNo(docNo) {
    if (!docNo || typeof docNo !== 'object') return false;
    return ['agency', 'word', 'year', 'number', 'subNo'].some((k) => String(docNo[k] || '').trim() !== '');
  }

  function filterPills(kind) {
    const key = kind === '簽' ? 'sign' : 'letter';
    const query = $(key + '-search').value.trim().toLowerCase();
    const pills = $(key + '-tpl-tabs').querySelectorAll('.tpl-pill');
    const group = draftConfig.templates.filter(t => t.docKind === kind);
    let count = 0;
    pills.forEach((pill, i) => {
      const t = group[i];
      pill.hidden = ![t.label, t.newDocKeyword].some(value => (value || '').toLowerCase().includes(query));
      pill.draggable = !query && pills.length > 1;
      if (!pill.hidden) count++;
    });
    $(key + '-tpl-tabs').hidden = count === 0;
    $(key + '-matches').textContent = query
      ? `找到 ${count} 組，點選範本切換編輯` : (pills.length > 1 ? '可拖曳排序，或使用前移、後移' : '');
  }

  function renderGroup(tabsEl, container, docKind) {
    tabsEl.innerHTML = '';
    container.innerHTML = '';

    const all = (draftConfig && draftConfig.templates) || [];
    const groupIndices = [];
    all.forEach((t, i) => {
      const match = docKind === '簽' ? t.docKind === '簽' : t.docKind !== '簽';
      if (match) groupIndices.push(i);
    });

    if (docKind === '簽') {
      navCountSignEl.textContent = String(groupIndices.length);
    } else {
      navCountLetterEl.textContent = String(groupIndices.length);
    }

    if (!groupIndices.length) {
      tabsEl.hidden = true;
      filterPills(docKind);
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const msg = document.createElement('div');
      msg.textContent = `目前尚未建立「${docKind === '簽' ? '簽' : '函'}」範本。`;
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'btn pri sm';
      addBtn.textContent = `＋ 建立第一組「${docKind === '簽' ? '簽' : '函'}」範本`;
      addBtn.addEventListener('click', () => addTemplate(docKind));
      empty.appendChild(msg);
      empty.appendChild(addBtn);
      container.appendChild(empty);
      return;
    }

    tabsEl.hidden = false;

    // 決定目前選中的範本（若原 ID 不存在則回到第 1 筆）
    let activePos = groupIndices.findIndex((gi) => all[gi].id === selectedIdByKind[docKind]);
    if (activePos < 0) activePos = 0;
    const activeGlobalIdx = groupIndices[activePos];
    const tpl = all[activeGlobalIdx];
    selectedIdByKind[docKind] = tpl.id;

    // 僅接受同一組按鈕發起的拖曳，另一文別的範本位置不變。
    let from = null;
    groupIndices.forEach((gi, pos) => {
      const item = all[gi];
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `tpl-pill${pos === activePos ? ' is-active' : ''}`;
      pill.setAttribute('aria-pressed', pos === activePos ? 'true' : 'false');
      pill.dataset.tplId = item.id;
      const idxSpan = document.createElement('span');
      idxSpan.className = 'tpl-pill-idx';
      idxSpan.textContent = `${item.isDefault ? '★ ' : ''}#${pos + 1}`;
      const nameSpan = document.createElement('span');
      nameSpan.className = 'tpl-pill-name';
      nameSpan.textContent = item.label || '未命名範本';
      pill.appendChild(idxSpan);
      pill.appendChild(nameSpan);
      pill.addEventListener('click', () => {
        selectedIdByKind[docKind] = item.id;
        renderGroup(tabsEl, container, docKind);
      });
      pill.addEventListener('dragstart', e => {
        if (!pill.draggable) return e.preventDefault();
        from = pos;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(pos + 1));
      });
      pill.addEventListener('dragover', e => {
        if (from === null || from === pos) return;
        e.preventDefault();
        pill.classList.add('drop-target');
      });
      pill.addEventListener('dragleave', () => pill.classList.remove('drop-target'));
      pill.addEventListener('dragend', () => {
        from = null;
        tabsEl.querySelectorAll('.drop-target').forEach(p => p.classList.remove('drop-target'));
      });
      pill.addEventListener('drop', e => {
        if (from === null || from === pos) return;
        e.preventDefault();
        const ordered = groupIndices.map(i => all[i]);
        ordered.splice(pos, 0, ordered.splice(from, 1)[0]);
        groupIndices.forEach((i, j) => { all[i] = ordered[j]; });
        renderGroup(tabsEl, container, docKind);
        markDirty();
      });
      tabsEl.appendChild(pill);
    });

    filterPills(docKind);

    // 渲染單一範本編輯卡
    const card = document.createElement('div');
    card.className = 'editor-box';

    const varChipsHtml = VAR_TOKENS.map(
      (tok) => `<button type="button" class="var-chip" data-insert-body="${tok}">＋ ${tok}</button>`
    ).join('');

    const editorBarHtml = `
      <div class="editor-bar">
        <div class="editor-title">
          <span class="badge">${docKind === '簽' ? `簽 #${activePos + 1}` : `函 #${activePos + 1}`}</span>
          <span class="editor-name"></span>
        </div>
        <div class="row-act">
          <button type="button" class="btn sm" data-act="up" ${activePos === 0 ? 'disabled' : ''} title="往前移一格">← 前移</button>
          <button type="button" class="btn sm" data-act="down" ${activePos === groupIndices.length - 1 ? 'disabled' : ''} title="往後移一格">後移 →</button>
          <button type="button" class="btn sm" data-act="dup">複製</button>
          <button type="button" class="btn sm danger" data-act="del">刪除</button>
        </div>
      </div>
    `;

    if (docKind === '簽') {
      card.innerHTML = `
        ${editorBarHtml}
        <div class="grid-sign-top">
          <label class="f">範本名稱<input type="text" data-k="label"></label>
          ${renderLevelPickerHtml(tpl.level, '簽決行層級')}
          <label class="f">檔號年度<input type="text" data-k="fileYear" placeholder="留空今年"></label>
          <label class="f">分類號<input type="text" data-k="fileClass" placeholder="例如：210299"></label>
          <label class="f">案次號<input type="text" data-k="caseNo" placeholder="選填"></label>
          <label class="f">保存年限<input type="text" data-k="keepYears" placeholder="例如：3"></label>
        </div>
        <label class="f">
          <span class="f-head">
            <span>簽內文（寫入前會先清空原預設字再貼上）</span>
            <span class="var-chips">${varChipsHtml}</span>
          </span>
          <textarea data-k="body" placeholder="輸入簽的常用內文，點右上角可快速插入變數"></textarea>
        </label>
      `;
    } else {
      const docNoFilled = hasAnyDocNo(tpl.docNo);
      card.innerHTML = `
        ${editorBarHtml}
        <div class="grid-letter-1">
          <label class="f">範本名稱<input type="text" data-k="label"></label>
          ${renderLevelPickerHtml(tpl.level, '函決行層級')}
          <label class="f">分層負責（函專用，第二層自動帶入）<input type="text" data-k="delegation" placeholder="第一層留空；選第二層自動帶入"></label>
        </div>
        <div class="grid-letter-2">
          <label class="f">檔號年度<input type="text" data-k="fileYear" placeholder="留空今年"></label>
          <label class="f">分類號<input type="text" data-k="fileClass" placeholder="例如：210299"></label>
          <label class="f">案次號<input type="text" data-k="caseNo" placeholder="選填"></label>
          <label class="f">保存年限<input type="text" data-k="keepYears" placeholder="例如：5"></label>
          <label class="f">附件說明（選填）<input type="text" data-k="attachmentDesc" placeholder="例如：如說明"></label>
        </div>
        <div class="grid-2">
          <label class="f">正本受文者（頓號分隔）<input type="text" data-k="recipientsTo" placeholder="例如：本局各分局、各直屬隊"></label>
          <label class="f">副本受文者（頓號分隔）<input type="text" data-k="recipientsCc" placeholder="留空略過"></label>
        </div>
        <div class="opt-group">
          <div class="opt-group-head">
            <span>發文字號（年度與文號依本案帶入）</span>
            <span class="fold-tag${docNoFilled ? ' has-val' : ''}" data-docno-tag>${docNoFilled ? '已填寫' : '選填'}</span>
          </div>
          <div class="grid-5">
            <label class="f">發文機關<input type="text" data-dk="agency" placeholder="留空維持原值"></label>
            <label class="f">發文字<input type="text" data-dk="word" placeholder="選填"></label>
            <label class="f">支號<input type="text" data-dk="subNo" placeholder="選填"></label>
          </div>
        </div>
        <label class="f">
          <span class="f-head">
            <span>函內文（寫入前會先清空原預設字再貼上）</span>
            <span class="var-chips">${varChipsHtml}</span>
          </span>
          <textarea data-k="body" class="compact-ta" placeholder="輸入函的常用內文，點右上角可快速插入變數"></textarea>
        </label>
      `;
    }

    card.querySelector('.editor-bar').insertAdjacentHTML('afterend', `
      <div class="grid-2">
        <label class="f">創簽稿樣板關鍵字<input type="text" data-k="newDocKeyword" maxlength="60" placeholder="留空以文別搜尋"></label>
        <label><input type="checkbox" data-default> 設為本組預設範本</label>
      </div>`);
    const defaultBox = card.querySelector('[data-default]');
    defaultBox.checked = tpl.isDefault;
    defaultBox.addEventListener('change', () => {
      for (const index of groupIndices) all[index].isDefault = defaultBox.checked && index === activeGlobalIdx;
      renderGroup(tabsEl, container, docKind);
      markDirty();
    });
    const nameLabelEl = card.querySelector('.editor-name');
    nameLabelEl.textContent = tpl.label || '未命名範本';

    card.querySelectorAll('[data-k]').forEach((el) => {
      el.value = tpl[el.dataset.k] || '';
      el.addEventListener('input', () => {
        tpl[el.dataset.k] = el.value;
        if (['label', 'newDocKeyword'].includes(el.dataset.k)) filterPills(docKind);
        if (el.dataset.k === 'label') {
          const display = el.value || '未命名範本';
          nameLabelEl.textContent = display;
          const activePill = tabsEl.querySelector('.tpl-pill.is-active .tpl-pill-name');
          if (activePill) activePill.textContent = display;
        }
        markDirty();
      });
    });

    const levelBtns = [...card.querySelectorAll('[data-level-pick]')];
    const delegationInput = card.querySelector('input[data-k="delegation"]');
    levelBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextVal = String(tpl.level || '').trim() === btn.dataset.levelPick ? '' : btn.dataset.levelPick;
        tpl.level = nextVal;
        levelBtns.forEach((b) => {
          const active = b.dataset.levelPick === nextVal;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        if (docKind !== '簽') {
          const nextDeleg = nextVal === '第二層決行' ? SECOND_LEVEL_DELEGATION : '';
          tpl.delegation = nextDeleg;
          if (delegationInput) delegationInput.value = nextDeleg;
        }
        markDirty();
      });
    });

    card.querySelectorAll('[data-dk]').forEach((el) => {
      el.value = (tpl.docNo && tpl.docNo[el.dataset.dk]) || '';
      el.addEventListener('input', () => {
        tpl.docNo = tpl.docNo || {};
        tpl.docNo[el.dataset.dk] = el.value;
        const tag = card.querySelector('[data-docno-tag]');
        if (tag) {
          const filled = hasAnyDocNo(tpl.docNo);
          tag.textContent = filled ? '已填寫' : '選填';
          tag.classList.toggle('has-val', filled);
        }
        markDirty();
      });
    });

    const bodyTa = card.querySelector('textarea[data-k="body"]');
    card.querySelectorAll('[data-insert-body]').forEach((btn) => {
      btn.addEventListener('click', () => insertAtCursor(bodyTa, btn.dataset.insertBody));
    });

    card.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.act;
        if (act === 'up' && activePos > 0) {
          const prevIdx = groupIndices[activePos - 1];
          [all[prevIdx], all[activeGlobalIdx]] = [all[activeGlobalIdx], all[prevIdx]];
        } else if (act === 'down' && activePos < groupIndices.length - 1) {
          const nextIdx = groupIndices[activePos + 1];
          [all[nextIdx], all[activeGlobalIdx]] = [all[activeGlobalIdx], all[nextIdx]];
        } else if (act === 'dup') {
          const copy = JSON.parse(JSON.stringify(tpl));
          if (all.length >= store.MAX_TEMPLATES) return window.alert('範本已達 200 組上限。');
          copy.isDefault = false;
          copy.id = `tpl-${Date.now()}`;
          copy.label = `${tpl.label}（複本）`;
          all.splice(activeGlobalIdx + 1, 0, copy);
          selectedIdByKind[docKind] = copy.id;
        } else if (act === 'del') {
          if (!window.confirm(`確定要刪除範本「${tpl.label || '未命名範本'}」嗎？`)) return;
          all.splice(activeGlobalIdx, 1);
          selectedIdByKind[docKind] = '';
        }
        renderTemplates();
        markDirty('● 已調整範本順序／內容（請記得按「儲存所有設定」）');
      });
    });

    card.insertAdjacentHTML('beforeend', '<details class="preview"><summary>預覽代入變數後的內文</summary><pre></pre></details>');
    const preview = card.querySelector('.preview');
    const update = () => { if (preview.open) updateBodyPreview(card); };
    preview.addEventListener('toggle', update);
    bodyTa.addEventListener('input', update);
    container.appendChild(card);
  }

  function renderTemplates() {
    renderGroup(signTabsEl, signListEl, '簽');
    renderGroup(letterTabsEl, letterListEl, '函');
  }

  function addTemplate(docKind) {
    if (!draftConfig) return;
    if (draftConfig.templates.length >= store.MAX_TEMPLATES) return window.alert('範本已達 200 組上限。');
    const cnt = draftConfig.templates.filter((t) => (docKind === '簽' ? t.docKind === '簽' : t.docKind !== '簽')).length + 1;
    const item = makeNewTemplate(docKind, cnt);
    $(docKind === '簽' ? 'sign-search' : 'letter-search').value = '';
    draftConfig.templates.push(item);
    selectedIdByKind[docKind] = item.id;
    renderTemplates();
    markDirty(`● 已新增「${docKind === '簽' ? '簽' : '函'}」範本（請填寫後按儲存）`);
    const container = docKind === '簽' ? signListEl : letterListEl;
    const nameInput = container && container.querySelector('input[data-k="label"]');
    if (nameInput) {
      nameInput.focus();
      if (typeof nameInput.select === 'function') nameInput.select();
    }
  }

  function updateSamples() {
    $('rule-preview').textContent = '目前規則 · ' + store.printRule($('print-duplex-mode').value);
    const style = store.panelStyle(readPanelPrefs());
    Object.assign($('display-sample').style, style);
  }

  function readPanelPrefs() {
    return { fontSize: $('panel-size').value, width: $('panel-width').value };
  }

  function renderAll() {
    $('panel-size').value = draftConfig.panelPrefs.fontSize;
    $('panel-width').value = draftConfig.panelPrefs.width;
    $('prof-unit').value = (draftConfig.profile && draftConfig.profile.unit) || '';
    $('prof-title').value = (draftConfig.profile && draftConfig.profile.title) || '';
    const pp = draftConfig.printPrefs || {};
    $('print-keyword').value = pp.printerKeyword || '';
    $('print-duplex-mode').value = pp.duplexMode || 'auto';
    $('print-auto').checked = pp.autoPrint !== false;
    const ext = draftConfig.extensionPrefs || {};
    $('ext-monitor').value = ext.monitorItemKeyword || '';
    $('ext-reason-code').value = ext.reasonCode || 'ReasonsZ';
    $('ext-days').value = String(ext.defaultDays != null ? ext.defaultDays : 0);
    $('ext-reasons').value = (ext.reasons || []).join('\n');
    const bp = draftConfig.batchPrefs || store.normalizeBatchPrefs(null);
    $('batch-exec-mode').value = bp.executionMode || 'semi-auto';
    $('batch-on-error').value = bp.onError || 'pause';
    $('batch-print-target').value = bp.defaultPrintTarget || '函稿';
    $('batch-auto-fill').checked = bp.autoFillDoc !== false;
    $('batch-confirm-print').checked = bp.confirmBeforeBatchPrint !== false;
    $('batch-grid-helper').checked = bp.showGridHelperColumn !== false;
    $('batch-archive-type').value = bp.archiveDecisionType || '';
    $('batch-archive-store-note').value = bp.archiveStoreNote || '如擬';
    $('batch-archive-unit').value = bp.archiveDecisionUnit || '';
    $('batch-archive-user').value = bp.archiveDecisionUser || '';
    $('batch-archive-qty').value = bp.archiveQuantity != null ? String(bp.archiveQuantity) : '1';
    updateSamples();
    updateProfilePreview();
    renderTemplates();
  }

  function collectDraft() {
    const base = draftConfig || store.getConfig();
    return store.normalizeConfig({
      ...base,
      panelPrefs: readPanelPrefs(),
      profile: {
        ...(base.profile || {}),
        unit: $('prof-unit').value,
        title: $('prof-title').value,
      },
      printPrefs: {
        ...(base.printPrefs || {}),
        printerKeyword: $('print-keyword').value,
        duplexMode: $('print-duplex-mode').value,
        duplex: $('print-duplex-mode').value !== 'simplex',
        autoPrint: $('print-auto').checked,
      },
      extensionPrefs: {
        ...(base.extensionPrefs || {}),
        monitorItemKeyword: $('ext-monitor').value,
        reasonCode: $('ext-reason-code').value,
        defaultDays: Number($('ext-days').value),
        reasons: $('ext-reasons').value.split(/\r?\n/),
      },
      batchPrefs: {
        ...(base.batchPrefs || {}),
        executionMode: $('batch-exec-mode').value,
        onError: $('batch-on-error').value,
        defaultPrintTarget: $('batch-print-target').value,
        autoFillDoc: $('batch-auto-fill').checked,
        confirmBeforeBatchPrint: $('batch-confirm-print').checked,
        showGridHelperColumn: $('batch-grid-helper').checked,
        archiveDecisionType: $('batch-archive-type').value,
        archiveStoreNote: $('batch-archive-store-note').value,
        archiveDecisionUnit: $('batch-archive-unit').value,
        archiveDecisionUser: $('batch-archive-user').value,
        archiveQuantity: $('batch-archive-qty').value.trim(),
      },
    });
  }

  let hasExternalUpdate = false;

  async function saveAll() {
    if (!draftConfig) return;
    const rawDays = Number($('ext-days').value);
    if (!$('ext-days').validity.valid || !Number.isInteger(rawDays) || rawDays < 0 || rawDays > 180) {
      setMsg('✗ 自訂限辦天數請輸入 0～180 之間的整數。', 'err');
      return;
    }
    if (hasExternalUpdate) {
      const ok = window.confirm('其他分頁（例如公文編輯頁）剛更新過設定或新增了範本，直接儲存會以本頁草稿覆蓋。\n確定要以本頁內容儲存嗎？（按取消可先匯出備份或重新整理）');
      if (!ok) return;
    }
    try {
      draftConfig = await store.saveConfig(collectDraft());
      hasExternalUpdate = false;
      renderAll();
      clearDirty(`✓ 已儲存（共 ${draftConfig.templates.length} 組範本，已即時同步至公文系統）`);
    } catch (err) {
      setMsg(`✗ 儲存失敗：${err.message}`, 'err');
    }
  }

  // 左側導航切換
  document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  $('btn-guard-info').addEventListener('click', () => switchTab('profile'));

  // 靜態表單欄位變更偵測
  ['prof-unit', 'prof-title', 'print-keyword', 'ext-monitor', 'ext-days', 'ext-reasons',
    'batch-archive-unit', 'batch-archive-user', 'batch-archive-qty'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('input', () => {
      if (id === 'prof-unit' || id === 'prof-title') updateProfilePreview();
      markDirty();
    });
  });
  ['print-duplex-mode', 'print-auto', 'ext-reason-code', 'panel-size', 'panel-width',
    'batch-exec-mode', 'batch-on-error', 'batch-print-target', 'batch-auto-fill', 'batch-confirm-print',
    'batch-grid-helper', 'batch-archive-type', 'batch-archive-store-note'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('change', () => { updateSamples(); markDirty(); });
  });

  // 專案管制申請工作事項插入變數按鈕
  document.querySelectorAll('[data-insert-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      insertAtCursor($(btn.dataset.insertTarget), btn.dataset.token || '');
    });
  });

  for (const [key, kind] of [['sign', '簽'], ['letter', '函']]) {
    $(key + '-search').addEventListener('input', () => { if (draftConfig) filterPills(kind); });
  }

  $('btn-add-sign').addEventListener('click', () => addTemplate('簽'));
  $('btn-add-letter').addEventListener('click', () => addTemplate('函'));
  saveBtnEl.addEventListener('click', saveAll);

  // Ctrl+S / Cmd+S 快速儲存
  document.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
      ev.preventDefault();
      saveAll();
    }
  });

  function formatLocalDate() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function showLastExport(date) {
    $('last-export').textContent = date ? '上次要求下載備份 · ' + date + '（請確認檔案已保存）' : '尚無本機匯出時間紀錄';
  }
  try { showLastExport(localStorage.getItem('gwLastExport')); } catch (_) { showLastExport(); }

  $('btn-export').addEventListener('click', () => {
    if (!draftConfig) return;
    const data = collectDraft();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gongwen-templates-backup-${formatLocalDate()}.json`;
    a.click();
    const date = new Date().toLocaleString('zh-TW');
    showLastExport(date);
    try { localStorage.setItem('gwLastExport', date); } catch (_) {}
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (isDirty) {
      setMsg('✓ 已匯出備份（仍有尚未儲存的變更，記得按儲存）', 'dirty');
    } else {
      setMsg('✓ 已匯出純本機設定備份 JSON', 'ok');
    }
  });

  $('btn-import').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setMsg('✗ 匯入失敗：設定檔大小超過 1 MB 上限。', 'err');
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const check = store.validateImportConfig(parsed);
      if (!check.ok) {
        setMsg(`✗ 匯入失敗：${check.error}`, 'err');
        return;
      }
      if (check.isPartial) {
        if (!window.confirm('這份檔案不含範本清單，將僅更新對應的偏好設定並保留您目前的全部範本，確定匯入嗎？')) return;
        draftConfig = await store.patchConfig((latest) => ({
          ...latest,
          panelPrefs: { ...latest.panelPrefs, ...parsed.panelPrefs },
          profile: parsed.profile ? { ...(latest.profile || {}), ...parsed.profile } : latest.profile,
          printPrefs: parsed.printPrefs ? store.mergePrintPrefs(latest.printPrefs, parsed.printPrefs) : latest.printPrefs,
          extensionPrefs: parsed.extensionPrefs ? { ...(latest.extensionPrefs || {}), ...parsed.extensionPrefs } : latest.extensionPrefs,
          batchPrefs: parsed.batchPrefs ? store.normalizeBatchPrefs({ ...(latest.batchPrefs || {}), ...parsed.batchPrefs }) : latest.batchPrefs,
        }));
      } else {
        const cnt = parsed.templates.length;
        if (!window.confirm(`確定要匯入這份備份檔（含 ${cnt} 組範本）並覆蓋現有設定嗎？`)) return;
        draftConfig = await store.saveConfig(parsed);
      }
      hasExternalUpdate = false;
      selectedIdByKind['簽'] = '';
      selectedIdByKind['函'] = '';
      renderAll();
      clearDirty(`✓ 已匯入並儲存（共 ${draftConfig.templates.length} 組範本）`);
    } catch (err) {
      setMsg(`✗ 匯入失敗：JSON 格式不正確（${err.message}）`, 'err');
    }
  });

  $('reset-one').addEventListener('click', () => {
    if (!draftConfig) return;
    const section = $('reset-section');
    const key = section.value;
    const warning = key === 'printPrefs' ? '預設會開啟自動送印。' : '';
    if (!window.confirm(`還原「${section.selectedOptions[0].textContent}」並替換此分類的草稿？${warning}按儲存後生效。`)) return;
    const defaults = store.normalizeConfig(null);
    if (key === '簽' || key === '函') {
      const keep = draftConfig.templates.filter(t => t.docKind !== key);
      const reset = defaults.templates.filter(t => t.docKind === key);
      if (keep.length + reset.length > store.MAX_TEMPLATES) return setMsg('還原後會超過範本上限。', 'err');
      draftConfig.templates = keep.concat(reset);
      selectedIdByKind[key] = '';
      $(key === '簽' ? 'sign-search' : 'letter-search').value = '';
      renderTemplates();
    } else {
      // 僅重設指定的輸入欄，避免其他分類未儲存的內容被正規化或覆寫。
      const fields = {
        panelPrefs: { 'panel-size': 'fontSize', 'panel-width': 'width' },
        profile: { 'prof-unit': 'unit', 'prof-title': 'title' },
        printPrefs: { 'print-keyword': 'printerKeyword', 'print-duplex-mode': 'duplexMode', 'print-auto': 'autoPrint' },
        extensionPrefs: { 'ext-monitor': 'monitorItemKeyword', 'ext-days': 'defaultDays',
          'ext-reasons': 'reasons', 'ext-reason-code': 'reasonCode' },
        batchPrefs: { 'batch-exec-mode': 'executionMode', 'batch-on-error': 'onError', 'batch-print-target': 'defaultPrintTarget',
          'batch-auto-fill': 'autoFillDoc', 'batch-confirm-print': 'confirmBeforeBatchPrint',
          'batch-grid-helper': 'showGridHelperColumn', 'batch-archive-type': 'archiveDecisionType',
          'batch-archive-store-note': 'archiveStoreNote', 'batch-archive-unit': 'archiveDecisionUnit',
        'batch-archive-user': 'archiveDecisionUser', 'batch-archive-qty': 'archiveQuantity' },
      };
      draftConfig[key] = defaults[key];
      for (const [id, field] of Object.entries(fields[key])) {
        const value = defaults[key][field];
        if ($(id).type === 'checkbox') $(id).checked = value;
        else $(id).value = Array.isArray(value) ? value.join('\n') : value;
      }
      updateProfilePreview();
      updateSamples();
    }
    markDirty(`已還原「${section.selectedOptions[0].textContent}」草稿，請核對後儲存。`);
  });

  $('btn-reset').addEventListener('click', async () => {
    if (!draftConfig) return;
    if (!window.confirm('確定要重設全部設定並開啟預設的自動送印？您目前的自訂範本將被覆蓋（建議先匯出備份）。')) return;
    try {
      draftConfig = await store.saveConfig(store.normalizeConfig(null));
      hasExternalUpdate = false;
      selectedIdByKind['簽'] = '';
      selectedIdByKind['函'] = '';
      renderAll();
      clearDirty('✓ 已重設為預設範例設定');
    } catch (err) {
      setMsg(`✗ 重設失敗：${err.message}`, 'err');
    }
  });

  // 未儲存離開防呆提醒
  window.addEventListener('beforeunload', (ev) => {
    if (!isDirty) return;
    ev.preventDefault();
    ev.returnValue = '';
  });

  // 跨分頁同步：本頁無未存變更時自動更新；若有未存變更則標記衝突提醒，避免存檔靜默蓋掉他頁新範本
  globalThis.addEventListener('gw-config-changed', () => {
    if (isDirty) {
      hasExternalUpdate = true;
      setMsg('⚠ 其他分頁剛更新過設定（例如公文頁新存範本），請確認後再儲存或先匯出備份。', 'dirty');
      return;
    }
    draftConfig = JSON.parse(JSON.stringify(store.getConfig()));
    renderAll();
  });

  // 初始載入
  try {
    const savedTab = sessionStorage.getItem(TAB_STORAGE_KEY);
    if (savedTab && VALID_TABS.includes(savedTab)) activeTab = savedTab;
  } catch (_) {}
  switchTab(activeTab);

  store.ready.then(() => {
    draftConfig = JSON.parse(JSON.stringify(store.getConfig()));
    renderAll();
    clearDirty('就緒');
  });
})();
