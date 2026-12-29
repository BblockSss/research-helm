"""Project-owned text snapshots, with recoverable, field-level confirmation receipts."""
import copy
import hashlib
import json
import re
from pathlib import Path
from uuid import uuid4

NODE_TAGS = ('TODO', 'WORKING', 'OPEN', 'VERIFIED', 'QUESTIONED', 'UNKNOWN', 'CONFLICT', 'INVALIDATED')
WORK_TAGS = NODE_TAGS[:3]


def node_tags(value, *, normalize=False):
    """Hard fail on bad inputs. Only a new submission may arrive in selection order."""
    if not isinstance(value, list) or not all(tag in NODE_TAGS for tag in value):
        raise ValueError('node_tags 须为有效节点标签的数组')
    ordered = [tag for tag in NODE_TAGS if tag in value]
    if len(ordered) != len(value):
        raise ValueError('node_tags 不能包含重复标签')
    if not normalize and value != ordered:
        raise ValueError('node_tags 顺序无效')
    return ordered


def effective_tags(node, personal=None):
    """Read legacy assignments only while there is no explicit whole-node list."""
    if 'node_tags' in node:
        return node_tags(node['node_tags'])
    personal = personal or {}
    work = personal.get('work_status')
    if work is None:
        work = node.get('work_status')
    selected = list(personal.get('extra_tags') or [])
    if work in WORK_TAGS:
        selected.append(work)
    if node.get('status') in NODE_TAGS[2:]:
        selected.append(node['status'])
    return [tag for tag in NODE_TAGS if tag in selected]


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')

def digest(raw):
    return hashlib.sha256(raw).hexdigest()

def read(path):
    return json.loads(path.read_bytes())

def write(path, raw):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name('.' + uuid4().hex + '.tmp')
    try:
        temp.write_bytes(raw)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)

def folder(root, project):
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]{0,119}', project):
        raise ValueError('无效项目 ID')
    return root / 'data/bases' / project

def filename(revision):
    return f'v{revision:08d}.json'

def is_versioned(root, registry):
    entries = registry['projects']
    return any('base_id' in entry for entry in entries) or (
        not entries and ((root / 'data/bases').is_dir() or not (root / 'data/review-baseline.json').exists()))

def snapshot_path(root, project, revision):
    return folder(root, project) / filename(revision)

def apply(base, receipt):
    if receipt['previous'] != base['revision'] or receipt['revision'] != base['revision'] + 1:
        raise ValueError('确认记录的基础版本不匹配')
    result = copy.deepcopy(base)
    nodes = {item['id']: item for item in result['nodes']}
    for change in receipt['changes']:
        node_id, field, value = change['id'], change['field'], change['value']
        if field == '@new':
            if node_id in nodes or value['id'] != node_id:
                raise ValueError('新增节点重复或 ID 不匹配')
            if 'node_tags' in value:
                node_tags(value['node_tags'])
            nodes[node_id] = value
        elif field == '@drop':
            del nodes[node_id]
        elif field == '@initial-review':
            initial = result.setdefault('initial_reviewed', {})
            if value:
                initial[node_id] = True
            else:
                initial.pop(node_id, None)
        elif field == '@unset':
            nodes[node_id].pop(value, None)
        elif field in ('@parent','@order'):
            if result['layout'] is None:
                result['layout'] = {'version':2,'parents':{},'orders':{}}
            part = result['layout']['parents' if field == '@parent' else 'orders']
            if value is None: part.pop(node_id,None)
            else: part[node_id] = value
        elif field == '@layout':
            result['layout'] = value
        elif field == '@source':
            result.setdefault('source_overrides', {})[node_id] = value
        elif field.startswith('@info:'):
            result.setdefault('project_overrides', {})[field[6:]] = value
        else:
            if field == 'node_tags':
                if nodes[node_id].get('reference_to'):
                    raise ValueError('请在引用的原节点确认标签')
                node_tags(value)
            nodes[node_id][field] = value
        for mark in change.get('input_marks', []):
            reviewed = result.setdefault('reviewed_inputs', {})
            if mark['value'] is None:
                reviewed.pop(mark['key'], None)
            else:
                reviewed[mark['key']] = mark['value']
    if receipt.get('schema_version') in (2,3) or any(c.get('input_marks') for c in receipt['changes']):
        for ident, ref in nodes.items():
            if ref.get('reference_to'):
                target = nodes.get(ref['reference_to'])
                if receipt.get('schema_version') == 3 and (not target or target.get('reference_to')):
                    continue
                resolved = dict(target, id=ident, parent=ref['parent'], reference_to=target['id'])
                resolved.pop('change_notice', None)
                nodes[ident] = resolved
    result.update(nodes=list(nodes.values()), revision=receipt['revision'])
    if receipt.get('review_epoch_node'):
        result.setdefault('review_epochs', {})[receipt['review_epoch_node']] = receipt['revision']
    for ident in receipt.get('review_all', []):
        result.setdefault('review_epochs', {})[ident] = receipt['revision']
    if 'review_all' in receipt and not receipt.get('target'):
        result['review_order'] = []
    if receipt.get('reorder_review'):
        ident = receipt['review_epoch_node']
        result['review_order'] = [old for old in result.get('review_order', []) if old != ident]
        if ident in nodes:
            result['review_order'].append(ident)
    # Match the browser's transfer replay without changing older receipt hashes.
    if receipt.get('transfer') and 'transfer_review' in receipt:
        review = receipt['transfer_review']
        removed = set(review.get('remove', []))
        for ident in removed:
            result.get('review_epochs', {}).pop(ident, None)
        for ident in review.get('epochs', []):
            result.setdefault('review_epochs', {})[ident] = receipt['revision']
        order = review.get('order', [])
        if 'review_order' in result or order:
            kept = [key for key in result.get('review_order', []) if key not in removed]
            result['review_order'] = list(dict.fromkeys(kept + order))
    return result

