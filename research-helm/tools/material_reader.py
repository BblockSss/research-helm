"""Preview only active references. A proposed path never authorizes a read."""
import base64
import codecs
import ctypes
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import threading
import time

import base_store
import material_files
import node_view
import project_updates
import project_locations

LIMIT = 2 * 1024 * 1024
IMAGE_LIMIT = 32 * 1024 * 1024
IMAGE_MIMES = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
    '.svg': 'image/svg+xml', '.gif': 'image/gif', '.avif': 'image/avif',
    '.bmp': 'image/bmp', '.ico': 'image/x-icon',
}
MARKDOWN = {'.md', '.markdown', '.mkdown', '.mdown', '.mdwn', '.mkdn', '.mkd', '.rmd', '.qmd', '.mdx'}


class Unreadable(Exception):
    pass


def svg_image(raw):
    # Validate the document without building a tree or resolving entities.
    import pyexpat
    parser = pyexpat.ParserCreate(namespace_separator=' ')
    root = None

    def start(name, attrs):
        nonlocal root
        if root is None:
            root = name
        if name.rsplit(' ', 1)[-1].lower() == 'script' or any(k.lower().startswith('on') for k in attrs):
            raise Unreadable('image_type')

    def reject(*args):
        raise Unreadable('image_type')

    parser.StartElementHandler = start
    parser.EntityDeclHandler = parser.ExternalEntityRefHandler = reject
    try:
        parser.Parse(raw, True)
    except (pyexpat.ExpatError, ValueError, LookupError):
        return False
    return root in ('svg', 'http://www.w3.org/2000/svg svg')


def matches_image(raw, mime):
    # The browser performs the final decode in image context. Never serve an
    # arbitrary linked document based on a user-supplied name or MIME type.
    if mime == 'image/svg+xml':
        return svg_image(raw)
    if len(raw) < 16:
        return False
    if mime == 'image/png':
        return raw.startswith(b'\x89PNG\r\n\x1a\n\0\0\0\rIHDR') and b'IDAT' in raw and b'IEND' in raw
    if mime == 'image/jpeg':
        return raw.startswith(b'\xff\xd8\xff') and b'\xff\xda' in raw and b'\xff\xd9' in raw
    if mime == 'image/webp':
        return raw.startswith(b'RIFF') and raw[8:12] == b'WEBP' and raw[12:16] in (b'VP8 ', b'VP8L', b'VP8X')
    if mime == 'image/gif':
        return raw.startswith((b'GIF87a', b'GIF89a')) and raw.find(b'\x2c', 13) >= 0 and raw.find(b'\x3b', 13) >= 0
    if mime == 'image/avif':
        size = int.from_bytes(raw[:4], 'big')
        return (raw[4:8] == b'ftyp' and 16 <= size <= len(raw) and
                any(raw[i:i+4] in (b'avif', b'avis') for i in range(8, size, 4) if i != 12))
    if mime == 'image/bmp':
        return raw.startswith(b'BM') and 26 <= int.from_bytes(raw[10:14], 'little') < len(raw)
    if mime == 'image/x-icon':
        count = int.from_bytes(raw[4:6], 'little')
        return raw.startswith(b'\0\0\1\0') and count > 0 and 6 + 16 * count < len(raw)
    return False


def decode(raw):
    if raw.startswith((codecs.BOM_UTF32_LE, codecs.BOM_UTF32_BE)):
        encoding = 'utf-32'
    elif raw.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        encoding = 'utf-16'
    else:
        if b'\x00' in raw or raw.startswith((b'%PDF-', b'PK\x03\x04', b'\x89PNG', b'GIF87a', b'GIF89a')):
            raise Unreadable('binary')
        encoding = 'utf-8-sig'
    try:
        text = raw.decode(encoding)
    except UnicodeError:
        if encoding != 'utf-8-sig' or raw.startswith(codecs.BOM_UTF8):
            raise Unreadable('encoding')
        try:
            text = raw.decode('gb18030')
            if raw != text.encode('gb18030') or not re.search('[\u3400-\u9fff]', text):
                raise Unreadable('encoding')
        except UnicodeError:
            raise Unreadable('encoding')
        encoding = 'gb18030'
    if re.search(r'[\x00-\x08\x0b\x0e-\x1f\x7f-\x9f]', text):
        raise Unreadable('binary')
    return text, encoding.removesuffix('-sig').upper()


