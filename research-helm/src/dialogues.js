/* Routing is part of the saved revision. A label is never a conversation key. */
(() => {
  'use strict';
  const kinds = ['node','project'];
  const once = Object.freeze({kind:'once'});
  const workspace = () => {
    const {workspaceId,historyNamespace,workspaceScheme} = document.documentElement.dataset;
    return workspaceId || historyNamespace || workspaceScheme;
  };
  const targetOf = row => row.kind === 'once' ? once : {kind:row.kind,id:row.id};
  const same = (a,b) => !!a && !!b && a.kind === b.kind && a.id === b.id;
  const routing = (target,model,effort) => ({version:1, workspace_id:workspace(),
    target:targetOf(target), model:model || null, effort:effort || null});
  // Append distinct files instead of rewriting a shared list. A concurrent
  // rename requires a fresh choice. Removal wins over a late edit.
  const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
  const filename = new RegExp('^pending-('+uuid+')-('+uuid+')\\.json$');
  const local = id => typeof id==='string' && id.startsWith('local:');
  function projectTitle(value) {
    if (typeof value!=='string' || /[\ud800-\udfff]/u.test(value)) return '';
    return value.replace(/[\x00-\x1f\x7f]+/g,' ').trim();
  }
  function projectName(auto,title) {
    const prefix=(auto.language==='en'?'Project Conversation ':'项目对话')+String(auto.number).padStart(2,'0');
    const value=projectTitle(title);
    return value ? (prefix+'__'+value).slice(0,120).replace(/[\ud800-\udbff]$/,'').trimEnd() : prefix;
  }
  function validAuto(auto) {
    return auto===false || (auto && Object.keys(auto).length===2 &&
      ['zh-CN','en'].includes(auto.language) && Number.isSafeInteger(auto.number) && auto.number>0);
  }
  async function pending(store) {
    const logs=new Map();
    if (!store.directory?.getDirectoryHandle) return [];
    let folder;
    try { folder=await store.folder('agent-settings'); }
    catch (e) { if (e.name==='NotFoundError') return []; throw e; }
    for await (const file of (folder.records?.() ?? folder.values())) {
      const match=filename.exec(file.name);
      if (!match || file.kind!=='file') continue;
      const key='local:'+match[1];
      if (!logs.has(key)) logs.set(key,[]);
      const e=JSON.parse(await (await file.getFile()).text());
      if (e?.workspace_id!==workspace()) continue;
      const creation=e.revision===1;
      if (e.schema_version!==1 || e.target_id!==key || e.event_id!==match[2] ||
          !Number.isSafeInteger(e.revision) || e.revision<1 || !kinds.includes(e.kind) ||
          ('auto_name' in e && (!creation || e.kind!=='project' || !validAuto(e.auto_name))) ||
          !e.project_id || (e.kind==='project' ? e.node_id!==null : !e.node_id) ||
          (creation ? e.action!=='create' || e.event_id!==match[1] :
            !['rename','remove'].includes(e.action) || e.event_id===match[1]) ||
          typeof e.name!=='string' || !e.name.trim() || e.name.length>120)
        logs.get(key).push(null);
      else logs.get(key).push(e);
    }
    const rows=[];
    for (const [id,events] of logs) {
      if (!events.length || events.some(e=>!e || e.action==='remove')) continue;
      events.sort((a,b)=>a.revision-b.revision || (a.event_id<b.event_id?-1:1));
      const first=events[0],last=events.at(-1);
      if (first.revision!==1 || events.some(e=>e.kind!==first.kind || e.project_id!==first.project_id ||
          e.node_id!==first.node_id)) continue;
      rows.push({id,kind:first.kind,project_id:first.project_id,node_id:first.node_id,name:last.name,
        ...('auto_name' in first ? {auto_name:last.auto_name ?? false} : {}),
        thread_id:null,pending:true,event:last.event_id,revision:last.revision,
        conflict:events.at(-2)?.revision===last.revision});
    }
    return rows.sort((a,b)=>a.id.localeCompare(b.id));
  }
  async function append(store,ctx,action,kind,row,name,autoName=false) {
    const op=crypto.randomUUID(), id=row?.id || 'local:'+op;
    const event={schema_version:1,workspace_id:workspace(),target_id:id,event_id:op,
      revision:(row?.revision || 0)+1,action,kind,project_id:row?.project_id || ctx.project,
      node_id:kind==='node'?ctx.node:null,name:name ?? row.name};
    if (action==='create' && kind==='project') event.auto_name=autoName;
    await store.agentWrite('agent-settings','pending-'+id.slice(6)+'-'+op+'.json',event);
    return {id,op};
  }
  function reason(row, ctx) {
    if (row===once) return '';
    if (row?.conflict) return 'conflict';
    if (!row) return 'removed';
    if (row.deleted_at != null) return 'deleted';
    if (row.invalid) return 'unavailable';
    if (row.kind === 'node') return row.node_id === ctx.node ? '' : 'wrong-node';
    if (row.project_id !== ctx.project) return 'moved';
    return '';
  }
  function catalogue(view, ctx) {
    if (view && (view.schema_version !== 1 || view.workspace_id !== workspace() || !Array.isArray(view.bindings)))
      throw new Error('dialogue:workspace');
    const all = [...(view?.bindings || [])];
    if (!all.some(row => row.project_id === ctx.project && row.kind === 'project' && !row.pending)) {
      all.unshift({id:'initial:' + ctx.project + ':0', kind:'project', project_id:ctx.project,
        node_id:null, thread_id:null, name:null, generation:0});
    }
    const groups = kinds.map(kind => all.filter(row => row.kind === kind &&
      (kind === 'node' ? row.node_id === ctx.node : row.project_id === ctx.project)));
    const lookup = target => target?.kind === 'once' ? once : all.find(row => same(row,target));
    const issue = target => target?.kind==='branch' ? 'retired-scope' : reason(lookup(target),ctx);
    function preferred(saved) {
      // Preserve an explicit but unavailable choice until the user reselects.
      return saved || targetOf(groups[1].find(row => !reason(row,ctx)) || groups[1][0]);
    }
    return {all,groups,lookup,issue,preferred};
  }
  function partition(records, catalog) {
    const ready = [], moved = [], blocked = [];
    for (const record of records) {
      if (!Object.hasOwn(record,'routing')) { ready.push(record); continue; }
      const r = record.routing;
      const error = r?.version === 1 && r.workspace_id === workspace() ? catalog.issue(r.target) : 'workspace';
      if (!error) ready.push(record);
      else if (error === 'moved') moved.push(record);
      else blocked.push({record,error});
    }
    return {ready,moved,blocked};
  }
  function classify(record, result, catalog) {
    if (record.routing?.version !== 1 || record.routing.workspace_id !== workspace()) return null;
    const thread = result?.thread_id;
    if (record.routing.target?.kind==='branch') {
      const previous=catalog.lookup(record.routing.target);
      return {kind:'other',legacy:true,id:thread || record.routing.target.id,name:previous?.name,thread_id:thread};
    }
    if (thread) {
      const actual = catalog.all.find(row => row.thread_id === thread);
      if (actual) return actual.kind==='branch'?{...actual,kind:'other',legacy:true}:actual;
      // A receipt may be visible one read before the binding projection.
      const planned=catalog.lookup(record.routing.target);
      if (planned?.pending || (planned && !planned.thread_id && 'generation' in planned)) return planned;
      if (record.routing.target.kind === 'once') return {kind:'other',id:thread,thread_id:thread};
      return null;
    }
    return record.routing.target.kind === 'once' ? null : catalog.lookup(record.routing.target) || null;
  }
  // The preference event is committed with the task. A subsequent cache update
  // is optional, so a failed task write or draft can never replace the default.
  function stamp(record) {
    const route = record.routing;
    if (!route || route.target.kind === 'once') return;
    record.target_preference = {workspace_id:route.workspace_id, project_id:record.project_id,
      node_id:record.node_id, target:targetOf(route.target), at:record.updated_at, task:record.id};
  }
  function latest(records, ctx, cached) {
    let value = null;
    for (const item of [cached,...records.map(row=>row.target_preference)]) {
      if (!item || item.workspace_id !== workspace() || item.project_id !== ctx.project ||
          item.node_id !== ctx.node || ![...kinds,'branch'].includes(item.target?.kind)) continue;
      if (!value || item.at > value.at || (item.at === value.at && item.task > value.task)) value = item;
    }
    return value;
  }
  const prefKey = ctx => JSON.stringify([workspace(),ctx.project,ctx.node]);
  async function preference(store,ctx) {
    const cache = await store.agentRead('agent-settings','dialogue-defaults.json');
    return latest(store.records,ctx,cache?.entries?.[prefKey(ctx)])?.target;
  }
  async function remember(store,record,directory) {
    const item = record.target_preference;
    if (!item || record.routing.target.kind === 'once') return;
    const ctx = {project:item.project_id,node:item.node_id}, key = prefKey(ctx);
    const update = async () => {
      if (store.directory !== directory) return;
      const cache = await store.agentRead('agent-settings','dialogue-defaults.json') || {schema_version:1,entries:{}};
      if (store.directory !== directory || cache.schema_version !== 1 || !cache.entries) return;
      cache.entries[key] = latest([record],ctx,cache.entries[key]);
      await store.agentWrite('agent-settings','dialogue-defaults.json',cache);
    };
    if (navigator.locks) await navigator.locks.request('atlas-dialogue-defaults',update);
    else await update();
  }
  globalThis.ResearchDialogues = {kinds,once,local,pending,append,projectTitle,projectName,workspace,targetOf,same,routing,catalogue,partition,classify,stamp,preference,remember};
})();
