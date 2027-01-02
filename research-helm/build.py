"""Build the offline research overview using Python's standard library."""
from __future__ import annotations

import argparse
import base64
import copy
import hashlib
from html import escape
import json
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote, urlsplit

try:
    from tools import release_examples, workspace as workspace_config
    from tools.workspace import read_workspace, release_path
except ModuleNotFoundError as error:
    if error.name not in {"tools", "tools.workspace"}:
        raise
    # The service and project command run with tools/ as their import root.
    import release_examples
    import workspace as workspace_config
    from workspace import read_workspace, release_path


ROOT = Path(__file__).resolve().parent
RESEARCH = ROOT.parent
WORKSPACE = read_workspace(ROOT)
OUTPUT = ROOT / WORKSPACE["html"]
CACHE = ROOT / "data" / "research.json"
REGISTRY = ROOT / "data" / "projects.json"
# LOCKED is accepted for existing publications; the UI renders these decisions
# as ordinary explanations rather than evidence labels.
# null deliberately means no label; missing or unknown status values still fail validation.
STATUSES = {None, "OVERVIEW", "VERIFIED", "WORKING", "OPEN", "QUESTIONED", "LOCKED", "UNKNOWN", "CONFLICT", "INVALIDATED"}
EDIT_FIELDS = {"title", "intro", "summary", "question", "progress", "findings", "personal_findings",
               "next_actions", "personal_next_step", "boundaries", "process_flow", "reference_links",
               "related_files", "related_ids", "status_note", "evidence_type", "node_tags"}
EMBEDDED_EDITS = re.compile(r'(<script id="research-node-edits" type="application/json">)(.*?)(</script>)', re.S)
EMBEDDED_WORKSPACE = re.compile(r'(<script id="research-workbench-state" type="application/json">)(.*?)(</script>)', re.S)


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


try:
    from tools import base_store, project_updates, research_history, material_files, project_locations
    from tools.file_lock import file_lock
    from tools.node_images import collect_node_images
except ImportError:
    import base_store, project_updates, research_history, material_files, project_locations
    from file_lock import file_lock
    from node_images import collect_node_images

def load_data(publication_overrides=None, registry_override=None, *, repair=False):
    registry = registry_override or base_store.read(REGISTRY)
    project_locations.check_all(ROOT, registry)
    if not base_store.is_versioned(ROOT, registry):
        return import_publications(publication_overrides, registry)
    if publication_overrides:
        raise ValueError('此工作区通过待确认改动更新基础正文。')
    for entry in registry['projects']:
        if 'base_id' in entry:
            continue
        if registry_override is None:
            raise ValueError('项目登记缺少基础正文入口')
        single = import_publications(registry_override={**registry, 'projects': [entry]})
        validate(single)
        project = single['projects'][0]
        base_store.initialize(ROOT, project, single['nodes'], single['sources'])
        entry['base_id'] = project['root_id']
    return base_store.collect(ROOT, registry, repair)

def citation_ids(item: dict, node_id: str) -> list[str]:
    ids = item.get("source_ids")
    require(isinstance(ids, list) and all(isinstance(key, str) and key.strip() for key in ids),
            f"source_ids 必须是来源编号列表: {node_id}")
    return ids


