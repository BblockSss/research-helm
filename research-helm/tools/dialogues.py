"""Machine-local Codex bindings. Browser launch snapshots carry keys, never authority."""
from __future__ import annotations

import copy
import hashlib
import json
import re
import time
from pathlib import Path

if __package__:
    from . import interaction_tasks as tasks
    from .file_lock import file_lock
else:
    import interaction_tasks as tasks
    from file_lock import file_lock

KINDS = ('node', 'project')
GRACE = 7 * 86400


class TargetError(ValueError):
    def __init__(self, reason):
        self.reason = reason
        super().__init__('dialogue:' + reason)


def require(ok, reason='invalid'):
    if not ok:
        raise TargetError(reason)


def valid_id(s):
    return isinstance(s, str) and bool(tasks.UUID.fullmatch(s)) and s.lower() == s


def workspace_id(root):
    cfg = tasks.read(root/'data/workspace.json') or {}
    # A legacy installation may predate workspace_id. Keep its stable namespace
    # when present. The containing local directory also isolates separate copies.
    identity = cfg.get('workspace_id') or cfg.get('history_namespace') or cfg.get('scheme')
    if not identity:
        identity = 'legacy:' + hashlib.sha256(str(root.resolve()).casefold().encode()).hexdigest()
    require(isinstance(identity, str) and bool(identity.strip()), 'workspace')
    return identity


def validate_routing(value, workspace=None, *, history=False):
    require(type(value) is dict and set(value) == {'version','workspace_id','target','model','effort'})
    require(type(value['version']) is int and value['version'] == 1)
    require(isinstance(value['workspace_id'], str) and value['workspace_id'])
    if workspace is not None:
        require(workspace == value['workspace_id'], 'workspace')
    target = value['target']
    require(type(target) is dict)
    if target != {'kind':'once'}:
        require(history or target.get('kind') != 'branch','retired-scope')
        require(set(target) == {'kind','id'} and target['kind'] in (*KINDS,'branch'))
        require(isinstance(target['id'], str) and 0 < len(target['id']) <= 256)
    for k in ('model','effort'):
        v = value[k]
        require(v is None or isinstance(v,str) and v.strip() == v and 0 < len(v) <= 256
                and all(ch.isprintable() for ch in v))
    return target


def route(record, workspace, *, history=False):
    # Absence alone identifies a legacy record. Invalid new metadata can never
    # fall through to the project session, including on a retry or continuation.
    if 'routing' not in record:
        return None
    require(record.get('kind') == 'request' and record.get('agent_role','project') == 'project')
    return validate_routing(record['routing'], workspace, history=history)


def scope(row, project, node, lineage):
    if row['kind'] not in KINDS:
        return 'retired-scope'
    if row['kind'] == 'node':
        return None if row['node_id'] == node else 'wrong-node'
    if row['project_id'] != project:
        return 'moved'
    return None


def ancestry(root, project, node, nodes):
    """Resolve current parents from disk, never the caller's launch context."""
    if (root/'data/bases').is_dir():
        from node_view import read_node
        view = read_node(root, project, node)
        if view['node_id'] != node:
            view = read_node(root, project, view['node_id'])
        return view['node_id'], [n['id'] for n in view['node_address'] if n.get('id')]
    logs = root/'interactions'
    layout = (tasks.read(logs/'workbench-state.json') or {}).get('layouts',{}).get(project) or {}
    parents = layout.get('parents',{}) if layout.get('version') == 2 else {}
    trash = tasks.read(logs/'trash'/(project+'.json')) or {}
    removed = set(trash.get('purged_node_ids',[]))
    removed.update(n for entry in trash.get('entries',[]) for n in entry.get('node_ids',[]))
    def item(key):
        require(isinstance(key,str) and key not in removed, 'unavailable')
        if key in nodes:
            return nodes[key]
        require(re.fullmatch(r'user-[A-Za-z0-9-]{8,80}',key), 'unavailable')
        obj = tasks.read(logs/'custom-nodes'/(key+'.json'))
        require(obj and obj.get('project_id') == project, 'unavailable')
        return {'parent':obj.get('parent_id'), **({'reference_to':obj['reference_to']} if obj.get('paste_id') and obj.get('reference_to') else {})}
    canonical = item(node).get('reference_to',node)
    key, path = canonical, []
    while key is not None:
        require(key not in path, 'unavailable')
        path.append(key)
        original = item(key)
        raw = None if original.get('base_unfiled') else original.get('parent')
        if key == project:
            break
        entry = parents.get(key)
        if entry and raw in (entry.get('base_parent'),entry.get('parent')):
            raw = entry['parent']
            require(raw is None or not item(raw).get('reference_to'), 'unavailable')
        key = raw
    return canonical, list(reversed(path))


