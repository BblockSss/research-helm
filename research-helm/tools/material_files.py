"""Local, same-volume identity of linked material. Never copy or open file contents."""
from contextlib import contextmanager
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import re
import stat
from urllib.parse import unquote, urlsplit
import uuid

try:
    from .file_lock import file_lock
except ImportError:
    from file_lock import file_lock


def local_path(root, address):
    if not isinstance(address, str) or len(address) > 16000:
        return None
    address = address.strip().strip('"')
    if address.lower().startswith('file:'):
        url = urlsplit(address)
        if url.netloc or url.query or url.fragment or not re.fullmatch(r'/[a-zA-Z]:/.*', url.path):
            return None
        address = unquote(url.path[1:], errors='strict')
    if not address or address.startswith(('//', '\\\\')) or re.match(r'^[a-zA-Z][\w+.-]+:(?![/\\])', address):
        return None
    if re.search(r'[<>:"|?*\x00-\x1f]', re.sub(r'^[a-zA-Z]:[/\\]', '', address)):
        return None
    return Path(os.path.abspath(root / address))


def folder_path(base, address):
    """Resolve a local directory spelling without following it to another location."""
    if not isinstance(address, str) or not address.strip():
        raise ValueError('文件夹路径不能为空')
    path = address.replace('\\', '/')
    relative = re.sub(r'^[a-zA-Z]:/', '', path)
    if (path.startswith('//') or re.search(r'[<>:"|?*\x00-\x1f\x7f]', relative)
            or any(p not in ('.', '..') and (p.endswith(('.', ' ')) or Path(p).is_reserved())
                   for p in relative.split('/'))):
        raise ValueError(f'文件夹必须使用本机路径：{address}')
    return Path(os.path.abspath(base / path))


def identity(path):
    try:
        info = path.stat()
        if stat.S_ISREG(info.st_mode) and info.st_ino:
            return f'{info.st_dev:x}:{info.st_ino:x}'
    except (FileNotFoundError, NotADirectoryError):
        pass
    return None


def by_id(hint, key, *, directory=False):
    """Query NTFS directly, then verify the returned path against both identifiers."""
    class Descriptor(ctypes.Structure):
        _fields_ = [('size', wintypes.DWORD), ('kind', ctypes.c_int), ('identifier', ctypes.c_ubyte * 16)]
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    handle, word, ptr = wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p
    def bind(name, args, returns):
        fn = getattr(kernel, name)
        fn.argtypes, fn.restype = args, returns
        return fn
    create = bind('CreateFileW', [wintypes.LPCWSTR, word, word, ptr, word, word, handle], handle)
    lookup = bind('OpenFileById', [handle, ctypes.POINTER(Descriptor), word, word, ptr, word], handle)
    final = bind('GetFinalPathNameByHandleW', [handle, wintypes.LPWSTR, word, word], word)
    close = bind('CloseHandle', [handle], wintypes.BOOL)
    invalid = ctypes.c_void_p(-1).value
    volume = create(hint.anchor, 0, 7, None, 3, 0x02000000, None)
    if volume == invalid:
        return None
    try:
        number = int(key.split(':')[1], 16)
        descriptor = Descriptor()
        descriptor.size = ctypes.sizeof(descriptor)
        descriptor.kind = 0 if number.bit_length() <= 64 else 2
        descriptor.identifier[:] = number.to_bytes(16, 'little')
        file = lookup(volume, ctypes.byref(descriptor), 0x80, 7, None, 0x02000000 if directory else 0)
        if file == invalid:
            return None
        try:
            buffer = ctypes.create_unicode_buffer(32768)
            length = final(file, buffer, len(buffer), 0)
            if 0 < length < len(buffer):
                path = Path(buffer.value.removeprefix('\\\\?\\'))
                if directory:
                    info = path.lstat()
                    if stat.S_ISDIR(info.st_mode) and f'{info.st_dev:x}:{info.st_ino:x}' == key:
                        return path
                elif identity(path) == key:
                    return path
        finally:
            close(file)
    finally:
        close(volume)
    return None


def tracking_ref(source):
    """Published citations may acquire new IDs when a shared branch moves."""
    if source.get('manual'):
        return 'manual:' + source['id']
    return 'source:' + (source.get('tracking_id') or source['id'])


