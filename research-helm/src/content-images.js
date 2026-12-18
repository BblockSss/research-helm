(() => {
  'use strict';

  const imageLine = /^[ \t]*!\[([^\]\r\n]*)\]\((?:<([^<>\r\n]+)>|([^\s()<>]+))\)[ \t]*$/;
  const assetDirectory = 'data/images';
  const formats = {png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp',
    svg:'image/svg+xml', gif:'image/gif', avif:'image/avif', bmp:'image/bmp', ico:'image/x-icon'};
  function extension(name) {
    const dot = name.lastIndexOf('.');
    return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
  }
  function mime(name) {
    const ext = extension(name);
    return Object.hasOwn(formats, ext) ? formats[ext] : '';
  }

  let preview;
  function openPreview(image) {
    if (!preview) {
      const dialog = document.createElement('dialog');
      dialog.id = 'content-image-preview';
      dialog.className = 'comment-dialog content-image-preview';
      dialog.setAttribute('aria-label', tr('图片预览'));
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'toolbar-button';
      close.textContent = tr('关闭');
      const enlarged = document.createElement('img');
      dialog.append(close, enlarged);
      document.body.append(dialog);
      close.addEventListener('click', () => dialog.close());
      dialog.addEventListener('close', () => {
        if (dialog.open) return;
        enlarged.removeAttribute('src');
        preview.trigger?.focus({preventScroll:true});
        preview.trigger = null;
      });
      globalThis.ResearchDismiss.bind(dialog);
      preview = {dialog, enlarged, trigger:null};
    }
    const {dialog, enlarged} = preview;
    if (dialog.open) return;
    preview.trigger = image;
    enlarged.alt = image.alt;
    enlarged.src = image.currentSrc || image.src;
    dialog.style.setProperty('--image-ratio', image.naturalWidth / image.naturalHeight);
    dialog.showModal();
  }

  function enablePreview(image) {
    image.tabIndex = 0;
    image.setAttribute('role', 'button');
    image.setAttribute('aria-haspopup', 'dialog');
    image.setAttribute('aria-label', image.alt ? tr('放大图片 ') + image.alt : tr('放大图片'));
    const activate = event => {
      if (!image.naturalWidth || !image.naturalHeight) return;
      event.preventDefault();
      openPreview(image);
    };
    image.addEventListener('click', activate);
    image.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.stopPropagation();
        activate(event);
      }
    });
  }

  function imageParts(value) {
    if (!value) return null;
    try {
      const parts = decodeURIComponent(value).split('/');
      if (!mime(parts.at(-1))) return null;
      if (parts.some(part => !part || /[<>:"\\|?*\x00-\x1f]|[. ]$/.test(part))) return null;
      // Saved node edits and receipts can still contain the former image path.
      if (parts[0] === 'assets' && ['正文图片','images'].includes(parts[1])) parts.splice(0,2,'data','images');
      return parts;
    } catch (_) { return null; }
  }

  const managed = parts => parts[0] === 'data' && parts[1] === 'images';
  const localParts = (parts, projectId) => managed(parts) ? parts : ['data', 'images', projectId, 'project', ...parts];

  function source(value, projectDirectory, projectId) {
    const parts = imageParts(value);
    if (!parts) return null;
    const local = managed(parts) || Boolean(projectId);
    if (!local && !projectDirectory) return null;
    const path = local ? localParts(parts, projectId) : [...projectDirectory.split('/'), ...parts];
    return new URL((local ? './' : '../') + path.map(encodeURIComponent).join('/'), document.baseURI).href;
  }

  function* references(value) {
    if (typeof value === 'string' && value.includes('![')) {
      for (const line of value.split(/\r?\n/)) {
        const match = imageLine.exec(line);
        const parts = match && imageParts(match[2] || match[3]);
        if (parts) yield parts;
      }
    } else if (value && typeof value === 'object') {
      for (const item of Object.values(value)) yield* references(item);
    }
  }

  async function imageHandle(root, parts, create = false) {
    let folder = root;
    for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, {create});
    return folder.getFileHandle(parts.at(-1), {create});
  }

  async function ensureNodeImages(root, projectId, content) {
    let sourceDirectory;
    const checked = new Set();
    for (const parts of references(content)) {
      if (!root) throw new Error(tr('保存插图前，请连接当前网页所在目录。'));
      if (!globalThis.ResearchNodeEditor.validNodeId(projectId)) throw new Error(tr('图片所属项目无效。'));
      const target = localParts(parts, projectId);
      const key = target.join('/');
      if (checked.has(key)) continue;
      checked.add(key);
      try {
        if ((await (await imageHandle(root, target)).getFile()).size) continue;
      } catch (error) { if (error.name !== 'NotFoundError') throw error; }
      if (managed(parts)) throw new Error(tr('图片文件缺失，请用「插图」重新导入：') + key);
      if (!sourceDirectory) {
        const data = JSON.parse(document.getElementById('research-data').textContent);
        const project = data.projects.find(p => p.root_id === projectId);
        if (!project) throw new Error(tr('无法确定图片所属的研究项目。'));
        try { sourceDirectory = await window.showDirectoryPicker({mode: 'read', startIn: root.launcher ? undefined : root}); }
        catch (error) { throw new Error(tr('复制插图需要读取研究项目目录。请重新保存并选择 ') + project.directory + tr('，或用「插图」导入图片。')); }
        if (sourceDirectory.name !== project.directory.split('/').at(-1)) throw new Error(tr('请选择研究项目目录：') + project.directory);
      }
      const file = await (await imageHandle(sourceDirectory, parts)).getFile();
      if (!file.size) throw new Error(tr('原图片为空：') + parts.join('/'));
      const stream = await (await imageHandle(root, target, true)).createWritable();
      try { await stream.write(file); await stream.close(); }
      catch (error) { try { await stream.abort(); } catch (_) {} throw error; }
    }
  }

  function textOnly(text) {
    if (!text.includes('![')) return text;
    return text.split(/\r?\n/).filter(line => !imageLine.test(line)).join('\n');
  }

  function renderText(element, projectDirectory, projectId) {
    const text = element.textContent;
    if (!text.includes('![')) return globalThis.ResearchMath.renderText(element);
    const fragment = document.createDocumentFragment();
    let lines = [];
    const flushText = () => {
      if (!lines.length) return;
      const span = document.createElement('span');
      span.textContent = lines.join('\n');
      fragment.append(...globalThis.ResearchMath.renderText(span).childNodes);
      lines = [];
    };
    for (const line of text.split(/\r?\n/)) {
      const match = imageLine.exec(line);
      const url = match && source(match[2] || match[3], projectDirectory, projectId);
      if (!url) { lines.push(line); continue; }
      flushText();
      const img = document.createElement('img');
      img.className = 'overview-content-image';
      img.alt = match[1];
      img.loading = 'lazy';
      img.decoding = 'async';
      img.src = url;
      enablePreview(img);
      fragment.append(img);
    }
    if (!fragment.childNodes.length) return globalThis.ResearchMath.renderText(element);
    flushText();
    element.replaceChildren(fragment);
    return element;
  }

  globalThis.ResearchImages = {source, ensureNodeImages, textOnly, renderText, assetDirectory, extension, mime, enablePreview, imageParts, imageHandle, imageLine};
})();