# ECMAScript WhiteSpace and LineTerminator. Unlike str.strip(), trim()
# includes the BOM and excludes NEXT LINE (U+0085).
JS_TRIM = ('\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006'
           '\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff')


def valid_name(name):
    return (isinstance(name,str) and 1 <= len(name) <= 120 and name == name.strip(JS_TRIM)
            and not re.search(r'[\x00-\x1f\x7f]',name))


def project_title(value):
    if not isinstance(value,str) or re.search(r'[\ud800-\udfff]',value):
        return ''
    return re.sub(r'[\x00-\x1f\x7f]+',' ',value).strip(JS_TRIM)


def project_name(auto, title=None):
    require(type(auto) is dict and set(auto)=={'language','number'} and
            auto['language'] in ('zh-CN','en') and type(auto['number']) is int and
            1 <= auto['number'] <= 9007199254740991, 'name')
    prefix = ('Project Conversation ' if auto['language']=='en' else '项目对话') + f"{auto['number']:02}"
    value = project_title(title)
    if not value:
        return prefix
    # The browser counts UTF-16 units. Drop only a cut trailing surrogate.
    return (prefix+'__'+value).encode('utf-16-le')[:240].decode('utf-16-le','ignore').rstrip(JS_TRIM)


def check_project_name(state,project,name,*,binding=None,operation=None):
    """A name can block creation but can never select a target."""
    for row in state['bindings']:
        if row['kind']=='project' and row['project_id']==project and row['id']!=binding:
            write=state.get('name_writes',{}).get(row['id'],{})
            require(name not in (row.get('name'),row.get('pending_name'),write.get('name')),'conflict')
    for ident,other in state['operations'].items():
        local=other.get('local',{})
        if (ident!=operation and 'result' not in other and local.get('kind')=='project'
                and local['project_id']==project):
            require(other.get('planned_name',local['name'])!=name,'conflict')


def check_auto(auto,name):
    if auto is False:
        return
    prefix=project_name(auto)
    require(valid_name(name) and (name==prefix or
            (name.startswith(prefix+'__') and name==project_name(auto,name[len(prefix)+2:]))),'name')


def legacy_auto(name,title):
    match=re.fullmatch(r'(项目对话|Project Conversation )([0-9]{2,16})(?:__.*)?',name or '')
    if match and 1<=int(match[2])<=9007199254740991:
        auto=dict(language='en' if match[1]=='Project Conversation ' else 'zh-CN',number=int(match[2]))
        if name in (project_name(auto),project_name(auto,title)):
            return auto
    return False


def clear_follow(state,row):
    state.get('name_bases',{}).pop(row['id'],None)
    state.get('name_writes',{}).pop(row['id'],None)


def remember_name(state,row,title):
    """Record a proven, pre-change match only. Do not rename legacy threads on discovery."""
    if (row['kind']!='project' or not row['thread_id'] or not row.get('name') or
            'auto_name' in row or row.get('pending_name') or row['id'] in state.get('name_bases',{})):
        return
    title=project_title(title)
    if title:
        auto=legacy_auto(row['name'],title)
        state.setdefault('name_bases',{})[row['id']]=(
            dict(auto=auto,title=tasks.digest(title),name=row['name']) if auto else False)


