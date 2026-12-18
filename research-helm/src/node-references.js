/* One content owner, separate leaf placements. No saved records are rewritten. */
(() => {
  'use strict';
  function create(nodes) {
    const identity = id => nodes.get(id)?.reference_to || id;
    const source = id => nodes.get(identity(id));
    function sync() {
      let changed = false;
      for (const node of nodes.values()) {
        if (!node.reference_to) continue;
        const original = source(node.id);
        const value = {...original, id: node.id, parent: node.parent, reference_to: node.reference_to};
        delete value.change_notice;
        if (JSON.stringify(node) !== JSON.stringify(value)) {
          for (const key of Object.keys(node)) delete node[key];
          Object.assign(node, value); changed = true;
        }
      }
      return changed;
    }
    return {identity, source, sync};
  }
  globalThis.ResearchNodeReferences = {create};
})();
