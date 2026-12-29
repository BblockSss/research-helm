(() => {
  'use strict';
  const controlSelector = 'button,a[href],summary,input,textarea,select,[role=button],[role=tab],[role=menuitem],[contenteditable=true]';
  const contextSelector = '.tree-card,.outline-row,.project-card,.project-tab,.comment-record,.agent-job,.source-item,#detail-panel-materials,[data-editor-insert],#map-viewport,#outline-viewport';
  const identifier = /^[a-zA-Z0-9-]{1,100}$/;
  const browserControl = '[data-browser-input],input[type=file]';
  const refreshKey = 'research-atlas-assistant-refresh-v1';

  function pageControls(page) {
    const ids = new WeakMap();
    let index = 0;
    function describe(element) {
      if (!ids.has(element)) ids.set(element, 'control-' + ++index);
      const owner = element.closest('[data-record-id],[data-node-id],[data-project-id],[data-source-id]');
      const context = {...owner?.dataset};
      const node = element.closest('[data-assistant-node]')?.dataset.assistantNode;
      if (node) context.nodeId = node;
      // Supply only visible control identities, never text fields, drafts or
      // session credentials. Names alone cannot disambiguate identical rows.
      const row = element.closest('.dialogue-row,.dialogue-menu,.dialogue-toggle');
      const group = element.closest('.dialogue-group');
      if (row?.dataset.binding) {
        context.binding = row.dataset.binding;
        context.scope = row.dataset.kind || 'once';
      } else if (group) context.scope = group.dataset.scope;
      if (element.dataset.addressId) context.addressId = element.dataset.addressId;
      if (element.dataset.paste) context.paste = element.dataset.paste;
      if (element.matches('.work-status-choice')) context.tag = element.dataset.value;
      if (element.matches('.work-status-checkbox input')) context.tag = element.value;
      const action = element.dataset.assistantAction || [...element.classList].find(name => /^(?:dialogue-(?:toggle|choose|pin|more|expand|add)|work-status-(?:choice|more-toggle|save-tags)|copy-node-address|link-copied-node|paste-node|address-choice)$/.test(name));
      if (action) context.action = action;
      const labelledBy = element.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)?.textContent).filter(Boolean).join(' ');
      // Summary and context labels otherwise contain the private preview or
      // the entire note. Its action buttons keep their normal labels.
      const privateNote = element.matches('.note-record,.note-record>summary') || element.closest('[data-match-key^="note-"]');
      const label = privateNote ? 'Note' : element.getAttribute('aria-label') || labelledBy ||
        element.labels?.[0]?.textContent || element.getAttribute('title') || element.getAttribute('placeholder') ||
        (element.querySelector('[data-note-snippet]') ? element.querySelector('.node-title,.outline-title')?.textContent : element.textContent) ||
        element.id;
      const input = element.matches('input,textarea,select,[contenteditable=true]');
      return {
        id: ids.get(element), element_id: element.id || undefined,
        label: label.trim().replace(/\s+/g, ' ').slice(0, 170),
        context: Object.keys(context).length ? context : undefined,
        checked: element.matches('input[type=checkbox],input[type=radio]') ? element.checked : undefined,
        kind: input ? element.type || 'text' : element.getAttribute('role') || element.localName,
        disabled: element.matches(':disabled,[aria-disabled=true]'),
        selected: element.getAttribute('aria-pressed') ?? element.getAttribute('aria-selected') ?? undefined,
        expanded: element.getAttribute('aria-expanded') ?? (element.matches('summary') ? element.parentElement.open : undefined),
        browser_input: element.matches(browserControl) || undefined,
        options: element.matches('select') ? [...element.options].map(option => ({
          value: option.value, label: option.label, disabled: option.disabled || option.parentElement.disabled === true
        })) : undefined
      };
    }
    function available(selector) {
      const modal = document.activeElement?.closest('dialog:modal') || [...document.querySelectorAll('dialog:modal')].at(-1);
      return [...document.querySelectorAll(selector)].filter(element => (
        (!modal || modal.contains(element)) && !element.closest('[inert],[hidden],#storage-dialog,.trash-purge,[data-web-assistant-launch],#web-assistant-launch,#material-readers,.material-name,#content-image-preview,#comment-preview,.note-record .comment-record-body') &&
        element.getClientRects().length && getComputedStyle(element).visibility === 'visible'
      ));
    }
    function use(args, selector, action) {
      const element = available(selector).find(candidate => ids.get(candidate) === args.id);
      if (!element) throw new Error(tr('该控件已离开当前画面。请重新获取 controls。'));
      const control = describe(element);
      if (control.disabled) throw new Error(tr('该控件当前不可用。'));
      if (control.browser_input) {
        element.dataset.assistantControl = page + '-' + control.id;
        return {status: 'needs_browser_input', control, page, url: location.href,
          selector: '[data-assistant-control="' + element.dataset.assistantControl + '"]',
          instruction: element.dataset.browserInput || 'Click the control in this tab. The user must grant directory access, choose files and confirm external application prompts.'};
      }
      return {control, ...action(element)};
    }
    function describeMatching(selector, query) {
      const needle = typeof query === 'string' ? query.trim().toLocaleLowerCase() : '';
      return available(selector).map(describe).filter(control => !needle ||
        [control.label, control.element_id, ...Object.values(control.context || {})]
          .some(value => typeof value === 'string' && value.toLocaleLowerCase().includes(needle)));
    }
    return {
      controls: ({query}) => ({controls: describeMatching(controlSelector, query),
        context_targets: describeMatching(contextSelector, query)}),
      click: (args, prepareRefresh) => use(args, controlSelector, element => {
        if (element.hasAttribute('data-assistant-refresh')) return prepareRefresh(element);
        element.focus({preventScroll: true});
        element.click();
        return {status: 'triggered'};
      }),
      context: args => use(args, contextSelector, element => {
        const rect = element.getBoundingClientRect();
        const opened = !element.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, button: 2,
          clientX: Math.max(8, Math.min(rect.left + 18, innerWidth - 8)),
          clientY: Math.max(8, Math.min(rect.top + 18, innerHeight - 8))}));
        if (!opened) throw new Error(tr('该位置当前没有网页右键菜单。'));
        return {status: 'opened'};
      }),
      fill: args => use(args, 'input,textarea,select,[contenteditable=true]', element => {
        if (element.readOnly) throw new Error(tr('该字段仅供阅读。'));
        if (element.matches('input[type=checkbox],input[type=radio]')) {
          if (typeof args.value !== 'boolean') throw new Error(tr('勾选字段需要 true 或 false。'));
          if (element.type === 'radio' && !args.value && element.checked) throw new Error(tr('请选择同组的另一个选项。'));
          if (element.checked !== args.value) element.click();
          return {status: 'filled', value: element.checked};
        }
        if (typeof args.value !== 'string' || element.type === 'password') throw new Error(tr('该字段需要普通文本。'));
        if (element.matches('select') && ![...element.options].some(option => option.value === args.value &&
          !option.disabled && option.parentElement.disabled !== true)) throw new Error(tr('该下拉选项当前不可用。'));
        element.focus({preventScroll: true});
        if (element.isContentEditable) element.textContent = args.value;
        else element.value = args.value;
        element.dispatchEvent(new Event('input', {bubbles: true}));
        element.dispatchEvent(new Event('change', {bubbles: true}));
        return {status: 'filled', value: element.isContentEditable ? element.textContent : element.value};
      })
    };
  }

  function start(store, handlers, view) {
    const page = crypto.randomUUID();
    const actions = {...handlers, ...pageControls(page)};
    actions.actions = () => Object.keys(actions).sort();
    const filename = page + '.json';
    let refreshedFrom = null;
    try {
      const ticket = JSON.parse(sessionStorage.getItem(refreshKey));
      sessionStorage.removeItem(refreshKey);
      if (ticket && ticket.url === location.href && ticket.expires > Date.now() &&
          performance.getEntriesByType('navigation')[0]?.type === 'reload') {
        refreshedFrom = {page: ticket.page, id: ticket.id};
      }
    } catch (_) { /* Ordinary actions remain available when storage is unavailable. */ }
    let lastBeat = 0, lastFocus = Date.now(), lastRequest = null, directory = null, pending = false;
    let pageGeneration = 0;
    async function heartbeat(closed = false) {
      const now = Date.now();
      await store.agentWrite('assistant-pages', filename, {
        schema_version: 1, page, heartbeat: now, last_focus: lastFocus, closed, visible: !document.hidden,
        focused: document.hasFocus(), url: location.href, ...view(),
        ...(refreshedFrom ? {refreshed_from: refreshedFrom} : {})
      });
      lastBeat = now;
    }
    async function poll() {
      if (!store.ready || pending) return;
      pending = true;
      const generation = pageGeneration;
      try {
        await store.loading;
        if (!store.ready) return;
        if (store.directory !== directory) { directory = store.directory; lastBeat = 0; }
        if (Date.now() - lastBeat >= 5000) await heartbeat();
        const request = await store.agentRead('assistant-requests', filename);
        if (!request || request.schema_version !== 1 || request.page !== page ||
            !identifier.test(request.id) || request.id === lastRequest || !Number.isFinite(request.expires) ||
            request.expires <= Date.now() || store.directory !== directory) return;
        lastRequest = request.id;
        let response, refreshControl, storage;
        try {
          if (typeof request.action !== 'string' || !Object.hasOwn(actions, request.action)) throw new Error(tr('未知网页动作。请先获取 actions。'));
          const args = request.args;
          if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error(tr('动作参数须为 JSON 对象。'));
          const prepareRefresh = element => {
            sessionStorage.setItem(refreshKey, JSON.stringify({page, id: request.id, url: location.href, expires: request.expires}));
            refreshControl = element;
            return {status: 'refresh_requested', page, request_id: request.id};
          };
          const current = () => store.ready && store.directory === directory && request.expires > Date.now();
          if (['storage','storage-query','storage-preview','storage-request'].includes(request.action)) {
            const root = store.overviewRoot;
            const active = () => current() && root === store.overviewRoot && generation === pageGeneration;
            storage = {active, async check() {
              const live = active() && await store.agentRead('assistant-requests', filename);
              return active() && live?.schema_version === 1 && live.page === page && live.id === request.id &&
                live.action === request.action && live.expires === request.expires && live.storage_connect === request.storage_connect;
            }};
            // Only the requesting CLI may launch. Never put a bridge secret in a response.
            if (request.action !== 'storage-request' && request.storage_connect === 1)
              storage.start = nonce => store.agentWrite('assistant-responses', filename,
                {schema_version:1, page, id:request.id, stage:'storage-connect', nonce});
          }
          response = {ok: true, result: await actions[request.action](args, prepareRefresh, current, storage)};
        } catch (error) {
          response = {ok: false, error: error.message || String(error)};
        }
        if (store.directory === directory && (!storage || await storage.check())) {
          await store.agentWrite('assistant-responses', filename, {schema_version: 1, page, id: request.id, ...response});
          if (refreshControl?.isConnected && !refreshControl.closest('[hidden],[inert]') &&
              !document.querySelector('dialog:modal') && store.directory === directory && request.expires > Date.now()) {
            refreshControl.click();
          }
        }
      } catch (_) {
        // A tab whose directory permission changed stops responding until it is reconnected.
      } finally { pending = false; }
    }
    setInterval(poll, 900);
    window.addEventListener('focus', () => { lastFocus = Date.now(); lastBeat = 0; poll(); });
    window.addEventListener('pageshow', () => { lastBeat = 0; poll(); });
    window.addEventListener('pagehide', () => { pageGeneration++; if (store.ready) heartbeat(true).catch(() => {}); });
    document.addEventListener('visibilitychange', () => { lastBeat = 0; poll(); });
    poll();
  }
  globalThis.ResearchAssistant = {start};
})();
