(() => {
  'use strict';
  const {workspaceLabel} = document.documentElement.dataset;
  const MARKER = 'atlas-interactions.json';
  const RECORDS_DIRECTORY = 'interactions';
  const overviewPage = new URL(document.baseURI);
  const overviewFilename = (() => {
    try { return decodeURIComponent(overviewPage.pathname.split('/').at(-1)); }
    catch (_) { return ''; } // An invalid file name cannot pass directory verification.
  })();
  const embeddedEditsSlot = /(<script id="research-node-edits" type="application\/json">)([\s\S]*?)(<\/script>)/;
  const embeddedWorkspaceSlot = /(<script id="research-workbench-state" type="application\/json">)([\s\S]*?)(<\/script>)/;
  const publishedSlot = /<script id="research-data" type="application\/json">([\s\S]*?)<\/script>/;
  const workspaceFile = 'workbench-state.json';
  const validId = value => typeof value === 'string' && /^[a-z0-9-]{8,80}$/i.test(value);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  async function sha256(bytes) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    return Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('');
  }
  async function matchesImageCopy(handle, current, file) {
    if (!await handle.isSameEntry(current)) return false;
    const actual = await current.getFile();
    if (actual.size !== file.size) return false;
    const bytes = new Uint8Array(await actual.arrayBuffer());
    const expected = new Uint8Array(await file.arrayBuffer());
    return bytes.every((byte,i) => byte === expected[i]);
  }
  function taskImagePath(path) {
    if (typeof path !== 'string') return false;
    const [data,images,project,file,...rest] = path.split('/');
    return !rest.length && data==='data' && images==='images' && ResearchNodeEditor.validNodeId(project) &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.(?:png|jpe?g)$/.test(file);
  }
  function taskImagePaths(body) {
    return typeof body === 'string' ? [...new Set(ResearchReceiptMarkdown.noteImages(body,true)
      .map(parts=>parts.join('/')).filter(taskImagePath))] : [];
  }
  const validImageEntry = item => taskImagePath(item?.path) && typeof item.sha256==='string' &&
    /^[a-f0-9]{64}$/.test(item.sha256) && Object.keys(item).length===2;
  const mapping = value => value && typeof value === 'object' && !Array.isArray(value);
  function workspaceState(value) {
    if (value === null) return null;
    if (!mapping(value) || value.schema_version !== 1 || !Number.isInteger(value.revision) || value.revision < 1 ||
        !mapping(value.layouts) || !mapping(value.reviews) || !Array.isArray(value.project_order) ||
        !Array.isArray(value.history)) throw new Error(tr`${tr.brand()}状态文件无效，原文件已保留。`);
    return value;
  }
  const fileTemporarilyBusy = error => error?.name === 'NotReadableError' || error?.name === 'NoModificationAllowedError';
  async function retryFileRead(read) {
    for (const delay of [35, 80, 150, 0]) {
      try { return await read(); }
      catch (error) {
        if (!delay || !fileTemporarilyBusy(error)) throw error;
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }
  const readText = (directory, name) =>
    retryFileRead(async () => (await (await directory.getFileHandle(name)).getFile()).text());
  async function readJSON(directory, name) {
    try { return JSON.parse(await readText(directory, name)); }
    catch (error) { if (error.name === 'NotFoundError') return null; throw error; }
  }
  async function writeJSON(directory, name, data, reservedAt = null, expected = undefined, editorSave = false) {
    if (expected !== undefined && directory.compareWrite) {
      return directory.compareWrite(name, expected, JSON.stringify(data, null, 2) + '\n');
    }
    let handle, created = false, stream;
    try { handle = await directory.getFileHandle(name); }
    catch (error) {
      if (error.name !== 'NotFoundError') throw error;
      if (editorSave && expected) throw Error(tr('这条记录已在其他窗口修改。草稿仍保留，请重新读取最新记录后再编辑。'));
      if (expected?.kind === 'note') throw new Error(tr('笔记或修改记录已变化，请重新核对。'));
      handle = await directory.getFileHandle(name, {create: true}); created = true;
    }
    try {
      stream = await handle.createWritable();
      await stream.write(JSON.stringify(data, null, 2) + '\n');
      // Direct grants have no bridge compareWrite. Recheck an edit just before closing.
      if (editorSave && !created && !same(await readJSON(directory, name), expected))
        throw Error(tr('这条记录已在其他窗口修改。草稿仍保留，请重新读取最新记录后再编辑。'));
      if (!editorSave && expected?.kind === 'note' && !same(await readJSON(directory, name), expected))
        throw new Error(tr('笔记或修改记录已变化，请重新核对。'));
      if (reservedAt !== null && Date.now() - reservedAt >= 29000) throw new Error(tr('节点写入超时，请重试。'));
      await stream.close();
    }
    catch (error) {
      if (stream) { try { await stream.abort(); } catch (_) { /* Already closed. */ } }
      // Only remove an empty entry created by this failed attempt. Existing
      // records and any content written by another actor must remain intact.
      if (created) {
        try {
          const current = await directory.getFileHandle(name);
          if (await current.isSameEntry(handle) && (await current.getFile()).size === 0) await directory.removeEntry(name);
        } catch (_) { /* Revoked permissions can also prevent cleanup. */ }
      }
      throw error;
    }
  }
  async function verifyPageRoot(root) {
    // Identical copies also have identical workspace IDs. Test the directory
    // served at this page's URL before enabling writes to research records.
    const local = await root.getDirectoryHandle('local', {create:true});
    const nonce = crypto.randomUUID(), name = 'directory-check-' + nonce + '.gif';
    const url = new URL('local/' + name, overviewPage);
    const proof = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='), c => c.charCodeAt(0));
    const payload = new Blob([proof, nonce]);
    try {
      const out = await (await local.getFileHandle(name,{create:true})).createWritable();
      try { await out.write(payload); await out.close(); }
      catch (error) { try { await out.abort(); } catch (_) {} throw error; }
      if (url.protocol === 'file:') {
        await new Promise((resolve,reject) => {
          const probe = new Image();
          const timer = setTimeout(() => reject(Error(tr('目录核对超时'))), 5000);
          probe.onload = () => { clearTimeout(timer); resolve(); };
          probe.onerror = () => { clearTimeout(timer); reject(Error(tr('页面未找到所选目录'))); };
          probe.src = url.href;
        });
      } else {
        const response = await fetch(url, {cache:'no-store',signal:AbortSignal.timeout(5000)});
        if (!response.ok || await (await response.blob()).text() !== await payload.text()) throw Error(tr('页面与所选目录不一致'));
      }
    } finally {
      try { await local.removeEntry(name); } catch (_) { /* Permission may have been revoked. */ }
    }
  }
  async function ensureProgramAvailable(root) {
    if (!root) return;
    try {
      const local = await root.getDirectoryHandle('local');
      if (await readJSON(local,'pending-program-update.json')) throw Error(tr('程序正在更新，请稍后重试。'));
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error;
    }
  }
  async function withOverviewWrite(root, update) {
    // Native builds and all browser tabs reserve a unique file before checking
    // for another writer. An interrupted tab's reservation expires.
    const local = await root.getDirectoryHandle('local', {create: true});
    if (await readJSON(local,'pending-project-trash.json')) throw Error(tr('项目回收或恢复尚未完成，请从项目菜单重试。'));
    if (await readJSON(local,'pending-program-update.json')) throw Error(tr('程序正在更新，暂缓写入网页。'));
    const writers = await local.getDirectoryHandle('html-writers', {create: true});
    const name = crypto.randomUUID().replaceAll('-', '') + '.lock';
    const deadline = Date.now() + 35000;
    while (Date.now() < deadline) {
      const reservedAt = Date.now();
      await writers.getFileHandle(name, {create: true});
      try {
        let occupied = false;
        for await (const entry of writers.values()) {
          if (entry.name === name || entry.kind !== 'file' || !entry.name.endsWith('.lock')) continue;
          try {
            if (Date.now() - (await entry.getFile()).lastModified < 30000) { occupied = true; break; }
          } catch (error) { if (error.name !== 'NotFoundError') throw error; }
        }
        if (!occupied) {
          // A long installation can outlive a writer reservation.
          await ensureProgramAvailable(root);
          try {
            await local.getFileHandle('pending-project-location.json');
            throw Error(tr('上次定位尚未完成，请右键项目标签重新定位。'));
          } catch (error) { if (error.name !== 'NotFoundError') throw error; }
          return await update(reservedAt);
        }
      } finally {
        try { await writers.removeEntry(name); } catch (_) { /* The reservation expires if access was revoked. */ }
      }
      await new Promise(resolve => setTimeout(resolve, 30 + Math.random() * 70));
    }
    throw new Error(tr`${tr.brand()}网页正在更新`);
  }
  async function htmlEdits(directory, owners) {
    let edits;
    try { edits = await directory.getDirectoryHandle('node-edits'); }
    catch (error) { if (error.name === 'NotFoundError') return []; throw error; }
    const names = [];
    for await (const file of edits.values()) {
      if (file.kind === 'file' && file.name.endsWith('.json') && owners.has(file.name.slice(0, -5))) names.push(file.name);
    }
    const records = [];
    for (const name of names.sort()) {
      let text;
      try { text = await readText(edits, name); }
      catch (error) { if (error.name === 'NotFoundError') continue; throw error; }
      if (!text) continue;
      const record = JSON.parse(text);
      if (!globalThis.ResearchNodeEditor.valid(record, name) || owners.get(record.node_id) !== record.project_id) {
        throw new Error(tr('无法读取节点编辑记录 ') + name);
      }
      const {schema_version, kind, node_id, project_id, revision, updated_at, changes, base} = record;
      const keys = Object.keys(changes);
      if (keys.length) {
        const baseFields = [...new Set([...keys, 'title', 'intro'])].sort();
        records.push({schema_version, kind, node_id, project_id, revision, updated_at, changes,
          base: Object.fromEntries(baseFields.map(key => [key, base[key]]))});
      }
    }
    return records;
  }
  async function htmlRecords(directory, folder, accept, validate) {
    let records;
    try { records = await directory.getDirectoryHandle(folder); }
    catch (error) { if (error.name === 'NotFoundError') return []; throw error; }
    const names = [];
    for await (const item of records.values()) if (item.kind === 'file' && item.name.endsWith('.json')) names.push(item.name);
    const result = [];
    for (const name of names.sort()) {
      const row = await readJSON(records, name);
      if (!row || !accept(row)) continue;
      if (!validate(row, name)) throw new Error(tr('无法读取显示记录 ') + folder + '/' + name);
      result.push(row);
    }
    return result;
  }
  async function readProjectUpdates(directory, project) {
    try { return await readJSON(await directory.getDirectoryHandle('project-updates'), project + '.json'); }
    catch (error) { if (error.name === 'NotFoundError') return null; throw error; }
  }
  const retiredError = () => Error(tr('分支已永久删除，无法再写入相关节点。请刷新网页。'));
  // Re-read under the write lock. An editor in another tab can outlive a cleanup.
  async function retiredNodes(directory, project) {
    let row;
    try { row = await readJSON(await directory.getDirectoryHandle('trash'), project + '.json'); }
    catch (error) { if (error.name !== 'NotFoundError') throw error; }
    if (!row) return new Set();
    if (!ResearchNodeTrash.valid(row, project + '.json')) throw Error(tr('回收站记录无效'));
    return ResearchNodeTrash.retired([row]);
  }
  async function checkLiveNodes(directory, project, ids) {
    if (!project || !ids.length) return;
    const retired = await retiredNodes(directory,project);
    if (ids.some(id => retired.has(id))) throw retiredError();
  }
  // History can be saved separately after an edit. Do not append an old tab's
  // pending events or reintroduce a deleted node in a changed layout.
  async function checkWorkspaceChanges(directory, previous, next) {
    const old = new Map((previous?.history || []).map(row=>[row.id,row]));
    const events = next.history.filter(row=>old.get(row.id)!==row && !same(old.get(row.id),row));
    const projects = new Set(events.map(row=>row.project).filter(Boolean));
    for (const key of ['layouts','reviews']) for (const [project,value] of Object.entries(next[key]))
      if (!same(previous?.[key]?.[project],value)) projects.add(project);
    for (const project of projects) {
      const ids = await retiredNodes(directory,project);
      if (!ids.size) continue;
      if (events.some(row=>ResearchNodeTrash.touches(row,ids))) throw retiredError();
      const layout = next.layouts[project], copy = structuredClone(layout);
      ResearchNodeTrash.pruneLayout(copy,ids);
      if (!same(copy,layout)) throw retiredError();
      const review = next.reviews[project];
      if ([review?.nodes,review?.pending,review?.legacy_record?.nodes].some(list=>list?.some?.(n=>ids.has(n.id ?? n.node_id))))
        throw retiredError();
    }
  }
  const historySummaries = ledger => ledger.history.map(({patch, submission_sha256, ...event}) => event);
  async function syncOverviewHTML(root, directory) {
    return withOverviewWrite(root, async reservedAt => {
      if (await readJSON(directory, 'pending-branch-transfer.json')) throw Error(tr('请重新连接目录以完成跨项目移动。'));
      return writeOverview(root,directory,reservedAt);
    });
  }
  async function writeOverview(root,directory,reservedAt) {
      const {handle, html} = await retryFileRead(async () => {
        const handle = await root.getFileHandle(overviewFilename);
        return {handle, html: await (await handle.getFile()).text()};
      });
      const slot = html.match(embeddedEditsSlot);
      const workspaceSlot = html.match(embeddedWorkspaceSlot);
      const published = html.match(publishedSlot);
      if (!slot || !published) throw new Error(tr('当前 HTML 缺少节点编辑区'));
      const data = JSON.parse(published[1]);
      const projects = new Set(data.projects.map(project => project.root_id));
      const belongs = row => projects.has(row.project_id);
      const trash = await htmlRecords(directory, 'trash', belongs, ResearchNodeTrash.valid);
      const retired = ResearchNodeTrash.retired(trash);
      const embedded = JSON.parse(workspaceSlot?.[2] || '{}');
      if ([...ResearchNodeTrash.retired((embedded.trash || []).filter(belongs))].some(id => !retired.has(id))) throw retiredError();
      if (Object.hasOwn(data,'base_layouts')) {
        const updated = [], layouts = {}, members = {}, materials = [];
        const existing = new Map(data.sources.map(s => [s.id,s]));
        for (const project of data.projects) {
          const {dir,log} = await AtlasVersions.directories(root,project.root_id);
          const {base,head} = await AtlasVersions.recover(dir,log);
          updated.push(...base.nodes);
          members[project.root_id] = base.nodes.map(n=>n.id);
          project.base_revision = head.revision;
          project.base_snapshot_path = 'data/bases/' + project.root_id + '/' + AtlasVersions.filename(head.revision);
          project.overview_path = (project.overview_path || '').replace(/[^/]+$/, AtlasVersions.filename(head.revision));
          Object.assign(project, AtlasVersions.currentLocation(data,base.project_overrides));
          if (base.reviewed_inputs) project.reviewed_inputs = base.reviewed_inputs;
          if (base.review_epochs) project.review_epochs = base.review_epochs;
          if (base.review_order) project.review_order = base.review_order;
          if (base.initial_reviewed) project.initial_reviewed = base.initial_reviewed;
          const catalog=await readJSON(dir,'catalog.json');
          const sources=new Map(catalog.sources.map(s=>[s.id,existing.get(s.id) ?? AtlasVersions.currentLocation(data,s)]));
          for (const [id,saved] of Object.entries(base.source_overrides || {})) {
            const source = AtlasVersions.currentLocation(data,saved);
            const original = source && !existing.has(id) && (existing.get(source.tracking_id) ||
              data.sources.find(s=>s.tracking_id===id || (s.path===source.path && s.title===source.title)));
            const previous=existing.get(id) || (original && {...original,id,tracking_id:source.tracking_id});
            // A native rebuild can refresh the file hash and excerpt after adoption.
            const derived=new Set(['href','exists','sha256','excerpt','total_lines','excerpt_start','excerpt_end','excerpt_truncated','excerpt_needs_review']);
            const matches=source && previous && [...new Set([...Object.keys(previous),...Object.keys(source)])]
              .every(key=>derived.has(key) || (previous.tracking_href && ['tracking_href','path'].includes(key)) ||
                same(previous[key],source[key]));
            sources.set(id,matches ? previous : source);
          }
          materials.push(...[...sources.values()].filter(Boolean));
          const ledger = await readProjectUpdates(directory, project.root_id);
          if (ledger) {
            project.research_changes = ledger.changes;
            if (ledger.history) project.research_history = historySummaries(ledger);
            if (ledger.publication_order) project.publication_order = ledger.publication_order;
          }
          // base_store.collect emits review metadata before the submission
          // ledger. A first confirmation may introduce these keys after the
          // ledger already exists in the page, which otherwise fails --check.
          for (const key of ['reviewed_inputs','review_epochs','review_order','initial_reviewed',
                             'research_changes','publication_order','previous_directories','research_history']) {
            if (!Object.hasOwn(project,key)) continue;
            const value=project[key];
            delete project[key];
            project[key]=value;
          }
          if (base.layout) layouts[project.root_id] = base.layout;
        }
        data.nodes = updated; data.base_layouts = layouts; data.base_members = members; data.build.node_count = updated.length;
        data.sources = materials; data.build.source_count = materials.length;
        data.snapshot_date = data.projects.map(p=>p.snapshot_date).sort()[0] ?? null;
      }
      ResearchNodeTrash.prunePublication(data,trash);
      const byId = new Map(data.nodes.map(node => [node.id, node])), owners = new Map();
      for (const [project,ids] of Object.entries(data.base_members || {})) for (const id of ids) owners.set(id,project);
      if (!data.base_members) for (const node of data.nodes) {
        let root = node;
        while (root.parent != null) root = byId.get(root.parent);
        owners.set(node.id, root.id);
      }
      for (const p of data.projects) for (const r of p.research_changes || []) {
        if (r.field === '@exists' && (p.reviewed_inputs?.[r.key] ?? r.initial) !== r.token) {
          if (r.present) owners.set(r.id,p.root_id); else owners.delete(r.id);
        }
      }
      const custom_nodes = await htmlRecords(directory, 'custom-nodes', row => belongs(row) && !owners.has(row.node_id) &&
        !retired.has(row.node_id), globalThis.ResearchCustomNodes.valid);
      for (const row of custom_nodes) owners.set(row.node_id, row.project_id);
      const work_status = await htmlRecords(directory, 'work-status', row => owners.get(row.node_id) === row.project_id, globalThis.ResearchWorkStatus.valid);
      const records = await htmlEdits(directory, owners);
      const json = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
      let next = html.replace(publishedSlot, () => '<script id="research-data" type="application/json">' + json(data) + '<\/script>').replace(embeddedEditsSlot, (_, open, __, close) => open + json(records) + close);
      if (workspaceSlot) {
        const state = workspaceState(await readJSON(directory, workspaceFile));
        const snapshot = state ? {layouts: state.layouts, reviews: state.reviews, project_order: state.project_order} : {};
        if (custom_nodes.length) snapshot.custom_nodes = custom_nodes;
        if (trash.length) snapshot.trash = trash;
        if (work_status.length) snapshot.work_status = work_status;
        next = next.replace(embeddedWorkspaceSlot, (_, open, __, close) => open + json(snapshot) + close);
      }
      if (next === html) return {previous:published[1],current:data};
      const stream = await handle.createWritable();
      try {
        await stream.write(next);
        if (Date.now() - reservedAt >= 29000) throw new Error(tr('等待写入超时'));
        await stream.close();
      } catch (error) {
        try { await stream.abort(); } catch (_) { /* The stream may already be closed. */ }
        throw error;
      }
      return {previous:published[1],current:data};
  }
  const overviewRootKey = 'base-overview:' + new URL('.', overviewPage).href;
  function rememberedHandle(value, key = 'directory') {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('research-atlas-interactions-v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('handles');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('handles', value === undefined ? 'readonly' : 'readwrite');
        const store = tx.objectStore('handles');
        const operation = value === undefined ? store.get(key) : store.put(value, key);
        tx.oncomplete = () => { db.close(); resolve(operation.result); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
  }
  class Store {
    constructor(onChange, notify, initialWorkspace) { this.onChange = onChange; this.notify = notify; this.initialWorkspace = initialWorkspace; this.workbench = null; this.workspaceWrites = 0; this.overviewRoot = null; this.directory = null; this.records = []; this.results = []; this.claims = []; this.nodeEdits = []; this.customNodes = []; this.nodeTrash = []; this.workStatuses = []; this.warnings = []; this.ready = false; this.loading = null; this.htmlSync = null; }
    queueHTMLSync(root = this.overviewRoot, directory = this.directory) {
      if (!root || overviewPage.protocol !== 'file:') return;
      const pending = (this.htmlSync || Promise.resolve()).then(() => syncOverviewHTML(root, directory))
        .catch(error => {
          const reason = error.name === 'RequestTooLargeError' ? error.message :
            tr`同步 HTML 失败，重新连接${tr.pageFolder()}可重试。` + error.message;
          this.notify(tr('节点记录已保留。') + reason, {error:true});
        })
        .finally(() => { if (this.htmlSync === pending) this.htmlSync = null; });
      this.htmlSync = pending;
    }
    get rememberedDirectory() { return this.overviewRoot || this.directory; }
    async syncPurgedBranches(root, directory, branches) {
      const verify = () => {
        if (!root || !this.ready || this.overviewRoot !== root || this.directory !== directory || this.transferring)
          throw Error(tr('目录连接已变化，请重新连接核对。'));
      };
      await this.loading;
      verify();
      const ids = new Set(branches.flatMap(row => row.branch.nodes.map(n => n.id)));
      const tasks = new Set(this.records.filter(r => r.kind === 'request' && ids.has(r.node_id)).map(r => r.id));
      await this.refresh();
      verify();
      for (const row of branches) {
        const record = this.nodeTrash.find(r => r.project_id === row.project);
        const retired = new Set(record?.purged_node_ids);
        if (!record || record.entries.some(e => 'branch:' + e.id === row.key) ||
            row.branch.nodes.some(n => !retired.has(n.id))) throw Error(tr('请核对回收站的最新记录。'));
      }
      if ([this.records,this.customNodes,this.nodeEdits,this.workStatuses].some(rows => rows.some(r => ids.has(r.node_id))) ||
          this.workbench?.history.some(r => ResearchNodeTrash.touches(r,ids)))
        throw Error(tr('请核对回收站的最新记录。'));
      // An incomplete claim or receipt may belong to a different branch. Only
      // trust a matching file identity and a surviving request outside this set.
      const uncertain = this.readIssues.some(({folder,file,request,revision}) => {
        if (!['claims','results'].includes(folder) || !validId(request) || !Number.isSafeInteger(revision) || revision < 1 ||
            file !== (folder==='claims' ? request+'.json' : request+'.r'+revision+'.json')) return true;
        return tasks.has(request) || !this.records.some(r=>r.kind==='request' && r.id===request &&
          !ids.has(r.node_id) && revision<=r.revision);
      }) || [this.results,this.claims].some(rows=>rows.some(r=>tasks.has(r.request_id)));
      await this.htmlSync;
      verify();
      // Normal background sync reports errors via a toast. A cleanup needs a checked outcome.
      await syncOverviewHTML(root,directory);
      verify();
      const raw = await (await (await root.getFileHandle(overviewFilename)).getFile()).text();
      const saved = JSON.parse(raw.match(embeddedWorkspaceSlot)?.[2] || '{}');
      const retained = ResearchNodeTrash.retired(saved.trash);
      if (uncertain || [...ids].some(id => !retained.has(id))) throw Error(tr('请核对回收站的最新记录。'));
    }
    static fileTemporarilyBusy(error) { return fileTemporarilyBusy(error); }
    static publicationSnapshot(text) {
      const data = JSON.parse(text);
      delete data.build.generated_at;
      return JSON.stringify(data);
    }
    async publishedContent(previous = null) {
      const root = this.overviewRoot;
      if (!this.ready || !root) return null;
      const local = await root.getDirectoryHandle('local', {create:true});
      if (await readJSON(local,'pending-program-update.json')) return null;
      const file = await (await root.getFileHandle(overviewFilename)).getFile();
      if (root !== this.overviewRoot || !this.ready) return null;
      const {lastModified, size} = file;
      if (previous?.root === root && previous.lastModified === lastModified && previous.size === size) return previous;
      const content = (await file.text()).match(publishedSlot)?.[1];
      return content && root === this.overviewRoot && this.ready
        ? {root, lastModified, size, snapshot: Store.publicationSnapshot(content)} : null;
    }
    async restore() {
      // A verified manual selection supersedes any startup reads still in flight.
      const bridge = globalThis.ResearchWorkspaceBridge;
      const attempt = this.pendingRestore = {applying: false, bridge};
      try {
        let root;
        if (bridge) {
          root = await bridge.open();
        } else {
          [root] = await Promise.all([rememberedHandle(undefined, overviewRootKey), rememberedHandle()]);
          if (this.pendingRestore !== attempt) return;
          // A remembered subfolder alone cannot grant access to the overview root.
          this.overviewRoot = root || null;
          if (await root?.queryPermission({mode:'readwrite'}) !== 'granted') {
            if (this.pendingRestore === attempt) this.onChange();
            return;
          }
        }
        if (this.pendingRestore !== attempt) return;
        const records = await this.recordsIn(root);
        await this.useDirectory(records, root, attempt);
      } catch (error) {
        if (this.pendingRestore !== attempt) return;
        this.ready = false;
        if (bridge) {
          // An interrupted post-verification read must not revoke the next
          // document's session. Reload still repeats all directory checks.
          if (attempt.newSession && !bridge.interrupted?.(error)) bridge.forget();
          this.bridgeLost = true;
          this.overviewRoot = this.directory = null;
          if (!this.bridgeRetries) this.notify(tr('本机目录连接失败。') + this.recoveryHint, {error:true});
        }
        this.onChange();
      } finally {
        if (this.pendingRestore === attempt) this.pendingRestore = null;
      }
    }
    async checkDirectoryAccess() {
      if (!this.ready) return false;
      const directory = this.directory;
      let accessible = false;
      try {
        if (await this.rememberedDirectory.queryPermission({mode:'readwrite'}) === 'granted') {
          await this.verifyDirectory(directory);
          accessible = true;
        }
      } catch (_) { /* A removed directory also needs to be connected again. */ }
      if (!accessible && this.directory === directory && this.ready) {
        this.ready = false;
        if (this.overviewRoot?.launcher) {
          this.bridgeLost = true;
          this.overviewRoot = this.directory = null;
        }
        this.onChange();
      }
      return this.ready;
    }
    async verifyDirectory(directory) {
      const marker = await readJSON(directory, MARKER);
      if (marker?.schema_version !== 1 || marker?.kind !== 'research-atlas-interactions') throw new Error(tr`找不到有效的记录目录。${tr.folderPrompt(this.ready)}`);
    }
    async recordsIn(root) {
      try {
        const dataDir = await root.getDirectoryHandle('data');
        const cfg = await readJSON(dataDir,'workspace.json');
        if (cfg?.workspace_id !== document.documentElement.dataset.workspaceId) throw Error(tr('目录身份不匹配'));
        const records = await root.getDirectoryHandle(RECORDS_DIRECTORY);
        await root.getFileHandle(overviewFilename);
        await verifyPageRoot(root);
        return records;
      } catch (_) { throw new Error(tr.folderPrompt(this.ready)); }
    }
    async selectDirectory() {
      if (!window.showDirectoryPicker) throw new Error(tr`当前浏览器不支持直接保存文件，请用桌面版 Chrome 或 Edge 打开${tr.brand()}。`);
      return window.showDirectoryPicker({id:'research-atlas-overview', mode:'readwrite'});
    }
    async connect(reselect = false) {
      const before = this.directory, writes = this.workspaceWrites;
      const upgrading = reselect && this.ready && !!before && !this.overviewRoot;
      const checkSwitch = () => {
        if (this.directory !== before || (reselect && !upgrading &&
            (writes !== this.workspaceWrites || this.canSwitchDirectory?.() === false)))
          throw Object.assign(new Error(tr('请先完成当前操作，再更换目录。')), {switchBlocked:true});
      };
      if (reselect) checkSwitch();
      if (!reselect && globalThis.ResearchWorkspaceBridge && this.restoring) {
        await this.restoring;
        if (this.ready) return;
      }
      let selected = !reselect && this.rememberedDirectory;
      if (selected) {
        if (await selected.requestPermission({mode:'readwrite'}) !== 'granted') throw Object.assign(Error(tr('未获得文件写入授权，内容尚未保存。')), {writeDenied:true});
      } else selected = await this.selectDirectory();
      if (await readJSON(selected, MARKER)) throw new Error(tr.folderPrompt(this.ready));
      const records = await this.recordsIn(selected);
      if (upgrading && !await records.isSameEntry(before)) throw new Error(tr('目录身份不匹配'));
      try { await this.useDirectory(records, selected, null, checkSwitch); }
      catch (error) {
        // Startup may have finished restoring the very same folder while this
        // first connection was being verified. Keep the existing handles.
        if (reselect || !error.switchBlocked || !this.ready) throw error;
        const current=this.directory, root=this.overviewRoot;
        if (!current || !root || !await records.isSameEntry?.(current) || !await selected.isSameEntry?.(root) ||
            !this.ready || current!==this.directory || root!==this.overviewRoot) throw error;
      }
    }
    async useDirectory(directory, overviewRoot = null, attempt = null, checkSwitch = null) {
      await this.verifyDirectory(directory);
      if (this.loading) await this.loading;
      if (attempt) {
        if (this.pendingRestore !== attempt) return;
        attempt.applying = true;
      } else {
        // Finish an already committed restore before replacing its active directory.
        if (this.pendingRestore?.applying) await this.restoring;
        checkSwitch?.();
        this.pendingRestore = null;
      }
      this.bridgeLost = false;
      this.bridgeRetries = 0;
      this.nextBridgeRetry = 0;
      this.overviewRoot = overviewRoot;
      // The page challenge, record marker and current attempt are verified.
      // A reload can happen as soon as ready is visible, before refresh finishes.
      if (attempt?.bridge && overviewRoot?.launcher) attempt.newSession = attempt.bridge.remember();
      this.directory = directory; this.nodeStyle = this.customNodeStyle = undefined; this.ready = true;
      if (await this.recoverTransfer()) return;
      try {
        if (!attempt && !overviewRoot?.launcher) {
          globalThis.ResearchWorkspaceBridge?.forget();
          await Promise.all([rememberedHandle(overviewRoot, overviewRootKey), rememberedHandle(overviewRoot ? null : directory)]);
        }
      } catch (_) { /* Disk still works; user reconnects next visit. */ }
      await this.refresh();
      if (this.initialWorkspace) await this.updateWorkspace(this.initialWorkspace);
      await this.flushEditHistory();
      this.onChange();
      this.queueHTMLSync();
      this.checkBasic();
    }
    async availableImageRoot() {
      try {
        if (this.overviewRoot && await this.checkDirectoryAccess()) return this.overviewRoot;
      } catch (_) { /* Reconnecting can restore access. */ }
      return null;
    }
    async pickImageRoot() {
      if (this.overviewRoot) {
        await this.connect();
        return this.overviewRoot;
      }
      const root = await this.selectDirectory();
      const records = await this.recordsIn(root);
      await this.verifyMatchingRecords(records);
      await this.useDirectory(records, root);
      return root;
    }
    async verifyMatchingRecords(records) {
      if (this.ready && !await records.isSameEntry(this.directory)) {
        throw new Error(tr`所选${tr.brand()}与当前连接不同。请在「连接状态」中切换到这份${tr.brand()}。`);
      }
    }
    async materialRequest(ref, url, register = false) {
      const local = await this.overviewRoot.getDirectoryHandle('local', {create:true});
      // Offline enrollments must be picked up even if the user never starts AI.
      const basic = this.basicOnline() || (register && !this.materialServiceOnline?.());
      const dir = await local.getDirectoryHandle(basic ? 'basic-material-requests' : 'material-requests', {create:true});
      const id = crypto.randomUUID();
      await writeJSON(dir, id + '.json', {ref, url, register});
      if (register) return;
      try {
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
          const result = await readJSON(dir, id + '.result.json');
          if (result) {
            if (!result.ok) throw new Error(tr.service(result.error) || tr('材料定位失败。'));
            const file = new URL(result.href);
            if (file.protocol !== 'file:' || file.host) throw new Error(tr('材料定位响应无效。'));
            return file;
          }
          await new Promise(resolve => setTimeout(resolve, 120));
        }
        throw new Error(tr('未收到材料定位响应。请重试。'));
      } finally {
        for (const suffix of ['.json', '.result.json']) {
          try { await dir.removeEntry(id + suffix); } catch (_) { /* May not exist. */ }
        }
      }
    }
    async materialAction(action, request={}) {
      const root=await globalThis.ResearchMaterialConnect(this,true)
        .catch(code=>{throw Error(ResearchMaterialReader.message(code));});
      const result=await root.material(action,{...request,en:document.documentElement.lang==='en'});
      if (result?.error) throw Error(ResearchMaterialReader.message(result.error));
      return {root,result};
    }
    async pickMaterialFiles(folder = false, fileId = '') {
      const label = folder ? tr('选择文件夹') : tr('选择文件');
      if (!folder && this.materialAction && globalThis.ResearchMaterialConnect) {
        const {result}=await this.materialAction('pick',{id:fileId});
        const paths=result.items.map(item=>item.path);
        paths.tickets=result.items.map(item=>item.ticket);
        paths.replaceFirst=result.items[0]?.replace;
        return paths;
      }
      if (!this.ready || !this.overviewRoot) throw new Error(tr`请先连接当前舰桥目录，再点「${label}」。`);
      if (location.protocol !== 'file:' || !/^win/i.test(navigator.userAgentData?.platform || navigator.platform)) {
        throw new Error(tr`请在 Windows 上打开舰桥本地网页${label}，也可以直接粘贴路径。`);
      }
      const id = crypto.randomUUID();
      // Launch in a child frame so the editor's beforeunload guard only sees actual page exits.
      const launcher = document.createElement('iframe');
      launcher.hidden = true;
      launcher.src = document.documentElement.dataset.workspaceScheme + '://pick-files/' + id;
      document.body.append(launcher);
      try {
        return await this.fileLocationRequest(id, {schema_version:1, action:folder ? 'pick-folder' : 'pick-files'}, true);
      } finally {
        launcher.remove();
      }
    }
    async locateFile(id, href, ref = null, folder = false) {
      if (folder) return this.fileLocationRequest(id, {schema_version:1, action:'open-folder', file_url:href});
      return this.fileLocationRequest(id, ref ? {schema_version:2, file_url:href, ref} : {schema_version:1, file_url:href});
    }
    async fileLocationRequest(id, request, pick = false) {
      // Older pickers accept only the original two request fields.
      const language = pick && document.documentElement.lang === 'en' ? id + '.progress.json' : null;
      const local = await this.overviewRoot.getDirectoryHandle('local', {create:true});
      const queue = await local.getDirectoryHandle('file-locations', {create:true});
      const name = id + '.json';
      const reply = id + '.result.json';
      try {
        if (language) {
          try { await writeJSON(queue, language, 'en'); }
          catch (_) { /* The language hint is optional on older installations. */ }
        }
        await writeJSON(queue, name, request);
        const deadline = Date.now() + (pick ? 300000 : 30000);
        while (Date.now() < deadline) {
          const result = await readJSON(queue, reply);
          if (result?.ok === true) {
            if (!pick) return;
            if (!Array.isArray(result.paths) || !result.paths.every(path => typeof path === 'string')) {
              throw new Error(tr('文件选择结果无效，请重试。'));
            }
            return result.paths;
          }
          if (result?.ok === false) throw new Error(tr.service(result.error, pick ? request.action : ''));
          await new Promise(resolve => setTimeout(resolve, 200));
        }
        throw new Error(tr`未收到资源管理器响应。请确认已安装${tr.brand()}的本机启动入口，并允许浏览器打开它。`);
      } finally {
        for (const entry of language ? [name, reply, language] : [name, reply]) {
          try { await queue.removeEntry(entry); } catch (_) { /* The launcher may not have replied. */ }
        }
      }
    }
    async convertPdf(pdf, format, page, root) {
      const local = await root.getDirectoryHandle('local', {create:true});
      const queue = await local.getDirectoryHandle('pdf-conversion', {create:true});
      const name = crypto.randomUUID();
      const job = await queue.getDirectoryHandle(name, {create:true});
      let submitted = false, finished = false;
      try {
        const input = await job.getFileHandle('source.pdf', {create:true});
        const stream = await input.createWritable();
        try { await stream.write(pdf); await stream.close(); }
        catch (error) { try { await stream.abort(); } catch (_) {} throw error; }
        await writeJSON(job, 'request.json', {format, page});
        submitted = true;
        const deadline = Date.now() + 55000;
        while (Date.now() < deadline) {
          const result = await readJSON(job, 'result.json');
          if (result) {
            finished = true;
            if (!result.ok) throw new Error(tr.service(result.error, 'pdf-conversion'));
            if (result.format !== format) throw new Error(tr('转换结果格式不符，请重试。'));
            const image = await (await job.getFileHandle('converted.' + format)).getFile();
            const filename = pdf.name.slice(0, -4) + '-p' + page + '.' + format;
            return new File([await image.arrayBuffer()], filename, {type:globalThis.ResearchImages.mime(filename)});
          }
          await new Promise(resolve => setTimeout(resolve, 250));
        }
        throw new Error(tr('未收到本机转换结果。请确认浏览器已允许打开转换器，再重试。'));
      } finally {
        if (finished || !submitted) {
          for (const file of ['source.pdf', 'request.json', 'result.json', 'converted.svg', 'converted.png']) {
            try { await job.removeEntry(file); } catch (_) { /* A failed conversion may have no output. */ }
          }
          try { await queue.removeEntry(name); } catch (_) {}
        }
      }
    }
    async copyImage(file, projectId, filename, root, copies) {
      const images = globalThis.ResearchImages;
      if (!globalThis.ResearchNodeEditor.validNodeId(projectId) || !/^[a-f0-9-]{36}\.[a-z0-9]+$/i.test(filename) || !images.mime(filename)) {
        throw new Error(tr('无法确定图片保存位置。'));
      }
      const dataDir = await root.getDirectoryHandle('data');
        const cfg = await readJSON(dataDir,'workspace.json');
        if (cfg?.workspace_id !== document.documentElement.dataset.workspaceId) throw Error(tr('目录身份不匹配'));
        const records = await root.getDirectoryHandle(RECORDS_DIRECTORY);
      await this.verifyDirectory(records);
      await this.verifyMatchingRecords(records);
      let directory = root;
      for (const part of [...images.assetDirectory.split('/'), projectId]) directory = await directory.getDirectoryHandle(part, {create:true});
      try {
        await directory.getFileHandle(filename);
        throw new Error(tr('图片名称已被占用，请重新选择图片。'));
      } catch (error) { if (error.name !== 'NotFoundError') throw error; }
      const handle = await directory.getFileHandle(filename, {create:true});
      let stream;
      const path = [images.assetDirectory, projectId, filename].join('/');
      try {
        stream = await handle.createWritable();
        await stream.write(file);
        await stream.close();
        const check = new Image();
        check.src = images.source(path);
        try { await check.decode(); }
        catch (_) { throw new Error(tr`当前网页无法读取写入的图片，请重新选择${tr.pageFolder()}。`); }
      } catch (error) {
        try { await stream?.abort(); } catch (_) { /* The write may already have closed. */ }
        try {
          if (await handle.isSameEntry(await directory.getFileHandle(filename))) await directory.removeEntry(filename);
        } catch (_) { /* Permission loss can prevent cleanup of the attempted copy. */ }
        throw error;
      }
      // Only the writer of this new UUID can offer rollback. A replaced or
      // modified file must survive even if the subsequent record write fails.
      copies?.set(filename, handle);
      return async () => {
        const current = await directory.getFileHandle(filename);
        if (await matchesImageCopy(handle, current, file)) await directory.removeEntry(filename);
      };
    }
    // Some decoders recover partial pictures. The task runner requires a complete file.
    static completeTaskImage(name, bytes) {
      const png = ResearchImages.extension(name)==='png';
      const head = png ? [137,80,78,71,13,10,26,10] : [255,216,255];
      const tail = png ? [0,0,0,0,73,69,78,68,174,66,96,130] : [255,217];
      return head.every((b,i)=>bytes[i]===b) && tail.every((b,i)=>bytes[bytes.length-tail.length+i]===b);
    }
    async checkTaskImages(record) {
      const list = record.task_images;
      if (list === undefined) return [];
      if (!Array.isArray(list)) return [tr('任务附图记录无效。')];
      const paths = taskImagePaths(record.body), errors = [];
      const root = this.overviewRoot;
      let last = -1;
      for (const item of list) {
        const index = paths.indexOf(item?.path);
        const name = typeof item?.path==='string' && item.path.split('/').pop() || tr('任务附图记录无效。');
        if (!validImageEntry(item) || index <= last) { errors.push(name); continue; }
        last = index;
        try {
          const handle = await ResearchImages.imageHandle(root, item.path.split('/'));
          const file = await handle.getFile(), bytes = new Uint8Array(await file.arrayBuffer());
          if (root !== this.overviewRoot || !Store.completeTaskImage(name,bytes) || await sha256(bytes) !== item.sha256) {
            errors.push(name);
            continue;
          }
          const url = URL.createObjectURL(new Blob([bytes], {type:ResearchImages.mime(name)}));
          try {
            const img = new Image();
            img.src = url;
            await img.decode();
          } finally { URL.revokeObjectURL(url); }
        } catch (_) { errors.push(name); }
      }
      return errors;
    }
    async folder(kind, create = false) {
      if (!this.ready) throw new Error(tr`请先连接${tr.brand()}目录。`);
      if (kind === 'notes') {
        if (!this.overviewRoot) throw Error(tr`笔记需要连接${tr.brand()}根目录`);
        return (await this.overviewRoot.getDirectoryHandle('data')).getDirectoryHandle('notes', {create});
      }
      return this.directory.getDirectoryHandle(kind, {create});
    }
    async dialoguePins(workspace, change=null) {
      const directory=this.directory;
      if (!this.ready || !directory?.getDirectoryHandle) {
        if (change) throw Error('offline');
        return [];
      }
      const commit=async()=>{
        let folder;
        try { folder=await directory.getDirectoryHandle('personalization',{create:!!change}); }
        catch (e) { if (!change && e.name==='NotFoundError') return []; throw e; }
        const items=[];
        for await (const file of (folder.records?.() ?? folder.values())) {
          if (file.kind!=='file' || !/^dialogue-pin-[a-f0-9]{64}\.json$/.test(file.name)) continue;
          const pin=JSON.parse(await retryFileRead(async ()=>(await file.getFile()).text()));
          if (pin?.workspace_id===workspace && pin.schema_version===1 && typeof pin.id==='string' &&
              Number.isSafeInteger(pin.order) && pin.order>0) items.push(pin);
        }
        if (!this.ready || directory!==this.directory) throw Error('stale');
        items.sort((a,b)=>a.order-b.order || a.id.localeCompare(b.id));
        if (!change) return items.map(item=>item.id);
        // One file per stable key. Writes to unrelated pins never replace each other.
        const id=change.id, bytes=new TextEncoder().encode(JSON.stringify([workspace,id]));
        const filename='dialogue-pin-'+await sha256(bytes)+'.json';
        if (items.some(item=>item.id===id)===change.enabled) return;
        const order=change.enabled ? Math.max(Date.now(),(items.at(-1)?.order || 0)+1) : 0;
        const value={schema_version:1,workspace_id:workspace,id,order};
        if (!this.ready || directory!==this.directory) throw Error('stale');
        await writeJSON(folder,filename,value);
        if (!same(await readJSON(folder,filename),value)) throw Error('stale');
      };
      if (change && navigator.locks) return navigator.locks.request('helm.pins:'+workspace,commit);
      return commit();
    }
    async syncLanguage() {
      const directory = this.directory;
      const commit = async () => {
        let folder;
        try { folder = await directory.getDirectoryHandle('personalization'); }
        catch (error) { if (error.name !== 'NotFoundError') throw error; }
        const file = 'language.json';
        const saved = folder && await readJSON(folder, file);
        if (saved != null && !tr.validChoice(saved)) throw Error(tr('读取语言偏好失败，原文件已保留。'));
        if (directory !== this.directory) return;
        tr.restore(saved);
        const choice = tr.preference();
        if (choice && (!saved || choice.updated_at > saved.updated_at)) {
          folder ??= await directory.getDirectoryHandle('personalization', {create:true});
          await writeJSON(folder, file, {...saved, ...choice});
        }
      };
      return navigator.locks ? navigator.locks.request('atlas-language', commit) : commit();
    }
    async syncNodeStyle(requested, custom) {
      const directory = this.directory;
      const commit = async () => {
        let folder;
        try { folder = await directory.getDirectoryHandle('personalization'); }
        catch (error) { if (error.name !== 'NotFoundError') throw error; }
        const file = 'node-style.json';
        const record = folder && await readJSON(folder, file);
        const validStyle = v => Store.nodeSize(v) && typeof v.showDescription==='boolean' &&
          (v.titleOnly===undefined || typeof v.titleOnly==='boolean');
        if ((record!=null && (record.schema_version!==1 || !Object.hasOwn(record,'node_style'))) ||
            (record?.node_style!=null && !validStyle(record.node_style)) ||
            (record?.custom_node_style!=null && !validStyle(record.custom_node_style))) {
          throw new Error(tr('节点样式文件格式无效，原文件已保留。'));
        }
        if ((requested!==undefined && !validStyle(requested)) || (custom!==undefined && !validStyle(custom))) {
          throw new Error(tr('节点样式参数无效。'));
        }
        const preset = custom===undefined ? record?.custom_node_style : Store.nodeSize(custom);
        let size = requested===undefined ? record?.node_style : Store.nodeSize(requested);
        if (!size) {
          try { size = Store.nodeSize(JSON.parse(localStorage.getItem('research-atlas-node-size-v1'))); }
          catch (_) { /* No usable legacy preference. */ }
        }
        if ((size && !same(size, record?.node_style)) || !same(preset,record?.custom_node_style)) {
          folder ??= await directory.getDirectoryHandle('personalization', {create:true});
          const next = {...record, schema_version:1, node_style:size ?? null};
          if (custom!==undefined) next.custom_node_style=preset;
          await writeJSON(folder, file, next);
        }
        if (directory !== this.directory) throw new Error(tr`${tr.brand()}目录已切换，请重新操作。`);
        const changed = !same(this.nodeStyle, size ?? null) || !same(this.customNodeStyle,preset ?? null);
        this.nodeStyle = size ?? null;
        this.customNodeStyle = preset ?? null;
        return changed;
      };
      return navigator.locks ? navigator.locks.request('atlas-node-style', commit) : commit();
    }
    static nodeSize(size) {
      if (!size || !Number.isInteger(size.width) || size.width < 116 || size.width > 640 ||
          !Number.isInteger(size.height) || size.height < 40 || size.height > 480) return null;
      return {width:Math.max(120, size.width), height:size.height,
        showDescription:size.titleOnly!==true && size.showDescription!==false,
        ...(size.titleOnly===true ? {titleOnly:true} : {})};
    }
    async readFolder(name, validate, issues) {
      let directory;
      try { directory = await this.folder(name); }
      catch (error) { if (error.name === 'NotFoundError') return []; throw error; }
      const result = [];
      for await (const entry of (directory.records?.() ?? directory.values())) {
        if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue;
        let value;
        try {
          value = JSON.parse(await retryFileRead(async () => (await entry.getFile()).text()));
          if (this.archivedProjects?.has(value?.project_id)) continue;
          if (!validate(value, entry.name)) throw new Error(tr('字段或文件名不匹配'));
          result.push(value);
        } catch (error) {
          // A temporarily unreadable file is not a deleted record. Keep the last good refresh intact.
          if (fileTemporarilyBusy(error)) throw error;
          issues?.push({folder:name, file:entry.name, request:value?.request_id, revision:value?.request_revision});
          this.warnings.push(tr`${name}/${entry.name} 无法读取，原文件已保留`);
        }
      }
      return result;
    }
    async resultSignature() {
      let directory;
      try { directory = await this.folder('results'); }
      catch (error) { if (error.name === 'NotFoundError') return '[]'; throw error; }
      const entries = [];
      for await (const entry of directory.values()) {
        if (entry.kind === 'file' && entry.name.endsWith('.json')) entries.push(entry);
      }
      const metadata = await Promise.all(entries.map(async entry => {
        const file = await retryFileRead(() => entry.getFile());
        return [entry.name, file.lastModified, file.size];
      }));
      return JSON.stringify(metadata.sort((a, b) => a[0].localeCompare(b[0])));
    }
    recordWrite(name,commit) {
      if (!navigator.locks) return commit();
      return navigator.locks.request('atlas-branch-transfer',{mode:'shared'},() => navigator.locks.request(name,commit));
    }
    async recoverTransfer() {
      if (!this.overviewRoot) return false;
      const plan = await readJSON(this.directory,'pending-branch-transfer.json');
      if (!plan) return false;
      if (plan.kind==='node-paste') {
        await this.pasteNodes(null);
        return false;
      }
      await this.transferBranch(null);
      this.refreshPage(plan.destination);
      return true;
    }
    async verifyBatchPage(entry) {
      const file=await (await this.overviewRoot.getFileHandle(overviewFilename)).getFile();
      const html=await file.text();
      if (entry.data.batch_update) {
        const records=JSON.parse(html.match(embeddedEditsSlot)?.[2]||'null');
        return Array.isArray(records) && entry.data.pairs.every(({node,after})=>{
          const row=records.find(r=>r.node_id===node);
          return after && Object.keys(after.changes).length ?
            row?.revision===after.revision && row.project_id===entry.project && same(row.changes,after.changes) &&
            Object.keys(row.changes).every(k=>same(row.base[k],after.base[k])) : !row;
        });
      }
      const rows=JSON.parse(html.match(embeddedWorkspaceSlot)?.[2]||'{}').custom_nodes?.filter(r=>r.paste_id===entry.id)||[];
      rows.sort((a,b)=>a.paste_order-b.paste_order);
      return await AtlasVersions.digest(JSON.stringify(rows))===entry.data.digest;
    }
    async pasteNodes(context) {
      let batch=!!(context?.request?.batch || context?.entry?.data?.batch_signature);
      const root=this.overviewRoot, directory=this.directory;
      if (!this.ready || !root) throw Error(tr('请先连接当前舰桥根目录。'));
      const commit=async()=>{
        await this.loading;
        await this.htmlSync;
        if (context) await this.refresh();
        this.transferring=true;
        try {
          return await withOverviewWrite(root,async reservedAt=>{
            if (directory!==this.directory || root!==this.overviewRoot) throw Error(tr('连接目录已更换，请重新操作。'));
            const io={read:readJSON,write:(dir,name,value,expected)=>writeJSON(dir,name,value,reservedAt,expected,value?.kind==='node-edit'),
              publish:()=>writeOverview(root,directory,reservedAt)};
            if (context) {
              const entry=await ResearchNodePaste.run(this,context,io);
              if (context.request?.batch) {
                // A successful reply also certifies the offline snapshot, not just the journal commit.
                const saved=await readJSON(directory,workspaceFile);
                if (!saved?.history?.some(h=>h.id===entry.id && !h.undone && h.data?.digest===entry.data.digest) ||
                    !await this.verifyBatchPage(entry))
                  throw Error('Cannot verify the saved batch and offline page. Reconnect and check the same batch ID.');
              }
              return entry;
            }
            const pending=await readJSON(directory,'pending-branch-transfer.json');
            if (pending?.kind==='node-paste') {
              batch=pending.batch===true || this.workbench?.history?.some(row=>row.id===pending.id && row.data?.batch_signature);
              await ResearchNodePaste.recover(this,io,pending);
            }
          });
        } catch(error) {
          if (await readJSON(directory,'pending-branch-transfer.json').catch(()=>true)) {
            this.ready=false;
            throw Object.assign(Error(batch ? tr('操作中断，请重新连接目录核对这批节点，勿重复操作。') :
              tr('操作中断，请重新连接目录核对粘贴结果。')), {pasteUnknown:true});
          }
          if (batch && error.pasteConflict)
            throw Error(tr('这批节点已有后续修改、引用或任务活动。为保留这些记录，未执行此次操作。'));
          throw error;
        } finally {this.transferring=false;}
      };
      const entry=await (navigator.locks ? navigator.locks.request('atlas-task-submit',()=>
        navigator.locks.request('atlas-branch-transfer',()=>navigator.locks.request('atlas-workbench-state',commit))) : commit());
      if (context) {
        this.workspaceWrites++;
        try {await this.refresh();}
        catch (_) {
          this.ready=false;
          throw Object.assign(Error(batch ? tr('操作已保存，但刷新失败。请重新连接目录查看这批节点，勿重复操作。') :
            tr('操作已保存，但刷新失败。请重新连接目录后查看，勿重复粘贴。')), {pasteCommitted:true});
        }
      }
      return entry;
    }
    async transferBranch(context) {
      const root = this.overviewRoot, directory = this.directory;
      if (!this.ready || !root) throw Error(tr('请连接舰桥根目录后再移动节点。'));
      await this.loading;
      await this.htmlSync;
      const commit = () => withOverviewWrite(root,async reservedAt => {
        if (directory !== this.directory) throw Error(tr('连接目录已更换，请重新操作。'));
        const io = {read:readJSON,write:(dir,name,value)=>writeJSON(dir,name,value,reservedAt),
          publish:()=>writeOverview(root,directory,reservedAt)};
        if (!context) return ResearchBranchTransfer.recover(this,io);
        if (await readJSON(directory,'pending-branch-transfer.json')) throw Error(tr('请重新连接目录以完成上次移动。'));
        await ResearchBranchTransfer.transfer(this,context,io);
      });
      this.transferring = true;
      try {
        await (navigator.locks ? navigator.locks.request('atlas-branch-transfer',
          () => navigator.locks.request('atlas-workbench-state',commit)) : commit());
      } catch (error) {
        if (await readJSON(directory,'pending-branch-transfer.json')) {
          this.ready = false;
          throw Error(tr('移动尚未完成，请重新连接目录以恢复。') + error.message);
        }
        throw error;
      } finally { this.transferring = false; }
    }
    async refresh() {
      if (!this.ready || this.transferring) return;
      if (this.loading) return this.loading;
      this.loading = (async () => {
        this.warnings = [];
        const workspaceWrites = this.workspaceWrites;
        if (await readJSON(this.directory,'pending-branch-transfer.json')) return;
        let workbench = workspaceState(await readJSON(this.directory, workspaceFile));
        const records = [];
        const confirmationHistory = [];
        if (this.overviewRoot) {
          let journal;
          try { journal = await this.directory.getDirectoryHandle('confirmations'); }
          catch (e) { if (e.name !== 'NotFoundError') throw e; }
          if (journal) for await (const group of journal.values()) {
            if (group.kind !== 'directory') continue;
            const rows = [];
            for await (const file of group.values()) {
              if (!/^v[0-9]{8}\.json$/.test(file.name)) continue;
              const tx = await readJSON(group,file.name);
              if (tx) rows.push(tx);
            }
            const events = new Map();
            for (const tx of rows.sort((a,b)=>a.revision-b.revision)) {
              if (tx.transfer) continue;
              if (tx.target) {
                const item = events.get(tx.target);
                if (item) item.undone = tx.undo ? tx.date : undefined;
              } else {
                events.set(tx.revision,{id:'base-'+group.name+'-'+tx.revision,kind:'base-confirm',project:group.name,
                  nodeId:tx.review_all ? null : tx.review_node ?? tx.changes[0].id,title:tx.review_title ?? ('基础正文 v'+tx.revision),date:tx.date,
                  description:tx.review_node || tx.review_all ? undefined : '采纳 '+tx.changes.length+' 项修改',data:tx});
              }
            }
            confirmationHistory.push(...events.values());
          }
        }
        const issues = [];
        const readRecords = (folder, validate) => this.readFolder(folder, validate, issues);
        for (const [folder, kind] of [['notes', 'note'], ['requests', 'request']]) {
          records.push(...await readRecords(folder, (r, name) => r.schema_version === 1 && validId(r.id) && name === `${r.id}.json` && r.kind === kind && Number.isInteger(r.revision) && r.revision >= 1 && typeof r.body === 'string' && typeof r.project_id === 'string' && typeof r.node_id === 'string' && typeof r.updated_at === 'string'));
        }
        const results = await readRecords('results', (r, name) => r.schema_version === 1 && validId(r.request_id) && Number.isInteger(r.request_revision) && r.request_revision >= 1 && name === `${r.request_id}.r${r.request_revision}.json` && ['working', 'done', 'blocked'].includes(r.status) && typeof r.response === 'string');
        const claims = await readRecords('claims', (r, name) => r.schema_version === 1 && validId(r.request_id) && name === `${r.request_id}.json` && Number.isInteger(r.request_revision) && r.request_revision >= 1 && ['active', 'released', 'done'].includes(r.status) && typeof r.owner === 'string' && typeof r.execution_project === 'string' && typeof r.scope === 'string');
        const nodeEdits = await readRecords('node-edits', globalThis.ResearchNodeEditor.valid);
        const ledgers = await this.readFolder('project-updates', (r, name) =>
          r.schema_version === 1 && name === r.project_id + '.json' && Array.isArray(r.changes) &&
          (r.history === undefined || Array.isArray(r.history)));
        const researchHistory = Object.fromEntries(ledgers.filter(r => r.history)
          .map(r => [r.project_id, historySummaries(r)]));
        const customNodes = await readRecords('custom-nodes', globalThis.ResearchCustomNodes.valid);
        const nodeTrash = await readRecords('trash', globalThis.ResearchNodeTrash.valid);
        const workStatuses = await readRecords('work-status', globalThis.ResearchWorkStatus.valid);
        if (await readJSON(this.directory,'pending-branch-transfer.json')) return;
        if (workspaceWrites !== this.workspaceWrites) workbench = this.workbench;
        this.readIssues = issues;
        this.pasteReadIssue = issues.length > 0;
        const changed = !same(confirmationHistory, this.confirmationHistory) || !same(researchHistory, this.researchHistory) || !same(workbench, this.workbench) || !same(records, this.records) || !same(results, this.results) || !same(claims, this.claims) || !same(nodeEdits, this.nodeEdits) || !same(customNodes, this.customNodes) || !same(nodeTrash, this.nodeTrash) || !same(workStatuses, this.workStatuses);
        this.confirmationHistory = confirmationHistory;
        this.researchHistory = researchHistory;
        this.workbench = workbench;
        this.records = records; this.results = results; this.claims = claims;
        this.resultsByVersion = null;
        this.nodeEdits = nodeEdits;
        this.loadedDirectory = this.directory;
        this.customNodes = customNodes;
        this.nodeTrash = nodeTrash;
        this.workStatuses = workStatuses;
        let styleChanged = false;
        try { await this.syncLanguage(); }
        catch (_) { this.warnings.push(tr('读取语言偏好失败，原文件已保留。')); }
        try { styleChanged = await this.syncNodeStyle(); }
        catch (error) { this.warnings.push(tr('读取节点样式失败：') + error.message); }
        if (changed) this.onStorageChange?.();
        if (changed || styleChanged || this.warnings.length) this.onChange();
      })();
      try { await this.loading; } finally { this.loading = null; }
    }
    async updateWorkspace(change) {
      if (!this.ready) await this.connect();
      await this.loading;
      const directory = this.directory, root = this.overviewRoot;
      const commit = async () => {
        const previous = workspaceState(await readJSON(directory, workspaceFile));
        const next = change(previous || this.initialWorkspace());
        if (directory !== this.directory) throw new Error(tr`${tr.brand()}目录已变化，请重新操作。`);
        if (same(previous, next)) return;
        const saved = workspaceState({...next, schema_version: 1, revision: (previous?.revision || 0) + 1});
        await checkWorkspaceChanges(directory,previous,saved);
        await writeJSON(directory, workspaceFile, saved, null, previous);
        this.workspaceWrites++;
        this.workbench = saved;
        this.onStorageChange?.();
        this.queueHTMLSync(root, directory);
        this.onChange();
      };
      return navigator.locks ? navigator.locks.request('atlas-workbench-state', commit) : commit();
    }
    resultFor(record) {
      // refresh() replaces the whole array. Keep old revisions distinct so a
      // completed reply cannot mark a newly edited request as complete.
      if (!this.resultsByVersion) {
        this.resultsByVersion = new Map();
        for (const result of this.results) {
          this.resultsByVersion.set(`${result.request_id}.r${result.request_revision}`, result);
        }
      }
      return this.resultsByVersion.get(`${record.id}.r${record.revision}`);
    }
    claimFor(record) { return this.claims.find(claim => claim.request_id === record.id); }
    requestFolder(request) {
      const prefix = request.service_instance?.startsWith('basic-') ? 'local-' : '';
      return prefix + (request.kind === 'project-create' ? 'project-requests' : 'review-requests');
    }
    basicOnline() {
      const row = this.basicStatus;
      const age = Date.now()/1000 - row?.heartbeat;
      return this.ready && this.basicRoot === this.overviewRoot && row?.state === 'ready' &&
        row.kind === 'helm-basic' && /^basic-[0-9a-f-]{36}$/.test(row.instance_id) && age >= -1 && age < 12;
    }
    async checkBasic(interactive = false, onStart) {
      const root = this.overviewRoot;
      if (!root || !this.ready) return false;
      if (this.basicRoot !== root) {
        this.basicRoot = root;
        this.basicStatus = this.basicPending = null;
        this.bridgeStarts = this.nextBridgeStart = 0;
      }
      const current = () => root === this.overviewRoot && this.ready;
      // A gesture can join an ongoing start, but must never be swallowed by
      // the passive probe from directory restore, focus or the five-second timer.
      const previous = this.basicPending;
      if (previous) {
        if (!interactive || previous.interactive) {
          onStart?.();
          return previous.promise;
        }
        if (await previous.promise) return current() && this.basicOnline();
        if (!current()) return false;
        if (this.basicPending) return this.checkBasic(true, onStart);
      }
      const read = async () => {
        const row = await this.agentRead(null, 'basic-service.json').catch(() => null);
        if (!current()) return false;
        this.basicStatus = row;
        if (!this.basicOnline()) return false;
        this.bridgeStarts = this.nextBridgeStart = 0;
        return true;
      };
      const check = async () => {
        if (await read()) return true;
        if (!current()) return false;
        // Only an authenticated directory bridge may recover in the background.
        // A picked/remembered handle can never launch a protocol without a gesture.
        if (!interactive && (!root.launcher || this.bridgeStarts >= 3 || Date.now() < this.nextBridgeStart))
          return false;
        let ticket, launch, folder;
        try {
          if (root.launcher) {
            onStart?.();
            if (!interactive) {
              this.bridgeStarts++;
              this.nextBridgeStart = Date.now() + 4000;
            }
            if (!await root.ensureBasic()) return false;
          } else {
            if (location.protocol !== 'file:' || !navigator.userActivation?.isActive ||
                !await this.checkDirectoryAccess() || !current()) return false;
            const id = crypto.randomUUID();
            folder = await root.getDirectoryHandle('local', {create:true});
            ticket = 'basic-' + id + '.json';
            await writeJSON(folder, ticket, {id, kind:'basic-start'});
            if (!current() || !navigator.userActivation.isActive) return false;
            launch = document.createElement('iframe');
            launch.hidden = true;
            launch.src = document.documentElement.dataset.workspaceScheme + '://basic/' + id;
            document.body.append(launch);
            onStart?.();
          }
          const end = Date.now() + 10000;
          while (current() && Date.now() < end) {
            if (await read()) return true;
            await new Promise(resolve => setTimeout(resolve, 250));
          }
        } catch (_) { /* Recheck the directory separately from worker availability. */ }
        finally {
          launch?.remove();
          if (ticket) await folder.removeEntry(ticket).catch(()=>{});
        }
        return false;
      };
      const pending = this.basicPending = {interactive, promise:check()};
      try { return await pending.promise; }
      finally {
        if (this.basicPending === pending) {
          this.basicPending = null;
          this.basicChanged?.();
        }
      }
    }
    get recoveryHint() {
      return tr('请保留草稿，在「连接状态」中重新连接当前网页所在目录。');
    }
    async requireBasic(root = this.overviewRoot, onStart) {
      if (root && root === this.overviewRoot && await this.checkBasic(true, onStart) &&
          root === this.overviewRoot && this.basicOnline()) return this.basicStatus;
      if (!root || root !== this.overviewRoot || !await this.checkDirectoryAccess() || root !== this.overviewRoot)
        throw Error(this.recoveryHint);
      throw Error(tr('未连接到基础服务。请重试，如有浏览器提示，请允许打开本机程序。'));
    }
    async operationService(capability) {
      const root = this.overviewRoot;
      if (root?.launcher) return this.requireBasic(root);
      if (await this.checkBasic() && this.basicOnline() && root === this.overviewRoot) return this.basicStatus;
      // A running compatible service may complete its own queue. Never start AI here.
      const service = await this.agentRead(null, 'agent-service.json').catch(()=>null);
      if (this.ready && root === this.overviewRoot && service?.state === 'ready' &&
          Date.now()/1000 - service.heartbeat <= 15 && service.capabilities?.[capability]) return service;
      return this.requireBasic(root);
    }
    async readOperation(folder, name) {
      // Lack of directory access is not evidence that a submitted request is absent.
      const directory = this.directory;
      if (!this.ready || !directory) throw Error(this.recoveryHint);
      const value = await this.agentRead(folder, name);
      if (!this.ready || directory !== this.directory ||
          (!value && (!await this.checkDirectoryAccess() || directory !== this.directory)))
        throw Error(this.recoveryHint);
      return value;
    }
    async agentRead(folder, name) {
      if (!this.ready) return null;
      try { return await readJSON(folder ? await this.folder(folder) : this.directory, name); }
      catch (error) { if (error.name === 'NotFoundError') return null; throw error; }
    }
    async agentWrite(folder, name, value) {
      if (!this.ready) throw new Error(tr`请先连接${tr.brand()}目录。`);
      if (!/^(agent-(requests|controls|replies|clients|settings)|assistant-(pages|responses))$/.test(folder) ||
          !/^[a-z0-9-]+\.json$/i.test(name)) throw new Error(tr('本机交互记录路径无效'));
      if (folder === 'agent-requests') await ensureProgramAvailable(this.overviewRoot);
      await writeJSON(await this.folder(folder, true), name, value);
    }
    list({nodeId, projectId, kind, archived = false} = {}) {
      const identity = this.nodeIdentity || (id => id);
      const records = this.records.filter(record => !record.deleted && (!nodeId || identity(record.node_id) === identity(nodeId)) && (!projectId || record.project_id === projectId) && (!kind || record.kind === kind) && (record.kind !== 'request' || (this.resultFor(record)?.status === 'done') === archived));
      const bySaved = (a, b) => b.updated_at.localeCompare(a.updated_at);
      if (!archived || kind !== 'request') return records.sort(bySaved);
      // Use only this revision's receipt. Keep the previous order for ties and undated history.
      const completed = new Map();
      for (const record of records) {
        const value = this.resultFor(record).updated_at;
        const stamp = typeof value === 'string' && /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/i.exec(value);
        const time = stamp ? Date.parse(value) : NaN;
        // Date.parse can normalize an impossible date such as February 30.
        completed.set(record, Number.isFinite(time) && new Date(stamp[1]).toISOString().startsWith(stamp[1]) ? time : -Infinity);
      }
      return records.sort((a, b) => completed.get(b) - completed.get(a) || bySaved(a, b));
    }
    async saveReviewRevert(request) {
      if (!this.ready || !validId(request.id) || request.kind !== 'review-revert') throw new Error(tr('撤销请求无效或目录未连接'));
      await ensureProgramAvailable(this.overviewRoot);
      const folder = await this.folder(this.requestFolder(request), true), name = `${request.id}.json`;
      const existing = await readJSON(folder, name);
      if (existing && !same(existing, request)) throw new Error(tr('撤销请求已变化，未覆盖'));
      if (!existing) await writeJSON(folder, name, request);
    }
    async saveWebAssistant(request,directory) {
      return this.saveSessionOperation(request,directory,'web-assistant');
    }
    async saveDialogue(request,directory) {
      return this.saveSessionOperation(request,directory,'dialogue');
    }
    async saveSessionOperation(request,directory,kind) {
      if (!this.ready || directory !== this.directory || !validId(request.id) || request.kind !== kind)
        throw new Error(tr('新对话请求无效或目录未连接'));
      await ensureProgramAvailable(this.overviewRoot);
      const name = request.id + '.json', folder = await this.folder('session-requests', true);
      if (await readJSON(folder, name) || await this.agentRead('session-results', name) ||
          !this.ready || directory !== this.directory) throw new Error(tr('新对话请求已变化，未覆盖'));
      await writeJSON(folder, name, request);
    }
    async saveSessionReset(request) {
      if (!this.ready || !validId(request.id) || request.kind !== 'session-reset' || request.agent_role !== 'project') throw new Error(tr('新对话请求无效或目录未连接'));
      await ensureProgramAvailable(this.overviewRoot);
      const folder = await this.folder('session-requests', true), name = `${request.id}.json`;
      const existing = await readJSON(folder, name);
      if (existing && !same(existing, request)) throw new Error(tr('新对话请求已变化，未覆盖'));
      if (!existing) await writeJSON(folder, name, request);
    }
    // Verify a committed record independently of the list refresh.
    async refreshSaved(record) {
      if (!this.ready) await this.connect();
      const directory = this.directory;
      await this.loading;
      const before = this.records;
      await this.refresh();
      if (!this.ready || directory !== this.directory || this.records === before ||
          !this.records.some(row => row.id === record.id && same(row, record)))
        throw Error(tr('无法核对已保存的版本，请重新读取记录。'));
    }
    async resolveEditorWrite({next}, expected) {
      if (!this.ready) await this.connect();
      if (!validId(next.id)) throw Error(tr('记录编号无效。'));
      return this.recordWrite('atlas-record-' + next.id, async () => {
        const folder = await this.folder(next.kind === 'note' ? 'notes' : 'requests');
        const observed = await readJSON(folder, next.id + '.json');
        if (same(observed, next)) return observed;
        if (!same(observed, expected)) throw Error(tr('这条记录已在其他窗口修改。草稿仍保留，请重新读取最新记录后再编辑。'));
        return null;
      });
    }
    async save(record, expected = null, {preserveRevision = false, rememberTarget = false, noteImages, editorSave = false} = {}) {
      if (!this.ready) await this.connect();
      if (!validId(record.id)) throw new Error(tr('记录编号无效。'));
      const noteVisibility = preserveRevision && record.kind === 'note';
      const taskVisibility = preserveRevision && record.kind === 'request';
      const sourceDirectory = this.directory;
      const commit = async () => {
        if ((noteVisibility || taskVisibility || editorSave) && (!this.ready || sourceDirectory !== this.directory))
          throw new Error(tr('连接目录已更换，请重新操作。'));
        await checkLiveNodes(this.directory,record.project_id,[record.node_id]);
        const folder = await this.folder(record.kind === 'note' ? 'notes' : 'requests', true);
        const previous = await readJSON(folder, `${record.id}.json`);
        if (!same(previous, expected)) throw new Error(noteVisibility ?
          tr('笔记或修改记录已变化，请重新核对。') : tr('这条记录已在其他窗口修改。草稿仍保留，请重新读取最新记录后再编辑。'));
        // Visibility and its history share the same file. They must not move
        // the request to a new content revision or detach an existing receipt.
        const revision = preserveRevision && previous ? previous.revision : (previous?.revision || 0) + 1;
        const updatedAt = preserveRevision ? Math.max(Date.now(), (Date.parse(previous?.updated_at) || 0) + 1) : Date.now();
        const next = {...record, schema_version: 1, revision, updated_at: new Date(updatedAt).toISOString()};
        if (record.kind === 'note' && !preserveRevision) {
          const legacySource = record.source || previous?.source;
          next.author = record.author || previous?.author ||
            (legacySource && legacySource !== '用户' ? legacySource : 'Personal User');
          delete next.source;
        }
        const directory = this.directory;
        const remember = rememberTarget && !preserveRevision && record.kind === 'request' && next.routing;
        if (remember) ResearchDialogues.stamp(next);
        const name = record.id + '.json';
        // Only an immediate, confirmed failure may roll back this attempt's new files.
        const rollback = [], copies = new Map();
        let writing = false;
        try {
          if (noteImages) {
            const task = record.kind === 'request';
            const paths = task ? taskImagePaths(next.body) : ResearchReceiptMarkdown.noteImages(next.body).map(parts => parts.join('/'));
            const added = [], reused = [];
            for (const [filename, {file, project, priorCopy}] of noteImages) {
              if (!paths.some(path => path.endsWith('/' + filename))) continue;
              const path = [ResearchImages.assetDirectory, project, filename].join('/');
              if (!file || !paths.includes(path))
                throw Error(tr('草稿图片不可用，请删除该图片标记后重新插入。'));
              if (priorCopy) {
                // Another record may now share this image. Never delete or take ownership of it.
                const current = await ResearchImages.imageHandle(this.overviewRoot, path.split('/'));
                if (!await matchesImageCopy(priorCopy, current, file))
                  throw Error(tr('草稿图片不可用，请删除该图片标记后重新插入。'));
              }
              if (task) {
                const bytes = new Uint8Array(await file.arrayBuffer());
                if (!Store.completeTaskImage(filename,bytes))
                  throw Error(tr('草稿图片不可用，请删除该图片标记后重新插入。'));
                (priorCopy ? reused : added).push({path,sha256:await sha256(bytes)});
              }
              if (!priorCopy) rollback.push(await this.copyImage(file, project, filename, this.overviewRoot, copies));
            }
            if (task) {
              // A typed URL cannot grant ownership or turn an unrelated file into an attachment.
              const current = previous?.task_images ?? [], owned = previous?.owned_images ?? [];
              if (![current,owned].every(list=>Array.isArray(list) && list.every(validImageEntry)))
                throw Error(tr('任务附图记录无效。'));
              const known = new Map([...current,...reused,...added].map(entry=>[entry.path,entry]));
              const active = paths.map(path=>known.get(path)).filter(Boolean);
              if (active.length) next.task_images = active;
              else delete next.task_images;
              if (owned.length || added.length) next.owned_images = [...owned,...added];
              else delete next.owned_images;
            }
          }
          if ((editorSave || taskVisibility) && (!this.ready || sourceDirectory !== this.directory))
            throw Error(tr('连接目录已更换，请重新操作。'));
          writing = true;
          await writeJSON(folder, name, next, null, previous, editorSave || taskVisibility);
        } catch (error) {
          if (!writing) {
            await Promise.allSettled(rollback.map(remove => remove()));
            throw error;
          }
          if (!editorSave && !rollback.length && !noteVisibility && !taskVisibility) throw error;
          // A dropped acknowledgement does not imply that the record failed.
          let observed;
          try { observed = await readJSON(folder, name); }
          catch (readError) {
            if (taskVisibility) throw Object.assign(Error(tr('操作结果尚未确认。请先刷新记录，勿重复操作。')), {taskVisibilityUnknown:true});
            if (!editorSave) throw readError;
            throw Object.assign(Error(tr('尚无法确认保存结果。恢复连接后请重试，将先核对原记录。')),
              {pendingWrite:{next}, copies, cause:readError});
          }
          if (!same(observed, next)) {
            if (same(observed, previous)) await Promise.allSettled(rollback.map(remove => remove()));
            throw error;
          }
        }
        if (remember) await ResearchDialogues.remember(this,next,directory).catch(() => {});
        if (editorSave) return next;
        if (taskVisibility) {
          try {
            if (!this.ready || sourceDirectory !== this.directory) throw Error();
            await this.refreshSaved(next);
          } catch (_) {
            // Only replace the exact pre-write row, never a concurrent update.
            const index = this.records.findIndex(row => row.id === next.id && same(row, previous));
            if (this.ready && sourceDirectory === this.directory && index >= 0) {
              this.records = this.records.map((row, i) => i === index ? next : row);
              try { this.onChange(); } catch (_) { /* A later refresh can redraw the saved record. */ }
            }
            throw Object.assign(Error(tr('操作已保存，但列表刷新失败。请刷新记录核对。')), {taskVisibilitySaved:true});
          }
          return next;
        }
        // A refresh already in progress may still hold the pre-deletion note.
        if (noteVisibility) await this.loading;
        await this.refresh();
        return next;
      };
      return this.recordWrite(`atlas-record-${record.id}`,commit);
    }
    async saveNodeTrash(projectId, entries, expected) {
      if (!this.ready) await this.connect();
      if (!globalThis.ResearchNodeEditor.validNodeId(projectId)) throw new Error(tr('项目编号无效'));
      const commit = async () => {
        const folder = await this.folder('trash', true), previous = await readJSON(folder, `${projectId}.json`);
        if (!same(previous, expected)) throw new Error(tr('回收站已在其他窗口更新，请刷新后重新操作'));
        const next = {schema_version: 1, kind: 'node-trash', project_id: projectId, entries, revision: (previous?.revision || 0) + 1, updated_at: new Date().toISOString()};
        if (previous?.purged_node_ids) next.purged_node_ids = previous.purged_node_ids;
        if (!globalThis.ResearchNodeTrash.valid(next)) throw new Error(tr('回收站记录无效'));
        // Older directory bridges only support compare-write for edits, records and workspace state.
        await writeJSON(folder, `${projectId}.json`, next, null, folder.compareWrite ? undefined : previous, !folder.compareWrite);
        this.queueHTMLSync(); await this.refresh(); return next;
      };
      return this.recordWrite(`atlas-trash-${projectId}`,commit);
    }
    projectTrashRequest(options) { return this.launchRequest('project-trash', options); }
    async pendingProgramUpdate() {
      const root = this.overviewRoot;
      if (!this.ready || !root) return undefined;
      try {
        const local = await root.getDirectoryHandle('local');
        const cached = await readJSON(local,'program-download.json');
        if (cached?.schema_version !== 3 || 'language' in cached || typeof cached.private !== 'boolean' ||
            typeof cached.repository !== 'string' || !/^[0-9a-f]{64}$/.test(cached.digest) ||
            !/^\d{1,6}(\.\d{1,6}){1,2}$/.test(cached.version) || typeof cached.notes !== 'string') return null;
        const folder = await local.getDirectoryHandle('program-downloads');
        await folder.getFileHandle(cached.digest + '.zip');
        return root === this.overviewRoot ? cached : null;
      } catch (error) {
        if (error.name === 'NotFoundError') return null;
        throw error;
      }
    }
    async launchRequest(kind, options, onProgress) {
      const updating = kind === 'program-update';
      const installing = updating && options.action === 'install';
      // Update results can remain visible across language changes. Keep their source, not a reverse lookup.
      const failure = format => {
        const error = Error(format());
        if (updating) error.updateMessage = format;
        return error;
      };
      if (!updating && kind !== 'project-trash') throw Error(tr('未知本机操作。'));
      if (!this.ready || !this.overviewRoot || !this.workbench) throw failure(() => tr('请先连接当前舰桥根目录。'));
      await this.htmlSync;
      const root=this.overviewRoot;
      const id=crypto.randomUUID(), local=await root.getDirectoryHandle('local',{create:true});
      const queue=await local.getDirectoryHandle(updating ? 'program-actions' : 'project-actions',{create:true});
      const frame=document.createElement('iframe');
      frame.hidden=true;
      const send=async()=>{
        if(root!==this.overviewRoot) throw failure(() => tr('连接目录已变化，请重新操作。'));
        await writeJSON(queue,id+'.json',{...options,id,schema_version:1,workspace_revision:this.workbench.revision});
        try {
          frame.src=document.documentElement.dataset.workspaceScheme+'://'+kind+'/'+id;
          document.body.append(frame);
          const deadline=Date.now()+((updating && options.action!=='check') || options.action==='locate' ? 300000 : 65000);
          let progress = '';
          while(Date.now()<deadline) {
            const reply=await readJSON(queue,id+'.result.json');
            if(reply) {
              if(!reply.ok) throw Object.assign(failure(() => tr.service(reply.error, kind) || tr('本机操作失败。')),
                {redownload:reply.redownload, detail:reply.detail, recovery:reply.recovery, reload:reply.reload});
              return reply;
            }
            if (updating && onProgress) {
              const step=await readJSON(queue,id+'.progress.json');
              if (step?.message && step.message!==progress) onProgress(tr.service(progress=step.message));
            }
            await new Promise(resolve=>setTimeout(resolve,250));
          }
          throw failure(() => tr('未收到回执。请先核对操作结果，避免重复执行。'));
        } finally {
          frame.remove();
          for(const suffix of ['.json','.result.json','.progress.json']) await queue.removeEntry(id+suffix).catch(()=>{});
        }
      };
      if (updating && !installing) return send();
      return navigator.locks ? navigator.locks.request('atlas-branch-transfer',
        ()=>navigator.locks.request('atlas-workbench-state',send)) : send();
    }
    async saveProjectRequest(request) {
      if(!this.ready||!validId(request.id)||request.kind!=='project-create')throw new Error(tr('新建项目请求无效'));
      const commit=async()=>{
        await ensureProgramAvailable(this.overviewRoot);
        const folder=await this.folder(this.requestFolder(request),true),name=`${request.id}.json`,existing=await readJSON(folder,name);
        if(existing&&!same(existing,request))throw new Error(tr('创建请求已变化，未覆盖'));
        if(!existing)await writeJSON(folder,name,request);
      };
      return navigator.locks?navigator.locks.request(`atlas-project-create-${request.id}`,commit):commit();
    }
    async saveCustomNode(record, validateParent = () => {}) {
      if (!this.ready) await this.connect();
      const next = {...record, schema_version: 1, revision: 1, updated_at: new Date().toISOString()};
      if (!globalThis.ResearchCustomNodes.valid(next)) throw new Error(tr('新节点的标题或说明无效。'));
      await globalThis.ResearchImages.ensureNodeImages(this.overviewRoot, record.project_id, [record.title, record.intro]);
      const commit = async () => {
        if (record.parent_id) { await this.refresh(); validateParent(); }
        await checkLiveNodes(this.directory,record.project_id,[record.node_id,record.parent_id,record.reference_to]);
        const folder = await this.folder('custom-nodes', true);
        const previous = await readJSON(folder, `${record.node_id}.json`);
        if (previous) {
          // A successful file close followed by a failed refresh can be retried
          // with the same draft ID without making a second node.
          if (!globalThis.ResearchCustomNodes.valid(previous) || (previous.parent_id ?? null) !== (record.parent_id ?? null) || !['project_id', 'title', 'intro', 'created_at'].every(k => previous[k] === record[k])) throw new Error(tr('该节点已在其他窗口创建，未覆盖原文件。'));
        } else { await writeJSON(folder, `${record.node_id}.json`, next); this.queueHTMLSync(); }
        await this.refresh(); return previous || next;
      };
      return this.recordWrite(`atlas-custom-node-${record.node_id}`,commit);
    }
    // Called inside saveNodeEdit's overview write lock, after rechecking the
    // selection. A publication in another session must not be silently shadowed.
    async verifyTagSource(plan, project, checkLegacy) {
      const stale = () => ResearchWorkStatus.stale(true);
      if (checkLegacy) {
        let saved = null;
        try { saved = await readJSON(await this.directory.getDirectoryHandle('work-status'), plan.id + '.json'); }
        catch (error) { if (error.name !== 'NotFoundError') throw error; }
        if (!same(saved,plan.legacy)) throw stale();
      }
      if (!plan.baseRevision) return;
      if (!this.overviewRoot) throw stale();
      const data = await this.overviewRoot.getDirectoryHandle('data');
      const dir = await (await data.getDirectoryHandle('bases')).getDirectoryHandle(plan.project);
      const head = await readJSON(dir,'current.json');
      if (head?.revision !== plan.baseRevision) throw stale();
      const ledger = await readProjectUpdates(this.directory,plan.project);
      const relevant = rows => (rows || []).filter(row=>row.id===plan.id);
      if (!ResearchReview.equal(relevant(ledger?.changes),relevant(project.research_changes))) throw stale();
    }
    async flushEditHistory() {
      const pending = this.nodeEdits.flatMap(r => r.edit_history || []);
      if (!pending.length) return;
      await this.updateWorkspace(state => {
        const known = new Set(state.history.map(r => r.id));
        const cursor = {...state.edit_history_cursor};
        const fresh = pending.filter(row => row.data.revision > (cursor[row.nodeId] || 0));
        if (!fresh.length) return state;
        for (const row of fresh) cursor[row.nodeId] = Math.max(cursor[row.nodeId] || 0, row.data.revision);
        const missing = fresh.filter(row => !known.has(row.id));
        return {...state,edit_history_cursor:cursor,history:[...missing,...state.history].sort((a,b) => b.date.localeCompare(a.date))};
      });
    }
    async restoreResearch(entry, redo, project) {
      if (!this.ready || !this.overviewRoot) await this.connect();
      const root = this.overviewRoot, directory = this.directory, equal = ResearchReview.equal;
      const saved = await withOverviewWrite(root, async reservedAt => {
        const ledger = await readProjectUpdates(directory, entry.project);
        await checkLiveNodes(directory,entry.project,[entry.nodeId]);
        const index = ledger?.history?.findIndex(e => e.id === entry.id) ?? -1;
        const row = ledger?.history?.[index];
        if (!row?.reversible || !row.patch || Boolean(row.undone) !== redo) throw Error(tr('此条研究更新的状态已变化。'));
        const {dir,log} = await AtlasVersions.directories(root, entry.project);
        const {base} = await AtlasVersions.recover(dir,log);
        const node = base.nodes.find(n => n.id === row.nodeId), fields = new Set(row.fields);
        const relevant = r => r.id === row.nodeId && fields.has(r.field);
        const later = ledger.history.slice(index + 1).some(e => !e.undone && e.nodeId === row.nodeId &&
          e.fields.some(f => f === '@exists' || fields.has(f)));
        const patch = row.patch;
        if (later || !node || !equal(patch.base, Object.fromEntries(row.fields.map(f => [f, Object.hasOwn(node,f) ? [node[f]] : []]))) ||
            Object.entries(patch.reviewed).some(([k,v]) => (base.reviewed_inputs?.[k] ?? null) !== v) ||
            !equal(ledger.changes.filter(relevant), redo ? patch.before : patch.after)) {
          throw Error(tr('该栏目已有后续修改或确认，无法应用这条研究更新记录。'));
        }
        if (base.revision !== project.base_revision || !equal(ledger.changes, project.research_changes || []))
          throw Error(tr('页面的研究更新已过期，请刷新后重新核对。'));
        ledger.changes = [...ledger.changes.filter(r => !relevant(r)), ...(redo ? patch.after : patch.before)];
        if (redo) delete row.undone; else row.undone = new Date().toISOString();
        await writeJSON(await directory.getDirectoryHandle('project-updates'), entry.project + '.json', ledger, reservedAt);
        return {ledger, base};
      });
      // The ledger is durable even if another tab delays the HTML refresh.
      try { await syncOverviewHTML(root,directory); }
      catch (error) { this.notify(tr('研究更新记录已保存，HTML 同步失败：') + error.message, {error:true}); }
      return saved;
    }
    async confirmItems(project, expected, changes, validateSelection, operation) {
      if (!this.ready || !this.overviewRoot) await this.connect();
      const root = this.overviewRoot;
      let committed;
      await withOverviewWrite(root, async () => {
        await this.refresh();
        const ledger = await readProjectUpdates(this.directory,project);
        await checkLiveNodes(this.directory,project,changes.map(c => c.id));
        if (!operation?.target) {
          validateSelection(ledger?.changes || []);
          const tokens = new Map((ledger?.changes || []).map(r=>[r.key,r.token]));
          if (changes.some(c=>c.input_marks?.some(m=>!m.personal && tokens.get(m.key)!==m.value)))
            throw Error(tr('研究更新已变化，请刷新网页后再核对。'));
        } else validateSelection();
        committed = await AtlasVersions.commit(root,project,expected,changes,operation,ledger?.changes || []);
      });
      const publication = await syncOverviewHTML(root,this.directory);
      this.onSnapshotCommit?.(project,committed,publication);
      return committed;
    }
    async saveNodeEdit(record, expected = null, eventFor = null, picks = null, rebindOnly = false, checkLink = null, checkTags = null) {
      if (checkLink && !this.ready) throw Error('Reconnect the workspace before linking.');
      if (!this.ready) await this.connect();
      if (!globalThis.ResearchNodeEditor.validNodeId(record.node_id)) throw new Error(tr('节点编号无效。'));
      const root = this.overviewRoot, directory = this.directory;
      const commit = async () => {
        const folder = await directory.getDirectoryHandle('node-edits', {create: true});
        const next = rebindOnly ? expected : {...record, schema_version: record.schema_version || 1, revision: (expected?.revision || 0) + 1, updated_at: new Date().toISOString()};
        if (!globalThis.ResearchNodeEditor.valid(next)) throw new Error(tr('节点正文无效，或修改了正文之外的来源与状态'));
        await globalThis.ResearchImages.ensureNodeImages(root, record.project_id, next.changes);
        const changedFiles = (next.changes.related_files || []).filter(file=>file.kind!=='folder' && file.path &&
          (picks?.get(file.id)?.replace || !expected?.changes?.related_files?.some(old=>old.id===file.id && old.path===file.path && old.kind===file.kind)));
        if (checkLink && changedFiles.length) throw Error('Review material changes separately before linking.');
        const tracked=[], previews=[];
        if (root && overviewPage.protocol==='file:') {
          for (const file of changedFiles) {
            const href=ResearchNodeEditor.relatedFileHref(file.path);
            if (!href?.startsWith('file:///')) continue;
            if (!ResearchMaterialReader.localURL({href})) { tracked.push({id:file.id,href}); continue; }
            const selection=picks?.get(file.id);
            previews.push({id:file.id,path:file.path,ticket:selection?.path===file.path?selection.ticket:undefined});
          }
        }
        // Never keep a writer reservation while the user considers a native prompt.
        let approval, deferred=false;
        if (previews.length) {
          picks?.clear();
          approval=await this.materialAction('prepare',{project:next.project_id,node:next.node_id,
            revision:next.revision,files:previews});
        }
        const persist = async (reservedAt = null) => {
          await checkLiveNodes(directory,record.project_id,[record.node_id,...(next.changes.related_ids || [])]);
          if (checkLink) await checkLink();
          if (checkTags) await checkTags();
          const name = `${record.node_id}.json`;
          const previous = await readJSON(folder, name);
          if (!same(previous, expected)) throw checkTags ? ResearchWorkStatus.stale() : new Error(tr('节点修改已在其他窗口更新，请先重新读取已保存版本'));
          // Selecting a different file at the identical spelling changes only
          // the local binding. Do not manufacture a content edit or undo entry.
          if (!rebindOnly) {
            next.updated_at = new Date().toISOString();
            if (previous?.edit_history) next.edit_history = [...previous.edit_history];
            const event = eventFor?.(next);
            if (event) next.edit_history = [...(next.edit_history || []), {...event, id: crypto.randomUUID(), date: next.updated_at}];
            await writeJSON(folder, name, next, reservedAt);
          }
          if (approval) {
            try {
              const result=await approval.root.material('commit',{token:approval.result.token},AbortSignal.timeout(12000));
              deferred=!result?.ok;
            } catch (_) { deferred=true; }
            if (!deferred) this.onMaterialBinding?.(previews.map(file=>'manual:'+file.id));
          }
        };
        if (root) await withOverviewWrite(root, persist);
        else await persist();
        if (rebindOnly && (!approval || deferred)) throw Error(ResearchMaterialReader.message('identity'));
        if (deferred) this.notify(tr('材料已保存，未完成预览授权。请点材料名重试，在本机核对。'));
        if (tracked.length) {
          try {
            for (const file of tracked) await this.materialRequest('manual:' + file.id, file.href, !this.materialServiceOnline?.());
          } catch (_) { this.notify(tr('材料已保存，文件标识将在下次构建或打开材料时登记。')); }
        }
        // Closing the file commits this revision; a later read cannot undo that success.
        let refreshFailed = false;
        try {
          this.queueHTMLSync(root, directory);
          if (!root && overviewPage.protocol === 'file:') this.notify(tr`节点已保存。连接${tr.pageFolder()}后会同步。`);
          await this.refresh();
        } catch (_) { refreshFailed = true; }
        if (directory === this.directory) {
          const current = this.nodeEdits.find(row => row.node_id === next.node_id && row.project_id === next.project_id);
          // An older in-flight refresh may finish after the write. Retain the known
          // committed version, while respecting a newer version read from another writer.
          if (!current || current.revision < next.revision) {
            this.nodeEdits = [...this.nodeEdits.filter(row => row.node_id !== next.node_id || row.project_id !== next.project_id), next];
            try { this.onChange(); } catch (_) { refreshFailed = true; }
          }
        } else refreshFailed = true;
        return {record: next, refreshFailed};
      };
      return this.recordWrite(`atlas-node-edit-${record.node_id}`,commit);
    }
  }
  globalThis.ResearchInteractionStore = Store;
})();
