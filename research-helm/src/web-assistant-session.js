/* Only the initiating page's trusted Start gesture may attempt the external link.
   Reconciliation (including after a reload) can only offer a manual link. */
(() => {
  'use strict';
  const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function create({store, showConnections}) {
    const pageId = crypto.randomUUID();
    const key = JSON.stringify(['helm-web-assistant-pending-v1', document.documentElement.dataset.workspaceId, location.pathname]);
    const panel = document.createElement('div');
    panel.id = 'web-assistant-launch';
    panel.setAttribute('role', 'status');
    // Reserve space in the existing footer. The same link follows the user
    // back to the project list without sitting on top of map or detail controls.
    const workspace = document.getElementById('project-workspace');
    const controls = workspace.querySelector('.canvas-bottom .zoom-controls');
    const cards = document.getElementById('project-cards');
    const place = () => (workspace.hidden ? cards : controls).before(panel);
    place();
    new MutationObserver(place).observe(workspace, {attributes:true, attributeFilter:['hidden']});
    let pending, busy = false, generation = 0, foreground = 0, clearTimer;
    try {
      const saved = JSON.parse(sessionStorage.getItem(key));
      if (saved?.kind === 'web-assistant' && uuid(saved.id) && uuid(saved.page_id)) pending = saved;
    } catch (_) { /* Check availability before writing a new request. */ }
    const progress = () => {
      clearTimeout(clearTimer);
      panel.textContent = tr('正在启动网页助手…');
    };
    function failure(message) {
      clearTimeout(clearTimer);
      panel.textContent = message;
      clearTimer = setTimeout(() => panel.replaceChildren(), 18000);
    }
    function forget() {
      pending = null;
      try { sessionStorage.removeItem(key); } catch (_) { /* A surviving entry can only be checked again. */ }
    }
    const offline = () => tr('AI 服务未连接。请在连接状态中核对后重试。');
    const uncertain = () => tr('暂时无法确认网页助手状态。请检查连接后再次点击启动，先核对原请求。');
    const changed = () => tr('AI 服务或设置已变化。请重新打开菜单核对后启动。');
    const live = service => {
      const age = Date.now() / 1000 - service?.heartbeat;
      return service?.state === 'ready' && age >= 0 && age < 12 && uuid(service.instance_id);
    };
    function explain(code) {
      switch (code) {
        case 'settings': return changed();
        case 'stale': case 'interrupted': return tr('网页助手请求已失效或中断，未自动重试。请核对后重新启动。');
        case 'guide': return tr('无法读取本机 OVERVIEW_ASSISTANT.md。请检查文件后重试。');
        case 'guide_turn': return tr('网页助手未完成引导或未确认就绪。请检查 AI 服务后重试。');
        case 'release': return tr('网页助手交接失败，无法确认会话已正常保存并释放。请先在 Codex 中核对。');
        default: return tr('未能建立独立网页助手会话。请检查 AI 服务后重试。');
      }
    }
    async function check(request, directory, attempt, ticket) {
      const name = request.id + '.json', deadline = Date.now() + 135000;
      const current = () => attempt === generation && directory === store.directory && store.ready;
      while (current() && Date.now() < deadline) {
        const receipt = await store.readOperation('session-results', name);
        if (!current()) break;
        if (receipt && (receipt.kind !== 'web-assistant-result' || receipt.schema_version !== 1 ||
            ['id','page_id','service_instance','created_at'].some(k => request[k] !== receipt[k]))) {
          return failure(tr('网页助手回执与请求不符。请核对本机记录。'));
        }
        if (receipt?.status === 'failed') {
          forget();
          return failure(explain(receipt.error));
        }
        if (!receipt || receipt.status !== 'starting') {
          const source = await store.readOperation('session-requests', name);
          if (!current()) break;
          if (!receipt && !source) {
            forget();
            return failure(tr('未找到网页助手请求。请核对目录后重新启动。'));
          }
          if (!source || Object.keys(source).length !== Object.keys(request).length ||
              !Object.keys(request).every(k => source[k] === request[k]))
            return failure(tr('网页助手回执与请求不符。请核对本机记录。'));
        }
        const service = await store.readOperation(null, 'agent-service.json');
        if (!current()) break;
        if (receipt?.status === 'ready') {
          // Older writers reported release even when forced cleanup ended the process.
          // Keep the pending ID on an inconsistent receipt. A manual retry
          // must check the same request instead of launching another writer.
          if (receipt.released !== true || receipt.writer_exit_code !== 0)
            return failure(explain('release'));
          const link = ResearchNodeAgent.appLink(receipt.thread_id);
          if (!link) return failure(tr('网页助手回执与请求不符。请核对本机记录。'));
          forget();
          link.textContent = tr('在应用中打开');
          panel.replaceChildren(link);
          // The browser may prompt, refuse or silently ignore the URL. Never infer success.
          if (ticket === foreground && request.page_id === pageId && !document.hidden && document.hasFocus() &&
              live(service) && service.instance_id === request.service_instance) {
            try { link.click(); } catch (_) { /* Leave only the same manual action. */ }
          }
          return;
        }
        if (receipt && receipt.status !== 'starting')
          return failure(tr('网页助手回执与请求不符。请核对本机记录。'));
        if (!live(service)) break;
        if (service.instance_id !== request.service_instance) {
          forget();
          return failure(explain('interrupted'));
        }
        await wait(450);
      }
      if (attempt === generation) failure(uncertain());
    }
    async function start(options, effort, reconcile = false) {
      if (busy || (reconcile && !pending)) return;
      busy = true;
      const attempt = ++generation, ticket = foreground, directory = store.directory;
      try {
        if (!store.ready || !directory) {
          if (!reconcile) showConnections();
          return;
        }
        progress();
        if (pending) return await check(pending, directory, attempt);
        const settings = await store.readOperation('agent-settings', 'global.json');
        const service = await store.readOperation(null, 'agent-service.json');
        if (!live(service)) return failure(offline());
        const cap = service.capabilities;
        if (!cap?.web_assistant || cap.web_assistant_clean_exit !== true) return failure(tr('当前 AI 服务不支持网页助手。请更新并重启 AI 服务。'));
        const override = options.modelOverride;
        if (override && (!options.assistantModels || cap.web_assistant_model_selection !== true)) return failure(changed());
        const model = override || settings?.model || cap.model, reviewer = settings?.approval_reviewer ?? 'user';
        const levels = override || settings?.model ? cap.models?.find(m => !m.hidden && m.model === model) : cap;
        const inherited = override && !levels?.efforts?.includes(settings?.effort) ? null : settings?.effort;
        const chosen = effort ?? (inherited || levels?.default_effort);
        if (!options.online || options.serviceInstance !== service.instance_id ||
            !model || model !== (override || options.savedModel || options.defaultModel) || !levels ||
            (chosen && !levels.efforts?.includes(chosen)) ||
            !(cap.approval_reviewers || ['user']).includes(reviewer)) return failure(changed());
        if (attempt !== generation || !store.ready || directory !== store.directory) return failure(changed());
        const request = {schema_version:1, kind:'web-assistant', id:crypto.randomUUID(), page_id:pageId,
          service_instance:service.instance_id, created_at:new Date().toISOString(),
          model, ...(override ? {model_override:true} : {}), effort:effort ?? null, approval_reviewer:reviewer};
        try { sessionStorage.setItem(key, JSON.stringify(request)); }
        catch (_) { return failure(tr('无法保存网页助手请求编号。请允许此页面使用会话存储后重试。')); }
        pending = request;
        try { await store.saveWebAssistant(request, directory); }
        catch (_) { return await check(request, directory, attempt); }
        await check(request, directory, attempt, ticket);
      } catch (_) {
        if (attempt === generation) failure(pending ? uncertain() : offline());
      } finally {
        if (attempt === generation) busy = false;
      }
    }
    window.addEventListener('blur', () => { ++foreground; });
    document.addEventListener('visibilitychange', () => { if (document.hidden) ++foreground; });
    window.addEventListener('pagehide', () => { ++generation; ++foreground; busy = false; });
    window.addEventListener('pageshow', async () => {
      const attempt = generation;
      for (let i = 0; pending && !store.ready && i < 60; ++i) await wait(250);
      if (pending && !busy && attempt === generation && store.ready) start(null, null, true);
    });
    return {start};
  }
  globalThis.ResearchWebAssistantSession = {create};
})();
