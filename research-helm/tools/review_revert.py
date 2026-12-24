"""Restore one explicitly selected, confirmed node snapshot; never invoke AI."""
from __future__ import annotations

import copy
import importlib.util
import json
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import interaction_tasks as tasks
import base_store
from file_lock import file_lock, overview_write_lock
from workspace import read_workspace

FIELDS = {
    'title': '', 'parent': None, 'intro': '', 'summary': '', 'process_flow': None,
    'question': '', 'findings': [], 'progress': '', 'next_actions': [], 'boundaries': [],
    'reference_links': [], 'source_ids': [], 'related_ids': [], 'status': '',
    'work_status': '', 'evidence_type': '', 'status_note': '', 'last_reviewed': None,
    'source_date': None,
}
OPTIONAL = {'intro', 'progress', 'process_flow', 'work_status', 'change_notice'}
ID = re.compile(r'[a-zA-Z0-9-]{8,80}\Z')


def snapshot(node):
    if node is None:
        return None
    if node.get('reference_to'):
        return dict(snapshot_version=2, **{k: node[k] for k in ('id', 'parent', 'title', 'reference_to')})
    value = {'snapshot_version': 2, 'id': node['id']}
    value.update({k: copy.deepcopy(node.get(k) if node.get(k) is not None else fallback) for k, fallback in FIELDS.items()})
    value['intro'] = node.get('intro', node.get('summary', ''))
    if 'node_tags' in node:
        value['node_tags'] = base_store.node_tags(node['node_tags'])
    for key in ('personal_findings', 'personal_next_step', 'related_files'):
        if node.get(key):
            value[key] = copy.deepcopy(node[key])
    value['change_notice'] = node.get('change_notice') or None
    return value


def valid_before(value, ident):
    if not isinstance(value, dict) or value.get('id') != ident or value.get('snapshot_version') != 2:
        raise ValueError('没有完整的已确认旧版，无法自动撤销此项变更')
    required = {'id', 'snapshot_version', 'parent', 'title', 'reference_to'} if value.get('reference_to') else {'id', 'snapshot_version', 'change_notice', *FIELDS}
    if not required <= value.keys():
        raise ValueError('已确认旧版缺少字段，无法完整恢复；未改动文件')
    if 'node_tags' in value:
        if value.get('reference_to'):
            raise ValueError('引用不能单独设置节点标签')
        base_store.node_tags(value['node_tags'])


def restore_node(current, before):
    """Preserve non-displayed metadata; restore only the fields in the comparison."""
    if before.get('reference_to'):
        return {k: copy.deepcopy(before[k]) for k in ('id', 'parent', 'reference_to')}
    restored = copy.deepcopy(current or {'id': before['id']})
    restored.pop('reference_to', None)
    for key in ('personal_findings','personal_next_step','related_files','node_tags'):
        if key in before:
            restored[key] = copy.deepcopy(before[key])
        else:
            restored.pop(key,None)
    for key in [*FIELDS, 'change_notice']:
        value = before[key]
        if key in OPTIONAL and value in (None, ''):
            restored.pop(key, None)
        else:
            restored[key] = copy.deepcopy(value)
    # JS review snapshots encode an unlabelled scientific status as ''.
    if restored.get('status') == '':
        restored['status'] = None
    for finding in restored.get('findings', []):
        if finding.get('status') == '':
            finding['status'] = None
    return restored


