"""Translate research submissions into reviewable changes without changing a base."""
import copy
import json
import os
import re
from pathlib import Path

try:
    from . import base_store, research_history, material_files, project_locations
except ImportError:
    import base_store, research_history, material_files, project_locations


token = research_history.content_token


def by_id(items):
    return {item['id']: item for item in items}


def publication(nodes, materials, reviewed, changes, order=()):
    """Return today's published tree; saved personal edits are applied by its reader."""
    tree = by_id(copy.deepcopy(nodes))
    sources = by_id(materials)
    active = [row for row in changes if reviewed.get(row['key'], row['initial']) != row['token']]
    for row in active:
        if row['field'] == '@exists':
            if row['present']:
                tree[row['id']] = copy.deepcopy(row['value'])
            else:
                tree.pop(row['id'], None)
    for row in active:
        ident, field = row['id'], row['field']
        if field == '@source':
            if row['present']:
                sources[ident] = row['value']
            else:
                sources.pop(ident, None)
        elif not field.startswith('@') and ident in tree:
            if row['present']:
                tree[ident][field] = row['value']
            else:
                tree[ident].pop(field, None)
    for ident, ref in list(tree.items()):
        if ref.get('reference_to'):
            source = tree[ref['reference_to']]
            tree[ident] = dict(source, id=ident, parent=ref['parent'], reference_to=source['id'])
            tree[ident].pop('change_notice', None)
    if order:
        tree = {ident: tree[ident] for ident in dict.fromkeys([*order, *tree]) if ident in tree}
    return tree, sources


def visible_workspace(data):
    """The last confirmations may span different publications; validate the live tree as a whole."""
    if 'base_members' not in data:
        return data
    view = dict(data)
    members = view.pop('base_members')
    stored = by_id(data['nodes'])
    view['nodes'] = []
    sources = data['sources']
    for project in data['projects']:
        nodes, materials = publication([stored[i] for i in members[project['root_id']]], sources,
                                       project.get('reviewed_inputs', {}), project.get('research_changes', []),
                                       project.get('publication_order', ()))
        view['nodes'].extend(nodes.values())
        sources = list(materials.values())
    view['sources'] = sources
    return view


def ledger_path(root, project):
    base_store.folder(root, project)  # Validate the ID before using it as a filename.
    return root / 'interactions/project-updates' / (project + '.json')


def read_ledger(root, project):
    path = ledger_path(root, project)
    if not path.exists():
        return {'schema_version': 1, 'project_id': project, 'changes': []}
    data = base_store.read(path)
    if (data.get('schema_version') != 1 or data.get('project_id') != project or not isinstance(data.get('changes'), list)
            or not isinstance(data.get('history', []), list) or not isinstance(data.get('submission_receipts', {}), dict)):
        raise ValueError(f'项目待确认文件无效：{path.name}')
    return data