def initialize(root, project, nodes, sources):
    ident = project['root_id']
    directory = folder(root, ident)
    if (directory/'current.json').exists():
        return
    base = {'revision': 1, 'nodes': nodes, 'layout': None}
    raw = encode(base)
    head = {'revision': 1, 'sha256': digest(raw)}
    write(directory/filename(1), raw)
    write(directory/'catalog.json', encode({'project': project, 'sources': sources, 'first': head}))
    write(directory/'current.json', encode(head))

def current(root, ident, repair=False):
    directory = folder(root, ident)
    journal = root / 'interactions/confirmations' / ident
    def verified(head):
        raw = (directory/filename(head['revision'])).read_bytes()
        if digest(raw) != head['sha256']:
            raise ValueError('基础正文校验失败')
        base = json.loads(raw)
        if base['revision'] != head['revision']:
            raise ValueError('基础正文版本不匹配')
        return base
    head = {}
    try:
        head = read(directory/'current.json')
        base = verified(head)
    except (OSError, ValueError, KeyError, TypeError):
        if not repair: raise
        try:
            head = head['previous']
            base = verified(head)
        except (OSError, ValueError, KeyError, TypeError):
            head = read(directory/'catalog.json')['first']
            base = verified(head)
        write(directory/'current.json', encode(head))
    while (journal/filename(base['revision'] + 1)).is_file():
        path = journal/filename(base['revision'] + 1)
        if not path.stat().st_size: break
        receipt = read(path)
        if not repair:
            raise ValueError('确认写入尚未完成，请运行 build.py 恢复')
        if receipt['parent_sha256'] != head['sha256']:
            raise ValueError('确认记录与前一版不匹配')
        base = apply(base, receipt)
        raw = encode(base)
        previous = {key: head[key] for key in ('revision', 'sha256')}
        head = {'revision': base['revision'], 'sha256': digest(raw), 'previous': previous}
        if head['sha256'] != receipt['sha256']:
            raise ValueError('确认记录重放校验失败，已保留上一完整版本')
        write(directory/filename(base['revision']), raw)
        write(directory/'current.json', encode(head))
    return base, head

