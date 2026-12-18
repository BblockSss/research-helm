"""Read user AI requests and write version-bound results. Never reads private notes.

Examples:
  python tools/interaction_tasks.py list --project PROJECT_ID
  python tools/interaction_tasks.py handoff --id UUID
  python tools/interaction_tasks.py result --id UUID --revision 1 --token TOKEN --status done --response-file local/reply.txt
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
if __package__:
    from .file_lock import file_lock
    from .workspace import read_workspace
else:
    from file_lock import file_lock
    from workspace import read_workspace

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "interactions"
PYTHON_GUIDE = "运行舰桥脚本时，python 指舰桥目录下的 runtime/python/python.exe，缺失时才用系统 Python。"
UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", re.IGNORECASE)


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8-sig")) if path.exists() else None


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def digest(record):
    return hashlib.sha256(json.dumps(record, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def atomic_json(path, value, *, deadline=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    try:
        temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        if deadline is not None and time.monotonic() >= deadline:
            raise TimeoutError('写入等待超时，请重试。')
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def request_path(directory: Path, ident: str):
    if not re.fullmatch(r"[a-zA-Z0-9-]{8,80}", ident):
        raise ValueError("Invalid request id")
    return directory / "requests" / f"{ident}.json"


def validate_request(record, ident):
    if not isinstance(record, dict) or record.get("schema_version") != 1 or record.get("id") != ident or record.get("kind") != "request" or not isinstance(record.get("revision"), int) or record["revision"] < 1 or not isinstance(record.get("body"), str):
        raise ValueError(f"Invalid request: {ident}")


def current_request(directory, ident, revision=None):
    record = read(request_path(directory, ident))
    validate_request(record, ident)
    if record.get("deleted") or (revision is not None and record["revision"] != revision):
        raise ValueError("Request was withdrawn or edited; reread it before proceeding")
    return record


def claim_path(directory, ident):
    request_path(directory, ident)
    return directory / "claims" / f"{ident}.json"


def project_catalog():
    projects = {ROOT.name: {"directory": str(ROOT), "agents": str(ROOT / "AGENTS.md"),
                           "state": str(ROOT / "project-memory" / "STATE.md")}}
    for entry in read(ROOT / "data" / "projects.json")["projects"]:
        directory = (ROOT.parent / entry["directory"]).resolve()
        if 'base_id' in entry:
            from base_store import current, folder
            catalog = read(folder(ROOT, entry['base_id']) / 'catalog.json')
            if not catalog:
                raise ValueError(f"缺少项目资料目录：{entry['base_id']}")
            base, _ = current(ROOT, entry['base_id'])
            project_id = entry['base_id']
            state = ROOT.parent / base.get('project_overrides', {}).get('state_path', catalog['project']['state_path'])
        else:
            publication = read(directory / entry["overview"])["project"]
            project_id = publication["root_id"]
            state = directory / publication['state_path']
        projects[entry["directory"]] = {"root_id": project_id, "directory": str(directory), "agents": str(directory / "AGENTS.md"),
                                        "state": str(state.resolve())}
    return projects


def project_key(record, catalog):
    project_id = record.get("project_id")
    matches = [key for key, info in catalog.items() if project_id and info.get("root_id") == project_id]
    if len(matches) != 1:
        raise ValueError("找不到唯一的项目登记，请刷新后核对任务。")
    return matches[0]


def recycled_projects(directory):
    registry = read(directory.parent/'data/projects.json') or {}
    return {row['entry']['base_id'] for row in registry.get('project_trash', [])}


def pending(directory: Path, project: str | None = None, include_done=False):
    archived = recycled_projects(directory)
    rows = []
    for path in sorted((directory / "requests").glob("*.json")):
        record = read(path)
        validate_request(record, path.stem)
        if record.get("project_id") in archived or record.get("deleted") or (project and record.get("project_id") != project):
            continue
        result = read(directory / "results" / f"{record['id']}.r{record['revision']}.json")
        if result and (result.get("request_id") != record["id"] or result.get("request_revision") != record["revision"] or result.get("status") not in {"working", "blocked", "done"}):
            raise ValueError(f"Invalid result for {record['id']}")
        if include_done or not result or result["status"] != "done":
            rows.append({"request": record, "result": result, "claim": read(claim_path(directory, record["id"]))})
    return rows


def claim(directory, ident, revision, owner, execution_project, scope, takeover=None, reason=None, *, read_only=False):
    if not owner.strip() or not scope.strip():
        raise ValueError("Owner and write scope are required")
    with file_lock(directory / ".queue.lock"):
        record = current_request(directory, ident, revision)
        if record.get("project_id") in recycled_projects(directory):
            raise ValueError("请先从回收站恢复此项目")
        # A legacy directory argument may verify the binding, never override it.
        current = project_key(record, project_catalog())
        if execution_project is not None and execution_project != current:
            raise ValueError("任务与项目目录不匹配，请核对最新记录。")
        execution_project = current
        result = read(directory / "results" / f"{ident}.r{revision}.json")
        if result and result.get("status") == "done":
            raise ValueError("This revision is already done")
        previous = read(claim_path(directory, ident))
        active = previous and previous.get("status") == "active"
        if takeover:
            if not active or previous["token"] != takeover or not reason or not reason.strip():
                raise ValueError("Takeover requires the current token and a reason; reread the claim")
        elif active:
            raise ValueError(f"Already claimed by {previous['owner']}; release or explicitly hand over first")
        # Readers may run alongside a writer; edits to shared project state still have one owner.
        if not read_only:
            for path in (directory / "claims").glob("*.json"):
                other = read(path)
                if (other and other["request_id"] != ident and other["status"] == "active"
                        and other["execution_project"] == execution_project and not other.get("read_only")):
                    raise ValueError(f"Execution project is busy: {other['owner']} owns {other['request_id']}")
        timestamp = now()
        history = list(previous.get("history", [])) if previous else []
        history.append({"event": "takeover" if takeover else "claim", "owner": owner, "revision": revision,
                        "execution_project": execution_project, "scope": scope, "reason": reason or "", "at": timestamp})
        value = {"schema_version": 1, "request_id": ident, "request_revision": revision,
                 "request_sha256": digest(record), "owner": owner, "token": uuid.uuid4().hex,
                 "execution_project": execution_project, "scope": scope, "status": "active",
                 "claimed_at": timestamp, "updated_at": timestamp, "history": history}
        if read_only:
            value["read_only"] = True
        elif record.get('agent_role') == 'overview-editor':
            job = request_job(directory, record, owner)
            guard = (job or {}).get('edit_input')
            root = directory.parent
            registry = read(root/'data/projects.json') or {}
            if any(p.get('base_id') == record['project_id'] for p in registry.get('projects', [])):
                if guard is None:
                    if job is not None or service_batch_id(owner):
                        raise ValueError('编辑任务尚未取得开工时的正文。')
                    from node_view import read_node
                    from node_text_edit import write_basis
                    guard = write_basis(read_node(root, record['project_id'], record['node_id'], for_edit=True))
                value['edit_input'] = guard
        if read(request_path(directory, ident)) != record:
            raise ValueError("Request changed during claiming; reread it")
        atomic_json(claim_path(directory, ident), value)
        return value


def owned_claim(directory, ident, token):
    value = read(claim_path(directory, ident))
    if not value or value.get("status") != "active" or not token or value.get("token") != token:
        raise ValueError("An active claim with the matching owner token is required")
    return value


def release(directory, ident, token, reason):
    if not reason.strip():
        raise ValueError("Release requires a handoff reason")
    with file_lock(directory / ".queue.lock"):
        value = owned_claim(directory, ident, token)
        value["status"] = "released"
        value["updated_at"] = now()
        value["history"].append({"event": "release", "owner": value["owner"], "reason": reason, "at": value["updated_at"]})
        atomic_json(claim_path(directory, ident), value)
        return value


def service_batch_id(owner):
    batch_id = owner.removeprefix('atlas-')
    return batch_id if owner.startswith('atlas-') and UUID.fullmatch(batch_id) else None


def request_job(directory, record, owner):
    """Find the service job bound to this owner and this exact task revision."""
    batch_id = service_batch_id(owner)
    if not batch_id:
        return None
    try:
        job = read(directory / "agent-jobs" / f"{batch_id}.json")
    except (OSError, ValueError):
        return None  # Optional metadata must never block a result.
    if not isinstance(job, dict) or job.get("id") != batch_id or job.get("project_id") != record.get("project_id"):
        return None
    requests = job.get("requests")
    if isinstance(requests, list) and any(
        isinstance(item, dict) and all(item.get(key) == record.get(key) for key in ("id", "revision", "body", "updated_at"))
        for item in requests
    ):
        return job
    return None


def result_thread_id(directory, record, owner):
    thread_id = (request_job(directory, record, owner) or {}).get('thread_id')
    return thread_id if isinstance(thread_id, str) and UUID.fullmatch(thread_id) else None


def write_result(directory: Path, ident: str, revision: int, status: str, response: str, token=None, *, written_files=()):
    with file_lock(directory / ".queue.lock"):
        record = current_request(directory, ident, revision)
        if status not in {"working", "blocked", "done"} or not response.strip():
            raise ValueError("A valid status and nonempty response are required")
        value = owned_claim(directory, ident, token)
        if written_files and value.get("read_only"):
            raise ValueError("Read-only claims cannot report written project files")
        if value["request_revision"] != revision or value["request_sha256"] != digest(record):
            raise ValueError("Request changed after claiming; release and reread before continuing")
        result = {"schema_version": 1, "request_id": ident, "request_revision": revision, "status": status,
                  "response": response, "updated_at": now(), "owner": value["owner"],
                  "execution_project": value["execution_project"]}
        if written_files:
            result["written_files"] = list(dict.fromkeys(str(Path(path).resolve()) for path in written_files))
        if status == "done":
            thread_id = result_thread_id(directory, record, value["owner"])
            if thread_id:
                result["thread_id"] = thread_id
        if read(request_path(directory, ident)) != record:
            raise ValueError("Request changed during result writing; no completion was published")
        atomic_json(directory / "results" / f"{ident}.r{revision}.json", result)
        value["updated_at"] = result["updated_at"]
        if status == "done":
            value["status"] = "done"
            value["history"].append({"event": "done", "owner": value["owner"], "revision": revision, "at": value["updated_at"]})
        atomic_json(claim_path(directory, ident), value)
        return result


def handoff(directory, ident):
    record = current_request(directory, ident)
    editor = record.get("agent_role") == "overview-editor"
    assignment = read(claim_path(directory, ident))
    catalog = project_catalog()
    target = project_key(record, catalog)
    label = read_workspace(ROOT)['label']
    lines = [f"请按接手入口处理这条{label}留言：{directory / 'README.md'}",
             f"任务 ID：{ident}；复制时版本：{record['revision']}。执行前重读原文，以最新版本为准。",
             f"原文：{request_path(directory, ident)}", f"留言位置：{record.get('node_title', record['node_id'])}"]
    lines.append(PYTHON_GUIDE)
    registry = read(ROOT / 'data' / 'projects.json') or {}
    versioned = any(entry.get('base_id') == record['project_id'] for entry in registry.get('projects', []))
    if versioned:
        lookup = ROOT / 'tools' / 'overview_assistant.py'
        lines += [f'开工时读取当前节点：python "{lookup}" node "{record["node_id"]}" --disk',
                  'effective_node 是已经保存的当前正文，pending_research 列出待确认的项目提交。']
    if editor:
        lines += [f"任务角色：独立{label}编辑 agent（overview-editor），不接续研究或{label}项目会话。",
                  f"工作目录：{ROOT / 'agents' / 'overview-editor'}",
                  f"必读编辑规范：{ROOT / 'agents' / 'overview-editor' / 'AGENTS.md'}",
                  "仅优化选中原节点详情，核对相关来源；写回前检查当前修订。"]
        if versioned:
            lines.append("认领后用任务工具 save-edit --id 留言ID --token 认领token --fields-file 改写稿.json。程序保存到 interactions/node-edits 并保留撤销记录。手动接手时，认领后重读正文再改写。")
    else:
        context = catalog[target]
        lines += [f"工作目录：{context['directory']}", f"必读规则：{context['agents']}", f"当前状态：{context['state']}"]
    if assignment and assignment["status"] == "active":
        lines.append(f"目前由 {assignment['owner']} 认领版本 {assignment['request_revision']}；先核对交接，不重复执行。")
    lines += ["先核对用户安排及完成条件，运行任务工具 claim 后再修改文件；认领不自动扩大授权范围。",
              "完成条件：满足下列留言的明确要求，给出验证结果；含糊之处先澄清。",
              ("核对主结论与证据性质，按编辑规范写回并验证；不改研究记录、节点结构或科学核验日期。用认领 token 写回对应版本 results；需要中断时 release 并留下接续说明。" if editor else
               (f"只读任务直接回答。涉及研究进展时更新项目记录，若要提交{label}正文，使用 build.py --propose 并附 --task-id 本条ID --claim-token 认领token。"
                if versioned else "按留言范围核对项目记录并验证。") +
               "用认领 token 写回对应版本 results；需要中断时 release 并留下接续说明。"),
              f"任务工具：{ROOT / 'tools' / 'interaction_tasks.py'}", "用户留言原文：", record["body"]]
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    listing = sub.add_parser("list")
    listing.add_argument("--project")
    listing.add_argument("--all", action="store_true", help="Include completed tasks")
    sub.add_parser("projects")
    hand = sub.add_parser("handoff")
    hand.add_argument("--id", required=True)
    claiming = sub.add_parser("claim")
    claiming.add_argument("--id", required=True)
    claiming.add_argument("--revision", type=int, required=True)
    claiming.add_argument("--owner", required=True)
    claiming.add_argument("--execution-project", help=argparse.SUPPRESS)
    claiming.add_argument("--scope", required=True, help="Expected files and work boundaries")
    claiming.add_argument("--read-only", action="store_true", help="Read and answer without modifying project files")
    claiming.add_argument("--takeover", help="Current token; only after the old worker is confirmed stopped")
    claiming.add_argument("--reason")
    releasing = sub.add_parser("release")
    releasing.add_argument("--id", required=True)
    releasing.add_argument("--token", required=True)
    releasing.add_argument("--reason", required=True)
    editing = sub.add_parser('save-edit', help='按认领的节点和开工版本保存正文改写')
    editing.add_argument('--id', required=True)
    editing.add_argument('--token', required=True)
    editing.add_argument('--fields-file', required=True, type=Path, help='UTF-8 JSON，栏目路径和改好的文字')
    result = sub.add_parser("result")
    result.add_argument("--id", required=True)
    result.add_argument("--revision", type=int, required=True)
    result.add_argument("--token", required=True)
    result.add_argument("--status", choices=("working", "blocked", "done"), required=True)
    result.add_argument("--response-file", type=Path, required=True)
    result.add_argument("--written-file", type=Path, action="append", default=[], help="File containing a delivered result; repeat for multiple files")
    args = parser.parse_args()
    try:
        if args.command == "list":
            value = pending(DATA, args.project, args.all)
        elif args.command == "projects":
            value = project_catalog()
        elif args.command == "handoff":
            print(handoff(DATA, args.id))
            return
        elif args.command == "claim":
            value = claim(DATA, args.id, args.revision, args.owner, args.execution_project, args.scope, args.takeover, args.reason,
                          read_only=args.read_only)
        elif args.command == "release":
            value = release(DATA, args.id, args.token, args.reason)
        elif args.command == 'save-edit':
            from node_text_edit import save
            value = save(DATA, args.id, args.token, json.loads(args.fields_file.read_text(encoding='utf-8-sig')))
            assignment = owned_claim(DATA, args.id, args.token)
            if not request_job(DATA, current_request(DATA, args.id), assignment['owner']):
                from node_agent import publish_task_updates
                try:
                    publish_task_updates(ROOT)
                except (ValueError, OSError) as error:
                    raise ValueError(f'正文已落盘，HTML 同步失败。可用同一改写稿重试：{error}') from error
        else:
            value = write_result(DATA, args.id, args.revision, args.status, args.response_file.read_text(encoding="utf-8-sig"),
                                 args.token, written_files=args.written_file)
    except (ValueError, OSError) as error:
        parser.exit(2, str(error) + "\n")
    if args.command == 'claim':
        value = {key:item for key,item in value.items() if key != 'edit_input'}
        if not value.get('read_only') and (ROOT / 'data/bases').is_dir():
            value['research_submission'] = '提交当前节点研究更新时，在 build.py --propose 命令后附 --task-id 本条ID --claim-token 本次token'
    print(json.dumps(value, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
