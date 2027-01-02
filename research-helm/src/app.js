(() => {
  'use strict';
  const {workspaceLabel, workspaceYear} = document.documentElement.dataset;
  const data = JSON.parse(document.getElementById('research-data').textContent);
  const embeddedWorkspace = JSON.parse(document.getElementById('research-workbench-state')?.textContent || '{}');
  let fileWorkspace = null, workspaceWrites = 0;
  // Keep the embedded disk baseline separate from the publication presented in
  // the map, editor and original review dialog. Confirming never edits the draft.
  const acceptedTrees = new Map();
  const acceptedMaterials = new Map(data.sources.map(s => [s.id,s]));
  const owners = new Map();
  if (data.base_layouts) {
    for (const [project,ids] of Object.entries(data.base_members || {})) {
      for (const id of ids) owners.set(id,project);
    }
    const nodes = new Map(data.nodes.map(n => [n.id,n]));
    for (const node of nodes.values()) {
      let p = node;
      while (p.parent != null && !owners.has(p.id)) p = nodes.get(p.parent);
      owners.set(node.id,owners.get(p.id) ?? p.id);
    }
    const updated = [], materials = new Map(acceptedMaterials);
    for (const p of data.projects) {
      const base = data.nodes.filter(n => owners.get(n.id) === p.root_id);
      acceptedTrees.set(p.root_id,base);
      const view = AtlasVersions.publication(base,[...materials.values()],p);
      updated.push(...view.tree.values());
      materials.clear();
      for (const [id,s] of view.sources) materials.set(id,AtlasVersions.currentLocation(data,s));
      Object.assign(p,AtlasVersions.currentLocation(data,view.metadata));
    }
    data.nodes = updated;
    data.sources = [...materials.values()];
  }
  const byId = new Map(data.nodes.map(node => [node.id, node]));
  const references = globalThis.ResearchNodeReferences.create(byId);
  references.sync();
  // Keep publication snapshots separate from the editable display objects.
  const publishedNodes = data.nodes.map(node => globalThis.ResearchReview.snapshot(node));
  const publishedById = new Map(publishedNodes.map(node => [node.id, node]));
  const pageEdits = JSON.parse(document.getElementById("research-node-edits").textContent);
  const originalNodes = new Map(data.nodes.map(n => [n.id, structuredClone(n)]));
  const customBases = new Map();
  let customSignature = '[]';
  let trashRecords = [], trashSignature = '[]', trashed = new Set();
  const retired = ResearchNodeTrash.retired((embeddedWorkspace.trash || []).filter(r => ResearchNodeTrash.valid(r)));
  const materialLinkPattern = /\[\[(?:材料|source):([^\]\s]+)\]\]/g;
  const sources = new Map(data.sources.map(source => [source.id, source]));
  const children = new Map(data.nodes.map(node => [node.id, []]));
  data.nodes.forEach(node => { if (node.parent) children.get(node.parent).push(node.id); });
  const projects = data.projects;
  const projectByNode = new Map();
  function assignProject(id, projectId) {
    projectByNode.set(id, projectId);
    children.get(id).forEach(child => assignProject(child, projectId));
  }
  projects.forEach(project => assignProject(project.root_id, project.root_id));
  let rootId = projects[0]?.root_id ?? null;
  let projectNodes = [];
  let activeProject = null;
  const views = new Map();
  const deferredViews = new Map();
  const activeProjectKey = 'research-atlas-2026-active-project-v2';
  const storageKey = id => `research-atlas-2026-view-v2:${id}`;
  const reviewKey = id => `research-atlas-structure-review-v1:${id}`;
  const orderKey = id => `research-atlas-node-order-v1:${id}`;
  const projectOrderKey = 'research-atlas-project-order-v1';
  function readLegacy(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (_) { return null; }
  }
  function readProjectOrder() {
    const defaults = projects.map(project => project.root_id);
    const saved = fileWorkspace?.project_order ?? embeddedWorkspace.project_order ?? readLegacy(projectOrderKey)?.ids;
    const ids = Array.isArray(saved) ? saved : [];
    const kept = [...new Set(ids.filter(id => defaults.includes(id)))];
    return [...kept, ...defaults.filter(id => !kept.includes(id))];
  }
  let projectOrder = readProjectOrder();
  const layoutApi = globalThis.ResearchNodeLayout;
  const layoutWarnings = new Map();
  const loadedLayouts = new Map();
  let renderedReview = null;
  const changeHistory = globalThis.ResearchChangeHistory;
  function readNodeLayout(id) {
    const layouts = fileWorkspace?.layouts ?? embeddedWorkspace.layouts;
    const saved = layouts?.[id] ?? data.base_layouts?.[id] ?? (data.base_layouts ? null : readLegacy(orderKey(id)));
    const layout = saved && [1, 2].includes(saved.version) ? saved : null;
    loadedLayouts.set(id, layout);
    return layout;
  }
  const layoutNodes = id => [...publishedNodes.map(n => originalNodes.get(n.id)?.base_unfiled ? {...n,parent:null} : n), ...customBases.values()].filter(node => projectByNode.get(node.id) === id && !retired.has(node.id));
  function loadNodeOrders(projectId) {
    if (renderedReview?.project === projectId) renderedReview = null;
    const layout = layoutApi.resolve(layoutNodes(projectId), projectId, readNodeLayout(projectId));
    for (const [id, parent] of Object.entries(layout.parents)) {
      byId.get(id).parent = parent;
      children.set(id, layout.children[id]);
    }
    layoutWarnings.set(projectId, layout.warnings);
  }
  projects.forEach(project => loadNodeOrders(project.root_id));
  // Keep the opened HTML's snapshot. Older pages without an embedded layout
  // can get their opening state once, on the first connection to their files.
  let openingLayouts = new Map(loadedLayouts);
  let openingLayoutsCaptured = Object.hasOwn(embeddedWorkspace, 'layouts');
  const shownChildren = id => (children.get(id) || []).filter(child => !trashed.has(child));
  const shownNodes = id => data.nodes.filter(node => projectByNode.get(node.id) === id && !trashed.has(node.id));
  function refreshTrashVisibility() {
    const hidden = new Set(retired);
    function hide(id, project) {
      if (!byId.has(id) || hidden.has(id) || id === project || projectByNode.get(id) !== project) return;
      hidden.add(id); (children.get(id) || []).forEach(child => hide(child, project));
    }
    trashRecords.forEach(record => record.entries.forEach(entry => entry.node_ids.forEach(id => hide(id, record.project_id))));
    trashed = hidden;
    if (activeProject && trashed.has(selected)) selected = ancestors(selected).reverse().find(id => !trashed.has(id)) || rootId;
  }
  function syncNodeTrash(records) {
    const signature = JSON.stringify(records), before = [...trashed].sort().join('|');
    // Never fall back to the older embedded tree after a disconnect.
    for (const row of records) {
      const ids = new Set((row.purged_node_ids || []).filter(id => !retired.has(id)));
      if (!ids.size) continue;
      for (const id of ids) retired.add(id);
      const project = row.project_id;
      const opening = structuredClone(openingLayouts.get(project));
      ResearchNodeTrash.pruneLayout(opening,ids);
      openingLayouts.set(project,opening);
      loadNodeOrders(project);
    }
    trashRecords = records; refreshTrashVisibility();
    const changed = signature !== trashSignature || before !== [...trashed].sort().join('|'); trashSignature = signature;
    return changed;
  }
  function visibleBranch(id) {
    const ids = [];
    function visit(nodeId) { if (trashed.has(nodeId)) return; ids.push(nodeId); shownChildren(nodeId).forEach(visit); }
    if (byId.has(id)) visit(id); return ids;
  }
  function syncCustomNodes(records) {
    const projectIds = new Set(projects.map(project => project.root_id));
    const accepted = records.filter(record => projectIds.has(record.project_id) && !retired.has(record.node_id) && !publishedById.has(record.node_id)).sort((a, b) => a.created_at.localeCompare(b.created_at) || (a.paste_id ?? '').localeCompare(b.paste_id ?? '') || (a.paste_order||0)-(b.paste_order||0) || a.node_id.localeCompare(b.node_id));
    const signature = JSON.stringify(accepted);
    if (signature === customSignature) return false;
    customSignature = signature;
    for (const id of customBases.keys()) { byId.delete(id); children.delete(id); projectByNode.delete(id); }
    customBases.clear(); data.nodes = data.nodes.filter(node => !node._custom);
    for (const record of accepted) {
      const node = globalThis.ResearchCustomNodes.node(record);
      customBases.set(node.id, {...node}); byId.set(node.id, node); data.nodes.push(node);
      projectByNode.set(node.id, record.project_id); children.set(node.id, []);
    }
    // The optional creation parent is durable; later personal moves still use
    // the workbench layout. Invalid/missing parents leave a usable tree.
    const bases = new Map([...publishedNodes, ...customBases.values()].map(node => [node.id, node]));
    for (const node of customBases.values()) {
      if (node.reference_to) {
        const original=bases.get(node.reference_to);
        if (!original || original.reference_to || projectByNode.get(original.id)!==projectByNode.get(node.id)) {
          delete node.reference_to;
          delete byId.get(node.id).reference_to;
        }
      }
      const parent = bases.get(node.parent);
      if (!parent || parent.reference_to || projectByNode.get(parent.id) !== projectByNode.get(node.id)) node.parent = null;
    }
    for (const node of customBases.values()) {
      const seen = new Set();
      for (let current = node; current; current = bases.get(current.parent)) {
        if (seen.has(current.id)) { node.parent = null; break; }
        seen.add(current.id);
      }
      byId.get(node.id).parent = node.parent;
    }
    projects.forEach(project => loadNodeOrders(project.root_id));
    if (activeProject) {
      projectNodes = data.nodes.filter(node => projectByNode.get(node.id) === rootId);
      if (!byId.has(selected)) selected = rootId;
      const pending = deferredViews.get(rootId);
      if (pending) {
        if (byId.has(pending.selected) && projectByNode.get(pending.selected) === rootId) selected = pending.selected;
        (pending.expanded || []).filter(id => projectByNode.get(id) === rootId).forEach(id => expanded.add(id));
        if (validBranchFocus(pending.branchFocus)) {
          branchFocus = pending.branchFocus; branchReturnView = pending.branchReturnView || null;
          loadViewState(pending); pendingViewRestore = pending;
        }
        deferredViews.delete(rootId);
      }
      ancestors(selected).slice(0, -1).forEach(id => expanded.add(id));
    }
    return true;
  }
  let interactions, reader;
  const reviewStates = new Map();
  const reviewApi = globalThis.ResearchReview;
  const reviewViews = new Map();
  function reviewView(id, records) {
    const project = projects.find(p => p.root_id === id);
    const base = acceptedTrees.get(id);
    const store = interactions?.store;
    const disk = store?.ready && store.loadedDirectory === store.directory;
    const edits = disk ? store.nodeEdits : pageEdits;
    const custom = disk ? store.customNodes : embeddedWorkspace.custom_nodes;
    const trash = disk ? store.nodeTrash : embeddedWorkspace.trash;
    const incoming = records ?? project.research_changes;
    const keys = [base, incoming, edits, custom, trash, retired.size];
    const cached = reviewViews.get(id);
    if (cached && keys.every((key,index) => key === cached.keys[index])) return cached;
    const published = AtlasVersions.publication(base,[...acceptedMaterials.values()],project,incoming);
    const tree = new Map(published.tree);
    const hidden = new Set((trash || []).filter(r=>r.project_id===id).flatMap(r=>r.entries.flatMap(e=>e.node_ids)));
    for (const key of retired) { tree.delete(key); hidden.add(key); }
    for (const row of custom || []) {
      if (row.project_id !== id || tree.has(row.node_id) || hidden.has(row.node_id) ||
          !ResearchCustomNodes.valid(row) || base.some(n=>n.id===row.node_id)) continue;
      const {_custom,_createdAt,_customBase,...node} = ResearchCustomNodes.node(row);
      if (!node.parent) { node.parent = id; node.base_unfiled = true; }
      tree.set(node.id,{...node,origin:'user'});
    }
    const personal = new Map();
    for (const [nodeId,raw] of ResearchNodeEditor.effectiveEdits(edits,id,key=>tree.get(key)?.reference_to || key)) {
      const node = tree.get(nodeId);
      if (!node || node.reference_to) continue;
      const edit = ResearchNodeEditor.pendingEdit(raw, project.reviewed_inputs);
      const fields = Object.keys(edit.changes);
      if (!fields.length) continue;
      const before = ResearchNodeEditor.snapshot(node);
      before.related_files = node.related_files ?? publishedRelatedFiles(node);
      const {value} = ResearchNodeEditor.resolve(before,edit);
      const merged = {...node};
      for (const field of fields) merged[field] = value[field];
      if (!published.tree.has(nodeId) && !node.pasted) merged.summary = merged.intro;
      tree.set(nodeId,merged);
      personal.set(nodeId,edit);
    }
    const snapshots = [...tree.values()].map(reviewApi.snapshot);
    const view = {keys,published,tree,personal,snapshots};
    reviewViews.set(id,view);
    return view;
  }
  const currentTree = id => data.base_layouts ? reviewView(id).snapshots :
    publishedNodes.filter(node => projectByNode.get(node.id) === id);
  function refreshReview(id, saved) {
    if (data.base_layouts) {
      const project = projects.find(p => p.root_id === id);
      const pending = (project.initial_review || []).filter(row => !project.initial_reviewed?.[row.id]);
      const unconfirmed = new Set(pending.map(row => row.id));
      const nodes = acceptedTrees.get(id).filter(node => !unconfirmed.has(node.id)).map(reviewApi.snapshot);
      return {version:2,confirmed:pending.length === 0,nodes,pending};
    }
    const initial = reviewApi.restore(saved, data.review_seed?.[id], data.review_acknowledgements, id);
    let state = reviewApi.acknowledge(initial, currentTree(id), data.review_acknowledgements, id);
    const pending = new Map((state.pending || []).map(change => [change.id, change]));
    for (const change of reviewApi.compare(state.nodes, currentTree(id), id)) pending.set(change.id, change);
    state.pending = [...pending.values()];
    return state;
  }
  for (const {root_id: id} of projects) {
    reviewStates.set(id, refreshReview(id, embeddedWorkspace.reviews?.[id] ?? readLegacy(reviewKey(id))));
  }
  const initialWorkspace = {
    layouts: Object.fromEntries(loadedLayouts), reviews: Object.fromEntries(reviewStates),
    project_order: projectOrder, history: historyEntries()
  };
  function reconcileWorkspace(state) {
    if (data.base_layouts) return state;
    const reviews = {...state.reviews};
    for (const {root_id: id} of projects) reviews[id] = refreshReview(id, state.reviews[id]);
    return {...state,reviews};
  }
  function syncWorkspace(state) {
    if (state === fileWorkspace || reviewApi.equal(state, fileWorkspace)) return false;
    fileWorkspace = state;
    projectOrder = readProjectOrder();
    projects.forEach(({root_id: id}) => {
      loadNodeOrders(id);
      reviewStates.set(id, refreshReview(id, state?.reviews[id] ?? initialWorkspace.reviews[id]));
    });
    if (state && !openingLayoutsCaptured) {
      openingLayouts = new Map(loadedLayouts);
      openingLayoutsCaptured = true;
    }
    refreshTrashVisibility();
    return true;
  }
  async function writeWorkspace(change) {
    workspaceWrites++;
    try { await interactions.updateWorkspace(change); }
    finally { workspaceWrites--; }
  }
  const $ = id => document.getElementById(id);
  function updateThemeButton() {
    const dark = document.documentElement.dataset.theme === 'dark';
    $('theme-toggle').setAttribute('aria-pressed', String(dark));
    $('theme-toggle').title = dark ? tr('关闭夜间模式') : tr('开启夜间模式');
  }
  updateThemeButton();
  $('theme-toggle').addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    updateThemeButton();
    try { localStorage.setItem('research-atlas-2026-theme', theme); }
    catch (_) { showToast(tr('外观已切换；浏览器未允许保存，下次打开需重新选择。')); }
  });
  const {statusInfo, tagsOf: nodeStatuses, primaryWorkTag} = globalThis.ResearchWorkStatus;
  let expanded = new Set([rootId]);
  let selected = rootId;
  let zoom = 1;
  let zoomMode = 'fit';
  let layoutDirection = 'vertical';
  const viewModeKey = 'research-atlas-project-view-mode-v1';
  let viewMode = readLegacy(viewModeKey) === 'outline' ? 'outline' : 'map';
  const visibleMapLabelCounts = new Map();
  const nodeSizeKey = 'atlas-node-style:' + document.documentElement.dataset.workspaceId;
  const nodeStylePresets = [
    {width: 256, height: 120, showDescription: true},
    {width: 130, height: 80, showDescription: false},
    {width: 200, height: 80, showDescription: false},
    {width: 164, height: 60, showDescription: false, titleOnly:true}
  ];
  const defaultNodeStyle = nodeStylePresets[Number(document.documentElement.dataset.defaultNodeStyle) - 1] || nodeStylePresets[0];
  let nodeSize = globalThis.ResearchInteractionStore.nodeSize(readLegacy(nodeSizeKey) ?? readLegacy('research-atlas-node-size-v1')) || {...defaultNodeStyle};
  let branchFocus = null, branchReturnView = null, pendingViewRestore = null;
  let query = '';
  let statusFilter = 'ALL';
  let filterCollapsed = new Set();
  let positions = new Map();
  let graphWidth = 680;
  let graphHeight = 700;
  let detailOpenTimer;
  let todoList;
  let nodeSort = null;
  let nodeSortFrame = 0;
  let orderClickUntil = 0;
  let projectSort = null;
  let projectSortFrame = 0;
  let suppressProjectClick = false, savingProjectSort = false;

  function el(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function button(text, className, onClick) {
    const element = el('button', className, text);
    element.type = 'button';
    element.addEventListener('click', onClick);
    return element;
  }
  function badge(status) {
    // Unlabelled material and legacy decisions do not imply an open question.
    if (!statusInfo[status]) return document.createDocumentFragment();
    const item = el('span', `badge status-${status}`, status);
    item.title = statusInfo[status][0];
    return item;
  }
  // Legacy WORKING described provisional evidence, not the user's activity.
  // Preserve source records; provisional material belongs to current progress,
  // while explicit directions and concise explanation points keep their sections.
  function evidenceStatus(status) { return status === 'WORKING' || status === 'OVERVIEW' ? null : status; }
  function evidencePrefix(status) {
    const shown = evidenceStatus(status);
    return statusInfo[shown] ? `[${shown}] ` : '';
  }
  function captureView() {
    return {expanded: [...expanded], selected, query, statusFilter, filterCollapsed: [...filterCollapsed], zoom, zoomMode, layoutDirection,
      left: $('map-viewport').scrollLeft, top: $('map-viewport').scrollTop, panVersion: 2, detail: captureDetailView($('detail-content'))};
  }
  function persist() {
    if (!activeProject) return;
    const view = {...captureView(), branchFocus, branchReturnView};
    views.set(rootId, view);
    try { localStorage.setItem(storageKey(rootId), JSON.stringify(view)); } catch (_) { /* View remains usable without storage. */ }
  }
  let persistTimer;
  function schedulePersist() { clearTimeout(persistTimer); persistTimer = setTimeout(persist, 200); }
  function loadViewState(saved = {}) {
    expanded = new Set(Array.isArray(saved.expanded) ? saved.expanded.filter(id => projectByNode.get(id) === rootId) : [rootId]);
    selected = projectByNode.get(saved.selected) === rootId && !trashed.has(saved.selected) ? saved.selected : rootId;
    query = typeof saved.query === 'string' ? saved.query : '';
    statusFilter = statusInfo[saved.statusFilter] ? saved.statusFilter : 'ALL';
    filterCollapsed = new Set(Array.isArray(saved.filterCollapsed) ? saved.filterCollapsed : []);
    zoom = Number.isFinite(saved.zoom) && saved.zoom > 0 ? Math.min(1.4, saved.zoom) : 1;
    zoomMode = saved.zoomMode === 'manual' || (saved.zoom && !saved.zoomMode) ? 'manual' : 'fit';
    layoutDirection = saved.layoutDirection === 'horizontal' ? 'horizontal' : 'vertical';
    $('search').value = query;
  }
  function restoreViewPosition(saved = {}) {
    if (zoomMode === 'manual') {
      applyZoom();
      const viewport = $('map-viewport');
      // Migrate views saved before the canvas gained space on every side.
      viewport.scrollLeft = (saved.left || 0) + (saved.panVersion === 2 ? 0 : Math.min(viewport.clientWidth, graphWidth * zoom) / 2);
      viewport.scrollTop = (saved.top || 0) + (saved.panVersion === 2 ? 0 : Math.min(viewport.clientHeight, graphHeight * zoom) / 2);
    } else fitMap();
    if (saved.detail?.nodeId === selected) restoreDetailView($('detail-content'), saved.detail);
  }
  function validBranchFocus(id) { return typeof id === 'string' && projectByNode.get(id) === rootId && !trashed.has(id); }
  function inFocusedBranch(id) { return !branchFocus || ancestors(id).includes(branchFocus); }
  function scopedNodeIds() { return new Set(branchFocus ? visibleBranch(branchFocus) : shownNodes(rootId).map(node => node.id)); }
  function clearBranchFocus(restore = false) {
    const saved = branchReturnView;
    branchFocus = null; branchReturnView = null;
    if (restore) loadViewState(saved || {});
    return saved;
  }
  function focusBranch(id) {
    if (!byId.has(id) || trashed.has(id)) return;
    if (projectByNode.get(id) !== activeProject) openProject(projectByNode.get(id));
    if (branchFocus === id) return;
    clearTimeout(detailOpenTimer); clearTimeout(persistTimer); cancelNodeSort(); deferredViews.delete(rootId);
    if (!branchFocus) branchReturnView = captureView();
    branchFocus = id; selected = id; expanded.add(id); clearFilters();
    renderGraphAndDetail(); fitMap(); persist();
    $('detail-panel').classList.remove('mobile-open');
    $('exit-branch-focus').focus({preventScroll: true});
  }
  function exitBranchFocus() {
    if (!branchFocus) return;
    clearTimeout(detailOpenTimer); cancelNodeSort();
    const saved = clearBranchFocus(true);
    renderFilters(); renderGraphAndDetail(); restoreViewPosition(saved || {}); persist();
    focusNodeButton(selected);
  }
  function updateSearchHint() {
    const scope = branchFocus ? tr('当前分支') : tr('当前项目');
    const connected = interactions?.store.ready;
    $('search').placeholder = connected ? tr('搜索正文、笔记、AI 任务') : tr`搜索${scope}正文`;
    $('search').title = tr`搜索${scope}正文${connected ? tr('、笔记、AI 任务、回答和补充记录') : tr('。连接目录后可搜索笔记和 AI 任务')}`;
    $('search').setAttribute('aria-label', $('search').title);
  }
  function renderBranchFocus() {
    $('branch-focus-bar').hidden = !branchFocus;
    const path = $('branch-focus-path'); path.replaceChildren();
    $('graph').dataset.focusRoot = branchFocus || '';
    updateSearchHint();
    if (!branchFocus) return;
    const ids = ancestors(branchFocus);
    if (ids[0] !== rootId) ids.unshift(rootId);
    ids.forEach((id, index) => {
      if (index) path.append(el('span', 'branch-path-separator', '／'));
      const part = id === branchFocus ? el('span', 'branch-path-current', byId.get(id).title) :
        button(byId.get(id).title, 'breadcrumb-button', () => { if (id === rootId) { exitBranchFocus(); jumpTo(id); } else focusBranch(id); });
      if (id === branchFocus) part.setAttribute('aria-current', 'location');
      path.append(part);
    });
  }
  function updatePageTitle() {
    const title = data.title === workspaceLabel ? tr.brand() : data.title;
    document.querySelector('#brand-home > span:last-child').textContent = title;
    document.title = activeProject ? `${byId.get(rootId).title} · ${title}` :
      workspaceYear ? `${title} · ${workspaceYear}` : title;
  }
  const whatsNew = globalThis.ResearchWhatsNew.create({el,button,reviewColumns, badge, evidenceStatus,
    appendDetailBody, section, renderProcessFlow, materialLinkPattern, materialId,
    renderMap, createMapCamera, getNodeStyle:() => nodeSize,
    firstRelease:data.build.first_release, currentProject:() => activeProject, version:data.build.program_version,
    origin:() => ({project:activeProject, node:selected}),
    canNavigate(notify = true) {
      if (!interactions?.editingDetail() && !document.querySelector('dialog[open]:not(#program-update-dialog),.inline-rename')) return true;
      if (notify) showToast(tr('请先完成当前编辑或关闭弹窗。'));
      return false;
    },
    restore({project,node}) {
      if (!project) { if (activeProject) showProjects(); return; }
      if (!projects.some(p => p.root_id === project) || trashed.has(node) || projectByNode.get(node) !== project) return;
      if (activeProject !== project) openProject(project);
      if (selected !== node) jumpTo(node);
    },
    prepare() { cancelProjectSort(); cancelNodeSort(); clearTimeout(detailOpenTimer); }});
  function updateNavigation(activeChanges) {
    const home = $('projects-home');
    if (!activeProject) home.setAttribute('aria-current', 'page');
    else home.removeAttribute('aria-current');
    document.querySelectorAll('.project-tab').forEach(tab => {
      if (tab.dataset.projectId === activeProject) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
    updatePageTitle();
    whatsNew.attach();
    const changes = renderReviewIndicators(activeChanges);
    try {
      if (activeProject) localStorage.setItem(activeProjectKey, activeProject);
      else localStorage.removeItem(activeProjectKey);
    } catch (_) { /* Navigation does not require local storage. */ }
    return changes;
  }
  function projectDescription(node) {
    const published = publishedById.get(node.id);
    const intro = node.intro ?? node.summary;
    if (intro === (published.intro ?? published.summary)) return materialLinkText(node.summary, node);
    return materialLinkText(globalThis.ResearchImages.textOnly(intro), node);
  }
  function updateProjectBar() {
    const toggle = $('project-bar-toggle');
    const expanded = toggle.getAttribute('aria-expanded') === 'true';
    const title = $('page-title').textContent;
    toggle.hidden = $('project-workspace').hidden;
    document.body.classList.toggle('project-bar-collapsed', !toggle.hidden && !expanded);
    toggle.querySelector('span').textContent = expanded ? tr('收起项目栏') : title;
    toggle.title = expanded ? tr('收起项目标签和介绍') : tr('展开项目标签和介绍，可切换项目');
    toggle.setAttribute('aria-label', title + tr('，') + toggle.title);
  }
  $('project-bar-toggle').addEventListener('click', event => {
    const toggle = event.currentTarget;
    toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
    updateProjectBar();
  });
  function updateTagToggle() {
    const toggle = $('tag-filter-toggle');
    const expanded = !$('tag-filters').hidden;
    const active = statusFilter !== 'ALL';
    const count = $('match-count').textContent;
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.dataset.active = String(active);
    toggle.className = 'status-' + statusFilter;
    toggle.querySelector('.filter-dot').hidden = !active;
    const value = toggle.querySelector('.filter-value');
    value.textContent = active ? statusFilter : '';
    value.hidden = !active;
    toggle.title = tr('按标签筛选') + (branchFocus ? tr('当前分支') : tr('当前项目')) + tr('的节点') +
      (active ? ' · ' + statusFilter + ' · ' + count : '');
    toggle.setAttribute('aria-label', (expanded ? tr('收起') : tr('展开')) + tr('标签筛选，') + toggle.title);
    $('collapsed-match-count').textContent = !expanded && (active || query) ? count : '';
  }
  $('tag-filter-toggle').addEventListener('click', () => {
    const row = $('tag-filters');
    row.hidden = !row.hidden;
    if (row.hidden) {
      $('legend-panel').hidden = true;
      $('legend-toggle').setAttribute('aria-expanded', 'false');
    }
    updateTagToggle();
  });
  function renderProjectHeading(id) {
    const node = byId.get(id);
    $('page-title').textContent = node.title;
    $('page-title').title = node.title;
    updateProjectBar();
    $('page-subtitle').textContent = projectDescription(node);
  }
  function openProject(id, preview = false) {
    if (id === activeProject) return;
    if (!preview) cancelNodeSort();
    clearTimeout(detailOpenTimer);
    persist();
    rootId = id; activeProject = id;
    loadNodeOrders(id);
    projectNodes = data.nodes.filter(node => projectByNode.get(node.id) === id);
    let saved = views.get(id);
    if (!saved) {
      try { saved = JSON.parse(localStorage.getItem(storageKey(id))); } catch (_) { /* Use the project overview. */ }
    }
    if ([saved?.branchFocus, saved?.selected, ...(saved?.expanded || [])].some(nodeId => typeof nodeId === 'string' && nodeId.startsWith('user-') && !byId.has(nodeId))) deferredViews.set(id, saved);
    branchFocus = validBranchFocus(saved?.branchFocus) ? saved.branchFocus : null;
    branchReturnView = branchFocus ? saved.branchReturnView || null : null;
    pendingViewRestore = null;
    if (saved?.branchFocus && !branchFocus) saved = saved.branchReturnView || saved;
    loadViewState(saved || {});
    if (preview && (query || statusFilter !== 'ALL')) {
      query = ''; statusFilter = 'ALL'; $('search').value = '';
    }
    $('project-home').hidden = true; $('project-workspace').hidden = false;
    $('detail-panel').classList.remove('mobile-open');
    renderProjectHeading(id);
    $('snapshot-date').hidden = true;
    $('direction-count').textContent = tr`${shownChildren(id).length} 条研究主线 · ${shownNodes(id).length} 个节点`;
    const changes = updateNavigation();
    renderFilters(); renderGraphAndDetail({changes});
    restoreViewPosition(saved || {});
    if (viewMode === 'outline') focusNode(selected);
  }
  function showProjects() {
    setMapFullscreen(false);
    cancelNodeSort();
    clearTimeout(detailOpenTimer);
    persist(); activeProject = null;
    $('project-home').hidden = false; $('project-workspace').hidden = true;
    $('detail-panel').classList.remove('mobile-open');
    $('graph-nodes').replaceChildren(); $('graph-lines').replaceChildren(); $('outline-list').replaceChildren();
    $('page-title').textContent = tr('全部项目');
    $('page-title').removeAttribute('title');
    updateProjectBar();
    $('page-subtitle').textContent = tr('选择一个项目，打开它的独立脑图。');
    $('direction-count').textContent = tr`${projects.length} 个项目 · ${projects.length} 张独立脑图`;
    $('snapshot-date').textContent = tr`共同核对截至 ${data.snapshot_date}`;
    $('snapshot-date').hidden = !data.snapshot_date;
    updateNavigation();
  }
  function renderProjects() {
    cancelProjectSort();
    $('project-tabs').replaceChildren(); $('project-cards').replaceChildren();
    projects.forEach(project => {
      const node = byId.get(project.root_id);
      const tab = button('', 'project-tab', () => { whatsNew.hide(); openProject(node.id); });
      tab.dataset.projectId = node.id;
      const work = shownNodes(node.id).map(item => primaryWorkTag(nodeStatuses(item)));
      tab.dataset.workStatus = work.includes('TODO') ? 'TODO' : work.includes('WORKING') ? 'WORKING' : 'NONE';
      const hint = {TODO: tr('本项目有 TODO，橘色优先'), WORKING: tr('本项目有 WORKING，显示蓝色'), NONE: tr('无 WORKING 或 TODO，不着色')}[tab.dataset.workStatus];
      tab.append(el('span', 'tab-icon', '▧'), el('span', 'tab-title', node.title));
      tab.setAttribute('aria-label', tr`切换到${node.title}脑图；${hint}`);
      tab.setAttribute('aria-haspopup', 'menu');
      tab.title = node.title;
      $('project-tabs').append(tab);
      const card = button('', 'project-card', () => openProject(node.id));
      card.dataset.projectId = node.id;
      card.setAttribute('aria-label', tr`打开${node.title}脑图`);
      const top = el('span', 'project-card-top');
      top.append(el('span', 'project-folder', '▱'), el('span', 'project-number', `PROJECT / ${project.code}`));
      card.append(top, el('span', 'project-card-title', node.title), el('span', 'project-card-summary', projectDescription(node)));
      const branches = el('span', 'project-branches');
      shownChildren(node.id).forEach(id => branches.append(el('span', '', byId.get(id).title)));
      card.append(branches);
      const tags = el('span', 'project-statuses');
      nodeStatuses(node).slice(0, 3).forEach(status => tags.append(badge(status)));
      if (tags.childElementCount) card.append(tags);
      card.append(el('span', 'project-card-footer', tr`${shownChildren(node.id).length} 条主线 · ${shownNodes(node.id).length} 个节点`));
      $('project-cards').append(card);
    });
    const add=button('+','new-project-button',()=>interactions.newProject());add.id='new-project';
    add.title=tr('新建项目');add.setAttribute('aria-label',tr('新建项目'));add.setAttribute('aria-haspopup','dialog');
    $('project-tabs').append(add);
    applyProjectOrder();
  }
  function applyProjectOrder() {
    const tabs = $('project-tabs'), left = tabs.scrollLeft, focused = document.activeElement;
    const controls = new Map([...tabs.children].map(tab => [tab.dataset.projectId, tab]));
    projectOrder.forEach(id => { if(controls.has(id)) tabs.append(controls.get(id)); });
    if($('new-project')) tabs.append($('new-project'));
    whatsNew.attach();
    if (tabs.contains(focused)) focused.focus({preventScroll: true});
    tabs.scrollLeft = left;
    todoList?.refresh();
  }
  async function saveProjectOrder(ids, movedId) {
    if (ids.join('\0') === projectOrder.join('\0')) return;
    const previous = fileWorkspace?.project_order ?? initialWorkspace.project_order;
    try {
      await writeWorkspace(state => {
        if (!reviewApi.equal(previous, state.project_order)) throw new Error(tr('项目顺序已更新，请重新拖动。'));
        return {...state, project_order: ids};
      });
    } catch (error) { showToast(error.message, {error: true}); return; }
    const moved = movedId && $('project-tabs').querySelector(`[data-project-id="${movedId}"]`);
    moved?.focus({preventScroll: true});
    moved?.scrollIntoView({block: 'nearest', inline: 'nearest'});
    showToast(tr`项目标签顺序已保存到${tr.brand()}目录`);
    return true;
  }
  function clearProjectPreview(state, restoreScroll) {
    const tabs = $('project-tabs');
    tabs.classList.remove('tab-sorting');
    state.tab.classList.remove('tab-sort-source');
    for (const tab of state.items) tab.style.removeProperty('translate');
    if (restoreScroll) tabs.scrollLeft = state.scroll;
  }
  function endProjectSort() {
    const state = projectSort;
    projectSort = null;
    cancelAnimationFrame(projectSortFrame);
    if (state?.active) {
      suppressProjectClick = true;
      const tabs = $('project-tabs');
      if (tabs.hasPointerCapture(state.pointerId)) tabs.releasePointerCapture(state.pointerId);
    }
  }
  function cancelProjectSort() {
    const state = projectSort;
    endProjectSort();
    if (state?.active) clearProjectPreview(state, true);
  }
  function beginProjectSort(state) {
    const tabs = $('project-tabs');
    const items = [...tabs.querySelectorAll('.project-tab')], from = items.indexOf(state.tab);
    // Freeze the original slots in scroll coordinates. Animated neighbours never
    // participate in hit testing, even when their widths are very different.
    const left = tabs.getBoundingClientRect().left - tabs.scrollLeft;
    const rects = items.map(tab => tab.getBoundingClientRect());
    const gap = rects[1].left - rects[0].right, stride = rects[from].width + gap;
    const slots = rects.map((r,i) => i <= from ? r.left - left : r.right + gap - stride - left);
    Object.assign(state, {active:true, items, from, index:from, slots, stride});
    tabs.setPointerCapture(state.pointerId);
    tabs.classList.add('tab-sorting');
    state.tab.classList.add('tab-sort-source');
    if (document.activeElement === state.tab && state.focus !== state.tab) {
      if (state.focus === document.body) state.tab.blur();
      else state.focus.focus({preventScroll:true});
    }
    projectSortFrame = requestAnimationFrame(scrollProjectTabs);
  }
  function updateProjectSortTarget() {
    const state = projectSort, tabs = $('project-tabs'), rect = tabs.getBoundingClientRect();
    const {x,y,slots,from,stride} = state;
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
      cancelProjectSort();
      return;
    }
    const position = Math.max(slots[0], Math.min(slots.at(-1), x - rect.left + tabs.scrollLeft - state.grab));
    state.previewScroll = tabs.scrollLeft;
    state.tab.style.translate = (position - slots[from]) + 'px';
    let index = state.index;
    // Leave a small dead band on each side of a midpoint.
    while (index + 1 < slots.length && position > (slots[index] + slots[index+1])/2 + 3) index++;
    while (index > 0 && position < (slots[index-1] + slots[index])/2 - 3) index--;
    if (index === state.index) return;
    state.index = index;
    state.items.forEach((tab,i) => {
      if (i === from) return;
      const shift = i >= index && i < from ? stride : i > from && i <= index ? -stride : 0;
      tab.style.translate = shift + 'px';
    });
  }
  function scrollProjectTabs() {
    if (!projectSort?.active) return;
    const tabs = $('project-tabs'), rect = tabs.getBoundingClientRect(), {x} = projectSort;
    if (x < rect.left + 28) tabs.scrollLeft -= 8;
    else if (x > rect.right - $('new-project').offsetWidth - 20) tabs.scrollLeft += 8;
    if (projectSort.previewScroll !== tabs.scrollLeft) updateProjectSortTarget();
    if (projectSort) projectSortFrame = requestAnimationFrame(scrollProjectTabs);
  }
  $('project-tabs').addEventListener('pointerdown', event => {
    if (whatsNew.active) return;
    if (!event.isPrimary || event.button !== 0) return;
    cancelProjectSort();
    suppressProjectClick = false;
    const tab = event.target.closest('.project-tab');
    if (!tab || savingProjectSort || projects.length < 2) return;
    projectSort = {tab, pointerId:event.pointerId, startX:event.clientX, startY:event.clientY,
      grab:event.clientX - tab.getBoundingClientRect().left, scroll:$('project-tabs').scrollLeft, focus:document.activeElement};
  });
  window.addEventListener('pointermove', event => {
    if (!projectSort || projectSort.pointerId !== event.pointerId) return;
    const state = projectSort;
    state.x = event.clientX; state.y = event.clientY;
    if (!state.active && Math.hypot(state.x - state.startX, state.y - state.startY) < 6) return;
    event.preventDefault();
    if (!state.active) beginProjectSort(state);
    updateProjectSortTarget();
  }, {passive: false});
  window.addEventListener('pointerup', async event => {
    if (!projectSort || projectSort.pointerId !== event.pointerId) return;
    const state = projectSort;
    if (!state.active) return endProjectSort();
    state.x = event.clientX; state.y = event.clientY;
    updateProjectSortTarget();
    if (!projectSort || state.index === state.from) return cancelProjectSort();
    endProjectSort();
    const ids = state.items.map(tab => tab.dataset.projectId);
    const [moved] = ids.splice(state.from, 1);
    ids.splice(state.index, 0, moved);
    // Keep the preview in its final slot until the workspace accepts the order.
    state.tab.style.translate = (state.slots[state.index] - state.slots[state.from]) + 'px';
    const tabs = $('project-tabs'), left = tabs.scrollLeft, focused = document.activeElement;
    savingProjectSort = true;
    let saved = false;
    try { saved = await saveProjectOrder(ids); }
    finally {
      savingProjectSort = false;
      clearProjectPreview(state, !saved);
      if (saved) tabs.scrollLeft = left;
      if (!focused.isConnected && document.activeElement === document.body) {
        if (focused.matches('.node-content')) focusNodeButton(focused.dataset.nodeId);
        else {
          const id = focused.dataset.projectId;
          const control = id ? [...tabs.children].find(t => t.dataset.projectId === id) : $(focused.id);
          control?.focus({preventScroll:true});
        }
      }
    }
  });
  window.addEventListener('resize', cancelProjectSort);
  window.addEventListener('pointercancel', cancelProjectSort);
  window.addEventListener('blur', cancelProjectSort);
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && projectSort) { cancelProjectSort(); event.preventDefault(); event.stopPropagation(); }
  }, true);
  $('project-tabs').addEventListener('lostpointercapture', event => {
    if (event.target === $('project-tabs') && projectSort?.pointerId === event.pointerId) cancelProjectSort();
  });
  $('project-tabs').addEventListener('dragstart', event => event.preventDefault());
  $('project-tabs').addEventListener('contextmenu', cancelProjectSort);
  $('project-tabs').addEventListener('click', event => {
    if (suppressProjectClick && event.detail) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  $('project-tabs').addEventListener('keydown', event => {
    const tab = event.target.closest('.project-tab');
    if (!tab || !event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    if (projectSort || savingProjectSort) return;
    const ids = [...projectOrder], id = tab.dataset.projectId, index = ids.indexOf(id), next = index + (event.key === 'ArrowLeft' ? -1 : 1);
    if (next < 0 || next >= ids.length) return;
    [ids[index], ids[next]] = [ids[next], ids[index]];
    saveProjectOrder(ids, id);
  });
  window.addEventListener('storage', event => {
    if (event.key !== projectOrderKey && event.key !== null) return;
    if (fileWorkspace) return;
    cancelProjectSort(); projectOrder = readProjectOrder(); applyProjectOrder();
  });
  function publicationSelection(project, id, records) {
    const p = projects.find(p => p.root_id === project);
    const base = acceptedTrees.get(project), prior = base.find(n => n.id === id);
    const merged = reviewView(project,records);
    const view = merged.published;
    const current = merged.tree.get(id);
    const edit = merged.personal.get(id);
    const personalFields = Object.keys(edit?.changes || {});
    const personalMark = field => {
      const mark = ResearchNodeEditor.editMark(edit,field);
      return {...mark,personal:true,before:p.reviewed_inputs?.[mark.key] ?? null};
    };
    const rows = view.active.filter(r => r.id === id && !r.field.startsWith('@info:') && r.field !== '@source');
    const marks = rs => rs.map(r => ({key:r.key,before:p.reviewed_inputs?.[r.key] ?? null,value:r.token}));
    const changes = [];
    if (p.initial_review?.some(row => row.id===id) && !p.initial_reviewed?.[id]) {
      changes.push({id,field:'@initial-review',before:null,value:true,had:false});
    }
    if (current && !prior || prior && !current) {
      changes.push({id,field:current?'@new':'@drop',before:prior ?? null,had:!!prior,
        value:current ?? null,input_marks:[...marks(rows),...personalFields.map(personalMark)]});
    } else if (current && prior) {
      for (const field of new Set([...rows.map(r => r.field).filter(f => !f.startsWith('@')), ...personalFields])) {
        const present = Object.hasOwn(current,field);
        changes.push({id,field:present?field:'@unset',value:present?current[field]:field,
          before:prior[field] ?? null,had:Object.hasOwn(prior,field),input_marks:[...marks(rows.filter(r => r.field===field)), ...(personalFields.includes(field) ? [personalMark(field)] : [])]});
      }
    }
    // Original review has no standalone resource cards. Adopt the registrations
    // used by this node together with its publication, in the same transaction.
    if (current) {
      const ids = new Set([...(current.source_ids || []), ...[...(current.findings || []),
        ...(current.next_actions || [])].flatMap(item => item.source_ids || [])]);
      for (const sid of ids) {
        const inputs = view.active.filter(r => r.id===sid && r.field==='@source');
        if (inputs.length) changes.push({id:sid,field:'@source',had:acceptedMaterials.has(sid),
          before:acceptedMaterials.get(sid) ?? null,value:view.sources.get(sid) ?? null,input_marks:marks(inputs)});
      }
    }
    return changes;
  }
  async function applySnapshotCommit(project,changes,verify,operation) {
    const info = projects.find(p => p.root_id===project);
    const base = await interactions.store.confirmItems(project,info.base_revision,changes,verify,operation);
    acceptedTrees.set(project,base.nodes);
    info.base_revision = base.revision;
    const filename = AtlasVersions.filename(base.revision);
    info.base_snapshot_path = 'data/bases/' + project + '/' + filename;
    info.overview_path = info.overview_path.replace(/[^/]+$/,filename);
    info.reviewed_inputs = base.reviewed_inputs || {};
    info.review_epochs = base.review_epochs || {};
    info.review_order = base.review_order || [];
    info.initial_reviewed = base.initial_reviewed || {};
    Object.assign(info,AtlasVersions.currentLocation(data,base.project_overrides));
    for (const [id,value] of Object.entries(base.source_overrides || {})) {
      if (value) acceptedMaterials.set(id,AtlasVersions.currentLocation(data,value)); else acceptedMaterials.delete(id);
    }
    await refreshPublishedNodes(info,base,changes);
  }
  async function refreshPublishedNodes(info,base,changes) {
    const project = info.root_id;
    const publication = AtlasVersions.publication(base.nodes,[...acceptedMaterials.values()],info);
    for (const id of new Set(changes.map(c => c.id))) {
      const node = publication.tree.get(id);
      if (!node || !byId.has(id)) continue;
      originalNodes.set(id,structuredClone(node));
      const display = byId.get(id);
      if (display._custom && node.origin === 'user') {
        customBases.delete(id);
        delete display._custom;
        delete display._customBase;
      }
      Object.assign(display,node);
      for (const c of changes) if (c.id === id && !c.field.startsWith('@') && !Object.hasOwn(node,c.field)) delete display[c.field];
      const snapshot = reviewApi.snapshot(node);
      const index = publishedNodes.findIndex(n => n.id === id);
      if (index < 0) publishedNodes.push(snapshot); else publishedNodes[index] = snapshot;
      publishedById.set(id,snapshot);
      interactions.rebaseEditor(id,node);
    }
    // Publication parents include a project anchor for unfiled nodes. Resolve
    // display parents and child lists together, even when the layout did not change.
    loadNodeOrders(project);
    // A reverted adoption exposes the original custom-node record again.
    for (const c of changes) if (c.field === '@drop' && !publication.tree.has(c.id) &&
        interactions.store.customNodes.some(row=>row.node_id===c.id)) {
      publishedById.delete(c.id);
      const index = publishedNodes.findIndex(n=>n.id===c.id);
      if (index >= 0) publishedNodes.splice(index,1);
      originalNodes.delete(c.id);
      data.nodes = data.nodes.filter(n=>n.id!==c.id);
      customSignature = '';
    }
    reviewStates.set(project,refreshReview(project,fileWorkspace?.reviews?.[project]));
    await interactions.store.refresh();
    renderProjects();
    const pendingChanges = updateNavigation();
    if (activeProject) renderGraphAndDetail({changes: pendingChanges, preserveView: true});
  }
  function projectChanges(id) {
    const state = reviewStates.get(id), current = currentTree(id);
    const changes = new Map(reviewApi.compare(state.nodes, current, id).map(change => [change.id, change]));
    const currentById = new Map(current.map(node => [node.id, node]));
    if (data.base_layouts) {
      // A manual selection can offset a pending submission exactly. Both inputs
      // still need a review mark, even if the net change vs. the baseline is zero.
      const view = reviewView(id);
      for (const [key, edit] of view.personal) {
        if (!Object.hasOwn(edit.changes,'node_tags')) continue;
        const after = currentById.get(key);
        if (!after || after.reference_to) continue;
        const row = changes.get(key);
        const proposal = view.published.active.some(r => r.id===key && r.field==='node_tags');
        if (!row || proposal) {
          const item = row || {id:key,before:state.nodes.find(n=>n.id===key) || null,after,
            types:['内容更新'],changedFields:['node_tags']};
          if (proposal) item.tagProposal = view.published.tree.get(key)?.node_tags ?? [];
          item.reviewTags = true;
          changes.set(key,item);
        }
      }
    }
    for (const pending of state.pending || []) {
      if (!changes.has(pending.id)) changes.set(pending.id, {...pending, after: currentById.get(pending.id) || null, observed: pending.after,
        types: [...pending.types, '曾发生变化，仍待确认']});
    }
    return [...changes.values()].filter(change => !retired.has(change.id));
  }
  function renderReviewIndicators(activeChanges) {
    document.querySelectorAll('.project-review-tag').forEach(item => item.remove());
    const items = document.querySelectorAll('.project-tab[data-project-id], .project-card[data-project-id]');
    for (const {root_id: id} of projects) {
      const current = id === activeProject;
      const changes = current && activeChanges ? activeChanges : projectChanges(id);
      if (current) activeChanges = changes;
      const confirmed = reviewStates.get(id).confirmed;
      const pending = !confirmed || changes.length > 0;
      const label = changes.length ? tr`${changes.length} 处变更待确认` : confirmed ? tr('结构已确认') : tr('首次结构待确认');
      for (const item of items) {
        if (item.dataset.projectId !== id) continue;
        item.classList.toggle('review-pending', pending);
        if (pending) item.append(el('span', 'project-review-tag', label));
      }
      const control = current && $('review-button');
      if (control) {
        control.textContent = label;
        control.classList.toggle('review-pending', pending);
      }
    }
    return activeChanges;
  }

  // View-only actions (expand, filter, switch view) keep the same review
  // inputs. Parent changes invalidate the counts in loadNodeOrders. Actual
  // review, confirmation and task requests still compare fresh snapshots.
  function branchChangeCounts(changes) {
    if (!rootId) return new Map();
    const state = reviewStates.get(rootId);
    const view = data.base_layouts ? reviewView(rootId) : publishedNodes;
    if (!changes && renderedReview?.project === rootId &&
        renderedReview.state === state && renderedReview.view === view) return renderedReview.counts;
    const counts = new Map();
    reviewApi.forAffectedBranches(changes ?? projectChanges(rootId), rootId, state.nodes, publishedById, byId,
      (_, ids) => { for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1); });
    renderedReview = {project: rootId, state, view, counts};
    return counts;
  }
  function affectedChanges(id, project = rootId) {
    const changes = projectChanges(project);
    if (id === project) return changes;
    const matches = [];
    reviewApi.forAffectedBranches(changes, project, reviewStates.get(project).nodes, publishedById, byId,
      (change, ids) => { if (ids.has(id)) matches.push(change); });
    return matches;
  }
  const reviewEntries = rows => Object.fromEntries((rows || []).map(row => [row.id, row]));
  async function commitConfirmation(previous, next, nodeId, title) {
    const project = rootId;
    if (data.base_layouts) {
      const ids = nodeId ? [nodeId] : projectChanges(project).map(c => c.id);
      const selection = records => {
        const items = [], materials = new Set();
        for (const id of ids) for (const c of publicationSelection(project,id,records)) {
          if (c.field === '@source' && materials.has(c.id)) continue;
          if (c.field === '@source') materials.add(c.id);
          items.push(c);
        }
        if (!previous.confirmed && next.confirmed && !projects.find(p=>p.root_id===project).initial_review_done) {
          items.push({id:project,field:'@info:initial_review_done',had:false,before:null,value:true});
        }
        return items;
      };
      const changes = selection();
      try {
        await applySnapshotCommit(project,changes,records => {
          if (!reviewApi.equal(changes,selection(records)) || !nodeId &&
              !reviewApi.equal(projects.find(p=>p.root_id===project).research_changes || [],records))
            throw Error(tr('确认状态有更新，请重新打开对照后操作。'));
        },nodeId ? {review_node:nodeId,review_title:title,review_epoch_node:nodeId} :
          {review_all:ids,review_title:title});
        return true;
      } catch (error) { showToast(error.message,{error:true}); return false; }
    }
    const entry = {kind: 'review', project, nodeId, title, data: {
      nodes: changeHistory.difference(reviewEntries(previous.nodes), reviewEntries(next.nodes)),
      pending: changeHistory.difference(reviewEntries(previous.pending), reviewEntries(next.pending)),
      initiallyConfirmed: previous.confirmed, finallyConfirmed: next.confirmed
    }};
    try {
      await writeWorkspace(state => {
        if (!reviewApi.equal(refreshReview(project, state.reviews[project]), previous)) throw new Error(tr('确认状态有更新，请重新打开对照后操作。'));
        return {...state, reviews: {...state.reviews, [project]: next}, history: changeHistory.record(state.history, entry)};
      });
      return true;
    } catch (error) { showToast(error.message, {error: true}); return false; }
  }
  async function confirmChange(change, scopeId) {
    const body = $('review-dialog').querySelector('.dialog-body');
    const items = [...body.querySelectorAll('.review-change')], index = items.findIndex(item => item.dataset.changeId === change.id);
    if (data.base_layouts && !reviewApi.equal(change,projectChanges(rootId).find(row=>row.id===change.id))) {
      showReview({scopeId,nextId:change.id});
      showToast(tr('节点已有新修改，请核对更新后的内容。'),{error:true}); return;
    }
    const nextId = (items[index + 1] || items[index - 1])?.dataset.changeId;
    const offset = Math.max(0, Math.min(body.clientHeight / 2, items[index].getBoundingClientRect().top - body.getBoundingClientRect().top));
    const state = reviewStates.get(rootId);
    const nodes = state.nodes.filter(node => node.id !== change.id);
    if (change.after) nodes.push(change.after);
    const pending = (state.pending || []).filter(item => item.id !== change.id);
    const confirmed = state.confirmed || (!pending.length && !reviewApi.compare(nodes, currentTree(rootId), rootId).length);
    const next = {...state, confirmed, nodes, pending, confirmed_at: new Date().toISOString(), storageError: false};
    if (await commitConfirmation(state, next, change.id, change.after?.title || change.before?.title || change.id)) {
      if (!$('review-dialog').open) return;
      showReview({scopeId, nextId, offset, closeWhenClear: true});
    }
  }
  async function applyConfirmationHistory({id, project, data}, redo) {
    await writeWorkspace(workspace => {
      requireHistoryState(workspace.history, id, redo);
      const state = refreshReview(project, workspace.reviews[project]);
      const nodes = Object.values(changeHistory.restore(reviewEntries(state.nodes), data.nodes, {redo}));
      const pending = Object.values(changeHistory.restore(reviewEntries(state.pending), data.pending, {redo}));
      const confirmed = redo ? state.confirmed || ((data.finallyConfirmed ?? true) &&
        !pending.length && !reviewApi.compare(nodes, currentTree(project), project).length)
        : state.confirmed && data.initiallyConfirmed;
      const mark = redo ? changeHistory.markRedone : changeHistory.markUndone;
      return {...workspace, reviews: {...workspace.reviews, [project]: {...state, nodes, pending, confirmed}},
        history: mark(workspace.history, row => row.id === id)};
    });
  }
  function reviewPath(node, baseline) {
    if (!node) return tr('（不存在）');
    const parts = [], visited = new Set();
    for (let item = node; item && !visited.has(item.id); item = baseline.get(item.parent)) {
      parts.unshift(item.title); visited.add(item.id);
    }
    return parts.join(' / ');
  }
  function renderProcessFlow(flowData, sectionId) {
    const flow = section(flowData.title, sectionId);
    flow.classList.add('process-flow');
    const steps = el('ol', 'process-steps');
    steps.setAttribute('aria-label', flowData.title);
    flowData.steps.forEach((step, index) => {
      const row = el('li', 'process-step'); row.dataset.actor = step.actor;
      const heading = el('div', 'process-step-heading');
      const number = el('span', 'process-step-number', String(index + 1)); number.setAttribute('aria-hidden', 'true');
      heading.append(number, el('strong', '', step.title), el('span', 'process-actor', step.actor));
      row.append(heading, el('p', '', step.text)); steps.append(row);
    });
    flow.append(steps, el('p', 'process-caption', flowData.caption));
    return flow;
  }
  function reviewField(node, key, map, materials) {
    const body = el('div', 'review-field-body');
    if (key === 'reference_to') {
      body.append(el('p', '', node.reference_to ? (map.get(node.reference_to)?.title || (!materials && byId.get(node.reference_to)?.title) || node.reference_to) : tr('独立节点')));
      return body;
    }
    if (!Object.hasOwn(node, key)) {
      body.append(el('p', 'review-unavailable', tr('旧版记录未保存此项，无法还原。')));
      return body;
    }
    const value = node[key];
    if (reviewApi.empty(value) || key === 'status' && value === 'OVERVIEW') { body.append(el('p', 'review-empty', tr('（空）'))); return body; }
    if (key === 'node_tags') {
      const list = el('ul');
      for (const tag of value) {
        const item = el('li');
        item.append(badge(tag));
        list.append(item);
      }
      body.append(list);
    } else if (key === 'process_flow') body.append(renderProcessFlow(value));
    else if (key === 'status' || key === 'work_status') body.append(badge(key === 'work_status' ? value : evidenceStatus(value)));
    else if (key === 'parent') body.append(el('p', '', map.get(value)?.title || value));
    else if (key === 'findings' || key === 'personal_findings' || key === 'next_actions') {
      const list = el('ul');
      value.forEach(entry => {
        const prefix = key === 'findings' ? (entry.section === 'points' ? tr('要点 · ') : entry.section === 'direction' ? tr('研究方向 · ') : entry.section === 'history' ? tr('研究历程 · ') : '')
          + evidencePrefix(entry.status) : '';
        const row = el('li', '', prefix);
        if (entry.title) row.append(el('strong', 'finding-title', entry.title), document.createTextNode('\n'));
        row.append(document.createTextNode(entry.text));
        row._reviewValue = entry;
        if (entry.origin) row.append(el('span', '', tr`（${entry.origin === 'source' ? tr('来源记录') : tr('整理建议')}）`));
        if (entry.source_ids?.length) row.append(el('p', 'review-source-ids', tr('引用：') + entry.source_ids.join('、')));
        list.append(row);
      });
      body.append(list);
    } else if (key === 'related_files') {
      for (const file of value) body.append(el('p','',[file.kind === 'folder' && tr('文件夹'),file.title,file.description,file.path].filter(Boolean).join(' · ')));
    } else if (key === 'reference_links') {
      value.forEach(reference => {
        const row = el('p', '', reference.title + tr('：'));
        let url;
        try { url = new URL(reference.url); } catch (_) { /* Retain invalid historical text without making it executable. */ }
        if (url && ['http:', 'https:'].includes(url.protocol)) {
          const link = el('a', '', reference.url); link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer'; row.append(link);
        } else row.append(document.createTextNode(reference.url));
        body.append(row);
      });
    } else if (Array.isArray(value)) {
      const list = el('ul');
      value.forEach(entry => list.append(el('li', '', key === 'source_ids'
        ? tr`${(materials || sources).get(entry)?.title || entry}（${entry}）` : key === 'related_ids' ? tr`${map.get(entry)?.title || entry}（${entry}）` : entry)));
      body.append(list);
    } else body.append(el('p', '', value));
    return body;
  }
  function reviewColumns(change, changedFields, beforeMap, afterMap, beforeLabel, afterLabel, oldMaterials, newMaterials) {
    // Project legacy defaults only for this comparison. Reverting a publication
    // and verifying a receipt both require the original snapshot shape.
    if (changedFields.includes('node_tags')) {
      const rows = interactions?.store.ready ? interactions.store.workStatuses : embeddedWorkspace.work_status;
      const view = node => !node || node.reference_to || Object.hasOwn(node,'node_tags') ? node :
        {...node, node_tags:nodeStatuses(node, (rows || []).find(row=>row.node_id===node.id && row.project_id===projectByNode.get(node.id)))};
      change = {...change,before:view(change.before),after:view(change.after)};
    }
    const columns = el('div', 'review-columns');
    const visibleFields = reviewApi.fields.filter(([key]) => {
      if (!changedFields.includes(key)) return false;
      if (change.after?.reference_to || (!change.after && change.before?.reference_to)) return ['parent', 'reference_to'].includes(key);
      if (key === 'summary' && change.before?.intro === change.before?.summary && change.after?.intro === change.after?.summary) return false;
      if (key === 'node_tags' && change.reviewTags) return true;
      return !reviewApi.empty(change.before?.[key]) || !reviewApi.empty(change.after?.[key]);
    });
    for (const [label, side, node, map] of [[beforeLabel, 'before', change.before, beforeMap], [afterLabel, 'after', change.after, afterMap]]) {
      const column = el('div'); column.dataset.reviewSide = side;
      column.append(el('h4', '', label), el('p', 'review-path', !node && side === 'before' ? tr('（空）') : reviewPath(node, map)));
      if (node) {
        for (const [key, label] of visibleFields) {
          const field = el('section', 'review-field' + (changedFields.includes(key) ? ' review-field-changed' : ''));
          field.dataset.reviewField = key;
          field.append(el('h5', '', label), reviewField(node, key, map, side === 'before' ? oldMaterials : newMaterials)); column.append(field);
        }
      }
      columns.append(column);
    }
    for (const key of changedFields) {
      const selector = `[data-review-field="${key}"] .review-field-body`;
      const beforeBody = columns.querySelector(`[data-review-side=before] ${selector}`);
      const afterBody = columns.querySelector(`[data-review-side=after] ${selector}`);
      globalThis.ResearchReviewDiff.decorate(beforeBody, afterBody, key, change.before, change.after);
      globalThis.ResearchReviewDiff.compact(beforeBody, afterBody, key, change.before, change.after);
    }
    return columns;
  }
  let reviewOpener = null;
  function showReview({scopeId = null, nextId, offset = 0, closeWhenClear = false} = {}) {
    const dialog = $('review-dialog');
    if (!dialog.open) reviewOpener = scopeId ? null : $('review-button');
    if (scopeId === rootId) scopeId = null;
    dialog.replaceChildren();
    const state = reviewStates.get(rootId), changes = scopeId ? affectedChanges(scopeId) : projectChanges(rootId);
    if (closeWhenClear && state.confirmed && !changes.length) {
      dialog.close();
      if (data.base_layouts && reviewOpener?.isConnected && document.activeElement === document.body)
        (reviewOpener.getClientRects().length ? reviewOpener : $('overview-button')).focus({preventScroll:true});
      return;
    }
    const header = el('div', 'review-dialog-header');
    header.append(el('h2', '', tr`${byId.get(scopeId || rootId).title} · 内容变更对比`));
    const body = el('div', 'dialog-body');
    dialog.append(header, body);
    body.append(el('p', 'review-explanation', tr`程序比较节点当前已保存的内容与上次确认版本。只有确认后才更新对照版本；关闭窗口、刷新或重建${tr.brand()}不会代替确认。`));
    const legend = el('p', 'review-diff-legend');
    legend.append(el('span', 'review-diff-label review-diff-added', tr('+ 绿色：新增')), el('span', 'review-diff-label review-diff-removed', tr('− 红色：删除')), document.createTextNode(tr('只显示变化片段及少量上下文；省略号表示未改内容。')));
    body.append(legend);
    if (scopeId) {
      body.append(el('p', 'review-scope', tr('此处仅显示当前分支相关的变更。')), button(tr('查看项目全部变更'), 'toolbar-button review-show-all', () => showReview()));
      if (!state.confirmed) body.append(el('p', 'review-explanation', tr('可以在这里逐条确认。如需一次确认整个项目，请点“查看项目全部变更”。')));
    }
    const beforeMap = new Map(state.nodes.map(node => [node.id, node]));
    const afterMap = new Map(currentTree(rootId).map(node => [node.id, node]));
    if (changes.length > 1) {
      const navigation = el('div', 'review-navigation');
      const label = el('label', '', tr`待确认 ${changes.length} 项`); label.htmlFor = 'review-jump';
      const select = el('select'); select.id = 'review-jump';
      const placeholder = el('option', '', tr('跳到某项变更…')); placeholder.value = ''; select.append(placeholder);
      const groups = new Map();
      for (const change of changes) {
        const map = change.after ? afterMap : beforeMap;
        let branch = change.after || change.before;
        const visited = new Set();
        while (branch?.parent && branch.parent !== rootId && !visited.has(branch.id)) { visited.add(branch.id); branch = map.get(branch.parent); }
        const name = branch?.title || tr('其他变更');
        if (!groups.has(name)) { const group = el('optgroup'); group.label = name; select.append(group); groups.set(name, group); }
        const option = el('option', '', change.after?.title || change.before?.title || change.id); option.value = change.id;
        groups.get(name).append(option);
      }
      select.addEventListener('change', () => {
        const item = [...body.querySelectorAll('.review-change')].find(item => item.dataset.changeId === select.value);
        if (item) { body.scrollTop += item.getBoundingClientRect().top - body.getBoundingClientRect().top - 12; item.querySelector('h3').focus({preventScroll: true}); }
      });
      navigation.append(label, select); dialog.insertBefore(navigation, body);
    }
    if (!state.confirmed && !scopeId) {
      const intro = el('section', 'review-initial');
      intro.append(el('h3', '', tr('核对初始结构')));
      const branches = el('ul');
      children.get(rootId).forEach(id => branches.append(el('li', '', byId.get(id).title)));
      intro.append(branches, el('p', '', tr('可以逐条确认，也可以在这里一次确认当前项目的全部待确认项。已确认内容会保存为以后对比的基线。')));
      intro.append(button(changes.length ? tr('确认当前结构及下列变化') : tr('确认当前结构'), 'review-confirm review-initial-confirm', async () => {
        if (!await commitConfirmation(state, {...state, version: 2, confirmed: true, nodes: currentTree(rootId), pending: [], confirmed_at: new Date().toISOString(), storageError: false}, null, byId.get(rootId).title)) return;
        if (dialog.open) showReview({closeWhenClear: true});
      }));
      body.append(intro);
    } else if (!changes.length) body.append(el('p', 'review-clear', tr('当前没有待确认的重要变更。')));
    for (const change of changes) {
      const item = el('section', 'review-change'); item.dataset.changeId = change.id;
      const title = el('h3', '', `${change.after?.title || change.before?.title || change.observed?.title || change.id} · ${change.types.map(type => tr(type)).join(' / ')}`);
      title.tabIndex = -1; item.append(title);
      const changedFields = reviewApi.fieldChanges(change.before, change.after);
      if (change.reviewTags && !changedFields.includes('node_tags')) changedFields.push('node_tags');
      if (change.tagProposal) {
        const list = tags => tags?.length ? tags.join(document.documentElement.lang === 'en' ? ', ' : '、') : tr('（空）');
        item.append(el('p','review-reason review-tag-proposal',
          tr`研究更新建议的标签：${list(change.tagProposal)}。手动选择的标签：${list(change.after.node_tags)}。确认后保留手动选择。`));
      }
      if (changedFields.length) item.append(el('p', 'review-auto-summary', tr('自动检测：') + reviewApi.fields.filter(([key]) => changedFields.includes(key)).map(([, label]) => label).join(document.documentElement.lang === 'en' ? ', ' : '、')));
      if (change.before && change.before.snapshot_version !== 2) item.append(el('p', 'review-legacy-note', tr('旧版对照记录不完整。未保存的字段明确标注，不能还原为当时内容；本次确认后将保存完整快照。')));
      if (change.after?.change_notice) {
        const note = el('details', 'review-manual-note');
        note.append(el('summary', '', tr('补充说明（历史记录）')), el('p', '', change.after.change_notice.reason)); item.append(note);
      }
      const displayed = byId.get(change.id);
      if (displayed && change.after && !change.after.reference_to && (displayed.title !== change.after.title || (displayed.intro ?? displayed.summary) !== change.after.intro)) {
        item.append(el('p', 'review-legacy-note', tr('详情中有你的个人文字修改；以下对比项目发布版本，个人修改另行保留。')));
      }
      if (Object.prototype.hasOwnProperty.call(change, 'observed')) {
        const observed = change.observed;
        item.append(el('p', 'review-reason', observed
          ? tr`曾观察到：${observed.title}；${observed.question}；${observed.summary}${observed.change_notice ? tr`；原因：${observed.change_notice.reason}` : ''}。当前内容已再次调整，仍需确认。`
          : tr('曾观察到该节点被移除；当前内容已再次调整，仍需确认。')));
      }
      if (change.before?.reference_to || change.after?.reference_to) item.append(el('p', 'review-reference-note', change.after && !change.after.reference_to
        ? tr('此引用已改为独立节点；请同时核对当前正文。')
        : tr('此项只确认引用入口的位置和指向。正文变化在原节点统一比较，确认一次后各入口同步。')));
      const beforeLabel = !change.before ? tr('尚无已确认版本') : change.before.snapshot_version === 2 ? tr('上次确认版本') : tr('上次确认版本（旧记录）');
      item.append(reviewColumns(change, changedFields, beforeMap, afterMap, beforeLabel, tr('当前内容')));
      if (change.after) item.append(button(tr('定位当前节点'), 'toolbar-button', () => { dialog.close(); jumpTo(change.id); }));
      const confirm = button(tr('确认此变更'), 'review-confirm', () => confirmChange(change, scopeId));
      item.append(confirm);
      const revert = button(tr('撤销变更'), 'toolbar-button review-revert', () => {});
      const feedback = el('p', 'review-revert-feedback'); feedback.setAttribute('role', 'status');
      const view = data.base_layouts && reviewView(rootId);
      let publicationChange = change;
      if (view?.personal.has(change.id)) {
        item.append(el('p','review-reason',tr('个人编辑可在右上角「修改记录」中逐次撤销。')));
        const node = view.published.tree.get(change.id);
        publicationChange = reviewApi.compare(change.before ? [change.before] : [],
          node ? [reviewApi.snapshot(node)] : [], rootId)[0];
      }
      if (publicationChange) {
        item.append(revert, feedback);
        if (publicationChange !== change) revert.dataset.publicationOnly = 'true';
        interactions.bindRevert(revert, confirm, feedback, publicationChange, rootId);

      }
      body.append(item);
    }
    body.append(el('p', 'review-storage-note', tr('要撤回确认，请在「修改记录」中选择对应的一条。确认操作会保存到目录的修改记录中。')));
    if (state.storageError) body.append(el('p', 'review-reason', tr('浏览器未能保存本次变更跟踪记录，请允许本地存储。')));
    if (!dialog.open) dialog.showModal();
    if (nextId) {
      const target = [...body.querySelectorAll('.review-change')].find(item => item.dataset.changeId === nextId);
      if (target) {
        body.scrollTop += target.getBoundingClientRect().top - body.getBoundingClientRect().top - offset;
        target.querySelector('h3').focus({preventScroll: true});
        if ($('review-jump')) $('review-jump').value = nextId;
      } else { const cleared = body.querySelector('.review-clear'); if (cleared) { cleared.tabIndex = -1; cleared.focus({preventScroll: true}); } }
    } else if (!changes.length && state.confirmed) {
      const cleared = body.querySelector('.review-clear'); cleared.tabIndex = -1; cleared.focus({preventScroll: true});
    }
  }
  function ancestors(id) {
    const path = [];
    for (let node = byId.get(id); node; node = byId.get(node.parent)) path.unshift(node.id);
    return path;
  }
  function todoItems() {
    const rows = [], seen = new Set();
    for (const projectId of projectOrder) {
      for (const node of shownNodes(projectId)) {
        if (!nodeStatuses(node).includes('TODO')) continue;
        const id = references.identity(node.id);
        if (seen.has(id)) continue;
        seen.add(id);
        const target = !trashed.has(id) ? byId.get(id) : node;
        const path = ancestors(target.id), titles = path.map(id => byId.get(id).title);
        if (path[0] !== projectId) titles.unshift(byId.get(projectId).title, tr('未归类'));
        rows.push({id, targetId: target.id, projectId, projectTitle: byId.get(projectId).title, title: target.title, path: titles.join(' / ')});
      }
    }
    return rows;
  }
  function descendantCount(id) {
    return shownChildren(id).reduce((total, child) => total + 1 + descendantCount(child), 0);
  }
  // Only generated section labels use this lookup. User text bypasses it.
  const aiLabel = key => Object.hasOwn(helmEnglish, key) ? helmEnglish[key] : key;
  function searchEntries(node, labelFor = tr) {
    const entries = [];
    const add = (key, label, text) => { if (text) entries.push({key, label, text: materialLinkText(text, node, labelFor)}); };
    add('title', labelFor('标题'), node.title);
    add('intro', labelFor('标题说明'), node.intro);
    if (node.summary !== node.intro) add('summary', node.intro ? labelFor('发布摘要') : labelFor('标题说明'), node.summary);
    add('question', labelFor('研究方向'), node.question);
    add('progress', labelFor('当前进程'), node.progress);
    add('evidence_type', labelFor('证据类型'), node._custom && labelFor === aiLabel ? labelFor(node.evidence_type) : node.evidence_type);
    nodeStatuses(node).forEach((status, index) => add('status-' + index, labelFor('标签'), status));
    node.findings.forEach((finding, index) => {
      const label = finding.section === 'history' ? labelFor('研究历程') : finding.section === 'points' ? labelFor('要点') : finding.section === 'direction' ? labelFor('研究方向')
        : finding.status === 'VERIFIED' ? labelFor('已有结果') : finding.status === 'WORKING' ? labelFor('当前进程')
        : finding.status == null || finding.status === 'LOCKED' ? labelFor('相关说明') : labelFor('问题');
      add('finding-title-' + index, label + labelFor(' · 小标题'), finding.title);
      add('finding-' + index, label, finding.text);
    });
    (node.personal_findings ?? []).forEach((finding, index) => {
      const label = finding.section === 'history' ? labelFor('研究历程') : labelFor('已有结果');
      add('personal-finding-title-' + index, label + labelFor(' · 小标题'), finding.title);
      add('personal-finding-' + index, label, finding.text);
    });
    node.next_actions.forEach((action, index) => add('action-' + index, labelFor('下一步'), action.text));
    add('personal_next_step', labelFor('下一步'), node.personal_next_step);
    node.boundaries.forEach((text, index) => add('boundary-' + index, labelFor('局限与边界'), text));
    (node.reference_links || []).forEach((link, index) => {
      add('reference-' + index, labelFor('参考链接'), link.title);
      add('reference-url-' + index, labelFor('参考链接地址 · ') + link.title, link.url);
    });
    if (node.process_flow) {
      const flow = node.process_flow;
      add('flow-title', labelFor('流程标题'), flow.title);
      add('flow-caption', labelFor('流程说明'), flow.caption);
      flow.steps.forEach((step, index) => {
        const label = labelFor('流程第 ') + (index + 1) + labelFor(' 步');
        add('flow-' + index + '-title', label + labelFor(' · 标题'), step.title);
        add('flow-' + index + '-actor', label + labelFor(' · 角色'), step.actor);
        add('flow-' + index + '-text', label, step.text);
      });
    }
    return entries;
  }
  function searchMatches(node) {
    const needle = query.toLocaleLowerCase();
    if (!needle) return [];
    const entries = searchEntries(node);
    if (interactions) {
      for (const entry of interactions.recordSearchEntries(node.id)) entries.push(entry);
    }
    return entries.filter(entry => entry.text.toLocaleLowerCase().includes(needle));
  }
  function searchRanges(text, firstOnly = false) {
    if (!query) return [];
    const folded = text.toLocaleLowerCase(), needle = query.toLocaleLowerCase();
    if (!folded.includes(needle)) return [];
    if (folded.length === text.length) {
      const ranges = [];
      for (let i = folded.indexOf(needle); i !== -1; i = folded.indexOf(needle, i + needle.length)) {
        ranges.push([i, i + needle.length]);
        if (firstOnly) break;
      }
      return ranges;
    }
    // Keep original string offsets even when lowercasing expands a character.
    const positions = [], ranges = [];
    let offset = 0;
    for (const char of text) {
      for (let i = 0; i < char.toLocaleLowerCase().length; i++) positions.push([offset, offset + char.length]);
      offset += char.length;
    }
    for (let start = 0, index; (index = folded.indexOf(needle, start)) !== -1; start = index + needle.length) {
      const range = [positions[index][0], positions[index + needle.length - 1][1]];
      if (ranges.length && range[0] < ranges[ranges.length - 1][1]) ranges[ranges.length - 1][1] = range[1];
      else ranges.push(range);
    }
    return ranges;
  }
  function highlightedText(text, ranges = searchRanges(text), first = 0) {
    const fragment = document.createDocumentFragment();
    let offset = 0;
    for (const [start, end] of ranges) {
      const mark = el('mark', 'search-highlight', text.slice(start, end));
      mark.dataset.hit = first++;
      fragment.append(document.createTextNode(text.slice(offset, start)), mark);
      offset = end;
    }
    fragment.append(document.createTextNode(text.slice(offset)));
    return fragment;
  }
  function searchSnippet(text, radius = 32) {
    const range = searchRanges(text, true)[0];
    if (!range) return text;
    const start = Math.max(0, range[0] - radius), end = Math.min(text.length, range[1] + radius);
    return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
  }
  function searchField(element, key) { element.dataset.searchKey = key; return element; }
  function highlightMatch(target) {
    // A Markdown answer can split a single match across bold text, links or inline code.
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    const pieces = [];
    let text = '';
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement.closest('.overview-math')) continue;
      pieces.push({node, offset:text.length});
      text += node.data;
    }
    const ranges = searchRanges(text);
    let index = 0;
    for (const {node, offset} of pieces) {
      const end = offset + node.length;
      while (index < ranges.length && ranges[index][1] <= offset) index++;
      const local = [];
      for (let i = index; i < ranges.length && ranges[i][0] < end; i++) {
        local.push([Math.max(0, ranges[i][0] - offset), Math.min(end, ranges[i][1]) - offset]);
      }
      if (local.length) node.replaceWith(highlightedText(node.data, local, index));
    }
    return ranges.length;
  }
  // Keep only positions and field identifiers in memory. Repeated hits in one
  // long answer share a group. Neither the preview nor the map adds a second hit.
  let searchGroups = [], searchTotal = 0, currentHit = null, searchScope = '';
  const searchTargets = new Map();
  const mapNav = document.querySelector('.map-search-tools .search-nav');
  const detailNav = el('div', 'search-nav');
  detailNav.hidden = true;
  $('detail-content').before(detailNav);
  const searchBars = [mapNav, detailNav].map(bar => {
    const location = el('span', 'search-location'), count = el('output');
    const controls = [-1, 1].map(step => {
      const control = button('', '', () => stepSearch(step));
      control.addEventListener('mousedown', event => {
        if (document.activeElement === $('search')) event.preventDefault();
      });
      control.innerHTML = '<svg width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
        (step < 0 ? 'M4 11l5-5 5 5' : 'M4 7l5 5 5-5') + '"/></svg>';
      return control;
    });
    if (bar === mapNav) bar.append(...controls, count, location);
    else bar.append(location, count, ...controls);
    return {bar, location, count, controls};
  });
  function updateSearchBars() {
    for (const {bar,location,count,controls} of searchBars) {
      bar.hidden = !query;
      location.textContent = currentHit?.label || '';
      location.title = location.textContent;
      count.textContent = currentHit ? `${currentHit.start + currentHit.offset + 1} / ${searchTotal}` : tr`${searchTotal} 处匹配`;
      controls.forEach((control,i) => {
        const name = i ? tr('下一个匹配项') : tr('上一个匹配项');
        control.title = name + (i ? ' (Enter)' : ' (Shift + Enter)');
        control.setAttribute('aria-label', name);
        control.disabled = !searchTotal;
      });
    }
  }
  function indexSearch(filtered, roots) {
    const scope = JSON.stringify([rootId,branchFocus,query,statusFilter]);
    const prior = scope === searchScope ? currentHit : null;
    searchScope = scope;
    searchGroups = []; searchTotal = 0; currentHit = null;
    if (query) {
      // Follow the user's sibling order, including temporarily folded branches.
      for (const root of roots) for (const id of visibleBranch(root.id)) {
        for (const entry of filtered.sections.get(id) || []) {
          const count = searchRanges(entry.text).length;
          const group = {id,key:entry.key,label:entry.label,start:searchTotal,count};
          searchGroups.push(group);
          searchTotal += count;
          if (prior?.id === id && prior.key === entry.key && prior.offset < count)
            currentHit = {...group,offset:prior.offset};
        }
      }
    }
    if (!currentHit) showSearchHit({scroll:false});
    updateSearchBars();
  }
  function showSearchHit({focus = false, scroll = true} = {}) {
    const content = $('detail-content');
    content.querySelectorAll('.search-current').forEach(mark => mark.classList.remove('search-current'));
    content.querySelectorAll('.search-jump-target').forEach(item => item.classList.remove('search-jump-target'));
    if (!currentHit || currentHit.id !== selected) return;
    const target = searchTargets.get(currentHit.key);
    if (!target) return;
    // A word spanning Markdown elements has several marks with the same index.
    const marks = target.querySelectorAll(`mark[data-hit="${currentHit.offset}"]`);
    marks.forEach(mark => mark.classList.add('search-current'));
    if (!scroll) return;
    openDetailAncestors(target, content);
    target.classList.add('search-jump-target');
    if (focus) { target.tabIndex = -1; target.focus({preventScroll:true}); }
    const hit = marks[0] || target;
    // Scroll nested result lists and code blocks without moving the whole page.
    for (let box = hit.parentElement; box && box !== content; box = box.parentElement) {
      if (box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))
        box.scrollTop += hit.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
      if (box.scrollWidth > box.clientWidth && /auto|scroll/.test(getComputedStyle(box).overflowX))
        box.scrollLeft += hit.getBoundingClientRect().left - box.getBoundingClientRect().left - 24;
    }
    content.scrollTop = detailTargetTop(content, hit) - Math.min(80, content.clientHeight / 5);
    schedulePersist();
  }
  function stepSearch(step) {
    if (!searchTotal || !activeProject) return;
    if (interactions?.editingDetail()) {
      showToast(tr('请先完成节点编辑，再跳转到匹配项。'));
      return;
    }
    const index = currentHit ? (currentHit.start + currentHit.offset + step + searchTotal) % searchTotal
      : step > 0 ? 0 : searchTotal - 1;
    const group = searchGroups.find(item => index < item.start + item.count);
    const id = group.id;
    currentHit = {...group,offset:index - group.start};
    clearTimeout(detailOpenTimer);
    if (!positions.has(id)) {
      ancestors(id).slice(0,-1).forEach(parent => filterCollapsed.delete(parent));
      renderGraph();
    }
    if (selected !== id) selectNode(id, {fromSearch:true});
    else if (window.innerWidth <= 1100 || document.body.classList.contains('map-fullscreen'))
      $('detail-panel').classList.add('mobile-open');
    focusNode(id, 'instant');
    updateSearchBars();
    showSearchHit();
  }
  function renderSearchMatches(node, content) {
    searchTargets.clear();
    const matches = searchMatches(node);
    if (!matches.length) return;
    const targets = new Map([...content.querySelectorAll('[data-search-key]')].map(element => [element.dataset.searchKey, element]));
    const panel = section(tr`“${query}”命中 ${matches.length} 段`, 'detail-search-matches');
    panel.classList.add('search-matches');
    const list = el('div', 'search-match-list');
    for (const match of matches) {
      let target = targets.get(match.key);
      // A hidden URL, formula or published summary may have no matching DOM text.
      if (target && highlightMatch(target) !== searchRanges(match.text).length) target = null;
      const item = target ? button('', 'search-match', () => {
        const group = searchGroups.find(g => g.id === node.id && g.key === match.key);
        if (group) {
          currentHit = {...group,offset:0};
          updateSearchBars();
          showSearchHit({focus:true});
        } else {
          openDetailAncestors(target,content);
          content.scrollTop = detailTargetTop(content,target);
        }
      }) : el('details', 'search-match search-match-extra');
      item.dataset.matchKey = match.key;
      const heading = target ? item : el('summary');
      heading.title = match.record ? searchSnippet(match.text, 60) : match.text;
      heading.append(el('span', 'search-match-label', match.label + (!target ? tr(' · 展开全文') : match.record ? tr(' · 定位记录 ↗') : tr(' · 定位正文 ↗'))), highlightedText(searchSnippet(match.text)));
      if (!target) {
        const full = el('p'); full.append(highlightedText(match.text)); item.append(heading, full);
        target = full;
      }
      searchTargets.set(match.key, target);
      list.append(item);
    }
    panel.append(list);
    content.querySelector('.detail-summary').after(panel);
    showSearchHit({scroll:false});
  }
  function filterState() {
    const active = Boolean(query || statusFilter !== 'ALL');
    const matches = new Set();
    const sections = new Map();
    const allowed = new Set();
    const scope = scopedNodeIds();
    if (!active) return {active, matches, allowed: scope};
    projectNodes.forEach(node => {
      if (!scope.has(node.id)) return;
      if (statusFilter !== 'ALL' && !nodeStatuses(node).includes(statusFilter)) return;
      const entries = query ? searchMatches(node) : [];
      if (!query || entries.length) {
        if (query) sections.set(node.id, entries);
        matches.add(node.id);
        ancestors(node.id).filter(id => scope.has(id)).forEach(id => allowed.add(id));
      }
    });
    return {active, matches, allowed, sections};
  }
  function isOpen(id, filtered) {
    return filtered.active ? !filterCollapsed.has(id) : expanded.has(id);
  }

  function refreshLayout(movedId) {
    refreshTrashVisibility();
    zoomMode = 'manual';
    const changes = projectChanges(rootId);
    renderGraphAndDetail({changes, preserveView: true});
    persist(); renderProjects(); updateNavigation(changes);
    $('direction-count').textContent = tr`${shownChildren(rootId).length} 条研究主线 · ${shownNodes(rootId).length} 个节点`;
    focusNodeButton(movedId);
  }
  function layoutDelta(before, after) {
    return {
      parents: changeHistory.difference(before?.parents || {}, after?.parents || {}),
      orders: changeHistory.difference(before?.orders || {}, after?.orders || {})
    };
  }
  async function storeLayout(next, movedId, message, {restoringOpeningLayout = false, expandMovedPath = true} = {}) {
    const project = rootId, before = loadedLayouts.get(project);
    try {
      await writeWorkspace(state => {
        if (!reviewApi.equal(before, state.layouts[project] ?? null)) throw new Error(tr('节点结构已在其他窗口更新，请刷新后重新拖动。'));
        const data = layoutDelta(before, next);
        if (!data.parents.length && !data.orders.length) return state;
        const nodeId = restoringOpeningLayout ? project : movedId;
        const description = restoringOpeningLayout ? tr('恢复打开时结构') : data.parents.length ? tr('移动节点') : tr('调整同级顺序');
        const entry = {kind: 'layout', project, nodeId, title: byId.get(nodeId)?.title || byId.get(project).title, description, data};
        const history = state.history.map(row => {
          if (!structuralChange(row,project) || !Object.hasOwn(row, 'redoOrder')) return row;
          const {redoOrder, ...previous} = row;
          return previous;
        });
        return {...state, layouts: {...state.layouts, [project]: next}, history: changeHistory.record(history, entry)};
      });
    }
    catch (error) { showToast(error.message, {error: true}); return false; }
    if (project === activeProject) {
      if (movedId && expandMovedPath) ancestors(movedId).slice(0, -1).forEach(id => expanded.add(id));
      refreshLayout(expandMovedPath ? movedId : byId.get(movedId)?.parent);
    }
    showToast(message);
    return true;
  }
  function currentLayout(project = rootId) {
    const nodes = layoutNodes(project);
    return {nodes, parents: Object.fromEntries(nodes.map(node => [node.id, byId.get(node.id).parent])),
      children: Object.fromEntries(nodes.map(node => [node.id, [...children.get(node.id)]]))};
  }
  function saveSiblingOrder(parent, ordered, movedId) {
    if (ordered.join('\0') === children.get(parent).join('\0')) return;
    const layout = currentLayout(); layout.children[parent] = ordered;
    storeLayout(layoutApi.serialize(layout.nodes, layout.parents, layout.children), movedId, tr`节点顺序已保存到${tr.brand()}目录`);
  }
  function nodeMoveParent(id, targetId, mode) {
    const node = byId.get(id);
    if (!node || id === rootId || id === branchFocus || trashed.has(id)) return;
    const crossing = projectByNode.get(id) !== rootId;
    if (mode === 'detach') return !branchFocus && (crossing || node.parent) ? null : undefined;
    const target = byId.get(targetId);
    if (!target || trashed.has(targetId) || id === targetId || rootId !== projectByNode.get(targetId)) return;
    const parent = mode === 'inside' ? targetId : target.parent;
    if (!parent || byId.get(parent)?.reference_to || ancestors(parent).includes(id)) return;
    if (branchFocus && !inFocusedBranch(parent)) return;
    return parent;
  }
  function planNodeMove(id, targetId, mode) {
    const parent = nodeMoveParent(id, targetId, mode);
    if (parent === undefined) return;
    const node = byId.get(id);
    const layout = currentLayout();
    if (projectByNode.get(id) !== rootId) {
      for (const member of visibleBranch(id)) {
        layout.parents[member] = byId.get(member).parent;
        layout.children[member] = [...shownChildren(member)];
      }
    } else if (node.parent) layout.children[node.parent] = layout.children[node.parent].filter(child => child !== id);
    if (parent === null) {
      layout.parents[id] = null;
      return {layout, parent, sameParent: false};
    }
    const siblings = layout.children[parent];
    const index = mode === 'inside' ? siblings.length : siblings.indexOf(targetId) + (mode === 'after' ? 1 : 0);
    siblings.splice(index, 0, id); layout.parents[id] = parent;
    const sameParent = node.parent === parent;
    if (sameParent && siblings.join('\0') === children.get(parent).join('\0')) return;
    return {layout, parent, sameParent};
  }
  let transferring = false;
  async function transferBranch(nodeId, target, {entry = null, redo = false, anchor} = {}) {
    if (transferring) return false;
    const source = projectByNode.get(nodeId);
    const destination = entry ? (redo ? entry.data.destination : entry.data.source) : rootId;
    transferring = true;
    try {
      const store = interactions.store;
      const requested = entry ? null : visibleBranch(nodeId);
      if (!entry) {
        const parent = nodeMoveParent(nodeId, target.id, target.mode);
        if (parent === undefined) throw Error(tr('请重新选择放置位置。'));
        const warning = layoutApi.depthNotice(byId, parent, nodeId, shownChildren);
        const question = warning + tr`确定将「${byId.get(nodeId).title}」从「${byId.get(source).title}」移到「${byId.get(destination).title}」吗？` +
          tr`共 ${requested.length} 个节点，正文、图片、笔记、材料引用和 AI 任务将一起移动。`;
        if (!await ResearchDismiss.confirm(question, anchor, tr('确认移动'))) {
          if (activeProject === destination) openProject(source);
          return false;
        }
      }
      if (!store.ready) await store.connect();
      const members = visibleBranch(nodeId), ids = new Set(members);
      if (!members.length || (requested && !ResearchReview.equal(requested,members)) ||
          projectByNode.get(nodeId) !== source || source === destination ||
          !projects.some(p => p.root_id === destination) || source === nodeId)
        throw Error(tr('节点或项目已经变化，请刷新后再移动。'));
      const from = currentLayout(source), to = currentLayout(destination);
      const position = (layout, parent) => ({parent,index:parent ? layout.children[parent].indexOf(nodeId) : -1});
      const previous = position(from,from.parents[nodeId]);
      let placed;
      if (entry) {
        const expected = redo ? entry.data.previous : entry.data.placed;
        if (source !== (redo ? entry.data.source : entry.data.destination) ||
            !ResearchReview.equal(previous,expected) || members.length !== entry.data.members.length ||
            entry.data.members.some(id => !ids.has(id))) throw Error(tr('分支结构已有变化，请先撤销后续调整。'));
        placed = redo ? entry.data.placed : entry.data.previous;
      } else {
        const plan = planNodeMove(nodeId,target.id,target.mode);
        if (!plan || rootId !== destination) throw Error(tr('请重新选择放置位置。'));
        placed = position(plan.layout,plan.parent);
      }
      const {parent,index} = placed;
      if (parent !== null && (!to.children[parent] || trashed.has(parent) || byId.get(parent).reference_to ||
          index < 0 || index > to.children[parent].length)) throw Error(tr('原放置位置已变化，请先核对目标项目。'));
      // The destination or the branch may have changed during confirmation.
      layoutApi.depthNotice(byId, parent, nodeId, shownChildren);
      for (const view of [from,to]) view.original = Object.fromEntries(view.nodes.map(n=>[n.id,n.parent]));
      if (previous.parent) from.children[previous.parent] = from.children[previous.parent].filter(id=>id!==nodeId);
      for (const id of members) {
        to.parents[id] = to.original[id] = id === nodeId ? parent : from.parents[id];
        to.children[id] = from.children[id].filter(child=>ids.has(child));
        delete from.parents[id]; delete from.children[id];
      }
      for (const id of Object.keys(from.parents)) {
        if (ids.has(from.parents[id])) from.parents[id] = null;
        if (ids.has(from.original[id])) from.original[id] = from.parents[id];
      }
      if (parent) to.children[parent].splice(index,0,nodeId);
      const title = byId.get(nodeId).title;
      showToast(tr('正在移动「') + title + tr('」及其子节点…'));
      await store.transferBranch({source,destination,nodeId,title,members,previous,placed,
        description:'从「' + byId.get(source).title + '」移到「' + byId.get(destination).title + '」',
        historyId:entry?.id,redo,parents:{...from.parents,...to.parents},layouts:{[source]:from,[destination]:to},
        expectedLayouts:fileWorkspace?.layouts || {},revisions:Object.fromEntries(projects.map(p=>[p.root_id,p.base_revision]))});
      if (activeProject !== destination) openProject(destination);
      if (parent) for (const id of [...ancestors(parent),parent]) expanded.add(id);
      selected = nodeId;
      clearTimeout(persistTimer);
      persist();
      location.reload();
      return true;
    } catch (error) {
      if (!entry && source && activeProject === destination) openProject(source);
      showToast(error.message, {error:true});
      return false;
    } finally { transferring = false; }
  }
  function moveNode(id, targetId, mode, {keepParentFolded = false} = {}) {
    const proposal = planNodeMove(id, targetId, mode);
    if (!proposal) return;
    const {layout, parent, sameParent} = proposal;
    let warning;
    try { warning = layoutApi.depthNotice(byId, parent, id, key => children.get(key) || []); }
    catch (error) { showToast(error.message, {error:true}); return; }
    const message = parent === null ? tr('已移到未归类，子节点一同移动；可撤销调整')
      : sameParent ? tr`节点顺序已保存到${tr.brand()}目录`
      : tr`已移入“${byId.get(parent).title}”，子节点一同移动；可撤销调整`;
    storeLayout(layoutApi.serialize(layout.nodes, layout.parents, layout.children), id, warning || message,
      {expandMovedPath: !keepParentFolded});
  }
  function ghostAtPointer(id, x, y) {
    const source = positions.get(id) || nodeSort.sourcePosition;
    return {...source, x: x - source.width / 2, y: y - source.height / 2};
  }
  function freeDropHasClearance(state, ghost) {
    const clearance = 24 / zoom;
    return [...positions].every(([id, card]) => {
      if (id === state.id) return true;
      const x = Math.max(0, card.x - ghost.x - ghost.width, ghost.x - card.x - card.width);
      const y = Math.max(0, card.y - ghost.y - ghost.height, ghost.y - card.y - card.height);
      return Math.hypot(x, y) >= clearance;
    });
  }
  function projectNodeMove(id, target) {
    const horizontal = layoutDirection === 'horizontal';
    const parentId = target?.mode === 'inside' ? target.id : projectByNode.get(id) === rootId ? byId.get(id).parent : null;
    const proposal = target && target.mode !== 'inside' && target.mode !== 'detach'
      ? planNodeMove(id, target.id, target.mode) : null;
    if (!proposal) {
      const parent = target?.mode === 'detach' ? null : parentId;
      return {
        positions, graphWidth, graphHeight, parents: {[id]: parent}, horizontal, ghostOnly: true
      };
    }
    const {layout, parent} = proposal;
    const opened = new Set(expanded);
    // Other drops open the new ancestor chain so the node remains visible.
    for (let id = parent; id; id = layout.parents[id]) opened.add(id);
    const roots = projectNodes.filter(node => !trashed.has(node.id) &&
      (branchFocus ? node.id === branchFocus : !layout.parents[node.id])).map(node => node.id);
    const visibleChildren = id => opened.has(id) ? layout.children[id].filter(child => !trashed.has(child)) : [];
    return {...calculateGraphLayout(roots, visibleChildren, horizontal), parents: layout.parents, children: layout.children, opened, horizontal};
  }
  function dropPreviewCard(id, position, state) {
    const original = state.cards.get(id);
    const card = original?.cloneNode(true) || el('article', 'tree-card drop-preview-new-card');
    if (!original) {
      const content = el('div', 'node-content');
      content.append(el('span', 'node-title', byId.get(id).title));
      card.append(content);
    }
    const toggle = card.querySelector('.node-toggle');
    const hasChildren = state.projectedLayout.children[id].some(child => !trashed.has(child));
    if (!hasChildren) toggle?.remove();
    else {
      const previewToggle = toggle || el('span', 'node-toggle');
      previewToggle.textContent = state.projectedLayout.opened.has(id) ? '−' : '+';
      if (!toggle) card.append(previewToggle);
    }
    card.classList.remove('sort-source', 'sort-invalid');
    delete card.dataset.nodeId;
    delete card.dataset.parentId;
    card.dataset.previewNodeId = id;
    card.dataset.previewParentId = state.projectedLayout.parents[id] || '';
    positionMapCard(card, position);
    return card;
  }
  function showProjectedDrop(state) {
    const key = state.target ? `${state.target.id}:${state.target.mode}` : '';
    if (state.previewKey !== key) {
      state.previewKey = key;
      state.previewLayer?.remove();
      const graph = $('graph');
      const atSource = state.target?.mode === 'origin';
      state.cards.get(state.id)?.classList.toggle('sort-source', !atSource);
      if (atSource) {
        state.previewLayer = state.dragGhost = state.projectedLayout = null;
        graph.classList.remove('drop-preview-active');
        applyZoom();
        return;
      }
      const layout = projectNodeMove(state.id, state.target);
      state.projectedLayout = layout;
      state.ghostEdges = [];
      graph.classList.toggle('drop-preview-active', !layout.ghostOnly);
      const layer = el('div', 'node-drop-layout');
      layer.inert = true;
      layer.setAttribute('aria-hidden', 'true');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.classList.add('node-drop-lines');
      svg.setAttribute('width', layout.graphWidth);
      svg.setAttribute('height', layout.graphHeight);
      const cards = el('div', 'node-drop-cards');
      const displayPositions = layout.ghostOnly ? [[state.id, state.ghostPosition]] : layout.positions;
      for (const [id, position] of displayPositions) {
        const parentId = layout.parents[id];
        const parent = layout.positions.get(parentId);
        if (parent) {
          const edge = graphEdge(parent, position, layout.horizontal);
          edge.dataset.previewNodeId = id;
          if (id === state.id || parentId === state.id) {
            edge.classList.add('node-drop-edge');
            state.ghostEdges.push({edge, parent, position, ghostIsChild: id === state.id});
          } else if (id === selected) edge.classList.add('selected-edge');
          svg.append(edge);
        }
        if (id !== state.id) cards.append(dropPreviewCard(id, position, state));
      }
      const ghost = el('div', 'node-drop-preview');
      ghost.dataset.dropMode = state.target?.mode || '';
      ghost.dataset.previewNodeId = state.id;
      ghost.dataset.previewParentId = layout.parents[state.id] || '';
      ghost.append(el('strong', 'node-drop-title', byId.get(state.id).title));
      cards.append(ghost);
      layer.append(svg, cards);
      graph.append(layer);
      state.previewLayer = layer;
      state.dragGhost = ghost;
      applyZoom();
    }
    if (!state.dragGhost) return;
    positionMapCard(state.dragGhost, state.ghostPosition);
    for (const {edge, parent, position, ghostIsChild} of state.ghostEdges) {
      edge.setAttribute('d', graphEdgePath(ghostIsChild ? parent : state.ghostPosition,
        ghostIsChild ? state.ghostPosition : position, state.projectedLayout.horizontal));
    }
  }
  function switchWhileDragging(state, project) {
    if (nodeSort !== state || project === rootId) return;
    clearTimeout(state.tabTimer);
    state.tab?.classList.remove('node-drop-tab');
    state.tab = null;
    if (state.outline) {
      restoreOutlineDrop(state);
      highlightOutlineDropGroup(state, null);
    }
    state.previewLayer?.remove();
    $('graph').classList.remove('drop-preview-active');
    // The viewport keeps pointer capture while the project replaces its cards.
    nodeSort = null;
    openProject(project, true);
    nodeSort = state;
    state.previewKey = state.previewLayer = state.dragGhost = state.projectedLayout = null;
    state.target = null;
    prepareDropCards(state);
    updateSortTarget();
  }
  function prepareDropCards(state) {
    const cards = state.outline ? $('outline-list').querySelectorAll('.outline-row') : $('graph-nodes').children;
    state.cards = new Map([...cards].map(card => [card.dataset.nodeId, card]));
    if (!state.outline) return;
    if (state.origin !== rootId) {
      const entry = state.sourceEntry.cloneNode(true);
      entry.hidden = true;
      entry.inert = true;
      $('outline-list').append(entry);
      state.cards.set(state.id, entry.querySelector('.outline-row'));
      state.foreignEntry = entry;
    } else state.foreignEntry = null;
    startOutlineDrop(state);
  }
  function hoverProjectTab(state) {
    const tab = document.elementFromPoint(state.x, state.y)?.closest('.project-tab[data-project-id]');
    if (tab === state.tab) return;
    clearTimeout(state.tabTimer);
    state.tab?.classList.remove('node-drop-tab');
    state.tab = tab;
    if (!tab || tab.dataset.projectId === rootId || state.scope) return;
    tab.classList.add('node-drop-tab');
    state.tabTimer = setTimeout(() => switchWhileDragging(state, tab.dataset.projectId), 450);
  }
  function cancelNodeSort(commit = false) {
    const current = nodeSort;
    nodeSort = null;
    cancelAnimationFrame(nodeSortFrame);
    document.body.classList.remove('node-sorting');
    if (!current?.active) return;
    clearTimeout(current.tabTimer);
    current.tab?.classList.remove('node-drop-tab');
    current.foreignEntry?.remove();
    current.cursorLabel?.remove();
    current.cards.get(current.id)?.classList.remove('sort-source');
    current.invalidCard?.classList.remove('sort-invalid');
    current.previewLayer?.remove();
    if (current.outline) {
      if (!current.foreignEntry) restoreOutlineDrop(current);
      highlightOutlineDropGroup(current, null);
    }
    $('graph').classList.remove('drop-preview-active');
    if (current.projectedLayout) applyZoom();
    orderClickUntil = performance.now() + 400;
    if (current.viewport.hasPointerCapture(current.pointerId)) current.viewport.releasePointerCapture(current.pointerId);
    if (commit !== true && rootId !== current.origin) openProject(current.origin);
  }
  function updateSortTarget() {
    if (!nodeSort?.active) return;
    const state = nodeSort;
    hoverProjectTab(state);
    const bounds = state.viewport.getBoundingClientRect();
    const inViewport = state.x >= bounds.left && state.x <= bounds.right && state.y >= bounds.top && state.y <= bounds.bottom;
    state.cursorLabel.hidden = inViewport && (!state.outline || rootId === state.origin);
    state.cursorLabel.style.transform = `translate(${state.x + 12}px,${state.y + 12}px)`;
    state.invalidCard?.classList.remove('sort-invalid');
    state.invalidCard = null;
    state.target = state.outline ? outlineDropAtPointer(state) : sortTargetAtPointer(state);
    if (state.outline) showOutlineDrop(state);
    else showProjectedDrop(state);
  }
  function validateSortTarget(state, {id, mode}) {
    if (nodeMoveParent(state.id, id, mode) !== undefined) return {id, mode};
    state.invalidCard = state.cards.get(id);
    state.invalidCard?.classList.add('sort-invalid');
  }
  const outlineDepth = entry => Number(entry.style.getPropertyValue('--outline-depth'));
  function startOutlineDrop(state) {
    const {viewport, cards, id} = state;
    const list = $('outline-list');
    const entry = cards.get(id).parentElement;
    const {top: viewportTop} = viewport.getBoundingClientRect();
    const offset = viewport.scrollTop - viewportTop;
    // Keep the starting hit areas while rows make room for the proposed insertion.
    state.outlineRows = [...cards].filter(([key]) => !state.foreignEntry || key !== state.id).map(([id, row]) => {
      const {top, bottom} = row.getBoundingClientRect();
      return {id, top: top + offset, bottom: bottom + offset};
    });
    state.outlineOrigin = {
      entry, parent: entry.parentElement, next: entry.nextElementSibling,
      entries: [entry, ...entry.querySelectorAll('.outline-entry')].map(node => [node, outlineDepth(node)]),
      maxDepth: list.style.getPropertyValue('--outline-max-depth')
    };
  }
  function restoreOutlineDrop(state) {
    if (!state.outlinePreviewKey) return;
    const {entry, parent, next, entries, maxDepth} = state.outlineOrigin;
    parent.insertBefore(entry, next);
    for (const [node, depth] of entries) node.style.setProperty('--outline-depth', depth);
    $('outline-list').style.setProperty('--outline-max-depth', maxDepth);
    entry.classList.remove('outline-drop-preview');
    delete entry.dataset.dropMode;
    delete entry.dataset.previewParentId;
    state.outlinePreviewKey = '';
  }
  function outlineDropAtPointer(state) {
    const bounds = state.viewport.getBoundingClientRect();
    if (state.x < bounds.left || state.x > bounds.right || state.y < bounds.top || state.y > bounds.bottom) return;
    const underPointer = document.elementFromPoint(state.x, state.y);
    if (!state.viewport.contains(underPointer)) return;
    const y = state.y - bounds.top + state.viewport.scrollTop;
    const row = state.outlineRows.find(row => y >= row.top && y < row.bottom);
    if (row?.id === state.id) return {id: state.id, mode: 'origin'};
    if (!row) {
      const clearance = 12;
      const beyondRows = y <= state.outlineRows[0].top - clearance ||
        y >= state.outlineRows.at(-1).bottom + clearance;
      if (beyondRows && nodeMoveParent(state.id, undefined, 'detach') === null) return {mode: 'detach'};
      return;
    }
    const {id, top, bottom} = row;
    const edge = Math.min(9, (bottom - top) / 4);
    let mode = 'inside';
    if (byId.get(id).parent && id !== branchFocus) {
      if (y < top + edge) mode = 'before';
      else if (y > bottom - edge) mode = 'after';
    }
    return validateSortTarget(state, {id, mode});
  }
  function highlightOutlineDropGroup(state, parentId) {
    const group = state.cards.get(parentId)?.parentElement;
    if (state.dropGroup === group) return;
    state.dropGroup?.classList.remove('outline-drop-group');
    group?.classList.add('outline-drop-group');
    state.dropGroup = group;
  }
  function showOutlineDetach(state) {
    const {viewport} = state;
    if (!state.previewLayer) {
      const ghost = el('div', 'outline-detach-preview');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.append(el('strong', 'outline-detach-title', byId.get(state.id).title),
        el('span', 'outline-detach-label', tr('未归类')));
      viewport.append(ghost);
      state.previewLayer = ghost;
    }
    const ghost = state.previewLayer;
    const bounds = viewport.getBoundingClientRect();
    const halfWidth = ghost.offsetWidth / 2, halfHeight = ghost.offsetHeight / 2;
    const x = Math.min(viewport.clientWidth - halfWidth, Math.max(halfWidth, state.x - bounds.left));
    const y = Math.min(viewport.clientHeight - halfHeight, Math.max(halfHeight, state.y - bounds.top));
    ghost.style.left = `${x + viewport.scrollLeft}px`;
    ghost.style.top = `${y + viewport.scrollTop}px`;
  }
  function showOutlineDrop(state) {
    const target = state.target;
    const mode = target?.mode;
    const inserting = mode === 'before' || mode === 'after';
    const source = state.cards.get(state.id);
    if (state.foreignEntry) state.foreignEntry.hidden = !inserting;
    source.classList.toggle('sort-source', !inserting && mode !== 'origin');
    const parentId = inserting ? byId.get(target.id).parent : mode === 'inside' ? target.id : null;
    highlightOutlineDropGroup(state, parentId === byId.get(state.id).parent ? null : parentId);
    if (mode !== 'detach' && state.previewLayer) {
      state.previewLayer.remove();
      state.previewLayer = null;
    }
    if (!inserting) {
      restoreOutlineDrop(state);
      if (mode === 'detach') showOutlineDetach(state);
      return;
    }
    const key = `${target.id}:${mode}`;
    if (state.outlinePreviewKey === key) return;
    const {entry, entries} = state.outlineOrigin;
    const sibling = state.cards.get(target.id).parentElement;
    const depthChange = outlineDepth(sibling) - entries[0][1];
    for (const [node, depth] of entries) node.style.setProperty('--outline-depth', depth + depthChange);
    if (mode === 'before') sibling.before(entry);
    else sibling.after(entry);
    const maxDepth = [...state.cards.values()].reduce((max, row) => Math.max(max, outlineDepth(row.parentElement)), 1);
    $('outline-list').style.setProperty('--outline-max-depth', maxDepth);
    entry.classList.add('outline-drop-preview');
    entry.dataset.dropMode = mode;
    entry.dataset.previewParentId = byId.get(target.id).parent;
    state.outlinePreviewKey = key;
  }
  function sortTargetAtPointer(state) {
    const viewport = state.viewport.getBoundingClientRect();
    // The candidate cannot change just because its preview moved a card under the pointer.
    const graph = $('graph').getBoundingClientRect();
    const x = (state.x - graph.left) / zoom, y = (state.y - graph.top) / zoom;
    state.ghostPosition = ghostAtPointer(state.id, x, y);
    if (state.x < viewport.left || state.x > viewport.right || state.y < viewport.top || state.y > viewport.bottom) return;
    const horizontal = layoutDirection === 'horizontal';
    const across = horizontal ? y : x, along = horizontal ? x : y;
    const childDepth = mapLevelGap(horizontal);
    let candidate, childSlot, previous, next;
    let childSlotBefore, childSlotAfter;
    for (const [id, rect] of positions) {
      const lane = horizontal ? rect.y : rect.x;
      const levelSize = horizontal ? rect.height : rect.width;
      const laneEnd = lane + levelSize;
      const start = horizontal ? rect.x : rect.y;
      const end = start + (horizontal ? rect.width : rect.height);
      const aligned = along >= start && along <= end;
      if (across >= lane && across <= laneEnd) {
        if (aligned) {
          if (id === state.id) return {id, mode: 'origin'};
          candidate = {id, mode: 'inside'};
          break;
        }
        if (id === state.id || !byId.get(id).parent || id === branchFocus) continue;
        if (end < along && (!previous || end > previous.bound)) previous = {id, bound: end, mode: 'after'};
        if (start > along && (!next || start < next.bound)) next = {id, bound: start, mode: 'before'};
      } else if (across > laneEnd && across <= laneEnd + childDepth + levelSize) {
        // This band ends at the far edge of the next layer, so neighboring slots come from the same layer.
        if (aligned && id !== state.id) {
          childSlot = {id, mode: 'inside'};
        } else if (end < along && (!childSlotBefore || end > childSlotBefore.bound)) {
          childSlotBefore = {id, bound: end, mode: 'inside'};
        } else if (start > along && (!childSlotAfter || start < childSlotAfter.bound)) {
          childSlotAfter = {id, bound: start, mode: 'inside'};
        }
      }
    }
    const rowSize = horizontal ? state.ghostPosition.width : state.ghostPosition.height;
    if (!candidate && !childSlot && childSlotBefore && childSlotAfter) {
      const beforeDistance = childSlotBefore.id === state.id ? Infinity : along - childSlotBefore.bound;
      const afterDistance = childSlotAfter.id === state.id ? Infinity : childSlotAfter.bound - along;
      // Bridge nearby slots without covering the middle of broad, empty areas between branches.
      if (Math.min(beforeDistance, afterDistance) <= Math.max(mapBranchGap, rowSize)) {
        childSlot = beforeDistance <= afterDistance ? childSlotBefore : childSlotAfter;
      }
    }
    if (!candidate) {
      const leftDistance = previous ? along - previous.bound : Infinity;
      const rightDistance = next ? next.bound - along : Infinity;
      const parent = byId.get(state.id).parent;
      const previousParent = previous && byId.get(previous.id).parent;
      const nextParent = next && byId.get(next.id).parent;
      const nearest = leftDistance < rightDistance || (leftDistance === rightDistance && nextParent !== parent)
        ? previous : next;
      const distance = Math.min(leftDistance, rightDistance);
      // At either end of a group, the parent's child slot would always append.
      // Prefer the sibling while the centered ghost overlaps it or is within the normal snap margin.
      const margin = 16 / zoom;
      const nearSibling = nearest && byId.get(nearest.id).parent === parent && distance <= rowSize / 2 + margin;
      const betweenSiblings = previousParent && previousParent === nextParent;
      if (nearSibling || (betweenSiblings && (!childSlot || childSlot.id === previousParent))) {
        candidate = nearest;
      } else if (childSlot) {
        candidate = childSlot;
      } else if (distance <= margin) {
        candidate = nearest;
      }
    }
    if (!candidate) {
      if (!branchFocus && freeDropHasClearance(state, state.ghostPosition)) return {mode: 'detach'};
      return;
    }
    return validateSortTarget(state, candidate);
  }
  function scrollWhileSorting() {
    if (!nodeSort?.active) return;
    const {viewport, outline, x, y} = nodeSort;
    const rect = viewport.getBoundingClientRect();
    const tabs = $('project-tabs'), strip = tabs.getBoundingClientRect();
    if (y >= strip.top && y <= strip.bottom && x >= strip.left && x <= strip.right) {
      const before = tabs.scrollLeft;
      if (x < strip.left + 22) tabs.scrollLeft -= 6;
      if (x > strip.right - 22) tabs.scrollLeft += 6;
      if (tabs.scrollLeft !== before) hoverProjectTab(nodeSort);
    }
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
      const speed = (position, low, high) => position < low + 40 ? -10 : position > high - 40 ? 10 : 0;
      if (!outline) viewport.scrollLeft += speed(x, rect.left, rect.right);
      viewport.scrollTop += speed(y, rect.top, rect.bottom);
      updateSortTarget();
    }
    nodeSortFrame = requestAnimationFrame(scrollWhileSorting);
  }
  function prepareNodeSort(event, outline) {
    const control = event.target.closest(outline ? '.outline-row' : '.node-content');
    if (transferring || !control || event.button !== 0 || !event.isPrimary) return;
    if (outline && event.target.closest('button:not(.outline-item),a')) return;
    const node = byId.get(control.dataset.nodeId);
    if (!node || node.id === rootId || node.id === branchFocus || filterState().active) return;
    cancelNodeSort();
    nodeSort = {id: node.id, origin: rootId, scope: branchFocus, outline, viewport: $(outline ? 'outline-viewport' : 'map-viewport'),
      pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, active: false};
  }
  $('graph-nodes').addEventListener('pointerdown', event => prepareNodeSort(event, false));
  $('outline-list').addEventListener('pointerdown', event => prepareNodeSort(event, true));
  window.addEventListener('pointermove', event => {
    if (!nodeSort || nodeSort.pointerId !== event.pointerId) return;
    const state = nodeSort;
    state.x = event.clientX; state.y = event.clientY;
    if (!state.active && Math.hypot(state.x - state.startX, state.y - state.startY) < 6) return;
    event.preventDefault();
    if (!state.active) {
      state.active = true;
      clearTimeout(detailOpenTimer);
      state.viewport.setPointerCapture(event.pointerId);
      document.body.classList.add('node-sorting');
      state.sourcePosition = positions.get(state.id);
      state.cursorLabel = el('div', 'node-transfer-label', byId.get(state.id).title);
      document.body.append(state.cursorLabel);
      prepareDropCards(state);
      if (state.outline) state.sourceEntry = state.outlineOrigin.entry;
      nodeSortFrame = requestAnimationFrame(scrollWhileSorting);
    }
    updateSortTarget();
  }, {passive: false});
  window.addEventListener('pointerup', event => {
    if (!nodeSort || nodeSort.pointerId !== event.pointerId) return;
    const state = nodeSort;
    if (state.active) { state.x = event.clientX; state.y = event.clientY; updateSortTarget(); }
    const target = state.target;
    const keepParentFolded = target?.mode === 'inside' && !expanded.has(target.id) && shownChildren(target.id).length > 0;
    const commit = state.active && !!target && target.mode !== 'origin';
    cancelNodeSort(commit);
    if (!commit) return;
    if (state.origin !== rootId) {
      transferBranch(state.id, target, {anchor: {x: state.x, top: state.y, bottom: state.y}});
      return;
    }
    moveNode(state.id, target.id, target.mode, {keepParentFolded});
  });
  window.addEventListener('pointercancel', cancelNodeSort);
  window.addEventListener('lostpointercapture', event => {
    // Touch starts with implicit capture on the node, then transfers to its viewport.
    if (event.target === nodeSort?.viewport && nodeSort?.pointerId === event.pointerId) cancelNodeSort();
  });
  window.addEventListener('blur', cancelNodeSort);
  $('graph-nodes').addEventListener('dragstart', event => event.preventDefault());
  $('outline-list').addEventListener('dragstart', event => event.preventDefault());
  $('graph-nodes').addEventListener('click', event => {
    if (performance.now() < orderClickUntil) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  $('graph-nodes').addEventListener('keydown', event => {
    const control = event.target.closest('.node-content');
    if (!control || !event.altKey || !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key) || filterState().active) return;
    const id = control.dataset.nodeId, parent = byId.get(id).parent;
    if (!parent || id === branchFocus) return;
    event.preventDefault();
    if (event.key === 'ArrowLeft') { if (byId.get(parent).parent) moveNode(id, parent, 'after'); return; }
    if (event.key === 'ArrowRight') {
      const visible = shownChildren(parent), previous = visible[visible.indexOf(id) - 1];
      if (previous) moveNode(id, previous, 'inside');
      return;
    }
    const ordered = [...children.get(parent)], visible = shownChildren(parent), target = visible[visible.indexOf(id) + (event.key === 'ArrowUp' ? -1 : 1)];
    if (!target) return;
    const index = ordered.indexOf(id), next = ordered.indexOf(target);
    [ordered[index], ordered[next]] = [ordered[next], ordered[index]];
    saveSiblingOrder(parent, ordered, id);
  });
  $('reset-node-order').addEventListener('click', () => {
    storeLayout(openingLayouts.get(rootId) ?? null, selected, tr('已恢复打开时的节点层级和顺序，可撤销调整。'), {restoringOpeningLayout: true});
  });
  async function applyLayoutHistory({id, project, nodeId, data}, {redo, ordered}) {
    await writeWorkspace(state => {
      const pending = latestLayoutRedo(state.history, project);
      requireHistoryState(state.history, id, redo);
      if (redo && ordered && pending?.id !== id) throw new Error(tr('待重做的节点调整已变化，请重试。'));
      if (redo && (trashed.has(nodeId) || data.parents.some(([node, , next]) =>
        trashed.has(node) || trashed.has(next[0]?.parent)))) {
        throw new Error(tr('节点或目标父节点已在回收站，请先恢复。'));
      }
      const current = state.layouts[project];
      const parents = changeHistory.restore(current?.parents || {}, data.parents, {redo});
      const orders = changeHistory.restore(current?.orders || {}, data.orders, {redo});
      const next = {version: 2, parents, orders};
      const nodes = layoutNodes(project);
      const priorWarnings = layoutApi.resolve(nodes, project, current).warnings;
      const restored = layoutApi.resolve(nodes, project, next);
      if (restored.warnings.some(node => !priorWarnings.includes(node)) || (nodeId && !byId.has(nodeId))) {
        throw new Error(tr('项目当前的结构已变化，无法恢复这次调整。'));
      }
      const matches = row => row.id === id;
      const history = redo ? changeHistory.markRedone(state.history, matches)
        : changeHistory.markUndone(state.history, matches, {redoOrder: (pending?.redoOrder || 0) + 1});
      return {...state, layouts: {...state.layouts, [project]: Object.keys(parents).length || Object.keys(orders).length ? next : null},
        history};
    });
    if (project === activeProject) {
      ancestors(selected).slice(0, -1).forEach(id => expanded.add(id));
      refreshLayout(selected);
    }
  }
  function historyEntries() {
    try { return (fileWorkspace?.history ?? changeHistory.list()).filter(row => !ResearchNodeTrash.touches(row, retired)); }
    catch (_) { return []; }
  }
  const structuralChange = (row,project) => (['layout','paste'].includes(row.kind) && row.project === project) ||
    (row.kind === 'transfer' && [row.project,row.data.source].includes(project));
  function latestLayoutChange() {
    return historyEntries().find(row => !row.undone && structuralChange(row,activeProject));
  }
  function latestLayoutRedo(rows = historyEntries(), project = activeProject) {
    let latest;
    for (const row of rows) {
      if (structuralChange(row,project) && row.undone &&
          Number.isSafeInteger(row.redoOrder) && row.redoOrder > (latest?.redoOrder || 0)) latest = row;
    }
    return latest;
  }
  async function recordChange(entry) {
    try { await writeWorkspace(state => ({...state, history: changeHistory.record(state.history, entry)})); }
    catch (_) { showToast(tr('操作已保存，但未能将修改记录写入目录。'), {error: true}); }
  }
  async function markChangeUndone(matches, fields) {
    try {
      await writeWorkspace(state => ({...state, history: changeHistory.markUndone(state.history, matches, fields)}));
      return true;
    }
    catch (_) { showToast(tr('已撤销，但未能更新目录中的修改记录。'), {error: true}); return false; }
  }
  function requireHistoryState(rows, id, redo) {
    const entry = rows.find(row => row.id === id);
    if (!entry) throw new Error(tr('这条修改记录已不存在，请刷新后重试。'));
    if (Boolean(entry.undone) !== redo) throw new Error(redo ? tr('请先撤销这条修改，再重做。') : tr('这条修改已经撤销。'));
    return entry;
  }
  async function markHistoryRedone(id) {
    try {
      await writeWorkspace(state => {
        requireHistoryState(state.history, id, true);
        return {...state, history: changeHistory.markRedone(state.history, row => row.id === id)};
      });
      return true;
    }
    catch (_) { showToast(tr('已重做，但未能更新目录中的修改记录。'), {error: true}); return false; }
  }
  let applyingHistoryChange = false;
  async function applyHistoryChange(entry, {redo = false, ordered = false} = {}) {
    if (!entry) return false;
    if (applyingHistoryChange) { showToast(tr('正在处理另一条修改记录，请稍后重试。'), {error: true}); return false; }
    applyingHistoryChange = true;
    try {
      if (entry.kind === 'research') {
        const info = projects.find(p => p.root_id === entry.project);
        const {ledger,base} = await interactions.store.restoreResearch(entry,redo,info);
        info.research_changes = ledger.changes;
        await refreshPublishedNodes(info,base,entry.fields.map(field => ({id:entry.nodeId,field})));
        interactions.refreshHistory();
        showToast(redo ? tr('已重做研究更新。') : tr('已撤销研究更新。'));
        return true;
      }
      if (entry.kind === 'base-confirm') {
        const project = projects.find(p=>p.root_id===entry.project);
        const tx = entry.data;
        const items = redo ? tx.changes : [...tx.changes].reverse().map(c => {
          let field=c.field, value=c.before;
          if (field==='@new') { field='@drop'; value=null; }
          else if (field==='@drop') { field='@new'; }
          else if (field==='@unset') { field=c.value; }
          else if (!c.had && !field.startsWith('@')) { value=field; field='@unset'; }
          const change = {id:c.id,field,value};
          if (c.input_marks) change.input_marks=c.input_marks.map(m=>({key:m.key,before:m.value,value:m.before}));
          return change;
        });
        const check = () => {
          const current = interactions.store.confirmationHistory.find(r=>r.id===entry.id);
          if (!current || Boolean(current.undone)!==redo) throw Error(tr('确认状态已变化'));
          for (const c of tx.changes) {
            const node = acceptedTrees.get(entry.project).find(n => n.id === c.id);
            if (c.input_marks?.some(m=>(project.reviewed_inputs?.[m.key] ?? null)!==(redo ? m.before : m.value)))
              throw Error(tr('这项研究更新已有后续确认。'));
            if (c.field === '@new') {
              if (redo ? !!node : !reviewApi.equal(node,c.value)) throw Error(tr('节点后来已有变更'));
              continue;
            }
            const layout = data.base_layouts[entry.project];
            const value = c.field === '@parent' ? layout?.parents?.[c.id] ?? null : c.field === '@order' ? layout?.orders?.[c.id] ?? null : c.field === '@layout' ? layout ?? null :
              c.field==='@initial-review' ? project.initial_reviewed?.[c.id] ?? null :
              c.field==='@source' ? acceptedMaterials.get(c.id) ?? null : c.field.startsWith('@info:') ? project[c.field.slice(6)] ?? null :
              c.field==='@drop' ? node ?? null : node?.[c.field==='@unset' ? c.value : c.field];
            const expected = redo ? c.before : c.field==='@unset' ? undefined : c.value;
            if (value === undefined && expected === undefined) continue;
            if (!(redo && !c.had && value === undefined) && !reviewApi.equal(value,expected)) throw Error(tr('此项已有后续修改'));
          }
        };
        await applySnapshotCommit(entry.project,items,check,{target:tx.revision,undo:!redo,
          ...(tx.review_node ? {review_epoch_node:tx.review_node} : tx.review_all ? {review_all:tx.review_all} : {})});
        if (!tx.review_node && !tx.review_all) { persist(); location.reload(); return true; }
        showToast(redo ? tr('已重做所选改动。') : tr('已撤回确认，相关条目已恢复为待确认。'));
        return true;
      }
      if (entry.kind !== 'task-delete' && entry.kind !== 'note-delete') entry = requireHistoryState(historyEntries(), entry.id, redo);
      let recorded = true;
      switch (entry.kind) {
        case 'project-trash': return await interactions.applyProjectTrash(entry,redo);
        case 'paste': await interactions.applyPaste(entry,redo); break;
        case 'transfer': return await transferBranch(entry.nodeId,null,{entry,redo});
        case 'layout': await applyLayoutHistory(entry, {redo, ordered}); break;
        case 'review':
          if (data.base_layouts) throw Error(tr('这是迁移前的发布确认记录，可查看原记录。'));
          await applyConfirmationHistory(entry, redo); break;
        case 'note-delete': await interactions.applyNoteDeletion(entry, {redo}); break;
        case 'task-delete': await interactions.applyTaskDeletion(entry, {redo}); break;
        case 'edit':
          await interactions.applyRecordedEdit(entry, {redo});
          recorded = redo ? await markHistoryRedone(entry.id) : await markChangeUndone(row => row.id === entry.id);
          break;
        case 'trash':
          if (redo) {
            await interactions.redoTrashEntry(entry);
            recorded = await markHistoryRedone(entry.id);
          } else recorded = await interactions.restoreTrashedEntry(entry.project, entry.data.trashId);
          break;
        default: throw new Error(tr('这条记录不支持撤销或重做。'));
      }
      $('undo-node-layout').hidden = !latestLayoutChange();
      if (recorded && entry.kind === 'paste' && entry.data?.batch_signature) {
        if (entry.data.batch_update) showToast(redo ? tr('已重做本次批量更新。') : tr('已撤销本次批量更新。'));
        else showToast(redo ? tr('已重新创建这批节点。') : tr('已撤销本次批量创建。'));
      } else if (recorded) showToast(redo ? tr('已重做所选改动。') : entry.kind === 'review' ?
        tr('已撤回确认，相关条目已恢复为待确认。') : tr('已撤销所选改动。'));
      return true;
    } catch (error) { showToast(error.message, {error: true}); return false; }
    finally { applyingHistoryChange = false; }
  }
  const undoChange = entry => applyHistoryChange(entry);
  const redoChange = (entry, ordered = false) => applyHistoryChange(entry, {redo: true, ordered});
  $('undo-node-layout').addEventListener('click', () => undoChange(latestLayoutChange()));
  window.addEventListener('storage', event => {
    if (fileWorkspace) return;
    if (event.key === changeHistory.key) {
      $('undo-node-layout').hidden = !latestLayoutChange();
      interactions?.refreshHistory();
    }
    const affected = projects.filter(project => event.key === null || orderKey(project.root_id) === event.key);
    if (!affected.length) return;
    cancelNodeSort();
    affected.forEach(project => loadNodeOrders(project.root_id));
    refreshTrashVisibility();
    let changes;
    if (affected.some(project => activeProject === project.root_id)) {
      ancestors(selected).slice(0, -1).forEach(id => expanded.add(id));
      changes = projectChanges(rootId);
      renderGraphAndDetail({changes, preserveView: true});
      $('direction-count').textContent = tr`${shownChildren(rootId).length} 条研究主线 · ${shownNodes(rootId).length} 个节点`;
    }
    renderProjects(); updateNavigation(changes);
  });

  function fitNodeLabels(rows) {
    // Read all sizes before changing visibility so the browser only lays out the graph once.
    const visibleCounts = rows.map(({list, buttons, overflow}) => {
      const available = list.getBoundingClientRect().width;
      const labels = buttons.map(button => button.getBoundingClientRect());
      const overflowRect = overflow.getBoundingClientRect();
      const gap = (labels[1] || overflowRect).left - labels[0].right;
      const fullWidth = labels.reduce((sum, rect) => sum + rect.width, gap * (labels.length - 1));
      if (fullWidth <= available) return labels.length;
      let used = overflowRect.width;
      let visible = 0;
      for (const rect of labels) {
        used += gap + rect.width;
        if (used > available) break;
        visible++;
      }
      return visible;
    });
    visibleMapLabelCounts.clear();
    rows.forEach(({id, buttons, overflow}, index) => {
      const visible = visibleCounts[index];
      visibleMapLabelCounts.set(id, visible);
      buttons.forEach((button, position) => { button.hidden = position >= visible; });
      overflow.hidden = visible === buttons.length;
      if (!overflow.hidden) overflow.textContent = `+${buttons.length - visible}`;
    });
  }
  function visibleTree() {
    const filtered = filterState();
    const roots = projectNodes.filter(node => (branchFocus ? node.id === branchFocus : !node.parent) &&
      filtered.allowed.has(node.id));
    const visibleChildren = id => isOpen(id, filtered) ? shownChildren(id).filter(child => filtered.allowed.has(child)) : [];
    return {filtered, roots, visibleChildren};
  }
  function nodeReviewMarker(id, count, compact = false, review = scopeId => showReview({scopeId})) {
    const marker = button(compact ? String(count) : tr`△ ${count} 处待确认`, 'node-review-marker', event => {
      event.stopPropagation();
      review(id);
    });
    marker.title = tr('查看此分支及其子树的待确认变更');
    if (compact) {
      marker.title = tr`${count} 处待确认，${marker.title}`;
      marker.setAttribute('aria-label', marker.title);
    }
    return marker;
  }
  function renderOutline({filtered, roots, visibleChildren} = visibleTree(), counts = branchChangeCounts()) {
    const list = $('outline-list');
    list.classList.toggle('compact-node-size', Boolean(nodeSize && nodeSize.width < 200));
    list.classList.toggle('tiny-node-size', Boolean(nodeSize && nodeSize.height < 60));
    const focused = list.contains(document.activeElement) ? document.activeElement.id : '';
    let maxDepth = 1;
    function entry(id, depth) {
      maxDepth = Math.max(maxDepth, depth);
      const node = byId.get(id);
      const item = el('li', 'outline-entry');
      const row = el('div', 'outline-row');
      row.dataset.nodeId = id;
      item.style.setProperty('--outline-depth', depth);
      row.classList.toggle('outline-context', filtered.active && !filtered.matches.has(id));
      const open = isOpen(id, filtered);
      if (shownChildren(id).length) {
        const toggle = button(open ? '−' : '+', 'outline-toggle', () => setBranchOpen(id, !open));
        toggle.id = `outline-toggle-${id}`;
        toggle.setAttribute('aria-expanded', String(open));
        toggle.setAttribute('aria-label', `${open ? tr('收起') : tr('展开')}${node.title}`);
        row.append(toggle);
      } else row.append(el('span', 'outline-leaf'));
      const control = button('', 'outline-item', selectNodeFromClick);
      const sortable = !filtered.active && id !== rootId && id !== branchFocus;
      if (sortable) control.classList.add('outline-sortable');
      control.title = shownChildren(id).length ? tr('单击查看详情；双击展开／收起') : tr('单击查看详情');
      control.id = `outline-node-${id}`;
      control.dataset.nodeId = id;
      control.setAttribute('aria-controls', 'detail-content');
      const title = el('span', 'outline-title');
      title.append(highlightedText(node.title));
      control.append(title);
      const matches = filtered.sections?.get(id) || [];
      if (matches.length) {
        const snippet = el('span', 'outline-snippet');
        if (matches[0].key.startsWith('note-')) snippet.dataset.noteSnippet = '';
        snippet.append(document.createTextNode(matches[0].label + tr('：')), highlightedText(searchSnippet(matches[0].text, 20)));
        control.append(snippet);
      }
      row.append(control);
      const marks = el('span', 'outline-marks');
      if (node.reference_to) marks.append(el('span', 'reference-badge', tr('引用')));
      const labels = nodeStatuses(node);
      if (labels.length) {
        const visible = visibleMapLabelCounts.get(id) ?? labels.length;
        marks.append(...labels.slice(0, visible).map(label => interactions.workControl(node, label)));
        if (visible < labels.length) {
          const overflow = interactions.workControl(node, undefined, true);
          overflow.textContent = `+${labels.length - visible}`;
          marks.append(overflow);
        }
      }
      const changeCount = counts.get(id);
      if (changeCount) marks.append(nodeReviewMarker(id, changeCount, true));
      if (marks.firstElementChild) row.append(marks);
      item.append(row);
      const visible = visibleChildren(id);
      if (visible.length) {
        const branch = el('ul', 'outline-branch');
        branch.append(...visible.map(child => entry(child, depth + 1)));
        item.append(branch);
      }
      return item;
    }
    const entries = roots.map(node => entry(node.id, 0));
    list.style.setProperty('--outline-max-depth', maxDepth);
    list.replaceChildren(...entries);
    $('outline-empty').hidden = roots.length > 0;
    syncOutlineSelection();
    if (focused) $(focused)?.focus({preventScroll: true});
  }
  function syncOutlineSelection() {
    const old = $('outline-list').querySelector('[aria-current=true]');
    if (old?.dataset.nodeId === selected) return;
    old?.removeAttribute('aria-current');
    $(`outline-node-${selected}`)?.setAttribute('aria-current', 'true');
  }
  function showViewMode(mode, save = false) {
    cancelNodeSort();
    viewMode = mode;
    const outline = mode === 'outline';
    $('project-workspace').dataset.viewMode = mode;
    $('show-map').setAttribute('aria-pressed', String(!outline));
    $('show-outline').setAttribute('aria-pressed', String(outline));
    $('map-viewport').inert = outline;
    $('outline-viewport').hidden = !outline;
    if (outline) {
      renderOutline();
      interactions?.decorate($('outline-list'));
      $(`outline-node-${selected}`)?.scrollIntoView({block: 'nearest'});
    } else {
      $('outline-list').replaceChildren();
    }
    if (save) {
      try { localStorage.setItem(viewModeKey, JSON.stringify(mode)); }
      catch (_) { /* Switching views still works when storage is unavailable. */ }
    }
  }
  function focusNodeButton(id) {
    const control = viewMode === 'outline' ? $(`outline-node-${id}`)
      : document.querySelector(`.node-content[data-node-id="${id}"]`);
    control?.focus({preventScroll: true});
  }
  const mapBranchGap = 96;
  const mapLevelGap = horizontal => horizontal ? 84 : 74;
  function calculateGraphLayout(roots, visibleChildren, horizontal, size = nodeSize, startId = branchFocus || rootId) {
    const spans = new Map();
    const {width, height} = size || nodeStylePresets[0];
    // Keep sibling cards close, but leave a gutter between whole subtrees.
    const siblingGap = (parent, left, right) =>
      visibleChildren(left).length || visibleChildren(right).length ? (parent === startId ? mapBranchGap : 56) : horizontal ? 32 : 12;
    function measure(id) {
      const childIds = visibleChildren(id);
      const ownSpan = horizontal ? width : height;
      const span = Math.max(ownSpan, childIds.reduce((total, child, index) => total + measure(child) + (index ? siblingGap(id, childIds[index - 1], child) : 0), 0));
      spans.set(id, span);
      return span;
    }
    const positions = new Map();
    let graphWidth = horizontal ? 320 : 650;
    let graphHeight = 240;
    function place(id, depth, start, layer = horizontal ? 24 : 28) {
        const x = horizontal ? start + (spans.get(id) - width) / 2 : layer;
        const y = horizontal ? layer : start + (spans.get(id) - height) / 2;
        positions.set(id, {x, y, width, height});
        graphWidth = Math.max(graphWidth, x + width + 42);
        graphHeight = Math.max(graphHeight, y + height + 24);
        let cursor = start;
        const childIds = visibleChildren(id);
        childIds.forEach((child, index) => {
          if (index) cursor += siblingGap(id, childIds[index - 1], child);
          place(child, depth + 1, cursor, layer + (horizontal ? height : width) + mapLevelGap(horizontal)); cursor += spans.get(child);
        });
    }
    let treeStart = horizontal ? 28 : 24;
    for (const tree of roots) {
      const span = measure(tree);
      place(tree, 0, treeStart);
      treeStart += span + mapBranchGap;
    }
    if (roots.length && !horizontal) graphHeight = treeStart - mapBranchGap + 24;
    return {positions, graphWidth, graphHeight};
  }
  function graphEdgePath(parentPosition, position, horizontal) {
    const x1 = parentPosition.x + parentPosition.width * (horizontal ? .5 : 1), y1 = parentPosition.y + parentPosition.height * (horizontal ? 1 : .5);
    const x2 = position.x + (horizontal ? position.width / 2 : 0), y2 = position.y + (horizontal ? 0 : position.height / 2);
    const mid = horizontal ? (y1 + y2) / 2 : (x1 + x2) / 2;
    return horizontal ? `M ${x1} ${y1} C ${x1} ${mid}, ${x2} ${mid}, ${x2} ${y2}` : `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
  }
  function graphEdge(parentPosition, position, horizontal) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', graphEdgePath(parentPosition, position, horizontal));
    return path;
  }
  function positionMapCard(card, position) {
    card.style.left = `${position.x}px`;
    card.style.top = `${position.y}px`;
    card.style.width = `${position.width}px`;
    card.style.height = `${position.height}px`;
  }
  function renderGraphAndDetail({changes, preserveView = false} = {}) {
    const counts = renderGraph(changes);
    renderDetail({preserveView, counts});
  }
  // The same layout, cards and connectors serve both maps. Only the project supplies
  // editable controls. Example IDs never enter the project event or lookup namespace.
  function renderMap({graph, layer, svg, direction, byId, rootId, startId, selected, layoutDirection,
      nodeSize, roots, visibleChildren, shownChildren, descendantCount, counts, isExpanded,
      onSelect, onToggle, summaryText, review, detailId, filtered = {active:false}, editable = false}) {
    const key = editable ? 'nodeId' : 'exampleId';
    const horizontal = layoutDirection === 'horizontal';
    graph.classList.toggle('layout-horizontal', horizontal);
    graph.dataset.layout = layoutDirection;
    direction.textContent = horizontal ? tr('纵向展开') : tr('横向展开');
    direction.setAttribute('aria-pressed', String(horizontal));
    direction.title = horizontal ? tr('当前同级分支左右排列；切换为上下排列') : tr('当前同级分支上下排列；切换为左右排列');
    graph.classList.add('custom-node-size');
    graph.classList.toggle('title-only',!!nodeSize?.titleOnly);
    graph.classList.toggle('balanced-title',!!nodeSize?.titleOnly && nodeSize.height >= 50);
    graph.classList.toggle('title-single-line',nodeSize?.height<50);
    graph.classList.toggle('compact-node-size', Boolean(nodeSize && nodeSize.width < 200));
    graph.classList.toggle('short-node-size', Boolean(nodeSize && nodeSize.height < 100));
    graph.classList.toggle('tiny-node-size', Boolean(nodeSize && nodeSize.height < 60));
    graph.classList.toggle('hide-node-descriptions', nodeSize?.showDescription === false);
    const layout = calculateGraphLayout(roots,visibleChildren,horizontal,nodeSize,startId);
    const {positions,graphWidth,graphHeight} = layout;
    layer.replaceChildren();
    svg.replaceChildren();
    svg.setAttribute('width', graphWidth);
    svg.setAttribute('height', graphHeight);
    const labelRows = [];
    for (const [id, position] of positions) {
      const node = byId.get(id);
      const parentPosition = positions.get(node.parent);
      if (parentPosition) {
        const path = graphEdge(parentPosition, position, horizontal);
        path.dataset[editable ? 'nodeId' : 'exampleEdge'] = id;
        if (id === selected) path.setAttribute('class', 'selected-edge');
        svg.append(path);
      }
      const card = el('article', `tree-card${id === rootId ? ' root-card' : ''}${id === selected ? ' selected' : ''}${filtered.active && !filtered.matches.has(id) ? ' context-node' : ''}`);
      if (editable) { card.dataset.nodeId = id; card.dataset.parentId = node.parent || ''; }
      const primary = primaryWorkTag(nodeStatuses(node));
      if (primary) card.classList.add(`work-${primary}`);
      const changeCount = counts.get(id);
      if (changeCount) {
        card.classList.add('structure-changed');
        card.append(nodeReviewMarker(id, changeCount, false, review));
      }
      positionMapCard(card, position);
      const content = button('', 'node-content', onSelect);
      content.title = shownChildren(id).length ? tr('单击查看详情；双击展开／收起') : tr('单击查看详情');
      if (editable && id !== startId && id !== rootId && !filtered.active) {
        content.classList.add('node-sortable');
        content.title += tr`；拖到卡片上成为子节点，${horizontal ? tr('左右') : tr('上下')}空隙调整同级位置`;
      }
      content.dataset[key] = id;
      if (!editable) content.classList.add('release-node');
      if(nodeSize?.titleOnly)content.title=node.title;
      content.setAttribute('aria-label', tr`${node.title}，查看详情`);
      content.setAttribute('aria-controls', detailId);
      if (shownChildren(id).length) content.setAttribute('aria-expanded', String(isExpanded(id)));
      const heading = el('span', 'node-heading');
      const title = el('span', 'node-title'); title.append(editable ? highlightedText(node.title) : node.title); heading.append(title);
      const matches = filtered.sections?.get(id) || [];
      const summary = el('span', 'node-summary');
      if (matches.length) {
        summary.classList.add('node-search-snippet');
        if (matches[0].key.startsWith('note-')) summary.dataset.noteSnippet = '';
        summary.append(document.createTextNode(matches[0].label + tr('：')), highlightedText(searchSnippet(matches[0].text, 12)));
        summary.title = matches[0].label + tr('：') + matches[0].text;
      } else {
        summary.textContent = summaryText(globalThis.ResearchImages.textOnly(node.intro ?? node.summary ?? ''), node);
        if (nodeSize?.showDescription !== false && position.height >= 60) globalThis.ResearchMath.renderText(summary, true);
      }
      content.append(heading, summary);
      const bottom = el('span', 'node-bottom');
      const labels = editable ? nodeStatuses(node) : [];
      if (node.reference_to) bottom.append(el('span', 'reference-badge', tr('引用')));
      if (labels.length) {
        card.classList.add('has-personal-labels');
        const list = el('span', 'node-badges node-personal-badges');
        const buttons = labels.map(label => interactions.workControl(node, label));
        const overflow = interactions.workControl(node, undefined, true);
        list.append(...buttons, overflow);
        bottom.append(list);
        labelRows.push({id, list, buttons, overflow});
      }
      if (id === rootId) {
        bottom.append(el('span', 'node-kind', tr`${shownChildren(rootId).length} 条研究主线`));
      } else if (!editable) {
        const badges = el('span', 'node-badges');
        nodeStatuses(node).slice(0,2).forEach(status => badges.append(badge(status)));
        if (badges.childElementCount) bottom.append(badges);
      }
      const count = descendantCount(id);
      if (matches.length || count) bottom.append(el('span', 'node-count', matches.length ? matches.length + tr(' 段匹配 ↗') : tr`${count} 个子问题`));
      card.append(content);
      if (labels.length) { bottom.classList.add('node-work-bottom'); card.append(bottom); }
      else if (bottom.childElementCount) content.append(bottom);
      if (shownChildren(id).length) {
        const open = isExpanded(id);
        const toggle = button(open ? '−' : '+', 'node-toggle', event => {
          event.stopPropagation();
          onToggle(id);
        });
        if (editable) toggle.dataset.nodeId = id;
        toggle.setAttribute('aria-expanded', String(open));
        toggle.setAttribute('aria-label', `${open ? tr('收起') : tr('展开')}${node.title}`);
        card.append(toggle);
      }
      layer.append(card);
    }
    graph.style.width = `${graphWidth}px`;
    graph.style.height = `${graphHeight}px`;
    return {...layout,labelRows};
  }
  function renderGraph(changes) {
    cancelNodeSort();
    if (branchFocus && !validBranchFocus(branchFocus)) { pendingViewRestore = clearBranchFocus(true); renderFilters(); }
    if (branchFocus && !inFocusedBranch(selected)) selected = branchFocus;
    renderBranchFocus();
    const {filtered, roots, visibleChildren} = visibleTree();
    indexSearch(filtered, roots);
    const scope = branchFocus ? tr('当前分支') : tr('当前项目');
    $('expand-all').title = filtered.active ? tr`清除筛选并展开${scope}的全部节点` : tr`展开${scope}的全部节点`;
    $('overview-button').title = filtered.active ? tr`清除筛选并收起${scope}，保留起点和一级分支` : tr`收起${scope}，保留起点和一级分支`;
    const counts = branchChangeCounts(changes);
    const layout = renderMap({graph:$('graph'), layer:$('graph-nodes'), svg:$('graph-lines'),
      direction:$('map-direction'), byId, rootId, startId:branchFocus || rootId, selected, layoutDirection, nodeSize,
      roots:roots.map(node => node.id), visibleChildren, shownChildren, descendantCount, counts, filtered,
      isExpanded:id => isOpen(id,filtered), onSelect:selectNodeFromClick,
      onToggle:id => setBranchOpen(id,!isOpen(id,filterState())), summaryText:materialLinkText,
      detailId:'detail-content', editable:true});
    ({positions,graphWidth,graphHeight} = layout);
    const {labelRows} = layout;
    const empty = $('empty-state'), hint = empty.querySelector('p');
    empty.hidden = positions.size > 0;
    hint.hidden = empty.hidden || !query;
    hint.textContent = hint.hidden ? '' : statusFilter === 'ALL' ? tr('试试更短的关键词。')
      : tr`试试更短的关键词。也可以点击“${tr('清除筛选')}”。`;
    $('match-count').textContent = filtered.active ? tr`${filtered.matches.size} 个匹配` : tr`${scopedNodeIds().size} 个节点`;
    updateTagToggle();
    const warnings = layoutWarnings.get(rootId) || [];
    $('canvas-hint').hidden = !warnings.length;
    $('canvas-hint').textContent = warnings.length ? tr`${warnings.length} 处旧层级调整不再适用，已按项目结构显示` : '';
    $('canvas-hint').title = warnings.length ? tr`目标已移除、原归属已更新或存在循环：${warnings.map(id => byId.get(id).title).join('、')}。可重新拖动调整层级。` : '';
    const sinceOpening = layoutDelta(openingLayouts.get(rootId), loadedLayouts.get(rootId));
    $('reset-node-order').hidden = !sinceOpening.parents.length && !sinceOpening.orders.length;
    $('undo-node-layout').hidden = !latestLayoutChange();
    interactions?.decorate($('graph-nodes'));
    applyZoom();
    fitNodeLabels(labelRows);
    if (viewMode === 'outline') {
      renderOutline({filtered, roots, visibleChildren}, counts);
      interactions?.decorate($('outline-list'));
    }
    return counts;
  }
  // Only the workspace camera schedules writes. The release tab owns a separate
  // state object and removes the window listener when the example is replaced.
  function createMapCamera({viewport, graph, sizer, minus, plus, label, fit}, state, changed = () => {}) {
    function fitScale() {
      return Math.max(.01,Math.min(1,(viewport.clientWidth-32)/state.graphWidth,(viewport.clientHeight-32)/state.graphHeight));
    }
    function minimumZoom() { return Math.min(.2,fitScale()); }
    function applyZoom() {
      const {positions, zoom, graphWidth, graphHeight, projectedLayout} = state;
      // Half a viewport on every side lets even the outermost node be centered.
      const paddingX = positions.size ? viewport.clientWidth/2 : 0;
      const paddingY = positions.size ? viewport.clientHeight/2 : 0;
      graph.style.transform = 'scale('+zoom+')';
      graph.style.left = paddingX+'px';
      graph.style.top = paddingY+'px';
      const width = Math.max(graphWidth,projectedLayout?.graphWidth || 0);
      const height = Math.max(graphHeight,projectedLayout?.graphHeight || 0);
      sizer.style.width = Math.max(viewport.clientWidth,width*zoom+paddingX*2)+'px';
      sizer.style.height = Math.max(viewport.clientHeight,height*zoom+paddingY*2)+'px';
      label.textContent = Math.round(zoom*100)+'%';
      minus.disabled = zoom <= minimumZoom();
      plus.disabled = zoom >= 1.4;
    }
    function setZoom(next) {
      const centerX = (viewport.scrollLeft+viewport.clientWidth/2-parseFloat(graph.style.left || 0))/state.zoom;
      const centerY = (viewport.scrollTop+viewport.clientHeight/2-parseFloat(graph.style.top || 0))/state.zoom;
      state.zoomMode = 'manual';
      state.zoom = Math.max(minimumZoom(),Math.min(1.4,next));
      applyZoom();
      viewport.scrollLeft = Math.max(0,centerX*state.zoom+parseFloat(graph.style.left)-viewport.clientWidth/2);
      viewport.scrollTop = Math.max(0,centerY*state.zoom+parseFloat(graph.style.top)-viewport.clientHeight/2);
      changed();
    }
    function fitMap() {
      state.zoomMode = 'fit';
      state.zoom = fitScale();
      applyZoom();
      viewport.scrollLeft = state.positions.size ? state.graphWidth*state.zoom/2 : 0;
      viewport.scrollTop = state.positions.size ? state.graphHeight*state.zoom/2 : 0;
      changed();
    }
    function center(id,behavior = 'smooth') {
      const position = state.positions.get(id);
      if (!position) return;
      const left = (position.x+position.width/2)*state.zoom+(parseFloat(graph.style.left)||0)-viewport.clientWidth/2;
      const top = (position.y+position.height/2)*state.zoom+(parseFloat(graph.style.top)||0)-viewport.clientHeight/2;
      viewport.scrollTo({left:Math.max(0,left),top:Math.max(0,top),behavior});
    }
    plus.addEventListener('click', () => setZoom(state.zoom+.1));
    minus.addEventListener('click', () => setZoom(state.zoom-.1));
    label.addEventListener('click', () => setZoom(1));
    fit.addEventListener('click', fitMap);
    let drag, suppressClick = false;
    viewport.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'mouse' || event.button !== 0 || event.target.closest('button,a,input')) return;
      event.preventDefault();
      viewport.focus({preventScroll:true});
      state.zoomMode = 'manual';
      drag = {id:event.pointerId,x:event.clientX,y:event.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};
      viewport.setPointerCapture(event.pointerId);
      viewport.classList.add('dragging');
      document.body.classList.add('map-panning');
    });
    viewport.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      event.preventDefault();
      const dx = event.clientX-drag.x, dy = event.clientY-drag.y;
      if (Math.abs(dx)+Math.abs(dy)>5) { suppressClick = true; state.zoomMode = 'manual'; }
      viewport.scrollLeft = drag.left-dx;
      viewport.scrollTop = drag.top-dy;
    });
    function stopDrag() {
      if (!drag) return;
      const pointerId = drag.id;
      drag = null;
      viewport.classList.remove('dragging');
      document.body.classList.remove('map-panning');
      if (viewport.hasPointerCapture(pointerId)) viewport.releasePointerCapture(pointerId);
      setTimeout(() => { suppressClick = false; },0);
    }
    for (const type of ['pointerup','pointercancel','lostpointercapture']) viewport.addEventListener(type,stopDrag);
    window.addEventListener('blur',stopDrag);
    viewport.addEventListener('wheel', event => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        setZoom(state.zoom + (event.deltaY < 0 ? .07 : -.07));
      } else state.zoomMode = 'manual';
    },{passive:false});
    return {applyZoom, fitMap, setZoom, center, stopDrag,
      get dragging() { return !!drag; }, get suppressClick() { return suppressClick; },
      dispose() { stopDrag(); window.removeEventListener('blur',stopDrag); }};
  }
  const mapCamera = createMapCamera({viewport:$('map-viewport'),graph:$('graph'),sizer:$('graph-sizer'),
    minus:$('zoom-out'),plus:$('zoom-in'),label:$('zoom-label'),fit:$('fit-map')}, {
    get positions() { return positions; }, get projectedLayout() { return nodeSort?.projectedLayout; },
    get graphWidth() { return graphWidth; }, get graphHeight() { return graphHeight; },
    get zoom() { return zoom; }, set zoom(value) { zoom = value; },
    set zoomMode(value) { zoomMode = value; }
  }, schedulePersist);
  const {applyZoom, setZoom, fitMap} = mapCamera;
  function locateSelected() {
    if (!positions.has(selected)) {
      clearFilters(); ancestors(selected).slice(0, -1).forEach(id => expanded.add(id)); renderGraph();
    }
    setZoom(1); focusNode(selected);
  }
  let nodeSizeDraft = null, nodeSizeDrag = null, nodeSizePreviewScale = 1, nodeSizeStageBounds = '';
  // Saving a reusable preset and applying it are separate actions.
  const presetKey = 'atlas-custom-node-style:' + document.documentElement.dataset.workspaceId;
  let savedPreset = ResearchInteractionStore.nodeSize(readLegacy(presetKey)), preferCustom=false;
  function cachePreset(preset) {
    savedPreset = preset || null;
    try {
      if (preset) localStorage.setItem(presetKey, JSON.stringify(preset));
      else localStorage.removeItem(presetKey);
    } catch (_) { /* The workspace file remains authoritative. */ }
  }
  const customPresetButton=$('node-style-custom'),savePresetButton=$('node-style-add');
  const matchesStyle=(a,b)=>!!(a && b && a.width===b.width && a.height===b.height &&
    !!a.titleOnly===!!b.titleOnly && a.showDescription===b.showDescription);
  function showCustomPreset(size){
    const matched=matchesStyle(size,savedPreset) && (preferCustom || !nodeStylePresets.some(p=>matchesStyle(size,p)));
    customPresetButton.disabled=!savedPreset;
    customPresetButton.setAttribute('aria-pressed',String(matched));
    const label=savedPreset?(savedPreset.titleOnly?tr('仅标题'):savedPreset.showDescription?tr('显示说明'):tr('隐藏说明')):'';
    customPresetButton.querySelector('span').textContent=savedPreset?savedPreset.width+' × '+savedPreset.height+' · '+label:tr('尚未添加');
    savePresetButton.title=savedPreset?tr('用当前预览替换已保存的自定义样式，不会直接应用'):tr('保存当前预览，不会直接应用');
    return matched;
  }
  customPresetButton.addEventListener('click',()=>{
    if(!savedPreset)return;
    nodeSizeDraft={...savedPreset};preferCustom=true;
    $('node-size-state').textContent='';
    renderNodeSizePreview();
  });
  savePresetButton.addEventListener('click', async () => {
    const applyButton = $('node-size-form').querySelector('[type=submit]');
    if (nodeSizeDrag || savePresetButton.disabled || applyButton.disabled) return;
    const draft = {...(nodeSizeDraft || defaultNodeStyle)};
    savePresetButton.disabled = applyButton.disabled = true;
    try {
      const store = interactions.store;
      if (!store.ready) await store.connect();
      await store.syncNodeStyle(undefined, draft);
      cachePreset(store.customNodeStyle);
      preferCustom = true;
      renderNodeSizePreview();
      $('node-size-state').textContent = tr('已保存自定义样式。再次添加会替换当前自定义样式。');
    } catch (error) {
      $('node-size-state').textContent = tr('自定义样式尚未保存。') + (error.name === 'AbortError' ?
        tr('请连接当前目录后再添加。') : error.message);
    } finally {
      savePresetButton.disabled = applyButton.disabled = false;
    }
  });
  const widthSlider=$('node-size-width'), widthMark=$('node-size-width-dot');
  const widthHint=widthSlider.getAttribute('aria-description');
  // Keep the draft, presets and stored dimensions in pixels. Only the range
  // position is nonlinear. A nonzero initial slope keeps small drags responsive.
  const sizeAxes=['width','height'].map(name=>{
    const input=$('node-size-'+name);
    return {name,input,min:+input.min,max:+input.max,slope:name==='width'?136:84,power:name==='width'?5:6};
  });
  function pixelAt(axis,t){
    const {min,max,slope,power}=axis;
    return min + slope*t + (max-min-slope)*t**power;
  }
  function fractionAt(axis,value){
    if(value<=axis.min)return 0;
    if(value>=axis.max)return 1;
    let a=0,b=1;
    for(let i=0;i<22;i++){
      const mid=(a+b)/2;
      if(pixelAt(axis,mid)<value)a=mid;
      else b=mid;
    }
    return (a+b)/2;
  }
  const sliderReading=(axis,t)=>Number((axis.min+t*(axis.max-axis.min)).toFixed(2));
  function configureSizeSliders(){
    for(const {input} of sizeAxes)input.step='0.01';
    const t=fractionAt(sizeAxes[0],200);
    $('node-size-marks').options[0].value=String(sliderReading(sizeAxes[0],t));
    widthMark.style.left='calc('+(100*t)+'% + '+(8-16*t)+'px)';
  }
  configureSizeSliders();
  function renderNodeSizePreview(activeSlider=null) {
    if (!$('node-size-dialog').open) return;
    const size = nodeSizeDraft || defaultNodeStyle;
    const stage = $('node-size-stage'), preview = $('node-size-preview');
    preview.classList.toggle('compact-node-size', size.width < 200);
    preview.classList.toggle('short-node-size', size.height < 100);
    preview.classList.toggle('tiny-node-size', size.height < 60);
    preview.classList.toggle('hide-node-descriptions', size.showDescription === false);
    preview.classList.toggle('title-only',!!size.titleOnly);
    preview.classList.toggle('balanced-title',!!size.titleOnly && size.height >= 50);
    preview.classList.toggle('title-single-line',size.height<50);
    $('node-size-description').checked = size.showDescription !== false;
    $('node-size-description').disabled=!!size.titleOnly;
    $('node-size-description').closest('label').hidden=!!size.titleOnly;
    $('node-size-help').textContent=size.titleOnly?tr('仅显示标题，保留分支开合。拖动模板边缘可调整大小，切换预设可恢复其他信息。'):tr('拖动模板的边缘或角点调整大小，满意后点击“应用到所有节点”。');
    const customSelected=showCustomPreset(size);
    document.querySelectorAll('[data-node-style]').forEach(control => {
      const preset = nodeStylePresets[Number(control.dataset.nodeStyle) - 1];
      control.setAttribute('aria-pressed', String(!customSelected && matchesStyle(size,preset)));
    });
    nodeSizeStageBounds = `${stage.clientWidth}:${stage.clientHeight}`;
    nodeSizePreviewScale = Math.min(1, (stage.clientWidth - 44) / size.width, (stage.clientHeight - 44) / size.height);
    preview.style.width = `${size.width}px`;
    preview.style.height = `${size.height}px`;
    preview.style.transform = `translate(-50%, -50%) scale(${nodeSizePreviewScale})`;
    preview.style.setProperty('--comment-actions-width', `${preview.querySelector('.node-comment-actions').offsetWidth + 4}px`);
    // Keep the grips easy to catch even when the preview is scaled for a narrow window.
    preview.style.setProperty('--grip-size', `${12 / nodeSizePreviewScale}px`);
    // The 200px breakpoint concerns only the note and AI controls.
    if (widthMark.hidden !== !!size.titleOnly) {
      widthMark.hidden=!!size.titleOnly;
      if (size.titleOnly) {
        widthPresetPress=null;
        widthSlider.removeAttribute('list');
        widthSlider.removeAttribute('aria-description');
      } else {
        widthSlider.setAttribute('list','node-size-marks');
        widthSlider.setAttribute('aria-description',tr(widthHint));
      }
    }
    for(const axis of sizeAxes){
      const pixels=size[axis.name];
      if(axis.input!==activeSlider)axis.input.value=sliderReading(axis,fractionAt(axis,pixels));
      axis.input.setAttribute('aria-valuetext',pixels+tr(' 像素'));
    }
    $('node-size-readout').textContent = `${size.width} × ${size.height} px` +
      (nodeSizePreviewScale < .99 ? tr` · 预览 ${Math.round(nodeSizePreviewScale * 100)}%` : tr(' · 原尺寸预览'));
  }
  function openNodeSize() {
    savedPreset = interactions.store.customNodeStyle === undefined ?
      ResearchInteractionStore.nodeSize(readLegacy(presetKey)) : interactions.store.customNodeStyle;
    nodeSizeDraft = nodeSize ? {...nodeSize} : null;
    $('node-size-state').textContent = '';
    $('node-size-dialog').showModal();
    renderNodeSizePreview();
    $('node-size-width').focus();
  }
  function closeNodeSize() {
    finishNodeSizeDrag(true);
    $('node-size-dialog').close();
    if (!document.activeElement.matches('#personalization-open,#more-open')) $('map-viewport').focus({preventScroll: true});
  }
  function redrawNodeSize() {
    whatsNew.refreshNodeStyle?.();
    if (!activeProject) return;
    renderGraph();
    if (zoomMode === 'fit') fitMap();
    else focusNode(selected, 'instant');
    schedulePersist();
  }
  function applyStoredNodeStyle(size) {
    if (interactions?.store.ready) cachePreset(interactions.store.customNodeStyle);
    if ($('node-size-dialog').open && interactions?.store.ready) {
      renderNodeSizePreview();
    }
    const next = size || defaultNodeStyle;
    try { localStorage.setItem(nodeSizeKey, JSON.stringify(next)); }
    catch (_) { /* Disk settings remain available when the browser cache is disabled. */ }
    if (nodeSize.width === next.width && nodeSize.height === next.height && nodeSize.showDescription === next.showDescription && !!nodeSize.titleOnly === !!next.titleOnly) return;
    nodeSize = {...next};
    redrawNodeSize();
  }
  async function saveNodeSize(size) {
    const button = $('node-size-form').querySelector('[type=submit]');
    if (button.disabled || savePresetButton.disabled) return;
    savePresetButton.disabled = button.disabled = true;
    try {
      const store = interactions.store;
      if (!store.ready) await store.connect();
      await store.syncNodeStyle(size);
      applyStoredNodeStyle(store.nodeStyle);
      closeNodeSize();
    } catch (error) {
      $('node-size-state').textContent = tr('节点样式尚未保存。') + (error.name === 'AbortError' ? tr`请连接${tr.brand()}目录后再应用。` : error.message);
    } finally { savePresetButton.disabled = button.disabled = false; }
  }
  globalThis.ResearchDismiss.bind($('node-size-dialog'), closeNodeSize);
  $('node-size-form').addEventListener('submit', event => {
    event.preventDefault();
    if (nodeSizeDrag) return;
    saveNodeSize(nodeSizeDraft);
  });
  function updateSizeAxis(axis,pixels,activeSlider=null){
    nodeSizeDraft={...(nodeSizeDraft||defaultNodeStyle),
      [axis.name]:Math.max(axis.min,Math.min(axis.max,Math.round(pixels)))};
    $('node-size-state').textContent='';
    renderNodeSizePreview(activeSlider);
  }
  for(const axis of sizeAxes){
    const {input,min,max}=axis;
    input.addEventListener('input',()=>{
      const t=(input.valueAsNumber-min)/(max-min);
      updateSizeAxis(axis,pixelAt(axis,t),input);
    });
    input.addEventListener('keydown',event=>{
      if(event.altKey||event.ctrlKey||event.metaKey)return;
      const deltas={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,PageUp:10,PageDown:-10};
      const current=(nodeSizeDraft||defaultNodeStyle)[axis.name];
      if(!Object.hasOwn(deltas,event.key)&&event.key!=='Home'&&event.key!=='End')return;
      event.preventDefault();
      updateSizeAxis(axis,event.key==='Home'?min:event.key==='End'?max:current+deltas[event.key]);
    });
  }
  // Leave range dragging native; a stationary click on its preset dot snaps
  // exactly to 200 even when the current thumb partly covers the dot.
  let widthPresetPress = null;
  $('node-size-width').addEventListener('pointerdown', event => {
    widthPresetPress = null;
    if (event.button !== 0 || !event.isPrimary) return;
    if (widthMark.hidden) return;
    const dot = widthMark.getBoundingClientRect();
    if (Math.hypot(event.clientX - dot.x - dot.width / 2, event.clientY - dot.y - dot.height / 2) <= 9)
      widthPresetPress = {id: event.pointerId, x: event.clientX, y: event.clientY};
  });
  document.addEventListener('pointerup', event => {
    const press = widthPresetPress;
    if (!press || event.pointerId !== press.id) return;
    widthPresetPress = null;
    if (!$('node-size-dialog').open || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return;
    updateSizeAxis(sizeAxes[0],200);
  });
  document.addEventListener('pointercancel', () => { widthPresetPress = null; });
  window.addEventListener('blur', () => { widthPresetPress = null; });
  $('node-size-description').addEventListener('change', event => {
    nodeSizeDraft = {...(nodeSizeDraft || nodeStylePresets[0]), showDescription: event.target.checked};
    $('node-size-state').textContent = '';
    renderNodeSizePreview();
  });
  document.querySelectorAll('[data-node-style]').forEach(control => control.addEventListener('click', () => {
    const index = Number(control.dataset.nodeStyle) - 1;
    preferCustom=false;
    nodeSizeDraft = {...nodeStylePresets[index]};
    $('node-size-state').textContent = '';
    renderNodeSizePreview();
  }));
  $('node-size-preview').addEventListener('pointerdown', event => {
    const handle = event.target.closest('.node-size-handle');
    if (!handle || event.button !== 0 || !event.isPrimary || nodeSizeDrag) return;
    event.preventDefault();
    nodeSizeDrag = {handle, pointerId: event.pointerId, edge: handle.dataset.edge,
      x: event.clientX, y: event.clientY, scale: nodeSizePreviewScale,
      size: {...(nodeSizeDraft || nodeStylePresets[0])}, before: nodeSizeDraft};
    handle.setPointerCapture(event.pointerId);
    $('node-size-preview').classList.add('resizing');
    $('node-size-state').textContent = '';
  });
  document.addEventListener('pointermove', event => {
    const drag = nodeSizeDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    // The template stays centered, so moving an edge changes both halves.
    const dx = 2 * (event.clientX - drag.x) / drag.scale;
    const dy = 2 * (event.clientY - drag.y) / drag.scale;
    nodeSizeDraft = {
      ...drag.size,
      width: Math.round(Math.max(120, Math.min(640, drag.size.width + (drag.edge.includes('e') ? dx : drag.edge.includes('w') ? -dx : 0)))),
      height: Math.round(Math.max(40, Math.min(480, drag.size.height + (drag.edge.includes('s') ? dy : drag.edge.includes('n') ? -dy : 0))))
    };
    renderNodeSizePreview();
  });
  function finishNodeSizeDrag(cancel = false) {
    const drag = nodeSizeDrag;
    if (!drag) return;
    nodeSizeDrag = null;
    if (cancel) nodeSizeDraft = drag.before;
    if (drag.handle.hasPointerCapture(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId);
    $('node-size-preview').classList.remove('resizing');
    renderNodeSizePreview();
  }
  document.addEventListener('pointerup', event => {
    if (nodeSizeDrag?.pointerId === event.pointerId) finishNodeSizeDrag();
  });
  for (const type of ['pointercancel', 'lostpointercapture']) $('node-size-preview').addEventListener(type, event => {
    if (nodeSizeDrag?.pointerId === event.pointerId) finishNodeSizeDrag(true);
  });
  window.addEventListener('blur', () => finishNodeSizeDrag(true));
  new ResizeObserver(() => {
    const stage = $('node-size-stage');
    if (`${stage.clientWidth}:${stage.clientHeight}` === nodeSizeStageBounds) return;
    finishNodeSizeDrag(true);
    renderNodeSizePreview();
  }).observe($('node-size-stage'));
  window.addEventListener('storage', event => {
    if (event.key !== nodeSizeKey && event.key !== null) return;
    if (interactions?.store.ready) {
      interactions.store.refresh().catch(error => showToast(error.message, {error:true}));
      return;
    }
    nodeSize = globalThis.ResearchInteractionStore.nodeSize(readLegacy(nodeSizeKey)) || {...defaultNodeStyle};
    redrawNodeSize();
    if ($('node-size-dialog').open) $('node-size-state').textContent = tr('另一窗口更新了尺寸；应用将使用本窗口的模板预览。');
  });
  function focusNode(id, behavior = 'smooth') {
    if (viewMode === 'outline') {
      $(`outline-node-${id}`)?.scrollIntoView({block: 'nearest'});
      return;
    }
    mapCamera.center(id,behavior);
  }
  function directionalNode(id, key) {
    if (!positions.has(id)) return id;
    const horizontal = layoutDirection === 'horizontal';
    const parentKey = horizontal ? 'ArrowUp' : 'ArrowLeft';
    const childKey = horizontal ? 'ArrowDown' : 'ArrowRight';
    const previousKey = horizontal ? 'ArrowLeft' : 'ArrowUp';
    const parent = byId.get(id)?.parent;
    if (key === parentKey) return positions.has(parent) ? parent : id;
    if (key === childKey) {
      const filtered = filterState();
      const child = shownChildren(id).find(target => filtered.allowed.has(target));
      if (!child) return id;
      if (!isOpen(id, filtered)) setBranchOpen(id, true, '.node-content');
      return positions.has(child) ? child : id;
    }
    if (id === rootId || id === branchFocus) return id;
    const siblings = (parent ? shownChildren(parent) : projectNodes
      .filter(node => !node.parent && node.id !== rootId).map(node => node.id))
      .filter(target => positions.has(target));
    return siblings[siblings.indexOf(id) + (key === previousKey ? -1 : 1)] || id;
  }
  for (const viewport of [$('map-viewport'),$('outline-viewport')]) viewport.addEventListener('keydown', event => {
    const control=event.target.closest('.node-content,.outline-item');
    if (nodeSort || projectSort || (!control && event.target!==viewport)) return;
    const id=control?.dataset.nodeId || selected;
    if (id!==selected) return;
    if (!control && !viewport.querySelector('[data-node-id="'+CSS.escape(id)+'"]')) return;
    interactions.clipboardKey(event,id);
  });
  $('map-viewport').addEventListener('keydown', event => {
    const branchKey = [']', '】'].includes(event.key) ? 'expand' : ['[', '【'].includes(event.key) ? 'collapse' : null;
    const zoomKey = event.ctrlKey && ['ArrowUp', 'ArrowDown'].includes(event.key);
    const recordsKey = event.key.toLowerCase() === 'r';
    if (!branchKey && !recordsKey && !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Delete'].includes(event.key)) return;
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || (event.ctrlKey && !zoomKey) || event.metaKey || event.shiftKey) return;
    if (!activeProject || nodeSort || interactions?.editingDetail() || document.querySelector('dialog:modal, .node-context-menu:not([hidden])')) return;
    const control = event.target.closest('.node-content');
    if (!control && event.target !== $('map-viewport')) return;
    if (zoomKey) {
      event.preventDefault(); event.stopPropagation();
      setZoom(zoom + (event.key === 'ArrowUp' ? .1 : -.1));
      return;
    }
    if (recordsKey) {
      const id = control?.dataset.nodeId || selected;
      if (event.repeat || !positions.has(id)) return;
      event.preventDefault(); event.stopPropagation();
      showNodeRecords(id);
      return;
    }
    const current = control?.dataset.nodeId || (positions.has(selected) ? selected : positions.keys().next().value);
    if (!positions.has(current)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Delete') {
      if (!event.repeat) interactions.deleteMapNode(current, document.activeElement);
      return;
    }
    if (branchKey) {
      if (event.repeat || !shownChildren(current).length) return;
      $('detail-panel').classList.remove('mobile-open');
      selectNode(current, {showFloatingDetail:false});
      const open = branchKey === 'expand';
      if (isOpen(current, filterState()) !== open) setBranchOpen(current, open, '.node-content');
      focusNode(current, 'instant');
      schedulePersist();
      return;
    }
    const next = directionalNode(current, event.key);
    $('detail-panel').classList.remove('mobile-open');
    selectNode(next, {showFloatingDetail:false});
    focusNode(next, 'instant');
    schedulePersist();
  });
  function nodeAnchor(id) {
    const card = document.querySelector(`.tree-card[data-node-id="${id}"]`);
    if (!card) return null;
    const rect = card.getBoundingClientRect();
    return {left: rect.left, top: rect.top};
  }
  function restoreAnchor(id, anchor) {
    if (!anchor) return;
    const card = document.querySelector(`.tree-card[data-node-id="${id}"]`);
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const viewport = $('map-viewport');
    viewport.scrollLeft += rect.left - anchor.left;
    viewport.scrollTop += rect.top - anchor.top;
  }
  function setBranchOpen(id, open, focusSelector = '.node-toggle') {
    clearTimeout(detailOpenTimer);
    const anchor = nodeAnchor(id);
    if (filterState().active) open ? filterCollapsed.delete(id) : filterCollapsed.add(id);
    else open ? expanded.add(id) : expanded.delete(id);
    if (viewMode === 'map') zoomMode = 'manual';
    renderGraph();
    if (viewMode === 'map') {
      restoreAnchor(id, anchor);
      document.querySelector(`${focusSelector}[data-node-id="${id}"]`)?.focus({preventScroll: true});
    } else if (focusSelector === '.node-content') focusNodeButton(id);
    else $(`outline-toggle-${id}`)?.focus({preventScroll: true});
    persist();
  }
  function selectNodeFromClick(event) {
    // Keep the clicked control available until the browser resolves a possible double click.
    if (mapCamera.suppressClick || performance.now() < orderClickUntil || event.detail > 1) return;
    selectNode(event.currentTarget.dataset.nodeId, {pointerClick:event.detail > 0});
  }
  function toggleNodeOnDoubleClick(event) {
    const content = event.target.closest('.node-content,.outline-item');
    if (!content || mapCamera.suppressClick || performance.now() < orderClickUntil) return;
    event.preventDefault(); clearTimeout(detailOpenTimer);
    const id = content.dataset.nodeId;
    if (!children.get(id).length) {
      if (window.innerWidth <= 1100 || document.body.classList.contains('map-fullscreen')) $('detail-panel').classList.add('mobile-open');
      return;
    }
    setBranchOpen(id, !isOpen(id, filterState()), '.node-content');
  }
  $('graph-nodes').addEventListener('dblclick', toggleNodeOnDoubleClick);
  $('outline-list').addEventListener('dblclick', toggleNodeOnDoubleClick);
  document.addEventListener('pointerdown', event => {
    if (!event.target.closest('#graph-nodes .node-content,#outline-list .outline-item')) clearTimeout(detailOpenTimer);
  }, true);
  function selectNode(id, {focus = false, pointerClick = false, showFloatingDetail = true, fromSearch = false} = {}) {
    deferredViews.delete(rootId);
    clearTimeout(detailOpenTimer);
    const anchor = nodeAnchor(id);
    if (viewMode === 'map') zoomMode = 'manual';
    selected = id;
    const counts = focus ? renderGraph() : null;
    if (!focus) {
      // Selection is immediate, but keep the clicked DOM and its position
      // stable until the browser has distinguished one click from two.
      $('graph-nodes').querySelectorAll('.tree-card').forEach(card => card.classList.toggle('selected', card.dataset.nodeId === id));
      document.querySelectorAll('#graph-lines path').forEach(path => path.classList.toggle('selected-edge', path.dataset.nodeId === id));
    }
    syncOutlineSelection();
    renderDetail({preserveView: true, counts}); persist();
    if (!focus && viewMode === 'map') restoreAnchor(id, anchor);
    if (!fromSearch) focusNodeButton(id);
    if (showFloatingDetail && pointerClick && (window.innerWidth <= 1100 || document.body.classList.contains('map-fullscreen'))) detailOpenTimer = setTimeout(() => {
      if (!activeProject || selected !== id) return;
      if (window.innerWidth <= 1100 || document.body.classList.contains('map-fullscreen')) $('detail-panel').classList.add('mobile-open');
    }, 500);
    else if (showFloatingDetail && (window.innerWidth <= 1100 || document.body.classList.contains('map-fullscreen'))) $('detail-panel').classList.add('mobile-open');
    if (focus) focusNode(id);
  }
  function jumpTo(id) {
    if (trashed.has(id)) { interactions.openTrash(); showToast(tr('该节点在回收站，恢复后可查看。')); return; }
    const owner = projectByNode.get(id);
    if (owner !== activeProject) openProject(owner);
    if (branchFocus && !inFocusedBranch(id)) clearBranchFocus(true);
    clearFilters(); ancestors(id).forEach(ancestor => expanded.add(ancestor));
    selectNode(id, {focus:true});
  }
  let recordMark=null;
  function clearRecordMark(fade=false){
    recordMark=null;
    for(const card of $('detail-content').querySelectorAll('.record-jump-target')){
      card.classList.remove('record-jump-flash');
      if(fade){
        card.classList.add('record-jump-leaving');
        setTimeout(()=>{if(card.classList.contains('record-jump-leaving'))card.classList.remove('record-jump-leaving','record-jump-target')},290);
      }else card.classList.remove('record-jump-leaving','record-jump-target');
    }
  }
  function renderRecordMark(){
    if(!recordMark)return;
    const content=$('detail-content');
    if(content.dataset.nodeId!==recordMark.node){recordMark=null;return}
    for(const card of content.querySelectorAll('.comment-record[data-record-id]')){
      if(!recordMark.ids.has(card.dataset.recordId))continue;
      card.classList.add('record-jump-target');
      if(recordMark.flashing)card.classList.add('record-jump-flash');
    }
  }
  function markRecordTarget(...items){
    clearRecordMark();
    const cards=items.filter(Boolean);
    if(!cards.length)return;
    const current=recordMark={node:$('detail-content').dataset.nodeId,ids:new Set(cards.map(c=>c.dataset.recordId)),flashing:true};
    renderRecordMark();
    setTimeout(()=>{
      if(recordMark!==current)return;
      current.flashing=false;
      $('detail-content').querySelectorAll('.record-jump-flash').forEach(c=>c.classList.remove('record-jump-flash'));
    },1680);
  }
  window.addEventListener('click',event=>{
    if(recordMark&&!event.composedPath().some(n=>n.matches?.('.record-jump-target,.dialogue-detail-pin,.dialogue-detail-action')))clearRecordMark(true);
  },true);
  function showNodeRecords(id, recordId = null, kind = 'request', unreadIds = null) {
    if(kind === 'note'){
      jumpTo(id);
      const content=$('detail-content'), notes=$('node-interactions');
      if(!notes || content.dataset.nodeId!==id || trashed.has(id))return;
      const card=notes.querySelector('[data-record-id="'+CSS.escape(recordId)+'"]');
      const target=card || notes;
      openDetailAncestors(target,content);
      if(card)card.open=true;
      target.querySelector('summary')?.focus({preventScroll:true});
      content.scrollTop=detailTargetTop(content,target);
      markRecordTarget(card);
      schedulePersist();
      return;
    }
    if (projectByNode.get(id) === activeProject && !trashed.has(id) && (!recordId || positions.has(id))) selectNode(id, {focus:!!recordId});
    else jumpTo(id);
    const content = $('detail-content');
    const records = $('node-ai-task-records');
    if (content.dataset.nodeId !== id || !records) return;
    openDetailAncestors(records, content);
    if(unreadIds){
      const fresh=[...records.querySelectorAll('[data-task-status="done"] .comment-record')].filter(card=>unreadIds.has(card.dataset.recordId));
      if(fresh.length){
        for(const card of fresh){openDetailAncestors(card,content);card.open=false;}
        fresh[0].querySelector(':scope > summary').focus({preventScroll:true});
        content.scrollTop=detailTargetTop(content,fresh[0]);
        markRecordTarget(...fresh);
        interactions.markOutputsRead(id,new Set(fresh.map(card=>card.dataset.recordId)));
        schedulePersist();
      }
      return;
    }
    const record = recordId ? records.querySelector(`[data-record-id="${CSS.escape(recordId)}"]`) : null;
    if (record) {
      openDetailAncestors(record,content);
      record.open = true;
    }
    (record?.querySelector(':scope > summary') || records).focus({preventScroll: true});
    content.scrollTop = detailTargetTop(content, record || records);
    markRecordTarget(record);
    if (!recordId || record) interactions.markOutputsRead(id, recordId);
    schedulePersist();
  }
  function section(title, id, open = true) {
    const wrapper = el(id ? 'details' : 'section', 'detail-section');
    const heading = el('h3', '', title);
    if (id) {
      wrapper.id = id; wrapper.open = open;
      const summary = el('summary'); summary.append(heading);
      wrapper.append(summary);
    } else wrapper.append(heading);
    return wrapper;
  }
  const detailTabs = [['body', '正文'], ['materials', '材料'], ['tasks', 'AI 任务']];
  function selectDetailTab(id, {focus = false, keepTabsInView = false} = {}) {
    const content = $('detail-content');
    const tabs = $('detail-tabs');
    const panel = $(`detail-panel-${id}`);
    if (!tabs || !panel) return;
    if (keepTabsInView && panel.hidden) {
      if (tabs.getBoundingClientRect().top <= content.getBoundingClientRect().top) {
        const previous = $(`detail-panel-${content.dataset.detailTab}`);
        content.scrollTop = previous.offsetTop - tabs.offsetHeight;
      }
    }
    content.dataset.detailTab = id;
    for (const [tab] of detailTabs) {
      const active = tab === id;
      const control = $(`detail-tab-${tab}`);
      control.tabIndex = active ? 0 : -1;
      control.setAttribute('aria-selected', String(active));
      $(`detail-panel-${tab}`).hidden = !active;
      if (active && focus) control.focus({preventScroll: true});
    }
  }
  function appendDetailTabs(content) {
    const tabs = el('div', 'detail-tabs');
    tabs.id = 'detail-tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', tr('节点详情'));
    const panels = {};
    for (const [id, key] of detailTabs) {
      const label = tr(key);
      const tab = button(label, 'detail-tab', () => {
        selectDetailTab(id, {focus: true, keepTabsInView: true});
        schedulePersist();
      });
      tab.id = `detail-tab-${id}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', `detail-panel-${id}`);
      const panel = el('div', 'detail-tab-panel');
      panel.id = `detail-panel-${id}`;
      panel.dataset.detailPanel = id;
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      panel.tabIndex = 0;
      tabs.append(tab);
      panels[id] = panel;
    }
    tabs.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const current = detailTabs.findIndex(([id]) => id === content.dataset.detailTab);
      let next;
      switch (event.key) {
        case 'ArrowLeft': next = current - 1; break;
        case 'ArrowRight': next = current + 1; break;
        case 'Home': next = 0; break;
        case 'End': next = detailTabs.length - 1; break;
        default: return;
      }
      event.preventDefault();
      const [id] = detailTabs[(next + detailTabs.length) % detailTabs.length];
      $(`detail-tab-${id}`).click();
    });
    content.append(tabs, ...Object.values(panels));
    selectDetailTab('body');
    return panels;
  }
  function detailTargetTop(content, target) {
    const tabs = $('detail-tabs');
    const gap = tabs && !tabs.contains(target) && target.closest('.detail-tab-panel') ? tabs.offsetHeight + 12 : 16;
    return content.scrollTop + target.getBoundingClientRect().top - content.getBoundingClientRect().top - gap;
  }
  function openDetailAncestors(target, content) {
    const panel = target.closest('[data-detail-panel]');
    if (panel?.hidden) selectDetailTab(panel.dataset.detailPanel);
    for (let parent = target.parentElement; parent && parent !== content; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
  }
  let citationHighlightTimer;
  function openSource(id) {
    const content = $('detail-content');
    const source = document.getElementById(`source-${id}`);
    if (source) {
      openDetailAncestors(source, content);
      content.querySelectorAll('.source-citation-target').forEach(item => item.classList.remove('source-citation-target'));
      source.classList.add('source-citation-target'); source.focus({preventScroll: true});
      clearTimeout(citationHighlightTimer);
      citationHighlightTimer = setTimeout(() => {
        content.querySelector('.source-citation-target')?.classList.remove('source-citation-target');
      }, 3000);
      content.scrollTo({top: detailTargetTop(content, source), behavior: 'smooth'});
      schedulePersist();
    }
  }
  function publishedSources(node) {
    return [...new Set([...node.source_ids, ...node.findings.flatMap(item => item.source_ids), ...node.next_actions.flatMap(item => item.source_ids)])].map(id => {
      const file=sources.get(id);
      if (!node.source_links) return file;
      const saved=node.source_links.find(link=>link.id===id);
      return file && saved && (file.tracking_id || id)===saved.tracking &&
        AtlasVersions.currentLocation(data,saved).path===file.path ? file : null;
    }).filter(Boolean);
  }
  function publishedRelatedFiles(node) {
    return publishedSources(node).filter(source => source.role !== 'background').map(({id, title, description = '', kind}) =>
      ({id, title, description, ...(kind === 'folder' ? {kind} : {})}));
  }
  function nodeSources(node) {
    const published = publishedSources(node);
    const background = published.filter(source => source.role === 'background');
    const original = new Map(published.filter(source => source.role !== 'background').map(source => [source.id, source]));
    if (!node.related_files) return [...original.values(), ...background];
    const related = node.related_files.flatMap((entry, editIndex) => {
      if (Object.hasOwn(entry, 'path')) {
        return [{...entry, manual: true, editIndex, href: globalThis.ResearchNodeEditor.relatedFileHref(entry.path, entry.kind)}];
      }
      const source = original.get(entry.id);
      return source ? [{...source, title: entry.title, description: entry.description, editIndex}] : [];
    });
    return [...related, ...background];
  }
  function explorerButton(file, ref, folder = false) {
    const label = folder ? tr('在资源管理器中打开') : tr('资源管理器打开');
    const reveal = button(label, 'source-open-button source-explorer', event => {
      if (event.isTrusted) interactions.locateFile(file, event.currentTarget, ref, folder);
    });
    const onWindows = /^win/i.test(navigator.userAgentData?.platform || navigator.platform);
    reveal.dataset.browserInput = 'Click the control in this tab. The user must grant directory access and confirm any Windows protocol prompt.';
    reveal.disabled = !onWindows || location.protocol !== 'file:' || file.protocol !== 'file:' ||
      Boolean(file.host) || !/^\/[a-z]:\//i.test(file.pathname);
    reveal.title = reveal.disabled ? tr`请在 Windows 上直接打开${tr.brand()} HTML，再定位本地${folder ? tr('文件夹') : tr('文件')}。`
      : folder ? tr('直接进入这个文件夹') : tr('打开所在文件夹并选中文件');
    return reveal;
  }
  function sourceActions(source) {
    const file = new URL(source.href, document.baseURI);
    // A different project can still cite a file in a recycled research directory.
    for (const item of data.project_trash || []) {
      if (item.folder_in_place) continue;
      const prefix=new URL('../'+encodeURIComponent(item.entry.directory)+'/',document.baseURI).href;
      if (file.href.toLowerCase().startsWith(prefix.toLowerCase())) {
        file.href=new URL('local/project-trash/'+item.id+'/'+file.href.slice(prefix.length),document.baseURI).href;
        break;
      }
    }
    const actions = el('div', 'source-open-actions');
    if (source.kind === 'folder') {
      actions.append(explorerButton(file, null, true));
      return actions;
    }
    const link = el('a', 'source-link source-open-button', tr('浏览器打开'));
    link.href = file.href;
    link.target = '_blank';
    link.rel = 'noopener';
    link.title = tr('在浏览器中打开原文件');
    link.dataset.browserInput = 'Click the control in this tab and verify that the material opens in a browser tab.';
    const origin = new URL(source.tracking_href || file.href, document.baseURI);
    const ref = source.manual ? 'manual:' + source.id : 'source:' + (source.tracking_id || source.id);
    // Keep the existing URL escaping; remove only the slash before a drive.
    const codeUrl = file.protocol === 'file:' && !file.host
      ? 'vscode://file/' + file.pathname.replace(/^\/(?=[a-z]:\/)/i, '') : null;
    const editorLink = el(codeUrl ? 'a' : 'button', 'source-open-button source-vscode', tr('VS Code 打开'));
    if (codeUrl) {
      editorLink.href = codeUrl;
      editorLink.dataset.browserInput = 'Click the control in this tab. The user must confirm any external application prompt for VS Code.';
      editorLink.title = tr('在 VS Code 中打开原文件');
    } else {
      editorLink.type = 'button'; editorLink.disabled = true;
      editorLink.title = tr`请从本机打开${tr.brand()} HTML，再用 VS Code 打开本地文件。`;
    }
    if (codeUrl && location.protocol === 'file:') {
      let opening = false;
      const openTracked = async (event, editor) => {
        if (event.defaultPrevented) return;
        if (!interactions?.store.ready || !interactions.store.overviewRoot) {
          const registered = data.projects.some(p=>p.state_path?.includes('/project-memory/') &&
            [p.directory,...(p.previous_directories || [])].some(name=>
              file.href.toLowerCase().startsWith(new URL('../'+encodeURIComponent(name)+'/',document.baseURI).href.toLowerCase())));
          if (registered) {
            event.preventDefault();
            showToast(tr('请先连接当前舰桥根目录。'),{error:true});
          }
          return;
        }
        event.preventDefault();
        if (opening) return;
        opening = true;
        const store = interactions.store, root = store.overviewRoot;
        let tab;
        // Reserve the tab while the gesture is live, just after dispatching
        // any required protocol. A cold start may outlast popup permission.
        const reserve = () => {
          if (editor || tab !== undefined) return;
          tab = window.open('about:blank', '_blank');
          if (tab) {
            tab.opener = null;
            tab.document.body.textContent = tr('正在核对材料位置…');
          }
        };
        try {
          // Resolve the original identity even if the last heartbeat is stale.
          if (root.launcher) reserve();
          if (!root.launcher || interactions.canTrackMaterial()) await store.checkBasic();
          if (!interactions.canTrackMaterial()) await store.requireBasic(root, reserve);
          if (root !== store.overviewRoot || !store.ready) throw Error(store.recoveryHint);
          reserve();
          if (!editor && !tab) throw new Error(tr('请允许此页在新标签中打开材料。'));
          if (tab?.closed) return;
          const resolved = await store.materialRequest(ref, origin.href);
          if (tab?.closed) return;
          if (root !== store.overviewRoot || !store.ready) throw Error(store.recoveryHint);
          link.href = resolved.href;
          editorLink.href = 'vscode://file/' + resolved.pathname.replace(/^\/(?=[a-z]:\/)/i, '');
          if (editor) location.href = editorLink.href;
          else tab.location.replace(resolved.href);
        } catch (error) { tab?.close(); showToast(error.message, {error:true}); }
        finally { opening = false; }
      };
      link.addEventListener('click', event => openTracked(event, false));
      editorLink.addEventListener('click', event => openTracked(event, true));
    }
    actions.append(link, editorLink);
    if (source.role !== 'background') actions.append(explorerButton(origin, ref));
    return actions;
  }
  function materialId(encoded) {
    try { return decodeURIComponent(encoded); } catch (_) { return null; }
  }
  function materialLinkText(text, node, labelFor = tr) {
    if (!/\[\[(?:材料|source):/.test(text)) return text;
    const numbers = new Map(nodeSources(node).map((file, index) => [file.id, index + 1]));
    return text.replace(materialLinkPattern, (token, encoded) => {
      const ids = encoded.split(',').map(materialId);
      if (ids.includes(null)) return token;
      const found = [...new Set(ids.map(id => numbers.get(id)).filter(Boolean))].sort((a, b) => a - b);
      return (found.length ? '[' + found.join(', ') + ']' : '') +
        (ids.some(id => !numbers.has(id)) ? labelFor('〔材料已移除〕') : '');
    });
  }
  function renderMaterialLinks(element, files, locate) {
    for (const child of [...element.childNodes]) {
      if (child.nodeType !== Node.TEXT_NODE || !/\[\[(?:材料|source):/.test(child.data)) continue;
      const fragment = document.createDocumentFragment();
      let end = 0;
      for (const match of child.data.matchAll(materialLinkPattern)) {
        const ids = match[1].split(',').map(materialId);
        if (ids.includes(null)) continue;
        fragment.append(child.data.slice(end, match.index), sourceReferences(ids, files, true, locate));
        if (ids.some(id => !files.has(id))) fragment.append(el('span', 'comment-help', tr('〔材料已移除〕')));
        end = match.index + match[0].length;
      }
      if (end) { fragment.append(child.data.slice(end)); child.replaceWith(fragment); }
    }
    return element;
  }
  function sourceReferences(ids, files, group = false, locate = openSource) {
    const refs = el('sup', 'source-references');
    const ordered = [...new Set(ids)].map(id => files.get(id)).filter(Boolean).sort((a, b) => a.number - b.number);
    const grouped = group && ordered.length > 1;
    if (grouped) refs.append('[');
    ordered.forEach((source, index) => {
      const {id, number} = source;
      if (grouped && index) refs.append(', ');
      const ref = button(grouped ? String(number) : `[${number}]`, 'source-inline', () => locate(id));
      ref.dataset.sourceId = id;
      ref.title = `[${number}] ${source.title}\n${source.path}`;
      ref.setAttribute('aria-label', tr`引用 [${number}]：${source.title}，定位${source.kind === 'folder' ? tr('文件夹') : tr('文件')}条目`);
      refs.append(ref);
    });
    if (grouped) refs.append(']');
    return refs;
  }
  const detailRows = 'details[id], details[data-record-id], details[data-comment-group], #node-ai-task-records details[data-record-section]';
  const detailKey = item => item.id ? 'id:'+item.id : item.dataset.recordId ? 'record:'+item.dataset.recordId :
    item.dataset.recordSection ? 'section:'+item.dataset.recordSection : 'group:'+item.dataset.commentGroup;
  const taskControls = ['summary','.dialogue-detail-pin','.agent-open-app','.comment-handoff','.comment-retry','.comment-edit','.queue-cancel','.comment-delete'];
  function captureDetailView(content, visibleFiles = null) {
    const top = content.scrollTop, left = content.scrollLeft;
    const open = new Map([...content.querySelectorAll(detailRows)].map(item => [detailKey(item), item.open]));
    const pending = content.pendingTasks;
    if (pending?.nodeId === content.dataset.nodeId) {
      // A page can render before either the directory or the dialogue index is ready.
      for (const [key, value] of pending.open) if (!open.has(key)) open.set(key, value);
    }
    const cards = [...content.querySelectorAll('.source-item')];
    const excerpts = cards.filter(card => card.querySelector('.source-excerpt')).map(card => {
      const excerpt = card.querySelector('.source-excerpt');
      return {id: card.id, top: excerpt.scrollTop, left: excerpt.scrollLeft};
    });
    const bounds = content.getBoundingClientRect();
    const anchor = cards.find(card => {
      if (visibleFiles && !visibleFiles.has(card.dataset.sourceId)) return false;
      const rect = card.getBoundingClientRect();
      return rect.bottom > bounds.top && rect.top < bounds.bottom;
    });
    const anchorOffset = anchor ? anchor.getBoundingClientRect().top - bounds.top : 0;
    const focused = document.activeElement;
    const focusCard = content.contains(focused) && focused.matches('.source-open-button') ? focused.closest('.source-item')?.id : null;
    const focusSelector = ['.source-explorer', '.source-vscode', '.source-link'].find(selector => focused.matches(selector));
    const focusSource = content.contains(focused) && focused.matches('.source-item') ? focused.id : null;
    const focusTaskRecords = content.contains(focused) && focused.id === 'node-ai-task-records';
    const focusTab = focused.closest('#detail-tabs') ? focused.id : null;
    const tasks = content.querySelector('#node-ai-task-records');
    let taskAnchor, taskFocus, revealedTasks;
    if (tasks && content.dataset.detailTab === 'tasks') {
      const owner = tasks.contains(focused) && focused.closest(detailRows+',.dialogue-empty');
      const control = owner && taskControls.find(selector => focused.matches(selector));
      if (control) taskFocus = {key:detailKey(owner),control,queue:focused.closest('[data-queue-key]')?.dataset.queueKey};
      else if (visibleFiles && owner && focused.dataset.searchKey && focused === searchTargets.get(currentHit?.key) &&
               focused.querySelector('mark.search-current'))
        taskFocus = {key:detailKey(owner),search:focused.dataset.searchKey};
      const visible = item => {
        const r = item?.getBoundingClientRect();
        return r?.height && r.bottom > bounds.top && r.top < bounds.bottom;
      };
      const hit = tasks.querySelector('.search-current');
      // During a redraw a receipt can move out of the provisional Other group.
      // Carry only targets the reader has not subsequently collapsed.
      if (visibleFiles) {
        const targets = [...tasks.querySelectorAll('.record-jump-target'), hit?.closest('.comment-record'),
          owner && focused.closest('.comment-record')];
        revealedTasks = targets.filter(card => card && !card.parentElement.closest('details:not([open])')).map(detailKey);
      }
      const row = (control && visible(focused) && owner) || (visible(hit) && hit.closest('.comment-record')) ||
        (top > 0 && [...tasks.querySelectorAll('.comment-record, .comment-group > summary')].find(visible)?.closest(detailRows));
      if (!control && !hit && pending?.nodeId === content.dataset.nodeId && pending.taskAnchor) taskAnchor = pending.taskAnchor;
      else if (row) taskAnchor = {key:detailKey(row),offset:row.getBoundingClientRect().top - bounds.top};
    }
    return {nodeId: content.dataset.nodeId, tab: content.dataset.detailTab, top, left, open:[...open], excerpts, taskAnchor, taskFocus, revealedTasks,
      anchorId: anchor?.id, anchorOffset, focusCard, focusSelector, focusSource, focusTaskRecords, focusTab};
  }
  function restoreDetailView(content, saved, restoreFocus = false) {
    const {tab, top, left, excerpts = [], anchorId, anchorOffset, focusCard, focusSelector, focusSource, focusTaskRecords, focusTab} = saved;
    selectDetailTab(tab || (anchorId || focusSource || focusCard ? 'materials' : focusTaskRecords ? 'tasks' : 'body'));
    const open = new Map(Array.isArray(saved.open) ? saved.open : []);
    const rows = new Map([...content.querySelectorAll(detailRows)].map(item => [detailKey(item), item]));
    const tasks = content.querySelector('#node-ai-task-records');
    delete content.pendingTasks;
    if (tasks && !tasks.dataset.loaded) {
      const waiting = [...open].filter(([key]) => /^(group:(scope|conversation):|section:receipt-|record:)/.test(key) &&
        (!rows.has(key) || tasks.contains(rows.get(key))));
      if (waiting.length) content.pendingTasks = {nodeId:saved.nodeId,open:waiting,taskAnchor:saved.taskAnchor};
    }
    // Restore disclosures before scroll offsets, otherwise the shorter layout clamps them.
    for (const [key, item] of rows) {
      if (!open.has(key) || item.open === open.get(key)) continue;
      if (open.get(key) && item.dataset.recordId) item.restoringOpen = true;
      item.open = open.get(key);
    }
    if (restoreFocus && tasks && tab === 'tasks') {
      for (const key of saved.revealedTasks || []) {
        const card = rows.get(key);
        if (card && tasks.contains(card)) openDetailAncestors(card, content);
      }
    }
    excerpts.forEach(saved => {
      const excerpt = document.getElementById(saved.id)?.querySelector('.source-excerpt');
      if (excerpt) { excerpt.scrollTop = saved.top; excerpt.scrollLeft = saved.left; }
    });
    content.scrollTop = top; content.scrollLeft = left;
    const restoredAnchor = anchorId && document.getElementById(anchorId);
    // Notes above the source may grow or shrink during the same refresh.
    if (restoredAnchor?.getClientRects().length) content.scrollTop += restoredAnchor.getBoundingClientRect().top - content.getBoundingClientRect().top - anchorOffset;
    if (tab === 'tasks' && tasks) {
      // Empty project headings may gain their first task during a redraw.
      for (const item of tasks.querySelectorAll('.dialogue-empty')) rows.set(detailKey(item),item);
      const row = rows.get(saved.taskAnchor?.key);
      if (row && tasks.contains(row) && row.getClientRects().length && Number.isFinite(saved.taskAnchor.offset))
        content.scrollTop += row.getBoundingClientRect().top - content.getBoundingClientRect().top - saved.taskAnchor.offset;
      const owner = rows.get(saved.taskFocus?.key);
      const control = saved.taskFocus?.control;
      if (restoreFocus && owner && tasks.contains(owner) && document.activeElement === document.body) {
        if (taskControls.includes(control)) {
          const next=owner.querySelector(control);
          const match=next && !next.disabled && next.closest('[data-queue-key]')?.dataset.queueKey===saved.taskFocus.queue;
          (match ? next : owner.querySelector('summary'))?.focus({preventScroll:true});
        } else if (saved.taskFocus.search && saved.taskFocus.search === currentHit?.key) {
          const target = searchTargets.get(currentHit.key);
          if (target && owner.contains(target) && target.querySelector('mark.search-current')?.getClientRects().length) {
            target.tabIndex = -1;
            target.focus({preventScroll:true});
          }
        }
      }
    }
    if (restoreFocus && focusCard) document.getElementById(focusCard)?.querySelector(focusSelector)?.focus({preventScroll: true});
    if (restoreFocus && focusSource) document.getElementById(focusSource)?.focus({preventScroll: true});
    if (restoreFocus && focusTaskRecords) content.querySelector('#node-ai-task-records')?.focus({preventScroll: true});
    if (restoreFocus && focusTab) $(focusTab)?.focus({preventScroll: true});
  }
  // The official example supplies only text renderers and its own reference map.
  function appendDetailBody(node, bodyPanel, {section, editValues, changePersonalFinding, proseField, personalField,
      searchField, sourceReferences, filesById, renderProcessFlow}) {
    const points = node.findings.filter(finding => finding.section === 'points');
    const directions = node.findings.filter(finding => finding.section === 'direction');
    const history = node.findings.filter(finding => finding.section === 'history');
    const otherFindings = node.findings.filter(finding => !['direction', 'points', 'history'].includes(finding.section));
    if (editValues || node.question.trim() || directions.length) {
      const question = section(tr('研究方向'), 'detail-direction');
      if (editValues || node.question.trim()) question.append(personalField(el('p', '', node.question), 'question', tr('点击填写研究方向')));
      if (directions.length) question.append(findingList(directions, true));
      bodyPanel.append(question);
    }
    const pendingStatuses = new Set(['OPEN', 'QUESTIONED', 'UNKNOWN', 'CONFLICT', 'INVALIDATED']);
    const results = otherFindings.filter(finding => finding.status === 'VERIFIED');
    const provisional = otherFindings.filter(finding => finding.status === 'WORKING');
    const pending = otherFindings.filter(finding => pendingStatuses.has(finding.status));
    const notes = otherFindings.filter(finding => finding.status == null || finding.status === 'LOCKED');
    function findingBody(target, finding) {
      const index = node.findings.indexOf(finding);
      if (finding.title) target.append(proseField(el('strong', 'finding-title', finding.title), 'finding-title-' + index), document.createTextNode('\n'));
      target.append(proseField(el('span', 'finding-body', finding.text), 'finding-' + index), sourceReferences(finding.source_ids, filesById));
    }
    function findingList(items, bullets = false) {
      const list = el(bullets ? 'ul' : 'div', bullets ? 'direction-list' : 'findings');
      items.forEach(finding => {
        const row = el(bullets ? 'li' : 'article', 'finding');
        const text = el('p');
        findingBody(text, finding);
        row.append(badge(evidenceStatus(finding.status)), text);
        list.append(row);
      });
      return list;
    }
    function findingsWithPersonal(title, id, published, kind, open = true) {
      const personal = node.personal_findings ?? [];
      const items = personal.filter(item => item.section === kind);
      if (!editValues && !published.length && !items.length) return;
      const group = section(title, id, open);
      if (kind === 'history') group.classList.add('research-history');
      const list = findingList(published);
      for (const finding of items) {
        const index = personal.indexOf(finding);
        const row = el('article', 'finding');
        const text = el('p');
        if (editValues || finding.title.trim()) {
          text.append(personalField(el('strong', 'finding-title', finding.title), 'personal-finding-title-' + index, tr('点击填写小标题')));
        }
        if (editValues || finding.text.trim()) {
          text.append(personalField(el('span', 'finding-body', finding.text), 'personal-finding-' + index, tr('点击填写正文')));
        }
        row.append(el('span', 'evidence-type', tr('个人记录')), text);
        if (editValues) row.append(button(tr('移除'), 'toolbar-button remove-personal-finding', () => changePersonalFinding(kind, index)));
        list.append(row);
      }
      if (list.childElementCount) group.append(list);
      if (editValues) {
        group.append(button(kind === 'result' ? tr('＋ 添加结果') : tr('＋ 添加历程'), 'toolbar-button add-personal-finding', () => changePersonalFinding(kind)));
      }
      bodyPanel.append(group);
    }
    findingsWithPersonal(tr('已有结果'), 'detail-findings', results, 'result');
    const progressText = node.progress?.trim();
    const hasProgress = progressText || provisional.length;
    const showProgress = editValues || hasProgress;
    const progress = section(showProgress ? tr('当前进程') : tr('下一步'), 'detail-progress-section');
    if (editValues || progressText) progress.append(personalField(el('p', 'detail-progress', progressText), 'progress', tr('点击填写当前进程')));
    if (provisional.length) progress.append(findingList(provisional));
    const personalStep = node.personal_next_step?.trim();
    const showPersonalStep = personalStep || (editValues && !node.next_actions.length);
    const next = showProgress ? section(tr('下一步'), 'detail-next-steps') : progress;
    if (node.next_actions.length) {
      const list = el('ol', 'action-list');
      node.next_actions.forEach((action, index) => {
        const item = el('li');
        item.append(proseField(el('span', '', action.text), 'action-' + index), sourceReferences(action.source_ids, filesById), el('span', `action-origin${action.origin === 'source' ? ' from-source' : ''}`, action.origin === 'source' ? tr('来源记录') : tr('整理建议')));
        list.append(item);
      });
      next.append(list);
    }
    if (showPersonalStep) {
      next.append(personalField(el('p', '', node.personal_next_step ?? ''), 'personal_next_step', tr('点击填写下一步')));
    }
    if (showProgress && next.childElementCount > 1) {
      next.classList.add('detail-next-steps');
      progress.append(next);
    }
    if (showProgress || node.next_actions.length || personalStep) bodyPanel.append(progress);
    // Every node starts with its available direction, results and progress.
    // Dedicated flow/point presentations follow without changing their content.
    if (node.process_flow) {
      const flow = renderProcessFlow(node.process_flow, 'detail-process-flow');
      searchField(flow.querySelector('h3'), 'flow-title');
      proseField(flow.querySelector('.process-caption'), 'flow-caption');
      flow.querySelectorAll('.process-step').forEach((step, index) => {
        searchField(step.querySelector('strong'), 'flow-' + index + '-title');
        searchField(step.querySelector('.process-actor'), 'flow-' + index + '-actor');
        proseField(step.querySelector('p'), 'flow-' + index + '-text');
      });
      bodyPanel.append(flow);
    }
    if (points.length) {
      const explanation = section(tr('要点'), 'detail-points');
      const list = el('ul', 'point-list');
      points.forEach(finding => {
        const item = el('li');
        findingBody(item, finding);
        list.append(item);
      });
      explanation.append(list);
      bodyPanel.append(explanation);
    }
    findingsWithPersonal(tr('研究历程'), 'research-history', history, 'history', false);
    if (pending.length) {
      const issues = section(tr('问题'), 'detail-issues');
      issues.append(findingList(pending));
      bodyPanel.append(issues);
    }
    if (node.boundaries.length) {
      const boundaries = section(tr('局限与边界'), 'detail-boundaries');
      const list = el('ul', 'boundary-list');
      node.boundaries.forEach((text, index) => list.append(proseField(el('li', '', text), 'boundary-' + index)));
      boundaries.append(list);
      bodyPanel.append(boundaries);
    }
    if (notes.length) {
      const explanation = section(tr('相关说明'), 'detail-notes');
      explanation.append(findingList(notes));
      bodyPanel.append(explanation);
    }
  }
  function renderDetail({preserveView = false, editValues = null, changePersonalFinding = null, appendFiles = null, counts = null} = {}) {
    if (interactions?.keepDetail(selected) && !editValues && !appendFiles) return;
    const node = editValues ? {...byId.get(selected), ...editValues} : byId.get(selected);
    const projectDirectory = data.projects.find(project => project.root_id === rootId)?.directory;
    const proseField = (element, key) => searchField(editValues ? element : renderMaterialLinks(globalThis.ResearchImages.renderText(element, projectDirectory, projectByNode.get(node.id) || rootId), filesById), key);
    const materialNode = appendFiles ? {...node, related_files: appendFiles.files} : node;
    const files = nodeSources(materialNode).map((source, index) => ({...source, number: index + 1}));
    const filesById = new Map(files.map(source => [source.id, source]));
    const content = $('detail-content');
    function personalField(element, key, placeholder) {
      if (editValues) element.dataset.placeholder = placeholder;
      return proseField(element, key);
    }
    const savedView = preserveView && content.dataset.nodeId === selected ? captureDetailView(content, filesById) : null;
    const highlightedCitation = savedView && content.querySelector('.source-citation-target')?.id;
    content.replaceChildren();
    content.dataset.nodeId = selected;
    const breadcrumbs = el('div', 'detail-breadcrumb');
    const path = ancestors(selected);
    if (path[0] !== rootId) {
      breadcrumbs.append(button(byId.get(rootId).title, 'breadcrumb-button', () => jumpTo(rootId)), el('span', '', tr('/ 未归类')));
      if (path.length > 1) breadcrumbs.append(el('span', '', '/'));
    }
    path.slice(0, -1).forEach((id, index) => {
      if (index) breadcrumbs.append(el('span', '', '/'));
      breadcrumbs.append(button(byId.get(id).title, 'breadcrumb-button', () => jumpTo(id)));
    });
    if (!breadcrumbs.childElementCount) breadcrumbs.append(el('span', '', tr('当前项目 / 脑图全貌')));
    content.append(breadcrumbs, searchField(el('h2', 'detail-title', node.title), 'title'), proseField(el('p', 'detail-summary', node.intro ?? node.summary), node.intro != null ? 'intro' : 'summary'));
    if (node.reference_to) {
      const notice = el('div', 'reference-notice');
      notice.append(el('span', 'reference-badge', tr('引用')), el('span', '', tr('与原节点共用内容、笔记和内容确认。')));
      const locate = button(tr('定位原节点'), 'toolbar-button locate-original', () => jumpTo(node.reference_to));
      locate.disabled = trashed.has(node.reference_to);
      notice.append(locate, el('small', 'reference-path', ancestors(node.reference_to).map(id => byId.get(id).title).join(' / ')));
      if (locate.disabled) notice.append(el('span', '', tr('原节点已在回收站，恢复后可定位；共用内容仍保留。')));
      content.append(notice);
    }
    const changeCount = (counts || branchChangeCounts()).get(selected);
    if (changeCount) content.append(button(tr`△ 此分支涉及 ${changeCount} 处变更，查看前后对照`, 'detail-review-notice', () => showReview({scopeId: node.id})));
    const tags = el('div', 'detail-tags');
    const labels = nodeStatuses(node);
    if (interactions) {
      if (!labels.length) tags.append(interactions.workControl(node));
      for (const label of labels) tags.append(interactions.workControl(node, label));
    }
    tags.append(searchField(el('span', 'evidence-type', node._custom && !editValues && node.evidence_type === '用户创建的节点' ? tr(node.evidence_type) : node.evidence_type), 'evidence_type'));
    content.append(tags);
    const {body: bodyPanel, materials, tasks} = appendDetailTabs(content);
    if (interactions) {
      bodyPanel.append(interactions.notesSection(node));
      tasks.append(interactions.taskSection(node));
    }
    appendDetailBody(node, bodyPanel, {section, editValues, changePersonalFinding, proseField, personalField,
      searchField, sourceReferences, filesById, renderProcessFlow});
    if (node.reference_links?.length) {
      const references = section(tr('参考链接'), 'detail-reference-links');
      for (const reference of node.reference_links) {
        const link = el('a', 'related-link external-reference', reference.title + ' ↗');
        searchField(link, 'reference-' + node.reference_links.indexOf(reference));
        link.href = reference.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = reference.url;
        references.append(link);
      }
      bodyPanel.append(references);
    }
    const sourceSection = el('div');
    sourceSection.id = 'detail-sources';
    sourceSection.tabIndex = -1;
    sourceSection.setAttribute('role', 'group');
    sourceSection.setAttribute('aria-label', tr('相关文件'));
    const sourceList = el('ol', 'source-bibliography');
    files.filter(source => source.role !== 'background').forEach(source => {
      const {id, number, editIndex} = source;
      const card = el('li', 'source-card source-item');
      card.id = `source-${id}`;
      card.dataset.sourceId = id; card.dataset.citationNumber = number; card.tabIndex = -1;
      const editing = editValues || (appendFiles && editIndex >= appendFiles.start);
      const editable = (element, field) => editing ? searchField(element, `related-file-${editIndex}-${field}`) : element;
      const title = el('div', 'source-entry-title');
      if (source.kind === 'folder') card.dataset.kind = 'folder';
      title.append(el('span', 'source-number', `[${number}]`), editable(el('span', 'source-entry-name', source.title), 'title'));
      if (!editing) reader?.decorate(title.lastElementChild,source,projectByNode.get(node.id) || rootId,node.id);
      if (source.kind === 'folder') title.append(el('span', 'source-kind', tr('文件夹')));
      const body = el('div', 'source-body');
      if (source.description || editing) body.append(editable(el('p', 'source-description', source.description), 'description'));
      const path = el('span', 'source-path', source.path);
      body.append(source.manual ? editable(path, 'path') : path);
      if (source.href && !(source.manual && editing)) body.append(sourceActions(source));
      if (source.kind !== 'folder' && !source.manual && source.excerpt) {
        const excerpt = el('details', 'source-preview'); excerpt.id = `excerpt-${id}`;
        excerpt.append(el('summary', '', tr('查看原文节选')), el('div', 'excerpt-label', tr`来源记录：${source.document_date || tr('日期未明确')}${source.excerpt_start ? tr` · 第 ${source.excerpt_start}–${source.excerpt_end} 行` : ''}${source.excerpt_truncated ? tr(' · 节选') : ''}`), el('pre', 'source-excerpt', source.excerpt));
        body.append(excerpt);
      }
      card.append(title, body);
      sourceList.append(card);
    });
    sourceSection.append(sourceList);
    if (sourceList.childElementCount || editValues) {
      if (!sourceList.childElementCount) sourceSection.append(el('p', 'comment-help', tr('右键可添加文件、网址或文件夹。')));
      materials.append(sourceSection);
    } else {
      materials.append(el('p', 'comment-help', tr('暂无材料。右键可添加文件、网址或文件夹。')));
    }
    const linkedNodes = node.related_ids.filter(id=>byId.has(id));
    if (linkedNodes.length || editValues) {
      const related = section(tr('关联节点'), 'detail-related');
      const add = interactions.detailAddButton(tr('添加关联节点'), 'add-related-node', event => {
        event.preventDefault();
        interactions.changeRelatedNode(node.id);
      });
      add.setAttribute('aria-haspopup', 'dialog');
      related.querySelector('summary').append(add);
      if (!linkedNodes.length) related.append(el('p', 'related-empty', tr('点击 ＋ 选择要关联的节点。')));
      linkedNodes.forEach(id => {
        const crossProject = projectByNode.get(id) !== activeProject;
        const link = button(`${crossProject ? tr('切换脑图 · ') : ''}${byId.get(id).title}  ↗`, 'related-link', async () => {
          if (!editValues || await interactions.finishDetail()) jumpTo(id);
        });
        link.dataset.relatedId = id;
        related.append(link);
      });
      bodyPanel.append(related);
    }
    const metadata = section(tr('记录信息'), 'detail-record-info', false);
    metadata.classList.add('detail-record-info');
    metadata.append(el('p', 'status-note', node._custom && !editValues && node.status_note === '用户自行记录的想法；未设置研究状态。' ? tr(node.status_note) : node.status_note));
    const dates = el('div', 'detail-dates');
    if (node._custom) dates.append(el('span', '', tr`创建时间：${new Date(node._createdAt).toLocaleString('zh-CN', {hour12: false})}`));
    else dates.append(el('span', '', tr`来源核对：${node.last_reviewed} · 核对记录与入口，未重新计算`), el('span', '', tr`来源记录日期：${node.source_date || tr('未明确标注')}`));
    metadata.append(dates);
    bodyPanel.append(metadata, button(tr('复制接续说明'), 'copy-button', () => copyHandoff(node)));
    const background = files.filter(source => source.role === 'background');
    if (background.length) {
      const group = section(tr('AI 背景资料'), 'background-files', false);
      group.classList.add('background-files');
      const list = el('ul', 'background-file-list');
      background.forEach(source => {
        const row = el('li', 'background-source source-item');
        row.id = `source-${source.id}`; row.dataset.sourceId = source.id; row.dataset.citationNumber = source.number; row.tabIndex = -1;
        const title = el('span', 'background-source-title');
        title.append(el('span', 'source-number', `[${source.number}]`), ' ', el('span','source-entry-name',source.title));
        if (!editValues) reader?.decorate(title.lastElementChild,source,projectByNode.get(node.id) || rootId,node.id);
        if (source.kind === 'folder') title.append(el('span', 'source-kind', tr('文件夹')));
        row.append(title, el('span', 'source-path', source.path), sourceActions(source));
        list.append(row);
      });
      group.append(list); materials.append(group);
    }
    renderSearchMatches(node, content);
    interactions?.mountDetailEditor(node);
    if (savedView) restoreDetailView(content, savedView, true); else content.scrollTop = 0;
    if (highlightedCitation) $(highlightedCitation)?.classList.add('source-citation-target');
    renderRecordMark();
  }
  function nodeAddress(id, unfiled = '未归类') {
    const path = ancestors(id), project = projectByNode.get(id);
    if (!path.length || !byId.has(project) || trashed.has(id)) return [];
    const parts = path.map(key => ({id: key, title: byId.get(key).title}));
    if (path[0] !== project) parts.unshift({id: project, title: byId.get(project).title}, {title: unfiled});
    return parts;
  }
  function assistantNode(id) {
    if (typeof id !== 'string' || !id.trim()) throw new Error(tr('请提供节点 ID、完整名称或路径。'));
    if (byId.has(id) && !trashed.has(id)) return byId.get(id);
    const name = id.trim().toLocaleLowerCase();
    const matches = [...byId.values()].filter(node => !trashed.has(node.id) && (
      node.title.toLocaleLowerCase() === name ||
      nodeAddress(node.id).map(part => part.title).join(' / ').toLocaleLowerCase() === name ||
      nodeAddress(node.id, 'Uncategorized').map(part => part.title).join(' / ').toLocaleLowerCase() === name
    ));
    if (matches.length === 1) return matches[0];
    if (matches.length) {
      const choices = matches.slice(0, 6).map(node => tr`${assistantNodeInfo(node).path}（${node.id}）`).join(tr('；'));
      throw new Error(tr`有 ${matches.length} 个同名节点，请用节点 ID 或完整路径。候选：${choices}`);
    }
    throw new Error(tr('节点不存在或已移入回收站。请重新查询。'));
  }
  function assistantNodeInfo(node) {
    return {
      id: node.id, title: node.title, project: projectByNode.get(node.id),
      path: nodeAddress(node.id, 'Uncategorized').map(part => part.title).join(' / '),
      parent: node.parent ?? null, work_tags: ResearchWorkStatus.tagsOf(node),
      tags: nodeStatuses(node), node_tags: nodeStatuses(node), reference_to: node.reference_to, custom: Boolean(node._custom)
    };
  }
  function findAssistantNodes({query: text, tag, project}) {
    const needle = typeof text === 'string' ? text.trim().toLocaleLowerCase() : '';
    const wanted = typeof tag === 'string' ? tag.trim().replace(/^\[|\]$/g, '').toUpperCase() : '';
    return [...byId.values()].filter(node => !trashed.has(node.id)).flatMap(node => {
      if (project && projectByNode.get(node.id) !== project) return [];
      if (wanted && !nodeStatuses(node).includes(wanted)) return [];
      const matches = needle ? searchEntries(node, aiLabel).filter(entry => entry.text.toLocaleLowerCase().includes(needle)) : [];
      if (needle && !matches.length && !node.id.toLocaleLowerCase().includes(needle)) return [];
      return [{...assistantNodeInfo(node), matches: needle ? [...new Set(matches.map(entry => entry.label))] : undefined}];
    });
  }
  function readAssistantNode(id) {
    const node = assistantNode(id);
    const sourceId = references.identity(node.id);
    const owner = projects.find(project => project.root_id === projectByNode.get(sourceId));
    const unpublishedInBase = owner?.base_revision && !node._custom &&
      !acceptedTrees.get(owner.root_id).some(n => n.id === sourceId);
    return {
      ...assistantNodeInfo(node), source_node_id: sourceId,
      publication: node._custom ? `interactions/custom-nodes/${sourceId}.json` :
        unpublishedInBase ? `interactions/project-updates/${owner.root_id}.json` : owner?.base_snapshot_path || (owner?.overview_path && '../' + owner.overview_path),
      base_snapshot_path: node._custom || unpublishedInBase ? undefined : owner?.base_snapshot_path,
      personal_edit: interactions.assistantEditPath(node.id),
      sections: searchEntries(node, aiLabel), status_note: node._custom ? aiLabel(node.status_note) : node.status_note, source_date: node.source_date, last_reviewed: node.last_reviewed,
      findings: node.findings, personal_findings: node.personal_findings, next_actions: node.next_actions,
      related_nodes: node.related_ids.filter(related => byId.has(related) && !trashed.has(related)).map(related => assistantNodeInfo(byId.get(related))),
      sources: nodeSources(node).map(({id, kind, title, description, path, href, role, excerpt_lines, document_date, reviewed_at}) => ({
        id, kind, title, description, path, url: href ? new URL(href, document.baseURI).href : undefined,
        role, excerpt_lines, document_date, reviewed_at
      }))
    };
  }
  function taskReview(id) {
    if (applyingHistoryChange || workspaceWrites) throw new Error(tr('正在保存改动，请等状态更新后再提交 AI 任务。'));
    const project = projectByNode.get(id);
    return {
      initial_structure_confirmed: reviewStates.get(project).confirmed,
      pending_changes: affectedChanges(id, project).map(change => ({
        id: change.id, title: change.after?.title || change.before?.title || change.id, types: change.types.map(aiLabel)
      }))
    };
  }
  async function copyNodeAddress(id, remember) {
    const path = nodeAddress(id);
    if (!path.length) return;
    const text = path.map(part => part.title).join(' / ');
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); copied = true; }
    } catch (_) { /* Try the local-file-compatible copy operation below. */ }
    if (!copied) {
      const focus = document.activeElement, input = el('textarea');
      input.value = text; input.readOnly = true; input.style.position = 'fixed'; input.style.left = '-9999px';
      document.body.append(input);
      try { input.select(); copied = document.execCommand('copy'); } catch (_) { /* Offer manual copy. */ }
      finally { input.remove(); focus?.focus({preventScroll: true}); }
    }
    if (copied) { remember(id); showToast(tr('已复制节点')); return; }
    clearTimeout(toastTimer); $('toast').hidden = true;
    let dialog = $('node-address-dialog');
    if (!dialog) {
      dialog = el('dialog', 'comment-dialog'); dialog.id = 'node-address-dialog';
      dialog.setAttribute('aria-label', tr('复制节点地址'));
      const header = el('div', 'comment-dialog-header'), body = el('div', 'dialog-body');
      header.append(el('h2', '', tr('复制节点地址')));
      body.append(el('p', '', tr('浏览器未允许自动复制，地址已选中，请按 Ctrl+C 或使用系统复制。')));
      const input = el('textarea', 'comment-body'); input.readOnly = true;
      input.setAttribute('aria-label', tr('节点地址')); body.append(input);
      dialog.append(header, body); document.body.append(dialog); globalThis.ResearchDismiss.bind(dialog);
    }
    const input = dialog.querySelector('textarea'); input.value = text;
    // Only this fallback field knows which entry its selected path represents.
    input.oncopy = event => {
      if (event.isTrusted && input.selectionStart === 0 && input.selectionEnd === text.length) remember(id);
    };
    if (!dialog.open) dialog.showModal();
    input.focus(); input.select();
  }
  async function copyHandoff(node) {
    const points = node.findings.filter(item => item.section === 'points');
    const directions = node.findings.filter(item => item.section === 'direction');
    const history = node.findings.filter(item => item.section === 'history');
    const otherFindings = node.findings.filter(item => !['direction', 'points', 'history'].includes(item.section));
    const pendingStatuses = new Set(['OPEN', 'QUESTIONED', 'UNKNOWN', 'CONFLICT', 'INVALIDATED']);
    const results = otherFindings.filter(item => item.status === 'VERIFIED');
    const provisional = otherFindings.filter(item => item.status === 'WORKING');
    const questions = otherFindings.filter(item => pendingStatuses.has(item.status));
    const files = nodeSources(node);
    const sourceNumbers = new Map(files.map((source, index) => [source.id, index + 1]));
    const citations = ids => [...new Set(ids)].filter(id => sourceNumbers.has(id)).sort((a, b) => sourceNumbers.get(a) - sourceNumbers.get(b)).map(id => `[${sourceNumbers.get(id)}]`).join('');
    const wording = item => (item.title ? item.title + ': ' : '') + item.text;
    const lines = items => items.map(item => `- ${evidencePrefix(item.status)}${wording(item)}${citations(item.source_ids)}`);
    const personalLines = kind => (node.personal_findings ?? []).filter(item => item.section === kind).map(item => `- ${wording(item)} (personal record)`);
    const resultLines = [...lines(results), ...personalLines('result')];
    const historyLines = [...lines(history), ...personalLines('history')];
    const nextLines = node.next_actions.map(item => `- ${item.text}${citations(item.source_ids)} (${item.origin === 'source' ? 'source record' : 'suggestion'})`);
    if (node.personal_next_step) nextLines.push(`- ${node.personal_next_step} (personal record)`);
    const fileLine = source => `[${sourceNumbers.get(source.id)}] ${source.kind === 'folder' ? 'Folder · ' : ''}${source.title} — ${source.path}`;
    const relatedFiles = files.filter(source => source.role !== 'background');
    const backgroundFiles = files.filter(source => source.role === 'background');
    const progressLines = [
      ...(node.progress || provisional.length ? [`Current progress: ${node.progress || ''}`, ...lines(provisional)] : []),
      ...(nextLines.length ? ['Next steps:', ...nextLines] : [])
    ];
    const labels = nodeStatuses(node);
    const text = materialLinkText([`Research node: ${node.title}`, `Description: ${node.intro ?? node.summary}`,
      ...(labels.length ? [`Tags: ${labels.map(tag => `[${tag}]`).join(' ')}`] : []),
      ...(node.question.trim() || directions.length ? ['Research direction:', ...(node.question.trim() ? [node.question] : []), ...lines(directions)] : []),
      ...(resultLines.length ? ['Results:', ...resultLines] : []),
      ...progressLines,
      ...(node.process_flow ? [node.process_flow.title + ': ', ...node.process_flow.steps.map((step, index) => `${index + 1}. ${step.title} (${step.actor}): ${step.text}`), node.process_flow.caption] : []),
      ...(points.length ? ['Key points:', ...points.map(item => `- ${wording(item)}${citations(item.source_ids)}`)] : []),
      ...(historyLines.length ? ['Research history:', ...historyLines] : []),
      ...(questions.length ? ['Questions:', ...lines(questions)] : []),
      ...(node.boundaries.length ? ['Limitations and boundaries:', ...node.boundaries] : []),
      ...otherFindings.filter(item => item.status == null || item.status === 'LOCKED').map(item => `Note: ${wording(item)}${citations(item.source_ids)}`),
      ...(node.reference_links?.length ? ['Reference links:', ...node.reference_links.map(link => `${link.title}: ${link.url}`)] : []),
      ...(relatedFiles.length ? ['Related files:', ...relatedFiles.map(fileLine)] : []),
      ...(backgroundFiles.length ? ['Background materials:', ...backgroundFiles.map(fileLine)] : []),
      node._custom ? 'User-created node. No scientific verification recorded.' : `Source review date: ${node.last_reviewed}. Research Helm did not recalculate scientific results.`,
      'This node is background only. It grants no permission to act.', globalThis.ResearchNodeAgent.replyGuide].join('\n'), node, aiLabel);
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
      else {
        const input = el('textarea'); input.value = text; input.style.position = 'fixed'; input.style.left = '-9999px';
        document.body.append(input); input.select(); const copied = document.execCommand('copy'); input.remove();
        if (!copied) throw new Error('copy unavailable');
      }
      showToast(tr('已复制当前节点内容与材料入口'));
    } catch (_) { showToast(tr('浏览器未允许复制，请从详情中选取文字。')); }
  }
  let toastTimer;
  function showToast(message, {error = false, origin = null, renderFeedback = null} = {}) {
    const dialog = document.activeElement?.closest('dialog:modal') || [...document.querySelectorAll('dialog:modal')].at(-1);
    if (origin) {
      globalThis.ResearchDismiss.showNotice(message, origin, error);
      if (!error || !dialog) return;
    }
    clearTimeout(toastTimer);
    if (dialog) {
      $('toast').hidden = true;
      let feedback = dialog.querySelector('.dialog-feedback');
      if (!feedback) { feedback = el('p', 'dialog-feedback'); dialog.append(feedback); }
      feedback.setAttribute('role', error ? 'alert' : 'status'); feedback.dataset.state = error ? 'error' : 'success';
      if (renderFeedback) renderFeedback(feedback); else feedback.textContent = message;
      feedback.hidden = false;
      return;
    }
    if (renderFeedback) renderFeedback($('toast')); else $('toast').textContent = message;
    $('toast').hidden = false;
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, error ? 8000 : 3500);
  }
  function sortedFilterKeys() {
    const keys = Object.keys(statusInfo);
    if(keys.includes('OPEN') && keys.includes('VERIFIED')){
      keys.splice(keys.indexOf('VERIFIED'),1);
      keys.splice(keys.indexOf('OPEN')+1,0,'VERIFIED');
    }
    return keys;
  }
  function renderFilters() {
    const filters = $('status-filters');
    const info = $('legend-toggle');
    filters.replaceChildren();
    ['ALL', ...sortedFilterKeys()].forEach(status => {
      const filter = button('', `filter-button status-${status}`, () => {
        statusFilter = statusFilter === status ? 'ALL' : status;
        filterCollapsed.clear(); renderFilters(); renderGraph(); fitMap();
        document.querySelector(`.filter-button[data-status="${status}"]`)?.focus({preventScroll: true});
      });
      filter.dataset.status = status;
      filter.setAttribute('aria-pressed', String(statusFilter === status));
      if (status !== 'ALL') filter.append(el('span', 'filter-dot'));
      filter.append(document.createTextNode(status === 'ALL' ? tr('全部') : status));
      if (status !== 'ALL') filter.title = statusInfo[status][0];
      filters.append(filter);
    });
    filters.append(info);
  }
  function clearFilters() {
    const hadQuery = Boolean(query);
    query = ''; statusFilter = 'ALL'; filterCollapsed.clear(); $('search').value = ''; renderFilters();
    if (hadQuery) renderDetail();
  }
  function collapseAll() {
    clearTimeout(detailOpenTimer); deferredViews.delete(rootId);
    const scopeRoot = branchFocus || rootId;
    clearFilters(); expanded = new Set([scopeRoot]); selected = scopeRoot;
    renderGraphAndDetail(); fitMap(); persist(); $('detail-panel').classList.remove('mobile-open');
  }
  $('overview-button').addEventListener('click', collapseAll);
  const keyboardHelpArea = $('keyboard-help').parentElement;
  function showKeyboardHelp(open) {
    const panel = $('keyboard-help-panel');
    if (open) panel.style.maxHeight = `${Math.max(48, Math.min(520, keyboardHelpArea.getBoundingClientRect().top - 12))}px`;
    panel.hidden = !open; $('keyboard-help').setAttribute('aria-expanded', String(open));
  }
  keyboardHelpArea.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') showKeyboardHelp(true); });
  keyboardHelpArea.addEventListener('pointerleave', () => showKeyboardHelp(false));
  $('keyboard-help').addEventListener('click', () => showKeyboardHelp(true));
  keyboardHelpArea.addEventListener('focusin', () => showKeyboardHelp(true));
  keyboardHelpArea.addEventListener('focusout', event => {
    if (!keyboardHelpArea.contains(event.relatedTarget) && !keyboardHelpArea.matches(':hover')) showKeyboardHelp(false);
  });
  document.addEventListener('pointerdown', event => { if (!keyboardHelpArea.contains(event.target)) showKeyboardHelp(false); }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !$('keyboard-help-panel').hidden) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (keyboardHelpArea.contains(document.activeElement)) $('keyboard-help').focus({preventScroll: true});
      showKeyboardHelp(false);
    }
  }, true);
  window.addEventListener('blur', () => showKeyboardHelp(false));
  window.addEventListener('resize', () => { if (!$('keyboard-help-panel').hidden) showKeyboardHelp(true); });
  $('brand-home').addEventListener('click', event => { event.preventDefault(); whatsNew.hide(); showProjects(); });
  $('projects-home').addEventListener('click', () => { whatsNew.hide(); showProjects(); });
  $('exit-branch-focus').addEventListener('click', exitBranchFocus);
  $('expand-all').addEventListener('click', async event => {
    const project = rootId, focus = branchFocus;
    const ids = scopedNodeIds();
    if (ids.size >= 2000) {
      const message = tr`全部展开将显示 ${ids.size} 个节点，页面可能暂时卡顿。是否继续？`;
      if (!await ResearchDismiss.confirm(message, event.currentTarget, tr('继续展开'))) return;
      if (project !== rootId || focus !== branchFocus) return;
      const current = scopedNodeIds();
      if (current.size !== ids.size || ![...ids].every(id => current.has(id))) {
        showToast(tr('节点范围已变化，请重新点击全部展开。'));
        return;
      }
    }
    clearFilters();
    expanded = new Set([...ids].filter(id => children.get(id).length));
    renderGraph(); fitMap(); persist();
  });
  $('reset-filter').addEventListener('click', () => { clearFilters(); renderGraph(); fitMap(); });
  $('outline-reset-filter').addEventListener('click', () => $('reset-filter').click());
  $('show-map').addEventListener('click', () => showViewMode('map', true));
  $('show-outline').addEventListener('click', () => showViewMode('outline', true));
  $('outline-list').addEventListener('keydown', event => {
    const control = event.target.closest('.outline-item');
    if (!control || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
        interactions?.editingDetail() || document.querySelector('dialog:modal, .node-context-menu:not([hidden])')) return;
    if (event.key.toLowerCase() === 'r' && !event.repeat) {
      event.preventDefault();
      showNodeRecords(control.dataset.nodeId);
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const rows = [...$('outline-list').querySelectorAll('.outline-item')];
    const index = rows.indexOf(control);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
      : index + (event.key === 'ArrowUp' ? -1 : 1);
    rows[next]?.focus();
  });
  $('search').addEventListener('input', event => { query = event.target.value.trim(); filterCollapsed.clear(); renderGraphAndDetail(); fitMap(); });
  $('search').addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || !query) return;
    if (!['Enter','ArrowDown','ArrowUp'].includes(event.key) || (event.shiftKey && event.key !== 'Enter')) return;
    event.preventDefault();
    stepSearch(event.shiftKey || event.key === 'ArrowUp' ? -1 : 1);
  });
  $('locate-selected').addEventListener('click', locateSelected);
  $('map-direction').addEventListener('click', () => {
    clearTimeout(detailOpenTimer);
    layoutDirection = layoutDirection === 'horizontal' ? 'vertical' : 'horizontal';
    renderGraph(); fitMap(); persist();
  });
  const detailResize = globalThis.ResearchDetailResize.create({notify: showToast});
  function setMapFullscreen(active) {
    document.body.classList.toggle('map-fullscreen', active);
    clearTimeout(detailOpenTimer);
    $('detail-panel').classList.remove('mobile-open');
    detailResize.refresh();
    updateFullscreenButton();
  }
  function updateFullscreenButton() {
    const active = document.body.classList.contains('map-fullscreen');
    const control = $('web-fullscreen');
    control.textContent = active ? tr('退出全屏') : tr('网页全屏');
    control.setAttribute('aria-pressed', String(active));
    control.title = active ? tr('退出地图网页全屏（Shift+Enter 或 Esc）') : tr('地图铺满网页（Shift+Enter）');
  }
  tr.onLanguage(updateFullscreenButton);
  $('web-fullscreen').addEventListener('click', () => setMapFullscreen(!document.body.classList.contains('map-fullscreen')));
  setMapFullscreen(false);
  $('map-viewport').addEventListener('scroll', schedulePersist, {passive: true});
  $('detail-content').addEventListener('scroll', schedulePersist, {passive: true, capture: true});
  $('detail-content').addEventListener('toggle', schedulePersist, true);
  window.addEventListener('pagehide', persist);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persist(); });
  async function closeDetail(event) {
    if (interactions?.editingDetail() && !await interactions.finishDetail(globalThis.ResearchDismiss.anchor(event))) return;
    $('detail-panel').classList.remove('mobile-open'); focusNodeButton(selected);
  }
  globalThis.ResearchDismiss.bind($('detail-panel'), closeDetail, () => $('detail-panel').classList.contains('mobile-open') && getComputedStyle($('detail-panel')).position === 'fixed');
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && nodeSort) { event.preventDefault(); cancelNodeSort(); return; }
    if (document.querySelector('dialog:modal')) return;
    if (activeProject && !nodeSort && !event.defaultPrevented && !event.isComposing &&
        !event.repeat && (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'z' &&
        !document.activeElement.matches('input,textarea,select') && !document.activeElement.isContentEditable &&
        document.activeElement.closest('.map-area')) {
      const entry = event.shiftKey ? latestLayoutRedo() : latestLayoutChange();
      event.preventDefault();
      if (!entry) showToast(event.shiftKey ? tr('当前项目没有可重做的节点调整。') : tr('当前项目没有可撤销的节点调整。'), {error: true});
      else if (event.shiftKey) redoChange(entry, true);
      else undoChange(entry);
      return;
    }
    if (!activeProject) return;
    if (event.key === 'Enter' && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
      if (event.repeat || document.activeElement.matches('input,textarea,select') || document.activeElement.isContentEditable) return;
      event.preventDefault();
      setMapFullscreen(!document.body.classList.contains('map-fullscreen'));
      $('web-fullscreen').focus({preventScroll: true});
      return;
    }
    if (event.key === 'Escape' && document.body.classList.contains('map-fullscreen')) {
      if (document.querySelector('#node-context-menu:not([hidden])')) return;
      event.preventDefault();
      if ($('detail-panel').classList.contains('mobile-open')) closeDetail();
      else { setMapFullscreen(false); $('web-fullscreen').focus({preventScroll: true}); }
      return;
    }
    if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { event.preventDefault(); $('search').focus(); }
    if (event.key === 'Escape') { $('detail-panel').classList.remove('mobile-open'); if (document.activeElement === $('search')) { clearFilters(); renderGraph(); fitMap(); } }
  });
  function closeLegend(event) {
    if (event.key !== 'Escape' || $('legend-panel').hidden) return;
    event.stopPropagation();
    $('legend-toggle').click();
    $('legend-toggle').focus();
  }
  $('legend-toggle').addEventListener('keydown', closeLegend);
  $('legend-panel').addEventListener('keydown', closeLegend);
  $('legend-toggle').addEventListener('click', () => {
    const open = $('legend-panel').hidden;
    $('legend-panel').hidden = !open;
    $('legend-toggle').setAttribute('aria-expanded', String(open));
  });
  for (const status of sortedFilterKeys()) {
    const [label, description = label] = statusInfo[status];
    const item = el('div', 'legend-item'); item.append(badge(status), el('p', '', description)); $('legend-panel').append(item);
  }
  $('legend-panel').append(el('div', 'legend-note', tr('标签含义供参考，可按需标记。橙色边框表示 TODO，黄色外圈表示变更待确认。')));
  syncCustomNodes((embeddedWorkspace.custom_nodes || []).filter(record => globalThis.ResearchCustomNodes.valid(record)));
  syncNodeTrash((embeddedWorkspace.trash || []).filter(record => globalThis.ResearchNodeTrash.valid(record)));
  todoList = globalThis.ResearchTodoList.create({items: todoItems, openNode: jumpTo});
  interactions = globalThis.ResearchInteractions.create({data, nodes: byId, ownerOf: id => projectByNode.get(id),
    references, publishedRelatedFiles, nodeAddress, taskReview, historyEntries, recordChange, markChangeUndone, undoChange, redoChange,
    initialWorkspace: (state = initialWorkspace) => reconcileWorkspace(state), syncWorkspace, embeddedWorkspace,
    revealTopbar: () => { if (document.body.classList.contains('map-fullscreen')) setMapFullscreen(false); },
    redrawDetail: (editValues, changePersonalFinding, appendFiles) => renderDetail({preserveView: true, editValues, changePersonalFinding, appendFiles}),
    jumpTo, showNodeRecords, showMaterials: () => selectDetailTab('materials'), focusBranch, copyNodeAddress, openNodeSize, applyStoredNodeStyle, notify: showToast, activeProject: () => activeProject, syncCustomNodes, syncNodeTrash,
    visibleBranch, nodeSources, renderMaterialLinks, materialLinkText, openSource, previewActive:()=>whatsNew.active, isDeleted: id => trashed.has(id), retired,
    canRefreshPage: () => !nodeSort && !projectSort && !mapCamera.dragging && !whatsNew.dragging && !workspaceWrites && !applyingHistoryChange && !reader?.busy(),
    refreshPage: projectId => { clearTimeout(persistTimer); persist(); if(projectId) localStorage.setItem(activeProjectKey,projectId); window.location.reload(); },
    onRevertComplete: request => writeWorkspace(workspace => {
      // Undo removes this observation; it never advances the user's baseline.
      const project = request.project_id;
      const saved = workspace.reviews[project];
      if (!saved) return workspace;
      if (data.base_layouts) {
        const observations = (saved.observations || []).filter(c => c.id !== request.node_id);
        return {...workspace,reviews:{...workspace.reviews,[project]:{...saved,observations}}};
      }
      const baseline = saved.nodes.find(node => node.id === request.node_id);
      if (!reviewApi.equal(baseline, request.before)) return workspace;
      const next = {...saved, pending: (saved.pending || []).filter(change => change.id !== request.node_id)};
      return {...workspace, reviews: {...workspace.reviews, [project]: next}};
    }),
    onChange: ({nodeEditsChanged, customNodesChanged, trashChanged, workspaceChanged} = {}) => {
      if (nodeEditsChanged || customNodesChanged || trashChanged) reader?.syncTitles();
      const refreshProject = workspaceChanged || nodeEditsChanged || customNodesChanged || trashChanged;
      let changes;
      if (refreshProject) { renderProjects(); changes = updateNavigation(); }
      if (activeProject) {
        if (refreshProject) renderProjectHeading(rootId);
        if (refreshProject || query) renderGraphAndDetail({changes, preserveView: true});
        else { updateSearchHint(); renderDetail({preserveView: true}); }
        interactions?.decorate();
        if (pendingViewRestore) { restoreViewPosition(pendingViewRestore); pendingViewRestore = null; }
        if (workspaceChanged || customNodesChanged || trashChanged) { $('direction-count').textContent = tr`${shownChildren(rootId).length} 条研究主线 · ${shownNodes(rootId).length} 个节点`; persist(); }
      }
    }});
  reader = globalThis.ResearchMaterialReader.create({
    store:interactions.store, actions:sourceActions,
    lookup:(project,id,ref) => projectByNode.get(id)===project && !trashed.has(id) && byId.has(id) &&
      nodeSources(byId.get(id)).find(s=>ResearchMaterialReader.refOf(s)===ref)
  });
  const reviewButton = button(tr('结构确认'), 'toolbar-button', showReview);
  reviewButton.id = 'review-button';
  document.querySelector('.map-actions').prepend(reviewButton);
  const reviewDialog = el('dialog', 'review-dialog'); reviewDialog.id = 'review-dialog';
  reviewDialog.setAttribute('aria-label', tr('结构与重要变更确认'));
  document.body.append(reviewDialog);
  globalThis.ResearchDismiss.bind(reviewDialog);
  tr.mount({version:data.build.program_version, store:interactions.store, openNodeSize, notify:showToast,
    refresh(initial) {
      updateThemeButton();
      updatePageTitle();
      interactions.refreshLanguage();
      if (initial) return;
      const tabs = $('project-tabs'), home = $('project-home');
      const left = tabs.scrollLeft, top = home.scrollTop;
      renderProjects();
      tabs.scrollLeft = left;
      if (!activeProject) {
        showProjects();
        home.scrollTop = top;
        return;
      }
      updateProjectBar();
      $('direction-count').textContent = tr`${shownChildren(rootId).length} 条研究主线 · ${shownNodes(rootId).length} 个节点`;
      renderFilters();
      renderGraphAndDetail({changes:renderReviewIndicators(), preserveView:true});
    }
  });
  renderProjects();
  let savedProject;
  try { savedProject = localStorage.getItem(activeProjectKey); } catch (_) { /* Start at all projects. */ }
  showViewMode(viewMode);
  if (projects.some(project => project.root_id === savedProject)) openProject(savedProject);
  else showProjects();
  reader.restore();
  interactions.startAssistant({
    nodes: findAssistantNodes,
    node: ({id}) => readAssistantNode(id),
    locate: ({id}) => {
      const node = assistantNode(id);
      if (interactions.editingDetail() || document.querySelector('dialog:modal')) throw new Error(tr('请先完成当前编辑或关闭弹窗。'));
      jumpTo(node.id);
      if (selected !== node.id || activeProject !== projectByNode.get(node.id)) throw new Error(tr('网页未能定位到指定节点。'));
      return assistantNodeInfo(node);
    },
    view: () => ({project: activeProject, node: activeProject ? selected : null, mode: viewMode, query, preview: whatsNew.active})
  }, () => ({project: activeProject, node: activeProject ? selected : null}));
  new ResizeObserver(() => { if (activeProject) { if (zoomMode === 'fit') fitMap(); else applyZoom(); } }).observe($('map-viewport'));
})();
