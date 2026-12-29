"""Query and operate the connected research overview from a Codex conversation."""
from __future__ import annotations

import argparse
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import time
from urllib.parse import urlsplit
from urllib.request import url2pathname
import uuid

from file_lock import file_lock
from workspace import program_python, read_workspace
from interaction_tasks import UUID, atomic_json


ROOT = Path(__file__).resolve().parents[1]
PAGE_MAX_AGE = 75
REPLY_TIMEOUT = 20


def read_object(path: Path):
    try:
        value = json.loads(path.read_text(encoding="utf-8-sig"))
    except (FileNotFoundError, PermissionError, json.JSONDecodeError):
        return None
    return value if isinstance(value, dict) else None


def live_pages(directory: Path):
    now = time.time() * 1000
    pages = []
    for path in (directory / "assistant-pages").glob("*.json"):
        if not UUID.fullmatch(path.stem):
            continue
        page = read_object(path)
        if (page and type(page.get("schema_version")) is int and page["schema_version"] == 1 and page.get("page") == path.stem
                and page.get("closed") is False
                and type(page.get("heartbeat")) in (int, float)
                and 0 <= now - page["heartbeat"] < PAGE_MAX_AGE * 1000
                and type(page.get("last_focus")) in (int, float)):
            pages.append(page)
    return sorted(pages, key=lambda page: (page.get("focused") is True, page["last_focus"], page["page"]), reverse=True)


STORAGE_READS = frozenset(("storage", "storage-query", "storage-preview"))
STORAGE_NONCE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
CONNECT_ERROR = "未能验证同目录存储连接，请检查网页连接和本机程序。"


def private_storage_data(value):
    """Refuse a mismatched page's raw bridge or commit response, including nested rows."""
    if isinstance(value, dict):
        return (not value.keys().isdisjoint({"ticket", "secret", "credentials", "token", "endpoint"})
                or any(private_storage_data(v) for v in value.values()))
    if isinstance(value, list):
        return any(private_storage_data(v) for v in value)
    return isinstance(value, str) and bool(re.search(r"\b[0-9]{1,5}\.[0-9a-f]{64}\b", value))


def start_storage(directory, command, packet, nonce, deadline):
    """The page chooses only a fresh rendezvous ID. It receives the bridge secret directly."""
    from program_update import safe_path
    page = packet["page"]
    if directory != ROOT / "interactions" or not UUID.fullmatch(page):
        raise ValueError(CONNECT_ERROR)
    for name in ("interactions/assistant-pages", "interactions/assistant-requests",
                 "interactions/assistant-responses"):
        safe_path(ROOT, f"{name}/{page}.json")
    if safe_path(ROOT, "local/pending-program-update.json").exists():
        raise ValueError(CONNECT_ERROR)
    config = read_workspace(ROOT)
    scheme, html = config.get("scheme"), config.get("html")
    if (not isinstance(scheme, str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9.+-]*", scheme)
            or not isinstance(html, str) or "/" in html or not html.endswith(".html")
            or not safe_path(ROOT, html).is_file()):
        raise ValueError(CONNECT_ERROR)
    launcher = safe_path(ROOT, "tools/node_agent_launcher.py")
    if not launcher.is_file() or safe_path(ROOT, f"local/storage-{nonce}.js").exists():
        raise ValueError(CONNECT_ERROR)
    active = next((p for p in live_pages(directory) if p["page"] == page), None)
    if not active or not isinstance(active.get("url"), str):
        raise ValueError(CONNECT_ERROR)
    check_write_page(active, page, directory)
    if (read_object(command) != packet or time.monotonic() >= deadline
            or time.time()*1000 >= packet["expires"]):
        raise ValueError(CONNECT_ERROR)
    # Call this copy's existing limited launcher, never the OS protocol registration.
    flags = subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    try:
        return subprocess.Popen(
            [program_python(ROOT), "-B", "-X", "utf8", str(launcher), "--uri", f"{scheme}://storage/{nonce}"],
            cwd=ROOT, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            close_fds=True, creationflags=flags)
    except OSError:
        raise ValueError(CONNECT_ERROR) from None


