"""Official read-only examples. Never derive a baseline from an installed workspace."""
import hashlib
import io
import json
import re
import stat
from zipfile import ZipFile

try:
    from . import base_store, project_updates
except ImportError:
    import base_store, project_updates

LANGS = ('zh', 'en')
SCHEME = 'research-atlas-share'
MAX_META = 1024 * 1024
LIMIT = 4 * MAX_META
FIELDS = set(('id parent title intro summary question progress findings next_actions boundaries '
              'status status_note work_status node_tags evidence_type last_reviewed source_date reference_links '
              'source_ids related_ids reference_to process_flow related_files personal_findings personal_next_step').split())
SUBFIELDS = set('id title description kind text section status source_ids origin url actor steps caption'.split())


def require(ok, why='官方示例快照无效。'):
    if not ok:
        raise ValueError(why)


def unique(pairs):
    value = dict(pairs)
    require(len(value) == len(pairs))
    return value


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def fingerprint(obj):
    return digest(json.dumps(obj, sort_keys=True, ensure_ascii=False, allow_nan=False,
                             separators=(',', ':')).encode())


def root_id(lang):
    return lang + '-example-workbench-guide'


def public(value):
    """Keep display fields, never opaque record payloads, history or local paths."""
    if isinstance(value, dict):
        return {k: public(v) for k, v in value.items() if k in SUBFIELDS}
    if isinstance(value, list):
        return [public(v) for v in value]
    require(value is None or isinstance(value, (str, bool, int)))
    if isinstance(value, str):
        require(not re.search(r'(?i)(?:\bfile:/|\b[a-z]:[\\/]|\\\\[^\\]|/(?:Users|home)/|'
                              r'\b(?:sk-|github_pat_|ghp_)[\w-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY)', value),
                '示例包含本机路径或疑似凭据。')
    return value


def project(rows, lang):
    """Resolve the published tree plus the reviewed example edits and saved layout."""
    ident = root_id(lang)
    prefix = 'data/bases/' + ident + '/'
    pointer = rows[prefix + 'current.json']
    base = rows[prefix + base_store.filename(pointer['revision'])]
    catalog = rows[prefix + 'catalog.json']
    ledger = rows['interactions/project-updates/' + ident + '.json']
    require(base['revision'] == pointer['revision'] and ledger['project_id'] == catalog['project']['root_id'] == ident)
    reviewed = base.get('reviewed_inputs', {})
    tree, sources = project_updates.publication(base['nodes'], base_store.active_sources(catalog, base),
        reviewed, ledger['changes'], ledger.get('publication_order', ()))
    layout = rows['interactions/workbench-state.json'].get('layouts', {}).get(ident) or base.get('layout') or {}
    parents = layout.get('parents', {})
    for node_id, node in tree.items():
        require(node_id == node['id'] and node_id.startswith(lang + '-'))
        edit = rows.get('interactions/node-edits/' + node_id + '.json')
        if edit:
            require(edit['project_id'] == ident and edit['node_id'] == node_id)
            for field, value in edit['changes'].items():
                key = json.dumps(['edit', node_id, field], ensure_ascii=False, separators=(',', ':'))
                if field in FIELDS - {'id','parent','reference_to'} and (
                        key not in reviewed or json.loads(reviewed[key]) != [edit['base'].get(field), value]):
                    node[field] = value
        status = rows.get('interactions/work-status/' + node_id + '.json')
        if 'node_tags' in node:
            tags = base_store.node_tags(node['node_tags'])
            node.pop('work_status', None)
            if tags and tags[0] in base_store.WORK_TAGS:
                node['work_status'] = tags[0]
        elif status and status.get('project_id') == ident and status.get('node_id') == node_id:
            node['work_status'] = status.get('work_status')
        move = parents.get(node_id)
        if move and node.get('parent') == move.get('base_parent'):
            node['parent'] = move['parent']
    children = {i: [] for i in tree}
    for i, node in tree.items():
        if i != ident:
            require(node.get('parent') in children, '官方示例包含孤立节点。')
            children[node['parent']].append(i)
    result, stack = [], [ident]
    while stack:
        i = stack.pop()
        node = tree[i]
        if node.get('reference_to'):
            node = dict(tree[node['reference_to']], id=i, parent=node['parent'], reference_to=node['reference_to'])
        result.append({k: public(v) for k, v in node.items() if k in FIELDS})
        order = layout.get('orders', {}).get(i, [])
        ordered = dict.fromkeys([v for v in order if v in children[i]] + children[i])
        stack.extend(reversed(ordered))
    require(len(result) == len(tree), '官方示例的节点结构不完整。')
    return dict(nodes=result, sources={i: public(s['title']) for i, s in sources.items() if any(i in n.get('source_ids', []) for n in result)})


