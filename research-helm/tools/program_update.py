"""Install explicitly confirmed, unified GitHub releases. No third-party dependencies."""
import argparse
from contextlib import contextmanager
import hashlib
import io
import json
import os
from pathlib import Path, PureWindowsPath
import re
import shutil
import stat
import subprocess
import sys
import time
import unicodedata
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4
from zipfile import ZipFile

import release_examples
from file_lock import file_lock, overview_write_lock
from workspace import LEGACY_MANIFEST, MANIFEST, program_python, read_workspace, release_path

ROOT = Path(__file__).resolve().parents[1]
UNIFIED = 3
MAX_PACKAGE = 128 * 1024 * 1024
MAX_FILES = 2048
REQUIRED = {'build.py', 'tools/program_update.py', 'tools/node_agent_launcher.py',
            'tools/node_agent.py', 'tools/workspace.py', 'tools/file_lock.py',
            'src/index.html', 'src/program-update.js', 'src/app.js', 'src/style.css'}
SETUP = 'SetupOrRepair.cmd'
LEGACY_SETUP = 'Initialize.cmd'
UNIFIED_REQUIRED = REQUIRED | {
    SETUP, 'User-Guide.md', 'OVERVIEW_ASSISTANT.md', 'tools/start_node_agent.ps1',
    'tools/workspace_bridge.py', 'tools/basic_service.py', 'src/locale.js', 'src/locale-en.js',
    'src/workspace-bridge.js', 'src/interaction-store.js', 'src/interactions.js',
    'agents/project-template/Research-Project-Guide.md',
}
# Only the historical formats used a fixed scope. Never reinterpret an old
# local manifest as permission to delete files elsewhere.
OLD_TOP = {'build.py', LEGACY_SETUP, 'User-Guide.md', 'OVERVIEW_ASSISTANT.md', 'LICENSE'}
OLD_DIRS = {'src', 'tools', 'agents', 'assets'}
PROTECTED = {'data', 'interactions', 'local', 'folder for ai', 'tests', 'runtime', 'update',
             'project-memory', 'projects', 'research', 'examples', 'private', 'personal',
             'preferences', 'config', 'settings', 'user', 'users', 'personalization',
             'workspace.json', 'settings.json', 'config.json', 'preferences.json',
             'agents.md', 'readme.md', 'readme.zh-cn.md', 'helm.html', '科研舰桥.html',
             '初始化.cmd', '使用说明.md', '启动节点任务.cmd', '停止工作台任务.cmd', LEGACY_MANIFEST}
# Only these non-program entries belong in a distribution's application folder.
SEPARATE = {'data', 'interactions', 'runtime', 'tests', 'folder for AI', 'AGENTS.md',
            'helm.html', '科研舰桥.html', '.gitignore', 'update', LEGACY_MANIFEST}
RUNTIME = 'runtime/python/runtime.json'


def require(ok, message):
    if not ok:
        raise ValueError(message)


def version(value):
    require(isinstance(value, str) and re.fullmatch(r'(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){1,2}', value),
            '版本号无效。')
    parts = tuple(map(int, value.split('.')))
    return parts + (0,) * (3-len(parts))


def asset_name(number):
    version(number)
    return f'helm-v{number}.zip'


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def unique_keys(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), '清单或记录包含重复字段。')
    return result


def read(path):
    return json.loads(path.read_bytes(), object_pairs_hook=unique_keys)


