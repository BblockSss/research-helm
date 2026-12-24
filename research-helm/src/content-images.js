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

  function createPreview() {
    const dialog = document.createElement('dialog');
    dialog.id = 'content-image-preview';
    dialog.className = 'comment-dialog content-image-preview';
    const close = document.createElement('button');
    close.type = 'button';
    close.autofocus = true;
    const enlarged = document.createElement('img');
    enlarged.draggable = false;
    const hint = document.createElement('span');
    hint.id = 'image-preview-hint';
    dialog.setAttribute('aria-describedby', hint.id);
    dialog.append(close, enlarged, hint);
    document.body.append(dialog);
    globalThis.ResearchDismiss.bind(dialog);
    function labels() {
      dialog.setAttribute('aria-label', tr('图片预览'));
      close.textContent = tr('关闭');
      hint.textContent = tr('滚轮缩放 · 拖动平移 · 双击还原');
    }
    labels();
    tr.onLanguage(labels);

    // Offsets are in viewport pixels, relative to the middle of the fitted image.
    let trigger, ratio, release, width, height, fitWidth, fitHeight, scale, x, y;
    let drag, backgroundClick, heldEscape;
    function paint() {
      // Keep a reachable strip on screen even for a narrow image or a long drag.
      const limit = (offset, view, size) => {
        const edge = (view + size) / 2 - Math.min(64, view / 2, size / 2);
        return Math.max(-edge, Math.min(edge, offset));
      };
      x = limit(x, width, fitWidth * scale);
      y = limit(y, height, fitHeight * scale);
      enlarged.style.transform = `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) scale(${scale})`;
    }
    function layout(reset) {
      width = dialog.clientWidth;
      height = dialog.clientHeight;
      const previous = fitWidth;
      fitWidth = Math.min(Math.max(1, width - 32), (height - 2 * Math.min(56, height * .18)) * ratio);
      fitHeight = fitWidth / ratio;
      enlarged.style.width = fitWidth + 'px';
      enlarged.style.height = fitHeight + 'px';
      if (reset) { scale = 1; x = y = 0; }
      else { x *= fitWidth / previous; y *= fitWidth / previous; }
      paint();
    }
    function zoom(factor, anchorX = width / 2, anchorY = height / 2) {
      const next = Math.max(.25, Math.min(16, scale * factor));
      // Leave the same image point under the pointer, including after panning.
      x += (anchorX - width / 2 - x) * (1 - next / scale);
      y += (anchorY - height / 2 - y) * (1 - next / scale);
      scale = next;
      paint();
    }
    dialog.addEventListener('wheel', event => {
      event.preventDefault();
      event.stopPropagation();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
      zoom(Math.exp(-event.deltaY * unit * .002), event.clientX, event.clientY);
    }, {passive:false});
    enlarged.addEventListener('dblclick', () => layout(true));

    function endDrag() {
      drag = null;
      enlarged.classList.remove('dragging');
    }
    dialog.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      backgroundClick = false;
      if (event.target !== enlarged && event.target !== dialog) return;
      event.preventDefault();
      drag = {id:event.pointerId, image:event.target === enlarged, x:event.clientX, y:event.clientY};
      if (drag.image) {
        enlarged.setPointerCapture(event.pointerId);
        enlarged.classList.add('dragging');
      }
    });
    dialog.addEventListener('pointermove', event => {
      if (drag?.id !== event.pointerId) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (!drag.image) {
        if (Math.hypot(dx, dy) >= 8) endDrag();
        return;
      }
      x += dx; y += dy;
      drag.x = event.clientX; drag.y = event.clientY;
      paint();
    });
    dialog.addEventListener('pointerup', event => {
      if (drag?.id !== event.pointerId) return;
      backgroundClick = !drag.image && event.target === dialog && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 8;
      endDrag();
    });
    for (const type of ['pointercancel', 'lostpointercapture']) {
      dialog.addEventListener(type, event => { if (drag?.id === event.pointerId) endDrag(); });
    }
    dialog.addEventListener('click', event => {
      if (event.target === dialog && backgroundClick) dialog.close();
      backgroundClick = false;
    });

    // Holding Escape must not also dismiss the reader or editor underneath.
    window.addEventListener('keydown', event => {
      if (heldEscape && event.key === 'Escape' && event.repeat) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    }, true);
    window.addEventListener('keyup', event => { if (event.key === 'Escape') heldEscape = false; }, true);
    window.addEventListener('blur', () => { heldEscape = false; endDrag(); });
    dialog.addEventListener('keydown', event => {
      if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
      switch (event.key) {
        case 'Escape': heldEscape = true; return;
        case '+': case '=': zoom(1.25); break;
        case '-': zoom(.8); break;
        case '0': layout(true); break;
        case 'ArrowLeft': x -= 40; paint(); break;
        case 'ArrowRight': x += 40; paint(); break;
        case 'ArrowUp': y -= 40; paint(); break;
        case 'ArrowDown': y += 40; paint(); break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
    });
    window.addEventListener('resize', () => { if (dialog.open) layout(false); });
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      endDrag();
      enlarged.removeAttribute('src');
      release?.();
      release = null;
      trigger?.focus({preventScroll:true});
      trigger = null;
    });
    return (image, origin = image, dispose = null) => {
      if (dialog.open) return false;
      // A new activation may precede the previous dialog's queued close event.
      release?.();
      release = dispose;
      trigger = origin;
      ratio = image.naturalWidth / image.naturalHeight;
      enlarged.alt = image.alt;
      enlarged.src = image.currentSrc || image.src;
      dialog.showModal();
      layout(true);
      return true;
    };
  }

  let openPreview;
  // The reader supplies the verified bytes. Never reload the material by path.
  async function previewMaterial(data, origin, current) {
    const limit = 32 * 1024 * 1024;
    let url, shown = false;
    try {
      const actual = new URL(data.href);
      const path = decodeURIComponent(actual.pathname);
      if (actual.protocol !== 'file:' || actual.host || !/^\/[a-z]:\/[^:\\\x00-\x1f]+$/i.test(path) ||
          !data.mime || mime(path) !== data.mime || typeof data.image !== 'string' || !data.image) throw 'image_type';
      if (data.image.length > 4 * Math.ceil(limit / 3)) throw 'image_size';
      let bytes;
      if (Uint8Array.fromBase64) bytes = Uint8Array.fromBase64(data.image);
      else {
        const raw = atob(data.image);
        bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      }
      if (bytes.length > limit) throw 'image_size';
      const image = new Image();
      image.alt = origin.textContent;
      url = URL.createObjectURL(new Blob([bytes], {type:data.mime}));
      image.src = url;
      await image.decode();
      if (!current()) return;
      if (!image.naturalWidth || !image.naturalHeight) throw 'image_type';
      openPreview ??= createPreview();
      shown = openPreview(image, origin, () => URL.revokeObjectURL(url));
    } catch (error) {
      throw error === 'image_size' ? error : 'image_type';
    } finally {
      if (url && !shown) URL.revokeObjectURL(url);
    }
  }

  function enablePreview(image) {
    image.tabIndex = 0;
    image.setAttribute('role', 'button');
    image.setAttribute('aria-haspopup', 'dialog');
    image.setAttribute('aria-label', image.alt ? tr('放大图片 ') + image.alt : tr('放大图片'));
    const activate = event => {
      if (!image.naturalWidth || !image.naturalHeight) return;
      event.preventDefault();
      openPreview ??= createPreview();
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

  function imageImportError(describe) {
    return Object.assign(Error(describe()), {describeImageImport: describe});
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
      if (managed(parts)) throw imageImportError(() => tr('图片文件缺失，请用「插入图片」重新导入：') + key);
      if (!sourceDirectory) {
        const data = JSON.parse(document.getElementById('research-data').textContent);
        const project = data.projects.find(p => p.root_id === projectId);
        if (!project) throw new Error(tr('无法确定图片所属的研究项目。'));
        try { sourceDirectory = await window.showDirectoryPicker({mode: 'read', startIn: root.launcher ? undefined : root}); }
        catch (error) { throw imageImportError(() => tr('复制插图需要读取研究项目目录。请重新保存并选择 ') + project.directory + tr('，或用「插入图片」导入图片。')); }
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

  globalThis.ResearchImages = {source, ensureNodeImages, textOnly, renderText, assetDirectory, extension, mime, enablePreview, previewMaterial, imageParts, imageHandle, imageLine};
})();
