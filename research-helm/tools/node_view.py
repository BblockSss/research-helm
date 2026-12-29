"""Read the saved working copy of one snapshot node immediately before a task uses it."""
import copy
import json
import re
import time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import url2pathname

import base_store
import project_updates
import material_files
import project_locations
import os


def optional_bytes(path):
    try:
        return path.read_bytes()
    except FileNotFoundError:
        return None


class Inputs:
    def __init__(self):
        self.files = {}

    def read(self, path):
        if path not in self.files:
            self.files[path] = optional_bytes(path)
        raw = self.files[path]
        return json.loads(raw) if raw is not None else None

    def stable(self):
        return all(optional_bytes(path) == raw for path, raw in self.files.items())


def context_node(node, tags=None):
    """Expose one tag set to both roles without rewriting the publication or evidence."""
    result = dict(node)
    if result.get('status') == 'OVERVIEW':
        result['status'] = None
    if tags is not None:
        result['node_tags'] = tags
        result.pop('work_status', None)
        if tags and tags[0] in base_store.WORK_TAGS:
            result['work_status'] = tags[0]
    return result


def pending_field(row):
    item = {k:row[k] for k in ('origin','id','field','value','present')}
    if item['field'] == 'status' and item['value'] == 'OVERVIEW':
        item['value'] = None
    if item['field'] == '@exists' and isinstance(item['value'], dict):
        item['value'] = context_node(item['value'])
    return item


def merge_files(current, previous, edited):
    before = {f['id']: f for f in previous}
    after = {f['id']: f for f in edited}
    live = {f['id'] for f in current}
    files, conflict = [], False
    for item in current:
        ident = item['id']
        if ident not in before:
            files.append(item)
        elif ident in after:
            result = dict(item)
            for key in ('title', 'description', 'path'):
                if before[ident].get(key) != after[ident].get(key):
                    if item.get(key) not in (before[ident].get(key), after[ident].get(key)):
                        conflict = True
                    if key in after[ident]:
                        result[key] = after[ident][key]
                    else:
                        result.pop(key, None)
            files.append(result)
    files.extend(f for f in edited if 'path' in f and f['id'] not in before and f['id'] not in live)
    return files, conflict


def material_path(root, source):
    path = source.get('path', '')
    if source.get('kind') == 'folder':
        if source.get('manual'):
            path = path.strip().strip('"')
            if path.lower().startswith('file:'):
                parsed = urlsplit(path)
                if parsed.netloc or parsed.query or parsed.fragment:
                    raise ValueError('文件夹必须使用本机路径')
                path = url2pathname(parsed.path)
        return str(material_files.folder_path(root if source.get('manual') else root.parent, path))
    if source.get('manual'):
        path = path.strip().strip('"')
        parsed = urlsplit(path)
        if parsed.scheme in ('http', 'https'):
            return path
        if parsed.scheme == 'file':
            return url2pathname(('//' + parsed.netloc if parsed.netloc else '') + parsed.path)
        # The browser resolves manually entered paths relative to the overview HTML.
        return os.path.abspath(root / path)
    return str((root.parent / path).resolve())


def linked_materials(root, source, files, registry, project, materials, moves):
    """Resolve a pasted citation in its own catalog. Never infer ownership from a name."""
    catalogs = {project: materials}
    for link in source.get('source_links', []):
        owner = link['project']
        if owner not in catalogs:
            if (not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]{0,119}', owner)
                    or not any(row.get('base_id') == owner for row in registry['projects'])):
                raise ValueError('原材料所属项目不可用，请核对引用')
            project_locations.verify_project(root, owner, registry)
            directory = base_store.folder(root, owner)
            pointer = files.read(directory/'current.json')
            base, head = base_store.current(root, owner)
            if pointer != head:
                raise ValueError('原材料版本正在更新')
            catalog = files.read(directory/'catalog.json')
            ledger = files.read(root/'interactions/project-updates'/(owner+'.json')) or {}
            _, catalogs[owner] = project_updates.publication(
                base['nodes'], base_store.active_sources(catalog, base),
                base.get('reviewed_inputs', {}), ledger.get('changes', []))
        item = catalogs[owner].get(link['id'])
        if (not item or item.get('manual')
                or (item.get('tracking_id') or item['id']) != link['tracking']
                or project_locations.redirect(item['path'], moves) != project_locations.redirect(link['path'], moves)):
            raise ValueError('原材料关联已变化，请核对引用')
        yield item['id'], item


