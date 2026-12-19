"""Query and operate the connected research overview from a Codex conversation."""
from __future__ import annotations

import argparse
import json
import os
import re
from pathlib import Path
import sys
import time
from urllib.parse import urlsplit
from urllib.request import url2pathname
import uuid

from file_lock import file_lock
from workspace import read_workspace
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
        if (page and page.get("schema_version") == 1 and page.get("page") == path.stem
                and page.get("closed") is False
                and type(page.get("heartbeat")) in (int, float)
                and 0 <= now - page["heartbeat"] < PAGE_MAX_AGE * 1000
                and type(page.get("last_focus")) in (int, float)):
            pages.append(page)
    return sorted(pages, key=lambda page: (page.get("focused") is True, page["last_focus"], page["page"]), reverse=True)


def request(directory: Path, page: str, action: str, args: dict, timeout=REPLY_TIMEOUT):
    filename = f"{page}.json"
    command = directory / "assistant-requests" / filename
    response = directory / "assistant-responses" / filename
    ident = str(uuid.uuid4())
    with file_lock(command.with_suffix(".lock"), timeout=timeout):
        deadline = time.monotonic() + timeout
        atomic_json(command, {
            "schema_version": 1, "page": page, "id": ident, "action": action, "args": args,
            "expires": int((time.time() + timeout) * 1000),
        })
        try:
            while time.monotonic() < deadline:
                reply = read_object(response)
                if reply and reply.get("schema_version") == 1 and reply.get("page") == page and reply.get("id") == ident:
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


def parser():
    label = read_workspace(ROOT)["label"]
    commands = argparse.ArgumentParser(description=__doc__)
    commands.add_argument("--page", help="Specify the tab ID reported by pages. Defaults to the most recently focused tab.")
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
            if parsed.pop("boolean", False):
                if parsed["value"] not in ("true", "false"):
                    raise ValueError("--boolean 需要 true 或 false。")
                parsed["value"] = parsed["value"] == "true"
            args = {key: value for key, value in parsed.items() if value is not None}
            result = request(directory, matching["page"], action, args, timeout=100 if action.startswith("storage") else REPLY_TIMEOUT)
            if action == "open-app":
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