def request(directory: Path, page: str, action: str, args: dict, timeout=REPLY_TIMEOUT):
    filename = f"{page}.json"
    command = directory / "assistant-requests" / filename
    response = directory / "assistant-responses" / filename
    ident = str(uuid.uuid4())
    with file_lock(command.with_suffix(".lock"), timeout=timeout):
        deadline = time.monotonic() + timeout
        packet = {
            "schema_version": 1, "page": page, "id": ident, "action": action, "args": args,
            "expires": int((time.time() + timeout) * 1000),
        }
        if action in STORAGE_READS:
            packet["storage_connect"] = 1
        started = None
        atomic_json(command, packet)
        try:
            while time.monotonic() < deadline:
                reply = read_object(response)
                if (reply and type(reply.get("schema_version")) is int and reply["schema_version"] == 1
                        and reply.get("page") == page and reply.get("id") == ident):
                    if action in STORAGE_READS and "stage" in reply:
                        nonce = reply.get("nonce")
                        if (set(reply) != {"schema_version", "page", "id", "stage", "nonce"}
                                or reply["stage"] != "storage-connect" or not isinstance(nonce, str)
                                or not STORAGE_NONCE.fullmatch(nonce) or (started and started != nonce)):
                            raise ValueError(CONNECT_ERROR)
                        if not started:
                            started = nonce
                            bridge = start_storage(directory, command, packet, nonce, deadline)
                        if bridge.poll() is not None:
                            raise ValueError(CONNECT_ERROR)
                        time.sleep(0.12)
                        continue
                    if (action in STORAGE_READS or action == "storage-request") and private_storage_data(reply):
                        raise ValueError(CONNECT_ERROR)
                    if reply.get("ok") is not True:
                        raise ValueError(reply.get("error") or "网页操作失败。")
                    result = reply.get("result")
                    if (action == "click" and isinstance(result, dict) and result.get("status") == "refresh_requested"
                            and result.get("page") == page and result.get("request_id") == ident):
                        ticket = {"page": page, "id": ident}
                        while time.monotonic() < deadline:
                            for current in live_pages(directory):
                                if current["page"] != page and current.get("refreshed_from") == ticket:
                                    return {**result, "status": "refreshed", "page": current["page"],
                                            "previous_page": page, "project": current.get("project"), "node": current.get("node")}
                            time.sleep(0.12)
                        result["instruction"] = "No heartbeat from the refreshed page yet. Check the browser prompts or directory connection, then verify refreshed_from with pages."
                    return result
                time.sleep(0.12)
            raise TimeoutError("网页未回报结果。请切回已连接的网页查看当前状态，再决定是否重试。")
        finally:
            if action not in STORAGE_READS or read_object(command) == packet:
                command.unlink(missing_ok=True)
            latest = read_object(response)
            if latest and latest.get("id") == ident:
                response.unlink(missing_ok=True)


def open_codex(info):
    scheme = "codex://threads/"
    url = info.get("app_url")
    if not isinstance(url, str) or not url.startswith(scheme) or not UUID.fullmatch(url[len(scheme):]):
        raise ValueError("这条任务没有有效的 Codex 会话地址。")
    if not hasattr(os, "startfile"):
        raise ValueError("通过此命令打开 Codex App 需要 Windows。")
    os.startfile(url)
    return {**info, "status": "app_open_requested"}


def add_local_paths(node):
    for source in node["sources"]:
        url = urlsplit(source.get("url", ""))
        if url.scheme == "file":
            path = ("//" + url.netloc if url.netloc else "") + url.path
            source["local_path"] = url2pathname(path)
    return node


