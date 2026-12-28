/* The release viewer owns no project ID, directory handle, record store or AI interface. */
(() => {
  'use strict';
  let active = false, mapView;
  // Intercept editor shortcuts before the workspace's capture listeners.
  for (const type of ['keydown', 'keyup', 'contextmenu', 'dragstart', 'drop', 'paste']) {
    window.addEventListener(type, event => {
      if (!active || event.target.closest?.('dialog[open], #material-readers')) return;
      event.stopImmediatePropagation();
      if (event.target instanceof Element) mapView?.keydown(event);
      if (!type.startsWith('key') || (event.altKey && ['ArrowLeft','ArrowRight'].includes(event.key)) ||
          ((event.metaKey || event.ctrlKey) && ['z','y','s'].includes(event.key.toLowerCase()))) event.preventDefault();
    }, true);
  }
  // Unpackaged worktrees have no official snapshot. Keep the legacy baseline rule.
  const available = (version, firstRelease) => document.documentElement.dataset.unpackaged !== 'true' &&
    !firstRelease && version !== '1.0.0' && version !== '1.0';
  function create({el, button, reviewColumns, badge, evidenceStatus, appendDetailBody,
                   section, renderProcessFlow, materialLinkPattern, materialId, renderMap, createMapCamera,
                   getNodeStyle, firstRelease, currentProject, version, prepare, origin, restore, canNavigate}) {
    if (!available(version, firstRelease)) return {active:false, hide() {}, attach() {}};
    const $ = id => document.getElementById(id);
    const api = globalThis.ResearchReview;
    const page = el('section');
    page.id = 'whats-new';
    page.hidden = true;
    $('project-workspace').after(page);
    let pack = {};
    try { pack = JSON.parse($('research-release-examples').textContent); } catch (_) { /* Older builds. */ }
    const full = value => 'v' + (/^\d+\.\d+$/.test(value) ? value+'.0' : value);
    const tab = el('div', 'release-tab');
    const open = button('', '', show), close = button('×', '', dismiss);
    open.id = 'whats-new-tab';
    open.setAttribute('aria-controls', page.id);
    close.id = 'whats-new-close';
    const projectReview = button('','release-project-tag',() => {
      show();
      if (active) $('release-changes')?.click();
    });
    projectReview.hidden = true;
    tab.append(open,projectReview,close);
    let language, lastFocus, start, states = new Map(), mounted = false;
    const inert = new Set();
    function labels() {
      open.textContent = tr('更新内容');
      close.title = tr('关闭更新内容');
      close.setAttribute('aria-label', close.title);
      page.setAttribute('aria-label', open.textContent);
    }
    labels();
    tr.onLanguage(() => { labels(); if (mounted) render(); });
    function attach() {
      if (!mounted) return;
      const add = $('new-project');
      if (tab.nextElementSibling !== add) add.before(tab);
      if (active) {
        for (const item of [$('project-home'), $('project-workspace'), $('project-intro'), add,
             $('project-bar-toggle'), document.querySelector('.topbar-right')]) {
          if (!item.inert) { item.inert = true; inert.add(item); }
        }
        $('project-navigation').querySelectorAll('[aria-current]').forEach(item => item.removeAttribute('aria-current'));
        open.setAttribute('aria-current', 'page');
      }
    }
    function show() {
      if (!active) {
        if (!canNavigate()) return;
        prepare();
        active = true;
        document.body.classList.add('release-view');
        page.hidden = false;
        if (!mounted) {
          start = origin();
          lastFocus = document.activeElement;
          mounted = true;
          language = document.documentElement.lang === 'en' ? 'en' : 'zh';
          render();
        } else mapView?.refreshNodeStyle();
        attach();
      }
      open.focus({preventScroll:true});
      tab.scrollIntoView({block:'nearest', inline:'nearest'});
    }
    function hide() {
      if (!active) return;
      closeReview();
      mapView?.camera.stopDrag();
      active = false;
      page.hidden = true;
      document.body.classList.remove('release-view');
      inert.forEach(item => item.inert = false);
      inert.clear();
      open.removeAttribute('aria-current');
      const id = currentProject();
      const real = [...$('project-tabs').querySelectorAll('.project-tab')].find(item => item.dataset.projectId === id);
      (real || $('projects-home')).setAttribute('aria-current', 'page');
    }
    function dismiss() {
      if (!mounted || !canNavigate()) return;
      const wasActive = active;
      hide();
      mounted = false;
      mapView?.dispose();
      mapView = null;
      states.clear();
      tab.remove();
      page.replaceChildren();
      restore(start);
      start = null;
      const current = $('project-navigation').querySelector('[aria-current]');
      current?.scrollIntoView({block:'nearest', inline:'nearest'});
      (wasActive && lastFocus?.isConnected ? lastFocus : current)?.focus({preventScroll:true});
      lastFocus = null;
    }

    function tree(source) {
      const nodes = new Map(source.nodes.map(node => [node.id,{findings:[],...node}]));
      const materials = new Map(Object.entries(source.sources).map(([id,title]) => [id,{title}]));
      const children = new Map();
      for (const node of nodes.values()) {
        if (!children.has(node.parent)) children.set(node.parent, []);
        children.get(node.parent).push(node);
      }
      return {nodes, materials, children, snapshots:source.nodes.map(api.snapshot)};
    }
    function view() {
      if (!states.has(language)) {
        const after = tree(pack.current.projects[language]);
        const before = pack.previous && tree(pack.previous.projects[language]);
        const root = after.snapshots[0].id;
        const changes = before ? api.compare(before.snapshots, after.snapshots, root) : [];
        states.set(language, {root, before, after, changes, read:new Set(),
          id:root, expanded:new Set([root]), zoom:1, zoomMode:'fit', layoutDirection:'vertical'});
      }
      return states.get(language);
    }
    function captions() {
      return {tag:tr('官方示例 · 只读'), current:tr('当前版本 v{}',full(version).slice(1)),
        previous:pack.previous && tr('升级前 v{}',full(pack.previous.version).slice(1))};
    }
    const dialog = el('dialog','review-dialog');
    dialog.id = 'release-review-dialog';
    dialog.setAttribute('aria-labelledby','release-review-title');
    document.body.append(dialog);
    function closeReview() {
      if (dialog.open) dialog.close();
      dialog.replaceChildren();
    }
    globalThis.ResearchDismiss.bind(dialog,closeReview);

    function render() {
      mapView?.dispose();
      mapView = null;
      closeReview();
      projectReview.hidden = true;
      // A damaged embedded payload must leave both the tab and its exit usable.
      try { drawPage(); }
      catch (_) {
        page.replaceChildren(el('p','release-empty',tr('当前版本未提供可验证的官方示例。')));
      }
    }
    function drawPage() {
      page.replaceChildren();
      if (!pack.current || pack.current.version !== version) {
        page.append(el('p', 'release-empty', tr('当前版本未提供可验证的官方示例。')));
        return;
      }
      const state = view(), {root, before, after, changes, read, expanded} = state;
      const labels = captions();
      const head = el('header', 'release-head'), languagePicker = el('select');
      languagePicker.id = 'release-language';
      languagePicker.setAttribute('aria-label', tr('示例语言'));
      for (const [id,name] of [['zh','中文示例'], ['en','English example']]) languagePicker.add(new Option(name,id));
      languagePicker.value = language;
      languagePicker.onchange = () => {
        if (!languagePicker.isConnected) return;
        language = languagePicker.value; render(); $('release-language').focus();
      };
      head.append(el('strong', '', labels.tag), languagePicker, el('span','',labels.current));
      const review = button('', 'toolbar-button review-pending', () => compare(root));
      review.id = 'release-changes';
      const tip = el('span','release-tip');
      tip.setAttribute('role','status');
      head.append(tip);
      if (changes.length) head.append(review);
      else tip.textContent = before ? tr('两个版本的示例内容相同。') : pack.previous_version ?
        tr('无法核验升级前的 {} 官方示例，仅显示当前版本。',full(pack.previous_version)) :
        tr('没有升级前的官方示例，仅显示当前版本。');
      const layout = el('div','release-layout');
      const map = el('div','map-area release-map'), canvas = el('div','map-viewport release-canvas');
      canvas.tabIndex = 0;
      canvas.setAttribute('aria-label',tr('可展开研究树，拖动空白处或使用滚动条浏览画布'));
      const sizer = el('div'), graph = el('div'), layer = el('div');
      const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('aria-hidden','true');
      sizer.id = 'release-graph-sizer';
      graph.id = 'release-graph';
      svg.id = 'release-graph-lines';
      layer.id = 'release-graph-nodes';
      graph.append(svg,layer);
      sizer.append(graph);
      canvas.append(sizer);
      const footer = el('div','canvas-bottom'), controls = el('div','zoom-controls release-controls');
      const panel = el('article','release-detail'), aside = el('aside','release-aside');
      panel.id = 'release-detail-content';
      panel.tabIndex = 0;
      const detailTop = el('div','detail-top');
      detailTop.append(el('span','',tr('节点详情')));
      aside.append(detailTop,panel);
      const count = el('span');
      footer.append(count,controls);
      map.append(canvas,footer);
      layout.append(map,aside);
      page.append(head,layout);
      const cards = new Map(), affected = new Map();
      function live() { return active && page.contains(canvas); }
      function control(name,text,title,action) {
        const entry = button(text,'',action);
        entry.id = 'release-'+name;
        if (title) {
          entry.title = title;
          entry.setAttribute('aria-label',title);
        }
        controls.append(entry);
        return entry;
      }
      const minus = control('zoom-out','−',tr('缩小地图'));
      const label = control('zoom-label','100%',tr('点击恢复 100%'));
      const plus = control('zoom-in','＋',tr('放大地图'));
      const fit = control('fit-map',tr('全图'),tr('适应画布，查看全图'));
      control('locate-selected',tr('定位'),tr('以 100% 显示并定位当前节点'),() => {
        reveal(state.id);
        camera.setZoom(1);
        camera.center(state.id);
      });
      const direction = control('map-direction','','',() => {
        state.layoutDirection = state.layoutDirection === 'horizontal' ? 'vertical' : 'horizontal';
        drawMap(); camera.fitMap();
      });
      const actions = el('div','map-actions');
      const collapse = button(tr('全部收起'),'toolbar-button',() => {
        expanded.clear();
        expanded.add(root);
        state.id = root;
        drawMap(); detail(after.nodes.get(root)); camera.fitMap();
      });
      const expand = button(tr('全部展开'),'toolbar-button',() => {
        for (const id of after.nodes.keys()) if (after.children.has(id)) expanded.add(id);
        drawMap(); camera.fitMap();
      });
      collapse.id = 'release-overview-button';
      expand.id = 'release-expand-all';
      actions.append(collapse,expand);
      head.insertBefore(actions,tip);
      const camera = createMapCamera({viewport:canvas,graph,sizer,minus,label,plus,fit},state);
      const children = id => (after.children.get(id) || []).map(child => child.id);
      const descendantCount = id => children(id).reduce((n,child) => n+1+descendantCount(child),0);
      function reveal(id) {
        if (cards.has(id)) return;
        for (let node = after.nodes.get(id); node?.parent; node = after.nodes.get(node.parent)) expanded.add(node.parent);
        drawMap();
      }
      function select(id, locate = true) {
        if (!live() || !after.nodes.has(id)) return;
        state.zoomMode = 'manual';
        state.id = id;
        reveal(id);
        for (const [key,card] of cards) {
          card.setAttribute('aria-current',String(key === id));
          card.parentElement.classList.toggle('selected',key === id);
        }
        for (const path of svg.children) path.classList.toggle('selected-edge',path.dataset.exampleEdge === id);
        detail(after.nodes.get(id));
        cards.get(id)?.focus({preventScroll:true});
        if (locate) camera.center(id,'instant');
      }
      function toggle(id, onCard = false) {
        if (!live() || !cards.has(id) || !after.children.has(id)) return;
        const anchor = cards.get(id).getBoundingClientRect();
        if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
        state.zoomMode = 'manual';
        drawMap();
        const card = cards.get(id), now = card.getBoundingClientRect();
        canvas.scrollBy(now.left-anchor.left,now.top-anchor.top);
        (onCard ? card : card.parentElement.querySelector('.node-toggle')).focus({preventScroll:true});
      }
      layer.addEventListener('dblclick',event => {
        const card = event.target.closest('.node-content');
        if (!card || camera.suppressClick) return;
        event.preventDefault();
        toggle(card.dataset.exampleId,true);
      });

      // Render text and citations from the snapshot only. Never resolve a live material or node.
      const cited = ids => ids?.map(id => after.materials.get(id)?.title).filter(Boolean).join(', ');
      function summaryText(text) {
        return text.replace(materialLinkPattern, (token,encoded) => {
          const names = cited(encoded.split(',').map(materialId));
          return names ? '['+names+']' : token;
        });
      }
      function proseField(element) {
        element.textContent = summaryText(globalThis.ResearchImages.textOnly(element.textContent));
        return globalThis.ResearchMath.renderText(element);
      }
      const localSection = (title,id,open) => section(title,'release-'+id,open);
      function detail(node) {
        panel.replaceChildren();
        panel.scrollTop = 0;
        const crumbs = el('div','detail-breadcrumb'), parents = [];
        for (let parent = after.nodes.get(node.parent); parent; parent = after.nodes.get(parent.parent)) parents.unshift(parent);
        for (const parent of parents) {
          if (crumbs.childElementCount) crumbs.append(el('span','','/'));
          crumbs.append(button(parent.title,'breadcrumb-button',() => select(parent.id)));
        }
        if (!parents.length) crumbs.append(el('span','',tr('当前项目 / 脑图全貌')));
        const tags = el('div','detail-tags');
        ResearchWorkStatus.tagsOf(node).forEach(tag=>tags.append(badge(tag)));
        tags.append(el('span','evidence-type',node.evidence_type));
        const body = el('div','detail-tab-panel');
        panel.append(crumbs, el('h2','detail-title',node.title),
          proseField(el('p','detail-summary',node.intro ?? node.summary)), tags, body);
        notice();
        appendDetailBody({question:'',findings:[],next_actions:[],boundaries:[],...node},body,{
          section:localSection, proseField, personalField:proseField, searchField:element => element,
          renderProcessFlow:(flow,id) => renderProcessFlow(flow,'release-'+id),
          sourceReferences(ids) {
            const names = cited(ids);
            return names ? el('span','evidence-type',' ['+names+']') : document.createDocumentFragment();
          }
        });
        if (node.reference_links?.length) {
          const references = localSection(tr('参考链接'),'detail-reference-links');
          for (const ref of node.reference_links) references.append(el('p','',ref.title+' · '+ref.url));
          body.append(references);
        }
        const related = node.related_ids?.filter(id => after.nodes.has(id));
        if (related?.length) {
          const links = localSection(tr('关联节点'),'detail-related');
          for (const id of related) links.append(button(after.nodes.get(id).title+' ↗','related-link',() => select(id)));
          body.append(links);
        }
        if (node.status_note || node.last_reviewed || node.source_date) {
          const info = localSection(tr('记录信息'),'detail-record-info',false);
          info.classList.add('detail-record-info');
          if (node.status_note) info.append(el('p','status-note',node.status_note));
          const dates = el('div','detail-dates');
          if (node.last_reviewed) dates.append(el('span','',tr('来源核对：{} · 核对记录与入口，未重新计算',node.last_reviewed)));
          if (node.source_date) dates.append(el('span','',tr('来源记录日期：{}',node.source_date)));
          info.append(dates);
          body.append(info);
        }
      }
      function notice() {
        panel.querySelector('.detail-review-notice')?.remove();
        const count = affected.get(state.id)?.length;
        if (count) panel.querySelector('.detail-tags').before(button(
          tr('△ 此分支涉及 {} 处变更，查看前后对照',count),'detail-review-notice',() => compare(state.id)));
      }
      // Applied styles are replaced as a unit. Keep the same view and review state
      // when settings arrive after this page was opened or while it was hidden.
      let appliedStyle;
      function refreshNodeStyle() {
        if (!live() || appliedStyle === getNodeStyle()) return;
        const focused = document.activeElement;
        const id = layer.contains(focused) && focused.closest('.tree-card')?.querySelector('.release-node')?.dataset.exampleId;
        drawMap();
        if (state.zoomMode === 'fit') camera.fitMap();
        if (id && cards.has(id)) {
          const card = cards.get(id);
          const control = focused.matches('.node-toggle,.node-review-marker') &&
            card.parentElement.querySelector(focused.matches('.node-toggle') ? '.node-toggle' : '.node-review-marker');
          (control?.offsetWidth ? control : card).focus({preventScroll:true});
        }
      }
      function drawMap() {
        appliedStyle = getNodeStyle();
        const counts = new Map([...affected].map(([id,list]) => [id,list.length]));
        const layout = renderMap({graph,layer,svg,direction,byId:after.nodes,rootId:root,startId:root,
          selected:state.id,layoutDirection:state.layoutDirection,nodeSize:appliedStyle,roots:[root],
          visibleChildren:id => expanded.has(id) ? children(id) : [],shownChildren:children,descendantCount,
          counts,isExpanded:id => expanded.has(id),onToggle:toggle,summaryText,detailId:panel.id,review:compare,
          onSelect(event) {
            if (!camera.suppressClick && event.detail <= 1) select(event.currentTarget.dataset.exampleId,false);
          }});
        Object.assign(state,layout);
        count.textContent = tr('{} 个节点',state.positions.size);
        cards.clear();
        for (const card of layer.querySelectorAll('.release-node')) {
          cards.set(card.dataset.exampleId,card);
          card.setAttribute('aria-current',String(state.id === card.dataset.exampleId));
        }
        camera.applyZoom();
      }
      const unreadLabel = count => count === 1 ? tr('1 处未读变更') : tr('{} 处未读变更',count);
      function indicators() {
        const unread = changes.filter(change => !read.has(change.id));
        affected.clear();
        if (before) api.forAffectedBranches(unread,root,before.snapshots,after.nodes,after.nodes,
          (change,ids) => {
            for (const id of ids) {
              if (!affected.has(id)) affected.set(id,[]);
              affected.get(id).push(change);
            }
          });
        projectReview.hidden = review.hidden = !unread.length;
        review.textContent = projectReview.title = tr('{} 处变更待确认',unread.length);
        projectReview.setAttribute('aria-label',review.textContent);
        projectReview.replaceChildren(el('span','',review.textContent),el('span','release-count',String(unread.length)));
        if (changes.length) tip.textContent = unread.length ? '' : unreadLabel(0);
      }

      // Keep the ordinary review's markup and diff renderer but never attach its write actions.
      function compare(scope) {
        if (!live()) return;
        const items = affected.get(scope);
        if (!items?.length) { closeReview(); return; }
        const header = el('div','review-dialog-header');
        const title = el('h2','',tr('{} · 内容变更对比',after.nodes.get(scope).title));
        title.id = 'release-review-title';
        const exit = button('×','toolbar-button',closeReview);
        exit.setAttribute('aria-label',tr('关闭'));
        header.append(title,exit);
        const body = el('div','dialog-body');
        dialog.replaceChildren(header);
        const navigation = el('div','review-navigation');
        const label = el('label','',unreadLabel(items.length));
        navigation.append(label);
        if (items.length > 1) {
          const jump = el('select');
          jump.id = label.htmlFor = 'release-jump';
          jump.add(new Option(tr('跳到某项变更…'),''));
          for (const change of items) jump.add(new Option((change.after || change.before).title+' · '+
            change.types.map(type => tr(type)).join(' / '),change.id));
          jump.onchange = () => {
            const item = [...body.querySelectorAll('.review-change')].find(section => section.dataset.changeId === jump.value);
            if (!item) return;
            body.scrollTop += item.getBoundingClientRect().top - body.getBoundingClientRect().top - 12;
            item.querySelector('h3').focus({preventScroll:true});
          };
          navigation.append(jump);
        }
        dialog.append(navigation,body);
        const legend = el('p','review-diff-legend');
        legend.append(el('span','review-diff-label review-diff-added',tr('+ 绿色：新增')),
          el('span','review-diff-label review-diff-removed',tr('− 红色：删除')),
          document.createTextNode(tr('只显示变化片段及少量上下文；省略号表示未改内容。')));
        body.append(legend);
        if (scope !== root) body.append(el('p','review-scope',tr('此处仅显示当前分支相关的变更。')),
          button(tr('查看项目全部变更'),'toolbar-button review-show-all',() => compare(root)));
        for (const change of items) {
          const item = el('section','review-change');
          item.dataset.changeId = change.id;
          const heading = el('h3','',(change.after || change.before).title+' · '+change.types.map(type => tr(type)).join(' / '));
          heading.tabIndex = -1;
          const valid = () => live() && dialog.open && dialog.contains(item);
          item.append(heading,reviewColumns(change,change.changedFields,before.nodes,after.nodes,
            labels.previous,labels.current,before.materials,after.materials));
          if (change.after) item.append(button(tr('定位当前节点'),'toolbar-button',() => {
            if (!valid()) return;
            closeReview();
            select(change.id);
          }));
          item.append(button(tr('标为已读'),'review-confirm',() => {
            if (!valid()) return;
            read.add(change.id);
            indicators();
            drawMap();
            notice();
            compare(scope);
            if (!dialog.open) (cards.get(state.id) || canvas).focus({preventScroll:true});
          }));
          body.append(item);
        }
        if (!dialog.open) dialog.showModal();
        else exit.focus({preventScroll:true});
      }
      function resized() {
        if (!live() || !canvas.clientWidth || !canvas.clientHeight) return;
        if (state.zoomMode === 'fit') camera.fitMap(); else camera.applyZoom();
      }
      function keydown(event) {
        if (event.type !== 'keydown' || event.defaultPrevented || event.isComposing || event.altKey ||
            event.metaKey || event.shiftKey || !canvas.contains(event.target)) return;
        const card = event.target.closest('.node-content');
        if (!card && event.target !== canvas) return;
        const key = event.key, id = card?.dataset.exampleId || state.id;
        if (event.ctrlKey) {
          if (['ArrowUp','ArrowDown'].includes(key)) {
            event.preventDefault(); camera.setZoom(state.zoom+(key === 'ArrowUp' ? .1 : -.1));
          }
          return;
        }
        if (!cards.has(id)) return;
        if (['[',']','【','】'].includes(key)) {
          event.preventDefault();
          if (!event.repeat && expanded.has(id) !== [']','】'].includes(key)) toggle(id,true);
          return;
        }
        if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(key)) return;
        event.preventDefault();
        const horizontal = state.layoutDirection === 'horizontal';
        const parent = after.nodes.get(id).parent;
        const siblings = children(parent);
        if (key === (horizontal ? 'ArrowUp' : 'ArrowLeft')) select(parent || id);
        else if (key === (horizontal ? 'ArrowDown' : 'ArrowRight')) select(children(id)[0] || id);
        else select(siblings[siblings.indexOf(id)+(key === (horizontal ? 'ArrowLeft' : 'ArrowUp') ? -1 : 1)] || id);
      }
      const observer = new ResizeObserver(resized);
      mapView = {camera,keydown,refreshNodeStyle,dispose() { observer.disconnect(); camera.dispose(); }};
      indicators();
      drawMap();
      detail(after.nodes.get(state.id));
      resized();
      if (state.zoomMode === 'manual') camera.center(state.id,'instant');
      observer.observe(canvas);
    }
    // Guard the press itself, before either outside-click editor can save a draft.
    // A keyboard activation has a click but no pointerdown.
    for (const type of ['pointerdown','click','keydown']) window.addEventListener(type, event => {
      if (!event.target.closest?.('.release-tab,#program-whats-new')) return;
      if (type === 'keydown' && !['Enter',' '].includes(event.key)) return;
      if (canNavigate(type !== 'pointerdown')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },true);
    document.addEventListener('show-release-examples',show);
    return {hide, attach, refreshNodeStyle() { mapView?.refreshNodeStyle(); },
      get active() { return active; }, get dragging() { return mapView?.camera.dragging; }};
  }
  globalThis.ResearchWhatsNew = {create, available};
})();
