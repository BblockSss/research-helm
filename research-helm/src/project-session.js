/* Resolve receipts left by older pages. This page never requests a reset. */
(() => {
  'use strict';
  function create({store, notify, projectTitle}) {
    const key = 'research-atlas-session-reset-pending-v1';
    let polling = false;
    const pending = () => JSON.parse(localStorage.getItem(key) || '{}');
    const locked = action => navigator.locks ? navigator.locks.request('atlas-session-reset', action) : action();
    function forget(project) {
      const all = pending();
      delete all[project];
      localStorage.setItem(key, JSON.stringify(all));
    }
    async function poll() {
      if (!store.ready || polling) return;
      polling = true;
      try {
        for (const project of Object.keys(pending())) {
          await locked(async () => {
            const request = pending()[project];
            if (!request) return;
            if (request.kind !== 'session-reset' || request.project_id !== project || !/^[a-z0-9-]{8,80}$/i.test(request.id)) {
              forget(project); return;
            }
            const result = await store.agentRead('session-results', `${request.id}.json`);
            if (!result) {
              if (Date.now() - Date.parse(request.created_at) > 15000) {
                let saved;
                try { saved = await store.agentRead('session-requests', `${request.id}.json`); }
                catch (error) { if (!(error instanceof SyntaxError)) throw error; }
                if (!saved) { forget(project); notify(tr('旧版的新对话请求未保存。'), {error: true}); }
              }
              return;
            }
            if (result.id !== request.id || result.project_id !== project || result.service_instance !== request.service_instance ||
                result.kind !== 'session-reset-result' || !['done', 'failed'].includes(result.status)) {
              throw new Error(tr('新对话回执不匹配，尚未确认切换成功。'));
            }
            forget(project);
            if (result.status === 'done') {
              notify(tr`“${projectTitle(project)}”已准备新 AI 对话；下次任务重新读取项目文件，旧对话保留。`);
            } else {
              // Earlier services may recommend a command no longer on the tab.
              const reason = result.message === '服务已重启，请重新选择“开启新 AI 对话”；旧请求未执行' ? tr('服务已重启，旧请求未执行。') : tr.service(result.message, 'session-reset');
              notify(reason || tr('旧版的新对话请求未完成。'), {error:true});
            }
          });
        }
      } catch (_) { /* Retain pending IDs across transient read or storage failures. */ }
      finally { polling = false; }
    }
    setInterval(poll, 1500);
    window.addEventListener('focus', poll);
  }
  globalThis.ResearchProjectSession = {create};
})();