def write(path, raw):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name('.update-' + uuid4().hex + '.tmp')
    try:
        tmp.write_bytes(raw)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def encode(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode('utf-8')


def safe_path(root, name):
    parts = name.split('/')
    require(len(name) <= 250 and not any(c in name for c in '\\:\x00') and
            all(p and p not in ('.','..') and not p.endswith(('.', ' ')) and
                not PureWindowsPath(p).is_reserved() for p in parts), '更新清单包含无效路径。')
    current = root
    for p in parts:
        current = current / p
        if os.path.lexists(current):
            require(not current.is_symlink() and not getattr(current.lstat(), 'st_file_attributes', 0)
                    & stat.FILE_ATTRIBUTE_REPARSE_POINT, '更新目标不能是链接或目录联接。')
    require(current.resolve().is_relative_to(root.resolve()), '更新目标超出程序目录。')
    return current


def key(name):
    return unicodedata.normalize('NFC', name).casefold()


def check_names(names, *, archive=False):
    # Compare directory prefixes too: a file cannot also be a parent, and
    # different spellings of a Windows directory must not silently coalesce.
    seen = {}
    for name in names:
        require(isinstance(name, str) and len(name) <= 250, '程序路径无效。')
        parts = name.split('/')
        for i, part in enumerate(parts):
            require(part and part not in ('.', '..') and not part.endswith((' ', '.'))
                    and not PureWindowsPath(part).is_reserved()
                    and not re.search(r'[\\:*?"<>|\x00-\x1f]|~[0-9]', part)
                    and (archive or not part.startswith('.') and key(part) != '__pycache__'),
                    '程序路径无效：' + name)
            prefix = '/'.join(parts[:i+1])
            entry = (prefix, i == len(parts)-1)
            require(seen.setdefault(key(prefix), entry) == entry, '程序路径存在别名冲突：' + name)


def check_location(root, name):
    path = safe_path(root, name)
    for parent in (path, *path.parents):
        if parent == root:
            break
        if parent.exists():
            require(parent.resolve().as_posix() == parent.absolute().as_posix()
                    and (parent.is_dir() or parent.stat().st_nlink == 1),
                    '程序路径指向别名或硬链接：' + name)
    return path


def validate(meta):
    schema = meta.get('schema_version') if isinstance(meta, dict) else None
    require(type(schema) is int and schema in (1, 2, UNIFIED) and meta.get('product') == 'research-workbench',
            '不是受支持的工作台更新包。')
    require(meta.get('language') in ('zh', 'en') if schema == 1 else 'language' not in meta,
            '程序清单格式与版本不匹配。')
    version(meta.get('version'))
    require(type(meta.get('first_release', False)) is bool, '首发标记必须为布尔值。')
    require(isinstance(meta.get('repository'), str) and
            re.fullmatch(r'[a-zA-Z0-9_-]+/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*', meta['repository']),
            '发布仓库配置无效。')
    require(type(meta.get('private', False)) is bool, '发布仓库授权配置无效。')
    files = meta.get('files')
    required = REQUIRED if schema == 1 else UNIFIED_REQUIRED
    # Existing manifests and recovery journals describe the actual old name.
    # Never alias a path when comparing, backing up or restoring its fingerprint.
    if schema >= 2 and isinstance(files, dict) and LEGACY_SETUP in files:
        require(SETUP not in files, '程序清单中包含两个设置入口。')
        required = (required - {SETUP}) | {LEGACY_SETUP}
    require(isinstance(files, dict) and required.issubset(files) and len(files) <= MAX_FILES,
            '程序清单不完整或路径重复。')
    check_names(files)
    if schema == UNIFIED:
        require(type(meta.get('data_format_version')) is int and meta['data_format_version'] == 1,
                '需要迁移工作区数据，不能直接安装此版本。')
        require(isinstance(meta.get('runtime_sha256'), str) and
                re.fullmatch('[0-9a-f]{64}', meta['runtime_sha256']), '缺少随包运行环境指纹。')
    for name, sha in files.items():
        first, sep, _ = name.partition('/')
        if schema < UNIFIED:
            allowed = OLD_TOP | ({'初始化.cmd', '使用说明.md', '启动节点任务.cmd', '停止工作台任务.cmd'} if schema == 1 else set())
            require(name in allowed or (sep and first in OLD_DIRS), '旧版程序清单越界。')
        else:
            require(key(first) not in PROTECTED and not key(first).startswith('example-project')
                    and key(name.split('/')[-1]) != LEGACY_MANIFEST, '禁止更新用户数据或保留路径：' + name)
        require(isinstance(sha, str) and re.fullmatch('[0-9a-f]{64}', sha), '程序文件指纹无效。')
    return meta


def inventory(root, *, distribution=False):
    """Walk a publisher-selected program tree or independently scan the release."""
    files = {}
    def visit(directory):
        for child in sorted(directory.iterdir()):
            name = child.relative_to(root).as_posix()
            info = child.lstat()
            require(not stat.S_ISLNK(info.st_mode) and not getattr(info, 'st_file_attributes', 0)
                    & stat.FILE_ATTRIBUTE_REPARSE_POINT, '发布副本不能包含链接：' + name)
            if distribution and directory == root and child.name in SEPARATE:
                continue
            if stat.S_ISDIR(info.st_mode):
                visit(child)
            else:
                require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, '程序文件类型无效：' + name)
                files[name] = digest(child.read_bytes())
    visit(root)
    check_names(files)
    return files


def compare_files(expected, actual):
    mismatch = sorted(n for n in expected.keys() | actual.keys() if expected.get(n) != actual.get(n))
    require(not mismatch, '发布副本与程序清单不一致，存在未归类、缺失或变动的文件：' + '、'.join(mismatch[:5]))


def runtime_files(raw):
    spec = json.loads(raw, object_pairs_hook=unique_keys)
    files = spec['files']
    require(isinstance(files, dict) and {'python.exe', 'pythonw.exe', 'python312.zip', 'python312._pth',
            'python312.dll', '_ssl.pyd'} <= files.keys() and 'runtime.json' not in files, '随包 Python 缺少必要依赖。')
    check_names(files)
    return {'runtime/python/' + name: sha for name, sha in files.items()} | {RUNTIME: digest(raw)}


def runtime_identity(root, *, strict=False):
    raw = safe_path(root, RUNTIME).read_bytes()
    expected = runtime_files(raw)
    if strict:
        actual = {'runtime/' + k: v for k, v in inventory(safe_path(root, 'runtime')).items()}
        compare_files(expected, actual)
    else:
        for name, sha in expected.items():
            require(digest(safe_path(root, name).read_bytes()) == sha,
                    '随包 Python 文件已改变，请先核对运行环境：' + name)
    return digest(raw)


def prepare(root, repository, number, *, program_tree, private=False, example_manifest=None, first_release=False):
    """The publisher supplies an independent, program-only tree, never a live workspace."""
    root, program_tree = root.resolve(), program_tree.resolve()
    for path in (root, program_tree):
        require(path != ROOT and not (path/'.git').exists(), '请在独立的待发布副本上生成清单。')
    require(not root.is_relative_to(program_tree) and not program_tree.is_relative_to(root),
            '程序来源和发布副本必须相互独立。')
    destination = release_path(root)
    require(destination == root/MANIFEST and (not destination.parent.exists() or
            (destination.is_file() and set(destination.parent.iterdir()) == {destination})),
            '发布目录存在旧清单或未归类的 update 内容。')
    if destination.exists():
        validate(read(destination))
    files = inventory(program_tree)
    require(SETUP in files and LEGACY_SETUP not in files, '请仅保留 SetupOrRepair.cmd 设置入口。')
    compare_files(files, inventory(root, distribution=True))
    config_path = safe_path(root, 'data/workspace.json')
    config = read(config_path) if config_path.is_file() else {}
    meta = validate(dict(schema_version=UNIFIED, product='research-workbench', repository=repository,
                         private=private, version=number, files=files,
                         data_format_version=config.get('data_format_version', 1),
                         runtime_sha256=runtime_identity(root, strict=True)))
    require(type(first_release) is bool, '首发标记必须为布尔值。')
    if first_release:
        require(example_manifest is not None, '首发仍需提供核准的双语示例，供下次升级比较。')
        meta['first_release'] = True
    if example_manifest is not None:
        meta['official_examples'] = release_examples.publish(root, Path(example_manifest), meta, sys.modules[__name__])
        require(len(encode(meta)) <= release_examples.MAX_META, '发布清单过大。')
    elif config.get('scheme') == release_examples.SCHEME and (root/'data/projects.json').is_file():
        raise ValueError('请提供独立核准的双语示例文件清单 --example-manifest。')
    if config_path.is_file() and 'data_format_version' not in config:
        write(config_path, encode(dict(config, data_format_version=1)))
    write(safe_path(root, MANIFEST), encode(meta))
    return meta


