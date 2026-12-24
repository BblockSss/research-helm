"""Initialize a registered research project from explicit user input, without AI."""
from __future__ import annotations

import copy
import hashlib
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

import interaction_tasks as tasks
import project_locations
from file_lock import file_lock, overview_write_lock
from review_revert import builder_for, replace_bytes
from workspace import read_workspace

UUID = r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode('utf-8')


def template_labels(text, *, legacy=False):
    """Mark product mentions in prose, preserving literal code and link destinations."""
    names = '科研舰桥'
    if legacy:
        names += r'|研究总览|(?<!脑图)(?<!章节)(?<!项目)总览'
    tokens = (r'`+[^`]*`+|\]\(<[^>\n]*>\)|\]\([^\n)]*\)|'
              r'(?<![\w./\\])(?P<name>' + names + r')(?![\w./\\])')
    return re.sub(tokens, lambda m: '{{workspace_label}}' if m.lastgroup == 'name' else m[0],
                  text, flags=re.ASCII)


def portable_template(text):
    """Copy the research template without workspace-specific absolute paths."""
    marker = '<!-- project-rules-start -->'
    if marker in text:
        text = text.split(marker, 1)[1].lstrip()
        if not text.startswith('## '):
            raise ValueError('新项目规则模板缺少正文')
    else:
        # Older installations identify the body by its first section heading.
        heading = re.search(r'^## (?:Scope and Evidence|工作范围与材料依据)[ \t]*$', text, re.M)
        if not heading:
            raise ValueError('新项目规则模板缺少正文标记或工作范围章节')
        text = text[heading.start():]
    # Relocate legacy template links without embedding any installation's drive or directory.
    work = r'[A-Za-z]:[\\/](?:[^\\/:*?"<>|`\r\n]+[\\/])*work[\\/]'
    research = work + r'research[\\/]'
    text = re.sub(r'；当前工作区入口为 `' + work + r'科研计算规范\.md`', '{{research_policy}}', text)
    text = re.sub(research + r'(temp|AI product)(?![\w.-])', r'../\1', text)
    text = re.sub(r'`' + research + r'研究项目导航规范\.md`', '[研究项目导航规范](<{{navigation}}>)', text)
    text = re.sub(r'\b\d{2}_总览_\d{4}/agents/overview-editor/AGENTS\.md', '<{{editor_guide}}>', text)
    return template_labels(text, legacy=True)


def prepare_page(build, data):
    build.validate(data)
    enriched = copy.deepcopy(data)
    if "base_layouts" in enriched:
        for project in enriched["projects"]:
            build.attach_research_history(project)
    build.enrich_sources(enriched)
    return enriched