def import_publications(publication_overrides: dict | None = None, registry_override: dict | None = None) -> dict:
    """Collect explicitly registered, project-owned overview publications."""
    registry = registry_override if registry_override is not None else json.loads(REGISTRY.read_text(encoding="utf-8-sig"))
    require(registry.get("schema_version") == 1, "不支持的项目清单版本")
    require(bool(registry.get("projects")), "项目清单为空")
    data = {"title": registry["title"], "projects": [], "nodes": [], "sources": []}
    dates = []
    directories = set()
    for entry in registry["projects"]:
        directory = (RESEARCH / entry["directory"]).resolve()
        require(directory.is_relative_to(RESEARCH.resolve()) and directory != RESEARCH.resolve(), f"项目必须位于 research 内: {entry['directory']}")
        require(directory.is_dir() and directory not in directories, f"项目目录不存在或重复: {entry['directory']}")
        directories.add(directory)
        publication = (directory / entry["overview"]).resolve()
        require(publication.is_relative_to(directory) and publication.is_file(), f"项目发布文件不存在或超出项目: {entry['overview']}")
        raw = (publication_overrides or {}).get(publication)
        if raw is None:
            raw = publication.read_bytes()
        overview = json.loads(raw.decode("utf-8-sig"))
        require(overview.get("schema_version") == 1, f"不支持的发布版本: {publication}")
        project = copy.deepcopy(overview["project"])
        require(bool(project.get("code")), f"项目缺少代码: {publication}")
        datetime.strptime(overview["snapshot_date"], "%Y-%m-%d")
        roots = [node["id"] for node in overview["nodes"] if node["parent"] is None]
        require(roots == [project["root_id"]], f"发布文件应恰有本项目的一个根节点: {publication}")
        local_nodes = {node["id"] for node in overview["nodes"]}
        local_by_id = {node["id"]: node for node in overview["nodes"]}
        # Publications store only the reference's location and target. Resolve
        # its reading content from that target for the standalone page/cache.
        resolved = []
        for node in overview["nodes"]:
            if "reference_to" in node:
                target = local_by_id.get(node["reference_to"])
                require(target is not None and target is not node and "reference_to" not in target, f"引用必须指向本项目的原节点: {node['id']}")
                require(set(node) == {"id", "parent", "reference_to"}, f"引用节点只保存位置与指向，不复制正文: {node['id']}")
                node = {**copy.deepcopy(target), **node}
                node.pop("change_notice", None)
            resolved.append(node)
        overview["nodes"] = resolved
        local_sources = {source["id"] for source in overview["sources"]}
        for node in overview["nodes"]:
            require(node["parent"] is None or node["parent"] in local_nodes, f"父节点必须属于本项目: {node['id']}")
            references = list(citation_ids(node, node["id"]))
            for item in [*node["findings"], *node["next_actions"]]:
                references.extend(citation_ids(item, node["id"]))
            require(set(references) <= local_sources, f"项目必须自行提供引用的来源: {node['id']}")
        entrypoints = {}
        for key in ("state_path", "history_path"):
            target = (directory / project[key]).resolve()
            require(target.is_relative_to(directory) and target.is_file(), f"项目入口不存在或超出项目: {project[key]}")
            entrypoints[key] = target
            project[key] = Path(os.path.relpath(target, RESEARCH)).as_posix()
        normalized_sources = []
        source_paths = set()
        for source in overview["sources"]:
            item = copy.deepcopy(source)
            if source.get('kind') == 'folder':
                target = material_files.folder_path(directory, source["path"])
            else:
                target = (directory / source["path"]).resolve()
                source_paths.add(target)
            item["path"] = material_path(target, RESEARCH)
            normalized_sources.append(item)
        require(entrypoints["state_path"] in source_paths, f"发布摘要必须记录 STATE 入口及其来源指纹: {publication}")
        project.update(
            directory=Path(os.path.relpath(directory, RESEARCH)).as_posix(),
            overview_path=Path(os.path.relpath(publication, RESEARCH)).as_posix(),
            overview_sha256=hashlib.sha256(raw).hexdigest(),
            snapshot_date=overview["snapshot_date"],
        )
        data["projects"].append(project)
        data["nodes"].extend(overview["nodes"])
        data["sources"].extend(normalized_sources)
        dates.append(overview["snapshot_date"])
    project_locations.project_paths(data, registry)
    # The common date is a lower bound; each project retains its own review date.
    data["snapshot_date"] = min(dates)
    return data