class Submission:
    """Keep each upstream field independent of both the user's edit and its confirmation."""
    def __init__(self, ledger, origin, base=None):
        self.ledger = copy.deepcopy(ledger)
        self.rows = {row['key']: row for row in self.ledger['changes']}
        self.origin = origin
        self.base = base or {}

    def put(self, ident, field, old, new, name, *, payload=None):
        key = json.dumps([self.origin, ident, field], ensure_ascii=False, separators=(',', ':'))
        old_token = token(name in old, old.get(name))
        previous = self.rows.get(key)
        first = previous['initial'] if previous else old_token
        wanted = token(name in new, new.get(name))
        if self.origin == 'submission':
            if old_token == wanted:
                self.rows.pop(key, None)
                return
            reviewed = self.base.get('reviewed_inputs', {}).get(key)
            if previous and previous.get('content_token', previous['token']) == wanted and previous['token'] != reviewed:
                if payload is not None:
                    previous['value'] = payload
                return
            # Deliberately offering a previously accepted value is a new proposal
            # when another source has subsequently changed this field.
            first = old_token
            identity = token(True, [self.base['revision'], wanted]) if reviewed == wanted else wanted
        else:
            identity = wanted
        if not previous and first == wanted:
            return
        self.rows[key] = dict(key=key, origin=self.origin, id=ident, field=field, initial=first,
                              token=identity, present=name in new, value=new.get(name) if payload is None else payload)
        if identity != wanted:
            self.rows[key]['content_token'] = wanted

    def node(self, ident, initial, wanted):
        before = {ident: True} if initial is not None else {}
        after = {ident: True} if wanted is not None else {}
        self.put(ident, '@exists', before, after, ident, payload=wanted)
        if wanted is None:
            return
        old = initial or {}
        fields = set(old) | set(wanted)
        fields.update(row['field'] for row in self.rows.values()
                      if row['origin'] == self.origin and row['id'] == ident and not row['field'].startswith('@'))
        if wanted.get('reference_to'):
            fields &= {'parent', 'reference_to'}
        for name in sorted(fields - {'id'}):
            if name.startswith(('@', '_')) or name in ('prototype', 'constructor'):
                raise ValueError(f'不支持的节点字段：{name}')
            self.put(ident, name, old, wanted, name)

    def result(self):
        self.ledger['changes'] = list(self.rows.values())
        return self.ledger


def record_submission(root, ledger, updated, base, request):
    if ledger['changes'] == updated['changes']:
        return updated
    def tree(state):
        return publication(base['nodes'], [], base.get('reviewed_inputs', {}), state['changes'])[0]
    return research_history.record(root, ledger, updated, base, tree(ledger), tree(updated), request)


def transferred_out(root, project):
    """A legacy overview may still include items now owned by another project."""
    nodes, sources = set(), set()
    journal = root / 'interactions/confirmations' / project
    for path in sorted(journal.glob('v????????.json')):
        if not path.stat().st_size:
            continue
        receipt = base_store.read(path)
        if not receipt.get('transfer'):
            continue
        for change in receipt['changes']:
            key, field = change['id'], change['field']
            if field == '@drop':
                nodes.add(key)
            elif field == '@new':
                nodes.discard(key)
            elif field == '@source':
                if change['value'] is None:
                    sources.add(key)
                else:
                    sources.discard(key)
    return nodes, sources


