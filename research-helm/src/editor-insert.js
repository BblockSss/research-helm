(() => {
  'use strict';

  const {workspaceLabel, workspaceScheme} = document.documentElement.dataset;

  function create(store, materials) {
    const el = (tag, classes, text) => {
      const element = document.createElement(tag);
      element.className = classes;
      if (text) element.textContent = text;
      return element;
    };
    const button = (classes, text, action) => {
      const element = el('button', classes, text);
      element.type = 'button';
      element.addEventListener('click', action);
      return element;
    };
    const menu = el('div', 'node-context-menu');
    menu.id = 'inline-insert-menu';
    menu.hidden = true;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', tr('插入内容'));
    const filePicker = el('input', '');
    filePicker.id = 'inline-image-file';
    filePicker.type = 'file';
    filePicker.hidden = true;
    const dialog = el('dialog', 'comment-dialog inline-image-dialog');
    dialog.id = 'inline-image-dialog';
    dialog.setAttribute('aria-label', tr('插入图片'));
    const status = el('p', 'comment-help');
    status.setAttribute('role', 'status');
    let target = null, selection = null, pending = null, pdf = null, busy = false;

    const projections = new WeakMap();
    function focusField(input, start = input.selectionStart, end = input.selectionEnd) {
      const projection = projections.get(input);
      if (projection) { projection.select(start, end); return; }
      input.focus({preventScroll:true});
      input.setSelectionRange(start, end);
    }
    function restoreCaret(anchor) {
      if (!anchor?.input.isConnected) return;
      focusField(anchor.input, anchor.start, anchor.end);
    }
    function closeMenu() {
      menu.hidden = true;
      restoreCaret(target);
    }
    function closeDialog() {
      if (busy) return;
      dialog.close();
      restoreCaret(selection);
      selection = pending = pdf = null;
    }
    function replace({input, start, end}, text, selectStart = text.length, selectEnd = selectStart) {
      input.setRangeText(text, start, end, 'end');
      input.setSelectionRange(start + selectStart, start + selectEnd);
      input.dispatchEvent(new Event('input', {bubbles:true}));
      focusField(input, start + selectStart, start + selectEnd);
    }
    function asLine({input, start, end}, text) {
      return (start && input.value[start - 1] !== '\n' ? '\n' : '') + text
        + (input.value[end] === '\n' ? '' : '\n');
    }
    const fits = ({input, start, end}, text) => input.value.length - (end - start) + text.length <= input.maxLength;

    function insertFormula() {
      closeMenu();
      const tex = target.input.value.slice(target.start, target.end).trim();
      const text = tex.includes('\n') ? asLine(target, '$$\n' + tex + '\n$$') : '$' + (tex || 'x') + '$';
      if (fits(target, text)) replace(target, text, tex ? text.length : 1, tex ? text.length : 2);
      else {
        target.input.setCustomValidity(tr('插入后超过本栏长度限制。'));
        target.input.reportValidity();
        target.input.setCustomValidity('');
      }
    }
    function chooseImage() {
      closeMenu();
      selection = target;
      filePicker.value = '';
      filePicker.click();
    }
    const materialDialog = el('dialog', 'comment-dialog material-link-dialog');
    materialDialog.setAttribute('aria-label', tr('添加材料引用'));
    const list = el('div', 'material-link-list');
    const message = el('p', 'comment-help');
    message.setAttribute('role', 'status');
    let checked = new Set(), editingCitation = null;
    function closeMaterials() {
      materialDialog.close();
      restoreCaret(target);
    }
    const confirm = button('comment-primary', tr('插入引用'), () => {
      if (!target?.input.isConnected) { closeMaterials(); return; }
      const ids = materials.list().filter(file => checked.has(file.id)).map(file => encodeURIComponent(file.id));
      if (!ids.length && !editingCitation) return;
      const caret = editingCitation ? target : {...target, start: target.end};
      if (editingCitation && caret.input.value.slice(caret.start, caret.end) !== editingCitation) {
        message.textContent = tr('原引用已变化，请关闭后重新选择。'); return;
      }
      const prefix = editingCitation ? editingCitation.slice(0, editingCitation.indexOf(':') + 1)
        : document.documentElement.lang === 'en' ? '[[source:' : '[[材料:';
      const token = ids.length ? prefix + ids.join(',') + ']]' : '';
      if (!fits(caret, token)) { message.textContent = tr('本栏剩余空间不足。'); return; }
      materialDialog.close();
      replace(caret, token);
    });
    function addEntry(folder) {
      const anchor = {...target};
      materialDialog.close();
      materials.add(anchor.input.dataset.editPath, input => {
        target = {...anchor, input};
        showMaterials();
      }, folder);
    }
    const addMaterial = button('toolbar-button', tr('添加材料'), () => addEntry(false));
    const addFolder = button('toolbar-button', tr('添加文件夹'), () => addEntry(true));
    const header = el('div', 'comment-dialog-header');
    const heading = el('h2', '', tr('添加材料引用'));
    header.append(heading, button('toolbar-button', tr('关闭'), closeMaterials));
    const body = el('div', 'dialog-body');
    const materialActions = el('div', 'comment-editor-actions');
    materialActions.append(confirm, addMaterial, addFolder);
    body.append(list, message, materialActions);
    materialDialog.append(header, body);
    document.body.append(materialDialog);
    globalThis.ResearchDismiss.bind(materialDialog, closeMaterials);
    function updateConfirm() {
      confirm.disabled = !checked.size && !editingCitation;
      confirm.textContent = editingCitation ? (checked.size ? tr('更新引用') : tr('移除此处引用')) : tr('插入引用');
    }
    function showMaterials() {
      heading.textContent = editingCitation ? tr('修改材料引用') : tr('添加材料引用');
      materialDialog.setAttribute('aria-label', heading.textContent);
      const files = materials.list();
      checked = new Set(files.filter(file => checked.has(file.id)).map(file => file.id));
      list.replaceChildren(...files.map((file, index) => {
        const row = el('label', 'material-option');
        const box = el('input', '');
        box.type = 'checkbox';
        box.checked = checked.has(file.id);
        box.addEventListener('change', () => {
          if (box.checked) checked.add(file.id); else checked.delete(file.id);
          updateConfirm();
        });
        row.append(box, el('span', '', '[' + (index + 1) + '] ' + (file.kind === 'folder' ? tr('文件夹 · ') : '') + (file.title || file.path || tr('未命名材料'))));
        return row;
      }));
      message.textContent = files.length ? '' : tr('本节点还没有材料，可先添加文件、网址或文件夹。');
      updateConfirm();
      materialDialog.showModal();
      (list.querySelector('input') || addMaterial).focus();
    }
    function chooseMaterial() {
      closeMenu();
      editingCitation = null;
      checked.clear();
      showMaterials();
    }
    const commands = [[tr('插入公式'), insertFormula], [tr('插入图片'), chooseImage], [tr('添加材料引用'), chooseMaterial]];
    const [formula, image, material] = commands.map(([label, run]) => button('context-menu-item', label, run));
    image.dataset.browserInput = 'Click the control in this tab. The user must choose the image in the file picker.';
    for (const item of [formula, image, material]) item.setAttribute('role', 'menuitem');
    menu.append(formula, image, material);
    menu.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const items = [...menu.children];
        const step = event.key === 'ArrowDown' ? 1 : -1;
        items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
      }
    });

    const choose = button('comment-primary', tr`选择${tr.brand()}文件夹并插入`, () => pdf ? authorizePdf() : insertImage());
    const close = button('toolbar-button', tr('关闭'), closeDialog);
    const pageLabel = el('label', 'inline-pdf-page', tr('PDF 页码'));
    const pageInput = el('input', '');
    pageInput.type = 'number';
    pageInput.min = '1';
    pageInput.max = '2147483647';
    pageInput.required = true;
    pageLabel.append(pageInput);
    const formatLinks = ['svg', 'png'].map(format => {
      const link = el('a', 'comment-primary');
      tr.onLanguage(() => link.textContent = tr('转 ') + format.toUpperCase());
      link.href = `${workspaceScheme}://convert-pdf`;
      link.dataset.format = format;
      link.addEventListener('click', event => {
        if (!pdf?.root || busy || !pageInput.reportValidity()) {
          event.preventDefault();
          return;
        }
        convertPdf(format, pageInput.valueAsNumber);
      });
      return link;
    });
    const actions = el('div', 'inline-image-actions');
    actions.append(...formatLinks, choose, close);
    dialog.append(el('h2', '', tr('插入图片')), status, pageLabel, actions);
    document.body.append(menu, filePicker, dialog);
    globalThis.ResearchDismiss.bind(menu, closeMenu, () => !menu.hidden);
    globalThis.ResearchDismiss.bind(dialog, closeDialog);

    async function insertImage(root = null) {
      if (!pending || busy) return;
      busy = true;
      choose.disabled = close.disabled = true;
      status.textContent = root ? tr('正在复制图片…') : tr`请选择当前 HTML 所在的${tr.brand()}目录。`;
      try {
        const directory = root || await store.pickImageRoot();
        await store.copyImage(pending.file, selection.projectId, pending.filename, directory);
        const selected = selection, text = pending.text;
        busy = false;
        closeDialog();
        if (selected.input.isConnected) replace(selected, text);
      } catch (error) {
        status.textContent = error.name === 'AbortError'
          ? tr('已取消目录选择，可以重新选择。')
          : tr('图片尚未插入。') + error.message;
        choose.hidden = false;
      } finally {
        busy = false;
        choose.disabled = close.disabled = false;
      }
    }

    function showPdfChoices() {
      pageLabel.hidden = !pdf;
      for (const link of formatLinks) {
        link.hidden = !pdf;
        link.setAttribute('aria-disabled', String(!pdf?.root || busy));
      }
      if (pdf) {
        choose.hidden = !!pdf.root;
        choose.textContent = tr`选择${tr.brand()}文件夹`;
        status.textContent = pdf.root ? tr('选择页码和转换格式。SVG 适合矢量图，PNG 适合扫描页。')
          : tr`首次转换需授权${tr.brand()}根目录。选择目录后即可转换。`;
      }
    }
    async function authorizePdf() {
      if (!pdf || busy) return;
      busy = choose.disabled = close.disabled = true;
      try {
        pdf.root = await store.pickImageRoot();
        busy = false;
        showPdfChoices();
        formatLinks[0].focus();
      } catch (error) {
        status.textContent = error.name === 'AbortError' ? tr('已取消目录选择，可以重新选择。') : error.message;
      } finally {
        busy = choose.disabled = close.disabled = false;
      }
    }
    async function convertPdf(format, page) {
      const {file, root} = pdf;
      busy = choose.disabled = close.disabled = pageInput.disabled = true;
      showPdfChoices();
      status.textContent = tr('正在转换第 ') + page + tr(' 页。如有提示，请允许打开本机转换器。');
      let converted;
      try {
        converted = await store.convertPdf(file, format, page, root);
      } catch (error) {
        status.textContent = error.message;
      } finally {
        busy = choose.disabled = close.disabled = pageInput.disabled = false;
        for (const link of formatLinks) link.setAttribute('aria-disabled', 'false');
      }
      if (!converted) return;
      pdf = null;
      showPdfChoices();
      choose.textContent = tr`选择${tr.brand()}文件夹并插入`;
      await prepareImage(converted, root);
    }
    async function prepareImage(file, selectedRoot = null) {
      const images = globalThis.ResearchImages;
      const ext = images.extension(file.name), mime = images.mime(file.name);
      if (!mime) {
        status.textContent = tr('请将文件另存为 PNG、JPEG、WebP 或 SVG，再选择导出的图片。');
        return;
      }
      const filename = crypto.randomUUID() + '.' + ext;
      const alt = file.name.slice(0, -(ext.length + 1)).replace(/[\[\]\r\n\\]/g, ' ').trim() || '插图';
      const path = [images.assetDirectory, selection.projectId, filename].join('/');
      const text = asLine(selection, '![' + alt + '](' + path + ')');
      if (!fits(selection, text)) {
        status.textContent = tr('本栏剩余空间不足，缩短正文后可重试插入。');
        return;
      }
      busy = true;
      close.disabled = true;
      status.textContent = tr('正在检查图片…');
      const preview = URL.createObjectURL(file.slice(0, file.size, mime));
      try {
        const img = new Image();
        img.src = preview;
        await img.decode();
      } catch (_) {
        status.textContent = tr('这个文件无法显示，请确认原图可打开，或重新导出为 PNG。');
        return;
      } finally {
        URL.revokeObjectURL(preview);
        busy = false;
        close.disabled = false;
      }
      const request = pending = {file, filename, text};
      const root = selectedRoot || await store.availableImageRoot();
      if (!dialog.open || pending !== request) return;
      if (root) await insertImage(root);
      else {
        status.textContent = tr`首次插图需要授权写入${tr.brand()}图片目录。请选择当前 HTML 所在的${tr.brand()}根目录。`;
        choose.hidden = false;
        choose.focus();
      }
    }
    filePicker.addEventListener('change', async () => {
      const file = filePicker.files[0];
      if (!file || !selection?.input.isConnected) return;
      choose.hidden = true;
      choose.textContent = tr`选择${tr.brand()}文件夹并插入`;
      showPdfChoices();
      dialog.showModal();
      if (globalThis.ResearchImages.extension(file.name) === 'pdf') {
        const request = pdf = {file, root:null};
        pageInput.value = '1';
        showPdfChoices();
        const root = await store.availableImageRoot();
        if (!dialog.open || pdf !== request || pdf.root) return;
        pdf.root = root;
        showPdfChoices();
        return;
      }
      await prepareImage(file);
    });
    filePicker.addEventListener('cancel', () => {
      restoreCaret(selection);
      selection = null;
    });

    // Stored offsets always refer to the original text, including the stable material IDs.
    function renderCitations(element, value) {
      const fragments = document.createDocumentFragment();
      const numbers = new Map(materials.list().map((file, index) => [file.id, index + 1]));
      let end = 0;
      for (const match of value.matchAll(/\[\[(?:材料|source):([^\]\s]+)\]\]/g)) {
        let ids;
        try { ids = match[1].split(',').map(decodeURIComponent); } catch (_) { continue; }
        const found = ids.map(id => numbers.get(id)).filter(Boolean).sort((a,b) => a-b);
        const label = [...new Set(found)].join(', ') + (ids.some(id => !numbers.has(id)) ? (found.length ? ', ' : '') + tr('已移除') : '');
        const chip = el('button', 'edit-citation', '[' + label + ']');
        chip.type = 'button';
        chip.contentEditable = 'false';
        chip.dataset.citation = match[0];
        chip.dataset.citationOffset = match.index;
        chip.setAttribute('aria-label', tr('修改材料引用 ') + chip.textContent);
        chip.title = tr('修改材料引用');
        fragments.append(value.slice(end, match.index), chip);
        end = match.index + match[0].length;
      }
      fragments.append(value.slice(end));
      element.replaceChildren(fragments);
    }
    function rawText(node) {
      if (node.nodeType === Node.TEXT_NODE) return node.data;
      if (node.dataset?.citation) return node.dataset.citation;
      if (node.nodeName === 'BR') return node.nextSibling ? '\n' : '';
      return Array.from(node.childNodes, child =>
        (child.nodeName === 'DIV' && child.previousSibling ? '\n' : '') + rawText(child)).join('');
    }
    function rawOffset(surface, node, offset) {
      const prefix = document.createRange();
      prefix.selectNodeContents(surface);
      prefix.setEnd(node, offset);
      return rawText(prefix.cloneContents()).length;
    }
    function editCitation(input, start, token, projectId) {
      editingCitation = token;
      target = {input, start, end:start + token.length, projectId};
      checked = new Set(token.slice(token.indexOf(':') + 1, -2).split(',').map(decodeURIComponent));
      showMaterials();
    }
    function projectCitations(input, projectId) {
      const surface = el('div', 'inline-text-input citation-editor');
      surface.contentEditable = 'plaintext-only';
      surface.setAttribute('role', 'textbox');
      surface.setAttribute('aria-multiline', 'true');
      surface.setAttribute('aria-label', input.getAttribute('aria-label'));
      input.hidden = true;
      input.after(surface);
      const render = () => renderCitations(surface, input.value);
      function point(offset, parent = surface) {
        let index = 0;
        for (const child of parent.childNodes) {
          if (child.nodeName === 'DIV' && child.previousSibling) {
            if (!offset) return [parent, index];
            offset--;
          }
          const size = rawText(child).length;
          if (offset <= size) {
            if (child.nodeType === Node.TEXT_NODE) return [child, offset];
            if (child.nodeName === 'DIV') return point(offset, child);
            return [parent, index + Number(offset > 0)];
          }
          offset -= size; index++;
        }
        return [parent, index];
      }
      function select(start, end) {
        surface.focus({preventScroll:true});
        const range = document.createRange();
        range.setStart(...point(start)); range.setEnd(...point(end));
        const selection = getSelection();
        selection.removeAllRanges(); selection.addRange(range);
      }
      function syncSelection() {
        const selection = getSelection();
        if (!selection.rangeCount) return;
        const range = selection.getRangeAt(0);
        if (!surface.contains(range.commonAncestorContainer)) return;
        input.setSelectionRange(rawOffset(surface, range.startContainer, range.startOffset),
          rawOffset(surface, range.endContainer, range.endOffset));
      }
      let typing = false;
      surface.addEventListener('input', () => {
        const value = rawText(surface);
        if (value.length > input.maxLength) { render(); select(input.selectionStart, input.selectionEnd); return; }
        typing = true;
        try {
          input.value = value;
          syncSelection();
          input.dispatchEvent(new Event('input', {bubbles:true}));
        } finally { typing = false; }
      });
      for (const event of ['keyup','pointerup','focusout']) surface.addEventListener(event, syncSelection);
      surface.addEventListener('click', event => {
        const chip = event.target.closest('[data-citation]');
        if (!chip) return;
        event.preventDefault();
        const index = [...chip.parentNode.childNodes].indexOf(chip);
        editCitation(input, rawOffset(surface, chip.parentNode, index), chip.dataset.citation, projectId());
      });
      surface.addEventListener('contextmenu', event => {
        if (event.shiftKey) return;
        syncSelection();
        event.preventDefault();
        input.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true,cancelable:true,clientX:event.clientX,clientY:event.clientY}));
      });
      let armed = null;
      function disarm() {
        armed?.classList.remove('citation-selected');
        armed = null;
      }
      function backspace(event) {
        syncSelection();
        const end = input.selectionEnd;
        if (armed && input.selectionStart !== end &&
            input.value.slice(input.selectionStart, end) === armed.dataset.citation) {
          event.preventDefault();
          disarm();
          document.execCommand('delete');
          return;
        }
        disarm();
        if (input.selectionStart !== end) return;
        const previous = /\[\[(?:材料|source):[^\]\s]+\]\]$/.exec(input.value.slice(0, end));
        if (!previous) return;
        for (const child of surface.querySelectorAll('[data-citation]')) {
          if (child.dataset.citation !== previous[0]) continue;
          const index = [...child.parentNode.childNodes].indexOf(child);
          if (rawOffset(surface, child.parentNode, index) + previous[0].length === end) {
            event.preventDefault();
            select(end - child.dataset.citation.length, end);
            armed = child;
            armed.classList.add('citation-selected');
            return;
          }
        }
      }
      surface.addEventListener('keydown', event => {
        if (event.isComposing) return;
        if (event.key === 'Backspace' && !event.ctrlKey && !event.metaKey && !event.altKey) {
          if (armed && event.repeat) event.preventDefault();
          else backspace(event);
        } else disarm();
      });
      surface.addEventListener('pointerdown', disarm);
      surface.addEventListener('blur', disarm);
      surface.addEventListener('beforeinput', event => {
        if (event.isComposing) return;
        if (event.inputType === 'deleteContentBackward') backspace(event);
        if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
          event.preventDefault();
          document.execCommand('insertText', false, '\n');
        }
      });
      render();
      projections.set(input, {select, refresh: () => { if (!typing) render(); }});
    }
    function attach(input, projectId) {
      const update = () => {
        const projection = projections.get(input);
        if (projection) projection.refresh();
        else if (/\[\[(?:材料|source):/.test(input.value)) projectCitations(input, projectId);
      };
      update();
      input.addEventListener('input', update);
      input.dataset.editorInsert = '';
      input.addEventListener('contextmenu', event => {
        if (event.shiftKey || input.readOnly) return;
        event.preventDefault();
        event.stopPropagation();
        target = {input, start:input.selectionStart, end:input.selectionEnd, projectId:projectId()};
        const rect = input.getBoundingClientRect();
        menu.hidden = false;
        menu.style.left = Math.max(6, Math.min(event.clientX || rect.left, innerWidth - menu.offsetWidth - 6)) + 'px';
        menu.style.top = Math.max(6, Math.min(event.clientY || rect.top, innerHeight - menu.offsetHeight - 6)) + 'px';
        formula.focus({preventScroll:true});
      });
    }
    function toolbar(currentInput, projectId, noTarget) {
      const bar = el('div', 'inline-insert-actions');
      bar.setAttribute('role', 'group');
      bar.setAttribute('aria-label', tr('插入内容'));
      commands.forEach(([label, run]) => {
        const control = button('toolbar-button', label, () => {
          const input = currentInput();
          if (!input) { noTarget(); return; }
          target = {input, start: input.selectionStart, end: input.selectionEnd, projectId: projectId()};
          run();
        });
        if (run === chooseImage) control.dataset.browserInput = image.dataset.browserInput;
        bar.append(control);
      });
      return bar;
    }
    return {attach, toolbar, focusField, renderCitations, editCitation, contains:element => menu.contains(element), open:() => !menu.hidden};
  }

  globalThis.ResearchEditorInsert = {create};
})();
