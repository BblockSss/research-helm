"""Detach projects in the registry. Only legacy trash entries have a displaced directory."""
import copy
import os
import stat
import time
from pathlib import Path

import interaction_tasks as tasks
import project_locations
from file_lock import file_lock, overview_write_lock
from review_revert import builder_for


def checked_child(parent, name):
    if (not isinstance(name, str) or not name or name in ('.','..') or
            any(c in name for c in '/\\:\0') or name.endswith(('.', ' '))):
        raise ValueError('项目目录名无效。')
    child = parent / name
    if os.path.lexists(child):
        attrs = getattr(child.lstat(), 'st_file_attributes', 0)
        if child.is_symlink() or attrs & stat.FILE_ATTRIBUTE_REPARSE_POINT or not child.is_dir():
            raise ValueError('不能移动符号链接、目录联接或非文件夹。')
    if child.resolve().parent != parent.resolve():
        raise ValueError('项目目录超出允许范围。')
    return child


def live_path(root, row):
    directory = row['entry']['directory']
    live = checked_child(root.parent, directory)
    if live.resolve() == root or not tasks.UUID.fullmatch(row['id']):
        raise ValueError('不能移动舰桥目录或未登记的项目。')
    return live


def legacy_archive(root, row):
    # Only releases before in-place removal moved research directories into the workbench.
    local = checked_child(root, 'local')
    trash = checked_child(local, 'project-trash')
    return checked_child(trash, row['id'])


def identity(folder):
    info = folder.stat()
    return [str(info.st_dev), str(info.st_ino)]


def move(source, target, row):
    if os.path.lexists(target):
        raise ValueError('目标位置已有同名文件夹，请先移开，舰桥不会覆盖。')
    if not source.is_dir() or identity(source) != row['identity']:
        raise ValueError('找不到原来的项目文件夹，或文件夹已被替换。')
    # Windows rename is atomic on this volume and refuses an occupied destination.
    source.rename(target)


def check_idle(root, project, directory):
    logs = root / 'interactions'
    if (logs/'pending-branch-transfer.json').exists():
        raise ValueError('请先重新连接目录，完成上次节点移动。')
    for path in (logs/'claims').glob('*.json'):
        claim = tasks.read(path)
        if claim.get('status') != 'active':
            continue
        request = tasks.read(logs/'requests'/path.name) or {}
        if claim.get('execution_project') in (directory, root.name) or request.get('project_id') == project:
            raise ValueError('项目或舰桥有正在处理的任务，请等任务结束再操作。')
    for path in (logs/'agent-requests').glob('*.json'):
        if not (logs/'agent-jobs'/path.name).exists():
            request = tasks.read(path) or {}
            if request.get('project_id') == project or request.get('execution_project') == directory:
                raise ValueError('项目有任务正在排队，请先完成或停止任务。')
    for path in (logs/'agent-jobs').glob('*.json'):
        job = tasks.read(path)
        if (job.get('project_id') == project or job.get('execution_project') == directory) and job.get('status') in (
                'queued','starting','running','waiting','stopping','waiting_approval','waiting_input'):
            raise ValueError('项目有运行中或排队中的任务，请先完成或停止任务。')