def extract(names, get, meta):
    """Read only known template records, equally for a pinned release tree or a verified old ZIP."""
    def load(k, sha=None):
        raw = get(k)
        require(len(raw) <= LIMIT and (sha is None or digest(raw) == sha), '示例文件校验失败。')
        return json.loads(raw, object_pairs_hook=unique)
    cfg = load('data/workspace.json')
    require(cfg.get('scheme') == SCHEME and cfg.get('html') == 'helm.html')
    registry = load('data/projects.json')['projects']
    require(len(registry) == 2 and {(p['base_id'], p['directory']) for p in registry} ==
            {(root_id(i), 'example-project-' + i) for i in LANGS}, '只能使用已核准的双语示例工作区。')
    state = 'interactions/workbench-state.json'
    rows = {state: load(state)}
    for lang in LANGS:
        ident = root_id(lang)
        folder = 'data/bases/' + ident + '/'
        for k in (folder+'catalog.json',folder+'current.json','interactions/project-updates/'+ident+'.json'):
            rows[k] = load(k)
        pointer = rows[folder+'current.json']
        rev = pointer['revision']
        require(type(rev) is int and 0 < rev < 10**8 and re.fullmatch('[0-9a-f]{64}',pointer['sha256']))
        k = folder+base_store.filename(rev)
        rows[k] = load(k, pointer['sha256'])
    for k in names:
        if re.fullmatch(r'interactions/(node-edits|work-status)/(zh|en)-[A-Za-z0-9-]+\.json', k):
            rows[k] = load(k)
    data = dict(schema_version=1, repository=meta['repository'], version=meta['version'],
                projects={lang: project(rows, lang) for lang in LANGS})
    data['sha256'] = fingerprint(data)
    return validate(data, meta)


def validate(example, meta):
    require(isinstance(example, dict) and set(example) == {'schema_version','version','repository','projects','sha256'})
    require(isinstance(example['version'], str) and
            re.fullmatch(r'(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){1,2}', example['version']))
    require(example['schema_version'] == 1 and example['version'] == meta['version']
            and example['repository'] == meta['repository'] and set(example['projects']) == set(LANGS))
    require(fingerprint({k:v for k,v in example.items() if k != 'sha256'}) == example['sha256'],
            '官方示例与版本或指纹不匹配。')
    for lang, item in example['projects'].items():
        require(set(item) == {'nodes','sources'} and isinstance(item['sources'], dict))
        require(all(isinstance(v,str) and public(v)==v for v in item['sources'].values()))
        require(isinstance(item['nodes'],list) and 0 < len(item['nodes']) <= 800)
        seen = set()
        for node in item['nodes']:
            i = node['id']
            require(isinstance(node['title'],str) and re.fullmatch(lang+r'-[A-Za-z0-9-]{1,118}', i) and i not in seen)
            require(node.get('parent') in seen if seen else i == root_id(lang) and node.get('parent') is None)
            require(node.keys() <= FIELDS and all(public(v)==v for v in node.values()))
            if 'node_tags' in node:
                base_store.node_tags(node['node_tags'])
            for key in ('findings','personal_findings','next_actions','reference_links','related_files'):
                values = node.get(key, [])
                require(isinstance(values, list) and all(isinstance(row,dict) for row in values))
                for row in values:
                    require(isinstance(row.get('source_ids',[]), list))
            for key in ('related_ids','source_ids','boundaries'):
                values = node.get(key, [])
                require(isinstance(values, list) and all(isinstance(row,str) for row in values))
            if node.get('process_flow'):
                steps = node['process_flow']['steps']
                require(isinstance(steps,list) and all(isinstance(step,dict) for step in steps))
            seen.add(i)
    return example


def publish(root, approved, meta, api):
    # The approval inventory is an external input. Never learn it from the installation.
    require(not approved.resolve().is_relative_to(root.parent) and not (root/'local').exists()
            and not (root.parent/'.git').exists(), '请使用独立干净的发布副本和外部模板指纹清单。')
    hashes = api.read(approved)['files']
    require(isinstance(hashes,dict) and 1 <= len(hashes) <= 1500)
    api.check_names(hashes, archive=True)
    paths = {}
    for folder in ('data','interactions','../example-project-zh','../example-project-en','assets/guide'):
        folder_path = root/folder
        require(not folder_path.is_symlink() and not getattr(folder_path.lstat(),'st_file_attributes',0)&1024)
        for file in folder_path.rglob('*'):
            require(not file.is_symlink() and not getattr(file.lstat(),'st_file_attributes',0)&1024)
            if not file.is_file() or file == root/'interactions/README.md':
                continue
            require(file.stat().st_nlink==1)
            paths[file.resolve().relative_to(root.parent).as_posix()] = file
    for n in ('README.md','README.zh-CN.md'):
        paths[n] = api.safe_path(root.parent,n)
    require(root.name=='research-helm' and paths.keys()==hashes.keys(), '发布模板文件与核准清单不一致。')
    for key, path in paths.items():
        require(path.stat().st_size<=16*LIMIT and digest(path.read_bytes())==hashes[key], '发布模板指纹不一致。')
    require(not (root/'data/material-files.json').exists())
    for child in (root/'interactions').iterdir():
        require(child.name in {'README.md','atlas-interactions.json','workbench-state.json','confirmations',
                'node-edits','personalization','project-updates','requests','results','work-status'}, '存在非示例记录。')
    def verified(name):
        k = 'research-helm/' + name
        raw = paths[k].read_bytes()
        require(digest(raw)==hashes[k])
        return raw
    return extract([n.removeprefix('research-helm/') for n in hashes if n.startswith('research-helm/')], verified, meta)


