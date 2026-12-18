"""Save an optimizer's text changes using the same edit and undo records as the web page."""
import copy
import re
import uuid
from pathlib import Path

import interaction_tasks as tasks
from file_lock import file_lock, overview_write_lock
from node_images import collect_node_images
from node_view import read_node


LABELS = {
    'intro': '描述', 'summary': '摘要', 'question': '研究方向', 'progress': '当前进程',
    'findings': '结果与研究历程', 'personal_findings': '个人结果与历程', 'next_actions': '下一步',
    'personal_next_step': '下一步', 'boundaries': '局限与边界', 'process_flow': '流程',
    'reference_links': '参考链接', 'related_files': '相关文件', 'status_note': '记录说明',
    'evidence_type': '证据说明',
}
ARRAYS = {'findings', 'personal_findings', 'next_actions', 'boundaries', 'reference_links', 'related_files'}
TEXT_PATH = re.compile(
    r'intro|summary|question|progress|personal_next_step|status_note|evidence_type|'
    r'(?:findings|personal_findings|next_actions)\.\d+\.(?:title|text)|boundaries\.\d+|'
    r'process_flow\.(?:title|caption|steps\.\d+\.(?:title|actor|text))|'
    r'reference_links\.\d+\.title|related_files\.\d+\.(?:title|description)')


def field_value(node, field):
    if field == 'intro':
        return node.get('intro', node.get('summary', ''))
    if field in ARRAYS:
        return node.get(field, [])
    return node.get(field, None if field == 'process_flow' else '')


def published_fields(view):
    fields = {field: field_value(view['node'], field) for field in LABELS}
    fields['title'] = view['node']['title']
    fields['related_files'] = view['base_related_files']
    return fields


def write_basis(view):
    base = published_fields(view)
    stamps = {key: tasks.digest([base[key], field_value(view['effective_node'], key)])
              for key in LABELS}
    return {'project_id': view['project_id'], 'node_id': view['node_id'], 'fields': stamps}


def valid_text(value, limit):
    return isinstance(value, str) and len(value.encode('utf-16-le')) // 2 <= limit


def edited_fields(view, patch):
    if not isinstance(patch, dict) or not patch:
        raise ValueError('请提供需要保存的文字栏目。')
    result = {}
    for path, value in patch.items():
        field, *parts = path.split('.')
        if 'custom_node_path' in view and field != 'intro':
            raise ValueError('自建节点可优化其描述。')
        if field == 'personal_findings' and not parts:
            if not isinstance(value, list) or len(value) > 1000 or any(
                not isinstance(row, dict) or set(row) != {'section','title','text'}
                or row['section'] not in ('result','history')
                or not all(valid_text(row[k], 50000) for k in ('title','text'))
                or not (row['title'].strip() or row['text'].strip()) for row in value
            ):
                raise ValueError('个人结果与历程的条目格式无效。')
            if any(p.startswith('personal_findings.') for p in patch):
                raise ValueError('个人结果与历程只能按整栏或按单项提交一次。')
            result[field] = value
            continue
        if not TEXT_PATH.fullmatch(path) or not valid_text(value, 4000 if field == 'intro' else 50000):
            raise ValueError(f'无效的正文文字或栏目路径：{path}')
        if not parts:
            result[field] = value
            continue
        if field not in result:
            result[field] = copy.deepcopy(field_value(view['effective_node'], field))
        container = result[field]
        try:
            for part in parts[:-1]:
                container = container[int(part) if part.isdecimal() else part]
            leaf = parts[-1]
            key = int(leaf) if leaf.isdecimal() else leaf
            # Titles on older findings are optional. Other fields must already be part of the row.
            if isinstance(container, dict) and key not in container and key != 'title':
                raise KeyError(key)
            container[key] = value
        except (LookupError, TypeError) as error:
            raise ValueError(f'该正文条目已经变化或不存在：{path}') from error
    if 'personal_findings' in result and any(not (r['text'].strip() or r['title'].strip()) for r in result['personal_findings']):
        raise ValueError('个人结果与历程须保留标题或正文。')
    if 'related_files' in result and any(not file['title'].strip() for file in result['related_files']):
        raise ValueError('相关文件名称不能为空。')
    return result