def prepare(root, build, registry, state, request):
    project, action = request['project_id'], request['action']
    entries = registry['projects']
    trash = registry.setdefault('project_trash', [])
    history = state['history']
    directory = request['directory']
    relocation = None
    check_idle(root, project, directory)
    catalog = build.base_store.read(build.base_store.folder(root,project)/'catalog.json')
    if catalog['project']['root_id'] != project or project_locations.redirect(catalog['project']['directory'], project_locations.aliases(registry)) != directory:
        raise ValueError('项目登记已变化，请刷新后重试。')
    base, head = build.base_store.current(root,project)
    prior = next((e for e in history if e['id']==request.get('history_id') and
                  e['kind']=='project-trash' and e['project']==project),None)
    if request.get('history_id') and not prior:
        raise ValueError('项目操作记录已变化，请刷新后重试。')
    if action == 'trash':
        description = '从舰桥移除项目，研究文件夹保留在原处'
        entry = next((p for p in entries if p.get('base_id')==project),None)
        if (not entry or entry['directory'] != directory or head['revision']!=request.get('revision')
                or any(t['entry']['base_id']==project for t in trash)
                or sum(p['directory'].casefold()==directory.casefold() for p in entries)!=1):
            raise ValueError('项目清单或内容已更新，请刷新后重新确认。')
        if prior and (not prior.get('undone') or any(e['kind']=='project-trash' and e['project']==project
                                                     for e in history[:history.index(prior)])):
            raise ValueError('这条移除记录已有后续操作。')
        title = request['title']
        if not isinstance(title,str) or not title.strip() or len(title)>500:
            raise ValueError('项目标题无效。')
        row = dict(id=request['id'],entry=entry,title=title,position=entries.index(entry),
                   deleted_at=tasks.now(),members=[n['id'] for n in base['nodes']])
        row['folder_in_place'] = True
        live = live_path(root, row)
        if not live.is_dir():
            raise ValueError('项目文件夹已不存在，未修改项目登记。')
        project_locations.check(root, entry)
        marker = Path(project_locations.redirect(catalog['project']['state_path'], project_locations.aliases(registry)))
        if (marker.is_absolute() or '..' in marker.parts or not marker.parts or
                marker.parts[0] != directory or not (root.parent/marker).is_file() or
                not (root.parent/marker).resolve().is_relative_to(live.resolve())):
            raise ValueError('找不到登记的项目状态文件，请核对项目文件夹。')
        row['identity'] = identity(live)
        row['order'] = state['project_order'].index(project) if project in state['project_order'] else row['position']
        entries.remove(entry)
        trash.append(row)
        state['project_order'] = [p for p in state['project_order'] if p!=project]
        if prior:
            prior.pop('undone')
            prior['description'] = description
            prior['data']['trashId'] = row['id']
        else:
            history.insert(0,dict(kind='project-trash',id=row['id'],project=project,nodeId=project,
                title=title,date=row['deleted_at'],description=description,
                data=dict(trashId=row['id'],directory=directory)))
    elif action == 'restore':
        row = next((t for t in trash if t['id']==request.get('trash_id') and t['entry']['base_id']==project),None)
        if not row or row['entry']['directory']!=directory or any(
                p['base_id']==project or p['directory'].casefold()==directory.casefold() for p in entries):
            raise ValueError('项目已恢复或登记位置发生冲突，请刷新后核对。')
        live = live_path(root, row)
        if row.get('folder_in_place'):
            if not live.is_dir():
                raise ValueError('找不到原项目文件夹，请将它放回原位置后再恢复。')
            project_locations.check(root, row['entry'])
            if identity(live) != row['identity']:
                raise ValueError('原位置的同名文件夹不是原项目，未重新关联。请核对后再恢复。')
        else:
            relocation = (legacy_archive(root, row), live)
        trash.remove(row)
        entries.insert(row['position'],row['entry'])
        state['project_order'].insert(row['order'],project)
        for event in history:
            if event['kind']=='project-trash' and event['project']==project and event['data']['trashId']==row['id']:
                event['undone']=tasks.now()
                break
    else:
        raise ValueError('无效的项目操作。')
    if not trash:
        registry.pop('project_trash')
    state['revision']+=1
    return row, relocation


