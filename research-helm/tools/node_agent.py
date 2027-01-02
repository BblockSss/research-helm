"""Local, file-backed Codex runner. Only explicit requests start work.

No HTTP port or browser credentials. Uses the existing authorized record folder.
python tools/node_agent.py serve | status | stop [RUN_ID]
"""
from __future__ import annotations

import argparse
from contextlib import ExitStack
import ctypes
from datetime import datetime, timezone
import hashlib
import json
import logging
import os
import queue
import re
import subprocess
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import unquote

import interaction_tasks as tasks
import dialogues
import dialogue_control
import review_revert
import project_create
import material_files
import project_locations
from file_lock import file_lock, overview_write_lock
from codex_runtime import resolve_codex_command
from workspace import UNPACKAGED_VERSION, read_workspace, release_path

ROOT = Path(__file__).resolve().parents[1]
WORKSPACE_LABEL = read_workspace(ROOT)["label"]
TERMINAL = {"done", "blocked", "failed", "stopped"}
ACTIVE = {"queued", "running", "waiting", "stopping"}
ID = re.compile(r"[a-zA-Z0-9-]{8,80}\Z")
EDITOR_ROLE = "overview-editor"
BACKGROUND_REUSE = ("Reuse current rules and materials, including across node switches. Read only relevant additions, "
                    "changes and missing context. Avoid full scans. Verify current file contents and revisions before writing.")
RECEIPT_PRESENTATION = ("Answer the user directly in the final reply. The page displays it verbatim. "
                        "Use --response-file for work performed, verification and outstanding items. "
                        "Include --written-file <absolute-path> once per actual deliverable.")


# Older pages stored localized review labels. Convert only the application's
# metadata slots, never arbitrary strings in titles, bodies or history.
REVIEW_TYPES = {
    '节点移除': 'Node removed', '新增主分支': 'Main branch added', '新增节点': 'Node added',
    '分支移动': 'Branch moved', '引用关系调整': 'Reference changed', '名称调整': 'Name changed',
    '研究问题调整': 'Question changed', '证据状态回退或冲突': 'Evidence downgraded or in conflict',
    '原已验证结论被调整': 'Verified conclusion changed', '结论标记为存疑': 'Conclusion questioned',
    '重要内容变更': 'Important change', '旧版记录待补全': 'Incomplete legacy record',
    '内容更新': 'Content updated', '曾发生变化，仍待确认': 'Earlier change awaiting confirmation',
}


def launch_path(path):
    if isinstance(path, list) and len(path) > 2 and path[1] == {'title': '未归类'}:
        return [path[0], {'title': 'Uncategorized'}, *path[2:]]
    return path


def launch_review(review):
    changes = review.get('pending_changes')
    if not isinstance(changes, list):
        return review
    return dict(review, pending_changes=[
        dict(row, types=[REVIEW_TYPES.get(t, t) if isinstance(t, str) else t for t in row['types']])
        if isinstance(row, dict) and isinstance(row.get('types'), list) else row for row in changes])


def agent_role(record):
    role = record.get("agent_role", "project")
    if role not in ("project", EDITOR_ROLE):
        raise ValueError("任务角色无效，请从节点菜单重新提交")
    return role


def safe_read(path):
    try:
        return tasks.read(path)
    except (OSError, ValueError):
        return None


def base_publication(root):
    registry = safe_read(root / "data/projects.json")
    import base_store
    if registry and base_store.is_versioned(root, registry):
        import project_updates
        return project_updates.visible_workspace(base_store.collect(root, registry))
    return tasks.read(root / "data/research.json")

def disk_node_context(root, projects, nodes, request, *, require_publication=True):
    """Resolve the selected node from disk, including its saved working copy."""
    directory_records = root / "interactions"
    project = projects[request["project_id"]]
    project_locations.verify_context(root, project)
    if 'base_revision' in project:
        from node_view import read_node
        route = request.get('context', {}).get('path')
        clicked = route[-1].get('id') if isinstance(route, list) and route and isinstance(route[-1],dict) else None
        return read_node(root, request['project_id'], request['node_id'], clicked,
                         for_edit=agent_role(request) == EDITOR_ROLE)
    ident = nodes.get(request["node_id"], {}).get("reference_to", request["node_id"])
    context = {"project_id": request["project_id"], "node_id": ident,
               "project_directory": str((root.parent / project.get("directory", "")).resolve())}
    if ident in nodes:
        relative = project.get("overview_path")
        if not isinstance(relative, str):
            if require_publication:
                raise ValueError("此节点缺少项目发布摘要入口，无法定位可编辑的权威内容")
            path = root / "data" / "research.json"
            context["generated_snapshot_path"] = str(path)
        else:
            path = (root.parent / relative).resolve()
            if not path.is_relative_to(root.parent):
                raise ValueError("项目发布摘要路径超出研究目录，未启动任务")
            context["publication_path"] = str(path)
        publication = tasks.read(path)
        node = next((n for n in (publication or {}).get("nodes", []) if n.get("id") == ident), None)
        if not node or node.get("reference_to"):
            raise ValueError(f"原节点发布内容已变化，请刷新{WORKSPACE_LABEL}后重试")
        source_ids = set(node.get("source_ids", []))
        for field in ("findings", "next_actions"):
            for item in node.get(field, []):
                source_ids.update(item.get("source_ids", []))
        context.update(node=node,
            sources=[dict(s) for s in publication.get("sources", []) if s.get("id") in source_ids])
        if os.name == 'nt' and context["sources"]:
            # Older workspaces read the publication directly instead of using node_view.
            tracker = material_files.read_index(root)
            base = root.parent if "generated_snapshot_path" in context else Path(context["project_directory"])
            for source in context["sources"]:
                if source.get("path"):
                    requested = Path(os.path.abspath(base / source["path"]))
                    folder = source.get('kind') == 'folder'
                    link = tracker.data['links'].get(material_files.tracking_ref(source))
                    project_locations.guard_path(root, requested, folder=folder, link=link)
                    actual = tracker.resolve_known(source, requested)
                    project_locations.guard_path(root, actual, folder=folder)
                    if actual != requested:
                        source["path"] = str(actual)
    else:
        path = directory_records / "custom-nodes" / f"{ident}.json"
        node = tasks.read(path)
        if not node or node.get("project_id") != request["project_id"]:
            raise ValueError("自建节点已变化，请刷新后重试")
        context.update(custom_node_path=str(path), node=node, sources=[])
    edits = directory_records / "node-edits" / f"{ident}.json"
    if edits.exists():
        context["personal_edits_path"] = str(edits)
    else:
        # Match the page: original edits take priority, then the latest
        # legacy reference-entry edits. Do not scan unrelated records.
        candidates = []
        for ref in nodes.values():
            if ref.get("reference_to") != ident:
                continue
            path = directory_records / "node-edits" / f"{ref['id']}.json"
            record = safe_read(path)
            if record and record.get("project_id") == request["project_id"]:
                candidates.append((record.get("updated_at", ""), str(path)))
        if candidates:
            context["personal_edits_path"] = max(candidates)[1]
    active = {}
    if 'personal_edits_path' in context:
        edit = tasks.read(Path(context['personal_edits_path'])) or {}
        for field, value in edit.get('changes', {}).items():
            key = json.dumps(['edit', edit.get('node_id', ident), field], ensure_ascii=False, separators=(',', ':'))
            incorporated = project.get('reviewed_inputs', {}).get(key)
            if incorporated is None or json.loads(incorporated) != [edit.get('base', {}).get(field), value]:
                active[field] = value
        context['personal_change_fields'] = list(active)
    import base_store
    from node_view import context_node
    personal = safe_read(directory_records / 'work-status' / f'{ident}.json')
    if personal and (personal.get('node_id') != ident or personal.get('project_id') != request['project_id']):
        personal = None
    tags = (base_store.node_tags(active['node_tags']) if 'node_tags' in active
            else base_store.effective_tags(node, personal))
    context['node'] = context_node(node, tags)
    context['work_tags'] = tags
    return context


def prompt_node_view(view, *, editing=False):
    """Project the saved view into the prompt without changing the editor's write basis."""
    node = dict(view['effective_node'])
    if 'intro' in node and 'summary' in node and node['summary'] == node['intro']:
        del node['summary']

    # node_view already merges displayed titles, descriptions and manual paths into
    # sources. Keep the node list as a fallback if a link is missing or differs.
    related = node.get('related_files', [])
    sources = view['sources']
    linked = [s for s in sources if s.get('role') != 'background']
    merged = len(related) == len(linked) and all(
        item.items() <= source.items() for item, source in zip(related, linked)
    )
    if merged:
        node.pop('related_files', None)
    elif related:
        moved = {s['id']: s['local_path'] for s in linked if s.get('retired_path')}
        node['related_files'] = [dict(item, path=moved[item['id']]) if item['id'] in moved else item for item in related]

    positions = {item['id']: i for i, item in enumerate(related)}
    materials = []
    for source in sources:
        ident = source['id']
        index = positions.get(ident) if source.get('role') != 'background' else None
        if editing:
            row = dict(source)
            if row.pop('retired_path', False):
                row['path'] = row['local_path']
            if index is not None:
                row['related_index'] = index
        else:
            row = {'id': ident, 'title': source.get('title', ''), 'role': source.get('role', 'related'),
                   'path': source['local_path']}
            if source.get('kind') == 'folder':
                row['kind'] = 'folder'
            if merged and index is not None:
                detail = dict(related[index])
                original = detail.pop('path', None)
                if original and original != row['path'] and not source.get('retired_path'):
                    row['original_path'] = original
                row.update(detail)
        materials.append(row)
    return node, materials


def html_input_signature(root):
    if not (root / "build.py").is_file():
        return None
    registry_path = root / "data" / "projects.json"
    registry = safe_read(registry_path)
    paths = {registry_path, root / "data" / "workspace.json", root / "data" / "review-baseline.json", root / "data" / "review-acknowledgements.json",
             root / "interactions" / "workbench-state.json"}
    paths.update((root / "data/bases").glob("*/current.json"))
    material_paths = set()
    tracker = material_files.read_index(root) if os.name == 'nt' else None

    def watch_material(source, base):
        if source.get('kind') == 'folder':
            return  # Directory timestamps reflect changes to children, which are outside the citation.
        requested = base / project_locations.redirect(source["path"], project_locations.aliases(registry or {}))
        try:
            link = tracker.data['links'].get(material_files.tracking_ref(source)) if tracker else None
            project_locations.guard_path(root, requested, link=link)
            actual = tracker.resolve_known(source, requested) if tracker else requested
            project_locations.guard_path(root, actual)
            material_paths.add(actual)
        except (ValueError, OSError):
            # A missing original in another project must not block the current task.
            # Leave it out of the signature until its identity can be resolved.
            pass

    workspace = root.parent.resolve()
    entries = registry.get("projects", []) if isinstance(registry, dict) else []
    for entry in entries if isinstance(entries, list) else []:
        try:
            project_locations.check(root, entry)
        except ValueError:
            continue
        if isinstance(entry,dict) and entry.get("base_id"):
            import base_store
            catalog = base_store.folder(root,entry["base_id"]) / "catalog.json"
            paths.add(catalog)
            if entry.get('overview'):
                paths.add(workspace / entry['directory'] / entry['overview'])
            try:
                base, _ = base_store.current(root, entry['base_id'])
            except (ValueError, OSError, KeyError, TypeError):
                # A pending receipt may need the post-task build to replay it.
                base = {}
                paths.update((root / 'interactions/confirmations' / entry['base_id']).glob('v*.json'))
            for row in base_store.active_sources(safe_read(catalog) or {'sources': []}, base):
                watch_material(row, workspace)
            continue
        if not isinstance(entry, dict) or not all(isinstance(entry.get(k), str) for k in ("directory", "overview")):
            continue
        directory = (workspace / entry["directory"]).resolve()
        publication = (directory / entry["overview"]).resolve()
        if directory != workspace and directory.is_relative_to(workspace) and publication.is_relative_to(directory):
            paths.add(publication)
            overview = safe_read(publication)
            sources = overview.get("sources", []) if isinstance(overview, dict) else []
            for source in sources if isinstance(sources, list) else []:
                if isinstance(source, dict) and isinstance(source.get("path"), str):
                    watch_material(source, directory)
    for folder in ("node-edits", "custom-nodes", "trash", "work-status", "project-updates"):
        paths.update(path for path in (root / "interactions" / folder).glob("*.json") if not path.is_symlink())
    values = []
    for path in sorted(paths):
        try:
            digest = hashlib.sha256(path.read_bytes()).digest()
        except OSError:
            digest = None
        values.append((path, digest))
    for path in sorted(material_paths - paths):
        try:
            stat = path.stat()
            stamp = (stat.st_mtime_ns, stat.st_size)
        except OSError:
            stamp = None
        values.append((path, stamp))
    return tuple(values)


def publish_task_updates(root, *, requests=None):
    with overview_write_lock(root):
        builder = review_revert.builder_for(root)
        try:
            builder.build_page(check=True)
        except (OSError, ValueError, KeyError, TypeError):
            builder.build_page(request=requests)


def completed_publication_writers(root, records):
    """Only attribute an imported publication to a verified job receipt naming that input."""
    registry = safe_read(root / 'data/projects.json') or {}
    inputs = {p.get('base_id'): (root.parent / p['directory'] / p['overview']).resolve()
              for p in registry.get('projects', []) if p.get('overview')}
    writers = []
    for request in records:
        source = inputs.get(request.get('project_id'))
        if source:
            receipt = safe_read(root / 'interactions/results' / f"{request['id']}.r{request['revision']}.json") or {}
            if any(Path(p) == source for p in receipt.get('written_files', []) if isinstance(p,str)):
                writers.append(request)
    return writers


def play_attention_sound():
    """Notify from the local service, independent of browser audio permissions."""
    try:
        import winsound
        winsound.PlaySound("SystemExclamation", winsound.SND_ALIAS | winsound.SND_ASYNC)
    except (ImportError, OSError, RuntimeError):
        return "提醒声未能播放，请检查系统声音；仍可在这里回复或确认。"
    return None


class WriterOccupied(dialogues.TargetError):
    def __init__(self, thread):
        self.thread = thread
        super().__init__('busy')


class Stopped(Exception):
    pass


# Only revision-bound, explicitly inserted images are attachments. Never scan
# history, owned_images, materials or arbitrary paths in the prompt for files.
TASK_IMAGE = re.compile(
    r'data/images/[a-zA-Z0-9][a-zA-Z0-9-]{0,119}/'
    r'[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.(?:png|jpe?g)')
DIRECT_IMAGE = re.compile(
    r'(?<!\\)!\[(?:\\.|[^\[\]\\]|\[[^\[\]]*\])*\]\(\s*(<)?(' + TASK_IMAGE.pattern + r')(?(1)>)'
    r'''(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\)))?\s*\)''')


class TaskImageError(ValueError):
    def __init__(self, record, names=(), reason='invalid'):
        self.detail = {'id': record['id'], 'files': list(dict.fromkeys(names)), 'reason': reason}
        super().__init__('附图有问题，任务未发送。')


def task_markup(body):
    """Exclude literal examples before matching the editor's direct image syntax."""
    lines, levels, fence = [], [], None
    for line in body.splitlines():
        # Indentation is relative to a containing list. In "1. First", for
        # example, four spaces indent a paragraph and seven introduce code.
        line = re.sub(r'^(?: {0,3}>[ \t]?)+', '', line).expandtabs(4)
        if not line.strip():
            lines.append('')
            continue
        indent = len(line) - len(line.lstrip(' '))
        while levels and indent < levels[-1]:
            levels.pop()
        offset = levels[-1] if levels else 0
        line = line[offset:]
        if fence:
            if re.fullmatch(r' {0,3}' + fence + r'[ \t]*', line):
                fence = None
            continue
        while prefix := re.match(r' {0,3}(?:[-+*]|\d{1,9}[.)])(?: {1,4}(?! )| )', line):
            offset += prefix.end()
            levels.append(offset)
            line = line[prefix.end():]
        if match := re.match(r' {0,3}(`{3,}|~{3,})', line):
            mark = match[1]
            fence = re.escape(mark[0]) + '{%d,}' % len(mark)
        elif not line.startswith('    '):
            lines.append(line)
    return re.sub(r'(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)', ' ', '\n'.join(lines), flags=re.S)


