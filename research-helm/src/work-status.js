/* One set of whole-node tags. Earlier work-status records are read-only defaults. */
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
  };
  const workTags = ['WORKING', 'TODO', 'OPEN'];
  const values = ['', ...workTags];
  const allTags = [...workTags, ...Object.keys(statusInfo).filter(tag => !workTags.includes(tag))];
  const primaryWorkTag = tags => ['TODO', 'WORKING', 'OPEN'].find(tag => tags.includes(tag)) || '';
  const label = value => value || tr('未安排');
  const order = ['TODO', 'WORKING', 'OPEN', ...allTags.filter(tag => !workTags.includes(tag))];
  const ordered = tags => order.filter(tag => tags.includes(tag));
  function validTags(tags) {
    if (!Array.isArray(tags)) return false;
    const unique = ordered(tags);
    return tags.length === unique.length && tags.every((tag,i) => unique[i] === tag);
  }
  function stale(reload = false) {
    const message = reload ? tr('研究更新已变化，标签尚未保存。请刷新网页后重新设置。')
      : tr('节点已变化，标签尚未保存。请关闭后重新打开「设置标签」。');
    return Object.assign(new Error(message), {name:'TagConflictError'});
  }
  function tagsOf(node, legacy) {
    if (Array.isArray(node.node_tags)) return ordered(node.node_tags);
    return ordered([legacy?.work_status ?? node.work_status, ...(legacy?.extra_tags || []),
      node.status === 'WORKING' ? null : node.status]);
  }
  function valid(record, name = `${record?.node_id}.json`) {
    return record?.schema_version === 1 && record.kind === 'work-status' &&
      globalThis.ResearchNodeEditor.validNodeId(record.node_id) && globalThis.ResearchNodeEditor.validNodeId(record.project_id) &&
      name === `${record.node_id}.json` && Number.isInteger(record.revision) && record.revision > 0 &&
      typeof record.updated_at === 'string' && Number.isFinite(Date.parse(record.updated_at)) &&
      values.includes(record.base_work_status) && (record.work_status === null || values.includes(record.work_status)) &&
      (record.extra_tags === undefined || (Array.isArray(record.extra_tags) && new Set(record.extra_tags).size === record.extra_tags.length &&
        record.extra_tags.every(tag => (allTags.includes(tag) || tag === 'OVERVIEW') && tag !== record.work_status && (record.work_status !== null || !workTags.includes(tag)))));
  }
  function create({nodes, store, nodeEditor, canEdit, notify}) {
    const recordFor = nodeEditor.tagPlan;
    const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text !== undefined) e.textContent = text; return e; };
    const button = (text, cls, action) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', action); return b; };
    const dialog = el('dialog', 'comment-dialog work-status-dialog'); dialog.id = 'work-status-dialog'; dialog.setAttribute('aria-labelledby', 'work-status-heading');
    document.body.append(dialog);
    let saving = false, pending = null, returnFocus = null;
    function feedback(text, error = false) {
      const state = document.getElementById('work-status-state'); state.textContent = text; state.dataset.state = error ? 'error' : 'saved';
    }
    function refreshPrompt() {
      const state = dialog.querySelector('#work-status-state');
      if (state && !state.dataset.state) state.textContent = store.ready ? '' : tr.folderPrompt();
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
      if (!nodes.has(id)) return;
      if (!dialog.open) returnFocus = document.activeElement;
      dialog.dataset.assistantNode = id;
      pending = {id, expected: recordFor(id)};
      dialog.replaceChildren();
      const header = el('div', 'comment-dialog-header'), heading = el('h2', '', tr('设置标签'));
      heading.id = 'work-status-heading';
      const dismiss = button('×', 'work-status-close', close);
      dismiss.title = tr('关闭'); dismiss.setAttribute('aria-label', dismiss.title);
      header.append(heading, dismiss);
      const body = el('div', 'dialog-body');
      const title = el('p', 'work-status-node-title', nodes.get(id).title);
      title.id = 'work-status-node-title';
      const help = el('p', 'comment-help', tr('快捷选择会替换当前工作标记并立刻保存。如需多选，请点击「更多」。'));
      help.id = 'work-status-help';
      const choices = el('div', 'work-status-choices');
      // Shortcuts always preserve the saved non-work tags, even after collapsing a draft.
      const selected = tagsOf(nodes.get(id));
      const otherTags = allTags.filter(tag => !workTags.includes(tag));
      const kept = otherTags.filter(tag => selected.includes(tag));
      async function submit(tags, trigger) {
        await save(tags);
        if (dialog.open && trigger.isConnected) trigger.focus({preventScroll: true});
      }
      for (const value of [...workTags, '']) {
        const choice = button(value || tr('清除工作标记'), `toolbar-button work-status-choice${value ? ` status-${value}` : ''}`,
          () => submit(value ? [value, ...kept] : kept, choice));
        choice.dataset.value = value;
        if (value) {
          choice.title = statusInfo[value][0];
          choice.setAttribute('aria-label', value);
          choice.setAttribute('aria-pressed', String(selected.includes(value)));
        }
        choices.append(choice);
      }
      const more = el('div', 'work-status-more-panel'); more.id = 'work-status-more';
      for (const [name, tags] of [[tr('工作标记'), workTags], [tr('其他标签'), otherTags]]) {
        const group = el('fieldset', 'work-status-checkboxes');
        group.append(el('legend', '', name));
        for (const tag of tags) {
          const option = el('label', `work-status-checkbox status-${tag}`);
          option.title = statusInfo[tag][0];
          const input = el('input', ''); input.type = 'checkbox'; input.value = tag; input.checked = selected.includes(tag);
          option.append(input, tag); group.append(option);
        }
        more.append(group);
      }
      body.append(title, help, choices, more);
      const footer = el('div', 'dialog-footer'), state = el('p', 'comment-save-state');
      state.id = 'work-status-state'; state.setAttribute('role', 'status');
      const actions = el('div', 'work-status-actions');
      const toggle = button(tr('更多'), 'toolbar-button work-status-more-toggle', () => setExpanded(more.hidden));
      toggle.setAttribute('aria-controls', more.id);
      const saveTags = button(tr('保存标签'), 'comment-primary work-status-save-tags', () =>
        submit([...more.querySelectorAll('input:checked')].map(input => input.value), saveTags));
      function setExpanded(expanded) {
        more.hidden = saveTags.hidden = !expanded; choices.hidden = help.hidden = expanded;
        toggle.textContent = expanded ? tr('收起') : tr('更多');
        toggle.setAttribute('aria-expanded', String(expanded));
        dialog.setAttribute('aria-describedby', expanded ? title.id : `${title.id} ${help.id}`);
      }
      setExpanded(showAll);
      actions.append(toggle, saveTags); footer.append(state, actions);
      dialog.append(header, body, footer);
      refreshPrompt();
      if (!dialog.open) dialog.showModal();
      (showAll ? toggle : choices.querySelector('[aria-pressed="true"]') || choices.lastElementChild).focus();
    }
    async function save(chosen) {
      if (!pending || saving) return;
      const plan = pending;
      saving = true; dialog.querySelectorAll('button,input').forEach(control => { control.disabled = true; }); feedback(tr('正在保存……'));
      try {
        if (!canEdit()) throw Error(tr('请先完成当前节点编辑。'));
        await nodeEditor.saveTags(plan.id, ordered(chosen), plan.expected);
        saving = false; close();
      } catch (error) {
        const message = error.name === 'AbortError' ? tr('已取消目录选择') : error.message;
        feedback(error.name === 'TagConflictError' || message === tr('请先完成当前节点编辑。')
          ? message : tr`${String(message).replace(/[。.]+$/, '')}；尚未保存，请重试。`, true);
      }
      finally { saving = false; dialog.querySelectorAll('button,input').forEach(control => { control.disabled = false; }); }
    }
    function control(node, value, showAll = false) {
      const tags = tagsOf(node);
      const text = showAll ? `+${tags.length}` : value ? label(value) : tr('设置标签');
      const style = showAll ? 'badge work-status-extra-count' : value ? `badge status-${value}` : 'toolbar-button';
      const control = button(text, `work-status-trigger ${style}`, event => { event.stopPropagation(); if (canEdit()) open(node.id, showAll); else notify(tr('请先完成当前节点编辑。'),{error:true}); });
      control.dataset.nodeId = node.id; control.setAttribute('aria-haspopup', 'dialog'); control.setAttribute('aria-controls', dialog.id);
      const title = showAll ? tr`查看全部标签：${tags.map(label).join(document.documentElement.lang === 'en' ? ', ' : '、')}` : value ? `${tr('标签')} ${label(value)}` : tr('设置标签');
      control.setAttribute('aria-label', tr`${node.title}：${title}，点击修改`);
      control.title = title;
      control.disabled = nodeEditor.editing();
      return control;
    }
    globalThis.ResearchDismiss.bind(dialog, close);
    window.addEventListener('beforeunload', event => { if (saving) { event.preventDefault(); event.returnValue = ''; } });
    return {open, control, refreshPrompt, busy: () => saving};
  }
  globalThis.ResearchWorkStatus = {valid, create, statusInfo, tagsOf, workTags, validTags, primaryWorkTag, stale};
})();
