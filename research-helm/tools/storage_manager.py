"""Storage inventory and bounded, revalidated cleanup for the local launcher."""
from collections import defaultdict
from contextlib import nullcontext
from datetime import datetime
from html import unescape
from pathlib import Path
from urllib.parse import unquote
import hashlib
import json
import os
import re
import secrets
import stat
import threading
import time

from base_store import apply, digest, encode, filename
from file_lock import file_lock, overview_write_lock
from program_update import safe_path, write

STATE = 'interactions/workbench-state.json'
REGISTRY = 'data/projects.json'
PENDING = 'local/storage-transaction'
CATEGORIES = ('notes', 'tasks', 'history', 'trash', 'snapshots')
ID = r'[A-Za-z0-9-]{8,80}'
PROJECT = r'[A-Za-z0-9][A-Za-z0-9-]{0,119}'
IMAGE_ID = r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
IMAGE = re.compile(rf'data/images/({PROJECT})/{IMAGE_ID}\.(?:png|jpe?g)')
FILE_ID = re.compile(r'\b[0-9a-f]{1,32}:[0-9a-f]{1,32}\b')
UNCERTAIN = '无法核实图片归属、内容或引用'
TARGET = re.compile(rf'data/notes/{ID}\.json|interactions/(requests|claims)/{ID}\.json|'
                    rf'interactions/results/{ID}\.r[1-9][0-9]*\.json|data/bases/{PROJECT}/v[0-9]{{8}}\.json|'
                    rf'interactions/node-edits/{PROJECT}\.json|interactions/workbench-state\.json')
BRANCH_TARGET = re.compile(rf'interactions/(custom-nodes|work-status|trash|project-updates)/{PROJECT}\.json')
CHANGED = '记录或依赖已变化，请重新预览并核对。'
STATUS = {'saved', 'deleted', 'done', 'blocked', 'pending', 'active', 'recorded', 'undone',
          'current', 'historical', 'unknown'}


def require(ok, message=CHANGED):
    if not ok:
        raise ValueError(message)


