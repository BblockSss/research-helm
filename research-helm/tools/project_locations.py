"""Check local Windows project-memory identities, independently of display titles and publications."""
from contextlib import contextmanager, ExitStack
import copy
import json
import os
from pathlib import Path
import re
import stat
from urllib.parse import unquote, quote

if __package__:
    from . import base_store, material_files
    from .file_lock import file_lock
else:
    import base_store, material_files
    from file_lock import file_lock

INDEX = 'local/project-folders.json'
PENDING = 'local/pending-project-location.json'
OLD_MATERIAL = '材料位于项目原路径，无法核对原件。请在相关文件中重新选择当前文件或文件夹。'
INVALID = '项目文件夹未通过核验。请右键项目标签，选择“重新定位项目文件夹”。'
STALE = '项目登记或文件夹已变化，请刷新后重新核对。'
CONFLICT = '该文件夹超出范围或已由其他项目使用。请选择舰桥同级的原项目文件夹。'
MISMATCH = '无法核对原项目身份。请找回原项目文件夹及其中的 project-memory 后重试。'
RECOVER = '上次定位尚未完成，请右键项目标签重新定位。'


def optional(path, default=None):
    try:
        return base_store.read(path)
    except FileNotFoundError:
        return default


def bindings(root):
    data = optional(root/INDEX, {'version': 1, 'projects': {}})
    if data.get('version') != 1 or not isinstance(data.get('projects'), dict):
        raise ValueError(INVALID)
    return data


def part(name):
    if (not isinstance(name, str) or not name or name.endswith(('.', ' ')) or
            re.search(r'[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]', name) or Path(name).is_reserved()):
        raise ValueError(CONFLICT)
    return name


def inside(parent, relative, *, folder=False):
    rel = Path(relative)
    if rel.anchor or not rel.parts:
        raise ValueError(CONFLICT)
    path = parent
    for i, name in enumerate(rel.parts):
        path /= part(name)
        info = path.lstat()
        if (getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT or
                not (stat.S_ISDIR if folder or i+1 < len(rel.parts) else stat.S_ISREG)(info.st_mode)):
            raise ValueError(CONFLICT)
    if not info.st_ino:
        raise ValueError(INVALID)
    return path, f'{info.st_dev:x}:{info.st_ino:x}'


def names(entry):
    return (entry['directory'], *entry.get('previous_directories', []))


def aliases(registry):
    moves = {}
    for entry in [*registry.get('projects', []), *(t['entry'] for t in registry.get('project_trash', []))]:
        for old in entry.get('previous_directories', []):
            moves[part(old).casefold()] = part(entry['directory'])
    return moves


def redirect(value, moves):
    if not moves or not isinstance(value, str):
        return value
    first, sep, suffix = value.partition('/')
    target = moves.get(first.casefold())
    return target + sep + suffix if target else value


def project_paths(data, registry):
    """Project current paths into a disposable view. Receipts and base snapshots stay immutable."""
    moves = aliases(registry)
    if not moves:
        return
    for item in data.get('projects', []):
        for key in ('directory', 'state_path', 'history_path', 'overview_path'):
            if key in item:
                item[key] = redirect(item[key], moves)
        entry = next((e for e in registry['projects'] if e['directory'] == item['directory']), {})
        if entry.get('previous_directories'):
            item['previous_directories'] = entry['previous_directories']
            # The builder attaches derived history after collecting live paths.
            if 'research_history' in item:
                item['research_history'] = item.pop('research_history')
        else:
            item.pop('previous_directories', None)
    for source in data.get('sources', []):
        move_source(source, moves)


def move_source(source, moves):
    if moves and source and not source.get('manual'):
        source['path'] = redirect(source['path'], moves)
        for key in ('href', 'tracking_href'):
            url = source.get(key, '')
            if url.startswith('../'):
                old, sep, tail = url[3:].partition('/')
                if new := moves.get(unquote(old).casefold()):
                    source[key] = '../' + quote(new) + sep + tail
    return source


