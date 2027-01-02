"""Explicit dialogue operations. Only known IDs may reach the Codex RPC layer."""
from datetime import datetime
import queue
import subprocess
import re
import threading
import time

import dialogues as db
import interaction_tasks as tasks
from dialogues import TargetError, require


def verify_thread(result, expected=None):
    thread = result.get('thread',{})
    require(db.valid_id(thread.get('id')) and (expected is None or expected == thread['id']), 'identity')
    return thread


def read_thread(client, thread, *, idle=False):
    # Missing metadata, a busy writer and a generic "not found" error do not
    # prove deletion. Do not look up similarly named threads or enumerate history.
    obj = verify_thread(client.rpc('thread/read', {'threadId':thread,'includeTurns':False}, timeout=12), thread)
    status = obj.get('status')
    if obj.get('deleted') is True or (isinstance(status,dict) and status.get('type')=='deleted'):
        return 'deleted', None
    if idle and status is not None:
        require(isinstance(status,dict) and status.get('type') in ('idle','notLoaded'),'busy')
    return 'present', obj.get('name')


def resume(client,thread,params):
    try:
        response=client.rpc('thread/resume', {'threadId':thread, **params})
    except RuntimeError as error:
        if re.search(rf'\bthread {re.escape(thread)} already has an active writer\b',str(error),re.I):
            raise TargetError('busy') from error
        raise
    verify_thread(response,thread)
    require(response.get('approvalsReviewer','user') == params['approvalsReviewer'] and
            response.get('approvalPolicy','on-request') == 'on-request', 'approval')
    client.thread_id=thread
    return response