def regular(info):
    return (stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and
            not getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def check_target(root, name, *, image=False, branch=False):
    require((IMAGE if image else TARGET).fullmatch(name) or (branch and not image and BRANCH_TARGET.fullmatch(name)), '清理目标不在记录白名单内。')
    path = safe_path(root, name)
    if path.exists():
        require(regular(path.lstat()), '不能清理链接或共享文件。')
    return path


def file_key(info):
    require(regular(info) and info.st_ino and info.st_size)
    # Same identity used by data/material-files.json, even for a renamed material.
    return f'{info.st_dev:x}:{info.st_ino:x}'


def verify_image(root, name, expected):
    path = check_target(root, name, image=True)
    info = path.lstat()
    key = file_key(info)
    with path.open('rb') as stream:
        require(file_key(os.fstat(stream.fileno())) == key)
        png = name.endswith('.png')
        signature = b'\x89PNG\r\n\x1a\n' if png else b'\xff\xd8\xff'
        end = b'\x00\x00\x00\x00IEND\xaeB\x60\x82' if png else b'\xff\xd9'
        require(stream.read(len(signature)) == signature)
        stream.seek(-len(end), os.SEEK_END)
        require(stream.read() == end)
        stream.seek(0)
        require(hashlib.file_digest(stream, 'sha256').hexdigest() == expected)
    require(file_key(path.lstat()) == key)
    return key, info.st_size


def image_references(root, omit):
    """Only inspect workspace metadata. Never walk images or open linked originals."""
    tokens = set()

    def collect(obj):
        # Match the UUID even in Markdown links, escaped paths, old aliases, code,
        # cross-project undo data or a link with stale task metadata.
        value = json.dumps(obj, ensure_ascii=False)
        if '&' in value:
            value = unescape(value)
        if '%' in value:
            value = unquote(value)
        value = value.replace('\\', '').lower()
        require(not re.search(r'~\d+\.(?:png|jpe?g)', value))  # ambiguous DOS alias
        tokens.update(re.findall(IMAGE_ID, value))
        tokens.update(FILE_ID.findall(value))

    def records(folder):
        for entry in safe_path(root, folder).iterdir():
            name = folder + '/' + entry.name
            if name in omit or name in {
                    'data/images', 'interactions/agent-clients', 'interactions/assistant-pages',
                    'interactions/assistant-responses', 'interactions/assistant-requests'}:
                continue
            info = entry.lstat()
            require(not entry.is_symlink() and not getattr(info, 'st_file_attributes', 0)
                    & stat.FILE_ATTRIBUTE_REPARSE_POINT)
            if stat.S_ISDIR(info.st_mode):
                records(name)
            elif name.lower().endswith('.json'):
                require(regular(info))
                value = parse(entry.read_bytes())
                if name == REGISTRY:
                    removed = value.get('project_trash', [])
                    require(all(p.get('folder_in_place') is True for p in removed))
                    for project in value['projects'] + [p['entry'] for p in removed]:
                        ident = project['base_id']
                        require(re.fullmatch(PROJECT, ident) and safe_path(root, f'data/bases/{ident}/catalog.json').is_file())
                collect(value)

    records('data')
    records('interactions')
    # Include edits or restoration data present only on the generated page.
    page = parse(safe_path(root, 'data/workspace.json').read_bytes())['html']
    require(isinstance(page, str) and '/' not in page and page.endswith('.html'))
    path = safe_path(root, page)
    require(regular(path.lstat()))
    slots = re.findall(rb'<script id="research-([\w-]+)" type="application/json">([^<]*)</script>', path.read_bytes())
    require({b'data', b'node-edits', b'workbench-state'} <= {key for key, _ in slots})
    for _, raw in slots:
        collect(json.loads(raw))
    return tokens


def parse(raw):
    def unique(pairs):
        result = dict(pairs)
        require(len(result) == len(pairs), '存在重复字段，请先检查记录。')
        return result
    obj = json.loads(raw, object_pairs_hook=unique)
    require(isinstance(obj, dict), '记录格式无效。')
    return obj


def pretty(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode()


def day(date):
    if date:
        try:
            return datetime.fromisoformat(date).astimezone().date().isoformat()
        except (ValueError, TypeError, OSError, OverflowError):
            pass
    return ''


def valid_note_history(record):
    rows = record.get('deletion_history', [])
    if not isinstance(rows, list):
        return False
    seen = set()
    for i, event in enumerate(rows):
        if not isinstance(event, dict):
            return False
        data = event.get('data')
        ident = event.get('id')
        if (event.get('kind') != 'note-delete' or event.get('project') != record['project_id']
                or event.get('nodeId') != record['node_id'] or not isinstance(ident, str)
                or not re.fullmatch(ID, ident) or ident in seen or not day(event.get('date'))
                or not isinstance(data, dict) or data.get('noteId') != record['id']
                or type(data.get('revision')) is not int or not 1 <= data['revision'] <= record['revision']
                or ('undone' in event and not day(event['undone'])) or (i and 'undone' not in event)):
            return False
        seen.add(ident)
    if rows and 'undone' not in rows[0]:
        return (record.get('deleted') and record.get('deletion_id') == rows[0]['id']
                and rows[0]['data']['revision'] == record['revision'])
    # Legacy deleted notes have no event and no recovery pointer.
    return 'deletion_id' not in record and (not rows or not record.get('deleted'))


def filters(args):
    require(isinstance(args, dict) and set(args) <= {'category', 'status', 'project', 'since', 'before', 'query', 'ids'},
            '筛选参数无效。')
    f = {k: v for k, v in args.items() if v != ''}
    require(all(isinstance(v, str) and len(v) <= 500 for k, v in f.items() if k != 'ids'))
    require('category' not in f or f['category'] in CATEGORIES, '未知类别。')
    require('status' not in f or f['status'] in STATUS, '未知状态。')
    require('ids' not in f or isinstance(f['ids'], list) and 0 < len(f['ids']) <= 500 and
            all(isinstance(k, str) and 0 < len(k) <= 240 for k in f['ids']), '请提供明确的条目编号。')
    for key in ('since', 'before'):
        if key in f:
            require(re.fullmatch(r'\d{4}-\d\d-\d\d', f[key]) and day(f[key]) == f[key], '日期应为 YYYY-MM-DD。')
    require(f.get('since', '') < f.get('before', '9999-12-31'), '截止日须晚于起始日。')
    return f


def files(root, folder, *, metadata_only=False):
    directory = safe_path(root, folder)
    if directory.exists():
        with os.scandir(directory) as listing:
            for entry in sorted(listing, key=lambda e: e.name):
                if entry.name.endswith('.json'):
                    # Windows DirEntry.stat omits the hard link count.
                    if metadata_only:
                        info = entry.stat(follow_symlinks=False)
                    else:
                        info = os.lstat(entry.path)
                        require(regular(info), '记录含链接或共享文件，已停止核对。')
                    yield folder + '/' + entry.name, info.st_size


def usage_hint(root):
    # No parsing, file contents or polling: an inexpensive lower bound at connection.
    count = size = 0
    folders = ['data/notes', 'interactions/requests', 'interactions/results', 'interactions/claims']
    bases = safe_path(root, 'data/bases')
    if bases.exists():
        folders += ['data/bases/' + p.name for p in bases.iterdir() if re.fullmatch(PROJECT, p.name)]
    for folder in folders:
        for name, length in files(root, folder, metadata_only=True):
            if name.endswith(('/catalog.json', '/current.json')):
                continue
            size += length
            count += 1
            if count >= 1000 or size >= 50 * 1024**2:
                return True
    return False


class Inventory:
    def __init__(self, root, args):
        self.root, self.f = root, filters(args)
        self.query = self.f.get('query', '').casefold().strip()
        self.ids = set(self.f.get('ids', []))
        self.hashes, self.refs, self.paths = {}, set(), set()
        self.lengths = {}
        self.rows, self.groups, self.rewrites = [], {}, {}
        self.stats = {k: dict(count=0, bytes=0) for k in CATEGORIES}
        self.legacy, self.busy = set(), set()
        self.history = {}
        self.documents = {}
        self.valid_notes = set()
        self.unknown_records = False
        self.branch_tasks = {}
        self.branch_count = 0
        self.sources = defaultdict(list)
        self.check_pending()
        registry = self.read(REGISTRY)
        self.projects = {p['base_id'] for p in registry['projects']}
        self.snapshots_verified = True
        for r in registry.get('project_trash', []):
            project = r['entry']['base_id']
            self.add('trash', 'project:' + r['id'], project, 'deleted', r['deleted_at'], r['title'],
                     len(encode(r)), '保留项目恢复入口' if r.get('folder_in_place') else '旧版整包项目及恢复入口受保护')
        state = self.read(STATE, optional=True) or {}
        material = self.read('data/material-files.json', optional=True)
        self.materials = set(self.paths) if material else set()
        self.collect_history(state)
        self.collect_snapshots()
        self.collect_tasks()
        self.finish(state)
        self.check_pending()

    def check_pending(self, *, writing=False):
        for name in (PENDING, 'local/pending-program-update.json', 'local/pending-project-trash.json', 'local/pending-project-location.json',
                     'interactions/pending-branch-transfer.json'):
            if writing and name == PENDING:
                continue
            require(not safe_path(self.root, name).exists(), '有操作尚未完成，请重新运行 SetupOrRepair.cmd 并完成恢复。')

    def read(self, name, optional=False):
        path = safe_path(self.root, name)
        if optional and not path.exists():
            return None
        require(regular(path.lstat()))
        return self.load(name)

    def load(self, name, *, track=True):
        raw = (self.root / name).read_bytes()
        self.hashes[name] = digest(raw)
        self.lengths[name] = len(raw)
        value = parse(raw)
        if not name.startswith(('data/bases/', 'interactions/confirmations/')):
            self.documents[name] = value
        if track:
            self.references(value)
        return value

    def references(self, value):
        # Only follow identities, never open a referenced material or original.
        if isinstance(value, list):
            for item in value:
                self.references(item)
        elif isinstance(value, dict):
            for key, item in value.items():
                if isinstance(item, str):
                    if key in ('request_id', 'requestId', 'task_id', 'taskId', 'note_id', 'noteId'):
                        self.refs.add(item)
                    if '.json' in item.lower():
                        self.paths.update(re.findall(r'[\w.-]+\.json', item.casefold()))
                elif isinstance(item, (list, dict)):
                    self.references(item)
        elif isinstance(value, str) and '.json' in value.lower():
            self.paths.update(re.findall(r'[\w.-]+\.json', value.casefold()))

    def folder(self, folder):
        for name, size in files(self.root, 'interactions/' + folder):
            yield name, size, self.load(name)

    def add(self, category, key, project, status, date, title, size, reason='', *, content=(), targets=(), **extra):
        stat = self.stats[category]
        stat['bytes'] += size
        stat['count'] += 1
        stamp = day(date)
        f = self.f
        if (f.get('category', category) != category or f.get('project', project) != project
                or f.get('status', status) != status or self.ids and key not in self.ids
                or ('before' in f or 'since' in f) and not (stamp and f.get('since', '') <= stamp < f.get('before', '9999'))
                or self.query and not any(self.query in str(v).casefold() for v in (key, title, *content))):
            return
        if project not in self.projects and not reason:
            reason = '项目已移除或无法核实归属'
        if not stamp and not reason:
            reason = '无法核实记录日期'
        row = dict(key=key, project=project, category=category, status=status, date=stamp,
                   title=str(title)[:150], bytes=size, reason=reason, **extra)
        self.rows.append(row)
        if targets and not reason:
            require(key not in self.groups, '记录编号重复，无法安全区分。')
            self.groups[key] = targets
        return row

    def collect_history(self, state):
        for group in ('agent-requests', 'agent-jobs'):
            for _, _, job in self.folder(group):
                require(isinstance(job.get('requests'), list), '任务队列无法核实。')
                self.busy.update(r['id'] for r in job['requests'])
        for group in ('custom-nodes', 'work-status'):
            for _ in self.folder(group):
                pass
        self.edits = {}
        for name, _, record in self.folder('node-edits'):
            node = record['node_id']
            require(name == 'interactions/node-edits/' + node + '.json')
            self.edits[node] = (name, record)
            for event in record.get('edit_history', []):
                require(event['nodeId'] == node and event['kind'] == 'edit', '编辑历史归属异常。')
                self.sources[event['id']].append((name, event))
        for _, _, ledger in self.folder('project-updates'):
            if 'history' not in ledger and any(c.get('origin') == 'submission' for c in ledger['changes']):
                self.legacy.add(ledger['project_id'])
            for event in ledger.get('history', []):
                self.event('research', event, len(encode(event)), '研究提交、待确认与撤销依据')
        for name, _, record in self.folder('trash'):
            # A malformed sibling must not disable the inventory or authorize
            # deletion. Branches validates the entire file before making a plan.
            if not isinstance(record,dict) or not isinstance(record.get('entries'),list):
                continue
            project = Path(name).stem
            for r in record['entries']:
                if not isinstance(r,dict) or not isinstance(r.get('id'),str):
                    continue
                members = r.get('node_ids')
                self.add('trash', 'branch:' + r['id'], project, 'deleted', r.get('deleted_at'),
                         r.get('title',''), len(encode(r)), '节点仍靠此记录保持隐藏，可恢复',
                         content=members if isinstance(members,list) else [])
        # Only a contiguous oldest prefix of a dependency chain can be discarded.
        # Retain the latest edit so the legacy saved-edit fallback never reappears.
        newest = set()
        for event in state.get('history', []):
            ident, kind, node = event['id'], event['kind'], event.get('nodeId')
            require(ident not in self.history, '修改记录编号重复。')
            reason = '保留恢复、跨项目移动或确认依据'
            copies = self.sources.get(ident, [])
            if kind == 'layout':
                reason = ''
            if kind == 'edit':
                reason = '保留最近编辑与详情撤销入口' if node not in newest else ''
                newest.add(node)
                if node not in self.edits or self.edits[node][1].get('project_id') != event['project']:
                    reason = '无法核实编辑归属'
                if copies and (len(copies) != 1 or copies[0][1]['nodeId'] != node or
                               copies[0][1]['data'] != event['data'] or
                               state.get('edit_history_cursor', {}).get(node, 0) < event['data']['revision']):
                    reason = '编辑副本尚未同步'
            if event.get('undone'):
                reason = '保留重做依据'
            row = self.event('work', event, len(encode(event)) + sum(len(encode(e)) for _, e in copies), reason)
            self.history[ident] = (event, row)
        for ident, copies in self.sources.items():
            if ident not in self.history:
                self.event('edit', copies[0][1], sum(len(encode(e)) for _, e in copies), '编辑副本尚未归入修改记录')

    def event(self, source, event, size, reason):
        return self.add('history', source + ':' + event['id'], event['project'],
                        'undone' if event.get('undone') else 'recorded', event['date'],
                        event.get('title', event['kind']), size, reason,
                        content=(event.get('description', ''), event['kind'], event.get('data', {})), kind=event['kind'])

    def collect_snapshots(self):
        self.generated_confirmations = set()
        self.confirmation_groups = []
        bases = safe_path(self.root, 'data/bases')
        for directory in sorted(bases.iterdir()):
            project = directory.name
            if not re.fullmatch(PROJECT, project):
                continue
            prefix = 'data/bases/' + project + '/'
            catalog = self.read(prefix + 'catalog.json')
            self.documents[prefix+'catalog.json'] = catalog
            head = self.read(prefix + 'current.json')
            self.documents[prefix+'current.json'] = head
            first, last = catalog['first'], head['revision']
            previous = head.get('previous', {}).get('revision')
            journal, events = {}, {}
            for name, size, tx in self.folder('confirmations/' + project):
                rev = tx['revision']
                require(name.endswith('/' + filename(rev)) and rev <= last, '确认待恢复，请先完成构建。')
                journal[rev] = tx
                if tx.get('transfer'):
                    self.stats['history']['bytes'] += size
                elif tx.get('target'):
                    item = events[tx['target']]
                    item['bytes'] += size
                    item['undone'] = tx.get('undo')
                else:
                    events[rev] = dict(bytes=size, tx=tx)
            for rev, event in events.items():
                tx = event['tx']
                group = {c['id'] for c in tx['changes'] if c['field']!='@source'}
                if len(group)>1:
                    self.confirmation_groups.append(group)
                key = f'confirm:{project}:{rev}'
                row = self.add('history', key, project, 'undone' if event.get('undone') else 'recorded',
                               tx.get('date'), tx.get('review_title', f'确认 v{rev}'), event['bytes'],
                               '确认、撤销及快照重放依据', kind='base-confirm', content=(tx['changes'],))
                if row and 'review_title' not in tx:
                    self.generated_confirmations.add(key)

            # Prove that omitted intermediate files can be replayed byte for byte.
            versions = {int(Path(n).stem[1:]): (n, s) for n, s in files(self.root, prefix.rstrip('/'))
                        if re.fullmatch(r'v[0-9]{8}\.json', Path(n).name)}
            require(first['revision'] in versions and last in versions and 0 < last <= 99999999, '缺少首版或当前快照。')
            chain = len(journal) == last - first['revision']
            replay, checksum = None, first['sha256']
            pending = []
            for rev in sorted(set(versions) | set(journal)):
                tx = journal.get(rev, {})
                if rev == first['revision']:
                    replay = self.load(versions[rev][0])
                    chain = chain and self.hashes[versions[rev][0]] == checksum
                elif chain:
                    try:
                        require(tx['parent_sha256'] == checksum)
                        replay = apply(replay, tx)
                        checksum = digest(encode(replay))
                        require(checksum == tx['sha256'])
                    except (TypeError, ValueError, KeyError, AttributeError):
                        chain = False
                if rev not in versions:
                    continue
                name, size = versions[rev]
                obj = replay if rev == first['revision'] else self.load(name)
                chain = chain and self.hashes[name] == checksum and obj['revision'] == rev
                if rev == previous:
                    chain = chain and head['previous']['sha256'] == checksum
                reason = ''
                if rev == last:
                    self.documents[name] = obj
                    reason = '当前基础快照'
                elif rev == first['revision']:
                    reason = '首次导入及完整恢复起点'
                elif rev == previous or rev == last - 1:
                    reason = '当前版本异常时的回退点'
                elif project in self.legacy:
                    reason = '旧研究提交仍依赖历史快照'
                elif tx.get('transfer') or journal.get(rev + 1, {}).get('transfer'):
                    reason = '跨项目移动的版本依据'
                row = self.add('snapshots', f'base:{project}:{rev}', project, 'current' if rev == last else 'historical',
                               tx.get('date'), f'基础快照 v{rev}', size, reason,
                               content=(obj,) if self.query else (), targets=[name])
                if row and not row['reason']:
                    pending.append(row)
            if not chain or checksum != head['sha256'] or previous and previous not in versions:
                self.snapshots_verified = False
                for row in pending:
                    row['reason'] = '无法验证完整重放链'

    def collect_tasks(self):
        related_history = {}
        for name, size in files(self.root, 'data/notes'):
            try:
                r = self.load(name, track=False)
            except (ValueError, UnicodeError):
                r = {}
            if not all(isinstance(r.get(k), str) for k in ('id','node_id','project_id','body')):
                self.references(r)
                self.unknown_records = True
                self.add('notes', 'file:' + Path(name).name, '', 'unknown', '', Path(name).name, size,
                         '无法核实笔记格式，保留原件')
                continue
            ident = r['id']
            ok = (re.fullmatch(ID, ident) and name == 'data/notes/' + ident + '.json' and r.get('kind') == 'note'
                  and r.get('schema_version') == 1 and isinstance(r.get('body'), str)
                  and type(r.get('revision')) is int and r['revision'] > 0 and r.get('node_id')
                  and type(r.get('deleted', False)) is bool and valid_note_history(r))
            if ok:
                self.valid_notes.add(ident)
            history = r.get('deletion_history', []) if ok else []
            if history:
                # Only the verified owner pointer is internal. All other references,
                # including references inside unknown metadata, remain protective.
                self.references({k:v for k,v in r.items() if k != 'deletion_history'})
                for event in history:
                    self.references(dict(event, data={k:v for k,v in event['data'].items() if k != 'noteId'}))
                    amount = len(encode(event))
                    size -= amount
                    linked = self.event('note-history', event, amount, '随所属笔记一起清理，不能单独清除')
                    if linked:
                        related_history[linked['key']] = 'note:' + ident
            else:
                self.references(r)
            self.add('notes', 'note:' + ident, r['project_id'], 'deleted' if r.get('deleted') else 'saved',
                     r.get('updated_at'), r.get('node_title') or r['node_id'], size,
                     '' if ok else '笔记格式无法核实', content=(r['body'], r['node_id'], r.get('author', '')),
                     targets=[name], deletions=len(history), excerpt=r['body'][:100])
        self.bundles = bundles = defaultdict(dict)
        for folder in ('requests', 'results', 'claims'):
            for name, size in files(self.root, 'interactions/' + folder):
                raw = (self.root / name).read_bytes()
                self.hashes[name] = digest(raw)
                self.lengths[name] = len(raw)
                r = parse(raw)
                self.documents[name] = r
                ident = r['id' if folder == 'requests' else 'request_id']
                require(re.fullmatch(ID, ident) and r.get('schema_version') == 1, '无法核实任务记录。')
                rev = r.get('revision' if folder == 'requests' else 'request_revision')
                require(type(rev) is int and rev > 0)
                suffix = f'.r{rev}' if folder == 'results' else ''
                require(name == f'interactions/{folder}/{ident}{suffix}.json', '任务文件名与版本不符。')
                bundles[ident][folder + suffix] = (name, size, r)
                if folder == 'requests':
                    self.references({k:v for k,v in r.items() if k != 'deletion_history'})
                elif folder == 'results':
                    self.references(r.get('written_files', []))
                elif folder == 'claims':
                    self.references(r.get('edit_input', {}))
        self.receipts = self.claims = 0
        self.attachments = {}
        for ident, bundle in bundles.items():
            _, _, r = bundle.get('requests', ('', 0, {}))
            _, _, claim = bundle.get('claims', ('', 0, {}))
            results = [item for k, (_, _, item) in bundle.items() if k.startswith('results.')]
            self.receipts += len(results)
            self.claims += bool(claim)
            size = sum(s for _, s, _ in bundle.values())
            project = r.get('project_id', '')
            if 'owned_images' in r or 'task_images' in r:
                self.attachments['task:' + ident] = r
            revision = r.get('revision', 0)
            current = bundle.get(f'results.r{revision}', ('', 0, {}))[2]
            history = r.get('deletion_history', [])
            reason = ''
            status = 'deleted' if r.get('deleted') else {'done':'done', 'blocked':'blocked'}.get(current.get('status'), 'pending')
            if not r or r.get('kind') != 'request' or not isinstance(r.get('body'), str) or not r.get('node_id'):
                reason, status = '缺少有效原文，保留关联记录', 'unknown'
            elif ident in self.busy or claim.get('status') == 'active' or any(x.get('status') == 'working' for x in results):
                reason, status = '已排队、认领、运行中或批次尚未归档', 'active'
            elif (type(r.get('deleted', False)) is not bool or claim and
                  (claim.get('status') not in ('done', 'released') or claim['request_revision'] > revision)
                  or any(x['request_revision'] > revision or x.get('status') not in ('done', 'blocked')
                         or not isinstance(x.get('response'), str) for x in results)
                  or any(e.get('data', {}).get('requestId') != ident for e in history)):
                reason = '状态或版本关系异常'
            elif ident in self.refs or project in self.legacy:
                reason = '修改来源或旧研究提交仍依赖此任务'
            elif status not in ('deleted', 'done'):
                reason = '待处理或待接续，须先单独处理或撤回'
            for event in history:
                amount = len(encode(event))
                size -= amount
                linked = self.event('task-history', event, amount, '随所属任务整组处理，不能单独清除')
                if linked:
                    related_history[linked['key']] = 'task:' + ident
            dates = [x.get('updated_at') for x in [r, *results] + ([claim] if claim else [])]
            stamp = max(map(day, dates)) if all(map(day, dates)) else ''
            self.add('tasks', 'task:' + ident, project, status, stamp, r.get('node_title') or r.get('node_id') or ident,
                     size, reason, content=(r.get('body', ''), r.get('node_id', ''),
                     *(x.get(k, '') for x in results for k in ('response', 'app_answer'))),
                     targets=[name for name, _, _ in bundle.values()], receipts=len(results), deletions=len(history),
                     excerpt=(r.get('body') or '')[:100])
        self.related_history = related_history

    def plan_images(self, chosen):
        """A request owns only its saved imports, never images found by scanning a folder."""
        self.image_files = {}
        self.task_images = dict(count=0, kept=0, bytes=0)
        if not self.attachments:
            return
        rows = {row['key']:row for row in self.rows if row['category'] == 'tasks'}
        rows.update(self.branch_tasks)
        owners, hashes, copies = defaultdict(list), {}, {}
        uncertain, invalid = set(), set()
        for key, record in self.attachments.items():
            for field in ('owned_images', 'task_images'):
                entries = record.get(field, [])
                if not isinstance(entries, list):
                    invalid.add(key)
                    continue
                seen = set()
                for entry in entries:
                    name = entry.get('path') if isinstance(entry, dict) else None
                    match = isinstance(name, str) and IMAGE.fullmatch(name)
                    if not match:
                        invalid.add(key)
                        continue
                    if field == 'owned_images':
                        owners[name].append(key)
                    if key in chosen:
                        copies.setdefault(name, key)
                    sha = entry.get('sha256')
                    if (match[1] not in self.projects or name in seen or set(entry) != {'path', 'sha256'}
                            or not isinstance(sha, str) or not re.fullmatch('[0-9a-f]{64}', sha)
                            or hashes.setdefault(name, sha) != sha):
                        uncertain.add(name)
                    seen.add(name)
        verified = {}
        for name, keys in owners.items():
            if len(keys) != 1 or keys[0] in invalid or name in uncertain:
                continue
            try:
                verified[name], size = verify_image(self.root, name, hashes[name])
            except (OSError, ValueError):
                continue
            key = keys[0]
            self.stats['tasks']['bytes'] += size
            if key in rows:
                rows[key]['bytes'] += size
            self.lengths[name] = size
            if key in chosen:
                copies[name] = key
        refs = None
        if self.snapshots_verified and verified.keys() & copies.keys():
            try:
                refs = image_references(self.root, {n for k in chosen - invalid for n in self.groups[k]})
            except (OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError):
                pass
        for key in invalid & chosen:
            rows[key].setdefault('images', []).append(dict(reason=UNCERTAIN))
            self.task_images['kept'] += 1
        for name, key in copies.items():
            reason = ''
            if key not in owners[name]:
                reason = '此图不归本批任务所有'
            elif name not in verified or refs is None:
                reason = UNCERTAIN
            elif verified[name] in refs or Path(name).stem in refs:
                reason = '其他记录仍使用此图'
            else:
                self.image_files[name] = verified[name]
                self.hashes[name] = hashes[name]
                self.changes[name] = None
                self.task_images['count'] += 1
                self.task_images['bytes'] += self.lengths[name]
            if reason:
                self.task_images['kept'] += 1
            rows[key].setdefault('images', []).append(dict(path=name, bytes=self.lengths.get(name), reason=reason))

    def finish(self, state):
        blocked, remove = set(), set()
        # Workbench history is newest first. A gap could strand an older undo.
        for ident, (event, row) in reversed(self.history.items()):
            kind = event['kind']
            scope = ('edit', event.get('nodeId')) if kind == 'edit' else ('layout', event['project'])
            if kind == 'transfer':
                blocked.add(('layout', event['data']['source']))
            if row and not row['reason'] and ('workbench-state.json' in self.materials or any(
                    Path(n).name.casefold() in self.materials for n, _ in self.sources.get(ident, []))):
                row['reason'] = '历史文件仍被材料引用'
            if row and not row['reason'] and scope in blocked:
                row['reason'] = '须同时选中更早的关联修改，或保留跨项目撤销链'
            if row and not row['reason']:
                remove.add(ident)
            elif kind in ('edit', 'layout', 'transfer'):
                blocked.add(scope)
        if remove:
            require(state['schema_version'] == 1 and type(state['revision']) is int)
            self.rewrites[STATE] = pretty(dict(state, revision=state['revision'] + 1,
                                               history=[e for e in state['history'] if e['id'] not in remove]))
            for name, record in self.edits.values():
                events = record.get('edit_history', [])
                kept = [e for e in events if e['id'] not in remove]
                if len(kept) != len(events):
                    self.rewrites[name] = pretty(dict(record, edit_history=kept))
        self.changes = dict(self.rewrites)
        for row in self.rows:
            targets = self.groups.get(row['key'])
            if not targets or row['reason']:
                continue
            if row['category'] == 'notes' and row['key'][5:] in self.refs:
                row['reason'] = '其他记录引用此笔记'
            elif any(Path(n).name.casefold() in self.paths for n in targets):
                row['reason'] = '其他内容仍引用记录文件'
            else:
                self.changes.update(dict.fromkeys(targets))
        # Notes and tasks carry their own history. Never call it 'retained'
        # when the owner is selected, or add its bytes to the release twice.
        chosen = {r['key'] for r in self.rows if r['category'] in ('notes', 'tasks') and not r['reason']}
        self.rows = [row for row in self.rows if self.related_history.get(row['key']) not in chosen]
        branches = [r for r in self.rows if r['key'].startswith('branch:')]
        if branches:
            from branch_cleanup import Branches
            Branches(self,state).plan_changes(branches,pretty,check_target,file_key)
        self.plan_images({key for key in chosen if key.startswith('task:')} | self.branch_tasks.keys())
        self.release = sum(self.lengths[n] - len(data or b'') for n, data in self.changes.items())
        self.rows.sort(key=lambda r: (not r['reason'], r['date'], r['key']), reverse=True)
        self.count = sum(not row['reason'] for row in self.rows)
        self.fingerprint = digest(encode([sorted(self.hashes.items()), self.rows, self.release, self.image_files]))
        self.total = sum(s['bytes'] for s in self.stats.values())

    def result(self, summary=False):
        return dict(stats=self.stats, total=self.total, receipts=self.receipts, claims=self.claims,
                    count=self.count, protected=len(self.rows) - self.count, release=max(0, self.release),
                    branch_count=self.branch_count, task_images=self.task_images, rows=[] if summary else self.rows, filters=self.f, fingerprint=self.fingerprint)


def recover(root):
    """Roll back before the commit point. Afterwards only finish disposing verified backups."""
    folder = safe_path(root, PENDING)
    if not folder.exists():
        return
    manifest = safe_path(root, PENDING + '/manifest.json')
    if manifest.exists():
        journal = parse(manifest.read_bytes())
        for i, (name, before, after) in enumerate(journal['files']):
            backup = safe_path(root, f'{PENDING}/{i}.bak')
            if not backup.exists():
                continue
            image = journal.get('images', {}).get(name)
            if image:
                require(IMAGE.fullmatch(name) and after is None and file_key(backup.lstat()) == image)
            require(regular(backup.lstat()) and digest(backup.read_bytes()) == before, '备份变化，请保留现场核对。')
            if journal['committed']:
                backup.unlink()
            else:
                path = check_target(root, name, image=bool(image), branch=bool(journal.get('branch_count')))
                if after and path.exists() and digest(path.read_bytes()) == before:
                    backup.unlink()
                    continue
                require(not path.exists() or after and digest(path.read_bytes()) == after,
                        '恢复时发现其他写入，已保留现场，请人工核对。')
                backup.replace(path)
        manifest.unlink()
    folder.rmdir()


def verify_branch_stage(plan):
    """Recheck files and membership, including a journal ahead of current.json."""
    root = plan.root
    expected = defaultdict(set)
    for name, before in plan.hashes.items():
        path = safe_path(root,name)
        if name in plan.changes and plan.changes[name] is None:
            require(not path.exists())
            continue
        checksum = digest(plan.changes[name]) if name in plan.changes else before
        require(regular(path.lstat()) and digest(path.read_bytes()) == checksum)
        expected[name.rsplit('/',1)[0]].add(name)
    for name in (STATE,'data/material-files.json'):
        require(name in plan.hashes or not safe_path(root,name).exists())
    # Native folder handles do not share the service lock. Include previously
    # absent folders and empty project journals, not only known record paths.
    folders = ['data/notes', 'interactions/requests', 'interactions/claims', 'interactions/results',
               'interactions/agent-jobs', 'interactions/agent-requests', 'interactions/custom-nodes',
               'interactions/work-status','interactions/node-edits','interactions/trash','interactions/project-updates']
    bases = {n.split('/')[2] for n in plan.hashes if n.startswith('data/bases/')}
    require(bases == {d.name for d in safe_path(root,'data/bases').iterdir() if re.fullmatch(PROJECT,d.name)})
    folders.extend('data/bases/'+p for p in sorted(bases))
    folders.extend('interactions/confirmations/'+p for p in sorted(bases))
    for prefix in folders:
        require(expected[prefix] == {n for n,_ in files(root,prefix)})
    plan.check_pending(writing=True)


def transact(plan, deadline):
    root = plan.root
    folder = safe_path(root, PENDING)
    journal = dict(committed=False, branch_count=plan.branch_count, images=plan.image_files, files=[
        (name, plan.hashes[name], digest(data) if data is not None else None)
        for name, data in plan.changes.items()])
    folder.mkdir()
    try:
        write(folder / 'manifest.json', encode(journal))
        for i, (name, before, after) in enumerate(journal['files']):
            require(time.monotonic() < deadline, '写入超时，请缩小清理范围。')
            image = plan.image_files.get(name)
            path = check_target(root, name, image=bool(image), branch=bool(plan.branch_count))
            if image:
                require(file_key(path.lstat()) == image)
            require(digest(path.read_bytes()) == before)
            backup = folder / f'{i}.bak'
            if after:
                # Keep shared state visible to readers until its atomic replacement.
                write(backup, path.read_bytes())
                require(digest(backup.read_bytes()) == before and digest(path.read_bytes()) == before)
                write(path, plan.changes[name])
                require(digest(path.read_bytes()) == after)
            else:
                path.rename(backup)
                if (image and file_key(backup.lstat()) != image) or digest(backup.read_bytes()) != before:
                    require(not path.exists())
                    backup.rename(path)
                    raise ValueError(CHANGED)
        if plan.image_files:
            # Direct folder grants do not take the bridge lock. Recheck references
            # after staging, while the whole batch can still be restored.
            refs = image_references(root, set())
            for name, key in plan.image_files.items():
                require(key not in refs and Path(name).stem not in refs and not check_target(root, name, image=True).exists())
            plan.check_pending(writing=True)
        if plan.branch_count:
            verify_branch_stage(plan)
        require(time.monotonic() < deadline, '写入超时，请缩小清理范围。')
        write(folder / 'manifest.json', encode(dict(journal, committed=True)))
    except Exception:
        try:
            recover(root)
        except Exception as error:
            raise ValueError('回退未完成，请暂停写入，保留现场并重新运行 SetupOrRepair.cmd。') from error
        raise
    try:
        recover(root)
    except (OSError, ValueError):
        return '记录已清理，临时备份尚待释放，请重新运行 SetupOrRepair.cmd。'
    return ''


def locks(root):
    return file_lock(safe_path(root, 'local/storage.lock'), timeout=35)


def startup(root):
    if safe_path(root, PENDING).exists():
        with overview_write_lock(root), file_lock(root / 'interactions/.queue.lock'), locks(root):
            recover(root)


class Service:
    """One-use page capability. Assistant requests only get a separate, public plan identifier."""
    def __init__(self, root):
        self.root = root
        self.plans = {}
        self.mutex = threading.Lock()

    def request(self, op, payload):
        root = self.root
        if op == 'hint':
            return dict(hint=usage_hint(root))
        if op == 'commit':
            with self.mutex:
                ticket = self.plans.pop(payload['ticket'], None)
            require(ticket and ticket[0] > time.monotonic(), '方案已失效，请重新预览。')
            with overview_write_lock(root) as deadline, file_lock(root / 'interactions/.queue.lock'), locks(root):
                plan = Inventory(root, ticket[1])
                require(plan.fingerprint == ticket[2] and plan.count and plan.changes)
                if plan.branch_count:
                    count = payload.get('branch_count')
                    require(type(count) is int and count == plan.branch_count,
                            '请刷新网页，重新预览并核对本批永久删除的分支。')
                if plan.image_files:
                    # An older page cannot have displayed the image cleanup details.
                    count = payload.get('image_count')
                    require(type(count) is int and count == len(plan.image_files),
                            '请刷新网页，重新预览并核对本批任务图片。')
                with file_lock(safe_path(root, 'local/material-files.lock')) if plan.image_files else nullcontext():
                    warning = transact(plan, deadline)
            return dict(count=plan.count, branch_count=plan.branch_count, release=max(0, plan.release), warning=warning)
        require(op in ('summary', 'query', 'preview'), '未知存储操作。')
        plan = Inventory(root, payload)
        result = plan.result(op == 'summary')
        if op == 'preview' and plan.generated_confirmations:
            # Mark only display copies. A saved title may equal the generated fallback.
            result['rows'] = [dict(row, generated_title=True) if row['key'] in plan.generated_confirmations else row
                              for row in result['rows']]
        if op == 'preview' and plan.count:
            token = secrets.token_hex(32)
            with self.mutex:
                while len(self.plans) >= 16:
                    self.plans.pop(next(iter(self.plans)))
                self.plans[token] = (time.monotonic() + 600, plan.f, plan.fingerprint)
            result['ticket'] = token
        return result