def apply(root, request, builder=None):
    root = root.resolve()
    config = read_workspace(root)
    label = config["label"]
    ident = request.get('project_id', '')
    if not re.fullmatch(UUID, request.get('id', '')) or not re.fullmatch('project-' + UUID, ident):
        raise ValueError('项目或请求编号无效')
    title, intro = request.get('title'), request.get('intro')
    if not isinstance(title, str) or not title.strip() or len(title) > 120 or not isinstance(intro, str) or len(intro) > 4000:
        raise ValueError('项目名称或简介无效')
    created = datetime.fromisoformat(request['created_at'].replace('Z', '+00:00')).astimezone(timezone(timedelta(hours=8)))
    day = created.date().isoformat()
    safe_name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', title).strip(' .')[:60] or '新项目'
    directory = f'{created:%Y%m%d}_{safe_name}'
    target = root.parent / directory
    if target.is_symlink() or target.resolve().parent != root.parent or target.resolve() == root or (target / 'project-memory').resolve().parent != target.resolve():
        raise ValueError('新项目路径无效')
    build = builder or builder_for(root)
    fingerprint = tasks.digest({k: request[k] for k in ('project_id', 'title', 'intro', 'created_at')})
    with overview_write_lock(root), file_lock(root / 'interactions/.queue.lock'):
        for path in (root / 'interactions/claims').glob('*.json'):
            claim = tasks.read(path)
            if claim and claim.get('status') == 'active' and claim.get('execution_project') == root.name:
                raise ValueError(f'{label}还有已认领的维护任务，请结束后重试创建')
        original_registry = build.REGISTRY.read_bytes()
        registry = json.loads(original_registry.decode('utf-8-sig'))
        if (directory.casefold() in project_locations.aliases(registry)
                or any((item.get('base_id') == ident and item['directory'] != directory)
                       or (item['directory'].casefold() == directory.casefold() and not target.is_dir())
                       for item in registry['projects'])):
            raise ValueError(project_locations.CONFLICT)
        if any(row['entry']['directory'].casefold()==directory.casefold() or row['entry']['base_id']==ident
               for row in registry.get('project_trash', [])):
            raise ValueError('回收站中的项目仍保留这个目录，请先恢复或使用其他名称。')
        versioned = build.base_store.is_versioned(root, registry)
        # The immutable initialization marker allows a retry after process interruption.
        marker = target / 'project-memory/INITIALIZATION.json'
        if target.exists():
            if not marker.is_file() or tasks.read(marker).get('input_sha256') != fingerprint:
                raise ValueError('该日期下已有同名项目目录，请修改项目名称；未覆盖已有项目')
            existing = build.load_data()
            if any(p['root_id'] == ident for p in existing['projects']):
                enriched = prepare_page(build, existing)
                if "base_layouts" not in existing:
                    replace_bytes(build.CACHE, encoded(existing))
                replace_bytes(build.OUTPUT, build.render(enriched, tasks.now()).encode('utf-8'))
                replace_bytes(*build.source_sync_output(enriched))
                return {'project_id': ident, 'directory': directory, 'message': f'项目已创建，{label}已同步'}
        # Upgrades preserve workspace settings, including obsolete template paths.
        template_dir = root / 'agents/project-template'
        template = portable_template((template_dir / 'AGENTS.md').read_text(encoding='utf-8-sig'))
        navigation_template = template_dir / 'Research-Project-Guide.md'
        navigation = 'project-memory/' + navigation_template.name
        memory = target / 'project-memory'
        # Keep links to the workbench usable after copying the guide into this project.
        old_prefix = Path(os.path.relpath(root, navigation_template.parent)).as_posix()
        new_prefix = Path(os.path.relpath(root, memory)).as_posix()
        guide = template_labels(navigation_template.read_text(encoding='utf-8-sig'))
        guide = guide.replace('{{workspace_label}}', 'Research Helm').replace(
            f'](<{old_prefix}/', f'](<{new_prefix}/')
        editor_guide = Path(os.path.relpath(root / 'agents/overview-editor/AGENTS.md', target)).as_posix()
        policy = root.parent.parent / '科研计算规范.md'
        research_policy = ''
        if '{{research_policy}}' in template and policy.is_file():
            policy_path = Path(os.path.relpath(policy, target)).as_posix()
            research_policy = f' (see the [research computing guidelines](<{policy_path}>))'
        template = (template.replace('{{workspace_label}}', 'Research Helm')
                    .replace('](Research-Project-Guide.md)', f'](<{navigation}>)')
                    .replace('](研究项目导航规范.md)', f'](<{navigation}>)')
                    .replace('{{navigation}}', navigation)
                    .replace('](<../overview-editor/AGENTS.md>)', f'](<{editor_guide}>)')
                    .replace('{{editor_guide}}', editor_guide)
                    .replace('{{research_policy}}', research_policy))
        if versioned:
            base_link = f'../../{root.name}/data/bases/{ident}/current.json'
            record_link = f'[Research Helm base version](<{base_link}>)'
            publish = (f'In the Research Helm folder, run `python build.py --propose {ident} NODE_ID fields.json` '
                       f'to submit changes. The root node ID is `{ident}`. '
                       'A new base version requires confirmation in the browser.')
        else:
            record_link = '[Research Helm summary](OVERVIEW.json)'
            publish = ('Update `project-memory/OVERVIEW.json` with the affected fields '
                       'and rebuild Research Helm.')
        agents = (
            '# Project Instructions\n\n'
            'Research Helm created this project. See [current state](project-memory/STATE.md) '
            'for the name and introduction provided by the user.\n\n'
            '- Update `project-memory/STATE.md` and append key discussions to `project-memory/DISCUSSION_LOG.md`.\n'
            f'- Maintain project records first. {publish} See the [Research Project Guide](<{navigation}>).\n'
            '- Start with the information supplied by the user. Establish models, methods and checks '
            'as research develops. Do not assume existing results.\n\n') + template
        quoted_title = '\n'.join('> ' + line for line in title.splitlines())
        quoted_intro = '\n'.join('> ' + line for line in intro.splitlines()) if intro.strip() else 'Not provided yet.'
        state = f'''# Current State

Created on {day}. This date records project creation only.

## Project Name

{quoted_title}

## Information Supplied by the User

{quoted_intro}

## Current Progress

Research has yet to begin. Questions, methods and verification requirements are open.

## Findings

No results or verification records yet.

## Next Steps

Identify the first specific research question with the user.

## Materials and Records

- [Project rules](../AGENTS.md)
- [Key discussions and research history](DISCUSSION_LOG.md)
- {record_link}
'''
        history = (f'# Key Discussions and Research History\n\n## {day} — Project created\n\n'
                   'The user provided project details in Research Helm. The program created the initial records '
                   'and a separate mind map. There are no research files or verified findings yet.\n')
        files = {marker: encoded({'schema_version': 1, 'project_id': ident, 'input_sha256': fingerprint}),
                 target / navigation: guide.encode('utf-8'),
                 target / 'AGENTS.md': agents.encode('utf-8'), target / 'project-memory/STATE.md': state.encode('utf-8'),
                 target / 'project-memory/DISCUSSION_LOG.md': history.encode('utf-8')}

        def ui(zh, en):
            return en if request.get('ui_language') == 'en' else zh

        description = intro.strip() or ui('新建研究项目，基本信息待补充。', 'New research project. Basic information is still pending.')
        sources = []
        for suffix, name, path in [('state', ui('当前状态', 'Current State'), 'project-memory/STATE.md'),
                                   ('rules', ui('项目工作规范', 'Project Instructions'), 'AGENTS.md')]:
            sources.append({'id': f'{ident}-{suffix}', 'title': name, 'path': path, 'role': 'background', 'document_date': day,
                'description': ui('新项目的基本信息与接续入口；尚无研究结果。', 'Project details and handoff records. No findings yet.'),
                'recorded_sha256': hashlib.sha256(files[target / path]).hexdigest(), 'reviewed_at': day})
        overview = {'schema_version': 1, 'snapshot_date': day,
            'project': {'root_id': ident, 'code': ident[8:16].upper(), 'state_path': 'project-memory/STATE.md', 'history_path': 'project-memory/DISCUSSION_LOG.md'},
            'nodes': [{'id': ident, 'parent': None, 'title': title, 'intro': description,
                'summary': description, 'status': None,
                'evidence_type': ui('用户提供的项目信息', 'Project information supplied by the user'),
                'status_note': ui('仅初始化项目；尚未开展研究或验证。', 'Project created. No research or verification yet.'),
                'question': '', 'progress': ui('项目刚建立，待明确第一个具体研究问题。',
                                               'The project has just been created. The first specific research question has yet to be defined.'),
                'findings': [], 'next_actions': [], 'boundaries': [], 'source_ids': [s['id'] for s in sources], 'related_ids': [],
                'last_reviewed': day, 'source_date': None}], 'sources': sources}
        candidate = copy.deepcopy(registry)
        if versioned:
            base_dir = build.base_store.folder(root, ident)
            catalog = dict(overview['project'], directory=directory, snapshot_date=day,
                           overview_path=(base_dir/'current.json').relative_to(root.parent).as_posix())
            for key in ('state_path','history_path'):
                catalog[key] = f"{directory}/{catalog[key]}"
            materials = [dict(source, path=directory+'/'+source['path']) for source in sources]
            candidate['projects'].append({'directory': directory, 'base_id': ident})
        else:
            files[target / 'project-memory/OVERVIEW.json'] = encoded(overview)
            candidate['projects'].append({'directory': directory, 'overview': 'project-memory/OVERVIEW.json'})
        written = []
        originals = {p: p.read_bytes() if p.exists() else None for p in (build.REGISTRY, build.CACHE, build.OUTPUT, root / 'local/source-sync.json')}
        updated = []
        try:
            target.mkdir(exist_ok=True)
            for path, content in files.items():
                if not path.resolve().is_relative_to(target.resolve()):
                    raise ValueError('初始化文件路径超出项目目录')
                path.parent.mkdir(parents=True, exist_ok=True)
                if path.exists():
                    if path.read_bytes() != content:
                        raise ValueError('初始化文件已有其他修改，未覆盖；请核对项目目录')
                else:
                    # Exclusive create prevents overwriting a concurrent user's file.
                    with path.open('xb') as stream: stream.write(content)
                    written.append(path)
            if versioned:
                build.base_store.initialize(root,catalog,overview['nodes'],materials)
            proposed = build.load_data(registry_override=candidate)
            enriched = prepare_page(build, proposed)
            rendered = build.render(enriched, tasks.now()).encode('utf-8')
            if build.REGISTRY.read_bytes() != original_registry:
                raise ValueError('项目清单已被其他程序修改，请重试')
            for path, content in [(build.REGISTRY, encoded(candidate)), (build.CACHE, encoded(proposed)), (build.OUTPUT, rendered), build.source_sync_output(enriched)]:
                if path == build.CACHE and "base_layouts" in proposed:
                    continue
                replace_bytes(path, content); updated.append((path, content))
            project_locations.check_all(root, candidate, register=True)
        except Exception:
            for path, content in reversed(updated):
                if path.read_bytes() == content:
                    if originals[path] is None: path.unlink()
                    else: replace_bytes(path, originals[path])
            for path in reversed(written):
                if path.read_bytes() == files[path]: path.unlink()
            # Only remove empty directories within the exact newly allocated target.
            for path in [target / 'project-memory', target]:
                if path.resolve().is_relative_to(root.parent) and not path.is_symlink():
                    try: path.rmdir()
                    except OSError: pass
            raise
        return {'project_id': ident, 'directory': directory, 'message': f'项目、规范和状态入口已建立，{label}已更新'}


