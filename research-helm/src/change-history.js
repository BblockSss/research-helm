(() => {
  'use strict';
  const namespace = document.documentElement.dataset.historyNamespace;
  const key = `${namespace}-change-history-v1:${location.pathname}`;
  const equal = globalThis.ResearchReview.equal;
  let cachedText, cachedRows = [];

  function list() {
    const text = localStorage.getItem(key);
    if (text !== cachedText) {
      const rows = JSON.parse(text || '[]');
      if (!Array.isArray(rows)) throw new Error(tr('修改记录格式无效。'));
      cachedText = text;
      cachedRows = rows;
    }
    return cachedRows;
  }
  const record = (rows, entry) => [{...entry, id: crypto.randomUUID(), date: new Date().toISOString()}, ...rows];
  const markUndone = (rows, matches, fields = {}) => rows.map(row =>
    !row.undone && matches(row) ? {...row, ...fields, undone: new Date().toISOString()} : row);
  const markRedone = (rows, matches) => rows.map(row => {
    if (!row.undone || !matches(row)) return row;
    const {undone, redoOrder, ...restored} = row;
    return restored;
  });
  const slot = (source, field) => Object.hasOwn(source, field) ? [source[field]] : [];
  function difference(before, after) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(field => {
      const previous = slot(before, field), next = slot(after, field);
      return equal(previous, next) ? [] : [[field, previous, next]];
    });
  }
  function restore(current, delta, {redo = false} = {}) {
    const value = {...current};
    for (const [field, previous, next] of delta) {
      const [expected, replacement] = redo ? [previous, next] : [next, previous];
      if (!equal(slot(current, field), expected)) throw new Error(tr('这项内容后来又有更新。请先核对或撤销相关的后续改动。'));
      if (replacement.length) value[field] = replacement[0];
      else delete value[field];
    }
    return value;
  }
  globalThis.ResearchChangeHistory = {key, list, record, markUndone, markRedone, difference, restore};
})();
