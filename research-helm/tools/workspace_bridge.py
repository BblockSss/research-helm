"""Tab-scoped local file adapter for a workspace opened by its own launcher."""
import json
import os
from pathlib import Path
import re
import secrets
import sys
import tempfile
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote

from program_update import safe_path, write
from workspace import read_workspace
import storage_manager as storage

ROOT = Path(__file__).resolve().parents[1]
LIMIT = 128 * 1024 * 1024
MATERIAL_OPS = {'material-preview', 'material-pick', 'material-prepare', 'material-commit', 'material-allow', 'material-info',
                'material-batch-status', 'material-batch-allow', 'material-batch-track'}
QUEUES = {'basic-material-requests', 'material-requests', 'file-locations', 'project-actions', 'program-actions'}
# Permissions apply to individual record types, never a tree of arbitrary files.
RECORDS = set(('agent-clients agent-controls agent-replies agent-requests agent-settings '
               'assistant-pages assistant-responses confirmations custom-nodes node-edits '
               'personalization local-project-requests local-review-requests project-requests project-updates requests review-requests '
               'session-requests trash work-status').split())
READ_ONLY = set('agent-jobs assistant-requests claims results project-results review-results session-results'.split())
SLOT = re.compile(rb'(<script id="research-(?:data|node-edits|workbench-state)" type="application/json">)(\s*[\[{][^<]*)(</script>)')


def permitted(parts, directory, write):
    name = parts[-1]
    if len(parts) == 1:
        return directory and name in ('data', 'interactions', 'local')
    top, group, *rest = parts
    if top == 'local':
        if directory:
            return ((not rest and group in QUEUES | {'html-writers', 'pdf-conversion', 'program-downloads'})
                    or (group == 'pdf-conversion' and len(rest) == 1 and re.fullmatch('[a-f0-9-]{36}', name)))
        if not rest:
            return (re.fullmatch(r'directory-check-[a-f0-9-]{36}\.gif', name)
                    or (not write and name in {'pending-project-trash.json', 'pending-program-update.json',
                                                'program-download.json'}))
        if group == 'pdf-conversion':
            return len(rest) == 2 and re.fullmatch('[a-f0-9-]{36}', rest[0]) and name in {
                'source.pdf', 'request.json', 'result.json', 'converted.png', 'converted.svg'}
        if len(rest) != 1:
            return False
        if group == 'html-writers':
            return re.fullmatch(r'[a-f0-9]{32}\.lock', name)
        if group == 'program-downloads':
            return not write and re.fullmatch(r'[a-f0-9]{64}\.zip', name)
        return group in QUEUES and re.fullmatch(r'[a-f0-9-]{36}(?:\.result|\.progress)?\.json', name)
    if top == 'data':
        if directory:
            return group == 'images' or group == 'notes' and not rest or group == 'bases' and len(rest) <= 1
        if not rest:
            return not write and name == 'workspace.json'
        if group == 'images':
            return len(rest) >= 2 and name.lower().endswith(('.jpg','.jpeg','.png','.svg','.gif','.webp','.bmp','.avif','.ico'))
        if group == 'bases':
            return len(rest) == 2 and (re.fullmatch(r'(current|v[0-9]+)\.json', name)
                                       or (not write and name == 'catalog.json'))
        return group == 'notes' and len(rest) == 1 and name.endswith('.json')
    if top != 'interactions':
        return False
    if not rest and not directory:
        return name in {'pending-branch-transfer.json', 'workbench-state.json'} or (
            not write and name in {'atlas-interactions.json', 'agent-service.json', 'basic-service.json'})
    if group not in RECORDS and (write or group not in READ_ONLY):
        return False
    if directory:
        return not rest or (group == 'confirmations' and len(rest) == 1)
    return len(rest) == (2 if group == 'confirmations' else 1) and name.endswith('.json')


def check_page(current, updated):
    # The browser only synchronizes JSON slots. It cannot install new executable content.
    def skeleton(raw):
        matches = list(SLOT.finditer(raw))
        if len(matches) != 3:
            raise ValueError('网页记录区无效')
        for m in matches:
            json.loads(m[2])
        return SLOT.sub(rb'\1\3', raw)
    if skeleton(current) != skeleton(updated):
        raise ValueError('网页程序已变化，请刷新后再保存。')


