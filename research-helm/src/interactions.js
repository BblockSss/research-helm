(() => {
  'use strict';
  const {workspaceScheme} = document.documentElement.dataset;
  function create({data, nodes, ownerOf, onChange, jumpTo, showNodeRecords, showMaterials, focusBranch, copyNodeAddress, nodeAddress, taskReview, notify, activeProject, syncCustomNodes, syncNodeTrash, visibleBranch, nodeSources, renderMaterialLinks, materialLinkText, openSource, previewActive, isDeleted, retired, refreshPage, canRefreshPage, openNodeSize, applyStoredNodeStyle, revealTopbar, references, onRevertComplete, redrawDetail, publishedRelatedFiles, historyEntries, recordChange, markChangeUndone, undoChange, redoChange, initialWorkspace, syncWorkspace, embeddedWorkspace}) {
    const el = (tag, className, text) => { const e = document.createElement(tag); if (className) e.className = className; if (text !== undefined) e.textContent = text; return e; };
    const button = (text, className, action) => { const b = el('button', className, text); b.type = 'button'; b.addEventListener('click', action); return b; };
    const store = new globalThis.ResearchInteractionStore(refreshUI, notify, initialWorkspace);
    const projectTrash = data.project_trash || [];
    const archived = new Map(projectTrash.map(row => [row.entry.base_id,row]));
    store.archivedProjects = archived;
    let changingProject = false;
    const recordCards = new WeakMap();
    const changeHistory = globalThis.ResearchChangeHistory;
    const deletingTasks = new Set();
    const readOutputPrefix = 'atlas-ai-output-read-v1:';
    const outputTrackingKey = readOutputPrefix + 'initialized';
    const readOutputs = new Set(), unreadByNode = new Map(), countsByNode = new Map();
    store.nodeIdentity = references.identity;
    const reverter = globalThis.ResearchReviewRevert.create({store, notify, refreshPage, onComplete: onRevertComplete});
    const dialogues = ResearchDialogueUI.create({store,nodes,ownerOf,nodeAddress,el,button,notify,
      activity:catalog=>runner.dialogueActivity(catalog),changed:()=>{
      draft?.picker?.redraw();
      redrawDetail();
    }});
    function routeFailure(record,code) {
      if (!record.routing) { notify(ResearchDialogueUI.message(code),{error:true}); return; }
      if (editor.open && draft?.original?.id===record.id && draft.original.revision===record.revision && !dirty) {
        draft.submittedRevision=null; draft.failedRevision=record.revision;
        draft.picker?.report(code); updateProcessButton();
      } else if (!editor.open && !document.querySelector('dialog:modal') && nodes.has(record.node_id)) {
        openEditor(record.node_id,'request',record,code);
      } else notify(ResearchDialogueUI.message(code),{error:true});
    }
    const runner = globalThis.ResearchNodeAgent.create({store,dialogues,routeFailure, nodes, ownerOf, nodeAddress, taskReview, activeProject, notify,
      showRecords: (nodeId, recordId) => recordId && nodes.has(nodeId) ? showNodeRecords(nodeId, recordId) : showManager({nodeId, kind: 'request'}),
      showConnections, onConnectionChange: renderConnections, onJobsChange: jobsChanged,
      onPublicationCheck: requestPublicationCheck});
    store.materialServiceOnline = () => (store.basicOnline() && store.basicStatus.material_tracking) || runner.materialTracking();
    const webAssistant = globalThis.ResearchWebAssistantSession.create({store, showConnections});
    // Keep reconciling requests submitted by earlier pages.
    globalThis.ResearchProjectSession.create({store, notify, projectTitle: id => nodes.get(id)?.title || id});
    const rename = globalThis.ResearchInlineRename.create();
    const editor = el('dialog', 'comment-dialog'); editor.id = 'comment-editor'; editor.setAttribute('aria-label', tr('编辑笔记或 AI 任务'));
    const manager = el('dialog', 'comment-dialog'); manager.id = 'comment-manager'; manager.setAttribute('aria-label', tr('互动记录'));
    const menu = el('div', 'node-context-menu'); menu.id = 'node-context-menu'; menu.hidden = true; menu.setAttribute('role', 'menu'); menu.tabIndex = -1;
    const aiMenu = el('div', 'context-submenu'); aiMenu.id = 'node-ai-task-menu'; aiMenu.hidden = true;
    aiMenu.setAttribute('role', 'menu'); aiMenu.setAttribute('aria-label', tr('AI任务'));
    const effortMenu = el('div', 'context-submenu'); effortMenu.id = 'node-task-effort-menu'; effortMenu.hidden = true;
    effortMenu.setAttribute('role', 'menu'); effortMenu.tabIndex = -1;
    const pasteMenu=el('div','context-submenu'); pasteMenu.id='node-paste-menu'; pasteMenu.hidden=true;
    pasteMenu.setAttribute('role','menu'); pasteMenu.setAttribute('aria-label',tr('粘贴'));
    let pasteTrigger=null, pasting=false;
    const addressMenu = el('div', 'context-submenu'); addressMenu.id = 'node-address-menu'; addressMenu.hidden = true;
    addressMenu.setAttribute('role', 'menu'); addressMenu.setAttribute('aria-label', tr('关联已复制节点'));
    const addressKey = JSON.stringify(['helm-addresses', document.documentElement.dataset.workspaceId, location.pathname]);
    let addressTrigger = null, copiedIds = [];
    try {
      const saved = JSON.parse(sessionStorage.getItem(addressKey));
      if (Array.isArray(saved)) copiedIds = [...new Set(saved.filter(ResearchNodeEditor.validNodeId))];
    } catch (_) { /* Session storage can be unavailable for local files. */ }
    function rememberAddress(id) {
      copiedIds = [id, ...copiedIds.filter(other => other !== id)];
      try { sessionStorage.setItem(addressKey, JSON.stringify(copiedIds)); } catch (_) { /* Keep the in-memory list. */ }
    }
    let aiTrigger = null, effortTrigger = null, effortMenuVersion = 0, hoveredItem = null;
    let effortPress = null;
    // On a stacked menu a second tap can land in the newly rendered panel.
    // Suppress only the repeat at the opening point, never a keyboard action.
    effortMenu.addEventListener('click', event => {
      const list = effortMenu.querySelector('.refinement-model-list:not([hidden])');
      if (list && !list.contains(event.target) && !event.target.closest('.refinement-model')) {
        event.preventDefault(); event.stopImmediatePropagation();
        effortMenu.querySelector('.refinement-model').click();
        return;
      }
      if (!event.detail || !effortPress) return;
      const {x, y, time} = effortPress;
      if ((event.detail > 1 || event.timeStamp - time < 650) &&
          Math.hypot(event.clientX - x, event.clientY - y) <= 8) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else {
        // After a deliberate click elsewhere, returning to the original point
        // is a separate choice, even within the double-click interval.
        effortPress = null;
      }
    }, true);
    menu.addEventListener('pointerleave', () => { hoveredItem = null; });
    document.body.append(editor, manager, menu);
    const embeddedEdits = JSON.parse(document.getElementById('research-node-edits').textContent)
      .filter(record => globalThis.ResearchNodeEditor.valid(record));
    const embeddedWork = (embeddedWorkspace.work_status || []).filter(record => globalThis.ResearchWorkStatus.valid(record));
    const legacyWork = id => (store.ready ? store.workStatuses : embeddedWork).find(r => r.node_id === id && r.project_id === ownerOf(id)) || null;
    const nodeEditor = globalThis.ResearchNodeEditor.create({nodes, store, ownerOf, legacyWork, projectFor:id=>data.projects.find(p=>p.root_id===id), nodeAddress, isDeleted, reviewedFor:id=>data.projects.find(p=>p.root_id===id)?.reviewed_inputs, jumpTo, references, embeddedEdits, refresh: refreshUI, redraw: redrawDetail, publishedRelatedFiles, notify, recordChange, markChangeUndone});
    const embeddedNodes = (embeddedWorkspace.custom_nodes || []).filter(record => globalThis.ResearchCustomNodes.valid(record));
    const embeddedTrash = (embeddedWorkspace.trash || []).filter(record => globalThis.ResearchNodeTrash.valid(record));
    const canEditTags = () => !nodeEditor.busy() && !rename.busy() && !pasting && !changingProject && !previewActive();
    const workStatus = globalThis.ResearchWorkStatus.create({nodes, store, nodeEditor, canEdit:canEditTags, notify});
    const nodeTrash = globalThis.ResearchNodeTrash.create({store, nodes, ownerOf, branch: visibleBranch, isDeleted,
      recordChange, markChangeUndone, projectTrash, restoreProject: id => changeProjectState(id,true),
      previewBranch: (project, id) => storage.previewBranch(project, id)});
    const canCreateChild = (id, projectId = ownerOf(id)) => nodes.has(id) && ownerOf(id) === projectId && !nodes.get(id).reference_to && !isDeleted(id);
    const projectCreator=globalThis.ResearchProjectCreator.create({store,notify,refreshPage,
      restoreFocus:()=>document.getElementById('new-project')?.focus()});
    const nodeCreator = globalThis.ResearchCustomNodes.create({store, projectTitle: id => nodes.get(id).title,
      parentTitle: id => nodes.get(id).title, canCreateChild, notify,
      depthNotice: parent => ResearchNodeLayout.depthNotice(nodes, parent),
      afterCreate: (id, parentId) => { jumpTo(id); notify(parentId ? tr('子分支已创建。') : tr('已创建独立节点')); },
      restoreFocus: () => document.getElementById('map-viewport').focus({preventScroll: true})});
    let draft = null, dirty = false, saving = false, menuReturnFocus = null, runEffortVersion = 0;
    const publicationSignature = globalThis.ResearchInteractionStore.publicationSnapshot;
    let loadedPublication = publicationSignature(document.getElementById('research-data').textContent);
    store.onSnapshotCommit = (id,base,{previous,current}) => {
      // A local confirmation has already updated the open map and its dialog.
      // Keep detecting a rebuild, external intake, or another project's commit.
      if (publicationSignature(previous) !== loadedPublication) return;
      const old = JSON.parse(previous), peers = ps => ps.filter(p => p.root_id !== id);
      const before = old.projects.find(p => p.root_id === id), after = current.projects.find(p => p.root_id === id);
      if (!after || after.base_revision !== base.revision || !ResearchReview.equal(peers(old.projects),peers(current.projects)) ||
          !ResearchReview.equal(before?.research_changes,after.research_changes)) return;
      loadedPublication = publicationSignature(JSON.stringify(current));
    };
    let checkedPublication = null;
    let publicationPending = false;
    let publicationChecking = false;
    let publicationReloading = false;
    function refreshIsSafe() {
      const focused = document.activeElement;
      return !document.hidden && menu.hidden && !document.querySelector('dialog[open],#program-version[aria-busy=true]') &&
        !focused?.matches('input,textarea,select') && !focused?.isContentEditable &&
        !dirty && !saving && !pasting && !store.htmlSync && !rename.busy() && !nodeEditor.busy() && !nodeCreator.busy() &&
        !changingProject && !projectCreator.busy() && !nodeTrash.busy() && !workStatus.busy() &&
        runner.canReloadPublication() && canRefreshPage();
    }
    function requestPublicationCheck() {
      publicationPending = true;
      return checkPublishedPage();
    }
    function checkLocalOperations() {
      if (document.hidden || store.pendingRestore) return;
      if (store.ready) {
        store.checkBasic();
      } else if (store.bridgeLost && globalThis.ResearchWorkspaceBridge &&
                 (store.bridgeRetries || 0) < 3 && Date.now() >= (store.nextBridgeRetry || 0)) {
        store.bridgeRetries = (store.bridgeRetries || 0) + 1;
        store.nextBridgeRetry = Date.now() + 4500;
        store.restoring = store.restore();
      }
    }
    async function checkPublishedPage() {
      checkLocalOperations();
      if (publicationChecking || publicationReloading || !store.ready || !store.overviewRoot || !refreshIsSafe()) return;
      publicationChecking = true;
      const forceRead = publicationPending;
      publicationPending = false;
      try {
        const publication = await store.publishedContent(forceRead ? null : checkedPublication);
        if (!publication || publication.root !== store.overviewRoot || !refreshIsSafe()) {
          publicationPending ||= forceRead;
          return;
        }
        checkedPublication = publication;
        if (publication.snapshot !== loadedPublication) {
          publicationReloading = true;
          refreshPage();
        }
      } catch (_) {
        // The file may be changing, or the directory may need authorization again.
        publicationPending ||= forceRead;
        publicationReloading = false;
      } finally {
        publicationChecking = false;
      }
    }
    let managerScope = null, editorReturnScope, editorReturnAgent = false, taskRecordsSignature, taskRecordProject = '', historyProject = '';
    const topButton = button(tr('笔记'), 'text-button interaction-open', () => showManager({kind: 'note'}));
    const editsButton = button(tr('修改记录'), 'text-button', () => showManager({kind: 'edits'})); editsButton.id = 'node-edits-open';
    const topbar = document.querySelector('.topbar-right');
    topbar.prepend(topbar.querySelector('#todo-open'), topbar.querySelector('.agent-open'), topButton, editsButton, topbar.querySelector('#open-node-trash'));

    const updateNotice = ResearchProgramUpdate.create({build:data.build,store,refreshPage,notify,ready:()=>!dirty && !saving &&
      !changingProject && !pasting && !rename.busy() && !nodeEditor.busy() && !nodeCreator.busy() && !nodeTrash.busy() &&
      !projectCreator.busy() && !workStatus.busy() && runner.canReloadPublication() && canRefreshPage()});

    const connectionArea = el('div', 'connection-area');
    const connectionPanel = el('section', 'connection-panel');
    connectionPanel.id = 'connection-panel';
    connectionPanel.hidden = true;
    connectionPanel.setAttribute('aria-label', tr('连接状态'));
    const connectionButton = button(tr('连接状态'), 'text-button connection-open', () => openConnections());
    connectionButton.id = 'connection-open';
    connectionButton.setAttribute('aria-expanded', 'false');
    connectionButton.setAttribute('aria-controls', connectionPanel.id);
    connectionArea.append(connectionButton, connectionPanel);
    topbar.insertBefore(connectionArea, topbar.querySelector('#personalization'));

    const fileState = el('p', 'connection-state'); fileState.id = 'connection-files-state';
    const aiState = el('p', 'connection-state'); aiState.id = 'connection-ai-state';
    const fileConnect = button(tr('连接目录'), 'comment-primary connection-connect', () => connectFiles(store.ready));
    const chooseDirectory = button(tr('选择其他目录'), 'toolbar-button', () => connectFiles(true));
    const aiLaunch = el('a', 'agent-service-start', tr('启动本机服务')); aiLaunch.href = `${workspaceScheme}://start`;
    for (const control of [fileConnect, chooseDirectory, aiLaunch]) control.dataset.browserInput = '';
    const launchState = el('p', 'connection-detail'); launchState.setAttribute('role', 'status');
    aiLaunch.addEventListener('click', event => { if (!runner.requestLaunch()) event.preventDefault(); });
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

    function positionConnections() {
      if (connectionPanel.hidden || !connectionButton.getClientRects().length) { closeConnections(); return; }
      const anchor = connectionButton.getBoundingClientRect();
      const left = Math.max(8, Math.min(anchor.right - connectionPanel.offsetWidth, innerWidth - connectionPanel.offsetWidth - 8));
      connectionPanel.style.left = `${left}px`;
      connectionPanel.style.top = `${anchor.bottom}px`;
      connectionPanel.style.maxHeight = `${Math.max(0, innerHeight - anchor.bottom - 8)}px`;
    }
    function openConnections() {
      if (!connectionPanel.hidden) return;
      renderConnections();
      connectionPanel.hidden = false;
      connectionButton.setAttribute('aria-expanded', 'true');
      positionConnections();
      runner.poll();
      checkLocalOperations();
    }
    function showConnections() {
      revealTopbar();
      connectionButton.focus({preventScroll: true});
      openConnections();
    }
    async function locateFile(file, control, ref = null, folder = false) {
      if (control.getAttribute('aria-busy') === 'true') return;
      if (!store.ready || !store.overviewRoot) {
        showConnections();
        notify(tr`请先连接${tr.pageFolder()}，再点「${control.textContent}」。`);
        return;
      }
      const id = crypto.randomUUID();
      control.setAttribute('aria-busy', 'true');
      try {
        // Keep the external launch inside the click gesture. The launcher waits
        // for this exact request to be saved in the authorized directory.
        window.location.href = aiLaunch.protocol + '//locate-file/' + id;
        await store.locateFile(id, file.href, ref, folder);
      } catch (error) {
        notify(error.message, {error: true});
      } finally {
        control.removeAttribute('aria-busy');
      }
    }
    function closeConnections() {
      connectionPanel.hidden = true;
      connectionButton.setAttribute('aria-expanded', 'false');
    }
    connectionArea.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') openConnections(); });
    connectionArea.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch') closeConnections(); });
    connectionArea.addEventListener('focusout', event => {
      if (event.relatedTarget && !connectionArea.contains(event.relatedTarget) && !connectionArea.matches(':hover')) closeConnections();
    });
    document.addEventListener('pointerdown', event => {
      if (!connectionArea.contains(event.target)) closeConnections();
    }, true);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || connectionPanel.hidden || !connectionButton.getClientRects().length) return;
      if (document.querySelector('dialog:modal')) { closeConnections(); return; }
      event.preventDefault(); event.stopImmediatePropagation();
      if (connectionPanel.contains(document.activeElement)) connectionButton.focus({preventScroll:true});
      closeConnections();
    }, true);
    window.addEventListener('blur', closeConnections);
    window.addEventListener('resize', positionConnections);
    window.addEventListener('scroll', positionConnections, {passive: true});

    async function connectFiles(reselect) {
      fileConnect.disabled = chooseDirectory.disabled = true;
      try { await store.connect(reselect); await runner.poll(); }
      catch (error) {
        renderConnections();
        notify(message(error, false), {error: error.name !== 'AbortError'});
      } finally { fileConnect.disabled = chooseDirectory.disabled = false; }
    }
    function renderConnections() {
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

    function message(error, draft = true) {
      if (error.name === 'AbortError') return draft ? tr('已取消选择，文字仍是未保存的草稿。') : tr('已取消目录选择。');
      if ((!draft && error.writeDenied) || ['NotAllowedError', 'SecurityError'].includes(error.name)) return draft ?
        tr('浏览器未允许读写，请从「连接状态」重新授权；草稿已保留。') : tr('浏览器未允许读写，请从「连接状态」重新授权。');
      return error.message || String(error);
    }
    function outputIsRead(key) {
      if (readOutputs.has(key)) return true;
      try {
        if (localStorage.getItem(key) === '1') { readOutputs.add(key); return true; }
      } catch (_) { /* Keep unread state for the current page. */ }
      return false;
    }
    function rememberReadOutput(key) {
      readOutputs.add(key);
      try { localStorage.setItem(key, '1'); } catch (_) { /* Keep unread state for the current page. */ }
    }
    const outputKey = (id, revision) => `${readOutputPrefix}${id}.r${revision}`;
    const visibleAnswer = result => result?.status === 'done' && typeof result.app_answer === 'string'
      && result.app_answer.trim() ? result.app_answer : '';
    // Aggregate once after records and reference targets are synchronized.
    // Map cards and outline rows only need counts, not sorted record lists.
    function syncRecordIndicators() {
      unreadByNode.clear();
      countsByNode.clear();
      if (!store.ready || store.loadedDirectory !== store.directory) return;
      const firstScan = !outputIsRead(outputTrackingKey);
      for (const record of store.records) {
        if (record.deleted) continue;
        const nodeId = references.identity(record.node_id);
        let counts = countsByNode.get(nodeId);
        if (!counts) {
          counts = {notes: 0, requests: 0, archived: 0};
          countsByNode.set(nodeId, counts);
        }
        if (record.kind === 'note') { counts.notes++; continue; }
        const result = store.resultFor(record);
        if (result?.status !== 'done') { counts.requests++; continue; }
        counts.archived++;
        // A receipt may precede the final answer for this same revision.
        if (!visibleAnswer(result)) continue;
        const key = outputKey(record.id, record.revision);
        if (outputIsRead(key)) continue;
        if (firstScan) { rememberReadOutput(key); continue; }
        if (!unreadByNode.has(nodeId)) unreadByNode.set(nodeId, new Map());
        unreadByNode.get(nodeId).set(record.id, key);
      }
      if (firstScan) rememberReadOutput(outputTrackingKey);
    }
    function markOutputsRead(nodeId, recordId = null) {
      const nodeKey = references.identity(nodeId);
      const unread = unreadByNode.get(nodeKey);
      if (!unread?.size) return;
      const ids = recordId instanceof Set ? [...recordId].filter(id => unread.has(id)) :
        recordId ? (unread.has(recordId) ? [recordId] : []) : [...unread.keys()];
      if (!ids.length) return;
      for (const id of ids) {
        rememberReadOutput(unread.get(id));
        unread.delete(id);
      }
      if (!unread.size) unreadByNode.delete(nodeKey);
      decorate();
    }
    window.addEventListener('storage', event => {
      if (event.storageArea !== localStorage || !event.key?.startsWith(readOutputPrefix) || event.newValue !== '1') return;
      readOutputs.add(event.key);
      if (event.key !== outputTrackingKey) { syncRecordIndicators(); decorate(); }
    });
    function refreshFolderPrompts() {
      if (document.getElementById('new-node-dialog')?.open) nodeCreator.refreshPrompt();
      if (document.getElementById('work-status-dialog')?.open) workStatus.refreshPrompt();
      refreshEditorConnection();
    }
    function refreshEditorConnection() {
      if (!editor.open) return;
      const save = editor.querySelector('#comment-save');
      if (save && !draft?.session) save.textContent = store.ready ? tr('保存') : tr('连接目录并保存');
      const destination = editor.querySelector('#comment-destination');
      if (destination) {
        destination.hidden = store.ready;
        destination.textContent = store.ready ? '' : tr.folderPrompt();
      }
    }
    function refreshUI() {
      dialogues.refresh().catch(()=>{});
      searchRecords = null;
      if (!menu.hidden && (menuReturnFocus?.closest('.comment-record') || menu.matches('[data-related-files],[data-related-nodes]'))) closeMenu();
      if (store.ready && store.nodeStyle !== undefined) applyStoredNodeStyle(store.nodeStyle);
      const workspaceChanged = syncWorkspace(store.workbench);
      const customNodesChanged = syncCustomNodes(store.ready ? store.customNodes : embeddedNodes);
      let nodeEditsChanged = nodeEditor.apply();
      nodeEditsChanged = references.sync() || nodeEditsChanged;
      syncRecordIndicators();
      const trashChanged = syncNodeTrash(store.ready ? store.nodeTrash : embeddedTrash);
      nodeTrash.refresh();
      topButton.title = store.ready ? tr('点击管理笔记') : tr`连接${tr.pageFolder()}后可保存笔记`;
      refreshFolderPrompts();
      renderConnections();
      renderTaskRecords();
      if (manager.open) fillManager();
      onChange({nodeEditsChanged, customNodesChanged, trashChanged, workspaceChanged});
    }
    async function closeEditor(destination = null, event) {
      if (saving || draft?.targetBusy || draft?.picker?.dismiss(event)) return;
      if (draft?.session) return finishQueue(false);
      if (dirty && !await globalThis.ResearchDismiss.confirm(draft?.cached ? tr('内容尚未保存。关闭后，可在当前标签页重新打开草稿继续编辑。要关闭吗？') : tr('草稿未能暂存。关闭会丢失未保存的内容，仍要关闭吗？'), globalThis.ResearchDismiss.anchor(event), tr('关闭编辑'), {discardLabel: draft?.cached ? '' : tr('放弃并关闭')})) return;
      if (draft?.images) {
        nodeEditor.detachNote();
        if (dirty && draft.cached) {
          for (const [name, item] of draft.images) {
            if (!draft.body.includes(name)) {
              try { sessionStorage.removeItem(imageKey(name)); } catch (_) {}
            } else if (item.priorCopy) closedDraftCopies.set(name, item.priorCopy);
          }
        } else {
          releaseImages(draft);
          try { sessionStorage.removeItem(draft.key); } catch (_) {}
        }
      }
      clearPreview();
      editor.close(); draft = null; dirty = false;
      const returnAgent = editorReturnAgent, returnScope = editorReturnScope;
      editorReturnAgent = false; editorReturnScope = undefined;
      if (destination === 'connections') showConnections();
      else if (destination === 'tasks' || returnAgent) runner.open();
      else if (returnScope) showManager(returnScope);
    }
    globalThis.ResearchDismiss.bind(editor, event => closeEditor(null, event));
    globalThis.ResearchDismiss.bind(manager);
    globalThis.ResearchDismiss.bind(menu, event => {
      const picker = effortMenu.querySelector('.refinement-model[aria-expanded=true]');
      if (event?.key === 'Escape' && picker) picker.click();
      else closeMenu(true);
    }, () => !menu.hidden);
    window.addEventListener('beforeunload', event => { if (dirty || saving || store.htmlSync || changingProject) { event.preventDefault(); event.returnValue = ''; } });
    const draftKey = (nodeId, kind, id) => `atlas-comment-draft:${nodeId}:${kind}:${id || 'new'}`;
    function updateProcessButton() {
      const controls = document.querySelectorAll('#comment-save-run');
      if (!controls.length) return;
      const submitted = !dirty && draft?.submittedRevision && draft.submittedRevision === draft.original?.revision;
      const locked = saving || draft?.targetPending || draft?.targetBusy;
      document.getElementById('comment-save').disabled=!!locked;
      for (const control of controls) control.disabled = !!locked || !!submitted || !!draft?.runOptionsPending || !!draft?.targetUnavailable || !!(draft?.afterSend && !draft.body.trim());
      const effort = document.getElementById('comment-run-effort');
      if (effort) effort.disabled = saving || !!submitted || !!draft?.runOptionsPending || !draft?.runEffortReady;
      const model = document.getElementById('comment-run-model');
      if (model) model.disabled = saving || !!submitted || !draft?.runModelReady;
    }
    async function refreshRunEffort({modelChanged = false} = {}) {
      if (!editor.open || !draft || draft.session || draft.kind !== 'request' || saving) return;
      const current = draft, version = ++runEffortVersion;
      current.picker?.redraw();
      if (modelChanged) { current.runOptionsPending = true; updateProcessButton(); }
      const select = document.getElementById('comment-run-effort'), hint = document.getElementById('comment-run-effort-hint');
      const modelSelect = document.getElementById('comment-run-model');
      try {
        const options = await runner.effortOptions(current.nodeId, {model: current.runModel || undefined});
        if (!editor.open || draft !== current || version !== runEffortVersion || saving) return;
        const modelSignature = JSON.stringify([options.models, options.savedModel, options.defaultModel, options.online, current.runModel]);
        if (modelSelect.dataset.options !== modelSignature) {
          const inheritedModel = options.savedModel || options.defaultModel;
          const fallback = el('option', '', tr`沿用全局默认${inheritedModel ? tr`（${inheritedModel}）` : ''}`); fallback.value = '';
          modelSelect.replaceChildren(fallback);
          for (const model of options.models) { const option = el('option', '', model.name); option.value = model.model; modelSelect.append(option); }
          if (current.runModel && !options.models.some(model => model.model === current.runModel)) {
            const option = el('option', '', tr`${current.runModel}（${options.online ? tr('当前不可用') : tr('连接后核对')}）`);
            option.value = current.runModel; option.disabled = true; modelSelect.append(option);
          }
          modelSelect.value = current.runModel; modelSelect.dataset.options = modelSignature;
        }
        if (current.runOptionsPending && options.online && options.modelReady && current.runEffort && !options.efforts.includes(current.runEffort)) {
          current.runEffort = ''; storeDraft();
        }
        const chosen = current.runEffort || '', inherited = options.saved || options.defaultEffort;
        const signature = JSON.stringify([options, chosen]);
        if (select.dataset.options !== signature) {
          const fallback = el('option', '', tr`沿用全局默认${inherited ? tr`（${inherited}）` : ''}`); fallback.value = '';
          select.replaceChildren(fallback);
          for (const value of options.efforts) { const option = el('option', '', value); option.value = value; select.append(option); }
          if (chosen && !options.efforts.includes(chosen)) {
            const option = el('option', '', tr`${chosen}（${options.online ? tr('当前不可用') : tr('连接后核对')}）`);
            option.value = chosen; option.disabled = true; select.append(option);
          }
          select.value = chosen; select.dataset.options = signature;
        }
        current.runOptionsPending = false; current.runEffortReady = options.online;
        current.runModelReady = options.modelReady;
        hint.textContent = !options.online ? tr('连接本机服务后可选模型和推理强度。') : (!options.modelReady ? tr('当前服务未提供模型列表，请更新本机服务后选择模型。') : '');
        hint.hidden = !hint.textContent;
        updateProcessButton();
      } catch (error) {
        if (!editor.open || draft !== current || version !== runEffortVersion || saving) return;
        current.runOptionsPending = false; current.runModelReady = current.runEffortReady = false; updateProcessButton();
        hint.textContent = tr`模型与推理强度读取失败：${error.message}`; hint.hidden = false;
      }
    }
    setInterval(() => { if (editor.open && !saving) refreshRunEffort(); }, 2000);
    // The draft owns new files until save. A tab-local copy keeps a restored
    // Markdown token usable without writing files or retaining a file handle.
    // Keep only handles for checking uncertain copies when reopening in this page.
    const closedDraftCopies = new Map();
    const imageKey = name => 'helm.note-image:' + name;
    function releaseImages(current, savedBody = null) {
      for (const name of current.images.keys()) {
        if (savedBody !== null && !savedBody.includes(name)) continue;
        current.images.delete(name);
        try { sessionStorage.removeItem(imageKey(name)); } catch (_) {}
      }
    }
    function noteFiles(id) {
      const node = nodes.get(id);
      return node && !isDeleted(id) ? nodeSources(node) : [];
    }
    // Keep the native field in the layout. Only its rendered overlay changes,
    // so a switch never replaces the draft, selection or resize handle.
    const preview = el('div', 'comment-preview');
    preview.id = 'comment-preview'; preview.hidden = true;
    const citationHint = el('span', 'comment-citation-hint');
    citationHint.setAttribute('role','status');
    const draftUrls = new Map();
    let citationTimer, previewScroll;
    function clearPreview() {
      editor.classList.remove('choosing-image');
      clearTimeout(citationTimer);
      citationHint.textContent = '';
      if (preview.hidden) return;
      const input = document.getElementById('comment-body');
      previewScroll = {source:input.scrollTop, rendered:preview.scrollTop};
      preview.hidden = true;
      preview.replaceChildren();
      for (const url of draftUrls.values()) URL.revokeObjectURL(url);
      draftUrls.clear();
    }
    function draftImage(src) {
      const path = ResearchImages.imageParts(src);
      if (path?.length !== 4 || path[0] !== 'data' || path[1] !== 'images') return;
      const name = path[3], item = draft.images.get(name);
      if (!item || item.project !== path[2]) return;
      if (!item.file) return '';
      if (!draftUrls.has(name)) {
        const blob = item.file.slice(0, item.file.size, ResearchImages.mime(name));
        draftUrls.set(name, URL.createObjectURL(blob));
      }
      return draftUrls.get(name);
    }
    function showCitation(file) {
      citationHint.textContent = '[' + file.number + '] ' + file.title;
      clearTimeout(citationTimer);
      citationTimer = setTimeout(() => { citationHint.textContent = ''; }, 3200);
    }
    // A system chooser can blur the field without focusing another DOM control.
    for (const type of ['click','change','cancel']) editor.addEventListener(type, event => {
      if (event.target.id === 'inline-image-file') editor.classList.toggle('choosing-image', type === 'click');
    }, true);
    // Window blur, file pickers and the insertion menus are part of editing.
    // Switch only for a real click in the dialog or focus on another option.
    function previewMessage(event) {
      const target = event.target;
      if (!editor.open || !draft || draft.session || saving || !preview.hidden || target.closest('dialog') !== editor ||
          target.closest('.comment-writing-area,.comment-field-label,#inline-insert-menu,#inline-image-file') ||
          (event.type === 'focusin' && target === editor)) return;
      editor.classList.remove('choosing-image');
      const input = document.getElementById('comment-body');
      if (!input.value.trim() || input === document.activeElement) return;
      const record = {node_id:draft.nodeId, image_project:draft.imageProject};
      try {
        record.source_aliases = noteBindings({...draft, sourceKeys:new Map(draft.sourceKeys)}, true);
      } catch (_) {
        // A material changed identity. Do not point at its replacement.
        record.node_id = null;
      }
      const context = noteContext(record, draft.entryId, false, showCitation);
      ResearchReceiptMarkdown.render(preview, input.value, null, {...context, draftImage});
      preview.hidden = false;
      preview.scrollTop = previewScroll?.source === input.scrollTop ? previewScroll.rendered :
        input.scrollTop / Math.max(1, input.scrollHeight - input.clientHeight) * (preview.scrollHeight - preview.clientHeight);
    }
    editor.addEventListener('focusin', previewMessage);
    editor.addEventListener('click', previewMessage);
    preview.addEventListener('click', event => {
      if (!event.target.closest('a,button,img')) document.getElementById('comment-body').focus({preventScroll:true});
    });
    preview.addEventListener('contextmenu', event => {
      if (event.shiftKey || saving || event.target.closest('a,button,img')) return;
      event.preventDefault();
      const input = document.getElementById('comment-body');
      input.focus({preventScroll:true});
      input.dispatchEvent(new MouseEvent('contextmenu', event));
    });
    document.addEventListener('keydown', event => {
      if (!editor.open || event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
      if ((event.target !== document.body && event.target.closest('dialog') !== editor) ||
          event.target.closest('input,[contenteditable=true]') ||
          editor.matches('.choosing-image,:has(#inline-insert-menu:not([hidden]))') ||
          document.querySelector('dialog:modal:not(#comment-editor)')) return;
      event.preventDefault();
      if (!saving) saveEditor();
    });
    function attachMessage(current, input, cached) {
      const project = current.original?.project_id || ownerOf(current.nodeId);
      current.images = new Map();
      current.imageProject = cached?.imageProject || current.original?.image_project || project;
      current.sourceKeys = ResearchReceiptMarkdown.noteAliases(cached?.sourceKeys);
      for (const item of Array.isArray(cached?.images) ? cached.images : []) {
        const name = item?.name || item;
        if (!/^[a-f0-9-]{36}\.[a-z0-9]+$/i.test(name) || !ResearchImages.mime(name)) continue;
        let file;
        try {
          const raw = atob(sessionStorage.getItem(imageKey(name)) || '');
          if (raw) file = new File([Uint8Array.from(raw, ch => ch.charCodeAt(0))], name);
        } catch (_) { /* Refuse to commit missing draft attachments. */ }
        current.images.set(name, {file, cached:!!file, project:item.project || project, priorCopy:closedDraftCopies.get(name)});
        closedDraftCopies.delete(name);
      }
      nodeEditor.attachNote(input, () => project, {
        preview,
        task:current.kind === 'request',
        files: () => noteFiles(current.nodeId),
        async stage(file, name) {
          // A continuous task editor reuses its input, with a new draft after each send.
          const owner = draft;
          let cached = false;
          try {
            const reader = new FileReader();
            const raw = await new Promise((resolve, reject) => {
              reader.onload = () => resolve(reader.result.split(',')[1]);
              reader.onerror = reject;
              reader.readAsDataURL(file);
            });
            sessionStorage.setItem(imageKey(name), raw);
            cached = true;
          } catch (_) { /* Large files can still be saved while this editor stays open. */ }
          owner.images.set(name, {file, cached, project});
        }
      });
      if (Array.isArray(cached?.selection) && cached.selection.length === 2 && cached.selection.every(Number.isInteger))
        input.setSelectionRange(...cached.selection);
      const remember = () => { if (draft && input.isConnected && dirty && !saving) storeDraft(); };
      input.addEventListener('select', remember);
      input.addEventListener('blur', remember);
    }
    // A branch move can allocate a new citation ID while the tab still owns
    // a draft. Retain physical tracking IDs, never infer identity from a title.
    function noteBindings(current, saving) {
      const keys = current.sourceKeys, aliases = ResearchReceiptMarkdown.noteAliases(current.original?.source_aliases);
      if (!/\[\[(?:材料|source):/.test(current.body)) return [];
      const files = noteFiles(current.nodeId);
      for (const [, group] of current.body.matchAll(/\[\[(?:材料|source):([^\]\s]+)\]\]/g)) {
        for (const token of group.split(',')) {
          let key;
          try { key = decodeURIComponent(token); } catch (_) { continue; }
          const id = aliases.get(key) || key;
          const direct = files.find(file => file.id === id);
          if (!keys.has(key) && direct) keys.set(key, direct.tracking_id || id);
          if (!saving || !keys.has(key)) continue;
          const matches = files.filter(file => (file.tracking_id || file.id) === keys.get(key));
          if (matches.includes(direct)) continue;
          if (matches.length !== 1) throw Error(tr('草稿引用的材料已变化。请核对并重新插入引用，草稿仍保留。'));
          aliases.set(key, matches[0].id);
        }
      }
      return [...aliases];
    }
    const operating = new Set();
    let liveTasks=new Map();
    function updateLiveTasks() {
      const rows=runner.processing();
      liveTasks=new Map(rows.filter(row=>row.record).map(row=>[row.record.id,row]));
      return rows;
    }
    function queueIdentity({job,item}) {
      return JSON.stringify([job.service_instance,job.id,item?.id,item?.revision,job.queue_generation ?? 0]);
    }
    function queueButtons(row,host) {
      host.dataset.queueKey=queueIdentity(row);
      for (const [label,cls,action] of [[tr('编辑'),'comment-edit','pause'],[tr('取消发送'),'queue-cancel','cancel']]) {
        const control=button(label,'toolbar-button '+cls,()=>queueCommand(row,action));
        control.disabled=operating.has(row.item.id);
        host.append(control);
      }
    }
    const queuedKey=record=>draftKey(record.node_id,'request',record.id)+':queued';
    function queuedDraft(record) {
      try {
        const saved=JSON.parse(sessionStorage.getItem(queuedKey(record)));
        if (saved?.workspace===ResearchDialogues.workspace() && saved.revision===record.revision &&
            saved.updated_at===record.updated_at && typeof saved.body==='string') return saved;
      } catch (_) {}
    }
    async function syncQueue() {
      await runner.refreshQueue();
      if (store.loading) await store.loading;
      await store.refresh();
    }
    async function queueCommand(row,action) {
      const {record}=row;
      if (operating.has(record.id) || saving || editor.open) return;
      if (action==='pause' && nodeEditor.busy() && !await finishDetailsBeforeTask()) return;
      if (operating.has(record.id) || editor.open) return;
      const origin=runner.isOpen()?runner.recordsHost:manager.open?manager:document;
      operating.add(record.id);
      let confirmed=false;
      try {
        const session=runner.queueSession(row);
        await runner.queueAction(session,action);
        confirmed=true;
        if (action==='pause') {
          if (editor.open || (origin===manager && !manager.open) || (origin===runner.recordsHost && !runner.isOpen()) ||
              (origin===document && document.querySelector('dialog:modal'))) {
            await runner.queueAction(session,'resume');
          } else await openEditor(record.node_id,'request',record,'',session);
        }
        await syncQueue();
        if (action==='cancel') notify(tr('已取消发送，任务已回到待处理。'));
      } catch (error) {
        notify(confirmed && !error.queueCode ? tr('操作已确认，请刷新任务记录核对。') : error.message,{error:true});
        await runner.refreshQueue().catch(()=>{});
      } finally {
        operating.delete(record.id);
        for (const card of document.querySelectorAll('.queue-actions'))
          if (card.dataset.requestId===record.id) for (const b of card.children) b.disabled=false;
      }
    }
    function queueLeaseLost(current,error) {
      if (current!==draft) return;
      clearInterval(current.lease);
      current.expired=error.message;
      editor.querySelector('.queue-editor-help').textContent=tr('本次编辑已失效。关闭不会重新排队，请核对任务记录。');
      const state=editor.querySelector('#comment-save-state');
      state.textContent=current.expired;
      state.dataset.state='error';
      editor.querySelector('#comment-save').disabled=true;
    }
    function maintainQueue(current) {
      current.lease=setInterval(async()=>{
        if (current!==draft || saving || current.renewing || current.expired) return;
        try { await (current.renewing=runner.queueAction(current.session,'renew')); }
        catch(error) { queueLeaseLost(current,error); }
        finally { current.renewing=null; }
      },45000);
    }
    async function finishQueue(saveChanges) {
      const current=draft, session=current.session;
      if (saving || (saveChanges && current.expired)) return;
      const input=editor.querySelector('#comment-body'), state=editor.querySelector('#comment-save-state');
      if (saveChanges && !ResearchFields.check(input)) return;
      if (!saveChanges && dirty && !current.cached &&
          !await ResearchDismiss.confirm(tr('草稿未能暂存。关闭会丢失未保存的内容，仍要关闭吗？'),null,tr('关闭编辑'),{discardLabel:tr('放弃并关闭')})) return;
      if (draft!==current || saving) return;
      saving=true; input.readOnly=true;
      editor.querySelector('#comment-save').disabled=true;
      try {
        if (current.renewing) await current.renewing.catch(()=>{});
        if (current.expired && saveChanges) return;
        if (!current.expired) {
          state.textContent=saveChanges?tr('正在保存……'):tr('正在恢复排队……');
          await runner.queueAction(session,saveChanges?'save':'resume',
            input.value===session.body.replace(/\r\n?/g,'\n')?session.body:input.value);
          if (saveChanges) try { sessionStorage.removeItem(current.key); } catch (_) {}
        }
        clearInterval(current.lease);
        clearPreview();
        editor.close(); draft=null; dirty=false;
        const top=editorReturnAgent, scope=editorReturnScope;
        editorReturnAgent=false; editorReturnScope=undefined;
        let feedback=current.expired || (saveChanges?tr('已保存，任务已按原顺序恢复排队。'):
          tr('已按原文恢复排队，未发送草稿。'));
        try { await syncQueue(); }
        catch (_) { if (!current.expired) feedback=tr('操作已确认，请刷新任务记录核对。'); }
        if (top) await runner.open();
        else if (scope) showManager(scope);
        notify(feedback,{error:!!current.expired});
      } catch (error) {
        if (current!==draft) return;
        if (['image','invalid'].includes(error.queueCode) && saveChanges) {
          state.textContent=error.message; state.dataset.state='error';
        } else queueLeaseLost(current,error);
        await runner.refreshQueue().catch(()=>{});
      } finally {
        saving=false;
        if (current===draft) {
          input.readOnly=false;
          editor.querySelector('#comment-save').disabled=!!current.expired;
        }
      }
    }

    function storeDraft() {
      if (!draft) return;
      const input = document.getElementById('comment-body');
      draft.body = input.value;
      if (draft.session) {
        dirty=draft.body!==draft.original.body.replace(/\r\n?/g,'\n');
        try {
          if (dirty) sessionStorage.setItem(draft.key,JSON.stringify({body:draft.body,workspace:ResearchDialogues.workspace(),
            revision:draft.original.revision,updated_at:draft.original.updated_at}));
          else sessionStorage.removeItem(draft.key);
          draft.cached=true;
        } catch (_) {draft.cached=false;}
        const state=editor.querySelector('#comment-save-state');
        state.textContent=draft.expired || (dirty?tr('未保存到文件'):tr('此任务已暂停，其他任务可继续处理。'));
        state.dataset.state=draft.expired?'error':dirty?'unsaved':'saved';
        return;
      }
      const saved = draft.original?.routing;
      const original = draft.original?.body || '';
      dirty = !!draft.pendingWrite || draft.body !== original.replace(/\r\n?/g, '\n') || !!(draft.picker && draft.original && (
        !ResearchDialogues.same(draft.target,saved.target) || (draft.runModel || null)!==saved.model ||
        (draft.runEffort || null)!==saved.effort));
      try {
        const images = draft.images && [...draft.images].filter(([name]) => draft.body.includes(name))
          .map(([name, item]) => ({name, project:item.project}));
        noteBindings(draft, false);
        sessionStorage.setItem(draft.key, JSON.stringify({body: draft.body,
          images, selection:images && [input.selectionStart, input.selectionEnd],
          imageProject:draft.imageProject, sourceKeys:draft.sourceKeys && [...draft.sourceKeys],
          runModel: draft.runModel, runEffort: draft.runEffort,
          target:(draft.targetChanged || draft.pendingWrite) && draft.body.trim() ? draft.target : undefined, workspace:ResearchDialogues.workspace(),
          writeId:draft.writeId, pendingRecord:draft.pendingWrite?.next, revision:draft.original?.revision}));
        draft.cached = !images || images.every(({name}) => draft.images.get(name).cached);
      } catch (_) { draft.cached = false; }
      const state = document.getElementById('comment-save-state'); state.textContent = dirty ? tr('未保存到文件') : (draft.original ? tr('当前内容已保存') : tr('填写后点击保存')); state.dataset.state = dirty ? 'unsaved' : 'saved';
      if (draft.pendingWrite) {
        state.textContent = tr('尚无法确认保存结果。恢复连接后请重试，将先核对原记录。');
        state.dataset.state = 'error';
      }
      updateProcessButton();
    }
    async function finishDetailsBeforeTask() {
      if (await nodeEditor.save()) return true;
      notify(tr('节点详情尚未保存，请完成保存后再提交 AI 任务。'), {error: true});
      return false;
    }
    async function openEditor(entryId, kind, original = null, problem = '', session = null) {
      if (saving || editor.open) return;
      if (!session && kind==='request' && original) {
        try { await runner.guardEdit(original); }
        catch (error) { notify(error.message,{error:true}); return; }
        if (saving || editor.open) return;
      }
      if (kind === 'request' && nodeEditor.busy() && !await finishDetailsBeforeTask()) return;
      editorReturnAgent = runner.isOpen(); if (editorReturnAgent) runner.close();
      editorReturnScope = manager.open && managerScope ? {...managerScope} : undefined;
      closeMenu(); if (manager.open) manager.close();
      const node = nodes.get(entryId);
      if (node) jumpTo(entryId);
      const nodeId = original?.node_id || references.identity(entryId);
      const key = session ? queuedKey(original) : draftKey(nodeId, kind, original?.id);
      let cached;
      try { cached = JSON.parse(sessionStorage.getItem(key)); } catch (_) { /* Start from the saved record. */ }
      const routed=!session && kind==='request' && (!original || !!original.routing);
      if (cached?.workspace && (cached.workspace!==ResearchDialogues.workspace() || cached.revision!==original?.revision)) cached=null;
      if (session) cached=queuedDraft(original);
      else if (!cached && original && kind==='request' && queuedDraft(original)) cached={...queuedDraft(original),
        target:original.routing?.target, runModel:original.routing?.model,runEffort:original.routing?.effort};
      const pending = cached?.pendingRecord;
      draft = {nodeId, entryId, kind, original, key, session,
        writeId:cached?.writeId,
        pendingWrite:pending && pending.node_id===nodeId && pending.kind===kind &&
          (!original || pending.id===original.id) ? {next:pending} : null,
        runModel: cached?.runModel ?? original?.routing?.model ?? '',
        runEffort: cached?.runEffort ?? original?.routing?.effort ?? '', body: cached?.body ?? original?.body ?? '',
        target:cached?.target || original?.routing?.target, targetChanged:!!cached?.target};
      editor.dataset.assistantNode = nodeId;
      clearPreview(); previewScroll = null;
      editor.replaceChildren();
      const header = el('div', 'comment-dialog-header');
      header.append(el('h2', '', kind === 'note' ? (original ? tr('编辑笔记') : tr('添加笔记')) : (original ? tr('编辑AI任务') : tr('添加AI任务'))));
      const body = el('div', 'dialog-body');
      editor.append(header, body);
      body.append(el('p', 'comment-node-label', node?.title || original?.node_title || nodeId));
      const fieldLabel = el('label', 'comment-field-label', kind === 'note' ? tr('笔记内容') : tr('AI任务内容')); fieldLabel.htmlFor = 'comment-body';
      const input = el('textarea', 'comment-body'); input.id = 'comment-body'; input.value = draft.body; input.rows = 8;
      input.placeholder = kind === 'note' ? tr('请输入') : tr('请输入任务');
      input.setAttribute('aria-label', fieldLabel.textContent);
      ResearchFields.required(input, fieldLabel);
      input.addEventListener('focus', clearPreview);
      input.addEventListener('input', () => { clearPreview(); previewScroll = null; storeDraft(); });
      const state = el('p', 'comment-save-state'); state.id = 'comment-save-state'; state.setAttribute('role', 'status');
      if (routed) {
        draft.targetPending=true;
        draft.picker=dialogues.picker(draft,editor,storeDraft,updateProcessButton);
        draft.picker.root.inert=true;
        body.append(draft.picker.root);
      }
      const area = el('div', 'comment-writing-area');
      fieldLabel.append(citationHint);
      area.append(input, preview);
      body.append(fieldLabel, area, el('p', session?'comment-help queue-editor-help':'comment-help', session ?
        tr('保存后按原顺序恢复排队。直接关闭会按原文排队，草稿保留在本页。请保留原有图片及顺序。') :
        tr('右键可插入公式、图片或材料引用。')));
      if (!session) attachMessage(draft, input, cached);
      const destination = el('p', 'comment-help');
      destination.id = 'comment-destination'; body.append(destination);
      const actions = el('div', 'comment-editor-actions');
      const save = button('', 'comment-primary', () => saveEditor()); save.id = 'comment-save';
      actions.append(save);
      if (session) {
        save.textContent=tr('保存');
        maintainQueue(draft);
      } else if (kind === 'request') {
        const process = button(tr('保存并发送'), 'comment-primary comment-save-run', () => saveEditor(draft?.picker?'target':'project')); process.id = 'comment-save-run';
        actions.append(process);
        const connections = button(tr('查看连接状态'), 'toolbar-button', event => closeEditor('connections', event));
        connections.id = 'comment-run-connections'; connections.hidden = true; actions.append(connections);
      }
      if (kind==='note') actions.append(el('span', 'comment-help', tr('Ctrl + S 保存')));
      const footer = el('div', 'dialog-footer'); footer.append(state);
      if (!session && kind === 'request') {
        const settings = el('div', 'comment-run-settings');
        const modelLabel = el('label', '', tr('模型')), modelSelect = el('select'); modelSelect.id = 'comment-run-model';
        modelSelect.title = routed ? tr('设置随任务保存，沿用全局时在发送时取值。') : tr('仅用于本次提交；全局默认值在右上角「AI任务」中设置。');
        const modelFallback = el('option', '', tr('沿用全局默认')); modelFallback.value = ''; modelSelect.append(modelFallback); modelSelect.disabled = true;
        modelSelect.addEventListener('change', () => { draft.runModel = modelSelect.value; storeDraft(); refreshRunEffort({modelChanged: true}); });
        modelLabel.append(modelSelect);
        const label = el('label', '', tr('推理强度')), select = el('select'); select.id = 'comment-run-effort';
        select.title = routed ? tr('设置随任务保存，沿用全局时在发送时取值。') : tr('仅用于本次提交；全局默认值在右上角「AI任务」中设置。');
        const fallback = el('option', '', tr('沿用全局默认')); fallback.value = ''; select.append(fallback); select.disabled = true;
        select.addEventListener('change', () => { draft.runEffort = select.value; storeDraft(); }); label.append(select);
        const hint = el('p', 'comment-help'); hint.id = 'comment-run-effort-hint'; hint.hidden = true; hint.setAttribute('role', 'status');
        select.setAttribute('aria-describedby', hint.id); modelSelect.setAttribute('aria-describedby', hint.id);
        settings.append(modelLabel, label); body.append(settings, hint);
      }
      footer.append(actions); editor.append(footer);
      if (!editor.open) editor.showModal();
      refreshEditorConnection();
      storeDraft(); input.focus({preventScroll: true}); refreshRunEffort();
      if (routed) {
        const current=draft;
        try {
          const fallback=await dialogues.initial(current);
          if (current!==draft) return;
          current.target ||= fallback;
          current.preferenceLoaded=store.ready;
          current.picker.render();
          if (problem) current.picker.report(problem);
        } catch(error) { if (current===draft) state.textContent=error.message; }
        finally {
          if (current===draft) {
            current.targetPending=false; current.picker.root.inert=false;
            updateProcessButton();
          }
        }
      }
    }
    function submittedMessage(state) {
      state.dataset.state='saved';
      const progress = el('a', 'comment-progress-link', tr('AI任务'));
      progress.href = '#node-agent-dialog';
      progress.addEventListener('click', event => {
        event.preventDefault();
        closeEditor('tasks');
      });
      const submitted = tr('已保存并提交任务');
      state.replaceChildren(tr`${submitted}，可从顶部「`, progress, tr('」查看进度。'));
    }
    function nextTask(previous, saved, input, keepChanges = false) {
      // A successful queue write ends this editing session. Reuse the dialog
      // controls, never the submitted record, its revision or its picker.
      const {entryId,nodeId,kind,runModel,runEffort,runModelReady,runEffortReady}=previous;
      const chosen=keepChanges ? previous.target : saved.routing?.target;
      const reusable=chosen && (keepChanges || chosen.kind!=='once');
      previous.picker?.dispose();
      const next=draft={entryId,nodeId,kind,key:draftKey(nodeId,kind),original:null,
        images:keepChanges ? previous.images : new Map(), imageProject:keepChanges ? previous.imageProject : ownerOf(nodeId),
        sourceKeys:keepChanges ? previous.sourceKeys : new Map(),
        body:keepChanges ? input.value : '',afterSend:true,runModel,runEffort,runModelReady,runEffortReady,
        target:reusable ? chosen : null,targetChanged:!!reusable,preferenceLoaded:!!reusable};
      clearPreview(); previewScroll = null;
      input.value=next.body;
      editor.querySelector('h2').textContent=tr('添加AI任务');
      editor.querySelector('.dialog-feedback')?.remove();
      for (const select of editor.querySelectorAll('.comment-run-settings select'))
        select.title=tr('设置随任务保存，沿用全局时在发送时取值。');
      next.picker=dialogues.picker(next,editor,storeDraft,updateProcessButton);
      editor.querySelector('.comment-field-label').before(next.picker.root);
      dirty=false;
      if (keepChanges) {
        storeDraft();
        if (next.cached) {
          try { sessionStorage.removeItem(previous.key); } catch (_) { /* Keep the edited text. */ }
        }
      }
      if (!reusable) {
        // A one-time or legacy launch has no reusable destination of its own.
        next.targetPending=true;
        next.picker.root.inert=true;
        dialogues.initial(next).then(target=>{
          if (draft!==next) return;
          next.target=target;
          next.preferenceLoaded=store.ready;
        }).catch(()=>{}).finally(()=>{
          if (draft!==next) return;
          next.targetPending=false;
          next.picker.root.inert=false;
          next.picker.render();
          if (!next.target) next.picker.report('stale');
        });
      }
    }
    function bindSaved(saved, recovering = false) {
      // Bind the confirmed revision before any fallible list read or submission.
      const oldKey = draft.key;
      draft.original = saved;
      draft.key = draftKey(saved.node_id, saved.kind, saved.id);
      draft.refreshPending = true;
      dirty = false;
      try { sessionStorage.removeItem(oldKey); } catch (_) { /* The disk copy is authoritative. */ }
      releaseImages(draft, recovering ? saved.body : null);
      if (recovering) {
        storeDraft(); // Text or attachments may have changed while offline.
        if (!dirty) try { sessionStorage.removeItem(draft.key); } catch (_) {}
      }
    }
    async function saveEditor(sessionMode = null) {
      if (!draft || saving || draft.targetPending || draft.targetBusy) return;
      if (draft.session) return finishQueue(true);
      const state = document.getElementById('comment-save-state'), input = document.getElementById('comment-body'), save = document.getElementById('comment-save');
      if (!ResearchFields.check(input)) return;
      if (draft.original && !dirty && !sessionMode && !draft.refreshPending) { state.textContent = tr('当前内容已保存，无需重复保存。'); return; }
      const model = draft.runModel || undefined, effort = draft.runEffort || undefined;
      saving = true; save.disabled = true; input.disabled = true;
      if (draft.picker) draft.picker.root.inert=true;
      updateProcessButton();
      const connections = document.getElementById('comment-run-connections'); if (connections) connections.hidden = true;
      state.textContent = tr('正在保存……');
      const current=draft;
      let committed = !!current.original && !dirty;
      try {
        if (current.pendingWrite) {
          const observed = await store.resolveEditorWrite(current.pendingWrite, current.original);
          current.pendingWrite = null;
          if (observed) bindSaved(observed, true);
          else storeDraft();
          committed = !!current.original && !dirty;
        }
        if (current.refreshPending && !dirty) {
          await store.refreshSaved(current.original);
          current.refreshPending = false;
          if (!sessionMode) {
            state.textContent = tr('当前内容已保存');
            state.dataset.state = 'saved';
            return;
          }
        }
        // A lost write acknowledgement is not a failed submission. Resolve
        // the exact queue entry before writing or submitting another revision.
        if (current.unconfirmed) {
          if (await current.unconfirmed()) {
            const changed=dirty;
            nextTask(current,current.original,input,changed);
            if (changed) state.textContent=tr('上一条任务已提交，当前内容作为新草稿保留，尚未发送。');
            else submittedMessage(state);
            return;
          }
          current.unconfirmed=null;
        }
        const node = nodes.get(draft.nodeId);
        const record = {...draft.original, id: draft.original?.id || (draft.writeId ||= crypto.randomUUID()), kind: draft.kind,
          project_id: draft.original?.project_id || ownerOf(draft.nodeId), node_id: draft.nodeId,
          node_title: node?.title || draft.original?.node_title || draft.nodeId,
          ...(!draft.original || (draft.kind==='note' && !draft.original.created_at) ? {created_at:new Date().toISOString()} : {}),
          body: input.value, deleted: false};
        const source_aliases = noteBindings(draft, true);
        const origins = ResearchReceiptMarkdown.noteOrigins({
          body:record.body, project_id:draft.imageProject, source_aliases
        }, record.project_id);
        delete record.image_project;
        delete record.source_aliases;
        Object.assign(record, origins);
        if (draft.kind === 'request') {
          record.request_type ??= 'task';
          if (draft.picker) {
            if (!store.ready) await store.connect();
            if (!draft.preferenceLoaded && !draft.targetChanged && !draft.original) {
              const previous=draft.target;
              draft.target=await dialogues.initial(draft);
              draft.preferenceLoaded=true;
              draft.picker.render();
              if (sessionMode && !ResearchDialogues.same(previous,draft.target)) throw ResearchDialogueUI.fail('stale');
            } else await dialogues.refresh();
            const code=dialogues.catalog(draft.nodeId).issue(draft.target);
            if (code) { draft.picker.report(code); throw ResearchDialogueUI.fail(code); }
            if (draft.original?.routing && draft.original.routing.workspace_id!==ResearchDialogues.workspace())
              throw ResearchDialogueUI.fail('workspace');
            record.routing=ResearchDialogues.routing(draft.target,model,effort);
          }
          delete record.execution_project;
          if (dirty) delete record.generated_task;
          record.context = node ? {id: node.id, title: node.title, parent: node.parent, question: node.question, summary: node.summary, source_ids: node.source_ids} : draft.original?.context;
          record.target_changes ??= [];
        }
        const newTaskSaved = !sessionMode && !draft.original && record.kind === 'request' && (!record.agent_role || record.agent_role === 'project');
        if (!draft.original || dirty) {
          const write=async()=>{
            if (draft.original && record.kind==='request') await runner.guardEdit(draft.original);
            return store.save(record, draft.original, {editorSave:true, rememberTarget:!!draft.picker, noteImages:draft.images});
          };
          const next = draft.original && record.kind==='request' && navigator.locks ?
            await navigator.locks.request('atlas-task-submit',write) : await write();
          bindSaved(next);
          committed = true;
          await store.refreshSaved(next);
          draft.refreshPending = false;
        } else {
          releaseImages(draft);
          try { sessionStorage.removeItem(draft.key); } catch (_) {}
        }
        const saved = draft.original;
        state.textContent = newTaskSaved ? tr('已保存，尚未发送。') : tr('已保存到本地文件'); state.dataset.state = 'saved';
        if (sessionMode && saved.kind === 'request') {
          state.textContent = tr('已保存，正在提交任务……');
          draft.failedRevision=null; draft.picker?.clearIssue();
          const ordinary=!saved.agent_role || saved.agent_role==='project';
          await runner.start(current.entryId, saved, {model, effort, sessionMode, fromEditor:ordinary});
          if (draft!==current || !editor.open) return;
          if (current.failedRevision===saved.revision) { state.textContent=tr('任务未发送，请核对目标对话。'); return; }
          if (ordinary) nextTask(current,saved,input);
          else current.submittedRevision = saved.revision;
          submittedMessage(state);
        }
        // The fixed footer already reports the completed disk write.
      } catch (error) {
        if (error.pendingWrite || current.pendingWrite) {
          if (error.pendingWrite) {
            current.pendingWrite = error.pendingWrite;
            for (const [name, handle] of error.copies) current.images.get(name).priorCopy = handle;
          }
          storeDraft();
          if (!error.pendingWrite) state.textContent += ' ' + error.message;
          return;
        }
        if (committed && current.refreshPending) {
          state.textContent = current.kind === 'request'
            ? tr('已保存，未发送。列表刷新失败，请点击“保存”重新核对。')
            : tr('已保存。列表刷新失败，请点击“保存”重新核对。');
          state.dataset.state = 'error';
          if (error.message) state.textContent += ' ' + error.message;
          return;
        }
        if (error.unconfirmed) {
          current.unconfirmed=error.unconfirmed;
          state.textContent=error.message;
          state.dataset.state='error';
          return;
        }
        state.textContent = committed ? tr`已保存，未发送。${error.message}` : tr`${message(error)}（尚未保存）`; state.dataset.state = 'error';
        if (connections && error.code === 'SERVICE_OFFLINE') connections.hidden = false;
        if (error.routeError) draft.picker?.report(error.routeError);
      }
      finally {
        refreshEditorConnection();
        saving=false; save.disabled=false; input.disabled=false;
        if (draft?.picker) draft.picker.root.inert=!!draft.targetPending;
        updateProcessButton();
        if (draft!==current && draft?.afterSend && editor.open) {
          input.focus({preventScroll:true});
          input.scrollIntoView({block:'nearest'});
          refreshRunEffort();
        }
      }
    }
    function handoffPath(relative) {
      const url = new URL(relative, document.baseURI);
      if (url.protocol !== 'file:') return url.href;
      const path = decodeURIComponent(url.pathname);
      return url.host ? '//' + url.host + path : path.replace(/^\/(?=[a-z]:\/)/i, '');
    }
    function handoffText(record) {
      const claim = store.claimFor(record);
      const entry = handoffPath(data.build.interaction_entry), base = entry.replaceAll('\\', '/').replace(/\/README\.md$/, '');
      const overview = base.slice(0, base.lastIndexOf('/'));
      const editing = record.agent_role === 'overview-editor';
      const project = data.projects.find(p => p.root_id === record.project_id);
      const versioned = project?.base_revision;
      const lines = [
        `Follow the Research Helm handoff procedure in ${entry}`,
        `Task ID: ${record.id}. Revision at copy time: ${record.revision}. Reread the original and verify the latest revision before starting.`,
        `Request file: ${base}/requests/${record.id}.json`, `Node: ${record.node_title || record.node_id}`,
        "For Research Helm scripts, use runtime/python/python.exe in the Helm directory. Use system Python only if the bundled interpreter is missing.", globalThis.ResearchNodeAgent.replyGuide
      ];
      if (versioned) lines.push(`Read the current node at the start: python "${overview}/tools/overview_assistant.py" node "${record.node_id}" --disk`,
        'effective_node contains the saved text. pending_research lists submissions awaiting confirmation.');
      if (editing) {
        const editorDirectory = `${overview}/agents/overview-editor`;
        lines.push('Role: independent node editor (overview-editor). Use a separate session from the research project and Research Helm.',
          `Working directory: ${editorDirectory}`, `Required editing rules: ${editorDirectory}/AGENTS.md`,
          'Refine only the selected original node. Check relevant sources and the current revision before saving.');
        if (versioned) lines.push('After claiming, reread the text. Use save-edit --id REQUEST_ID --token CLAIM_TOKEN --fields-file edits.json. The tool saves changes to interactions/node-edits with undo history.');
      }
      if (project) {
        const research = overview.slice(0, overview.lastIndexOf('/'));
        const directory = `${research}/${project.directory}`;
        lines.push(`${editing ? 'Source project directory' : 'Working directory'}: ${directory}`, `Required rules: ${directory}/AGENTS.md`);
        if (!editing) lines.push(`Project state: ${research}/${project.state_path}`);
      }
      if (claim?.status === 'active') lines.push(`Revision ${claim.request_revision} is claimed by ${claim.owner}. Check the handoff first. Do not duplicate work.`);
      if (store.resultFor(record)?.status === 'blocked') lines.push(`Blocked receipt: ${base}/results/${record.id}.r${record.revision}.json. Check prior changes before continuing the unfinished work.`);
      lines.push('Verify the user’s assignment and completion criteria. Run claim before starting, including claim --read-only for read-only work. Do not take over an active claim unless the previous executor has stopped and the user explicitly requests a takeover. A claim grants no additional authority.',
        'Completion criteria: meet the explicit request below and report verification. Clarify ambiguity first. Do not read private notes.');
      if (editing) lines.push('Preserve the main conclusion and evidence status. Verify the edit. Leave research records, node structure and scientific verification dates unchanged.');
      else if (versioned) lines.push('Answer read-only questions directly. Update project records for research progress. Only if the user explicitly requests submission, submit changes via build.py --propose with --task-id REQUEST_ID --claim-token CLAIM_TOKEN.');
      lines.push('After verification, use your claim token to record result --status done for the matching revision. If blocked, interrupted or handing off, first record result --status blocked with the reason, progress, changed files, outstanding work and where to resume. Then release only your own claim.',
        `Task tool: ${handoffPath(data.build.task_tool)}`, 'Request text:', record.body);
      return lines.join('\n');
    }
    async function copyTask(record, card) {
      const text = handoffText(record);
      try { await navigator.clipboard.writeText(text); notify(tr('接手说明已复制，可粘贴到目标对话。')); }
      catch (_) {
        if (card.matches('details')) card.open=true;
        let field = card.querySelector('.comment-handoff-text');
        if (!field) { field = el('textarea', 'comment-body comment-handoff-text'); field.readOnly = true; field.setAttribute('aria-label', tr('接手说明，可手动复制')); card.append(field); }
        field.value = text; field.focus(); field.select(); notify(tr('浏览器未允许自动复制，接手说明已选中，请按 Ctrl+C。'));
      }
    }
    function openTaskInNode(card, record) {
      closeMenu();
      card?.closest('dialog[open]')?.close();
      showNodeRecords(record.node_id, record.id, record.kind);
    }
    function assistantTasks({id, node, query}) {
      const needle = typeof query === 'string' ? query.trim().toLocaleLowerCase() : '';
      const records = store.records.filter(record => record.kind === 'request' && !record.deleted &&
        (!id || record.id === id) && (!node || references.identity(record.node_id) === references.identity(node)) &&
        (!needle || record.body.toLocaleLowerCase().includes(needle)));
      return records.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    }
    function assistantTaskInfo(record) {
      const result = store.resultFor(record);
      const claim = store.claimFor(record);
      const app = globalThis.ResearchNodeAgent.appLink(result?.thread_id) ||
        globalThis.ResearchNodeAgent.appLink(runner.threadForTask(record));
      return {
        app_url: app?.href, id: record.id, node_id: record.node_id, node_title: record.node_title,
        path: nodeAddress(record.node_id, 'Uncategorized').map(part => part.title).join(' / '),
        target: record.routing?.target && ResearchDialogues.targetOf(record.routing.target),
        revision: record.revision, preview: record.body.split('\n', 1)[0].slice(0, 140), updated_at: record.updated_at,
        status: result?.status || (claim?.request_revision === record.revision ? claim.status : 'pending')
      };
    }
    function assistantTask(id) {
      if (typeof id !== 'string' || !id.trim()) throw new Error(tr('请提供 AI 任务 ID 或原文首行。'));
      const [record] = assistantTasks({id});
      if (record) return record;
      const matches = assistantTasks({query: id}).filter(task => task.body.split('\n', 1)[0].trim() === id.trim());
      if (matches.length === 1) return matches[0];
      if (matches.length) throw new Error(tr`有 ${matches.length} 条任务首行相同，请用 tasks 查询并指定任务 ID。`);
      throw new Error(tr('没有找到可用的 AI 任务，请重新查询。'));
    }
    function openAssistantTask(id) {
      const record = assistantTask(id);
      if (!nodes.has(record.node_id) || isDeleted(record.node_id)) throw new Error(tr('任务仍可读取，原节点目前无法定位。'));
      const dialog = document.activeElement?.closest('dialog:modal') || [...document.querySelectorAll('dialog:modal')].at(-1);
      if (dialog && dialog !== manager && dialog.id !== 'node-agent-dialog') throw new Error(tr('请先完成或关闭当前弹窗。'));
      if (nodeEditor.editing()) throw new Error(tr('请先保存或收起当前节点编辑。'));
      const selector = `[data-record-id="${CSS.escape(record.id)}"]`;
      const card = dialog?.querySelector(selector);
      if (dialog && !card) dialog.close();
      openTaskInNode(card, record);
      const target = document.getElementById('node-ai-task-records')?.querySelector(selector);
      if (!target?.open) throw new Error(tr('节点已定位，任务记录未能展开。'));
      return assistantTaskInfo(record);
    }
    // Deletion is a visibility change, local to the private note. Keep neither
    // a second copy of the body nor a preview in shared workspace history.
    function noteDeletionHistory(record) {
      const rows = record.deletion_history === undefined ? [] : record.deletion_history;
      const ids = new Set();
      const validDate = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d/.test(value) && Number.isFinite(Date.parse(value));
      if (!Array.isArray(rows) || !rows.every((row, index) => {
        if (row?.kind !== 'note-delete' || row.project !== record.project_id || row.nodeId !== record.node_id ||
            row.data?.noteId !== record.id || !Number.isSafeInteger(row.data.revision) ||
            row.data.revision < 1 || row.data.revision > record.revision ||
            typeof row.id !== 'string' || !/^[a-z0-9-]{8,80}$/i.test(row.id) || ids.has(row.id) || !validDate(row.date) ||
            (index > 0 && !row.undone) || (row.undone !== undefined && !validDate(row.undone))) return false;
        ids.add(row.id);
        return true;
      })) return null;
      if (record.deleted !== undefined && typeof record.deleted !== 'boolean') return null;
      if (rows.length && !rows[0].undone) return currentNoteDeletion(record, rows[0]) ? rows : null;
      return record.deletion_id === undefined && !(rows.length && record.deleted) ? rows : null;
    }
    function currentNoteDeletion(record, row) {
      // A later deletion supersedes older redo actions even if the body never changed.
      return record && record.deletion_history?.[0]?.id === row.id && row.data.revision === record.revision &&
        (row.undone ? record.deleted === false && !record.deletion_id :
          record.deleted === true && record.deletion_id === row.id);
    }
    const deletingNotes = new Set();
    async function deleteNote(record, origin) {
      if (!await ResearchDismiss.confirm(tr('删除这条笔记？可在「修改记录」中撤销。'), origin, tr('删除'), {removal: true})) return;
      if (deletingNotes.has(record.id)) return;
      deletingNotes.add(record.id);
      try {
        const previous = noteDeletionHistory(record);
        if (!store.ready || store.loadedDirectory !== store.directory || !previous || record.deleted)
          throw new Error(tr('笔记或修改记录已变化，请重新核对。'));
        const history = changeHistory.record(previous, {kind: 'note-delete', project: record.project_id,
          nodeId: record.node_id, title: nodes.get(record.node_id)?.title || record.node_id,
          data: {noteId: record.id, revision: record.revision}});
        await store.save({...record, deleted: true, deletion_id: history[0].id, deletion_history: history}, record, {preserveRevision: true});
        notify(tr('笔记已删除，可在「修改记录」中撤销。'), {origin});
      } catch (error) {
        await store.refresh().catch(() => {});
        notify(tr`删除未完成。${error.message}`, {error: true, origin});
      } finally { deletingNotes.delete(record.id); }
    }
    async function applyNoteDeletion(entry, {redo}) {
      const record = store.records.find(r => r.kind === 'note' && r.id === entry.data.noteId);
      const history = record && noteDeletionHistory(record);
      const latest = history?.[0];
      if (!store.ready || store.loadedDirectory !== store.directory || !latest || latest.id !== entry.id ||
          latest.undone !== entry.undone || Boolean(latest.undone) !== redo || !currentNoteDeletion(record, latest))
        throw new Error(tr('笔记或修改记录已变化，请重新核对。'));
      const matches = row => row.id === entry.id;
      const next = {...record, deleted: redo, deletion_history:
        redo ? changeHistory.markRedone(history, matches) : changeHistory.markUndone(history, matches)};
      if (redo) next.deletion_id = entry.id;
      else delete next.deletion_id;
      // save checks the full displayed record against disk, including edits by other windows.
      try { await store.save(next, record, {preserveRevision: true}); }
      catch (error) { await store.refresh().catch(() => {}); throw error; }
    }
    function taskDeletionHistory(record) {
      if (record?.kind !== 'request' || !Array.isArray(record.deletion_history)) return [];
      return record.deletion_history.filter(row => row?.kind === 'task-delete' && typeof row.date === 'string' && row.data?.requestId === record.id);
    }
    async function deleteTask(record, origin) {
      const active = store.claimFor(record)?.status === 'active' || runner.hasActiveTask(record.id);
      const question = tr('删除这条 AI 任务？可在「修改记录」撤销，已有回执和 App 对话会保留。') +
        (active ? tr('如果任务仍在执行，删除可能会中断整个批次。') : '');
      if (!await globalThis.ResearchDismiss.confirm(question, origin, tr('删除'), {removal: true})) return;
      if (deletingTasks.has(record.id)) return;
      deletingTasks.add(record.id);
      try {
        const history = changeHistory.record(taskDeletionHistory(record), {kind: 'task-delete', project: record.project_id,
          nodeId: record.node_id, title: record.node_title || nodes.get(record.node_id)?.title || 'AI 任务',
          description: record.body.trim().split('\n')[0].slice(0, 80), data: {requestId: record.id, revision: record.revision}});
        await store.save({...record, deleted: true, deletion_id: history[0].id, deletion_history: history}, record, {preserveRevision: true});
        notify(tr('任务已删除，可从「修改记录」恢复。'), {origin});
      }
      catch (error) {
        const result = error.taskVisibilitySaved || error.taskVisibilityUnknown ? error.message :
          tr`删除未完成。${error.message}`;
        notify(result, {error: true, origin});
      }
      finally { deletingTasks.delete(record.id); }
    }
    async function applyTaskDeletion(entry, {redo}) {
      await store.refresh();
      const record = store.records.find(r => r.id === entry.data.requestId && r.kind === 'request');
      const history = taskDeletionHistory(record);
      const current = history.find(row => row.id === entry.id);
      if (!current || current.data.revision !== record.revision || Boolean(current.undone) !== redo ||
          (redo ? record.deleted : !record.deleted || record.deletion_id !== entry.id)) {
        throw new Error(tr('任务或修改记录已变化，请重新核对。'));
      }
      const matches = row => row.id === entry.id;
      const next = {...record, deleted: redo, deletion_history: redo ? changeHistory.markRedone(history, matches) : changeHistory.markUndone(history, matches)};
      if (redo) next.deletion_id = entry.id;
      else delete next.deletion_id;
      await store.save(next, record, {preserveRevision: true});
    }
    const sendingCards=new Set();
    async function sendPending(entryId, record, control) {
      if (sendingCards.has(record.id) || !control.isConnected || editor.open || previewActive()) return;
      const origin=globalThis.ResearchDismiss.anchor(null,control);
      sendingCards.add(record.id);
      control.disabled=true;
      try {
        const submitted=await runner.start(entryId,record,{fromCard:true,
          sessionMode:record.session_mode==='new'?'new':'project'});
        if (!submitted) throw new Error(tr('暂时无法确认任务是否已提交。请先查看顶部「AI任务」中的记录，勿重复提交。'));
        notify(tr('已提交 1 条任务，可在顶部“AI任务”中查看进度。'),{origin});
      } catch (error) {
        notify(message(error,false),{error:true,origin});
      } finally {
        sendingCards.delete(record.id);
        control.disabled=false;
      }
    }
    async function retryTask(entryId, record, result, control, origin) {
      if (!await globalThis.ResearchDismiss.confirm(tr('继续处理这项任务？AI 会核对已有进展，接着完成剩余工作。'), origin, tr('继续'))) return;
      control.disabled = true;
      try {
        const submitted = await runner.start(entryId, record, {sessionMode: result.continuation?.session_mode === 'new' ? 'new' : 'project', retryResult: result});
        if (!submitted) throw new Error(tr('暂时无法确认任务是否已提交。请先查看顶部「AI任务」中的记录，勿重复提交。'));
        notify(tr('已请求继续处理，可从顶部「AI任务」查看进度。'), {origin});
      } catch (error) {
        notify(message(error), {error: true, origin});
        if (error.code === 'SERVICE_OFFLINE') showConnections();
      } finally { control.disabled = false; }
    }
    // These entries are only for the connected user's search, never the assistant or HTML snapshot.
    // The progress field is service-owned. An answer, error or executor
    // receipt can contain the very same words and must remain verbatim.
    const progressLabels = new Set(['正在回复','正在执行命令','正在修改文件','正在调用工具','正在检索','正在处理任务',
      '正在开启独立新对话','正在连接项目会话','正在连接独立' + document.documentElement.dataset.workspaceLabel + '编辑会话']);
    function interruptionReason(reason, code) {
      if (code === 'incomplete' && reason === 'Codex 本轮未完成' ||
          code === 'missing' && reason === '本轮未取得有效完成回执。' ||
          code === 'stopped' && reason === '任务已停止；已写入的修改保留，不会自动重启') return tr(reason);
      const partial = code === 'partial' && /^已完成 (\d+\/\d+) 条留言；部分留言尚未有有效完成回执，请查看节点留言的处理结果$/.exec(reason);
      return partial ? tr('已完成 {} 条留言；部分留言尚未有有效完成回执，请查看节点留言的处理结果', partial[1]) : reason;
    }
    function receiptText(result) {
      const {response, interruption_notice:code} = result;
      const note = '已有文件修改保留；尚未完成的部分需要核对后再继续。';
      if (!code || result.status !== 'blocked' || !result.interrupted_answer || result.continuation?.reason ||
          typeof response !== 'string' || !response.endsWith('\n' + note)) return response;
      const before = response.slice(0, -note.length - 1), start = before.lastIndexOf('\n') + 1;
      return before.slice(0, start) + interruptionReason(before.slice(start), code) + '\n' + tr(note);
    }
    let searchRecords = null;
    const answerText = new WeakMap();
    const recordKey = (record, part) => record.kind + '-' + record.id + '-' + part;
    function noteContext(record, entryId = record.node_id, showNode = false, onLocate) {
      const aliases = ResearchReceiptMarkdown.noteAliases(record.source_aliases);
      const remap = token => token.replace(/:([^\]\s]+)\]\]$/, (suffix, group) => {
        try {
          return ':' + group.split(',').map(key => {
            const id = aliases.get(decodeURIComponent(key));
            return id ? encodeURIComponent(id) : key;
          }).join(',') + ']]';
        } catch (_) { return suffix; }
      });
      const node = nodes.get(record.node_id);
      let files;
      function locate(id) {
        if (previewActive() || !nodes.has(entryId) || isDeleted(entryId) ||
            !noteFiles(record.node_id).some(file => file.id === id && file.path === files.get(id)?.path)) return;
        if (showNode || manager.open) {
          manager.close();
          if (runner.isOpen()) runner.close();
          jumpTo(entryId);
        }
        if (document.getElementById('detail-content').dataset.nodeId === entryId) {
          openSource(id);
          onLocate?.(files.get(id));
        }
      }
      return {
        project: [record.image_project,record.project_id].find(ResearchNodeEditor.validNodeId),
        label: token => node ? materialLinkText(remap(token), node) : tr('〔材料已移除〕'),
        renderSource(element) {
          files ??= new Map(noteFiles(record.node_id).map((file,i) => [file.id,{...file,number:i+1}]));
          element.textContent = remap(element.textContent);
          renderMaterialLinks(element, files, locate);
        }
      };
    }
    function recordSearchEntries(nodeId) {
      if (!store.ready || store.loadedDirectory !== store.directory) return [];
      if (!searchRecords) {
        searchRecords = new Map();
        for (const record of store.records) {
          if (record.deleted || archived.has(record.project_id)) continue;
          const owner = references.identity(record.node_id);
          if (!searchRecords.has(owner)) searchRecords.set(owner, []);
          const entries = searchRecords.get(owner);
          const add = (part, label, text) => {
            if (text) entries.push({key:recordKey(record, part), label, text, record:true});
          };
          const note = record.kind === 'note';
          let indexed;
          entries.push({key:recordKey(record,'body'), label:note ? tr('笔记') : tr('AI 任务'), record:true,
            get text() { return indexed ??= ResearchReceiptMarkdown.searchText(record.body, noteContext(record)); }});
          if (note) continue;
          const result = store.resultFor(record);
          if (!result) continue;
          const answer = visibleAnswer(result);
          if (answer) entries.push({
            key:recordKey(record, 'answer'), label:result.answer_batch_size > 1 ? tr('本批回答') : tr('AI 回答'), record:true,
            get text() {
              // Only parse answers in the searched project or branch.
              if (!answerText.has(result)) answerText.set(result, globalThis.ResearchReceiptMarkdown.searchText(answer));
              return answerText.get(result);
            }
          });
          add('receipt', answer ? tr('补充记录') : tr('处理记录'), receiptText(result));
        }
      }
      return searchRecords.get(references.identity(nodeId)) || [];
    }
    function recordBody(record, entryId, showNode) {
      const task = record.kind === 'request';
      const content = el('div', task ? 'comment-task-body' : 'comment-record-body');
      ResearchReceiptMarkdown.render(content, record.body, null, noteContext(record,entryId,showNode));
      // Markdown adds a newline after the closing block, outside the authored body.
      if (task && content.lastChild?.nodeValue === '\n') content.lastChild.remove();
      return content;
    }
    // Read the rendered prose once, skipping image destinations, code examples
    // and the duplicate text in KaTeX's visual and accessibility layers.
    function recordCaption(content) {
      const text = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      let line = '';
      while (text.nextNode()) {
        const node = text.currentNode;
        if (node.parentElement.closest('code,pre,.overview-math,.note-blocked-image')) continue;
        if (node.data.includes('![')) continue;
        line += line ? node.data : node.data.trimStart();
        if (line.includes('\n') || line.length >= 80) break;
      }
      return line.slice(0, 80).split('\n', 1)[0].trimEnd();
    }
    function recordPreview(record, content) {
      const preview = el('span', record.kind === 'request' ? 'comment-task-preview' : 'comment-note-preview');
      if (!record.body.includes('![')) {
        preview.textContent = ' · ' + record.body.split('\n', 1)[0].slice(0, 80);
        return preview;
      }
      const caption = recordCaption(content);
      if (caption) preview.textContent = ' · ' + caption;
      const images = content.querySelectorAll('img.overview-content-image');
      if (!images.length) return preview;

      // Use the same validated local URL and browser cache as the full body.
      // Leave the original title and alt text out of the private preview.
      const row = el('span', 'record-image-row');
      const thumb = el('img', 'record-thumbnail');
      thumb.alt = '';
      thumb.loading = 'lazy';
      thumb.decoding = 'async';
      thumb.addEventListener('click', event => event.preventDefault());
      thumb.addEventListener('load', () => ResearchImages.enablePreview(thumb), {once:true});
      thumb.addEventListener('error', () => thumb.replaceWith(el('span', 'record-image-missing', tr('图片不可用'))), {once:true});
      thumb.src = images[0].src;
      row.append(thumb);
      if (images.length > 1) row.append(el('span', 'record-image-count', tr`共 ${images.length} 张图`));
      preview.append(row);
      return preview;
    }
    function recordCard(record, showNode = false, entryId = record.node_id, processingRow = null) {
      const searchable = (element, part) => {
        element.dataset.searchKey = recordKey(record, part);
        return element;
      };
      const details = el('details', 'comment-record'); details.dataset.recordId = record.id;
      const result = store.resultFor(record);
      const isTask = record.kind === 'request';
      const claim = isTask && store.claimFor(record), matching = claim?.request_revision === record.revision;
      const blocked = result?.status === 'blocked', continuation = blocked ? result.continuation : null;
      const terminal = result?.status === 'done' || blocked;
      let state = record.kind === 'note' ? tr('笔记') : ({done: tr('已处理'), working: tr('处理中')}[result?.status] || tr('待处理'));
      if (blocked) state = {failed: tr('处理失败'), stopped: tr('已停止')}[continuation?.status] || tr('已中断');
      if (!terminal && claim?.status === 'active') state = matching ? tr('已认领') : tr('任务已更新，待交接');
      if (!terminal && matching && claim?.status === 'released') state = tr('待接手');
      const row=processingRow || (isTask ? liveTasks.get(record.id) : null);
      const pending=isTask && !row && !terminal;
      if (row) state=processingRow?tr('任务'):row.state;
      recordCards.set(details, {record, threadId: row?.job?.thread_id || result?.thread_id, row, pending});
      const summary = el('summary', '', state);
      const content = searchable(recordBody(record, entryId, showNode), 'body');
      summary.append(recordPreview(record, content));
      details.append(summary);
      if (showNode) {
        if (nodes.has(record.node_id)) {
          if (pending) details.append(el('p','comment-help',record.node_title));
          else if (isTask) details.append(button(record.node_title, 'comment-node-link', () => openTaskInNode(details, record)));
          else summary.append(el('span', 'note-node-name', record.node_title));
        }
        else details.append(el('p', 'comment-help', tr`原节点：${record.node_title}（当前图中已不存在，记录仍保留）`));
      }
      if (isTask) {
        const task = el('section', 'comment-task');
        task.append(el('h4', '', tr('任务')), content);
        if (!terminal && record.routing?.target?.kind==='branch')
          task.append(el('p','dialogue-warning',ResearchDialogueUI.message('retired-scope')));
        details.append(task);
      } else details.append(content);
      const saved = new Date(record.updated_at);
      const stamp = el('time', 'comment-help');
      if (Number.isFinite(saved.getTime())) stamp.dateTime = saved.toISOString();
      const fullDate = tr('保存于 ') + saved.toLocaleString('zh-CN', {hour12:false});
      const shortDate = saved.toLocaleString('zh-CN', {year:'numeric', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false});
      const actions = el('div', 'comment-record-actions');
      if (isTask) {
        const meta = el('div','task-meta-row');
        if (terminal && showNode && nodes.has(record.node_id)) {
          meta.append(button(tr('在节点中打开'), 'source-open-button comment-open-node', () => openTaskInNode(details, record)));
        }
        const openApp = terminal && !row && globalThis.ResearchNodeAgent.appLink(result?.thread_id);
        if (openApp) {
          openApp.classList.replace('toolbar-button', 'source-open-button');
          meta.append(openApp);
        }
        stamp.textContent = showNode ? fullDate : shortDate;
        meta.append(stamp);
        details.append(meta);
      } else {
        details.classList.add('note-record');
        if (showNode && nodes.has(record.node_id)) {
          actions.append(button(tr('在节点中打开'), 'source-open-button note-open-node', () => openTaskInNode(details, record)));
        }
        stamp.classList.add('note-time');
        stamp.append(el('span','note-full-date',fullDate),el('span','note-short-date',shortDate));
      }
      let receipt = details;
      if (result?.status === 'done') {
        const answer = visibleAnswer(result);
        if (answer) {
          const panel = el('section', 'comment-answer');
          const body = searchable(el('div', 'comment-answer-body'), 'answer');
          const project = data.projects.find(project => project.root_id === record.project_id);
          globalThis.ResearchReceiptMarkdown.render(body, answer, project?.directory);
          panel.append(el('h4', '', result.answer_batch_size > 1 ? tr('本批回答') : tr('回答')), body);
          details.append(panel);
        }
        receipt = el('details', 'comment-result comment-receipt');
        receipt.dataset.recordSection = `receipt-${record.id}`;
        receipt.append(el('summary', '', answer ? tr('补充记录') : tr('处理记录')));
        const files = Array.isArray(result.written_files) ? result.written_files.filter(path => typeof path === 'string' && path.trim()) : [];
        if (files.length) {
          const written = el('div', 'comment-written-files'), list = el('ul');
          for (const path of files) list.append(el('li', '', path));
          written.append(el('strong', '', tr('写入文件')), list);
          receipt.append(written);
        }
        receipt.append(searchable(el('p', 'comment-receipt-text', result.response), 'receipt'));
        details.append(receipt);
      }
      if (isTask) {
        if (claim) {
          const label = {active: tr('认领中'), released: tr('已释放'), done: tr('已完成')}[claim.status];
          receipt.append(el('p', receipt === details ? 'comment-result comment-claim' : 'comment-receipt-text comment-claim', tr`${label}：${claim.owner} · 版本 ${claim.request_revision}\n范围：${claim.scope}${!matching ? tr('\n此认领对应旧版本，执行前须重新核对。') : ''}`));
          const event = claim.history?.at(-1); if (event?.reason) receipt.append(el('p', 'comment-help', tr`交接说明：${event.reason}`));
        }
      }
      if (result && receipt === details) {
        const report = el('div', 'comment-result');
        if (blocked) {
          report.append(el('strong', '', tr('接续记录')));
          if (typeof result.interrupted_answer === 'string' && result.interrupted_answer.trim()) {
            report.append(el('p', 'comment-help', result.answer_batch_size > 1 ?
              tr('中断前收到的本批回答（未确认完成）') : tr('中断前收到的回答（未确认完成）')),
              el('p', 'comment-receipt-text', result.interrupted_answer));
          }
          if (continuation?.reason) report.append(el('p', 'comment-receipt-text',
            interruptionReason(continuation.reason, result.interrupted_answer && result.interruption_notice)));
          if (continuation?.last_progress) {
            const progress = continuation.last_progress;
            report.append(el('p', 'comment-help', tr`最后进度：${progressLabels.has(progress) ? tr.service(progress, 'editor-status') : progress}`));
          }
          if (continuation?.reply_forwarded_at) report.append(el('p', 'comment-help', tr('本机服务曾转交回复给 Codex。')));
        }
        report.append(searchable(el('p', 'comment-receipt-text', receiptText(result)), 'receipt'));
        details.append(report);
      }
      if (result?.status === 'done') {
        details.addEventListener('toggle', () => {
          // Restoring an expanded request after a new receipt is not a user read.
          if (details.restoringOpen) { delete details.restoringOpen; return; }
          if (details.open && details.isConnected && details.getClientRects().length &&
              unreadByNode.get(references.identity(record.node_id))?.get(record.id)===outputKey(record.id,record.revision))
            markOutputsRead(record.node_id, record.id);
        });
        if (actions.childElementCount) details.append(actions);
        return details;
      }
      if (row) {
        if (!processingRow && row.editable) {
          actions.classList.add('queue-actions');actions.dataset.requestId=record.id;
          queueButtons(row,actions);
          details.append(actions);
        }
        return details;
      }
      if (pending) {
        const send=button(tr('发送'),'toolbar-button comment-send',()=>sendPending(entryId,record,send));
        send.disabled=!!result || claim?.status==='active' || (matching && claim?.status==='done') ||
          !nodes.has(record.node_id) || runner.hasActiveTask(record.id);
        actions.append(send);
      }
      if (blocked && claim?.status !== 'active' && nodes.has(record.node_id)) {
        const retry = button(tr('继续'), 'toolbar-button comment-retry', event => retryTask(entryId, record, result, retry, globalThis.ResearchDismiss.anchor(event)));
        actions.append(retry);
      }
      actions.append(button(tr('编辑'), 'toolbar-button comment-edit', () => openEditor(entryId, record.kind, record)));
      if (!isTask) actions.append(button(tr('删除'), 'toolbar-button comment-delete', event => deleteNote(record, globalThis.ResearchDismiss.anchor(event))));
      if (isTask && !pending) {
        const handoff = button(tr('复制接手说明'), 'toolbar-button comment-handoff', () => copyTask(record, details));
        handoff.title = tr('粘贴到 AI 对话以继续任务。');
        handoff.setAttribute('aria-description', handoff.title);
        actions.append(handoff);
      }
      if (!isTask) actions.append(stamp);
      details.append(actions); return details;
    }
    function group(title, records, showNode = false, open = false, entryId) {
      const wrapper = el('details', 'comment-group'); wrapper.open = open;
      wrapper.dataset.commentGroup = title;
      wrapper.append(el('summary', '', `${title} · ${records.length}`));
      for (const record of records) wrapper.append(recordCard(record, showNode, entryId));
      if (!records.length) wrapper.append(el('p', 'comment-help', tr('暂无记录。')));
      return wrapper;
    }
    function taskGroups(filter, showNode, entryId, exclude = new Set()) {
      const active = store.list({...filter, kind: 'request'}).filter(record=>!exclude.has(record.id));
      const done = store.list({...filter, kind: 'request', archived: true}).filter(record=>!exclude.has(record.id));
      const pending = [], blocked = [];
      for (const record of active) (store.resultFor(record)?.status === 'blocked' ? blocked : pending).push(record);
      const groups = [group(tr('待处理'), pending, showNode, true, entryId),
        group(tr('已中断'), blocked, showNode, true, entryId)];
      groups.push(group(tr('已处理'), done, showNode, true, entryId));
      return groups;
    }
    function detailAddButton(label, className, action) {
      const add = button('', 'toolbar-button detail-add-button ' + className, action);
      add.title = label;
      add.setAttribute('aria-label', label);
      add.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>';
      return add;
    }
    function notesSection(node) {
      const section = el('section');
      section.id = 'node-interactions';
      if (store.ready) {
        section.append(group(tr('我的笔记'), store.list({nodeId: node.id, kind: 'note'}), false, false, node.id));
      } else {
        const placeholder = el('details', 'comment-group');
        placeholder.dataset.commentGroup = tr('我的笔记');
        placeholder.append(el('summary', '', tr('我的笔记')), el('p', 'comment-help', tr`连接${tr.pageFolder()}后可查看我的笔记。`));
        section.append(placeholder);
      }
      const actions = el('div', 'comment-quick-actions');
      actions.append(detailAddButton(tr('添加笔记'), 'add-note', () => openEditor(node.id, 'note')));
      section.append(actions);
      return section;
    }
    function taskSection(node) {
      const records = el('section'); records.id = 'node-ai-task-records'; records.tabIndex = -1;
      records.setAttribute('aria-label', tr('本节点的 AI 任务记录'));
      if (store.ready) {
        if (dialogues.loaded() && store.loadedDirectory===store.directory) records.dataset.loaded='true';
        records.append(...dialogues.sections(node,group));
      } else records.append(el('p', 'comment-help', tr`连接${tr.pageFolder()}后可查看本节点的 AI 任务记录。`));
      return records;
    }
    async function connect(reselect = false) {
      try { await store.connect(reselect); fillManager(); notify(tr('本地文件已连接。')); }
      catch (error) {
        notify(message(error, false), {error: error.name !== 'AbortError'});
      }
    }
    const scrollableRecord = '.comment-record, [data-history-id]';
    const viewSectionKey = item => item.dataset.recordId || item.dataset.historyId || item.dataset.commentGroup || item.dataset.recordSection;
    function captureManagerView(container = manager) {
      const body = container.querySelector('.dialog-body') || container;
      if (!container.closest('dialog')?.open || !body) return null;
      const bounds = body.getBoundingClientRect();
      const records = [...body.querySelectorAll(scrollableRecord)].map(item => ({id: viewSectionKey(item), rect: item.getBoundingClientRect()})).filter(item => item.rect.height > 0);
      const first = records.findIndex(item => item.rect.bottom > bounds.top);
      const candidates = first < 0 ? records.slice().reverse() : [...records.slice(first), ...records.slice(0, first).reverse()];
      const focused = document.activeElement;
      return {top: body.scrollTop, open: [...body.querySelectorAll('details')].map(item => [viewSectionKey(item), item.open]),
        anchors: candidates.map(item => ({id: item.id, offset: item.rect.top - bounds.top})),
        focus: container.contains(focused) ? {id: focused.id, queue:focused.closest('[data-queue-key]')?.dataset.queueKey,
          section:viewSectionKey(focused.closest('details') || focused), record: viewSectionKey(focused.closest(scrollableRecord) || focused), tag: focused.tagName, text: focused.textContent} : null};
    }
    function restoreManagerView(saved, container = manager) {
      if (!saved) return;
      const body = container.querySelector('.dialog-body') || container, open = new Map(saved.open);
      body.querySelectorAll('details').forEach(item => {
        const key = viewSectionKey(item);
        if (!open.has(key) || item.open === open.get(key)) return;
        if (open.get(key) && item.dataset.recordId) item.restoringOpen = true;
        item.open = open.get(key);
      });
      body.scrollTop = saved.top;
      const records = new Map([...body.querySelectorAll(scrollableRecord)].map(item => [viewSectionKey(item), item]));
      for (const anchor of saved.anchors) {
        const item = records.get(anchor.id);
        if (item?.getBoundingClientRect().height) {
          body.scrollTop += item.getBoundingClientRect().top - body.getBoundingClientRect().top - anchor.offset;
          break;
        }
      }
      if (saved.focus) {
        const {id,record,queue,tag,text,section}=saved.focus;
        // Identical labels on different jobs must never redirect a keyboard action.
        const scope=queue ? [...container.querySelectorAll('[data-queue-key]')].find(e=>e.dataset.queueKey===queue)
          : record ? records.get(record) : container;
        const byId=id && document.getElementById(id);
        const target=byId && scope?.contains(byId) ? byId : [...(scope?.querySelectorAll('button,summary,h3,a') || [])].find(item=>
          item.tagName===tag && item.closest('[data-queue-key]')?.dataset.queueKey===queue &&
          (tag==='SUMMARY' ? viewSectionKey(item.parentElement)===section : item.textContent===text));
        const fallback=queue ? container.querySelector('.agent-processing > summary') : null;
        (!target?.disabled && target?.getBoundingClientRect().height ? target : fallback || container).focus({preventScroll:true});
      }
    }
    function projectPicker(id, selection, projectIds, onChange, className) {
      const label = el('label', `comment-type-label ${className}`, tr('项目筛选'));
      const control = el('select'); control.id = id; label.htmlFor = id;
      const projects = new Map([['', tr('全部项目')], ...data.projects.map(project => [project.root_id, nodes.get(project.root_id)?.title || project.root_id])]);
      for (const project of [...projectIds, selection]) if (project && !projects.has(project)) projects.set(project, nodes.get(project)?.title || archived.get(project)?.title || project);
      for (const [value, text] of projects) { const option = el('option', '', text); option.value = value; control.append(option); }
      control.value = selection;
      control.addEventListener('change', () => onChange(control.value));
      label.append(control);
      return label;
    }
    function historyEditedByAI(row) {
      if (row.actor != null) return row.actor === 'ai';
      const revision = row.request_revision;
      if (row.kind !== 'edit' || !Number.isSafeInteger(revision) || revision < 1 ||
          !row.nodeId || !row.project || !store.ready || store.loadedDirectory !== store.directory) return false;
      const task = store.records.find(record => record.kind === 'request' && record.id === row.request_id);
      if (task?.agent_role !== 'overview-editor' || task.project_id !== row.project ||
          references.identity(task.node_id) !== row.nodeId || revision > task.revision) return false;
      if (revision === task.revision) return true;
      // A later request doesn't establish which earlier revision the editor handled.
      if (store.results.some(result => result.request_id === task.id && result.request_revision === revision)) return true;
      const claim = store.claimFor(task);
      return claim?.request_revision === revision && claim.edit_input?.node_id === row.nodeId &&
        claim.edit_input.project_id === row.project && !claim.read_only;
    }
    let historyActionPending = false;
    function historyText({kind, project, title, description, data}) {
      // Saved titles and descriptions can contain UI text or delimiters.
      if (kind === 'base-confirm' && Number.isSafeInteger(data?.revision) && data.revision > 0) {
        if (!Object.hasOwn(data, 'review_title') && title === '基础正文 v' + data.revision)
          title = tr('基础正文 v') + data.revision;
        if (!data.review_node && !data.review_all && Array.isArray(data.changes)) {
          const n = data.changes.length;
          if (description === `采纳 ${n} 项修改`)
            description = n === 1 ? tr('采纳 1 项修改') : tr`采纳 ${n} 项修改`;
        }
      } else if (kind === 'transfer' && data?.source && data.destination === project && data.source !== project) {
        const from = nodes.get(data.source)?.title, to = nodes.get(project)?.title;
        if (from && to && description === `从「${from}」移到「${to}」`)
          description = tr`从「${from}」移到「${to}」`;
      } else if (kind === 'trash' && data?.trashId && data.entry?.id === data.trashId && Array.isArray(data.entry.node_ids)) {
        const n = data.entry.node_ids.length;
        if (description === `共 ${n} 个节点`) description = tr`共 ${n} 个节点`;
      } else if (kind === 'project-trash' && data?.trashId && description === '从舰桥移除项目，研究文件夹保留在原处') {
        description = tr('从舰桥移除项目，研究文件夹保留在原处');
      }
      return {title, description};
    }
    function fillHistory(body, header) {
      const taskHistory = store.records.flatMap(taskDeletionHistory);
      const notes = new Map();
      const noteHistory = [];
      if (store.ready && store.loadedDirectory === store.directory) {
        for (const record of store.records) if (record.kind === 'note' && record.deletion_history) {
          notes.set(record.id, record);
          for (const row of noteDeletionHistory(record) || []) noteHistory.push(row);
        }
      }
      const research = data.projects.flatMap(p => (store.ready && store.researchHistory?.[p.root_id]) || p.research_history || []);
      const workspaceHistory = historyEntries();
      const events = [...workspaceHistory, ...taskHistory, ...noteHistory, ...(store.confirmationHistory || []), ...research];
      const savedEdits = store.ready ? nodeEditor.legacyHistory(new Set(events.flatMap(row=>row.kind==='edit'?[row.nodeId]:row.data?.batch_update&&!row.undone?row.data.members:[]))) : [];
      const records = [...events, ...savedEdits].filter(row=>!ResearchNodeTrash.touches(row, retired) &&
        (row.kind==='project-trash' || (!archived.has(row.project) && !(row.kind==='transfer' && archived.has(row.data.source)))));
      header.append(projectPicker('history-project-filter', historyProject, records.map(row => row.project), selection => {
        historyProject = selection;
        fillManager({reset: true});
        document.getElementById('history-project-filter')?.focus({preventScroll: true});
      }, 'history-project-filter'));
      let source = store.ready ? '' : tr('连接目录后可查看已保存的修改记录。');
      if (!store.ready && research.length) source = workspaceHistory.length ?
        tr('当前显示此 HTML 内嵌的研究更新和本浏览器保留的旧修改记录。') : tr('当前显示此 HTML 内嵌的研究更新。连接目录后可查看完整修改记录。');
      else if (store.workbench || taskHistory.length || noteHistory.length || savedEdits.length || store.ready && research.length) source = tr`以下修改记录来自${tr.brand()}目录。`;
      else if (events.length) source = tr('当前显示本浏览器保留的旧修改记录。');
      if (source) body.append(el('p', 'comment-help', source));
      const recent = el('div', 'change-history'); recent.dataset.historyAge = 'recent';
      const older = el('div', 'change-history'); older.dataset.historyAge = 'older';
      const cutoff = Date.now() - 24 * 60 * 60 * 1000;
      const labels = {research:tr('研究更新'),'base-confirm':tr('确认变更'),layout: tr('调整节点结构'), paste:tr('粘贴节点'), transfer: tr('跨项目移动'), 'project-trash':tr('移除项目'), trash: tr('移入回收站'), edit: tr('修改节点详情'), review: tr('确认变更'), 'task-delete': tr('删除 AI 任务'), 'note-delete': tr('删除笔记'), 'saved-edit': tr('已有详情修改')};
      const fieldNames = new Map(ResearchReview.fields.map(([key, label]) => [key, label]));
      fieldNames.set('@exists',tr('节点'));
      const visible = records.filter(row => !historyProject || row.project === historyProject || (row.kind === 'transfer' && row.data.source === historyProject))
        .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
      for (const row of visible) {
        const item = el('section', 'node-edit-list-item');
        item.dataset.historyId = row.id;
        item.dataset.historyKind = row.kind;
        const kind = row.kind==='paste' && row.data?.batch_signature ? (row.data.batch_update?tr('批量更新节点'):tr('批量创建节点')) :
          (row.kind === 'review' && !row.nodeId || row.kind === 'base-confirm' && row.data.review_all) ? tr('确认全部变更') : labels[row.kind];
        const heading = el('p', 'history-entry-title', kind);
        if (historyEditedByAI(row)) {
          const badge = el('span', 'history-ai-badge', 'AI');
          badge.title = tr('由 AI 修改');
          heading.append(badge);
        }
        item.append(heading);
        const project = nodes.get(row.project)?.title || archived.get(row.project)?.title || row.project;
        const stamp = Date.parse(row.date);
        const time = Number.isFinite(stamp) ? new Date(stamp).toLocaleString('zh-CN', {hour12: false}) : tr('时间未知');
        const separator = document.documentElement.lang === 'en' ? ', ' : '、';
        const display = historyText(row);
        const description = row.kind==='paste' && row.data?.batch_signature ? tr`共 ${row.data.members.length} 个节点` :
          row.kind==='paste' ? tr(row.description) :
          row.kind === 'research' ? row.fields.map(f => fieldNames.get(f) || f).join(separator) :
          ['edit','saved-edit'].includes(row.kind) && row.description ? row.description.split('、').map(label=>tr(label)).join(separator) : display.description;
        const request = row.kind === 'task-delete' && store.records.find(record => record.kind === 'request' &&
          record.id === row.data.requestId && record.revision === row.data.revision);
        const note = row.kind === 'note-delete' && notes.get(row.data.noteId);
        const staleNote = row.kind === 'note-delete' && !currentNoteDeletion(note, row);
        if (staleNote) {
          item.append(el('p', 'history-entry-description', tr('笔记后来有改动，此记录仅供查看。')));
        } else if (request || note) {
          // note-record keeps both the private summary and its expanded Markdown out of assistant controls.
          const record = request || note;
          const view = el('details', note ? 'history-task note-record' : 'history-task');
          view.dataset.recordSection = row.id;
          const firstLine = note && note.body.trimStart().split('\n', 1)[0];
          const caption = note ? (firstLine.includes('![') ? tr('含图片的笔记') : firstLine.slice(0, 80) || tr('笔记')) :
            (description || tr('任务'));
          view.append(el('summary','history-entry-description',caption));
          view.addEventListener('toggle', () => {
            if (view.open && view.childElementCount === 1) view.append(recordBody(record,record.node_id,true));
          });
          item.append(view);
        } else if (description) item.append(el('p', 'history-entry-description', description));
        item.append(el('p', 'comment-help history-entry-meta', [display.title, project, row.undone && tr('已撤销')].filter(Boolean).join(' · ')));
        const footer = el('div', 'history-entry-footer');
        const timestamp = el('time', 'comment-help history-entry-time', time);
        if (row.recovered) timestamp.title = tr('从正式回执恢复，显示回执时间');
        if (Number.isFinite(stamp)) timestamp.dateTime = new Date(stamp).toISOString();
        footer.append(timestamp);
        const actions = el('div', 'comment-quick-actions history-entry-actions');
        if (nodes.has(row.nodeId) && (row.kind === 'saved-edit' || (['edit','research'].includes(row.kind) && !isDeleted(row.nodeId)))) {
          actions.append(button(tr('查看／编辑'), 'toolbar-button history-edit', () => { manager.close(); nodeEditor.open(row.nodeId); }));
        }
        const choices = row.kind === 'saved-edit' || row.kind === 'research' && !row.reversible ? [] :
          [[tr('撤销'), 'history-undo', undoChange], [tr('重做'), 'history-redo', redoChange]];
        for (const [label, className, command] of choices) {
          const action = button(label, `toolbar-button ${className}`, async () => {
            if (historyActionPending) return;
            // Saving an edit can refresh this list before its undo record finishes.
            historyActionPending = true;
            for (const control of manager.querySelectorAll('.history-undo,.history-redo')) control.disabled = true;
            for (const control of actions.children) control.disabled = true;
            try { await command(row); }
            finally {
              historyActionPending = false;
              if (manager.open && managerScope?.kind === 'edits') fillManager();
            }
          });
          if (row.kind === 'paste' || row.kind === 'project-trash' || row.kind === 'research' || row.kind === 'task-delete' || row.kind === 'note-delete' || row.kind === 'base-confirm' && !row.data.review_node && !row.data.review_all) action.disabled = label === tr('撤销') ? Boolean(row.undone) : !row.undone;
          if (staleNote || historyActionPending) action.disabled = true;
          const actionName = row.kind === 'paste' && row.data?.batch_signature ?
            row.data.batch_update ? (className === 'history-undo'?tr('撤销批量更新节点'):tr('重做批量更新节点')) :
            (className === 'history-undo' ? tr('撤销批量创建节点') : tr('重做批量创建节点')) : label + labels[row.kind];
          action.setAttribute('aria-label', `${actionName} ${display.title}`);
          actions.append(action);
        }
        if (actions.childElementCount) footer.append(actions);
        item.append(footer);
        (stamp >= cutoff ? recent : older).append(item);
      }
      if (recent.childElementCount) body.append(el('h3', 'history-period-title', tr('最近 24 小时')), recent);
      else body.append(el('p', 'comment-help history-empty', visible.length ? tr('最近 24 小时暂无修改。') : historyProject ? tr('此项目暂无修改记录。') : tr('暂无修改记录。')));
      if (older.childElementCount) {
        const group = el('details', 'comment-group history-older'); group.dataset.commentGroup = 'older-history';
        group.append(el('summary', '', tr`更早的记录 · ${older.childElementCount}`), older);
        body.append(group);
      }
    }
    function fillManager({reset = false} = {}) {
      if (menu.parentElement === manager) closeMenu();
      const saved = reset ? null : captureManagerView();
      const feedback = !reset && manager.querySelector('.dialog-feedback')?.cloneNode(true);
      manager.replaceChildren();
      const scopedNode = managerScope && nodes.get(managerScope.nodeId);
      manager.dataset.nodeId = managerScope?.nodeId || '';
      manager.dataset.kind = managerScope?.kind || '';
      const kind = managerScope?.kind || 'note';
      const title = `${scopedNode ? scopedNode.title + ' · ' : ''}${kind === 'note' ? tr('笔记') : kind === 'edits' ? tr('修改记录') : tr('AI任务')}`;
      manager.setAttribute('aria-label', title);
      const header = el('div', 'comment-dialog-header'); header.append(el('h2', '', title));
      const body = el('div', 'dialog-body'); manager.append(header, body);
      const controls = el('div', 'comment-manager-controls');
      if (scopedNode && store.ready) controls.append(button(managerScope.kind === 'note' ? tr('＋ 添加笔记') : tr('＋ 添加 AI 任务'), 'comment-primary', () => openEditor(managerScope.nodeId, managerScope.kind)));
      else controls.append(button(store.ready ? tr('更换目录') : (store.rememberedDirectory ? tr('重新授权目录') : tr('连接目录')), 'comment-primary', () => connect(store.ready)));
      if (store.rememberedDirectory && !store.ready) controls.append(button(tr('选择其他目录'), 'toolbar-button', () => connect(true)));
      if (store.ready) controls.append(button(tr('刷新记录'), 'toolbar-button', async () => {
        try { await store.refresh(); fillManager(); notify(tr('记录已更新。')); }
        catch (error) { notify(tr('刷新记录失败。') + (error.message || String(error)), {error: true}); }
      }));
      body.append(controls);
      if (!store.ready) body.append(el('p', 'comment-help', tr.folderPrompt()));
      else if (kind === 'note') body.append(el('p', 'comment-help', tr`已连接：${store.rememberedDirectory.name}。`));
      else if (kind !== 'edits') body.append(el('p', 'comment-help', tr`已连接：${store.rememberedDirectory.name}。返回本页面时会读取 AI 的最新处理结果。`));
      const warnings = el('p', 'comment-save-state', store.warnings.join(tr('；')));
      warnings.id = 'interaction-message'; warnings.setAttribute('role', 'status'); body.append(warnings);
      if (store.ready) {
        const filter = managerScope?.nodeId ? {nodeId: managerScope.nodeId} : {};
        if (kind === 'note') body.append(group(tr('我的笔记'), store.list({...filter, kind: 'note'}), !scopedNode, true));
        if (kind === 'request') body.append(...taskGroups(filter, !scopedNode, scopedNode?.id));
      }
      if (kind === 'edits') fillHistory(body, header);
      if (feedback) manager.append(feedback);
      restoreManagerView(saved);
    }
    let queueSignature='';
    function jobsChanged() {
      const rows=updateLiveTasks();
      draft?.picker?.refreshActivity();
      const key=JSON.stringify(rows.map(r=>[r.item?.id,r.item?.revision,r.state,r.editable,r.job.queue_generation,r.job.thread_id]));
      if (key!==queueSignature) {
        queueSignature=key;
        if (manager.open && managerScope?.kind==='request') fillManager();
        if (document.getElementById('node-ai-task-records')) redrawDetail();
      }
      renderTaskRecords(true);
    }
    function processingGroup(rows) {
      const current=el('details','comment-group agent-processing');
      current.dataset.commentGroup=tr('处理中'); current.open=true;
      current.append(el('summary','',tr`处理中 · ${rows.length}`));
      runner.jobWarnings(current,taskRecordProject);
      const rendered=new Set();
      for (const row of rows) {
        const card=runner.jobCard(row,!rendered.has(row.job.id));
        rendered.add(row.job.id);
        card.dataset.queueKey=queueIdentity(row);
        const {record,item,job}=row;
        if (record) {
          recordCards.set(card,{record,threadId:job.thread_id,row});
          const details=recordCard(record,false,record.node_id,row);
          card.insertBefore(details,card.children[1] || null);
        } else if (item?.body) card.append(el('p','comment-task-body',item.body));
        if (row.editable) {
          const actions=el('div','queue-actions');
          actions.dataset.requestId=record.id;
          queueButtons(row,actions); card.append(actions);
        }
        current.append(card);
      }
      return current;
    }
    function renderTaskRecords(progress = false) {
      const rows=updateLiveTasks().filter(r=>!taskRecordProject || r.job.project_id===taskRecordProject);
      const ids=new Set(rows.map(r=>r.item?.id).filter(Boolean));
      const signature = JSON.stringify([store.ready, taskRecordProject, [...ids], store.records.filter(r => r.kind === 'request'), store.results, store.claims]);
      const host=runner.recordsHost;
      if (signature === taskRecordsSignature) {
        if (progress && store.ready) {
          const saved=captureManagerView(host);
          host.querySelector('.agent-processing')?.replaceWith(processingGroup(rows));
          restoreManagerView(saved,host);
        }
        return;
      }
      taskRecordsSignature = signature;
      const saved = captureManagerView(host);
      host.replaceChildren(el('h3', '', tr('任务记录')));
      host.append(projectPicker('agent-record-project', taskRecordProject, store.records.filter(record => record.kind === 'request').map(record => record.project_id), selection => {
        taskRecordProject = selection;
        renderTaskRecords();
      }, 'agent-record-filter'));
      const filter = taskRecordProject ? {projectId: taskRecordProject} : {};
      if (store.ready) host.append(processingGroup(rows),...taskGroups(filter, true, undefined, ids));
      else host.append(el('p', 'comment-help', tr('连接目录后显示已保存的任务与处理结果。')));
      restoreManagerView(saved, host);
    }
    function showManager(scope = {kind: 'note'}) {
      closeMenu();
      if (scope.kind === 'edits' && (!manager.open || managerScope?.kind !== 'edits')) historyProject = '';
      managerScope = scope; fillManager({reset: true});
      if (!manager.open) manager.showModal();
    }
    function closeEffortMenu(restore = false) {
      effortMenuVersion++; effortMenu.hidden = true;
      effortTrigger?.setAttribute('aria-expanded', 'false');
      if (restore) effortTrigger?.focus({preventScroll: true});
      effortTrigger = null; effortPress = null; effortMenu.replaceChildren();
    }
    function closeAiMenu(restore = false) {
      if (effortTrigger?.parentElement === aiMenu) closeEffortMenu();
      aiMenu.hidden = true;
      aiTrigger?.setAttribute('aria-expanded', 'false');
      if (restore) aiTrigger?.focus({preventScroll: true});
      aiTrigger = null; aiMenu.replaceChildren();
    }
    function closeAddressMenu(restore = false) {
      addressMenu.hidden = true;
      addressTrigger?.setAttribute('aria-expanded', 'false');
      if (restore) addressTrigger?.focus({preventScroll: true});
      addressTrigger = null; addressMenu.replaceChildren();
    }
    function closePasteMenu(restore=false) {
      pasteMenu.hidden=true; pasteTrigger?.setAttribute('aria-expanded','false');
      if (restore) pasteTrigger?.focus({preventScroll:true});
      pasteTrigger=null; pasteMenu.replaceChildren();
    }
    function closeSubmenus() { closeEffortMenu(); closeAiMenu(); closeAddressMenu(); closePasteMenu(); }
    function closeMenu(restore = false) {
      closeSubmenus(); menu.hidden = true;
      delete menu.dataset.relatedFiles;
      delete menu.dataset.assistantNode;
      delete menu.dataset.relatedNodes;
      if (menu.parentElement !== document.body) document.body.append(menu);
      if (restore) menuReturnFocus?.focus({preventScroll: true});
      menuReturnFocus = null;
    }
    function placeMenu(label, x, y, focusTarget, keyboard, host = document.body) {
      if (menu.parentElement !== host) host.append(menu);
      menuReturnFocus = focusTarget;
      menu.setAttribute('aria-label', label); menu.hidden = false;
      const rect = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(6, Math.min(x, document.documentElement.clientWidth - rect.width - 6))}px`;
      menu.style.top = `${Math.max(6, Math.min(y, innerHeight - rect.height - 6))}px`;
      const first = keyboard && menu.querySelector(':scope > [role=menuitem]:not(:disabled)');
      (first || menu).focus({preventScroll: true});
    }
    function placeSubmenu(panel, trigger) {
      const anchor = trigger.getBoundingClientRect(), parent = trigger.parentElement.getBoundingClientRect();
      const {width, height} = panel.getBoundingClientRect();
      const limit = document.documentElement.clientWidth - width - 6;
      const root = menu.getBoundingClientRect();
      const adjacent = [parent.right + 3, parent.left - width - 3].find(x =>
        x >= 6 && x <= limit && (x >= root.right || x + width <= root.left)
      );
      panel.style.left = `${adjacent ?? Math.max(6, Math.min(parent.left, limit))}px`;
      panel.style.top = `${Math.max(6, Math.min(anchor.top, innerHeight - height - 6))}px`;
      return adjacent !== undefined;
    }
    function menuItem(panel, label, action, className = 'context-menu-item') {
      const item = button(label, className, action);
      item.setAttribute('role', 'menuitem'); panel.append(item);
      return item;
    }
    function onMenuHover(item, action) {
      item.addEventListener('pointermove', event => {
        if (event.pointerType !== 'mouse' || innerWidth < 450 || hoveredItem === item) return;
        hoveredItem = item; action();
      });
    }
    function bindSubmenu(item, panel, hover) {
      item.classList.add('context-submenu-trigger'); item.setAttribute('aria-haspopup', 'menu');
      item.setAttribute('aria-expanded', 'false'); item.setAttribute('aria-controls', panel.id);
      onMenuHover(item, () => hover(item));
    }
    function openAddressMenu(entryId, trigger, focus = false) {
      closeSubmenus();
      addressTrigger = trigger;
      trigger.setAttribute('aria-expanded', 'true');
      const back = menuItem(addressMenu, tr('‹ 返回'), () => closeAddressMenu(true), 'context-submenu-back');
      back.hidden = true;
      addressMenu.append(el('div', 'address-menu-title', tr('关联已复制节点')));
      const entries = copiedIds.map(id => ({id, path: nodeAddress(id).map(part => part.title).join(' / ')}))
        .filter(entry => entry.path);
      const paths = new Set(), ambiguous = new Set();
      for (const {path} of entries) {
        if (paths.has(path)) ambiguous.add(path);
        paths.add(path);
      }
      if (!entries.length) addressMenu.append(el('p','context-submenu-state',tr('暂无可用地址。请先复制其他节点的地址。')));
      for (const {id,path} of entries) {
        const item = menuItem(addressMenu, nodes.get(id).title, () => {
          closeMenu();
          nodeEditor.changeRelatedNode(entryId, null, id);
        });
        item.classList.add('address-choice');
        item.dataset.addressId = id;
        const reason = nodeEditor.relatedBlock(entryId, id);
        if (reason) {
          item.disabled = true;
          item.append(el('span', 'address-reason', reason));
        }
        item.append(el('small', '', ambiguous.has(path) ? path + ' · ' + id : path));
      }
      addressMenu.hidden = false;
      addressMenu.scrollTop = 0;
      const first = addressMenu.querySelector('.address-choice:enabled');
      const adjacent = placeSubmenu(addressMenu, trigger);
      if (!adjacent && !focus) { closeAddressMenu(); return; }
      if (!adjacent || !first) {
        back.hidden = false;
        placeSubmenu(addressMenu, trigger);
      }
      if (focus) (first || back).focus();
    }
    function openAiMenu(nodeId, trigger, focus = false) {
      closeAddressMenu(); closePasteMenu();
      if (!aiMenu.hidden) {
        if (focus) { closeEffortMenu(); aiMenu.querySelector('.context-menu-item').focus({preventScroll: true}); }
        return;
      }
      closeEffortMenu(); aiTrigger = trigger; trigger.setAttribute('aria-expanded', 'true');
      const back = menuItem(aiMenu, tr('‹ 返回'), () => closeAiMenu(true), 'context-submenu-back');
      back.hidden = true;
      const add = menuItem(aiMenu, tr('添加'), () => openEditor(nodeId, 'request'));
      add.dataset.assistantAction='add-task';
      const process = menuItem(aiMenu, tr('全部发送'), async () => {
        closeMenu();
        if (nodeEditor.busy() && !await finishDetailsBeforeTask()) return;
        await runner.start(nodeId);
      });
      process.dataset.agentAction = 'tasks';
      process.title = tr('发送当前节点下的待处理任务');
      const records = menuItem(aiMenu, tr('记录'), () => { closeMenu(); showNodeRecords(nodeId); });
      const key = el('kbd', 'context-menu-key', 'R');
      key.setAttribute('aria-hidden', 'true'); records.setAttribute('aria-keyshortcuts', 'R');
      records.append(key);
      for (const item of [add, process, records]) onMenuHover(item, () => closeEffortMenu());
      aiMenu.hidden = false;
      if (!placeSubmenu(aiMenu, trigger)) {
        if (!focus) { closeAiMenu(); return; }
        back.hidden = false; placeSubmenu(aiMenu, trigger);
      }
      if (focus) add.focus({preventScroll: true});
    }
    // Keep the catalog out of the menu's layout, including in short windows.
    function menuModelPicker(options, model, change, legacy) {
      const inherited = options.savedModel || options.defaultModel;
      const entries = [{model: '', name: tr`沿用全局设置${inherited ? tr`（${inherited}）` : ''}`}, ...options.models];
      const caption = el('p', 'effort-heading', tr('模型'));
      const list = el('div', 'refinement-model-list');
      list.id = 'refinement-model-list'; list.hidden = true;
      list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', tr('模型'));
      const trigger = menuItem(effortMenu, '', toggle, 'refinement-model');
      trigger.setAttribute('aria-controls', list.id);
      trigger.setAttribute('aria-haspopup', 'listbox');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.disabled = !options.online || (!model && !options.models.length);
      const label = el('span');
      trigger.append(label);
      trigger.before(caption);
      trigger.after(list);

      function display(value) {
        const name = entries.find(m => m.model === value)?.name || value;
        label.textContent = name;
        trigger.title = legacy ? tr('更新并重启 AI 服务后可为网页助手选择模型。') :
          options.online && trigger.disabled ? tr('当前服务未提供模型列表，请更新本机服务后选择模型。') : name;
        trigger.setAttribute('aria-label', tr('模型') + ' ' + name);
        trigger.dataset.model = value;
        for (const item of list.children) item.setAttribute('aria-selected', String(item.dataset.model === value));
      }
      function toggle() {
        list.hidden = !list.hidden;
        trigger.setAttribute('aria-expanded', String(!list.hidden));
        if (list.hidden) { trigger.focus({preventScroll: true}); return; }
        const anchor = trigger.getBoundingClientRect();
        const below = innerHeight - anchor.bottom - 10, above = anchor.top - 10;
        const down = below >= Math.min(150, list.scrollHeight) || below >= above;
        list.style.width = anchor.width + 'px';
        list.style.left = anchor.left + 'px';
        list.style.maxHeight = Math.min(220, down ? below : above) + 'px';
        list.style.top = (down ? anchor.bottom + 4 : anchor.top - 4 - list.offsetHeight) + 'px';
        const current = list.querySelector('[aria-selected=true]') || list.firstElementChild;
        current.focus({preventScroll: true});
        list.scrollTop = current.offsetTop - (list.clientHeight - current.offsetHeight) / 2;
      }
      for (const entry of entries) {
        const item = button(entry.name, 'refinement-model-option', event => {
          if (list.hidden || !effortMenu.contains(list)) return;
          if (event.detail) effortPress = {x:event.clientX, y:event.clientY, time:event.timeStamp};
          toggle();
          display(entry.model);
          change(entry.model);
        });
        item.dataset.model = entry.model;
        item.setAttribute('role', 'option');
        item.tabIndex = -1;
        list.append(item);
      }
      display(model);
    }
    function renderEffortChoices(options, action, submit, override, changeModel) {
      const optimizing = action === 'optimize';
      const model = override || options.savedModel || options.defaultModel || '';
      const key = JSON.stringify(['helm-menu-effort-v1', document.documentElement.dataset.workspaceId, location.pathname, action, model]);
      const choices = el('div', 'effort-choices');
      choices.setAttribute('role', 'group');
      choices.setAttribute('aria-label', tr('推理强度'));
      const levels = el('div', 'effort-levels');
      let selected, stale = false;
      try {
        const saved = localStorage.getItem(key);
        if (options.efforts.includes(saved)) selected = saved;
        else if (saved && options.online) {
          stale = true;
        }
      } catch (_) { /* The menu also works without browser storage. */ }
      const assistant = action === 'web-assistant';
      const label = assistant ? tr('启动网页助手') : tr('开始优化');
      const start = menuItem(effortMenu, label, event => {
        if (!assistant || event.isTrusted) submit(selected, model);
      }, 'context-menu-item effort-start');
      if (assistant) start.dataset.webAssistantLaunch = '';
      const warning = el('p', 'context-submenu-help');
      if (optimizing || assistant) {
        const legacy = assistant && options.online && !options.assistantModels;
        menuModelPicker(legacy ? {...options, models: []} : options, override, changeModel, legacy);
        if ((legacy && override) || (options.online && (override || options.savedModel) && !options.models.some(m => m.model === model))) {
          start.disabled = true;
          warning.textContent = legacy && override ? tr('请选择沿用全局设置，或更新并重启 AI 服务后再使用所选模型。') :
            tr('所选模型当前不可用，请在此菜单重新选择模型。');
          effortMenu.append(warning);
          return;
        }
        if (stale) {
          start.disabled = true;
          warning.textContent = tr('所选推理强度当前不可用，请重新选择。');
          effortMenu.append(warning);
        }
      }
      const choose = (label, value) => {
        const item = button(label, 'effort-choice', () => {
          if (!effortMenu.contains(item)) return;
          selected = value;
          if (stale) { warning.remove(); start.disabled = false; stale = false; }
          choices.querySelector('[aria-checked=true]')?.setAttribute('aria-checked', 'false');
          item.setAttribute('aria-checked', 'true');
          try {
            if (value === undefined) localStorage.removeItem(key);
            else localStorage.setItem(key, value);
          } catch (_) { /* Retain the choice for this menu. */ }
        });
        item.dataset.effort = value ?? 'project';
        item.setAttribute('role', 'menuitemradio');
        item.setAttribute('aria-checked', String(!stale && value === selected));
        return item;
      };
      const inherited = options.saved || options.defaultEffort;
      choices.append(choose(tr`沿用全局设置${inherited ? tr`（${inherited}）` : ''}`));
      for (const value of options.efforts) levels.append(choose(value, value));
      if (levels.childElementCount) choices.append(levels);
      effortMenu.append(el('p', 'effort-heading', tr('推理强度')), choices);
    }
    async function openEffortMenu(nodeId, trigger, focus = false, press = null) {
      closeAddressMenu(); closePasteMenu();
      if (!effortMenu.hidden && effortTrigger === trigger) {
        if (focus) (effortMenu.querySelector('.context-menu-item') || effortMenu).focus({preventScroll: true});
        return;
      }
      if (trigger.parentElement === menu) closeAiMenu();
      closeEffortMenu(); effortTrigger = trigger;
      if (press?.detail) effortPress = {x:press.clientX, y:press.clientY, time:press.timeStamp};
      const version = effortMenuVersion;
      const optimizing = trigger.dataset.agentAction === 'optimize';
      const assistant = trigger.dataset.agentAction === 'web-assistant';
      const hasModel = optimizing || assistant;
      if (!hasModel) return;
      effortMenu.setAttribute('aria-label', assistant ? tr('AI网页助手') : tr('优化节点详情'));
      trigger.setAttribute('aria-expanded', 'true'); effortMenu.replaceChildren();
      const back = menuItem(effortMenu, tr('‹ 返回'), () => closeEffortMenu(true), 'context-submenu-back');
      back.hidden = true;
      const state = el('p', 'context-submenu-state', tr('正在读取可用档位…'));
      effortMenu.append(state);
      effortMenu.hidden = false;
      effortMenu.scrollTop = 0;
      if (!placeSubmenu(effortMenu, trigger)) {
        if (!focus) { closeEffortMenu(); return; }
        back.hidden = false; placeSubmenu(effortMenu, trigger);
      }
      if (focus) effortMenu.focus({preventScroll: true});
      const modelKey = JSON.stringify(['helm-menu-model-v1', document.documentElement.dataset.workspaceId, location.pathname, trigger.dataset.agentAction]);
      let override = '', request = 0, disconnected = false;
      if (hasModel) {
        try { override = localStorage.getItem(modelKey) || ''; } catch (_) { /* Session only. */ }
      }
      function changeModel(value) {
        override = value;
        try {
          if (value) localStorage.setItem(modelKey, value);
          else localStorage.removeItem(modelKey);
        } catch (_) { /* Still usable for this launch. */ }
        loadChoices();
      }
      function showOffline() {
        disconnected = true;
        let message = effortMenu.querySelector('.effort-offline');
        if (!message) {
          const [before, label, after] = tr('请先连接[本机 AI 服务]。').split(/\[|\]/);
          message = el('p', 'context-submenu-help effort-offline');
          message.setAttribute('role', 'alert');
          const link = button(label, 'effort-connect', () => { closeMenu(); showConnections(); });
          link.setAttribute('role', 'menuitem');
          message.append(before, link, after);
          effortMenu.append(message);
          positionChoices();
        }
        if (message.getBoundingClientRect().bottom > effortMenu.getBoundingClientRect().bottom)
          effortMenu.scrollTop = effortMenu.scrollHeight;
      }
      async function loadChoices() {
        const reading = ++request;
        const current = () => version === effortMenuVersion && reading === request && !menu.hidden;
        // Keep the picker operable during a slow read, but never expose the
        // previous model's levels or let its pending response replace this one.
        const picker = effortMenu.querySelector('.refinement-model');
        if (picker) {
          effortMenu.querySelector('.effort-start').disabled = true;
          for (const old of effortMenu.querySelectorAll('.refinement-model-list ~ *')) old.remove();
        } else if (reading > 1) effortMenu.replaceChildren(back);
        if (reading > 1) {
          state.textContent = tr('正在读取可用档位…');
          effortMenu.append(state);
        }
        try {
          const options = await runner.effortOptions(nodeId, hasModel ? {model: override || undefined, menuModel: true} : {});
          if (!current()) return;
          const restorePicker = picker && picker === document.activeElement;
          const open = picker?.getAttribute('aria-expanded') === 'true';
          effortMenu.replaceChildren(back);
          const directory = store.directory;
          let checking = false;
          renderEffortChoices(options, trigger.dataset.agentAction, async (value, model) => {
            if (checking || !current()) return;
            checking = true;
            const live = await runner.menuService();
            checking = false;
            if (!current()) return;
            if (!live) { showOffline(); return; }
            // Reconnecting must not turn a stale menu into permission to send.
            if (disconnected || !options.online || live !== options.serviceInstance || directory !== store.directory) {
              closeMenu();
              notify(disconnected || !options.online ? tr('服务已连接，请重新打开菜单核对推理强度。') :
                tr('AI 服务或设置已变化。请重新打开菜单核对后启动。'), {error:true});
              return;
            }
            closeMenu();
            if (assistant) return webAssistant.start({...options, modelOverride: override}, value);
            if (nodeEditor.busy() && !await finishDetailsBeforeTask()) return;
            const settings = {effort: value, effortModel: model};
            runner.optimize(nodeId, {...settings, model: override || undefined, serviceInstance: options.serviceInstance});
          }, override, changeModel);
          positionChoices();
          const next = effortMenu.querySelector('.refinement-model');
          if (open && !next.disabled) next.click();
          else if (restorePicker || open) (next.disabled ? effortMenu.querySelector('.effort-start') : next).focus();
        } catch (error) {
          if (!current()) return;
          state.textContent = tr`读取失败：${error.message}`;
          const retry = button(tr('重新读取'), 'context-menu-item', () => { effortMenu.focus({preventScroll:true}); loadChoices(); });
          retry.setAttribute('role', 'menuitem');
          effortMenu.replaceChildren(back, state, retry);
          positionChoices();
          if (picker) retry.focus({preventScroll:true});
        }
      }
      function positionChoices() {
        if (!placeSubmenu(effortMenu, trigger)) {
          // Keep Start away from the parent row after the full height is known.
          const start = effortMenu.querySelector('.effort-start')?.getBoundingClientRect();
          const parent = trigger.getBoundingClientRect();
          if (start && start.top < parent.bottom && start.bottom > parent.top) {
            const top = effortMenu.getBoundingClientRect().top - (start.bottom - parent.top) - 4;
            effortMenu.style.top = Math.max(6, top) + 'px';
          }
        }
        if (document.activeElement === effortMenu) effortMenu.querySelector('[role=menuitem]:enabled:not([hidden]):not(.context-submenu-back)')?.focus({preventScroll: true});
      }
      await loadChoices();
    }
    function deleteMapNode(nodeId, control) {
      if (!nodeTrash.canDelete(nodeId)) return;
      const selector = control?.closest('.outline-row') ? '.outline-row' : '.tree-card';
      const card = document.querySelector(`${selector}[data-node-id="${CSS.escape(nodeId)}"]`);
      const viewport = card?.closest('#map-viewport,#outline-viewport');
      if (viewport) {
        const r = card.getBoundingClientRect(), v = viewport.getBoundingClientRect();
        if (r.right <= Math.max(0,v.left) || r.left >= Math.min(innerWidth,v.right) ||
            r.bottom <= Math.max(0,v.top) || r.top >= Math.min(innerHeight,v.bottom))
          card.scrollIntoView({block:'nearest', inline:'nearest', behavior:'instant'});
      }
      nodeTrash.remove(nodeId, card, control);
    }
    function startRename(id, focusTarget) {
      if (nodeEditor.busy() || changingProject) return notify(tr('请先完成当前节点编辑。'), {error:true});
      const key = CSS.escape(id);
      const selector = focusTarget.closest('.project-tab') ? '.project-tab[data-project-id="' + key + '"] .tab-title' :
        focusTarget.closest('.project-card') ? '.project-card[data-project-id="' + key + '"] .project-card-title' :
        focusTarget.closest('.outline-row') ? '#outline-node-' + key + ' .outline-title' :
        '#graph-nodes .tree-card[data-node-id="' + key + '"] .node-title';
      rename.open({target: () => document.querySelector(selector), title: nodes.get(id).title,
        label: tr('重命名'), save: nodeEditor.prepareRename(id)});
    }
    // The latest copied entry drives paste. The address history still includes only
    // successful clipboard copies (including the manual fallback).
    const pasteKey=addressKey+':source';
    let copiedNode=copiedIds[0], copySequence=0;
    try {
      const saved=sessionStorage.getItem(pasteKey);
      if (ResearchNodeEditor.validNodeId(saved)) copiedNode=saved;
    } catch (_) {}
    function copyEntry(id) {
      if (!nodes.has(id) || isDeleted(id) || previewActive()) return;
      const seq=++copySequence;
      copiedNode=id;
      try { sessionStorage.setItem(pasteKey,id); } catch (_) {}
      copyNodeAddress(id,value=>{ if (seq===copySequence) rememberAddress(value); });
    }
    // A blank-map destination is the project itself with no creation parent.
    // Keep it distinct from the selected node, even if that node still has focus.
    const canPasteAt=(target,project)=>target===null
      ? nodes.has(project) && ownerOf(project)===project && !isDeleted(project)
      : canCreateChild(target,project);
    const pasteBlocked=()=>pasting || previewActive() || nodeEditor.busy() || rename.busy() || changingProject || dirty || saving;
    async function applyPaste(entry,redo,request=null,assistantGuard=null) {
      if (pasteBlocked())
        throw Error(tr('请先完成当前操作。'));
      pasting=true;
      const project=activeProject();
      try {
        if (!store.ready) await store.connect();
        const result=await store.pasteNodes({
          entry,redo,request,nodes,ownerOf,references,isDeleted,visibleBranch,canPasteAt,nodeSources,nodeEditor,
          data, runner, publication:()=>loadedPublication,
          check:()=>!previewActive() && !nodeEditor.busy() && !rename.busy() && !changingProject && !dirty && !saving &&
            (!request || (activeProject()===project && canPasteAt(request.target,request.project) &&
              (assistantGuard ? assistantGuard() : request.target!==null || request.project===project)))
        });
        // An explicitly addressed assistant request may target a background
        // project. Keep navigation and both clipboard histories untouched.
        if (assistantGuard) return result;
        if (!previewActive() && activeProject()===project && result.project===project && !nodeEditor.busy() && !rename.busy()) {
          if (!entry || redo || entry.data.batch_update) jumpTo(result.nodeId);
          else if (nodes.has(result.data.parent)) jumpTo(result.data.parent);
        }
      } finally { pasting=false; }
    }
    function assistantWriteGuard(current) {
      const root=store.overviewRoot, project=activeProject();
      return ()=>current() && root && store.overviewRoot===root && project===activeProject() &&
        !store.pendingRestore && !previewActive() && !rename.busy() && !changingProject && !dirty && !saving &&
        !document.querySelector('dialog[open]') && !nodeTrash.busy() && !nodeCreator.busy() &&
        !projectCreator.busy() && !workStatus.busy() && canRefreshPage();
    }
    async function assistantLink(args, _refresh, current) {
      const {source,target}=args;
      const valid=ResearchNodeEditor.validNodeId;
      const guard=assistantWriteGuard(current);
      if (!valid(source) || !valid(target) || Object.keys(args).some(k=>!['source','target'].includes(k)) ||
          nodeEditor.relatedBlock(source,target)) throw Error('Check the node IDs. Both nodes must exist, be different and not already linked.');
      if (pasteBlocked() || !guard()) throw Error('Finish the current operation before linking nodes.');
      const id=references.identity(source), project=ownerOf(source), other=ownerOf(target);
      await store.loading;
      await store.refresh();
      const available=()=>guard() && !pasting && ownerOf(source)===project && ownerOf(target)===other &&
        references.identity(source)===id && !nodeEditor.relatedBlock(source,target);
      if (!available() || store.pasteReadIssue) throw Error('The nodes changed. Check both IDs before linking.');
      const check=async()=>{
        if (!available() || (await store.publishedContent())?.snapshot!==loadedPublication ||
            await store.agentRead(null,'pending-branch-transfer.json') || !available())
          throw Error('The workspace changed. Check both nodes before linking.');
      };
      const revision=await nodeEditor.linkSaved(source,target,check);
      const saved=await store.agentRead('node-edits',id+'.json');
      if (!current() || saved?.revision!==revision || saved.node_id!==id || saved.project_id!==project ||
          !nodes.get(id)?.related_ids.includes(target))
        throw Error('Link result is uncertain. Check the source node before retrying.');
      return {status:'linked',source_id:source,target_id:target,node_id:id,project_id:project,revision};
    }
    const approvalInFlight=new Map();
    const {previewCount}=ResearchBatch;
    async function previewHint(entry,current) {
      const count=previewCount(entry);
      if (!count) return {};
      const project=entry.project, batch_id=entry.id, guard=batchGuard(project,current);
      // Best-effort metadata only, after verified persistence. A replay, a poll,
      // or a page reload must never register a later file at the same address.
      let identity=entry.replayed?'check_required':'path_only';
      if (!entry.replayed && guard()) {
        try {
          const root=await ResearchMaterialConnect(store,false);
          if (root && guard()) {
            const result=await root.material('batch-track',{project,batch_id},AbortSignal.timeout(12000));
            if (['tracked','partial'].includes(result?.identity)) identity=result.identity;
          }
        } catch (_) { /* Links remain usable without the local preview service. */ }
      }
      return {local_files:count,preview:'check_required',identity,instruction:
        (identity==='tracked'?'Links saved. ':'Links saved. Original file identity is not confirmed for every link. Verify the current files. ')+
        'Use batch-status to check access. Only the user can approve batch-preview.'};
    }
    function batchGuard(project,current) {
      const safe=assistantWriteGuard(current);
      return ()=>safe() && activeProject()===project && canPasteAt(null,project) && !nodeEditor.busy() && !store.transferring;
    }
    async function batchRead(args,current,inspect) {
      const {project,batch_id,ids}=args;
      const guard=batchGuard(project,current);
      if (!ResearchNodeEditor.validNodeId(project) || !guard() || pasteBlocked() ||
          Object.keys(args).some(k=>k!=='project' && k!==(inspect?'ids':'batch_id')) ||
          !inspect && !(typeof batch_id==='string' && /^[a-f0-9-]{36}$/.test(batch_id)))
        throw Error('Check project, batch and active page. Finish edits before proceeding.');
      await store.loading;
      await store.refresh();
      if (!guard() || pasteBlocked() || store.pasteReadIssue || await store.agentRead(null,'pending-branch-transfer.json') ||
          (await store.publishedContent())?.snapshot!==loadedPublication || !guard())
        throw Error('Workspace changed. Check the connected page and saved records.');
      const ctx={nodes,nodeEditor,ownerOf,isDeleted,nodeSources};
      if (inspect) {
        const result=await ResearchBatch.inspect(ctx,project,ids);
        if (!guard()) throw Error('The active page changed.');
        return result;
      }
      const base={project_id:project,batch_id},entries=store.workbench.history.filter(h=>h.id===batch_id);
      if (!entries.length) return {...base,status:'not_found'};
      const [entry]=entries;
      if (entries.length!==1 || entry.project!==project || entry.kind!=='paste' || !entry.data?.batch_signature)
        throw Error('Check the batch and project IDs.');
      if (entry.undone) return {...base,status:'undone'};
      const {members,digest,batch_update:update,batch_keys:keys}=entry.data;
      if (members.some(id=>!nodes.has(id)||isDeleted(id)||ownerOf(id)!==project))
        return {...base,status:'changed'};
      if (update) {
        if (await ResearchBatch.hash(entry.data.pairs)!==digest ||
            entry.data.pairs.some(p=>!ResearchReview.equal(p.after,store.nodeEdits.find(r=>r.node_id===p.node)||null)))
          return {...base,status:'changed'};
      } else {
        const rows=store.customNodes.filter(r=>r.paste_id===batch_id).sort((a,b)=>a.paste_order-b.paste_order);
        if (rows.length!==members.length || await AtlasVersions.digest(JSON.stringify(rows))!==digest ||
            rows.some((r,i)=>r.node_id!==members[i] || r.parent_id!==nodes.get(r.node_id)?.parent))
          return {...base,status:'changed'};
        base.mapping=Object.fromEntries(keys.map((k,i)=>[k,members[i]]));
      }
      const synced=await store.verifyBatchPage(entry);
      return {...base,status:!synced?'incomplete':update?'updated':'created',count:members.length,node_ids:members,
        parent_ids:members.map(id=>nodes.get(id).parent??null),html_synced:synced,local_files:previewCount(entry)};
    }
    async function batchPreview(args,current,ask) {
      const {batch_id:id,project}=args;
      const prior=approvalInFlight.get(id);
      const previous=prior?.project===project && prior.root===store.overviewRoot ? prior : null;
      // This page's connection dialog blocks normal operations. Only report
      // the matching outstanding request, without refreshing or authorizing.
      if (previous?.dialog?.open && current() && store.ready && activeProject()===project &&
          !previewActive() && Object.keys(args).length===2)
        return {project_id:project,batch_id:id,status:'awaiting_user',preview:'awaiting_user',
          instruction:'The user needs to connect the local material service. Poll batch-status.'};
      const receipt=await batchRead(args,current,false);
      if (!receipt.html_synced || !receipt.local_files) return receipt;
      const check=batchGuard(project,current);
      const result=(preview,extra={})=>({...receipt,preview,...extra});
      if (previous?.pending) return result('awaiting_user');
      let root;
      try {root=await ResearchMaterialConnect(store,false);} catch (_) {}
      if (!check()) throw Error('The active page changed.');
      if (!root && !ask) return result(previous?.status==='declined'?'declined':'service_unavailable');
      if (root) {
        let state;
        try {state=await root.material('batch-status',args,AbortSignal.timeout(12000));} catch (_) {}
        if (!check()) throw Error('The active page changed.');
        if (!state || !['authorized','awaiting_user','not_authorized'].includes(state.preview))
          return result('unverified',{reason:state?.error||'Reconnect an updated local material service.'});
        if (state.preview==='authorized') approvalInFlight.delete(id);
        if (state.preview!=='not_authorized') return result(state.preview);
        if (!ask) return result(previous?.status==='declined'&&!previous.cancelledConnection?'declined':state.preview,
          {identity:state.identity,...(previous?.reason?{reason:previous.reason}:{})});
      }
      // User consent runs outside the write lock and outside the assistant
      // request lifetime. A status query or an identical batch never prompts.
      const pageRoot=store.overviewRoot;
      const pending={pending:true,root:pageRoot,project};
      approvalInFlight.set(id,pending);
      const samePage=batchGuard(project,()=>store.ready && store.overviewRoot===pageRoot);
      (async()=>{
        try {
          if (!root) {
            const dialog=el('dialog','comment-dialog'),go=button(tr('连接本机材料服务'),'toolbar-button',e=>{
              if (e.isTrusted) dialog.close('connect');
            });
            go.dataset.browserInput='The user must connect the material service and approve any local prompt.';
            dialog.append(el('p','comment-help',tr('材料关联已保存。连接后，请在本机核对需要预览的文件。')),
              go,button(tr('取消'),'toolbar-button',()=>dialog.close()));
            pending.dialog=dialog;
            document.body.append(dialog);
            try {
              await new Promise(resolve=>{dialog.onclose=resolve;dialog.showModal();});
              if (dialog.returnValue!=='connect') {pending.cancelledConnection=true;pending.status='declined';return;}
            } finally {dialog.remove();delete pending.dialog;}
            if (!samePage()) throw Error('Page changed.');
            root=await ResearchMaterialConnect(store,true);
          }
          if (!samePage()) throw Error('Page changed.');
          const answer=await root.material('batch-allow',{...args,en:document.documentElement.lang==='en'});
          pending.status=['authorized','declined'].includes(answer?.preview)?answer.preview:'unverified';
          if (answer?.error) pending.reason=answer.error;
        } catch (_) {pending.status='unverified';}
        finally {
          pending.pending=false;
          if (pending.status==='authorized' && approvalInFlight.get(id)===pending) approvalInFlight.delete(id);
          if (samePage()) notify(pending.status==='authorized'?tr('已完成本批材料的预览授权。'):
            pending.status==='declined'?tr('未授权预览，材料关联已保留。'):tr('未能核实预览授权，请核对本批材料。'),
            {error:pending.status==='unverified'});
        }
      })();
      return result('awaiting_user',{instruction:'Ask the user to review the local prompt. Poll batch-status. Never approve for the user.'});
    }
    async function assistantUpdateNodes(args,_refresh,current) {
      const {project,batch_id}=args;
      if (!ResearchNodeEditor.validNodeId(project) || Object.keys(args).some(k=>!['project','batch_id','nodes','files'].includes(k)))
        throw Error('Specify only project, batch_id, nodes and optional files.');
      const safe=assistantWriteGuard(current);
      const guard=()=>safe() && activeProject()===project && canPasteAt(null,project);
      if (pasteBlocked() || !guard()) throw Error('Open the project and finish pending edits before updating nodes.');
      const entry=await applyPaste(null,false,{project,target:null,origin:project,update:true,batch:args},guard);
      const {members,pairs,digest}=entry.data;
      if (!current() || entry.id!==batch_id || entry.project!==project ||
          !store.workbench.history.some(r=>r.id===batch_id && !r.undone && r.data.digest===digest) ||
          pairs.some(p=>!ResearchReview.equal(p.after,store.nodeEdits.find(r=>r.node_id===p.node)||null)))
        throw Error('Uncertain update. Check batch-status before retrying.');
      return {status:entry.replayed?'already_updated':'updated',project_id:project,batch_id,node_ids:members,
        count:members.length,changed:pairs.filter(p=>!ResearchReview.equal(p.before,p.after)).length,
        html_synced:true,...await previewHint(entry,current)};
    }
    async function assistantCreateNodes(args, _refresh, current) {
      const {project,batch_id}=args;
      const free=Object.hasOwn(args,'free'), target=free ? null : args.under;
      const valid=ResearchNodeEditor.validNodeId;
      if (free===Object.hasOwn(args,'under') || (free ? args.free!==true : !valid(target)) ||
          !valid(project) || Object.keys(args).some(k=>!['project','under','free','batch_id','nodes','files'].includes(k)))
        throw Error('Specify project and either under NODE_ID or free.');
      const safe=assistantWriteGuard(current);
      const guard=()=>safe() && activeProject()===project && canPasteAt(null,project) && canPasteAt(target,project);
      if (pasteBlocked() || !guard())
        throw Error('Open the specified project, check the parent and finish any pending operation before creating nodes.');
      const row=await applyPaste(null,false,{target,project,origin:project,batch:args},guard);
      const {members,batch_keys:keys,digest}=row.data;
      const saved=store.workbench?.history?.find(h=>h.id===batch_id);
      const copies=store.customNodes.filter(r=>r.paste_id===batch_id).sort((a,b)=>a.paste_order-b.paste_order);
      if (!current() || row.id!==batch_id || !saved || saved.undone || saved.data.digest!==digest ||
          saved.project!==project || !members.length || copies.length!==members.length ||
          await AtlasVersions.digest(JSON.stringify(copies))!==digest ||
          !copies.every((r,i)=>r.node_id===members[i] && r.project_id===project && !isDeleted(r.node_id) &&
            ownerOf(r.node_id)===project && nodes.get(r.node_id)?.parent===r.parent_id))
        throw Error('Cannot verify the created nodes. Check Change History and retry only the identical batch.');
      return {status:row.replayed?'already_created':'created',batch_id,project_id:project,parent_id:target,
        node_ids:members,parent_ids:copies.map(r=>r.parent_id),count:members.length,html_synced:true,
        mapping:Object.fromEntries(keys.map((k,i)=>[k,members[i]])),...await previewHint(row,current)};
    }
    async function assistantPaste(args, _refresh, current) {
      const {source,branch=false}=args;
      const free=Object.hasOwn(args,'free');
      const destination=free ? args.free : args.under;
      const valid=ResearchNodeEditor.validNodeId;
      if (free===Object.hasOwn(args,'under') || !valid(source) || !valid(destination) ||
          typeof branch!=='boolean' || Object.keys(args).some(k=>!['source','branch','free','under'].includes(k)))
        throw Error('Specify an exact source ID and either under NODE_ID or free PROJECT_ID.');
      const target=free ? null : destination;
      const origin=ownerOf(source), project=free ? destination : ownerOf(target);
      const available=id=>nodes.has(id) && !isDeleted(id);
      const endpoints=()=>available(source) && ownerOf(source)===origin && available(origin) &&
        available(project) && available(destination);
      const validPlan=()=>endpoints() && canPasteAt(target,project) && (!branch || visibleBranch(source).length>1);
      if (!endpoints()) throw Error('Source or destination not found. Check both IDs.');
      if (!free && nodes.get(target).reference_to)
        throw Error('A reference cannot have children. Choose the original node or another destination.');
      if (!canPasteAt(target,project)) throw Error('Check the destination. Use a project root ID for --free.');
      if (branch && visibleBranch(source).length<=1)
        throw Error('A branch needs at least one child. Omit --branch to copy a single node.');
      const root=store.overviewRoot;
      const safe=assistantWriteGuard(current);
      const guard=()=>safe() && validPlan();
      if (pasteBlocked() || !guard()) throw Error('Finish the current operation and return to the connected workspace before pasting.');
      const row=await applyPaste(null,false,{source,target,project,origin,branch},guard);
      // pasteNodes refreshes from disk after its journal has committed. Never
      // report a click, a rolled-back write or an unreadable result as success.
      const saved=store.workbench?.history?.find(x=>x.id===row?.id);
      const members=row?.data?.members;
      const copies=new Map(store.customNodes.filter(n=>n.paste_id===row?.id).map(n=>[n.node_id,n]));
      if (!current() || store.overviewRoot!==root || !saved || saved.kind!=='paste' || saved.undone ||
          saved.project!==project || saved.nodeId!==row.nodeId || saved.data?.digest!==row.data.digest ||
          !members?.length || members[0]!==row.nodeId || members.length!==copies.size ||
          copies.get(row.nodeId)?.parent_id!==target || !members.every(id=>copies.get(id)?.project_id===project))
        throw Error('Paste result is uncertain. Check the destination and Change History before retrying.');
      return {status:'pasted',paste_id:row.id,source_id:source,node_id:row.nodeId,project_id:project,
        parent_id:target,node_ids:members,count:members.length};
    }
    async function pasteEntry(target,branch,source=copiedNode,canvasProject=null) {
      if (pasting || previewActive()) return;
      try {
        if (!source || !nodes.has(source) || isDeleted(source)) throw Error(tr('请先复制一个可用节点。'));
        const project=target===null ? canvasProject : ownerOf(target), origin=ownerOf(source);
        if (target===null && (!project || project!==activeProject())) throw Error(tr('节点或记录已变化，请核对后重试。'));
        if (!canPasteAt(target,project)) throw Error(tr('此处不能粘贴子节点。'));
        await applyPaste(null,false,{target,source,project,origin,branch});
        notify(tr('粘贴完成。可撤销本次粘贴。'));
      } catch (error) {
        notify(error.pasteCommitted || error.pasteUnknown ? error.message :
          error.name==='AbortError' ? tr('已取消粘贴。') : tr('未能完成粘贴。')+error.message,{error:true});
      }
    }
    function openPasteMenu(target,trigger,focus,canvasProject) {
      closeSubmenus();
      if (trigger.disabled || pasteBlocked()) return;
      pasteTrigger=trigger;
      trigger.setAttribute('aria-expanded','true');
      const back=menuItem(pasteMenu,tr('‹ 返回'),()=>closePasteMenu(true),'context-submenu-back');
      back.hidden=true;
      const source=copiedNode,count=source ? visibleBranch(source).length : 0;
      const add=(label,branch)=>{
        const item=menuItem(pasteMenu,label,()=>{closeMenu(true);pasteEntry(target,branch,source,canvasProject);});
        item.dataset.paste=branch?'branch':'node';
        return item;
      };
      const first=count && add(tr`节点（${nodes.get(source)?.title || source}）`,false);
      if (count>1) add(tr`分支（共 ${count} 个节点）`,true);
      if (!count) pasteMenu.append(el('p','context-submenu-state',tr('请先复制一个可用节点。')));
      pasteMenu.hidden=false;
      const adjacent=placeSubmenu(pasteMenu,trigger);
      if (!adjacent && !focus) {closePasteMenu(); return;}
      if (!adjacent || !first) {
        back.hidden=false; placeSubmenu(pasteMenu,trigger);
      }
      if (focus) (first || back).focus();
    }
    function clipboardKey(event,id) {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented || event.isComposing ||
          event.keyCode===229 || previewActive() || !menu.hidden || document.querySelector('dialog:modal') ||
          event.target.closest('input,textarea,select,[contenteditable]') || !window.getSelection()?.isCollapsed ||
          nodeEditor.busy() || rename.busy() || !id || !nodes.has(id) || isDeleted(id) || ownerOf(id)!==activeProject()) return;
      const key=event.key.toLowerCase();
      if (key!=='v' && !(key==='c' && !event.shiftKey)) return;
      event.preventDefault(); event.stopPropagation();
      if (event.repeat) return;
      if (key==='c') copyEntry(id); else pasteEntry(id,event.shiftKey);
    }
    window.addEventListener('beforeunload',event=>{
      if (pasting) {event.preventDefault(); event.returnValue='';}
    });
    function openMenu(nodeId, x, y, focusTarget, keyboard = false) {
      closeMenu(); menu.replaceChildren();
      menu.append(el('div', 'context-node-title', nodeId ? nodes.get(nodeId).title : tr('地图空白处')));
      if (nodeId) menu.dataset.assistantNode=nodeId;
      const canvasProject=!nodeId && focusTarget?.id==='map-viewport' ? activeProject() : null;
      const pasteAction=[tr('粘贴'),event=>openPasteMenu(nodeId,event.currentTarget,true,canvasProject)];
      const actions = nodeId ? [
        [tr('重命名'), () => { closeMenu(); startRename(nodeId, focusTarget); }],
        [tr('编辑'), () => { closeMenu(); nodeEditor.open(nodeId); }],
        [tr('设置标签'), () => { closeMenu(true); if (canEditTags()) workStatus.open(nodeId); else notify(tr('请先完成当前节点编辑。'), {error:true}); }],
        [tr('添加笔记'), () => openEditor(nodeId, 'note')],
        null, [tr('AI任务'), event => openAiMenu(nodeId, event.currentTarget, true)]
      ] : [
        [tr('刷新'), () => { closeMenu(); refreshPage(); }],
        [tr('新建节点'), () => { closeMenu(); nodeCreator.open(activeProject()); }],
        ...(canvasProject ? [pasteAction,[tr('AI网页助手'), event => openEffortMenu(null, event.currentTarget, true, event)]] : []),
        [tr('节点样式'), () => { closeMenu(); openNodeSize(); }]
      ];
      if (nodeId) actions.push([tr('优化节点详情'), event => openEffortMenu(nodeId, event.currentTarget, true, event)]);
      if (nodeId) actions.push(null,[tr('聚焦此分支'), () => { closeMenu(); focusBranch(nodeId); }]);
      if (nodeId && canCreateChild(nodeId)) actions.push([tr('新建子分支'), () => { closeMenu(); nodeCreator.open(ownerOf(nodeId), nodeId); }]);
      if (nodeId) {
        actions.push([tr('复制'), () => { closeMenu(true); copyEntry(nodeId); }]);
        if (canCreateChild(nodeId)) actions.push(pasteAction);
        actions.push([tr('关联已复制节点'), event => openAddressMenu(nodeId,event.currentTarget,true)]);
        if (nodeTrash.canDelete(nodeId)) actions.push(null,[tr('删除'), () => {
          closeMenu(); deleteMapNode(nodeId, focusTarget);
        }]);
      }
      let separate=false;
      for (const actionRow of actions) {
        if (!actionRow) { separate=true; continue; }
        if (separate && menu.querySelector('[role=menuitem]')) {
          const line=el('div','context-separator'); line.setAttribute('role','separator'); menu.append(line);
        }
        separate=false;
        const [text,action]=actionRow;
        const item = menuItem(menu, text, action);
        if (text === tr('重命名') && focusTarget.closest('.project-card')) appendProjectLocator(nodeId);
        if (!nodeId && text === tr('刷新')) item.dataset.assistantRefresh = '';
        if (text===tr('设置标签')) { item.dataset.assistantAction='set-tags'; item.disabled=!canEditTags(); }
        if (text === tr('AI任务')) item.dataset.assistantAction='ai-tasks';
        if (text === tr('AI任务')) bindSubmenu(item, aiMenu, item => openAiMenu(nodeId, item));
        else if (text===tr('复制')) {
          item.classList.add('copy-node-address'); item.title=tr('复制节点地址'); onMenuHover(item,closeSubmenus);
        } else if (text===tr('粘贴')) {
          item.classList.add('paste-node'); item.disabled=!copiedNode || pasteBlocked();
          bindSubmenu(item,pasteMenu,trigger=>openPasteMenu(nodeId,trigger,false,canvasProject));
        } else if (text===tr('关联已复制节点')) {
          item.classList.add('link-copied-node');
          bindSubmenu(item, addressMenu, trigger => openAddressMenu(nodeId, trigger));
        } else if (text === tr('优化节点详情') || text === tr('AI网页助手')) {
          item.dataset.agentAction = nodeId ? 'optimize' : 'web-assistant';
          bindSubmenu(item, effortMenu, item => openEffortMenu(nodeId, item));
        } else onMenuHover(item, closeSubmenus);
      }
      menu.append(aiMenu, effortMenu, addressMenu, pasteMenu);
      menu.scrollTop=0;
      placeMenu(nodeId ? tr('节点操作') : tr('地图操作'), x, y, focusTarget, keyboard);
    }
    async function changeProjectState(project, restore, anchor, history) {
      if (changingProject) return false;
      const saved = archived.get(project);
      const active = data.projects.find(p=>p.root_id===project);
      const title = restore ? saved?.title : nodes.get(project)?.title;
      const directory = restore ? saved?.entry.directory : active?.directory;
      if (!title || !directory || (restore && history && history.data.trashId!==saved.id))
        throw Error(tr('项目已变化，请刷新后核对。'));
      if (!restore && !await ResearchDismiss.confirm(tr('从舰桥移除项目「') + title + tr('」吗？研究文件夹「') + directory +
          tr('」及其中的所有文件都保留在原处。节点、笔记和任务可从回收站恢复。'),anchor,tr('移除项目'),{removal:true})) return false;
      if (restore && !saved.folder_in_place && !await ResearchDismiss.confirm(
          tr('旧版已将项目「') + title + tr('」的文件夹移入舰桥回收站。将文件夹「') + directory +
          tr('」放回原位置并恢复项目吗？'),anchor,tr('恢复项目及文件夹'))) return false;
      const progress = el('dialog','action-notice',restore ? tr('正在恢复项目…') : tr('正在从舰桥移除项目…'));
      progress.addEventListener('cancel',event=>event.preventDefault());
      changingProject=true;
      try {
        if (!store.ready) await store.connect();
        await store.refresh();
        document.body.append(progress);
        progress.showModal();
        await store.projectTrashRequest({action:restore?'restore':'trash', project_id:project, directory, title,
          revision:active?.base_revision, trash_id:saved?.id, history_id:history?.id});
        changingProject=false;
        refreshPage(restore ? project : null);
        return true;
      } finally { progress.remove(); changingProject=false; }
    }
    function appendProjectLocator(project) {
      const locate = menuItem(menu,tr('重新定位项目文件夹'),()=>{
        closeMenu(true);
        locateProject(project).catch(error=>notify(error.message,{error:true}));
      });
      locate.id = 'project-locate';
      locate.setAttribute('aria-haspopup','dialog');
      onMenuHover(locate,closeSubmenus);
    }
    async function locateProject(project) {
      if (changingProject) return;
      const active = data.projects.find(p=>p.root_id===project);
      if (!active || !canRefreshPage() || dirty || saving || rename.busy() || nodeEditor.busy() ||
          nodeCreator.busy() || projectCreator.busy() || nodeTrash.busy() || workStatus.busy() || !runner.canReloadPublication())
        throw Error(tr('请先保存当前编辑并等待操作结束，再定位项目文件夹。'));
      const progress = el('dialog','action-notice',tr('正在核对项目位置，请留意本机确认窗口…'));
      changingProject = true;
      progress.addEventListener('cancel',event=>event.preventDefault());
      try {
        if (!store.ready || !store.overviewRoot) await store.connect();
        await store.refresh();
        document.body.append(progress);
        progress.showModal();
        const reply = await store.projectTrashRequest({action:'locate', project_id:project,
          en:document.documentElement.lang==='en', directory:active.directory, revision:active.base_revision});
        progress.remove();
        if (reply.status==='verified') notify(tr('项目文件夹已核验，位置未变。'));
        else if (reply.status==='updated' || reply.status==='recovered') {
          changingProject=false;
          refreshPage();
        } else if (reply.status!=='cancelled') throw Error(tr('未收到回执。请先核对操作结果，避免重复执行。'));
      } finally { progress.remove(); changingProject=false; }
    }
    function openProjectMenu(tab, x, y, keyboard = false) {
      const project = tab.dataset.projectId;
      if (!data.projects.some(p => p.root_id === project)) return;
      closeMenu(); menu.replaceChildren();
      menu.append(el('div', 'context-node-title', nodes.get(project).title));
      const action = menuItem(menu, tr('重命名'), () => {
        closeMenu();
        startRename(project, tab);
      });
      action.id = 'project-rename';
      appendProjectLocator(project);
      const remove = button(tr('移除项目'),'context-menu-item project-trash-action',()=>{
        closeMenu(true);
        changeProjectState(project,false,tab).catch(error=>notify(error.message,{error:true}));
      });
      remove.id='project-delete'; remove.setAttribute('role','menuitem');
      remove.setAttribute('aria-haspopup','dialog');
      menu.append(el('hr','project-menu-divider'),remove);
      placeMenu(tr('项目操作'), x, y, tab, keyboard);
    }
    function openRecordMenu(target, x, y, keyboard = false) {
      if (target.closest('a[href],textarea,input,[contenteditable]')) return false;
      const pin = target.closest('.dialogue-detail-heading')?.querySelector('.dialogue-detail-pin');
      if (pin) {
        closeMenu(); menu.replaceChildren();
        menuItem(menu, pin.title, () => {
          closeMenu(true);
          if (pin.isConnected) pin.click();
        }, 'context-menu-item dialogue-detail-action');
        placeMenu(tr('AI 任务'), x, y, pin, keyboard);
        return true;
      }
      const card = target.closest('.comment-record,.agent-job');
      if (!card) return false;
      const saved = recordCards.get(card);
      const job = card.dataset.jobId ? runner.findJob(card.dataset.jobId) : null;
      if (!saved && !job) return false;
      const item = job?.requests?.length === 1 ? job.requests[0] : null;
      const record = saved?.record || (item && store.records.find(r => !r.deleted && r.id === item.id && r.revision === item.revision && r.body === item.body && r.updated_at === item.updated_at));
      const openApp = globalThis.ResearchNodeAgent.appLink(job?.thread_id || saved?.threadId);
      closeMenu(); menu.replaceChildren();
      const note = record?.kind === 'note';
      if (!note && record && nodes.has(record.node_id)) menuItem(menu, tr('在节点中打开'), () => openTaskInNode(card, record));
      else if (job?.node_id) menuItem(menu, tr('查看本节点任务记录'), () => {
        closeMenu(); runner.close(); showManager({nodeId: job.node_id, kind: 'request'});
      });
      if (!note && openApp) {
        openApp.className = 'context-menu-item agent-open-app';
        openApp.setAttribute('role', 'menuitem');
        openApp.addEventListener('click', () => setTimeout(() => {
          if (!menu.hidden && menu.contains(openApp)) closeMenu(true);
        }, 0));
        menu.append(openApp);
      }
      if ((saved?.row || saved?.pending) && record) {
        const copy=menuItem(menu,tr('复制接手说明'),()=>{
          closeMenu(true); copyTask(record,card);
        },'context-menu-item comment-handoff');
        copy.title=tr('粘贴到 AI 对话以继续任务。');
        copy.setAttribute('aria-description',copy.title);
      }
      if (record) menuItem(menu, tr('删除'), event => {
        const origin = globalThis.ResearchDismiss.anchor(event, menuReturnFocus);
        closeMenu(true);
        if (note) deleteNote(record, origin);
        else deleteTask(record, origin);
      });
      if (!menu.childElementCount) return false;
      placeMenu(note ? tr('笔记') : tr('AI 任务'), x, y, card.querySelector(':scope > summary, :scope > h3'), keyboard, card.closest('dialog[open]') || document.body);
      return true;
    }
    function openRelatedNodesMenu(target, x, y, keyboard = false) {
      const section = target.closest('#detail-related');
      if (!section) return false;
      const entry = section.closest('#detail-content').dataset.nodeId;
      const link = target.closest('[data-related-id]');
      closeMenu(); menu.replaceChildren(); menu.dataset.relatedNodes = '';
      function change(id) {
        closeMenu();
        nodeEditor.changeRelatedNode(entry, id);
      }
      menuItem(menu, tr('添加关联节点'), () => change(null));
      if (link) {
        const remove = menuItem(menu, tr('移除关联'), () => change(link.dataset.relatedId));
        remove.title = tr('只移除此处的关联，保留目标节点及其内容。');
      }
      placeMenu(tr('关联节点操作'), x, y, keyboard ? target : link || section.querySelector('summary'), keyboard);
      return true;
    }
    function openRelatedFilesMenu(target, x, y, keyboard = false) {
      const detail = target.closest('#detail-content');
      if (!detail || target.closest('input,textarea,select,[contenteditable],.source-excerpt') || (!keyboard && target.closest('a[href]'))) return false;
      if (target.closest('#background-files')) return false;
      // The side padding and the space below a short list belong to the
      // scroll container. Its header and sticky tab strip are outside the list.
      let materials = target.closest('#detail-panel-materials:not([hidden])');
      if (target === detail && detail.dataset.detailTab === 'materials' && !keyboard) {
        const tabs = detail.querySelector('#detail-tabs');
        const left = detail.getBoundingClientRect().left + detail.clientLeft;
        if (tabs && y >= tabs.getBoundingClientRect().bottom && x >= left && x < left + detail.clientWidth)
          materials = detail.querySelector('#detail-panel-materials:not([hidden])');
      }
      if (!materials) return false;
      const card = target.closest('.source-card'), entryId = detail.dataset.nodeId;
      closeMenu(); menu.replaceChildren(); menu.dataset.relatedFiles = '';
      const change = (id, folder = false) => {
        closeMenu();
        showMaterials();
        nodeEditor.changeRelatedFiles(entryId, id, folder);
      };
      menuItem(menu, tr('添加材料'), () => change(null));
      menuItem(menu, tr('添加文件夹'), () => change(null, true));
        if (card && nodeEditor.canRemoveFile(card.dataset.sourceId)) {
          const unlink = menuItem(menu, card.dataset.kind === 'folder' ? tr('解除文件夹关联') : tr('解除文件关联'), () => change(card.dataset.sourceId));
          unlink.title = nodeEditor.editing()
            ? tr('仅解除材料关联，保存后生效。磁盘上的材料保留。')
            : tr('仅解除材料关联，磁盘上的材料保留。可点「撤销」恢复关联。');
          unlink.setAttribute('aria-description', unlink.title);
        }
      placeMenu(tr('相关文件操作'), x, y, keyboard ? target : card || materials, keyboard);
      return true;
    }
    document.addEventListener('contextmenu', event => {
      if (openRecordMenu(event.target, event.clientX, event.clientY)) { event.preventDefault(); return; }
      if (!event.shiftKey && openRelatedNodesMenu(event.target, event.clientX, event.clientY)) { event.preventDefault(); return; }
      if (!event.shiftKey && openRelatedFilesMenu(event.target, event.clientX, event.clientY)) { event.preventDefault(); return; }
      const tab = event.target.closest('.project-tab');
      if (tab) { event.preventDefault(); openProjectMenu(tab, event.clientX, event.clientY); return; }
      const card = event.target.closest('.tree-card,.outline-row,.project-card');
      if (!card) {
        const canvas = event.target.closest('#map-viewport,#outline-viewport');
        if (canvas && activeProject()) { event.preventDefault(); openMenu(null, event.clientX, event.clientY, canvas); }
        return;
      }
      const nodeId = card.dataset.nodeId || card.dataset.projectId;
      if (!nodes.has(nodeId)) return;
      event.preventDefault(); openMenu(nodeId, event.clientX, event.clientY, card.querySelector('.outline-item') || card.querySelector('button') || card);
    });
    document.addEventListener('keydown', event => {
      if (!menu.hidden) {
        const focused = document.activeElement;
        const activeMenu = focused.closest('[role=menu]') || menu;
        if (event.repeat && event.key === 'Enter' && (activeMenu === effortMenu || focused.classList.contains('context-submenu-trigger'))) {
          event.preventDefault(); return;
        }
        const list = focused.closest('.refinement-model-list');
        if (list && event.key !== 'Tab') {
          const options = [...list.children], index = options.indexOf(focused);
          if (event.key === 'ArrowLeft') {
            event.preventDefault(); event.stopImmediatePropagation();
            effortMenu.querySelector('.refinement-model').click();
          } else if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
            event.preventDefault();
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length-1 : index + (event.key === 'ArrowDown' ? 1 : -1);
            options[Math.min(options.length-1, Math.max(0,next))].focus();
          }
          return;
        }
        if (event.key === 'ArrowRight' && focused.matches('.refinement-model')) {
          event.preventDefault(); focused.click(); return;
        }
        const items = [...activeMenu.querySelectorAll(activeMenu === effortMenu
          ? ':is([role=menuitem],[role=menuitemradio]):not(:disabled):not([hidden])'
          : ':scope > [role=menuitem]:not(:disabled):not([hidden])')], index = items.indexOf(focused);
        if (event.key === 'ArrowRight' && focused.classList.contains('context-submenu-trigger')) {
          event.preventDefault(); focused.click();
        }
        if (event.key === 'ArrowLeft' && activeMenu !== menu) {
          event.preventDefault();
          if (activeMenu === addressMenu) closeAddressMenu(true);
          else if (activeMenu === pasteMenu) closePasteMenu(true);
          else if (activeMenu === effortMenu) closeEffortMenu(true);
          else closeAiMenu(true);
        }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(true); }
        if (items.length && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) { event.preventDefault(); items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : index < 0 ? (event.key === 'ArrowDown' ? 0 : items.length - 1) : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
        if (event.key === 'Tab') closeMenu();
      } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        const focused = document.activeElement, r = focused.getBoundingClientRect();
        if (openRecordMenu(focused, r.left, r.bottom, true)) { event.preventDefault(); return; }
        if (openRelatedNodesMenu(focused, r.left, r.bottom, true)) { event.preventDefault(); return; }
        if (openRelatedFilesMenu(focused, r.left, r.bottom, true)) { event.preventDefault(); return; }
        const tab = document.activeElement.closest('.project-tab');
        if (tab) { event.preventDefault(); const r = tab.getBoundingClientRect(); openProjectMenu(tab, r.left, r.bottom, true); return; }
        const card = document.activeElement.closest('.tree-card,.outline-row,.project-card');
        if (!card) {
          const canvas = document.activeElement.closest('#map-viewport,#outline-viewport');
          if (canvas && activeProject()) { event.preventDefault(); const r = canvas.getBoundingClientRect(); openMenu(null, r.left + 25, r.top + 25, canvas, true); }
          return;
        }
        event.preventDefault(); const rect = card.getBoundingClientRect(); openMenu(card.dataset.nodeId || card.dataset.projectId, rect.left + 25, rect.top + 25, document.activeElement, true);
      }
    }, true);
    document.addEventListener('close', event => { if (menu.parentElement === event.target) closeMenu(); }, true);
    window.addEventListener('resize', () => closeMenu());
    document.addEventListener('scroll', event => { if (!menu.contains(event.target)) closeMenu(); }, true);
    window.addEventListener('blur', () => closeMenu());
    window.addEventListener('focus', async () => { if (store.ready && !saving && !rename.busy() && !nodeEditor.busy() && !nodeCreator.busy() && !nodeTrash.busy() && !workStatus.busy()) { try { await store.refresh(); } catch (_) { notify(tr('互动记录读取失败，请重新连接或刷新列表。'), {error: true}); } } });
    function decorate(scope = document) {
      const cards = scope.querySelectorAll('#graph-nodes > .tree-card,.outline-row');
      for (const card of cards) {
        card.querySelectorAll(':scope > :is(.node-comment-actions,.node-output-alert)').forEach(item => item.remove());
        card.classList.remove('has-comment-actions');
        card.style.removeProperty('--comment-actions-width');
      }
      if (!store.ready) return;
      cards.forEach(card => {
        const id = card.dataset.nodeId, owner = references.identity(id);
        const counts = countsByNode.get(owner);
        if (!counts) return;
        const {notes, requests, archived} = counts;
        const unread = unreadByNode.get(owner)?.size || 0;
        if (unread) {
          const label = unread > 99 ? '99+' : String(unread);
          const alert = button(label, 'node-output-alert', event => {
            event.stopPropagation();
            const fresh=new Set(unreadByNode.get(owner)?.keys() || []);
            showNodeRecords(id,null,'request',fresh);
          });
          alert.setAttribute('aria-label', tr`${nodes.get(id).title}：${unread} 条未读 AI 输出，查看任务记录`);
          alert.setAttribute('aria-controls', 'detail-content');
          alert.title = tr`${unread} 条未读 AI 输出`;
          card.append(alert);
        }
        if (!notes && !requests) return;
        const actions = el('div', 'node-comment-actions');
        for (const [kind, label, count] of [['note', tr('笔记'), notes], ['request', 'AI', requests]]) {
          if (!count) continue;
          const control = button(`${label} ${count}`, `node-comment-count comment-count-${kind}`, event => {
            event.stopPropagation(); showManager({nodeId: id, kind});
          });
          control.dataset.kind = kind; control.setAttribute('aria-haspopup', 'dialog');
          control.setAttribute('aria-controls', 'comment-manager');
          control.setAttribute('aria-label', tr`${nodes.get(id).title}：查看${count}条${kind === 'note' ? tr('笔记') : tr('AI 待办')}${kind === 'request' && archived ? tr`，另有${archived}条已处理` : ''}`);
          control.title = kind === 'note' ? tr('查看或编辑本节点笔记') : tr`查看或编辑本节点 AI 任务；${requests} 条待处理，${archived} 条已处理`;
          actions.append(control);
        }
        // These buttons are siblings of the node's main button, never nested
        // inside it, so opening records does not select/expand the tree node.
        card.insertBefore(actions, card.querySelector(':scope > .node-output-alert'));
        if (card.classList.contains('tree-card')) {
          card.classList.add('has-comment-actions');
          card.style.setProperty('--comment-actions-width', `${actions.offsetWidth + 4}px`);
        }
      });
    }
    renderTaskRecords();
    nodeEditor.apply();
    references.sync();
    store.refreshPage = refreshPage;
    const storage = ResearchStorage.create({store, data, nodes, notify, busy: () => dirty || saving || pasting || changingProject ||
      rename.busy() || nodeEditor.busy() || nodeCreator.busy() || nodeTrash.busy() || projectCreator.busy() || workStatus.busy()});
    store.restoring = store.restore();
    store.restoring.then(storage.hint).catch(() => {});
    store.restoring.then(checkPublishedPage);
    window.addEventListener('focus', requestPublicationCheck);
    window.addEventListener('pageshow', requestPublicationCheck);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) requestPublicationCheck(); });
    setInterval(checkPublishedPage, 5000);
    return {store, refreshLanguage() {
        searchRecords = null;
        nodeEditor.refreshLanguage();
        refreshFolderPrompts();
        if (manager.open) fillManager();
        taskRecordsSignature = null;
        renderTaskRecords();
        nodeTrash.refresh();
        runner.refreshLanguage();
        renderConnections();
        topButton.title = store.ready ? tr('点击管理笔记') : tr`连接${tr.pageFolder()}后可保存笔记`;
      }, recordSearchEntries, rebaseEditor:nodeEditor.rebase, detailAddButton, notesSection, taskSection, decorate, markOutputsRead, openEditor, locateFile, canTrackMaterial: () => store.overviewRoot && store.materialServiceOnline(), bindRevert: reverter.bind, openTrash: nodeTrash.open, deleteMapNode, workControl: workStatus.control,
      startAssistant: (actions, view) => globalThis.ResearchAssistant?.start(store, {
        ...actions, ...storage.actions, paste:assistantPaste, link:assistantLink, 'create-nodes':assistantCreateNodes,
        'update-nodes':assistantUpdateNodes,
        'inspect-nodes':(args,_,current)=>batchRead(args,current,true),
        'batch-status':(args,_,current)=>batchPreview(args,current,false),
        'batch-preview':(args,_,current)=>batchPreview(args,current,true),
        tasks: args => assistantTasks(args).map(assistantTaskInfo),
        task: ({id}) => {
          const record = assistantTask(id), result = store.resultFor(record);
          return {...assistantTaskInfo(record), body: record.body,
            result: result && {response: result.response, app_answer: result.app_answer, written_files: result.written_files}};
        },
        'open-task': ({id}) => openAssistantTask(id),
        'open-app': ({id}) => {
          const info = assistantTaskInfo(assistantTask(id));
          if (!info.app_url) throw new Error(tr('这条任务当前没有保存可用的 Codex 会话。'));
          return info;
        }
      }, view),
      assistantEditPath: id => {
        const record = nodeEditor.recordFor(id);
        return record ? `interactions/node-edits/${record.node_id}.json` : undefined;
      },
      applyPaste, clipboardKey, applyRecordedEdit: nodeEditor.applyRecordedEdit, applyTaskDeletion, applyNoteDeletion, restoreTrashedEntry: nodeTrash.restoreEntry, redoTrashEntry: nodeTrash.redoEntry,
      updateWorkspace: change => store.updateWorkspace(change),
      refreshHistory: () => { if (manager.open && managerScope?.kind === 'edits') fillManager(); },
      applyProjectTrash: (row,redo)=>changeProjectState(row.project,!redo,null,row),
      newProject: () => projectCreator.open(), changeRelatedNode: nodeEditor.changeRelatedNode, mountDetailEditor: nodeEditor.mount, keepDetail: nodeEditor.keepDetail, finishDetail: nodeEditor.save, editingDetail: nodeEditor.editing};
  }
  globalThis.ResearchInteractions = {create};
})();
