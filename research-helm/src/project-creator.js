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
      for(const [field,label] of [['title',tr('项目名称')],['intro',tr('简介（可选）')]]) {
        const caption=el('label','comment-field-label',label);caption.htmlFor=`new-project-${field}`;
        const input=el(field==='title'?'input':'textarea',field==='title'?'node-title-input':'comment-body');
        input.id=caption.htmlFor;input.value=draft[field];input.maxLength=field==='title'?120:4000;
        if(field==='title')input.required=true;else input.rows=4;
        input.addEventListener('input',remember);body.append(caption,input);
      }
      body.append(el('p','comment-help',tr('创建后打开独立脑图，可继续添加节点和子分支。同时按标准建立研究文件夹、项目规范及状态记录；不需要预先准备研究文件。')));
      const footer=el('div','dialog-footer'),state=el('p','comment-save-state',tr('填写项目名称后即可创建。'));state.id='new-project-state';state.setAttribute('role','status');
      const submit=el('button','comment-primary',tr('创建项目'));submit.id='create-project-save';submit.type='submit';submit.setAttribute('form',body.id);
      footer.append(state,submit);dialog.append(header,body,footer);
      body.addEventListener('submit',event=>{event.preventDefault();commit();});
      dialog.showModal();document.getElementById('new-project-title').focus();
    }
    async function commit() {
      if(!draft||saving)return;
      remember();
      if(!draft.title.trim()||draft.title.length>120||draft.intro.length>4000){feedback(tr('项目名称不能为空且最多 120 字；简介最多 4000 字。'),'error');return;}
      saving=true;submitting=true;dialog.querySelectorAll('input,textarea,button').forEach(e=>e.disabled=true);feedback(tr('正在创建…'),'saving');
      try {
        if(!store.ready)await store.connect();
        const service = await store.operationService('project_create');
        const next={schema_version:1,kind:'project-create',id:crypto.randomUUID(),service_instance:service.instance_id,
          project_id:draft.project_id,ui_language:document.documentElement.lang,title:draft.title.trim(),intro:draft.intro,created_at:draft.created_at};
        localStorage.setItem(pendingKey,JSON.stringify(next));
        try{await store.saveProjectRequest(next);}
        catch(error){
          const committed=await store.agentRead(store.requestFolder(next),`${next.id}.json`).catch(()=>null);
          if(JSON.stringify(committed)!==JSON.stringify(next)){localStorage.removeItem(pendingKey);throw error;}
        }
        request=next;feedback(tr('创建请求已保存，正在等待本机服务建立项目…'),'saving');
      } catch(error){
        saving=false;feedback(tr`${error.name==='AbortError'?tr('已取消目录选择'):error.message}；草稿保留。`,'error');
      } finally{submitting=false;if(!request)dialog.querySelectorAll('input,textarea,button').forEach(e=>e.disabled=false);}
      await poll();
    }
    async function poll() {
      if(!store.ready||polling||submitting)return;
      polling=true;
      try {
        if(!request){try{request=JSON.parse(localStorage.getItem(pendingKey)||'null');}catch(_){} }
        if(!request)return;
        if(!/^[a-z0-9-]{8,80}$/i.test(request.id)||request.kind!=='project-create'){request=null;localStorage.removeItem(pendingKey);return;}
        if(!draft){open();saving=true;dialog.querySelectorAll('input,textarea,button').forEach(e=>e.disabled=true);}
        const result=await store.agentRead('project-results',`${request.id}.json`);
        if(!result){
          if(!await store.agentRead(store.requestFolder(request),`${request.id}.json`))throw new Error(tr('上次创建请求没有完整保存，请重新创建'));
          if (request.service_instance?.startsWith('basic-') && store.basicFailures && !store.basicOnline())
            feedback(tr('创建请求已保存，基础服务暂不可用。') + store.recoveryHint,'error');
          else feedback(tr('创建请求已保存，等待本机服务处理；服务空闲后会继续。'),'saving');
          return;
        }
        if(result.id!==request.id||!['done','failed'].includes(result.status))throw new Error(tr('创建回执无效'));
        if(result.status==='failed')throw new Error(tr.service(result.message)||tr('创建未完成'));
        if(result.project_id!==request.project_id)throw new Error(tr('创建回执与项目不匹配'));
        localStorage.removeItem(pendingKey);try{sessionStorage.removeItem(key);}catch(_){}
        const id=request.project_id;request=null;draft=null;saving=false;dialog.close();
        notify(tr('项目已创建，正在打开新脑图。'));refreshPage(id);
      } catch(error){
        // A transient read failure must not authorize a duplicate submission.
        const result=request&&await store.agentRead('project-results',`${request.id}.json`).catch(()=>null);
        const exists=request&&await store.agentRead(store.requestFolder(request),`${request.id}.json`).catch(()=>true);
        if(result?.status==='failed'||!exists){request=null;localStorage.removeItem(pendingKey);saving=false;dialog.querySelectorAll('input,textarea,button').forEach(e=>e.disabled=false);}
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