class DialogueControl:
    def __init__(self,service):
        self.service=service
        self.db=db.Bindings(service.root)
        self.worker=None
        self.pending=queue.Queue()
        self.mutating=None

    def init(self):
        service=self.service
        with service.guard:
            return self.db.ensure(service.projects,service.registry,service.dialogue_project_title)

    def context(self,project,node):
        service=self.service
        with service.guard:
            service.load_publication()
            require(project in service.projects and isinstance(node,str),'stale')
            if node in service.nodes:
                seen=set()
                ident=node
                while service.nodes.get(ident,{}).get('parent'):
                    require(ident not in seen,'invalid')
                    seen.add(ident)
                    ident=service.nodes[ident]['parent']
                require(ident==project,'stale')
            canonical,path=db.ancestry(service.root,project,node,service.nodes)
            require(canonical==node,'stale')
            return project,canonical,path

    def connection(self, ident):
        s=self.service
        return s.client_factory(s.command,s.root,s.local/'dialogues'/(ident+'.log'))

    def known(self,state,thread):
        s=self.service
        return (thread in s.registry.values() or thread in s.web_assistants.threads or
                any(client.thread_id==thread for client in s.sessions.values()) or
                any(row['thread_id']==thread for row in state['bindings']) or thread in state['retired'] or
                any(op.get('thread_id')==thread for op in state.get('operations',{}).values()))

    def create(self,operation,name):
        """Persist a named, empty thread. A new process must verify the same
        name and UUID and be able to resume it before we publish a binding."""
        service=self.service
        params=dict(cwd=str(service.root),sandbox='read-only',approvalPolicy='on-request',approvalsReviewer='user')
        thread=operation.get('thread_id')
        op=operation['id']
        require(db.valid_id(op),'invalid')
        client=self.connection(op)
        try:
            if not thread:
                require(not operation.get('started'),'uncertain')
                self.db.update(lambda s:s['operations'][op].update(started=True))
                response=client.rpc('thread/start',params)
                thread=verify_thread(response)['id']
                require(not response['thread'].get('turns') and not response['thread'].get('ephemeral'),'identity')
                with service.guard:
                    def pin(state):
                        require(not self.known(state,thread),'duplicate')
                        state['operations'][op]['thread_id']=thread
                    self.db.update(pin)
            else:
                # Retry after the ID was journaled. Never issue another start.
                status,old=read_thread(client,thread)
                require(status=='present' and old in (None,'',name,*operation.get('prior_names',[])),'stale')
                resume(client,thread,params)
            client.rpc('thread/name/set',dict(threadId=thread,name=name))
        except Exception:
            client.close()
            raise
        service.web_assistants.close_writer(client,True)
        verifier=self.connection(op)
        try:
            status,current=read_thread(verifier,thread)
            require(status=='present' and current==name,'not-persisted')
            resume(verifier,thread,params)
        except Exception:
            verifier.close()
            raise
        service.web_assistants.close_writer(verifier,True)
        return thread

    def materialize(self, row, request, record):
        """Only an accepted launch can reserve and name an offline target."""
        key=row['id']
        uid=key[6:]
        require(db.local_id(key))
        lock=self.db.file.parent/'pending-locks'/(uid+'.lock')
        lock.parent.mkdir(parents=True,exist_ok=True)
        with db.file_lock(lock,timeout=2):
            project=row['project_id']
            name=(db.project_name(row['auto_name'],self.service.dialogue_project_title(project))
                  if row.get('auto_name') else row['name'])
            def reserve(state):
                existing=state['operations'].get(uid)
                require(db.pending(self.service.root,self.db.workspace,key)==row,'stale')
                if row.get('auto_name'):
                    # Reject before publishing a reservation. The draft stays editable,
                    # and an unrelated thread with this name is never an identity source.
                    db.check_project_name(state,project,name,operation=uid)
                if existing:
                    old=existing.get('local')
                    require(old and 'result' not in existing and all(old[k]==row[k]
                        for k in ('id','kind','project_id','node_id')),'stale')
                    if old!=row:
                        existing.setdefault('prior_names',[]).append(old['name'])
                        existing.update(local=row,digest=tasks.digest(row))
                else:
                    existing=dict(id=uid,local=row,digest=tasks.digest(row))
                    state['operations'][uid]=existing
                if row.get('auto_name'):
                    if existing.get('planned_name') and existing['planned_name']!=name:
                        existing.setdefault('prior_names',[]).append(existing['planned_name'])
                    existing['planned_name']=name
                return existing
            operation=self.db.update(reserve)
            # The reservation is now visible. Catch an edit racing the projection
            # before the first RPC. A journaled start is never repeated.
            if not operation.get('started'):
                try:
                    require(db.pending(self.service.root,self.db.workspace,key)==row,'stale')
                    require(tasks.read(tasks.request_path(self.service.data,record['id']))==record,'stale')
                    require(not self.service.cancelled(request['id']),'stale')
                except Exception:
                    self.db.update(lambda s:s['operations'].pop(uid))
                    raise
            require(db.pending(self.service.root,self.db.workspace,key)==row,'stale')
            thread=self.create(operation,name)
            def attach(state):
                require(db.pending(self.service.root,self.db.workspace,key)==row,'stale')
                op=state['operations'][uid]
                require(op.get('thread_id')==thread and op['local']==row and 'result' not in op,'stale')
                require(not any(v['id']==key or v['thread_id']==thread for v in state['bindings'])
                        and thread not in state['retired'],'duplicate')
                bound=dict(row,thread_id=thread,empty=True,name=name)
                if bound['kind']=='project':
                    bound.setdefault('auto_name',False)
                del bound['event']
                state['bindings'].append(bound)
                op['result']=dict(binding_id=key)
                return bound
            with self.service.guard:
                return self.db.update(attach)

    def check_first_turn(self,key):
        # Native file handles can finish a previously authorised write after
        # reservation. Withdraw only our provisional binding, keeping its pinned
        # thread and operation ID for a safe retry under the latest name.
        def verify(state):
            row=db.by_key(state,key)
            if not row.get('empty'):
                return
            op=state['operations'][key[6:]]
            try:
                current=db.pending(self.service.root,self.db.workspace,key)
            except db.TargetError as error:
                if error.reason not in ('removed','conflict'):
                    raise
                reason=error.reason
            else:
                if current==op['local']:
                    return
                reason='stale'
            state['bindings'].remove(row)
            op.pop('result',None)
            return reason
        reason=self.db.update(verify)
        if reason:
            raise db.TargetError(reason)

    def sync(self,req,rows):
        observations=[]
        if not rows:
            return
        client=self.connection(req['id'])
        try:
            for row in rows:
                try:
                    status,name=read_thread(client,row['thread_id'])
                except (OSError,RuntimeError,TimeoutError,ValueError):
                    continue
                observations.append((row,status,name))
        finally:
            client.close()
        def apply(state):
            for before,status,name in observations:
                current=next((b for b in state['bindings'] if b['id']==before['id']),None)
                if current!=before or before['id'] in self.service.occupied_bindings():
                    continue
                db.observe(state,before['id'],before['thread_id'],status,name=name)
                if status=='present' and current['kind']=='project':
                    db.remember_name(state,current,self.service.dialogue_project_title(current['project_id']))
        with self.service.guard:
            self.db.update(apply)

    def follow_one(self,op,before,auto,name,title):
        """Rename one pinned, idle thread. Never start, resume or send a turn."""
        service=self.service
        key,thread,project=before['id'],before['thread_id'],before['project_id']
        with service.guard:
            if key in service.occupied_bindings() or any(w['thread']==thread for w in service.writer_waits.values()):
                return 'skipped'
            self.mutating=key
        try:
            def current(state):
                row=db.by_key(state,key)
                require(row==before,'stale')
                return row

            def observe(state):
                current(state)
                db.observe(state,key,thread,'present',name=old)

            def prepare(state):
                current(state)
                require(not any(b['kind']=='project' and b['project_id']==project and
                                b['id']!=key and b.get('name')==name for b in state['bindings']),'conflict')
                state.setdefault('name_writes',{})[key]=dict(name=name,auto=auto)

            client=self.connection(op)
            try:
                status,old=read_thread(client,thread,idle=True)
                require(status=='present' and db.valid_name(old),'unverified')
                pending=self.db.snapshot().get('name_writes',{}).get(key)
                if old!=before['name'] and (not pending or old!=pending['name']):
                    self.db.update(observe)  # External edits win, even another default-looking name.
                    return None
                if old!=name:
                    with service.guard:
                        service.load_publication()
                        require(service.dialogue_project_title(project)==title,'stale')
                        self.db.update(prepare)
                    client.rpc('thread/name/set',dict(threadId=thread,name=name),timeout=12)
                    service.web_assistants.close_writer(client,True)
                    client=None
                    verifier=self.connection(op)
                    try:
                        require(read_thread(verifier,thread)==('present',name),'not-persisted')
                    finally:
                        verifier.close()
            finally:
                if client is not None:
                    client.close()
            def finish(state):
                row=current(state)
                row.update(name=name,auto_name=auto)
                db.clear_follow(state,row)
            self.db.update(finish)
            return 'renamed' if name!=before['name'] else None
        finally:
            with service.guard:
                self.mutating=None

    def follow(self,req,state,signature):
        project=req['project_id']
        op=req['operation_id']
        previous=state['operations'].get(op)
        if previous:
            require(previous.get('digest')==signature,'stale')
            require('result' in previous,'uncertain')
            return previous['result']
        result=dict(renamed=0,skipped=0,failed=0)
        title=self.service.dialogue_project_title(project)
        changes=[]
        for row in state['bindings']:
            if (row['kind']!='project' or row['project_id']!=project or not row['thread_id']
                    or not row.get('name') or row.get('pending_name') or row.get('invalid') or 'deleted_at' in row):
                continue
            key=row['id']
            auto=row.get('auto_name')
            if 'auto_name' not in row:
                base=state.get('name_bases',{}).get(key)
                if base and base['name']==row['name'] and base['title']!=tasks.digest(title):
                    auto=base['auto']
            pending=state.get('name_writes',{}).get(key)
            if pending:
                auto=pending['auto']
            if not auto:
                continue
            db.check_auto(auto,row['name'])
            desired=db.project_name(auto,title)
            if pending or desired!=row['name']:
                changes.append((row,auto,desired))
        require(not changes or title,'unverified')
        def reserve(current):
            require(op not in current['operations'],'stale')
            entry=dict(id=op,digest=signature)
            # Even a no-op consumes this ID. A later root edit needs a fresh intent.
            if not changes:
                entry['result']=result
            current['operations'][op]=entry
        self.db.update(reserve)
        if not changes:
            return result
        deadline=time.monotonic()+45
        for row,auto,name in changes:
            try:
                outcome='skipped' if time.monotonic()>=deadline else self.follow_one(op,row,auto,name,title)
            except TargetError as error:
                outcome='skipped' if error.reason=='busy' else 'failed'
            except (OSError,RuntimeError,subprocess.TimeoutExpired,ValueError,KeyError,TypeError):
                outcome='failed'
            if outcome:
                result[outcome]+=1
        self.db.update(lambda s:s['operations'][op].update(result=result))
        return result

    def perform(self,req):
        service=self.service
        require(service.capabilities.get('dialogue_targets') is True,'unsupported')
        fields={'schema_version','kind','id','operation_id','page_id','workspace_id','service_instance',
                'created_at','action','project_id','node_id','scope','binding_id','name','previous_name'}
        if 'auto_name' in req:
            require(req.get('action')=='create' and req.get('scope')=='project')
            db.check_auto(req['auto_name'],req.get('name'))
            fields.add('auto_name')
        require(set(req)==fields and req['schema_version']==1 and req['kind']=='dialogue' and
                all(db.valid_id(req[k]) for k in ('id','page_id','operation_id')))
        require(req['service_instance']==service.instance and req['workspace_id']==self.db.workspace,'stale')
        stamp=datetime.fromisoformat(req['created_at'].replace('Z','+00:00'))
        require(stamp.tzinfo and -2 <= time.time()-stamp.timestamp() <= 90,'stale')
        action=req['action']
        project,node,path=self.context(req['project_id'],req['node_id'])
        state=self.init()
        if action=='sync':
            self.sync(req,[v for v in state['bindings'] if v['thread_id'] and not db.scope(v,project,node,path)])
            return {}
        op=req['operation_id']
        signature=tasks.digest({k:req[k] for k in fields-{'id','created_at','page_id','service_instance'}})
        if action=='project-name':
            require(project==node and all(req[k] is None for k in ('scope','binding_id','name','previous_name')))
            return self.follow(req,state,signature)
        require(action in ('create','rename','remove') and req['scope'] in db.KINDS)
        def reserve(state):
            value=state['operations'].setdefault(op,dict(id=op,digest=signature))
            require(value['digest']==signature,'stale')
            return value
        operation=self.db.update(reserve)
        if 'result' in operation:
            return operation['result']
        key=req['binding_id']
        kind=req['scope']
        name=req['name']
        if action!='remove':
            require(db.valid_name(name),'name')
        if action=='create':
            require(key is None)
            if req.get('auto_name'):
                require(name==db.project_name(req['auto_name'],service.dialogue_project_title(project)),'stale')
                require(not any(b['kind']=='project' and b['project_id']==project and
                                b.get('name')==name for b in state['bindings']),'conflict')
            thread=self.create(operation,name)
        else:
            before=db.by_key(state,key)
            require(kind==before['kind'] and before.get('name')==req['previous_name'] and
                    not db.scope(before,project,node,path),'stale')
            thread=before['thread_id']
            with service.guard:
                require(key not in service.occupied_bindings(),'busy')
                self.mutating=key
            if action=='rename':
                require('deleted_at' not in before and not before.get('invalid'),'unavailable')
                if thread:
                    client=self.connection(op)
                    try:
                        status,old=read_thread(client,thread)
                        require(status=='present' and old in (name,before.get('name')),'stale')
                        if old!=name:
                            client.rpc('thread/name/set',dict(threadId=thread,name=name))
                    except Exception:
                        client.close()
                        raise
                    service.web_assistants.close_writer(client,True)
                    verifier=self.connection(op)
                    try:
                        require(read_thread(verifier,thread)==('present',name),'not-persisted')
                    finally:
                        verifier.close()
                else:
                    thread=self.create(operation,name)
        self.context(project,node)
        def finish(state):
            if action=='create':
                row=db.add(state,kind,project,node,thread,name)
                row["empty"]=True
                if kind=='project':
                    row['auto_name']=req.get('auto_name',False)
            else:
                row=db.by_key(state,key)
                require(row==before,'stale')
                if action=='remove':
                    db.remove(state,key)
                else:
                    row.update(name=name,thread_id=thread)
                    if kind=='project':
                        db.clear_follow(state,row)
                        row.pop('pending_name',None)
                        row['auto_name']=False
            result=dict(binding_id=row['id'])
            state['operations'][op]['result']=result
            return result
        with service.guard:
            result=self.db.update(finish)
            if action=='remove' and thread:
                # Only idle writers of the exact unlinked conversation are ours.
                for slot,client in list(service.sessions.items()):
                    if client.thread_id==thread:
                        service.sessions.pop(slot)
                        client.close()
            return result

    def run(self,req,output,receipt):
        try:
            result=self.perform(req)
            receipt.update(status='done',**result)
        except Exception as error:
            receipt.update(status='failed',error=getattr(error,'reason','unverified'))
        finally:
            self.mutating=None
        self.pending.put((output,dict(receipt,updated_at=tasks.now())))

    def flush(self):
        if self.worker and not self.worker.is_alive():
            self.worker=None
        for _ in range(self.pending.qsize()):
            output,result=self.pending.get_nowait()
            try:
                tasks.atomic_json(output,result)
            except OSError:
                self.pending.put((output,result))

    def recover(self):
        for path in (self.service.data/'session-results').glob('*.json'):
            try:
                value=tasks.read(path)
            except (OSError,ValueError):
                continue
            if value and value.get('kind')=='dialogue-result' and value.get('status')=='starting':
                self.pending.put((path,dict(value,status='failed',error='interrupted',updated_at=tasks.now())))
        self.flush()

    def accept(self,path,req,output):
        if self.worker or self.pending.qsize():
            return
        receipt=dict(schema_version=1,kind='dialogue-result',status='starting',id=path.stem,
            page_id=req.get('page_id'),operation_id=req.get('operation_id'),service_instance=req.get('service_instance'))
        if path.stem!=req.get('id') or req.get('service_instance')!=self.service.instance:
            receipt.update(status='failed',error='stale')
        try:
            tasks.atomic_json(output,receipt)
        except OSError:
            return
        if receipt['status']=='starting':
            self.worker=threading.Thread(target=self.run,args=(req,output,receipt),daemon=True)
            try:
                self.worker.start()
            except RuntimeError:
                self.worker=None
                self.pending.put((output,dict(receipt,status='failed',error='start')))