def metadata(root, entry):
    if 'base_id' in entry:
        catalog = base_store.read(base_store.folder(root, entry['base_id'])/'catalog.json')
        info = catalog['project']
        if info['root_id'] != entry['base_id'] or info['directory'] not in names(entry):
            raise ValueError(INVALID)
        return info, catalog['sources']
    if Path(entry.get('overview','')).parent.name.casefold() != 'project-memory':
        return None, []
    try:
        cache = optional(root/'data/research.json', {})
    except json.JSONDecodeError:
        cache = {}
    info = next((p for p in cache.get('projects', []) if p['directory'] == entry['directory']), None)
    if info:
        return info, cache['sources']
    return None, []


def memory(info, entry):
    # Custom old layouts with no registered project-memory keep the legacy checks.
    if info:
        state = Path(info['state_path'])
        if state.anchor or not state.parts or '..' in state.parts or state.parts[0] not in names(entry):
            raise ValueError(INVALID)
        relative = Path(*state.parts[1:]).parent
    else:
        relative = Path(entry.get('overview', '')).parent
    if relative.name.casefold() == 'project-memory':
        return relative
    return None


def evidence(root, entry, info, sources, directory, tail, *, manual=False):
    """No recursive lookup. A pinned original outweighs copied names and matching bytes."""
    project = info['root_id']
    state = Path(*Path(info['state_path']).parts[1:])
    state_file, key = inside(directory, state)
    inside(directory, Path(*Path(info['history_path']).parts[1:]))
    links = material_files.read_index(root).data['links']
    state_sources = [s for s in sources if Path(s['path']) in [Path(name)/state for name in names(entry)]]
    original = False
    for source in state_sources:
        link = links.get(material_files.tracking_ref(source))
        if link and not link.get('tracking_only'):
            if link['file'] == key and Path(link['requested']) == root.parent/entry['directory']/state:
                original = True
            elif not manual or material_files.by_id(root, link['file']):
                raise ValueError(MISMATCH)
    marker = False
    for path, field in ((tail/'INITIALIZATION.json', 'project_id'), (entry.get('overview'), 'project')):
        if not path:
            continue
        try:
            record = base_store.read(inside(directory, path)[0])
        except FileNotFoundError:
            continue
        ident = record.get(field)
        if field == 'project' and isinstance(ident, dict):
            ident = ident.get('root_id')
        if ident != project:
            raise ValueError(MISMATCH)
        marker = True
    # Confirming a picker selection cannot turn a copied marker into proof.
    if original:
        return True
    if not marker or not state_sources:
        return False
    checksum = base_store.digest(state_file.read_bytes())
    return any(s.get('recorded_sha256') == checksum for s in state_sources)


def observe(root, entry, info, directory):
    tail = memory(info, entry)
    parent, _ = inside(root.parent, part(directory), folder=True)
    if parent.resolve() == root.resolve() or parent.resolve().parent != root.parent.resolve() or not tail:
        raise ValueError(CONFLICT)
    _, key = inside(parent, tail, folder=True)
    return dict(directory=directory, memory=tail.as_posix(), identity=key)


def publication_info(directory, entry, tail, project):
    path, _ = inside(directory, entry['overview'])
    info = base_store.read(path)['project']
    if not project or info['root_id'] != project:
        raise ValueError(MISMATCH)
    for key in ('state_path', 'history_path'):
        relative = Path(info[key])
        if key == 'state_path' and relative.parent != tail:
            raise ValueError(MISMATCH)
        inside(directory, relative)
    return info


