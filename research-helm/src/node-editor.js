/* Inline personal edits, separate from the published content and review baselines. */
(() => {
  'use strict';
  const {workspaceLabel} = document.documentElement.dataset;
  const clone = value => JSON.parse(JSON.stringify(value));
  const equal = (a, b) => globalThis.ResearchReview.equal(a, b);
  const defaults = {title:'', intro:'', summary:'', question:'', progress:'', findings:[], personal_findings:[], next_actions:[], personal_next_step:'', boundaries:[], process_flow:null, reference_links:[], related_ids:[], related_files:[], status_note:'', evidence_type:''};
  const fields = Object.keys(defaults);
  const richField = /^(?:intro|summary|question|progress|personal_next_step|boundaries\.\d+|(?:personal_)?findings\.\d+\.(?:title|text)|next_actions\.\d+\.text|process_flow\.(?:caption|steps\.\d+\.text))$/;
  const labels = {title:'标题',intro:'描述',summary:'摘要',question:'研究方向',progress:'当前进程',findings:'结果与研究历程',personal_findings:'个人结果与历程',next_actions:'下一步',personal_next_step:'下一步',boundaries:'局限与边界',process_flow:'流程',reference_links:'参考链接',related_ids:'关联节点',related_files:'相关文件',status_note:'记录说明',evidence_type:'证据说明'};
  const relatedFileLabels = {get title() { return tr('文件名称'); }, get description() { return tr('文件说明'); }, get path() { return tr('文件路径'); }};
  const manualFile = item => Object.hasOwn(item, 'path');
  const validNodeId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,119}$/i.test(value);
  const text = (value, max = 50000) => typeof value === 'string' && value.length <= max;
  const hasFindingText = item => Boolean(item.title.trim() || item.text.trim());
  const url = value => {try {const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!!u.hostname&&!u.username&&!u.password&&!/[\s\\]/.test(value);}catch(_){return false;}};
  function folderHref(address) {
    // Raw Explorer paths may contain literal # and %. Decode only explicit file: URLs.
    let path = address.replaceAll('\\', '/');
    if (/^file:/i.test(address)) {
      if (!/^file:\/\/\/[a-z]:\//i.test(address) || /[?#\\]|%2f|%5c/i.test(address)) return null;
      path = decodeURIComponent(address.slice(8));
    }
    if (path.startsWith('/') || /[\x00-\x1f\x7f]/.test(path)) return null;
    const drive = /^([a-z]:)\/(.*)$/i.exec(path);
    const parts = (drive ? drive[2] : path).split('/');
    if (parts.at(-1) === '') parts.pop();
    if (parts.some(p => !p || /[<>:"|?*]/.test(p) || (p !== '.' && p !== '..' &&
        (/[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p))))) return null;
    const escaped = parts.map(encodeURIComponent).join('/');
    return new URL(drive ? 'file:///' + drive[1] + '/' + escaped : escaped, document.baseURI).href;
  }
  function relatedFileHref(value, kind) {
    if (!text(value, 4000)) return null;
    const address = value.trim().replace(/^"([^"]+)"$/, '$1');
    if (!address || /[\x00-\x1f\x7f]/.test(address)) return null;
    try {
      if (kind === 'folder') return folderHref(address);
      if (url(address)) return new URL(address).href;
      if (/^file:\/\/\//i.test(address)) {
        const file = new URL(address);
        return !file.host && !file.pathname.startsWith('//') && file.pathname.split('/').at(-1) ? file.href : null;
      }
      // Explorer's copied paths may have quotes and backslashes. Escape literal file characters.
      const path = address.replaceAll('\\', '/');
      const drive = /^\/?([a-z]:)\/(.*)$/i.exec(path);
      const parts = (drive ? drive[2] : path).split('/');
      if (path.startsWith('//') || /[<>:"|?*]/.test(parts.join('/')) || ['', '.', '..'].includes(parts.at(-1))) return null;
      const escaped = parts.map(encodeURIComponent).join('/');
      return new URL(drive ? `file:///${drive[1]}/${escaped}` : escaped, document.baseURI).href;
    } catch (_) { return null; }
  }
  function relatedFilesForSave(files, initial) {
    const existing = new Set(initial.map(file => file.id));
    return files.filter(file => !manualFile(file) || existing.has(file.id) || file.path.trim() || file.title.trim() || file.description.trim()).map(file => {
      if (!manualFile(file) || file.title.trim()) return file;
      const href = relatedFileHref(file.path, file.kind);
      if (!href) return file;
      const target = new URL(href), name = target.pathname.split('/').filter(Boolean).at(-1) || target.hostname;
      try { return {...file, title: decodeURIComponent(name)}; }
      catch (_) { return {...file, title: name}; }
    });
  }
  function snapshot(node) {
    const result = Object.fromEntries(fields.map(k => [k, clone(node[k] ?? defaults[k])]));
    result.intro = node.intro ?? node.summary ?? '';
    return result;
  }
  function validValue(key, value) {
    if (key==='title') return text(value,120)&&!!value.trim();
    if (key==='intro') return text(value,4000);
    if (['summary','question','progress','personal_next_step','status_note','evidence_type'].includes(key)) return text(value);
    if (key==='process_flow') return value===null || (value && ['title','caption'].every(k=>text(value[k])) && Array.isArray(value.steps) && value.steps.length<=500 && value.steps.every(s=>s&&['title','actor','text'].every(k=>text(s[k]))));
    if (key==='related_ids') return Array.isArray(value) && value.every(validNodeId) && new Set(value).size === value.length;
    if (!Array.isArray(value)||value.length>1000) return false;
    if (key==='boundaries') return value.every(v=>text(v));
    if (key==='personal_findings') return value.every(item => item && ['result','history'].includes(item.section) &&
      text(item.title) && text(item.text) && hasFindingText(item) && Object.keys(item).length === 3);
    if (key==='reference_links') return value.every(v=>v&&text(v.title)&&text(v.url,4000)&&url(v.url));
    if (key==='related_files') return value.every(file => file && text(file.id, 512) && file.id && text(file.title) && file.title.trim() && text(file.description) &&
      (!Object.hasOwn(file, 'kind') || file.kind === 'folder') &&
      Object.keys(file).length === 3 + Number(manualFile(file)) + Number(file.kind === 'folder') &&
      (!manualFile(file) || (/^user-file-[0-9a-f-]{36}$/i.test(file.id) && relatedFileHref(file.path, file.kind)))) &&
      new Set(value.map(file => file.id)).size === value.length;
    return ['findings','next_actions'].includes(key) && value.every(v=>v&&text(v.text)&&(!Object.hasOwn(v,'title')||text(v.title))&&Array.isArray(v.source_ids));
  }
  function metadata(key, value) {
    const v=clone(value);
    if (['findings','next_actions','reference_links'].includes(key)) return v.map(item=>Object.fromEntries(Object.entries(item).filter(([k])=>!(key==='reference_links'?['title','url']:['title','text']).includes(k))));
    if (key==='process_flow' && v) {delete v.title;delete v.caption;v.steps=v.steps.map(s=>Object.fromEntries(Object.entries(s).filter(([k])=>!['actor','title','text'].includes(k))));}
    return v;
  }
  function validPayload(record) {
    if (![1,2].includes(record?.schema_version)||!record.base||!record.changes||Array.isArray(record.base)||Array.isArray(record.changes)) return false;
    const allowed=record.schema_version===1?['title','intro']:fields;
    if (!['title','intro'].every(k=>typeof record.base[k]==='string')) return false;
    return Object.entries(record.changes).every(([k,v])=>{
      if (!allowed.includes(k) || !Object.hasOwn(record.base,k) || !validValue(k,v)) return false;
      const base = record.base[k];
      if (k === 'related_ids') return Array.isArray(base) && base.every(validNodeId) && !v.includes(record.node_id);
      if (k === 'personal_findings') return validValue(k,base);
      if (k === 'personal_next_step') return validValue(k,base);
      if (k === 'related_files') return validValue(k,base) && v.every(file => manualFile(file)
        ? true : base.some(source => source.id === file.id && source.kind === file.kind));
      return !['findings','next_actions','reference_links','process_flow','boundaries'].includes(k) || (validValue(k,base) &&
        (k==='boundaries'?v.length===base.length:equal(metadata(k,v),metadata(k,base))));
    });
  }
  function valid(record, name=`${record?.node_id}.json`) {
    return record?.kind==='node-edit' && validNodeId(record.node_id)&&validNodeId(record.project_id)&&name===`${record.node_id}.json`&&
      Number.isInteger(record.revision)&&record.revision>0&&typeof record.updated_at==='string'&&validPayload(record)&&
      (record.previous==null || (record.schema_version===2&&validPayload(record.previous)&&record.previous.previous==null));
  }
  function mergeRelatedFiles(current, base, edited) {
    const byId = files => new Map(files.map(file => [file.id, file]));
    const before = byId(base), after = byId(edited), currentIds = new Set(current.map(file => file.id));
    let conflict = false;
    const files = current.flatMap(file => {
      const old = before.get(file.id), personal = after.get(file.id);
      if (!old) return [file];
      if (!personal) return [];
      const result = {...file};
      for (const key of Object.keys(relatedFileLabels)) {
        if (personal[key] === old[key]) continue;
        if (file[key] !== old[key] && file[key] !== personal[key]) conflict = true;
        result[key] = personal[key];
      }
      return [result];
    });
    // New published entries stay visible. Personal additions follow the published list.
    files.push(...edited.filter(file => manualFile(file) && !before.has(file.id) && !currentIds.has(file.id)));
    return {files, conflict};
  }
  function resolve(base, record) {
    const value=clone(base),conflicts=[];
    for (const field of fields) {
      if (!record||!Object.hasOwn(record.changes,field)) continue;
      if (field === 'related_files') {
        const related = mergeRelatedFiles(base[field] ?? [], record.base[field], record.changes[field]);
        value[field] = clone(related.files);
        if (related.conflict) conflicts.push(field);
        continue;
      }
      value[field]=clone(record.changes[field]);
      if (!equal(base[field],record.base[field])&&!equal(base[field],value[field])) conflicts.push(field);
    }
    return {value,conflicts};
  }
  function pathFor(key) {
    if (['title','intro','summary','question','progress','personal_next_step','status_note','evidence_type'].includes(key)) return key==='summary'?'intro':key;
    let m;
    if ((m=/^personal-finding-(title-)?(\d+)$/.exec(key))) return `personal_findings.${m[2]}.${m[1] ? 'title' : 'text'}`;
    if ((m=/^finding-title-(\d+)$/.exec(key))) return `findings.${m[1]}.title`;
    if ((m=/^finding-(\d+)$/.exec(key))) return `findings.${m[1]}.text`;
    if ((m=/^action-(\d+)$/.exec(key))) return `next_actions.${m[1]}.text`;
    if ((m=/^boundary-(\d+)$/.exec(key))) return `boundaries.${m[1]}`;
    if ((m=/^flow-(title|caption)$/.exec(key))) return `process_flow.${m[1]}`;
    if ((m=/^flow-(\d+)-(title|actor|text)$/.exec(key))) return `process_flow.steps.${m[1]}.${m[2]}`;
    if ((m=/^reference-(\d+)$/.exec(key))) return `reference_links.${m[1]}.title`;
    if ((m=/^related-file-(\d+)-(title|description|path)$/.exec(key))) return `related_files.${m[1]}.${m[2]}`;
    return null;
  }
  const get=(obj,path)=>path.split('.').reduce((v,k)=>v?.[k],obj);
  const put=(obj,path,value)=>{const keys=path.split('.'),last=keys.pop();keys.reduce((v,k)=>v[k],obj)[last]=value;};
  function editMark(record, field) {
    return {key:JSON.stringify(['edit',record.node_id,field]), value:JSON.stringify([record.base[field],record.changes[field]])};
  }
  function effectiveEdits(records, project, identity) {
    const chosen=new Map();
    for (const record of records) {
      if (record.project_id !== project) continue;
      const id=identity(record.node_id), previous=chosen.get(id);
      if (!previous || record.node_id===id || (previous.node_id!==id &&
          (record.updated_at>previous.updated_at || (record.updated_at===previous.updated_at && record.node_id>previous.node_id))))
        chosen.set(id,record);
    }
    return chosen;
  }
  function pendingEdit(record, reviewed) {
    if (!record || !reviewed) return record;
    const changes = Object.entries(record.changes).filter(([field])=>{
      const mark = editMark(record,field);
      return reviewed[mark.key] !== mark.value;
    });
    return changes.length === Object.keys(record.changes).length ? record : {...record,changes:Object.fromEntries(changes)};
  }
  function create({nodes,store,ownerOf,nodeAddress,isDeleted,reviewedFor=()=>({}),jumpTo,references,embeddedEdits=[],refresh,redraw,publishedRelatedFiles,notify,recordChange,markChangeUndone}) {
    const identity=references?.identity||(id=>id);
    const baseSnapshot = node => ({...snapshot(node), related_files: node.related_files ?? publishedRelatedFiles(node)});
    const bases=new Map([...nodes].filter(([,n])=>!n.reference_to).map(([id,n])=>[id,baseSnapshot(n)]));
    const panel=document.getElementById('detail-panel'),content=document.getElementById('detail-content');
    const el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;return e;};
    const button=(txt,cls,fn)=>{const b=el('button',cls,txt);b.type='button';b.addEventListener('click',fn);return b;};
    const insert=globalThis.ResearchEditorInsert.create(store, {
      list: () => relatedFilesForSave(draft.values.related_files, draft.initial.related_files),
      add: (path, resume, folder) => {
        returnToCitation = {state: draft, path, resume, tab: content.dataset.detailTab};
        document.getElementById('detail-tab-materials').click();
        changeRelatedFiles(draft.entryId, null, folder);
      }
    });
    let returnToCitation = null, pickingFiles = false;
    let selected=null,draft=null,saving=false,activeBox=null,outside=null;
    const controls=el('div','inline-edit-controls');
    const edit=button(tr('编辑'),'toolbar-button edit-node',event=>draft?save(globalThis.ResearchDismiss.anchor(event)):open(selected));
    const undo=button(tr('撤销'),'toolbar-button undo-node-edit',undoLast);
    const cancelAdd=button(tr('取消'),'toolbar-button cancel-material-add',discard);
    cancelAdd.hidden=true;
    undo.title=tr('撤销上一次保存的个人编辑');
    controls.append(edit,undo,cancelAdd);panel.querySelector('.detail-top').append(controls);
    const banner=el('div','inline-edit-banner');banner.hidden=true;
    const status=el('p','inline-edit-status');status.id='node-edit-state';status.setAttribute('role','status');
    const recovery=el('div','inline-edit-recovery');
    recovery.append(button(tr('重试'),'toolbar-button',event=>draft?save(globalThis.ResearchDismiss.anchor(event)):undoLast()),button(tr('重新读取'),'toolbar-button',reread),button(tr('放弃草稿'),'toolbar-button',discard));
    const insertBar = insert.toolbar(() => activeBox?.box.querySelector('[data-editor-insert]'),
      () => ownerOf(draft.id), () => { if (draft && !saving) status.textContent = tr('请先点击要插入内容的正文，将光标放在目标位置。'); });
    const insertHint=el('p','inline-insert-hint',tr('在正文输入框内右键，也可使用下方三项功能。'));
    banner.append(status,insertHint,insertBar,recovery);panel.insertBefore(banner,content);
    const direct=id=>store.nodeEdits.find(r=>r.node_id===id&&r.project_id===ownerOf(id))||null;
    function recordFor(id) {
      id = identity(id);
      const project = ownerOf(id);
      const records = store.ready ? store.nodeEdits : embeddedEdits;
      const record = effectiveEdits(records,project,identity).get(id) || null;
      return pendingEdit(record,reviewedFor(project));
    }
    const draftKey=id=>`atlas-node-inline-draft:${ownerOf(id)}:${id}`;
    const oldDraftKey=id=>`atlas-node-draft:${ownerOf(id)}:${id}`;
    const appendKey=id=>`atlas-node-material-draft:${ownerOf(id)}:${id}`;
    const additions=state=>state.values.related_files.slice(state.initial.related_files.length);
    const canRemoveFile=id=>!draft?.appendOnly || additions(draft).some(file=>file.id===id);
    const appendHint=()=>tr('只保存本次新增的材料。也可按 Ctrl+S 或点击详情外保存。');
    function updateControls() {
      const adding=!!draft?.appendOnly;
      edit.textContent=adding?tr('保存'):tr('编辑');
      edit.title=adding?appendHint():tr('编辑节点正文；点击详情外自动保存');
      undo.hidden=insertHint.hidden=insertBar.hidden=adding;
      cancelAdd.hidden=!adding;
      cancelAdd.disabled=saving;
    }
    function feedback(message,state='editing') {banner.hidden=false;status.textContent=message;status.dataset.state=state;recovery.hidden=state!=='error';}
    function savedFeedback(message, refreshFailed) {
      feedback(refreshFailed ? tr`${message}记录刷新失败，请稍后刷新。` : message, refreshFailed ? 'error' : 'saved');
      recovery.hidden = true;
    }
    function editedValues(state) {
      return {...state.values,
        personal_findings: state.values.personal_findings.filter(hasFindingText),
        personal_next_step: state.values.personal_next_step.trim() ? state.values.personal_next_step : ''};
    }
    function dirty() {
      if(draft?.appendOnly)return additions(draft).some(file=>file.path.trim()||file.title.trim()||file.description.trim());
      return draft && (!equal(editedValues(draft),draft.initial)||draft.accepted.length>0);
    }
    function editHint() {
      return draft.appendOnly ? appendHint() : dirty()?tr('尚未保存；点击详情外自动保存。'):tr('点击文字即可修改；点击详情外结束编辑。');
    }
    function remember() {
      if (!draft) return;
      try {
        if (draft.appendOnly) sessionStorage.setItem(appendKey(draft.id),JSON.stringify({files:additions(draft),expected:draft.expected}));
        else sessionStorage.setItem(draftKey(draft.id),JSON.stringify(draft));
        draft.cached=true;
      }catch(_){draft.cached=false;}
      if (!draft.cached) {
        feedback(tr('草稿暂存失败，请先保存。'), 'error');
        recovery.hidden = true;
        return;
      }
      feedback(editHint());
    }
    function apply() {
      let changed=false;
      for (const [id,node] of nodes) {
        if(node.reference_to)continue;
        if (!bases.has(id)) bases.set(id,baseSnapshot(node));
        if(node._custom && !node.pasted)bases.set(id,{...bases.get(id),...node._customBase,summary:node._customBase.intro});
        const resolved=resolve(bases.get(id),recordFor(id));
        const signature=JSON.stringify([recordFor(id)?.revision,resolved.conflicts]);
        if(!equal(snapshot(node),resolved.value)||node._editState!==signature)changed=true;
        Object.assign(node,clone(resolved.value),{_editState:signature});
        if(node._custom && !node.pasted)node.summary=resolved.value.intro;
      }
      return changed;
    }
    function mount(node) {
      selected=node.id;
      if(draft && draft.entryId!==selected){remember();draft=null;activeBox=null;panel.classList.remove('inline-editing');}
      const id=identity(selected),record=recordFor(id),conflicts=resolve(bases.get(id),record).conflicts;
      edit.disabled=saving;undo.disabled=saving||!!draft||!record?.previous;
      edit.setAttribute('aria-pressed',String(!!draft));
      updateControls();
      if(draft)return;
      banner.hidden=true;
      if(conflicts.length)feedback(tr`项目正文已更新：${conflicts.map(k=>tr(labels[k])).join('、')}。保留了你的修改，点击编辑核对。`,'conflict');
      else if(hasCachedDraft(id))feedback(tr('有未保存的草稿，点击编辑继续。'),'draft');
    }
    function entries() {return [...content.querySelectorAll('[data-search-key],.status-note')].map(e=>[e,pathFor(e.dataset.searchKey||(e.classList.contains('status-note')?'status_note':''))]).filter(([,p])=>p);}
    function cachedAdditions(id) {
      try {return JSON.parse(sessionStorage.getItem(appendKey(id)));} catch(_) {return null;}
    }
    function hasCachedDraft(id){try{return sessionStorage.getItem(draftKey(id))||sessionStorage.getItem(oldDraftKey(id))||sessionStorage.getItem(appendKey(id));}catch(_){return false;}}
    function clearDraft(state,saved=null) {
      const id=state.id;
      try {
        if (!state.appendOnly) {
          sessionStorage.removeItem(draftKey(id));sessionStorage.removeItem(oldDraftKey(id));
          return;
        }
        sessionStorage.removeItem(appendKey(id));
        if (!saved) return;
        // A full draft may predate this separate addition. Advance only our own
        // exact revision. Its unsaved fields merge with the saved list on open.
        for (const key of [draftKey(id),oldDraftKey(id)]) {
          const cached=JSON.parse(sessionStorage.getItem(key));
          if (!cached || !equal(cached.expected,state.expected)) continue;
          cached.expected=saved;
          if (key===draftKey(id)) cached.record=saved;
          sessionStorage.setItem(key,JSON.stringify(cached));
        }
      } catch(_) { /* A cache failure must not reverse a successful write. */ }
    }
    function fieldLabel(path) {
      const [key,,part] = path.split('.');
      if (key === 'related_files') {
        const file = draft.values.related_files[path.split('.')[1]];
        return file?.kind === 'folder' ? relatedFileLabels[part].replace(tr('文件'), tr('文件夹')) : relatedFileLabels[part];
      }
      if (key === 'personal_findings') return part === 'title' ? tr('小标题') : tr('正文');
      return tr(labels[key]);
    }
    function showField(element, path) {
      const value = get(draft.values,path);
      if (richField.test(path) && /\[\[(?:材料|source):/.test(value)) insert.renderCitations(element, value);
      else element.textContent = value;
    }
    function paint() {
      if(!draft)return;
      const append=draft.appendOnly ? {files:draft.values.related_files,start:draft.initial.related_files.length} : null;
      if (append) redraw(null,null,append);
      else redraw(draft.values,changePersonalFinding);
      panel.classList.add('inline-editing');edit.setAttribute('aria-pressed','true');undo.disabled=true;
      for(const [element,path] of entries()) {
        if (append && (!path.startsWith('related_files.') || Number(path.split('.')[1]) < append.start)) continue;
        const value=get(draft.values,path);if(typeof value!=='string')continue;
        showField(element,path);element.classList.add('inline-editable');element.dataset.editPath=path;
        element.tabIndex=0;element.setAttribute('role','button');element.setAttribute('aria-label',tr`编辑${fieldLabel(path)}`);
        if (richField.test(path)) insert.prepareDrop(element, y=>activateForDrop(element,path,y));
        element.onclick=event=>{
          event.preventDefault();event.stopPropagation();
          const chip = event.target.closest('[data-citation]');
          activate(element,path);
          if (chip && activeBox && !saving) insert.editCitation(activeBox.box.querySelector('textarea'),
            Number(chip.dataset.citationOffset), chip.dataset.citation, ownerOf(draft.id));
        };
        element.onkeydown=event=>{if(event.target===element && ['Enter',' '].includes(event.key)){event.preventDefault();activate(element,path);}};
      }
      for (const card of content.querySelectorAll('#detail-sources .source-card')) {
        const index = draft.values.related_files.findIndex(file => file.id === card.dataset.sourceId);
        if (index < 0 || (append && index < append.start) || !manualFile(draft.values.related_files[index])) continue;
        const folder = draft.values.related_files[index].kind === 'folder';
        const control = button(folder ? tr('选择文件夹') : tr('选择文件'), 'toolbar-button material-pick', event => {
          if (event.isTrusted) pickFiles(draft, card.dataset.sourceId, control, folder);
        });
        control.dataset.browserInput = folder ? 'Click the control in this tab. The user must choose the folder in the system dialog.'
          : 'Click the control in this tab. The user must choose one or more files in the system dialog.';
        card.querySelector('.source-body').append(control);
      }
      if (returnToCitation?.state === draft) {
        document.getElementById('detail-panel-materials').prepend(
          button(tr('返回材料选择'), 'toolbar-button material-return', resumeCitation));
      }
      content.querySelector('.inline-conflicts')?.remove();
      if (append) return;
      const conflicts=[...new Set([...resolve(draft.base,draft.record).conflicts,...(draft.staleFields||[])])].filter(k=>!draft.accepted.includes(k));
      if(conflicts.length){
        const group=el('div','inline-conflicts');
        for(const field of conflicts){
          const box=el('details','node-edit-conflict');box.dataset.field=field;
          box.append(el('summary','',tr`${tr(labels[field])}有新的项目内容，请核对`));
          const words=v=>typeof v==='string'?v:JSON.stringify(v,null,2);
          box.append(el('p','',tr('项目当前内容：')),el('pre','',words(draft.base[field])));
          for(const [label,useProject] of [[tr('采用项目内容'),true],[tr('保留我的这一栏'),false]])box.append(button(label,'toolbar-button',()=>{
            finishBox();if(useProject)draft.values[field]=clone(draft.base[field]);draft.accepted.push(field);remember();
            // Restore normal detail DOM before rebinding fields (including changed list structures).
            paint();
          }));
          group.append(box);
        }
        content.prepend(group);
      }
    }
    // Rebuild translated headings around the same live textarea (selection and undo included).
    function refreshLanguage() {
      updateControls();
      if (!draft || saving) return;
      const current = activeBox, top = content.scrollTop;
      paint();
      if (current) {
        const element = content.querySelector('.inline-editable[data-edit-path="' + current.path + '"]');
        if (element) {
          current.element = element;
          element.hidden = true;
          element.after(current.box);
          const inputs = current.box.querySelectorAll('textarea');
          inputs.forEach((input, i) => {
            input.setAttribute('aria-label', i ? tr('链接地址') : tr`编辑${fieldLabel(input.dataset.editPath)}`);
            if (element.dataset.placeholder) input.placeholder = element.dataset.placeholder;
          });
          current.box.querySelectorAll('label').forEach((item,i) => item.textContent = i ? tr('链接地址') : tr('链接名称'));
        }
      }
      if (status.dataset.state === 'editing') status.textContent = editHint();
      content.scrollTop = top;
    }
    function finishBox() {
      if(!activeBox)return;
      const {element,path,box}=activeBox;activeBox=null;
      element.hidden=false;showField(element,path);box.remove();
    }
    function activateForDrop(element,path,y) {
      if (!draft || draft.appendOnly || saving || pickingFiles || returnToCitation?.state===draft) return;
      const top=element.getBoundingClientRect().top;
      activate(element,path);
      const surface=activeBox.box.querySelector('.inline-text-input:not([hidden])');
      // Keep the same row under the pointer when switching fields. In a long
      // paragraph the editor may have its own scrollbar as well as the panel's.
      const box=surface.getBoundingClientRect();
      const anchor=Math.max(top,y-box.height+12);
      content.scrollTop+=box.top-anchor;
      surface.scrollTop=anchor-top;
      // At the top of the panel a tall previous editor can collapse farther
      // than we can scroll back. Keep that space only until the drag ends.
      const gap=anchor-surface.getBoundingClientRect().top;
      if (gap<=1) return {surface};
      const holder=activeBox.box;
      holder.style.paddingTop=gap+'px';
      return {surface,restore:()=>holder.style.removeProperty('padding-top')};
    }
    function activate(element,path) {
      if(!draft||saving)return;
      finishBox();
      const box=el('div','inline-text-box');
      const paths=path.startsWith('reference_links.')?[path,path.replace(/\.title$/,'.url')]:[path];
      paths.forEach((p,i)=>{
        if(paths.length>1)box.append(el('label','',i?tr('链接地址'):tr('链接名称')));
        const input=el('textarea','inline-text-input');input.value=get(draft.values,p);input.dataset.editPath=p;
        input.setAttribute('aria-label',i?tr('链接地址'):tr`编辑${fieldLabel(p)}`);
        const isFilePath = p.startsWith('related_files.') && p.endsWith('.path');
        input.maxLength=p==='title'?120:(p==='intro'||p.endsWith('.url')||isFilePath)?4000:50000;
        if (element.dataset.placeholder) input.placeholder=element.dataset.placeholder;
        if (isFilePath) {
          input.placeholder = draft.values.related_files[p.split('.')[1]].kind === 'folder'
            ? tr('粘贴本机文件夹路径，每行一个。相对路径从网页所在目录算起。打开时核对目录是否存在。')
            : tr('粘贴文件路径，也可填写相对路径。\n点击节点详情外的区域，修改会自动保存。');
          input.addEventListener('paste', event => {
            const paths = (event.clipboardData?.getData('text/plain') || '').split(/\r\n|[\r\n]/).map(line => line.trim()).filter(Boolean);
            if (paths.length < 2) return;
            event.preventDefault();
            applyPaths(draft.values.related_files[Number(p.split('.')[1])].id, paths);
          });
        }
        input.rows=Math.min(12,Math.max(2,input.value.split('\n').length+1));
        input.addEventListener('input',()=>{put(draft.values,p,input.value);remember();});
        input.addEventListener('blur',()=>{ /* Draft stays editable when selecting nearby text. */ });
        box.append(input);
        if(richField.test(p))insert.attach(input,()=>ownerOf(draft.id));
      });
      element.hidden=true;element.after(box);activeBox={element,path,box};insert.focusField(box.querySelector('textarea'));
    }
    function changePersonalFinding(section, removeIndex = null) {
      if (!draft || saving) return;
      finishBox();
      const items = draft.values.personal_findings;
      const index = items.length;
      if (removeIndex === null) items.push({section, title: '', text: ''});
      else items.splice(removeIndex, 1);
      paint(); remember();
      const group = document.getElementById(section === 'result' ? 'detail-findings' : 'research-history');
      group.open = true;
      if (removeIndex === null) {
        const path = `personal_findings.${index}.title`;
        activate(group.querySelector(`[data-edit-path="${path}"]`), path);
      } else group.querySelector('.add-personal-finding').focus();
    }
    async function open(entryId, {fromDetail = false, appendOnly = false} = {}) {
      if (store.restoring && !store.loadedDirectory) await store.restoring;
      if (store.ready && store.directory !== store.loadedDirectory) await store.refresh();
      if(saving||!nodes.has(entryId))return;
      if(draft){if(draft.entryId===entryId)return;feedback(tr('请先点击详情外保存当前编辑。'),'error');return;}
      if (!store.ready && recordFor(entryId)) {
        try { await store.connect(); }
        catch (error) {
          notify(error.name === 'AbortError' ? tr('已取消连接，仍显示 HTML 中的修改。') : error.message,
            {error: error.name !== 'AbortError'});
          return;
        }
        if (saving || draft || !nodes.has(entryId)) return;
      }
      if (fromDetail && (selected !== entryId || isDeleted(entryId))) return;
      returnToCitation = null;
      if (!fromDetail) jumpTo(entryId);
      const id=identity(entryId),base=clone(bases.get(id)),record=clone(recordFor(id)),current=resolve(base,record).value;
      draft={id,entryId,base,record,expected:clone(direct(id)),initial:clone(current),values:clone(current),accepted:[]};
      const pending=cachedAdditions(id);
      if (appendOnly || pending?.files?.length) {
        draft.appendOnly=true;
        if (pending?.files?.length) {
          draft.expected=pending.expected;
          draft.values.related_files.push(...pending.files);
        }
        if (!appendOnly) {
          paint(); remember();
          focusFilePath(draft.values.related_files.length-1);
        }
        return;
      }
      let cached;
      try{cached=JSON.parse(sessionStorage.getItem(draftKey(id))||'null');}catch(_){}
      const optionalDraftFields = ['related_ids', 'related_files', 'personal_findings', 'personal_next_step'];
      if(cached?.id===id&&cached.values&&cached.base&&cached.initial&&Array.isArray(cached.accepted)&&fields.every(k=>optionalDraftFields.includes(k)||Object.hasOwn(cached.values,k))){
        draft={...cached,entryId,base,staleFields:cached.staleFields||[]};
        for(const field of fields){
          if(!Object.hasOwn(cached.values,field)||equal(cached.values[field],cached.initial[field])&&!cached.accepted.includes(field)){
            draft.values[field]=clone(current[field]);draft.initial[field]=clone(current[field]);
          }else if(field==='related_files'){
            const related=mergeRelatedFiles(current[field],cached.initial[field],cached.values[field]);
            draft.values[field]=clone(related.files);draft.initial[field]=clone(current[field]);
            if(related.conflict){draft.staleFields.push(field);draft.accepted=draft.accepted.filter(k=>k!==field);}
          }else if(!equal(cached.base[field],base[field])&&!equal(cached.values[field],base[field])){
            draft.staleFields.push(field);draft.accepted=draft.accepted.filter(k=>k!==field);
          }
        }
      }
      else {
        try{const old=JSON.parse(sessionStorage.getItem(oldDraftKey(id))||'null');if(old?.values&&['title','intro'].every(k=>typeof old.values[k]==='string')){Object.assign(draft.values,old.values);draft.expected=old.expected;}}catch(_){}
      }
      paint();remember();
    }
    function editRecord(id, base, changes, current) {
      const previous = current ? {schema_version:current.schema_version,base:clone(current.base),changes:clone(current.changes)}
        : {schema_version:2,base:clone(bases.get(id)),changes:{}};
      return {schema_version:2,kind:'node-edit',node_id:id,project_id:ownerOf(id),base,changes,previous};
    }
    // Pin the title and owner at menu activation. Never materialize a full
    // detail draft for a rename or discard another field's comparison base.
    function prepareRename(entryId) {
      const id = identity(entryId), project = ownerOf(id), title = nodes.get(id)?.title;
      const publishedTitle = bases.get(id)?.title;
      return async value => {
        if (saving || draft) throw new Error(tr('请先完成当前节点编辑。'));
        if (!validValue('title', value)) throw new Error(tr('名称不能为空，最多 120 个字符。'));
        saving = true;
        try {
          if (!store.ready) await store.connect();
          await store.loading;
          const published = bases.get(id), current = recordFor(id);
          const resolved = published && resolve(published, current);
          if (!published || published.title !== publishedTitle || ownerOf(id) !== project ||
              !nodes.has(entryId) || identity(entryId) !== id || isDeleted(entryId) || isDeleted(id) ||
              resolved.value.title !== title) {
            throw new Error(tr('节点已变化，请取消后重新选择。'));
          }
          if (resolved.conflicts.includes('title')) {
            throw new Error(tr('标题有冲突，请在详情中核对。'));
          }
          const base = {...published, ...current?.base, title: published.title};
          const changes = {...current?.changes};
          if (value === published.title) delete changes.title;
          else changes.title = value;
          const result = await store.saveNodeEdit(editRecord(id, base, changes, current),
            direct(id), saved => recordEdit(id, current, saved));
          // The file is committed. A failed history refresh must not repeat the write.
          try {
            await store.flushEditHistory();
            refresh();
            if (result.refreshFailed) notify(tr('节点修改已保存，但记录刷新失败，请稍后刷新。'), {error:true});
          } catch (_) { notify(tr('节点修改已保存，但记录刷新失败，请稍后刷新。'), {error:true}); }
        } finally {
          saving = false;
          edit.disabled = false;
          undo.disabled = !recordFor(identity(selected))?.previous;
        }
      };
    }
    function recordEdit(id, before, after) {
      const history = globalThis.ResearchChangeHistory;
      const base = history.difference(before?.base || bases.get(id), after.base);
      const changes = history.difference(before?.changes || {}, after.changes);
      const edited = [...new Set([...base, ...changes].map(([field]) => labels[field]))];
      if (!edited.length) return;
      return {kind: 'edit', project: after.project_id, nodeId: id,
        title: after.changes.title || after.base.title, description: edited.join('、'),
        data: {base, changes, revision: after.revision}};
    }
    async function applyRecordedEdit({nodeId, project, data}, {redo}) {
      if (saving || draft) throw new Error(tr('请先完成当前节点编辑。'));
      if (!store.ready) throw new Error(tr`请先连接${tr.brand()}目录。`);
      saving = true;
      try {
        await store.refresh();
        const current = direct(nodeId), history = globalThis.ResearchChangeHistory;
        if (!current || current.project_id !== project) throw new Error(tr('找不到这条节点编辑记录。'));
        const base = history.restore(current.base, data.base, {redo});
        const changes = history.restore(current.changes, data.changes, {redo});
        const {refreshFailed} = await store.saveNodeEdit({...current, base, changes, previous: null}, current);
        if (refreshFailed) notify(tr('节点修改已保存，但记录刷新失败，请稍后刷新。'), {error: true});
      } finally {
        saving = false; refresh();
      }
    }
    async function removeRelatedFile(entryId, fileId) {
      const id = identity(entryId);
      saving = true; edit.disabled = true; undo.disabled = true;
      try {
        if (!store.ready) await store.connect();
        const published = bases.get(id), current = recordFor(id);
        if (!published || !resolve(published, current).value.related_files.some(file => file.id === fileId)) return;
        const base = {...published, ...current?.base};
        const changes = {...current?.changes};
        const originalFiles = changes.related_files ? base.related_files : published.related_files;
        const target = published.related_files.find(file => file.id === fileId);
        // Keep the saved comparison base for other file entries and their unresolved edits.
        base.related_files = target && !originalFiles.some(file => file.id === fileId) ? [...originalFiles, target] : originalFiles;
        changes.related_files = (changes.related_files ?? originalFiles).filter(file => file.id !== fileId);
        if (equal(changes.related_files, base.related_files)) delete changes.related_files;
        const {record: saved, refreshFailed} = await store.saveNodeEdit(editRecord(id, base, changes, current), direct(id), saved => recordEdit(id,current,saved));
        await store.flushEditHistory();
        notify(refreshFailed ? tr('已解除文件关联，原文件保留。记录刷新失败，请稍后刷新。') :
          tr('已解除文件关联，原文件保留。可点「撤销」恢复关联。'), {error:refreshFailed});
      } catch (error) {
        notify(error.name === 'AbortError' ? tr('已取消目录选择，文件关联保留。') : tr('未能解除文件关联。') + error.message, {error: error.name !== 'AbortError'});
      } finally {
        saving = false; edit.disabled = false;
        undo.disabled = !!draft || !recordFor(identity(selected))?.previous;
      }
    }
    function newFile(path = '', folder = false) {
      return {id: 'user-file-' + crypto.randomUUID(), title: '', description: '', path, ...(folder ? {kind:'folder'} : {})};
    }
    // Selection evidence belongs to this live draft only, never its saved JSON.
    const picks=new WeakMap();
    function applyPaths(id, paths) {
      const files = draft.values.related_files;
      const index = files.findIndex(file => file.id === id);
      if (index < 0 || !paths.length) return;
      const kind = files[index].kind;
      if (files.length + paths.length - 1 > 1000 || paths.some(path => !relatedFileHref(path, kind))) {
        feedback(kind === 'folder' ? tr('请每行填写一个本机文件夹路径，最多 1000 份材料。')
          : tr('未添加文件：请检查路径，每行一个，本节点最多可有 1000 份材料。'), 'error');
        return;
      }
      finishBox();
      files[index].path = paths[0];
      files.splice(index + 1, 0, ...paths.slice(1).map(path => newFile(path, kind === 'folder')));
      if (paths.tickets) {
        if (!picks.has(draft)) picks.set(draft,new Map());
        paths.forEach((path,i)=>picks.get(draft).set(files[index+i].id,{path,ticket:paths.tickets[i],replace:!i && paths.replaceFirst}));
      }
      paint(); remember();
      document.getElementById('source-' + id)?.focus();
    }
    async function pickFiles(state, id, control, folder) {
      if (pickingFiles) return;
      pickingFiles = true;
      control.disabled = true;
      try {
        const paths = await store.pickMaterialFiles(folder,id);
        if (draft === state && paths.length) applyPaths(id, paths);
      } catch (error) {
        if (draft === state) feedback(error.message, 'error');
      } finally {
        control.disabled = false;
        pickingFiles = false;
      }
    }
    function resumeCitation() {
      if (pickingFiles || returnToCitation?.state !== draft) return false;
      const files = relatedFilesForSave(draft.values.related_files, draft.initial.related_files);
      if (!validValue('related_files', files)) {
        feedback(tr('请先核对材料名称和路径。文件夹只能填本机路径。'), 'error');
        return false;
      }
      const {tab, path, resume} = returnToCitation;
      finishBox();
      returnToCitation = null;
      draft.values.related_files = files;
      paint(); remember();
      document.getElementById('detail-tab-' + tab).click();
      const element = [...content.querySelectorAll('.inline-editable')].find(item => item.dataset.editPath === path);
      if (!element) { feedback(tr('原正文位置已改变，请重新选择引用位置。')); return false; }
      activate(element, path);
      resume(activeBox.box.querySelector('textarea'));
      return true;
    }
    const picker = el('dialog','comment-dialog related-picker');
    picker.setAttribute('aria-labelledby','related-picker-title');
    globalThis.ResearchDismiss.bind(picker);
    document.body.append(picker);
    function chooseRelatedNode(entryId, linked) {
      const excluded = new Set([identity(entryId), ...linked.map(identity)]);
      const choices = [];
      for (const [id, node] of nodes) {
        if (excluded.has(identity(id)) || isDeleted(id)) continue;
        const path = nodeAddress(id).map(part => part.title).join(' / ');
        if (path) choices.push({id, title: node.title, path, local: ownerOf(id) === ownerOf(entryId),
          search: (path + ' ' + id).toLocaleLowerCase()});
      }
      choices.sort((a,b) => Number(b.local) - Number(a.local));
      const heading = el('h2','',tr('添加关联节点'));
      heading.id = 'related-picker-title';
      const search = el('input','related-query');
      search.type = 'search'; search.placeholder = tr('搜索节点名称、路径或 ID');
      search.setAttribute('aria-label',search.placeholder);
      const results = el('div','related-choices');
      let chosen = null;
      function render() {
        const words = search.value.trim().toLocaleLowerCase().split(/\s+/);
        const matches = choices.filter(item => words.every(word => item.search.includes(word)));
        results.replaceChildren(); results.scrollTop = 0;
        if (!matches.length) results.append(el('p','', choices.length ? tr('没有匹配的节点。') : tr('暂无可添加的节点。')));
        let offset = 0;
        function more() {
          for (const {id,title,path} of matches.slice(offset, offset + 50)) {
            const row = button('', 'related-choice', () => { chosen = id; picker.close(); });
            row.dataset.targetId = id;
            row.append(el('strong','',title),el('small','',path));
            row.title = path + ' · ' + id;
            results.append(row);
          }
          offset += 50;
          if (offset < matches.length) results.append(button(tr('显示更多'),'toolbar-button', e => {
            e.currentTarget.remove(); more();
          }));
        }
        more();
      }
      search.oninput = render;
      search.onkeydown = event => {
        if (event.key === 'Enter' && !event.isComposing && results.childElementCount === 1) results.querySelector('.related-choice')?.click();
      };
      picker.append(heading,search,results,button(tr('取消'),'toolbar-button',()=>picker.close()));
      render();
      return new Promise(resolve => {
        picker.onclose = () => { picker.replaceChildren(); picker.onclose = null; resolve(chosen); };
        picker.showModal(); search.focus();
      });
    }
    function relatedBlock(entryId, target) {
      if (!nodes.has(entryId) || isDeleted(entryId) || !nodes.has(target) || isDeleted(target)) return tr('节点不可用');
      if (identity(entryId) === identity(target)) return tr('同一节点');
      const links = draft?.entryId === entryId ? draft.values.related_ids : nodes.get(entryId).related_ids;
      return links.some(id => identity(id) === identity(target)) ? tr('已关联') : '';
    }
    // Use the same saved relationship field and edit history as a quick link.
    // Do not materialize, submit or discard an editor draft for a remote action.
    async function linkSaved(entryId,target,check) {
      const id=identity(entryId);
      if (draft || saving || hasCachedDraft(id) || relatedBlock(entryId,target))
        throw Error('Finish editing before linking these nodes.');
      const published=bases.get(id), current=recordFor(id);
      const state=published && resolve(published,current);
      if (!state || state.conflicts.includes('related_ids') || !equal(state.value.related_ids,nodes.get(id).related_ids))
        throw Error('Review the saved related nodes before linking.');
      const base={...published,...current?.base,related_ids:published.related_ids};
      const changes={...current?.changes,related_ids:[...state.value.related_ids,target]};
      if (equal(changes.related_ids,base.related_ids)) delete changes.related_ids;
      saving=true;
      try {
        const {record}=await store.saveNodeEdit(editRecord(id,base,changes,current),direct(id),
          saved=>recordEdit(id,current,saved),null,false,check);
        await store.flushEditHistory();
        refresh();
        return record.revision;
      } finally { saving=false; }
    }
    async function changeRelatedNode(entryId, removeId = null, copiedId = null) {
      if (saving || picker.onclose || !nodes.has(entryId) || isDeleted(entryId)) return;
      if (draft?.appendOnly || (!draft && cachedAdditions(identity(entryId))?.files?.length)) {
        notify(tr('请先保存或取消添加材料。')); return;
      }
      if (draft && draft.entryId !== entryId) {
        notify(tr('请先完成当前节点的编辑，再为其他节点添加关联。')); return;
      }
      if (copiedId !== null) {
        const reason = relatedBlock(entryId, copiedId);
        if (reason) { notify(reason); return; }
        // A context click does not select the card. Bind the editor to that exact entry.
        if (!draft && (selected !== entryId || content.dataset.nodeId !== entryId || !panel.getClientRects().length)) jumpTo(entryId);
      }
      if (selected !== entryId) return;
      const state = draft;
      const adding = removeId === null;
      const target = copiedId ?? (adding ? await chooseRelatedNode(entryId, state?.values.related_ids ?? nodes.get(entryId).related_ids) : removeId);
      if (!target || selected !== entryId || saving || draft !== state) return;
      const quick = !draft && !hasCachedDraft(identity(entryId));
      if (!draft) await open(entryId, {fromDetail: true});
      if (draft?.entryId !== entryId || draft.appendOnly || selected !== entryId || saving) return;
      const ids = draft.values.related_ids;
      if (adding) {
        if (relatedBlock(entryId, target)) {
          notify(tr('该节点已关联或不可用，请重新选择。')); return;
        }
        ids.push(target);
      } else {
        const index = ids.indexOf(target);
        if (index < 0) return;
        ids.splice(index, 1);
      }
      finishBox(); paint(); remember();
      document.getElementById('detail-related').open = true;
      if (quick) await save();
    }
    function focusFilePath(index) {
      if (content.dataset.detailTab!=='materials') document.getElementById('detail-tab-materials').click();
      const path = `related_files.${index}.path`;
      const element = content.querySelector(`#detail-sources [data-edit-path="${path}"]`);
      if (!element) return;
      activate(element,path);
      // The editor places the caret without scrolling. Reveal the new row,
      // prioritizing its input in a panel shorter than the row itself.
      element.closest('.source-card').scrollIntoView({block:'nearest'});
      activeBox?.box.scrollIntoView({block:'nearest'});
    }
    async function changeRelatedFiles(entryId, removeId = null, folder = false) {
      if (saving || pickingFiles || selected !== entryId) return;
      if (!draft && removeId !== null) return removeRelatedFile(entryId, removeId);
      if (!draft) await open(entryId, {fromDetail: true, appendOnly:true});
      if (saving || draft?.entryId !== entryId || selected !== entryId) return;
      const files = draft.values.related_files;
      const index = removeId === null ? files.length : files.findIndex(file => file.id === removeId);
      if (index === -1 || (draft.appendOnly && index < draft.initial.related_files.length)) return;
      finishBox();
      if (removeId === null) {
        if (files.length >= 1000) {
          if (draft.appendOnly && !additions(draft).length) draft=null;
          else paint();
          notify(tr('本节点的相关文件已达上限。'),{error:true}); return;
        }
        files.push(newFile('', folder));
      }
      else {
        files.splice(index, 1);
        if (draft.appendOnly && !additions(draft).length) {
          clearDraft(draft); draft=null; panel.classList.remove('inline-editing'); refresh(); return;
        }
      }
      paint(); remember();
      if (removeId !== null) document.getElementById('detail-sources').focus({preventScroll: true});
      else focusFilePath(index);
    }
    // A pasted manual link initially shares the original file binding. Give
    // only the edited side a fresh binding on path change or explicit rebind.
    // Work on saved values, not the draft, so a failed save remains editable.
    function independentFiles(state,values) {
      const selected=picks.get(state), ids=new Map();
      for (const file of values.related_files) {
        if (!manualFile(file) || file.kind==='folder') continue;
        const old=state.initial.related_files.find(r=>r.id===file.id);
        const choice=selected?.get(file.id);
        if (!old || (file.path===old.path && !(choice?.replace && choice.path===file.path))) continue;
        for (const other of nodes.values()) {
          if (other.reference_to || other.id===state.id || !(other.pasted || nodes.get(state.id)?.pasted)) continue;
          if (other.related_files?.some(r=>r.id===file.id)) {ids.set(file.id,newFile().id);break;}
        }
      }
      if (!ids.size) return selected;
      const tickets=new Map();
      for (const [key,value] of selected || []) tickets.set(ids.get(key)||key,value);
      const rewrite=value=>ResearchBranchTransfer.rewrite(value,ids,new Map());
      for (const key of fields) {
        if (key==='related_files') values[key]=values[key].map(r=>ids.has(r.id)?{...r,id:ids.get(r.id)}:r);
        else if (richField.test(key) || ['personal_findings','boundaries','process_flow'].includes(key)) values[key]=rewrite(values[key]);
        else if (key==='findings' || key==='next_actions') values[key]=values[key].map(r=>({...r,text:rewrite(r.text),
          ...(r.title ? {title:rewrite(r.title)} : {})}));
      }
      return tickets;
    }
    const failedNotices=new WeakMap();
    async function save(origin = null) {
      if(saving || pickingFiles)return false;
      if(!draft)return true;
      if (returnToCitation?.state === draft) { resumeCitation(); return false; }
      finishBox();
      const state=draft;
      const saveError = text => {
        feedback(text, 'error');
        if (origin) {
          failedNotices.set(state,text);
          notify(text, {error: true, origin});
        }
        return false;
      };
      const extra=state.appendOnly ? relatedFilesForSave(additions(state),[]) : null;
      const values=extra ? {...state.initial,related_files:[...state.initial.related_files,...extra]}
        : {...editedValues(state),related_files:relatedFilesForSave(state.values.related_files,state.initial.related_files)};
      const selections=extra ? picks.get(state) : independentFiles(state,values);
      const changed=fields.filter(k=>!equal(values[k],state.initial[k]));
      const rebindOnly=!changed.length&&!state.accepted.length;
      const reselected=values.related_files.some(f=>{
        const choice=selections?.get(f.id);
        return choice?.replace && choice.path===f.path;
      });
      if(rebindOnly&&!reselected){clearDraft(state);draft=null;panel.classList.remove('inline-editing');refresh();return true;}
      if(changed.includes('related_files')&&!validValue('related_files',values.related_files))return saveError(tr('尚未保存：请核对材料名称和路径。文件夹只能填本机路径，普通文件也可填 HTTP(S) 地址。'));
      if(changed.some(k=>!validValue(k,values[k])))return saveError(tr('尚未保存：标题不能为空，链接需为有效的 HTTP(S) 地址；文字不能超过输入框限制。'));
      const conflicts=[...resolve(state.base,state.record).conflicts,...(state.staleFields||[])];
      if(!extra && changed.some(k=>conflicts.includes(k)&&!state.accepted.includes(k)))return saveError(tr('尚未保存：请先核对有冲突的栏目，再选择采用项目内容或保留自己的内容。'));
      const base={...clone(state.base),...clone(state.record?.base||{})},changes=clone(state.record?.changes||{});
      for(const field of new Set([...changed,...state.accepted])){
        // Preserve the original list and its comparison base, including unresolved
        // project changes. Only the new IDs belong to this operation.
        if(extra && field==='related_files' && changes.related_files) {
          changes.related_files.push(...extra);
          continue;
        }
        base[field]=clone(state.base[field]);
        if(equal(values[field],base[field]))delete changes[field];else changes[field]=clone(values[field]);
      }
      const record=editRecord(state.id,base,changes,state.record);
      saving=true;edit.disabled=true;undo.disabled=true;cancelAdd.disabled=true;feedback(tr('正在保存…'),'saving');panel.classList.add('inline-saving');
      let committed = false;
      try{
        if (selections!==picks.get(state)) picks.get(state)?.clear();
        const {record: saved, refreshFailed} = await store.saveNodeEdit(record,state.expected,(saved)=>recordEdit(state.id,state.record,saved),selections,rebindOnly);
        committed = true;
        // A quick retry can finish before the previous seven-second error expires.
        const notice=document.querySelector('.action-notice[data-state="error"]');
        if (notice && notice.textContent===failedNotices.get(state)) {
          if (notice.matches(':popover-open')) notice.hidePopover();
          notice.hidden=true;
        }
        clearDraft(state,saved);
        draft=null;panel.classList.remove('inline-editing');
        await store.flushEditHistory();
        refresh();savedFeedback(tr('已保存。'), refreshFailed);return true;
      }catch(error){
        if (committed) {savedFeedback(tr('已保存。'), true);return true;}
        return saveError(error.name==='AbortError'?tr('已取消目录选择，草稿保留；可重试保存。'):tr`尚未保存：${String(error.message||error).replace(/[。.]+$/,'')}。草稿已保留。`);
      }
      finally{saving=false;panel.classList.remove('inline-saving');edit.disabled=false;cancelAdd.disabled=false;undo.disabled=!!draft||!recordFor(identity(selected))?.previous;}
    }
    async function undoLast() {
      if(saving||draft||!selected)return;
      const id=identity(selected),record=recordFor(id);if(!record?.previous)return;
      const previous=record.previous;
      saving=true;edit.disabled=true;undo.disabled=true;feedback(tr('正在撤销上次编辑…'),'saving');
      let committed = false;
      try{
        const {refreshFailed} = await store.saveNodeEdit({schema_version:2,kind:'node-edit',node_id:id,project_id:ownerOf(id),base:{...clone(bases.get(id)),...clone(previous.base)},changes:clone(previous.changes),previous:null},direct(id));
        committed = true;
        await markChangeUndone(row => row.kind === 'edit' && row.nodeId === id && row.project === ownerOf(id) && row.data.revision === record.revision);
        refresh();savedFeedback(tr('已撤销上次编辑。'), refreshFailed);
      }catch(error){if(committed)savedFeedback(tr('已撤销上次编辑。'),true);else feedback(tr`撤销未完成：${error.message}。原内容保留。`,'error');}
      finally{saving=false;edit.disabled=false;undo.disabled=!recordFor(id)?.previous;}
    }
    async function discard(event) {
      if(saving||!draft)return;
      const prompt=draft.appendOnly?tr('放弃本次新增的材料？'):tr('放弃尚未保存的修改？');
      if(dirty()&&!await globalThis.ResearchDismiss.confirm(prompt,globalThis.ResearchDismiss.anchor(event),tr('放弃草稿'),{removal:true}))return;
      clearDraft(draft);draft=null;activeBox=null;panel.classList.remove('inline-editing');refresh();
    }
    async function reread(event) {
      if(saving)return;
      if(dirty()&&!await globalThis.ResearchDismiss.confirm(tr('放弃当前草稿，重新读取已保存的内容？'),globalThis.ResearchDismiss.anchor(event),tr('重新读取'),{discardLabel:tr('放弃并重读')}))return;
      const entryId=selected,state=draft;
      try{if(!store.ready)await store.connect();else await store.refresh();
        if (draft!==state || selected!==entryId) return;
        if (state) clearDraft(state);
        draft=null;activeBox=null;panel.classList.remove('inline-editing');refresh();
        if (!state?.appendOnly) open(entryId);
      }catch(error){feedback(error.message,'error');}
    }
    const consume=e=>{e.preventDefault();e.stopImmediatePropagation();};
    const relatedMenu = '#node-context-menu:is([data-related-files],[data-related-nodes])';
    document.addEventListener('pointerdown',event=>{
      outside=null;if(!draft||event.button!==0||!event.isPrimary||panel.contains(event.target)||insert.contains(event.target)||event.target.closest('#material-readers,#personalization,#more-open,#node-address-menu,.copy-node-address,#node-paste-menu,.paste-node')||event.target.closest(relatedMenu)||document.querySelector('dialog[open]'))return;
      outside={x:event.clientX,y:event.clientY};consume(event);
    },true);
    document.addEventListener('click',event=>{
      const press=outside;outside=null;
      if(!draft||panel.contains(event.target)||document.querySelector('dialog[open]'))return;
      if(press&&Math.hypot(event.clientX-press.x,event.clientY-press.y)<8){consume(event);save(globalThis.ResearchDismiss.anchor(event));}
    },true);
    document.addEventListener('pointercancel',()=>outside=null,true);
    window.addEventListener('blur',()=>outside=null);
    window.addEventListener('keydown',event=>{
      if (event.target.closest?.('#material-readers')) return;
      if (event.key==='Escape' && event.target.closest?.('.material-name[aria-busy=true]')) return;
      if((event.key==='Escape' && event.target.closest?.("#personalization,#more-open")) || !draft||insert.open()||document.querySelector('dialog[open],#node-context-menu:not([hidden])'))return;
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){consume(event);save(globalThis.ResearchDismiss.anchor(event));}
      else if(event.key==='Escape'){consume(event);if(activeBox)finishBox();else discard(event);}
    },true);
    window.addEventListener('beforeunload',event=>{if(dirty()||saving){event.preventDefault();event.returnValue='';}});
    function legacyHistory(excluded) {
      return store.nodeEdits.filter(record => Object.keys(record.changes).length && !excluded.has(record.node_id)).map(record => ({
        id: `saved-edit-${record.node_id}`, kind: 'saved-edit', nodeId: record.node_id, project: record.project_id,
        date: record.updated_at, title: record.changes.title || record.base.title,
        description: Object.keys(record.changes).map(key => labels[key]).filter(Boolean).join('、')
      }));
    }
    return {attachNote:insert.attach,detachNote:insert.detachNote,refreshLanguage,rebase:(id,node)=>bases.set(id,baseSnapshot(node)),apply,open,prepareRename,mount,legacyHistory,changeRelatedNode,relatedBlock,linkSaved,changeRelatedFiles,canRemoveFile,applyRecordedEdit,busy:()=>saving||!!draft,save,recordFor,keepDetail:id=>!!draft&&draft.entryId===id,editing:()=>!!draft};
  }
  globalThis.ResearchNodeEditor={create,effectiveEdits,editMark,pendingEdit,valid,validValue,validNodeId,resolve,snapshot,relatedFileHref};
})();