def read_once(root, project, requested, clicked, files, for_edit, *, for_preview=False):
    directory = base_store.folder(root, project)
    pointer = files.read(directory / 'current.json')
    base, head = base_store.current(root, project)
    if pointer != head:
        raise ValueError('基础版本正在更新')
    catalog = files.read(directory / 'catalog.json')
    registry = files.read(root/'data/projects.json') or {}
    entry = project_locations.verify_project(root, project, registry)
    moves = project_locations.aliases(registry)
    records = root / 'interactions'
    reviewed = base.get('reviewed_inputs', {})
    inbox = files.read(records/'project-updates'/(project+'.json')) or {}
    published, materials = project_updates.publication(base['nodes'], base_store.active_sources(catalog, base),
                                                       reviewed, inbox.get('changes', []))

    def node(ident):
        if not isinstance(ident, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]{0,119}', ident):
            return None
        if ident in published:
            return published[ident]
        if not re.fullmatch(r'user-[0-9a-f-]{36}', ident, re.I):
            return None
        custom = files.read(records/'custom-nodes'/(ident+'.json'))
        if custom and custom.get('project_id') == project:
            value = {'id':ident, 'parent':custom.get('parent_id'), 'title':custom['title'],
                     'intro':custom.get('intro',''), 'summary':custom.get('intro',''), 'origin':'user'}
            if 'node_tags' in custom:
                value['node_tags'] = base_store.node_tags(custom['node_tags'])
            if custom.get('paste_id'):
                for field in ('reference_to','summary','question','progress','findings','personal_findings',
                              'next_actions','personal_next_step','boundaries','process_flow','reference_links',
                              'related_ids','related_files','source_ids','source_links','status_note','status','evidence_type'):
                    if field in custom:
                        value[field] = custom[field]
            return value

    def edit_for(ident):
        path = records/'node-edits'/(ident+'.json')
        direct = files.read(path)
        if direct and direct.get('project_id') == project:
            return path, direct
        aliases = []
        for ref in published.values():
            if ref.get('reference_to') == ident and node(ref['id']):
                candidate = records/'node-edits'/(ref['id']+'.json')
                value = files.read(candidate)
                if value and value.get('project_id') == project:
                    aliases.append((value.get('updated_at',''), ref['id'], candidate, value))
        return max(aliases)[2:] if aliases else (None, {})

    def active_fields(edit):
        out = {}
        for field, value in edit.get('changes', {}).items():
            key = json.dumps(['edit', edit['node_id'], field], ensure_ascii=False, separators=(',', ':'))
            if key not in reviewed or json.loads(reviewed[key]) != [edit['base'].get(field), value]:
                out[field] = value
        return out

    selected = node(requested)
    if selected is None:
        raise ValueError('节点已移除，请刷新当前网页')
    source_id = selected.get('reference_to', requested)
    clicked_node = node(clicked)
    entry_id = clicked if clicked_node and clicked_node.get('reference_to', clicked) == source_id else requested
    source = node(source_id)
    if not source:
        raise ValueError('节点引用的原节点已移除')
    path, edit = edit_for(source_id)
    changes = active_fields(edit)
    effective = copy.deepcopy(source)
    personal = None
    if 'node_tags' not in source:
        personal = files.read(records/'work-status'/(source_id+'.json'))
        if personal and (personal.get('project_id') != project or personal.get('node_id') != source_id):
            personal = None
    effective['node_tags'] = base_store.effective_tags(source, personal)
    effective.setdefault('intro', source.get('summary',''))
    ids = list(source.get('source_ids', []))
    for item in [*source.get('findings', []), *source.get('next_actions', [])]:
        ids.extend(item.get('source_ids', []))
    if 'source_links' in source:
        materials = dict(linked_materials(root, source, files, registry, project, materials, moves))
        if not set(ids).issubset(materials):
            raise ValueError('原材料缺失，请核对引用')
    sources = [materials[key] for key in dict.fromkeys(ids) if key in materials]
    related = {s['id']:s for s in sources if s.get('role') != 'background'}
    current_files = effective.get('related_files', [
        {'id':s['id'],'title':s['title'],'description':s.get('description',''),
         **({'kind':'folder'} if s.get('kind') == 'folder' else {})} for s in related.values()])
    base_files = current_files
    conflicts = []
    for field, value in changes.items():
        old = edit['base'].get(field)
        if field == 'node_tags':
            base_store.node_tags(old)
            base_store.node_tags(value)
        if field == 'related_files':
            current_files, conflict = merge_files(current_files, old or [], value)
        else:
            default = [] if isinstance(value,list) else None if field=='process_flow' else ''
            current = effective.get(field, default)
            conflict = current != old and current != value
            effective[field] = value
        if conflict:
            conflicts.append(field)
    effective['related_files'] = current_files
    if source_id not in published and 'source_links' not in source:
        effective['summary'] = effective['intro']
    effective_sources = [({**f,'manual':True} if 'path' in f else {**related[f['id']], **f})
                         for f in current_files if 'path' in f or f['id'] in related]
    effective_sources.extend(dict(s) for s in sources if s.get('role')=='background')
    for source_item in effective_sources:
        project_locations.move_source(source_item, moves)
    tracker = material_files.read_index(root) if os.name == 'nt' and not for_preview else None
    # Preview validates the selected binding itself. A missing sibling must not
    # prevent reading a different file, or trigger an unrelated file lookup.
    for s in (() if for_preview else effective_sources):
        address = material_path(root, s)
        if Path(address).is_absolute():
            requested = Path(address)
            folder = s.get('kind') == 'folder'
            link = tracker.data['links'].get(material_files.tracking_ref(s)) if tracker else None
            if project_locations.guard_path(root, requested, folder=folder, link=link):
                s['retired_path'] = True
            if ('source_links' in source and link and
                    link.get('requested') != os.path.normcase(os.path.abspath(requested))):
                raise ValueError('原材料路径或绑定已更改，请重新核对')
            actual = tracker.resolve_known(s, requested) if tracker else requested
            project_locations.guard_path(root, actual, folder=folder)
            address = str(actual if folder else actual.resolve())
        s['local_path'] = address

    state = files.read(records/'workbench-state.json') or {}
    layout = state.get('layouts', {}).get(project) or base.get('layout') or {}
    overrides = layout.get('parents', {}) if layout.get('version') == 2 else {}
    disabled = set()
    def parent(ident):
        original = node(ident)
        raw = None if original.get('base_unfiled') else original.get('parent')
        if raw is not None:
            original_parent = node(raw)
            if not original_parent or (ident not in published and original_parent.get('reference_to')):
                raw = None
        entry = overrides.get(ident)
        if ident==project or ident in disabled or not isinstance(entry,dict):
            return raw
        wanted = entry.get('parent')
        target = node(wanted)
        if raw not in (entry.get('base_parent'), wanted) or (wanted is not None and
                (not target or target.get('reference_to') or wanted==ident)):
            return raw
        return wanted
    def lineage(ident):
        while True:
            chain = []
            item = ident
            while item is not None and item not in chain:
                chain.append(item)
                item = parent(item)
            if item is None:
                return list(reversed(chain))
            cycle = set(chain[chain.index(item):]) - disabled
            if not cycle:
                raise ValueError('节点层级包含循环')
            disabled.update(cycle)
    chain = lineage(entry_id)
    canonical = lineage(source_id)
    trash = files.read(records/'trash'/(project+'.json')) or {}
    if base_store.purged(trash,project).intersection(chain + canonical):
        raise ValueError('该节点已永久删除。')
    hidden = {i for item in trash.get('entries',[]) for i in item.get('node_ids',[])}
    if hidden.intersection(chain + canonical):
        raise ValueError('该节点已移入回收站，请恢复节点后再操作')
    if for_preview:
        return effective_sources
    effective['parent'] = parent(source_id)
    def title(ident):
        item = node(ident)
        key = item.get('reference_to',ident)
        return active_fields(edit_for(key)[1]).get('title', node(key).get('title', key))
    address = [{'id':i,'title':title(i)} for i in chain]
    if chain[0] != project:
        address[0:0] = [{'id':project,'title':title(project)}, {'title':'Uncategorized'}]
    tags = effective['node_tags']
    effective = context_node(effective, tags)
    pending = [r for r in inbox.get('changes',[]) if r['id'] in (source_id,entry_id)
               and reviewed.get(r['key'],r['initial']) != r['token']]
    result = {'project_id':project, 'node_id':source_id, 'entry_id':entry_id, 'node_address':address,
              'project_directory':str((root.parent / (entry or catalog['project'])['directory']).resolve()),
              'base_revision':head['revision'], 'base_sha256':head['sha256'], 'personal_revision':edit.get('revision'),
              'node':context_node(source), 'effective_node':effective, 'sources':effective_sources, 'work_tags':tags,
              'personal_change_fields':list(changes), 'personal_changes':changes, 'conflicts':conflicts,
              'pending_research':[pending_field(r) for r in pending]}
    if any(n['id'] == source_id for n in base['nodes']):
        result['base_snapshot_path'] = str(base_store.snapshot_path(root, project, head['revision']))
    elif source_id in published:
        result['publication_update_path'] = str(project_updates.ledger_path(root, project))
    else:
        result['custom_node_path'] = str(records/'custom-nodes'/(source_id+'.json'))
    if path:
        result.update(personal_edits_path=str(path), edit_base=edit.get('base',{}))
    if for_edit:
        result['base_related_files'] = base_files
    return result


def read_node(root, project, ident, clicked=None, *, for_edit=False, for_preview=False):
    for attempt in range(4):
        files = Inputs()
        try:
            result = read_once(root, project, ident, clicked, files, for_edit, for_preview=for_preview)
        except (ValueError, FileNotFoundError):
            if attempt == 3 or files.stable():
                raise
        else:
            if files.stable():
                return result
        time.sleep(0.03)
    raise ValueError('节点正在被其他窗口修改，请稍后重试')
