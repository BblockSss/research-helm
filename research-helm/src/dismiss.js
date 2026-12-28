/* One outside click dismisses the top layer, without activating the page below. */
(() => {
  'use strict';
  const entries = [];
  const anchors = new WeakMap();
  let press = null, confirmation, notice, noticeTimer;
  function bind(element, close = () => element.close(), isOpen = () => element.open) {
    entries.push({element, close, isOpen});
    if (element.localName === 'dialog') {
      element.addEventListener('cancel', event => { event.preventDefault(); close(event); });
    }
  }
  function top() {
    const visible = entries.filter(entry => entry.isOpen());
    if (confirmation?.open) return visible.find(entry => entry.element === confirmation);
    const popover = visible.findLast(entry => entry.element.matches(':popover-open'));
    if (popover) return popover;
    const modal = visible.findLast(entry => entry.element.matches(':modal'));
    if (modal) return visible.findLast(entry => entry !== modal && modal.element.contains(entry.element)) || modal;
    return visible.sort((a, b) => (parseInt(getComputedStyle(a.element).zIndex) || 0) - (parseInt(getComputedStyle(b.element).zIndex) || 0)).at(-1);
  }
  function inside(entry, event) {
    if (entry.element.id === 'detail-panel' && event.target.closest?.('#material-readers,#program-update-dialog,#program-version')) return true;
    const element = entry.element, r = element.getBoundingClientRect();
    // The native backdrop targets the dialog itself, including outside its box.
    return (event.target !== element && element.contains(event.target)) ||
      (event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom);
  }
  function consume(event) { event.preventDefault(); event.stopImmediatePropagation(); }
  function anchor(event, control = event?.currentTarget instanceof HTMLElement ? event.currentTarget : document.activeElement) {
    if (event instanceof MouseEvent && (event.detail > 0 || event.type === 'pointerdown')) {
      return {x: event.clientX, top: event.clientY, bottom: event.clientY};
    }
    const rect = control?.getBoundingClientRect();
    if (!rect?.width || !rect.height || control === document.body) return null;
    return {x: rect.left + Math.min(rect.width / 2, 32), top: rect.top, bottom: rect.bottom};
  }
  function place(element, origin = anchors.get(element)) {
    if (!origin) {
      anchors.delete(element); element.classList.remove('near-action');
      element.style.removeProperty('left'); element.style.removeProperty('top');
      return;
    }
    anchors.set(element, origin);
    element.classList.add('near-action');
    const gap = 10, edge = 8, {width, height} = element.getBoundingClientRect();
    const {clientWidth, clientHeight} = document.documentElement;
    let x, y;
    if (origin instanceof Element) {
      const r = origin.getBoundingClientRect();
      const v = origin.closest('#map-viewport,#outline-viewport')?.getBoundingClientRect() || r;
      const left = Math.max(0,v.left,r.left), right = Math.min(clientWidth,v.right,r.right);
      const top = Math.max(0,v.top,r.top), bottom = Math.min(clientHeight,v.bottom,r.bottom);
      const centeredX = (left + right - width) / 2, centeredY = (top + bottom - height) / 2;
      const sides = [
        {x:right + gap, y:centeredY, room:clientWidth - edge - right - gap - width},
        {x:left - gap - width, y:centeredY, room:left - gap - width - edge},
        {x:centeredX, y:bottom + gap, room:clientHeight - edge - bottom - gap - height},
        {x:centeredX, y:top - gap - height, room:top - gap - height - edge},
      ];
      // Prefer a clear side. If none fits, use the side needing the least adjustment.
      ({x,y} = sides.find(side => side.room >= 0) || sides.reduce((a,b) => a.room >= b.room ? a : b));
    } else {
      x = origin.x + gap + width <= clientWidth - edge ? origin.x + gap : origin.x - width - gap;
      y = origin.bottom + gap + height <= clientHeight - edge ? origin.bottom + gap : origin.top - height - gap;
    }
    element.style.left = `${Math.max(edge, Math.min(x, clientWidth - width - edge))}px`;
    element.style.top = `${Math.max(edge, Math.min(y, clientHeight - height - edge))}px`;
  }
  function confirm(message, origin, action = tr('确认'), {removal = false, discardLabel = ''} = {}) {
    if (!confirmation) {
      confirmation = document.createElement('dialog'); confirmation.className = 'action-confirmation';
      confirmation.setAttribute('role', 'alertdialog'); confirmation.setAttribute('aria-labelledby', 'action-confirmation-message');
      const text = document.createElement('p'); text.id = 'action-confirmation-message';
      const form = document.createElement('form'); form.method = 'dialog';
      const cancel = document.createElement('button'); cancel.type = 'submit'; cancel.value = 'cancel';
      cancel.className = 'toolbar-button'; cancel.textContent = tr('取消'); cancel.autofocus = true;
      const accept = document.createElement('button'); accept.type = 'submit'; accept.value = 'accept'; accept.className = 'comment-primary';
      form.append(cancel, accept); confirmation.append(text, form); document.body.append(confirmation);
      bind(confirmation, () => confirmation.close('cancel'));
    }
    if (confirmation.open) return Promise.resolve(false);
    confirmation.firstElementChild.textContent = message;
    const primary = confirmation.querySelector('[value=accept]');
    primary.textContent = discardLabel || action;
    primary.classList.toggle('confirm-removal',removal || Boolean(discardLabel));
    const response = new Promise(resolve => confirmation.addEventListener('close', () => resolve(confirmation.returnValue === 'accept'), {once: true}));
    confirmation.returnValue = 'cancel';
    confirmation.showModal(); place(confirmation, origin ?? null);
    return response;
  }
  function showNotice(message, origin, error) {
    if (!origin) return;
    clearTimeout(noticeTimer);
    if (!notice) { notice = document.createElement('div'); notice.className = 'action-notice'; }
    if (notice.matches(':popover-open')) notice.hidePopover();
    const host = document.activeElement?.closest('dialog:modal') || [...document.querySelectorAll('dialog:modal')].at(-1) || document.body;
    host.append(notice);
    notice.setAttribute('role', error ? 'alert' : 'status'); notice.dataset.state = error ? 'error' : 'success';
    notice.textContent = message; notice.hidden = false;
    if (notice.showPopover) { notice.setAttribute('popover', 'manual'); notice.showPopover(); }
    place(notice, origin);
    noticeTimer = setTimeout(() => { if (notice.matches(':popover-open')) notice.hidePopover(); notice.hidden = true; }, error ? 7000 : 3200);
  }
  // A modal backdrop makes the page inert, including its scrollable details.
  // Allow reading the exposed details without moving focus out of the editor
  // or making background buttons clickable.
  document.addEventListener('wheel', event => {
    if (event.ctrlKey || event.metaKey) return;
    const modal = event.target.closest?.('dialog:modal');
    if (!modal || inside({element: modal}, event)) return;
    const detail = document.getElementById('detail-content');
    if (!detail || getComputedStyle(detail).visibility !== 'visible') return;
    const r = detail.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX >= r.right || event.clientY < r.top || event.clientY >= r.bottom) return;
    const unit = event.deltaMode === 1 ? parseFloat(getComputedStyle(detail).lineHeight) || 16 :
      event.deltaMode === 2 ? detail.clientHeight : 1;
    consume(event);
    detail.scrollBy({top: event.deltaY * unit, left: event.deltaX * unit, behavior: 'instant'});
  }, {capture: true, passive: false});
  document.addEventListener('pointerdown', event => {
    press = null;
    if (event.button !== 0 || !event.isPrimary) return;
    const entry = top();
    if (!entry || inside(entry, event)) return;
    press = {entry, x: event.clientX, y: event.clientY};
    consume(event);
  }, true);
  document.addEventListener('click', event => {
    const down = press; press = null;
    if (!down || event.button !== 0) return;
    consume(event);
    if (down.entry === top() && !inside(down.entry, event) && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 8) down.entry.close(event);
  }, true);
  document.addEventListener('pointercancel', () => { press = null; }, true);
  window.addEventListener('blur', () => { press = null; });
  window.addEventListener('resize', () => {
    for (const element of document.querySelectorAll('.near-action')) if (element.getClientRects().length) place(element);
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const entry = top();
    if (entry?.element.id === 'detail-panel' && event.target.closest?.('#program-update-dialog,#program-version[aria-expanded=true]')) return;
    if (entry && entry.element.localName !== 'dialog') { consume(event); entry.close(event); }
  }, true);
  // Shared by dialog and in-place editors. Only show an error after submission.
  let errorId = 0;
  const errors = new WeakMap();
  function required(input, label) {
    input.required = true;
    if (label) {
      const mark = document.createElement('span');
      mark.className = 'required-mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = '*';
      label.append(mark);
    }
    input.addEventListener('input', () => { if (input.value.trim()) clear(input); });
  }
  function clear(input) {
    const error = errors.get(input);
    if (!error) return;
    error.remove();
    errors.delete(input);
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }
  function check(...inputs) {
    const missing = inputs.filter(input => !input.value.trim());
    if (!missing.length) return true;
    for (const input of missing) {
      if (errors.has(input)) continue;
      const error = document.createElement('span');
      error.className = 'field-error';
      error.id = 'required-error-' + ++errorId;
      error.setAttribute('role', 'alert');
      (input.closest('.comment-writing-area') || input).after(error);
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', error.id);
      error.textContent = tr('此项必填。');
      errors.set(input, error);
    }
    missing[0].focus();
    errors.get(missing[0]).scrollIntoView({block:'nearest', inline:'nearest'});
    return false;
  }
  globalThis.ResearchFields = {required, check, clear};
  globalThis.ResearchDismiss = {bind, anchor, place, confirm, showNotice};
})();