def local_token():
    """Use Git Credential Manager without prompts or a working tree's Git configuration."""
    token = os.environ.get('HELM_UPDATE_TOKEN', '').strip()
    if not token:
        try:
            search = os.pathsep.join(p for p in os.get_exec_path() if os.path.isabs(p))
            git = shutil.which('git', path=search)
            require(git and Path(git).is_absolute(), '未找到 Git，请先安装 Git 或配置 HELM_UPDATE_TOKEN。')
            result = subprocess.run(
                [git, 'credential-manager', 'get'], cwd=Path(git).parent,
                input=b'protocol=https\nhost=github.com\n\n',
                env=dict(os.environ, GCM_INTERACTIVE='never', GIT_TERMINAL_PROMPT='0', GCM_GUI_PROMPT='0'),
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10,
                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            if result.returncode == 0:
                token = next((s[9:] for s in result.stdout.decode('utf8').splitlines()
                              if s.startswith('password=')), '')
        except (OSError, subprocess.TimeoutExpired, UnicodeError):
            pass
    require(re.fullmatch(r'[!-~]+', token), '请先用本机 Git 登录 GitHub，或配置有仓库内容读取权限的 HELM_UPDATE_TOKEN。')
    return token


def github_url(url):
    parts = urlsplit(url)
    require(parts.scheme == 'https' and parts.netloc in (
        'github.com', 'api.github.com', 'release-assets.githubusercontent.com',
        'objects.githubusercontent.com', 'github-releases.githubusercontent.com'), '下载地址不属于 GitHub。')
    return parts


class GithubRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        github_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, limit, *, token=None):
    parts = github_url(url)
    api = parts.hostname == 'api.github.com'
    binary = not api or '/releases/assets/' in parts.path
    req = Request(url, headers={'User-Agent':'Research-Workbench-Updater',
                                'Accept':'application/octet-stream' if binary else 'application/vnd.github+json'})
    if token:
        require(api, '授权仅用于 GitHub API。')
        # Asset downloads redirect to a signed URL. Never forward the credential.
        req.add_unredirected_header('Authorization', 'Bearer '+token)
    with build_opener(GithubRedirect()).open(req, timeout=15) as response:
        github_url(response.geturl())
        data = response.read(limit+1)
        require(len(data) <= limit, '发布文件过大。')
        return data


def private_download(repo):
    token = local_token()
    prefix = f'https://api.github.com/repos/{repo}/releases'
    def download(url, limit):
        require(url in (prefix+'/latest', prefix+'?per_page=1') or
                re.fullmatch(re.escape(prefix)+r'/(?:assets/[1-9][0-9]*|tags/v[0-9]{1,6}(?:\.[0-9]{1,6}){1,2})', url), '授权请求超出当前仓库。')
        try:
            return fetch(url, limit, token=token)
        except HTTPError as error:
            if error.code == 404 and url == prefix+'/latest':
                # GitHub returns 404 both for hidden repositories and for no latest release.
                download(prefix+'?per_page=1', 2*1024*1024)
                raise ValueError('已连接私有仓库，暂时没有正式发布版本。') from None
            if error.code in (401, 403, 404):
                raise ValueError('无法读取私有发布内容，请检查仓库地址、GitHub 登录和读取权限。') from None
            raise
    return download


def latest(old, download):
    repo = old['repository']
    release = json.loads(download(f'https://api.github.com/repos/{repo}/releases/latest', 2*1024*1024))
    require(not release.get('draft') and not release.get('prerelease'), '暂时没有可用的正式版本。')
    tag = release['tag_name']
    number = tag.removeprefix('v')
    result = dict(version=number, available=version(number)>version(old['version']))
    if not result['available']:
        return result
    filename = asset_name(number)
    assets = [a for a in release['assets'] if a['name']==filename]
    require(len(assets)==1, '未找到唯一的完整更新包。')
    sha = assets[0].get('digest') or ''
    require(re.fullmatch(r'sha256:[0-9a-f]{64}', sha), '发布包缺少 GitHub 校验值，已停止更新。')
    if old.get('private'):
        asset_id = assets[0].get('id')
        require(type(asset_id) is int and asset_id > 0, '发布文件编号无效。')
        url = f'https://api.github.com/repos/{repo}/releases/assets/{asset_id}'
    else:
        url = f'https://github.com/{repo}/releases/download/{tag}/{filename}'
    result.update(notes=(release.get('body') or '')[:12000].strip(), digest=sha[7:], url=url)
    return result


WEEK = 7 * 24 * 60 * 60


def check_cache(root, old):
    scope = digest(encode([old['repository'], old.get('private', False), old['version']]))
    return safe_path(root, 'local/program-checks/' + scope + '.json')


def check_state(path):
    try:
        row = read(path)
    except FileNotFoundError:
        return {}
    require(isinstance(row, dict), '更新检查记录无效。')
    return row


def notice(old, result, checked_at):
    # The heartbeat carries display fields only, never a URL, repository or credential.
    available = version(result['version']) > version(old['version'])
    require(type(checked_at) is int and result['available'] is available, '更新检查记录无效。')
    row = dict(current=old['version'], checked_at=checked_at, available=available, version=result['version'])
    if available:
        require(re.fullmatch('[0-9a-f]{64}', result['digest']) and isinstance(result['notes'], str),
                '更新检查记录无效。')
        row.update(digest=result['digest'], notes=result['notes'][:12000])
    return row