def difference(before, after):
    def slot(record, key):
        return [record[key]] if key in record else []
    return [[key, slot(before, key), slot(after, key)] for key in sorted(before.keys() | after.keys())
            if slot(before, key) != slot(after, key)]


def save(directory, request_id, token, patch):
    root = directory.parent
    with overview_write_lock(root) as deadline, file_lock(directory / '.queue.lock'):
        claim = tasks.owned_claim(directory, request_id, token)
        record = tasks.current_request(directory, request_id, claim['request_revision'])
        guard = claim.get('edit_input')
        if (record.get('agent_role') != 'overview-editor' or claim.get('read_only') or not guard
                or tasks.digest(record) != claim['request_sha256']):
            raise ValueError('此认领与当前节点编辑任务不匹配。')
        project = record['project_id']
        view = read_node(root, project, record['node_id'], for_edit=True)
        current = write_basis(view)
        ident = view['node_id']
        if current['node_id'] != guard['node_id'] or project != guard['project_id']:
            raise ValueError('任务的目标节点已变化，请重新核对。')
        fields = edited_fields(view, patch)
        touched = {key: value for key, value in fields.items()
                   if field_value(view['effective_node'], key) != value}
        if not touched:
            return {'status': 'unchanged', 'node_id': ident, 'revision': view['personal_revision']}
        stale = [LABELS[k] for k in touched
                 if k in view['conflicts'] or current['fields'][k] != guard['fields'].get(k)]
        if stale:
            raise ValueError('栏目已有更新或冲突，请核对后重新提交任务：' + '、'.join(stale))
        path = directory / 'node-edits' / (ident + '.json')
        direct = tasks.read(path)
        if direct and (direct.get('project_id') != project or direct.get('node_id') != ident):
            raise ValueError('现有节点编辑的归属不符。')
        base = published_fields(view)
        before_base = {**base, **view.get('edit_base', {})}
        before_changes = view['personal_changes']
        after_base, changes = dict(before_base), dict(before_changes)
        for key, value in touched.items():
            after_base[key] = base[key]
            if value == base[key]:
                changes.pop(key, None)
            else:
                changes[key] = value
        revision = (direct or {}).get('revision', 0) + 1
        timestamp = tasks.now()
        event = {
            'id': str(uuid.uuid4()), 'date': timestamp, 'kind': 'edit', 'actor': 'ai', 'nodeId': ident, 'project': project,
            'title': view['effective_node']['title'], 'description': '、'.join(LABELS[k] for k in touched),
            'request_id': request_id, 'request_revision': record['revision'],
            'data': {'base': difference(before_base, after_base), 'changes': difference(before_changes, changes),
                     'revision': revision}
        }
        next_record = {
            **(direct or {}), 'schema_version': 2, 'kind': 'node-edit', 'node_id': ident, 'project_id': project,
            'base': after_base, 'changes': changes, 'revision': revision, 'updated_at': timestamp,
            'previous': {'schema_version': 2, 'base': before_base, 'changes': before_changes},
            'edit_history': [*(direct or {}).get('edit_history', []), event]
        }
        project_dir = Path(view['project_directory']).relative_to(root.parent)
        collect_node_images(root, {project: project_dir}, [(project, touched)], check=False)
        batch = tasks.service_batch_id(claim['owner'])
        if batch:
            job = tasks.request_job(directory, record, claim['owner'])
            control = tasks.read(directory / 'agent-controls' / (batch + '.json')) or {}
            if not job or job.get('status') != 'running' or control.get('action') == 'stop':
                raise ValueError('节点编辑任务已停止或不在执行中。')
        if tasks.read(tasks.request_path(directory, request_id)) != record:
            raise ValueError('保存前任务已变化。')
        tasks.atomic_json(path, next_record, deadline=deadline)
        return {'status': 'saved', 'node_id': ident, 'revision': revision, 'fields': list(touched), 'path': str(path)}