def offline_node(root, ident):
    from node_agent import base_publication, disk_node_context
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]{0,119}', ident):
        raise ValueError('离线查询需要完整、有效的节点 ID')
    data = base_publication(root)
    nodes = {n['id']: n for n in data['nodes']}
    projects = {p['root_id']: p for p in data['projects']}
    current = nodes.get(ident)
    if current:
        visited = set()
        while current['parent'] is not None:
            if current['id'] in visited or current['parent'] not in nodes:
                raise ValueError('节点层级无效')
            visited.add(current['id'])
            current = nodes[current['parent']]
        project = current['id']
    else:
        project = next((p['root_id'] for p in projects.values() for row in p.get('research_changes', [])
                        if row['id'] == ident and row['field'] == '@exists' and row['present'] and
                        p.get('reviewed_inputs', {}).get(row['key'], row['initial']) != row['token']), None)
        if project is None:
            record = read_object(root / 'interactions/custom-nodes' / (ident + '.json'))
            if not record or record.get('project_id') not in projects:
                raise ValueError(f"未在{read_workspace(root)['label']}找到该节点")
            project = record['project_id']
    result = disk_node_context(root, projects, nodes, {'project_id':project, 'node_id':ident}, require_publication=False)
    path = next(result[key] for key in ('publication_update_path','base_snapshot_path','custom_node_path','publication_path','generated_snapshot_path') if key in result)
    result.update(mode='offline', id=ident, source_node_id=result['node_id'],
                  publication=os.path.relpath(path, root).replace(os.sep,'/'))
    if 'effective_node' in result:
        if 'personal_edits_path' in result:
            result['personal_edit'] = Path(result['personal_edits_path']).relative_to(root).as_posix()
        return result
    edits = read_object(Path(result['personal_edits_path'])) if 'personal_edits_path' in result else None
    if edits:
        result['personal_edit'] = Path(result['personal_edits_path']).relative_to(root).as_posix()
        result['personal_changes'] = {k:edits['changes'][k] for k in result['personal_change_fields']}
        result['edit_base'] = edits.get('base', {})
    material_root = root.parent if 'base_snapshot_path' in result or 'generated_snapshot_path' in result else Path(result['project_directory'])
    for source in result['sources']:
        source['local_path'] = str((material_root / source['path']).resolve())
    return result


def check_write_page(page, requested, directory):
    # A write must not follow focus to a different tab, or use a copied HTML
    # file connected to this folder. Compare local paths without opening the URL.
    if not requested or page.get("page") != requested:
        raise ValueError("Use an explicit --page ID from pages for changes or batch checks.")
    url = urlsplit(page.get("url") or "")
    expected = directory.parent / read_workspace(directory.parent)["html"]
    if (url.scheme != "file" or url.netloc or not url.path.startswith("/")
            or Path(url2pathname(url.path)) != expected):
        raise ValueError("The selected page is not this workspace's HTML file. Check pages.")


def node_id(value):
    return isinstance(value, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9-]{0,119}", value) is not None


def check_paste_receipt(reply, args):
    ids = reply.get("node_ids") if isinstance(reply, dict) else None
    if not (isinstance(ids, list) and ids and reply.get("status") == "pasted"
            and reply.get("source_id") == args["source"] and reply.get("parent_id", "") == args.get("under")
            and node_id(reply.get("project_id")) and ("free" not in args or reply["project_id"] == args["free"])
            and reply.get("node_id") == ids[0] and type(reply.get("count")) is int and reply["count"] == len(ids)
            and not any(existing in ids for existing in (args["source"], args.get("under"), reply["project_id"]))
            and (len(ids) > 1) == bool(args.get("branch"))
            and isinstance(reply.get("paste_id"), str) and UUID.fullmatch(reply["paste_id"])
            and all(isinstance(n, str) and n.startswith("user-") and UUID.fullmatch(n[5:]) for n in ids)
            and len(set(ids)) == len(ids)):
        raise ValueError("Paste result is uncertain. Check the destination and Change History before retrying.")


def check_link_receipt(reply, args):
    if not (isinstance(reply, dict) and reply.get("status") == "linked"
            and reply.get("source_id") == args["source"] and reply.get("target_id") == args["target"]
            and node_id(reply.get("project_id")) and node_id(reply.get("node_id"))
            and reply["node_id"] != args["target"]
            and type(reply.get("revision")) is int and reply["revision"] > 0):
        raise ValueError("Link result is uncertain. Check the source node before retrying.")