def validate(data: dict) -> None:
    data = project_updates.visible_workspace(data)
    nodes, sources = data["nodes"], data["sources"]
    node_ids = {node["id"] for node in nodes}
    archived_ids = {ident for row in data.get("project_trash", []) for ident in row["members"]}
    source_ids = {source["id"] for source in sources}
    require(len(node_ids) == len(nodes), "节点 ID 重复")
    require(len(source_ids) == len(sources), "来源 ID 重复")
    project_roots = [project["root_id"] for project in data["projects"]]
    require((project_roots or "base_layouts" in data) and len(set(project_roots)) == len(project_roots), "项目根节点缺失或重复")
    require(set(project_roots) <= node_ids, "项目根节点不存在")
    roots = [node["id"] for node in nodes if node["parent"] is None]
    require(set(roots) == set(project_roots), "每个项目应有独立根节点；不能合并到公共根节点")
    by_id = {node["id"]: node for node in nodes}
    for source in sources:
        require(bool(source["title"] and source["path"]), f"来源字段不完整: {source['id']}")
        require(source.get("role", "related") in {"related", "background"}, f"未知文件用途: {source['id']}")
        if source.get("kind") == "folder":
            # Pending @source records also need rechecking on subsequent builds.
            checked_folder(source, data)
        else:
            require(source.get("kind", "file") == "file", f"未知材料类型: {source['id']}")
            require(bool(re.fullmatch(r"[a-f0-9]{64}", source.get("recorded_sha256", ""))), f"缺少来源核对时的指纹: {source['id']}")
        if source.get("document_date"):
            datetime.strptime(source["document_date"], "%Y-%m-%d")
    for node in nodes:
        ident = node["id"]
        personal_workspace = "base_layouts" in data
        user_authored = node.get("origin") == "user"
        if user_authored:
            require(bool(re.fullmatch(r"user-[0-9a-f-]{36}", ident, re.I)), f"用户节点标识无效: {ident}")
        if "reference_to" in node:
            target = by_id.get(node["reference_to"])
            require(target is not None and target is not node and "reference_to" not in target, f"无效引用原节点: {ident}")
            require(not any(other["parent"] == ident for other in nodes), f"引用节点不能包含子节点: {ident}")
            def project_root(item):
                visited = set()
                while item.get("parent") is not None:
                    require(item["id"] not in visited and item["parent"] in by_id, f"引用归属无效: {ident}")
                    visited.add(item["id"])
                    item = by_id[item["parent"]]
                return item["id"]
            require(project_root(node) == project_root(target), f"引用必须属于同一项目: {ident}")
        require(node["status"] in STATUSES, f"未知节点状态: {ident}")
        if "node_tags" in node:
            base_store.node_tags(node["node_tags"])
        if "work_status" in node:
            require(node["work_status"] in {"WORKING", "TODO", "OPEN"}, f"未知工作安排: {ident}")
        require(bool(node["title"]) and isinstance(node["summary"], str) and (personal_workspace or user_authored or bool(node["summary"])), f"节点正文不完整: {ident}")
        require(isinstance(node["question"], str), f"节点 question 必须是文本，可留空: {ident}")
        if "process_flow" in node and not (personal_workspace and node["process_flow"] is None):
            flow = node["process_flow"]
            require(isinstance(flow, dict) and all(isinstance(flow.get(key), str) and flow[key].strip() for key in ("title", "caption")), f"流程图须提供标题与说明: {ident}")
            steps = flow.get("steps")
            require(isinstance(steps, list) and bool(steps), f"流程图缺少步骤: {ident}")
            for step in steps:
                require(isinstance(step, dict) and all(isinstance(step.get(key), str) and step[key].strip() for key in ("actor", "title", "text")), f"流程步骤须提供角色、标题与内容: {ident}")
        links = node.get("reference_links", [])
        require(isinstance(links, list), f"参考链接必须是列表: {ident}")
        for link in links:
            require(isinstance(link, dict) and isinstance(link.get("title"), str) and link["title"].strip(), f"参考链接缺少标题: {ident}")
            url = link.get("url")
            require(isinstance(url, str) and not re.search(r"[\s\\]", url), f"参考链接地址无效: {ident}")
            parsed = urlsplit(url)
            require(parsed.scheme in {"http", "https"} and bool(parsed.hostname) and not parsed.username and not parsed.password, f"参考链接仅支持 HTTP(S) 网页: {ident}")
        for field in ("intro", "progress"):
            if field in node:
                require(isinstance(node[field], str) and (personal_workspace or user_authored or bool(node[field].strip())), f"节点 {field} 必须是文本，普通发布节点不能留空: {ident}")
        require(isinstance(node["status_note"], str) and (personal_workspace or bool(node["status_note"])), f"缺少证据解释: {ident}")
        if "change_notice" in node:
            notice = node["change_notice"]
            require(isinstance(notice, dict) and all(isinstance(notice.get(key), str) and notice[key].strip() for key in ("revision", "reason")), f"重要变更须提供 revision 和 reason: {ident}")
        if not user_authored or node["last_reviewed"] is not None:
            datetime.strptime(node["last_reviewed"], "%Y-%m-%d")
        if node.get("source_date"):
            datetime.strptime(node["source_date"], "%Y-%m-%d")
        refs = list(citation_ids(node, ident))
        # The node itself can be explanatory even when it has no list of points.
        explanatory = (node["status"] in (None, "OVERVIEW") and not node.get("process_flow")
                       and all(item.get("section") == "points" for item in node["findings"])
                       and not any(action["origin"] == "source" for action in node["next_actions"]))
        require(user_authored or explanatory or bool(refs), f"节点没有来源: {ident}")
        require(set(node["related_ids"]) <= node_ids | archived_ids, f"无效关联节点: {ident}")
        for finding in node["findings"]:
            if "title" in finding:
                require(isinstance(finding["title"], str) and bool(finding["title"].strip()), f"结论小标题必须是非空文本: {ident}")
            if "section" in finding:
                require(finding["section"] in {"direction", "points", "history"}, f"未知条目栏目: {ident}")
            require(finding["status"] in STATUSES - {"OVERVIEW"}, f"未知结论状态: {ident}")
            require(isinstance(finding.get("text"), str) and bool(finding["text"].strip()), f"条目缺少正文: {ident}")
            ids = citation_ids(finding, ident)
            require(finding.get("section") == "points" or bool(ids), f"结论缺少来源: {ident}")
            refs.extend(ids)
        for action in node["next_actions"]:
            require(action["origin"] in {"source", "suggestion"}, f"行动来源不明确: {ident}")
            require(bool(action["text"]), f"空行动: {ident}")
            refs.extend(citation_ids(action, ident))
            if action["origin"] == "source":
                require(bool(action["source_ids"]), f"来源行动缺少依据: {ident}")
        require(set(refs) <= source_ids, f"无效来源引用: {ident}: {set(refs) - source_ids}")
        seen = {ident}
        parent = node["parent"]
        while parent is not None:
            require(parent in by_id, f"父节点不存在: {ident} -> {parent}")
            require(parent not in seen, f"树存在循环: {ident}")
            seen.add(parent)
            parent = by_id[parent]["parent"]


def material_path(path: Path, base: Path) -> str:
    if path.anchor.lower() != base.resolve().anchor.lower():
        return path.as_posix()
    return Path(os.path.relpath(path, base)).as_posix()


def checked_folder(source, data):
    forbidden = {"recorded_sha256", "sha256", "excerpt", "excerpt_lines", "total_lines",
                 "excerpt_start", "excerpt_end", "excerpt_truncated", "excerpt_needs_review",
                 "tracking_id", "tracking_href"}
    require(not forbidden.intersection(source), f"文件夹不接受文件指纹、跟踪标识或摘录: {source['id']}")
    requested = material_files.folder_path(RESEARCH, source["path"])
    path = source_location(requested, data)
    require(path.is_dir(), f"来源文件夹不存在或路径不是目录: {source['path']}")
    return path


def source_location(requested, data):
    for row in data.get('project_trash', []):
        if row.get('folder_in_place'):
            continue
        original = RESEARCH / row['entry']['directory']
        if requested.is_relative_to(original):
            return ROOT / 'local/project-trash' / row['id'] / requested.relative_to(original)
    return requested


