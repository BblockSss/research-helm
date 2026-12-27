/* Connected-page bulk creation and personal edits. Never accept raw storage
   objects, file IDs for new files, review decisions or browser permission flags. */
(() => {
  'use strict';
  const editor=ResearchNodeEditor, valid=editor.validNodeId, equal=ResearchReview.equal;
  const check=(ok,msg='Invalid batch input.')=>{if (!ok) throw Error(msg);};
  const hash=value=>AtlasVersions.digest(JSON.stringify(value,(_,v)=>
    v && typeof v==='object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v));
  const uuid=id=>typeof id==='string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
  const shape=(o,keys)=>o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).every(k=>keys.includes(k));
  const list=(o,k)=>{
    const a=Object.hasOwn(o,k) ? o[k] : [];
    check(Array.isArray(a) && a.length<=1000,'Invalid list: '+k);
    return a;
  };
  const plain=(s,allowEmpty=false)=>{
    check(typeof s==='string' && (allowEmpty || s.trim()) && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]/u.test(s),'Invalid text.');
    return s;
  };
  const bodyFields=['title','intro','question','progress','personal_next_step','findings','next_actions','boundaries',
    'reference_links','related_ids','source_ids','node_tags'];
  const available=(ctx,project,id)=>valid(id) && ctx.nodes.has(id) && !ctx.isDeleted(id) && ctx.ownerOf(id)===project;
  const location=path=>path.replaceAll('\\','/');
  function localAddress(href) {
    if (!href) return null;
    try {
      const url=new URL(href,document.baseURI);
      if (url.protocol!=='file:' || url.host || url.search || url.hash || /%2f|%5c/i.test(url.pathname)) return null;
      return decodeURIComponent(url.pathname).replace(/^\/([a-z]):\//i,(_,drive)=>drive.toUpperCase()+':/').replace(/\/$/,'');
    } catch (_) {return null;}
  }
  const materialAddress=f=>localAddress(f.manual?editor.relatedFileHref(f.path,f.kind):f.href);
  // A folded spelling is only a collision warning. It is never proof of identity.
  const collision='Ambiguous or repeated material. Use inspect-nodes and cite the existing material ID or use a single file key.';
  const previewCount=entry=>new Set((entry.data.preview_files||[]).map(f=>localAddress(editor.relatedFileHref(f.path))||f.path)).size;
  function inputs(batch) {
    check(uuid(batch.batch_id) && Array.isArray(batch.nodes) && batch.nodes.length &&
      new TextEncoder().encode(JSON.stringify({nodes:batch.nodes,files:batch.files})).length<=524288,'Invalid batch ID, size or nodes.');
    const files=new Map(),used=new Set(),bindings=[],addresses=new Set();
    for (const f of list(batch,'files')) {
      check(shape(f,['key','title','description','kind','path']) && valid(f.key) && !files.has('@'+f.key) &&
        (!Object.hasOwn(f,'kind') || f.kind==='folder'),'Check local file keys and fields.');
      const path=plain(f.path),parts=location(path).split('/');
      check(/^[a-z]:[\\/]/i.test(path) && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(path) &&
        parts.slice(1).every(p=>p && !/[. ]$|[<>:"|?*]/.test(p) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)) &&
        editor.relatedFileHref(path,f.kind),'Use an absolute local drive path without parent segments or network shares.');
      const file={id:'user-file-'+crypto.randomUUID(),path,title:f.title===undefined?parts.at(-1):plain(f.title),
        description:f.description===undefined?'':plain(f.description,true),...(f.kind?{kind:f.kind}:{})};
      check(editor.validValue('related_files',[file]),'Check file name, description and path.');
      const address=localAddress(editor.relatedFileHref(path,f.kind));
      check(address && !addresses.has(address.toUpperCase()),collision);
      addresses.add(address.toUpperCase());
      files.set('@'+f.key,file);
    }
    function values(item,id,ctx,ids,existing,materials) {
      const project=ctx.request.project;
      const aliases=new Map(),links=[],attached=existing?ctx.nodeSources(ctx.nodes.get(id)):[];
      const validIds=new Set(attached.map(f=>f.id)),related=[];
      const sources=list(item,'source_ids');
      check(new Set(sources).size===sources.length,'Duplicate material.');
      for (const key of sources) {
        if (files.has(key)) {
          const proposed=files.get(key);
          used.add(key);
          const address=localAddress(editor.relatedFileHref(proposed.path,proposed.kind));
          const matches=attached.filter(f=>materialAddress(f)?.toUpperCase()===address.toUpperCase());
          check(!matches.length || (matches.length===1 && matches[0].manual && materialAddress(matches[0])===address &&
            matches[0].kind===proposed.kind && !sources.includes(matches[0].id)),collision);
          const file=matches[0] || proposed;
          if (!matches.length) related.push(file);
          aliases.set(key,file.id);
          if (!file.kind) bindings.push({node:id,ref:'manual:'+file.id,path:file.path});
        } else if (!existing) {
          const file=materials.get(key)?.file;
          check(file,'Unknown or unavailable material in this project.');
          links.push({id:key,project,tracking:file.tracking_id||key,path:file.path});
          if (file.role!=='background') related.push({id:key,title:file.title,description:file.description||'',
            ...(file.kind==='folder'?{kind:'folder'}:{})});
          validIds.add(key);
        } else check(validIds.has(key),'Only cite materials already on this node or supplied in files.');
      }
      function text(s,empty=false) {
        plain(s,empty);
        check(!/!\[[^\]\n]*\]\(/.test(s),'Insert images in the node editor.');
        return s.replace(/\[\[(材料|source):([^\]]*)\]\]/g,(_,prefix,group)=>{
          const keys=group.split(',');
          check(keys.every(k=>aliases.has(k)||validIds.has(k)),'Unknown material citation. List local keys in source_ids.');
          return '[['+prefix+':'+keys.map(k=>aliases.get(k)||k).join(',')+']]';
        });
      }
      const result={};
      for (const k of ['title','intro','question','progress','personal_next_step'])
        if (Object.hasOwn(item,k)) result[k]=text(item[k],k!=='title');
      if (Object.hasOwn(item,'node_tags')) {
        const tags=list(item,'node_tags');
        result.node_tags=ResearchWorkStatus.tagsOf({node_tags:tags});
        check(result.node_tags.length===tags.length,'Unknown or duplicate node tag.');
      }
      if (Object.hasOwn(item,'findings')) result.personal_findings=list(item,'findings').map(f=>{
        if (typeof f==='string') return {section:'result',title:'',text:text(f)};
        check(shape(f,['section','title','text']),'Invalid finding.');
        return {section:f.section===undefined?'result':f.section,title:f.title===undefined?'':text(f.title,true),text:text(f.text)};
      });
      if (Object.hasOwn(item,'next_actions')) result.next_actions=list(item,'next_actions').map(s=>({text:text(s),origin:'suggestion',source_ids:[]}));
      if (Object.hasOwn(item,'boundaries')) result.boundaries=list(item,'boundaries').map(s=>text(s));
      if (Object.hasOwn(item,'reference_links')) result.reference_links=list(item,'reference_links').map(link=>{
        check(shape(link,['title','url']),'Invalid web link.');
        return {title:plain(link.title),url:plain(link.url)};
      });
      if (Object.hasOwn(item,'related_ids')) result.related_ids=list(item,'related_ids').map(k=>{
        const target=typeof k==='string' && k.startsWith('@') ? ids.get(k.slice(1)) : available(ctx,project,k) && k;
        check(target && target!==id,'Check related_ids in this project.');
        return target;
      });
      if (related.length) result.related_files=related;
      for (const [k,v] of Object.entries(result)) check(editor.validValue(k,v),'Invalid '+k+' or editor limit exceeded.');
      return {result,links};
    }
    return {values,finish:()=>{
      check(used.size===files.size,'Remove unused entries from files.');
      return bindings.length ? {preview_files:bindings} : {};
    }};
  }

  function state(ctx,id,project) {
    check(available(ctx,project,id) && !ctx.nodes.get(id).reference_to,'Use the live original node ID in this project.');
    const current=ctx.nodeEditor.batchState(id);
    check(!current.conflicts.length,'Resolve conflicting fields in the editor first.');
    return {...current,id,parent:ctx.nodes.get(id).parent??null,project};
  }
  const fingerprint=s=>hash([s.project,s.id,s.parent,s.base,s.before,s.value,s.reviewed]);
  const anchor=s=>hash([s.project,s.id,s.parent,s.base,s.reviewed]);
  async function inspect(ctx,project,ids) {
    check(Array.isArray(ids) && ids.length && ids.length<=200 && new Set(ids).size===ids.length);
    const nodes=await Promise.all(ids.map(async id=>{
      const s=state(ctx,id,project);
      const materials=ctx.nodeSources(ctx.nodes.get(id)).map(f=>({id:f.id,title:f.title,path:f.path,
        address:materialAddress(f),kind:f.kind||'file',manual:!!f.manual}));
      return {id,parent_id:s.parent,expected:await fingerprint(s),fields:s.value,
        source_ids:materials.map(f=>f.id),materials};
    }));
    return {project_id:project,nodes};
  }
  const changed=()=>Error(tr('节点或记录已变化，请核对后重试。'));
  async function prepare(ctx,history) {
    const batch=ctx.request.batch, project=batch.project, id=batch.batch_id;
    const input=inputs(batch);
    const members=batch.nodes.map(r=>r?.id);
    check(members.length<=200 && new Set(members).size===members.length && members.every(valid),'Supply 1–200 distinct node IDs.');
    const signature=await hash(batch);
    const prior=history.filter(row=>row.id===id);
    if (prior.length) {
      const entry=prior[0];
      check(prior.length===1 && entry.kind==='paste' && entry.project===project && entry.data?.batch_update &&
        entry.data.batch_signature===signature && equal(entry.data.members,members),'Batch ID already used. Check the exact project and original file.');
      check(!entry.undone,'Batch was undone. Use Redo instead of resubmitting it.');
      await validate(ctx,entry,true);
      return {entry,replayed:true};
    }
    const date=new Date().toISOString(),pairs=[];
    for (const item of batch.nodes) {
      check(shape(item,['id','expected','replace',...bodyFields]),'Unknown update field. Hierarchy cannot be changed.');
      const s=state(ctx,item.id,project);
      if (item.expected!==await fingerprint(s)) throw changed();
      const {result}=input.values(item,s.id,ctx,new Map(),true);
      const replace=list(item,'replace').map(k=>k==='findings'?'personal_findings':k);
      check(replace.every(k=>['personal_findings','next_actions','boundaries','reference_links'].includes(k) && Object.hasOwn(result,k)),
        'Only specify replace for supplied list fields.');
      const {before}=s,base={...s.base,...before?.base},changes={...before?.changes};
      let modified=false;
      for (const [key,supplied] of Object.entries(result)) {
        let value=supplied;
        if (Array.isArray(value) && key!=='node_tags' && !replace.includes(key)) {
          value=[...s.value[key],...value];
          if (key==='related_ids') value=[...new Set(value)];
        }
        if (equal(value,s.value[key])) continue;
        check(editor.validValue(key,value),'Check '+key+' and editor limits.');
        modified=true;
        base[key]=s.base[key];
        if (equal(base[key],value)) delete changes[key]; else changes[key]=value;
      }
      const after=modified ? {...before,kind:'node-edit',schema_version:2,node_id:s.id,project_id:project,base,changes,
        revision:(before?.revision||0)+1,updated_at:date,previous:null,batch_id:id} : before;
      check(!modified || editor.valid(after),'Preserve published list entries. Append only or edit in the node editor.');
      if (modified) {
        const resolved=editor.resolve(s.base,editor.pendingEdit(after,s.reviewed)).value;
        for (const key of Object.keys(result))
          check(equal(resolved[key],changes[key]??base[key]) || equal(resolved[key],s.value[key]) && equal(result[key],s.value[key]),
            'A confirmed field cannot be changed this way. Review it in the editor.');
      }
      pairs.push({node:s.id,before,after,anchor:await anchor(s)});
    }
    check(pairs.some(p=>!equal(p.before,p.after)),'All supplied values are already saved.');
    const data={batch_update:true,batch_signature:signature,members,pairs,digest:await hash(pairs),...input.finish()};
    return {entry:{kind:'paste',actor:'ai',id,project,nodeId:members[0],title:ctx.nodes.get(members[0]).title,date,
      description:'批量更新节点',data}};
  }
  async function validate(ctx,entry,applied) {
    for (const p of entry.data.pairs) {
      const s=state(ctx,p.node,entry.project);
      if (!equal(s.before,applied?p.after:p.before) || await anchor(s)!==p.anchor) throw changed();
      for (const link of p.after?.changes?.related_ids||[])
        if (!(p.before?.changes?.related_ids||p.after.base.related_ids||[]).includes(link) && !available(ctx,entry.project,link)) throw changed();
    }
  }
  globalThis.ResearchBatch={hash,inputs,inspect,prepare,validate,bodyFields,previewCount};
})();