def check(root, entry, *, pins=None, enrolling=False):
    if os.name != 'nt':
        return
    if (root/PENDING).exists():
        raise ValueError(RECOVER)
    try:
        info, sources = metadata(root, entry)
        if pins is None:
            pins = bindings(root)['projects']
        pin = pins.get(info['root_id']) if info else None
        if not pin and not memory(info, entry):
            return
        current = observe(root, entry, info, entry['directory'])
        if pin:
            if current != pin:
                raise ValueError(INVALID)
        elif info:
            if not evidence(root, entry, info, sources, root.parent/entry['directory'], Path(current['memory'])):
                raise ValueError(INVALID)
        else:
            # A newly initialized legacy project can precede its first cache.
            parent = root.parent/entry['directory']
            marker = base_store.read(inside(parent, Path(current['memory'])/'INITIALIZATION.json')[0])
            publication = base_store.read(inside(parent, entry['overview'])[0])
            if not marker.get('project_id') or marker['project_id'] != publication['project']['root_id']:
                raise ValueError(INVALID)
        verified = None
        if entry.get('overview') and 'base_id' not in entry:
            # Legacy task handoff consumes the live publication, not just its cache.
            ident = info['root_id'] if info else marker['project_id']
            verified = publication_info(root.parent/entry['directory'], entry, Path(current['memory']), ident)
        elif entry.get('overview'):
            try:
                inside(root.parent/entry['directory'], entry['overview'])
            except FileNotFoundError:
                pass  # A snapshot can outlive its optional publication.
        if enrolling and info and not pin:
            pins[info['root_id']] = current
        return verified
    except (OSError, IndexError, TypeError, KeyError, ValueError) as exc:
        raise ValueError(INVALID) from exc


def check_all(root, registry, *, register=False):
    if os.name != 'nt':
        return
    claimed = set()
    projects = set()
    for entry in registry['projects']:
        folders = {part(name).casefold() for name in names(entry)}
        if claimed & folders or root.name.casefold() in folders or entry.get('base_id') in projects:
            raise ValueError(CONFLICT)
        claimed.update(folders)
        if entry.get('base_id'):
            projects.add(entry['base_id'])
    if not register:
        pins = bindings(root)['projects']
        for entry in registry['projects']:
            check(root, entry, pins=pins)
        return
    with file_lock(root/'local/project-folders.lock'):
        data = bindings(root)
        before = copy.deepcopy(data)
        for entry in registry['projects']:
            check(root, entry, pins=data['projects'], enrolling=True)
        if before != data:
            base_store.write(root/INDEX, base_store.encode(data))


def verify_project(root, ident, registry=None):
    registry = registry if registry is not None else optional(root/'data/projects.json', {})
    matches = [entry for entry in registry.get('projects', []) if entry.get('base_id') == ident]
    if len(matches) > 1:
        raise ValueError(CONFLICT)
    if matches:
        check(root, matches[0])
        return matches[0]
    if any(entry.get('base_id') for entry in registry.get('projects', [])):
        raise ValueError(STALE)
    return None


def previous_path(root, path, moves):
    if not moves:
        return False
    path = Path(os.path.abspath(path))
    if not path.is_relative_to(root.parent):
        return False
    parts = path.relative_to(root.parent).parts
    return bool(parts and parts[0].casefold() in moves)


def guard_path(root, path, *, folder=False, link=None):
    """A verified file ID does not override a detached project root."""
    if os.name != 'nt' or not path:
        return
    path = Path(os.path.abspath(path))
    if path.is_relative_to(root) or not path.is_relative_to(root.parent):
        return
    registry = optional(root/'data/projects.json', {})
    if previous_path(root, path, aliases(registry)):
        # An old spelling is usable only as an input to a matching ID lookup.
        # Check its output separately, with no exemption for the old location.
        if folder or not link or link.get('requested') != os.path.normcase(str(path)):
            raise ValueError(OLD_MATERIAL)
        return True
    for entry in registry.get('projects', []):
        if path.is_relative_to(root.parent/entry['directory']):
            check(root, entry)
            break


def startup(root):
    """Initialize proven entries individually. A missing project must never lock out the repair UI."""
    if os.name != 'nt':
        return
    try:
        registry = optional(root/'data/projects.json', {})
        with file_lock(root/'local/project-folders.lock'):
            data = bindings(root)
            old = copy.deepcopy(data)
            for entry in registry.get('projects', []):
                try:
                    check(root, entry, pins=data['projects'], enrolling=True)
                except (ValueError, OSError):
                    continue
            if data != old and registry == optional(root/'data/projects.json', {}):
                base_store.write(root/INDEX, base_store.encode(data))
    except (OSError, ValueError, KeyError, TypeError):
        pass