def enrich_sources(data: dict) -> None:
    registry = material_files.read_index(ROOT) if os.name == 'nt' else None
    for source in data["sources"]:
        folder = source.get('kind') == 'folder'
        if folder:
            path = checked_folder(source, data)
        else:
            requested = (RESEARCH / source["path"]).resolve()
            path = source_location(requested, data)
        if not folder and registry and path == requested:
            try:
                path = registry.resolve_known(source, requested)
            except FileNotFoundError:
                # A publication may refer to a replaced working document. Keep the
                # pre-existing drift checks; a live tracked open still checks identity.
                pass
            if path != requested:
                source['tracking_href'] = quote(material_path(requested, ROOT), safe='/:')
                if requested.drive != ROOT.drive:
                    source['tracking_href'] = requested.as_uri()
                source['path'] = material_path(path, RESEARCH)
        if not folder:
            require(path.is_file(), f"来源不存在: {source['path']}")
        relative = material_path(path, ROOT)
        source["href"] = path.as_uri() if Path(relative).is_absolute() else quote(relative, safe="/")
        source["exists"] = True
        if folder:
            continue
        # Research files are live documents. Keep the last reviewed fingerprint
        # separate from the bytes read for this build; drift is an agent reminder,
        # not a publication gate or an implicit review of the new content.
        if "excerpt_lines" not in source:
            checksum = hashlib.sha256()
            with path.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    checksum.update(chunk)
            source["sha256"] = checksum.hexdigest()
            continue
        require(path.suffix.lower() in {".md", ".tex", ".txt"}, f"该文件格式不支持文本摘录: {source['id']}")
        raw = path.read_bytes()
        digest = source["sha256"] = hashlib.sha256(raw).hexdigest()
        lines = raw.decode("utf-8-sig").splitlines()
        start, end = source["excerpt_lines"]
        require(type(start) is int and type(end) is int and 1 <= start <= end, f"摘录行号无效: {source['id']}")
        if end > len(lines) and digest != source["recorded_sha256"]:
            # A shortened live file can invalidate an old range. Keep its link,
            # omit the obsolete excerpt and ask the owning agent to check it.
            source.update(excerpt="", total_lines=len(lines), excerpt_needs_review=True)
            continue
        require(end <= len(lines), f"摘录行号无效: {source['id']}")
        excerpt_lines = []
        length = 0
        for number in range(start, end + 1):
            line = f"{number:>4}  {lines[number - 1]}"
            if length + len(line) > 18000:
                break
            excerpt_lines.append(line)
            length += len(line) + 1
        source.update(
            excerpt="\n".join(excerpt_lines),
            excerpt_start=start,
            excerpt_end=start + len(excerpt_lines) - 1,
            excerpt_truncated=len(excerpt_lines) < end - start + 1,
            total_lines=len(lines),
        )


def source_sync_report(data: dict) -> dict:
    """Non-blocking, project-scoped reminders; never accept a new hash for an agent."""
    owners = node_projects(data)
    projects = {project["root_id"]: project for project in data["projects"]}
    references = {source["id"]: {} for source in data["sources"]}
    for node in data["nodes"]:
        ids = set(node["source_ids"])
        for item in [*node["findings"], *node["next_actions"]]:
            ids.update(item["source_ids"])
        for ident in ids:
            references[ident].setdefault(owners[node["id"]], []).append({"id": node["id"], "title": node["title"]})
    changed = {}
    for source in data["sources"]:
        if source.get("kind") == "folder" or source["sha256"] == source["recorded_sha256"]:
            continue
        entry = changed.setdefault(source["path"], {
            "path": source["path"], "actual_sha256": source["sha256"], "references": []})
        entry["references"].append({
            "source_id": source["id"], "recorded_sha256": source["recorded_sha256"],
            "excerpt_needs_review": source.get("excerpt_needs_review", False),
            "projects": [{"project_id": ident, "directory": projects[ident]["directory"],
                          "overview_path": projects[ident]["overview_path"], "nodes": nodes}
                         for ident, nodes in references[source["id"]].items()],
        })
    return {"schema_version": 1, "kind": "source-sync-reminders", "blocking": False,
            "instruction": "来源变化只是同步线索。处理本次任务范围内的关联节点：有实质进展则补齐摘要；无语义影响则正文保持。核对后仅更新对应来源指纹，不推进科学日期。其他项目留待其 agent 处理，不阻止发布，不自动确认节点变更。",
            "sources": list(changed.values())}


def source_sync_output(data: dict) -> tuple[Path, bytes]:
    return (ROOT / "local" / "source-sync.json",
            (json.dumps(source_sync_report(data), ensure_ascii=False, indent=2) + "\n").encode("utf-8"))


def load_acknowledgements(data: dict) -> list:
    path = ROOT / "data" / "review-acknowledgements.json"
    if not path.exists():
        return []
    records = json.loads(path.read_text(encoding="utf-8"))
    require(records.get("schema_version") == 1 and isinstance(records.get("acknowledgements"), list), "用户确认记录无效")
    project_ids = {project["root_id"] for project in data["projects"]}
    seen = set()
    for record in records["acknowledgements"]:
        require(isinstance(record.get("id"), str) and record["id"] not in seen, "确认记录 ID 无效或重复")
        seen.add(record["id"])
        require(record.get("project_id") in project_ids, "确认记录引用未知项目")
        require(isinstance(record.get("request_id"), str) and isinstance(record.get("request_revision"), int) and record["request_revision"] > 0, "确认记录缺少用户依据")
        require(datetime.fromisoformat(record["acknowledged_at"]).tzinfo is not None, "确认记录缺少明确时间")
        require(isinstance(record.get("nodes"), list) and isinstance(record.get("removed"), list), "确认快照无效")
        snapshots = record["nodes"] + record["removed"]
        by_id = {node["id"]: node for node in snapshots}
        require(len(by_id) == len(snapshots), "确认快照包含重复节点")
        branch = record.get("branch_id")
        require(branch in {node["id"] for node in record["nodes"]} and branch != record["project_id"], "确认范围必须是明确子分支")
        for node in snapshots:
            visited = set()
            while node["id"] != branch:
                require(node["id"] not in visited and node.get("parent") in by_id, "确认快照超出指定分支或存在循环")
                visited.add(node["id"])
                node = by_id[node["parent"]]
    return records["acknowledgements"]


