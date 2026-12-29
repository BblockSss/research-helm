/* A paste creates independent personal records. The workspace history is the
   commit point. Keep private record bodies out of the HTML and clipboard. */
(() => {
  'use strict';
  const journal='pending-branch-transfer.json', stateFile='workbench-state.json';
  const equal=ResearchReview.equal;
  const uuid=value=>typeof value==='string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
  const custom=id=>typeof id==='string' && id.startsWith('user-') && uuid(id.slice(5));
  const stale=()=>Error(tr('节点或记录已变化，请核对后重试。'));
  const conflict=()=>Object.assign(Error(tr('副本已有后续修改、引用或任务活动。为保留这些记录，未执行此次操作。')),
    {pasteConflict:true});
  const folderNames=new Map([['custom-node','custom-nodes'],['work-status','work-status'],['request','requests'],['note','notes']]);
  function locationOf(row,id) {
    const folder=folderNames.get(row.kind), message=['request','note'].includes(row.kind);
    if (!folder || row.paste_id!==id || !uuid(id) || !custom(row.node_id) || row.revision!==1 || row.schema_version!==1 ||
        (message && (!uuid(row.id) || typeof row.body!=='string')) ||
        (row.kind==='custom-node' && !ResearchCustomNodes.valid(row)) ||
        (row.kind==='work-status' && !ResearchWorkStatus.valid(row))) throw stale();
    return [folder,(message?row.id:row.node_id)+'.json'];
  }
  const pack=async records=>AtlasVersions.digest(JSON.stringify(records));
  const status=value=>ResearchWorkStatus.workTags.includes(value) || value==='OVERVIEW' ? null : value ?? null;
  function keepImageLinks(value,origin) {
    // Relative illustrations are project-relative. Preserve the already managed
    // original on a cross-project paste, even if the destination has a namesake.
    if (typeof value==='string' && value.includes('![')) {
      return value.replace(/^([ \t]*!\[[^\]\r\n]*\]\()(<[^<>\r\n]+>|[^\s()<>]+)(\)[ \t]*)$/gm,
        (line,start,raw,end)=>{
          const parts=ResearchImages.imageParts(raw.startsWith('<') ? raw.slice(1,-1) : raw);
          return !parts || parts[0]==='data' && parts[1]==='images' ? line :
            start+'data/images/'+origin+'/project/'+parts.map(encodeURIComponent).join('/')+end;
        });
    }
    if (Array.isArray(value)) return value.map(item=>keepImageLinks(item,origin));
    if (!value || typeof value!=='object') return value;
    return Object.fromEntries(Object.entries(value).map(([key,v])=>[key,keepImageLinks(v,origin)]));
  }
  function bodyOf(node,ids,origin,nodeSources) {
    const body=ResearchNodeEditor.snapshot(node);
    body.status=status(node.status);
    body.node_tags=ResearchWorkStatus.tagsOf(node).filter(tag=>!ResearchWorkStatus.workTags.includes(tag));
    const related=new Set(body.related_ids.map(key=>ids.get(key) || key));
    if (node.reference_to) related.add(node.reference_to);
    related.delete(ids.get(node.id));
    body.related_ids=[...related];
    // Copy text, not progress flags, execution metadata or a previous confirmation.
    body.findings=body.findings.map(({title,text,section,status:value,source_ids})=>({
      ...(title ? {title}:{}),text,...(section ? {section}:{}),status:status(value),source_ids:source_ids||[]
    }));
    body.next_actions=body.next_actions.map(({text,origin,source_ids})=>({text,origin,source_ids:source_ids||[]}));
    if (body.process_flow) {
      const {title,caption,steps}=body.process_flow;
      body.process_flow={title,caption,steps:steps.map(({title,actor,text})=>({title,actor,text}))};
    }
    const files=nodeSources(node);
    const available=new Set(files.map(file=>file.id));
    if (body.related_files.some(item=>!available.has(item.id))) throw stale();
    const active=files.filter(file=>!file.manual);
    body.source_ids=active.map(item=>item.id);
    for (const row of [...body.findings,...body.next_actions]) row.source_ids=row.source_ids.filter(id=>available.has(id));
    // Only reference IDs and their provenance travel with a copy. Never register
    // a path in the destination project or duplicate a published file/excerpt.
    body.source_links=active.map(file=>({
      id:file.id,project:node.source_links?.find(item=>item.id===file.id)?.project || origin,
      tracking:file.tracking_id || file.id,path:file.path
    }));
    for (const file of body.source_links) {
      const prior=node.source_links?.find(item=>item.id===file.id);
      if (prior && prior.tracking!==file.tracking) throw stale();
    }
    return body;
  }
  async function activeRequests(store,all=false) {
    const result=new Set();
    for (const group of ['agent-requests','agent-jobs']) {
      const count=store.warnings.length;
      const entries=await store.readFolder(group,r=>!!r && typeof r==='object');
      if (store.warnings.length>count) throw stale();
      for (const job of entries) {
        if (all || group==='agent-requests' || ['queued','running','waiting','stopping'].includes(job.status))
          for (const item of job.requests || []) result.add(item.id);
      }
    }
    return result;
  }
  function checkDepth(nodes,target,rows) {
    let level=0;
    for (let n=nodes.get(target); n; n=nodes.get(n.parent)) if (++level>500) throw stale();
    const levels=new Map([[target,level]]);
    for (const row of rows) {
      if (row.kind!=='custom-node') continue;
      const next=levels.get(row.parent_id)+1;
      if (!Number.isSafeInteger(next)) throw stale();
      levels.set(row.node_id,next); level=Math.max(level,next);
    }
    if (level>500) throw Error(tr('节点层级不能超过 500 层。请选择更靠近根节点的位置。'));
    return level>=400 ? tr`分支最深达到第 ${level} 层，接近 500 层上限。建议减少嵌套。` : '';
  }
  // A batch is one personal creation transaction. Inputs never become record
  // metadata, preview permission, task commands, publication or review state.
  async function createBatch(store,ctx,history) {
    const {batch,target,project}=ctx.request;
    const {batch_id:id,nodes}=batch;
    const valid=ResearchNodeEditor.validNodeId;
    const input=ResearchBatch.inputs(batch);
    const rows=new Map();
    function visit(items,parent,depth) {
      for (const item of items) {
        if (depth>100 || rows.size>=200) throw Error('Limit: 200 nodes and 100 levels per batch.');
        if (!valid(item?.key) || rows.has(item.key)) throw Error('Invalid or duplicate batch key.');
        const shared=Object.hasOwn(item,'reference_to');
        const allowed=shared?['key','reference_to']:['key','children',...ResearchBatch.bodyFields];
        if (Object.keys(item).some(k=>!allowed.includes(k)) || (!shared && !ResearchNodeEditor.validValue('title',item.title)))
          throw Error('Invalid fields or title: '+item.key);
        rows.set(item.key,{item,parent,shared});
        if (Object.hasOwn(item,'children')) {
          if (!Array.isArray(item.children)) throw Error('Invalid children.');
          visit(item.children,item.key,depth+1);
        }
      }
    }
    visit(nodes,null,1);
    // Bind retries to the whole intent, independent of JSON object key order.
    const signature=await ResearchBatch.hash(batch);
    const prior=history.filter(row=>row.id===id);
    const keys=[...rows.keys()];
    const existing=store.customNodes.filter(row=>row.paste_id===id);
    if (prior.length || existing.length) {
      const entry=prior[0];
      if (prior.length!==1 || entry.kind!=='paste' || entry.project!==project || entry.data?.parent!==target ||
          entry.data.batch_signature!==signature || !equal(entry.data.batch_keys,keys))
        throw Error('Batch ID already used. Check the original project, destination and contents.');
      if (entry.undone) throw Error('Batch was undone. Use Redo instead of resubmitting it.');
      const records=existing.sort((a,b)=>a.paste_order-b.paste_order);
      if (!equal(records.map(r=>r.node_id),entry.data.members) || records.length!==keys.length ||
          await pack(records)!==entry.data.digest || records.some(r=>ctx.isDeleted(r.node_id) ||
          ctx.ownerOf(r.node_id)!==project || ctx.nodes.get(r.node_id)?.parent!==r.parent_id))
        throw Error('The saved batch has changed. Check Change History. No nodes created.');
      return {entry,records,replayed:true};
    }

    const ids=new Map(keys.map(k=>[k,'user-'+crypto.randomUUID()]));
    const date=new Date().toISOString();
    const common={schema_version:1,kind:'custom-node',paste_id:id,project_id:project,revision:1,created_at:date,updated_at:date};
    const available=k=>ctx.nodes.has(k) && !ctx.isDeleted(k) && ctx.ownerOf(k)===project;
    const materials=new Map();
    if (nodes.length && [...rows.values()].some(({item})=>item.source_ids?.length)) {
      for (const node of ctx.nodes.values()) {
        if (!available(node.id) || node.reference_to) continue;
        for (const file of ctx.nodeSources(node)) {
          if (file.manual) continue;
          const source=node.source_links?.find(s=>s.id===file.id);
          if (source && source.project!==project) continue;
          materials.set(file.id,{node,file});
        }
      }
    }
    const records=[];
    for (const [key,{item,parent,shared}] of rows) {
      const node_id=ids.get(key),parent_id=parent ? ids.get(parent) : target;
      const record={...common,node_id,parent_id,paste_order:records.length};
      const invalid=reason=>{throw Error('Node '+key+': '+reason);};
      if (shared) {
        const ref=item.reference_to;
        const original=typeof ref==='string' && ref.startsWith('@') && rows.get(ref.slice(1));
        if (!original || original.shared) invalid('reference_to requires a non-reference @key in this batch.');
        records.push({...record,reference_to:ids.get(ref.slice(1)),title:original.item.title,intro:original.item.intro ?? ''});
        continue;
      }
      const {result,links}=input.values(item,node_id,ctx,ids,false,materials);
      const details=ResearchNodeEditor.snapshot({...result,summary:result.intro||''});
      records.push({...record,...details,status:null,source_ids:links.map(f=>f.id),source_links:links});
    }
    const entry={kind:'paste',actor:'ai',id,project,nodeId:records[0].node_id,title:records[0].title,date,
      description:'批量创建节点',data:{parent:target,members:[...ids.values()],digest:await pack(records),
        files:records.map(row=>locationOf(row,id)),batch_signature:signature,batch_keys:keys,...input.finish()}};
    return {entry,records};
  }

  async function create(store,ctx) {
    const {source,target,project,origin,branch}=ctx.request;
    const {nodes,references,visibleBranch,ownerOf,nodeSources,runner}=ctx;
    if (!ctx.canPasteAt(target,project) || ctx.isDeleted(source) || ownerOf(source)!==origin) throw stale();
    const members=branch ? visibleBranch(source) : [source];
    const ids=new Map(members.map(key=>[key,'user-'+crypto.randomUUID()]));
    const id=crypto.randomUUID(),date=new Date().toISOString(),root=ids.get(source);
    const common={schema_version:1,paste_id:id,project_id:project,revision:1,created_at:date,updated_at:date};
    const records=[],queued=await activeRequests(store);
    const messages=new Map();
    for (const item of store.records) {
      if (item.deleted || item.project_id!==origin || !item.body.trim()) continue;
      if (item.kind==='request' && (item.agent_role && item.agent_role!=='project' ||
          item.request_type && item.request_type!=='task' || item.generated_task || store.resultFor(item) ||
          store.claimFor(item)?.status==='active' || runner.hasActiveTask(item.id) || queued.has(item.id))) continue;
      const key=references.identity(item.node_id);
      if (!messages.has(key)) messages.set(key,[]);
      messages.get(key).push(item);
    }
    for (const key of members) {
      const node=nodes.get(key),original=references.source(key);
      if (!node || !original || ownerOf(key)!==origin || ownerOf(original.id)!==origin || ctx.isDeleted(key)) throw stale();
      const shared=node.reference_to && ids.get(node.reference_to);
      const node_id=ids.get(key),parent_id=key===source ? target : ids.get(node.parent);
      const record={...common,kind:'custom-node',node_id,parent_id,paste_order:records.length,
        title:node.title,intro:node.intro ?? node.summary ?? ''};
      if (shared) {
        records.push({...record,reference_to:shared});
        continue;
      }
      const content=bodyOf(node,ids,origin,nodeSources);
      if (origin!==project) for (const field of ['intro','summary','question','progress','findings',
          'personal_findings','next_actions','personal_next_step','boundaries','process_flow']) {
        content[field]=keepImageLinks(content[field],origin);
      }
      records.push({...record,...content});
      for (const message of messages.get(original.id) || []) {
        const {kind,body,author}=message;
        records.push({...common,id:crypto.randomUUID(),kind,node_id,node_title:node.title,body,deleted:false,
          ...ResearchReceiptMarkdown.noteOrigins(message, project),
          ...(kind==='note' ? {author:author || 'Personal User'} : {request_type:'task',target_changes:[],
            ...(message.task_images ? {task_images:structuredClone(message.task_images)} : {})})});
      }
    }
    const entry={kind:'paste',id,project,nodeId:root,title:nodes.get(source).title,date,
      description:branch ? '粘贴分支' : '粘贴节点',
      data:{parent:target,members:[...ids.values()],digest:await pack(records),
        files:records.map(row=>locationOf(row,id))}};
    return {entry,records};
  }
  function guardDependencies(store,ctx,entry,records,redo) {
    const members=new Set(entry.data.members), touched=id=>members.has(id);
    if (!ctx.canPasteAt(entry.data.parent,entry.project) || store.nodeTrash.some(r=>r.purged_node_ids?.some(touched) || r.entries.some(e=>e.node_ids.some(touched))) ||
        store.nodeEdits.some(r=>touched(r.node_id) || r.changes?.related_ids?.some(touched)) ||
        store.customNodes.some(r=>!touched(r.node_id) && (touched(r.parent_id) || touched(r.reference_to) || r.related_ids?.some(touched)))) throw conflict();
    for (const node of ctx.nodes.values()) {
      if (touched(node.id)) {
        if (redo || !node._custom || ctx.ownerOf(node.id)!==entry.project) throw conflict();
      } else if (touched(node.parent) || touched(node.reference_to) || node.related_ids?.some(touched)) throw conflict();
    }
    const layout=store.workbench.layouts[entry.project];
    if (Object.entries(layout?.parents || {}).some(([id,item])=>touched(id)||touched(item.parent)||touched(item.base_parent)) ||
        Object.entries(layout?.orders || {}).some(([id,order])=>touched(id)||order.some(touched))) throw conflict();
    const expected=new Set(records.map(r=>r.kind+':'+(r.id || r.node_id)));
    const jobs=new Set(records.filter(r=>r.kind==='request').map(r=>r.id));
    for (const r of [...store.records,...store.customNodes,...store.workStatuses]) {
      if (touched(r.node_id) && (redo || !expected.has(r.kind+':'+(r.id||r.node_id)))) throw conflict();
    }
    if (store.results.some(r=>jobs.has(r.request_id)) || store.claims.some(r=>jobs.has(r.request_id)) ||
        [...jobs].some(id=>ctx.runner.hasActiveTask(id))) throw conflict();
  }

  async function checkLive(store,ctx,entry,plan) {
    // The page lock also protects the HTML and native commits, but a different
    // browser or worker can still edit a note, claim a request or add a child.
    const changed=new Set(entry.data.members);
    const watched=new Set(entry.data.parent===null ? [] : [entry.data.parent]);
    if (entry.data.batch_signature) {
      for (const record of plan.records) for (const id of record.related_ids || []) if (!changed.has(id)) watched.add(id);
    } else if (ctx.request) {
      const {source,branch}=ctx.request;
      for (const id of branch ? ctx.visibleBranch(source) : [source]) {
        watched.add(id); watched.add(ctx.references.identity(id));
      }
    }
    const files=plan.records;
    const jobs=new Set(files.filter(r=>r.kind==='request').map(r=>r.id));
    for (const row of store.records) if (row.kind==='request' && watched.has(ctx.references.identity(row.node_id))) jobs.add(row.id);
    const touches=id=>changed.has(id) || watched.has(id);
    const linked=row=>changed.has(row.parent_id) || changed.has(row.reference_to) ||
      (row.changes?.related_ids || row.related_ids || []).some(id=>changed.has(id));
    const groups=[
      ['custom-nodes',store.customNodes,r=>touches(r.node_id) || linked(r) || watched.has(r.parent_id)],
      ['node-edits',store.nodeEdits,r=>touches(r.node_id) || linked(r)],
      ['work-status',store.workStatuses,r=>touches(r.node_id)],
      ['trash',store.nodeTrash,r=>[entry.project,ctx.request?.origin].includes(r.project_id)],
      ['notes',store.records,r=>r.kind==='note' && touches(ctx.references.identity(r.node_id))],
      ['requests',store.records,r=>r.kind==='request' && touches(ctx.references.identity(r.node_id))],
      ['claims',store.claims,r=>jobs.has(r.request_id)],
      ['results',store.results,r=>jobs.has(r.request_id)]
    ];
    const sort=rows=>rows.map(item=>JSON.stringify(item)).sort();
    for (const [folder,prior,match] of groups) {
      const before=prior.filter(r=>!changed.has(r.node_id) && match(r));
      const expected=plan.removing ? before : [...before,...files.filter(row=>folderNames.get(row.kind)===folder)];
      const count=store.warnings.length;
      const live=(await store.readFolder(folder,row=>!!row)).filter(match);
      if (store.warnings.length!==count || !equal(sort(expected),sort(live))) throw conflict();
    }
    if (plan.removing) {
      const active=await activeRequests(store,true);
      if (files.some(row=>row.kind==='request' && active.has(row.id))) throw conflict();
    }
  }
  async function prepare(store,ctx,io,previous) {
    const {redo}=ctx;
    let entry,records,history=previous.history;
    const removing=!!ctx.entry && !redo;
    const updating=ctx.request?.update || ctx.entry?.data?.batch_update;
    if (!ctx.entry) {
      if (ctx.request.batch) {
        const batch=updating ? await ResearchBatch.prepare(ctx,history) : await createBatch(store,ctx,history);
        if (batch.replayed) return {entry:batch.entry};
        ({entry,records}=batch);
      } else ({entry,records}=await create(store,ctx));
      history=history.map(row=>{
        if (row.redoOrder && (row.project===entry.project && ['paste','layout','transfer'].includes(row.kind) ||
            row.kind==='transfer' && row.data.source===entry.project)) {
          const {redoOrder,...rest}=row; return rest;
        }
        return row;
      });
      history=[entry,...history];
    } else if (updating) {
      entry=history.find(row=>row.id===ctx.entry.id);
      if (!entry || entry.kind!=='paste' || !!entry.undone!==redo || !equal(entry,ctx.entry)) throw stale();
      await ResearchBatch.validate(ctx,entry,removing);
      const matches=row=>row.id===entry.id;
      if (redo) history=ResearchChangeHistory.markRedone(history,matches);
      else history=ResearchChangeHistory.markUndone(history,matches,{redoOrder:history.reduce((n,r)=>Math.max(n,r.redoOrder||0),0)+1});
    } else {
      entry=history.find(row=>row.id===ctx.entry.id);
      if (!entry || entry.kind!=='paste' || !!entry.undone!==redo || !equal(entry,ctx.entry)) throw stale();
      const {data}=entry;
      if (!Array.isArray(data.files) || !Array.isArray(data.members) || !data.members.every(custom)) throw stale();
      records=[];
      if (removing) {
        for (const [folder,name] of data.files) {
          if (![...folderNames.values()].includes(folder) || !/^[a-z0-9-]+\.json$/.test(name)) throw stale();
          const item=await store.agentRead(folder,name);
          if (!item || item.revision!==1 || item.paste_id!==entry.id || !equal(locationOf(item,entry.id),[folder,name])) throw conflict();
          records.push(item);
        }
      } else records=data.restore;
      if (!Array.isArray(records) || await pack(records)!==data.digest) throw conflict();
      guardDependencies(store,ctx,entry,records,redo);
      const active=await activeRequests(store,true);
      if (records.some(row=>row.kind==='request' && active.has(row.id))) throw conflict();
      // Only an undone entry needs a redo snapshot. History is never embedded
      // in the public display slots. A redo uses these exact bytes, not the source.
      const matches=row=>row.id===entry.id;
      if (redo) {
        history=ResearchChangeHistory.markRedone(history,matches).map(row=>{
          if (!matches(row)) return row;
          const {restore,...kept}=row.data; return {...row,data:kept};
        });
      } else {
        const redoOrder=history.reduce((n,row)=>Math.max(n,row.redoOrder||0),0)+1;
        history=ResearchChangeHistory.markUndone(history,matches,{redoOrder,data:{...data,restore:records}});
      }
    }
    const warning=!updating && !removing && checkDepth(ctx.nodes,entry.data.parent,records);
    if (warning) store.notify(warning);
    if (!ctx.check()) throw stale();
    const plan={kind:'node-paste',id:entry.id,destination:entry.project,removing,...(updating?{pairs:entry.data.pairs}:{records}),
      ...(entry.data.batch_signature ? {batch:true} : {}),
      revision:previous.revision,redo:!!redo,digest:entry.data.digest};
    const next={...previous,revision:previous.revision+1,history};
    return {next,entry,plan};
  }
  async function targets(store,plan,io,strict=false) {
    if (plan.pairs) {
      const dir=await store.folder('node-edits',true);
      if (dir.batchReady && await dir.batchReady()!==true) throw Error(tr('请重新连接新版目录服务后再操作这批节点。'));
      if (!uuid(plan.id) || !Array.isArray(plan.pairs) || !plan.pairs.length || plan.pairs.length>200 ||
          new Set(plan.pairs.map(p=>p.node)).size!==plan.pairs.length || await ResearchBatch.hash(plan.pairs)!==plan.digest) throw conflict();
      const changes=[];
      for (const {before,after,node} of plan.pairs) {
        const name=node+'.json';
        if (!ResearchNodeEditor.validNodeId(node) || [before,after].some(r=>r!==null &&
            (r.project_id!==plan.destination || !ResearchNodeEditor.valid(r,name)))) throw conflict();
        const current=await io.read(dir,name);
        if (!equal(current,plan.removing?after:before) && (strict || !equal(current,plan.removing?before:after))) throw conflict();
        if (!equal(before,after)) {
          if (after?.batch_id!==plan.id || after.revision!==(before?.revision||0)+1) throw conflict();
          changes.push({dir,name,before,after});
        }
      }
      return changes;
    }
    const dirs=new Map(), changes=[];
    if (!Array.isArray(plan.records) || !plan.records.length || await pack(plan.records)!==plan.digest) throw stale();
    for (const row of plan.records) {
      const [folder,name]=locationOf(row,plan.id);
      if (row.project_id!==plan.destination) throw stale();
      if (!dirs.has(folder)) dirs.set(folder,await store.folder(folder,true));
      const dir=dirs.get(folder), current=await io.read(dir,name);
      if ((current && !equal(current,row)) || (strict && !!current!==plan.removing)) throw conflict();
      changes.push({dir,name,folder,row,exists:!!current});
    }
    return changes;
  }
  async function reconcile(changes,remove,io) {
    if (changes[0]?.after) {
      for (const {dir,name,before,after} of changes) {
        const from=remove?after:before,to=remove?before:after,current=await io.read(dir,name);
        if (equal(current,to)) continue;
        if (!equal(current,from)) throw conflict();
        if (to) await io.write(dir,name,to,from);
        else if (dir.removeBatchEdit) await dir.removeBatchEdit(name,from);
        else await dir.removeEntry(name);
      }
      return;
    }
    // Remove tasks first. On creation the node must exist before its tasks.
    for (const {dir,name,row,folder,exists} of (remove ? [...changes].reverse() : changes)) {
      if (exists!==remove) continue;
      const current=await io.read(dir,name);
      if (!equal(current,remove ? row : null)) throw conflict();
      if (remove) {
        if (dir.removePaste) await dir.removePaste(name,row);
        else await dir.removeEntry(name);
      } else await io.write(dir,name,row,['notes','requests'].includes(folder)?null:undefined);
    }
  }
  async function guardRollback(store,state,plan) {
    // Recovery also runs before the first refresh. Check the disk, not a
    // potentially empty cache. Never delete an outside dependency as cleanup.
    const members=new Set(plan.records.filter(r=>r.kind==='custom-node').map(r=>r.node_id));
    const jobs=new Set(plan.records.filter(r=>r.kind==='request').map(r=>r.id));
    const touched=id=>members.has(id);
    if (!members.size || plan.records.some(r=>!touched(r.node_id))) throw conflict();
    for (const layout of Object.values(state.layouts)) {
      if (Object.entries(layout.parents || {}).some(([id,v])=>touched(id)||touched(v.parent)||touched(v.base_parent)) ||
          Object.entries(layout.orders || {}).some(([id,ids])=>touched(id)||ids.some(touched))) throw conflict();
    }
    const owned=new Map(plan.records.map(r=>[locationOf(r,plan.id).join('/'),r]));
    const count=store.warnings.length;
    for (const folder of [...folderNames.values(),'node-edits','trash','claims','results']) {
      let dependent=false;
      await store.readFolder(folder,(row,name)=>{
        if (row && !equal(owned.get(folder+'/'+name),row) && (touched(row.node_id) || touched(row.parent_id) ||
            touched(row.reference_to) || jobs.has(row.request_id) || row.related_ids?.some(touched) ||
            row.changes?.related_ids?.some(touched) || (folder==='trash' && row.entries.some(e=>e.node_ids.some(touched))))) dependent=true;
        return !!row;
      });
      if (dependent || count!==store.warnings.length) throw conflict();
    }
    if (jobs.size) for (const id of await activeRequests(store,true)) if (jobs.has(id)) throw conflict();
  }
  async function recover(store,io,plan) {
    // An unrelated workspace save can advance revision at any point. The
    // immutable paste ID, digest and undo bit determine this operation's commit.
    // Never restore the entire old workspace over a newer revision.
    const state=await io.read(store.directory,stateFile);
    if (state?.schema_version!==1 || !Number.isSafeInteger(state.revision) || !Number.isSafeInteger(plan.revision) ||
        state.revision<plan.revision || !Array.isArray(state.history) || typeof plan.removing!=='boolean') throw conflict();
    const entries=state.history.filter(r=>r.id===plan.id),entry=entries[0];
    if (entries.length>1 || (!entry && (plan.removing || plan.redo)) ||
        (entry && (entry.kind!=='paste' || entry.project!==plan.destination || entry.data.digest!==plan.digest))) throw conflict();
    const committed=!!entry && !!entry.undone===plan.removing;
    if (committed && state.revision===plan.revision) throw conflict();
    const remove=committed ? plan.removing : !plan.removing;
    const changes=await targets(store,plan,io);
    if (remove && !plan.pairs) await guardRollback(store,state,plan);
    if (!equal(state,await io.read(store.directory,stateFile)) || !equal(plan,await io.read(store.directory,journal))) throw conflict();
    await reconcile(changes,remove,io);
    await io.publish();
    await store.directory.removeEntry(journal);
    return committed;
  }
  async function run(store,ctx,io) {
    const dir=store.directory;
    if (dir.pasteReady && await dir.pasteReady()!==true) throw Error(ctx.request?.batch || ctx.entry?.data?.batch_signature ?
      tr('请重新连接新版目录服务后再操作这批节点。') : tr('请重新连接新版目录服务后再粘贴。'));
    if (await io.read(dir,journal)) throw Error(tr('请重新连接目录以完成上次操作。'));
    if (store.pasteReadIssue) throw stale();
    const previous=await io.read(dir,stateFile);
    if (!previous || !equal(previous,store.workbench)) throw stale();
    const {next,entry,plan}=await prepare(store,ctx,io,previous);
    const changes=plan && await targets(store,plan,io,true);
    const publication=await store.publishedContent();
    if (!ctx.check() || dir!==store.directory || publication?.snapshot!==ctx.publication()) throw stale();
    for (const project of ctx.data.projects.filter(p=>[entry.project,ctx.request?.origin].includes(p.root_id))) {
      if (project.base_revision) {
        const bases=await (await store.overviewRoot.getDirectoryHandle('data')).getDirectoryHandle('bases');
        const head=await io.read(await bases.getDirectoryHandle(project.root_id),'current.json');
        const ledger=await store.agentRead('project-updates',project.root_id+'.json');
        if (head?.revision!==project.base_revision || !equal(ledger?.changes || [],project.research_changes || [])) throw stale();
      }
    }
    if (!equal(await io.read(dir,stateFile),previous)) throw stale();
    if (!plan) {
      // Matching committed batches are read-only, even after a lost response.
      if (!ctx.check()) throw stale();
      return {...entry,replayed:true};
    }
    await io.write(dir,journal,plan);
    try {
      await reconcile(changes,plan.removing,io);
      if (plan.pairs) {
        await targets(store,{...plan,removing:!plan.removing},io,true);
        const relevant=new Set(entry.data.members);
        for (const p of plan.pairs) for (const id of p.after?.changes.related_ids||[]) relevant.add(id);
        for (const [folder,prior,key] of [['custom-nodes',store.customNodes,'node_id'],['work-status',store.workStatuses,'node_id'],
                                         ['trash',store.nodeTrash,'project_id']]) {
          const match=r=>folder==='trash'?r[key]===entry.project:relevant.has(r[key]);
          const sorted=rows=>rows.filter(match).map(r=>JSON.stringify(r)).sort();
          const count=store.warnings.length;
          if (!equal(sorted(prior),sorted(await store.readFolder(folder,r=>!!r))) || count!==store.warnings.length) throw conflict();
        }
      } else await checkLive(store,ctx,entry,plan);
      if (!ctx.check() || dir!==store.directory || !equal(await io.read(dir,stateFile),previous)) throw stale();
      await io.publish();
      if (!ctx.check() || dir!==store.directory || !equal(await io.read(dir,stateFile),previous)) throw stale();
      await io.write(dir,stateFile,next,previous);
      await dir.removeEntry(journal);
    } catch (error) {
      if (await io.read(dir,journal)) {
        if (!await recover(store,io,plan)) throw error;
      } else if (!equal(await io.read(dir,stateFile),next)) throw error;
    }
    return entry;
  }
  globalThis.ResearchNodePaste={run,recover,create};
})();