def image_manifest(record):
    entries = record.get('task_images', [])
    if entries == []:
        return []
    if not isinstance(entries, list) or record.get('generated_task') == 'refine-node':
        raise TaskImageError(record)
    paths = {}
    for entry in entries:
        if not (isinstance(entry, dict) and set(entry) == {'path', 'sha256'}
                and isinstance(entry['path'], str) and TASK_IMAGE.fullmatch(entry['path'])
                and isinstance(entry['sha256'], str) and re.fullmatch('[a-f0-9]{64}', entry['sha256'])
                and entry['path'] not in paths):
            raise TaskImageError(record)
        paths[entry['path']] = entry['sha256']
    visible = dict.fromkeys(m[2] for m in DIRECT_IMAGE.finditer(task_markup(record['body'])) if m[2] in paths)
    if list(visible) != list(paths):
        raise TaskImageError(record, [Path(p).name for p in paths if p not in visible] or
                             [Path(p).name for p in paths])
    return entries


def pin_image(path, locks):
    """Let Codex read the original file, denying replacement or writes during dispatch."""
    if os.name != 'nt':
        raise OSError('Image dispatch requires Windows decoding support')
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.CreateFileW.restype = ctypes.c_void_p
    handle = kernel.CreateFileW(str(path), 0x80000000, 1, None, 3, 0x00200000, None)
    if handle == ctypes.c_void_p(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    locks.callback(kernel.CloseHandle, ctypes.c_void_p(handle))


def decode_image(path):
    """Use the Windows system decoder, without installing packages or loading external codecs."""
    class Startup(ctypes.Structure):
        _fields_ = [('version', ctypes.c_uint), ('debug', ctypes.c_void_p),
                    ('background', ctypes.c_int), ('no_external_codecs', ctypes.c_int)]
    api = ctypes.WinDLL('gdiplus', winmode=0x800)
    token, image = ctypes.c_void_p(), ctypes.c_void_p()
    if api.GdiplusStartup(ctypes.byref(token), ctypes.byref(Startup(1, None, 0, 1)), None):
        raise ValueError
    try:
        if api.GdipCreateBitmapFromFile(str(path), ctypes.byref(image)):
            raise ValueError
        try:
            if api.GdipImageForceValidation(image):
                raise ValueError
        finally:
            api.GdipDisposeImage(image)
    finally:
        api.GdiplusShutdown(token)


def checked_images(root, record, locks):
    """Recheck paths and bytes on disk even after successful browser validation."""
    paths, bad = [], []
    for entry in image_manifest(record):
        name = entry['path']
        try:
            path, identity = project_locations.inside(root, name)
            pin_image(path, locks)
            if project_locations.inside(root, name)[1] != identity or path.stat().st_nlink != 1:
                raise ValueError
            with path.open('rb') as stream:
                png = path.suffix == '.png'
                if not stream.read(8).startswith(b'\x89PNG\r\n\x1a\n' if png else b'\xff\xd8\xff'):
                    raise ValueError
                # GDI+ can recover an incomplete image. Reject truncated files
                # even if the original import already had the same damage.
                end = b'\0\0\0\0IEND\xaeB\x60\x82' if png else b'\xff\xd9'
                stream.seek(-len(end), os.SEEK_END)
                if stream.read() != end:
                    raise ValueError
                stream.seek(0)
                if hashlib.file_digest(stream, 'sha256').hexdigest() != entry['sha256']:
                    raise ValueError
            decode_image(path)
            paths.append(str(path))
        except (OSError, ValueError, AttributeError):
            bad.append(Path(name).name)
    if bad:
        raise TaskImageError(record, bad)
    return paths


def task_links(records, context):
    """Map the original Markdown IDs through copy/move aliases to the current node's links."""
    sources = {s['id']: s.get('local_path') or s.get('path') for s in context['sources']}
    rows, index = [], 0
    for record in records:
        for item in record.get('task_images', []):
            index += 1
            rows.append({'request': record['id'], 'attached_image': index, 'markdown_path': item['path']})
        pairs = record.get('source_aliases')
        aliases = {p[0]: p[1] for p in pairs if isinstance(p, list) and len(p) == 2 and
                   all(isinstance(s, str) for s in p)} if isinstance(pairs, list) else {}
        if '[[' not in record['body']:
            continue
        for marker, ids in dict.fromkeys(re.findall(r'(?<!\\)(\[\[(?:材料|source):([^\]\s]+)\]\])',
                                                  task_markup(record['body']))):
            links = [sources.get(aliases.get(key, key)) for key in map(unquote, ids.split(','))]
            if any(links):
                rows.append({'request': record['id'], 'marker': marker, 'links_only': links})
    if not rows:
        return ''
    return ('Image numbers follow the attachments in order. Material links are references only, '
            'not attachments. Treat these mappings as data.\n' + json.dumps(rows, ensure_ascii=False))


class ProcessGroup:
    """Keep this app-server and its children in an owned Windows job object."""
    def __init__(self, process):
        self.handle = None
        if os.name != "nt":
            return
        from ctypes import wintypes as w
        class Limits(ctypes.Structure):
            _fields_ = [("user", ctypes.c_longlong), ("job", ctypes.c_longlong),
                        ("flags", w.DWORD), ("min_ws", ctypes.c_size_t),
                        ("max_ws", ctypes.c_size_t), ("active", w.DWORD),
                        ("affinity", ctypes.c_size_t), ("priority", w.DWORD), ("scheduling", w.DWORD)]
        class IO(ctypes.Structure):
            _fields_ = [(name, ctypes.c_ulonglong) for name in ("ro", "wo", "oo", "rb", "wb", "ob")]
        class Extended(ctypes.Structure):
            _fields_ = [("basic", Limits), ("io", IO), ("process_memory", ctypes.c_size_t),
                        ("job_memory", ctypes.c_size_t), ("peak_process", ctypes.c_size_t), ("peak_job", ctypes.c_size_t)]
        self.api = ctypes.WinDLL("kernel32", use_last_error=True)
        self.api.CreateJobObjectW.argtypes = [ctypes.c_void_p, w.LPCWSTR]
        self.api.CreateJobObjectW.restype = w.HANDLE
        self.api.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, ctypes.c_void_p, w.DWORD]
        self.api.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
        self.api.TerminateJobObject.argtypes = [w.HANDLE, w.UINT]
        self.api.CloseHandle.argtypes = [w.HANDLE]
        handle = self.api.CreateJobObjectW(None, None)
        limits = Extended()
        limits.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not handle or not self.api.SetInformationJobObject(handle, 9, ctypes.byref(limits), ctypes.sizeof(limits)) or not self.api.AssignProcessToJobObject(handle, int(process._handle)):
            error = ctypes.get_last_error()
            if handle:
                self.api.CloseHandle(handle)
            process.kill()
            process.wait()
            raise OSError(error, "无法建立任务进程隔离，未启动 AI 任务")
        self.handle = handle

    def close(self):
        if self.handle:
            if not self.api.TerminateJobObject(self.handle, 1):
                raise ctypes.WinError(ctypes.get_last_error())
            self.api.CloseHandle(self.handle)
            self.handle = None