def math_style(vendor: Path) -> str:
    css = (vendor / "katex.min.css").read_text(encoding="utf-8")

    def embed_font(match: re.Match) -> str:
        font = base64.b64encode((vendor / "fonts" / match[1]).read_bytes()).decode("ascii")
        return f'src:url(data:font/woff2;base64,{font}) format("woff2")'

    # Keep the WOFF2 member of each upstream font stack and embed it in the page.
    return re.sub(r"src:url\(fonts/([\w-]+\.woff2)\)[^;}]*", embed_font, css)


def page_data(html: str) -> dict:
    match = re.search(r'<script\b[^>]*id=["\']research-data["\'][^>]*>(.*?)</script>', html, re.S)
    require(match is not None, "页面缺少嵌入数据")
    data = json.loads(match.group(1))
    require(isinstance(data, dict), "页面嵌入数据无效")
    return data


def node_projects(data: dict) -> dict:
    if 'base_members' in data:
        return {ident: project for project, members in data['base_members'].items() for ident in members}
    by_id = {node["id"]: node for node in data["nodes"]}
    owners = {}
    for node in by_id.values():
        root = node
        while root["parent"] is not None:
            root = by_id[root["parent"]]
        owners[node["id"]] = root["id"]
    return owners


def saved_node_edits(data: dict, workspace: dict | None = None) -> list:
    owners = display_owners(data)
    refs = {n["id"] for n in project_updates.visible_workspace(data)["nodes"] if n.get("reference_to")}
    for node in (workspace if workspace is not None else saved_workspace(data)).get("custom_nodes", []):
        owners[node["node_id"]] = node["project_id"]
        if node.get("reference_to"):
            refs.add(node["node_id"])
    records = []
    paths = (ROOT / "interactions" / "node-edits").glob("*.json")
    for path in sorted(paths, key=lambda path: path.name):
        ident = path.stem
        if ident not in owners or path.is_symlink() or not path.is_file():
            continue
        try:
            text = path.read_text(encoding="utf-8-sig")
        except FileNotFoundError:
            continue
        if not text:
            continue  # An initial browser write may have created its file handle.
        record = json.loads(text)
        require(isinstance(record, dict), f"节点编辑记录无效: {path.name}")
        base, changes = record.get("base"), record.get("changes")
        version = record.get("schema_version")
        fields = {"title", "intro"} if version == 1 else EDIT_FIELDS
        require(
            type(version) is int and version in {1, 2} and record.get("kind") == "node-edit" and record.get("node_id") == ident
            and record.get("project_id") == owners[ident]
            and type(record.get("revision")) is int and record["revision"] > 0
            and isinstance(record.get("updated_at"), str) and isinstance(base, dict) and isinstance(changes, dict)
            and all(isinstance(base.get(key), str) for key in ("title", "intro"))
            and changes.keys() <= fields and changes.keys() <= base.keys(),
            f"节点编辑记录无效: {path.name}",
        )
        if "node_tags" in changes:
            require(ident not in refs, f"引用不能单独设置节点标签: {ident}")
            base_store.node_tags(base["node_tags"])
            base_store.node_tags(changes["node_tags"])
        if changes:
            snapshot = {key: record[key] for key in ("schema_version", "kind", "node_id", "project_id", "revision", "updated_at", "changes")}
            snapshot["base"] = {key: base[key] for key in sorted(changes.keys() | {"title", "intro"})}
            records.append(snapshot)
    return records


def script_json(value) -> str:
    # Escape HTML openers and line separators in script data.
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":"))
            .replace("<", "\\u003c").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"))


def record_json(path: Path):
    try:
        text = path.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        return None
    return json.loads(text) if text else None


def display_owners(data):
    owners = node_projects(data)
    for project in data['projects']:
        reviewed = project.get('reviewed_inputs', {})
        for row in project.get('research_changes', []):
            if row['field'] == '@exists' and reviewed.get(row['key'], row['initial']) != row['token']:
                if row['present']:
                    owners[row['id']] = project['root_id']
                else:
                    owners.pop(row['id'], None)
    return owners


