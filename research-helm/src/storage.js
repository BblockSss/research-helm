/* The launcher owns the inventory and the transaction. Only this dialog gets a commit ticket. */
(() => {
  'use strict';
  const categories = {get notes() { return tr('笔记'); }, get tasks() { return tr('AI 任务及回执'); }, get history() { return tr('修改记录'); }, get trash() { return tr('回收站'); }, get snapshots() { return tr('历史及当前快照'); }};
  const statuses = {get deleted() { return tr('已删除'); }, get saved() { return tr('已保存'); }, get done() { return tr('已完成'); }, get pending() { return tr('待处理'); }, get blocked() { return tr('已中断'); },
    get active() { return tr('认领或批次中'); }, get recorded() { return tr('已记录'); }, get undone() { return tr('已撤销'); }, get historical() { return tr('历史版本'); }, get current() { return tr('当前版本'); }, get unknown() { return tr('未知'); }};
  const categoryStatuses = {
    tasks:['deleted','done','pending','blocked','active','unknown'],
    history:['recorded','undone'],
    snapshots:['historical','current'],
    trash:['deleted'],
    notes:['deleted','saved','unknown']
  };
  const kinds = {get layout() { return tr('层级'); }, get edit() { return tr('详情'); }, get transfer() { return tr('跨项目移动'); }, get trash() { return tr('移入回收站'); }, get 'project-trash'() { return tr('移除项目'); },
    get 'base-confirm'() { return tr('确认变更'); }, get research() { return tr('研究提交'); }, get 'task-delete'() { return tr('任务删除'); }, get 'note-delete'() { return tr('笔记删除'); }, get review() { return tr('确认'); }};
  const guidance = () => tr('请先在网页点击「存储管理」连接本机服务，或双击本目录的「SetupOrRepair.cmd」。');
  const branchRow = r => r.category === 'trash' && r.key.startsWith('branch:');
  const branchScope = (f, row) => (!f.project || f.project === row.project) &&
    (f.category === 'trash' ? !f.ids || f.ids.includes(row.key) : f.ids?.length === 1 && f.ids[0] === row.key);
  const completeBranch = row => branchRow(row) && Array.isArray(row.branch?.nodes) && row.branch.nodes.length &&
    row.branch.nodes.every(n => typeof n?.id === 'string' && n.id && n.id !== row.project && typeof n.title === 'string') &&
    ['notes','tasks','receipts','history'].every(k => Number.isSafeInteger(row.branch[k]) && row.branch[k]>=0);
  const branchService = () => tr('当前服务未提供完整的分支清单。请连接新版存储服务后重新预览。');
  const branchConnect = () => tr('请先连接当前网页所在的可写目录，再重新预览要永久删除的分支。');
  const branchDates = () => tr('回收站按分支的移入时间和状态筛选。分支内的记录不再按日期、状态或关键词筛选，包括已保存笔记、待处理和已中断的 AI 任务。');
  const keepBranches = () => tr('全部类别不会永久删除分支，但单独列为清理的笔记、任务和修改记录仍会清理。');
  function size(n) {
    const unit = Math.min(4, Math.floor(Math.log(Math.max(n,1)) / Math.log(1024)));
    return (n / 1024**unit).toFixed(unit ? 1 : 0) + ' ' + ['B','KiB','MiB','GiB','TiB'][unit];
  }
  function previewTitle(row) {
    const match = /^(base|confirm):([A-Za-z0-9][A-Za-z0-9-]{0,119}):([1-9]\d{0,7})$/.exec(row.key);
    if (!match || match[2] !== row.project) return row.title;
    const revision = match[3];
    if (match[1] === 'base' && row.category === 'snapshots' && row.kind == null &&
        row.title === '基础快照 v' + revision) return tr`基础快照 v${revision}`;
    if (match[1] === 'confirm' && row.category === 'history' && row.kind === 'base-confirm' &&
        row.generated_title === true && row.title === '确认 v' + revision) return tr`确认 v${revision}`;
    return row.title;
  }
  function el(tag, text, cls = '') {
    const item = document.createElement(tag);
    item.className = cls;
    item.textContent = text;
    return item;
  }
  // Keep the native calendar, but give keyboard entry the same format in every locale.
  function dateFilter(group, title, clearError) {
    const yearNow = () => String(new Date().getFullYear());
    const box = el('div', '', 'storage-date-box');
    group.setAttribute('aria-label', title);
    group.append(el('span', title), box);
    const parts = ['YYYY','MM','DD'].map((hint, index) => {
      if (index) box.append(el('span', '-'));
      const input = el('input');
      input.type = 'text';
      input.inputMode = 'numeric';
      input.autocomplete = 'off';
      input.placeholder = hint;
      input.maxLength = hint.length;
      tr.onLanguage(() => input.setAttribute('aria-label', tr(title) + [tr('年'),tr('月'),tr('日')][index]));
      box.append(input);
      return input;
    });
    const [year, month, day] = parts;
    const clear = el('button', '×');
    clear.type = 'button';
    tr.onLanguage(() => clear.setAttribute('aria-label', tr('清空') + tr(title)));
    const picker = el('input');
    picker.type = 'date';
    picker.tabIndex = -1;
    picker.setAttribute('aria-hidden','true');
    const calendar = el('button', '', 'storage-calendar');
    calendar.type = 'button';
    tr.onLanguage(() => calendar.setAttribute('aria-label', tr('打开') + tr(title) + tr('日历')));
    calendar.hidden = !picker.showPicker;
    box.append(clear, calendar, picker);
    let defaultYear;
    function sync() {
      clearError();
      clear.hidden = !month.value && !day.value && year.value === defaultYear;
      picker.value = year.value.length === 4 && month.value && day.value
        ? [year.value,month.value.padStart(2,'0'),day.value.padStart(2,'0')].join('-') : '';
    }
    function set(value) {
      defaultYear = yearNow();
      [year.value, month.value, day.value] = value ? value.split('-') : [defaultYear,'',''];
      sync();
    }
    clear.onclick = () => { set(''); month.focus(); };
    calendar.onclick = () => picker.showPicker();
    picker.onchange = () => set(picker.value);
    parts.forEach((input, index) => {
      const next = parts[index+1];
      input.onfocus = input.onclick = () => input.select();
      input.oninput = () => {
        input.value = input.value.replace(/\D/g,'');
        sync();
        if (next && input.value.length === input.maxLength) next.focus();
      };
      input.onkeydown = event => {
        if (next && ['-','/'].includes(event.key)) {
          event.preventDefault();
          next.focus();
        } else if (event.key === 'Backspace' && !input.value && index) {
          event.preventDefault();
          parts[index-1].focus();
        }
      };
      input.onblur = () => {
        if (index && input.value.length === 1) input.value = input.value.padStart(2,'0');
      };
      input.onpaste = event => {
        const text = event.clipboardData.getData('text').trim();
        const match = /^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})$/.exec(text);
        if (match) {
          event.preventDefault();
          set(match.slice(1).join('-'));
          day.focus();
        }
      };
    });
    set('');
    function refreshYear() {
      if (clear.hidden && defaultYear !== yearNow()) set('');
    }
    function value() {
      if (!month.value && !day.value && (year.value === defaultYear || !year.value)) return '';
      const missing = parts.find(input => !input.value) || (year.value.length !== 4 && year);
      if (missing || !picker.value) {
        (missing || (+month.value < 1 || +month.value > 12 ? month : day)).focus();
        throw Error(tr('请填写完整有效的') + tr(title) + tr('，或清空该日期。'));
      }
      return picker.value;
    }
    return {refreshYear, value};
  }
  function create({store, data, nodes, busy, notify}) {
    const top = document.getElementById('storage-open');
    const dialog = document.createElement('dialog');
    dialog.id = 'storage-dialog';
    dialog.setAttribute('aria-labelledby','storage-title');
    dialog.innerHTML = `
      <header><h2 id="storage-title">存储管理</h2><button type="button" class="toolbar-button" id="storage-back">返回</button></header>
      <div class="storage-scroll">
        <section id="storage-overview" hidden>
          <div class="storage-total"></div><div class="storage-usage"></div>
          <details><summary>统计范围与保护规则</summary>
            按舰桥 JSON 文件的字节数统计。共用文件只估算对应记录的紧凑 UTF-8 大小。任务包含各版回执和认领，删除历史归入修改记录。编辑副本合计占用、只算一次条数。快照包含首版、回退点与当前版。
            项目回收仅计登记信息。不计研究文件、旧版整包、其他图片、网页、运行队列、浏览器缓存和备份。预计释放按整批文件净变化计算，实际磁盘空间可能不同。不会自动清理。
            <p>AI 任务只计入能核验归属和内容的图片副本。清理时保留原图、其他记录仍使用的副本和无法核实的图片。</p>
          </details>
          <h3>筛选要清理的记录</h3>
          <p>也可请网页助手筛选记录，清理前需在此页面确认。</p>
          <p class="storage-branch-filter"></p>
          <form id="storage-filters">
            <label>类别<select name="category"><option value="">全部类别</option></select></label>
            <label>项目<select name="project"><option value="">全部项目</option></select></label>
            <label>状态<select name="status"><option value="">全部状态</option></select></label>
            <div id="storage-since" class="storage-date" role="group"></div>
            <div id="storage-before" class="storage-date" role="group"></div>
            <label>关键词<input type="search" maxlength="500" name="query" placeholder="标题、内容或编号"></label>
          </form>
          <p class="storage-date-help">按本机日期筛选。笔记看最后修改，任务看整组最近更新，历史看事件日期，快照看确认日期。没有日期的记录不参与日期筛选。</p>
        </section>
        <section id="storage-review" hidden>
          <h3></h3><p class="storage-criteria"></p><p class="storage-effects"></p>
          <div class="storage-page"></div><div class="storage-list"></div>
        </section>
      </div>
      <footer>
        <div id="storage-message" role="status"></div>
        <div class="storage-actions">
          <label hidden><input type="checkbox" id="storage-consent">我已核对本批，了解清理不可撤销</label>
          <button type="button" class="toolbar-button" id="storage-cancel">取消</button>
          <button class="comment-primary" type="submit" form="storage-filters" id="storage-preview" hidden>预览清理</button>
          <button class="comment-primary" id="storage-commit" type="button" hidden disabled>确认清理本批</button>
        </div>
      </footer>`;
    document.body.append(dialog);
    const $ = selector => dialog.querySelector(selector);
    const overview = $('#storage-overview'), review = $('#storage-review'), msg = $('#storage-message');
    const form = $('#storage-filters'), consent = $('#storage-consent'), commit = $('#storage-commit');
    let dateError = '';
    function clearDateError() {
      if (dateError && msg.textContent === dateError) msg.textContent = '';
      dateError = '';
    }
    const since = dateFilter($('#storage-since'), tr('起始日（含）'), clearDateError);
    const before = dateFilter($('#storage-before'), tr('截止日（不含）'), clearDateError);
    const cancel = $('#storage-cancel'), back = $('#storage-back'), preview = $('#storage-preview');
    const names = Object.fromEntries(data.projects.map(p => [p.root_id, nodes.get(p.root_id)?.title || p.root_id]));
    for (const p of data.project_trash || []) names[p.entry.base_id] = p.title + tr('（已移除）');
    // Keep personal notes last in the cleanup menu, independently of the usage chart.
    for (const key of ['tasks', 'history', 'snapshots', 'trash', 'notes']) {
      form.elements.category.add(new Option(categories[key], key));
    }
    for (const [value, title] of Object.entries(names)) form.elements.project.add(new Option(title, value));
    const {category, status} = form.elements;
    function updateScopeHelp() {
      const hint = $('.storage-branch-filter');
      hint.hidden = !!category.value && category.value !== 'trash';
      hint.textContent = category.value === 'trash' ? branchDates() : keepBranches() + ' ' +
        tr('要永久删除分支，请选择“回收站”或从回收站预览单个分支。');
      $('.storage-date-help').hidden = category.value === 'trash';
    }
    function updateStatuses() {
      updateScopeHelp();
      const selected = status.value;
      const allowed = categoryStatuses[category.value] || Object.keys(statuses);
      status.options.length = 1; // Keep “全部状态” available for every category.
      for (const key of allowed) status.add(new Option(statuses[key], key));
      status.value = allowed.includes(selected) ? selected : '';
    }
    category.addEventListener('change', updateStatuses);
    updateStatuses();
    status.value = 'deleted';
    let generation = 0, plan = null, offered = null, writing = false, approved = false;
    let connecting, session, lastUse = 0;
    function directoryService() {
      return store.ready && store.overviewRoot?.launcher && store.overviewRoot.storage;
    }
    const sameFolder = item => item.root === store.overviewRoot && item.directory === store.directory;
    const connected = () => session && sameFolder(session) && Date.now() - lastUse <= 270000;
    const changed = () => Error(tr('目录连接已变化，请重新连接核对。'));
    // A single in-flight handshake per page. Only a trusted click or the
    // requesting assistant command can start one, never a preview ticket.
    async function connect(launch) {
      if (connecting) {
        if (!sameFolder(connecting)) throw changed();
        return connecting.promise;
      }
      const controller = new AbortController();
      const attempt = connecting = {root:store.overviewRoot, directory:store.directory, controller};
      try {
        attempt.promise = globalThis.ResearchStorageConnect(controller.signal, launch).then(connection => {
          if (controller.signal.aborted || !sameFolder(attempt) || connecting !== attempt || (launch && !launch.active()))
            throw changed();
          session = {root:attempt.root, directory:attempt.directory, connection};
          lastUse = Date.now();
        });
        await attempt.promise;
      } finally {
        if (connecting === attempt) connecting = null;
      }
    }
    async function rpc(op, args = {}, assistant = false) {
      const root = store.overviewRoot, directory = store.directory;
      const direct = directoryService() || !session || !sameFolder(session) ? null : session;
      if (!direct && !directoryService()) throw Error(guidance());
      let result;
      try {
        result = direct ? await direct.connection.storage(op, args) : await root.storage(op, args);
      } catch (e) {
        if ((assistant || direct) && (e instanceof TypeError || e.name === 'TimeoutError' || e.storageDisconnected)) {
          if (direct && session === direct) session = null;
          if (assistant) throw Error(op === 'preview' ? tr('存储连接已断开，请在同一页重新预览并核对。') :
            tr('存储连接已断开，请在同一页重新查询并核对最新记录。'));
          throw Error(tr('存储连接已断开，请关闭面板再打开，核对最新记录。'));
        }
        throw e;
      }
      if (store.overviewRoot !== root || store.directory !== directory || (direct ? session !== direct : !store.ready))
        throw changed();
      if (direct) lastUse = Date.now();
      return result;
    }
    function mark(value) {
      top.classList.toggle('storage-hint', value);
      top.title = value ? tr('记录较多，建议查看用量，按需清理。') : tr('查看本地记录与可释放空间');
    }
    // Reuse records loaded by the store. Do not scan while drawing cards or polling.
    const reminderKey = 'atlas-storage-history-warned:' + location.pathname;
    let warned = false, reminderTimer;
    try { warned = !!localStorage.getItem(reminderKey); } catch (_) {}
    function remind(history) {
      if (warned || history.count < 10000 && history.bytes < 50 * 1024**2) return;
      try { if (localStorage.getItem(reminderKey)) { warned = true; return; } } catch (_) {}
      const message = tr('修改记录已达到 1 万条或 50 MiB，可在「存储管理」查看并按需清理。');
      if (dialog.open && !overview.hidden) $('.storage-usage').append(el('p',message,'storage-accent'));
      else if (document.hidden || document.querySelector('dialog[open]')) {
        clearTimeout(reminderTimer);
        reminderTimer = setTimeout(() => remind(history), 5000);
        return;
      } else notify(message);
      warned = true;
      try { localStorage.setItem(reminderKey,'1'); } catch (_) {}
    }
    function scheduleReminder() {
      if (warned || !store.ready) return;
      clearTimeout(reminderTimer);
      reminderTimer = setTimeout(() => {
        if (!store.ready || warned) return;
        const work = store.workbench?.history || [];
        const events = [work, store.confirmationHistory || [], ...Object.values(store.researchHistory || {})];
        for (const r of store.records) if (Array.isArray(r.deletion_history)) events.push(r.deletion_history);
        const count = events.reduce((sum, group) => sum + group.length, 0);
        let bytes = 0;
        if (count < 10000) {
          const encoder = new TextEncoder();
          for (const r of store.nodeEdits) if (r.edit_history) events.push(r.edit_history);
          for (const group of events) for (const row of group) {
            bytes += encoder.encode(JSON.stringify(row)).length;
            if (bytes >= 50 * 1024**2) return remind({count, bytes});
          }
        }
        remind({count, bytes});
      }, 1800);
    }
    store.onStorageChange = scheduleReminder;
    async function hint() {
      scheduleReminder();
      if (!store.overviewRoot?.launcher) return;
      const info = await rpc('hint');
      mark(info.hint || store.workbench?.history?.length >= 10000);
    }
    function summary(info) {
      const counts = info.stats.notes.count + info.stats.tasks.count + info.stats.snapshots.count;
      const large = counts + info.receipts + info.claims >= 1000 || info.total >= 50 * 1024**2 || info.stats.history.count >= 10000;
      mark(large);
      $('.storage-total').replaceChildren(el('strong',size(info.total)),el('span',tr('已统计占用')),
        el('span',tr('预计可释放 ') + size(info.release),'storage-accent'));
      const usage = $('.storage-usage');
      usage.replaceChildren();
      for (const [key, label] of Object.entries(categories)) {
        const {bytes, count} = info.stats[key], percent = info.total ? bytes * 100 / info.total : 0;
        const row = el('div','','storage-line'), bar = el('span','','storage-bar');
        bar.append(el('i',''));
        bar.firstChild.style.width = percent + '%';
        row.append(el('span', label), el('span',key === 'tasks' ? tr`${count} 任务 · ${info.receipts} 回执` : count + tr(' 条')),
          bar, el('span', size(bytes)), el('span',percent.toFixed(1) + '%'));
        usage.append(row);
      }
      remind(info.stats.history);
      if (large) usage.append(el('p',tr('记录较多，可先查看较早的已删除记录。仅在你确认后清理。'),'storage-accent'));
    }
    function reset(text) {
      generation++;
      approved = consent.checked = false;
      plan = null;
      overview.hidden = review.hidden = preview.hidden = commit.hidden = consent.parentElement.hidden = true;
      commit.disabled = true;
      msg.textContent = text;
      cancel.textContent = tr('关闭');
      back.hidden = true;
      $('.storage-scroll').scrollTop = 0;
      if (!dialog.open) dialog.showModal();
      return generation;
    }
    function close() {
      if (writing) return;
      connecting?.controller.abort();
      connecting = null;
      generation++;
      plan = null;
      dialog.close();
      $('.storage-list').replaceChildren();
      $('.storage-criteria').textContent = '';
    }
    async function open(feedback = '', userClick = false, branch = null) {
      if (writing) return;
      since.refreshYear();
      before.refreshYear();
      const n = reset(feedback || tr('正在核对本地记录…'));
      try {
        if (globalThis.ResearchWorkspaceBridge && !store.ready) await store.restoring;
        if (generation !== n) return;
        if (userClick && !directoryService() && !connected()
            && globalThis.ResearchStorageConnect) {
          msg.textContent = tr('正在连接存储服务… 如浏览器询问，请允许打开本机程序。');
          await connect();
          if (generation !== n) return;
        }
        await store.restoring;
        if (generation !== n) return;
        if (branch) {
          const info = await rpc('preview', branch);
          if (generation !== n) return;
          if (info.rows.length !== 1 || !branchRow(info.rows[0]) || !branchScope(branch,info.rows[0]))
            throw Error(tr('这批节点已经恢复，或回收站记录已更新。'));
          show(info);
          return;
        }
        const info = await rpc('summary');
        if (generation !== n) return;
        overview.hidden = preview.hidden = false;
        updateScopeHelp();
        summary(info);
        msg.textContent = feedback || '';
      } catch (e) {
        if (generation === n) msg.textContent = [feedback,e.message].filter(Boolean).join(' ');
      }
    }
    function describe(f) {
      return [categories[f.category] || tr('全部类别'), names[f.project] || f.project || tr('全部项目'),
        statuses[f.status] || tr('全部状态'), f.since && tr('{} 起', f.since), f.before && tr('{} 之前', f.before),
        f.query && tr('包含「{}」', f.query), f.ids && tr('限定 {} 个编号',f.ids.length)].filter(Boolean).join(' · ');
    }
    function page(rows, offset = 0) {
      const list = $('.storage-list'), controls = $('.storage-page');
      const end = Math.min(rows.length, offset + 40);
      const prev = el('button',tr('上一页'),'toolbar-button'), next = el('button',tr('下一页'),'toolbar-button');
      prev.disabled = offset === 0;
      next.disabled = end === rows.length;
      prev.onclick = () => page(rows, offset - 40);
      next.onclick = () => page(rows, end);
      controls.replaceChildren(el('span', rows.length ? tr`${offset+1}–${end} / ${rows.length} 条` : tr('没有符合条件的记录')), prev, next);
      list.replaceChildren();
      for (const row of rows.slice(offset,end)) {
        const item = el('article','','storage-row');
        const label = [categories[row.category], kinds[row.kind], statuses[row.status],
          names[row.project] || row.project, row.date || tr('日期未知'), size(row.bytes)].filter(Boolean);
        if (row.category === 'notes' && row.deletions) label.push(tr`${row.deletions} 条删除历史`);
        if (row.category === 'tasks') label.push(tr`${row.receipts} 份回执 · ${row.deletions} 条删除历史`);
        item.append(el('strong', row.reason ? tr('保留 · ') + (row.reason === '待处理或待接续，须先单独处理或撤回' ? tr('待处理或已中断，须先单独处理或删除') : tr.service(row.reason)) : tr('清理'),row.reason ? '' : 'storage-accent'),
          el('span',label.join(' · ')), el('div',previewTitle(row) + (row.excerpt ? ' — ' + row.excerpt : '')), el('small',row.key));
        if (completeBranch(row)) {
          const {nodes, notes, tasks, receipts, claims, history} = row.branch;
          const details = el('details'), members = el('ul','','storage-members');
          details.append(el('summary',tr('查看包含的节点')),members);
          for (const node of nodes) members.append(el('li',node.title + ' · ' + node.id));
          if (!row.reason) item.append(el('div',tr`节点 ${nodes.length} · 笔记 ${notes} · AI 任务 ${tasks} · 回执 ${receipts} · 修改记录 ${history}` +
            (claims ? tr` · 认领 ${claims}` : '')));
          item.append(details);
        }
        if (row.images?.length) {
          const details = el('details');
          details.append(el('summary',tr`图片明细（${row.images.length}）`));
          for (const image of row.images) {
            const action = image.reason ? tr('保留 · ') + tr.service(image.reason) : tr('清理');
            details.append(el('div',[action, image.path || tr('无法核实的图片'), image.bytes && size(image.bytes)]
              .filter(Boolean).join(' · ')));
          }
          item.append(details);
        }
        list.append(item);
      }
      $('.storage-scroll').scrollTop = 0;
    }
    function show(info, ai = false) {
      reset('');
      plan = {...info, root:store.overviewRoot, directory:store.directory};
      back.hidden = review.hidden = false;
      cancel.textContent = tr('取消');
      $('section#storage-review h3').textContent = ai ? tr('助手申请清理，请核对本批') : tr('核对本批记录');
      const chosen = info.rows.filter(r => !r.reason);
      const branches = chosen.filter(row => row.category === 'trash');
      const filters = !info.filters.category && info.filters.ids?.length === 1 && info.rows.some(branchRow)
        ? {...info.filters,category:'trash'} : info.filters;
      $('.storage-criteria').textContent = describe(filters);
      plan.branches = branches;
      const effects = {notes:tr('永久移除所选笔记及其删除历史，无法恢复'), tasks:tr('移除原文、全部版本回执、认领和删除历史，失去恢复入口'),
        history:tr('所列修改不能再撤销或重做，保留当前正文与结构'), snapshots:tr('移除可重放的中间快照，保留确认日志')};
      effects.trash = tr`永久删除 ${branches.length} 个分支，包括全部子节点、专属笔记、AI 任务各版本、回执、认领和相关修改记录。无法恢复`;
      const sentences = [...new Set(chosen.map(r => effects[r.category])), branches.length
        ? tr('外部原件、共享材料和 Codex 对话均保留。') : tr('保留所有研究文件、项目文件夹和 App 对话。')];
      $('.storage-effects').textContent = sentences.join(document.documentElement.lang === 'en' ? '. ' : '。');
      if (branches.length || (chosen.length && !filters.category && !filters.ids))
        $('.storage-effects').append('\n' + (branches.length ? branchDates() : keepBranches()));
      const images = info.task_images;
      if (images?.count || images?.kept) {
        $('.storage-effects').append(el('strong','\n' + tr`图片副本 · 清理 ${images.count} 张（${size(images.bytes)}） · 保留 ${images.kept} 张`),
          '\n' + tr('AI 任务只计入能核验归属和内容的图片副本。清理时保留原图、其他记录仍使用的副本和无法核实的图片。'));
      }
      page(info.rows);
      msg.textContent = images?.count || images?.kept
        ? tr`清理 ${info.count} 条记录 · 保留 ${info.protected} 条记录 · 预计释放 ${size(info.release)}`
        : tr`清理 ${info.count} 项 · 保留 ${info.protected} 项 · 预计释放 ${size(info.release)}`;
      if (info.rows.some(r => branchRow(r) && branchScope(info.filters,r) && !r.branch) ||
          (branches.length && info.branch_count !== undefined && info.branch_count !== branches.length) ||
          branches.some(r => !completeBranch(r) || !branchScope(info.filters,r) || !data.projects.some(p => p.root_id === r.project))) {
        plan = null;
        msg.textContent = branchService();
      } else if (branches.length && (!store.ready || !store.overviewRoot || !store.directory)) {
        plan = null;
        msg.textContent = branchConnect();
      } else if (!images && chosen.some(r => r.category === 'tasks')) {
        plan = null;
        msg.textContent = tr('本机服务无法核对任务图片。请重新运行 SetupOrRepair.cmd，连接新版目录服务后再预览。');
      } else if (info.ticket) commit.hidden = consent.parentElement.hidden = false;
      cancel.focus();
    }
    form.onsubmit = async event => {
      event.preventDefault();
      if (writing || overview.hidden) return;
      const f = Object.fromEntries(new FormData(form));
      try {
        f.since = since.value();
        f.before = before.value();
        if (f.since && f.before && f.before <= f.since) throw Error(tr('截止日须晚于起始日。'));
      } catch (e) { msg.textContent = dateError = e.message; return; }
      const n = reset(tr('正在生成清单…'));
      try {
        const info = await rpc('preview',f);
        if (generation === n) show(info);
      } catch (e) { if (generation === n) { msg.textContent = e.message; back.hidden = false; } }
    };
    consent.onclick = event => {
      approved = event.isTrusted && consent.checked && !!plan?.ticket;
      commit.disabled = !approved;
    };
    commit.onclick = async event => {
      if (!event.isTrusted || !approved || !consent.checked || !plan?.ticket || writing || !dialog.matches(':modal')) return;
      const {branches, root, directory} = plan;
      const approval = {ticket:plan.ticket, image_count:plan.task_images?.count};
      if (branches.length) approval.branch_count = branches.length;
      approved = false;
      writing = back.disabled = cancel.disabled = consent.disabled = commit.disabled = true;
      msg.textContent = tr('正在复核并保存，请勿关闭页面…');
      let result;
      try {
        if (busy() || !navigator.locks) throw Error(tr('请先完成当前编辑并使用支持网页锁的浏览器。'));
        await store.loading;
        await store.htmlSync;
        await navigator.locks.request('atlas-branch-transfer', () =>
          navigator.locks.request('atlas-workbench-state', async () => {
            if (branches.length && (!await store.checkDirectoryAccess() || root !== store.overviewRoot ||
                directory !== store.directory || busy())) throw Error(branchConnect());
            result = await rpc('commit',approval);
            if (branches.length) {
              if (result.branch_count !== branches.length) throw Error(branchService());
              await store.syncPurgedBranches(root, directory, branches);
            }
          }));
        if (!branches.length) {
          await store.loading;
          if (store.ready) await store.refresh();
        }
      } catch (e) {
        reset((result ? branches.length ? tr('清理已保存，网页同步尚未确认。请重新连接目录以同步网页，勿重复清理。') :
          tr('本批已保存，请刷新查看。') : tr('请核对磁盘状态后再操作。')) +
          (document.documentElement.lang === 'en' ? ' ' : '') + e.message);
        back.hidden = false;
        return;
      } finally { writing = back.disabled = cancel.disabled = consent.disabled = false; }
      await open(tr.service(result.warning) || tr`已清理 ${result.count} 项，记录减少 ${size(result.release)}。`);
    };
    ResearchDismiss.bind(dialog, close);
    cancel.onclick = close;
    back.onclick = () => open();
    top.onclick = event => open('', event.isTrusted);
    // Keep a long preview alive, but never launch a service from a timer.
    setInterval(() => {
      if (!dialog.open || !session || !sameFolder(session) || directoryService() || writing || document.hidden) return;
      const current = session;
      current.connection.ping().then(() => { if (session === current) lastUse = Date.now(); })
        .catch(() => { if (session === current) session = null; });
    }, 120000);
    window.addEventListener('beforeunload', event => {
      if (writing) { event.preventDefault(); event.returnValue = ''; }
    });

    async function assistantRead(op, args, request) {
      if (request) {
        const root = store.overviewRoot;
        if (!request.active() || !root || !store.directory || !await request.check()) throw changed();
        if (!directoryService()) {
          // This tab must already have the correct directory. Never prompt for permission.
          if (await root.queryPermission({mode:'readwrite'}) !== 'granted' || !request.active()) throw changed();
          // Even a recent endpoint may now belong to a different process.
          // Check it before a read. Never retry the operation itself.
          if (session && sameFolder(session) && !connecting && !writing) {
            const prior = session;
            try { await prior.connection.ping(); if (session === prior) lastUse = Date.now(); }
            catch (_) { if (session === prior) session = null; }
            if (!request.active() || (!session && await root.queryPermission({mode:'readwrite'}) !== 'granted'))
              throw changed();
          }
          if (!connected()) {
            if (!connecting && (!request.start || !globalThis.ResearchStorageConnect || writing)) throw Error(guidance());
            try { await connect(request); }
            catch (_) { throw Error(guidance()); }
          }
          if (!await request.check() || await root.queryPermission({mode:'readwrite'}) !== 'granted' || !request.active())
            throw changed();
        }
      }
      const result = await rpc(op, args, true);
      if (request && !await request.check()) throw changed();
      return result;
    }
    async function list({offset=0,limit=50,...f}, preview, request) {
      if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 200)
        throw Error(tr('offset 须非负，limit 须在 1–200。'));
      // Assistant previews are read-only. Issue the private ticket only when showing a dialog.
      const {rows, ...info} = await assistantRead('query',f,request);
      if (preview) {
        offered = {id:crypto.randomUUID(), f, fingerprint:info.fingerprint, root:store.overviewRoot, directory:store.directory,
          expires:Date.now() + 600000};
        info.plan = offered.id;
      }
      // Never persist note bodies, task text or the commit capability in assistant-responses.
      return {...info, offset, rows:rows.slice(offset,offset+limit).map(({excerpt,...row}) => row)};
    }
    const actions = {
      storage: (_, __, current, request) => assistantRead('summary',{},request),
      'storage-query': (args, _, current, request) => list(args,false,request),
      'storage-preview': (args, _, current, request) => list(args,true,request),
      'storage-request': async ({plan}, _, current, context) => {
        const request = offered;
        if (!request || plan !== request.id || !sameFolder(request) || Date.now() > request.expires ||
            (context && !await context.check())) throw Error(tr('请在同一页重新预览。'));
        const info = await rpc('preview',request.f,true);
        if (offered !== request || !sameFolder(request) || Date.now() > request.expires ||
            (context && !await context.check()) || info.fingerprint !== request.fingerprint)
          throw Error(tr('记录已变化，请重新预览。'));
        if (busy() || document.querySelector('dialog[open]')) throw Error(tr('请先完成编辑或关闭其他窗口。'));
        offered = null;
        show(info,true);
        if (info.count && commit.hidden) throw Error(msg.textContent);
        return {status:info.count ? 'awaiting_user' : 'nothing_to_clean',count:info.count,protected:info.protected};
      }
    };
    return {actions, hint, previewBranch: (project, id) => open('', true, {category:'trash', project, ids:['branch:'+id]})};
  }
  globalThis.ResearchStorage = {create};
})();