class Index:
    def __init__(self, data):
        self.data = data
        self.changed = False

    def resolve_known(self, source, requested):
        """Look up an existing binding without enrolling an untracked file."""
        if source.get('kind') == 'folder':
            return requested
        ref = tracking_ref(source)
        if ref not in self.data['links']:
            return requested
        return self.resolve(ref, requested)

    def resolve(self, ref, requested, *, tracking_only=False):
        if os.name != 'nt':
            return requested
        path = Path(os.path.abspath(requested))
        spelling = os.path.normcase(str(path))
        old = self.data['links'].get(ref)
        if old and old['requested'] == spelling:
            key = old['file']
            last = Path(self.data['files'][key])
            for candidate in dict.fromkeys((last, path)):
                if identity(candidate) == key:
                    found = candidate
                    break
            else:
                found = by_id(last, key)
                if not found:
                    raise FileNotFoundError(f'找不到原材料，或文件已被替换，请重新指定材料路径：{path}')
        else:
            # Locator queues are browser-writable. A late request may neither
            # overwrite an approved binding nor grant permission to read text.
            if tracking_only and old and not old.get('tracking_only'):
                raise PermissionError('材料路径已变化，请先保存并核对关联。')
            key = identity(path)
            if not key:
                raise FileNotFoundError(f'材料不存在：{path}')
            found = path
            self.data['links'][ref] = {'requested': spelling, 'file': key}
            if tracking_only:
                self.data['links'][ref]['tracking_only'] = True
            self.changed = True
        if self.data['files'].get(key) != str(found):
            self.data['files'][key] = str(found)
            self.changed = True
        return found


def read_index(root):
    path = root / 'data/material-files.json'
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        data = {'version': 1, 'links': {}, 'files': {}}
    if data.get('version') != 1 or not all(isinstance(data.get(k), dict) for k in ('links', 'files')):
        raise ValueError('材料定位索引格式有误')
    return Index(data)


@contextmanager
def index(root):
    path = root / 'data/material-files.json'
    with file_lock(root / 'local/material-files.lock'):
        registry = read_index(root)
        data = registry.data
        yield registry
        if registry.changed:
            # Drop identities no longer used after explicitly changing a material's path.
            used = {link['file'] for link in data['links'].values()}
            data['files'] = {k:v for k,v in data['files'].items() if k in used}
            write_json(path, data)


def write_json(path, value):
    temporary = path.with_suffix('.' + uuid.uuid4().hex + '.tmp')
    try:
        temporary.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def valid_ref(ref):
    return isinstance(ref, str) and 0 < len(ref) <= 540 and ref.startswith(('source:', 'manual:'))


def register_workspace(root, data, workspace, edits):
    """Backfill old materials from current records, without changing their publication."""
    records = {tracking_ref(s): root.parent / s['path'] for s in data['sources'] if s.get('kind') != 'folder'}
    # Personal edits and pending publications are writable from the page.
    # An automatic rebuild must not promote them to new read permissions.
    verified = set()
    for project in data.get('projects', []):
        ident = project.get('root_id', '')
        if not re.fullmatch(r'[A-Za-z0-9-]+', ident):
            continue
        catalog = root/'data/bases'/ident/'catalog.json'
        if catalog.is_file():
            for source in json.loads(catalog.read_bytes())['sources']:
                ref = tracking_ref(source)
                if (source.get('kind') != 'folder' and not source.get('manual')
                        and records.get(ref) == root.parent/source['path']):
                    verified.add(ref)
    for item in [*data['nodes'], *workspace.get('custom_nodes', []), *(e['changes'] for e in edits)]:
        for entry in item.get('related_files') or []:
            if entry.get('path') and entry.get('kind') != 'folder':
                path = local_path(root, entry['path'])
                if path:
                    records['manual:' + entry['id']] = path
    if __package__:
        from . import project_locations
    else:
        import project_locations
    moves = project_locations.aliases(data)
    with index(root) as registry:
        for ref, path in records.items():
            # Keep any known ID. A rebuild cannot identify a file at a retired path.
            if project_locations.previous_path(root, path, moves):
                continue
            try:
                registry.resolve(ref, path, tracking_only=ref not in verified)
            except OSError:
                # Unavailable optional files still use the usual missing-file UI.
                continue


def process_requests(root, *, local=False):
    queue = root / 'local' / ('basic-material-requests' if local else 'material-requests')
    if not queue.is_dir():
        return
    for file in list(queue.glob('*.json')):
        if not re.fullmatch(r'[a-f0-9-]{36}', file.stem) or file.is_symlink():
            continue
        result = file.with_suffix('.result.json')
        if result.exists():
            continue
        try:
            request = json.loads(file.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            continue
        try:
            ref, url = request['ref'], request['url']
            if not valid_ref(ref):
                raise ValueError('无效的材料标识')
            path = local_path(root, url)
            if not path:
                raise ValueError('仅支持本地材料')
            if __package__:
                from .project_locations import guard_path
            else:
                from project_locations import guard_path
            with index(root) as registry:
                guard_path(root, path, link=registry.data['links'].get(ref))
                original = registry.resolve(ref, path, tracking_only=True)
                guard_path(root, original)
                href = original.as_uri()
            reply = {'ok': True, 'href': href}
        except (ValueError, OSError, KeyError, TypeError) as exc:
            reply = {'ok': False, 'error': str(exc)}
        if isinstance(request, dict) and request.get('register') is True:
            file.unlink(missing_ok=True)
        elif file.exists():
            write_json(result, reply)
