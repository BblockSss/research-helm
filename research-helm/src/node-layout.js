/* Personal parent/order overrides. Published research remains the authority. */
(() => {
  'use strict';
  const tr = globalThis.HelmText || ((source, ...args) => typeof source === 'string' ? source : String.raw(source, ...args));
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  function resolve(nodes, rootId, saved) {
    const base = new Map(nodes.map(node => [node.id, node.parent]));
    const references = new Set(nodes.filter(node => node.reference_to).map(node => node.id));
    const parents = Object.fromEntries(base), warnings = new Set();
    const overrides = saved?.version === 2 && object(saved.parents) ? saved.parents : {};
    for (const [id, entry] of Object.entries(overrides)) {
      if (!base.has(id)) continue;
      if (id === rootId || !object(entry) || (entry.parent !== null &&
          (!base.has(entry.parent) || references.has(entry.parent) || entry.parent === id))) {
        warnings.add(id);
        continue;
      }
      if (base.get(id) !== entry.base_parent && base.get(id) !== entry.parent) { warnings.add(id); continue; }
      parents[id] = entry.parent;
    }
    // Resolve all overrides together: a valid move can reverse an old ancestor
    // relationship if another saved move first lifted the descendant out.
    let changed;
    do {
      changed = false;
      for (const node of nodes) {
        const path = [], seen = new Map();
        for (let id = node.id; id !== null; id = parents[id]) {
          if (seen.has(id)) {
            for (const member of path.slice(seen.get(id))) {
              if (parents[member] !== base.get(member)) {
                parents[member] = base.get(member); warnings.add(member); changed = true;
              }
            }
            break;
          }
          seen.set(id, path.length); path.push(id);
        }
      }
    } while (changed);
    const children = Object.fromEntries(nodes.map(node => [node.id, []]));
    for (const node of nodes) if (parents[node.id] !== null) children[parents[node.id]].push(node.id);
    const orders = [1, 2].includes(saved?.version) && object(saved.orders) ? saved.orders : {};
    for (const [parent, defaults] of Object.entries(children)) {
      const order = Array.isArray(orders[parent]) ? orders[parent] : [];
      if (!order.length) continue;
      // Keep each saved sibling once, then append new siblings in source order.
      const remaining = new Set(defaults);
      children[parent] = order.filter(id => remaining.delete(id)).concat([...remaining]);
    }
    return {parents, children, warnings: [...warnings]};
  }
  function serialize(nodes, parents, children) {
    const overrides = {}, orders = {};
    // Group in source order using the proposed parents, including moved branches.
    const defaultsByParent = new Map();
    for (const {id, parent} of nodes) {
      const next = parents[id];
      if (parent !== next) overrides[id] = {base_parent: parent, parent: next};
      if (next === null) continue;
      if (!defaultsByParent.has(next)) defaultsByParent.set(next, []);
      defaultsByParent.get(next).push(id);
    }
    for (const {id} of nodes) {
      const defaults = defaultsByParent.get(id) || [];
      const order = children[id];
      if (order.length !== defaults.length || order.some((child, i) => child !== defaults[i])) {
        orders[id] = [...order];
      }
    }
    return {version: 2, parents: overrides, orders};
  }
  // Roots are level 1. Existing deep branches can still move up or reorder.
  function depthNotice(nodes, parent, moving = null, childrenOf = null) {
    const depth = id => {
      let level = 0;
      for (let node = nodes.get(id); node; node = nodes.get(node.parent)) level++;
      return level;
    };
    let deepest = depth(parent) + 1;
    if (moving != null) {
      if (deepest <= depth(moving)) return '';
      const stack = [[moving, deepest]];
      while (stack.length) {
        const [id, level] = stack.pop();
        deepest = Math.max(deepest, level);
        if (deepest > 500) break;
        for (const child of childrenOf(id)) stack.push([child, level + 1]);
      }
    }
    if (deepest > 500) throw Error(tr('节点层级不能超过 500 层。请选择更靠近根节点的位置。'));
    return deepest >= 400 ? tr`分支最深达到第 ${deepest} 层，接近 500 层上限。建议减少嵌套。` : '';
  }
  const api = {resolve, serialize, depthNotice};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.ResearchNodeLayout = api;
})();