def local_id(key):
    return isinstance(key,str) and key.startswith('local:') and valid_id(key[6:])


def pending(root, workspace, key):
    """Replay one named local target. These files can never supply a Codex ID."""
    require(local_id(key))
    uid=key[6:]
    events=[]
    for path in (root/'interactions/agent-settings').glob('pending-'+uid+'-*.json'):
        e=tasks.read(path)
        require(isinstance(e,dict) and set(e)-{'auto_name'}=={'schema_version','workspace_id','target_id','event_id',
                'revision','action','kind','project_id','node_id','name'} and e['schema_version']==1 and
                e['workspace_id']==workspace and e['target_id']==key and valid_id(e['event_id']) and
                path.name==f"pending-{uid}-{e['event_id']}.json" and type(e['revision']) is int and
                1<=e['revision']<=9007199254740991 and e['kind'] in KINDS and
                isinstance(e['project_id'],str) and e['project_id'] and
                (e['node_id'] is None if e['kind']=='project' else isinstance(e['node_id'],str) and e['node_id']) and
                ((e['revision']==1 and e['event_id']==uid and e['action']=='create') or
                 (e['revision']>1 and e['event_id']!=uid and e['action'] in ('rename','remove'))) and
                valid_name(e['name']), 'stale')
        if 'auto_name' in e:
            require(e['kind']=='project' and e['action']=='create','stale')
            check_auto(e['auto_name'],e['name'])
        events.append(e)
    require(events and not any(e['action']=='remove' for e in events),'removed')
    events.sort(key=lambda e:(e['revision'],e['event_id']))
    first,last=events[0],events[-1]
    require(first['revision']==1 and all(all(e[k]==first[k] for k in ('kind','project_id','node_id'))
            for e in events),'stale')
    require(len(events)==1 or events[-2]['revision']!=last['revision'],'conflict')
    row=dict(id=key,kind=first['kind'],project_id=first['project_id'],node_id=first['node_id'],
                thread_id=None,name=last['name'],event=last['event_id'])
    if 'auto_name' in first:
        row['auto_name']=last.get('auto_name',False)
    return row


def initial(project, generation=0, thread=None):
    return dict(id=f'initial:{project}:{generation}', kind='project', project_id=project,
                node_id=None, thread_id=thread, name=None, generation=generation)


def by_key(state, key):
    row = next((row for row in state['bindings'] if row['id'] == key), None)
    require(row is not None, 'removed')
    return row


def resolve(state, target, project, node, lineage):
    if target['kind'] == 'once':
        return None
    row = by_key(state, target['id'])
    require(row['kind'] == target['kind'])
    require('deleted_at' not in row, 'deleted')
    require(not row.get('invalid'), 'unavailable')
    reason = scope(row,project,node,lineage)
    if reason:
        raise TargetError(reason)
    return row


def add(state, kind, project, node, thread, name):
    require(kind in KINDS and valid_id(thread) and valid_name(name))
    require(not any(row['thread_id'] == thread for row in state['bindings']), 'duplicate')
    require(thread not in state['retired'], 'removed')
    row = dict(kind=kind, project_id=project, node_id=None if kind=='project' else node,
               thread_id=thread, name=name, id=thread)
    state['bindings'].append(row)
    return row


def remove(state, key):
    row = by_key(state,key)
    project = row['project_id']
    clear_follow(state,row)
    state['bindings'].remove(row)
    if row['thread_id']:
        state['retired'].append(row['thread_id'])
    if row['kind']=='project':
        if 'generation' in row:
            state['next'][project] = row['generation'] + 1
        if not any(v['kind']=='project' and v['project_id']==project for v in state['bindings']):
            state['bindings'].append(initial(project,state['next'].get(project,0)))
    return row


