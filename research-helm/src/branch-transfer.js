/* Commit both project memberships and the affected user records as one recoverable move. */
(() => {
  'use strict';
  const equal = ResearchReview.equal;
  const idPattern = /^[a-z0-9][a-z0-9-]{0,119}$/i;
  const pending = 'pending-branch-transfer.json';
  const folders = ['node-edits', 'work-status', 'custom-nodes', 'notes', 'requests'];
  const workspace = 'workbench-state.json';

  async function folderFor(store, folder) {
    if (!folder) return store.directory;
    if (!folders.includes(folder)) throw Error(tr('跨项目移动记录目录无效。'));
    return store.folder(folder);
  }
  async function finish(store, plan, io) {
    const {read, write} = io;
    const {source, destination, updates, receipts, id} = plan;
    if (![source, destination, id].every(value => typeof value === 'string' && idPattern.test(value)) ||
        source === destination || !Array.isArray(updates)) throw Error(tr('跨项目移动记录无效。'));
    // Never overwrite a later edit, even when resuming an interrupted transfer.
    const remaining = [];
    for (const {folder, name, before, after} of updates) {
      if (folder ? !/^[a-z0-9-]+\.json$/i.test(name) : name !== workspace) throw Error(tr('记录名称无效。'));
      const dir = await folderFor(store, folder);
      const current = await read(dir, name);
      if (equal(current, after)) continue;
      if (!equal(current, before)) throw Error(tr('节点记录已有新版本，请重新连接目录后核对。'));
      remaining.push({dir, name, after});
    }
    const bases = [];
    for (const project of [source, destination]) {
      const tx = receipts[project];
      if (!tx) continue;
      if (tx.transfer !== id || !Number.isSafeInteger(tx.revision)) throw Error(tr('移动版本无效。'));
      const {dir, log} = await AtlasVersions.directories(store.overviewRoot, project);
      const head = await read(dir, 'current.json');
      if (head.sha256 === tx.sha256) continue;
      if (head.sha256 !== tx.parent_sha256) throw Error(tr('项目基础版本已变化，请刷新后重试。'));
      const name = AtlasVersions.filename(tx.revision);
      const existing = await read(log, name);
      if (existing && !equal(existing, tx)) throw Error(tr('已有其他项目变更，请重新连接后核对。'));
      bases.push({dir, log, name, tx});
    }
    for (const {dir, log, name, tx} of bases) {
      await write(log, name, tx);
      await AtlasVersions.recover(dir, log);
    }
    for (const {dir, name, after} of remaining) await write(dir, name, after);
    await io.publish();
    await store.directory.removeEntry(pending);
  }
  async function recover(store, io) {
    const plan = await io.read(store.directory, pending);
    if (plan) await finish(store, plan, io);
  }
  function sourceIds(node) {
    return [...node.source_ids, ...[...node.findings, ...node.next_actions].flatMap(row => row.source_ids)];
  }
  function rewrite(value, ids, images) {
    if (typeof value === 'string') {
      if (value.includes('[[')) value = value.replace(/\[\[(材料|source):([^\]\s]+)\]\]/g, (token, prefix, group) => {
        try {
          const items = group.split(',').map(key => ids.get(decodeURIComponent(key)));
          return '[[' + prefix + ':' + group.split(',').map((key,i) => items[i] ? encodeURIComponent(items[i]) : key).join(',') + ']]';
        } catch (_) { return token; }
      });
      if (value.includes('![')) value = value.replace(/^([ \t]*!\[[^\]\r\n]*\]\()(<[^<>\r\n]+>|[^\s()<>]+)(\)[ \t]*)$/gm,
        (line, start, path, end) => images.has(path) ? start + images.get(path) + end : line);
      return value;
    }
    if (Array.isArray(value)) return value.map(item => rewrite(item, ids, images));
    if (!value || typeof value !== 'object') return value;
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === 'source_ids') result[key] = item.map(id => ids.get(id) || id);
      else if (key === 'id' && ids.has(item) && !Object.hasOwn(value,'parent')) result[key] = ids.get(item);
      else result[key] = rewrite(item, ids, images);
    }
    return result;
  }
  async function copyImages(root, from, to, values) {
    const replacements = new Map();
    const {imageParts, imageHandle, imageLine} = ResearchImages;
    async function visit(value) {
      if (typeof value === 'string' && value.includes('![')) {
        for (const line of value.split(/\r?\n/)) {
          const match = imageLine.exec(line);
          if (!match) continue;
          const raw = match[2] || match[3], key = match[2] ? '<' + raw + '>' : raw;
          const parts = imageParts(raw);
          if (!parts || replacements.has(key)) continue;
          const managed = parts[0] === 'data' && parts[1] === 'images';
          const path = managed ? parts : ['data','images',from,'project',...parts];
          const source = await (await imageHandle(root,path)).getFile();
          const filename = crypto.randomUUID() + '.' + ResearchImages.extension(source.name);
          const next = ['data','images',to,filename];
          const handle = await imageHandle(root,next,true);
          const stream = await handle.createWritable();
          try { await stream.write(source); await stream.close(); }
          catch (error) { await stream.abort().catch(()=>{}); throw error; }
          replacements.set(key,next.join('/'));
        }
      } else if (value && typeof value === 'object') {
        for (const item of Object.values(value)) await visit(item);
      }
    }
    await visit(values);
    return replacements;
  }
  function versionChanges(context, from, to, ids, aliases, images) {
    const {source, destination, parents, id, date} = context;
    const moved = from.base.nodes.filter(node => ids.has(node.id));
    if (!moved.length) return;
    const left = from.base.nodes.filter(node => !ids.has(node.id));
    const targetIds = new Set([...to.base.nodes,...moved].map(node => node.id));
    for (const node of from.base.nodes) {
      if (node.reference_to && ids.has(node.id) !== ids.has(node.reference_to))
        throw Error(tr('这条分支会把引用节点和原节点分到不同项目，请先将它们放入同一分支。'));
    }
    const shared = new Set(left.flatMap(sourceIds));
    const catalog = new Map(from.catalog.sources.map(file => [file.id,file]));
    const targetCatalog = new Map(to.catalog.sources.map(file=>[file.id,file]));
    for (const [key,file] of Object.entries(to.base.source_overrides || {})) targetCatalog.set(key,file);
    for (const [key, file] of Object.entries(from.base.source_overrides || {})) catalog.set(key,file);
    for (const key of new Set(moved.flatMap(sourceIds))) {
      const file = catalog.get(key);
      if (!file) throw Error(tr('有材料尚未完成确认，请核对后再移动。'));
      const next = context.sourceAliases.get(key) || (shared.has(key) ? 'source-' + crypto.randomUUID() : key);
      if (next !== key) aliases.set(key,next);
      if (!shared.has(key)) from.changes.push({id:key,field:'@source',value:null});
      const existing = targetCatalog.get(next);
      const material = {...file,id:next};
      // A shared publication entry gets a distinct citation ID, but still tracks the same physical file.
      const tracking = file.tracking_id || key;
      if (file.kind === 'folder' || tracking === next) delete material.tracking_id;
      else material.tracking_id = tracking;
      if (existing && !equal(existing,material)) throw Error(tr('目标项目的同名材料已有变更，请先核对。'));
      if (!existing) to.changes.push({id:next,field:'@source',value:material});
    }
    for (const node of left) {
      if (ids.has(node.parent)) from.changes.push({id:node.id,field:'parent',value:source});
    }
    for (const node of moved) {
      const next = rewrite(node,aliases,images);
      next.parent = targetIds.has(parents[node.id]) ? parents[node.id] : destination;
      if (parents[node.id] === null) next.base_unfiled = true;
      else delete next.base_unfiled;
      from.changes.push({id:node.id,field:'@drop',value:null});
      to.changes.push({id:node.id,field:'@new',value:next});
      if (from.base.initial_reviewed?.[node.id]) {
        from.changes.push({id:node.id,field:'@initial-review',value:false});
        to.changes.push({id:node.id,field:'@initial-review',value:true});
      }
    }
    if (from.base.layout) {
      const layout = structuredClone(from.base.layout);
      for (const [key,row] of Object.entries(layout.parents || {})) {
        if (ids.has(key) || ids.has(row.parent) || ids.has(row.base_parent)) delete layout.parents[key];
      }
      for (const [key,order] of Object.entries(layout.orders || {})) {
        if (ids.has(key)) delete layout.orders[key];
        else layout.orders[key] = order.filter(item=>!ids.has(item));
      }
      if (!equal(layout,from.base.layout)) from.changes.push({id:source,field:'@layout',value:layout});
    }
    const initial = item => item.base.project_overrides?.initial_review || item.catalog.project.initial_review || [];
    const reviewed = initial(from).filter(row => ids.has(row.id));
    if (reviewed.length) {
      from.changes.push({id:source,field:'@info:initial_review',value:initial(from).filter(row => !ids.has(row.id))});
      to.changes.push({id:destination,field:'@info:initial_review',value:[...initial(to),...rewrite(reviewed,aliases,images)]});
    }
    for (const [key,value] of Object.entries(from.base.reviewed_inputs || {})) {
      const [origin,node] = JSON.parse(key);
      if (origin !== 'edit' || !ids.has(node)) continue;
      (from.changes[0].input_marks ??= []).push({key, value:null});
      (to.changes[0].input_marks ??= []).push({key, value:JSON.stringify(rewrite(JSON.parse(value),aliases,images))});
    }
    // Transfer the relative order, never the other project's revision numbers.
    const incomingReview = {
      epochs: moved.filter(n=>Object.hasOwn(from.base.review_epochs || {},n.id)).map(n=>n.id),
      order: (from.base.review_order || []).filter(key=>ids.has(key))
    };
    for (const side of [from,to]) {
      side.tx = {schema_version:3, previous:side.head.revision, revision:side.head.revision+1,
        parent_sha256:side.head.sha256, date, transfer:id, changes:side.changes,
        transfer_review: side === from ? {remove:moved.map(n=>n.id)} : incomingReview};
      side.next = AtlasVersions.apply(side.base,side.tx);
    }
  }
  async function transfer(store, context, io) {
    const {source, destination, members, parents, layouts, expectedLayouts, revisions, title, nodeId} = context;
    const ids = new Set(members);
    if (!ids.size || !ids.has(nodeId) || ids.has(source) || ids.has(destination) || source === destination ||
        ![...ids,source,destination].every(key => idPattern.test(key))) throw Error(tr('节点或项目无效。'));
    const {read,write} = io;
    const root = store.overviewRoot;
    const state = await read(store.directory,workspace);
    if (!state || ![source,destination].every(project => equal(state.layouts[project] ?? null, expectedLayouts[project] ?? null)))
      throw Error(tr('两边的节点结构已有变化，请刷新后重新拖动。'));
    async function project(key) {
      const {dir,log} = await AtlasVersions.directories(root,key);
      const {base,head} = await AtlasVersions.recover(dir,log);
      if (head.revision !== revisions[key]) throw Error(tr('项目已有新版，请刷新后再移动。'));
      const ledger = await store.agentRead('project-updates', key+'.json');
      if (ledger?.changes.some(row => ids.has(row.id) && (base.reviewed_inputs?.[row.key] ?? row.initial) !== row.token))
        throw Error(tr('分支中有待确认的研究更新，请先核对后再移动。'));
      return {base,head,catalog:await read(dir,'catalog.json'),changes:[],next:base};
    }
    const from = await project(source), to = await project(destination);
    const trash = await store.agentRead('trash',source+'.json');
    if (trash?.purged_node_ids?.some(key=>ids.has(key)) || trash?.entries.some(entry=>entry.node_ids.some(key=>ids.has(key))))
      throw Error(tr('分支中的节点已被移入回收站，请刷新页面后重试。'));
    const rows = [];
    for (const folder of folders) {
      let dir;
      try { dir = await store.folder(folder); }
      catch (error) { if (error.name === 'NotFoundError') continue; throw error; }
      for await (const file of dir.values()) {
        if (file.kind !== 'file' || !/^[a-z0-9-]+\.json$/i.test(file.name)) continue;
        const row = await read(dir,file.name);
        if (!row || row.project_id !== source) continue;
        if (folder==='custom-nodes' && row.reference_to && ids.has(row.node_id)!==ids.has(row.reference_to))
          throw Error(tr('这条分支会把引用节点和原节点分到不同项目，请先将它们放入同一分支。'));
        if (folder === 'custom-nodes' && ids.has(row.parent_id) && !Object.hasOwn(parents,row.node_id))
          throw Error(tr('分支新增了节点，请刷新后重试。'));
        if (!ids.has(row.node_id) && !(folder === 'custom-nodes' && ids.has(row.parent_id))) continue;
        if (folder === 'requests' && (await store.agentRead('claims',file.name))?.status === 'active')
          throw Error(tr('分支内有正在处理的任务，请等任务结束再移动。'));
        rows.push({folder,name:file.name,before:row});
      }
    }
    const owned = new Set([...from.base.nodes.map(n=>n.id),...rows.filter(r=>r.folder==='custom-nodes').map(r=>r.before.node_id)]);
    if (members.some(key=>!owned.has(key))) throw Error(tr('节点归属已变化，请刷新后重试。'));
    const historyEntry = context.historyId && state.history.find(row=>row.id===context.historyId);
    const prior = historyEntry?.data?.aliases || [];
    context.sourceAliases = new Map(context.redo ? prior : prior.map(([old,key])=>[key,old]));
    const aliases = new Map();
    const images = await copyImages(root,source,destination,[
      from.base.nodes.filter(node=>ids.has(node.id)), rows.filter(row=>ids.has(row.before.node_id) && ['node-edits','custom-nodes'].includes(row.folder)).map(row=>row.before)
    ]);
    context.id = crypto.randomUUID(); context.date = new Date().toISOString();
    versionChanges(context,from,to,ids,aliases,images);
    const receipts = {};
    for (const [key,side] of [[source,from],[destination,to]]) {
      if (side.tx) {
        side.tx.sha256 = await AtlasVersions.digest(JSON.stringify(side.next));
        receipts[key] = side.tx;
      }
    }
    const updates = rows.map(({folder,name,before}) => {
      const moved = ids.has(before.node_id);
      const after = moved && ['node-edits','custom-nodes'].includes(folder) ? rewrite(before,aliases,images) : structuredClone(before);
      if (moved && (folder === 'notes' || folder === 'requests')) {
        delete after.image_project;
        delete after.source_aliases;
        Object.assign(after, ResearchReceiptMarkdown.noteOrigins(before, destination, aliases));
      }
      if (moved) after.project_id = destination;
      if (folder === 'custom-nodes') after.parent_id = parents[before.node_id] ?? null;
      for (const event of [...(after.edit_history || []), ...(after.deletion_history || [])]) {
        if (moved && event.project === source) event.project = destination;
      }
      return {folder,name,before,after};
    });
    const next = structuredClone(state);
    for (const [key,side] of [[source,from],[destination,to]]) {
      const view = layouts[key];
      const base = new Map(side.next.nodes.map(n=>[n.id,n]));
      const items = Object.keys(view.parents).map(id => {
        const node = base.get(id);
        return {id, parent:node ? (node.base_unfiled ? null : node.parent) : view.original[id]};
      });
      const layout = ResearchNodeLayout.serialize(items,view.parents,view.children);
      // Published and user-created nodes load in different orders on reopen.
      for (const parent of [context.placed.parent,...members]) {
        if (view.children[parent]?.length > 1) layout.orders[parent] = view.children[parent];
      }
      next.layouts[key] = layout;
    }
    next.revision++;
    next.history = next.history.map(row => ids.has(row.nodeId) && row.kind === 'edit' && row.project === source ?
      {...rewrite(row,aliases,images),project:destination} : row);
    if (context.historyId) {
      const matches = row => row.id === context.historyId;
      const entry = next.history.find(matches);
      if (!entry || Boolean(entry.undone) !== context.redo) throw Error(tr('移动记录已变化，请刷新后重试。'));
      const redoOrder = 1 + Math.max(0,...next.history.map(row=>row.redoOrder || 0));
      next.history = context.redo ? ResearchChangeHistory.markRedone(next.history,matches)
        : ResearchChangeHistory.markUndone(next.history,matches,{redoOrder});
    } else {
      next.history = next.history.map(row=>{
        if (!row.redoOrder || !['transfer','layout','paste'].includes(row.kind) ||
            ![row.project,row.kind === 'transfer' && row.data.source].some(id=>id===source || id===destination)) return row;
        const {redoOrder,...rest} = row;
        return rest;
      });
      next.history = ResearchChangeHistory.record(next.history,
        {kind:'transfer',project:destination,nodeId,title,description:context.description,
         data:{source,destination,members,aliases:[...aliases],previous:context.previous,placed:context.placed}});
    }
    updates.push({folder:'',name:workspace,before:state,after:next});
    const plan = {source,destination,id:context.id,updates,receipts};
    // Check embedded record formats before changing either project's active snapshot.
    for (const {folder,name,after} of updates) {
      const validator = {'custom-nodes':ResearchCustomNodes,'node-edits':ResearchNodeEditor,'work-status':ResearchWorkStatus}[folder];
      if (validator && !validator.valid(after,name)) throw Error(tr('无法移动格式无效的记录：') + name);
    }
    await write(store.directory,pending,plan);
    await finish(store,plan,io);
  }
  globalThis.ResearchBranchTransfer = {transfer,recover,rewrite};
})();
