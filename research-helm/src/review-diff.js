/* Display-only annotations. Confirmation snapshots remain plain source data. */
(() => {
  'use strict';
  const excerpts = new WeakMap(), changedUnits = new WeakSet();
  const recordKey = value => JSON.stringify(value, (_, item) => item && !Array.isArray(item) && typeof item === 'object'
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
  function textParts(root) {
    const parts = [];
    if (!root) return parts;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.parentElement.closest('.process-step-number,.review-empty,.review-unavailable')) parts.push(node);
    }
    return parts;
  }
  function paint(parts, ranges, kind) {
    let offset = 0, cursor = 0;
    for (const node of parts) {
      const text = node.data, end = offset + text.length;
      while (cursor < ranges.length && ranges[cursor][1] <= offset) cursor++;
      const fragment = document.createDocumentFragment();
      let local = 0, changed = false;
      for (let i = cursor; i < ranges.length && ranges[i][0] < end; i++) {
        const start = Math.max(0, ranges[i][0] - offset), stop = Math.min(text.length, ranges[i][1] - offset);
        if (stop <= start) continue;
        fragment.append(document.createTextNode(text.slice(local, start)));
        const mark = document.createElement(kind === 'added' ? 'ins' : 'del');
        mark.className = 'review-diff-' + kind; mark.dataset.diff = kind;
        mark.title = kind === 'added' ? tr('新增') : tr('删除');
        mark.textContent = text.slice(start, stop);
        if (!mark.textContent.trim()) {
          mark.classList.add('review-diff-space');
          mark.dataset.symbol = mark.textContent.includes('\n') ? '↵' : '·';
          mark.title += mark.textContent.includes('\n') ? tr('换行') : tr('空白');
        }
        fragment.append(mark); local = stop; changed = true;
      }
      if (changed) { fragment.append(document.createTextNode(text.slice(local))); node.replaceWith(fragment); }
      offset = end;
    }
  }
  function textDiff(before, after) {
    const left = textParts(before), right = textParts(after);
    const oldText = left.map(n => n.data).join(''), newText = right.map(n => n.data).join('');
    if (oldText === newText) return;
    if (before) changedUnits.add(before);
    if (after) changedUnits.add(after);
    // Bounded work keeps the offline page responsive on very large rewrites.
    // The fallback marks the replacement honestly, without inventing matches.
    const changes = Diff.diffChars(oldText, newText, {timeout: 80}) ||
      [{value: oldText, removed: true}, {value: newText, added: true}];
    const removed = [], added = [], oldContext = [], newContext = []; let a = 0, b = 0;
    for (const part of changes) {
      const length = part.value.length;
      if (part.removed) { removed.push([a, a + length]); oldContext.push([a, a + length]); newContext.push([b, b]); a += length; }
      else if (part.added) { added.push([b, b + length]); newContext.push([b, b + length]); oldContext.push([a, a]); b += length; }
      else { a += length; b += length; }
    }
    if (before) excerpts.set(before, contextRanges(oldText, oldContext));
    if (after) excerpts.set(after, contextRanges(newText, newContext));
    paint(left, removed, 'removed'); paint(right, added, 'added');
  }
  function contextRanges(text, ranges) {
    const merged = [], context = 48;
    for (const [from, to] of ranges) {
      let start = Math.max(0, from - context), end = Math.min(text.length, to + context);
      // Short lines should not turn a tiny edit into many unchanged rows.
      const leadingLines = text.slice(start, from).split('\n'), trailingLines = text.slice(to, end).split('\n');
      if (leadingLines.length > 2) start = from - leadingLines.slice(-2).join('\n').length;
      if (trailingLines.length > 2) end = to + trailingLines.slice(0, 2).join('\n').length;
      // Avoid splitting a Unicode surrogate pair at an excerpt boundary.
      if (start && /[\uDC00-\uDFFF]/.test(text[start])) start--;
      if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end++;
      const last = merged[merged.length - 1];
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    return merged;
  }
  function omission(text = ' … ') {
    const span = document.createElement('span'); span.className = 'review-ellipsis';
    span.textContent = text; span.title = tr('省略未改内容');
    return span;
  }
  function excerpt(root) {
    const ranges = excerpts.get(root);
    if (!ranges) return;
    let offset = 0, cursor = 0, inGap = false;
    for (const node of textParts(root)) {
      const end = offset + node.data.length, fragment = document.createDocumentFragment();
      let position = offset;
      function skip(to) {
        if (to <= position) return;
        if (!inGap) fragment.append(omission());
        inGap = true; position = to;
      }
      while (cursor < ranges.length && ranges[cursor][1] <= offset) cursor++;
      for (let i = cursor; i < ranges.length && ranges[i][0] < end; i++) {
        const start = Math.max(offset, ranges[i][0]), stop = Math.min(end, ranges[i][1]);
        skip(start);
        if (stop > start) {
          fragment.append(document.createTextNode(node.data.slice(start - offset, stop - offset)));
          inGap = false; position = stop;
        }
      }
      skip(end); node.replaceWith(fragment); offset = end;
    }
  }
  function whole(element, kind) {
    if (!element) return;
    element.classList.add('review-unit-' + kind);
    textDiff(kind === 'removed' ? element : null, kind === 'added' ? element : null);
  }
  function sequence(before, after, key, compare = textDiff) {
    const changes = Diff.diffArrays(before, after, {comparator: (a, b) => key(a) === key(b), timeout: 80}) ||
      [{value: before, removed: true}, {value: after, added: true}];
    let a = 0, b = 0, removed = [], added = [];
    function pair(left, right) {
      compare(left, right);
      const text = row => textParts(row).map(node => node.data).join('');
      if (text(left) !== text(right) || recordKey(left._reviewValue) !== recordKey(right._reviewValue)) {
        changedUnits.add(left); changedUnits.add(right);
      }
    }
    function flush() {
      const count = Math.min(removed.length, added.length);
      for (let i = 0; i < count; i++) pair(removed[i], added[i]);
      removed.slice(count).forEach(e => whole(e, 'removed'));
      added.slice(count).forEach(e => whole(e, 'added'));
      removed = []; added = [];
    }
    for (const change of changes) {
      const count = change.value.length;
      if (change.removed) { removed.push(...before.slice(a, a + count)); a += count; }
      else if (change.added) { added.push(...after.slice(b, b + count)); b += count; }
      else { flush(); for (let i = 0; i < count; i++) pair(before[a++], after[b++]); }
    }
    flush();
  }
  function flowDiff(before, after) {
    textDiff(before.querySelector('.process-flow>h3'), after.querySelector('.process-flow>h3'));
    textDiff(before.querySelector('.process-caption'), after.querySelector('.process-caption'));
    sequence([...before.querySelectorAll('.process-step')], [...after.querySelectorAll('.process-step')],
      row => row.querySelector('strong').textContent, (a, b) => {
        for (const selector of ['.process-step-heading strong', '.process-actor', ':scope>p']) {
          textDiff(a.querySelector(selector), b.querySelector(selector));
        }
      });
  }
  function label(body) {
    if (!body) return;
    const field = body.closest('.review-field');
    const added = !!body.querySelector('[data-diff=added]'), removed = !!body.querySelector('[data-diff=removed]');
    if (!added && !removed) return;
    const kind = added ? 'added' : 'removed';
    field.classList.add('review-field-' + kind);
    const tag = document.createElement('span'); tag.className = 'review-diff-label review-diff-' + kind;
    tag.textContent = added ? tr('+ 新增') : tr('− 删除');
    field.querySelector('h5').append(tag);
  }
  function decorate(beforeBody, afterBody, key, before, after) {
    // A node absent from the confirmed baseline is empty. A field absent from
    // an old, genuine snapshot is unknown; never colour it as a known addition.
    if ((before && !Object.hasOwn(before, key)) || (after && !Object.hasOwn(after, key))) return;
    const a = before?.[key], b = after?.[key], empty = ResearchReview.empty;
    if (empty(a)) { if (!empty(b)) whole(afterBody, 'added'); }
    else if (empty(b)) whole(beforeBody, 'removed');
    else if (key === 'process_flow') flowDiff(beforeBody, afterBody);
    else if (Array.isArray(a) && Array.isArray(b)) {
      const selector = ['reference_links','related_files'].includes(key) ? ':scope>p' : ':scope>ul>li';
      sequence([...beforeBody.querySelectorAll(selector)], [...afterBody.querySelectorAll(selector)], row => row.textContent);
    } else textDiff(beforeBody, afterBody);
    label(beforeBody); label(afterBody);
  }
  function compact(beforeBody, afterBody, key, before, after) {
    // Unknown historical fields cannot be excerpted against invented old text.
    // A whole new/deleted field is itself the change, so retain it in full.
    if (!before || !after || !Object.hasOwn(before, key) || !Object.hasOwn(after, key)
        || ResearchReview.empty(before[key]) || ResearchReview.empty(after[key])) return;
    function trimRows(rows, flow = false) {
      let gap = null, count = 0;
      for (const row of rows) {
        if (!changedUnits.has(row) && !row.matches('.review-unit-added,.review-unit-removed')) {
          if (!gap) { gap = document.createElement(row.tagName); gap.className = 'review-omission'; row.before(gap); count = 0; }
          gap.textContent = ++count === 1
            ? (flow ? tr('… 省略 1 个未改步骤') : tr('… 省略 1 条未改内容'))
            : tr`… 省略 ${count} ${flow ? tr('个未改步骤') : tr('条未改内容')}`;
          row.remove();
        } else {
          gap = null;
          if (flow && !row.matches('.review-unit-added,.review-unit-removed')) {
            const paragraph = row.querySelector(':scope>p');
            if (paragraph && !changedUnits.has(paragraph)) paragraph.remove();
            else if (paragraph) excerpt(paragraph);
            // Step number, title and actor locate an excerpt in the full flow.
          } else excerpt(row);
        }
      }
    }
    for (const body of [beforeBody, afterBody]) {
      if (!body) continue;
      if (key === 'process_flow') {
        for (const selector of ['.process-flow>h3', '.process-caption']) {
          const part = body.querySelector(selector);
          if (part && !changedUnits.has(part)) part.remove(); else if (part) excerpt(part);
        }
        trimRows([...body.querySelectorAll('.process-step')], true);
        body.querySelector('.process-steps')?.classList.add('review-flow-excerpts');
      } else if (Array.isArray(before[key]) && Array.isArray(after[key])) {
        trimRows([...body.querySelectorAll(['reference_links','related_files'].includes(key) ? ':scope>p' : ':scope>ul>li')]);
      } else excerpt(body);
    }
  }
  globalThis.ResearchReviewDiff = {decorate, compact};
})();
