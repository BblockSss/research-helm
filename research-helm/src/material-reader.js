/* A reading surface, separate from node content, saved edits and assistant controls. */
(() => {
  'use strict';
  // After the final close, focus is back on the page. Repeated keydown events
  // from that same key press must not dismiss a draft, panel or full screen.
  let heldEscape=false;
  window.addEventListener('keydown',e=>{
    if (heldEscape && e.key==='Escape' && e.repeat) {
      e.preventDefault(); e.stopImmediatePropagation();
    }
  },true);
  window.addEventListener('keyup',e=>{ if (e.key==='Escape') heldEscape=false; },true);
  window.addEventListener('blur',()=>{ heldEscape=false; });
  const binary = /\.(?:pdf|docx?|xlsx?|pptx?|od[ptsg]|rtf|epub|mobi|pages|numbers|zip|7z|rar|gz|xz|bz2|tar|zst|exe|msi|dll|so|class|jar|pyc|woff2?|ttf|otf|db|sqlite3?|npy|npz|h5|mat|pkl|png|jpg|jpeg|webp|gif|tiff?|avif|bmp|ico|heic|psd|mp[34]|m4[av]|avi|mov|webm|wav|flac|ogg|mkv|p12|pfx|ppk)$/i;
  const refOf = s => s.manual ? 'manual:' + s.id : 'source:' + (s.tracking_id || s.id);
  function localURL(source) {
    if (source.kind === 'folder' || !source.href) return;
    try {
      const url = new URL(source.tracking_href || source.href, document.baseURI);
      if (url.protocol !== 'file:' || url.host || !/^\/[a-z]:\//i.test(url.pathname)) return;
      const path = decodeURIComponent(url.pathname);
      if (ResearchImages.mime(path) || !binary.test(path)) return path.toLowerCase();
    } catch (_) {}
  }

  // No raw HTML, autolinks, scriptable protocols or remote image requests.
  // Resolve against the file returned by the service, including after a move.
  function destination(raw, base, image) {
    try {
      const url = new URL(raw, base);
      if (!image && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
      const path = decodeURIComponent(url.pathname);
      if (url.protocol !== 'file:' || url.host || !/^\/[a-z]:\/[^:\\\x00-\x1f]+$/i.test(path)) return;
      if (image && (/^[/\\]|^[a-z][a-z0-9+.-]*:/i.test(raw) || !/\.(png|jpe?g|gif|webp|avif|bmp|svg|ico)$/i.test(path))) return;
      return url.href;
    } catch (_) {}
  }
  const parser = globalThis.markdownit?.({html:false, linkify:false, maxNesting:40});
  if (parser) {
    parser.use(ResearchMath.markdown);
    const renderImage = parser.renderer.rules.image;
    parser.renderer.rules.image = (tokens, index, options, env, renderer) => {
      const image = tokens[index], src = destination(image.attrGet('src'), env.href, true);
      if (!src) return parser.utils.escapeHtml(image.content || tr('已阻止外部图片'));
      image.attrSet('src', src);
      image.attrSet('class', 'overview-content-image');
      image.attrSet('decoding', 'async');
      image.attrSet('referrerpolicy', 'no-referrer');
      return renderImage(tokens,index,options,env,renderer);
    };
    parser.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
      const link = tokens[index], href = destination(link.attrGet('href'),env.href,false);
      if (!href) return '<a>';
      link.attrSet('href',href);
      link.attrSet('target','_blank');
      link.attrSet('rel','noopener noreferrer');
      return renderer.renderToken(tokens,index,options);
    };
  }
  function render(doc) {
    const article = document.createElement('article');
    if (doc.markdown && parser) {
      try {
        article.className = 'comment-answer-markdown';
        article.innerHTML = parser.render(doc.text, {href:doc.href});
        article.querySelectorAll('img.overview-content-image').forEach(ResearchImages.enablePreview);
        return article;
      } catch (_) { /* Retain the readable original. */ }
    }
    article.className = 'reader-plain';
    article.textContent = doc.text;
    return article;
  }
  function message(code) {
    switch (code) {
      case 'loading': return tr('正在读取材料…');
      case 'image_service': return tr('当前连接不支持图片预览。请点重试并允许打开本机程序。若仍无法预览，请在当前目录运行 SetupOrRepair.cmd 修复连接。');
      case 'image_size': return tr('图片超过 32 MiB，无法预览。请点击“浏览器打开”。');
      case 'image_type': return tr('无法显示这张图片。请检查图片格式和文件是否完整。');
      case 'size': return tr('文件超过 2 MiB，请用浏览器或 VS Code 打开。');
      case 'binary': return tr('此文件无法按文本预览。请用支持该格式的应用打开原文件。');
      case 'encoding': return tr('无法可靠识别编码，请用 VS Code 选择编码。');
      case 'sensitive': return tr('文件可能包含密钥，已停止预览。请在本机核对。');
      case 'old_project_path': return tr('项目路径已更改，无法核对原件。请重新选择当前文件或文件夹。');
      case 'project': return tr('项目文件夹未通过核验。请右键项目标签，选择“重新定位项目文件夹”。');
      case 'denied': return tr('材料未获授权或已解除关联，请核对读取权限和材料列表。');
      case 'identity': return tr('无法核对原文件身份，已停止读取。请核对材料路径和关联。');
      case 'missing': return tr('找不到原文件，请检查文件位置。');
      case 'busy': return tr('文件正在写入或暂时不可读，请稍后重试。');
      case 'unregistered': return tr('尚未获准预览。已保存的本地材料可点重试，在本机确认。');
      case 'cancelled': return tr('已取消本机确认，未新增预览权限。');
      case 'expired': return tr('文件选择已过期，请重新选择或再次保存并确认路径。');
      case 'launch': return tr('未收到本机材料服务的响应。请点重试并允许打开本机程序。尚未安装或已移动程序目录时，请在该目录运行一次 SetupOrRepair.cmd。');
      case 'empty': return tr('文件为空。');
      default: return tr('材料服务暂未连接。请点重试，按浏览器提示允许打开本机程序。');
    }
  }
  function create({store, lookup, actions}) {
    const scope = 'helm-reader:' + document.documentElement.dataset.workspaceId + ':' + location.pathname;
    const sizeKey = scope + ':size', sessionKey = scope + ':windows';
    const layer = document.createElement('div');
    layer.id = 'material-readers';
    document.body.append(layer);
    const editor = document.getElementById('comment-editor');
    const stack = [], names = new WeakMap();
    // Modal editors make the rest of the page inert. Keep the same windows
    // inside the editor while it is open. Other modals still take precedence.
    // A closed dialog has no layout and reports zero offsets. Save both axes
    // before it hides, including scrollable Markdown tables and code blocks.
    const offsets = new WeakMap();
    const remember = element => offsets.set(element,[element.scrollTop,element.scrollLeft]);
    const surfaces = w => [w.content,...w.content.querySelectorAll('pre,table,.katex-display')];
    layer.addEventListener('scroll',e=>{
      if (e.target.getClientRects().length) remember(e.target);
    },true);
    editor.addEventListener('beforetoggle',e=>{
      if (e.newState==='closed') stack.forEach(w=>surfaces(w).forEach(remember));
    });
    const port = () => {
      const host = editor.open ? editor : document.body;
      if (layer.parentElement===host) return;
      const entries=stack.map(w=>[w,surfaces(w)]);
      for (const [,elements] of entries) {
        for (const element of elements) if (element.getClientRects().length) remember(element);
      }
      if (host.moveBefore && layer.isConnected) host.moveBefore(layer,null);
      else host.append(layer);
      for (const [w,elements] of entries) {
        for (const element of elements) {
          const position=offsets.get(element);
          if (!position) continue;
          if (element===w.content) scroll(w,...position);
          else [element.scrollTop,element.scrollLeft]=position;
        }
      }
    };
    new MutationObserver(port).observe(editor,{attributes:true,attributeFilter:['open']});
    let previousFocus = null, checking = false, gesture = null;
    let preferred = {w:660,h:540};
    const valid = v => Number.isFinite(v) && Math.abs(v) < 100000;
    try {
      const size = JSON.parse(localStorage.getItem(sizeKey));
      if (valid(size?.w) && valid(size.h) && size.w>0 && size.h>0) preferred=size;
    } catch (_) {}
    const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
    function rect(win) {
      const width = innerWidth, height = innerHeight;
      if (win.max) return {x:0,y:0,w:width,h:height};
      const w = clamp(win.rect.w,300,width), h = clamp(win.rect.h,156,height);
      // Even when the window fills a short display it can be pulled aside.
      // Keep the close control and a strip of draggable title in reach.
      return {x:clamp(win.rect.x,Math.min(0,238-w),width-w),
        y:clamp(win.rect.y,0,win.rect.overhang ? Math.max(0,height-48) : height-h),w,h};
    }
    function layout(win) {
      const {x,y,w,h} = rect(win);
      Object.assign(win.box.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
      win.title.style.marginLeft=Math.max(0,-x)+'px';
      win.box.classList.toggle('reader-max',win.max);
    }
    function sync() {
      stack.forEach((w,i) => {
        w.box.style.zIndex = String(i+1);
        w.box.classList.toggle('reader-front',i===stack.length-1);
      });
      for (const name of document.querySelectorAll('.material-name')) {
        const path = names.get(name);
        if (!path) continue;
        name.setAttribute('aria-expanded',String(stack.some(w => w.paths.has(path))));
      }
    }
    function raise(win) {
      const i = stack.indexOf(win);
      if (i < 0 || i===stack.length-1) return;
      stack.splice(i,1); stack.push(win); sync();
    }
    function close(win, remember=true) {
      const index = stack.indexOf(win);
      if (index < 0) return;
      const active = win.box.contains(document.activeElement);
      if (remember) {
        preferred = {w:win.rect.w,h:win.rect.h};
        try { localStorage.setItem(sizeKey,JSON.stringify(preferred)); } catch (_) {}
      }
      if (gesture?.win === win) gesture=null;
      stack.splice(index,1);
      win.abort.abort(); win.box.remove(); sync();
      if (active) {
        const usable = previousFocus?.isConnected && previousFocus.getClientRects().length &&
          (!editor.open || editor.contains(previousFocus));
        const target = stack.at(-1)?.box || (usable ? previousFocus : editor.open ? editor.querySelector('textarea') :
          document.querySelector('#project-workspace:not([hidden]) #map-viewport') || document.getElementById('brand-home'));
        target?.focus({preventScroll:true});
      }
      if (!stack.length) previousFocus = null;
    }
    // Consume Esc before the page's document-level shortcuts.
    // A modal image preview handles its own Esc first.
    window.addEventListener('keydown',event => {
      if (pendingImage && event.key==='Escape' && !event.isComposing && event.target===pendingImage.name) {
        event.preventDefault(); event.stopImmediatePropagation();
        heldEscape=true;
        cancelImage();
        return;
      }
      const win = stack.find(w => w.box.contains(event.target));
      if (!win || event.isComposing || document.querySelector('#content-image-preview[open]')) return;
      if (event.key==='Escape') {
        event.preventDefault(); event.stopImmediatePropagation();
        heldEscape=true;
        if (!event.repeat) close(win);
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='s') {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    },true);
    layer.addEventListener('keydown',e => e.stopPropagation());
    function drag(win, handle, edge) {
      handle.addEventListener('pointerdown',e => {
        if (!e.isPrimary || e.button!==0 || win.max || e.target.closest('button')) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        gesture = {win,handle,edge,at:rect(win),id:e.pointerId,x:e.clientX,y:e.clientY};
      });
      handle.addEventListener('pointermove',e => {
        const g=gesture;
        if (g?.handle!==handle || g.id!==e.pointerId) return;
        const {x,y,w,h}=g.at, dx=e.clientX-g.x, dy=e.clientY-g.y;
        if (!edge) {
          win.rect.x=clamp(x+dx,Math.min(0,238-w),innerWidth-w);
          win.rect.y=clamp(y+dy,0,Math.max(0,innerHeight-48));
          win.rect.overhang=win.rect.y+h>innerHeight;
        } else {
          if (edge.includes('w')) {
            win.rect.x=clamp(x+dx,0,x+w-Math.min(w,300));
            win.rect.w=x+w-win.rect.x;
          }
          if (edge.includes('n')) {
            win.rect.y=clamp(y+dy,0,y+h-Math.min(h,156));
            win.rect.h=y+h-win.rect.y;
          }
          if (edge.includes('e')) win.rect.w=clamp(w+dx,300,innerWidth-x);
          if (edge.includes('s')) win.rect.h=clamp(h+dy,156,innerHeight-y);
        }
        layout(win);
      });
      handle.addEventListener('lostpointercapture',() => { if (gesture?.handle===handle) gesture=null; });
    }
    window.addEventListener('resize',() => stack.forEach(layout));
    function labels(w) {
      w.location.hidden=!w.actual;
      w.location.textContent=w.actual ? tr('原件当前位置')+' · '+w.actual : '';
      w.close.title = tr('关闭材料');
      w.close.setAttribute('aria-label',w.close.title);
      w.header.title = w.max ? tr('双击还原') : tr('拖动移动，双击最大化');
      w.reload.textContent = w.changed ? tr('文件已更新，刷新') : w.retry ? tr('重试') : tr('刷新');
      if (w.unavailable) {
        w.reload.textContent=tr('暂时无法核对，重试');
        w.reload.title=message(w.unavailable);
      } else w.reload.removeAttribute('title');
      w.reload.setAttribute('aria-disabled',String(w.loading));
      w.reload.classList.toggle('reader-changed',!!(w.changed || w.unavailable));
      if (w.note) w.note.textContent=message(w.code);
    }
    tr.onLanguage(() => stack.forEach(w=>{
      labels(w);
      if (w.note) w.box.querySelector('.source-open-actions')?.replaceWith(actions(w.source));
    }));
    function notice(w,code) {
      w.code=code;
      w.note=document.createElement('p');
      w.note.className='reader-message';
      w.note.setAttribute('role','status');
      w.content.replaceChildren(w.note);
      if (code!=='loading' && code!=='empty') w.content.append(actions(w.source));
      labels(w);
    }
    async function request(w,mode,interactive=false) {
      const allow=interactive && w.retry && w.source.manual && ['unregistered','cancelled'].includes(w.code);
      if (!store.ready && store.pendingRestore && globalThis.ResearchWorkspaceBridge) await store.restoring;
      if (w.abort.signal.aborted) throw 'offline';
      const root=await globalThis.ResearchMaterialConnect?.(store,interactive,mode);
      if (!root?.previewMaterial || w.abort.signal.aborted) throw 'offline';
      const {project,node,ref}=w;
      if (allow) {
        const granted=await root.material('allow',{project,node,ref,en:document.documentElement.lang==='en'});
        if (granted?.error) throw granted.error;
        if (w.abort.signal.aborted) throw 'offline';
      }
      const data=await root.previewMaterial({mode,project,node,ref},
        AbortSignal.any([w.abort.signal,AbortSignal.timeout(15000)]));
      if (w.abort.signal.aborted) throw 'offline';
      if (data?.error) throw data.error;
      if (!data?.id || !data.href || !data.stamp || (mode==='read' && typeof data.text!=='string')) throw 'offline';
      if (w.id && w.id!==data.id) throw 'identity';
      return data;
    }
    function scroll(w,top,left) {
      w.content.scrollTop=top; w.content.scrollLeft=left;
      // Local images may finish after layout. Stop correcting once the user reads on.
      const initial=w.content.scrollTop, initialLeft=w.content.scrollLeft;
      const pending=[...w.content.querySelectorAll('img')].filter(image=>!image.complete);
      if (pending.length) Promise.allSettled(pending.map(image=>image.decode())).then(()=>{
        if (w.content.isConnected && w.content.scrollTop===initial && w.content.scrollLeft===initialLeft) {
          w.content.scrollTop=top; w.content.scrollLeft=left;
        }
      });
    }
    function position(w) {
      // A loading or error message has no meaningful reading position. Keep
      // the tab's bookmark through multiple failures until the text returns.
      return w.resume || {top:w.content.scrollTop,left:w.content.scrollLeft};
    }
    async function load(w, saved, interactive=false) {
      if (w.loading) return;
      w.loading=true; w.unavailable=null;
      if (saved) w.resume={top:Number.isFinite(saved.top)?saved.top:0,left:Number.isFinite(saved.left)?saved.left:0};
      const reading=request(w,'read',interactive);
      if (!w.stamp) notice(w,'loading');
      labels(w);
      try {
        const data=await reading;
        if (w.abort.signal.aborted) return;
        const other=stack.find(item => item!==w && item.id===data.id);
        if (other) {
          other.paths.add(w.path);
          close(w,false);
          if (!saved) close(other);
          return;
        }
        const {top,left}=position(w);
        w.id=data.id; w.stamp=data.stamp; w.href=data.href;
        w.issue?.remove(); w.issue=null; w.resume=null;
        w.changed=false; w.retry=false; w.note=null;
        const actual=decodeURIComponent(new URL(data.href).pathname);
        w.actual=actual.toLowerCase()===w.path ? '' : actual.slice(1);
        w.title.title=actual.slice(1)+' · '+data.encoding;
        if (data.text.length) w.content.replaceChildren(render(data));
        else notice(w,'empty');
        scroll(w,top,left);
      } catch(error) {
        if (w.abort.signal.aborted) return;
        w.retry=true;
        const code=typeof error==='string' ? error : 'offline';
        if (w.stamp && revoked(code)) close(w,false);
        else if (!w.stamp) notice(w,code);
        else {
          w.changed=false;
          // Keep the previous document in place while reporting the failure.
          w.issue ||= document.createElement('div');
          w.issue.className='reader-issue';
          w.note=document.createElement('p');
          w.code=code; w.note.className='reader-message'; w.note.setAttribute('role','alert');
          w.issue.replaceChildren(w.note,actions(w.source));
          w.content.before(w.issue);
        }
      } finally {
        w.loading=false; labels(w);
      }
    }
    const revoked = code => ['denied','unregistered','identity','project','old_project_path'].includes(code);
    async function check() {
      if (checking || document.hidden || !stack.length) return;
      checking=true;
      try {
        for (const w of [...stack]) {
          if (!w.stamp || w.loading) continue;
          const stamp=w.stamp;
          let changed, unavailable;
          try {
            const stat=await request(w,'stat');
            changed=stat.stamp!==stamp || stat.href!==w.href;
          } catch (error) { unavailable=typeof error==='string' ? error : 'offline'; }
          if (w.stamp===stamp && !w.loading && !w.abort.signal.aborted && revoked(unavailable)) {
            close(w,false);
          } else if (w.stamp===stamp && !w.loading && !w.abort.signal.aborted && (changed || unavailable!==w.unavailable)) {
            w.unavailable=unavailable; w.changed=changed; labels(w);
          }
        }
      } finally {checking=false;}
    }
    setInterval(check,5000);
    window.addEventListener('focus',check);
    document.addEventListener('visibilitychange',check);

    function startingRect() {
      // Only choose the new window's origin. Do not rearrange existing ones.
      const axis=room=>{
        const center=Math.max(0,Math.round(room/2)), values=[center];
        for (let p=center+26; p<=room; p+=26) values.push(p);
        for (let p=center-26; p>=0; p-=26) values.push(p);
        return values;
      };
      const xs=axis(innerWidth-preferred.w), ys=axis(innerHeight-preferred.h);
      const occupied=new Set(stack.map(w=>{
        const {x,y}=rect(w);
        return Math.round(x)+','+Math.round(y);
      }));
      for (let i=0;i<=stack.length && i<xs.length*ys.length;i++) {
        const column=i%xs.length, x=xs[column], y=ys[(column+Math.floor(i/xs.length))%ys.length];
        if (!occupied.has(x+','+y)) return {...preferred,x,y};
      }
      return {...preferred,x:xs[stack.length%xs.length],y:ys[stack.length%ys.length]};
    }
    function open(source,project,node,trigger,saved,interactive=false) {
      const path=localURL(source);
      // A restored text window must never auto-open a picture.
      if (!path || ResearchImages.mime(path)) return;
      const existing=stack.find(win=>win.paths.has(path) && win.ref===refOf(source));
      if (existing) {
        if (!saved) close(existing);
        return;
      }
      const normal=saved && ['x','y','w','h'].every(k=>valid(saved.rect?.[k])) ? {...saved.rect} : startingRect();
      const box=document.createElement('section'), header=document.createElement('div'),
        title=document.createElement('strong'), reload=document.createElement('button'),
        exit=document.createElement('button'), content=document.createElement('div');
      const w={source,project,node,path,ref:refOf(source),paths:new Set([path]),abort:new AbortController(),
        box,header,title,reload,close:exit,content,rect:normal,max:!!saved?.max};
      box.className='material-reader'; box.tabIndex=-1;
      box.setAttribute('aria-label',source.title);
      header.className='reader-header';
      title.textContent=source.title;
      reload.type=exit.type='button';
      reload.className='reader-refresh'; exit.className='reader-close'; exit.textContent='×';
      content.className='reader-content'; content.tabIndex=0;
      header.append(title,reload,exit);
      w.location=document.createElement('div');
      w.location.className='reader-location';
      w.location.hidden=true;
      box.append(header,w.location,content);
      exit.addEventListener('click',()=>close(w));
      reload.addEventListener('click',e=>load(w,null,e.isTrusted));
      header.addEventListener('dblclick',e=>{
        if (e.target.closest('button')) return;
        w.max=!w.max; labels(w); layout(w);
      });
      drag(w,header,'');
      for (const edge of ['n','e','s','w','nw','ne','sw','se']) {
        const grip=document.createElement('div');
        grip.className='reader-grip'; grip.dataset.edge=edge;
        box.append(grip); drag(w,grip,edge);
      }
      box.addEventListener('pointerdown',e=>{
        if (document.activeElement!==document.body && !layer.contains(document.activeElement))
          previousFocus=document.activeElement;
        raise(w);
        if (!e.target.closest('button,a,[tabindex="0"]')) box.focus({preventScroll:true});
      },true);
      box.addEventListener('focusin',()=>raise(w));
      stack.push(w); layer.append(box); layout(w); sync();
      if (!saved) { previousFocus=trigger; box.focus({preventScroll:true}); }
      load(w,saved,interactive);
    }
    store.onMaterialBinding=refs=>{
      if (pendingImage && refs.includes(pendingImage.ref)) cancelImage();
      for (const w of [...stack]) if (refs.includes(w.ref)) close(w,false);
    };
    function syncTitles() {
      for (const w of [...stack]) {
        const source=lookup(w.project,w.node,w.ref);
        if (!source || localURL(source)!==w.path) { close(w,false); continue; }
        if (w.title.textContent===source.title) continue;
        w.source=source;
        w.title.textContent=source.title;
        w.box.setAttribute('aria-label',source.title);
      }
    }
    let pendingImage;
    function cancelImage() {
      if (!pendingImage) return;
      pendingImage.abort.abort();
      pendingImage.name.removeAttribute('aria-busy');
      pendingImage.name.style.removeProperty('cursor');
      pendingImage=null;
    }
    function imageAction(name,source,project,node,path) {
      name.setAttribute('aria-haspopup','dialog');
      let issue, code;
      // Use the same resolved reference and explicit retry/approval as text.
      // A picture has no floating window, saved position or background polling.
      async function activate(event) {
        if (pendingImage?.name===name) return;
        cancelImage();
        issue?.remove();
        name.focus({preventScroll:true});
        const w={name,source,project,node,ref:refOf(source),code,retry:!!code,abort:new AbortController()};
        pendingImage=w;
        name.setAttribute('aria-busy','true');
        name.style.cursor='progress';
        const current=()=>pendingImage===w && name.isConnected && document.activeElement===name &&
          name.getClientRects().length && !document.querySelector('dialog:modal') &&
          localURL(lookup(project,node,w.ref) || {})===path;
        try {
          const data=await request(w,'image',event.isTrusted);
          if (!current()) return;
          code=null;
          await ResearchImages.previewMaterial(data,name,current);
        } catch (error) {
          if (!current()) return;
          code=typeof error==='string' ? error : 'offline';
          issue=document.createElement('div');
          issue.className='reader-issue material-image-issue';
          const note=document.createElement('p');
          note.className='reader-message'; note.setAttribute('role','alert');
          note.textContent=message(code);
          const retry=document.createElement('button');
          retry.type='button'; retry.className='toolbar-button reader-refresh';
          retry.textContent=tr('重试');
          retry.dataset.browserInput='Click Retry in this tab to preview the local image.';
          retry.addEventListener('click',activate);
          issue.append(note,retry);
          name.parentElement.after(issue);
        } finally {
          if (pendingImage===w) cancelImage();
        }
      }
      return activate;
    }
    function decorate(name,source,project,node) {
      const path=localURL(source);
      if (!path) return;
      name.classList.add('material-name');
      name.tabIndex=0; name.setAttribute('role','button');
      let activate;
      if (ResearchImages.mime(path)) activate=imageAction(name,source,project,node,path);
      else {
        names.set(name,path);
        name.setAttribute('aria-expanded',String(stack.some(w=>w.paths.has(path))));
        activate=e=>open(source,project,node,name,null,e.isTrusted);
      }
      name.addEventListener('click',e=>{ e.stopPropagation(); activate(e); });
      name.addEventListener('keydown',e=>{
        if (e.key==='Enter' || e.key===' ') {
          e.preventDefault(); e.stopPropagation();
          if (!e.repeat) activate(e);
        }
      });
    }
    // Never serialize paths, contents, credentials or even titles. Only a reload
    // of this tab consumes the state. New tabs can inherit sessionStorage.
    window.addEventListener('pagehide',()=>{
      try {
        if (!stack.length) sessionStorage.removeItem(sessionKey);
        else sessionStorage.setItem(sessionKey,JSON.stringify(stack.map(w=>({
          project:w.project,node:w.node,ref:w.ref,rect:w.rect,max:w.max,
          ...position(w)
        }))));
      } catch (_) {}
    });
    async function restore() {
      let saved;
      try {
        saved=JSON.parse(sessionStorage.getItem(sessionKey));
        sessionStorage.removeItem(sessionKey);
      } catch (_) { return; }
      if (!Array.isArray(saved) || performance.getEntriesByType('navigation')[0]?.type!=='reload') return;
      await store.restoring.catch(()=>{});
      for (const row of saved) {
        if (!row || typeof row.ref!=='string') continue;
        const source=lookup(row.project,row.node,row.ref);
        if (source) open(source,row.project,row.node,null,row);
      }
    }
    return {decorate,restore,syncTitles,busy:()=>!!gesture};
  }
  globalThis.ResearchMaterialReader={create,refOf,localURL,message};
})();
