/* One editor outside the movable / zoomed map and its button elements.
   Reacquire the title after rerenders without replacing the focused input. */
(() => {
  'use strict';
  function create() {
    let active = null;
    function open({target, title, label, save}) {
      if (active) return;
      const box = document.createElement('div');
      box.className = 'inline-rename';
      const input = document.createElement('input');
      input.type = 'text';
      input.required = true;
      input.id = 'inline-rename-input';
      input.setAttribute('aria-label', label);
      input.enterKeyHint = 'done';
      input.autocomplete = 'off';
      input.value = title;
      const original = input.value;
      const error = document.createElement('div');
      error.id = 'inline-rename-error';
      error.setAttribute('role', 'alert');
      input.setAttribute('aria-describedby', error.id);
      box.append(input, error);
      const events = new AbortController();
      const listen = (node, type, callback) => node.addEventListener(type, callback, {capture:true, signal:events.signal});
      const consume = event => { event.preventDefault(); event.stopImmediatePropagation(); };
      let anchor, press, composing = false, saving = false;
      function place() {
        const next = target();
        if (next !== anchor) {
          anchor?.classList.remove('renaming-title');
          anchor = next;
          anchor?.classList.add('renaming-title');
        }
        const rect = anchor?.getBoundingClientRect();
        const view = window.visualViewport;
        const x = view?.offsetLeft || 0, y = view?.offsetTop || 0;
        const w = view?.width || innerWidth, h = view?.height || innerHeight;
        const width = Math.min(w - 12, Math.max(126, (rect?.width || 0) + 12));
        const font = anchor && getComputedStyle(anchor);
        const size = font ? parseFloat(font.fontSize) * (rect.width / (anchor.offsetWidth || rect.width || 1)) : 14;
        input.style.fontSize = Math.min(24, Math.max(14, size)) + 'px';
        input.style.fontWeight = font?.fontWeight || 'normal';
        const centered = !!anchor?.closest('#graph.title-only');
        input.style.textAlign = centered ? 'center' : 'left';
        box.style.width = width + 'px';
        const height = input.offsetHeight;
        const top = rect?.height ? rect.top + (rect.height - height) / 2 : box.offsetTop;
        const left = rect?.width ? rect.left - (centered ? (width - rect.width) / 2 : 6) : box.offsetLeft;
        box.style.top = Math.max(y + 5, Math.min(y + h - height - 5, top)) + 'px';
        box.style.left = Math.max(x + 6, Math.min(x + w - width - 6, left)) + 'px';
        error.style.maxHeight = Math.max(44, h / 2 - height - 12) + 'px';
        error.classList.toggle('above', box.offsetTop > y + h / 2);
      }
      function close() {
        events.abort();
        observer.disconnect();
        anchor?.classList.remove('renaming-title');
        box.remove();
        active = null;
        target()?.closest('button')?.focus({preventScroll:true});
      }
      function fail(message) {
        input.readOnly = saving = false;
        input.setAttribute('aria-invalid', 'true');
        error.textContent = message;
        place();
        input.focus({preventScroll:true});
      }
      async function commit() {
        if (saving || composing) return;
        const value = input.value.trim();
        if (input.value === original || value === original) return close();
        if (!value) return fail(tr('此项必填。'));
        if (value.length > 120) return fail(tr('名称不能为空，最多 120 个字符。'));
        input.readOnly = saving = true;
        error.textContent = tr('正在保存…');
        try { await save(value); close(); }
        catch (err) {
          fail(err.name === 'AbortError' ? tr('已取消目录选择，草稿保留；可重试保存。') :
            tr`尚未保存：${String(err.message||err).replace(/[。.]+$/,'')}。草稿已保留。`);
        }
      }
      if (!target()) return;
      active = box;
      document.body.append(box);
      const observer = new MutationObserver(() => {
        if (!anchor?.isConnected || target() !== anchor) place();
      });
      observer.observe(document.getElementById('project-tabs'), {childList:true});
      for (const id of ['project-cards','outline-list','graph-nodes']) {
        observer.observe(document.getElementById(id), {childList:true, subtree:true});
      }
      listen(window,'scroll',place);
      listen(window,'resize',place);
      if (window.visualViewport) {
        listen(visualViewport,'resize',place);
        listen(visualViewport,'scroll',place);
      }
      listen(input,'compositionstart',() => { composing = true; });
      listen(input,'compositionend',() => { composing = false; });
      listen(input,'input',() => {
        if (!input.value.trim() && error.textContent === tr('此项必填。')) return;
        input.removeAttribute('aria-invalid'); error.textContent = '';
      });
      listen(window,'keydown', event => {
        if (event.target !== input) return;
        event.stopImmediatePropagation();
        if (event.isComposing || composing || event.keyCode === 229) return;
        if (event.key === 'Escape') { consume(event); if (!saving) close(); }
        else if (event.key === 'Enter' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's')) {
          consume(event);
          if (!event.repeat) commit();
        } else if (event.key === 'Tab') {
          consume(event);
          document.getElementById('connection-open')?.focus({preventScroll:true});
        }
      });
      listen(window,'pointerdown',event => {
        press = null;
        if (box.contains(event.target) || event.target.closest('dialog[open],#program-version[data-update-active]')) return;
        if (!composing && !saving && event.button === 0 && event.isPrimary) press = {x:event.clientX, y:event.clientY};
        consume(event);
      });
      listen(window,'pointercancel',() => { press = null; });
      listen(window,'blur',() => { press = null; });
      listen(window,'click',event => {
        const start = press;
        press = null;
        if (box.contains(event.target) || event.target.closest('dialog[open],#program-version[data-update-active]')) return;
        consume(event);
        if (start && Math.hypot(event.clientX-start.x,event.clientY-start.y) < 8) commit();
        else input.focus({preventScroll:true});
      });
      listen(window,'contextmenu',event => {
        if (!event.target.closest('dialog[open]')) {
          event.stopImmediatePropagation();
          if (!box.contains(event.target)) event.preventDefault();
        }
      });
      listen(window,'beforeunload',event => {
        if (saving || input.value !== original) { event.preventDefault(); event.returnValue = ''; }
      });
      place();
      input.focus({preventScroll:true});
      input.select();
    }
    return {open, busy:() => !!active};
  }
  globalThis.ResearchInlineRename = {create};
})();