def observe(state, key, thread, status, *, name=None, now=None):
    """Call only for a verified response for this exact ID. No timer-only expiry."""
    row = by_key(state,key)
    require(valid_id(thread) and row['thread_id']==thread, 'stale')
    if status == 'present':
        row.pop('deleted_at',None)
        if valid_name(name):
            if row['kind']=='project' and row.get('name') and name!=row['name']:
                write=state.get('name_writes',{}).get(key)
                row['auto_name']=write['auto'] if write and write['name']==name else False
                clear_follow(state,row)
            row['name'] = name
    elif status == 'deleted':
        now = time.time() if now is None else now
        since = row.setdefault('deleted_at',now)
        if now >= since+GRACE:
            remove(state,key)
    else:
        require(status in ('offline','busy','unknown'))


class Bindings:
    def __init__(self, root):
        self.root = Path(root).resolve()
        self.workspace = workspace_id(self.root)
        self.file = self.root/'local/node-agent/dialogues.json'
        self.view = self.root/'interactions/agent-settings/dialogues.json'

    def _load(self):
        value = tasks.read(self.file)
        if value is None:
            require(not self.view.exists(),'unavailable')
            return dict(schema_version=1,workspace_id=self.workspace,revision=0,bindings=[],retired=[],next={},operations={})
        require(value.get('workspace_id') == self.workspace and value.get('schema_version') == 1, 'workspace')
        self._check(value)
        return value

    def _check(self, state):
        keys, threads = set(),set(state['retired'])
        for row in state['bindings']:
            require(row['kind'] in (*KINDS,'branch') and row['id'] not in keys and row['project_id'])
            keys.add(row['id'])
            thread = row['thread_id']
            if 'generation' in row:
                require(row['kind']=='project' and row['id']==initial(row['project_id'],row['generation'])['id'])
            else:
                if local_id(row['id']):
                    op=state['operations'].get(row['id'][6:],{})
                    require(thread and op.get('thread_id')==thread and op.get('result',{}).get('binding_id')==row['id']
                            and op.get('local',{}).get('kind')==row['kind'],'identity')
                else:
                    require(row['id']==thread and thread)
            if thread is not None:
                require(valid_id(thread) and thread not in threads, 'duplicate')
                threads.add(thread)
            require((row['node_id'] is None)==(row['kind']=='project'))

    def update(self, change):
        # Atomic source of truth. A failed projection is repairable on the next
        # read and cannot authorize an ID supplied by the browser.
        with file_lock(self.file.with_suffix('.lock')):
            require(self.workspace == workspace_id(self.root), 'workspace')
            state=self._load()
            previous=copy.deepcopy(state)
            result=change(state)
            self._check(state)
            if state == previous and not self.file.exists():
                return result  # inspecting IDs before initialization must not publish a partial view
            if previous != state:
                state['revision'] += 1
                tasks.atomic_json(self.file,state)
            public={k:state[k] for k in ('schema_version','workspace_id','revision','bindings')}
            # A consumed key remains consumed after unlinking. Never resurrect its draft.
            local={op['local']['id']:('bound' if 'result' in op else 'reserved')
                   for op in state['operations'].values() if 'local' in op}
            if local:
                public['local_targets']=local
            try:
                current=tasks.read(self.view)
            except json.JSONDecodeError:
                current=None
            if current != public:
                tasks.atomic_json(self.view,public)
            return result

    def snapshot(self):
        return self.update(lambda state:state)

    def ensure(self, projects, registry, title_for=None):
        # Only import an existing project key. Editor, reset metadata and
        # arbitrary Codex history are never candidates for import.
        def sync(state):
            for project in projects:
                if any(row['kind']=='project' and row['project_id']==project for row in state['bindings']):
                    continue
                old=registry.get(project)
                row=initial(project)
                if old is not None:
                    if valid_id(old) and list(registry.values()).count(old)==1 and old not in state['retired']:
                        row['thread_id']=old
                    else:
                        row['invalid']=True
                state['bindings'].append(row)
            if title_for:
                for row in state['bindings']:
                    if (row['project_id'] in projects and row['kind']=='project' and row.get('name')
                            and 'auto_name' not in row and row['id'] not in state.get('name_bases',{})):
                        remember_name(state,row,title_for(row['project_id']))
            return state
        return self.update(sync)