def cached_name(meta):
    return 'local/official-examples/source-' + fingerprint(meta) + '.json'


def pair_name(meta):
    return 'local/official-examples/upgrade-' + fingerprint(meta) + '.json'


def load_local(root, name):
    path = root
    for part in name.split('/'):
        path = path / part
        require(not path.is_symlink() and not getattr(path.lstat(), 'st_file_attributes', 0) & 1024)
    require(path.is_file() and path.stat().st_nlink == 1 and path.stat().st_size <= LIMIT)
    return json.loads(path.read_bytes(), object_pairs_hook=unique)


INVALID = (ValueError, OSError, TypeError, AttributeError, KeyError, IndexError, RecursionError)


def available(root, meta):
    try:
        return validate(meta.get('official_examples'), meta)
    except INVALID:
        try:
            return validate(load_local(root, cached_name(meta)), meta)
        except INVALID:
            return None


def bind(root, old, new, api):
    """A version-specific receipt. A rolled-back install never selects the new receipt."""
    if 'official_examples' not in new:
        return
    validate(new['official_examples'], new)
    require(old['repository'] == new['repository'] and api.version(old['version']) < api.version(new['version'])
            and old.get('private', False) == new.get('private', False))
    pair = dict(current=fingerprint(new), prior=fingerprint(old), version=old['version'],
                repository=old['repository'], previous=available(root, old))
    pair['sha256'] = fingerprint(pair)
    api.write(api.safe_path(root, pair_name(new)), api.encode(pair))


def for_page(root, meta):
    # Pure offline read. No working copy, temporary archive, Git history or version guesses.
    result = dict(current=None, previous=None, previous_version=None)
    try:
        result['current'] = validate(meta.get('official_examples'), meta)
        pair = load_local(root, pair_name(meta))
        check = pair.pop('sha256')
        require(fingerprint(pair) == check and pair['current'] == fingerprint(meta)
                and pair['repository'] == meta['repository'] and re.fullmatch('[0-9a-f]{64}', pair['prior']))
        def number(value):
            require(re.fullmatch(r'(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){1,2}', value))
            return tuple(map(int, value.split('.'))) + (0,) * (2 - value.count('.'))
        require(number(pair['version']) < number(meta['version']))
        result['previous_version'] = pair['version']
        result['previous'] = validate(pair['previous'], pair)
    except INVALID:
        pass
    return result


def from_release(old, download, api):
    """Only an explicitly requested download may fetch the exact earlier release."""
    repo, raw_version = old['repository'], old['version']
    filename = api.asset_name(raw_version)
    prefix = 'https://api.github.com/repos/' + repo + '/releases/'
    tag = 'v' + raw_version
    release = json.loads(download(prefix+'tags/'+tag, 2*MAX_META), object_pairs_hook=unique)
    require(release['tag_name'] == tag and not release.get('draft') and not release.get('prerelease'))
    asset, = [a for a in release['assets'] if a['name'] == filename]
    require(re.fullmatch('sha256:[0-9a-f]{64}', asset['digest']))
    if old.get('private'):
        require(type(asset['id']) is int and asset['id'] > 0)
        url = prefix+'assets/'+str(asset['id'])
    else:
        url = 'https://github.com/'+repo+'/releases/download/'+tag+'/'+filename
    raw = download(url, api.MAX_PACKAGE)
    require(len(raw) <= api.MAX_PACKAGE and 'sha256:'+digest(raw) == asset['digest'])
    with ZipFile(io.BytesIO(raw)) as z:
        names = [item.filename for item in z.infolist() if not item.is_dir()]
        require(len(names) == len(set(map(api.key, names))) <= 20000)
        api.check_names(names, archive=True)
        marker, = [n for n in names if api.key(n.split('/')[-1]) == api.LEGACY_MANIFEST]
        suffix = api.MANIFEST if marker == api.MANIFEST or marker.endswith('/'+api.MANIFEST) else api.LEGACY_MANIFEST
        prefix = marker[:-len(suffix)]
        total = 0
        def get(name):
            nonlocal total
            info = z.getinfo(prefix+name)
            total += info.file_size
            require(info.file_size <= (MAX_META if name == suffix else LIMIT) and total <= 8*LIMIT
                    and not stat.S_ISLNK(info.external_attr >> 16)
                    and not info.external_attr & stat.FILE_ATTRIBUTE_REPARSE_POINT)
            return z.read(info)
        original = api.validate(json.loads(get(suffix), object_pairs_hook=unique))
        # A missing or damaged example block is precisely what a refetch repairs.
        # Every other manifest field, including all program hashes, must still match.
        def identity(meta):
            return fingerprint({k:v for k,v in meta.items() if k != 'official_examples'})
        require(identity(original) == identity(old))
        if 'official_examples' in original:
            return validate(original['official_examples'], original)
        return extract([n[len(prefix):] for n in names if n.startswith(prefix)], get, old)