def protect_branch(root, parts, value):
    """A browser can retain existing exclusions, never add or erase them."""
    from base_store import purged_ids
    if not isinstance(value,dict):
        if parts[:2] == ['interactions','trash']:
            raise PermissionError
        return
    if parts[:2] == ['interactions','trash']:
        project = Path(parts[-1]).stem
        path = safe_path(root,'/'.join(parts))
        previous = storage.parse(path.read_bytes()) if path.exists() and path.stat().st_size else {}
        gone = previous.get('purged_node_ids',[])
        if value.get('purged_node_ids',[]) != gone or gone and (
                value.get('project_id') != project or value.get('kind') != 'node-trash'
                or value.get('schema_version') != 1 or value.get('revision') != previous['revision']+1
                or any(set(gone).intersection(row['node_ids']) for row in value['entries'])):
            raise PermissionError
        return
    if parts[:2] == ['interactions','confirmations']:
        gone = purged_ids(root,parts[2])
        if gone:
            from branch_cleanup import linked
            if any(change.get('field')!='@source' and (change.get('id') in gone or linked(change,gone,set(),set()))
                   for change in value['changes']):
                raise PermissionError
        return
    if parts == ['interactions','workbench-state.json']:
        from branch_cleanup import trim_state, linked
        gone = set()
        for marker in safe_path(root,'interactions/trash').glob('*.json'):
            if marker.stat().st_size:
                gone.update(purged_ids(root,marker.stem))
        if gone and (trim_state(value,gone)!=value or linked(value,gone,set(),set())):
            raise PermissionError
        return
    project = value.get('project_id')
    if not isinstance(project,str) or not re.fullmatch(storage.PROJECT, project):
        return
    gone = purged_ids(root,project)
    if gone:
        from branch_cleanup import trim_ledger, linked
        if parts[:2]==['interactions','project-updates'] and trim_ledger(value,gone)!=value:
            raise PermissionError
        if linked(value,gone,set(),set()):
            raise PermissionError


def protect_page(root, raw):
    from base_store import purged_ids
    slots = {m[1].split(b'research-')[1].split(b'"')[0]:json.loads(m[2]) for m in SLOT.finditer(raw)}
    page = slots[b'data']
    state = slots[b'workbench-state']
    for info in page.get('projects',[]):
        project = info['root_id']
        gone = purged_ids(root,project)
        if gone:
            from branch_cleanup import linked
            if (gone.intersection(page.get('base_members',{}).get(project,[]))
                    or linked(slots[b'node-edits'],gone,set(),set())
                    or any(c.get('id') in gone and c.get('field')!='@source'
                           for c in info.get('research_changes',[]))):
                raise PermissionError
            trash = [r for r in state.get('trash',[]) if r['project_id']==project]
            if (len(trash)!=1 or set(trash[0].get('purged_node_ids',[])) != gone
                    or any(n['id'] in gone for n in page['nodes'])
                    or any(n['node_id'] in gone for n in state.get('custom_nodes',[]))):
                raise PermissionError