def remember_check(root, old, result, started):
    # Manual checks bypass the schedule. A slow earlier request cannot undo a newer result.
    row = notice(old, result, started)
    try:
        path = check_cache(root, old)
        with file_lock(safe_path(root, 'local/program-checks.lock'), timeout=1):
            state = check_state(path)
            if (state.get('result') or {}).get('checked_at', 0) > started:
                return
            write(path, encode(dict(state, result=row)))
    except (OSError, ValueError, TypeError, AttributeError):
        pass  # Cache failures must not break a manual check.


def weekly_check(root, connected):
    """Reserve before I/O, including failed attempts. Run only on the basic service worker."""
    previous = None
    try:
        if (root/'local/pending-program-update.json').exists():
            return None
        marker = release_path(root)
        if not marker.is_file():
            return None
        old = validate(read(marker))
        if not connected(old['version']):
            return None
        path = check_cache(root, old)
        with file_lock(safe_path(root, 'local/program-checks.lock'), timeout=0):
            state = check_state(path)
            cached = state.get('result')
            if cached and cached.get('current') == old['version']:
                previous = notice(old, cached, cached['checked_at'])
            now = time.time()
            if 'attempt' in state and now - state['attempt'] < WEEK:
                return previous
            started = time.time_ns() // 1_000_000
            write(path, encode(dict(state, attempt=now)))
        download = private_download(old['repository']) if old.get('private') else fetch
        result = latest(old, download)
        if (root/'local/pending-program-update.json').exists() or read(release_path(root)) != old:
            return None
        remember_check(root, old, result, started)
        current = check_state(path).get('result')
        if current:
            return notice(old, current, current['checked_at'])
    except Exception:
        # No credentials, network diagnostics or popups in the unattended path.
        pass
    return previous


def unpack(root, raw, old, target):
    require(len(raw)<=MAX_PACKAGE and digest(raw)==target['digest'], '下载包校验失败，未安装。')
    with ZipFile(io.BytesIO(raw)) as z:
        names = [entry.filename for entry in z.infolist() if not entry.is_dir()]
        require(len(names) == len(set(map(key, names))) and len(names) <= 20000,
                '压缩包包含重名文件或文件过多。')
        check_names(names, archive=True)
        markers = [n for n in names if key(n.split('/')[-1]) == LEGACY_MANIFEST]
        require(len(markers) == 1 and (markers[0] == MANIFEST or markers[0].endswith('/' + MANIFEST)),
                '需要包含唯一 update 清单的完整新版发布包。')
        marker = markers[0]
        prefix = marker[:-len(MANIFEST)]
        require(all(not prefix or not key(n).startswith(key(prefix)) or n.startswith(prefix) for n in names),
                '程序目录前缀冲突。')
        total = 0
        def content(name, limit=MAX_PACKAGE):
            nonlocal total
            item = z.getinfo(prefix + name)
            total += item.file_size
            require(item.file_size <= limit and total <= 2*MAX_PACKAGE
                    and not stat.S_ISLNK(item.external_attr >> 16)
                    and not item.external_attr & stat.FILE_ATTRIBUTE_REPARSE_POINT, '无效的压缩文件。')
            return z.read(item)
        raw_meta = content(MANIFEST, 1024*1024)
        meta = validate(json.loads(raw_meta, object_pairs_hook=unique_keys))
        if 'official_examples' in meta:
            release_examples.validate(meta['official_examples'], meta)
        require(meta['schema_version'] == UNIFIED and meta['repository'] == old['repository']
                and meta['version'] == target['version'] and version(meta['version']) > version(old['version']),
                '更新包格式、版本或来源不匹配。')
        require(meta.get('private', False) == old.get('private', False), '更新包与当前仓库的授权方式不一致。')
        check_names(old['files'].keys() | meta['files'].keys())
        relative = {n[len(prefix):] for n in names if n.startswith(prefix)}
        require({n for n in relative if n.startswith('update/')} == {MANIFEST}, '更新目录内容无效。')
        shipped = {n for n in relative if n.split('/')[0] not in SEPARATE}
        require(shipped == meta['files'].keys(), '压缩包与程序清单不一致，存在漏收或缺失的文件。')
        require(RUNTIME in relative, '完整附件缺少随包运行环境。')
        spec = content(RUNTIME, 1024*1024)
        require(digest(spec) == meta['runtime_sha256'], '运行环境指纹不匹配。')
        compare_files(runtime_files(spec), {n: digest(content(n)) for n in relative if n.startswith('runtime/')})
        payload = {MANIFEST: raw_meta}
        for name, sha in meta['files'].items():
            check_location(root, name)
            data = content(name)
            require(digest(data) == sha, '程序文件校验失败：' + name)
            payload[name] = data
        return meta, payload


def page_path(root):
    name = read_workspace(root)['html']
    require(name.endswith('.html') and '/' not in name, '网页入口配置无效。')
    return safe_path(root, name)


def preflight(root, page_file=None):
    from review_revert import builder_for
    build = builder_for(root)
    raw_html = (page_file or page_path(root)).read_bytes()
    html = raw_html.decode('utf-8-sig')
    data = build.load_data()
    saved = build.saved_workspace(data)
    edits = build.saved_node_edits(data, saved)
    page = build.page_data(html)
    def same_rows(a, b):
        return sorted(a, key=lambda row:row['node_id']) == sorted(b, key=lambda row:row['node_id'])
    msg = '旧网页与已保存的记录不一致。已保留原网页，请先核对并保存节点、结构和确认记录。'
    for key in ('nodes', 'base_members', 'base_layouts', 'project_trash'):
        require(data.get(key) == page.get(key), msg)
    for pattern, expected in ((build.EMBEDDED_EDITS, edits), (build.EMBEDDED_WORKSPACE, saved)):
        match = pattern.search(html)
        require(match, msg)
        actual = json.loads(match[2])
        if isinstance(expected, list):
            require(same_rows(actual, expected), msg)
        else:
            require(actual == expected, msg)
    require(page['build'].get('program_version') == read(release_path(root))['version'], '网页和程序版本不同，请重新构建后重试。')
    return digest(raw_html)