def saved_workspace(data: dict) -> dict:
    directory = ROOT / "interactions"
    state = record_json(directory / "workbench-state.json")
    snapshot = {}
    if state is not None:
        require(isinstance(state, dict) and state.get("schema_version") == 1
                and type(state.get("revision")) is int and state["revision"] > 0
                and isinstance(state.get("layouts"), dict) and isinstance(state.get("reviews"), dict)
                and isinstance(state.get("project_order"), list) and isinstance(state.get("history"), list),
                f"{WORKSPACE['label']}状态文件无效，原文件已保留。")
        snapshot.update({key: state[key] for key in ("layouts", "reviews", "project_order")})
    owners = display_owners(data)
    projects = {project["root_id"] for project in data["projects"]}
    removed = {i for p in projects for i in base_store.purged_ids(ROOT, p)}
    for folder, kind, id_key, field in (("custom-nodes", "custom-node", "node_id", "custom_nodes"),
                                        ("trash", "node-trash", "project_id", "trash"),
                                        ("work-status", "work-status", "node_id", "work_status")):
        rows = []
        for path in sorted((directory / folder).glob("*.json")):
            if path.is_symlink():
                continue
            row = record_json(path)
            if not isinstance(row, dict) or row.get("project_id") not in projects:
                continue
            ident = row.get(id_key)
            if kind != "node-trash" and ident in removed:
                continue
            if (kind == "custom-node" and ident in owners) or (kind == "work-status" and owners.get(ident) != row["project_id"]):
                continue
            require(row.get("schema_version") == 1 and row.get("kind") == kind and ident == path.stem
                    and type(row.get("revision")) is int and row["revision"] > 0
                    and isinstance(row.get("updated_at"), str), f"节点显示记录无效: {folder}/{path.name}")
            if kind == "custom-node":
                if "node_tags" in row:
                    require(not row.get("reference_to"), f"引用不能单独设置节点标签: {ident}")
                    base_store.node_tags(row["node_tags"])
                owners[ident] = row["project_id"]
            rows.append(row)
        if rows:
            snapshot[field] = rows
    return snapshot


def unpackaged_version():
    # A live service may load this builder with a pre-upgrade workspace module.
    # Read the new constant without reloading the service's shared module.
    if hasattr(workspace_config, "UNPACKAGED_VERSION"):
        return workspace_config.UNPACKAGED_VERSION
    from runpy import run_path
    return run_path(str(Path(__file__).resolve().parent / "tools/workspace.py"))["UNPACKAGED_VERSION"]


def render(data: dict, generated_at: str, *, embedded_edits: list | None = None, workspace: dict | None = None) -> str:
    # A reference for first use. Rebuilding preserves explicit confirmations
    # from the separate workbench state instead of accepting the current tree.
    if "base_layouts" in data:
        data["review_seed"] = {}
        data["review_acknowledgements"] = []
    else:
        seed = json.loads((ROOT / "data" / "review-baseline.json").read_text(encoding="utf-8"))
        require(seed.get("schema_version") == 1 and isinstance(seed.get("projects"), dict), "结构参照文件无效")
        data["review_seed"] = seed["projects"]
        # These immutable snapshots record explicit user instructions, not a new
        # baseline generated from the latest tree. Private message bodies stay out.
        data["review_acknowledgements"] = load_acknowledgements(data)
    workspace = saved_workspace(data) if workspace is None else workspace
    edits = saved_node_edits(data, workspace) if embedded_edits is None else embedded_edits
    release_file = release_path(ROOT)
    unpackaged = not release_file.is_file()
    release = {} if unpackaged else base_store.read(release_file)
    data["build"] = {
        "program_version": release["version"] if "version" in release else unpackaged_version(),
        "update_configured": bool(release.get("repository")),
        "overview_directory": ROOT.name,
        "interaction_entry": "interactions/README.md",
        "task_tool": "tools/interaction_tasks.py",
        "generated_at": generated_at,
        "node_count": len(data["nodes"]),
        "source_count": len(data["sources"]),
        "evidence_policy": "状态与摘要由研究 agent 维护；构建检查结构与文件可用性，不代表科学核验或用户确认。",
    }
    require(type(release.get("first_release", False)) is bool, "版本清单的首发标记无效")
    if release.get("first_release"):
        data["build"]["first_release"] = True
    template = (ROOT / "src" / "index.html").read_text(encoding="utf-8")
    css = math_style(ROOT / "src" / "vendor" / "katex") + "\n" + (ROOT / "src" / "style.css").read_text(encoding="utf-8")
    script = "\n".join((ROOT / "src" / name).read_text(encoding="utf-8") for name in ("vendor/jsdiff-8.0.2.js", "vendor/markdown-it-15.0.3.js", "vendor/katex/katex.min.js", "locale-en.js", "locale.js", "whats-new.js", "connection.js", "dismiss.js", "detail-resize.js", "review.js", "change-history.js", "review-diff.js", "review-revert.js", "node-references.js", "node-layout.js", "custom-nodes.js", "project-creator.js", "project-session.js", "web-assistant-session.js", "node-trash.js", "editor-insert.js", "node-editor.js", "inline-rename.js", "work-status.js", "todo-list.js", "base-versions.js", "branch-transfer.js", "assistant-batch.js", "node-paste.js", "workspace-bridge.js", "dialogues.js", "dialogue-ui.js", "interaction-store.js", "node-agent.js", "math-render.js", "content-images.js", "receipt-markdown.js", "material-reader.js", "assistant.js", "storage.js", "program-update.js", "interactions.js", "app.js"))
    licenses = (("jsdiff 8.0.2", "jsdiff-LICENSE.txt"), ("markdown-it 15.0.3", "markdown-it-LICENSE.txt"),
                ("markdown-it bundled dependencies", "markdown-it-BUNDLED-LICENSES.txt"),
                ("KaTeX 0.19.1", "katex/LICENSE"))
    notices = "".join(f"/*! {name}\n{(ROOT / 'src/vendor' / path).read_text(encoding='utf-8')}\n*/\n" for name, path in licenses)
    script = notices + script
    icon = (ROOT / "assets" / "icons" / "research_atlas_circuit_tree_official.ico").read_bytes()
    year = WORKSPACE["year"]
    default_node_style = WORKSPACE.get("default_node_style", 1)
    require(type(default_node_style) is int and default_node_style in (1, 2, 3, 4), "默认节点样式必须是 1、2、3 或 4")
    attributes = {
        "workspace-label": WORKSPACE["label"], "workspace-year": year,
        "workspace-id": WORKSPACE.get("workspace_id", ""), "history-namespace": WORKSPACE["history_namespace"], "workspace-scheme": WORKSPACE["scheme"],
        "default-node-style": str(default_node_style),
    }
    if unpackaged:
        attributes["unpackaged"] = "true"
    title = escape(data["title"])
    values = {"__WORKSPACE_ATTRIBUTES__": " ".join(f'data-{key}="{escape(value, quote=True)}"' for key, value in attributes.items()),
              "__WORKSPACE_TITLE__": title + (f" · {escape(year)}" if year else ""),
              "__WORKSPACE_LABEL__": title, "__WORKSPACE_BRAND__": f"<span>{title}</span>",
              "/*__STYLE__*/": css, "__DATA__": script_json(data), "__NODE_EDITS__": script_json(edits),
              "__RELEASE_EXAMPLES__": script_json(release_examples.for_page(ROOT, release)),
              "__WORKBENCH_STATE__": script_json(workspace), "/*__APP__*/": script,
              "__BRAND_ICON__": "data:image/x-icon;base64," + base64.b64encode(icon).decode("ascii")}
    for token in values:
        require(template.count(token) == 1, f"模板应恰含一个占位符: {token}")
    # One substitution pass avoids treating user/source text as a placeholder.
    return re.sub("|".join(map(re.escape, values)), lambda match: values[match.group()], template)


