/* User-created nodes are independent records, never scientific publications. */
(() => {
  'use strict';
  const validId = id => typeof id === 'string' && /^user-[0-9a-f-]{36}$/i.test(id);
  function valid(record, name = `${record?.node_id}.json`) {
    return record?.schema_version === 1 && record.kind === 'custom-node' && validId(record.node_id) &&
      name === `${record.node_id}.json` && typeof record.project_id === 'string' &&
      (record.parent_id == null || (typeof record.parent_id === 'string' && /^[a-z0-9][a-z0-9-]{0,119}$/i.test(record.parent_id) && record.parent_id !== record.node_id)) &&
      (!Object.hasOwn(record,'node_tags') || (!record.reference_to && ResearchWorkStatus.validTags(record.node_tags))) &&
      (!record.paste_id || (Number.isSafeInteger(record.paste_order) && record.paste_order>=0 &&
        (record.reference_to ? validId(record.reference_to) && record.reference_to!==record.node_id :
          Array.isArray(record.source_ids) && record.source_ids.every(id=>typeof id==='string') &&
          Array.isArray(record.source_links) && record.source_links.every(x=>x && typeof x.id==='string' && typeof x.path==='string') &&
          Object.keys(ResearchNodeEditor.snapshot(record)).every(k=>ResearchNodeEditor.validValue(k,record[k]))))) &&
      typeof record.title === 'string' && !!record.title.trim() && record.title.length <= 120 &&
      typeof record.intro === 'string' && record.intro.length <= 4000 &&
      Number.isInteger(record.revision) && record.revision > 0 &&
      typeof record.created_at === 'string' && Number.isFinite(Date.parse(record.created_at)) &&
      typeof record.updated_at === 'string' && Number.isFinite(Date.parse(record.updated_at));
  }
  function node(record) {
    return {id: record.node_id, parent: record.parent_id ?? null, title: record.title, intro: record.intro, summary: record.intro,
      status: null, evidence_type: '用户创建的节点', status_note: '用户自行记录的想法；未设置研究状态。',
      question: '', findings: [], next_actions: [], boundaries: [], source_ids: [], related_ids: [],
      last_reviewed: null, source_date: null, _custom: true, _createdAt: record.created_at,
      _customBase: {title: record.title, intro: record.intro},
      ...(record.node_tags ? {node_tags:record.node_tags} : {}),
      ...(record.paste_id && (record.reference_to ? {reference_to:record.reference_to} :
        {...ResearchNodeEditor.snapshot(record),status:record.status,source_ids:record.source_ids,
          source_links:record.source_links,pasted:true}))};
  }
  function create({store, projectTitle, parentTitle, canCreateChild, depthNotice, notify, afterCreate, restoreFocus}) {
    const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text !== undefined) e.textContent = text; return e; };
    const dialog = el('dialog', 'comment-dialog node-editor'); dialog.id = 'new-node-dialog'; dialog.setAttribute('aria-labelledby', 'new-node-heading');
    document.body.append(dialog);
    let draft = null, saving = false;
    const key = (id, parentId) => `research-atlas-new-node-draft-v1:${id}${parentId ? ':' + parentId : ''}`;
    const values = () => ({title: document.getElementById('new-node-title').value, intro: document.getElementById('new-node-intro').value});
    function feedback(text, state = 'unsaved') { const e = document.getElementById('new-node-state'); e.textContent = text; e.dataset.state = state; }
    function remember() {
      if (!draft) return;
      Object.assign(draft, values());
      try { sessionStorage.setItem(key(draft.project_id, draft.parent_id), JSON.stringify(draft)); draft.cached = true; }
      catch (_) { draft.cached = false; }
      feedback(draft.cached ? tr('尚未保存；关闭后可继续填写草稿。') : tr('尚未保存；本浏览器未能暂存草稿。'));
    }
    async function close(event) {
      if (saving) return;
      if (draft && !draft.cached && (draft.title || draft.intro) && !await globalThis.ResearchDismiss.confirm(
        tr('草稿无法暂存，关闭会丢失文字。仍要关闭？'), globalThis.ResearchDismiss.anchor(event), tr('关闭编辑'), {discardLabel:tr('放弃并关闭')})) return;
      dialog.close(); draft = null; restoreFocus();
    }
    function refreshPrompt() {
      const help = dialog.querySelector('#new-node-destination');
      if (help) help.textContent = store.ready ? tr('刷新或重建后会恢复已保存的节点。')
        : tr`${tr.folderPrompt()}刷新或重建后会恢复已保存的节点。`;
    }
    function open(projectId, parentId = null) {
      if (saving || !projectId || (parentId && !canCreateChild(parentId, projectId))) return;
      let warning;
      try { warning = depthNotice(parentId); }
      catch (error) { notify(error.message, {error:true}); return; }
      let cached;
      try { cached = JSON.parse(sessionStorage.getItem(key(projectId, parentId))); } catch (_) { /* Start with empty fields. */ }
      draft = cached && validId(cached.node_id) && cached.project_id === projectId && (cached.parent_id ?? null) === parentId && typeof cached.title === 'string' && typeof cached.intro === 'string'
        ? {...cached, cached: true} : {node_id: `user-${crypto.randomUUID()}`, project_id: projectId, parent_id: parentId, title: '', intro: '', created_at: new Date().toISOString(), cached: true};
      dialog.replaceChildren();
      const header = el('div', 'comment-dialog-header'), heading = el('h2', '', parentId ? tr('新建子分支') : tr('新建节点')); heading.id = 'new-node-heading';
      header.append(heading);
      const body = el('form', 'dialog-body'); body.id = 'new-node-form'; body.noValidate = true;
      body.append(el('p', 'comment-help', parentId ? tr`归入“${parentTitle(parentId)}”下，创建后可继续拖动调整。` : tr`${projectTitle(projectId)} · 新节点独立显示，创建后可拖动归类。`));
      if (warning) body.append(el('p', 'comment-help', warning));
      for (const [field, label] of [['title', tr('标题')], ['intro', tr('说明')]]) {
        const caption = el('label', 'comment-field-label', label); caption.htmlFor = `new-node-${field}`;
        const input = el(field === 'title' ? 'input' : 'textarea', field === 'title' ? 'node-title-input' : 'comment-body');
        input.id = caption.htmlFor; input.value = draft[field]; input.maxLength = field === 'title' ? 120 : 4000;
        if (field === 'title') ResearchFields.required(input, caption); else input.rows = 5;
        input.addEventListener('input', remember); body.append(caption, input);
      }
      const destination = el('p', 'comment-help'); destination.id = 'new-node-destination';
      body.append(destination);
      const footer = el('div', 'dialog-footer'), state = el('p', 'comment-save-state'); state.id = 'new-node-state'; state.setAttribute('role', 'status');
      const save = el('button', 'comment-primary', parentId ? tr('创建子分支') : tr('创建节点')); save.id = 'create-node-save'; save.type = 'submit'; save.setAttribute('form', body.id);
      footer.append(state, save); dialog.append(header, body, footer); refreshPrompt();
      body.addEventListener('submit', event => { event.preventDefault(); commit(); });
      if (!dialog.open) dialog.showModal(); document.getElementById('new-node-title').focus();
    }
    async function commit() {
      if (saving || !draft) return;
      if (!ResearchFields.check(document.getElementById('new-node-title'))) return;
      Object.assign(draft, values());
      if (draft.title.length > 120 || draft.intro.length > 4000) { feedback(tr('标题不能为空且最多 120 字；说明最多 4000 字。'), 'error'); return; }
      remember(); saving = true;
      dialog.querySelectorAll('button,input,textarea').forEach(e => { e.disabled = true; }); feedback(tr('正在保存……'));
      try {
        const saved = await store.saveCustomNode({kind: 'custom-node', node_id: draft.node_id, project_id: draft.project_id,
          ...(draft.parent_id ? {parent_id: draft.parent_id} : {}),
          title: draft.title.trim(), intro: draft.intro, created_at: draft.created_at}, () => {
          depthNotice(draft.parent_id);
          if (draft.parent_id && !canCreateChild(draft.parent_id, draft.project_id)) throw new Error(tr('父节点已移除或不能接收子分支，请关闭后重新选择父节点。'));
        });
        try { sessionStorage.removeItem(key(draft.project_id, draft.parent_id)); } catch (_) { /* File is saved. */ }
        dialog.close(); draft = null; afterCreate(saved.node_id, saved.parent_id);
      } catch (error) {
        feedback(tr`${error.name === 'AbortError' ? tr('已取消目录选择') : error.message}（尚未完成创建，草稿保留）`, 'error');
      } finally { saving = false; dialog.querySelectorAll('button,input,textarea').forEach(e => { e.disabled = false; }); }
    }
    globalThis.ResearchDismiss.bind(dialog, close);
    dialog.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); commit(); } });
    window.addEventListener('beforeunload', event => { if (saving || (draft && !draft.cached && (draft.title || draft.intro))) { event.preventDefault(); event.returnValue = ''; } });
    return {open, refreshPrompt, busy: () => saving};
  }
  globalThis.ResearchCustomNodes = {valid, node, create};
})();