def candidate(root, pin):
    if not pin:
        return None
    try:
        found = material_files.by_id(root, pin['identity'], directory=True)
        if found:
            tail = Path(pin['memory'])
            parent = found.parents[len(tail.parts)-1]
            if parent.parent == root.parent and parent/tail == found and parent != root:
                return parent
    except (OSError, ValueError, IndexError):
        pass
    return None


def choose(root, en):
    from file_location import configure_tk
    configure_tk()
    import tkinter as tk
    from tkinter import filedialog
    window = tk.Tk()
    try:
        window.withdraw()
        window.attributes('-topmost', True)
        result = filedialog.askdirectory(parent=window, initialdir=str(root.parent), mustexist=True,
            title=('Cannot verify the previous location. Select the original project folder next to Research Helm'
                   if en else '原位置无法核验。请选择与舰桥同级的原项目文件夹'))
        return Path(result) if result else None
    finally:
        window.destroy()


def confirm(old, new, project, en, same):
    import ctypes
    text = (f'Project ID   {project}\n\nPrevious folder\n{old}\n\nSelected folder\n{new}\n\n' +
            ('' if same else 'The original folder ID could not be verified. Check the project carefully.\n') +
            'Use this folder? This will not move or rename any files.' if en else
            f'项目编号   {project}\n\n原位置\n{old}\n\n新位置\n{new}\n\n' +
            ('' if same else '未能核对原文件夹编号，请仔细确认项目身份。\n') +
            '确认关联到这个文件夹吗？不会移动或重命名任何文件。')
    return ctypes.windll.user32.MessageBoxW(None, text,
        'Locate Project Folder' if en else '重新定位项目文件夹', 0x40000 | 0x100 | 0x34) == 6


def folder_stamp(path):
    try:
        info = path.lstat()
        return (info.st_dev, info.st_ino, getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)
    except FileNotFoundError:
        return None


def validate_target(root, registry, entry, info, sources, pins, target):
    if target.parent != root.parent or target == root or not target.is_absolute():
        raise ValueError(CONFLICT)
    seen = [*registry['projects'], *(row['entry'] for row in registry.get('project_trash', []))]
    if any(target.name.casefold() in [n.casefold() for n in names(other)] for other in seen if other is not entry):
        raise ValueError(CONFLICT)
    pin = observe(root, entry, info, target.name)
    ident = info['root_id']
    original = pins.get(ident)
    if any(other['identity'] == pin['identity'] for key, other in pins.items() if key != ident):
        raise ValueError(CONFLICT)
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]{0,119}', ident):
        raise ValueError(INVALID)
    if original and original['identity'] == pin['identity']:
        # Same physical memory. Updated documents don't invalidate it, but a mismatched
        # publication must never be imported or used as a new task's project context.
        inside(target, Path(*Path(info['state_path']).parts[1:]))
        inside(target, Path(*Path(info['history_path']).parts[1:]))
        if entry.get('overview'):
            try:
                publication_info(target, entry, Path(pin['memory']), ident)
            except FileNotFoundError:
                if 'base_id' not in entry:
                    raise
    elif (original and material_files.by_id(root, original['identity'], directory=True) or
          not evidence(root, entry, info, sources, target, Path(pin['memory']), manual=True)):
        raise ValueError(MISMATCH)
    return pin