def process_one(root, instance, *, local=False):
    directory = root / 'interactions'
    queue = 'local-project-requests' if local else 'project-requests'
    for path in sorted((directory / queue).glob('*.json')):
        if not re.fullmatch(UUID, path.stem): continue
        result_path = directory / 'project-results' / path.name
        if result_path.exists(): continue
        result = {'schema_version': 1, 'id': path.stem, 'status': 'failed', 'updated_at': tasks.now()}
        try:
            try: request = tasks.read(path)
            except (json.JSONDecodeError, OSError):
                if path.exists() and time.time() - path.stat().st_mtime < 5: continue
                raise
            if not isinstance(request, dict) or request.get('schema_version') != 1 or request.get('kind') != 'project-create' or request.get('id') != path.stem:
                raise ValueError('创建请求格式无效')
            if request.get('service_instance') != instance:
                raise ValueError('服务已重启，请重试创建；不会重复创建同一个项目')
            result.update(apply(root, request), status='done')
        except Exception as error: result['message'] = f'创建未完成：{error}'
        tasks.atomic_json(result_path, result)
        return True
    return False


def main():
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('title', help='项目名称')
    parser.add_argument('--intro', default='', help='项目简介')
    args = parser.parse_args()
    request = {'id': str(uuid4()), 'project_id': 'project-' + str(uuid4()),
               'title': args.title.strip(), 'intro': args.intro, 'created_at': tasks.now()}
    try:
        result = apply(Path(__file__).resolve().parents[1], request)
    except (OSError, ValueError) as error:
        parser.exit(1, f'创建未完成：{error}\n')
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