def access(root, page, op, parts, data=b''):
    if not isinstance(parts, list) or not parts or len(parts) > 32 or any(
            not isinstance(p, str) or re.search(r'[/\\:*?"<>|\x00-\x1f]', p) for p in parts):
        raise PermissionError
    folder = op in ('dir', 'mkdir', 'list', 'records', 'rmdir')
    change = op in ('mkdir', 'create', 'write', 'remove', 'rmdir')
    is_page = parts == [page]
    if parts == ['local','pending-project-location.json'] and op=='file':
        # Only expose the existence of a recovery marker, never its contents.
        safe_path(root, '/'.join(parts)).stat()
        return [0, 0]
    if is_page:
        if op not in ('file', 'read', 'write'):
            raise PermissionError
    elif not permitted(parts, folder, change):
        raise PermissionError
    path = safe_path(root, '/'.join(parts))
    if folder:
        if op == 'mkdir':
            path.mkdir(exist_ok=True)
        if not path.is_dir():
            raise FileNotFoundError
        if op == 'rmdir':
            if parts[:2] != ['local', 'pdf-conversion'] or len(parts) != 3:
                raise PermissionError
            path.rmdir()
        if op in ('list', 'records'):
            # Bulk refresh avoids a round trip per note/task. Larger files are read separately.
            rows = []
            remaining = 4 * 1024 * 1024 if op == 'records' else 0
            for child in path.iterdir():
                sub = [*parts, child.name]
                directory = child.is_dir()
                if not permitted(sub, directory, False):
                    continue
                safe_path(root, '/'.join(sub))
                try:
                    info = child.stat()
                    content = None
                    if not directory and child.suffix == '.json' and 0 < info.st_size <= remaining:
                        content = child.read_bytes().decode('utf-8-sig', errors='replace')
                        remaining -= info.st_size
                except FileNotFoundError:
                    continue
                rows.append([child.name, directory, info.st_size, info.st_mtime_ns // 1000000, content])
            return rows
        return True
    if op == 'create' and not path.exists():
        try:
            path.touch(exist_ok=False)
        except FileExistsError:
            pass
    if not path.is_file():
        raise FileNotFoundError
    if op in ('create', 'file'):
        info = path.stat()
        return [info.st_size, info.st_mtime_ns // 1000000]
    if op == 'read':
        if path.suffix == '.zip':
            raise PermissionError
        return path.read_bytes()
    if op == 'write':
        if is_page:
            check_page(path.read_bytes(), data)
            protect_page(root,data)
        elif path.suffix == '.json':
            value = json.loads(data)
            if parts[:2] == ['data','notes'] or (parts[0]=='interactions' and parts[1] in {
                    'trash','requests','agent-requests','custom-nodes','node-edits','work-status',
                    'workbench-state.json','project-updates','confirmations'}):
                protect_branch(root, parts, value)
        write(path, data)
    elif op == 'remove':
        if parts[0] != 'local' and parts != ['interactions','pending-branch-transfer.json'] and (
                parts[:2] != ['data','images'] and path.stat().st_size):
            raise PermissionError
        path.unlink()
    else:
        raise PermissionError
    return True


def remove_paste(root, parts, row):
    """Only remove a pristine record of the open paste, under the storage lock."""
    folders = {'note': ['data','notes'], 'request': ['interactions','requests'],
               'custom-node': ['interactions','custom-nodes'], 'work-status': ['interactions','work-status']}
    ident = row.get('id') if row.get('kind') in ('note','request') else row.get('node_id')
    if (not isinstance(ident, str) or not re.fullmatch(r'(?:user-)?[a-f0-9-]{36}', ident)
            or len(parts)!=3 or parts[:2]!=folders.get(row.get('kind')) or parts[2]!=ident+'.json'
            or row.get('revision')!=1 or row.get('schema_version')!=1
            or not re.fullmatch(r'user-[0-9a-f-]{36}', row.get('node_id',''))):
        raise PermissionError
    with storage.locks(root):
        plan=json.loads(safe_path(root,'interactions/pending-branch-transfer.json').read_bytes())
        if (plan.get('kind')!='node-paste' or not row.get('paste_id') or plan.get('id')!=row['paste_id']
                or row not in plan['records'] or safe_path(root,storage.PENDING).exists()):
            raise PermissionError
        path=safe_path(root,'/'.join(parts))
        if json.loads(path.read_bytes())!=row:
            raise PermissionError
        path.unlink()
    return True


def rollback_batch_edit(root, parts, row):
    # Only a pristine, newly added edit in this open transaction can be removed.
    ident = row['node_id']
    if (parts != ['interactions', 'node-edits', ident + '.json'] or row.get('kind') != 'node-edit'
            or not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9-]{0,119}', ident)
            or row.get('schema_version') != 2 or row.get('revision') != 1 or row.get('previous') is not None
            or row.get('edit_history') or not re.fullmatch('[a-f0-9-]{36}', row['batch_id'])):
        raise PermissionError
    with storage.locks(root):
        plan = json.loads(safe_path(root, 'interactions/pending-branch-transfer.json').read_bytes())
        if (plan.get('kind') != 'node-paste' or not plan.get('batch') or plan.get('id') != row['batch_id']
                or plan.get('destination') != row['project_id'] or safe_path(root, storage.PENDING).exists()
                or not any(p['node'] == ident and p['before'] is None and p['after'] == row for p in plan['pairs'])):
            raise PermissionError
        path = safe_path(root, '/'.join(parts))
        if json.loads(path.read_bytes()) != row:
            raise PermissionError
        path.unlink()
    return True


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    timeout = 15

    def handle(self):
        try:
            super().handle()
        except ConnectionError:
            # Browsers close ongoing reads on reload or tab close.
            pass

    def log_message(self, *args):
        pass

    def do_POST(self):
        server = self.server
        self.connection.settimeout(15)
        if (self.path != '/workspace' or self.headers.get('Host') != server.host
                or self.headers.get('Origin') != 'null' or self.headers.get('Transfer-Encoding')
                or self.headers.get_content_type() != 'text/plain'):
            self.send_error(403)
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= LIMIT:
                raise ValueError
            header = self.rfile.readline(min(4096, length))
            if not header.endswith(b'\n'):
                raise ValueError
            secret, op, parts = json.loads(header)
            if not isinstance(secret, str) or not secrets.compare_digest(server.secret, secret):
                self.send_error(403)
                return
            if ((server.storage_only and op not in ('storage', 'ping')) or
                    (server.materials_only and op != 'ping' and op not in MATERIAL_OPS)):
                self.send_error(403)
                return
            data = self.rfile.read(length - len(header))
            if len(data) + len(header) != length:
                raise ValueError
            server.last = time.monotonic()
            if server.storage_only or server.materials_only:
                server.remove_entry()
            if op == 'basic' and parts == [] and not data:
                from basic_service import ensure
                result = ensure(server.root)
            elif op == 'batch-edit-ready' and parts == [] and not data:
                result = True
            elif op == 'batch-edit-remove':
                result = rollback_batch_edit(server.root, parts, json.loads(data))
            elif op == 'paste-ready' and parts == [] and not data:
                result = True
            elif op == 'paste-remove':
                result = remove_paste(server.root, parts, json.loads(data))
            elif op in MATERIAL_OPS:
                if parts != [] or len(data) > (16*1024*1024 if op == 'material-prepare' else 4096):
                    raise PermissionError
                if op == 'material-info':
                    result = {'workspace':read_workspace(server.root)['workspace_id'], 'version':1, 'image':True}
                elif op == 'material-preview':
                    result = server.reader.request(json.loads(data))
                else:
                    result = server.reader.authorize(op, json.loads(data))
            elif op == 'storage':
                try:
                    result = server.storage.request(parts[0], json.loads(data))
                except (OSError, KeyError, TypeError, IndexError, AttributeError, RecursionError, ValueError) as error:
                    result = {'error': str(error) if type(error) is ValueError else
                              '未能核实存储状态，请检查记录、写入权限及连接后重试。'}
            elif op in ('write', 'compare-write', 'create', 'remove') and (
                    parts[:2] in (['data','notes'],['data','bases']) or len(parts) >= 2 and parts[:1] == ['interactions'] and
                    parts[1] in {'requests','workbench-state.json','agent-requests','node-edits','trash',
                                 'custom-nodes','work-status','project-updates','confirmations',
                                 'pending-branch-transfer.json'} or parts == [server.page]):
                with storage.locks(server.root):
                    if safe_path(server.root, storage.PENDING).exists():
                        raise PermissionError
                    if op == 'compare-write':
                        if not (parts[:2] in (['data','notes'], ['interactions','requests'], ['interactions','node-edits']) or
                                parts == ['interactions','workbench-state.json']):
                            raise PermissionError
                        message = json.loads(data)
                        try:
                            previous = json.loads(access(server.root, server.page, 'read', parts))
                        except FileNotFoundError:
                            previous = None
                        if message['expected'] != previous:
                            self.reply(None, 'InvalidStateError')
                            return
                        data = message['text'].encode()
                        if previous is None:
                            # Validation and creation are a single write. A failed first
                            # save must not leave an unreadable empty JSON record.
                            protect_branch(server.root, parts, json.loads(data))
                            if not permitted(parts, False, True):
                                raise PermissionError
                            path = safe_path(server.root, '/'.join(parts))
                            if path.exists():
                                raise PermissionError
                            write(path, data)
                            self.reply(True)
                            return
                        op = 'write'
                    result = access(server.root, server.page, op, parts, data)
            else:
                result = server.root.name if op == 'ping' else access(server.root, server.page, op, parts, data)
            self.reply(result)
        except ConnectionError:
            self.close_connection = True
        except FileNotFoundError:
            self.reply(None, 'NotFoundError')
        except PermissionError:
            self.reply(None, 'NotAllowedError')
        except (ValueError, TypeError, RecursionError):
            self.close_connection = True
            self.reply(None, 'DataError')
        except OSError:
            self.reply(None, 'NotReadableError')

    def reply(self, result, error=None):
        payload = result if isinstance(result, bytes) else json.dumps(result).encode()
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', 'null')
        self.send_header('Access-Control-Expose-Headers', 'X-Workspace-Error')
        if error:
            self.send_header('X-Workspace-Error', error)
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Type', 'application/octet-stream')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


class Bridge(ThreadingHTTPServer):
    allow_reuse_address = False

    def __init__(self, root, *, materials_only=False):
        self.root = root.resolve()
        self.page = read_workspace(self.root)['html']
        if not self.page.endswith('.html') or '/' in self.page or not safe_path(self.root, self.page).is_file():
            raise ValueError('找不到工作区网页')
        self.materials_only = materials_only
        if not materials_only:
            storage.startup(self.root)
            self.storage = storage.Service(self.root)
            from project_locations import startup
            startup(self.root)
        from material_reader import Reader
        self.reader = Reader(self.root)
        self.secret = secrets.token_hex(32)
        self.storage_only = False
        self.storage_entry = None
        self.last = None
        super().__init__(('127.0.0.1', 0), Handler)
        self.host = '127.0.0.1:%d' % self.server_port
        self.timeout = 2

    def entry(self, ui_language=None):
        local = safe_path(self.root, 'local')
        local.mkdir(exist_ok=True)
        # Only the temporary local redirect knows this session. No key in the main HTML or logs.
        target = '../' + quote(self.page) + '#workspace=' + str(self.server_port) + '.' + self.secret
        if ui_language in ('zh-CN', 'en'):
            target += '&ui=' + ui_language
        with tempfile.NamedTemporaryFile(dir=local, suffix='.html', delete=False) as stream:
            stream.write(('<!doctype html><meta charset="utf-8"><script>location.replace(' +
                          json.dumps(target) + ')</script>').encode())
            return Path(stream.name)

    def remove_entry(self):
        entry = self.storage_entry
        if entry is not None:
            try:
                entry.unlink(missing_ok=True)
                self.storage_entry = None
            except PermissionError:
                pass

    def run_storage(self, ident):
        """Short-lived, storage-only session for a trusted click in a directly opened file."""
        self.storage_only = True
        self.run_limited(ident)

    def run_limited(self, ident):
        """Same exact-page delivery for two disjoint capabilities."""
        if self.storage_only == self.materials_only:
            raise PermissionError
        if not re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', ident):
            raise ValueError('无效的存储连接编号')
        kind = 'materials' if self.materials_only else 'storage'
        local = safe_path(self.root, 'local')
        local.mkdir(exist_ok=True)
        entry = safe_path(self.root, f'local/{kind}-{ident}.js')
        # file: pages cannot fetch even adjacent JSON without a directory grant.
        # Deliver a single capability to the registered HTML, never to a URL supplied by the caller.
        page = json.dumps(self.root.joinpath(self.page).as_uri())
        event = json.dumps(f'helm-{kind}-' + ident)
        token = json.dumps(f'{self.server_port}.{self.secret}')
        payload = (f'if (location.protocol === "file:" && window === top && '
                   f'decodeURIComponent(location.href.split("#")[0].split("?")[0]).toLowerCase() === '
                   f'decodeURIComponent({page}).toLowerCase()) '
                   f'window.dispatchEvent(new CustomEvent({event}, {{detail:{token}}}));')
        with entry.open('x', encoding='ascii') as stream:
            stream.write(payload)
        self.storage_entry = entry
        start = time.monotonic()
        try:
            lifetime = 1800 if self.materials_only else 300
            while time.monotonic() - (self.last or start) < (lifetime if self.last else 30):
                self.handle_request()
        finally:
            self.remove_entry()

    def run(self, ui_language=None):
        start = time.monotonic()
        entry = self.entry(ui_language)
        try:
            # A workspace can still open for editing if the local worker cannot start.
            try:
                from basic_service import ensure
                ensure(self.root)
            except (OSError, RuntimeError) as error:
                print('Could not start the local service:', error)
            os.startfile(entry)
            while time.monotonic() - (self.last or start) < (1800 if self.last else 120):
                self.handle_request()
                if self.last and entry.exists():
                    try:
                        entry.unlink(missing_ok=True)
                    except PermissionError:
                        pass
        finally:
            entry.unlink(missing_ok=True)


if __name__ == '__main__':
    # Recover before reading the entry page, which may still be missing after interruption.
    if (ROOT/'local/pending-program-update.json').exists():
        from program_update import recover_pending
        recover_pending(ROOT)
    with Bridge(ROOT) as bridge:
        language = sys.argv[2] if len(sys.argv) == 3 and sys.argv[1] == '--ui-language' else None
        bridge.run(language)
