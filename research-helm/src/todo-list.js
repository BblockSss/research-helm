/* Read the current node markers; the list does not create another task store. */
(() => {
  'use strict';
  function create({items, openNode}) {
    const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text !== undefined) e.textContent = text; return e; };
    const trigger = document.getElementById('todo-open');
    const dialog = el('dialog', 'comment-dialog todo-dialog'); dialog.id = 'todo-dialog';
    dialog.setAttribute('aria-labelledby', 'todo-heading');
    const header = el('div', 'comment-dialog-header'), heading = el('h2', '', 'TODO list'); heading.id = 'todo-heading';
    const body = el('div', 'dialog-body'); body.tabIndex = -1;
    header.append(heading); dialog.append(header, body); document.body.append(dialog);
    let signature = null;
    function refresh() {
      const rows = items();
      trigger.textContent = rows.length ? `TODO list · ${rows.length}` : 'TODO list';
      trigger.setAttribute('aria-label', tr`TODO list，${rows.length} 项待办`);
      if (!dialog.open) return;
      const next = JSON.stringify(rows);
      if (signature === next) return;
      signature = next;
      const top = body.scrollTop, focus = document.activeElement;
      const focusedId = body.contains(focus) ? focus.closest('.todo-item')?.dataset.nodeId : null;
      const oldIndex = [...body.querySelectorAll('.todo-item')].indexOf(focus);
      body.replaceChildren();
      if (!rows.length) body.append(el('p', 'comment-help todo-empty', tr('目前没有标为 TODO 的节点。')));
      const groups = new Map();
      rows.forEach(row => {
        if (!groups.has(row.projectId)) groups.set(row.projectId, []);
        groups.get(row.projectId).push(row);
      });
      for (const [projectId, entries] of groups) {
        const group = el('section', 'todo-project'); group.dataset.projectId = projectId;
        group.append(el('h3', '', `${entries[0].projectTitle} · ${entries.length}`));
        const list = el('ul', 'todo-items');
        for (const row of entries) {
          const item = el('li'), link = el('button', 'todo-item'); link.type = 'button';
          link.dataset.nodeId = row.id; link.dataset.targetId = row.targetId; link.title = row.path;
          link.append(el('strong', 'todo-title', row.title), el('span', 'todo-path', row.path));
          link.addEventListener('click', () => {
            const current = items().find(item => item.id === row.id);
            if (!current) { refresh(); return; }
            dialog.close(); openNode(current.targetId);
          });
          item.append(link); list.append(item);
        }
        group.append(list); body.append(group);
      }
      body.scrollTop = top;
      if (focusedId) {
        const buttons = [...body.querySelectorAll('.todo-item')];
        (buttons.find(button => button.dataset.nodeId === focusedId) || buttons[Math.min(oldIndex, buttons.length - 1)] || body).focus({preventScroll: true});
      }
    }
    function close() { dialog.close(); trigger.focus({preventScroll: true}); }
    trigger.addEventListener('click', () => {
      if (dialog.open) return;
      signature = null; dialog.showModal(); refresh(); body.scrollTop = 0;
      (body.querySelector('.todo-item') || body).focus({preventScroll: true});
    });
    globalThis.ResearchDismiss.bind(dialog, close);
    refresh();
    return {refresh};
  }
  globalThis.ResearchTodoList = {create};
})();