def changes(root, build, registry, entry, pins, ident, new):
    # Update only live paths. Never reimport a publication, adopt pending edits, or
    # enroll a replacement material as a side effect of changing a directory.
    page = build.OUTPUT.read_bytes().decode('utf-8')
    data = build.page_data(page)
    old = entry['directory']
    if not any(p['root_id'] == ident and p['directory'] == old for p in data['projects']):
        raise ValueError(STALE)
    updated = copy.deepcopy(registry)
    row = updated['projects'][registry['projects'].index(entry)]
    row['directory'] = new['directory']
    previous = [name for name in names(entry) if name != new['directory']]
    if previous:
        row['previous_directories'] = previous
    else:
        row.pop('previous_directories', None)
    pins['projects'][ident] = new
    result = {root/INDEX: base_store.encode(pins)}
    if old == new['directory']:
        return result
    result[build.REGISTRY] = (json.dumps(updated, ensure_ascii=False, indent=2)+'\n').encode()
    # Only advance the requested spelling of published sources, keeping the
    # volume/file ID, manual links and read authorization unchanged.
    index = material_files.read_index(root).data
    published = {material_files.tracking_ref(s) for s in data['sources']}
    for item in data['projects']:
        for change in item.get('research_changes', []):
            if change['field'] == '@source' and change['present']:
                published.add(material_files.tracking_ref(change['value']))
    altered = False
    for ref, link in index['links'].items():
        path = Path(link['requested'])
        if ref in published and ref.startswith('source:') and path.is_relative_to(root.parent/old):
            current = root.parent/new['directory']/path.relative_to(root.parent/old)
            link['requested'] = os.path.normcase(str(current))
            key = link['file']
            if Path(index['files'][key]) == path and material_files.identity(current) == key:
                index['files'][key] = str(root.parent/new['directory']/Path(index['files'][key]).relative_to(root.parent/old))
            altered = True
    if altered:
        result[root/'data/material-files.json'] = base_store.encode(index)
    if 'base_layouts' not in data:
        cache = base_store.read(build.CACHE)
        project_paths(cache, updated)
        result[build.CACHE] = (json.dumps(cache, ensure_ascii=False, indent=2)+'\n').encode()
    project_paths(data, updated)
    path, raw = build.source_sync_output(data)
    result[path] = raw
    match = re.search(r'<script\b[^>]*id=["\x27]research-data["\x27][^>]*>(.*?)</script>', page, re.S)
    result[build.OUTPUT] = (page[:match.start(1)] + build.script_json(data) + page[match.end(1):]).encode()
    return result


def raw(path):
    try:
        return path.read_bytes()
    except FileNotFoundError:
        return None


def digest(value):
    return base_store.digest(value) if value is not None else None


def recover(root, build):
    # The last write is the commit point. Only touch known targets with the
    # expected before/after hashes. Never replay an action from a browser queue.
    journal = root/PENDING
    plan = optional(journal)
    if not plan:
        return
    targets = {p.relative_to(root).as_posix(): p for p in
               (root/INDEX, build.REGISTRY, root/'data/material-files.json', build.CACHE,
                root/'local/source-sync.json', build.OUTPUT)}
    rows = plan['files']
    for row in rows:
        path = targets[row['name']]
        if digest(raw(path)) not in (row['before'], row['after']):
            raise ValueError(RECOVER)
    committed = all(digest(raw(targets[row['name']])) == row['after'] for row in rows)
    if not committed:
        for row in reversed(rows):
            path = targets[row['name']]
            if digest(raw(path)) == row['before']:
                continue
            if row['before'] is None:
                path.unlink()
            else:
                original = row['content'].encode()
                if digest(original) != row['before']:
                    raise ValueError(RECOVER)
                base_store.write(path, original)
    journal.unlink()


def commit(root, build, outputs, deadline):
    import time
    rows = []
    for path, value in outputs.items():
        before = raw(path)
        if before != value:
            rows.append(dict(name=path.relative_to(root).as_posix(), before=digest(before),
                             after=digest(value), content=before.decode() if before is not None and path != build.OUTPUT else None))
    if not rows:
        return
    journal = root/PENDING
    base_store.write(journal, base_store.encode(dict(version=1, files=rows)))
    try:
        for row in rows:
            path = root/row['name']
            if time.monotonic() >= deadline - 2 or digest(raw(path)) != row['before']:
                raise ValueError(STALE)
            base_store.write(path, outputs[path])
    except Exception:
        recover(root, build)
        raise
    journal.unlink()


