/* Explicit restores use the local service, without a model turn. */
(() => {
  'use strict';
  const {workspaceLabel} = document.documentElement.dataset;
  const key = 'research-atlas-review-reverts-v1';
  const stable = value => JSON.stringify(value, (_, item) => item && !Array.isArray(item) && typeof item === 'object'
    ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]])) : item);
  const equal = (a, b) => stable(a) === stable(b);
  function create({store, notify, onComplete, refreshPage}) {
    let bindings = [], polling = false;
    const messages = new Map(), submitting = new Set();
    const readPending = () => {
      try { const value = JSON.parse(localStorage.getItem(key) || '{}'); return value && !Array.isArray(value) && typeof value === 'object' ? value : {}; }
      catch (_) { return {}; }
    };
    const locked = fn => navigator.locks ? navigator.locks.request('atlas-review-revert', fn) : fn();
    const nodeKey = (project, id) => `${project}:${id}`;
    function reason(change) {
      const before = change.before;
      if (!before) return tr('没有已确认的旧版，无法恢复；新增节点可使用回收站。');
      if (before.snapshot_version !== 2) return tr('旧确认记录不完整，无法自动恢复。');
      const required = before.reference_to ? ['id', 'parent', 'title', 'reference_to']
        : ['id', 'change_notice', ...globalThis.ResearchReview.fields.map(([field]) => field).filter(field => !['reference_to','personal_findings','personal_next_step','related_files','node_tags'].includes(field))];
      return required.some(field => !Object.hasOwn(before, field)) ? tr('旧确认记录缺少字段，无法完整恢复。') : '';
    }
    function render(binding) {
      const {button, confirm, feedback, change, project} = binding;
      const id = nodeKey(project, change.id), unavailable = reason(change);
      const pending = Object.values(readPending()).find(r => r.project_id === project && r.node_id === change.id);
      const busy = submitting.has(id) || Boolean(pending);
      const reconnect = pending?.service_instance?.startsWith('basic-') && !store.basicOnline();
      button.disabled = Boolean(unavailable) || submitting.has(id) || (busy && !reconnect);
      binding.reconnect = reconnect ? pending.id : null;
      button.textContent = reconnect ? tr('重新连接基础服务') : busy ? tr('正在撤销…') : button.dataset.publicationOnly ? tr('撤销研究发布变更') : tr('撤销变更');
      button.title = reconnect ? button.textContent : unavailable || tr`恢复此项左侧的上次确认版本，并重新生成${tr.brand()}`;
      if (confirm) confirm.disabled = busy;
      feedback.textContent = unavailable || messages.get(id) || (pending ? tr('撤销请求已保存，等待本机服务；正在执行的任务会先完成。') : '');
      feedback.hidden = !feedback.textContent;
    }
    function renderAll() { bindings = bindings.filter(b => b.button.isConnected); bindings.forEach(render); }
    async function submit(binding) {
      const {change, project} = binding, id = nodeKey(project, change.id);
      if (submitting.has(id) || reason(change)) return;
      const reconnect = binding.reconnect;
      submitting.add(id); messages.set(id, reconnect ? tr('正在核对原请求…') : tr('正在保存撤销请求…')); renderAll();
      try {
        await locked(async () => {
          const pending = readPending();
          if (reconnect) {
            // Never issue a new revert if the receipt arrived while acquiring the lock.
            if (pending[reconnect]) {
              if (!store.ready) await store.connect();
              await store.requireBasic();
              messages.delete(id);
            }
            return;
          }
          if (Object.values(pending).some(r => r.project_id === project && r.node_id === change.id)) return;
          if (!store.ready) await store.connect();
          const service = await store.operationService('review_revert');
          const request = {schema_version: 1, kind: 'review-revert', id: crypto.randomUUID(),
            service_instance: service.instance_id, project_id: project, node_id: change.id,
            before: change.before, expected: change.after || null, created_at: new Date().toISOString()};
          pending[request.id] = request; localStorage.setItem(key, JSON.stringify(pending));
          try { await store.saveReviewRevert(request); }
          catch (error) {
            const committed = await store.readOperation(store.requestFolder(request), `${request.id}.json`).catch(() => undefined);
            if (committed === null) {
              delete pending[request.id]; localStorage.setItem(key, JSON.stringify(pending));
              throw error;
            }
            if (!equal(committed, request)) {
              messages.set(id, tr('请求结果尚未确认，请核对原请求。'));
              return;
            }
          }
          messages.set(id, tr('撤销请求已保存，等待本机服务；正在执行的任务会先完成。'));
        });
      } catch (error) {
        messages.set(id, reconnect ? error.message : error.name === 'AbortError' ? tr('已取消，没有撤销变更。') : tr`未撤销：${error.message}`);
      } finally { submitting.delete(id); renderAll(); }
      await poll();
    }
    async function poll() {
      if (!store.ready || polling) return;
      polling = true;
      try {
        let refresh = false;
        for (const request of Object.values(readPending())) {
          if (!request?.id || !/^[a-z0-9-]{8,80}$/i.test(request.id)) continue;
          const result = await store.agentRead('review-results', `${request.id}.json`);
          if (!result) {
            // A closed tab may have persisted its intent before the file write.
            // The same lock covers submission, so this cannot cancel an in-flight save.
            await locked(async () => {
              const pending = readPending();
              if (!equal(pending[request.id], request)) return;
              const id = nodeKey(request.project_id, request.node_id);
              if (request.service_instance?.startsWith('basic-') && !store.basicOnline()) {
                messages.set(id, tr('请求结果尚未确认，请重新连接基础服务以核对原请求。'));
                return;
              }
              if (messages.get(id) === tr('请求结果尚未确认，请重新连接基础服务以核对原请求。')) messages.delete(id);
              if (!await store.readOperation(store.requestFolder(request), `${request.id}.json`)) {
                delete pending[request.id]; localStorage.setItem(key, JSON.stringify(pending));
                messages.set(nodeKey(request.project_id, request.node_id), tr('上次撤销请求未保存，原内容保留，可以重试。'));
              }
            });
            continue;
          }
          if (!result || result.id !== request.id || !['done', 'failed'].includes(result.status)) continue;
          await locked(async () => {
            const pending = readPending();
            if (!equal(pending[request.id], request)) return;
            const saved = await store.agentRead(store.requestFolder(request), `${request.id}.json`);
            if (!equal(saved, request)) throw new Error(tr('撤销请求已变化，请核对后重新操作。'));
            const id = nodeKey(request.project_id, request.node_id);
            if (result.status === 'done') {
              if (result.node_id !== request.node_id || !equal(result.restored, request.before)) throw new Error(tr('恢复回执与所选旧版不符，未清除待确认标记。'));
              await onComplete(request);
              messages.set(id, tr.service(result.message, 'review-revert')); refresh = true;
            } else {
              messages.set(id, tr.service(result.message, 'review-revert') || tr('撤销未完成，原变更仍保留。'));
              notify(tr.service(result.message, 'review-revert') || tr('撤销未完成。'), {error: true});
            }
            delete pending[request.id]; localStorage.setItem(key, JSON.stringify(pending));
          });
        }
        renderAll();
        if (refresh) { notify(tr`已撤销所选变更，正在刷新${tr.brand()}。`); refreshPage(); }
      } catch (error) {
        for (const request of Object.values(readPending())) messages.set(nodeKey(request.project_id, request.node_id), error.message);
        renderAll();
      } finally { polling = false; }
    }
    function bind(button, confirm, feedback, change, project) {
      const binding = {button, confirm, feedback, change, project};
      bindings.push(binding); render(binding);
      button.addEventListener('click', () => submit(binding));
    }
    setInterval(poll, 1500);
    window.addEventListener('focus', poll);
    return {bind, poll};
  }
  globalThis.ResearchReviewRevert = {create};
})();