def import_registered(root, entry, catalog, ledger, load, validate, enrich, *, request=None, record_history=True):
    """An optional legacy publication is an input feed. A missing file is harmless."""
    if not entry.get('overview'):
        return ledger
    project = entry['base_id']
    directory = (root.parent / entry['directory']).resolve()
    source = (directory / entry['overview']).resolve()
    if not directory.is_relative_to(root.parent.resolve()) or not source.is_relative_to(directory):
        raise ValueError(f'项目发布入口越出项目目录：{project}')
    if not source.is_file():
        return ledger
    raw = source.read_bytes()
    signature = base_store.digest(raw)
    if signature == ledger.get('source_sha256'):
        if 'publication_order' not in ledger:
            # Older ledgers enumerated new nodes by ID. Recover the author's order
            # from the same verified publication, without touching accepted snapshots.
            removed = base_store.purged_ids(root,project)
            return dict(ledger, publication_order=[node['id'] for node in json.loads(raw)['nodes']
                                                   if node['id'] not in removed])
        return ledger
    if 'source_sha256' not in ledger and signature == catalog['project'].get('overview_sha256'):
        return ledger
    data = load({source: raw}, {'schema_version': 1, 'title': project, 'projects': [entry]})
    if data['projects'][0]['root_id'] != project:
        raise ValueError(f'发布摘要的根节点与登记不符：{project}')
    moved, moved_sources = transferred_out(root, project)
    moved.update(base_store.purged_ids(root,project))
    if moved or moved_sources:
        data['nodes'] = [row for row in data['nodes'] if row['id'] not in moved]
        data['sources'] = [row for row in data['sources'] if row['id'] not in moved_sources]
        # A personal layout may have left a former child behind in this project.
        current = by_id(base_store.current(root, project)[0]['nodes'])
        for node in data['nodes']:
            if node['parent'] in moved:
                if node['id'] not in current:
                    raise ValueError(f"新增节点的父级已移到其他项目，请更新发布摘要：{node['id']}")
                node['parent'] = current[node['id']]['parent']
    validate(data)
    first = catalog['first']
    initial_raw = base_store.snapshot_path(root, project, first['revision']).read_bytes()
    if base_store.digest(initial_raw) != first['sha256']:
        raise ValueError(f'无法核对项目导入时的基底：{project}')
    baseline = by_id(json.loads(initial_raw)['nodes'])
    incoming = by_id(data['nodes'])
    proposal = Submission(ledger, 'project')
    ids = set(baseline) | set(incoming) | {r['id'] for r in ledger['changes'] if r['origin'] == 'project' and r['field']=='@exists'}
    for ident in sorted(ids - moved):
        proposal.node(ident, baseline.get(ident), incoming.get(ident))
    # A change of address alone must never be offered for research review.
    moved_catalog = copy.deepcopy(catalog)
    project_locations.project_paths({'projects':[moved_catalog['project']], 'sources':moved_catalog['sources']},
                                    base_store.read(root/'data/projects.json'))
    catalog = moved_catalog
    old_sources, new_sources = by_id(catalog['sources']), by_id(data['sources'])
    views = copy.deepcopy(data['sources'])
    enrich({'sources': views})
    views = by_id(views)
    ids = set(old_sources) | set(new_sources) | {r['id'] for r in ledger['changes'] if r['origin']=='project' and r['field']=='@source'}
    for ident in sorted(ids - moved_sources):
        proposal.put(ident, '@source', old_sources, new_sources, ident, payload=views.get(ident))
    for field in ('snapshot_date', 'code', 'state_path', 'history_path'):
        proposal.put(project, '@info:' + field, catalog['project'], data['projects'][0], field)
    result = proposal.result()
    result['source_sha256'] = signature
    result['publication_order'] = list(incoming)
    if not record_history:
        return result
    base, _ = base_store.current(root, project)
    return record_submission(root, ledger, result, base, request)


def submission_sources(root, entry, base, workspace_sources, proposal, sources, enrich):
    catalog = base_store.read(base_store.folder(root, entry['root_id']) / 'catalog.json')
    moves = project_locations.aliases(base_store.read(root/'data/projects.json'))
    local_sources = by_id(project_locations.move_source(s, moves) for s in base_store.active_sources(catalog, base))
    workspace_sources = by_id(workspace_sources)
    own_updates = {r['id'] for r in proposal.ledger['changes'] if r['field'] == '@source'}
    peer_sources = workspace_sources.keys() - local_sources.keys() - own_updates
    for row in proposal.ledger['changes']:
        if row['field'] == '@source' and row['present'] and row['id'] not in peer_sources:
            if base.get('reviewed_inputs', {}).get(row['key'], row['initial']) != row['token']:
                workspace_sources[row['id']] = row['value']
    if sources is not None:
        if not isinstance(sources, list):
            raise ValueError('资料登记应为 JSON 数组')
        supplied = set()
        generated = {'href','exists','sha256','excerpt','total_lines','excerpt_start','excerpt_end','excerpt_truncated','excerpt_needs_review'}
        for row in sources:
            if not isinstance(row, dict) or not all(isinstance(row.get(k), str) and row[k] for k in ('id', 'title', 'path')):
                raise ValueError('每份资料须包含 id、title、path，普通文件另需已核对的 recorded_sha256')
            sid = row['id']
            if sid in supplied or sid in peer_sources or sid in {'__proto__', 'constructor', 'prototype'}:
                raise ValueError(f'资料 ID 重复或不能使用：{sid}')
            supplied.add(sid)
            record = {k:v for k,v in row.items() if k not in generated}
            directory = root.parent / entry['directory']
            if record.get('kind') == 'folder':
                if generated.intersection(row) - {'href', 'exists'}:
                    raise ValueError('文件夹不接受指纹或摘录')
                material = material_files.folder_path(directory, record['path'])
            else:
                material = (directory / record['path']).resolve()
            record['path'] = (Path(os.path.relpath(material, root.parent)).as_posix()
                              if material.anchor.lower() == root.anchor.lower() else material.as_posix())
            enriched = dict(record)
            enrich({'sources': [enriched]})
            original = {sid: {k:v for k,v in local_sources[sid].items() if k not in generated}} if sid in local_sources else {}
            proposal.put(sid, '@source', original, {sid:record}, sid, payload=enriched)
            workspace_sources[sid] = enriched
    return list(workspace_sources.values())


