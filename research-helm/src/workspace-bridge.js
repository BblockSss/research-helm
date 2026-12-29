/* The launcher opens the real file: page. Only this tab gets a short-lived local connection. */
(() => {
  'use strict';
  if (location.protocol !== 'file:') return;
  const key = 'helm.workspace:' + location.pathname;
  const prefix = '#workspace=';
  let credentials;
  if (location.hash.startsWith(prefix)) {
    credentials = location.hash.slice(prefix.length).split('&')[0];
    history.replaceState(history.state, '', location.href.split('#')[0]);
  } else {
    try { credentials = sessionStorage.getItem(key); } catch (_) {}
  }
  // Limited sessions are delivered only to this exact page. Neither can be
  // used for workspace access. Only a material session survives a tab reload.
  globalThis.ResearchStorageConnect = (signal, request) => limited('storage',signal,request);
  async function limited(kind, signal, request) {
    const id = crypto.randomUUID(), event = 'helm-' + kind + '-' + id;
    const url = new URL('local/' + kind + '-' + id + '.js', location.href);
    const deadline = Date.now() + (kind==='materials' ? 12000 : 30000);
    let session, script, launch;
    const receive = e => {
      if (e.target === window && typeof e.detail === 'string') session = forSession(e.detail,kind==='materials'?materialKey:key);
    };
    window.addEventListener(event, receive);
    try {
      if (request) {
        if (!await request.check() || signal.aborted) throw Error(tr('目录连接已变化，请重新连接核对。'));
        await request.start(id);
      } else {
        launch = document.createElement('iframe');
        launch.hidden = true;
        launch.src = document.documentElement.dataset.workspaceScheme + '://' + kind + '/' + id;
        document.body.append(launch);
      }
      while (!signal.aborted && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 350));
        if (signal.aborted) break;
        if (request && (!await request.check() || signal.aborted)) break;
        script?.remove();
        script = document.createElement('script');
        script.src = url.href;
        await new Promise(resolve => {
          const timer = setTimeout(resolve, 1200);
          script.onload = script.onerror = () => { clearTimeout(timer); resolve(); };
          document.head.append(script);
        });
        if (session && !signal.aborted) {
          if (kind==='materials') return session;
          const probe = new AbortController();
          const cancel = () => probe.abort();
          const timer = setTimeout(cancel, Math.max(1,deadline-Date.now()));
          signal.addEventListener('abort', cancel);
          try {
            const root = await session.open(probe.signal);
            if ((request && !await request.check()) || probe.signal.aborted) break;
            return {storage:root.storage.bind(root), ping:() => root.queryPermission()};
          } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
          }
        }
      }
      if (kind==='materials') throw 'launch';
      throw Error(tr('未连接到存储服务。请重试，并允许浏览器打开本机程序。'));
    } finally {
      window.removeEventListener(event, receive);
      script?.remove();
      launch?.remove();
    }
  }
  const initial = forSession(credentials);
  if (initial) globalThis.ResearchWorkspaceBridge = initial;

  const materialKey = 'helm.materials:' + location.pathname;
  let session, connecting;
  const imageReaders = new WeakSet(), justLaunched = new WeakSet();
  let imageReader, openingImageReader;
  try { session = forSession(sessionStorage.getItem(materialKey),materialKey); } catch (_) {}
  async function available(root) {
    try {
      const info=await root?.material('info',{},AbortSignal.timeout(1800));
      if (info?.version!==1 || info.workspace!==document.documentElement.dataset.workspaceId) return false;
      if (info.image===true) imageReaders.add(root);
      else imageReaders.delete(root);
      return true;
    } catch (_) { return false; }
  }
  async function connect(store, interactive) {
    const root = store.ready && store.overviewRoot;
    // A picker may have issued one-time evidence while the main directory
    // was still restoring. Stay with its service until that session expires.
    if (session) {
      const saved = session;
      const existing = await saved.open(AbortSignal.timeout(1800)).catch(()=>null);
      if (existing && await available(existing)) return existing;
      // A reload can cancel the probe on the old page. Replace its stored
      // capability only after an explicit reconnect has succeeded.
      if (session===saved) session=null;
    }
    if (root?.launcher && await available(root)) return root;
    if (!interactive) throw 'offline';
    const fresh = await limited('materials',AbortSignal.timeout(13000));
    const entry = await fresh.open(AbortSignal.timeout(1800));
    if (!await available(entry)) throw 'offline';
    justLaunched.add(entry);
    fresh.remember();
    session = fresh;
    return entry;
  }
  // A running directory bridge can predate image support. Only an explicit
  // image activation may open another limited session. Keep picker tickets,
  // text windows and the saved directory connection on their original service.
  async function imageConnection(root, interactive) {
    if (imageReaders.has(root)) return root;
    if (imageReader && await available(imageReader) && imageReaders.has(imageReader)) return imageReader;
    if (!interactive || justLaunched.has(root)) throw 'image_service';
    if (!openingImageReader) openingImageReader = (async () => {
      try {
        const fresh = await limited('materials', AbortSignal.timeout(13000));
        const entry = await fresh.open(AbortSignal.timeout(1800));
        if (await available(entry) && imageReaders.has(entry)) return imageReader = entry;
      } catch (_) { /* Report the missing capability, not a file access denial. */ }
      throw 'image_service';
    })().finally(()=>{ openingImageReader=null; });
    return openingImageReader;
  }
  globalThis.ResearchMaterialConnect = (store, interactive=false, mode) => {
    // Timers and automatic restoration must never trigger a protocol prompt.
    const connection = connecting || (interactive
      ? connecting=connect(store,true).finally(()=>{connecting=null;})
      : connect(store,false));
    return mode==='image' ? connection.then(root=>imageConnection(root,interactive)) : connection;
  };

  function forSession(credentials, storageKey=key) {
    const match = /^(\d{1,5})\.([0-9a-f]{64})$/.exec(credentials || '');
    if (!match) return;
    const endpoint = 'http://127.0.0.1:' + match[1] + '/workspace';
    // Edge can cancel a pending POST during reload while the old document
    // is still visible. Only classify transport failures, never HTTP denials,
    // workspace errors, malformed JSON or unrelated initialization exceptions.
    const interrupted = new WeakSet();
    function transportFailure(error) {
      if (['TypeError','NetworkError','AbortError','TimeoutError'].includes(error?.name)) interrupted.add(error);
      throw error;
    }
    // Match the directory service's limit on the complete POST body.
    const MiB = 1024 ** 2, limit = 128 * MiB;
    const page = decodeURIComponent(location.pathname.split('/').at(-1));
    const isPage = parts => parts.length === 1 && parts[0] === page;
    const requestHeader = (op, parts) => JSON.stringify([match[2], op, parts]) + '\n';
    let lastSize;
    function reportSize(bytes) {
      if (lastSize === bytes) return;
      lastSize = bytes;
      globalThis.ResearchWorkspaceBridge.onPageSize?.({
        bytes, near: bytes >= 100 * MiB, over: bytes > limit
      });
    }
    async function call(op, parts, payload = '', signal) {
      const body = new Blob([requestHeader(op, parts), payload], {type:'text/plain'});
      const pageWrite = op === 'write' && isPage(parts);
      if (body.size > limit) {
        if (pageWrite) reportSize(body.size);
        throw new DOMException(pageWrite
          ? tr('网页同步请求超过 128 MiB，原网页未覆盖。请在舰桥目录运行构建脚本重建网页。')
          : tr('本次写入超过本机服务的 128 MiB 上限，请减少内容后重试。'), 'RequestTooLargeError');
      }
      const response = await fetch(endpoint, {
        method:'POST', body,
        credentials:'omit', cache:'no-store', redirect:'error', referrerPolicy:'no-referrer',
        signal:signal || AbortSignal.timeout(op === 'storage' ? 90000 : 30000)
      }).catch(transportFailure);
      if (!response.ok) {
        const error = Error(tr('本机目录服务不可用，请在「连接状态」中重新连接当前目录。'));
        if (op === 'storage' && (response.status === 401 || response.status === 403)) error.storageDisconnected = true;
        throw error;
      }
      const error = response.headers.get('X-Workspace-Error');
      if (error) throw new DOMException(tr('工作区文件操作失败：') + parts.join('/'), error);
      if (pageWrite) reportSize(body.size);
      return (op === 'read' ? response.blob() : response.json()).catch(transportFailure);
    }
    class Entry {
      constructor(parts, kind, info) {
        this.parts = parts;
        this.kind = kind;
        this.name = parts.at(-1);
        this.info = info;
      }
      async isSameEntry(other) {
        return other instanceof Entry && this.kind === other.kind && this.parts.join('/') === other.parts.join('/');
      }
      async getFile() {
        const [size,lastModified,text] = this.info || await call('file', this.parts);
        this.info = null;
        // On reconnect include the header even if the page needs no rewrite.
        // A later read of the old page must not hide a failed larger write.
        if (isPage(this.parts) && lastSize === undefined) {
          reportSize(size + new Blob([requestHeader('write', this.parts)]).size);
        }
        const contents = () => call('read', this.parts);
        if (this.parts[0] === 'data' && this.parts[1] === 'images') {
          return new File([await contents()], this.name, {lastModified});
        }
        return {size, lastModified, name:this.name,
          text:async () => text ?? (await contents()).text(), arrayBuffer:async () => (await contents()).arrayBuffer()};
      }
      async storage(action, args = {}) {
        const response = await call('storage', [action], JSON.stringify(args));
        if (response?.error) throw Error(tr.service(response.error));
        if (!response || typeof response !== 'object') throw Error(tr('请重新运行 SetupOrRepair.cmd，连接新版目录服务。'));
        return response;
      }
      async pasteReady() {
        try {return await call('paste-ready',[]);} catch (_) {return false;}
      }
      async batchReady() {
        try {return await call('batch-edit-ready',[]);} catch (_) {return false;}
      }
      removeBatchEdit(name,record) {
        return call('batch-edit-remove',[...this.parts,name],JSON.stringify(record));
      }
      removePaste(name,record) {
        return call('paste-remove',[...this.parts,name],JSON.stringify(record));
      }
      compareWrite(name, expected, text) {
        return call('compare-write', [...this.parts, name], JSON.stringify({expected, text}));
      }
      async createWritable() {
        let data;
        return {
          async write(value) { data = value; },
          close:() => call('write', this.parts, data),
          async abort() { data = undefined; }
        };
      }
      async getDirectoryHandle(name, options) {
        const parts = [...this.parts, name];
        await call(options?.create ? 'mkdir' : 'dir', parts);
        return new Entry(parts, 'directory');
      }
      async getFileHandle(name, options) {
        const parts = [...this.parts, name];
        return new Entry(parts, 'file', await call(options?.create ? 'create' : 'file', parts));
      }
      records() { return this.values(true); }
      async *values(records = false) {
        for (const [name, folder, ...info] of await call(records ? 'records' : 'list',this.parts)) {
          yield new Entry([...this.parts, name], folder ? 'directory' : 'file', info);
        }
      }
      async removeEntry(name) {
        return call(this.parts.join('/') === 'local/pdf-conversion' ? 'rmdir' : 'remove', [...this.parts,name]);
      }
      ensureBasic() { return call('basic', []); }
      previewMaterial(request, signal) {
        return call('material-preview', [], JSON.stringify(request), signal);
      }
      material(action, request={}, signal=AbortSignal.timeout(300000)) {
        return call('material-'+action, [], JSON.stringify(request), signal);
      }
      async queryPermission() { await call('ping', []); return 'granted'; }
      async requestPermission() { return this.queryPermission(); }
    }
    return {
      async open(signal) {
        const root = new Entry([], 'directory');
        root.name = await call('ping', [], '', signal);
        root.launcher = true;
        return root;
      },
      remember() {
        try {
          if (sessionStorage.getItem(storageKey) === credentials) return false;
          sessionStorage.setItem(storageKey, credentials);
          return true;
        } catch (_) { return false; }
      },
      interrupted(error) { return interrupted.has(error); },
      forget() { try { sessionStorage.removeItem(storageKey); } catch (_) {} }
    };
  }
})();
