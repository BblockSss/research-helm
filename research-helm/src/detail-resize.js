/* The docked and web-fullscreen detail panels keep separate width preferences. */
(() => {
  'use strict';
  function create({notify}) {
    const panel = document.getElementById('detail-panel');
    const workspace = document.getElementById('project-workspace');
    const handle = document.getElementById('detail-resize-handle');
    const key = 'research-atlas-detail-width-v1';
    let widths = {}, drag = null;
    function parse(raw) {
      try {
        const data = JSON.parse(raw), result = {};
        for (const mode of ['normal', 'fullscreen']) {
          const width = data?.[mode];
          if (Number.isInteger(width) && width >= 160 && width <= 1600) result[mode] = width;
        }
        return result;
      } catch (_) { return {}; }
    }
    try { widths = parse(localStorage.getItem(key)); } catch (_) { /* Use default widths. */ }
    const mode = () => document.body.classList.contains('map-fullscreen') ? 'fullscreen' : 'normal';
    function limits() {
      const floating = getComputedStyle(panel).position === 'fixed';
      const max = Math.max(160, Math.floor(Math.min(900, floating ? innerWidth * .94 : workspace.clientWidth - 360)));
      return {min: Math.min(280, max), max};
    }
    function render(preview) {
      const {min, max} = limits();
      const fallback = mode() === 'fullscreen' ? 370 : innerWidth <= 650 ? 350 : innerWidth <= 1100 ? 370 : innerWidth >= 1650 ? 400 : 360;
      const width = Math.max(min, Math.min(max, Math.round(preview ?? widths[mode()] ?? fallback)));
      workspace.style.setProperty('--detail-width', `${width}px`);
      panel.style.width = `${width}px`;
      handle.setAttribute('aria-valuemin', String(min));
      handle.setAttribute('aria-valuemax', String(max));
      handle.setAttribute('aria-valuenow', String(width));
      handle.setAttribute('aria-valuetext', tr`${width} 像素`);
      return width;
    }
    function save(width, targetMode) {
      try {
        const next = {...widths, [targetMode]: width};
        localStorage.setItem(key, JSON.stringify(next));
        widths = next;
      } catch (_) {
        notify(tr('未能保存详情宽度，已恢复原宽度；请允许浏览器使用本地存储后重试。'));
      }
      render();
    }
    function finish(cancel = false) {
      if (!drag) return;
      const current = drag; drag = null;
      if (handle.hasPointerCapture(current.id)) handle.releasePointerCapture(current.id);
      document.body.classList.remove('detail-resizing');
      if (!cancel && current.width !== current.startWidth) save(current.width, current.mode);
      else render();
    }
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || drag) return;
      event.preventDefault(); event.stopPropagation();
      handle.focus({preventScroll: true});
      const width = Math.round(panel.getBoundingClientRect().width);
      drag = {id: event.pointerId, x: event.clientX, startWidth: width, width, mode: mode()};
      handle.setPointerCapture(event.pointerId);
      document.body.classList.add('detail-resizing');
    });
    document.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      event.preventDefault();
      drag.width = render(drag.startWidth + drag.x - event.clientX);
    });
    document.addEventListener('pointerup', event => { if (drag?.id === event.pointerId) finish(); });
    document.addEventListener('pointercancel', event => {
      if (drag?.id === event.pointerId) finish(true);
    });
    handle.addEventListener('lostpointercapture', event => {
      if (drag?.id === event.pointerId) finish(true);
    });
    handle.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); });
    handle.addEventListener('keydown', event => {
      if (event.ctrlKey || event.altKey || event.metaKey || drag) return;
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const {min, max} = limits(), current = Math.round(panel.getBoundingClientRect().width);
      const change = event.shiftKey ? 50 : 10;
      const width = render(event.key === 'Home' ? min : event.key === 'End' ? max : current + (event.key === 'ArrowLeft' ? change : -change));
      if (width !== current) save(width, mode());
    });
    // Run before the shared outside/Escape dismissal so cancelling a drag
    // does not close the floating detail panel or exit web fullscreen.
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !drag) return;
      event.preventDefault(); event.stopImmediatePropagation(); finish(true);
    }, true);
    window.addEventListener('blur', () => finish(true));
    window.addEventListener('pagehide', () => finish(true));
    function refresh() { finish(true); render(); }
    window.addEventListener('resize', refresh);
    window.addEventListener('storage', event => {
      if (event.key !== key && event.key !== null) return;
      finish(true); widths = parse(event.newValue); render();
    });
    new ResizeObserver(() => { if (!drag) render(); }).observe(workspace);
    new MutationObserver(() => {
      if (drag && getComputedStyle(panel).position === 'fixed' && !panel.classList.contains('mobile-open')) finish(true);
    }).observe(panel, {attributes: true, attributeFilter: ['class']});
    render();
    return {refresh};
  }
  globalThis.ResearchDetailResize = {create};
})();