def rebuild(root, destination):
    # An orphaned build after a launcher crash must never overwrite the live page.
    command = [program_python(root), '-B', '-X', 'utf8', '-c',
               'import sys, os; sys.path.insert(0, os.getcwd()); import build; from pathlib import Path; build.OUTPUT = Path(sys.argv[1]); '
               'build.build_page(updating=True); build.build_page(check=True)', str(destination)]
    result = subprocess.run(command, cwd=root, stdin=subprocess.DEVNULL, capture_output=True,
                            timeout=90, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    require(result.returncode==0, '新版网页重建或校验失败。')


def heartbeat(root):
    try:
        return read(root/'interactions/agent-service.json')
    except (OSError, ValueError):
        return {}


def running_instance(root):
    from node_agent_launcher import service_running
    if not service_running(root):
        return None
    status = heartbeat(root)
    require(status.get('update_restart') and status.get('instance_id') and
            status.get('state') == 'ready' and abs(time.time()-status.get('heartbeat', 0)) < 15,
            '本机服务尚未就绪或不支持自动重启，已暂停安装。')
    require(not status.get('active_job'), '请等待任务结束，再点击“重启程序并更新”。')
    return status['instance_id']


def stop_service(root, journal, instance):
    from node_agent_launcher import service_running
    plan = read(journal)
    write(journal, encode(dict(plan, stop_instance=instance)))
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        if not service_running(root):
            return
        if heartbeat(root).get('active_job'):
            break
        time.sleep(0.1)
    raise ValueError('本机服务仍在使用中，未强行停止任务。')


def restart_service(root, expected, previous):
    from node_agent_launcher import spawn_service, service_running
    require(not service_running(root), '另一个服务正在启动，已暂停更新。')
    child = spawn_service(root)
    deadline = time.monotonic() + 42
    while time.monotonic() < deadline:
        require(child.poll() is None, '本机服务启动失败。')
        status = heartbeat(root)
        if (status.get('pid') == child.pid and status.get('instance_id') not in (None, previous)
                and status.get('state') == 'ready' and status.get('program_version') == expected
                and status.get('update_restart') and abs(time.time()-status['heartbeat']) < 5
                and service_running(root)):
            return
        time.sleep(0.2)
    # Only this launcher's own uncommitted startup process can be stopped here.
    # The journal prevents this instance from accepting any work during startup.
    if child.poll() is None and not heartbeat(root).get('active_job'):
        child.terminate()
        child.wait(timeout=5)
    raise ValueError('未收到匹配版本的本机服务就绪通知。')


def recover_pending(root):
    journal = safe_path(root, 'local/pending-program-update.json')
    if not journal.exists():
        return False
    with file_lock(root/'local/program-actions.lock', timeout=2), update_locks(root):
        if not journal.exists():
            return False
        rollback(root, journal)
        return True


@contextmanager
def update_locks(root):
    with (file_lock(root/'local/node-agent/launcher.lock', timeout=3),
          overview_write_lock(root), file_lock(root/'interactions/.queue.lock')):
        yield


class RecoveryError(ValueError):
    """The recovery journal must remain available for a retry."""


class ReloadRequired(ValueError):
    """The open page may no longer match the installed program."""


class RolledBack(ValueError):
    """The previous installation is working again."""


def rollback(root, journal):
    try:
        restore(root, journal)
    except Exception as error:
        setup = LEGACY_SETUP if not (root/SETUP).exists() and (root/LEGACY_SETUP).is_file() else SETUP
        raise RecoveryError(f'自动恢复未完成。已保留 local/program-backups 下的备份，请重新运行 {setup} 恢复。'
                         + str(error)) from error


def restore(root, journal):
    plan = read(journal)
    require(re.fullmatch('[a-f0-9]{32}', plan['backup']), '备份标识无效。')
    backup = safe_path(root, 'local/program-backups/'+plan['backup'])
    saved_manifest = release_path(backup)
    old = validate(read(saved_manifest))
    original = plan.get('original_manifest', LEGACY_MANIFEST)
    require(original in (MANIFEST, LEGACY_MANIFEST), '备份路径无效。')
    originals = safe_path(backup, 'files') if 'original_manifest' in plan else backup
    new = validate(read(safe_path(backup, 'candidate.json')))
    previous = plan.get('previous_instance')
    if plan.get('phase') == 'stopping':
        # No program bytes were changed. Cancel a refused shutdown, or restart
        # the old service if it already exited before the interruption.
        from node_agent_launcher import service_running
        if previous and not service_running(root):
            restart_service(root, old['version'], previous)
        journal.unlink()
        return
    if previous:
        current = running_instance(root)
        if current:
            stop_service(root, journal, current)
    page = safe_path(backup,'previous.html').read_bytes()
    require(digest(page)==plan.get('page_sha',digest(page)), '旧网页备份校验失败。')
    live = page_path(root)
    # New journals record both possible page hashes before the atomic switch.
    # Any third value could be the user's only copy of unsaved research edits.
    if 'next_page_sha' in plan:
        if live.is_file():
            require(digest(live.read_bytes()) in (plan['page_sha'], plan['next_page_sha']),
                    f'中断后网页已被修改，未覆盖。请先另存当前网页并核对编辑，再将 {backup / "previous.html"} 复制到 {live} 后重试。')
        for name, key in ((saved_manifest.relative_to(backup).as_posix(), 'old_sha'), ('candidate.json', 'candidate_sha')):
            require(digest((backup/name).read_bytes()) == plan[key], '更新清单备份校验失败。')
        current_manifest = release_path(root)
        if current_manifest.exists():
            require(digest(current_manifest.read_bytes()) in (plan['old_sha'], plan['candidate_sha']),
                    '更新清单在中断后发生变化，未覆盖。')
    for name in sorted(set(old['files']) | set(new['files'])):
        before, after = old['files'].get(name), new['files'].get(name)
        if before==after:
            continue
        path = check_location(root,name)
        current = digest(path.read_bytes()) if path.exists() else None
        if current==before:
            continue
        require(current==after, '中断后程序文件又有变化，已保留备份，请核对：'+name)
        if before is None:
            path.unlink()
        else:
            content = safe_path(originals,name).read_bytes()
            require(digest(content)==before, '备份校验失败。')
            write(path,content)
    owned_dirs = {p.as_posix() for n in new['files'] for p in Path(n).parents if p != Path('.')}
    for directory in sorted(plan.get('created_dirs', []), key=len, reverse=True):
        if directory in owned_dirs:
            try:
                safe_path(root, directory).rmdir()
            except OSError:
                pass
    current_manifest = release_path(root)
    previous_manifest = safe_path(root, original)
    if current_manifest.exists() and current_manifest != previous_manifest:
        require(not previous_manifest.exists(), '恢复清单时发现同名文件。')
        current_manifest.rename(previous_manifest)
    write(previous_manifest, saved_manifest.read_bytes())
    if original == LEGACY_MANIFEST and plan.get('created_update'):
        try:
            safe_path(root, 'update').rmdir()  # Empty only, never remove user contents.
        except OSError:
            pass
    if not live.is_file() or digest(live.read_bytes()) != digest(page):
        write(live, page)
    require(digest(live.read_bytes()) == digest(page), '原网页恢复校验失败。')
    if previous:
        restart_service(root, old['version'], previous)
    journal.unlink()
    # A restart can fail between building and publishing the new page. Only
    # discard our own verified temporary copy after recovery has succeeded.
    if plan.get('next_page_sha'):
        try:
            candidate = safe_path(backup, 'next.html')
            if candidate.is_file() and digest(candidate.read_bytes()) == plan['next_page_sha']:
                candidate.unlink()
        except (OSError, ValueError):
            pass


def check_idle(root):
    require(not (root/'local/pending-project-location.json').exists() and
            not (root/'local/pending-project-trash.json').exists() and
            not (root/'interactions/pending-branch-transfer.json').exists(), '请先完成未结束的项目操作。')
    for path in (root/'interactions/claims').glob('*.json'):
        require(read(path).get('status') != 'active', '请先结束当前任务再更新。')
    for path in (root/'interactions/agent-requests').glob('*.json'):
        require((root/'interactions/agent-jobs'/path.name).exists(), '请先处理队列中的任务再更新。')
    for path in (root/'interactions/agent-jobs').glob('*.json'):
        require(read(path).get('status') not in ('queued','running','waiting','stopping'), '请先结束当前任务再更新。')
    for kind in ('project', 'review', 'session'):
        for path in (root/'interactions'/(kind+'-requests')).glob('*.json'):
            require((root/'interactions'/(kind+'-results')/path.name).exists(), '请先完成待处理的工作区操作。')


def check_space(root, payload, changes):
    page_size = page_path(root).stat().st_size
    backup_size = sum((root/name).stat().st_size for name in changes if (root/name).is_file())
    # Old HTML, atomic replacement, program backups, new bytes and rollback headroom.
    required = 3 * page_size + backup_size + 2 * sum(map(len, payload.values())) + 4 * 1024**2
    require(shutil.disk_usage(root).free >= required,
            f'安装空间不足，请至少留出 {(required + 1024**2 - 1)//1024**2} MB 可用空间后重试。已保留下载包。')


def remove_old_backups(root, keep):
    """Only remove unchanged files in complete updater-owned backups."""
    parent = safe_path(root, 'local/program-backups')
    for item in parent.iterdir():
        if item.name == keep or not re.fullmatch('[0-9a-f]{32}', item.name):
            continue
        try:
            folder = safe_path(parent, item.name)
            marker = release_path(folder)
            meta = validate(read(marker))
            originals = safe_path(folder, 'files') if marker == folder/MANIFEST else folder
            validate(read(safe_path(folder, 'candidate.json')))
            page = safe_path(folder, 'previous.html')
            if not page.is_file():
                continue
            owned = [safe_path(originals, name) for name in meta['files']]
            owned = [p for p in owned if p.is_file()]
            if any(digest(p.read_bytes()) != meta['files'][p.relative_to(originals).as_posix()] for p in owned):
                continue
            subdirs = {p for file in owned for p in file.parents if p.is_relative_to(folder) and p != folder}
            if marker.parent != folder:
                subdirs.add(marker.parent)
            for file in [*owned, page, folder/'candidate.json', marker]:
                file.unlink()
            for subdir in sorted(subdirs, key=lambda d:len(d.parts), reverse=True):
                try:
                    subdir.rmdir()
                except OSError:
                    pass
            folder.rmdir()
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            continue  # Never recursively remove unrecognized files or directories.


def install(root, old, meta, payload, journal, progress):
    require(read(release_path(root))==old, '当前版本已变动，请重新检查更新。')
    installed = release_path(root)
    destination = safe_path(root, MANIFEST)
    migrating = installed != destination
    require(not migrating or not destination.parent.exists(), 'update 目录已被占用，未覆盖。')
    config = read_workspace(root)
    require(type(config.get('data_format_version')) is int and
            config['data_format_version'] == meta['data_format_version'],
            '需要迁移工作区数据，不能直接安装此版本。')
    require(meta['runtime_sha256'] == old.get('runtime_sha256', meta['runtime_sha256'])
            and safe_path(root, RUNTIME).is_file() and runtime_identity(root) == meta['runtime_sha256'],
            '随包 Python 版本不同，需要单独迁移运行环境，未安装。')
    check_names(old['files'].keys() | meta['files'].keys())
    require(key(config['html']) not in {key(n) for n in old['files'].keys() | meta['files'].keys()},
            '更新文件与工作区网页重名。')
    check_idle(root)
    instance = running_instance(root)
    # Old outer READMEs link to the in-place license. Keep it checked and
    # backed up during the transition, then leave it outside the new manifest.
    retained = {n: old['files'][n] for n in ('LICENSE',)
                if n in old['files'] and n not in meta['files']}
    changes = []
    previous_dirs = {n.split('/')[0] for n in old['files'] if '/' in n}
    for name in sorted(set(old['files']) | set(meta['files'])):
        path = check_location(root,name)
        before = old['files'].get(name)
        if before is None:
            first, sep, _ = name.partition('/')
            if sep and first not in previous_dirs:
                require(not (root/first).exists(), '新程序目录与本地目录重名，未覆盖：' + first)
            require(not path.exists(), '新文件与个人文件重名，未覆盖：'+name)
        else:
            require(path.is_file(), '原程序文件缺失：'+name)
            require(digest(path.read_bytes())==before, '原程序文件有本地修改，未覆盖：'+name)
        if before != meta['files'].get(name):
            changes.append(name)
    check_space(root, payload, changes)
    page_sha = preflight(root)
    progress('正在备份当前版本，请保持页面打开…')
    backup_id = uuid4().hex
    backup = safe_path(root,'local/program-backups/'+backup_id)
    backup.mkdir(parents=True)
    write(backup/'previous.html',page_path(root).read_bytes())
    require(page_sha==digest((backup/'previous.html').read_bytes()), '备份期间网页已变化，请重试。')
    for name in changes:
        if name in old['files']:
            raw = safe_path(root,name).read_bytes()
            require(digest(raw)==old['files'][name], '备份期间文件已变化：'+name)
            write(backup/'files'/name,raw)
    write(backup/MANIFEST,installed.read_bytes())
    write(backup/'candidate.json',payload[MANIFEST])
    check_idle(root)
    # Remove only folders we created and only when empty after rollback.
    created = {parent.relative_to(root).as_posix() for n in changes for parent in (root/n).parents
               if parent != root and parent.is_relative_to(root) and not parent.exists()}
    plan = dict(backup=backup_id, created_dirs=sorted(created), original_manifest=installed.relative_to(root).as_posix(),
                created_update=migrating, previous_instance=instance, page_sha=page_sha, phase='stopping',
                old_sha=digest((backup/MANIFEST).read_bytes()), candidate_sha=digest(payload[MANIFEST]),
                next_page_sha=None)
    write(journal,encode(plan))
    try:
        if instance:
            progress('正在关闭本工作区的本机服务…')
            stop_service(root, journal, instance)
        check_idle(root)
        require(digest(page_path(root).read_bytes()) == page_sha, '备份期间网页已变化，请重试。')
        plan['phase'] = 'installing'
        write(journal,encode(plan))
        progress('正在安装 v' + '.'.join(map(str, version(meta['version']))) + '…')
        for name in changes:
            path = check_location(root,name)
            require((digest(path.read_bytes()) if path.exists() else None)==old['files'].get(name),
                    '更新期间文件已变化：'+name)
            if name in payload:
                write(path,payload[name])
            elif name not in retained:
                path.unlink()
        require(release_path(root) == installed and digest(installed.read_bytes()) == plan['old_sha'],
                '安装期间原清单发生变化。')
        if migrating:
            destination.parent.mkdir()
            installed.rename(destination)
        release_examples.bind(root, old, meta, sys.modules[__name__])
        write(destination, payload[MANIFEST])
        progress('正在用本地研究数据重建并校验网页…')
        candidate = backup/'next.html'
        rebuild(root, candidate)
        plan['next_page_sha'] = preflight(root, candidate)
        require(page_sha != plan['next_page_sha'], '版本未生效。')
        write(journal, encode(plan))
        if instance:
            progress('正在重新启动本机服务…')
            restart_service(root, meta['version'], instance)
        check_idle(root)
        live = page_path(root)
        require(digest(live.read_bytes()) == page_sha, '更新期间网页已变化，未覆盖。')
        require(digest(candidate.read_bytes()) == plan['next_page_sha'], '新版网页校验失败。')
        require(release_path(root) == destination and digest(destination.read_bytes()) == plan['candidate_sha'],
                '安装期间更新清单发生变化。')
        for name, sha in (meta['files'] | retained).items():
            require(digest(check_location(root, name).read_bytes()) == sha, '安装后文件校验失败：' + name)
        os.replace(candidate, live)
        journal.unlink()
    except Exception as exc:
        progress('正在恢复原版本…')
        rollback(root,journal)
        raise RolledBack(f'{exc} 已恢复原程序和网页。') from exc
    try:
        remove_old_backups(root, backup_id)
    except (OSError, ValueError):
        pass


CACHE = 'local/program-download.json'


def package_path(root, sha):
    require(isinstance(sha, str) and re.fullmatch('[0-9a-f]{64}', sha), '下载包校验值无效。')
    return safe_path(root, 'local/program-downloads/' + sha + '.zip')


def discard_package(root, cached):
    if isinstance(cached, dict):
        try:
            package_path(root, cached.get('digest')).unlink(missing_ok=True)
        except (ValueError, OSError):
            pass  # A cleanup failure must never undo a successful update.


def compatible_cache(cached, old):
    # Never offer an older language-specific download as the unified package.
    return (isinstance(cached, dict) and cached.get('schema_version') == UNIFIED
            and 'language' not in cached and cached.get('current') == old['version']
            and cached.get('repository') == old['repository']
            and cached.get('private') is old.get('private', False))


def stage(root, old, target, raw, download=None):
    meta, _ = unpack(root, raw, old, target)
    if download and 'official_examples' in meta and not release_examples.available(root, old):
        try:
            baseline = release_examples.from_release(old, download, sys.modules[__name__])
            write(safe_path(root, release_examples.cached_name(old)), encode(baseline))
        except Exception:
            # Missing history must not prevent a verified update or become a guessed diff.
            pass
    marker = safe_path(root, CACHE)
    try:
        previous = read(marker)
    except (FileNotFoundError, ValueError):
        previous = None
    if compatible_cache(previous, old):
        try:
            previous_file = package_path(root, previous.get('digest'))
            newer = version(previous.get('version')) > version(target['version'])
        except ValueError:
            newer = False
        if newer and previous_file.is_file() and previous_file.stat().st_size <= MAX_PACKAGE:
            require(digest(previous_file.read_bytes()) != previous['digest'],
                    '另一个窗口已下载更高版本，已保留较新的更新包。请重新打开版本面板。')
    cached = dict(target, schema_version=UNIFIED, current=old['version'],
                  repository=old['repository'], private=old.get('private', False))
    # Commit the pointer last. Interrupted downloads never displace a verified package.
    write(package_path(root, target['digest']), raw)
    write(marker, encode(cached))
    if isinstance(previous, dict) and previous.get('digest') != cached['digest']:
        discard_package(root, previous)
    return cached


class PackageError(ValueError):
    pass


def load_package(root, old, request):
    marker = safe_path(root, CACHE)
    require(marker.is_file(), '未找到已下载的更新，请重新下载。')
    cached = read(marker)
    require(compatible_cache(cached, old)
            and cached.get('version') == request.get('version') and cached.get('digest') == request.get('digest')
            and version(cached['version']) > version(old['version']), '已下载的更新发生变化，请重新检查更新。')
    path = package_path(root, cached['digest'])
    require(path.is_file() and path.stat().st_size <= MAX_PACKAGE, '本地更新包缺失或大小异常，请重新下载。')
    raw = path.read_bytes()
    require(digest(raw) == cached['digest'], '本地更新包校验失败，请重新下载。')
    return unpack(root, raw, old, cached)


def process(root, request, download=None, progress=lambda message: None):
    root = root.resolve()
    journal = safe_path(root, 'local/pending-program-update.json')
    if recover_pending(root):
        raise ReloadRequired('已恢复上次中断的更新，请重新载入网页。')
    old = validate(read(release_path(root)))
    if request.get('current') != old['version']:
        raise ReloadRequired('当前版本已变化，请重新载入网页。')
    action = request['action']
    if action == 'install':
        # Offline by design. Never consult GitHub or request credentials during restart.
        with file_lock(root/'local/program-actions.lock', timeout=2):
            progress('正在校验本地更新包…')
            try:
                meta,payload = load_package(root, old, request)
            except (ValueError, OSError, KeyError) as error:
                raise PackageError(str(error)) from error
            with update_locks(root):
                require(not journal.exists(), '请先恢复上次更新。')
                install(root,old,meta,payload,journal,progress)
            try:
                safe_path(root, CACHE).unlink(missing_ok=True)
                discard_package(root, request)
            except OSError:
                pass
        return dict(version=meta['version'])
    require(action in ('check','download'), '未知更新操作。')
    started = time.time_ns() // 1_000_000
    if download is None:
        download = private_download(old['repository']) if old.get('private') else fetch
    target = latest(old,download)
    url = target.pop('url', None)
    remember_check(root, old, target, started)
    if action == 'check':
        return dict(target, checked_at=started)
    require(url and request.get('version')==target['version'] and request.get('digest')==target['digest'],
            '发布包已变化，请重新检查更新。')
    raw = download(url, MAX_PACKAGE)
    progress('正在校验更新包…')
    with file_lock(root/'local/program-actions.lock', timeout=2):
        require(read(release_path(root))==old and not journal.exists(), '当前版本已变化，请重新检查更新。')
        return stage(root, old, target, raw, download)


def serve(root, ident, download=None):
    require(re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',ident), '请求编号无效。')
    queue = safe_path(root,'local/program-actions')
    source = safe_path(queue,ident+'.json')
    result = safe_path(queue,ident+'.result.json')
    if not source.is_file() or result.exists():
        return
    try:
        request = read(source)
        require(request.get('schema_version')==1 and request.get('id')==ident and
                -5 <= time.time()-source.stat().st_mtime < 60, '更新请求已过期。')
        def progress(message):
            if source.is_file():
                try:
                    write(queue/(ident+'.progress.json'), encode(dict(message=message)))
                except OSError:
                    pass
        reply = dict(ok=True, **process(root,request,download,progress))
    except ReloadRequired as error:
        reply = dict(ok=False, error=str(error), reload=True)
    except RolledBack as error:
        reply = dict(ok=False, error='更新未完成，已恢复原版本。', detail=str(error))
    except RecoveryError as error:
        reply = dict(ok=False, error='未能完成恢复，备份已保留。', detail=str(error), recovery=True)
    except PackageError as error:
        reply = dict(ok=False, error=str(error), redownload=True)
    except HTTPError as error:
        reply = dict(ok=False,error='找不到正式发布版本。' if error.code==404 else '暂时无法访问发布仓库，请稍后重试。')
    except TimeoutError:
        reply = dict(ok=False, error='操作超时，请确认没有其他更新正在进行，或稍后重试。')
    except (URLError, ConnectionError):
        reply = dict(ok=False,error='连接超时或离线，请稍后重试。')
    except Exception as error:
        reply = dict(ok=False,error=str(error) or '更新未完成，请核对本机文件。')
    write(result,encode(reply))


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description='为独立待发布副本生成程序清单，再构建网页并压缩。')
    cli.add_argument('directory', type=Path)
    cli.add_argument('--program-tree', type=Path, required=True, help='独立的纯程序目录，不含数据、网页、运行环境或发布清单')
    cli.add_argument('--first-release', action='store_true', help='仅首个正式发布包使用，保留示例供后续升级比较')
    cli.add_argument('--example-manifest', type=Path, help='独立核准的示例文件 SHA-256 清单')
    cli.add_argument('--repository', required=True)
    cli.add_argument('--version', required=True)
    cli.add_argument('--private', action='store_true', help='使用本机 GitHub 授权读取私有仓库的正式发布包')
    args = cli.parse_args()
    prepare(args.directory.resolve(), args.repository, args.version, program_tree=args.program_tree, private=args.private,
            example_manifest=args.example_manifest, first_release=args.first_release)
    print(asset_name(args.version))