def batch_input(args, update=False):
    def unique(items):
        row = dict(items)
        if len(row) != len(items):
            raise ValueError("Duplicate JSON field in batch.")
        return row

    if not node_id(args["project"]) or ("under" in args and not node_id(args["under"])):
        raise ValueError("Use exact project and parent IDs.")
    filename = Path(args.pop("file"))
    if not filename.is_file():
        raise ValueError("Provide a UTF-8 JSON file.")
    with filename.open("rb") as stream:
        data = stream.read(524289)
    if len(data) > 524288:
        raise ValueError("Batch JSON exceeds 512 KiB.")
    try:
        batch = json.loads(data.decode("utf-8-sig"), object_pairs_hook=unique)
        json.dumps(batch, ensure_ascii=False, allow_nan=False).encode("utf-8")
    except (RecursionError, UnicodeError, json.JSONDecodeError) as exc:
        raise ValueError("Invalid or excessively nested UTF-8 JSON.") from exc
    if not (isinstance(batch, dict) and {"batch_id", "nodes"} <= batch.keys() <= {"batch_id", "nodes", "files"}
            and isinstance(batch["batch_id"], str) and UUID.fullmatch(batch["batch_id"])
            and batch["batch_id"] == batch["batch_id"].lower()):
        raise ValueError("Supply batch_id (lowercase UUID), nodes and optional files.")
    args.update(batch)
    parents = {}
    files = batch.get("files", [])
    keys = set()
    if not isinstance(files, list) or len(files) > 1000:
        raise ValueError("Invalid files list.")
    for item in files:
        if (not isinstance(item, dict) or not node_id(item.get("key")) or item["key"] in keys or
                item.keys() - {"key", "path", "title", "description", "kind"} or not isinstance(item.get("path"), str)):
            raise ValueError("Local files require distinct keys and paths.")
        keys.add(item["key"])
    fields = {"title", "intro", "question", "progress", "findings", "next_actions", "boundaries",
              "reference_links", "related_ids", "source_ids", "node_tags", "personal_next_step"}
    if update:
        rows = batch["nodes"]
        if not isinstance(rows, list) or not 1 <= len(rows) <= 200:
            raise ValueError("Use 1 to 200 updates.")
        for row in rows:
            if (not isinstance(row, dict) or not node_id(row.get("id")) or row["id"] in parents or
                    not isinstance(row.get("expected"), str) or not re.fullmatch("[0-9a-f]{64}", row["expected"]) or
                    row.keys() - fields - {"id", "expected", "replace"} or not row.keys() & fields):
                raise ValueError("Supply distinct IDs, expected from inspect-nodes, and only the requested fields.")
            parents[row["id"]] = None
        return parents

    def visit(rows, parent=None, depth=1):
        if not isinstance(rows, list) or (depth == 1 and not rows) or (rows and depth > 100):
            raise ValueError("Provide a nonempty tree of at most 100 levels.")
        for row in rows:
            if not isinstance(row, dict) or not node_id(row.get("key")) or row["key"] in parents:
                raise ValueError("Every node needs a unique key (letters, digits or hyphens).")
            if "reference_to" in row:
                if set(row) != {"key", "reference_to"}:
                    raise ValueError("A shared leaf accepts only key and reference_to.")
            elif (row.keys() - fields - {"key", "children"} or not isinstance(row.get("title"), str)
                  or not row["title"].strip()):
                raise ValueError("Check the node title and supported fields.")
            parents[row["key"]] = parent
            if len(parents) > 200:
                raise ValueError("A batch can contain at most 200 nodes.")
            if "children" in row:
                visit(row["children"], row["key"], depth + 1)
    visit(batch["nodes"])
    return parents


def check_batch_receipt(reply, args, parents):
    mapping = reply.get("mapping") if isinstance(reply, dict) else None
    if (isinstance(mapping, dict) and mapping.keys() == parents.keys()
            and reply.get("status") in ("created", "already_created")
            and reply.get("batch_id") == args["batch_id"] and reply.get("project_id") == args["project"]
            and "parent_id" in reply and reply["parent_id"] == args.get("under")
            and reply.get("html_synced") is True and type(reply.get("count")) is int
            and reply["count"] == len(parents)
            and all(isinstance(v, str) and v.startswith("user-") and UUID.fullmatch(v[5:])
                    and v not in (args["project"], args.get("under")) for v in mapping.values())
            and len(set(mapping.values())) == len(parents)
            and reply.get("node_ids") == [mapping[k] for k in parents]
            and reply.get("parent_ids") == [mapping[p] if p else args.get("under") for p in parents.values()]):
        return
    raise ValueError("Invalid batch receipt. Check Change History and retry only the identical batch.")


class SingleOption(argparse.Action):
    """Reject ambiguous write destinations before creating any page request."""

    def __call__(self, parser, namespace, values, option_string=None):
        if getattr(namespace, self.dest, None) is not None:
            raise argparse.ArgumentError(self, "specify this option only once")
        setattr(namespace, self.dest, True if self.nargs == 0 else values)