def locate(root, request, builder=None, live=lambda: True):
    from project_trash import check_idle, builder_for
    from file_lock import overview_write_lock
    if os.name != 'nt':
        raise ValueError(INVALID)
    build = builder or builder_for(root)
    ident = request['project_id']
    en = request.get('en') is True
    logs = root/'interactions'

    @contextmanager
    def locked():
        with ExitStack() as stack:
            expires = stack.enter_context(overview_write_lock(root))
            for path in (logs/'.queue.lock', root/'local/project-folders.lock', root/'local/material-files.lock'):
                stack.enter_context(file_lock(path))
            yield expires

    if (root/PENDING).exists():
        with locked():
            recover(root, build)
        return {'status': 'recovered'}
    registry = base_store.read(build.REGISTRY)
    pins = bindings(root)
    page = build.page_data(build.OUTPUT.read_text(encoding='utf-8'))
    legacy = [p for p in page['projects'] if p['root_id'] == ident]
    if len(legacy) != 1 or legacy[0]['directory'] != request['directory']:
        raise ValueError(STALE)
    matches = [e for e in registry['projects'] if e.get('base_id', ident) == ident and e['directory'] == request['directory']]
    if len(matches) != 1:
        raise ValueError(STALE)
    entry, = matches
    info, sources = metadata(root, entry)
    if not info or info['root_id'] != ident or not memory(info, entry):
        raise ValueError(MISMATCH)
    old = root.parent/part(entry['directory'])
    if old == root or any(other is not entry and (other.get('base_id') == ident or
                          old.name.casefold() in [n.casefold() for n in names(other)])
                          for other in [*registry['projects'], *(row['entry'] for row in registry.get('project_trash', []))]):
        raise ValueError(CONFLICT)
    original = pins['projects'].get(ident)

    previous_id = original and original['identity']

    def ready():
        if (not live() or registry != base_store.read(build.REGISTRY) or pins != bindings(root)
                or optional(logs/'workbench-state.json', {}).get('revision', 0) != request.get('workspace_revision', 0)
                or any((root/'local'/f'pending-{kind}.json').exists() for kind in ('project-trash', 'program-update'))
                or (root/PENDING).exists()):
            raise ValueError(STALE)
        if 'base_id' in entry and base_store.current(root, ident)[1]['revision'] != request.get('revision'):
            raise ValueError(STALE)
        check_idle(root, ident, old.name)

    ready()
    if original:
        try:
            check(root, entry)
        except ValueError:
            pass
        else:
            return {'status': 'verified'}
    target = candidate(root, original)
    if not target and not original:
        try:
            check(root, entry)
            target = old
        except ValueError:
            pass
    if not target:
        target = choose(root, en)
    if not target:
        return {'status': 'cancelled'}
    ready()
    proposal = validate_target(root, registry, entry, info, sources, pins['projects'], target)
    locations = folder_stamp(old), folder_stamp(target)
    if not confirm(old, target, ident, en, previous_id == proposal['identity']):
        return {'status': 'cancelled'}
    # No writer or queue lock is held while the user is deciding.
    with locked() as deadline:
        ready()
        outputs = changes(root, build, registry, entry, copy.deepcopy(pins), ident, proposal)
        ready()
        if (locations != (folder_stamp(old), folder_stamp(target)) or metadata(root, entry) != (info, sources) or
                validate_target(root, registry, entry, info, sources, pins['projects'], target) != proposal):
            raise ValueError(STALE)
        check_idle(root, ident, target.name)
        commit(root, build, outputs, deadline)
    return {'status': 'updated'}


def verify_context(root, project):
    for entry in optional(root/'data/projects.json', {}).get('projects', []):
        if (entry.get('base_id') == project.get('root_id') if entry.get('base_id')
                else project.get('directory') in names(entry)):
            check(root, entry)
            if project.get('directory') != entry['directory']:
                raise ValueError(STALE)
            return