def validate_research_input(workspace, incoming):
    workspace = project_updates.visible_workspace(workspace)
    project = incoming['projects'][0]['root_id']
    owners = node_projects(workspace)
    base, _ = base_store.current(ROOT, project)
    catalog = base_store.read(base_store.folder(ROOT, project) / 'catalog.json')
    source_ids = {s['id'] for s in base_store.active_sources(catalog, base)}
    project_info = next(p for p in workspace['projects'] if p['root_id'] == project)
    source_ids.update(r['id'] for r in project_info.get('research_changes', []) if r['field'] == '@source')
    validate({**workspace,
              'projects': [p for p in workspace['projects'] if p['root_id'] != project] + incoming['projects'],
              'nodes': [n for n in workspace['nodes'] if owners[n['id']] != project] + incoming['nodes'],
              'sources': [s for s in workspace['sources'] if s['id'] not in source_ids] + incoming['sources']})


def attach_research_history(project, ledger=None):
    """Include the same offline summaries for builds and project creation."""
    ident = project["root_id"]
    if ledger is None:
        ledger = project_updates.read_ledger(ROOT, ident)
    if ledger["changes"] or ledger.get("history"):
        base, _ = base_store.current(ROOT, ident)
        removed = base_store.purged_ids(ROOT, ident)
        events = [e for e in research_history.legacy_history(ROOT, ledger, base) if e.get("nodeId") not in removed]
        if events:
            project["research_history"] = research_history.summaries(events)


