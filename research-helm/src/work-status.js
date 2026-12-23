/* User work arrangements are separate from scientific evidence and publication. */
(() => {
  'use strict';
  // Short tooltip, followed by optional wording specific to the legend.
  const statusInfo = {
    get VERIFIED() { return [tr('已有验证记录')]; },
    get WORKING() { return [tr('本人正在推进')]; },
    get TODO() { return [tr('明确待办')]; },
    get OPEN() { return [tr('开放问题')]; },
    get QUESTIONED() { return [tr('存疑')]; },
    get UNKNOWN() { return [tr('尚未核实'), tr('尚不明确')]; },
    get CONFLICT() { return [tr('存在冲突'), tr('结论之间存在冲突')]; },
    get INVALIDATED() { return [tr('已失效')]; },
    get OVERVIEW() { return [tr('研究主线')]; }
  };
  const workTags = ['WORKING', 'TODO', 'OPEN'];
  const values = ['', ...workTags];
  const allTags = [...workTags, ...Object.keys(statusInfo).filter(tag => !workTags.includes(tag))];
  const primaryWorkTag = tags => ['TODO', 'WORKING', 'OPEN'].find(tag => tags.includes(tag)) || '';
  const label = value => value === 'OVERVIEW' ? statusInfo.OVERVIEW[0] : value || tr('未安排');
  const tagsOf = node => node._workTags ?? (node.work_status ? [node.work_status] : []);
  function valid(record, name = `${record?.node_id}.json`) {
    return record?.schema_version === 1 && record.kind === 'work-status' &&
      globalThis.ResearchNodeEditor.validNodeId(record.node_id) && globalThis.ResearchNodeEditor.validNodeId(record.project_id) &&
      name === `${record.node_id}.json` && Number.isInteger(record.revision) && record.revision > 0 &&
      typeof record.updated_at === 'string' && Number.isFinite(Date.parse(record.updated_at)) &&
      values.includes(record.base_work_status) && (record.work_status === null || values.includes(record.work_status)) &&
      (record.extra_tags === undefined || (Array.isArray(record.extra_tags) && new Set(record.extra_tags).size === record.extra_tags.length &&
        record.extra_tags.every(tag => allTags.includes(tag) && tag !== record.work_status && (record.work_status !== null || !workTags.includes(tag)))));
  }
  function create({store, nodes, ownerOf, embeddedWork = []}) {
    const bases = new Map([...nodes].map(([id, node]) => [id, node.work_status || '']));
    const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text !== undefined) e.textContent = text; return e; };
    const button = (text, cls, action) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', action); return b; };
    const dialog = el('dialog', 'comment-dialog work-status-dialog'); dialog.id = 'work-status-dialog'; dialog.setAttribute('aria-labelledby', 'work-status-heading');
    document.body.append(dialog);
    let saving = false, pending = null, returnFocus = null;
    const recordFor = id => (store.ready ? store.workStatuses : embeddedWork).find(r => r.node_id === id && r.project_id === ownerOf(id)) || null;
    function conflict(id, record = recordFor(id)) {
      return record && record.work_status !== null && record.base_work_status !== bases.get(id) && record.work_status !== bases.get(id);
    }
    function apply() {
      let changed = false;
      for (const [id, node] of nodes) {
        if (node.reference_to) continue;
        if (!bases.has(id)) bases.set(id, node.work_status || '');
        const record = recordFor(id), primary = record?.work_status ?? bases.get(id), warning = !!conflict(id, record);
        const selected = [primary, ...(record?.extra_tags || [])].filter(Boolean);
        const value = primaryWorkTag(selected);
        const tags = [value, ...selected.filter(tag => tag !== value)].filter(Boolean);
        if (JSON.stringify(tagsOf(node)) !== JSON.stringify(tags) || !!node._workStatusConflict !== warning) changed = true;
        if (value) node.work_status = value; else delete node.work_status;
        if (tags.length) node._workTags = tags; else delete node._workTags;
        node._workStatusConflict = warning;
      }
      return changed;
    }
    function feedback(text, error = false) {
      const state = document.getElementById('work-status-state'); state.textContent = text; state.dataset.state = error ? 'error' : 'saved';
    }
    function close() {
      if (saving) return;
      const id = pending?.id;
      dialog.close(); pending = null;
      const fallback = document.querySelector(`.work-status-trigger[data-node-id="${id}"]`) || document.querySelector(`.node-content[data-node-id="${id}"]`);
      (returnFocus?.isConnected ? returnFocus : fallback)?.focus({preventScroll: true});
    }
    function open(id, showAll = false) {
      if (saving || !nodes.has(id)) return;
      id = nodes.get(id).reference_to || id;
      if (!dialog.open) returnFocus = document.activeElement;
      dialog.dataset.assistantNode = id;
      pending = {id, expected: recordFor(id)};
      dialog.replaceChildren();
      const header = el('div', 'comment-dialog-header'), heading = el('h2', '', tr('设置工作标记')); heading.id = 'work-status-heading';
      header.append(heading);
      const body = el('div', 'dialog-body');
      const help = el('p', 'comment-help', tr('快捷选择会立即保存。要同时添加多个标签，请点「更多」。'));
      body.append(el('p', 'work-status-node-title', nodes.get(id).title), help);
      const choices = el('div', 'work-status-choices');
      const selected = tagsOf(nodes.get(id));
      for (const value of [...workTags, '']) {
        const choice = button(value || tr('取消安排'), `toolbar-button work-status-choice${value ? ` status-${value}` : ''}`, () => save(value));
        choice.dataset.value = value; choice.setAttribute('aria-pressed', String(value ? selected.includes(value) : !selected.some(tag => workTags.includes(tag)))); choices.append(choice);
      }
      const more = el('div', 'work-status-more-panel'); more.id = 'work-status-more'; more.hidden = true;
      const checkboxes = el('fieldset', 'work-status-checkboxes');
      checkboxes.append(el('legend', '', tr('个人标签')));
      for (const tag of allTags) {
        const option = el('label', 'work-status-checkbox');
        const input = el('input', ''); input.type = 'checkbox'; input.value = tag; input.checked = selected.includes(tag);
        const text = el('span', `badge status-${tag}`, label(tag)); text.title = statusInfo[tag][0];
        option.append(input, text); checkboxes.append(option);
      }
      function setExpanded(expanded) {
        more.hidden = !expanded; choices.hidden = help.hidden = expanded;
        toggle.textContent = expanded ? tr('收起') : tr('更多'); toggle.setAttribute('aria-expanded', String(expanded));
      }
      const toggle = button(tr('更多'), 'toolbar-button work-status-more-toggle', () => setExpanded(more.hidden));
      toggle.setAttribute('aria-controls', more.id); setExpanded(showAll);
      const saveTags = button(tr('保存标签'), 'comment-primary work-status-save-tags', () => {
        const chosen = [...checkboxes.querySelectorAll(':checked')].map(input => input.value);
        const primary = primaryWorkTag(chosen);
        save(primary, chosen.filter(tag => tag !== primary));
      });
      more.append(checkboxes, el('p', 'comment-help', tr('个人标签用于显示和筛选，独立于项目的证据状态。')), saveTags);
      body.append(choices, toggle, more);
      if (conflict(id)) body.append(el('p', 'node-edit-warning', tr`项目安排已更新为“${label(bases.get(id))}”，当前保留你的选择。请重新选择，或使用项目安排。`));
      const actions = el('div', 'node-editor-secondary');
      if (pending.expected?.work_status != null) actions.append(button(tr`使用项目安排（${label(bases.get(id))}）`, 'toolbar-button', () => save(null)));
      actions.append(button(tr('重新读取已保存版本'), 'toolbar-button', async () => {
        saving = true; dialog.querySelectorAll('button,input').forEach(control => { control.disabled = true; });
        try { if (!store.ready) await store.connect(); else await store.refresh(); saving = false; open(id); }
        catch (error) { feedback(error.name === 'AbortError' ? tr('已取消目录选择。') : error.message, true); }
        finally { saving = false; dialog.querySelectorAll('button,input').forEach(control => { control.disabled = false; }); }
      })); body.append(actions);
      const footer = el('div', 'dialog-footer'), state = el('p', 'comment-save-state'); state.id = 'work-status-state'; state.setAttribute('role', 'status'); footer.append(state);
      dialog.append(header, body, footer);
      feedback(store.ready ? tr('工作安排单独保存；科学证据状态保持不变。') : tr`首次保存请选择${document.documentElement.dataset.workspaceLabel}文件夹并授权。`);
      if (!dialog.open) dialog.showModal();
      (showAll ? toggle : choices.querySelector('[aria-pressed="true"]'))?.focus();
    }
    async function save(value, extraTags = (pending?.expected?.extra_tags || []).filter(tag => !workTags.includes(tag))) {
      if (!pending || saving) return;
      const plan = pending;
      saving = true; dialog.querySelectorAll('button,input').forEach(control => { control.disabled = true; }); feedback(tr('正在保存……'));
      try {
        await store.saveWorkStatus({kind: 'work-status', node_id: plan.id, project_id: ownerOf(plan.id), base_work_status: bases.get(plan.id), work_status: value,
          ...(extraTags.length ? {extra_tags: extraTags} : {})}, plan.expected);
        saving = false; close();
      } catch (error) { feedback(tr`${error.name === 'AbortError' ? tr('已取消目录选择') : error.message}；尚未保存，请重试。`, true); }
      finally { saving = false; dialog.querySelectorAll('button,input').forEach(control => { control.disabled = false; }); }
    }
    function control(node, value, showAll = false) {
      const tags = tagsOf(node);
      const personal = value && !workTags.includes(value);
      const text = showAll ? `+${tags.length}` : value ? label(value) : tr('设置工作标记');
      const style = showAll ? 'badge status-OVERVIEW work-status-extra-count' : value ? `badge status-${value}` : 'toolbar-button';
      const control = button(text, `work-status-trigger ${style}${personal ? ' personal-label-badge' : ''}`, event => { event.stopPropagation(); open(node.id, showAll); });
      control.dataset.nodeId = node.id; control.setAttribute('aria-haspopup', 'dialog'); control.setAttribute('aria-controls', dialog.id);
      const title = showAll ? tr`查看全部标签：${tags.map(label).join('、')}` : value ? `${personal ? tr('个人标签') : tr('工作标记')} ${label(value)}` : tr('设置工作标记');
      control.setAttribute('aria-label', tr`${node.title}：${title}，点击修改`);
      control.title = node._workStatusConflict ? tr`${title}（项目安排已更新，请核对）` : title;
      if (!showAll && node._workStatusConflict && (!value || value === tags[0])) control.append(el('span', 'work-status-warning', tr('待核对')));
      return control;
    }
    globalThis.ResearchDismiss.bind(dialog, close);
    window.addEventListener('beforeunload', event => { if (saving) { event.preventDefault(); event.returnValue = ''; } });
    return {apply, open, control, busy: () => saving};
  }
  globalThis.ResearchWorkStatus = {valid, create, statusInfo, tagsOf, workTags};
})();
