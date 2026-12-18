// Only application message literals are translated. Substitutions are never looked up.
const tr = globalThis.HelmText = (() => {
  'use strict';
  const root = document.documentElement;
  const key = 'atlas-language:' + root.dataset.workspaceId;
  // Add a locale here with its native name and its message dictionary.
  const languages = {
    'zh-CN': {name:'简体中文', messages:null},
    en: {name:'English', messages:helmEnglish}
  };
  const valid = code => typeof code === 'string' && Object.hasOwn(languages,code);
  const validChoice = value => value?.schema_version === 1 && valid(value.language) &&
    Number.isSafeInteger(value.updated_at) && value.updated_at > 0;
  const browser = navigator.languages?.[0] || navigator.language;
  const launch = new URLSearchParams(location.hash.slice(1)).get('ui');
  let fallback = /^zh(?:-|$)/i.test(browser) ? 'zh-CN' : 'en';
  let preference, language = 'zh-CN', render;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (validChoice(saved)) preference = saved;
  } catch (_) { /* Private browsing or no usable choice. */ }
  const sessionKey = key + ':launch:' + location.pathname;
  try {
    if (valid(launch)) sessionStorage.setItem(sessionKey, launch);
    else if (performance.getEntriesByType('navigation')[0]?.type === 'reload') {
      const previous = sessionStorage.getItem(sessionKey);
      if (valid(previous)) fallback = previous;
    } else sessionStorage.removeItem(sessionKey);
  } catch (_) {}
  if (valid(launch)) fallback = launch;

  function text(source, ...args) {
    const message = typeof source === 'string' ? source : source.join('{}');
    const format = languages[language].messages?.[message] ?? message;
    let index = 0;
    return args.length ? format.replace(/\{\}/g, () => String(args[index++])) : format;
  }
  // Capture the empty template once, before projects, documents or records are mounted.
  // Keep the original nodes, including focus, listeners and form state, across switches.
  function shell(version) {
    const bindings = [];
    const templates = new Map();
    for (const [pattern, value] of [['回到{}',root.dataset.workspaceLabel], ['当前版本 v{}，检查更新',version],
      ['当前版本 v{}',version], ['选择{}文件夹并插入',root.dataset.workspaceLabel]]) {
      templates.set(pattern.replace('{}',value), () => text(pattern,value));
    }
    function bind(original, set) {
      const key = original.trim();
      const format = templates.get(key) || (Object.hasOwn(helmEnglish, original) ? () => text(original) :
        Object.hasOwn(helmEnglish,key) ? () => original.replace(key, () => text(key)) : null);
      if (format) bindings.push(() => set(format()));
    }
    for (const el of document.body.querySelectorAll('*')) {
      if (el.closest('script,style,#brand-home span,#project-tabs,#project-cards,#agent-task-records,#detail-content,#graph,#outline-list,#page-title,#page-subtitle,#storage-filters [name=project] option:not([value=""])')) continue;
      for (const attr of ['title','placeholder','aria-label','aria-description','data-browser-input']) {
        if (el.hasAttribute(attr)) bind(el.getAttribute(attr), value => el.setAttribute(attr,value));
      }
      for (const node of el.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && node.data.trim()) bind(node.data, value => node.data = value);
      }
    }
    return () => bindings.forEach(update => update());
  }
  function remember(choice) {
    preference = choice;
    try { localStorage.setItem(key, JSON.stringify(choice)); return true; }
    catch (_) { return false; }
  }
  const bindings = [];
  text.onLanguage = update => bindings.push(update);
  text.brand = () => text(root.dataset.workspaceLabel);
  // Only use this adapter for service diagnostics, never task bodies or answers.
  text.service = message => {
    if (!languages[language].messages || !message || typeof message !== 'string') return message;
    for (const prefix of ['创建未完成：','撤销未完成：','当前 Codex 无法启用自动审批：','找不到原材料，或文件已被替换，请重新指定材料路径：','材料不存在：','文件夹必须使用本机路径：']) {
      if (message.startsWith(prefix)) {
        const detail = message.slice(prefix.length);
        return text(prefix + '{}', prefix.endsWith('未完成：') ? text(detail) : detail);
      }
    }
    const count = /^已完成 (\d+\/\d+) 条留言$/.exec(message);
    if (count) return text('已完成 {} 条留言', count[1]);
    const install = /^正在安装 v([\d.]+)…$/.exec(message);
    if (install) return text('正在安装 v{}…', install[1]);
    for (const template of ['已恢复到上次确认版本，{}已重新生成','正在核对并更新{} HTML']) {
      if (message === template.replace('{}', root.dataset.workspaceLabel)) return text(template, text.brand());
    }
    return text(message);
  };
  text.validChoice = validChoice;
  text.preference = () => preference;
  text.restore = choice => {
    if (validChoice(choice) && (!preference || choice.updated_at > preference.updated_at)) {
      remember(choice);
      if (render && language !== choice.language) render(choice.language);
    }
  };
  window.addEventListener('storage', event => {
    if (event.key === key) {
      try { text.restore(JSON.parse(event.newValue)); } catch (_) {}
    }
  });
  text.mount = ({version, store, refresh, openNodeSize, notify}) => {
    const translateShell = shell(version);
    const area = document.getElementById('personalization');
    const trigger = document.getElementById('personalization-open');
    const panel = document.getElementById('personalization-panel');
    const languageButton = document.getElementById('language-open');
    const choices = document.getElementById('language-options');
    const current = document.getElementById('current-language');
    const options = Object.entries(languages).map(([code, locale]) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.lang = item.dataset.language = code;
      item.textContent = locale.name;
      choices.append(item);
      return item;
    });
    function showLanguages(open, focus = false) {
      choices.hidden = !open;
      languageButton.setAttribute('aria-expanded', String(open));
      position();
      if (focus) (open ? options.find(item => item.dataset.language === language) : languageButton).focus();
    }
    languageButton.onclick = () => showLanguages(choices.hidden,true);
    const more = document.getElementById('topbar-more');
    const moreButton = document.getElementById('more-open');
    const list = document.getElementById('more-panel');
    const bar = more.parentElement;
    const connection = bar.querySelector('.connection-area');
    const secondary = ['node-edits-open','open-node-trash','storage-open'].map(id => document.getElementById(id));
    const compact = matchMedia('(max-width: 1100px)');
    // Move existing controls, preserving counts, disabled state and original handlers.
    function layout() {
      const focus = document.activeElement;
      const restore = more.contains(focus) || area.contains(focus) || secondary.includes(focus);
      toggle(false);
      showMore(false);
      more.hidden = !compact.matches;
      if (compact.matches) list.append(...secondary, area);
      else {
        secondary.forEach(button => bar.insertBefore(button, connection));
        bar.insertBefore(area, more);
      }
      if (restore) (compact.matches ? moreButton : secondary.includes(focus) ? focus : trigger).focus();
    }
    function showMore(open, focus = false) {
      list.hidden = !open;
      moreButton.setAttribute('aria-expanded', String(open));
      if (!open) toggle(false);
      position();
      if (focus) (open ? secondary[0] : moreButton).focus({preventScroll:true});
    }
    function finish() {
      if (compact.matches) showMore(false,true);
      else toggle(false,true);
    }
    moreButton.onclick = () => showMore(list.hidden,true);
    list.addEventListener('click', event => {
      if (secondary.includes(event.target.closest('button'))) showMore(false,true);
    }, true);
    more.addEventListener('keydown', event => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing || (!panel.hidden && area.contains(event.target))) return;
      const items = [...secondary,trigger];
      const index = items.indexOf(event.target);
      if (event.key === 'Escape' && !list.hidden) showMore(false,true);
      else if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
        showMore(true);
        const last = items.length - 1;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? last :
          event.key === 'ArrowUp' ? (index <= 0 ? last : index - 1) : (index + 1) % items.length;
        items[next].focus();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    });
    compact.addEventListener('change',layout);
    layout();
    function position() {
      const box = compact.matches ? list : panel;
      if (box.hidden) return;
      const rect = (compact.matches ? moreButton : trigger).getBoundingClientRect();
      box.style.left = Math.max(8, Math.min(innerWidth - 8, rect.right) - box.offsetWidth) + 'px';
      // Keep the parent rows anchored while branches expand. Scroll inside short menus.
      const top = Math.max(8, Math.min(rect.bottom + 6, innerHeight - 184));
      box.style.top = top + 'px';
      box.style.maxHeight = Math.max(0, innerHeight - top - 8) + 'px';
    }
    render = (code, initial = false) => {
      language = root.lang = current.lang = code;
      current.textContent = languages[code].name;
      translateShell();
      document.getElementById('brand-home').setAttribute('aria-label',text('回到{}',text.brand()));
      bindings.forEach(update => update());
      options.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.language === code)));
      refresh(initial);
      position();
    };
    function toggle(open, focus = false) {
      panel.hidden = !open;
      if (!open) showLanguages(false);
      trigger.setAttribute('aria-expanded', String(open));
      position();
      if (focus) (open ? languageButton : trigger).focus();
    }
    trigger.onclick = () => toggle(panel.hidden, true);
    for (const button of options) button.onclick = async () => {
      const choice = {schema_version:1, language:button.dataset.language,
        updated_at:Math.max(Date.now(), (preference?.updated_at || 0) + 1)};
      const cached = remember(choice);
      render(choice.language);
      finish();
      if (store.ready) {
        try { await store.syncLanguage(); }
        catch (_) { notify(text('语言已切换，未能保存到目录。'), {error:true}); }
      } else if (!cached) notify(text('语言偏好未能保存，下次打开需重新选择。'), {error:true});
    };
    document.getElementById('node-style-open').onclick = () => { finish(); openNodeSize(); };
    area.addEventListener('keydown', event => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
      const key = event.key;
      if (compact.matches && panel.hidden && !['ArrowRight'].includes(key)) return;
      if ((key === 'Escape' || key === 'ArrowLeft') && !choices.hidden) showLanguages(false,true);
      else if ((key === 'Escape' || key === 'ArrowLeft') && !panel.hidden) toggle(false,true);
      else if (key === 'ArrowRight' && event.target === languageButton) showLanguages(true,true);
      else if (key === 'ArrowRight' && event.target === trigger) toggle(true,true);
      else if (['ArrowDown','ArrowUp','Home','End'].includes(key)) {
        if (panel.hidden) toggle(true);
        const controls = choices.contains(event.target) ? options : [...panel.querySelectorAll(':scope > button')];
        const index = controls.indexOf(event.target);
        const last = controls.length - 1;
        const next = key === 'Home' ? 0 : key === 'End' ? last :
          key === 'ArrowUp' ? (index <= 0 ? last : index - 1) : (index + 1) % controls.length;
        controls[next].focus();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    });
    const outside = event => {
      if (compact.matches) {
        if (!list.hidden && !more.contains(event.target)) showMore(false);
      } else if (!panel.hidden && !area.contains(event.target)) toggle(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    window.addEventListener('blur', () => showMore(false));
    window.addEventListener('resize', position);
    render(preference?.language || fallback, true);
  };
  return text;
})();