def build_page(*, check: bool = False, request=None, project_move=False, updating=False) -> dict:
    # The installer may regenerate the page, but must not migrate user records.
    read_only = check or updating
    require(project_move or not (ROOT / "local/pending-project-trash.json").exists(),
            "项目回收或恢复尚未完成，请从项目菜单重试以恢复。")
    require(not (ROOT / "interactions/pending-branch-transfer.json").exists(),
            "跨项目移动尚未完成，请先在网页重新连接目录以恢复。")
    if not read_only:
        project_locations.check_all(ROOT, base_store.read(REGISTRY), register=True)
    collected = load_data(repair=not read_only)
    validate(collected)
    legacy_cache = "base_layouts" not in collected
    require(not updating or not legacy_cache, "此工作区需先在原版本完成数据迁移。")
    if not legacy_cache:
        registry = base_store.read(REGISTRY)
        revised_ledgers = []
        for entry, project in zip(registry['projects'], collected['projects']):
            ident = entry['base_id']
            catalog = base_store.read(base_store.folder(ROOT, ident) / 'catalog.json')
            ledger = project_updates.read_ledger(ROOT, ident)
            updated = project_updates.import_registered(ROOT, entry, catalog, ledger, import_publications,
                                                        lambda data: validate_research_input(collected, data), enrich_sources,
                                                        request=request)
            if updated != ledger:
                require(not read_only, f'项目 {ident} 有新的研究更新，请运行 build.py 生成待确认项')
                revised_ledgers.append((project_updates.ledger_path(ROOT, ident), updated))
                project['research_changes'] = updated['changes']
                project['publication_order'] = updated['publication_order']
            attach_research_history(project, updated)
        if revised_ledgers:
            validate(collected)
            for path, updated in revised_ledgers:
                base_store.write(path, base_store.encode(updated))
    cache_text = json.dumps(collected, ensure_ascii=False, indent=2) + "\n" if legacy_cache else None
    data = copy.deepcopy(collected)
    workspace = saved_workspace(data)
    embedded_edits = saved_node_edits(data, workspace)
    if os.name == 'nt' and not read_only:
        if legacy_cache:
            project_locations.startup(ROOT)
        material_files.register_workspace(ROOT, data, workspace, embedded_edits)
    enrich_sources(data)
    owners = node_projects(data)
    projects = {p["root_id"]: p["directory"] for p in data["projects"]}
    image_records = [(owners[n["id"]], n) for n in data["nodes"]]
    for project in data["projects"]:
        image_records.extend((project['root_id'], row['value']) for row in project.get('research_changes', [])
                             if row['field'] != '@source' and row['present'])
    image_records.extend((n["project_id"], n) for n in workspace.get("custom_nodes", []))
    image_records.extend((e["project_id"], e) for e in embedded_edits)
    collect_node_images(ROOT, projects, image_records, read_only)
    sync_path, sync_bytes = source_sync_output(data)
    reminders = source_sync_report(data)["sources"]
    now = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")
    if check:
        if legacy_cache:
            require(CACHE.is_file() and CACHE.read_text(encoding="utf-8") == cache_text, "项目摘要或清单已变化；请运行 python build.py 更新生成缓存与页面")
        require(OUTPUT.is_file(), "页面尚未生成，请先运行 python build.py")
        previous = OUTPUT.read_text(encoding="utf-8")
        built = page_data(previous)
        now = built["build"]["generated_at"]
        normalized = previous
        for pattern, value in ((EMBEDDED_EDITS, embedded_edits), (EMBEDDED_WORKSPACE, workspace)):
            slot = pattern.search(normalized)
            require(slot is not None and json.loads(slot[2]) == value, f"HTML 中的{WORKSPACE['label']}状态与当前记录不同，请重新运行 python build.py")
            normalized = normalized[:slot.start(2)] + script_json(value) + normalized[slot.end(2):]
        require(normalized == render(data, now, embedded_edits=embedded_edits, workspace=workspace), "状态、来源或页面实现已变化；请重新运行 python build.py")
    else:
        rendered = render(data, now, embedded_edits=embedded_edits, workspace=workspace)
        if updating:
            base_store.write(OUTPUT, rendered.encode("utf-8"))
            return {"ok": True, "mode": "update"}
        sync_path.parent.mkdir(parents=True, exist_ok=True)
        sync_temporary = sync_path.with_suffix(".json.tmp")
        sync_temporary.write_bytes(sync_bytes)
        cache_temporary = CACHE.with_suffix(".json.tmp")
        if legacy_cache:
            cache_temporary.write_text(cache_text, encoding="utf-8", newline="\n")
        OUTPUT.parent.mkdir(parents=True, exist_ok=True)
        temporary = OUTPUT.with_suffix(".html.tmp")
        temporary.write_text(rendered, encoding="utf-8", newline="\n")
        if legacy_cache:
            cache_temporary.replace(CACHE)
        temporary.replace(OUTPUT)
        sync_temporary.replace(sync_path)
    return {"ok": True, "mode": "check" if check else "build", "nodes": len(data["nodes"]), "sources": len(data["sources"]), "output": str(OUTPUT),
            "embedded_node_edits": len(embedded_edits),
            "source_sync_count": len(reminders), "source_sync_report": str(sync_path),
            "source_sync_files": [item["path"] for item in reminders],
            "source_sync_hint": "非阻塞提醒：请按导航规范处理本次范围内的摘要同步，其他项目留待其 agent 处理。" if reminders else "无待同步来源。"}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Check source validity and whether the generated page is current")
    parser.add_argument("--propose", nargs=3, metavar=("PROJECT_ID", "NODE_ID", "FIELDS_JSON"),
                        help="Submit changed node fields from a UTF-8 JSON file for selective confirmation")
    parser.add_argument("--with-sources", metavar="SOURCES_JSON",
                        help="Include new or updated source records; file paths are relative to the research project")
    parser.add_argument('--task-id', help='提交来自已认领任务时使用该任务的 ID')
    parser.add_argument('--claim-token', help='该版本任务的写入认领 token')
    parser.add_argument('--submission-id', help='同一任务版本有意再次提交相同内容时指定新编号；重试沿用原编号')
    args = parser.parse_args()
    if bool(args.task_id) != bool(args.claim_token) or (args.task_id and args.check):
        parser.error('--task-id 和 --claim-token 同时用于写入命令')
    if args.with_sources and not args.propose:
        parser.error("--with-sources 需要与 --propose 一起使用")
    if args.submission_id is not None and not args.propose:
        parser.error('--submission-id 需要与 --propose 一起使用')
    if args.check and args.propose:
        parser.error("--check 与 --propose 不能同时使用")
    if not args.check and (args.task_id or os.environ.get('CODEX_THREAD_ID')):
        with file_lock(ROOT / 'interactions/.queue.lock'):
            request = research_history.task_for_write(ROOT, args.task_id, args.claim_token)
            return build_command(args, request)
    return build_command(args, None)


def build_command(args, request):
    if args.propose:
        project, ident, filename = args.propose
        sources = json.loads(Path(args.with_sources).read_text(encoding='utf-8-sig')) if args.with_sources else None
        project_updates.submit_node(ROOT, load_data(), project, ident,
                                    json.loads(Path(filename).read_text(encoding="utf-8-sig")), validate,
                                    sources=sources, enrich=enrich_sources, request=request, submission_id=args.submission_id)
    print(json.dumps(build_page(check=args.check, request=request), ensure_ascii=False))


if __name__ == "__main__":
    from tools.file_lock import overview_write_lock
    with overview_write_lock(ROOT):
        main()
