/* Work only with the local projection. The service resolves IDs and verifies scope again. */
(() => {
  'use strict';
  const D = ResearchDialogues;
  const pinIcon='<svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="M7 3h10v3l-2 1v5l4 3v1H5v-1l4-3V7L7 6Z"/><path d="M12 16v6"/></svg>';
  const labels = {node:'节点对话',project:'项目对话',other:'其他对话'};
  const errors = {
      'retired-scope':'此目标已停用，请重新选择节点或项目对话。', conflict:'对话名称有冲突，请重新命名后再试。',
      local:'无法保存待创建对话，请检查目录写入权限后重试。', reserved:'对话创建结果待核实，请重试原任务。',
      busy:'已占用，暂时无法发送', deleted:'原对话已删除，七天后复核。', moved:'节点已移出原对话范围，请重新选择。',
      removed:'目标已移除，请重新选择。', model:'所选模型当前不可用，请重新选择。', effort:'所选推理强度当前不可用，请重新选择。',
      unsupported:'请更新并重启 AI 服务后使用目标对话。', offline:'请先连接目录和 AI 服务。',
      stale:'对话、节点或服务已变化，请核对后重试。', approval:'审批设置已变化，请核对后重试。',
      uncertain:'无法核实新对话编号，未重复创建。请先在 Codex 中核对。',
      'not-persisted':'尚未核实对话已保存。请用相同名称重试。', name:'请输入 1 到 120 个字符的对话名称。'
  };
  const verification = Symbol('verification');
  const serviceLabels = new WeakMap();
  function refreshLanguage() {
    for (const link of document.querySelectorAll('.dialogue-service')) serviceLabels.get(link)?.();
  }
  const needsService = code => !Object.hasOwn(errors,code);
  function message(code, service=tr('服务')) {
    return needsService(code) ? tr('无法核对对话，请检查{}和关联后重试。',service) : tr(errors[code]);
  }
  const fail = code => Object.assign(new Error(message(code)),{routeError:code,[verification]:true});
  const serviceError = error => !!error?.[verification] && needsService(error.routeError);
  // Passive action notices do not take input. Send this one system message
  // to the interactive feedback area of the current dialog or page instead.
  const feedback = error => serviceError(error) ?
    {origin:null,renderFeedback:host=>showMessage(host,error.routeError)} : {};
  function batchFeedback(errors) {
    const system=errors.find(serviceError);
    if (!system) return {};
    return {renderFeedback(host) {
      const parts=new Set(errors.map(error=>serviceError(error)?system:error.message));
      const wrap=document.createElement('span');
      showMessage(wrap,system.routeError);
      host.replaceChildren();
      for (const part of parts) {
        if (host.hasChildNodes()) host.append(' ');
        host.append(part===system?wrap:String(part));
      }
    }};
  }
  function showMessage(host,code,format=text=>text) {
    if (!needsService(code)) { host.textContent=format(message(code)); return; }
    // Split only a built-in translation template, never a service response.
    const before=document.createTextNode(''), after=document.createTextNode('');
    const link=document.createElement('button');
    link.type='button';
    link.className='dialogue-service';
    link.dataset.connectionEntry='';
    const update=()=>{
      [before.data,after.data]=format(message(code,'{}')).split('{}');
      link.textContent=tr('服务');
    };
    serviceLabels.set(link,update);
    update();
    host.replaceChildren(before,link,after);
  }
  function showFailure(host,error,format=text=>text) {
    if (error[verification]) showMessage(host,error.routeError,format);
    else host.textContent=format(error.message);
  }
  function create({store,nodes,ownerOf,nodeAddress,el,button,notify,changed,activity}) {
    const page = crypto.randomUUID();
    const ctx = node => ({node,project:ownerOf(node),path:nodeAddress(node).map(n => n.id).filter(Boolean)});
    let view, directory, lastRead = Promise.resolve();
    const numbered = (kind,i) => tr(labels[kind]) + (document.documentElement.lang==='en'?' ':'') + String(i).padStart(2,'0');
    const auto = number => ({language:document.documentElement.lang==='en'?'en':'zh-CN',number});
    const rootTitle = project => D.projectTitle(nodes.get(project)?.title);
    const projectNumber = /^(?:项目对话|Project Conversation )([0-9]{2,16})(?:__.*)?$/;
    function label(row) {
      // Only locally pending names and the uncreated initial slot are suggestions.
      // A bound conversation always displays the service's last verified name.
      if (row.kind==='project') {
        if (row.pending && row.auto_name) return D.projectName(row.auto_name,rootTitle(row.project_id));
        if (!row.name && !row.thread_id) return D.projectName(auto(1),rootTitle(row.project_id));
      }
      return row.name || numbered('project',1);
    }
    function catalog(node) {
      const cat=D.catalogue(store.ready && store.directory === directory ? view : null,ctx(node));
      const projects=cat.groups[1];
      if (projects.length<2) return cat;
      // A title change can collide with a manually named conversation. Only
      // block the suggestion. Keep the selected ID and the event log intact.
      return {...cat,issue(target) {
        const problem=cat.issue(target);
        if (problem || target?.kind!=='project') return problem;
        const row=cat.lookup(target);
        if (row.thread_id || !(row.pending ? row.auto_name : !row.name && row.id.startsWith('initial:'))) return '';
        const name=label(row);
        return projects.some(other=>other!==row && label(other)===name && !cat.issue(other))?'conflict':'';
      }};
    }
    function refresh() {
      lastRead=lastRead.catch(()=>{}).then(readView);
      return lastRead;
    }
    // One observation per connected service and effective, saved root title.
    // A failed request does not turn subsequent heartbeat reads into retries.
    let connection=null;
    function nameService(status) {
      const caps=status?.capabilities;
      if (!store.ready || !status?.instance_id || caps?.project_dialogue_names!==true ||
          caps.dialogue_targets!==true || caps.dialogue_workspace!==D.workspace()) {
        connection=null;
      } else if (connection?.dir!==store.directory || connection?.instance!==status.instance_id) {
        connection={dir:store.directory,instance:status.instance_id,titles:new Map(),waiting:new Set()};
      }
    }
    function checkProjects(dir,bindings) {
      const state=connection;
      if (!state || state.dir!==dir || store.loadedDirectory!==dir) return;
      const candidates=new Map();
      for (const row of bindings) {
        const project=row.project_id;
        if (row.kind!=='project' || !row.thread_id || row.pending || row.invalid || row.deleted_at!=null ||
            row.auto_name===false || (!row.auto_name && !projectNumber.test(row.name)) || ownerOf(project)!==project) continue;
        const current=rootTitle(project);
        if (!current || state.titles.get(project)===current) continue;
        candidates.set(project, candidates.get(project) || !row.auto_name || row.name!==D.projectName(row.auto_name,current));
      }
      for (const [project,needsCheck] of candidates) {
        const current=rootTitle(project);
        if (needsCheck || state.titles.has(project)) state.waiting.add(project);
        state.titles.set(project,current);
      }
      if (!state.busy && state.waiting.size) followProjects(state);
    }
    async function followProjects(state) {
      state.busy=true;
      let incomplete=false;
      const active=()=>connection===state && store.ready && store.directory===state.dir;
      for (const project of state.waiting) {
        if (!active()) { state.busy=false; return; }
        state.waiting.delete(project);
        if (ownerOf(project)!==project || !rootTitle(project)) continue;
        try {
          const result=await operation(project,'project-name',null,null,null,state.instance);
          if (result.skipped || result.failed) incomplete=true;
        } catch (_) { incomplete=true; }
      }
      state.busy=false;
      if (incomplete && active()) notify(tr('部分项目对话名称暂未同步，请稍后核对。'),{error:true});
    }
    async function readView() {
      if (!store.ready) { connection=null; return; }
      const dir = store.directory;
      const drafts = await D.pending(store);
      const pins = await store.dialoguePins(D.workspace()).catch(()=>dir===directory ? view?.pins || [] : []);
      const next = await store.agentRead('agent-settings','dialogues.json');
      if (dir !== store.directory || !store.ready) throw fail('stale');
      if (next && (next.workspace_id !== D.workspace() || !Array.isArray(next.bindings) || next.schema_version !== 1))
        throw fail('workspace');
      if (dir === directory && view?.revision!=null && (!next || next.revision < view.revision)) throw fail('stale');
      const bindings=[...(next?.bindings || [])];
      for (const row of drafts) {
        const state=next?.local_targets?.[row.id];
        if (state==='bound' || bindings.some(item=>item.id===row.id)) continue;
        row.reserved=state==='reserved';
        bindings.push(row);
      }
      const merged={schema_version:1,workspace_id:D.workspace(),revision:next?.revision,bindings,pins};
      checkProjects(dir,bindings);
      if (dir===directory && JSON.stringify(view)===JSON.stringify(merged)) return;
      directory=dir;
      view=merged;
      changed();
    }
    function title(row) {
      if (!row) return tr('未关联的任务');
      if (row.kind === 'once') return tr('新对话（仅本次）');
      if (row.legacy || row.kind==='branch') return row.name || tr('已停用的对话');
      if (row.kind === 'other') return tr('新对话（仅本次）') + ' · ' + row.thread_id.slice(0,8);
      return label(row) + (row.pending ? ' · '+tr('待创建') : '');
    }
    function suggestion(kind,node) {
      const names = new Set(catalog(node).all.filter(row => row.kind === kind &&
        (kind === 'project' ? row.project_id === ownerOf(node) : row.node_id === node)).map(label));
      let i = 1;
      if (kind==='project') {
        // Reserve numbers used by earlier labels, including unsuffixed ones.
        const used=new Set([...names].map(name=>Number(projectNumber.exec(name)?.[1])));
        while (used.has(i)) i++;
        const meta=auto(i);
        return {name:D.projectName(meta,rootTitle(ownerOf(node))),meta};
      }
      while (names.has(numbered(kind,i))) i++;
      return {name:numbered(kind,i)};
    }
    const suggested=(kind,node)=>suggestion(kind,node).name;
    const retries = new Map();
    async function operation(node, action, scope = null, row = null, name = null, instance = null, autoName=false) {
      const dir = store.directory;
      if (!store.ready || !dir) throw fail('offline');
      const follow=action==='project-name';
      if (!follow && action!=='sync' && !D.kinds.includes(scope)) throw fail('retired-scope');
      const body = {workspace_id:D.workspace(),action,project_id:ownerOf(node),node_id:node,scope,
        binding_id:row?.id ?? null,name,previous_name:row?.name ?? null};
      const retryKey = 'helm.dialogue:' + JSON.stringify(body);
      let token = retries.get(retryKey);
      try { token ||= sessionStorage.getItem(retryKey); } catch (_) {}
      const live = await store.agentRead(null,'agent-service.json');
      const age = Date.now()/1000-live?.heartbeat;
      const online=live?.state==='ready' && age>=0 && age<12;
      if (!store.ready || dir!==store.directory) throw fail('stale');
      if (row?.pending || (action==='create' && !online && !instance)) {
        // Never turn an unacknowledged online operation into another offline target.
        if (token) throw fail('uncertain');
        const commit=async()=>{
          await refresh();
          if (!store.ready || dir!==store.directory) throw fail('stale');
          if (row) {
            const current=catalog(node).lookup(row);
            if (!current?.pending || current.event!==row.event || current.conflict!==row.conflict) throw fail('stale');
            if (current.reserved) throw fail('reserved');
          }
          const {id,op}=await D.append(store,ctx(node),action,scope,row,name,autoName);
          await refresh();
          if (!store.ready || dir!==store.directory) throw fail('stale');
          const current=catalog(node).lookup({kind:scope,id});
          if (current?.conflict) throw fail('conflict');
          if (action==='remove' ? current : current?.event!==op || current.reserved) throw fail('stale');
          return current;
        };
        try { return await (navigator.locks ? navigator.locks.request('helm.pending:'+D.workspace(),commit) : commit()); }
        catch(error) { throw error.routeError ? error : fail('local'); }
      }
      if (!online) throw fail('offline');
      if (live.capabilities?.dialogue_targets !== true ||
          (D.local(row?.id) && live.capabilities.local_targets!==true)) throw fail('unsupported');
      if ((instance && live.instance_id !== instance) || live.capabilities.dialogue_workspace !== D.workspace()) throw fail('stale');
      if (follow && (node!==body.project_id || live.capabilities.project_dialogue_names!==true)) throw fail('unsupported');
      if (action==='create' && scope==='project' && live.capabilities.project_dialogue_names===true)
        body.auto_name=autoName;
      if (action !== 'sync' && !follow) {
        token ||= crypto.randomUUID();
        retries.set(retryKey,token);
        try { sessionStorage.setItem(retryKey,token); } catch (_) {}
      }
      const request = {...body,schema_version:1,kind:'dialogue',id:crypto.randomUUID(),operation_id:token || crypto.randomUUID(),
        page_id:page,service_instance:live.instance_id,created_at:new Date().toISOString()};
      await store.saveDialogue(request,dir);
      const end = Date.now()+60000;
      while (Date.now() < end && dir === store.directory && store.ready) {
        await new Promise(resolve=>setTimeout(resolve,250));
        const result = await store.readOperation('session-results',request.id+'.json');
        if (!result) continue;
        if (dir !== store.directory || result.kind !== 'dialogue-result' || result.id !== request.id ||
            result.page_id !== page || result.operation_id !== request.operation_id ||
            result.service_instance !== live.instance_id) throw fail('stale');
        if (result.status === 'starting') continue;
        if (result.status !== 'done') throw fail(result.error);
        await refresh();
        if (follow) return result;
        const bound = catalog(node).all.find(v=>v.id === result.binding_id);
        if ((action === 'create' || action === 'rename') && (!bound || bound.kind !== scope ||
            !bound.thread_id || (row && bound.id !== row.id))) throw fail('stale');
        retries.delete(retryKey);
        try { sessionStorage.removeItem(retryKey); } catch (_) {}
        return bound;
      }
      throw fail('unverified');
    }
    async function initial(user) {
      const dir = store.directory;
      await refresh();
      const saved = await D.preference(store,ctx(user.nodeId));
      if (dir !== store.directory) throw fail('stale');
      return catalog(user.nodeId).preferred(saved);
    }
    // Both surfaces commit the requested state for this exact key. Background
    // changes may update a row but must not turn a late Pin into an Unpin.
    async function savePin(node,row,enabled,dir,active) {
      await refresh();
      const cat=catalog(node);
      if (!active() || store.directory!==dir || cat.issue(row) ||
          !cat.groups.flat().some(r=>D.same(row,r))) throw fail('stale');
      await store.dialoguePins(D.workspace(),{id:row.id,enabled});
      if (store.directory===dir) await refresh();
    }
    const pinError=error=>error.routeError?error.message:tr('置顶设置未保存，请检查目录写入权限后重试。');
    function pinButton(row,enabled,action) {
      const label=enabled?tr('取消置顶'):tr('置顶');
      const pin=button('','dialogue-pin',event=>{
        event.preventDefault();
        event.stopPropagation();
        action();
      });
      pin.title=label;
      pin.setAttribute('aria-label',label+' · '+title(row));
      pin.setAttribute('aria-pressed',String(enabled));
      pin.innerHTML=pinIcon;
      return pin;
    }
    function visiblePins(cat) {
      if (!store.ready || directory!==store.directory) return [];
      const rows=new Map(cat.groups.flat().map(row=>[row.id,row]));
      return (view?.pins || []).filter(id=>rows.has(id) && !cat.issue(rows.get(id)));
    }
    // Both surfaces use the saved pin order within each scope. Equal ranks
    // preserve the existing recent-task order, frozen while the picker is open.
    function pinRank(ids) {
      const ranks=new Map(ids.map((id,i)=>[id,i]));
      return row=>ranks.get(row?.id) ?? ids.length;
    }
    function ordered(cat,node) {
      const latest=new Map(), project=ownerOf(node);
      for (const record of store.records) {
        if (record.kind!=='request' || record.deleted || record.project_id!==project) continue;
        const row=D.classify(record,store.resultFor(record),cat);
        if (!row || !D.kinds.includes(row.kind) ||
            (row.kind==='node' && store.nodeIdentity(record.node_id)!==node)) continue;
        latest.set(row.id,Math.max(latest.get(row.id) ?? -Infinity,created(record.created_at)));
      }
      const age=row=>latest.get(row.id) ?? -Infinity;
      return cat.groups.map(rows=>rows.slice().sort((a,b)=>age(b)-age(a)));
    }
    function picker(user,editor,change,availability) {
      const node = user.nodeId;
      const root = el('div','dialogue-picker'), panel = el('div','dialogue-panel');
      const name = el('strong'), warning = el('div','dialogue-warning');
      let opening=false;
      const toggle = button('','dialogue-toggle',async () => {
        if (opening || pinBusy) return;
        if (panel.hidden && store.ready) {
          opening=true;
          try {
            // A different page may have saved a task without producing a receipt.
            await store.loading;
            await store.refresh();
            await refresh();
            pinned=visiblePins(catalog(node));
          } catch (_) {
            if (active()) warning.textContent=message('stale');
            return;
          } finally { opening=false; }
          if (!active()) return;
        }
        panel.hidden = !panel.hidden;
        frozen=null;
        render();
        if (!panel.hidden) synchronize();
      });
      const selection=el('span','dialogue-selection dialogue-line');
      selection.append(name);
      toggle.append(el('span','',tr('目标对话')),selection,el('span','','⌄'));
      panel.hidden = true;
      warning.setAttribute('role','status');
      root.append(toggle,panel,warning);
      const expanded = new Set();
      let issue = '', editing = null, pop = null, syncing = false, lastSync = 0, shown = null;
      const active = () => editor.open && root.isConnected;
      function update() {
        root.inert = !!user.targetBusy || !!user.targetPending;
        change();
      }
      async function synchronize() {
        if (syncing || !store.ready || user.targetBusy) return;
        syncing = true;
        lastSync = Date.now();
        try {
          await refresh();
          if (active() && catalog(node).groups.some(rows=>rows.some(row=>row.thread_id))) await operation(node,'sync');
        } catch (_) { /* Unavailable metadata never means deletion. */ }
        finally { syncing=false; if (active()) redraw(); }
      }
      // Sort a copy once per opening. Keep the actual controls in place when
      // the catalogue changes so a pointer or keyboard action retains its ID.
      let frozen=null;
      function refreshActivity() {
        if (!activity || !root.isConnected) return;
        const cat=catalog(node), snapshot=activity(cat);
        function updateStatus(host,row) {
          let badge=host.querySelector('.dialogue-activity');
          const state=row?.id && !cat.issue(row) && snapshot?.get(row.id);
          const labels=[state?.running && tr('执行中'),state?.queued && tr('排队中')].filter(Boolean);
          const busy=state?.busy && tr('对话被占用');
          if (!labels.length && !busy) { badge?.remove();return; }
          if (!badge) {
            badge=el('em','dialogue-activity');
            host.firstChild.after(badge);
          }
          const en=document.documentElement.lang==='en';
          const start=(en?' (':'（')+labels.join(' · ')+(busy && labels.length?' · ':'');
          const end=en?')':'）';
          if (badge.textContent===start+(busy||'')+end) return;
          if (busy) badge.replaceChildren(start,el('b','queue-occupied',busy),end);
          else badge.textContent=start+end;
        }
        updateStatus(selection,cat.lookup(user.target));
        if (!panel.hidden) for (const card of panel.querySelectorAll('.dialogue-row[data-kind]')) {
          updateStatus(card.querySelector('.dialogue-line'),cat.lookup({kind:card.dataset.kind,id:card.dataset.binding}));
        }
      }
      function updateHeader(cat) {
        const current=cat.lookup(user.target);
        const problem=user.target && cat.issue(user.target);
        if (problem==='conflict' && issue==='conflict') issue='';
        user.targetUnavailable=!!problem;
        availability?.();
        name.textContent=current && current.kind!=='branch' ? title(current) : tr('请选择目标对话');
        name.title=name.textContent;
        toggle.setAttribute('aria-expanded',String(!panel.hidden));
        if (user.target) {
          toggle.dataset.binding=user.target.id || 'once';
          toggle.dataset.kind=user.target.kind;
        } else {
          delete toggle.dataset.binding;
          delete toggle.dataset.kind;
        }
        if (problem) showMessage(warning,problem);
        else warning.textContent='';
      }
      function rowHint(choose,hint) {
        const holder=choose.closest('.dialogue-choice');
        const prior=(holder || choose).querySelector('small');
        if (prior && hint && prior.textContent===message(hint)) return;
        if (holder) holder.replaceWith(choose);
        prior?.remove();
        if (!hint) return;
        const small=el('small',hint==='reserved'?'':'dialogue-warning');
        showMessage(small,hint);
        if (needsService(hint)) {
          // A disabled target must not disable the adjacent connection link.
          const group=el('div','dialogue-choice');
          choose.replaceWith(group);
          group.append(choose,small);
        } else choose.append(small);
      }
      function updateRows(cat) {
        for (const card of panel.querySelectorAll('.dialogue-row')) {
          const kind=card.dataset.kind;
          if (!kind) continue;
          const target={kind,id:card.dataset.binding};
          const current=cat.lookup(target);
          const problem=cat.issue(target);
          const choose=card.querySelector('.dialogue-choose');
          const label=choose.querySelector('.dialogue-line').firstChild;
          const hint=problem || (current?.reserved?'reserved':D.same(current,user.target)?issue:'');
          const small=card.querySelector('small');
          // A reservation may arrive with no label change. Keep its original
          // slot on both transitions, including when the warning disappears.
          if (problem==='conflict') card.style.removeProperty('height');
          else if (card.offsetHeight && (!current || title(current)!==label.textContent ||
              (hint?message(hint):'')!==(small?.textContent || '')))
            card.style.height=card.offsetHeight+'px';
          choose.disabled=!!problem;
          const pin=card.querySelector('.dialogue-pin');
          pin.disabled=!!problem;
          if (current) pin.setAttribute('aria-label',pin.title+' · '+title(current));
          card.querySelector('.dialogue-more').disabled=!current || !!current.reserved;
          if (current) {
            const text=title(current);
            label.textContent=text;
            card.querySelector('.dialogue-more').setAttribute('aria-label',tr('更多操作')+' · '+text);
          }
          choose.title=label.textContent+' · '+(current?.thread_id || target.id);
          if (hint) choose.title+=' · '+message(hint);
          rowHint(choose,hint);
          card.classList.toggle('unavailable',!!problem);
        }
      }
      function redraw(force=false) {
        if (user.targetBusy) return;
        if (force || shown !== view) {
          const cat=catalog(node);
          shown=view;
          updateHeader(cat);
          if (!panel.hidden) updateRows(cat);
          refreshActivity();
        }
        if (editing || pop) return;
        if (!panel.hidden && !document.hidden && Date.now()-lastSync>60000) synchronize();
      }
      function dismiss(event) {
        if (pop) { pop.remove(); pop=null; return true; }
        if (editing) {
          if (event?.type==='click' && !editing.retry) { if (!editing.composing) confirmName(); }
          else { editing=null; render(); }
          return true;
        }
        return false;
      }
      function contextMenu(event,row,card) {
        event.preventDefault();
        if (editing || user.targetBusy) return;
        dismiss();
        pop = el('div','dialogue-menu');
        pop.dataset.binding=row.id;
        pop.dataset.kind=row.kind;
        pop.setAttribute('role','menu');
        const rename = button(tr('重命名'),'',()=>{ dismiss(); begin(row.kind,row); });
        rename.disabled = !!row.deleted_at || !!row.invalid;
        const remove = button(tr('移除'),'',async () => {
          dismiss();
          if (await ResearchDismiss.confirm(tr('仅移除舰桥关联，保留 Codex 对话、历史任务和答复。'),null,tr('移除'),{removal:true}))
            await submit(row.kind,row,null);
        });
        if (row.reserved) rename.disabled=remove.disabled=true;
        const pin=button(pinned.includes(row.id)?tr('取消置顶'):tr('置顶'),'dialogue-menu-pin',()=>{
          dismiss(); togglePin(row);
        });
        pin.disabled=!!catalog(node).issue(row);
        pop.append(rename,pin,remove);
        root.append(pop);
        const rect = card.getBoundingClientRect();
        const x = event.type === 'contextmenu' ? event.clientX : rect.right-pop.offsetWidth;
        const y = event.type === 'contextmenu' ? event.clientY : rect.bottom;
        pop.style.left = Math.max(4, Math.min(x,innerWidth-pop.offsetWidth-4))+'px';
        pop.style.top = Math.max(4, Math.min(y,innerHeight-pop.offsetHeight-4))+'px';
        (rename.disabled ? remove : rename).focus({preventScroll:true});
      }
      let swallow=false;
      function outside(event) {
        if (event.type==='click' && swallow) { swallow=false; event.preventDefault(); event.stopImmediatePropagation(); return; }
        if (event.type==='pointerdown') swallow=false;
        if (pop && !pop.contains(event.target)) dismiss();
        if (!editing || event.target === editing.input) return;
        event.preventDefault(); event.stopImmediatePropagation();
        swallow=true;
        if (!editing.composing) { if (editing.retry) dismiss(); else confirmName(); }
      }
      editor.addEventListener('pointerdown',outside,true);
      editor.addEventListener('click',outside,true);
      function dispose() {
        editor.removeEventListener('pointerdown',outside,true);
        editor.removeEventListener('click',outside,true);
        editor.removeEventListener('close',dispose);
        root.remove();
      }
      editor.addEventListener('close',dispose,{once:true});
      function begin(kind,row=null,previous=null,retryAuto=false) {
        if (editing || user.targetBusy) return;
        const input = el('input','dialogue-name');
        input.maxLength = 120;
        const proposal = !row && previous===null ? suggestion(kind,node) : null;
        input.value = previous ?? (row ? label(row) : proposal.name);
        input.setAttribute('aria-label',tr(labels[kind]));
        const box = el('div','');
        box.append(input);
        ResearchFields.required(input);
        editing={kind,row,input,box,retry:previous!==null,original:input.value,meta:proposal?.meta || retryAuto};
        input.addEventListener('input',()=>{ if (editing?.input===input) editing.meta=false; });
        if (row) expanded.add(kind);
        input.addEventListener('compositionstart',()=>{ if (editing?.input===input) editing.composing=true; });
        input.addEventListener('compositionend',()=>{ if (editing?.input===input) editing.composing=false; });
        input.onkeydown=event=>{
          if (event.isComposing || event.keyCode===229 || editing?.composing) return;
          if (event.key==='Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
            event.stopPropagation(); event.preventDefault();
            (warning.querySelector('.dialogue-service') || document.getElementById('connection-open')).focus();
            return;
          }
          if (event.key === 'Escape' || event.key === 'Enter') {
            event.stopPropagation(); event.preventDefault();
            if (event.key === 'Escape') dismiss(); else confirmName();
          }
        };
        input.onblur=event=>{
          if (editing?.input===input && !editing.composing && !editing.retry && !ResearchConnection.owns(event.relatedTarget)) confirmName();
        };
        render();
        if (ResearchConnection.owns(document.activeElement)) ResearchConnection.returnTo(input);
        else { input.focus(); input.select(); }
      }
      function confirmName() {
        if (!editing) return;
        const {kind,row,input} = editing, value = input.value.trim();
        if (!ResearchFields.check(input)) return;
        if (/[\x00-\x1f\x7f]/.test(value)) {
          warning.textContent = message('name'); input.focus(); return;
        }
        const meta=editing.original===input.value && editing.meta;
        editing=null;
        if (row && !row.conflict && label(row) === value) { render(); return; }
        submit(kind,row,value,meta);
      }
      async function submit(kind,row,value,meta=false) {
        user.targetBusy=true; issue=''; update(); root.inert=true;
        warning.textContent = tr('正在核对对话…');
        const before = user.target;
        try {
          const result = await operation(node,value === null ? 'remove' : row ? 'rename' : 'create',kind,row,value,null,meta);
          if (!active()) return;
          if (!row) {
            user.target=D.targetOf(result); expanded.add(kind);
            frozen?.[D.kinds.indexOf(kind)].push(result);
          } else if (value===null && frozen) {
            const index=D.kinds.indexOf(kind);
            frozen[index]=frozen[index].filter(old=>old.id!==row.id);
          }
          if (!D.same(before,user.target)) user.targetChanged=true;
          render();
        } catch(error) {
          if (!active()) return;
          render();
          if (value && (!row || catalog(node).lookup(row))) {
            user.targetBusy=false; root.inert=false;
            begin(kind,row,value,meta);
          }
          showFailure(warning,error);
        } finally { user.targetBusy=false; if (active()) update(); }
      }
      function select(row) {
        if (editing || user.targetBusy || catalog(node).issue(row)) return;
        user.target=D.targetOf(row); user.targetChanged=true; issue='';
        render(); update();
      }
      let pinned=[],pinBusy=false;
      async function togglePin(row) {
        if (pinBusy || user.targetBusy || editing) return;
        pinBusy=user.targetBusy=true;
        availability?.();
        try {
          const dir=store.directory;
          const enabled=!pinned.includes(row.id);
          await savePin(node,row,enabled,dir,active);
          if (!active() || store.directory!==dir) return;
          pinned=pinned.filter(id=>id!==row.id);
          if (enabled) pinned.push(row.id);
          render(row);
          const pin=panel.querySelector('[data-binding="'+CSS.escape(row.id)+'"] .dialogue-pin');
          pin?.focus({preventScroll:true});
          pin?.scrollIntoView({block:'nearest'});
        } catch (error) {
          if (active()) {
            if (error[verification]) showFailure(warning,error);
            else warning.textContent=pinError(error);
          }
        } finally {
          user.targetBusy=pinBusy=false;
          if (active()) availability?.();
        }
      }
      function pinControl(row,cat) {
        const pin=pinButton(row,pinned.includes(row.id),()=>togglePin(row));
        pin.disabled=!!cat.issue(row);
        return pin;
      }
      function card(row,cat) {
        if (editing && editing.row?.id && editing.row.id === row.id) return editing.box;
        row=cat.lookup(row) || row;
        const item=el('div','dialogue-row'), selected=D.same(row,user.target);
        const problem=cat.issue(row) || (selected && issue);
        item.dataset.binding=row.id || 'once';
        item.classList.toggle('selected',selected);
        const choose=button('','dialogue-choose',()=>select(row));
        const line=el('span','dialogue-line');
        line.append(el('span','',title(row)));
        choose.append(line);
        choose.title=title(row)+(row.id ? ' · '+(row.thread_id || row.id) : '');
        choose.setAttribute('aria-pressed',String(selected));
        choose.disabled=!!cat.issue(row);
        item.append(choose);
        rowHint(choose,problem || (row.reserved?'reserved':''));
        if (row.id) {
          item.dataset.kind=row.kind;
          item.append(pinControl(row,cat));
          const more=button('…','dialogue-more',e=>{const live=catalog(node).lookup(row);if(live)contextMenu(e,live,item);});
          more.disabled=!cat.lookup(row) || !!row.reserved;
          more.setAttribute('aria-label',tr('更多操作')+' · '+title(row));
          item.addEventListener('contextmenu',e=>{const live=catalog(node).lookup(row);if(live)contextMenu(e,live,item);});
          item.append(more);
        }
        return item;
      }
      function render(reveal=null) {
        shown=view;
        const cat=catalog(node);
        updateHeader(cat);
        if (panel.hidden) { frozen=null; refreshActivity();return; }
        frozen ||= ordered(cat,node);
        const scroll=panel.scrollTop;
        panel.replaceChildren();
        const rank=pinRank(pinned);
        frozen.forEach((groupRows,index)=>{
          const kind=D.kinds[index];
          const rows=groupRows.slice().sort((a,b)=>rank(a)-rank(b));
          const group=el('section','dialogue-group');
          group.dataset.scope=kind;
          const head=el('div','dialogue-heading',tr(labels[kind]));
          const add=button('+','dialogue-add',()=>begin(kind));
          add.setAttribute('aria-label',tr('新建')+' · '+tr(labels[kind]));
          head.append(add);
          const grid=el('div','dialogue-grid');
          const selected=rows.findIndex(row=>D.same(row,user.target));
          const preview=rows.slice(0,5);
          if (selected>=5) preview[4]=rows[selected];
          if (reveal?.kind===kind && !preview.some(row=>D.same(row,reveal))) expanded.add(kind);
          const visible=expanded.has(kind) ? rows : preview;
          for (const row of visible) grid.append(card(row,cat));
          if (editing?.kind===kind && !editing.row) grid.append(editing.box);
          group.append(head,grid);
          if (rows.length>5) group.append(button(expanded.has(kind)?tr('收起'):tr('展开全部')+' · '+rows.length,
            'dialogue-expand',()=>{ if (expanded.has(kind)) expanded.delete(kind); else expanded.add(kind); render(); }));
          panel.append(group);
        });
        const once=el('div','dialogue-once'), grid=el('div','dialogue-grid');
        grid.append(card(D.once,cat));
        once.append(grid);
        panel.append(once);
        refreshActivity();
        panel.scrollTop=scroll;
      }
      function report(code) {
        issue=code; panel.hidden=false; lastSync=Date.now();
        render();
        const target=panel.querySelector('.selected');
        if (!target) showMessage(warning,code);
        (target || toggle).scrollIntoView({block:'nearest'});
      }
      render();
      return {root,render,redraw,refreshActivity,report,dismiss,dispose,clearIssue:()=>{ if (issue) { issue=''; render(); } }};
    }
    // Only an original task timestamp can move a conversation up. Ignore
    // missing or malformed dates, including days normalized by Date.parse.
    function created(value) {
      const date=typeof value==='string' && /^(\d{4}-\d\d-\d\d)(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?$/.exec(value);
      if (!date) return -Infinity;
      const time=Date.parse(value);
      return Number.isFinite(time) && new Date(date[1]).toISOString().startsWith(date[1]) ? time : -Infinity;
    }
    const detailPinWrites=new Set();
    function mountDetailPin(heading,node,row,enabled) {
      const dir=store.directory;
      const pin=pinButton(row,enabled,async()=>{
        if (!pin.isConnected || detailPinWrites.has(row.id)) return;
        detailPinWrites.add(row.id);
        try {
          await savePin(node,row,!enabled,dir,()=>true);
          // Focus and the scroll anchor follow the same heading on redraw.
        } catch (error) { notify(pinError(error),{error:true,origin:pin}); }
        finally { detailPinWrites.delete(row.id); }
      });
      heading.classList.add('dialogue-detail-heading');
      pin.classList.add('dialogue-detail-pin');
      heading.append(pin);
    }
    function sections(node,group) {
      const owner=store.nodeIdentity(node.id), cat=catalog(owner), buckets=new Map();
      // Shared order, independent content: only this node contributes cards or counts.
      const ranked=ordered(cat,owner).flat();
      const order=new Map(ranked.map((row,i)=>[row.id,i]));
      const pins=visiblePins(cat), rank=pinRank(pins);
      for (const row of ranked) if (row.kind==='project')
        buckets.set(row.id,{row,states:[[],[],[]],latest:-Infinity,rank:order.get(row.id)});
      const original=new Map(store.records.map((record,i)=>[record,i]));
      for (const archived of [false,true]) {
        for (const record of store.list({nodeId:node.id,kind:'request',archived})) {
          const result=store.resultFor(record), row=D.classify(record,result,cat);
          const key=row?.id || 'unbound';
          if (!buckets.has(key)) buckets.set(key,{row,states:[[],[],[]],latest:-Infinity,rank:Infinity});
          const bucket=buckets.get(key);
          bucket.latest=Math.max(bucket.latest,created(record.created_at));
          // Ties follow the catalogue, or the original record order for one-off chats.
          bucket.rank=Math.min(bucket.rank,order.get(key) ?? (cat.all.length + original.get(record)));
          bucket.states[archived?2:result?.status==='blocked'?1:0].push(record);
        }
      }
      const result=[];
      function layer(key,text,count,open) {
        const block=el('details','comment-group dialogue-level');
        block.dataset.commentGroup=key; block.open=open;
        block.append(el('summary','',text+' · '+count));
        return block;
      }
      for (const kind of [...D.kinds,'other']) {
        const members=[...buckets.values()].filter(v=>(v.row?.kind || 'other')===kind)
          .sort((a,b)=>rank(a.row)-rank(b.row) ||
            (kind==='other' ? b.latest-a.latest || a.rank-b.rank : a.rank-b.rank));
        if (!members.length) continue;
        const count=v=>v.states.reduce((n,s)=>s.length+n,0);
        const scope=layer('scope:'+kind,tr(labels[kind]),members.reduce((n,v)=>n+count(v),0),kind!=='project');
        for (const v of members) {
          const key='conversation:'+(v.row?.id || 'unbound');
          const total=count(v);
          const block=total ? layer(key,title(v.row),total,true) : el('div','comment-group dialogue-level dialogue-empty');
          if (!total) {
            block.dataset.commentGroup=key;
            block.append(el('span','',title(v.row)+' · 0'));
          }
          if (order.has(v.row?.id) && kind!=='other' && !cat.issue(v.row))
            mountDetailPin(block.firstChild,owner,v.row,pins.includes(v.row.id));
          if (v.row?.thread_id) block.firstChild.title=v.row.thread_id;
          if (total) v.states.forEach((records,index)=>{
            const status=group([tr('待处理'),tr('已中断'),tr('已处理')][index],records,false,index===2,node.id);
            status.dataset.commentGroup=key+':'+index;
            status.dataset.taskStatus=['pending','blocked','done'][index];
            block.append(status);
          });
          scope.append(block);
        }
        result.push(scope);
      }
      return result.length ? result : [el('p','comment-help',tr('暂无记录。'))];
    }
    const loaded=()=>store.ready && store.directory===directory;
    return {refresh,catalog,ctx,initial,operation,picker,suggested,sections,loaded,nameService};
  }
  globalThis.ResearchDialogueUI={create,message,fail,showFailure,refreshLanguage,feedback,batchFeedback};
})();
