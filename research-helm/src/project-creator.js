/* Project creation UI; persistence is supplied by the workbench. */
(() => {
  'use strict';
  function create({store,notify,refreshPage,restoreFocus}) {
    const el=(tag,cls,text)=>{const e=document.createElement(tag);e.className=cls;if(text!==undefined)e.textContent=text;return e;};
    const dialog=el('dialog','comment-dialog node-editor');dialog.id='new-project-dialog';dialog.setAttribute('aria-labelledby','new-project-heading');
    document.body.append(dialog);
    const key='research-atlas-new-project-draft-v1';
    let draft=null,saving=false,request=null,polling=false,submitting=false;
    const pendingKey='research-atlas-project-create-pending-v1';
    const forgetPending=entry=>{
      if(JSON.parse(localStorage.getItem(pendingKey)||'null')?.id===entry.id)localStorage.removeItem(pendingKey);
    };
    const feedback=(message,state='unsaved')=>{const e=document.getElementById('new-project-state');e.textContent=message;e.dataset.state=state;};
    function remember() {
      draft.title=document.getElementById('new-project-title').value;
      draft.intro=document.getElementById('new-project-intro').value;
      try{sessionStorage.setItem(key,JSON.stringify(draft));draft.cached=true;}catch(_){draft.cached=false;}
      feedback(draft.cached?tr('尚未创建；关闭后可继续填写。'):tr('尚未创建；浏览器未能暂存草稿。'));
    }
    async function close(event) {
      if(saving&&!request)return;
      if(request){dialog.close();restoreFocus();return;}
      if(draft&&!draft.cached&&(draft.title||draft.intro)&&!await globalThis.ResearchDismiss.confirm(
        tr('草稿无法暂存，关闭会丢失文字。仍要关闭？'),globalThis.ResearchDismiss.anchor(event),tr('关闭编辑'),{discardLabel:tr('放弃并关闭')}))return;
      dialog.close();draft=null;restoreFocus();
    }
    function open() {
      if(saving){if(!dialog.open)dialog.showModal();return;}
      let cached;try{cached=JSON.parse(sessionStorage.getItem(key));}catch(_){}
      if(request)cached=request;
      draft=cached&&/^project-[0-9a-f-]{36}$/i.test(cached.project_id)&&typeof cached.title==='string'&&typeof cached.intro==='string'
        ? {...cached,cached:true} : {project_id:`project-${crypto.randomUUID()}`,title:'',intro:'',created_at:new Date().toISOString(),cached:true};
      dialog.replaceChildren();
      const header=el('div','comment-dialog-header'),heading=el('h2','',tr('新建项目'));heading.id='new-project-heading';header.append(heading);
      const body=el('form','dialog-body');body.id='new-project-form';body.noValidate=true;
      for(const [field,label] of [['title',tr('项目名称')],['intro',tr('简介')]]) {
        const caption=el('label','comment-field-label',label);caption.htmlFor=`new-project-${field}`;
        const input=el(field==='title'?'input':'textarea',field==='title'?'node-title-input':'comment-body');
        input.id=caption.htmlFor;input.value=draft[field];input.maxLength=field==='title'?120:4000;
        if(field==='title')ResearchFields.required(input,caption);else input.rows=4;
        input.addEventListener('input',remember);body.append(caption,input);
      }
      body.append(el('p','comment-help',tr('创建后打开独立脑图，可继续添加节点和子分支。同时按标准建立研究文件夹、项目规范及状态记录；不需要预先准备研究文件。')));
      const footer=el('div','dialog-footer'),state=el('p','comment-save-state');state.id='new-project-state';state.setAttribute('role','status');
      const submit=el('button','comment-primary',tr('创建项目'));submit.id='create-project-save';submit.type='submit';submit.setAttribute('form',body.id);
      const reconnect=el('button','comment-primary',tr('重新连接基础服务'));
      reconnect.type='button';reconnect.id='create-project-reconnect';reconnect.hidden=true;
      reconnect.addEventListener('click',async()=>{
        if(!request||submitting)return;
        submitting=true;reconnect.disabled=true;feedback(tr('正在核对原请求…'),'saving');
        try {
          if(!store.ready)await store.connect();
          await store.requireBasic();
        } catch(error){feedback(error.message,'error');return;}
        finally{submitting=false;reconnect.disabled=false;}
        await poll();
      });
      footer.append(state,reconnect,submit);dialog.append(header,body,footer);
      body.addEventListener('submit',event=>{event.preventDefault();commit();});
      dialog.showModal();document.getElementById('new-project-title').focus();
    }
    async function commit() {
      if(!draft||saving||request)return;
      if(!ResearchFields.check(document.getElementById('new-project-title')))return;
      remember();
      if(draft.title.length>120||draft.intro.length>4000){feedback(tr('项目名称不能为空且最多 120 字；简介最多 4000 字。'),'error');return;}
      saving=true;submitting=true;dialog.querySelectorAll('input,textarea,button').forEach(e=>e.disabled=true);feedback(tr('正在创建…'),'saving');
      try {
        if(!store.ready)await store.connect();
        const service = await store.operationService('project_create');
        const next={schema_version:1,kind:'project-create',id:crypto.randomUUID(),service_instance:service.instance_id,
          project_id:draft.project_id,ui_language:document.documentElement.lang,title:draft.title.trim(),intro:draft.intro,created_at:draft.created_at};
        const submit=async()=>{
          // A reload or another tab can get here before the first receipt poll.
          // Never replace a pending ID, even after a slow service start.
          if(localStorage.getItem(pendingKey))throw Error(tr('请求结果尚未确认，请核对原请求。'));
          localStorage.setItem(pendingKey,JSON.stringify(next));
          try{await store.saveProjectRequest(next);}
          catch(error){
            const committed=await store.readOperation(store.requestFolder(next),`${next.id}.json`).catch(()=>undefined);
            if(committed===null){forgetPending(next);throw error;}
            // An interrupted read leaves this ID pending. Never resend on a missing reply.
            if(committed===undefined){
              request=next;feedback(tr('请求结果尚未确认，请核对原请求。'),'error');return;
            }
          }
          request=next;feedback(tr('创建请求已保存，正在等待本机服务建立项目…'),'saving');
        };
        if(navigator.locks)await navigator.locks.request(pendingKey,submit);
        else await submit();
      } catch(error){
        saving=false;feedback(tr`${error.name==='AbortError'?tr('已取消目录选择'):error.message.replace(/[。.；;]+\s*$/,'')}；草稿保留。`,'error');
      } finally{submitting=false;if(!request)dialog.querySelectorAll('input,textarea,button').forEach(e=>e.disabled=false);}
      await poll();
    }
    async function poll() {
      if(!store.ready||polling||submitting)return;
      polling=true;
      try {
        if(!request){
          try{
            if(!localStorage.getItem(pendingKey))return;
            const restore=()=>JSON.parse(localStorage.getItem(pendingKey)||'null');
            const pending=navigator.locks?await navigator.locks.request(pendingKey,restore):restore();
            // A receipt from another tab must not close a different draft.
            if(pending&&draft&&draft.project_id!==pending.project_id)return;
            request=pending;
          }catch(_){return;}
        }
        if(!request)return;
        if(!/^[a-z0-9-]{8,80}$/i.test(request.id)||request.kind!=='project-create'){forgetPending(request);request=null;return;}
        if(!draft)open();
        saving=true;
        dialog.querySelectorAll('input,textarea,#create-project-save').forEach(e=>e.disabled=true);
        const reconnect=document.getElementById('create-project-reconnect');
        const offline=Boolean(request.service_instance?.startsWith('basic-')&&!store.basicOnline());
        reconnect.hidden=!offline;reconnect.disabled=!offline;
        document.getElementById('create-project-save').hidden=offline;
        const result=await store.agentRead('project-results',`${request.id}.json`);
        if(!result){
          if(!await store.readOperation(store.requestFolder(request),`${request.id}.json`))throw new Error(tr('上次创建请求没有完整保存，请重新创建'));
          if (offline) feedback(tr('请求结果尚未确认，请重新连接基础服务以核对原请求。'),'error');
          else feedback(tr('创建请求已保存，等待本机服务处理；服务空闲后会继续。'),'saving');
          return;
        }
        if(result.id!==request.id||!['done','failed'].includes(result.status))throw new Error(tr('创建回执无效'));
        if(result.status==='failed')throw new Error(tr.service(result.message, 'project-create')||tr('创建未完成'));
        if(result.project_id!==request.project_id)throw new Error(tr('创建回执与项目不匹配'));
        forgetPending(request);
        try{if(JSON.parse(sessionStorage.getItem(key))?.project_id===request.project_id)sessionStorage.removeItem(key);}catch(_){}
        const id=request.project_id;request=null;draft=null;saving=false;dialog.close();
        notify(tr('项目已创建，正在打开新脑图。'));refreshPage(id);
      } catch(error){
        // A transient read failure must not authorize a duplicate submission.
        const result=request&&await store.readOperation('project-results',`${request.id}.json`).catch(()=>undefined);
        const exists=request&&await store.readOperation(store.requestFolder(request),`${request.id}.json`).catch(()=>true);
        if(request&&((result?.id===request.id&&result.status==='failed')||(result===null&&exists===null))){
          forgetPending(request);request=null;saving=false;
          document.getElementById('create-project-reconnect').hidden=true;
          document.getElementById('create-project-save').hidden=false;
          dialog.querySelectorAll('input,textarea,button').forEach(e=>e.disabled=false);
        }
        if(dialog.open)feedback(error.message,'error');else notify(error.message,{error:true});
      } finally{polling=false;}
    }
    setInterval(poll,1500);

    globalThis.ResearchDismiss.bind(dialog,close);
    dialog.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();commit();}});
    window.addEventListener('beforeunload',event=>{if(saving||(draft&&!draft.cached&&(draft.title||draft.intro))){event.preventDefault();event.returnValue='';}});
    return {open,busy:()=>saving};
  }
  globalThis.ResearchProjectCreator={create};
})();