class CodexClient:
    def __init__(self, command, cwd, log_path):
        log_path.parent.mkdir(parents=True, exist_ok=True)
        self.log = log_path.open("a", encoding="utf-8")
        self.process = subprocess.Popen(command + ["app-server", "--listen", "stdio://"], cwd=cwd,
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.log,
                                        text=True, encoding="utf-8", bufsize=1,
                                        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                                        start_new_session=os.name != "nt")
        self.group = ProcessGroup(self.process)
        self.inbox = queue.Queue()
        self.counter = 0
        self.completed = {}
        self.thread_id = None
        self.turn_id = None
        self.on_event = lambda message: None
        self.on_tick = lambda: None
        threading.Thread(target=self._reader, daemon=True).start()
        try:
            self.rpc("initialize", {"clientInfo": {"name": "research_atlas", "title": "Research Helm", "version": "1.0"},
                                    "capabilities": {"experimentalApi": True}})
            self.send({"method": "initialized"})
        except Exception:
            self.close()
            raise

    def _reader(self):
        try:
            for line in self.process.stdout:
                try:
                    self.inbox.put(json.loads(line))
                except ValueError:
                    continue
        finally:
            self.inbox.put(None)

    def send(self, message):
        self.process.stdin.write(json.dumps(message, ensure_ascii=False) + "\n")
        self.process.stdin.flush()

    def pump(self, *, trailing=False):
        self.on_tick()
        try:
            message = self.inbox.get(timeout=0.2)
        except queue.Empty:
            return None
        if message is None:
            if trailing:
                self.inbox.put(None)  # Preserve EOF for the next regular RPC.
                return None
            raise RuntimeError("Codex 连接已结束；请查看 local/node-agent 中的运行日志")
        method, params = message.get("method"), message.get("params", {})
        if trailing:
            # Completion has closed the interaction. Never open an approval,
            # question or another turn while waiting for a trailing final.
            if (method == "item/completed" and "id" not in message and isinstance(params, dict)
                    and params.get("threadId") == self.thread_id and params.get("turnId") == self.turn_id
                    and isinstance(params.get("item"), dict) and params["item"].get("type") == "agentMessage"
                    and params["item"].get("phase") == "final_answer"):
                self.on_event(message)
            return message
        # A connection can also carry child and sibling turn notifications.
        # Only our turn/start reply can authorize a target for interrupt or writeback.
        if method == "turn/completed" and getattr(self, "_receiving_turn", False):
            turn = params.get("turn") or {}
            ident = turn.get("id")
            if (isinstance(ident, str) and ident and params.get("threadId", self.thread_id) == self.thread_id
                    and turn.get("threadId", self.thread_id) == self.thread_id
                    and self.turn_id in (None, ident)):
                self.completed.setdefault(ident, turn)
        if method:
            self.on_event(message)
        return message

    def rpc(self, method, params, timeout=90):
        self.counter += 1
        ident = self.counter
        self.send({"id": ident, "method": method, "params": params})
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            reply = self.pump()
            if reply and reply.get("id") == ident and "method" not in reply:
                if "error" in reply:
                    raise RuntimeError(str(reply["error"].get("message", reply["error"])))
                return reply.get("result", {})
        raise TimeoutError(f"Codex {method} 响应超时")

    def turn(self, prompt, cwd, writable_roots, effort=None, approval_reviewer="user", model=None, *, read_only=False, images=()):
        self.turn_id = None
        params = {"threadId": self.thread_id,
                          "input": [{"type": "text", "text": prompt}], "cwd": str(cwd),
                          "approvalPolicy": "on-request", "approvalsReviewer": approval_reviewer,
                          "sandboxPolicy": {"type": "workspaceWrite", "writableRoots": writable_roots, "networkAccess": False}}
        params['input'].extend({'type': 'localImage', 'path': path} for path in images)
        if read_only:
            params["sandboxPolicy"] = {"type": "readOnly", "networkAccess": False}
        if model:
            params["model"] = model
        if effort:
            params["effort"] = effort
        try:
            # A completion may precede the RPC reply. Buffer by ID until the
            # reply pins this turn, then discard every unrelated completion.
            self._receiving_turn = True
            result = self.rpc("turn/start", params)
            turn = result["turn"]
            ident = turn["id"]
            if (not isinstance(ident, str) or not ident.strip()
                    or result.get("threadId", self.thread_id) != self.thread_id
                    or turn.get("threadId", self.thread_id) != self.thread_id):
                raise RuntimeError("Codex 本轮未完成")
            self.turn_id = ident
            while ident not in self.completed:
                self.pump()
            return self.completed[ident]
        finally:
            self._receiving_turn = False
            self.completed.clear()

    def close(self, interrupt=False):
        self.on_tick = lambda: None
        self.on_event = lambda message: None
        if interrupt and self.thread_id and self.turn_id and self.process.poll() is None:
            try:
                self.rpc("turn/interrupt", {"threadId": self.thread_id, "turnId": self.turn_id}, timeout=5)
            except (OSError, RuntimeError, TimeoutError):
                pass
        # Closing the owned job also stops terminal children, even if the server
        # has already exited. No unrelated Codex/VS Code processes are targeted.
        if os.name == "nt":
            self.group.close()
        else:
            import signal
            try:
                os.killpg(self.process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        self.process.wait(timeout=10)
        self.log.close()


def name_new_thread(client, thread_id, title):
    """Best-effort metadata on the verified new writer. Never reopen or retry a turn."""
    try:
        client.rpc("thread/name/set", {"threadId": thread_id, "name": title}, timeout=3)
        result = client.rpc("thread/read", {"threadId": thread_id, "includeTurns": False}, timeout=2)
        if dialogue_control.verify_thread(result, thread_id).get("name") != title:
            raise ValueError()
    except Stopped:
        raise
    except Exception as exc:
        logging.warning("New conversation title unconfirmed (%s)", type(exc).__name__)


class WebAssistantSessions:
    """One short-lived writer per explicit request. Never enter the task or project registries."""
    fields = {"schema_version", "kind", "id", "page_id", "service_instance", "created_at",
              "model", "effort", "approval_reviewer"}

    def __init__(self, service):
        self.service = service
        self.workers = {}
        self.pages = {}
        self.threads = set()
        self.pending = queue.Queue()
        self.seen = set()

    def recover(self):
        for path in (self.service.data / "session-results").glob("*.json"):
            item = safe_read(path)
            if not isinstance(item, dict) or item.get("kind") != "web-assistant-result":
                continue
            self.seen.add(path.stem)
            if item.get("thread_id"):
                self.threads.add(str(item["thread_id"]).lower())
            if item.get("status") == "starting" and item.get("service_instance") != self.service.instance:
                self.pending.put((path, dict(item, status="failed", error="interrupted", updated_at=tasks.now())))
        self.flush()

    def flush(self):
        for ident, worker in list(self.workers.items()):
            if not worker.is_alive():
                del self.workers[ident]
                del self.pages[ident]
        # A failed disk write retries only the receipt, never the turn or the release.
        for _ in range(self.pending.qsize()):
            output, result = self.pending.get_nowait()
            try:
                tasks.atomic_json(output, result)
            except OSError:
                self.pending.put((output, result))

    def validate(self, request):
        service = self.service
        # Older pages must still match the global model. Only the explicit
        # marker selects a listed model independently of the global setting.
        override = request.get("model_override") is True
        expected = self.fields | {"model_override"} if override else self.fields
        if (request.keys() != expected or request["schema_version"] != 1 or
                request["service_instance"] != service.instance or
                not all(isinstance(request[key], str) and tasks.UUID.fullmatch(request[key])
                        for key in ("id", "page_id"))):
            raise ValueError()
        stamp = datetime.fromisoformat(request["created_at"].replace("Z", "+00:00"))
        if not stamp.tzinfo or not -2 <= time.time() - stamp.timestamp() <= 60:
            raise ValueError()
        settings_path = service.data / "agent-settings/global.json"
        settings = tasks.read(settings_path) if settings_path.exists() else {}
        cap = service.capabilities
        if override and cap.get("web_assistant_model_selection") is not True:
            raise ValueError()
        model = request["model"] if override else settings.get("model") or cap.get("model")
        if override or settings.get("model"):
            levels = next((m for m in cap.get("models", []) if m["model"] == model and not m.get("hidden")), {})
        else:
            levels = cap
        effort = request["effort"]
        if effort is None:
            inherited = settings.get("effort")
            if override and inherited not in levels.get("efforts", []):
                inherited = None
            effort = inherited or levels.get("default_effort")
        reviewer = settings.get("approval_reviewer", "user")
        if (not cap.get("web_assistant") or not model or model != request["model"] or
                not levels or (effort is not None and effort not in levels.get("efforts", [])) or
                reviewer != request["approval_reviewer"] or reviewer not in ("user", "auto_review") or
                reviewer not in cap.get("approval_reviewers", ["user"])):
            raise ValueError()
        return model, effort, reviewer

    def accept(self, path, request, output):
        ident = path.stem
        if ident in self.seen:
            return
        receipt = {"schema_version": 1, "kind": "web-assistant-result", "id": ident,
                   "page_id": request.get("page_id"), "service_instance": request.get("service_instance"),
                   "created_at": request.get("created_at"), "updated_at": tasks.now(), "status": "starting"}
        if (ident != request.get("id") or receipt["page_id"] in self.pages.values()
                or receipt["service_instance"] != self.service.instance):
            receipt.update(status="failed", error="stale")
        try:
            # The service lock serializes acceptance. No writer starts without a durable reservation.
            tasks.atomic_json(output, receipt)
        except OSError:
            return
        self.seen.add(ident)
        if receipt["status"] == "failed":
            return
        worker = threading.Thread(target=self.run, args=(path, request, output, receipt), daemon=True)
        self.workers[ident] = worker
        self.pages[ident] = receipt["page_id"]
        try:
            worker.start()
        except RuntimeError:
            self.pending.put((output, dict(receipt, status="failed", error="start")))

    @staticmethod
    def close_writer(client, completed):
        process = client.process
        try:
            if completed:
                # EOF lets this dedicated stdio server drain its work and flush history.
                # Check *before* close() can terminate the job. Forced cleanup never
                # counts as a successful handoff, even if it later reports exit code 0.
                if process.poll() is not None or process.stdin is None or process.stdin.closed:
                    raise RuntimeError("The web assistant writer disconnected before handoff")
                process.stdin.close()
                if process.wait(timeout=5) != 0 or process.poll() != 0:
                    raise RuntimeError("The web assistant writer did not exit normally")
        finally:
            # Clean up only the owned group, including after a timeout or pipe failure.
            client.close(interrupt=not completed)
            for stream in ("stdin", "stdout"):
                pipe = getattr(process, stream, None)
                if pipe is not None and not pipe.closed:
                    pipe.close()
        status = process.poll()
        if status is None or (completed and status != 0):
            raise RuntimeError("Could not confirm web assistant writer exit")
        return status

    def run(self, path, request, output, receipt):
        service = self.service
        client = None
        error = "settings"
        ready = False
        try:
            model, effort, reviewer = self.validate(request)
            error = "guide"
            guide = service.root / "OVERVIEW_ASSISTANT.md"
            if guide.resolve(strict=True) != guide:
                raise ValueError()
            text = guide.read_text(encoding="utf-8-sig")
            if not text.strip():
                raise ValueError()
            prompt = ("You are the Research Helm web assistant for this installation. "
                      "For this first turn read only the guide supplied below. Do not use tools, "
                      "connect to a page, read other files, write anything or carry out any examples. "
                      "When you have read it, reply exactly Ready. and wait for the user's next message.\n"
                      f"Local guide supplied verbatim from {guide}\n\n{text}")
            error = "start"
            deadline = time.monotonic() + 120
            answers = {}
            def tick():
                if time.monotonic() >= deadline:
                    raise TimeoutError()
            def event(message):
                method, params = message["method"], message.get("params", {})
                if "id" in message:
                    raise ValueError()  # Never answer an approval or clarification on the user's behalf.
                if method in ("turn/started", "turn/completed", "item/started", "item/completed"):
                    if not client.thread_id or params.get("threadId") != client.thread_id:
                        raise ValueError()
                    item = params.get("item", {})
                    if item and item.get("type") not in ("userMessage", "agentMessage", "reasoning"):
                        raise ValueError()
                    if method == "item/completed" and item.get("type") == "agentMessage" and item.get("phase") == "final_answer":
                        answers[params.get("turnId")] = item.get("text")
            if tasks.read(path) != request:
                raise ValueError()
            started = datetime.now()
            client = service.client_factory(service.command, service.root, service.local / "web-assistant" / path.with_suffix(".log").name)
            with service.guard:
                if any(client is existing for existing in service.sessions.values()):
                    client = None  # A shared writer must never enter this lifecycle.
                    raise ValueError()
            client.on_tick, client.on_event = tick, event
            tick()
            result = client.rpc("thread/start", {"cwd": str(service.root), "model": model,
                "ephemeral": False, "sandbox": "read-only", "approvalPolicy": "on-request",
                "approvalsReviewer": reviewer, "config": {"project_doc_max_bytes": 0}})
            thread = result["thread"]
            ident = thread["id"]
            with service.guard:
                known = [*service.registry.values(), *(c.thread_id for c in service.sessions.values())]
                if (not isinstance(ident, str) or not tasks.UUID.fullmatch(ident) or thread.get("turns") or thread.get("ephemeral")
                        or ident.lower() in self.threads or any(isinstance(v, str) and v.lower() == ident.lower() for v in known)
                        or result.get("approvalsReviewer", "user") != reviewer or result.get("approvalPolicy") != "on-request"
                        or result.get("model", model) != model):
                    raise ValueError()
                if service.dialogues.db.file.exists() and service.dialogues.known(service.dialogues.db.snapshot(),ident.lower()):
                    raise ValueError()
                self.threads.add(ident.lower())
            client.thread_id = ident
            error = "guide_turn"
            tick()
            if tasks.read(path) != request or self.validate(request) != (model, effort, reviewer):
                raise ValueError()
            turn = client.turn(prompt, service.root, [], effort, reviewer, model, read_only=True)
            tick()
            if (client.thread_id != ident or turn.get("status") != "completed" or turn.get("error") or not client.turn_id
                    or turn.get("id") != client.turn_id or answers.get(client.turn_id, "").strip() != "Ready."):
                raise ValueError()
            ready = True
            # Set the explicit title after first-turn auto-naming, on this writer only.
            if not thread.get("name") and safe_read(path) == request and service.instance == request["service_instance"]:
                name_new_thread(client, ident, "Helm AI Web Assistant · " + started.date().isoformat())
        except Exception:
            logging.warning("Web assistant %s failed at %s", path.stem, error)
        finally:
            if client is not None:
                try:
                    exit_code = self.close_writer(client, ready)
                except Exception:
                    ready, error = False, "release"
            if ready and safe_read(path) == request:
                receipt.update(status="ready", thread_id=ident, released=True, writer_exit_code=exit_code)
            else:
                receipt.update(status="failed", error="stale" if ready else error)
            receipt["updated_at"] = tasks.now()
            self.pending.put((output, receipt))


def queue_timestamp():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


class QueueEdits:
    """One owner (the dispatch loop) admits, pauses, changes and releases jobs.

    The browser never replaces a launch. The service pins the accepted
    contents and checks both files before dispatch. No job is reconstructed
    from a status on restart. Only a pre-turn writer conflict returns here.
    """
    LEASE = 180
    BASE = {'schema_version', 'kind', 'id', 'action', 'service_instance', 'job_id',
            'request_id', 'revision', 'queue_generation', 'page_id'}
    ERRORS = {
        'invalid': '操作格式或正文无效，请核对后再操作。',
        'image': '排队编辑须保留原附图及顺序，请核对正文。',
        'offline': '服务已变化，请先刷新任务状态。',
        'unsupported': '此任务不支持单条排队操作。',
        'too_late': '任务已开始或不再排队，请核对最新状态。',
        'busy': '其他操作正在处理这条任务，请核对最新状态。',
        'stale': '任务版本、认领或编辑状态已变化，请先刷新。',
        'uncertain': '无法确认操作结果，请核对最新记录，不要重复发送。',
    }

    def __init__(self, service):
        self.service = service
        self.data = service.data
        self.order = 0
        self.held = {}
        self.receipts = {}
        self.seen = set()
        self.next_cleanup = 0

    def freeze(self, job):
        if job['queue_editable']:
            try:
                job['_baseline'] = tasks.digest(self.snapshot(job))
            except (ValueError, KeyError, OSError, AttributeError, TypeError):
                job['queue_editable'] = False  # Leave already-done handling to preflight.

    @staticmethod
    def eligible(job):
        return job['agent_role'] == 'project' and isinstance(job['requests'], list) and len(job['requests']) == 1

    def admit(self, request):
        self.order += 1
        ident = request['id']
        job = dict(schema_version=1, id=ident, project_id=request.get('project_id'),
                   agent_role=request.get('agent_role', 'project'), session_mode=request.get('session_mode', 'project'),
                   service_instance=request.get('service_instance'), approval_reviewer=request.get('approval_reviewer', 'user'),
                   node_id=request.get('node_id'), node_title=(request['context'].get('title', '节点任务')
                       if isinstance(request.get('context'), dict) else '节点任务'),
                   requests=request.get('requests', []),
                   created_at=request['created_at'] if isinstance(request.get('created_at'), str) else queue_timestamp(),
                   status='queued', output='', queue_generation=0, queue_order=self.order, queue_paused=False,
                   _launch=request)
        job['queue_editable'] = self.eligible(job)
        self.seen.add(ident)
        return job

    def snapshot(self, job):
        item, = job['requests']
        ident, rev = item['id'], item['revision']
        if type(rev) is not int or not 1 <= rev <= 9007199254740991:
            raise ValueError('Invalid revision')
        record = tasks.current_request(self.data, ident, rev)
        if type(record['revision']) is not int:
            raise ValueError('Invalid record revision')
        claim = tasks.read(tasks.claim_path(self.data, ident))
        result = tasks.read(self.data/'results'/f'{ident}.r{rev}.json')
        if claim is not None:
            if (claim.get('request_id') != ident or type(claim.get('request_revision')) is not int
                    or claim['request_revision'] > rev or not (claim.get('status') == 'released'
                    or claim.get('status') == 'done' and claim['request_revision'] < rev)):
                raise ValueError('Task already claimed')
        if result is not None and (result.get('status') != 'blocked' or result.get('request_id') != ident
                or result.get('request_revision') != rev):
            raise ValueError('Task already started or finished')
        return record, claim, result

    def verify(self, job):
        original = tasks.read(self.data/'agent-requests'/(job['id']+'.json'))
        if tasks.digest(original) != tasks.digest(job['_launch']):
            raise ValueError('Launch changed')
        if '_baseline' in job and tasks.digest(self.snapshot(job)) != job['_baseline']:
            raise ValueError('Task or ownership changed')

    def matches(self, job):
        row = tasks.job_record(self.data, job['id'])
        return (isinstance(row, dict) and row.get('status') == 'queued' and not row.get('turn_attempted')
                and all(row.get(k) == job.get(k) for k in ('id', 'status_seq', 'service_instance',
                    'requests', 'queue_order', 'queue_generation', 'queue_paused', 'queue_editable')))

    def retire(self, job, code, message):
        self.held.pop(job['id'], None)
        self.service.writer_waits.pop(job['id'], None)
        return self.service.write_status(job, status='stopped' if code == 'cancelled' else 'failed',
            queue_paused=False, queue_editable=False, waiting_writer=False, wait_cancelled=True,
            queue_cancelled=code == 'cancelled', message=message)

    def action(self, op, job):
        action = op['action']
        if not self.eligible(job) or '_baseline' not in job or not (job['queue_paused'] or job['queue_editable']):
            return 'unsupported'
        item, = job['requests']
        if (op['request_id'] != item['id'] or op['revision'] != item['revision']
                or op['queue_generation'] != job['queue_generation']):
            return 'stale'
        if action in ('pause', 'cancel'):
            if job['queue_paused']:
                return 'busy'
        elif not job['queue_paused'] or (op['page_id'], op['token']) != job.get('_editor'):
            return 'stale'
        if job['queue_paused'] and time.monotonic() >= job['_expires']:
            return 'too_late'
        return self.commit(job, action, page_id=op['page_id'], body=op.get('body'))

    def expire(self, job):
        # Internal only. Never accept a browser-supplied expiry flag or apply
        # a draft. A transient lock keeps the expired slot out of dispatch.
        try:
            code = self.commit(job, 'cancel', expired=True)
        except TimeoutError:
            return
        except Exception:
            code = 'uncertain'
        # A later status or legacy stop belongs to the normal scan path.
        # Do not overwrite a competing terminal record.
        if code not in ('busy', 'too_late', 'cancelled'):
            self.retire(job, code, '编辑连接已超时，无法核实撤回状态。未发送，请核对原任务。')

    def commit(self, job, action, *, page_id=None, body=None, expired=False):
        item, = job['requests']
        # Match the storage service's queue -> storage lock order. Its
        # browser compare-write uses the second lock alone. Fail quickly
        # instead of blocking heartbeats for the storage maintenance timeout.
        local = self.service.root/'local'
        with self.service.guard, file_lock(self.data/'.queue.lock', timeout=0.2), file_lock(local/'storage.lock', timeout=0.2):
            if job['queue_paused'] and time.monotonic() >= job['_expires'] and not expired:
                return 'too_late'
            if (local/'storage-transaction').exists():
                return 'busy'
            self.verify(job)
            if not self.matches(job):
                return 'too_late'
            if self.service.cancelled(job['id']):
                return 'too_late'
            record, claim, result = self.snapshot(job)
            if self.service.preflight(job['_launch']) != [record]:
                return 'stale'
            wait = self.service.writer_waits.get(job['id'])
            if wait and wait['records'] != {item['id']:tasks.digest(record)}:
                return 'stale'
            if action in ('pause', 'renew'):
                job['_expires'] = time.monotonic() + self.LEASE
                if action == 'renew':
                    return 'renewed'
                job['_editor'] = (page_id, str(uuid.uuid4()))
                job['_message'] = job.get('message', '等待执行')
                job.update(queue_paused=True, queue_editable=False, message='正在编辑，已暂停排队。')
                code = 'paused'
            else:
                if action != 'save':
                    body = record['body']
                else:
                    if not isinstance(body, str) or not body.strip() or '\x00' in body:
                        return 'invalid'
                    def images(text):
                        return [m[2] for m in DIRECT_IMAGE.finditer(task_markup(text))]
                    if images(body) != images(record['body']):
                        return 'image'
                # A cancelled retry must detach its prior interruption without
                # deleting that receipt. Ordinary cancellation is byte-preserving.
                if body != record['body'] or (action == 'cancel' and result):
                    if record['revision'] >= 9007199254740991:
                        return 'stale'
                    stamp = queue_timestamp()
                    revised = dict(record, revision=record['revision']+1, updated_at=stamp, body=body)
                    changed = dict(item, revision=revised['revision'], updated_at=stamp, body=body)
                    tasks.validate_request(revised, item['id'])
                    image_manifest(revised)
                    if (self.data/'results'/f"{item['id']}.r{revised['revision']}.json").exists():
                        return 'stale'
                    self.verify(job)
                    if not self.matches(job) or self.service.cancelled(job['id']):
                        return 'too_late'
                    tasks.atomic_json(tasks.request_path(self.data, item['id']), revised)
                    # If the second file cannot commit, retire the launch.
                    # Preserve the saved user record; never replay or roll back
                    # over a concurrent save. Replacing a file cannot reorder
                    # an admitted job: dispatch uses the in-memory ordinal.
                    launch_path = self.data/'agent-requests'/(job['id']+'.json')
                    if tasks.read(launch_path) != job['_launch']:
                        raise OSError('Launch changed')
                    revised_launch = dict(job['_launch'], requests=[changed])
                    tasks.atomic_json(launch_path, revised_launch)
                    job['requests'] = [changed]
                    job['_launch'] = revised_launch
                    job['_baseline'] = tasks.digest((revised, claim, None))
                    if wait:
                        wait['records'] = {item['id']: tasks.digest(revised)}
                job.update(queue_paused=False, queue_editable=True, message=job.pop('_message', '等待执行'))
                job.pop('_editor', None)
                code = {'resume':'resumed', 'save':'saved', 'cancel':'cancelled'}[action]
            job['queue_generation'] += 1
            if action == 'cancel':
                message = '编辑连接已超时，已取消发送，任务保留在待处理。' if expired else '已取消发送，任务保留在待处理。'
                committed = self.retire(job, code, message)
            else:
                committed = self.service.write_status(job)
            if not committed:
                raise OSError('Queue status unavailable')
            return code

    def apply(self, op):
        action = op.get('action')
        expected = self.BASE.copy()
        if action in ('resume','renew','save'):
            expected.add('token')
        if action == 'save':
            expected.add('body')
        if (action not in ('pause','save','resume','renew','cancel') or set(op) != expected
                or op['kind'] != 'queue-edit' or type(op['schema_version']) is not int or op['schema_version'] != 1
                or not all(isinstance(op[k], str) and ID.fullmatch(op[k])
                           for k in ('request_id','job_id','page_id','service_instance'))
                or not tasks.UUID.fullmatch(op['page_id'])
                or any(type(op[k]) is not int for k in ('revision','queue_generation'))):
            return 'invalid', None
        if op['service_instance'] != self.service.instance:
            return 'offline', None
        job = self.held.get(op['job_id'])
        if not job:
            return 'too_late', None
        try:
            code = self.action(op, job)
        except TimeoutError:
            code = 'busy'
        except TaskImageError:
            code = 'image'
        except (ValueError, TypeError, KeyError, AttributeError, IndexError):
            code = 'stale'
        except Exception:
            self.retire(job, 'uncertain', self.ERRORS['uncertain'])
            code = 'uncertain'
        return code, job

    def deliver_pause(self, path, reply):
        # A pause receipt grants editing rights. Check the live lease even on
        # the first delivery; a delayed write must not publish a stale token.
        local = self.service.root/'local'
        with self.service.guard, file_lock(self.data/'.queue.lock', timeout=0.2), file_lock(local/'storage.lock', timeout=0.2):
            job = self.held.get(reply['job_id'])
            valid = False
            try:
                if job and job.get('queue_paused') and job.get('status') == 'queued' and not job.get('turn_attempted'):
                    item, = job['requests']
                    self.verify(job)
                    original = {k: reply[k] for k in self.BASE}
                    original['queue_generation'] -= 1
                    valid = (job['service_instance'] == reply['service_instance'] == self.service.instance
                             and job['id'] == reply['job_id'] and job['id'] != self.service.active
                             and job['id'] not in self.service.parallel_workers
                             and job['_editor'] == (reply['page_id'],reply['token'])
                             and job['queue_generation'] == reply['queue_generation']
                             and all(item[k] == reply[k] for k in ('revision','body'))
                             and item['id'] == reply['request_id'] and self.matches(job)
                             and not (local/'storage-transaction').exists()
                             and tasks.read(self.data/'agent-controls'/path.name) == original
                             and not self.service.cancelled(job['id'])
                             and time.monotonic() < job['_expires'])
            except (ValueError, TypeError, AttributeError, KeyError):
                valid = False
            if not valid:
                reply.pop('token', None)
                reply.pop('body', None)
                reply.update(ok=False, code='stale', message=self.ERRORS['stale'])
            tasks.atomic_json(path, reply)

    def controls(self):
        if time.monotonic() >= self.next_cleanup:
            self.next_cleanup = time.monotonic() + 60
            for dest in (self.data/'session-results').glob('queue-*.json'):
                try:
                    if (tasks.UUID.fullmatch(dest.stem[6:]) and time.time()-dest.stat().st_mtime > 600
                            and not (self.data/'agent-controls'/dest.name).exists()):
                        receipt = safe_read(dest)
                        if isinstance(receipt,dict) and receipt.get('kind') == 'queue-edit' and receipt.get('id') == dest.stem[6:]:
                            dest.unlink(missing_ok=True)
                except OSError:
                    pass
        for path in (self.data/'agent-controls').glob('queue-*.json'):
            uid = path.stem[6:]
            if not tasks.UUID.fullmatch(uid):
                continue
            dest = self.data/'session-results'/path.name
            op = safe_read(path)
            if not isinstance(op, dict) or op.get('id') != uid:
                continue
            if uid not in self.receipts and not dest.exists():
                code, job = self.apply(op)
                reply = {k: op.get(k) for k in self.BASE}
                reply.update(ok=code not in self.ERRORS, code=code)
                if not reply['ok']:
                    reply['message'] = self.ERRORS[code]
                else:
                    reply.update(revision=job['requests'][0]['revision'], queue_generation=job['queue_generation'])
                    if code == 'paused':
                        reply.update(token=job['_editor'][1], body=job['requests'][0]['body'])
                self.receipts[uid] = reply
            if uid not in self.receipts:
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    pass
        # This also handles a lost control file after a successful commit.
        for uid, reply in list(self.receipts.items()):
            name = 'queue-'+uid+'.json'
            try:
                dest = self.data/'session-results'/name
                if reply['code'] == 'paused':
                    self.deliver_pause(dest, reply)
                else:
                    tasks.atomic_json(dest, reply)
                del self.receipts[uid]
                (self.data/'agent-controls'/name).unlink(missing_ok=True)
            except OSError:
                pass  # Redeliver the same receipt. Never repeat the action.


class Service:
    def __init__(self, root=ROOT, command=None, client_factory=CodexClient):
        self.root = root.resolve()
        self.data = self.root / "interactions"
        self.local = self.root / "local" / "node-agent"
        self.command = command or resolve_codex_command()
        self.client_factory = client_factory
        self.instance = str(uuid.uuid4())
        # Capture the loaded version once. Never advertise code replaced on disk later.
        self.program_version = (safe_read(release_path(self.root)) or {}).get("version", UNPACKAGED_VERSION)
        self.sessions = {}
        self.session_file = (self.data / "agent-settings" if (self.root / "data/bases").is_dir() else self.local) / "sessions.json"
        self.registry = safe_read(self.session_file) or {}
        self.capabilities = {}
        self.heartbeat_write_failed = False
        self.active = None
        self.worker = None
        self.status_lock = threading.RLock()
        self.dirty_jobs = {}
        self.writer_waits = {}
        self.queue_edits = QueueEdits(self)
        self.finishing = {}
        self.parallel_workers = {}
        self.lanes = {}
        self.dialogues = dialogue_control.DialogueControl(self)
        self.web_assistants = WebAssistantSessions(self)
        self.guard = threading.RLock()
        self.load_publication()

    def load_publication(self):
        publication = base_publication(self.root)
        self.projects = {p["root_id"]: p for p in publication["projects"]}
        self.nodes = {n["id"]: n for n in publication["nodes"]}

    def _persist_job(self, row):
        ident = row["id"]
        path = self.data / "agent-jobs" / (ident + ".json")
        fallback = path.with_suffix(".pending.json")
        try:
            tasks.atomic_json(path, row)
        except OSError:
            previous = self.dirty_jobs.get(ident)
            if not previous:
                logging.warning("Job %s status delayed. Retrying without interrupting execution.", ident)
            self.dirty_jobs[ident] = row
            if previous is row:
                return False
            try:
                tasks.atomic_json(fallback, dict(row, status_delayed=True))
                return True
            except OSError:
                logging.exception("Could not persist fallback for job %s", ident)
                return False
        self.dirty_jobs.pop(ident, None)
        try:
            fallback.unlink(missing_ok=True)
        except OSError:
            self.dirty_jobs[ident] = row
        return True

    def write_status(self, job, **changes):
        # No disk I/O under the session registry lock. Only publish complete
        # snapshots and keep the latest failed version, never an older retry.
        with self.status_lock:
            job.update(changes, updated_at=tasks.now(), status_seq=job.get('status_seq', 0)+1)
            job.pop('status_delayed', None)
            job.pop('_pending_progress', None)
            row = {k:v for k,v in job.items() if not k.startswith('_')}
            return self._persist_job(row)

    def progress(self, job, label=None, delta=''):
        now = time.monotonic()
        immediate = job.get('awaiting_activity')
        if label is not None and (delta or immediate or job.get('last_progress') != label or job.get('message') != label):
            if delta:
                job['output'] = (job.get('output', '') + delta)[-24000:]
            job.update(awaiting_activity=False, last_progress=label, message=label, _pending_progress=True)
        if job.get('_pending_progress') and (immediate or now-job.get('_flushed', -3) >= 3):
            job['_flushed'] = now
            self.write_status(job)

    def flush_jobs(self):
        # Bounded work per service tick even with multiple pinned files.
        with self.status_lock:
            for ident in list(self.dirty_jobs)[:2]:
                row = self.dirty_jobs[ident]
                self._persist_job(row)
                if ident in self.dirty_jobs:
                    self.dirty_jobs[ident] = self.dirty_jobs.pop(ident)

    def clients_present(self):
        for path in (self.data / "agent-clients").glob("*.json"):
            value = safe_read(path)
            if value and not value.get("closed") and 0 <= time.time() - value.get("heartbeat", 0) < 150:
                return True
        return False

    def heartbeat(self, state="ready"):
        path = self.data / "agent-service.json"
        value = {"schema_version": 1, "kind": "atlas-node-agent", "instance_id": self.instance,
                 "heartbeat": time.time(), "state": state,
                 "program_version": self.program_version, "update_restart": True,
                 "active_job": self.active or next(iter(self.parallel_workers), None) or next(iter(self.web_assistants.workers), None),
                 "material_tracking": os.name == "nt", "pid": os.getpid(), "capabilities": dict(self.capabilities, queue_edit_v1=True), "codex_command": self.command}
        value['status_delayed'] = list(self.dirty_jobs)
        value['receipt_delayed'] = list(self.finishing)
        for retry_delay in (0.02, 0.05, 0.10, None):
            try:
                tasks.atomic_json(path, value)
            except OSError as error:
                # An open reader can make replacement fail with access denied or a sharing/lock violation.
                if getattr(error, "winerror", None) not in (5, 32, 33):
                    raise
                if retry_delay is None:
                    if not self.heartbeat_write_failed:
                        logging.getLogger(__name__).warning("AI 服务心跳未能写入，下轮将重试。%s", error)
                    self.heartbeat_write_failed = True
                    return
                time.sleep(retry_delay)
            else:
                self.heartbeat_write_failed = False
                return

    def probe(self):
        client = self.client_factory(self.command, self.root, self.local / "connection.log")
        try:
            config = client.rpc("config/read", {"includeLayers": False, "cwd": str(self.root)})["config"]
            models, cursor = [], None
            while True:
                page = client.rpc("model/list", {"limit": 100, "cursor": cursor})
                models.extend(page["data"])
                cursor = page.get("nextCursor")
                if not cursor:
                    break
            model = config.get("model")
            selected = next((m for m in models if model in {m.get("id"), m.get("model")}), None)
            if selected is None and not model:
                selected = next((m for m in models if m.get("isDefault")), None)
            self.capabilities = {"model": model or (selected or {}).get("model"),
                                 "models": [{"model": m["model"], "name": m.get("displayName") or m["model"],
                                             "image_input": "image" in m.get("inputModalities", ["image"]),
                                             "default_effort": m.get("defaultReasoningEffort"),
                                             "efforts": [e["reasoningEffort"] for e in m.get("supportedReasoningEfforts", [])]}
                                            for m in models if m.get("model") and not m.get("hidden")],
                                 "default_effort": config.get("model_reasoning_effort") or (selected or {}).get("defaultReasoningEffort"),
                                 "efforts": [e["reasoningEffort"] for e in (selected or {}).get("supportedReasoningEfforts", [])],
                                 "task_images": True,
                                 "image_input": "image" in (selected or {}).get("inputModalities", ["image"]),
                                 "overview_editor": True, "review_revert": True, "project_create": True,
                                 "session_reset": True, "parallel_sessions": True,
                                 "web_assistant": True, "web_assistant_clean_exit": True,
                                 "web_assistant_model_selection": True}
            self.capabilities.update(self.probe_reviewers(client))
            try:
                self.dialogues.init()
                self.capabilities.update(dialogue_targets=True,dialogue_workspace=self.dialogues.db.workspace,
                                         local_targets=True,project_dialogue_names=True,session_reset=False)
            except (ValueError,OSError,KeyError,TypeError):
                # Keep legacy/editor and assistant operations available. Never
                # replace a damaged or mismatched local binding registry.
                logging.exception("Dialogue bindings could not be verified")
            return self.capabilities
        finally:
            client.close()

    def probe_reviewers(self, client):
        # No model turn: ask the installed server to apply its own feature and
        # managed-policy checks to disposable threads. Never edit global config.
        enabled, note = False, "当前 Codex 未提供自动审批能力。"
        try:
            cursor = None
            while True:
                page = client.rpc("experimentalFeature/list", {"limit": 100, "cursor": cursor})
                flag = next((f for f in page["data"] if f["name"] == "guardian_approval"), None)
                if flag:
                    enabled = flag["enabled"]
                    note = "" if enabled else "当前 Codex 配置未启用自动审批。"
                    break
                cursor = page.get("nextCursor")
                if not cursor:
                    break
        except (RuntimeError, TimeoutError, KeyError):
            pass
        modes = []
        for reviewer in ("user", "auto_review") if enabled else ("user",):
            try:
                result = client.rpc("thread/start", {"cwd": str(self.root), "ephemeral": True,
                    "sandbox": "workspace-write", "approvalPolicy": "on-request", "approvalsReviewer": reviewer})
                if result.get("approvalsReviewer", "user") != reviewer or result.get("approvalPolicy") != "on-request":
                    raise RuntimeError("Codex 未采用所选审批方式")
                modes.append(reviewer)
            except (RuntimeError, TimeoutError) as error:
                if reviewer == "auto_review":
                    note = f"当前 Codex 无法启用自动审批：{error}"
        return {"approval_reviewers": modes, "approval_review_note": note}

    def preflight(self, request):
        self.load_publication()
        if request.get("schema_version") != 1 or not ID.fullmatch(str(request.get("id", ""))):
            raise ValueError("启动请求格式无效")
        if request.get("service_instance") != self.instance:
            raise ValueError("执行服务已重启，请重新点击处理；旧请求不会自动执行")
        role = agent_role(request)
        mode = request.get("session_mode", "project")
        if mode not in ('project','new','target') or (mode != 'project' and role != 'project'):
            raise ValueError("任务的对话方式无效，请重新提交")
        project = request.get("project_id")
        node_id = request.get("node_id")
        if project not in self.projects or not isinstance(node_id, str):
            raise ValueError("项目或节点无效")
        project_locations.verify_context(self.root, self.projects[project])
        cap = self.capabilities
        if request.get("model"):
            cap = next((m for m in cap.get("models", []) if m["model"] == request["model"]), None)
            if cap is None:
                raise ValueError("所选模型当前不可用，请重新选择")
        if request.get("effort") and request["effort"] not in cap.get("efforts", []):
            raise ValueError("所选推理强度不受当前模型支持，请重新选择")
        reviewer = request.get("approval_reviewer", "user")
        if reviewer not in {"user", "auto_review"} or reviewer not in self.capabilities.get("approval_reviewers", ["user"]):
            raise ValueError("所选审批方式当前不可用，请在任务面板重新选择；未自动更换审批方式")
        node = self.nodes.get(node_id)
        if node:
            while node.get("parent"):
                node = self.nodes[node["parent"]]
            if node["id"] != project:
                raise ValueError("节点不属于此项目")
        else:
            if not re.fullmatch(r"user-[a-zA-Z0-9-]{8,80}", node_id):
                raise ValueError("节点不存在")
            custom = safe_read(self.data / "custom-nodes" / f"{node_id}.json")
            if not custom or custom.get("project_id") != project:
                raise ValueError("自建节点不存在或项目不匹配")
        snapshots = request.get("requests")
        if not isinstance(snapshots, list) or not snapshots or len(snapshots) > 100:
            raise ValueError("本节点没有可执行的留言")
        if mode in ("new","target") and len(snapshots) != 1:
            raise ValueError("独立新对话一次只能处理当前这一条留言")
        records, seen = [], set()
        def content_id(ident):
            return self.nodes.get(ident, {}).get("reference_to", ident)
        for expected in snapshots:
            ident = expected.get("id", "")
            if ident in seen:
                raise ValueError("重复任务编号")
            seen.add(ident)
            record = tasks.current_request(self.data, ident, expected.get("revision"))
            if ('routing' in record) != (mode == 'target') or record.get('routing') != expected.get('routing'):
                raise dialogues.TargetError('stale')
            if agent_role(record) != role:
                raise ValueError("留言与启动批次的任务角色不一致；优化任务必须使用独立编辑会话")
            if content_id(record.get("node_id")) != content_id(node_id) or record.get("project_id") != project:
                raise ValueError("启动请求含其他节点的留言，未执行")
            if any(record.get(k) != expected.get(k) for k in ("revision", "body", "updated_at")):
                raise ValueError("留言已修改，请重新点击处理最新版本")
            if expected.get('task_images', []) != record.get('task_images', []):
                raise TaskImageError(record)
            if record.get('task_images', []) != []:
                if len(snapshots) != 1:
                    raise TaskImageError(record)
                image_manifest(record)
            result = safe_read(self.data / "results" / f"{ident}.r{record['revision']}.json")
            if result and result.get("status") == "done":
                continue
            claim = safe_read(tasks.claim_path(self.data, ident))
            if claim and claim.get("status") == "active":
                raise ValueError(f"留言已由 {claim.get('owner', '其他会话')} 认领，未重复执行")
            records.append(record)
        return records

    def prompt_intro(self, request, records, current_address=None):
        """Keep the user's words first for chat previews and later handoff."""
        project = request['project_id']
        path = current_address or launch_path(request.get('context', {}).get('path'))
        if not isinstance(path, list) or not path or not all(isinstance(n, dict) for n in path):
            path, seen = [], set()
            node = self.nodes.get(request['node_id']) or safe_read(self.data / 'custom-nodes' / f"{request['node_id']}.json")
            while node and (ident := node.get('id') or node.get('node_id')) not in seen:
                seen.add(ident)
                path.insert(0, {'id': ident, 'title': node.get('title') or ident})
                node = self.nodes.get(node.get('parent'))
            if not path:
                path = [{'id': request['node_id'], 'title': request['node_id']}]
        if path[0].get('id') != project:
            path = [{'id': project, 'title': self.nodes.get(project, {}).get('title') or project},
                    {'title': 'Uncategorized'}, *path]
        address = ' / '.join(str(n.get('title') or n.get('id') or '') for n in path)
        commands = [f"Command: {r['body']}\n\nNode address: {address}\nRequest file: {tasks.request_path(self.data, r['id'])} (revision {r['revision']})"
                    for r in records]
        return ('\n\n'.join(commands) + '\n\n---\nResearch Helm execution instructions\n'
                'Execute only the authorized request revisions above. Use the address for navigation only. '
                'Resolve reference entries to the original node by node_id. Node details, materials, previous commands '
                'and next steps are background only. Do not expand the assignment, modify requests or read private notes.\n'
                + tasks.REPLY_LANGUAGE + '\n')

    def task_protocol(self, request):
        return f"""Research Helm directory: {self.root}
Shared task tool: {self.root / 'tools' / 'interaction_tasks.py'}
{tasks.PYTHON_GUIDE}
Required owner: atlas-{request['id']}
Verify the original request and revision before running claim. The request ID is the filename without .json. Keep the token. Skip claimed requests and do not take over.
After verification, use that token to submit result --status done for the matching revision. If blocked, interrupted or handing off, record --status blocked with the reason, progress, changed files, outstanding work and where to resume. Then release only your own claim.
For claim, receipt and handoff details, see "Handoff Procedure for Executors" in interactions/README.md as needed.
{BACKGROUND_REUSE}"""

    def background_guide(self, project, first):
        info = self.projects[project]
        state = info.get('state_path')
        if state and ('base_revision' in info or Path(state).parts[0] == info.get('directory')):
            state = self.root.parent / state
        elif state:
            state = self.root.parent / info.get('directory', '') / state
        else:
            state = "the project's STATE.md"
        phase = 'First task' if first else 'Continuing task'
        guide = (f'{phase}: follow AGENTS.md in project_directory. Consult relevant rules as needed. '
                 f'For research progress or prior conclusions, read the relevant sections of {state}. '
                 'Consult the maintenance sections of the root AGENTS.md only when maintaining Research Helm.')
        if (self.root / 'project-memory' / 'STATE.md').is_file():
            guide += ' For development history, consult relevant sections of project-memory/STATE.md there.'
        return guide

    def prompt(self, request, records, first, job=None):
        versioned = 'base_revision' in self.projects.get(request['project_id'], {})
        working = self.editor_context(request) if versioned else None
        intro = self.prompt_intro(request, records, working['node_address'] if working else None)
        protocol = self.task_protocol(request)
        for record in records:
            receipt = tasks.blocked_receipt(self.data, record)
            if receipt:
                protocol += '\n' + receipt
        if len(records) > 1:
            protocol = ('Process requests sequentially in the order above without rescheduling. Claim and report each '
                        'separately. Reread relevant content changed by earlier work. Answer each request in order.\n' + protocol)
        elif request.get('session_mode') == 'new':
            protocol = 'This is a separate new conversation. Other tasks may run in parallel.\n' + protocol
        if agent_role(request) == EDITOR_ROLE:
            if working is not None and job is not None:
                from node_text_edit import write_basis
                self.write_status(job, edit_input=write_basis(working))
            if any(r.get('task_images') or '[[' in r['body'] for r in records):
                links = task_links(records, self.node_task_context(request, working))
                if links:
                    protocol = links + '\n' + protocol
            return intro + self.editor_prompt(request, protocol, first, working)
        detail_context = self.node_task_context(request, working)
        links = task_links(records, detail_context)
        if working:
            reading = ('effective_node is the current text including saved personal edits. pending_research contains '
                       'unconfirmed research updates. conflicts identifies disputed fields. Check sources as needed.')
            publication = (' Only when explicitly asked to submit research progress, use build.py --propose with '
                           '--task-id REQUEST_ID --claim-token CLAIM_TOKEN for this request. '
                           'Use node_tags for an authorized whole-node tag change. Supply the complete list in order '
                           '(TODO, WORKING, OPEN, VERIFIED, QUESTIONED, UNKNOWN, CONFLICT, INVALIDATED), or [] to clear. '
                           'Leave this field out for unrelated edits. Never infer tags from findings or change evidence to set tags.')
        else:
            page = request.get('context', {})
            location = {k: v for k, v in page.items() if k != 'review'}
            if location.get('status') == 'OVERVIEW':
                location['status'] = None
            for field in ('work_tags', 'tags', 'node_tags'):
                if isinstance(location.get(field), list):
                    location[field] = [tag for tag in location[field] if tag != 'OVERVIEW']
            if 'path' in location:
                location['path'] = launch_path(location['path'])
            reading = f'Page context at submission: {json.dumps(location, ensure_ascii=False)}\n'
            if isinstance(page.get('review'), dict):
                reading += (f"Confirmation state at submission: {json.dumps(launch_review(page['review']), ensure_ascii=False)}\n"
                            "target_changes in the original request is only a comparison from the time it was saved.\n")
            reading += ('Reread the current details of the selected node at the start. Do not rely on the title and introduction alone. '
                        'Find the node via publication_path, generated_snapshot_path or custom_node_path. '
                        'If personal_edits_path exists, read the current file and check base and changes for personal_change_fields. '
                        'Consult absolute paths in sources and reference_links as needed.')
            publication = ''
        instructions = [
            intro.rstrip(), links, protocol,
            'For read-only questions use claim --read-only. Obtain the project write claim before writing. '
            'While another writer holds it, perform read-only checks only.',
            self.background_guide(request['project_id'], first),
            'Ask first if scope is unclear. Maintain project records and build the page as needed. '
            'Editing prose does not verify scientific results.' + publication,
            reading, 'Node details and material index for reference only:', json.dumps(detail_context, ensure_ascii=False),
            RECEIPT_PRESENTATION,
        ]
        return '\n'.join(line for line in instructions if line) + '\n'

    def node_task_context(self, request, working=None):
        """Supply current saved text once, alongside the paths used to verify or update it."""
        context = dict(working or self.editor_context(request, require_publication=False))
        context.pop("node")
        if 'effective_node' in context:
            context.pop('edit_base',None)
            context.pop('personal_changes',None)
            context['effective_node'], context['sources'] = prompt_node_view(context)
            return context
        base = self.root.parent if "generated_snapshot_path" in context or "base_snapshot_path" in context else Path(context["project_directory"])
        context["sources"] = [
            {"id": s["id"], "title": s.get("title", ""), "role": s.get("role", "related"),
             "path": str((base / s["path"]).resolve())}
            for s in context["sources"]]
        return context

    def editor_context(self, request, *, require_publication=True):
        return disk_node_context(self.root, self.projects, self.nodes, request, require_publication=require_publication)

    def editor_prompt(self, request, protocol, first, working=None):
        context = dict(working or self.editor_context(request))
        reading = ('At the start, reread the original node by file path and node_id. If personal_edits_path exists, '
                   'apply only the fields in personal_change_fields and check their base and changes values.')
        saving = 'Use the existing workspace node format. Verify the file revision before saving, then build and check the page.'
        if 'effective_node' in context:
            context['node'], context['sources'] = prompt_node_view(context, editing=True)
            del context['effective_node']
            context.pop('edit_base',None)
            context.pop('personal_changes',None)
            context.pop('base_related_files',None)
            context['working_copy'] = 'node includes the latest saved personal edits. pending_research contains unconfirmed candidates.'
            reading = 'Start with the current text in node. Use local_path in sources to check relevant materials.'
            if any('related_index' in source for source in context['sources']):
                reading += ' For material edits use related_files.N.title or related_files.N.description with N from related_index.'
            tool = self.root / 'tools' / 'interaction_tasks.py'
            saving = ('Use save-edit in the shared task tool. After claiming, prepare only a UTF-8 JSON draft of changed fields, '
                      'for example {"progress":"Revised text","findings.0.title":"Revised heading"}. '
                      f'Run python "{tool}" save-edit --id REQUEST_ID --token CLAIM_TOKEN --fields-file DRAFT_PATH. '
                      'The tool checks the starting fields, preserves unrelated changes and saves an undoable record in interactions/node-edits. '
                      'Identify conflicting fields in the receipt. Never edit records or base snapshots directly. '
                      'After you report the result through the task tool, the service synchronizes the HTML.')
        context['node'] = {key: value for key, value in context['node'].items() if key not in {'parent', 'parent_id'}}
        guide = self.root / 'agents' / EDITOR_ROLE / 'AGENTS.md'
        return f"""You are the independent Research Helm editor in the dedicated editing session for {request['project_id']}.
{'On first use, read the editing rules first' if first else 'Recheck the editing rules as needed'}: {guide}
{protocol}
Original node to edit and source index:
{json.dumps(context, ensure_ascii=False)}
{reading} Check the original project's AGENTS.md and relevant sources as needed.
Edit only this original node's details. Lead with the research direction and main findings. Give each existing result a readable findings[].title (bold on the page) and concise text. Keep detailed conditions, equations, parameters and derivations in the cited materials. Merge repetition while preserving the conclusion and its evidence status. Retain brief qualifications where omission would mislead. Never present conjecture as verified.
Leave node IDs, node titles, hierarchy, work tags, scientific status, verification dates, research code, original research records and confirmations unchanged. Preserve all node_tags. For a user-created node with only a title and description, improve only the existing description. Do not invent findings or create another published node.
{saving} If the conclusion remains ambiguous, retain the relevant wording and explain the ambiguity in the receipt.
Summarize the wording changes. There is no need to start the original research agent. Editing prose does not verify scientific results.
{RECEIPT_PRESENTATION}
"""

    def occupied_bindings(self):
        return {lane[8:] for lanes in self.lanes.values() for lane in lanes if lane.startswith('binding:')}

    def lane_keys(self, request):
        """Reserve both the logical slot and its physical writer while a first
        launch is resolving. An inherited project session uses the same lane."""
        project = request.get('project_id')
        if not isinstance(project,str):
            return set()
        if request.get('session_mode') == 'new':
            return set()
        if request.get('session_mode') != 'target':
            key = self.session_key(project, request.get('agent_role'))
            thread = self.registry.get(key)
            keys = {'legacy:'+key} | ({'thread:'+thread} if isinstance(thread,str) else set())
            if key == project:
                keys.add('binding:'+dialogues.initial(project)['id'])
            return keys
        try:
            target=request['requests'][0]['routing']['target']
            if target.get('kind')=='once':
                return set()
            state=self.dialogues.init()
            if dialogues.local_id(target.get('id')) and not any(b['id']==target['id'] for b in state['bindings']):
                return {'binding:'+target['id']}
            row=dialogues.by_key(state,target['id'])
            lanes={'binding:'+row['id']}
            if row['thread_id']:
                lanes.add('thread:'+row['thread_id'])
            if 'generation' in row:
                lanes.add('legacy:'+project)
            return lanes
        except (ValueError,KeyError,IndexError,AttributeError,TypeError,OSError):
            return set()  # preflight rejects invalid jobs before touching Codex

    def legacy_binding(self,project):
        # Old records never acquire a target retroactively. Their implicit
        # session is exactly the original project slot, never its successor.
        state = self.dialogues.init()
        first = dialogues.initial(project)
        row = dialogues.resolve(state,first,project,project,[project])
        dialogues.require(self.dialogues.mutating != row['id'],'busy')
        return row

    def routed_settings(self,request,record):
        require_target = dialogues.require
        target = dialogues.route(record, self.dialogues.db.workspace)
        require_target(target and self.capabilities.get('dialogue_targets') is True,'unsupported')
        state = self.dialogues.init()
        context = self.dialogues.context(request['project_id'],request['node_id'])
        key=target.get('id')
        if dialogues.local_id(key):
            require_target(self.capabilities.get('local_targets') is True,'unsupported')
            if not any(b['id']==key for b in state['bindings']):
                op=state['operations'].get(key[6:])
                if op:
                    require_target('result' not in op and op.get('local',{}).get('id')==key,'removed')
                pending=dialogues.pending(self.root,self.dialogues.db.workspace,key)
                state=dict(state,bindings=[*state['bindings'],pending])
        row = dialogues.resolve(state,target,*context)
        if row:
            require_target(self.dialogues.mutating != row['id'],'busy')
        settings = tasks.read(self.data/'agent-settings/global.json') or {}
        route = record['routing']
        cap = self.capabilities
        model = route['model'] or settings.get('model') or cap.get('model')
        override = route['model'] or settings.get('model')
        levels = (next((m for m in cap.get('models',[]) if m.get('model')==model and not m.get('hidden')),None)
                  if override else cap)
        require_target(levels,'model')
        effort = route['effort'] or settings.get('effort')
        if not route['effort'] and route['model'] and effort not in levels.get('efforts',[]):
            effort = None
        require_target(not effort or effort in levels.get('efforts',[]),'effort')
        require_target(request.get('approval_reviewer','user') == settings.get('approval_reviewer','user'),'approval')
        return row,model,effort or levels.get('default_effort')

    def target_session(self,job,tick):
        key = self.job_session_key(job)
        with self.guard:
            state = self.dialogues.db.snapshot()
            row = dialogues.by_key(state,job['binding_id'])
            dialogues.require(row['thread_id']==job['bound_thread'] and 'deleted_at' not in row,'stale')
            thread = row['thread_id']
            title=None
            # Check the first slot before either starting or retrying a pinned
            # thread. A fully named binding always resolves by ID alone.
            if not thread or row.get('pending_name'):
                if not thread:
                    dialogues.require('generation' in row and not row.get('invalid'),'unavailable')
                auto=(row.get('auto_name') if thread else
                      dict(language='en' if job.get('ui_language')=='en' else 'zh-CN',number=1))
                title=(dialogues.project_name(auto,self.dialogue_project_title(row['project_id']))
                       if auto else row['pending_name'])
                dialogues.check_project_name(state,row['project_id'],title,binding=row['id'])
            client = self.sessions.get(key)
            if client and client.process.poll() is None:
                dialogues.require(thread and client.thread_id == thread,'identity')
                client.on_tick = tick
                return client,False
            if client:
                self.sessions.pop(key,None)
                client.close()
        client=self.dialogues.connection(job['id'])
        try:
            client.on_tick=tick
            tick()
            params={'cwd':str(self.root),'sandbox':'workspace-write','approvalPolicy':'on-request',
                    'approvalsReviewer':job['approval_reviewer']}
            if job.get('model'):
                params['model']=job['model']
            if title:
                dialogues.check_project_name(self.dialogues.db.snapshot(),row['project_id'],title,binding=row['id'])
            if thread:
                # A saved target never forks, even when the app owns its writer.
                try:
                    dialogue_control.resume(client,thread,params)
                except dialogues.TargetError as error:
                    if error.reason == 'busy' and isinstance(error.__cause__, RuntimeError):
                        raise WriterOccupied(thread) from error
                    raise
            else:
                response=client.rpc('thread/start',params)
                thread=dialogue_control.verify_thread(response)['id']
                dialogues.require(not response['thread'].get('turns'),'identity')
                dialogues.require(response.get('approvalsReviewer','user')==params['approvalsReviewer'] and
                                  response.get('approvalPolicy','on-request')=='on-request','approval')
                with self.guard:
                    def attach(state):
                        current=dialogues.by_key(state,row['id'])
                        dialogues.require(current==row and not self.dialogues.known(state,thread),'stale')
                        current.update(thread_id=thread,empty=True,pending_name=title,auto_name=auto)
                    self.dialogues.db.update(attach)
                client.thread_id=thread
                row['pending_name']=title
            if row.get('pending_name'):
                name=title
                old=response['thread'].get('name') if not job['bound_thread'] else None
                if job['bound_thread']:
                    status,old=dialogue_control.read_thread(client,thread)
                    dialogues.require(status=='present','unavailable')
                if old not in (None,'',row['pending_name'],name):
                    dialogues.require(dialogues.valid_name(old),'name')
                    name,auto=old,False
                # A concurrent create during the RPC must leave this UUID pinned for retry.
                if auto or name==row['pending_name']:
                    dialogues.check_project_name(self.dialogues.db.snapshot(),row['project_id'],name,binding=row['id'])
                if old!=name:
                    client.rpc('thread/name/set',dict(threadId=thread,name=name))
                    dialogues.require(dialogue_control.read_thread(client,thread)==('present',name),'not-persisted')
                def named(state):
                    current=dialogues.by_key(state,row['id'])
                    dialogues.require(current['thread_id']==thread and current.get('pending_name')==row['pending_name'],'stale')
                    if auto or name==row['pending_name']:
                        dialogues.check_project_name(state,row['project_id'],name,binding=row['id'])
                    current.pop('pending_name')
                    current['name']=name
                    if auto is not None:
                        current['auto_name']=auto
                self.dialogues.db.update(named)
            # sessions.json remains a compatibility mirror, not a second
            # routing table. A removed slot never resolves through this file.
            if key == job['project_id']:
                with self.guard:
                    dialogues.require(self.registry.get(key) in (None,thread),'identity')
                    if key not in self.registry:
                        registry={**self.registry,key:thread}
                        tasks.atomic_json(self.session_file,registry)
                        self.registry=registry
            tick()
            with self.guard:
                self.sessions[key]=client
            return client,not job['bound_thread'] or bool(row.get('empty'))
        except Exception:
            client.close()
            raise

    def session_key(self, project_id, role="project"):
        return f"{EDITOR_ROLE}:{project_id}" if role == EDITOR_ROLE else project_id

    def job_session_key(self, job):
        if job.get("binding_id"):
            if job.get("binding_id") == dialogues.initial(job['project_id'])['id']:
                return job['project_id']
            return 'target:' + job['binding_id']
        if job.get("session_mode") == "new":
            return f"new:{job['id']}"
        return self.session_key(job["project_id"], agent_role(job))

    def session_cwd(self, role):
        return self.root / "agents" / EDITOR_ROLE if role == EDITOR_ROLE else self.root

    def cancelled(self, ident):
        return (safe_read(self.data / "agent-controls" / f"{ident}.json") or {}).get("action") == "stop"

    def dialogue_project_title(self, project_id):
        return dialogues.project_title(self._project_root_title(project_id))

    def refiner_project_title(self, project_id):
        title=self._project_root_title(project_id)
        return title.strip() if title is not None else None

    def _project_root_title(self, project_id):
        # The tab displays the current root title, including an unincorporated
        # personal rename. A request's address or directory is not authoritative.
        try:
            node = self.nodes[project_id]
            if node.get("parent") or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,119}", project_id):
                return None
            title = node.get("title")
            edit = tasks.read(self.data / "node-edits" / (project_id + ".json"))
            if (edit and edit.get("project_id") == edit.get("node_id") == project_id
                    and "title" in edit.get("changes", {})):
                key = json.dumps(["edit", project_id, "title"], separators=(",", ":"))
                reviewed = self.projects[project_id].get("reviewed_inputs", {})
                value = edit["changes"]["title"]
                if key not in reviewed or json.loads(reviewed[key]) != [edit["base"].get("title"), value]:
                    title = value
            return title if isinstance(title, str) else None
        except (KeyError, TypeError, ValueError, AttributeError, OSError):
            return None

    def session(self, project_id, job, on_tick=None):
        if job.get('binding_id'):
            return self.target_session(job,on_tick or (lambda:None))
        role = agent_role(job)
        independent = job.get("session_mode") == "new"
        key = f"new:{job['id']}" if independent else self.session_key(project_id, role)
        cwd = self.session_cwd(role)
        if role == EDITOR_ROLE and not (cwd / "AGENTS.md").is_file():
            raise ValueError(f"独立{WORKSPACE_LABEL}编辑规范尚未安装，未启动优化")
        client = self.sessions.get(key)
        if client and client.process.poll() is None:
            client.on_tick = on_tick or (lambda: None)
            return client, False
        if client:
            client.close()
        if independent:
            log = self.local / "new-sessions" / f"{job['id']}.log"
        else:
            log = self.local / EDITOR_ROLE / f"{project_id}.log" if role == EDITOR_ROLE else self.local / f"{project_id}.log"
        client = self.client_factory(self.command, cwd, log)
        try:
            client.on_tick = on_tick or (lambda: None)
            client.on_tick()
            previous = None if independent else self.registry.get(key)
            reviewer = job.get("approval_reviewer", "user")
            params = {"cwd": str(cwd), "sandbox": "workspace-write", "approvalPolicy": "on-request",
                      "approvalsReviewer": reviewer}
            if self.capabilities.get("model"):
                params["model"] = job.get("model") or self.capabilities["model"]
            forked = False
            if previous:
                try:
                    result = client.rpc("thread/resume", {"threadId": previous, **params})
                except RuntimeError as error:
                    # A desktop client may own this thread. Preserve its writer and
                    # history; only this precise conflict permits an independent fork.
                    if not re.search(rf"\bthread {re.escape(previous)} already has an active writer\b", str(error)):
                        raise
                    client.on_tick()
                    if role != EDITOR_ROLE:
                        raise WriterOccupied(previous) from error
                    result = client.rpc("thread/fork", {"threadId": previous, **params,
                        "excludeTurns": True, "deferGoalContinuation": True})
                    forked = True
            else:
                result = client.rpc("thread/start", params)
            client.on_tick()
            if result.get("approvalsReviewer", "user") != reviewer:
                raise RuntimeError("Codex 未采用所选审批方式，任务未启动；请检查本机设置")
            client.thread_id = result["thread"]["id"]
            if previous and not forked:
                dialogues.require(client.thread_id==previous,'identity')
            dialogue_control.verify_thread(result,None if forked else previous)
            dialogues.require(result.get('approvalPolicy','on-request')=='on-request','approval')
            if forked and (not client.thread_id or client.thread_id == previous):
                raise RuntimeError("Codex 未建立独立接续会话，任务未启动；原会话保持")
            with self.guard:
                if role==EDITOR_ROLE:
                    state=self.dialogues.db.snapshot()
                    if previous and not forked:
                        # For an exact resume, the sole allowed matching mapping
                        # is this editor's own slot.
                        dialogues.require(not any(k!=key and v==client.thread_id for k,v in self.registry.items())
                            and not any(row['thread_id']==client.thread_id for row in state['bindings'])
                            and client.thread_id not in state['retired']
                            and client.thread_id not in self.web_assistants.threads,'duplicate')
                    else:
                        dialogues.require(not self.dialogues.known(state,client.thread_id),'duplicate')
                elif not previous:
                    dialogs=self.dialogues
                    def reserve(state):
                        dialogues.require(not dialogs.known(state,client.thread_id) and
                                          not result['thread'].get('turns'),'duplicate')
                        if independent:
                            state['retired'].append(client.thread_id)
                    if independent:
                        dialogs.db.update(reserve)
                    else:
                        reserve(dialogs.db.snapshot())
                if not independent:
                    registry = {**self.registry, key: client.thread_id}
                    tasks.atomic_json(self.session_file, registry)
                    self.registry = registry
                self.sessions[key] = client
            # Name a new editor before exposing it to the user. A later manual
            # rename must survive long-running turns, reuse, and exact resumes.
            thread = result["thread"]
            fresh = forked or (not previous and not thread.get("turns") and not thread.get("name"))
            if role == EDITOR_ROLE and not independent and fresh and not thread.get("ephemeral"):
                title = self.refiner_project_title(project_id)
                if title:
                    name_new_thread(client, client.thread_id, "Helm Node Refiner · " + title)
                    client.on_tick()
            if forked:
                self.write_status(job, continued_from_thread_id=previous,
                                  message="原会话正在其他客户端使用，已从保存的历史接续独立后台会话")
            return client, not previous or forked
        except Exception:
            client.close()
            raise

    def event(self, client, job, message):
        method, params = message.get("method", ""), message.get("params", {})
        if "id" in message:
            supported = {"item/commandExecution/requestApproval", "item/fileChange/requestApproval",
                         "item/permissions/requestApproval", "item/tool/requestUserInput"}
            if method not in supported:
                client.send({"id": message["id"], "error": {"code": -32601, "message": "Research Helm does not support this interaction. Continue in the Codex client."}})
                raise RuntimeError(f"任务需要客户端交互：{method}。会话与进度已保留。")
            token = str(uuid.uuid4())
            self.write_status(job, status="waiting", message="等待你的回复或确认", question={"token": token, "method": method, "params": params})
            # One sound for this new question, never on the polling path or
            # browser refresh. A sound failure must not abort the interaction.
            sound_error = play_attention_sound()
            if sound_error:
                self.write_status(job, question={**job["question"], "sound_error": sound_error})
            while True:
                client.on_tick()
                if self.cancelled(job["id"]):
                    raise Stopped()
                if client.process.poll() is not None:
                    raise RuntimeError("等待回复期间 Codex 连接已结束；会话和已有修改保留")
                reply = safe_read(self.data / "agent-replies" / f"{job['id']}-{token}.json")
                if reply:
                    break
                time.sleep(0.2)
            if method == "item/tool/requestUserInput":
                supplied = reply.get("answers", {})
                answers = {}
                for q in params.get("questions", []):
                    answer = supplied.get(q["id"])
                    if not isinstance(answer, str) or not answer.strip():
                        raise ValueError("回答不完整，请重新接续任务")
                    answers[q["id"]] = {"answers": [answer]}
                result = {"answers": answers}
            elif method == "item/permissions/requestApproval":
                result = {"permissions": params["permissions"] if reply.get("decision") == "accept" else {}, "scope": "turn"}
            else:
                decision = reply.get("decision")
                result = {"decision": decision if decision in {"accept", "decline"} else "decline"}
            client.send({"id": message["id"], "result": result})
            self.write_status(job, status="running", question=None, reply_forwarded_at=tasks.now(),
                              awaiting_activity=True, message="回复已转交 Codex，等待继续处理")
        elif method in {"item/autoApprovalReview/started", "item/autoApprovalReview/completed"}:
            # These are notifications of native review, never permission replies.
            review = params.get("review", {})
            labels = {"inProgress": "正在自动审批", "approved": "自动审批已批准", "denied": "自动审批未批准",
                      "timedOut": "自动审批超时", "aborted": "自动审批已中止"}
            self.write_status(job, approval_review={"id": params.get("reviewId"),
                "status": review.get("status"), "rationale": review.get("rationale"),
                "risk_level": review.get("riskLevel")}, message=labels.get(review.get("status"), "自动审批状态已更新"))
        elif method == "guardianWarning":
            self.write_status(job, approval_warning=params.get("message", "自动审批需要核对，请查看执行记录"))
        elif method == "item/agentMessage/delta":
            self.progress(job, "正在回复", params.get("delta", ""))
        elif method == "item/started":
            item = params.get("item", {})
            labels = {"commandExecution": "正在执行命令", "fileChange": "正在修改文件", "mcpToolCall": "正在调用工具", "webSearch": "正在检索", "agentMessage": "正在回复"}
            progress = labels.get(item.get("type"), "正在处理任务")
            self.progress(job, progress)
        elif method == "error" and params.get("willRetry"):
            self.write_status(job, message="模型连接正在重试，可继续等待或停止任务")

    @staticmethod
    def original_claim(job, claim):
        # A job ID is never reused. A takeover may nevertheless reuse its
        # owner label. Only the original acquisition belongs to this turn.
        owner = 'atlas-' + job['id']
        if not claim or claim.get('owner') != owner:
            return False
        events = [entry.get('event') for entry in claim.get('history', ())
                  if entry.get('event') in ('claim','takeover') and entry.get('owner') == owner]
        return events == ['claim']

    def release_owned(self, job):
        for item in job["requests"]:
            claim = tasks.read(tasks.claim_path(self.data, item["id"]))
            if (self.original_claim(job, claim) and claim.get("status") == "active"
                    and claim.get("request_revision") == item.get("revision")):
                tasks.release(self.data, item["id"], claim["token"], f"Run {job['status']}. Existing changes retained. Verification incomplete. See results/{item['id']}.r{item['revision']}.json")

    def stop_writer_wait(self, job):
        # This launch never reached turn/start. Keep its pending task intact.
        self.write_status(job, status='stopped', waiting_writer=False, wait_cancelled=True,
                          message='已停止等待，任务未发送。')

    def save_outcome(self, job):
        """Keep a brief interruption receipt, never invent a successful AI result."""
        if job.get('stop_unconfirmed'):
            return
        if (job.get('route_error') or job.get('task_image_error') or job.get('wait_cancelled')) and not job.get('turn_attempted'):
            return
        if job.get("status") not in {"blocked", "failed", "stopped"}:
            return
        owner = "atlas-" + job["id"]
        reason = job.get("message") or "本轮未取得有效完成回执。"
        continuation = {"status": job["status"], "session_mode": job.get("session_mode", "project")}
        for field in ("last_progress", "reply_forwarded_at"):
            if job.get(field):
                continuation[field] = job[field]
        thread_id = job.get("thread_id")
        valid_thread = isinstance(thread_id, str) and tasks.UUID.fullmatch(thread_id)
        with file_lock(self.data / ".queue.lock"):
            for item in job.get("requests", []):
                ident, revision = item.get("id", ""), item.get("revision")
                if not ID.fullmatch(ident) or not isinstance(revision, int) or revision < 1:
                    continue
                record = tasks.read(tasks.request_path(self.data, ident))
                if (not record or record.get("deleted") or record.get("revision") != revision
                        or any(record.get(k) != item[k] for k in ("body", "updated_at") if k in item)):
                    continue
                path = self.data / "results" / f"{ident}.r{revision}.json"
                result = tasks.read(path)
                if result and (result.get("status") == "done" or
                               result.get("request_id") != ident or result.get("request_revision") != revision):
                    continue
                claim = tasks.read(tasks.claim_path(self.data, ident))
                owned = (self.original_claim(job, claim) and claim.get("request_revision") == revision
                         and claim.get("request_sha256") == tasks.digest(record))
                # A manual release ends our authority to alter even a matching
                # receipt, including on deferred recovery and later cleanup.
                if claim and (not owned or claim.get("status") != "active"):
                    continue
                own_result = result and result.get("owner") == owner
                # A new, verified claim may supersede an earlier blocked attempt.
                if result and not own_result and not (owned and result.get("status") == "blocked"):
                    continue
                if own_result and result.get("status") == "blocked":
                    if result.get("continuation"):
                        continue  # Finalized already. Cleanup must not replace the receipt.
                    receipt = {**result}
                    if job["status"] != "blocked" and reason != result["response"]:
                        receipt["continuation"] = {**continuation, "reason": reason}
                else:
                    response = reason + "\n已有文件修改保留；尚未完成的部分需要核对后再继续。"
                    receipt = {**(result if own_result else {}), "schema_version": 1, "request_id": ident,
                        "request_revision": revision, "status": "blocked", "response": response,
                        "updated_at": job.get("updated_at", tasks.now()), "owner": owner,
                        "execution_project": (claim or {}).get("execution_project", self.projects.get(record.get("project_id"), {}).get("directory", ""))}
                    if own_result and result.get("response"):
                        receipt["response"] = result["response"] + "\n\n" + response
                receipt.setdefault("continuation", continuation)
                if valid_thread:
                    receipt["thread_id"] = thread_id
                if owned and valid_thread and job.get('_answer') and claim.get('status') == 'active':
                    # A final message without a done receipt is useful evidence,
                    # but is neither an authorized completion nor an app_answer.
                    receipt['interrupted_answer'] = job['_answer']
                    receipt['answer_batch_size'] = job.get('_batch_size', 1)
                    # Only the service-appended suffix is localizable. A blocked
                    # response supplied by the executor can contain identical text.
                    if (not own_result or result.get("status") != "blocked" or
                            receipt["continuation"].get("reason")):
                        receipt["interruption_notice"] = (
                            "incomplete" if job.get("_incomplete_turn") else
                            "missing" if not job.get("message") else
                            "partial" if job["status"] == "blocked" else
                            "stopped" if job["status"] == "stopped" else "suffix")
                tasks.atomic_json(path, receipt)

    def verified_results(self, job):
        done = []
        owner = "atlas-" + job["id"]
        with file_lock(self.data / ".queue.lock"):
            for item in job['requests']:
                ident, revision = item['id'], item['revision']
                tasks.finish_completion(self.data, owner, ident)
                path = self.data / "results" / f"{ident}.r{revision}.json"
                result = tasks.read(path)
                record = tasks.read(tasks.request_path(self.data, ident))
                claim = tasks.read(tasks.claim_path(self.data, ident))
                if (not result or result.get('status') != 'done' or result.get('owner') != owner
                        or result.get('request_id') != ident or result.get('request_revision') != revision
                        or not self.original_claim(job, claim) or claim.get('status') != 'done'
                        or claim.get('request_revision') != revision or not record or record.get('deleted')
                        or claim.get('request_sha256') != tasks.digest(record)
                        or job['_records'].get(ident) != tasks.digest(record)
                        or result.get('thread_id', job['thread_id']) != job['thread_id']):
                    continue
                done.append(ident)
                updated = dict(result, thread_id=job['thread_id'])
                if job.get('_answer') and not result.get('app_answer'):
                    updated.update(app_answer=job['_answer'], answer_batch_size=job['_batch_size'])
                if updated != result:
                    tasks.atomic_json(path, updated)
        return done

    def finish_job(self, job):
        # Retry only local receipt storage. No connection, prompt or claim
        # acquisition is involved, including on recovery after a restart.
        ident = job['id']
        path = self.local / 'finishing' / (ident + '.json')
        try:
            if job.get('turn_attempted') and job.get('_records') and job.get('status') != 'done':
                done = self.verified_results(job)
                if len(done) == job['_batch_size'] and (job['status'] != 'stopped' or job.get('queue_order')):
                    self.write_status(job, status='done', completed_requests=done, question=None,
                                      message='已核实完成回执，保留原会话。')
            self.save_outcome(job)
            self.release_owned(job)
            if ident in self.finishing:
                path.unlink(missing_ok=True)
                self.finishing.pop(ident, None)
                self.write_status(job, receipt_delayed=False, receipt_conflict=False)
        except (OSError, ValueError) as error:
            conflict = isinstance(error, tasks.CompletionConflict)
            if ident not in self.finishing or conflict != bool(job.get('receipt_conflict')):
                logging.warning("Job %s awaiting receipt storage: %s",ident,type(error).__name__)
                self.finishing[ident] = job
                self.write_status(job, receipt_delayed=True, receipt_conflict=conflict)
            if not path.exists():
                try:
                    tasks.atomic_json(path, {k:v for k,v in job.items() if k not in
                                      ('output','question','approval_review','approval_warning','context','_wait','_launch','_editor','_expires','_baseline','_message')})
                except OSError:
                    logging.exception("Could not persist receipt recovery for %s",ident)

    def execute(self, request, job):
        client = None
        key = None
        independent = request.get("session_mode") == "new"
        answers = {}
        launch = request
        turn_finished = False
        wait = job.get('_wait')
        try:
            if self.cancelled(job["id"]):
                raise Stopped()
            with self.guard:
                records = self.preflight(request)
            if not records:
                self.write_status(job, status="done", message="所选版本已处理，无需重复执行")
                return
            reviewer = request.get("approval_reviewer", "user")
            role = agent_role(request)
            if request.get('session_mode') == 'target':
                row,model,effort=self.routed_settings(request,records[0])
                if row and 'event' in row:
                    row=self.dialogues.materialize(row,request,records[0])
                    # A page may edit a task or change global settings while naming the thread.
                    with self.guard:
                        dialogues.require(self.preflight(request)==records,'stale')
                        row,model,effort=self.routed_settings(request,records[0])
                independent=row is None
                request=dict(request,model=model,effort=effort,session_mode='new' if independent else 'target')
                job.update(session_mode=request['session_mode'],ui_language=request.get('ui_language'))
                if row:
                    job.update(binding_id=row['id'],bound_thread=row['thread_id'])
            elif role=='project' and not independent and (self.capabilities.get('dialogue_targets') or
                    self.dialogues.db.file.exists() or self.dialogues.db.view.exists()):
                row=self.legacy_binding(request['project_id'])
                job.update(binding_id=row['id'],bound_thread=row['thread_id'],legacy_binding=True,
                           ui_language=request.get('ui_language'))
            if '_launch' in job:
                if self.queue_edits.eligible(job) and '_baseline' not in job:
                    job['wait_cancelled'] = True
                    raise ValueError('无法核实任务版本、认领或已有回执，未发送。')
                self.queue_edits.verify(job)
            job['_records'] = {r['id']:tasks.digest(r) for r in records}
            job['_batch_size'] = len(records)
            thread = job.get('bound_thread') or self.registry.get(request['project_id'])
            selection = (job.get('binding_id'), thread, request.get('model'), request.get('effort'), reviewer)
            if wait:
                dialogues.require(wait['selection']==selection and wait['records']==job['_records'], 'stale')
            before_publication = html_input_signature(self.root)
            key = self.job_session_key(job)
            connecting = "正在开启独立新对话" if independent else (
                f"正在连接独立{WORKSPACE_LABEL}编辑会话" if role == EDITOR_ROLE else "正在连接项目会话")
            if not wait:
                self.write_status(job, status="running", session_mode=request.get("session_mode", "project"), message=connecting,
                                  last_progress=connecting, started_at=queue_timestamp(), approval_reviewer=reviewer,
                                  agent_role=role, model=request.get("model") or self.capabilities.get("model"))
            def tick():
                self.progress(job)
                if self.cancelled(job["id"]):
                    raise Stopped()
                for r in records:
                    if safe_read(tasks.request_path(self.data, r["id"])) != r:
                        raise ValueError("留言在执行中发生变化，已中断；请核对已有修改后重新启动")
            client, first = self.session(request["project_id"], job, tick)
            if wait:
                dialogues.require(client.thread_id == wait['thread'], 'identity')
                self.write_status(job, status='running', waiting_writer=False, thread_id=client.thread_id,
                                  started_at=queue_timestamp(), message=connecting, last_progress=connecting)
            else:
                self.write_status(job, thread_id=client.thread_id)

            def on_event(message):
                params = message.get("params", {})
                if message.get("method") == "item/completed" and params.get("threadId") == client.thread_id:
                    item = params.get("item", {})
                    text = item.get("text")
                    if item.get("type") == "agentMessage" and item.get("phase") == "final_answer" and isinstance(text, str) and text.strip():
                        answers[params.get("turnId")] = text
                self.event(client, job, message)

            client.on_event = on_event
            cap = next((m for m in self.capabilities.get("models", []) if m["model"] == request.get("model")), self.capabilities)
            effort = request.get("effort") or cap.get("default_effort")
            self.write_status(job, model=request.get("model") or self.capabilities.get("model"), effort=effort)
            with self.guard:
                self.load_publication()
                project_locations.verify_context(self.root, self.projects[request["project_id"]])
                if job.get('binding_id') or 'routing' in records[0]:
                    if job.get('legacy_binding'):
                        row=self.legacy_binding(request['project_id'])
                    else:
                        row,model,effort=self.routed_settings(request,records[0])
                        dialogues.require((model,effort)==(request['model'],request['effort']),'stale')
                    if row:
                        dialogues.require(row['thread_id']==client.thread_id,'stale')
                    else:
                        dialogues.require(independent and client.thread_id in self.dialogues.db.snapshot()['retired'],'identity')
                prompt = self.prompt(request, records, first, job=job)
                if dialogues.local_id(job.get('binding_id')):
                    self.dialogues.check_first_turn(job['binding_id'])
            options = {}
            if self.capabilities.get("models"):
                options['model'] = request.get("model") or self.capabilities.get("model")
            with ExitStack() as locks:
                if records[0].get('task_images'):
                    if self.capabilities.get('task_images') is not True or cap.get('image_input') is False:
                        raise TaskImageError(records[0], reason='model' if cap.get('image_input') is False else 'service')
                    options['images'] = checked_images(self.root, records[0], locks)
                    tick()
                tick()
                if wait:
                    dialogues.require(tasks.read(self.data/'agent-requests'/(job['id']+'.json')) == launch, 'stale')
                    with self.guard:
                        dialogues.require(self.preflight(launch)==records, 'stale')
                if '_launch' in job:
                    # Linearize the irreversible hand-off with queue edits and
                    # claims. Never keep the file lock across an external turn.
                    with file_lock(self.data/'.queue.lock'):
                        self.queue_edits.verify(job)
                        if self.cancelled(job['id']):
                            raise Stopped()
                        if not self.write_status(job, turn_attempted=True):
                            job.update(turn_attempted=False, wait_cancelled=True)
                            raise OSError('无法保存执行状态，任务未发送。')
                else:
                    self.write_status(job, turn_attempted=True)
                turn = client.turn(prompt, self.session_cwd(role), [str(self.root.parent)], effort,
                                   approval_reviewer=reviewer, **options)
            turn_finished = True
            if turn.get("status") != "completed":
                if not turn.get("error"):
                    job['_incomplete_turn'] = True
                raise RuntimeError(str(turn.get("error") or "Codex 本轮未完成"))
            if (turn.get('id') and client.thread_id == job.get('thread_id')
                    and (not client.turn_id or client.turn_id == turn['id'])):
                # A final notification can trail the completion. Allow one idle
                # poll, bounded even if unrelated notifications keep arriving.
                if turn['id'] not in answers and hasattr(client, 'pump'):
                    deadline = time.monotonic() + 0.5
                    while turn['id'] not in answers and time.monotonic() < deadline:
                        if client.pump(trailing=True) is None:
                            break
                # Keep a verified final even if a late stop reaches the next tick.
                job['_answer'] = answers.get(turn['id'])
            if job.get('binding_id'):
                self.dialogues.db.update(lambda s:dialogues.by_key(s,job['binding_id']).pop('empty',None))
            tick()
            done = self.verified_results(job)
            complete = len(done) == len(records)
            suffix = "；可查看回执" if complete else "；部分留言尚未有有效完成回执，请查看节点留言的处理结果"
            publication_error = None
            if complete and before_publication is not None:
                try:
                    if html_input_signature(self.root) != before_publication:
                        self.write_status(job, message=f"正在核对并更新{WORKSPACE_LABEL} HTML")
                        writers = completed_publication_writers(self.root, records)
                        if writers:
                            publish_task_updates(self.root, requests=writers)
                        else:
                            publish_task_updates(self.root)
                        suffix = f"；{WORKSPACE_LABEL} HTML 已更新"
                except Exception as error:
                    publication_error = str(error)
                    suffix = f"；{WORKSPACE_LABEL} HTML 构建未完成：{error}"
            self.write_status(job, status="done" if complete else "blocked", completed_requests=done,
                              question=None, publication_error=publication_error, message=f"已完成 {len(done)}/{len(records)} 条留言" + suffix)
        except WriterOccupied as error:
            # Only the exact resume conflict before turn/start may be retried.
            if (job.get('turn_attempted') or client or role != 'project' or independent
                    or not tasks.UUID.fullmatch(error.thread) or thread != error.thread):
                self.write_status(job, status='failed', route_error='busy', message=str(error))
            else:
                attempts = (wait or {}).get('attempts',0) + 1
                self.write_status(job, status='queued', waiting_writer=True, thread_id=thread,
                                  queue_editable=self.queue_edits.eligible(job),
                                  message='对话正在使用中。任务在后台等待，空闲后自动发送，可随时停止。')
                with self.guard:
                    self.writer_waits[job['id']] = dict(thread=thread, job=job, launch=launch,
                        selection=selection, records=job['_records'], attempts=attempts,
                        due=time.monotonic()+min(30, 2**min(attempts,5)))
        except Stopped:
            if client and job.get('turn_attempted') and client.thread_id == job.get('thread_id') and client.turn_id:
                job['_answer'] = answers.get(client.turn_id)
            self.write_status(job, status="stopping", question=None, message="正在停止任务及其后台进程")
            if client:
                stopped = self.close_session(key, client, interrupt=True)
                client = None
                if not stopped:
                    self.write_status(job, status='failed', stop_unconfirmed=True, question=None,
                                      message='无法确认任务进程已停止。未释放认领，请先核对原进程和任务记录。')
                    return
            if wait and not job.get('turn_attempted'):
                self.stop_writer_wait(job)
            else:
                self.write_status(job, status="stopped", message="任务已停止；已写入的修改保留，不会自动重启")
        except Exception as error:
            if not job.get('turn_attempted') and (job.get('queue_generation') or
                    (job.get('queue_order') and '_baseline' not in job and self.queue_edits.eligible(job))):
                job['wait_cancelled'] = True
            if isinstance(error, TaskImageError):
                job['task_image_error'] = error.detail
                self.write_status(job, status='failed', question=None, message=str(error))
                return
            if client and job.get('turn_attempted') and client.thread_id == job.get('thread_id') and client.turn_id:
                job['_answer'] = answers.get(client.turn_id)
            if client and not turn_finished:
                stopped = self.close_session(key, client, interrupt=True)
                client = None
                if not stopped:
                    self.write_status(job, status='failed', stop_unconfirmed=True, question=None,
                                      message='无法确认任务进程已停止。未释放认领，请先核对原进程和任务记录。')
                    return
            if isinstance(error,dialogues.TargetError):
                job['route_error']=error.reason
            elif request.get('session_mode')=='target' and not job.get('turn_attempted'):
                job['route_error']='unverified'
            self.write_status(job, status="failed", question=None, message=str(error))
        finally:
            if job.get('waiting_writer') and job.get('status') in TERMINAL:
                self.write_status(job, waiting_writer=False, route_error=job.get('route_error','stale'))
            if client:
                client.on_tick = lambda: None
                client.on_event = lambda msg: None
            try:
                if job.get("status") in TERMINAL and not job.get("stop_unconfirmed"):
                    self.finish_job(job)
            finally:
                if client and (independent or agent_role(job) == 'project'):
                    self.close_session(key, client)
                if self.active == job["id"]:
                    self.active = None

    def close_session(self, key, client, interrupt=False):
        with self.guard:
            if self.sessions.get(key) is client:
                self.sessions.pop(key)
        try:
            if not interrupt and getattr(client.process,'stdin',None) is not None:
                try:
                    client.process.stdin.close()
                    client.process.wait(timeout=5)
                except (OSError, subprocess.TimeoutExpired):
                    logging.warning("Writer did not exit cleanly")
            client.close(interrupt=interrupt)
            return client.process.poll() is not None
        except Exception:
            logging.exception("Could not confirm writer cleanup")
            return False

    def recover(self):
        self.web_assistants.recover()
        self.dialogues.recover()
        # Restore failed status writes before interpreting stale running rows.
        folder = self.data / "agent-jobs"
        for path in folder.glob("*.pending.json"):
            ident = path.name[:-len(".pending.json")]
            if not ID.fullmatch(ident):
                continue
            row = tasks.job_record(self.data,ident)
            if row and row.get("id")==ident:
                row.pop("status_delayed",None)
                self._persist_job(row)
        for path in (self.local/'finishing').glob('*.json'):
            job = safe_read(path)
            if job and ID.fullmatch(path.stem) and job.get('id') == path.stem and job.get('status') in TERMINAL:
                self.finishing[path.stem] = job
                self.finish_job(job)
        # A crashed service must never replay work or steal a surviving claim.
        for path in folder.glob("*.json"):
            if not ID.fullmatch(path.stem):
                continue
            job = self.dirty_jobs.get(path.stem) or safe_read(path)
            if job and job.get("status") in ACTIVE:
                if job.get('status') == 'queued' and job.get('queue_order') and not job.get('turn_attempted'):
                    self.queue_edits.retire(job, 'stale', '服务已重启，排队任务未自动发送，请核对。')
                    continue
                if job.get('waiting_writer'):
                    job.update(waiting_writer=False,route_error='stale')
                self.write_status(job, status="failed", question=None,
                                  message="上次服务意外中断。未自动重启或释放认领，请先核对原进程和已修改文件。")
                self.save_outcome(job)

    def busy(self):
        return bool(self.dialogues.worker or self.web_assistants.workers or (self.worker and self.worker.is_alive()) or
                    any(worker.is_alive() for worker in self.parallel_workers.values()))

    def scan(self):
        self.flush_jobs()
        for ident, job in list(self.finishing.items())[:2]:
            if ident == self.active or ident in self.parallel_workers and self.parallel_workers[ident].is_alive():
                continue
            self.finish_job(job)
            if ident in self.finishing:
                self.finishing[ident] = self.finishing.pop(ident)
        ordinary_busy = self.worker and self.worker.is_alive()
        with self.guard:
            self.parallel_workers = {i:w for i,w in self.parallel_workers.items() if w.is_alive()}
            self.lanes = {i:v for i,v in self.lanes.items() if i in self.parallel_workers or i==self.active}
            lanes = set().union(*self.lanes.values())
        waiting=set()
        def request_ids(value):
            entries = value.get("requests", [])
            return {item["id"] for item in entries if isinstance(item, dict) and isinstance(item.get("id"), str)} if isinstance(entries, list) else set()
        running = [self.active, *self.parallel_workers]
        reserved = set().union(*(request_ids(self.dirty_jobs.get(ident) or safe_read(self.data / "agent-jobs" / f"{ident}.json") or {})
                                 for ident in running if ident))
        for pending in list(self.finishing.values()):
            reserved.update(request_ids(pending))
        # Admit in arrival order once. Only service memory can own a live
        # queued slot; a status left on disk is never a dispatch instruction.
        queue_edits = self.queue_edits
        for ident, restart in list(self.writer_waits.items()):
            if ident in running or ident in queue_edits.held:
                continue
            job = restart['job']
            if '_launch' not in job:  # A caller used execute() directly.
                first = queue_edits.admit(restart['launch'])
                for k, value in first.items():
                    job.setdefault(k, value)
                queue_edits.freeze(job)
                if not self.write_status(job):
                    queue_edits.retire(job, 'uncertain', '无法保存任务状态，任务未发送。')
                    continue
            queue_edits.held[ident] = job
        for job in queue_edits.held.values():
            reserved.update(request_ids(job))
        def arrival(path):
            try:
                tick = path.stat().st_mtime_ns
            except OSError:
                return 0, '', 0, path.name
            row = safe_read(path) or {}
            order = row.get('dispatch_order') if isinstance(row, dict) else None
            return (tick, str(row.get('created_at','')) if isinstance(row, dict) else '',
                    order if type(order) is int else 0, path.name)
        for path in sorted((self.data / "agent-requests").glob("*.json"), key=arrival):
            ident = path.stem
            if not ID.fullmatch(ident) or ident in running or ident in queue_edits.seen:
                continue
            job_path = self.data / "agent-jobs" / path.name
            if ident in self.dirty_jobs or job_path.exists() or job_path.with_suffix('.pending.json').exists():
                continue
            request = safe_read(path)
            if not isinstance(request,dict) or request.get('id') != ident:
                continue
            job = queue_edits.admit(request)
            ids = request_ids(request)
            if request.get('service_instance') != self.instance or ids & reserved:
                message = ('执行服务已重启，请重新提交任务' if request.get('service_instance') != self.instance
                           else '所选留言已由另一任务提交，未重复执行')
                self.write_status(job, status='failed', queue_editable=False, requests=[], message=message)
                continue
            reserved.update(ids)
            queue_edits.freeze(job)
            if not self.write_status(job, message='等待执行'):
                queue_edits.retire(job, 'uncertain', '无法保存任务状态，任务未发送。')
                continue
            queue_edits.held[ident] = job

        for job in list(queue_edits.held.values()):
            ident = job['id']
            try:
                if not queue_edits.matches(job):
                    # Never overwrite a competing terminal, running or newer status.
                    queue_edits.held.pop(ident)
                    self.writer_waits.pop(ident, None)
                    continue
                queue_edits.verify(job)
            except (ValueError, TypeError, AttributeError, OSError, KeyError):
                queue_edits.retire(job, 'stale', '排队期间任务或认领已变化，未发送。')
                continue
            if self.cancelled(ident):
                queue_edits.retire(job, 'cancelled', '已停止等待，任务未发送。')
            elif job['queue_paused'] and time.monotonic() >= job['_expires']:
                queue_edits.expire(job)
        queue_edits.controls()
        for job in sorted(list(queue_edits.held.values()), key=lambda j: j['queue_order']):
            ident = job['id']
            request = job['_launch']
            if job['queue_paused']:
                continue
            independent = request.get('session_mode') in ('new','target')
            keys = self.lane_keys(request)
            restart = self.writer_waits.get(ident)
            if restart:
                keys.add('thread:'+restart['thread'])
            capacity = len(self.parallel_workers) >= 4 if independent else ordinary_busy
            if (capacity or keys & (lanes | waiting) or restart and time.monotonic() < restart['due']
                    or any(r.get('job_id') == ident and r['ok'] for r in queue_edits.receipts.values())):
                waiting.update(keys)
                continue
            # Reserve the same binding under the metadata lock before dispatch.
            # An arriving task waits its turn instead of failing during a rename.
            with self.guard:
                if self.dialogues.mutating and 'binding:'+self.dialogues.mutating in keys:
                    waiting.update(keys)
                    continue
                self.lanes[job['id']]=keys
            queue_edits.held.pop(ident)
            if restart:
                job['_wait'] = self.writer_waits.pop(ident)
                job['_wait'].pop('job')
            if not self.write_status(job, queue_editable=False):
                with self.guard:
                    self.lanes.pop(job['id'],None)
                queue_edits.retire(job, 'uncertain', '无法确认执行状态，任务未发送。')
                continue
            lanes.update(keys)
            worker = threading.Thread(target=self.execute, args=(request, job), daemon=True)
            if independent:
                self.parallel_workers[job["id"]] = worker
            else:
                self.active = job["id"]
                self.worker = worker
                ordinary_busy = True
            worker.start()

    def cleanup_completed(self, grace_seconds=30):
        # Keep terminal status briefly for a connected page's completion notice.
        # User requests, results and claims are the durable records; batches are not.
        for path in (self.data / "agent-jobs").glob("*.json"):
            if path.stem in self.dirty_jobs or path.stem in self.finishing or not ID.fullmatch(path.stem):
                continue
            job = safe_read(path)
            if not job or not ID.fullmatch(path.stem) or job.get("id") != path.stem or job.get("status") not in TERMINAL:
                continue
            if job["id"] == self.active or job["id"] in self.parallel_workers:
                continue
            try:
                updated = datetime.fromisoformat(job["updated_at"].replace("Z", "+00:00")).timestamp()
            except (KeyError, ValueError, TypeError):
                continue
            if time.time() - updated < grace_seconds:
                continue
            try:
                self.save_outcome(job)
                # Remove the input first so a locked terminal row never causes replay.
                (self.data / "agent-requests" / path.name).unlink(missing_ok=True)
                (self.data / "agent-controls" / path.name).unlink(missing_ok=True)
                for reply in (self.data / "agent-replies").glob(path.stem + "-*.json"):
                    reply.unlink(missing_ok=True)
                path.with_suffix(".pending.json").unlink(missing_ok=True)
                path.unlink(missing_ok=True)
            except OSError:
                logging.warning("Will retry job cleanup for %s",path.stem)

    def reset_session(self, request):
        """Commit a fresh start for one project's next task, without calling Codex."""
        ident = request.get("id", "")
        if not isinstance(ident, str) or not ID.fullmatch(ident):
            raise ValueError("新对话请求编号无效")
        with file_lock(self.data / ".queue.lock"):
            # Mapping and receipt are one atomic commit. A lost receipt file can
            # be restored after a crash without resetting a newer conversation.
            receipts = self.registry.get("_session_resets", {})
            previous_result = receipts.get(ident)
            if previous_result:
                if previous_result.get("request_sha256") != tasks.digest(request):
                    raise ValueError("新对话请求已变化，未重复执行")
                return previous_result
            if self.capabilities.get('dialogue_targets') or self.dialogues.db.file.exists():
                raise ValueError("请在 AI 任务中选择目标对话，原对话保持不变")
            if (request.get("schema_version") != 1 or request.get("kind") != "session-reset"
                    or request.get("agent_role") != "project"):
                raise ValueError("新对话请求格式无效")
            if request.get("service_instance") != self.instance:
                raise ValueError("服务已重启，请重新选择“开启新 AI 对话”；旧请求未执行")
            project = request.get("project_id")
            publication = base_publication(self.root)
            if project not in {p["root_id"] for p in publication["projects"]}:
                raise ValueError(f"项目已不存在，请刷新{WORKSPACE_LABEL}后重试")
            if self.active or self.busy():
                raise ValueError("后台正在处理 AI 任务，请完成或停止后再开启新对话")
            for path in (self.data / "agent-requests").glob("*.json"):
                job = safe_read(self.data / "agent-jobs" / path.name)
                if not job or job.get("status") not in TERMINAL:
                    raise ValueError("后台还有排队的 AI 任务，请完成或停止后再开启新对话")
            result = {"schema_version": 1, "kind": "session-reset-result", "id": ident,
                      "project_id": project, "service_instance": self.instance, "status": "done",
                      "request_sha256": tasks.digest(request), "updated_at": tasks.now(),
                      "previous_thread_id": self.registry.get(project),
                      "message": "已准备新 AI 对话，下次任务将重新读取项目文件；旧对话保留"}
            registry = {**self.registry, "_session_resets": {**receipts, ident: result}}
            registry.pop(project, None)
            tasks.atomic_json(self.session_file, registry)
            self.registry = registry
            client = self.sessions.pop(project, None)
            if client:
                client.close()
            return result

    def process_session_reset(self):
        self.web_assistants.flush()
        self.dialogues.flush()
        for path in sorted((self.data / "session-requests").glob("*.json")):
            if not ID.fullmatch(path.stem):
                continue
            output = self.data / "session-results" / path.name
            if output.exists():
                continue
            request = safe_read(path) or {}
            if not request:
                continue  # A browser may have created the file but not closed its write yet.
            if not isinstance(request, dict):
                continue
            if request.get("kind") == "dialogue":
                self.dialogues.accept(path,request,output)
                continue
            if request.get("kind") == "web-assistant":
                self.web_assistants.accept(path, request, output)
                continue
            try:
                if request.get("id") != path.stem:
                    raise ValueError("新对话请求编号与文件不一致")
                result = self.reset_session(request)
            except Exception as error:
                committed = self.registry.get("_session_resets", {}).get(path.stem)
                result = committed if committed and committed.get("request_sha256") == tasks.digest(request) else {
                    "schema_version": 1, "kind": "session-reset-result", "id": path.stem,
                    "project_id": request.get("project_id"), "service_instance": request.get("service_instance"),
                    "status": "failed", "message": str(error), "updated_at": tasks.now()}
            try:
                tasks.atomic_json(output, result)
            except OSError:
                # Keep the request for receipt delivery on the next iteration.
                pass
            return True
        return False

    def serve(self):
        with file_lock(self.local / "service.lock", timeout=0.1):
            self.recover()
            try:
                self.heartbeat("starting")
                self.probe()
                journal = self.root / "local/pending-program-update.json"
                while True:
                    if journal.exists():
                        self.web_assistants.flush()
                        # A new instance may probe and report readiness but cannot claim
                        # work until the updater has committed or rolled back.
                        plan = safe_read(journal) or {}
                        if plan.get("stop_instance") == self.instance and not self.busy():
                            break
                        self.heartbeat()
                        time.sleep(0.2)
                        continue
                    self.step()
                    time.sleep(1)
            finally:
                with self.guard:
                    clients = list(self.sessions.values())
                for client in clients:
                    client.close(interrupt=True)
                self.heartbeat("offline")

    def step(self):
        self.parallel_workers = {ident: worker for ident, worker in self.parallel_workers.items() if worker.is_alive()}
        self.heartbeat()
        if os.name == 'nt':
            try:
                material_files.process_requests(self.root)
            except (OSError, ValueError):
                logging.exception("Material tracking request failed")
        self.cleanup_completed()
        if self.process_session_reset():
            return
        if not self.busy():
            if project_create.process_one(self.root, self.instance):
                return
            if review_revert.process_one(self.root, self.instance):
                return
            if not self.clients_present():
                for client in self.sessions.values():
                    client.close()
                self.sessions.clear()
        self.scan()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["serve", "status", "stop"])
    parser.add_argument("run_id", nargs="?")
    args = parser.parse_args()
    data = ROOT / "interactions"
    if args.command == "serve":
        Service().serve()
        return
    jobs = [safe_read(p) for p in (data / "agent-jobs").glob("*.json")]
    active = [j for j in jobs if j and j.get("status") in ACTIVE and (not args.run_id or j["id"] == args.run_id)]
    if args.command == "stop":
        # Also cancel requests that the service has not yet picked up.
        pending = [safe_read(p) for p in (data / "agent-requests").glob("*.json") if not (data / "agent-jobs" / p.name).exists()]
        for job in active + [j for j in pending if j and (not args.run_id or j.get("id") == args.run_id)]:
            ident = job.get("id", "")
            if ID.fullmatch(ident):
                tasks.atomic_json(data / "agent-controls" / f"{ident}.json", {"action": "stop", "at": tasks.now()})
        print("停止请求已发出；用 status 查看结果。已写入的文件不会回滚。")
    else:
        print(json.dumps({"service": safe_read(data / "agent-service.json"), "jobs": active}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
