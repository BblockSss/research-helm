/* The intent is committed before the snapshot. Either writer can finish an interrupted commit. */
(() => {
  'use strict';
  const equal = (a, b) => globalThis.ResearchReview.equal(a, b);
  const file = n => 'v' + String(n).padStart(8, '0') + '.json';
  const digest = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');
  const textAt = async (dir, name) => (await (await dir.getFileHandle(name)).getFile()).text();
  async function read(dir, name) {
    try { const raw = await textAt(dir,name); return raw ? JSON.parse(raw) : null; }
    catch (error) { if (error.name === 'NotFoundError') return null; throw error; }
  }
  async function write(dir, name, value) {
    const handle = await dir.getFileHandle(name, {create:true});
    const out = await handle.createWritable();
    try { await out.write(JSON.stringify(value)); await out.close(); }
    catch (error) { try { await out.abort(); } catch (_) {} throw error; }
  }
  async function directories(root, project) {
    if (!/^[a-z0-9][a-z0-9-]{0,119}$/i.test(project)) throw Error(tr('项目编号无效'));
    const data = await root.getDirectoryHandle('data');
    const bases = await data.getDirectoryHandle('bases');
    const records = await root.getDirectoryHandle('interactions');
    const journal = await records.getDirectoryHandle('confirmations', {create:true});
    return {dir:await bases.getDirectoryHandle(project), log:await journal.getDirectoryHandle(project,{create:true})};
  }
  function apply(base, tx) {
    if (tx.previous !== base.revision || tx.revision !== base.revision + 1) throw Error(tr('确认版本不连续'));
    const next = structuredClone(base), nodes = new Map(next.nodes.map(n => [n.id,n]));
    for (const {id,field,value,input_marks} of tx.changes) {
      if (field === '@new') {
        if (nodes.has(id) || value.id !== id) throw Error(tr('新增节点冲突'));
        nodes.set(id, structuredClone(value));
      } else if (field === '@drop') nodes.delete(id);
      else if (field === '@initial-review') {
        next.initial_reviewed ??= {};
        if (value) next.initial_reviewed[id] = true; else delete next.initial_reviewed[id];
      }
      else if (field === '@unset') delete nodes.get(id)[value];
      else if (field === '@parent' || field === '@order') {
        next.layout ??= {version:2,parents:{},orders:{}};
        const part = next.layout[field === '@parent' ? 'parents' : 'orders'];
        if (value === null) delete part[id]; else part[id] = structuredClone(value);
      } else if (field === '@layout') next.layout = structuredClone(value);
      else if (field === '@source') (next.source_overrides ??= {})[id] = structuredClone(value);
      else if (field.startsWith('@info:')) (next.project_overrides ??= {})[field.slice(6)] = value;
      else {
        if (!nodes.has(id)) throw Error(tr('请先确认这个新节点'));
        nodes.get(id)[field] = structuredClone(value);
      }
      for (const mark of input_marks || []) {
        next.reviewed_inputs ??= {};
        if (mark.value === null) delete next.reviewed_inputs[mark.key];
        else next.reviewed_inputs[mark.key] = mark.value;
      }
    }
    // Preserve the exact replay bytes of receipts written before reference synchronization.
    if ([2,3].includes(tx.schema_version) || tx.changes.some(c => c.input_marks?.length)) {
      for (const [id, ref] of nodes) if (ref.reference_to) {
        const target = nodes.get(ref.reference_to);
        if (tx.schema_version === 3 && (!target || target.reference_to)) continue;
        if (!target || target.reference_to || target.id === id) throw Error(tr('请一并确认引用和原节点的变化'));
        const resolved = {...target, id, parent:ref.parent, reference_to:target.id};
        delete resolved.change_notice;
        nodes.set(id,resolved);
      }
    }
    next.nodes = [...nodes.values()];
    // Each review accepts exactly one node. For example, a newly published
    // child may be confirmed before its parent. Validate the displayed tree
    // (including that pending parent) in commit, before writing the journal.
    if (tx.schema_version !== 3) for (const n of next.nodes) if (n.parent !== null && !nodes.has(n.parent)) throw Error(tr('请先确认父节点'));
    if (next.layout && tx.schema_version !== 3) {
      const project = next.nodes.find(n=>n.parent===null).id;
      const logical = next.nodes.map(n => n.base_unfiled ? {...n,parent:null} : n);
      for (const c of tx.changes.filter(c => ['@parent','@order'].includes(c.field))) {
        if (!nodes.has(c.id) || c.field==='@order' && (c.value || []).some(id=>!nodes.has(id))) throw Error(tr('请一并确认排序涉及的新节点'));
      }
      if (ResearchNodeLayout.resolve(logical,project,next.layout).warnings.length) throw Error(tr('该层级依赖其他改动，请一并确认'));
    }
    next.revision = tx.revision;
    if (tx.review_epoch_node) (next.review_epochs ??= {})[tx.review_epoch_node] = tx.revision;
    for (const id of tx.review_all || []) (next.review_epochs ??= {})[id] = tx.revision;
    if (tx.review_all && !tx.target) next.review_order = [];
    if (tx.reorder_review) {
      const id = tx.review_epoch_node;
      next.review_order = (next.review_order || []).filter(old => old !== id);
      if (nodes.has(id)) next.review_order.push(id);
    }
    // Old transfer receipts must still replay byte-for-byte against their stored hashes.
    if (tx.transfer && tx.transfer_review) {
      const {remove = [], epochs = [], order = []} = tx.transfer_review;
      const removed = new Set(remove);
      for (const id of removed) delete next.review_epochs?.[id];
      for (const id of epochs) (next.review_epochs ??= {})[id] = tx.revision;
      if (next.review_order || order.length) {
        const kept = (next.review_order || []).filter(id=>!removed.has(id));
        next.review_order = [...new Set([...kept,...order])];
      }
    }
    return next;
  }
  function validateResearchTree(next, catalog) {
    const nodes = new Map(next.nodes.map(n => [n.id,n]));
    const sources = new Map(catalog.sources.map(s => [s.id,s]));
    for (const [id, s] of Object.entries(next.source_overrides || {})) {
      if (s) sources.set(id,s); else sources.delete(id);
    }
    for (const n of nodes.values()) {
      const visited = new Set([n.id]);
      let ancestor = n;
      while (ancestor.parent !== null) {
        ancestor = nodes.get(ancestor.parent);
        if (!ancestor || visited.has(ancestor.id) || ancestor.reference_to) throw Error(tr('请一并核对父节点、引用和层级，当前组合无法形成节点树。'));
        visited.add(ancestor.id);
      }
      if (ancestor.id !== catalog.project.root_id || n.related_ids?.some(id => !nodes.has(id) && catalog.external_nodes?.includes(id) !== true))
        throw Error(tr('请一并确认相关节点，当前选择会留下失效的节点关联。'));
      const sourceIds = [...(n.source_ids || []), ...[...(n.findings || []), ...(n.next_actions || [])].flatMap(x=>x.source_ids || [])];
      if (sourceIds.some(id=>!sources.has(id) && !n.source_links?.some(link=>link.id===id &&
          catalog.external_sources?.some(item=>item.id===id && (item.tracking_id || id)===link.tracking && item.path===link.path)))) throw Error(tr('请一并确认所引用的资料。'));
    }
  }
  // Apply only published research to the confirmed snapshot. Personal editing is
  // applied later by the existing node editor, after the published view is fixed.
  function publication(nodes, materials, info, records = info.research_changes || []) {
    const tree = new Map(nodes.map(n => [n.id,structuredClone(n)]));
    const sources = new Map(materials.map(s => [s.id,s]));
    const metadata = {};
    const active = records.filter(r => (info.reviewed_inputs?.[r.key] ?? r.initial) !== r.token);
    for (const r of active.filter(row => row.field === '@exists')) {
      if (r.present) tree.set(r.id,structuredClone(r.value));
      else tree.delete(r.id);
    }
    for (const r of active) {
      if (r.field === '@source') {
        if (r.present) sources.set(r.id,r.value); else sources.delete(r.id);
      } else if (r.field.startsWith('@info:')) metadata[r.field.slice(6)] = r.value;
      else if (!r.field.startsWith('@') && tree.has(r.id)) {
        if (r.present) tree.get(r.id)[r.field] = r.value;
        else delete tree.get(r.id)[r.field];
      }
    }
    for (const [id,ref] of tree) if (ref.reference_to) {
      const target = tree.get(ref.reference_to);
      if (!target) throw Error(tr('找不到引用的原节点'));
      const resolved = {...target,id,parent:ref.parent,reference_to:target.id};
      delete resolved.change_notice;
      tree.set(id,resolved);
    }
    if (info.publication_order) {
      const ordered = new Map();
      for (const id of info.publication_order) if (tree.has(id)) ordered.set(id,tree.get(id));
      for (const [id,node] of tree) if (!ordered.has(id)) ordered.set(id,node);
      return {tree:ordered,sources,metadata,active};
    }
    return {tree,sources,metadata,active};
  }
  async function recover(dir,log) {
    async function verified(head) {
      const raw = await textAt(dir,file(head.revision));
      if (await digest(raw) !== head.sha256) throw Error(tr('基础正文校验失败'));
      return JSON.parse(raw);
    }
    let head,base;
    try { head = await read(dir,'current.json'); base = await verified(head); }
    catch (_) {
      const first = (await read(dir,'catalog.json')).first;
      try { head = head.previous; base = await verified(head); }
      catch (_) { head = first; base = await verified(head); }
      await write(dir,'current.json',head);
    }
    let tx;
    while ((tx=await read(log,file(head.revision+1)))) {
      if (tx.parent_sha256 !== head.sha256) throw Error(tr('确认来源已变化'));
      base = apply(base,tx);
      const sha256 = await digest(JSON.stringify(base));
      if (sha256 !== tx.sha256) throw Error(tr('重放确认记录失败'));
      head = {revision:base.revision,sha256,previous:{revision:head.revision,sha256:head.sha256}};
      await write(dir,file(head.revision),base);
      await write(dir,'current.json',head);
    }
    return {base,head};
  }
  async function commit(root, project, expected, changes, operation = {}, research = []) {
    const {dir,log} = await directories(root,project);
    const {base,head} = await recover(dir,log);
    if (head.revision !== expected) throw Error(tr('基础正文已有新版，请刷新后核对'));
    const tx = {schema_version:operation.review_epoch_node || operation.review_all ? 3 : 2, previous:head.revision, revision:head.revision+1, parent_sha256:head.sha256,
      date:new Date().toISOString(), changes, ...operation};
    // The original comparison moves a confirmed node to the end of its baseline.
    // Undoing a field change keeps that position; restoring a removed node appends it.
    if (operation.review_node || (operation.review_epoch_node && changes.some(
      c => c.id === operation.review_epoch_node && (c.field === '@new' || c.field === '@drop')))) {
      tx.reorder_review = true;
    }
    const next=apply(base,tx);
    if (tx.schema_version === 3 || changes.some(c=>c.input_marks?.length)) {
      const catalog=await read(dir,'catalog.json');
      const page=JSON.parse(document.querySelector('#research-data').textContent);
      const localIds=new Set(page.base_members?.[project] ?? base.nodes.map(n=>n.id));
      let peers=page.nodes.filter(n=>!localIds.has(n.id));
      let checked=next;
      if (tx.schema_version === 3) {
        const effective = publication(next.nodes,catalog.sources,{reviewed_inputs:next.reviewed_inputs || {}},research);
        const sourceOverrides = {...next.source_overrides};
        for (const r of effective.active) if (r.field === '@source') sourceOverrides[r.id] = r.present ? r.value : null;
        checked = {...next,nodes:[...effective.tree.values()],source_overrides:sourceOverrides};
        if (page.base_members) peers = page.projects.filter(p=>p.root_id!==project).flatMap(p=>{
          const ids=new Set(page.base_members[p.root_id]);
          return [...publication(peers.filter(n=>ids.has(n.id)),[],p).tree.values()];
        });
      }
      catalog.external_sources=page.sources;
      catalog.external_nodes=peers.map(n=>n.id).concat((page.project_trash || []).flatMap(row=>row.members));
      const nextIds=new Set(checked.nodes.map(n=>n.id));
      if (catalog.external_nodes.some(id=>nextIds.has(id))) throw Error(tr('其他项目已在使用该节点 ID。'));
      if (peers.some(n=>n.related_ids?.some(id=>localIds.has(id) && !nextIds.has(id))))
        throw Error(tr('另一个项目仍关联这个节点，请先更新对应的关联。'));
      validateResearchTree(checked,catalog);
    }
    tx.sha256 = await digest(JSON.stringify(next));
    await write(log,file(tx.revision),tx);
    await recover(dir,log);
    return next;
  }
  // Translate only live views of previously published paths. Never mutate the
  // values used to verify a confirmation, its token or a snapshot hash.
  function currentLocation(data, record) {
    if (!record || record.manual) return record;
    let result = record;
    for (const project of [...data.projects, ...(data.project_trash || []).map(row=>row.entry)]) {
      for (const old of project.previous_directories || []) {
        for (const key of ['state_path','history_path','path','href','tracking_href']) {
          if (!record[key]) continue;
          const url = key.endsWith('href');
          const from = url ? '../'+encodeURIComponent(old) : old;
          if (record[key]!==from && !record[key].startsWith(from+'/')) continue;
          if (result===record) result = {...record};
          result[key] = (url ? '../'+encodeURIComponent(project.directory) : project.directory) + record[key].slice(from.length);
        }
      }
    }
    return result;
  }
  globalThis.AtlasVersions = {directories,recover,commit,publication,equal,filename:file,apply,digest,currentLocation};
})();