def recover(root, build, journal):
    """Use the registry as the commit point. New journals never move a directory."""
    plan=tasks.read(journal)
    if not plan:
        return
    registry=tasks.read(build.REGISTRY)
    row=plan['row']
    before, after=plan['before'],plan['after']
    if registry not in (before,after):
        raise ValueError('中断后项目清单已变化，已保留两边文件，请核对。')
    deleting=plan['action']=='trash'
    active=before if deleting else after
    if row['entry'] not in active['projects'] or row not in (after if deleting else before)['project_trash']:
        raise ValueError('项目恢复信息不匹配。')
    project = row['entry']['base_id']
    catalog = build.base_store.read(build.base_store.folder(root,project)/'catalog.json')['project']
    if catalog['root_id'] != project or catalog['directory'] not in project_locations.names(row['entry']):
        raise ValueError('中断的项目操作与登记目录不符。')
    committed=registry==after
    if not row.get('folder_in_place'):
        live, archived = live_path(root, row), legacy_archive(root, row)
        target, other = (archived,live) if committed==deleting else (live,archived)
        if not target.is_dir():
            move(other,target,row)
        if identity(target)!=row['identity']:
            raise ValueError('项目文件夹已被替换，未覆盖。')
    state_file=root/'interactions/workbench-state.json'
    if tasks.read(state_file) not in (plan['old_state'],plan['new_state']):
        raise ValueError('项目操作期间修改记录已变化，请核对。')
    tasks.atomic_json(state_file,plan['new_state'] if committed else plan['old_state'])
    build.build_page(project_move=True)
    journal.unlink()


def apply(root, request, builder=None):
    root=root.resolve()
    build=builder or builder_for(root)
    if not tasks.UUID.fullmatch(request['id']) or request.get('action') not in ('trash','restore'):
        raise ValueError('项目操作无效。')
    logs=root/'interactions'
    journal=root/'local/pending-project-trash.json'
    checked_child(root, 'local').mkdir(exist_ok=True)
    with overview_write_lock(root),file_lock(logs/'.queue.lock'):
        if journal.exists():
            recover(root,build,journal)
            raise ValueError('已恢复上次中断的操作，请刷新后核对项目。')
        before=tasks.read(build.REGISTRY)
        old_state=tasks.read(logs/'workbench-state.json')
        if not old_state or old_state['revision']!=request.get('workspace_revision'):
            raise ValueError('修改记录已变化，请刷新后重新操作。')
        after, new_state=copy.deepcopy(before),copy.deepcopy(old_state)
        row, relocation = prepare(root,build,after,new_state,request)
        if relocation and os.path.lexists(relocation[1]):
            raise ValueError('目标位置已有同名文件夹，未覆盖。请移开后重试。')
        tasks.atomic_json(journal,dict(action=request['action'],row=row,before=before,after=after,
                                       old_state=old_state,new_state=new_state))
        try:
            if relocation:
                move(*relocation, row)
            if tasks.read(build.REGISTRY)!=before or tasks.read(logs/'workbench-state.json')!=old_state:
                raise ValueError('项目清单或修改记录已变化。')
            tasks.atomic_json(logs/'workbench-state.json',new_state)
            tasks.atomic_json(build.REGISTRY,after)
            build.build_page(project_move=True)
        except Exception:
            if tasks.read(build.REGISTRY)==after:
                tasks.atomic_json(build.REGISTRY,before)
            recover(root,build,journal)
            raise
        journal.unlink()


def serve(root, ident):
    if not tasks.UUID.fullmatch(ident):
        raise ValueError('无效请求编号')
    queue=checked_child(checked_child(root,'local'),'project-actions')
    path=queue/(ident+'.json')
    result=queue/(ident+'.result.json')
    if result.exists() or not path.is_file() or path.is_symlink():
        return
    try:
        request=tasks.read(path)
        if (request.get('id')!=ident or request.get('schema_version')!=1 or
                not -5<=time.time()-path.stat().st_mtime<60):
            raise ValueError('项目请求已过期，请重新操作。')
        if request.get('action') == 'locate':
            status = project_locations.locate(root, request,
                live=lambda: path.is_file() and not path.is_symlink() and tasks.read(path) == request
                             and not result.exists() and time.time()-path.stat().st_mtime < 290)
            reply = dict(ok=True, **status)
        else:
            apply(root,request)
            reply={'ok':True}
    except Exception as error:
        if isinstance(error, OSError) and 'request' in locals() and request.get('action') == 'locate':
            error = '无法访问项目文件夹或保存登记。请核对原位置、文件和访问权限后重试。'
        reply={'ok':False,'error':str(error)}
    tasks.atomic_json(result,reply)

