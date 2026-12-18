"""Operation history stored atomically with the project update ledger."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
from uuid import uuid4

if __package__:
    from . import base_store, interaction_tasks as tasks
else:
    import base_store
    import interaction_tasks as tasks


def task_for_write(root, task_id=None, claim_token=None):
    directory = root / 'interactions'
    if task_id is not None:
        claim = tasks.owned_claim(directory, task_id, claim_token)
        request = tasks.current_request(directory, task_id, claim['request_revision'])
        if claim.get('read_only') or claim['request_sha256'] != tasks.digest(request):
            raise ValueError('认领为只读或任务版本已变化。')
        job = tasks.request_job(directory, request, claim['owner'])
        if tasks.service_batch_id(claim['owner']):
            control = tasks.read(directory / 'agent-controls' / (claim['owner'][6:] + '.json')) or {}
            if not job or job.get('status') != 'running' or control.get('action') == 'stop':
                raise ValueError('该服务任务已停止或不在执行中。')
        return request
    # Old prompts can still run the bare command. Bind only to this Codex
    # thread's live job, never to a coincidentally active claim on the same node.
    thread = os.environ.get('CODEX_THREAD_ID')
    if not thread or not tasks.UUID.fullmatch(thread):
        return None
    matches = []
    for path in (directory / 'claims').glob('*.json'):
        claim = tasks.read(path)
        if claim.get('status') != 'active' or claim.get('read_only'):
            continue
        request = tasks.read(tasks.request_path(directory, path.stem))
        if not request or request.get('deleted') or request.get('revision') != claim.get('request_revision'):
            continue
        job = tasks.request_job(directory, request, claim['owner'])
        if job and job.get('thread_id') == thread and job.get('status') == 'running':
            matches.append(task_for_write(root, path.stem, claim['token']))
    return matches


def binding(requests, project, ident, nodes):
    candidates = requests if isinstance(requests, list) else [requests]
    matches = [r for r in candidates if r and r['project_id'] == project and
               nodes.get(r['node_id'], {}).get('reference_to', r['node_id']) == ident]
    if len(matches) == 1:
        return dict(actor='ai', request_id=matches[0]['id'], request_revision=matches[0]['revision'])
    return {}


def exact_addition(before, after, answer):
    lines = {line.strip().strip('*').strip() for line in answer.splitlines()}
    if isinstance(after, str):
        return bool(after.strip()) and after != before and after in lines
    if not isinstance(after, list) or not isinstance(before, list) or after[:len(before)] != before:
        return False
    additions = after[len(before):]
    return bool(additions) and all(isinstance(item, dict) and all(
        isinstance(item.get(k), str) and item[k].strip() and item[k] in lines for k in ('title', 'text')
    ) for item in additions)


def legacy_history(root, ledger, base):
    """Reconstruct only a uniquely corroborated submission. Never invent an undo image."""
    if 'history' in ledger:
        return ledger['history']
    project = ledger['project_id']
    rows = [r for r in ledger['changes'] if r['origin'] == 'submission' and r['present'] and not r['field'].startswith('@')]
    if not rows:
        return []
    directory = root / 'interactions'
    ledger_path = directory / 'project-updates' / (project + '.json')
    nodes = {n['id']: n for n in base['nodes']}
    evidence = {}
    for path in (directory / 'results').glob('*.json'):
        try:
            result = tasks.read(path)
        except (OSError, ValueError):
            continue
        if not isinstance(result, dict) or result.get('schema_version') != 1:
            continue
        rid, rev = result.get('request_id'), result.get('request_revision')
        if (result.get('status') != 'done' or not isinstance(rid, str) or not tasks.UUID.fullmatch(rid)
                or type(rev) is not int or rev < 1 or path.name != f'{rid}.r{rev}.json' or not result.get('updated_at')):
            continue
        paths = [Path(p) for p in (result.get('written_files') or []) if isinstance(p, str)]
        if not any(p.parts[-4:] == ledger_path.parts[-4:] for p in paths):
            continue
        try:
            request = tasks.read(tasks.request_path(directory, rid))
            claim = tasks.read(tasks.claim_path(directory, rid))
        except (OSError, ValueError):
            continue
        if (not request or request.get('kind') != 'request' or request.get('id') != rid or
                request.get('revision') != rev or request.get('project_id') != project):
            continue
        if ledger_path not in paths and not (claim and claim.get('request_sha256') == tasks.digest(request)
                and claim.get('request_revision') == rev and claim.get('owner') == result.get('owner')):
            continue
        ident = nodes.get(request['node_id'], {}).get('reference_to', request['node_id'])
        answer = '\n'.join(str(result.get(k) or '') for k in ('app_answer', 'response'))
        for row in rows:
            if row['id'] != ident:
                continue
            field = row['field']
            # A confirmation can already have adopted this change. Find its
            # recorded initial value, including in older immutable snapshots.
            for revision in range(base['revision'], 0, -1):
                snapshot = base if revision == base['revision'] else base_store.read(base_store.snapshot_path(root, project, revision))
                node = next((n for n in snapshot['nodes'] if n['id'] == ident), {})
                from_value = node.get(field)
                if row['initial'] != content_token(field in node, from_value):
                    continue
                if exact_addition(from_value, row['value'], answer):
                    event = dict(id=f'research-{rid}-r{rev}', kind='research', nodeId=ident, project=project,
                                 title=request.get('node_title') or node.get('title', ident), date=result['updated_at'],
                                 actor='ai', request_id=rid, request_revision=rev, recovered=True)
                    evidence.setdefault(row['key'], []).append((event, field))
                break
    events = {}
    for matches in evidence.values():
        if len(matches) == 1:
            event, field = matches[0]
            events.setdefault(event['id'], dict(event, fields=[]))['fields'].append(field)
    return list(events.values())


def content_token(present, value):
    raw = json.dumps([present, value], sort_keys=True, ensure_ascii=False,
                     allow_nan=False, separators=(',', ':')).encode('utf-8')
    return base_store.digest(raw)


def summaries(events):
    return [{k: v for k, v in event.items() if k not in ('patch', 'submission_sha256')} for event in events]


def record(root, previous, updated, base, old_nodes, new_nodes, request):
    old_rows, new_rows = previous['changes'], updated['changes']
    if old_rows == new_rows:
        return updated
    changed = {}
    old = {r['key']: r for r in old_rows}
    new = {r['key']: r for r in new_rows}
    for key in sorted(old.keys() | new.keys()):
        row = new.get(key) or old[key]
        if old.get(key) != new.get(key) and (not row['field'].startswith('@') or row['field'] == '@exists'):
            changed.setdefault(row['id'], set()).add(row['field'])
    events = list(legacy_history(root, previous, base))
    base_nodes = {n['id']: n for n in base['nodes']}
    for ident, modified in changed.items():
        before, after = old_nodes.get(ident, {}), new_nodes.get(ident, {})
        if before == after:
            continue
        fields = sorted(modified)
        event = dict(id=str(uuid4()), date=datetime.now(timezone.utc).isoformat(), kind='research',
                     project=updated['project_id'], nodeId=ident, title=(after or before).get('title', ident),
                     fields=fields, **binding(request, updated['project_id'], ident, new_nodes))
        if ident in base_nodes and not modified.intersection({'@exists', 'parent', 'reference_to'}):
            def relevant(rows):
                return [r for r in rows if r['id'] == ident and r['field'] in modified]
            left, right = relevant(old_rows), relevant(new_rows)
            base_node = base_nodes[ident]
            event.update(reversible=True, patch=dict(before=left, after=right,
                         base={f: [base_node[f]] if f in base_node else [] for f in fields},
                         reviewed={r['key']: base.get('reviewed_inputs', {}).get(r['key']) for r in left + right}))
        events.append(event)
    if events:
        updated['history'] = events
    return updated