def builder_for(root):
    spec = importlib.util.spec_from_file_location('atlas_revert_build', Path(__file__).resolve().parents[1] / 'build.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.ROOT = root
    module.RESEARCH = root.parent
    module.REGISTRY = root / 'data/projects.json'
    module.CACHE = root / 'data/research.json'
    module.WORKSPACE = module.read_workspace(root)
    module.OUTPUT = root / module.WORKSPACE['html']
    return module


def replace_bytes(path, content):
    temporary = path.with_name(path.name + '.revert.tmp')
    try:
        temporary.write_bytes(content)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def revert_publication(root, request, build, data, project):
    """Restore the selected feed entry. The last confirmed snapshot remains the reference."""
    store, updates = build.base_store, build.project_updates
    ident, pid = request['node_id'], project['root_id']
    base, _ = store.current(root, pid)
    accepted = next((n for n in base['nodes'] if n['id'] == ident), None)
    if snapshot(accepted) != request['before']:
        raise ValueError('上次确认版本已变化，请重新打开对照。')
    ledger = updates.read_ledger(root, pid)
    def visible(rows):
        tree, _ = updates.publication(base['nodes'], [], base.get('reviewed_inputs', {}), rows)
        return snapshot(tree.get(ident))
    if visible(ledger['changes']) != request['expected']:
        raise ValueError('节点在查看后已更新，请刷新变更对照再撤销；未覆盖新内容')
    registry = store.read(build.REGISTRY)
    entry = next(e for e in registry['projects'] if e['base_id'] == pid)
    catalog = store.read(store.folder(root,pid) / 'catalog.json')
    targets = {}
    proposed = dict(ledger, changes=[r for r in ledger['changes'] if not
                    (r['id'] == ident and r['origin'] == 'submission' and not r['field'].startswith(('@source','@info:')))])
    if entry.get('overview'):
        directory = (root.parent / entry['directory']).resolve()
        path = (directory / entry['overview']).resolve()
        if not directory.is_relative_to(root.parent) or not path.is_relative_to(directory):
            raise ValueError('发布路径无效')
        if path.is_file():
            raw = path.read_bytes()
            if store.digest(raw) != ledger.get('source_sha256',catalog['project'].get('overview_sha256')):
                raise ValueError('项目发布摘要已变化，请重新构建后再核对。')
            has_project_change = any(r['id']==ident and r['origin']=='project' and
                base.get('reviewed_inputs',{}).get(r['key'],r['initial']) != r['token'] for r in ledger['changes'])
            if has_project_change:
                doc = json.loads(raw)
                local = next((n for n in doc['nodes'] if n['id']==ident), None)
                restored = restore_node(local, request['before'])
                if local is None: doc['nodes'].append(restored)
                else: doc['nodes'][doc['nodes'].index(local)] = restored
                body = (json.dumps(doc,ensure_ascii=False,indent=2)+'\n').encode('utf-8')
                targets[path] = (raw,body)
    ledger_path = updates.ledger_path(root,pid)
    original_ledger = ledger_path.read_bytes() if ledger_path.exists() else None
    backup = root/'interactions/review-backups'/(request['id']+'.json')
    if backup.exists():
        raise ValueError('此撤销操作已经留档，请刷新并核对回执。')
    tasks.atomic_json(backup,dict(id=request['id'], node_id=ident, previous_ledger=ledger,
                      publications={str(p):old.decode('utf-8-sig') for p,(old,_) in targets.items()}))
    written = {}
    try:
        for path,(old,new) in targets.items():
            if path.read_bytes() != old: raise ValueError('发布摘要已变化，请刷新后重试。')
            store.write(path,new)
            written[path] = (old,new)
        proposed = updates.import_registered(root,entry,catalog,proposed,build.import_publications,
                   lambda view:build.validate_research_input(data,view),build.enrich_sources,record_history=False)
        if visible(proposed['changes']) != request['before']:
            raise ValueError('该旧版依赖的内容已变化，无法精确恢复。')
        proposed = updates.record_submission(root, ledger, proposed, base, None)
        new = store.encode(proposed)
        if (ledger_path.read_bytes() if ledger_path.exists() else None) != original_ledger:
            raise ValueError('研究更新已变化，请刷新后重试。')
        store.write(ledger_path,new)
        written[ledger_path] = (original_ledger,new)
        build.build_page()
    except Exception:
        for path,(old,new) in reversed(written.items()):
            if path.read_bytes() == new:
                if old is None: path.unlink()
                else: store.write(path,old)
        raise
    return dict(node_id=ident,restored=request['before'],backup=str(backup),
                message=f"已恢复到上次确认版本，{read_workspace(root)['label']}已重新生成")


def apply(root, request, builder=None):
    root = root.resolve()
    if not isinstance(request.get('id'), str) or not ID.fullmatch(request['id']):
        raise ValueError('撤销请求编号无效')
    ident = request.get('node_id')
    if not isinstance(ident, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,100}', ident):
        raise ValueError('节点编号无效')
    before, expected = request.get('before'), request.get('expected')
    valid_before(before, ident)
    if expected is not None and (not isinstance(expected, dict) or expected.get('id') != ident):
        raise ValueError('当前版本快照不匹配')
    build = builder or builder_for(root)
    with overview_write_lock(root), file_lock(root / 'interactions/.queue.lock'):
        data = build.load_data()
        project = next((p for p in data['projects'] if p['root_id'] == request.get('project_id')), None)
        if project is None:
            raise ValueError('项目不存在')
        for path in (root / 'interactions/claims').glob('*.json'):
            claim = tasks.read(path)
            if claim and claim.get('status') == 'active' and claim.get('execution_project') in {project['directory'], root.name}:
                raise ValueError('此项目还有已认领任务，请等任务结束后重试撤销')
        if 'base_revision' in project:
            return revert_publication(root, request, build, data, project)
        publication = (root.parent / project['overview_path']).resolve()
        if not publication.is_relative_to(root.parent) or publication == root.parent:
            raise ValueError('发布路径无效')
        original = publication.read_bytes()
        doc = json.loads(original.decode('utf-8-sig'))
        current = next((n for n in data['nodes'] if n['id'] == ident), None)
        local = next((n for n in doc['nodes'] if n['id'] == ident), None)
        if current is not None and local is None:
            raise ValueError('节点不属于该项目')
        if snapshot(current) != expected:
            raise ValueError('节点在查看后已更新，请刷新变更对照再撤销；未覆盖新内容')
        if snapshot(current) == before:
            return {'node_id': ident, 'restored': before, 'message': '当前内容已与上次确认版本一致'}
        restored = restore_node(local, before)
        if local is None:
            doc['nodes'].append(restored)
        else:
            doc['nodes'][doc['nodes'].index(local)] = restored
        candidate = (json.dumps(doc, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
        proposed = build.load_data({publication: candidate})
        build.validate(proposed)
        built_node = next(n for n in proposed['nodes'] if n['id'] == ident)
        if snapshot(built_node) != before:
            raise ValueError('该旧版依赖的引用内容已变化，无法精确恢复；未改动文件')
        enriched = copy.deepcopy(proposed)
        build.enrich_sources(enriched)
        stamp = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec='seconds')
        rendered = build.render(enriched, stamp).encode('utf-8')
        cache = (json.dumps(proposed, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
        if publication.read_bytes() != original:
            raise ValueError('发布摘要在准备期间已更新，请刷新后重试')
        backup = root / 'interactions/review-backups' / f"{request['id']}.json"
        if backup.exists():
            raise ValueError('此撤销操作已有写入记录，未重复执行；请核对回执后重新操作')
        tasks.atomic_json(backup, {'schema_version': 1, 'id': request['id'], 'created_at': tasks.now(),
            'project_id': request['project_id'], 'node_id': ident, 'request_sha256': tasks.digest(request),
            'publication_path': str(publication), 'publication_before': original.decode('utf-8-sig'),
            'before': before, 'expected': expected})
        updates = [(publication, candidate), (build.CACHE, cache), (build.OUTPUT, rendered), build.source_sync_output(enriched)]
        originals = {p: p.read_bytes() if p.exists() else None for p, _ in updates}
        written = []
        try:
            for path, content in updates:
                replace_bytes(path, content)
                written.append((path, content))
        except Exception:
            for path, content in reversed(written):
                if path.read_bytes() == content:
                    if originals[path] is None:
                        path.unlink()
                    else:
                        replace_bytes(path, originals[path])
            raise
        return {'node_id': ident, 'restored': snapshot(built_node), 'backup': str(backup),
                'message': f"已恢复到上次确认版本，{read_workspace(root)['label']}已重新生成"}


def process_one(root, service_instance, *, local=False):
    """Consume at most one deterministic request while the model worker is idle."""
    directory = root / 'interactions'
    queue = 'local-review-requests' if local else 'review-requests'
    for path in sorted((directory / queue).glob('*.json')):
        if not ID.fullmatch(path.stem):
            continue
        result_path = directory / 'review-results' / path.name
        if result_path.exists():
            continue
        result = {'schema_version': 1, 'id': path.stem, 'status': 'failed', 'updated_at': tasks.now()}
        try:
            try:
                request = tasks.read(path)
            except (json.JSONDecodeError, OSError):
                # File System Access creates an empty entry before closing its
                # atomic write. Do not turn that brief window into a failure.
                if path.exists() and time.time() - path.stat().st_mtime < 5:
                    continue
                raise
            if not isinstance(request, dict) or request.get('schema_version') != 1 or request.get('kind') != 'review-revert' or request.get('id') != path.stem:
                raise ValueError('撤销请求格式无效')
            result['request_sha256'] = tasks.digest(request)
            if request.get('service_instance') != service_instance:
                raise ValueError('服务已重启，此撤销未执行，请核对后重试')
            result.update(apply(root, request), status='done')
        except Exception as error:
            result['message'] = f'撤销未完成：{error}'
        tasks.atomic_json(result_path, result)
        return True
    return False
