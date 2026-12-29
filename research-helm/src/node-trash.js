/* Moving to Trash is reversible. Only Storage can clear a branch permanently. */
(() => {
  'use strict';
  const {workspaceLabel} = document.documentElement.dataset;
  const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,119}$/i.test(value);
  const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
  function valid(record, name = `${record?.project_id}.json`) {
    const purged = record?.purged_node_ids;
    if (purged !== undefined && (!Array.isArray(purged) || !purged.every(n => id(n) && n !== record.project_id) ||
        new Set(purged).size !== purged.length)) return false;
    const retired = new Set(purged);
    return record?.schema_version === 1 && record.kind === 'node-trash' && id(record.project_id) && name === `${record.project_id}.json` &&
      Number.isInteger(record.revision) && record.revision > 0 && date(record.updated_at) && Array.isArray(record.entries) &&
      new Set(record.entries.map(e => e?.id)).size === record.entries.length && record.entries.every(e =>
        e && id(e.id) && id(e.node_id) && typeof e.title === 'string' && date(e.deleted_at) && Array.isArray(e.node_ids) &&
        e.node_ids.includes(e.node_id) && e.node_ids.every(n => id(n) && n !== record.project_id && !retired.has(n)) && new Set(e.node_ids).size === e.node_ids.length);
  }
  function create({store, nodes, ownerOf, branch, isDeleted, recordChange, markChangeUndone, projectTrash = [], restoreProject, previewBranch}) {
    const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text !== undefined) e.textContent = text; return e; };
    const button = (text, cls, action) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = action; return b; };
    const dialog = el('dialog', 'comment-dialog'); dialog.id = 'node-trash-dialog'; dialog.setAttribute('aria-labelledby', 'node-trash-heading'); document.body.append(dialog);
    let saving = false, mode = 'list', pending = null;
    const trigger = button(tr('回收站'), 'text-button', () => open()); trigger.id = 'open-node-trash'; document.querySelector('.topbar-right').prepend(trigger);
    const recordFor = project => store.nodeTrash.find(r => r.project_id === project) || null;
    async function restoreEntry(project, id) {
      if (!store.ready) throw new Error(tr`请先连接${tr.brand()}目录。`);
      await store.refresh();
      const record = recordFor(project);
      const entry = record?.entries.find(row => row.id === id);
      if (!entry) throw new Error(tr('这批节点已经恢复，或回收站记录已更新。'));
      if (!nodes.has(entry.node_id)) throw new Error(tr('原节点文件或项目摘要当前未载入，请先连接原目录或恢复原材料'));
      await store.saveNodeTrash(project, record.entries.filter(row => row.id !== id), record);
      return markChangeUndone(row => row.kind === 'trash' && row.project === project && row.data.trashId === id,
        {data: {trashId: id, entry}});
    }
    async function redoEntry({project, nodeId, data}) {
      if (!store.ready) throw new Error(tr`请先连接${tr.brand()}目录。`);
      const entry = data.entry;
      if (!entry || entry.id !== data.trashId || entry.node_id !== nodeId) {
        throw new Error(tr('这条旧记录缺少原移除范围，无法重做。'));
      }
      await store.refresh();
      const record = recordFor(project);
      if (!canDelete(nodeId) || ownerOf(nodeId) !== project || record?.entries.some(row => row.id === entry.id)) {
        throw new Error(tr('节点已移入回收站或已不存在，请检查后重试。'));
      }
      const currentIds = branch(nodeId);
      const originalIds = new Set(entry.node_ids);
      if (currentIds.length !== originalIds.size || currentIds.some(id => !originalIds.has(id))) {
        throw new Error(tr('节点分支已变化，请重新选择要移入回收站的分支。'));
      }
      await store.saveNodeTrash(project,
        [...(record?.entries || []), {...entry, deleted_at: new Date().toISOString()}], record);
    }
    const canDelete = nodeId => nodes.has(nodeId) && ownerOf(nodeId) !== nodeId && !isDeleted(nodeId);
    function feedback(text, error = false) { const state = document.getElementById('node-trash-state'); state.textContent = text; state.dataset.state = error ? 'error' : 'saved'; }
    function close() {
      if (saving) return;
      const control = pending?.control;
      dialog.close(); pending = null;
      (control?.isConnected ? control : trigger).focus({preventScroll: true});
    }
    function shell(title) {
      dialog.replaceChildren();
      const header = el('div', 'comment-dialog-header'), heading = el('h2', '', title); heading.id = 'node-trash-heading';
      header.append(heading);
      const body = el('div', 'dialog-body'); body.id = 'node-trash-body';
      const footer = el('div', 'dialog-footer'), state = el('p', 'comment-save-state'); state.id = 'node-trash-state'; state.setAttribute('role', 'status'); footer.append(state);
      dialog.append(header, body, footer); return {body, footer};
    }
    function renderList() {
      const top = document.getElementById('node-trash-body')?.scrollTop || 0;
      const opened = new Set([...dialog.querySelectorAll('.trash-members[open]')].map(e => e.closest('.trash-entry').dataset.trashId));
      const focusEntry = document.activeElement?.closest('.trash-entry')?.dataset.trashId;
      const focusPurge = document.activeElement?.matches('.trash-purge');
      const focusRefresh = !!document.activeElement?.closest('#node-trash-body .comment-manager-controls');
      const {body} = shell(tr('回收站'));
      const controls = el('div', 'comment-manager-controls');
      controls.append(button(store.ready ? tr('刷新回收站') : tr('连接目录'), 'toolbar-button', async () => {
        await run(async () => { if (!store.ready) await store.connect(); else await store.refresh(); }, tr('已读取回收站。'));
      })); body.append(controls);
      body.append(el('p', 'comment-help', tr('恢复会将所选节点及同批子节点放回地图。节点内容、笔记、AI 任务和研究文件均保留。')));
      if (!store.ready) body.append(el('p', 'comment-help', tr.folderPrompt()));
      let count = projectTrash.length;
      if (count) body.append(el('h3','',tr('研究项目')));
      for (const project of [...projectTrash].reverse()) {
        const row=el('section','trash-entry project-trash-entry'); row.dataset.trashId=project.id;
        row.append(el('h4','',project.title),el('p','comment-help',project.entry.directory+' · '+
          new Date(project.deleted_at).toLocaleString('zh-CN',{hour12:false})));
        row.append(el('p','comment-help',project.folder_in_place
          ? tr('恢复时重新关联原位置的研究文件夹。') : tr('旧版已移入文件夹，恢复时会将其放回原位置。')));
        row.append(button(tr('恢复项目'),'toolbar-button trash-restore',async()=>{
          if (saving) return;
          try { await restoreProject(project.entry.base_id); }
          catch (error) { feedback(error.message,true); }
        }));
        body.append(row);
      }
      for (const record of store.nodeTrash) {
        if (!record.entries.length) continue;
        body.append(el('h3', '', nodes.get(record.project_id)?.title || record.project_id));
        for (const entry of [...record.entries].sort((a, b) => b.deleted_at.localeCompare(a.deleted_at))) {
          count++;
          const row = el('section', 'trash-entry'); row.dataset.trashId = entry.id;
          row.append(el('h4', '', entry.title), el('p', 'comment-help', tr`${entry.node_ids.length} 个节点 · ${new Date(entry.deleted_at).toLocaleString('zh-CN', {hour12: false})}`));
          const names = el('details', 'trash-members'); names.open = opened.has(entry.id); names.append(el('summary', '', tr('查看包含的节点')));
          const list = el('ul', ''); entry.node_ids.forEach(nodeId => list.append(el('li', '', nodes.get(nodeId)?.title || nodeId))); names.append(list); row.append(names);
          row.append(button(tr('恢复'), 'toolbar-button trash-restore', () => run(() => restoreEntry(record.project_id, entry.id),
            () => isDeleted(entry.node_id) ? tr('该批节点已恢复，上级仍在回收站；恢复上级后即可显示。') : tr('已恢复到地图。'))));
          if (previewBranch && nodes.has(record.project_id) && !projectTrash.some(p=>p.entry.base_id===record.project_id)) {
            row.append(button(tr('永久删除'), 'toolbar-button trash-purge', event => {
              if (saving || !event.isTrusted || !dialog.matches(':modal')) return;
              close();
              previewBranch(record.project_id, entry.id);
            }));
          }
          body.append(row);
        }
      }
      if (!count) body.append(el('p', 'comment-empty', store.ready ? tr('回收站为空。') : tr('连接目录后查看已删除节点。')));
      if (store.readIssues?.some(issue => issue.folder === 'trash')) feedback(tr('部分回收站文件无法读取，原文件已保留；请检查后刷新。'), true);
      body.scrollTop = top;
      if (dialog.open && (focusEntry || focusRefresh)) {
        const row = [...body.querySelectorAll('.trash-entry')].find(e => e.dataset.trashId === focusEntry);
        (row?.querySelector(focusPurge ? '.trash-purge' : '.trash-restore') || controls.querySelector('button')).focus({preventScroll: true});
      }
    }
    async function run(action, success, closeOnSuccess = false, origin = null) {
      if (saving) return;
      saving = true; dialog.querySelectorAll('button').forEach(b => { b.disabled = true; }); feedback(tr('正在保存……'));
      try {
        await action(); mode = 'list'; pending = null;
        if (closeOnSuccess) {
          dialog.close();
          if (origin) globalThis.ResearchDismiss.showNotice(success, origin, false);
          (document.querySelector('.tree-card.selected .node-content') || document.getElementById('map-viewport')).focus({preventScroll: true});
        } else { renderList(); feedback(typeof success === 'function' ? success() : success); }
      }
      catch (error) { feedback(tr`${error.name === 'AbortError' ? tr('已取消目录选择') : error.message}；未完成操作，可刷新后重试。`, true); }
      finally { saving = false; dialog.querySelectorAll('button').forEach(b => { b.disabled = false; }); }
    }
    function open() {
      if (saving) return;
      mode = 'list'; pending = null; renderList(); globalThis.ResearchDismiss.place(dialog, null);
      if (!dialog.open) dialog.showModal();
    }
    function remove(nodeId, origin, control) {
      if (saving || !canDelete(nodeId)) return;
      mode = 'delete';
      const project = ownerOf(nodeId), ids = branch(nodeId);
      pending = {project, ids, expected: recordFor(project), nodeId, control};
      const {body, footer} = shell(tr('移入回收站'));
      body.append(el('p', '', nodes.get(nodeId).reference_to
        ? tr`将“${nodes.get(nodeId).title}”的这个引用入口移入回收站；原节点和其他入口保留。`
        : tr`将“${nodes.get(nodeId).title}”及其子节点移入回收站，共 ${ids.length} 个节点。`));
      const list = el('ul', ''); ids.forEach(value => list.append(el('li', '', nodes.get(value).title))); body.append(list);
      body.append(el('p', 'comment-help', tr('移入回收站会保留笔记、AI 任务和研究文件。永久删除前可恢复节点。')));
      const cancel = button(tr('取消'), 'toolbar-button', close); cancel.autofocus = true;
      const confirm = button(tr('移入回收站'), 'comment-primary', event => {
        const plan = pending;
        const finishOrigin = globalThis.ResearchDismiss.anchor(event);
        run(async () => {
          if (!store.ready) await store.connect(); else await store.refresh();
          if (!canDelete(plan.nodeId) || JSON.stringify(branch(plan.nodeId)) !== JSON.stringify(plan.ids)) throw new Error(tr('节点分支已变化，请关闭后重新选择'));
          const entry = {id: `trash-${crypto.randomUUID()}`, node_id: plan.nodeId, title: nodes.get(plan.nodeId).title, node_ids: plan.ids, deleted_at: new Date().toISOString()};
          await store.saveNodeTrash(plan.project, [...(plan.expected?.entries || []), entry], plan.expected);
          await recordChange({kind: 'trash', project: plan.project, nodeId: plan.nodeId, title: entry.title,
            description: `共 ${entry.node_ids.length} 个节点`, data: {trashId: entry.id, entry}});
        }, tr('已移入回收站，永久删除前可恢复。'), true, finishOrigin);
      }); confirm.id = 'confirm-node-delete'; footer.append(cancel, confirm);
      if (!dialog.open) dialog.showModal();
      globalThis.ResearchDismiss.place(dialog, origin ?? null);
    }
    function refresh() {
      const total=store.nodeTrash.reduce((n,r)=>n+r.entries.length,projectTrash.length);
      trigger.textContent = total ? tr('回收站 · ')+total : tr('回收站');
      if (dialog.open && mode === 'list' && !saving) renderList();
    }
    globalThis.ResearchDismiss.bind(dialog, close);
    window.addEventListener('beforeunload', event => { if (saving) { event.preventDefault(); event.returnValue = ''; } });
    return {open, remove, refresh, canDelete, restoreEntry, redoEntry, busy: () => saving};
  }
  function retired(records) {
    return new Set((records || []).flatMap(r => r.purged_node_ids || []));
  }
  function touches(row, ids) {
    return ids.size && (ids.has(row.nodeId) || row.data?.members?.some?.(id => ids.has(id)) ||
      row.data?.entry?.node_ids?.some?.(id => ids.has(id)) || row.data?.changes?.some?.(c => c.field !== '@source' && ids.has(c.id)) ||
      (row.kind==='layout' || row.kind==='review') && ['parents','orders','nodes','pending'].some(key =>
        row.data?.[key]?.some?.(part => Array.isArray(part) && (ids.has(part[0]) || part.slice(1).some(side =>
          side?.some?.(value=>key==='orders' ? value?.some?.(n=>ids.has(n)) : ids.has(value?.parent) || ids.has(value?.base_parent)))))));
  }
  function pruneLayout(layout, ids) {
    if (!layout || !ids.size) return;
    for (const id of ids) {
      delete layout.parents?.[id];
      delete layout.orders?.[id];
    }
    for (const [id,value] of Object.entries(layout.parents || {}))
      if (ids.has(value?.parent) || ids.has(value?.base_parent)) delete layout.parents[id];
    for (const [parent,order] of Object.entries(layout.orders || {}))
      layout.orders[parent] = order.filter(id => !ids.has(id));
  }
  // Mirror the build's projection after replaying immutable base snapshots and submissions.
  function prunePublication(data, records) {
    const ids = retired(records);
    if (!ids.size) return;
    data.nodes = data.nodes.filter(node => !ids.has(node.id));
    data.build.node_count = data.nodes.length;
    for (const row of records) {
      if (!row.purged_node_ids?.length) continue;
      const project = row.project_id, removed = new Set(row.purged_node_ids);
      const p = data.projects.find(item => item.root_id === project);
      if (!p) continue;
      if (data.base_members?.[project]) data.base_members[project] = data.base_members[project].filter(id => !removed.has(id));
      pruneLayout(data.base_layouts?.[project],removed);
      if (p.initial_review) p.initial_review = p.initial_review.filter(r => r.field === '@source' || !removed.has(r.id));
      if (p.research_changes) p.research_changes = p.research_changes.filter(r => r.field === '@source' || !removed.has(r.id));
      if (p.research_history) p.research_history = p.research_history.filter(r => !removed.has(r.nodeId));
      for (const field of ['review_order','publication_order']) if (p[field]) p[field] = p[field].filter(id => !removed.has(id));
      for (const id of removed) {
        delete p.initial_reviewed?.[id];
        delete p.review_epochs?.[id];
      }
      for (const key of Object.keys(p.reviewed_inputs || {})) {
        let parts;
        try { parts = JSON.parse(key); } catch (_) { continue; }
        if (Array.isArray(parts) && parts.length >= 3 && parts[2] !== '@source' && removed.has(parts[1])) delete p.reviewed_inputs[key];
      }
    }
  }
  globalThis.ResearchNodeTrash = {valid, create, retired, touches, pruneLayout, prunePublication};
})();