def local_file(root, path):
    # Only fixed/removable local drives. Never follow a junction into a network share.
    if not path.is_absolute() or any(p.is_reserved() for p in path.parents) or path.is_reserved():
        raise PermissionError
    if os.name == 'nt':
        if not re.fullmatch(r'[a-zA-Z]:', path.drive) or ctypes.windll.kernel32.GetDriveTypeW(path.anchor) not in (2, 3, 5, 6):
            raise PermissionError
    if path == root or (path.is_relative_to(root) and path.relative_to(root).parts[0].lower() in ('local', 'interactions', 'data')):
        raise PermissionError
    for part in [*reversed(path.parents), path]:
        info = part.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise PermissionError
    if not stat.S_ISREG(info.st_mode):
        raise PermissionError
    return info


def stamp(info):
    return f'{info.st_mtime_ns}:{info.st_size}'


def confirm_paths(paths, english, *, path_only=False):
    """Native approval only. Never trust a browser confirmation or a queue receipt."""
    from file_location import configure_tk
    configure_tk()
    import tkinter as tk
    from tkinter import ttk
    from tkinter.scrolledtext import ScrolledText
    dialog = tk.Tk()
    approved = False
    def accept():
        nonlocal approved
        approved = True
        dialog.quit()
    try:
        dialog.title('Research Helm · Local files' if english else '科研舰桥 · 本机材料')
        dialog.attributes('-topmost', True)
        dialog.protocol('WM_DELETE_WINDOW', dialog.quit)
        dialog.bind('<Escape>', lambda e: dialog.quit())
        ttk.Label(dialog, text=('Allow this workspace to preview the following files after their links are saved?'
                               if english else '允许本工作区在保存关联后预览以下文件的内容吗？')).pack(anchor='w', padx=16, pady=12)
        if path_only:
            ttk.Label(dialog, wraplength=600, text=(
                'Some links have only a path. Verify the current files before allowing preview. '
                'Their original identities could not be confirmed.' if english else
                '部分材料只保存了路径，无法核实原件。请核对这些路径当前对应的文件，再决定是否允许预览。'
            )).pack(anchor='w', padx=16, pady=8)
        box = ScrolledText(dialog, width=78, height=min(15, max(4, len(paths)*2)), wrap='char')
        box.pack(fill='both', expand=True, padx=16)
        box.insert('1.0', '\n\n'.join(map(str, paths)))
        box.configure(state='disabled')
        bar = ttk.Frame(dialog)
        bar.pack(fill='x', padx=16, pady=12)
        ttk.Button(bar, text='Allow Preview' if english else '允许预览', command=accept).pack(side='right')
        cancel = ttk.Button(bar, text='Cancel' if english else '取消', command=dialog.quit)
        cancel.pack(side='right', padx=10)
        cancel.focus_set()
        dialog.mainloop()
        return approved
    finally:
        dialog.destroy()


def check_ids(project, node):
    for ident in (project, node):
        if not isinstance(ident, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]{0,119}', ident):
            raise PermissionError


def proposed(root, address):
    path = material_files.local_path(root, address)
    if (not path or any(p.endswith((' ', '.')) for p in path.parts)
            or re.search(r'[\u202a-\u202e\u2066-\u2069\x7f]', str(path))):
        raise PermissionError
    project_locations.guard_path(root, path)
    info = local_file(root, path)
    if not info.st_ino or info.st_nlink != 1:
        raise PermissionError
    return path, f'{info.st_dev:x}:{info.st_ino:x}'


