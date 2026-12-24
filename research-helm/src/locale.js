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
      ['当前版本 v{}',version]]) {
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
  // A workspace label is not a directory name. Only show an actual HTML
  // filename, decoded once and passed as data, never as a message key.
  text.pageFolder = () => {
    let file = '';
    if (['file:', 'http:', 'https:'].includes(location.protocol)) {
      try { file = decodeURIComponent(location.pathname.split('/').at(-1)); }
      catch (_) { /* An invalid URL escape is not a usable file name. */ }
    }
    return /^[^/\\\x00-\x1f]+\.html?$/i.test(file)
      ? text('包含「{}」的文件夹', file) : text('包含当前网页文件的文件夹');
  };
  text.folderPrompt = (connected = false) => connected
    ? text('请选择{}。', text.pageFolder())
    : text('请选择{}，并允许浏览器读写。', text.pageFolder());
  // Errors from the updater and base store arrive as Chinese text. Only translate
  // known diagnostics on their own channels. In particular, a rollback cause may
  // be an arbitrary OS exception, even a string that also labels a control.
  const updateErrors = new Set([
    '新版网页重建或校验失败。', '本机服务仍在使用中，未强行停止任务。', '另一个服务正在启动，已暂停更新。', '本机服务启动失败。',
    '未收到匹配版本的本机服务就绪通知。', '备份标识无效。', '备份路径无效。', '旧网页备份校验失败。', '更新清单备份校验失败。',
    '更新清单在中断后发生变化，未覆盖。', '备份校验失败。', '恢复清单时发现同名文件。', '原网页恢复校验失败。',
    '安装期间原清单发生变化。', '版本未生效。', '更新期间网页已变化，未覆盖。', '新版网页校验失败。', '安装期间更新清单发生变化。',
    '官方示例快照无效。', '示例包含本机路径或疑似凭据。', '官方示例与版本或指纹不匹配。'
  ]);
  const existingUpdateCauses = new Set([
    '版本号无效。', '清单或记录包含重复字段。', '更新清单包含无效路径。', '更新目标不能是链接或目录联接。',
    '更新目标超出程序目录。', '程序路径无效。', '不是受支持的工作台更新包。', '首发标记必须为布尔值。', '发布仓库授权配置无效。',
    '程序清单中包含两个设置入口。', '程序清单不完整或路径重复。', '需要迁移工作区数据，不能直接安装此版本。', '缺少随包运行环境指纹。',
    '旧版程序清单越界。', '程序文件指纹无效。', '随包 Python 缺少必要依赖。',
    '未找到 Git，请先安装 Git 或配置 HELM_UPDATE_TOKEN。',
    '请先用本机 Git 登录 GitHub，或配置有仓库内容读取权限的 HELM_UPDATE_TOKEN。',
    '下载地址不属于 GitHub。', '授权仅用于 GitHub API。', '发布文件过大。', '授权请求超出当前仓库。',
    '已连接私有仓库，暂时没有正式发布版本。', '无法读取私有发布内容，请检查仓库地址、GitHub 登录和读取权限。',
    '暂时没有可用的正式版本。', '发布包缺少 GitHub 校验值，已停止更新。', '发布文件编号无效。', '下载包校验失败，未安装。',
    '压缩包包含重名文件或文件过多。', '需要包含唯一 update 清单的完整新版发布包。', '程序目录前缀冲突。', '无效的压缩文件。',
    '更新包与当前仓库的授权方式不一致。', '更新目录内容无效。', '压缩包与程序清单不一致，存在漏收或缺失的文件。',
    '完整附件缺少随包运行环境。', '运行环境指纹不匹配。', '网页入口配置无效。',
    '旧网页与已保存的记录不一致。已保留原网页，请先核对并保存节点、结构和确认记录。', '网页和程序版本不同，请重新构建后重试。',
    '本机服务尚未就绪或不支持自动重启，已暂停安装。', '请等待任务结束，再点击“重启程序并更新”。', '请先完成未结束的项目操作。',
    '请先结束当前任务再更新。', '请先处理队列中的任务再更新。', '请先完成待处理的工作区操作。', '当前版本已变动，请重新检查更新。',
    'update 目录已被占用，未覆盖。', '随包 Python 版本不同，需要单独迁移运行环境，未安装。', '更新文件与工作区网页重名。',
    '备份期间网页已变化，请重试。', '下载包校验值无效。', '另一个窗口已下载更高版本，已保留较新的更新包。请重新打开版本面板。',
    '未找到已下载的更新，请重新下载。', '已下载的更新发生变化，请重新检查更新。', '本地更新包缺失或大小异常，请重新下载。',
    '已恢复上次中断的更新，请重新载入网页。', '当前版本已变化，请重新载入网页。', '请先恢复上次更新。', '未知更新操作。',
    '发布包已变化，请重新检查更新。', '当前版本已变化，请重新检查更新。', '更新请求已过期。', '未能完成恢复，备份已保留。',
    '找不到正式发布版本。', '暂时无法访问发布仓库，请稍后重试。', '操作超时，请确认没有其他更新正在进行，或稍后重试。',
    '连接超时或离线，请稍后重试。', '程序清单格式与版本不匹配。', '发布仓库配置无效。', '未找到唯一的完整更新包。',
    '本地更新包校验失败，请重新下载。', '更新未完成，已恢复原版本。', '更新未完成，请核对本机文件。', '更新包格式、版本或来源不匹配。'
  ]);
  const baseErrors = new Set([
    '无效项目 ID', '确认记录的基础版本不匹配', '新增节点重复或 ID 不匹配', '基础正文版本不匹配',
    '确认写入尚未完成，请运行 build.py 恢复', '确认记录与前一版不匹配', '确认记录重放校验失败，已保留上一完整版本'
  ]);
  const projectErrors = new Set([
    '项目或请求编号无效', '项目名称或简介无效', '新项目路径无效', '新项目规则模板缺少正文',
    '新项目规则模板缺少正文标记或工作范围章节', '回收站中的项目仍保留这个目录，请先恢复或使用其他名称。',
    '该日期下已有同名项目目录，请修改项目名称；未覆盖已有项目', '项目清单已被其他程序修改，请重试', '创建请求格式无效',
    '服务已重启，请重试创建；不会重复创建同一个项目', '初始化文件路径超出项目目录', '初始化文件已有其他修改，未覆盖；请核对项目目录',
    '没有完整的已确认旧版，无法自动撤销此项变更', '已确认旧版缺少字段，无法完整恢复；未改动文件', '上次确认版本已变化，请重新打开对照。',
    '节点在查看后已更新，请刷新变更对照再撤销；未覆盖新内容', '此撤销操作已经留档，请刷新并核对回执。', '撤销请求编号无效',
    '节点编号无效', '当前版本快照不匹配', '发布路径无效', '该旧版依赖的内容已变化，无法精确恢复。',
    '研究更新已变化，请刷新后重试。', '项目不存在', '节点不属于该项目', '当前内容已与上次确认版本一致',
    '该旧版依赖的引用内容已变化，无法精确恢复；未改动文件', '发布摘要在准备期间已更新，请刷新后重试',
    '此撤销操作已有写入记录，未重复执行；请核对回执后重新操作', '项目发布摘要已变化，请重新构建后再核对。',
    '发布摘要已变化，请刷新后重试。', '此项目还有已认领任务，请等任务结束后重试撤销', '撤销请求格式无效',
    '服务已重启，此撤销未执行，请核对后重试', '材料位于项目原路径，无法核对原件。请在相关文件中重新选择当前文件或文件夹。',
    '项目文件夹未通过核验。请右键项目标签，选择“重新定位项目文件夹”。', '项目登记或文件夹已变化，请刷新后重新核对。',
    '该文件夹超出范围或已由其他项目使用。请选择舰桥同级的原项目文件夹。',
    '无法核对原项目身份。请找回原项目文件夹及其中的 project-memory 后重试。', '上次定位尚未完成，请右键项目标签重新定位。'
  ]);
  const fileErrors = [
    '程序路径无效：', '程序路径存在别名冲突：', '程序路径指向别名或硬链接：', '禁止更新用户数据或保留路径：',
    '随包 Python 文件已改变，请先核对运行环境：', '程序文件校验失败：', '中断后程序文件又有变化，已保留备份，请核对：',
    '新程序目录与本地目录重名，未覆盖：', '新文件与个人文件重名，未覆盖：', '原程序文件缺失：', '原程序文件有本地修改，未覆盖：',
    '备份期间文件已变化：', '更新期间文件已变化：', '安装后文件校验失败：', '发布副本与程序清单不一致，存在未归类、缺失或变动的文件：'
  ];
  function updateCause(message) {
    if (updateErrors.has(message) || existingUpdateCauses.has(message) || baseErrors.has(message)) return text(message);
    for (const prefix of fileErrors) {
      if (message.startsWith(prefix) && (message.length > prefix.length || prefix === '程序路径无效：')) return text(prefix + '{}', message.slice(prefix.length));
    }
    const space = /^安装空间不足，请至少留出 ([1-9]\d*) MB 可用空间后重试。已保留下载包。$/.exec(message);
    if (space) return text('安装空间不足，请至少留出 {} MB 可用空间后重试。已保留下载包。', space[1]);
    // A folder name can itself contain “ 复制到 ”. Match the known backup file
    // boundary, leaving ambiguous copies and the spelling of both paths alone.
    const start = '中断后网页已被修改，未覆盖。请先另存当前网页并核对编辑，再将 ';
    const end = ' 后重试。', file = 'previous.html', separator = ' 复制到 ';
    if (message.startsWith(start) && message.endsWith(end)) {
      const paths = message.slice(start.length, -end.length);
      const split = paths.indexOf(file + separator);
      if (split > 0 && split === paths.lastIndexOf(file + separator) && /[\\/]/.test(paths[split - 1])) {
        const from = paths.slice(0, split + file.length), to = paths.slice(from.length + separator.length);
        if (to.length > 5 && to.endsWith('.html')) return text(start + '{}' + separator + '{}' + end, from, to);
      }
    }
  }
  function updateDetail(message, levels = 0) {
    if (levels >= 8) return message;
    const begin = '自动恢复未完成。已保留 local/program-backups 下的备份，请重新运行 ', end = ' 恢复。';
    for (const setup of ['SetupOrRepair.cmd','Initialize.cmd']) {
      const prefix = begin + setup + end;
      if (message.startsWith(prefix)) {
        const cause = message.slice(prefix.length);
        return text(begin + '{}' + end + '{}', setup, updateCause(cause) ?? updateDetail(cause, levels + 1));
      }
    }
    const suffix = ' 已恢复原程序和网页。';
    if (message.endsWith(suffix)) {
      const cause = message.slice(0, -suffix.length);
      return text('{}' + suffix, updateCause(cause) ?? updateDetail(cause, levels + 1));
    }
    return updateCause(message) ?? message;
  }
  // Only use this adapter for service diagnostics, never task bodies or answers.
  text.service = (message, source) => {
    if (!languages[language].messages || !message || typeof message !== 'string') return message;
    if (source === 'update-detail') return updateDetail(message);
    if (source === 'program-update') return updateCause(message) ?? message;
    if (updateErrors.has(message)) return message;
    if (baseErrors.has(message)) return source === 'project-trash' || source === 'session-reset' ? text(message) : message;
    if (source === 'pick-files' || source === 'pick-folder') {
      const prefix = source === 'pick-files' ? '文件选择框打开失败：' : '文件夹选择框打开失败：';
      return message.startsWith(prefix) ? text(prefix + '{}', message.slice(prefix.length)) : message;
    }
    if (source === 'pdf-conversion') {
      const page = /^无法转换 PDF 第 ([1-9]\d{0,9}) 页，请核对页码与文件。$/.exec(message);
      if (page && Number(page[1]) <= 2147483647) return text('无法转换 PDF 第 {} 页，请核对页码与文件。', page[1]);
    }
    const label = root.dataset.workspaceLabel;
    const brand = label === '科研舰桥' ? text.brand() : label;
    if (source === 'editor-status' && message === '正在连接独立' + label + '编辑会话') {
      return text('正在连接独立{}编辑会话', brand);
    }
    if (source === 'session-reset' && message === '项目已不存在，请刷新' + label + '后重试') {
      return text('项目已不存在，请刷新{}后重试', brand);
    }
    for (const prefix of ['创建未完成：','撤销未完成：','当前 Codex 无法启用自动审批：','找不到原材料，或文件已被替换，请重新指定材料路径：','材料不存在：','文件夹必须使用本机路径：']) {
      if (message.startsWith(prefix)) {
        const detail = message.slice(prefix.length);
        if (source === 'project-create' && prefix === '创建未完成：' && detail === label + '还有已认领的维护任务，请结束后重试创建') {
          return text('创建未完成：{}', text('{}还有已认领的维护任务，请结束后重试创建', brand));
        }
        if (baseErrors.has(detail)) {
          const matches = (source === 'project-create' && prefix === '创建未完成：') || (source === 'review-revert' && prefix === '撤销未完成：');
          return text(prefix + '{}', matches ? text(detail) : detail);
        }
        return text(prefix + '{}', prefix.endsWith('未完成：') && projectErrors.has(detail) ? text(detail) : detail);
      }
    }
    const count = /^已完成 (\d+\/\d+) 条留言$/.exec(message);
    if (count) return text('已完成 {} 条留言', count[1]);
    const install = /^正在安装 v([\d.]+)…$/.exec(message);
    if (install) return text('正在安装 v{}…', install[1]);
    for (const template of ['已恢复到上次确认版本，{}已重新生成','正在核对并更新{} HTML']) {
      if (message === template.replace('{}', () => label)) return text(template, brand);
    }
    return !message.includes('{}') && Object.hasOwn(helmEnglish, message) ? text(message) : message;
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
