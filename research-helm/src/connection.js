(() => {
  'use strict';
  const owns = target => !!target?.closest?.('.connection-area,[data-connection-entry]');
  // Register before editor shortcuts, including when their editors are created first.
  let returnTo, handleKey;
  window.addEventListener('keydown',event=>handleKey?.(event),true);
  function create({el,topbar,store,runner,workspaceScheme,revealTopbar,updateNotice,notify,checkLocalOperations,message}) {
    const connectionArea = el('div', 'connection-area');
    const connectionPanel = el('section', 'connection-panel');
    connectionPanel.id = 'connection-panel';
    connectionPanel.hidden = true;
    connectionPanel.setAttribute('aria-label', tr('连接状态'));
    const connectionButton = el('button', 'text-button connection-open', tr('连接状态'));
    connectionButton.id = 'connection-open';
    connectionButton.setAttribute('aria-expanded', 'false');
    connectionButton.setAttribute('aria-controls', connectionPanel.id);
    connectionArea.append(connectionButton, connectionPanel);
    topbar.insertBefore(connectionArea, topbar.querySelector('#personalization'));

    const fileState = el('p', 'connection-state'); fileState.id = 'connection-files-state';
    const aiState = el('p', 'connection-state'); aiState.id = 'connection-ai-state';
    const fileConnect = el('button', 'comment-primary connection-connect', tr('连接目录'));
    const chooseDirectory = el('button', 'toolbar-button', tr('选择其他目录'));
    const aiLaunch = el('a', 'agent-service-start', tr('启动本机服务')); aiLaunch.href = `${workspaceScheme}://start`;
    for (const control of [fileConnect, chooseDirectory, aiLaunch]) control.dataset.browserInput = '';
    const launchState = el('p', 'connection-detail'); launchState.setAttribute('role', 'status');
    for (const control of [connectionButton,fileConnect,chooseDirectory]) control.type = 'button';
    function connectionRow(label, state, ...actions) {
      const row = el('section', 'connection-row'), info = el('div', '');
      info.append(el('h3', '', label), state);
      const controls = el('div', 'connection-actions'); controls.append(...actions);
      row.append(info, controls);
      return row;
    }
    connectionPanel.append(connectionRow(tr('本地文件'), fileState, fileConnect, chooseDirectory),
      connectionRow(tr('本机 AI 服务'), aiState, aiLaunch), launchState);

    const folderHint = el('p', 'connection-detail');
    folderHint.id = 'connection-folder-hint';
    folderHint.style.overflowWrap = 'anywhere';
    const basicHint = el('p', 'connection-detail');
    basicHint.id = 'connection-basic-hint';
    basicHint.setAttribute('role', 'status');
    fileState.after(basicHint, folderHint);
    store.basicChanged = () => {
      renderConnections();
      if (store.basicOnline()) updateNotice(store.basicStatus.program_update);
    };
    const fileError = el('p', 'connection-detail');
    fileError.id = 'connection-files-error';
    fileError.setAttribute('role', 'alert');
    fileError.hidden = true;
    folderHint.after(fileError);
    const capacity = el('p', 'connection-detail');
    capacity.id = 'connection-page-size';
    capacity.hidden = true;
    connectionPanel.append(capacity);
    const pageReminderKey = 'helm-page-size-warned:' + location.pathname;
    let pageWarned = false;
    if (globalThis.ResearchWorkspaceBridge) {
      globalThis.ResearchWorkspaceBridge.onPageSize = ({bytes, near, over}) => {
        const size = (bytes / 1024 ** 2).toFixed(1);
        capacity.textContent = !near ? '' : over
          ? tr('网页同步请求超过 128 MiB，自动同步受限。请在舰桥目录运行构建脚本重建网页。')
          : tr`网页同步请求约 ${size} MiB，上限为 128 MiB。建议将长文放在外部材料中。`;
        renderConnections();
        if (!near || over || pageWarned) return;
        pageWarned = true;
        try {
          if (localStorage.getItem(pageReminderKey)) return;
          localStorage.setItem(pageReminderKey, '1');
        } catch (_) { /* Remind once per page if browser storage is disabled. */ }
        notify(capacity.textContent);
      };
    }

    // Native modal dialogs make the rest of the document inert. Move just the
    // real controls into the current modal's top layer, leaving their slot in place.
    const surface = el('div','connection-area connection-overlay');
    if (surface.showPopover) surface.popover = 'manual';
    const detail = document.getElementById('detail-panel');
    const dock = el('div','connection-dock');
    let host = null, pinned = false, previous = null, swallow = false;
    const inPanel = target => connectionButton.contains(target) || connectionPanel.contains(target);
    function positionConnections() {
      if (host) {
        const rect = connectionButton.getBoundingClientRect();
        connectionArea.style.width = rect.width + 'px';
        connectionArea.style.height = rect.height + 'px';
        if (host === detail) {
          dock.style.width = rect.width + 'px';
          dock.style.height = rect.height + 'px';
        }
        const slot = (host === detail ? dock : connectionArea).getBoundingClientRect();
        // Account for the drawer's entrance animation in viewport coordinates.
        const shift = host === detail ? detail.getBoundingClientRect().right - innerWidth : 0;
        surface.style.left = Math.max(0, Math.min(innerWidth - rect.width - 4,
          slot.width ? slot.left - shift : innerWidth - rect.width - 8)) + 'px';
        surface.style.top = Math.max(0, slot.height ? slot.top : 4) + 'px';
      }
      if (connectionPanel.hidden) return;
      const anchor = connectionButton.getBoundingClientRect();
      connectionPanel.style.left = Math.max(8, Math.min(anchor.right - connectionPanel.offsetWidth,
        innerWidth - connectionPanel.offsetWidth - 8)) + 'px';
      connectionPanel.style.top = anchor.bottom + 'px';
      connectionPanel.style.maxHeight = Math.max(0,innerHeight - anchor.bottom - 8) + 'px';
    }
    const stack = [];
    function mount() {
      const modals = [...document.querySelectorAll('dialog:modal')];
      for (let i=stack.length-1;i>=0;i--) if (!modals.includes(stack[i])) stack.splice(i,1);
      for (const modal of modals) if (!stack.includes(modal)) stack.push(modal);
      const drawer = detail.classList.contains('mobile-open') && detail.getClientRects().length &&
        getComputedStyle(detail).position === 'fixed';
      const next = document.activeElement?.closest('dialog:modal') || stack.at(-1) || (drawer ? detail : null);
      if (host === next && connectionButton.isConnected && (!host || surface.parentNode === host)) return;
      if (host !== next) close(false);
      host = next;
      if (host === detail) detail.querySelector('.detail-top > span').after(dock);
      else dock.remove();
      if (host) {
        if (connectionArea.contains(connectionButton)) {
          const rect = connectionArea.getBoundingClientRect();
          connectionArea.style.width = rect.width + 'px';
          connectionArea.style.height = rect.height + 'px';
          surface.append(connectionButton,connectionPanel);
        }
        host.append(surface);
        surface.showPopover?.();
      } else {
        connectionArea.append(connectionButton,connectionPanel);
        connectionArea.style.width = connectionArea.style.height = '';
        surface.remove();
      }
      positionConnections();
    }
    new MutationObserver(changes => {
      if (!connectionButton.isConnected || changes.some(c => c.attributeName==='open' && c.target.localName==='dialog')) mount();
    }).observe(document.body,{attributes:true,attributeFilter:['open'],childList:true,subtree:true});
    const drawerObserver = new MutationObserver(mount);
    for (const item of [detail,document.body]) drawerObserver.observe(item,{attributes:true,attributeFilter:['class']});
    mount();
    const resize = new ResizeObserver(positionConnections);
    resize.observe(connectionArea);
    resize.observe(topbar);
    resize.observe(connectionButton);
    resize.observe(detail.querySelector('.detail-top'));
    window.addEventListener('resize', () => { mount(); positionConnections(); });
    window.addEventListener('scroll', positionConnections, {passive:true});

    function open() {
      if (!connectionPanel.hidden) return;
      renderConnections();
      connectionPanel.hidden = false;
      connectionButton.setAttribute('aria-expanded', 'true');
      positionConnections();
      runner.poll();
      checkLocalOperations();
    }
    function remember(target) {
      if (target && !owns(target)) previous = target!==document.body &&
        (host || target.matches?.('input,textarea,[contenteditable]')) ? target : null;
    }
    returnTo = remember;
    function showConnections() {
      mount();
      if (!host) revealTopbar();
      remember(document.activeElement);
      pinned = true;
      open();
      connectionButton.focus({preventScroll:true});
    }
    function close(restore = true) {
      const origin = previous;
      previous = null;
      pinned = false;
      connectionPanel.hidden = true;
      fileError.hidden = true;
      connectionButton.setAttribute('aria-expanded', 'false');
      if (restore && (inPanel(document.activeElement) || document.activeElement===document.body))
        (origin?.isConnected && !origin.disabled ? origin : connectionButton).focus({preventScroll:true});
    }
    for (const area of [connectionArea,surface]) {
      area.addEventListener('pointerenter',event => { if (event.pointerType!=='touch') open(); });
      area.addEventListener('pointerleave',event => {
        if (event.pointerType!=='touch' && !pinned && !owns(document.activeElement)) close(false);
      });
    }
    // Capture only events belonging to this layer, before parent dialogs and
    // outside-click editors. Keep native keyboard activation and link navigation.
    window.addEventListener('focusin',event => {
      if (owns(event.target)) {
        remember(event.relatedTarget);
        event.stopImmediatePropagation();
      } else if (owns(event.relatedTarget)) close(false);
    },true);
    window.addEventListener('pointerdown',event => {
      swallow = false;
      if (owns(event.target)) {
        event.stopImmediatePropagation();
        if (event.button===0) event.preventDefault();
      } else if (!connectionPanel.hidden) {
        swallow = pinned && (!!host || !store.canSwitchDirectory() || previous?.matches('textarea,input,[contenteditable]'));
        if (swallow) { event.preventDefault(); event.stopImmediatePropagation(); }
        close(swallow);
      }
    },true);
    window.addEventListener('pointercancel',()=>{ swallow=false; },true);
    window.addEventListener('click',event => {
      if (swallow && event.detail) {
        swallow = false;
        event.stopImmediatePropagation(); event.preventDefault(); return;
      }
      if (!owns(event.target)) return;
      event.stopImmediatePropagation();
      const control = event.target.closest('button,a');
      if (control === aiLaunch) {
        if (!event.isTrusted || !runner.requestLaunch()) event.preventDefault();
      } else if (control === fileConnect || control === chooseDirectory) {
        connectFiles(control===chooseDirectory || store.ready);
      } else if (control===connectionButton && pinned) close();
      else if (control===connectionButton || control?.matches('[data-connection-entry]')) showConnections();
    },true);
    let heldEscape = false;
    window.addEventListener('keyup',event => { if (event.key==='Escape') heldEscape=false; },true);
    handleKey = event => {
      if (event.isComposing || event.keyCode===229) return;
      if (event.key==='Escape' && (!connectionPanel.hidden || (heldEscape && event.repeat))) {
        heldEscape=true;
        event.stopImmediatePropagation(); event.preventDefault(); close(); return;
      }
      if (owns(event.target)) {
        event.stopImmediatePropagation();
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='s') event.preventDefault();
        if (event.key==='Tab' && inPanel(event.target)) {
          const renaming = previous?.isConnected && previous.id==='inline-rename-input';
          if (connectionPanel.hidden) {
            if (renaming) { event.preventDefault(); close(); }
            return;
          }
          const controls = [connectionButton,fileConnect,chooseDirectory,aiLaunch].filter(c=>!c.disabled && c.getClientRects().length);
          const next = controls[controls.indexOf(event.target)+(event.shiftKey?-1:1)];
          if (next) { event.preventDefault(); next.focus({preventScroll:true}); }
          else if (previous?.isConnected && (host || renaming)) { event.preventDefault(); close(); }
        }
      }
    };
    window.addEventListener('wheel',event => {
      if (owns(event.target)) event.stopImmediatePropagation();
    },{capture:true,passive:true});
    window.addEventListener('blur',()=>{ heldEscape=false; if (!pinned && !owns(document.activeElement)) close(false); });

    async function connectFiles(reselect) {
      if (fileConnect.disabled) return;
      fileError.hidden = true;
      fileConnect.disabled = chooseDirectory.disabled = true;
      try { await store.connect(reselect); await runner.poll(); }
      catch (error) {
        renderConnections();
        if (connectionPanel.hidden) notify(message(error, false), {error: error.name !== 'AbortError'});
        else {
          fileError.dataset.switchBlocked = String(error.switchBlocked === true);
          fileError.textContent = message(error, false);
          fileError.hidden = false;
        }
      } finally { fileConnect.disabled = chooseDirectory.disabled = false; }
    }
    function renderConnections() {
      if (!fileError.hidden && fileError.dataset.switchBlocked==='true')
        fileError.textContent = tr('请先完成当前操作，再更换目录。');
      const remembered = store.rememberedDirectory;
      const files = store.ready ? (store.overviewRoot ? tr('已连接') : tr('仅连接记录目录')) : remembered ? tr('待授权') : tr('未连接');
      const ai = runner.connectionStatus();
      fileState.dataset.state = store.ready && store.overviewRoot ? 'connected' : remembered ? 'waiting' : 'offline';
      fileState.textContent = files;
      folderHint.hidden = !!(store.ready && store.overviewRoot);
      folderHint.textContent = folderHint.hidden ? '' : tr.folderPrompt(store.ready);
      const interrupted = store.bridgeLost && !store.ready;
      const hint = interrupted ? tr('本机目录连接中断。') + store.recoveryHint : '';
      if (basicHint.textContent !== hint) basicHint.textContent = hint;
      basicHint.hidden = !hint;
      aiState.dataset.state = ai.state;
      aiState.textContent = ai.text;
      connectionButton.dataset.state = ai.state === 'connected' && store.overviewRoot ? 'connected' : remembered ? 'partial' : 'offline';
      capacity.hidden = !store.overviewRoot?.launcher || !capacity.textContent;
      connectionButton.classList.toggle('page-size-hint', !capacity.hidden);
      connectionButton.setAttribute('aria-label', tr`连接状态，本地文件 ${files}，AI 服务 ${ai.text}` +
        (basicHint.hidden ? '' : tr('，') + basicHint.textContent) + (capacity.hidden ? '' : tr('，') + capacity.textContent));
      fileConnect.textContent = store.ready ? (store.overviewRoot ? tr('更换目录') : tr('连接目录')) : remembered ? tr('重新授权') : tr('连接目录');
      chooseDirectory.hidden = store.ready || !remembered;
      aiLaunch.hidden = ai.state === 'connected' || ai.state === 'waiting';
      aiLaunch.textContent = ai.launching ? tr('正在启动…') : tr('启动本机服务');
      aiLaunch.setAttribute('aria-disabled', String(ai.launching));
      launchState.textContent = ai.detail || '';
      launchState.hidden = !ai.detail;
    }
    renderConnections();
    return {show:showConnections,render:renderConnections};
  }
  globalThis.ResearchConnection = {create,owns,returnTo:input=>returnTo(input)};
})();