def guard_key(path, text):
    # A .key can also be a plain-text research index. Reject private-key
    # containers and opaque or credential-like values before sending any text.
    if path.suffix.lower() in ('.p12', '.pfx', '.ppk'):
        raise Unreadable('sensitive')
    if re.search(r'(?im)^[ \t]*(?:-----BEGIN [A-Z0-9 -]{0,80}PRIVATE KEY(?: BLOCK)?-----|PuTTY-User-Key-File-)', text):
        raise Unreadable('sensitive')
    if path.suffix.lower() == '.key' and (
            re.search(r'(?i)-----BEGIN|private[-_ ]?key|secret|password|access[-_ ]?key|api[-_ ]?key|token|"kty"|密钥|密码', text)
            or re.search(r'[A-Za-z0-9+_./=-]{28,}', text)
            or re.fullmatch(r'\S+', text.strip())):
        raise Unreadable('sensitive')


def published_files(root, entry):
    """Only active publications at launch, never path fields from personal edits."""
    project, directory = entry['base_id'], entry['directory']
    if (not directory or Path(directory).name != directory or directory in ('.', '..')
            or root.parent/directory == root):
        return
    catalog = base_store.read(base_store.folder(root, project)/'catalog.json')
    project_locations.check(root, entry)
    moves = project_locations.aliases(base_store.read(root/'data/projects.json'))
    if (catalog['project']['root_id'] != project or catalog['project']['directory'] not in project_locations.names(entry)):
        return
    base, _ = base_store.current(root, project)
    tree, materials = project_updates.publication(
        base['nodes'], base_store.active_sources(catalog, base), base.get('reviewed_inputs', {}),
        project_updates.read_ledger(root, project)['changes'])
    used = {sid for node in tree.values()
            for item in (node, *node.get('findings', []), *node.get('next_actions', []))
            for sid in item.get('source_ids', [])}
    for sid in used:
        source = materials.get(sid)
        if not source or source.get('kind') == 'folder' or source.get('manual'):
            continue
        digest, address = source.get('recorded_sha256'), project_locations.redirect(source['path'], moves)
        if (not isinstance(digest, str) or not re.fullmatch('[a-f0-9]{64}', digest)
                or source.get('sha256', digest) != digest or not isinstance(address, str)
                or Path(address).anchor or '..' in Path(address).parts or ':' in address):
            continue
        path = material_files.local_path(root.parent, address)
        # Package guides are siblings of the application and the example projects.
        # This exception is for two names only, not the rest of the parent directory.
        if path and (path.is_relative_to(root.parent/directory) or
                     address in ('README.md', 'README.zh-CN.md')):
            yield (project, material_files.tracking_ref(source)), (path, digest)