def tag_inputs(root, project, ident, base, visible):
    """Check the same saved edit and incorporation mark as the page before proposing."""
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]{0,119}', ident):
        raise ValueError('节点编号无效')
    paths = root / 'interactions'
    def record(folder):
        path = paths / folder / (ident + '.json')
        if path.is_file():
            row = base_store.read(path)
            if row.get('node_id') != ident or row.get('project_id') != project:
                raise ValueError('节点记录归属已变化，请重新核对')
            return row
        return {}
    edit = record('node-edits')
    if 'node_tags' in edit.get('changes', {}):
        key = json.dumps(['edit', ident, 'node_tags'], separators=(',', ':'))
        accepted = base.get('reviewed_inputs', {}).get(key)
        change = base_store.node_tags(edit['changes']['node_tags'])
        original = base_store.node_tags(edit['base']['node_tags'])
        if accepted is None or json.loads(accepted) != [original, change]:
            return change, True
    personal = None if 'node_tags' in visible else record('work-status')
    return base_store.effective_tags(visible, personal), False


def submit_node(root, data, project, ident, changes, validate, *, sources=None, enrich=None, request=None, submission_id=None):
    if not isinstance(changes, dict) or not (changes or sources):
        raise ValueError('研究更新须为含有改动字段的 JSON 对象')
    entry = next((p for p in data['projects'] if p['root_id'] == project), None)
    if not entry or 'base_revision' not in entry:
        raise ValueError('请选择已登记的快照项目')
    if ident in base_store.purged_ids(root,project):
        raise ValueError('该节点已永久删除。')
    if 'id' in changes and changes['id'] != ident:
        raise ValueError('研究更新不能修改稳定节点 ID')
    if any(k.startswith(('_', '@')) or k in ('constructor', 'prototype') for k in changes):
        raise ValueError('研究更新含有保留字段')
    if changes.keys() & {'work_status', 'extra_tags', 'work_tags'} or changes.get('status') == 'OVERVIEW':
        raise ValueError('请使用 node_tags 提交完整的节点标签')
    if 'node_tags' in changes:
        if changes.get('reference_to'):
            raise ValueError('引用不能单独设置节点标签')
        changes = dict(changes, node_tags=base_store.node_tags(changes['node_tags'], normalize=True))
    base, _ = base_store.current(root, project)
    nodes = by_id(base['nodes'])
    ledger = read_ledger(root, project)
    if 'node_tags' in changes:
        if entry['base_revision'] != base['revision'] or entry.get('research_changes', []) != ledger['changes']:
            raise ValueError('项目版本已变化，请重新核对节点标签')
        active = publication(base['nodes'], [], base.get('reviewed_inputs', {}), ledger['changes'])[0]
        if ident in nodes and ident not in active:
            raise ValueError('节点已移除，请重新核对节点标签')
        ident = active.get(ident, {}).get('reference_to', ident)
    node = nodes.get(ident)
    if node and node.get('reference_to'):
        ident = node['reference_to']
        node = nodes[ident]
    source = research_history.binding(request, project, ident, nodes)
    intent = token(True, [changes, sources])
    if submission_id is not None and (not source or not submission_id.strip()):
        raise ValueError('指定提交编号需要有效的任务关联和非空编号')
    if source:
        operation = ['input', intent] if submission_id is None else ['id', submission_id]
        receipt_key = token(True, [project, ident, source['request_id'], source['request_revision'], operation])
        receipts = ledger.get('submission_receipts', {})
        if receipt_key in receipts:
            if receipts[receipt_key] != intent:
                raise ValueError('同一提交编号已用于不同输入')
            return ledger_path(root, project)
        if submission_id is None and any(
            e.get('submission_sha256') == intent and e['nodeId'] == ident and
            all(e.get(k) == v for k, v in source.items()) for e in ledger.get('history', [])
        ):
            return ledger_path(root, project)
    proposal = Submission(ledger, 'submission', base)
    candidate = copy.deepcopy(visible_workspace(data))
    candidate['sources'] = submission_sources(root, entry, base, candidate['sources'], proposal, sources, enrich)
    displayed = by_id(candidate['nodes'])
    pending_new = next((r['value'] for r in ledger['changes'] if r['id']==ident and
                        r['origin']=='submission' and r['field']=='@exists' and r['present']), None)
    wanted = dict(displayed.get(ident) or pending_new or node or {}, **changes)
    wanted['id'] = ident
    if 'node_tags' in changes and wanted.get('reference_to'):
        raise ValueError('引用不能单独设置节点标签')
    if not node and wanted.get('parent') not in nodes:
        raise ValueError('新增研究节点需要指定同一项目的已采纳父节点')
    if 'parent' in changes and node and changes['parent'] is not None and changes['parent'] not in nodes:
        raise ValueError('父节点须属于同一项目')
    if ident in displayed and not node and not pending_new and not any(
        r['id']==ident and r['field']=='@exists' and r['present'] for r in ledger['changes']
    ):
        raise ValueError('其他项目已在使用该节点 ID')
    candidate['nodes'] = [n for n in candidate['nodes'] if n['id'] != ident]
    candidate['nodes'].append(wanted)
    validate(candidate)
    if 'node_tags' in changes and ident in displayed:
        current, edited = tag_inputs(root, project, ident, base, displayed[ident])
        if changes['node_tags'] == current:
            # A field already on screen must not add history or revive an accepted input.
            changes = {key: value for key, value in changes.items() if key != 'node_tags'}
            if not changes.keys() - {'id'} and not sources:
                return ledger_path(root, project)
            if 'node_tags' not in displayed[ident]:
                wanted.pop('node_tags')
            else:
                wanted['node_tags'] = displayed[ident]['node_tags']
        elif edited:
            raise ValueError('已保存的节点标签尚未确认，请先核对该改动')
        elif node and 'node_tags' not in node:
            # Returning to an implicit legacy value withdraws just this proposal.
            other = [r for r in ledger['changes'] if not (
                r['id'] == ident and r['origin'] == 'submission' and r['field'] == 'node_tags')]
            underlying = publication(base['nodes'], [], base.get('reviewed_inputs', {}), other)[0].get(ident)
            if (underlying and 'node_tags' not in underlying and
                    tag_inputs(root, project, ident, base, underlying)[0] == changes['node_tags']):
                wanted.pop('node_tags')
    if node:
        for key in changes.keys() - {'id'}:
            proposal.put(ident, key, node, wanted, key)
    else:
        proposal.node(ident, None, wanted)
    path = ledger_path(root, project)
    result = record_submission(root, ledger, proposal.result(), base, request)
    if source:
        # A receipt also covers accepted inputs that produced no visible event.
        # Keep operation identity independent of undo/redo, card order and later writes.
        result.setdefault('submission_receipts', {})[receipt_key] = intent
        if submission_id is None and result.get('history') and result['history'] != ledger.get('history'):
            event = result['history'][-1]
            if event['nodeId'] == ident and event.get('request_id') == source['request_id'] and not event.get('recovered'):
                event['submission_sha256'] = intent
    if result != ledger:
        base_store.write(path, base_store.encode(result))
    return path