def parser():
    label = read_workspace(ROOT)["label"]
    commands = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    commands.add_argument("--page", action=SingleOption, help="Specify the tab ID reported by pages. Defaults to the most recently focused tab.")
    actions = commands.add_subparsers(dest="action", required=True)
    for name, help_text in (
        ("pages", f"查看已连接的{label}标签页"), ("actions", "查看已接入的网页动作"),
        ("view", "读取当前项目、选中节点和视图")
    ):
        actions.add_parser(name, help=help_text)
    actions.add_parser("controls", help="读取当前网页控件和右键菜单目标").add_argument("--query")
    actions.add_parser('storage', help='查询存储占用及可清理量')
    for action, label in [('storage-query', '筛选存储条目'), ('storage-preview', '预览清理方案')]:
        command = actions.add_parser(action, help=label)
        for field in ('category', 'project', 'status', 'since', 'before', 'query'):
            command.add_argument('--' + field)
        command.add_argument('--id', dest='ids', action='append', help='精确条目编号，可重复')
        command.add_argument('--offset', type=int, default=0)
        command.add_argument('--limit', type=int, default=50)
    actions.add_parser('storage-request', help='将指定方案交给用户在网页确认').add_argument('plan')
    nodes = actions.add_parser("nodes", help="跨项目查节点、标签或正文关键词")
    nodes.add_argument("--query")
    nodes.add_argument("--tag")
    nodes.add_argument("--project", help=f"{label}返回的项目根节点 ID")
    batch = actions.add_parser("create-nodes", allow_abbrev=False,
        help="Create one tree or forest in the active project. Requires an explicit --page.",
        description="Create personal nodes as one undoable batch on the specified connected page. "
                    "Use the same file, destination and batch_id to check an uncertain result.",
        epilog='UTF-8 JSON: {"batch_id":"d3806edd-c888-40ac-8ed5-8ee34333a969","nodes":'
               '[{"key":"n","title":"Topic","children":[{"key":"c","title":"Example"}]}]}. '
               'See OVERVIEW_ASSISTANT.md for supported detail fields and limits.')
    batch.add_argument("--project", required=True, action=SingleOption, metavar="PROJECT_ROOT_ID")
    place = batch.add_mutually_exclusive_group(required=True)
    place.add_argument("--under", action=SingleOption, metavar="PARENT_ID")
    place.add_argument("--free", action=SingleOption, nargs=0, help="Create free roots in this project.")
    batch.add_argument("--file", required=True, action=SingleOption, metavar="BATCH_JSON")
    for name, help_text in (
        ("inspect-nodes", "Read exact IDs and expected digests before editing. No tasks or notes."),
        ("update-nodes", "Update named fields of existing nodes in one undoable batch. Use inspect-nodes first."),
        ("batch-status", "Check saved batch, offline synchronization and local preview permissions without prompting."),
        ("batch-preview", "Ask the user once on this computer to allow previews of the saved files. Poll batch-status.")):
        command = actions.add_parser(name, allow_abbrev=False, help=help_text, description=help_text)
        command.add_argument("--project", required=True, action=SingleOption, metavar="PROJECT_ROOT_ID")
        if name == "inspect-nodes":
            command.add_argument("ids", nargs="+", metavar="NODE_ID")
        elif name == "update-nodes":
            command.add_argument("--file", required=True, action=SingleOption, metavar="BATCH_JSON")
        else:
            command.add_argument("--batch-id", required=True, action=SingleOption, metavar="UUID")
    paste = actions.add_parser("paste", allow_abbrev=False,
        help="Copy a saved node by ID. Requires --page PAGE_ID before paste. Does not use the clipboard.")
    paste.add_argument("source", metavar="SOURCE_ID")
    destination = paste.add_mutually_exclusive_group(required=True)
    destination.add_argument("--under", action=SingleOption, metavar="NODE_ID", help="Create a child of this exact node.")
    destination.add_argument("--free", action=SingleOption, metavar="PROJECT_ID", help="Create a parentless root in this project.")
    paste.add_argument("--branch", action="store_true", help="Include descendants, even when collapsed.")
    link = actions.add_parser("link", allow_abbrev=False, help="Add a one-way related-node link. Requires --page PAGE_ID before link.")
    link.add_argument("source", metavar="FROM_ID")
    link.add_argument("target", metavar="TO_ID")
    tasks = actions.add_parser("tasks", help="查 AI 任务")
    tasks.add_argument("--query")
    tasks.add_argument("--node", help="节点 ID")
    for name, help_text in (
        ("node", "读指定节点正文和材料"), ("locate", "在当前网页定位节点"),
        ("task", "读 AI 任务原文及回执"), ("open-task", "在网页展开指定 AI 任务"),
        ("open-app", "打开该任务对应的 Codex 对话"),
        ("click", "触发 controls 返回的按钮或链接"), ("context", "打开 controls 返回的目标的右键菜单")
    ):
        command = actions.add_parser(name, help=help_text)
        command.add_argument("id")
        if name == "node":
            command.add_argument("--disk", action="store_true", help="直接读取已保存的节点详情，网页打开时也可使用")
    fill = actions.add_parser("fill", help="填写输入、选择下拉项或勾选")
    fill.add_argument("id")
    fill.add_argument("value")
    fill.add_argument("--boolean", action="store_true", help="将值 true/false 作为勾选状态")
    return commands


