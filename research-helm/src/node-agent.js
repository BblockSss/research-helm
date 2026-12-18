/* The browser writes explicit requests; the local service owns execution. */
(() => {
  'use strict';
  const {workspaceLabel} = document.documentElement.dataset;
  const active = new Set(['queued', 'running', 'waiting', 'stopping']);
  const editorRole = 'overview-editor';
  const editorTask = `优化当前节点的详情。按 agents/overview-editor/AGENTS.md 和研究项目导航规范，以${workspaceLabel}为正文、具体材料为附录：突出研究主线、核心结果及意义和当前进程，保持概括性、易读性；已有结果使用简明的结论小标题（findings.title）和短正文。只整理此节点，引用入口整理其原节点，不扩展到子节点；保留主结论、证据性质和必要来源，不改节点标题、层级、工作标记或科学核验日期，不开展新研究、不执行其他留言。重新读取最新原文和必要材料，按任务入口认领、验证、构建并写回结果。`;
  const labels = {get queued() { return tr('等待执行'); }, get running() { return tr('处理中'); }, get waiting() { return tr('需要回复'); }, get stopping() { return tr('正在停止'); }, get stopped() { return tr('已停止'); }, get done() { return tr('已完成'); }, get blocked() { return tr('待接续'); }, get failed() { return tr('未完成'); }};
  const reviewerLabels = {get user() { return tr('每次问我'); }, get auto_review() { return tr('帮我批准'); }};
  const reviewLabels = {get inProgress() { return tr('正在审查'); }, get approved() { return tr('已批准'); }, get denied() { return tr('未批准'); }, get timedOut() { return tr('超时，操作未获准'); }, get aborted() { return tr('已中止'); }};
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const button = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };
  function appLink(threadId) {
    if (typeof threadId !== 'string' || threadId.length !== 36 || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(threadId)) return null;
    const link = el('a', 'toolbar-button agent-open-app', tr('在 App 中打开'));
    link.href = `codex://threads/${threadId}`;
    return link;
  }
  function create({store, nodes, ownerOf, nodeAddress, taskReview, activeProject, notify, showRecords, showConnections, onConnectionChange = () => {}, onPublicationCheck = () => {}}) {
    const clientId = crypto.randomUUID();
    let service = null, jobs = [], pollPromise = null, starting = false, lastBeat = 0, signature = '';
    let resultSignature = null, lastResultCheck = 0;
    let serviceDirectory = null, jobsDirectory = null, statusReadFailed = false;
    let seen = {}, loadedJobs = false, launchDeadline = 0, launchMessage = '', settingsSaving = false;
    try { seen = JSON.parse(localStorage.getItem('atlas-agent-notifications-v1') || '{}'); } catch (_) { /* Optional notification memory. */ }
    const dialog = el('dialog', 'comment-dialog agent-dialog'); dialog.id = 'node-agent-dialog'; dialog.setAttribute('aria-label', tr('AI任务'));
    const header = el('div', 'comment-dialog-header'); header.append(el('h2', '', tr('AI任务')));
    globalThis.ResearchDismiss.bind(dialog);
    const body = el('div', 'dialog-body');
    const status = el('p', 'agent-service-state'); status.setAttribute('role', 'status');
    const connectionLink = button(tr('查看连接状态'), 'text-button agent-view-connections', () => { dialog.close(); showConnections(); });
    function requestLaunch() {
      if (!store.ready || online() || launchDeadline || (service?.state === 'starting' && heartbeatFresh())) return false;
      launchDeadline = Date.now() + 30000;
      launchMessage = tr('已请求启动，正在等待服务连接…'); render();
      return true;
    }
    const settings = el('div', 'agent-settings');
    const modelLabel = el('label', '', tr('默认模型 ')), modelSelect = el('select'); modelSelect.id = 'agent-model';
    function modelCapabilities(model) { return model ? (service?.capabilities?.models || []).find(m => m.model === model) || {} : service?.capabilities || {}; }
    const effortLabel = el('label', '', tr('默认推理强度 ')), effortSelect = el('select'); effortSelect.id = 'agent-effort';
    const reviewerLabel = el('label', '', tr('操作审批 ')), reviewerSelect = el('select'); reviewerSelect.id = 'agent-reviewer';
    const reviewerHelp = el('p', 'comment-help'); reviewerHelp.id = 'agent-reviewer-help'; reviewerSelect.setAttribute('aria-describedby', reviewerHelp.id);
    effortLabel.append(effortSelect); reviewerLabel.append(reviewerSelect); modelLabel.append(modelSelect); settings.append(modelLabel, effortLabel, reviewerLabel);
    const settingsState = el('p', 'comment-help', tr('全局默认设置用于所有项目的新任务；正在执行的任务不受影响。')); settingsState.setAttribute('role', 'status');
    const list = el('div', 'agent-job-list');
    const recordsHost = el('section', 'agent-records'); recordsHost.id = 'agent-task-records';
    body.append(status, connectionLink, settings, reviewerHelp, settingsState, list, recordsHost); dialog.append(header, body); document.body.append(dialog);
    const top = button(tr('AI任务'), 'text-button agent-open', () => open()); document.querySelector('.topbar-right').prepend(top);
    const toast = el('div', 'agent-toast'); toast.id = 'agent-toast'; toast.hidden = true; toast.setAttribute('role', 'status'); document.body.append(toast);
    const attention = el('section', 'agent-attention'); attention.id = 'agent-attention'; attention.hidden = true;
    attention.setAttribute('aria-label', tr('任务需要确认或回复'));
    if (attention.showPopover) attention.setAttribute('popover', 'manual');
    document.body.append(attention);
    const answered = new Set(), sending = new Set(), dismissed = new Set();
    const questionBodies = new Map();
    let attentionKey = '';
    let attentionQuestion = '';
    function hideAttention() {
      if (attention.matches(':popover-open')) attention.hidePopover();
      attention.hidden = true;
    }
    globalThis.ResearchDismiss.bind(attention, () => {
      if (sending.has(attentionQuestion)) return;
      dismissed.add(attentionQuestion); hideAttention(); top.focus({preventScroll: true});
    }, () => !attention.hidden);
    globalThis.ResearchDismiss.bind(toast, () => { toast.hidden = true; }, () => !toast.hidden);
    const questionKey = job => `${job.id}:${job.question.token}`;
    function placeAttention() {
      if (attention.hidden) return;
      if (document.querySelector('.action-confirmation:modal')) {
        if (attention.matches(':popover-open')) attention.hidePopover();
        return;
      }
      // A modal makes the rest of the document inert. Keep the notification
      // inside the current modal, then use the top layer to avoid clipping.
      const host = [...document.querySelectorAll('dialog[open]')].filter(d => d.matches(':modal')).at(-1) || document.body;
      if (attention.parentElement !== host) {
        if (attention.matches(':popover-open')) attention.hidePopover();
        host.append(attention);
      }
      if (attention.showPopover && !attention.matches(':popover-open')) attention.showPopover();
    }
    new MutationObserver(placeAttention).observe(document.body, {subtree: true, childList: true, attributes: true, attributeFilter: ['open']});
    function heartbeatFresh() {
      const age = Date.now() / 1000 - service?.heartbeat;
      return store.ready && serviceDirectory === store.directory && age >= 0 && age < 12;
    }
    function online() { return service?.state === 'ready' && heartbeatFresh(); }
    let settingsDirectory = null, savedModel = null, settingsRead = 0;
    function connectedText() {
      if (settingsDirectory !== store.directory) return tr('已连接');
      const model = savedModel || service.capabilities?.model;
      if (!model) return tr('已连接');
      const info = service.capabilities?.models?.find(m => m.model === model);
      const unavailable = savedModel && !info ? tr('（当前不可用）') : '';
      return tr`已连接 · 默认模型 ${info?.name || model}${unavailable}`;
    }
    function connectionStatus() {
      if (!store.ready) return {launching:false, state:'waiting', text:tr('待连接本地文件'),
        detail:tr`先连接上方的${tr.brand()}目录，网页才能读取本机服务状态。`};
      const launch = {launching: Boolean(launchDeadline || (service?.state === 'starting' && heartbeatFresh())), detail: launchMessage};
      if (launch.launching) return {...launch, state:'starting', text:tr('正在启动')};
      if (statusReadFailed && serviceDirectory === store.directory) return {...launch, state:'error', text:tr('状态读取失败')};
      if (online()) return {...launch, state:'connected', text:connectedText()};
      return {...launch, state:'offline', text:tr('未连接'), detail:launchMessage || tr('首次使用网页启动按钮，请先双击当前目录中的「Initialize.cmd」。')};
    }
    function currentJob(job) { return online() && active.has(job.status) && job.service_instance === service.instance_id; }
    let lastBasic;
    const connectedBasic = () => store.updateVersion && store.basicOnline() ? store.basicStatus.instance_id : undefined;
    async function beat(closed = false) {
      if (!store.ready) return;
      const basic = closed ? undefined : connectedBasic();
      await store.agentWrite('agent-clients', `${clientId}.json`, {schema_version: 1, heartbeat: Date.now() / 1000, closed,
        basic_instance:basic, update_version:basic ? store.updateVersion : undefined});
      lastBasic = basic;
      lastBeat = Date.now();
    }
    async function loadEffort(force = true) {
      if (settingsSaving) return;
      const directory = store.directory, read = ++settingsRead;
      let saved;
      try {
        saved = await store.agentRead('agent-settings', 'global.json');
      } catch (error) {
        if (read !== settingsRead || directory !== store.directory || settingsSaving) return;
        settingsDirectory = null;
        settingsState.textContent = tr`设置读取失败：${error.message}`;
        return;
      }
      if (read !== settingsRead || directory !== store.directory || settingsSaving) return;
      const changed = settingsDirectory !== directory || savedModel !== (saved?.model || null);
      settingsDirectory = directory;
      savedModel = saved?.model || null;
      if (!force && (!dialog.open || !changed)) return;
      effortSelect.replaceChildren();
      const cap = {...(service?.capabilities || {}), ...modelCapabilities(saved?.model)};
      modelSelect.replaceChildren();
      const defaultModel = el('option', '', tr('沿用 Codex')); defaultModel.value = ''; modelSelect.append(defaultModel);
      const visibleModels = (service?.capabilities?.models || []).filter(m => Number(/^gpt-(\d+)/i.exec(m.model)?.[1]) >= 6).sort((a,b) => b.model.localeCompare(a.model, undefined, {numeric:true}));
      for (const m of visibleModels) { const option = el('option', '', m.name || m.model); option.value = m.model; modelSelect.append(option); }
      if (saved?.model && ![...modelSelect.options].some(o => o.value === saved.model)) { const option = el('option', '', saved.model + tr('（当前不可用）')); option.value = saved.model; option.disabled = true; modelSelect.append(option); }
      modelSelect.value = saved?.model || ''; modelSelect.disabled = !store.ready || !online() || !service?.capabilities?.models?.length;
      effortSelect.append(el('option', '', tr`沿用 Codex${cap.default_effort ? tr`（${cap.default_effort}）` : ''}`)); effortSelect.firstChild.value = '';
      for (const value of cap.efforts || []) { const option = el('option', '', value); option.value = value; effortSelect.append(option); }
      if (saved?.effort && !(cap.efforts || []).includes(saved.effort)) {
        const option = el('option', '', tr`${saved.effort}（当前不可用）`); option.value = saved.effort; option.disabled = true; effortSelect.append(option);
      }
      effortSelect.value = saved?.effort || ''; effortSelect.disabled = !store.ready || !online();
      const modes = cap.approval_reviewers || ['user'];
      reviewerSelect.replaceChildren();
      for (const [value, text] of Object.entries(reviewerLabels)) {
        const option = el('option', '', text + (modes.includes(value) ? '' : tr('（当前不可用）')));
        option.value = value; option.disabled = !modes.includes(value); reviewerSelect.append(option);
      }
      const selected = saved?.approval_reviewer ?? 'user';
      if (!(selected in reviewerLabels)) {
        const option = el('option', '', tr('已保存的审批方式不可用')); option.value = selected; option.disabled = true; reviewerSelect.append(option);
      }
      reviewerSelect.value = selected; reviewerSelect.disabled = !store.ready || !online();
      reviewerHelp.hidden = !store.ready;
      reviewerHelp.textContent = tr('“帮我批准”由 Codex 审查操作权限，会使用额外模型调用；任务范围等问题仍会询问你。') +
        (modes.includes('auto_review') ? '' : ` ${tr.service(cap.approval_review_note) || tr('请连接支持自动审批的新版任务服务。')}`);
    }
    async function saveSetting(field, value) {
      if (settingsSaving) return;
      settingsSaving = true; modelSelect.disabled = effortSelect.disabled = reviewerSelect.disabled = true;
      try {
        if (field === 'approval_reviewer' && !(service?.capabilities?.approval_reviewers || ['user']).includes(value)) throw new Error(tr('所选审批方式当前不可用。'));
        const write = async () => {
          const saved = await store.agentRead('agent-settings', 'global.json');
          if (field === 'model' && saved?.effort && !(modelCapabilities(value).efforts || []).includes(saved.effort)) saved.effort = null;
          await store.agentWrite('agent-settings', 'global.json', {...saved, schema_version: 1, [field]: value, updated_at: new Date().toISOString()});
        };
        if (navigator.locks) await navigator.locks.request('atlas-agent-settings:global', write); else await write();
        settingsState.textContent = tr('已保存全局默认设置，从下一批任务生效；正在执行的任务不受影响。');
      } catch (e) { settingsState.textContent = tr`未保存：${e.message}`; }
      finally { settingsSaving = false; }
      await loadEffort();
      render();
    }
    modelSelect.addEventListener('change', () => saveSetting('model', modelSelect.value || null));
    effortSelect.addEventListener('change', () => saveSetting('effort', effortSelect.value || null));
    reviewerSelect.addEventListener('change', () => saveSetting('approval_reviewer', reviewerSelect.value));
    async function stop(job, control) {
      control.disabled = true;
      try {
        await store.agentWrite('agent-controls', `${job.id}.json`, {action: 'stop', at: new Date().toISOString()});
        control.textContent = tr('停止请求已发送');
        dialog.querySelector('.dialog-feedback')?.remove();
      } catch (e) { control.disabled = false; notify(tr`停止请求未保存：${e.message}`, {error: true}); }
    }
    function question(job, card) {
      const q = job.question;
      if (!q) return;
      const key = questionKey(job);
      const form = el('form', 'agent-question'); form.dataset.token = q.token;
      const p = q.params || {}, inputs = [];
      if (q.method === 'item/tool/requestUserInput') {
        for (const item of p.questions || []) {
          const label = el('label', '', item.question), input = el('input'); input.required = true; input.type = item.isSecret ? 'password' : 'text'; input.dataset.questionId = item.id;
          if (item.options?.length) {
            const choices = el('div', 'agent-answer-options');
            for (const option of item.options) choices.append(button(option.label, 'toolbar-button', () => { input.value = option.label; input.focus(); }));
            label.append(choices);
          }
          label.append(input); inputs.push(input); form.append(label);
        }
      } else {
        form.append(el('p', '', p.reason || tr('此操作需要你确认。')));
        if (p.command) form.append(el('pre', 'agent-operation', typeof p.command === 'string' ? p.command : JSON.stringify(p.command)));
        if (p.grantRoot || p.cwd) form.append(el('p', 'comment-help', tr`操作目录：${p.grantRoot || p.cwd}`));
        const details = el('details'); details.append(el('summary', '', tr('查看操作详情')), el('pre', 'agent-operation', JSON.stringify(p, null, 2))); form.append(details);
      }
      const feedback = el('p', 'agent-reply-feedback'); feedback.setAttribute('role', 'status');
      const actions = el('div', 'agent-question-actions');
      const submit = button(inputs.length ? tr('发送回复') : tr('允许本次操作'), 'comment-primary', () => {}); submit.type = 'submit'; actions.append(submit);
      form.append(feedback, actions);
      function submitted() {
        for (const control of form.querySelectorAll('button,input')) control.disabled = true;
        feedback.classList.remove('is-error'); feedback.textContent = tr('回复已发送，等待本机服务转交给 Codex。');
      }
      async function reply(value) {
        if (sending.has(key) || answered.has(key)) return;
        sending.add(key);
        for (const b of form.querySelectorAll('button')) b.disabled = true;
        feedback.classList.remove('is-error'); feedback.textContent = tr('正在发送…');
        try {
          const write = async () => {
            const current = await store.agentRead('agent-jobs', `${job.id}.json`);
            if (!online() || current?.service_instance !== service.instance_id || current.status !== 'waiting' || current.question?.token !== q.token) throw new Error(tr('此请求已结束、更新或断开，请打开任务查看状态。'));
            const filename = `${job.id}-${q.token}.json`;
            if (!await store.agentRead('agent-replies', filename)) await store.agentWrite('agent-replies', filename, value);
          };
          if (navigator.locks) await navigator.locks.request(`atlas-agent-reply:${key}`, write); else await write();
          answered.add(key); submitted();
        } catch (e) {
          for (const b of form.querySelectorAll('button')) b.disabled = false;
          feedback.classList.add('is-error'); feedback.textContent = tr`未发送：${e.message}`;
        } finally { sending.delete(key); }
      }
      form.addEventListener('submit', event => { event.preventDefault(); reply(inputs.length ? {answers: Object.fromEntries(inputs.map(i => [i.dataset.questionId, i.value]))} : {decision: 'accept'}); });
      if (!inputs.length) actions.append(button(tr('拒绝'), 'toolbar-button', () => reply({decision: 'decline'})));
      if (answered.has(key)) submitted();
      card.append(form);
    }
    function renderAttention() {
      const pending = jobs.filter(j => currentJob(j) && j.status === 'waiting' && j.question?.token).reverse();
      const pendingKeys = new Set(pending.map(questionKey));
      for (const key of questionBodies.keys()) if (!pendingKeys.has(key)) questionBodies.delete(key);
      const visible = pending.filter(j => !dismissed.has(questionKey(j)));
      const job = visible.find(j => questionKey(j) === attentionQuestion && !answered.has(attentionQuestion))
        || visible.find(j => !answered.has(questionKey(j))) || visible[0];
      if (!job) {
        hideAttention();
        // Keep the existing form and draft when the user only dismisses it.
        if (!pending.length) { attention.replaceChildren(); attentionKey = ''; attentionQuestion = ''; dismissed.clear(); }
        return;
      }
      const key = questionKey(job), nextKey = `${key}:${answered.has(key)}`;
      attentionQuestion = key;
      if (attentionKey !== nextKey) {
        attentionKey = nextKey;
        const heading = el('h3', '', `${job.question.method === 'item/tool/requestUserInput' ? tr('需要你回复') : tr('需要你确认')}${pending.length > 1 ? tr` · ${pending.length} 项` : ''}`);
        heading.setAttribute('role', 'status');
        const title = el('div', 'agent-attention-header');
        title.append(heading, button(tr('查看任务'), 'text-button', () => open(job.project_id)));
        let cached = questionBodies.get(key);
        if (cached?.state !== nextKey) {
          const content = el('div', 'agent-attention-body');
          content.append(el('p', 'agent-attention-context', `${nodes.get(job.project_id)?.title || job.project_id} · ${job.node_title || job.node_id}`));
          content.append(el('p', 'comment-help agent-sound-error'));
          question(job, content);
          cached = {state: nextKey, content};
          questionBodies.set(key, cached);
        }
        attention.replaceChildren(title, cached.content);
      }
      const soundError = attention.querySelector('.agent-sound-error');
      soundError.textContent = job.question.sound_error || ''; soundError.hidden = !job.question.sound_error;
      attention.hidden = false; toast.hidden = true; placeAttention();
    }
    function render() {
      if (online()) { launchDeadline = 0; launchMessage = ''; }
      if (launchDeadline && Date.now() >= launchDeadline) { launchDeadline = 0; launchMessage = tr('尚未连接。若已取消浏览器提示，可点击重试。若未设置网页启动入口，请双击「Initialize.cmd」。'); }
      status.textContent = !store.ready ? tr`请先连接${tr.brand()}目录，以便读取服务状态。` : online() ? tr`本机服务${connectedText()}` : tr('本机服务未连接。');
      connectionLink.hidden = online(); settings.hidden = !store.ready;
      onConnectionChange();
      const count = jobs.filter(currentJob).length;
      const needsReply = jobs.some(j => currentJob(j) && j.status === 'waiting' && j.question?.token && !answered.has(questionKey(j)));
      top.textContent = count ? tr`AI任务 · ${count}${needsReply ? tr(' · 待回复') : ''}` : tr('AI任务');
      renderAttention();
      if (!dialog.open) return;
      const waitingSent = jobs.filter(j => j.status === 'waiting' && j.question?.token && answered.has(questionKey(j)));
      const disconnected = store.ready && jobsDirectory === store.directory && !online() ? jobs.filter(j => active.has(j.status) && j.thread_id) : [];
      const nextSignature = JSON.stringify([online(), service?.instance_id, jobs, waitingSent.map(j => j.id), disconnected.map(j => j.id)]);
      if (nextSignature === signature) return;
      signature = nextSignature;
      const scroll = body.scrollTop;
      const expanded = new Set([...list.querySelectorAll('.agent-job details[open]')].map(d => `${d.closest('.agent-job').dataset.jobId}:${d.className}`));
      list.replaceChildren();
      const current = el('section', 'agent-current'); current.append(el('h3', '', tr('当前任务')));
      if (!count) current.append(el('p', 'comment-help', online() ? tr('暂无进行中的任务。在节点右键菜单选择“AI任务 → 处理”。') : tr('连接服务后显示当前任务。')));
      list.append(current);
      for (const job of jobs.filter(currentJob)) {
        const card = el('section', 'agent-job'); card.dataset.jobId = job.id;
        const state = waitingSent.includes(job) ? tr('回复已发送') : job.awaiting_activity && job.status === 'running' ? tr('回复已转交') : labels[job.status] || job.status;
        card.append(el('h3', '', `${job.agent_role === editorRole ? tr('优化详情 · ') : ''}${job.node_title || job.node_id} · ${state}`));
        card.firstElementChild.tabIndex = 0;
        if (job.agent_role === editorRole) card.append(el('p', 'comment-help agent-role', tr`${tr.brand()}编辑 agent · 独立会话`));
        if (job.session_mode === 'new') card.append(el('p', 'comment-help agent-role', tr('独立新对话')));
        card.append(el('p', 'agent-job-message', waitingSent.includes(job) ? tr('等待本机服务转交给 Codex。') : tr.service(job.message) || tr('等待服务接收')));
        if (job.reply_forwarded_at && !job.awaiting_activity) card.append(el('p', 'comment-help', tr('上一次回复已转交给 Codex。')));
        const elapsed = job.started_at ? Math.max(0, Math.floor((Date.now() - Date.parse(job.started_at)) / 60000)) : null;
        card.append(el('p', 'comment-help', `${nodes.get(job.project_id)?.title || job.project_id}${Number.isFinite(elapsed) ? tr` · 已记录运行约 ${elapsed} 分钟` : ''}${job.effort ? tr` · 推理 ${job.effort}` : ''} · ${reviewerLabels[job.approval_reviewer] || reviewerLabels.user}`));
        if (job.approval_review) {
          const review = job.approval_review, details = el('details', 'agent-approval-review');
          details.open = expanded.has(`${job.id}:agent-approval-review`);
          details.append(el('summary', '', tr`自动审批：${reviewLabels[review.status] || tr('状态已更新')}`));
          if (review.rationale) details.append(el('p', 'agent-job-message', review.rationale));
          card.append(details);
        }
        if (job.approval_warning) card.append(el('p', 'agent-job-message', tr.service(job.approval_warning)));
        const openApp = appLink(job.thread_id);
        if (openApp) card.append(openApp);
        const control = button(tr('停止任务'), 'toolbar-button agent-stop', () => stop(job, control)); card.append(control);
        card.append(button(tr('查看节点留言'), 'toolbar-button', () => { dialog.close(); showRecords(job.node_id); }));
        if (job.thread_id) card.append(el('p', 'comment-help agent-thread-id', tr`会话：${job.thread_id}`));
        if (job.status === 'waiting' && job.question) card.append(button(tr('在右下角确认或回复'), 'toolbar-button agent-reopen-question', () => {
          attentionQuestion = questionKey(job);
          dismissed.delete(attentionQuestion); renderAttention(); attention.querySelector('input,form button')?.focus();
        }));
        if (job.output) { const details = el('details', 'agent-execution-record'); details.open = expanded.has(`${job.id}:agent-execution-record`); details.append(el('summary', '', tr('执行记录')), el('pre', 'agent-output', job.output)); card.append(details); }
        current.append(card);
      }
      for (const job of disconnected) {
        const card = el('section', 'agent-job'); card.dataset.jobId = job.id;
        card.append(el('h3', '', tr`${job.node_title || job.node_id} · 服务断开`),
          el('p', 'agent-job-message', tr`最后记录：${tr.service(job.message) || labels[job.status]}。请在 App 核对当前状态。`));
        card.firstElementChild.tabIndex = 0;
        const link = appLink(job.thread_id);
        if (link) card.append(link);
        card.append(button(tr('查看节点留言'), 'toolbar-button', () => { dialog.close(); showRecords(job.node_id); }));
        current.append(card);
      }
      body.scrollTop = scroll;
    }
    async function poll() {
      if (pollPromise) return pollPromise;
      pollPromise = readStatus();
      try { return await pollPromise; }
      finally { pollPromise = null; }
    }
    async function readStatus() {
      if (!await store.checkDirectoryAccess()) {
        service = serviceDirectory = null;
        statusReadFailed = false;
        launchDeadline = 0;
        launchMessage = '';
        render();
        return;
      }
      const directory = store.directory;
      try {
        if (directory !== serviceDirectory || lastBasic !== connectedBasic() || Date.now() - lastBeat > 15000) await beat();
        const beforeCap = JSON.stringify(service?.capabilities);
        const nextService = await store.agentRead(null, 'agent-service.json');
        if (directory !== store.directory || (!nextService && heartbeatFresh())) return;
        service = nextService;
        serviceDirectory = directory;
        statusReadFailed = false;
        const rows = await store.readFolder('agent-jobs', (j, name) => j.schema_version === 1 && name === `${j.id}.json` && typeof j.status === 'string');
        const requests = await store.readFolder('agent-requests', (j, name) => j.schema_version === 1 && name === `${j.id}.json`);
        const requestById = new Map(requests.map(r => [r.id, r]));
        for (const row of rows) row.service_instance ||= requestById.get(row.id)?.service_instance;
        const known = new Set(rows.map(j => j.id));
        for (const r of requests) if (!known.has(r.id)) rows.push({...r, node_title: r.context?.title, status: 'queued', message: tr('等待本机服务接收')});
        if (directory !== store.directory) return;
        jobs = rows.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
        jobsDirectory = directory;
        for (const job of jobs.filter(j => j.status === 'waiting' && j.question?.token)) {
          if (!answered.has(questionKey(job)) && await store.agentRead('agent-replies', `${job.id}-${job.question.token}.json`)) answered.add(questionKey(job));
        }
        let latestResultSignature = resultSignature;
        if (!document.hidden && Date.now() - lastResultCheck >= 5000) {
          lastResultCheck = Date.now();
          latestResultSignature = await store.resultSignature();
        }
        const completed = jobs.filter(j => !active.has(j.status) && !seen[j.id]);
        if (completed.length) {
          const latest = completed[0];
          if (loadedJobs) {
            const message = latest.publication_error ? tr` · ${tr.brand()} HTML 更新失败：${latest.publication_error}` : '';
            toast.replaceChildren(el('span', '', tr`${latest.node_title || tr('节点任务')}：${labels[latest.status] || latest.status}${message}`), button(tr('查看处理结果'), 'toolbar-button', () => {
              toast.hidden = true; dialog.close();
              const requests = latest.requests || [];
              showRecords(latest.node_id, requests.length === 1 ? requests[0].id : null);
            }));
            toast.hidden = false;
          }
          completed.forEach(j => { seen[j.id] = j.status; });
          try { localStorage.setItem('atlas-agent-notifications-v1', JSON.stringify(seen)); } catch (_) { /* Keep in memory. */ }
        }
        const resultsChanged = latestResultSignature !== resultSignature;
        const checkPublication = completed.some(job => job.status === 'done' && !job.publication_error)
          || (resultSignature !== null && resultsChanged && !jobs.length);
        if (completed.length || resultsChanged) {
          if (store.loading) await store.loading;
          await store.refresh();
          resultSignature = latestResultSignature;
        }
        loadedJobs = true;
        if (online() || dialog.open) await loadEffort(dialog.open && beforeCap !== JSON.stringify(service?.capabilities));
        render();
        if (checkPublication) await onPublicationCheck();
      } catch (e) {
        if (directory !== store.directory) return;
        if (globalThis.ResearchInteractionStore.fileTemporarilyBusy(e) && heartbeatFresh()) return;
        statusReadFailed = true;
        serviceDirectory = directory;
        service = null;
        render();
        if (dialog.open) status.textContent = tr`任务状态读取失败：${e.message}`;
      }
    }
    async function open() {
      dialog.querySelector('.dialog-feedback')?.remove();
      if (!dialog.open) dialog.showModal();
      signature = ''; render(); await poll();
      await loadEffort();
      render();
    }
    async function effortOptions(nodeId, {model} = {}) {
      await poll();
      const saved = store.ready ? await store.agentRead('agent-settings', 'global.json') : null;
      const selectedModel = model === undefined ? saved?.model || null : model;
      const cap = modelCapabilities(selectedModel), models = service?.capabilities?.models || [];
      const inheritedEffort = model !== undefined && !(cap.efforts || []).includes(saved?.effort) ? null : saved?.effort || null;
      return {online: online(), saved: inheritedEffort, defaultEffort: cap.default_effort || null,
        efforts: online() ? [...(cap.efforts || [])] : [],
        savedModel: saved?.model || null, defaultModel: service?.capabilities?.model || null,
        models: online() ? models.filter(m => !m.hidden || m.model === selectedModel).map(m => ({model: m.model, name: m.name || m.model})) : [],
        modelReady: online() && models.length > 0};
    }
    async function start(entryId, request = null, options = {}) {
      const submit = () => submitTask(entryId, request, options);
      return navigator.locks ? navigator.locks.request('atlas-task-submit', submit) : submit();
    }
    async function submitTask(entryId, request, {model, effort, agentRole, sessionMode = 'project', retryResult = null}) {
      if (starting) {
        if (request) throw new Error(tr('正在提交任务，请稍后重试。'));
        return;
      }
      const nodeId = nodes.get(entryId)?.reference_to || entryId;
      const role = request?.agent_role || agentRole || null;
      starting = true;
      let savedOptimization = false;
      try {
        if (role && role !== editorRole) throw new Error(tr('任务角色无效，未启动。'));
        if (!store.ready) await store.connect();
        await store.refresh();
        // Wait for background reads, then check the queue under the submission lock.
        if (pollPromise) await pollPromise;
        await poll();
        const reserved = new Map(jobs.filter(currentJob).flatMap(job => (job.requests || []).map(item => [item.id, {item, job}])));
        let requests = store.list({nodeId, kind: 'request'}).filter(r => (r.agent_role || null) === role).slice().reverse();
        if (request) {
          const pending = reserved.get(request.id);
          if (pending) {
            if (pending.item.revision === request.revision && pending.item.body === request.body &&
                (pending.job.session_mode || 'project') === sessionMode) return;
            throw new Error(tr('这条留言已有任务在处理。请打开现有任务，或另写一条留言。'));
          }
          const current = requests.find(r => r.id === request.id);
          if (!current || current.revision !== request.revision || current.body !== request.body || current.updated_at !== request.updated_at) throw new Error(tr('这条留言已更新、撤回或处理，请重新核对后提交。'));
          if (retryResult) {
            const result = store.resultFor(current);
            if (result?.status !== 'blocked' || result.owner !== retryResult.owner || result.updated_at !== retryResult.updated_at) throw new Error(tr('接续记录已更新，请重新核对后重试。'));
          }
          requests = [current];
        } else if (role !== editorRole) {
          requests = requests.filter(r => store.resultFor(r)?.status !== 'blocked');
          const available = requests.filter(r => !reserved.has(r.id));
          if (!available.length && requests.length) { await open(ownerOf(nodeId)); return; }
          requests = available;
        }
        if (!requests.length && role !== editorRole) { notify(tr('当前节点没有待处理的 AI 留言。已中断的任务可在「待接续」中打开或重新提交。')); return; }
        if (!online()) {
          if (request) throw Object.assign(new Error(tr('请在「连接状态」启动本机服务，再处理已保存的留言。')), {code: 'SERVICE_OFFLINE'});
          showConnections(); return;
        }
        if (role === editorRole && !service.capabilities?.overview_editor) throw new Error(tr`当前本机服务尚不支持独立${tr.brand()}编辑，请更新并重启服务后重试。`);
        if (sessionMode === 'new' && !service.capabilities?.parallel_sessions) throw new Error(tr('请更新并重启本机服务，再使用新对话处理。'));
        if (requests.some(r => store.claimFor(r)?.status === 'active')) throw new Error(tr('留言已有 AI 认领，请先核对处理进度，未重复启动。'));
        const project = ownerOf(nodeId), settings = await store.agentRead('agent-settings', 'global.json');
        const selectedModel = model === undefined ? settings?.model || null : model;
        if (selectedModel && !(service.capabilities?.models || []).some(m => m.model === selectedModel)) throw new Error(tr('所选模型当前不可用，请在 AI任务中重新选择。'));
        const inheritedEffort = model !== undefined && !(modelCapabilities(selectedModel).efforts || []).includes(settings?.effort) ? null : settings?.effort || null;
        const selectedEffort = effort === undefined ? inheritedEffort : effort;
        if (selectedEffort && !(modelCapabilities(selectedModel).efforts || []).includes(selectedEffort)) throw new Error(tr('所选推理强度当前不可用，请重新选择。'));
        const selectedReviewer = settings?.approval_reviewer ?? 'user';
        if (!(service.capabilities?.approval_reviewers || ['user']).includes(selectedReviewer)) throw new Error(tr('所选审批方式当前不可用，请在任务面板重新选择；未自动更换审批方式。'));
        if (role === editorRole && !request) {
          const node = nodes.get(nodeId);
          if (!node || !nodeAddress(entryId).length) throw new Error(tr('网页中的节点已移除，请重新选择节点后提交。'));
          // Reuse a saved, unsubmitted command on retry; never gather unrelated notes or requests.
          let pending = requests.find(r => r.body === editorTask);
          if (pending && reserved.has(pending.id)) { await open(ownerOf(nodeId)); return; }
          if (!pending) pending = await store.save({id: crypto.randomUUID(), kind: 'request', agent_role: editorRole,
            project_id: project, node_id: nodeId, node_title: node.title, request_type: 'task',
            body: editorTask, created_at: new Date().toISOString(), deleted: false,
            context: {id: nodeId, title: node.title}, target_changes: []});
          requests = [pending]; savedOptimization = true;
        }
        const path = nodeAddress(entryId), node = nodes.get(nodeId);
        if (!node || path[0]?.id !== project) throw new Error(tr('网页中的节点已变化，请重新选择节点后提交。'));
        const review = taskReview(entryId);
        const id = crypto.randomUUID();
        await store.agentWrite('agent-requests', `${id}.json`, {schema_version: 1, id, service_instance: service.instance_id,
          project_id: project, node_id: nodeId, created_at: new Date().toISOString(), model: selectedModel, effort: selectedEffort, approval_reviewer: selectedReviewer,
          ...(role ? {agent_role: role} : {}),
          ...(sessionMode === 'new' ? {session_mode: sessionMode} : {}),
          requests: requests.map(r => ({id: r.id, revision: r.revision, body: r.body, updated_at: r.updated_at})),
          context: {title: node.title, intro: node.intro ?? node.summary, path, source_ids: node.source_ids || [], review}});
        await poll();
        if (!request) notify(role === editorRole ? tr`已交给独立编辑 agent 优化“${node.title}”的详情，可从顶部“任务”查看或停止。` : tr`已提交“${node.title}”的 ${requests.length} 条留言，可从顶部“任务”查看或停止。`);
      } catch (e) {
        if (request) throw e;
        notify(e.name === 'AbortError' ? tr('已取消，没有启动任务。') : `${e.message}${savedOptimization ? tr(' 优化命令已保存，再次点击“优化节点详情”可重试。') : ''}`, {error: true});
      }
      finally { starting = false; }
    }
    setInterval(poll, 2000);
    window.addEventListener('focus', poll);
    window.addEventListener('pagehide', () => { beat(true).catch(() => {}); });
    window.addEventListener('pageshow', () => { lastBeat = 0; poll(); });
    async function optimize(entryId, options = {}) {
      const nodeId = nodes.get(entryId)?.reference_to || entryId;
      const submit = () => start(entryId, null, {...options, agentRole: editorRole});
      if (navigator.locks) return navigator.locks.request(`atlas-editor-submit:${nodeId}`, submit);
      return submit();
    }
    return {refreshLanguage: render, materialTracking: () => online() && serviceDirectory === store.directory && service.material_tracking === true, start, optimize, poll, open, effortOptions, recordsHost, requestLaunch, connectionStatus,
      findJob: id => store.ready && jobsDirectory === store.directory ? jobs.find(job => job.id === id && active.has(job.status)) : null,
      hasActiveTask: id => store.ready && jobsDirectory === store.directory && jobs.some(job => active.has(job.status) && job.requests?.some(item => item.id === id)),
      threadForTask: record => store.ready && jobsDirectory === store.directory
        ? jobs.find(job => active.has(job.status) && job.thread_id &&
          job.requests?.some(item => item.id === record.id && item.revision === record.revision))?.thread_id : undefined,
      canReloadPublication: () => !starting && !jobs.some(job => currentJob(job) && job.status === 'waiting'),
      isOpen: () => dialog.open, close: () => dialog.close()};
  }
  globalThis.ResearchNodeAgent = {create, appLink};
})();
