/* Explicit project conversation reset; the service acknowledges the durable change. */
(() => {
  'use strict';
  function create({store, notify, openTasks, projectTitle, onChange = () => {}}) {
    const key = 'research-atlas-session-reset-pending-v1', sending = new Set();
    let polling = false;
    const pending = () => JSON.parse(localStorage.getItem(key) || '{}');
    // All pending projects share one browser record, including across windows.
    const locked = (project, action) => navigator.locks ? navigator.locks.request('atlas-session-reset', action) : action();
    function remember(project, value) {
      const all = pending();
      if (value) all[project] = value; else delete all[project];
      localStorage.setItem(key, JSON.stringify(all));
      onChange(project);
    }
    function busy(project) {
      try { return sending.has(project) || !!pending()[project]; } catch (_) { return sending.has(project); }
    }
    async function start(project) {
      if (sending.has(project)) return;
      sending.add(project);
      try {
        await locked(project, async () => {
          if (pending()[project]) { notify(tr('正在等待新对话回执，请稍候。')); return; }
          if (!store.ready) await store.connect();
          const service = await store.agentRead(null, 'agent-service.json');
          const age = Date.now() / 1000 - service?.heartbeat;
          if (service?.state !== 'ready' || !(age >= 0 && age < 12)) {
            await openTasks(project);
            throw new Error(tr('请先启动本机服务，连接后再选择“开启新 AI 对话”。'));
          }
          if (!service.capabilities?.session_reset) throw new Error(tr('当前服务尚不支持新对话，请更新并重启本机服务。'));
          if (service.active_job) throw new Error(tr('后台正在处理 AI 任务，请完成或停止后再开启新对话。'));
          const request = {schema_version: 1, kind: 'session-reset', id: crypto.randomUUID(),
            project_id: project, agent_role: 'project', service_instance: service.instance_id, created_at: new Date().toISOString()};
          remember(project, request);
          try { await store.saveSessionReset(request); }
          catch (error) {
            // A failed close can still have committed the file. Keep its ID until
            // a read confirms absence, so retry cannot reset a later conversation.
            let saved;
            try { saved = await store.agentRead('session-requests', `${request.id}.json`); }
            catch (readError) {
              if (readError instanceof SyntaxError) { remember(project, null); throw error; }
              throw new Error(tr('暂时无法确认请求是否保存；已保留请求编号，等待重新读取。'));
            }
            if (!saved) remember(project, null);
            throw error;
          }
          notify(tr`正在为“${projectTitle(project)}”开启新 AI 对话，等待本机服务确认。`);
        });
      } catch (error) {
        notify(error.name === 'AbortError' ? tr('已取消，未开启新对话。') : error.message, {error: true});
      } finally { sending.delete(project); onChange(project); }
      await poll();
    }
    async function poll() {
      if (!store.ready || polling) return;
      polling = true;
      try {
        for (const project of Object.keys(pending())) {
          if (sending.has(project)) continue;
          await locked(project, async () => {
            const request = pending()[project];
            if (!request) return;
            if (request.kind !== 'session-reset' || request.project_id !== project || !/^[a-z0-9-]{8,80}$/i.test(request.id)) {
              remember(project, null); return;
            }
            const result = await store.agentRead('session-results', `${request.id}.json`);
            if (!result) {
              if (Date.now() - Date.parse(request.created_at) > 15000) {
                let saved;
                try { saved = await store.agentRead('session-requests', `${request.id}.json`); }
                catch (error) { if (!(error instanceof SyntaxError)) throw error; }
                if (!saved) { remember(project, null); notify(tr('新对话请求未保存，请重新选择。'), {error: true}); }
              }
              return;
            }
            if (result.id !== request.id || result.project_id !== project || result.service_instance !== request.service_instance ||
                result.kind !== 'session-reset-result' || !['done', 'failed'].includes(result.status)) {
              throw new Error(tr('新对话回执不匹配，尚未确认切换成功。'));
            }
            remember(project, null);
            notify(result.status === 'done' ? tr`“${projectTitle(project)}”已准备新 AI 对话；下次任务重新读取项目文件，旧对话保留。` : tr.service(result.message) || tr('未能开启新对话，请重试。'), {error: result.status !== 'done'});
          });
        }
      } catch (_) { /* Retain pending IDs across transient read or storage failures. */ }
      finally { polling = false; }
    }
    setInterval(poll, 1500);
    window.addEventListener('focus', poll);
    return {start, busy};
  }
  globalThis.ResearchProjectSession = {create};
})();
