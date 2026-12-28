/* The basic service supplies metadata. Only explicit actions can download or install. */
(() => {
  'use strict';
  function create({build, store, refreshPage, ready, notify}) {
    const trigger = document.getElementById('program-version');
    // Preserve the manifest spelling for requests, receipts and staged downloads.
    const version = build.program_version;
    const full = value => /^\d+\.\d+$/.test(value) ? value + '.0' : value;
    const current = full(version);
    store.updateVersion = build.update_configured ? version : undefined;
    trigger.textContent = 'v' + version.split('.').slice(0,2).join('.');
    const dialog = document.createElement('dialog');
    dialog.className = 'connection-panel';
    dialog.id = 'program-update-dialog';
    dialog.setAttribute('aria-label', '版本与更新');
    dialog.innerHTML = '<div class="connection-row"><span class="update-current"></span>' +
      '<div class="connection-actions"><button class="toolbar-button" id="program-whats-new">查看更新内容</button>' +
      '<button class="toolbar-button" id="program-check">检查更新</button>' +
      '<button class="comment-primary" id="program-install" hidden>更新</button></div></div>' +
      '<p class="connection-detail update-status" role="status" hidden></p>' +
      '<div class="update-notes" hidden></div>';
    document.body.append(dialog);
    const check = dialog.querySelector('#program-check'), install = dialog.querySelector('#program-install');
    const status = dialog.querySelector('.update-status'), notes = dialog.querySelector('.update-notes');
    const currentLabel = dialog.querySelector('.update-current');
    const details = document.createElement('details');
    details.className = 'update-notes';
    details.hidden = true;
    const summary = document.createElement('summary'), reasonText = document.createElement('div');
    details.append(summary, reasonText);
    dialog.append(details);
    const later = document.createElement('button');
    later.className = 'toolbar-button';
    later.id = 'program-later';
    later.textContent = tr('稍后');
    later.hidden = true;
    install.before(later);
    const viewer = dialog.querySelector('#program-whats-new');
    // The first published package still supplies the comparison baseline for its successor.
    const canPreview = ResearchWhatsNew.available(version, build.first_release);
    if (!canPreview) viewer.remove();
    let opening = 0;
    viewer.addEventListener('click', () => {
      if (!canPreview || !dialog.open || complete || (pending && pending !== 'opening')) return;
      ++opening;
      lock('');
      close();
      document.dispatchEvent(new Event('show-release-examples'));
    });
    const successKey = 'program-updated:' + location.pathname;
    try {
      if (sessionStorage.getItem(successKey) === version) {
        sessionStorage.removeItem(successKey);
        setTimeout(() => notify(tr('已更新至 v') + current), 300);
      }
    } catch (_) { /* The version label is still available. */ }

    let target = null, staged = null, pending = '', complete = false;
    let available = null, lastCheck = 0, keepResult = false;
    let statusText = '', installLabel = '';
    function badge() {
      trigger.classList.toggle('has-update', Boolean(available));
      currentLabel.textContent = tr('当前版本 v{}', current);
      trigger.title = currentLabel.textContent + (available ? ' · ' + tr('可更新至 v{}', full(available.version)) : '');
      trigger.setAttribute('aria-label', available ?
        tr('当前版本 v{}，可更新至 v{}，查看更新说明', current, full(available.version)) :
        tr('当前版本 v{}，检查更新', current));
    }
    badge();
    tr.onLanguage(() => {
      badge();
      if (installLabel) install.textContent = tr(installLabel);
      if (typeof statusText === 'function') status.textContent = statusText();
      position();
    });
    function updateNotice(row) {
      if (!build.update_configured || !row || row.current !== version || complete ||
          !Number.isSafeInteger(row.checked_at) || row.checked_at <= lastCheck ||
          typeof row.version !== 'string' || !/^\d{1,6}(\.\d{1,6}){1,2}$/.test(row.version) ||
          row.available !== newer(row.version, version)) return;
      if (row.available && (typeof row.notes !== 'string' || !/^[0-9a-f]{64}$/.test(row.digest))) return;
      lastCheck = row.checked_at;
      available = row.available ? row : null;
      if (!dialog.open && !pending && keepResult) {
        keepResult = false;
        reflect();
      }
      badge();
    }
    function position() {
      if (!dialog.open) return;
      const anchor = trigger.getBoundingClientRect();
      const left = Math.max(8, Math.min(anchor.left, innerWidth - dialog.offsetWidth - 8));
      dialog.style.left = left + 'px';
      dialog.style.top = anchor.bottom + 'px';
      dialog.style.maxHeight = Math.max(0, innerHeight - anchor.bottom - 8) + 'px';
    }
    function message(text, error = false) {
      statusText = text;
      status.textContent = typeof text === 'function' ? text() : text;
      status.hidden = !status.textContent;
      status.dataset.error = String(error);
      position();
    }
    function setInstallLabel(label) {
      installLabel = label;
      install.textContent = tr(label);
    }
    function reflect() {
      trigger.setAttribute('aria-expanded', String(dialog.open));
      trigger.setAttribute('aria-busy', String(Boolean(pending)));
      trigger.toggleAttribute('data-update-active', Boolean(dialog.open || pending || keepResult));
    }
    function lock(action) {
      pending = action;
      reflect();
      if (action && dialog.contains(document.activeElement) && (action !== 'opening' || document.activeElement !== viewer))
        dialog.focus({preventScroll:true});
      viewer.disabled = complete || Boolean(action && action !== 'opening');
      check.disabled = later.disabled = install.disabled = Boolean(action);
    }
    function newer(a, b) {
      const left = a.split('.').map(Number), right = b.split('.').map(Number);
      for (let i=0; i<3; i++) {
        const diff = (left[i] || 0) - (right[i] || 0);
        if (diff) return diff > 0;
      }
      return false;
    }
    // Release notes come from the publisher. Never resolve them against the local workspace.
    let markdown;
    function renderNotes(source) {
      notes.classList.remove('comment-answer-markdown');
      notes.hidden = !source;
      if (source && globalThis.markdownit) {
        try {
          if (!markdown) {
            const parser = globalThis.markdownit({html:false, linkify:false, breaks:true, maxNesting:24});
            parser.validateLink = href => {
              if (!/^https?:\/\//i.test(href)) return false;
              try {
                const url = new URL(href);
                return !url.username && !url.password;
              } catch (_) { return false; }
            };
            parser.renderer.rules.image = (tokens, i) => {
              const image = tokens[i];
              return parser.utils.escapeHtml(image.content.trim() || image.attrGet('src') || '![]()');
            };
            parser.renderer.rules.link_open = (tokens, i, options, _env, renderer) => {
              tokens[i].attrSet('target', '_blank');
              tokens[i].attrSet('rel', 'noopener noreferrer');
              return renderer.renderToken(tokens, i, options);
            };
            markdown = parser;
          }
          const html = markdown.render(source).trim();
          if (html) {
            notes.innerHTML = html;
            notes.classList.add('comment-answer-markdown');
            return;
          }
        } catch (_) { /* Keep the original text readable without the renderer. */ }
      }
      notes.textContent = source;
    }
    function offer(update, downloaded, warning = null) {
      target = update;
      install.hidden = false;
      check.hidden = false;
      later.hidden = !downloaded;
      setInstallLabel(downloaded ? '重启程序并更新' : '下载更新');
      renderNotes((update.notes || '').trim());
      message(() => (warning ? warning() + ' ' : '') + (downloaded ?
        'v' + full(update.version) + tr(' 已下载。请先保存编辑并关闭其他舰桥页面。重启后当前页面会自动刷新，计算机不会重启。') :
        tr('发现新版本 v') + full(update.version) + (document.documentElement.lang==='en' ? '.' : '。') +
        (staged ? tr('已下载的 v') + full(staged.version) + tr(' 将保留到新版下载并校验成功。') : '')), Boolean(warning));
    }
    function reset() {
      details.hidden = true;
      target = null;
      check.hidden = false;
      later.hidden = install.hidden = notes.hidden = true;
      message('');
    }
    function close() {
      if (pending === 'download' || pending === 'install') return;
      dialog.close();
      reflect();
    }
    reflect();
    trigger.addEventListener('click', async () => {
      if (dialog.open) return close();
      if (document.querySelector('dialog:modal')) return;
      if (!pending && !keepResult && !complete) reset();
      dialog.show();
      reflect();
      position();
      if (pending || keepResult || complete || !build.update_configured) return;
      const ticket = ++opening;
      lock('opening');
      try {
        const cached = await store.pendingProgramUpdate();
        if (ticket === opening && cached !== undefined) staged = cached;
      } catch (_) { /* Checking again remains possible if local metadata is unavailable. */ }
      finally { if (ticket === opening) lock(''); }
      if (ticket !== opening) return;
      if (staged?.current !== version || !newer(staged.version, version)) staged = null;
      if (available) {
        const useLocal = staged && (newer(staged.version, available.version) ||
          (available.version === staged.version && available.digest === staged.digest));
        offer(useLocal ? staged : available, Boolean(useLocal));
      } else if (staged) offer(staged, true);
    });
    dialog.addEventListener('close', reflect);
    function handleKeys(event) {
      if (!dialog.open || dialog.matches(':modal')) return;
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        trigger.focus({preventScroll:true});
      }
    }
    dialog.addEventListener('keydown', handleKeys);
    trigger.addEventListener('keydown', handleKeys);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, {passive:true});
    new ResizeObserver(position).observe(dialog);
    // During a read or check, the whole outside gesture belongs to the page.
    ResearchDismiss.bind(dialog, close, () => dialog.open && pending !== 'opening' && pending !== 'check');
    window.addEventListener('beforeunload', event => {
      if (pending === 'install' || pending === 'download') { event.preventDefault(); event.returnValue = ''; }
    });
    async function run(action) {
      if (pending || !dialog.open || document.querySelector('dialog:modal')) return;
      if (complete) {
        if (ready()) refreshPage();
        else message(() => tr('请先保存编辑并等待任务结束，再重新载入网页。'), true);
        return;
      }
      keepResult = true;
      if (!build.update_configured) {
        message(() => tr('当前版本尚未配置发布仓库。配置后即可检查更新。'));
        return;
      }
      if (action === 'install' && !ready()) {
        message(() => tr('请先保存编辑并等待任务结束，再点击“重启程序并更新”。更新包已保留。'), true);
        return;
      }
      if (action === 'check') reset();
      else {
        dialog.close();
        dialog.showModal();
        position();
      }
      details.hidden = true;
      lock(action);
      message(() => ({check:tr('正在检查更新…'),download:tr('正在下载 v') + full(target?.version) + tr('，请保持页面打开…'),
        install:tr('正在检查工作区和可用空间…')})[action]);
      try {
        if (!store.ready) {
          await store.connect();
          if (action === 'check') {
            const cached = await store.pendingProgramUpdate().catch(() => null);
            staged = cached?.current === version && newer(cached.version, version) ? cached : null;
          }
        }
        const result = await store.launchRequest('program-update', {
          action, current:version, version:target?.version, digest:target?.digest
        }, message);
        if (action === 'check') updateNotice({...result, current:version});
        if (action === 'download') {
          staged = result;
          offer(result, true);
        } else if (action === 'install') {
          complete = true;
          available = null;
          badge();
          check.hidden = later.hidden = notes.hidden = true;
          setInstallLabel('重新载入');
          message(() => tr('已更新至 v') + full(result.version) + tr('，正在刷新页面…'));
          try { sessionStorage.setItem(successKey, result.version); } catch (_) {}
          lock('');
          refreshPage();
        } else if (result.available && (!staged || newer(result.version, staged.version) ||
                   (result.version === staged.version && result.digest !== staged.digest))) {
          offer(result, false);
        } else if (staged) offer(staged, true);
        else message(() => tr('当前已是最新版本。'));
      } catch (error) {
        const reason = () => {
          if (error.name === 'AbortError') return tr('已取消连接。');
          if (error.writeDenied) return tr('未获得文件写入授权，内容尚未保存。');
          return typeof error.updateMessage === 'function' ? error.updateMessage() : error.message;
        };
        if (error.reload) {
          reset();
          complete = true;
          check.hidden = true;
          install.hidden = false;
          setInstallLabel('重新载入');
          message(reason, true);
        } else if (error.detail) {
          if (error.recovery) reset();
          notes.hidden = true;
          details.open = details.hidden = false;
          message(() => {
            summary.textContent = error.recovery ? tr('查看恢复说明') : tr('查看详情');
            reasonText.textContent = tr.service(error.detail, 'update-detail');
            return reason();
          }, true);
        } else if (action === 'install' && error.redownload) {
          staged = null;
          check.hidden = later.hidden = false;
          setInstallLabel('重新下载');
          message(reason, true);
        } else if (staged && action !== 'install') offer(staged, true, reason);
        else {
          if (action === 'download') setInstallLabel('重新下载');
          message(reason, true);
        }
      } finally {
        lock('');
        if (dialog.matches(':modal')) {
          dialog.close();
          dialog.show();
          position();
        }
      }
    }
    later.addEventListener('click', () => { keepResult = false; close(); });
    check.addEventListener('click', () => run('check'));
    install.addEventListener('click', () => run(target === staged ? 'install' : 'download'));
    return updateNotice;
  }
  globalThis.ResearchProgramUpdate = {create};
})();