class Reader:
    def __init__(self, root):
        self.root = root
        self.portable = {}
        self.unavailable = {}
        self.verified = set()
        self.dialog = threading.Lock()
        self.confirming_batch = None
        self.pending = {}
        self.lock = threading.Lock()
        # The snapshot helps detect inconsistent rebinds. Permission is always
        # rechecked against the current index and effective node at read time.
        try:
            self.index = material_files.read_index(root).data
        except (OSError, ValueError, TypeError, AttributeError):
            self.index = {'links': {}, 'files': {}}
            return
        # Clean installations must not carry the publisher's machine-specific
        # file IDs. Pin local metadata only, then verify bytes on the first read.
        # A pre-existing registration always takes precedence, even if stale.
        try:
            entries = json.loads((root/'data/projects.json').read_bytes())['projects']
            if not isinstance(entries, list):
                return
        except (OSError, ValueError, KeyError, TypeError):
            return
        for entry in entries:
            try:
                candidates = list(published_files(root, entry))
            except (OSError, ValueError, KeyError, TypeError, AttributeError, IndexError, RecursionError):
                continue
            for ident, (path, digest) in candidates:
                link = self.index['links'].get(ident[1])
                if link and not link.get('tracking_only'):
                    continue
                try:
                    info = local_file(root, path)
                    if info.st_nlink != 1 or not info.st_ino:
                        raise PermissionError
                    self.portable[ident] = path, f'{info.st_dev:x}:{info.st_ino:x}', digest
                except FileNotFoundError:
                    self.unavailable[ident] = 'missing'
                except (OSError, ValueError):
                    self.unavailable[ident] = 'denied'

    def ticket(self, kind, value):
        # Never write picker evidence, access tokens or proposed grants to a
        # node, a browser-writable queue, or the workspace's persistent state.
        with self.lock:
            now = time.monotonic()
            self.pending = {k:v for k,v in self.pending.items() if v[0] > now}
            token = secrets.token_hex(24)
            self.pending[token] = (now + (1800 if kind == 'pick' else 120), kind, value)
            return token

    def consume(self, token, kind):
        with self.lock:
            value = self.pending.pop(token, None)
        if not value or value[0] < time.monotonic() or value[1] != kind:
            raise Unreadable('expired')
        return value[2]

    def pick(self, request):
        from file_location import pick_files
        paths = pick_files(english=request.get('en') is True)
        old = material_files.read_index(self.root).data['links'].get('manual:' + request.get('id',''))
        items = []
        for path in paths:
            replace = False
            try:
                target, key = proposed(self.root, path)
                ticket = self.ticket('pick', (target, key))
                replace = bool(not items and old and old['requested'] == os.path.normcase(str(target))
                               and (old['file'] != key or old.get('tracking_only')))
            except (OSError, ValueError):
                ticket = None
            items.append(dict(path=path, ticket=ticket, replace=replace))
        return dict(items=items)

    def prepare(self, request):
        project, node = request['project'], request['node']
        check_ids(project, node)
        revision = request['revision']
        files = request['files']
        if type(revision) is not int or revision < 1 or not isinstance(files, list) or not 0 < len(files) <= 1000:
            raise PermissionError
        links = material_files.read_index(self.root).data['links']
        asks, changes = [], {}
        for file in files:
            if not re.fullmatch(r'user-file-[0-9a-f-]{36}', file['id'], re.I):
                raise PermissionError
            ref = 'manual:' + file['id']
            if ref in changes:
                raise PermissionError
            old = links.get(ref)
            selected = file.get('ticket')
            if old and not selected and not old.get('tracking_only'):
                requested = material_files.local_path(self.root, file['path'])
                if requested and old['requested'] == os.path.normcase(str(requested)):
                    # Undo of an unlink keeps tracking a moved original, even
                    # when another file now occupies its original path.
                    continue
            path, key = proposed(self.root, file['path'])
            if selected:
                if self.consume(selected, 'pick') != (path, key):
                    raise Unreadable('identity')
            elif old and old['requested'] == os.path.normcase(str(path)):
                if old['file'] != key:
                    raise Unreadable('identity')
                asks.append(path)
            else:
                asks.append(path)
            changes[ref] = (path, key, old)
        if asks and not confirm_paths(list(dict.fromkeys(asks)), request.get('en') is True):
            raise Unreadable('cancelled')
        return dict(token=self.ticket('save', (project, node, revision, changes)))

    def active(self, project, node):
        check_ids(project, node)
        registry = json.loads((self.root/'data/projects.json').read_bytes())
        if not any(p.get('base_id') == project for p in registry['projects']):
            raise PermissionError
        return node_view.read_node(self.root, project, node, for_preview=True)

    def commit(self, prepared):
        project, node, revision, changes = prepared
        with material_files.index(self.root) as registry:
            if revision is not None:
                saved = json.loads((self.root/'interactions/node-edits'/(node+'.json')).read_bytes())
                if (saved['project_id'], saved['node_id'], saved['revision']) != (project, node, revision):
                    raise PermissionError
            sources = self.active(project, node)
            links = registry.data['links']
            for ref, (path, key, old) in changes.items():
                source, = [s for s in sources if s.get('manual') and s.get('kind') != 'folder'
                           and material_files.tracking_ref(s) == ref]
                if proposed(self.root, source['path']) != (path, key):
                    raise Unreadable('identity')
                binding = dict(file=key, requested=os.path.normcase(str(path)))
                current = links.get(ref)
                if current not in (old, binding, dict(binding, tracking_only=True)):
                    raise Unreadable('identity')
                links[ref] = binding
                registry.data['files'][key] = str(path)
                registry.changed = True
        return dict(ok=True)

    def grant_saved(self, request):
        # Recovery for a lost reply, an offline save or an older locator.
        # Only the current saved association may supply the path here.
        project, node, ref = request['project'], request['node'], request['ref']
        source, = [s for s in self.active(project, node) if s.get('manual') and s.get('kind') != 'folder'
                   and material_files.tracking_ref(s) == ref]
        path, key = proposed(self.root, source['path'])
        old = material_files.read_index(self.root).data['links'].get(ref)
        if old and old['requested'] == os.path.normcase(str(path)):
            if old['file'] != key:
                raise Unreadable('identity')
            if not old.get('tracking_only'):
                return dict(ok=True)
        if not confirm_paths([path], request.get('en') is True):
            raise Unreadable('cancelled')
        return self.commit((project, node, None, {ref:(path, key, old)}))

    def batch_files(self, project, batch_id):
        # Neither the RPC nor a history entry is authority to read a path.
        # Use only the current, saved associations of this exact, live batch.
        check_ids(project, batch_id)
        folder = self.root / 'interactions'
        if (folder/'pending-branch-transfer.json').exists():
            raise Unreadable('busy')
        state = json.loads((folder/'workbench-state.json').read_bytes())
        row, = [r for r in state['history'] if r['id'] == batch_id]
        data = row['data']
        if (row['kind'] != 'paste' or row['project'] != project or row.get('undone')
                or not data.get('batch_signature') or not 1 <= len(data['members']) <= 200
                or not 1 <= len(data['preview_files']) <= 200000):
            raise PermissionError
        refs, sources = {}, {}
        for pair in data['preview_files']:
            node, ref, address = pair['node'], pair['ref'], pair['path']
            if node not in data['members'] or not re.fullmatch('manual:user-file-[a-f0-9-]{36}', ref):
                raise PermissionError
            if node not in sources:
                sources[node] = {material_files.tracking_ref(s): s['path'] for s in self.active(project, node)
                                 if s.get('manual') and s.get('kind') != 'folder'}
            if sources[node].get(ref) != address or refs.setdefault(ref, address) != address:
                raise Unreadable('identity')
        if len(refs) > 1000:
            raise PermissionError
        return refs

    @staticmethod
    def batch_identity(refs, links):
        # A normal rebuild may enroll today's occupant of a path saved while
        # offline. A locator alone cannot establish the original file.
        count = sum(1 for ref in refs if (link := links.get(ref)) and
                    (not link.get('tracking_only') or link.get('batch_file_at_save') == link['file']))
        return 'tracked' if count == len(refs) else 'partial' if count else 'path_only'

    def batch_track(self, request):
        # Record only local metadata of live, saved links. Never replace a
        # binding, adopt a browser-supplied ID, open bytes or grant a preview.
        with material_files.index(self.root) as registry:
            refs = self.batch_files(request['project'], request['batch_id'])
            links = registry.data['links']
            for ref, address in refs.items():
                if ref in links:
                    continue
                try:
                    path, key = proposed(self.root, address)
                except (OSError, ValueError, Unreadable):
                    continue
                links[ref] = dict(requested=os.path.normcase(str(path)), file=key,
                                  tracking_only=True, batch_file_at_save=key)
                registry.data['files'].setdefault(key, str(path))
                registry.changed = True
            return dict(identity=self.batch_identity(refs, links))

    def batch_permission(self, request, ask):
        identity = request['project'], request['batch_id']
        if not ask and self.confirming_batch == identity:
            return dict(preview='awaiting_user')
        refs = self.batch_files(*identity)
        links = material_files.read_index(self.root).data['links']
        identity_state = self.batch_identity(refs, links)
        changes, identities = {}, {}
        for ref, address in refs.items():
            old = links.get(ref)
            requested = os.path.normcase(str(material_files.local_path(self.root, address)))
            if old and old['requested'] != requested:
                raise Unreadable('identity')
            if old and not old.get('tracking_only'):
                if identities.setdefault(requested, old['file']) != old['file']:
                    raise Unreadable('identity')
                continue
            if not ask:
                return dict(preview='not_authorized', identity=identity_state)
            path, key = proposed(self.root, address)
            if (old and old['file'] != key) or identities.setdefault(requested, key) != key:
                raise Unreadable('identity')
            changes[ref] = (path, key)
        if changes:
            self.confirming_batch = identity
            try:
                paths = list({key:path for path, key in changes.values()}.values())
                notice = {} if identity_state == 'tracked' else {'path_only': True}
                if not confirm_paths(paths, request.get('en') is True, **notice):
                    return dict(preview='declined')
                # The native dialog may be open for minutes. Recheck the entire
                # set under the registry lock and commit only after every check.
                with material_files.index(self.root) as registry:
                    current = registry.data['links']
                    if (self.batch_files(*identity) != refs or
                            any(current.get(ref) != links.get(ref) for ref in refs)):
                        raise Unreadable('identity')
                    for ref, (path, key) in changes.items():
                        if proposed(self.root, refs[ref]) != (path, key):
                            raise Unreadable('identity')
                        current[ref] = dict(file=key, requested=os.path.normcase(str(path)))
                        registry.data['files'][key] = str(path)
                    registry.changed = True
            finally:
                self.confirming_batch = None
        return dict(preview='authorized')

    def authorize(self, op, request):
        try:
            if op == 'material-batch-status':
                return self.batch_permission(request, False)
            if op == 'material-batch-track':
                return self.batch_track(request)
            if op == 'material-commit':
                return self.commit(self.consume(request['token'], 'save'))
            if not self.dialog.acquire(False):
                raise Unreadable('busy')
            try:
                if op == 'material-batch-allow':
                    return self.batch_permission(request, True)
                if op == 'material-pick':
                    return self.pick(request)
                if op == 'material-prepare':
                    return self.prepare(request)
                if op == 'material-allow':
                    return self.grant_saved(request)
                raise PermissionError
            finally:
                self.dialog.release()
        except Unreadable as error:
            return dict(error=str(error))
        except FileNotFoundError:
            return dict(error='missing')
        except ValueError as error:
            return dict(error='old_project_path' if str(error)==project_locations.OLD_MATERIAL else 'denied')
        except (PermissionError, TypeError, KeyError, AttributeError, IndexError, RecursionError):
            return dict(error='denied')
        except Exception:
            # Includes failure to display the native file picker or consent UI.
            return dict(error='busy')

    def resolve(self, project, node, ref):
        check_ids(project, node)
        if not material_files.valid_ref(ref):
            raise PermissionError
        disk = material_files.read_index(self.root).data
        current = disk['links'].get(ref)
        binding = current if current and not current.get('tracking_only') else None
        initial = self.index['links'].get(ref)
        portable = self.portable.get((project, ref))
        if not binding and not portable:
            if ref.startswith('manual:') and project_locations.aliases(project_locations.optional(self.root/'data/projects.json', {})):
                for source in self.active(project, node):
                    if source.get('manual') and material_files.tracking_ref(source) == ref:
                        project_locations.guard_path(self.root, material_files.local_path(self.root, source['path']))
            if initial and not initial.get('tracking_only'):
                raise Unreadable('identity')
            raise Unreadable(self.unavailable.get((project, ref), 'unregistered'))
        records = self.active(project, node)
        source, = [s for s in records if s.get('kind') != 'folder' and material_files.tracking_ref(s) == ref]
        origin = self.root if source.get('manual') else self.root.parent
        path = material_files.local_path(origin, source['path'])
        project_locations.guard_path(self.root, path, link=binding)
        if not binding:
            expected, key, digest = portable
            if (path != expected or source.get('recorded_sha256') != digest or
                    source.get('sha256', digest) != digest or
                    current and (current.get('file') != key or current.get('requested') != os.path.normcase(str(path)))):
                raise Unreadable('identity')
            if local_file(self.root, path).st_nlink != 1:
                raise PermissionError
            return path, key, digest
        if not path or os.path.normcase(str(path)) != binding['requested']:
            raise Unreadable('unregistered' if source.get('manual') else 'denied')
        key = binding['file']
        if initial and initial != binding and initial.get('requested') == binding['requested']:
            # Accept a deliberate same-path rebind only when the old identity
            # is no longer there. A link swapped to an unrelated ID fails closed.
            try:
                info = local_file(self.root, path)
                if f'{info.st_dev:x}:{info.st_ino:x}' == initial.get('file') != key:
                    raise Unreadable('identity')
            except FileNotFoundError:
                pass
        # A live repair must also clear the conflict in a running session.
        # Normal writes prune IDs without a link. A leftover ID still present
        # at its indexed path is evidence of a broken rebind.
        used = {row['file'] for row in disk['links'].values()}
        if len(used) < len(disk['files']):
            try:
                info = local_file(self.root, path)
            except FileNotFoundError:
                pass
            else:
                # Do not open a possible replacement to compare its bytes.
                # Legitimate moves and multiple live references need no repair.
                actual = f'{info.st_dev:x}:{info.st_ino:x}'
                if actual not in used and disk['files'].get(actual) and Path(disk['files'][actual]) == path:
                    raise Unreadable('identity')
        for candidate in (Path(disk['files'][key]), path):
            try:
                local_file(self.root, candidate)
            except FileNotFoundError:
                continue
            if material_files.identity(candidate) == key:
                return candidate, key, None
        moved = material_files.by_id(path, key)
        if moved:
            local_file(self.root, moved)
            return moved, key, None
        raise Unreadable('identity' if path.exists() else 'missing')

    def request(self, request):
        try:
            if not isinstance(request, dict) or set(request) != {'project','node','ref','mode'}:
                raise PermissionError
            mode = request['mode']
            if mode not in ('read', 'stat', 'image'):
                raise PermissionError
            try:
                path, key, digest = self.resolve(request['project'], request['node'], request['ref'])
                project_locations.guard_path(self.root, path)
            except ValueError as error:
                if str(error) == project_locations.OLD_MATERIAL:
                    raise Unreadable('old_project_path')
                if str(error) in (project_locations.INVALID, project_locations.RECOVER):
                    raise Unreadable('project')
                raise
            image = mode == 'image'
            if image:
                mime = IMAGE_MIMES.get(path.suffix.lower())
                if not mime:
                    raise Unreadable('image_type')
            elif path.suffix.lower() == '.pdf':
                raise Unreadable('binary')
            # Verify the actual open handle as well as the directory entry.
            with path.open('rb') as handle:
                info = os.fstat(handle.fileno())
                if not stat.S_ISREG(info.st_mode) or f'{info.st_dev:x}:{info.st_ino:x}' != key:
                    raise Unreadable('identity')
                result = dict(id=hashlib.sha256(key.encode()).hexdigest(), stamp=stamp(info), href=path.as_uri())
                if mode == 'stat':
                    return result
                if image and info.st_nlink != 1:
                    raise Unreadable('identity')
                limit = IMAGE_LIMIT if image else LIMIT
                if info.st_size > limit:
                    raise Unreadable('image_size' if image else 'size')
                raw = handle.read(info.st_size + 1)
                if len(raw) != info.st_size or stamp(os.fstat(handle.fileno())) != stamp(info):
                    raise Unreadable('busy')
            if digest and (key, digest) not in self.verified:
                if hashlib.sha256(raw).hexdigest() != digest:
                    raise Unreadable('identity')
            if image:
                if not matches_image(raw, mime):
                    raise Unreadable('image_type')
                if mime == 'image/svg+xml':
                    # Textual illustrations retain the document reader's key guard.
                    guard_key(path, decode(raw)[0])
                if digest:
                    self.verified.add((key, digest))
                return dict(result, mime=mime, image=base64.b64encode(raw).decode('ascii'))
            text, encoding = decode(raw)
            guard_key(path, text)
            if digest:
                self.verified.add((key, digest))
            return dict(result, text=text, encoding=encoding, markdown=path.suffix.lower() in MARKDOWN)
        except Unreadable as exc:
            return {'error': str(exc)}
        except FileNotFoundError:
            return {'error': 'missing'}
        except (PermissionError, ValueError, TypeError, KeyError, AttributeError, IndexError, RecursionError):
            return {'error': 'denied'}
        except OSError:
            return {'error': 'busy'}
