/* Automatically compare published content with the last explicit confirmation. */
(() => {
  'use strict';
  const tr = globalThis.HelmText || ((source, ...args) => typeof source === 'string' ? source : String.raw(source, ...args));
  const fields = [
    ['title', '标题', ''], ['parent', '所属分支', null], ['intro', '含义', ''], ['summary', '摘要', ''],
    ['process_flow', '流程', null], ['question', '研究问题', ''], ['findings', '结论与要点', []],
    ['progress', '当前进程', ''], ['next_actions', '下一步', []], ['boundaries', '局限与边界', []],
    ['reference_links', '参考链接', []], ['source_ids', '相关材料', []], ['related_ids', '关联节点', []],
    ['node_tags', '标签', []], ['status', '证据状态', ''], ['work_status', '工作标记', ''], ['evidence_type', '证据类型', ''],
    ['status_note', '状态说明', ''], ['last_reviewed', '来源核对日期', null], ['source_date', '来源记录日期', null],
    ['reference_to', '引用原节点', null], ['personal_findings','个人结果与历程',[]],
    ['personal_next_step','个人下一步',''], ['related_files','相关文件',[]]
  ];
  const clone = value => JSON.parse(JSON.stringify(value));
  const stable = value => JSON.stringify(value, (_, item) => item && !Array.isArray(item) && typeof item === 'object'
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
  const equal = (a, b) => stable(a) === stable(b);
  const empty = value => value == null || value === '' || (Array.isArray(value) && !value.length);
  function snapshot(node) {
    if (node.reference_to) return {snapshot_version: 2, id: node.id, parent: node.parent, title: node.title, reference_to: node.reference_to};
    const result = {snapshot_version: 2, id: node.id};
    // Keep ordinary snapshots byte-shape compatible with existing explicit
    // receipts. Only reference snapshots carry the new relationship field.
    for (const [key, , fallback] of fields) if (key !== 'reference_to' && (key !== 'node_tags' || Object.hasOwn(node,key)) && (!['personal_findings','personal_next_step','related_files'].includes(key) || !empty(node[key]))) result[key] = node[key] ?? fallback;
    result.intro = node.intro ?? node.summary ?? '';
    result.change_notice = node.change_notice || null;
    return clone(result);
  }
  // Never manufacture missing historical fields from today's publication.
  function fieldChanges(before, after) {
    return fields.filter(([key]) => {
      if ((after?.reference_to || (!after && before?.reference_to)) && !['parent', 'reference_to'].includes(key)) return false;
      if (!before) return !empty(after?.[key]);
      if (!after) return !empty(before[key]);
      if (key === 'node_tags') return !equal(before[key], after[key]);
      if (!Object.hasOwn(before, key) && empty(after[key])) return false;
      return !equal(before[key], after[key]);
    }).map(([key]) => key);
  }
  function legacySnapshot(node) {
    return {id: node.id, parent: node.parent, title: node.title, question: node.question,
      summary: node.summary, status: node.status,
      findings: (node.findings || []).map(item => ({text: item.text, status: item.status, ...(item.section ? {section: item.section} : {})})),
      boundaries: node.boundaries || [], change_notice: node.change_notice || null};
  }
  // Version 2 state.nodes contains confirmed content only. The shipped seed and
  // old auto-grown leaves are not proof of a user's confirmation.
  function restore(saved, seed, acknowledgements, rootId) {
    const valid = [1, 2].includes(saved?.version) && typeof saved.confirmed === 'boolean' && Array.isArray(saved.nodes)
      && (saved.version === 2 || saved.nodes.some(node => node.id === rootId));
    if (!valid) return {version: 2, confirmed: false, nodes: [], pending: []};
    if (saved.version === 2) return clone(saved);
    const next = {...clone(saved), version: 2, nodes: [], legacy_record: clone(saved)};
    const seedIds = new Set((seed || []).map(node => node.id));
    const imported = (acknowledgements || []).filter(receipt => receipt.project_id === rootId
      && (saved.applied_acknowledgements || []).includes(receipt.id)).flatMap(receipt => receipt.nodes);
    for (const node of saved.nodes) {
      // Old grow() only admitted new, partial nodes without a change_notice.
      // A full snapshot was introduced after grow() was removed. Seed members
      // in a confirmed project were part of the explicit initial confirmation.
      if (saved.confirmed && (node.snapshot_version === 2 || seedIds.has(node.id) || node.change_notice)) {
        next.nodes.push(clone(node));
      } else {
        const accepted = imported.find(item => item.id === node.id && (equal(item, node)
          || (item.snapshot_version !== 2 && equal(item, legacySnapshot(node)))));
        if (accepted) next.nodes.push(clone(accepted));
      }
    }
    const known = new Map(next.nodes.map(node => [node.id, node]));
    next.pending = (next.pending || []).filter(change => known.has(change.id) || change.after)
      .map(change => ({...change, before: known.get(change.id) || null}));
    return next;
  }
  function compare(previous, current, rootId) {
    const old = new Map(previous.map(node => [node.id, node]));
    const next = new Map(current.map(node => [node.id, node]));
    const changes = [];
    for (const id of new Set([...old.keys(), ...next.keys()])) {
      const before = old.get(id), after = next.get(id), types = [];
      if (!after) types.push('节点移除');
      else if (!before) {
        types.push(after.parent === rootId || after.parent === null ? '新增主分支' : '新增节点');
      } else {
        if (before.parent !== after.parent) types.push('分支移动');
        if (before.reference_to || after.reference_to) {
          if (before.reference_to !== after.reference_to) types.push('引用关系调整');
        } else {
          if (before.title !== after.title) types.push('名称调整');
          if (before.question !== after.question) types.push('研究问题调整');
          if (before.status !== after.status && (before.status === 'VERIFIED' || ['QUESTIONED', 'CONFLICT', 'INVALIDATED'].includes(after.status))) types.push('证据状态回退或冲突');
          if ((before.findings || []).some(item => item.status === 'VERIFIED' && !(after.findings || []).some(value => value.text === item.text && value.status === 'VERIFIED'))) types.push('原已验证结论被调整');
          if ((after.findings || []).some(item => item.status === 'QUESTIONED' && !(before.findings || []).some(value => value.text === item.text && value.status === 'QUESTIONED'))) types.push('结论标记为存疑');
          if (after.change_notice && JSON.stringify(before.change_notice) !== JSON.stringify(after.change_notice)) types.push('重要内容变更');
          if (after.snapshot_version === 2 && before.snapshot_version !== 2) types.push('旧版记录待补全');
        }
      }
      const changedFields = fieldChanges(before, after);
      if (before && after && changedFields.length && !types.length) types.push('内容更新');
      if (types.length) changes.push({id, before: before || null, after: after || null, types, changedFields});
    }
    return changes;
  }
  // One change can reach a branch via several paths. Deduplicate within
  // that change, but keep the original comparison order for review dialogs.
  function forAffectedBranches(changes, rootId, previous, published, displayed, visit) {
    if (!changes.length) return;
    const baseline = new Map(previous.map(node => [node.id, node]));
    const references = new Map();
    function addReference(node, tree) {
      if (!node.reference_to) return;
      if (!references.has(node.reference_to)) references.set(node.reference_to, []);
      references.get(node.reference_to).push({node, tree});
    }
    for (const node of published.values()) addReference(node, published);
    for (const node of baseline.values()) addReference(node, baseline);

    for (const change of changes) {
      const affected = new Set([rootId]);
      function includePath(start, tree) {
        // The same node may have different parents in each tree.
        const seen = new Set();
        for (let node = start; node && !seen.has(node.id); node = tree.get(node.parent)) {
          affected.add(node.id);
          seen.add(node.id);
        }
      }
      if (change.after) {
        includePath(displayed.get(change.id), displayed);
        includePath(change.after, published);
      }
      if (change.before) includePath(change.before, baseline);
      for (const {node, tree} of references.get(change.id) || []) {
        includePath(node, tree);
        if (tree === published) includePath(displayed.get(node.id), displayed);
      }
      visit(change, affected);
    }
  }

  // Import only explicit, version-bound user acknowledgements. Never treat a
  // branch ID as an exemption for future changes or for unrelated descendants.
  function acknowledge(state, current, acknowledgements, rootId) {
    const next = JSON.parse(JSON.stringify(state));
    const applied = new Set(next.applied_acknowledgements || []);
    const now = new Map(current.map(node => [node.id, node]));
    const matches = (currentNode, acceptedNode) => currentNode && (acceptedNode.snapshot_version === 2
      ? equal(currentNode, acceptedNode) : equal(legacySnapshot(currentNode), acceptedNode));
    for (const receipt of acknowledgements || []) {
      if (receipt.project_id !== rootId || applied.has(receipt.id)) continue;
      applied.add(receipt.id);
      // Do not roll back a later confirmation made in this browser.
      if (Date.parse(next.confirmed_at) > Date.parse(receipt.acknowledged_at)) continue;
      const pending = new Map((next.pending || []).map(change => [change.id, change]));
      const accepted = receipt.nodes.filter(node => matches(now.get(node.id), node) &&
        (!pending.has(node.id) || matches(pending.get(node.id).after, node)));
      const ids = new Set(accepted.map(node => node.id));
      for (const node of receipt.removed) {
        if (!now.has(node.id) && (!pending.has(node.id) || pending.get(node.id).after === null)) ids.add(node.id);
      }
      next.nodes = [...next.nodes.filter(node => !ids.has(node.id)), ...accepted];
      next.pending = (next.pending || []).filter(change => !ids.has(change.id));
    }
    next.applied_acknowledgements = [...applied];
    return next;
  }
  const api = {snapshot, compare, forAffectedBranches, acknowledge, restore, get fields() { return fields.map(([id, label, empty]) => [id, tr(label), empty]); }, fieldChanges, empty, equal};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.ResearchReview = api;
})();