def main(argv=None):
    parsed = vars(parser().parse_args(argv))
    action, requested_page = parsed.pop("action"), parsed.pop("page")
    disk = parsed.pop("disk", False)
    directory = ROOT / "interactions"
    try:
        pages = [] if disk else live_pages(directory)
        if action == "pages":
            result = pages
        elif action == 'node' and (disk or (not pages and not requested_page)):
            result = offline_node(ROOT, parsed['id'])
        else:
            matching = next((page for page in pages if not requested_page or page["page"] == requested_page), None)
            if not matching:
                raise ValueError("没有已连接的标签页。请打开本目录的网页，连接目录后切回该页一次。")
            if action in ("paste", "link", "create-nodes", "inspect-nodes", "update-nodes", "batch-status", "batch-preview"):
                check_write_page(matching, requested_page, directory)
            if parsed.pop("boolean", False):
                if parsed["value"] not in ("true", "false"):
                    raise ValueError("--boolean 需要 true 或 false。")
                parsed["value"] = parsed["value"] == "true"
            args = {key: value for key, value in parsed.items() if value is not None}
            batch = action in ("create-nodes", "update-nodes")
            query = action in ("inspect-nodes", "batch-status", "batch-preview")
            if batch:
                parents = batch_input(args, update=action == "update-nodes")
            if query:
                if not node_id(args["project"]):
                    raise ValueError("Specify the exact project root ID.")
                if action == "inspect-nodes":
                    ids = args["ids"]
                    if not (1 <= len(ids) <= 200 and len(ids) == len(set(ids)) and all(map(node_id, ids))):
                        raise ValueError("Specify 1 to 200 distinct IDs.")
                elif not UUID.fullmatch(args["batch_id"]) or args["batch_id"] != args["batch_id"].lower():
                    raise ValueError("Specify the lowercase batch UUID.")
            timeout = 100 if action.startswith("storage") or action == "paste" or batch or query else REPLY_TIMEOUT
            try:
                result = request(directory, matching["page"], action, args, timeout=timeout)
            except OSError as exc:
                if batch or action == "batch-preview":
                    raise ValueError("Batch result unknown. Verify history or retry only the identical batch.") from exc
                raise
            if action == "create-nodes":
                check_batch_receipt(result, args, parents)
            elif action == "update-nodes":
                if not (isinstance(result, dict) and result.get("status") in ("updated", "already_updated")
                        and result.get("batch_id") == args["batch_id"] and result.get("project_id") == args["project"]
                        and result.get("node_ids") == list(parents) and result.get("html_synced") is True
                        and type(result.get("count")) is int and result["count"] == len(parents)):
                    raise ValueError("Unverified update. Use batch-status before retrying.")
            elif query:
                if not isinstance(result, dict) or result.get("project_id") != args["project"]:
                    raise ValueError("Unverified project.")
                if action == "inspect-nodes":
                    rows = result.get("nodes")
                    if (not isinstance(rows, list) or not all(isinstance(r, dict) and isinstance(r.get("expected"), str)
                            and re.fullmatch("[0-9a-f]{64}", r["expected"]) for r in rows)
                            or [r.get("id") for r in rows] != ids):
                        raise ValueError("Unverified node response.")
                elif result.get("batch_id") != args["batch_id"] or result.get("status") not in (
                        "created", "updated", "undone", "not_found", "changed", "incomplete", "awaiting_user"):
                    raise ValueError("Unverified batch response.")
            elif action == "paste":
                check_paste_receipt(result, args)
            elif action == "link":
                check_link_receipt(result, args)
            elif action == "open-app":
                result = open_codex(result)
            elif action == "node":
                result = add_local_paths(result)
    except (OSError, ValueError) as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False))
        return 1
    print(json.dumps({"ok": True, "result": result}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