def purged(trash, project):
    """Validate the durable exclusion list separately from reversible trash."""
    ids = trash.get('purged_node_ids', [])
    if (not isinstance(ids, list) or any(not isinstance(i,str) or not re.fullmatch(
            r'[a-zA-Z0-9][a-zA-Z0-9-]{0,119}',i) or i == project for i in ids)
            or len(ids) != len(set(ids)) or ids and (trash.get('project_id') != project
            or trash.get('kind')!='node-trash' or trash.get('schema_version')!=1)):
        raise ValueError('无法核实永久删除的节点编号，请核对回收站记录。')
    return set(ids)


def purged_ids(root, project):
    folder(root, project)  # Validate the project component before opening any file.
    path = root/'interactions/trash'/(project+'.json')
    return purged(read(path),project) if path.exists() else set()


def prune_layout(layout, removed):
    if not layout or not removed:
        return layout
    result = dict(layout)
    if 'parents' in layout:
        result['parents'] = {k:v for k,v in layout['parents'].items()
                             if k not in removed and v.get('parent') not in removed and v.get('base_parent') not in removed}
    if 'orders' in layout:
        result['orders'] = {k:[i for i in v if i not in removed] for k,v in layout['orders'].items() if k not in removed}
    return result


def visible_base(base, project, removed):
    """Project immutable snapshots into the visible page without changing replay hashes."""
    if not removed:
        return base
    def keep(key):
        try:
            parts = json.loads(key)
        except ValueError:
            return True
        return not (isinstance(parts,list) and len(parts)>=3 and parts[1] in removed and parts[2]!='@source')
    for field in ('review_epochs','initial_reviewed'):
        if field in project:
            project[field] = {k:v for k,v in project[field].items() if k not in removed}
    for field in ('publication_order','review_order'):
        if field in project:
            project[field] = [i for i in project[field] if i not in removed]
    for field in ('initial_review','research_changes'):
        if field in project:
            project[field] = [r for r in project[field] if r['id'] not in removed or r.get('field')=='@source']
    if 'reviewed_inputs' in project:
        project['reviewed_inputs'] = {k:v for k,v in project['reviewed_inputs'].items() if keep(k)}
    return dict(base,nodes=[n for n in base['nodes'] if n['id'] not in removed],
                layout=prune_layout(base['layout'],removed))


def collect(root, registry, repair=False):
    data = {'title': registry['title'], 'projects': [], 'sources': [], 'nodes': [], 'base_layouts': {}, 'base_members': {}}
    if registry.get('project_trash'):
        data['project_trash'] = registry['project_trash']
    for entry in registry['projects']:
        ident = entry['base_id']
        catalog = read(folder(root, ident)/'catalog.json')
        base, head = current(root, ident, repair)
        path = snapshot_path(root, ident, head['revision'])
        project = dict(catalog['project'])
        project.update(base.get('project_overrides', {}))
        project.update(base_revision=head['revision'],
                       base_snapshot_path=path.relative_to(root).as_posix(),
                       overview_path=path.relative_to(root.parent).as_posix())
        if 'reviewed_inputs' in base:
            project['reviewed_inputs'] = base['reviewed_inputs']
        if 'review_epochs' in base:
            project['review_epochs'] = base['review_epochs']
        if 'review_order' in base:
            project['review_order'] = base['review_order']
        if 'initial_reviewed' in base:
            project['initial_reviewed'] = base['initial_reviewed']
        updates = root/'interactions/project-updates'/(ident+'.json')
        if updates.exists():
            ledger = read(updates)
            project['research_changes'] = ledger['changes']
            if 'publication_order' in ledger:
                project['publication_order'] = ledger['publication_order']
        base = visible_base(base, project, purged_ids(root,ident))
        data['projects'].append(project)
        data['nodes'].extend(base['nodes'])
        data['base_members'][ident] = [n['id'] for n in base['nodes']]
        data['sources'].extend(active_sources(catalog, base))
        if base['layout'] is not None:
            data['base_layouts'][ident] = base['layout']
    if __package__:
        from .project_locations import project_paths
    else:
        from project_locations import project_paths
    project_paths(data, registry)
    data['snapshot_date'] = min((p['snapshot_date'] for p in data['projects']), default=None)
    return data

def active_sources(catalog, base):
    sources = {source['id']: source for source in catalog['sources']}
    sources.update(base.get('source_overrides', {}))
    return [source for source in sources.values() if source is not None]

