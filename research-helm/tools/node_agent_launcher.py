"""Windows button launcher for this overview's local tools."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
import time
import uuid

from file_lock import file_lock
from workspace import program_python, read_workspace

ROOT = Path(__file__).resolve().parents[1]
SCHEME = read_workspace(ROOT)['scheme']
URI = SCHEME + '://start'
PDF_URI = SCHEME + '://convert-pdf'
LOCATE_URI = SCHEME + '://locate-file/'
LOCATE_REQUEST = re.compile(re.escape(LOCATE_URI) + r'([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/?')
PICK_REQUEST = re.compile(re.escape(SCHEME + '://pick-files/') + r'([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/?')
UPDATE_REQUEST = re.compile(re.escape(SCHEME + '://program-update/') + r'([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/?')
PROJECT_TRASH_REQUEST = re.compile(re.escape(SCHEME + '://project-trash/') + r'([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/?')
STORAGE_REQUEST = re.compile(re.escape(SCHEME + '://storage/') + r'([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/?')
MATERIAL_REQUEST = re.compile(re.escape(SCHEME + '://materials/') + r'([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/?')
REGISTRY = 'Software\\Classes\\' + SCHEME


def command():
    pythonw = Path(program_python(ROOT)).with_name('pythonw.exe')
    if not pythonw.is_file():
        raise RuntimeError('pythonw.exe is unavailable')
    return subprocess.list2cmdline([str(pythonw), str(Path(__file__).resolve()), '--uri']) + ' "%1"'



def stale_registration(key, owner):
    import winreg

    if not isinstance(owner, str) or not (previous := Path(owner)).is_absolute():
        return False
    try:
        previous.stat()
        return False
    except FileNotFoundError:
        pass
    try:
        with winreg.OpenKey(key, r'shell\open\command') as handler:
            registered, value_type = winreg.QueryValueEx(handler, '')
    except FileNotFoundError:
        return False
    if value_type != winreg.REG_SZ or not isinstance(registered, str):
        return False
    executable = re.match(r'(?:"([^"]+)"|([^\s"]+))\s+', registered)
    if not executable:
        return False
    python = Path(executable[1] or executable[2])
    if not python.is_absolute() or python.name.lower() != 'pythonw.exe':
        return False
    launcher = previous / 'tools/node_agent_launcher.py'
    expected = subprocess.list2cmdline([str(python), str(launcher), '--uri']) + ' "%1"'
    return registered.casefold() == expected.casefold()


def register():
    import winreg
    launch_command = command()
    # File location passes only a request ID. No command or path is in the URI.
    try:
        existing = winreg.OpenKey(winreg.HKEY_CURRENT_USER, REGISTRY)
    except FileNotFoundError:
        existing = None
    if existing is not None:
        with existing:
            try:
                owner = winreg.QueryValueEx(existing, 'AtlasRoot')[0]
            except FileNotFoundError:
                owner = None
            if owner != str(ROOT) and not stale_registration(existing, owner):
                raise RuntimeError('This protocol belongs to another application or an active copy; no registration changed')
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, REGISTRY) as key:
        winreg.SetValueEx(key, '', 0, winreg.REG_SZ, 'URL:Research Atlas task service')
        winreg.SetValueEx(key, 'URL Protocol', 0, winreg.REG_SZ, '')
        winreg.SetValueEx(key, 'AtlasRoot', 0, winreg.REG_SZ, str(ROOT))
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, REGISTRY + r'\shell\open\command') as key:
        winreg.SetValueEx(key, '', 0, winreg.REG_SZ, launch_command)


def remove_registration():
    import winreg
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, REGISTRY) as key:
        if winreg.QueryValueEx(key, 'AtlasRoot')[0] != str(ROOT):
            raise RuntimeError('Registration belongs to another overview')
    # Remove only our exact private keys, never a wider registry subtree.
    for suffix in [r'\shell\open\command', r'\shell\open', r'\shell', '']:
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, REGISTRY + suffix)


def service_running(root):
    try:
        with file_lock(root/'local/node-agent/service.lock', timeout=0.1):
            return False
    except TimeoutError:
        return True


def spawn_service(root, *, output=None):
    """Called with launcher.lock held, including during upgrade recovery."""
    script = root/'tools/node_agent.py'
    if not script.is_file():
        raise FileNotFoundError(script)
    if output is None:
        output = root/'local/node-agent'/(uuid.uuid4().hex + '.launch.log')
    with output.open('ab') as stream:
        return subprocess.Popen([program_python(root), '-X', 'utf8', str(script), 'serve'],
            cwd=root, stdin=subprocess.DEVNULL, stdout=stream, stderr=stream,
            creationflags=subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP,
            close_fds=True)


def launch(root=ROOT):
    root = root.resolve()
    logs = root/'local/node-agent'
    logs.mkdir(parents=True, exist_ok=True)
    if (root/'local/pending-program-update.json').exists():
        from program_update import recover_pending
        recover_pending(root)
    with file_lock(logs/'launcher.lock', timeout=2):
        if (root/'local/pending-program-update.json').exists():
            raise RuntimeError('程序更新进行中，请稍后重试。')
        if service_running(root):
            return 'already_running'
        output = logs/(uuid.uuid4().hex + '.launch.log')
        process = spawn_service(root, output=output)
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            if service_running(root):
                return 'starting'
            if process.poll() is not None:
                raise RuntimeError(f'Service exited; see {output}')
            time.sleep(0.1)
        raise RuntimeError(f'Service has not acquired its lock; see {output}')


def handle_uri(uri):
    # Fixed operation only. The requesting page must have written a fresh ticket
    # into this registered copy using its own directory permission.
    if match := re.fullmatch(re.escape(SCHEME + '://basic/') + r'([a-f0-9-]{36})/?', uri):
        ident = str(uuid.UUID(match[1]))
        ticket = ROOT / 'local' / ('basic-' + ident + '.json')
        if ticket.is_symlink() or ticket.resolve().parent != ROOT / 'local' or not ticket.is_file():
            return
        if not 0 <= time.time() - ticket.stat().st_mtime < 30 or ticket.stat().st_size > 256:
            return
        if json.loads(ticket.read_bytes()) != {'id': ident, 'kind': 'basic-start'}:
            return
        ticket.unlink()
        from basic_service import ensure
        return ensure(ROOT)
    if match := MATERIAL_REQUEST.fullmatch(uri):
        from workspace_bridge import Bridge
        with Bridge(ROOT, materials_only=True) as bridge:
            return bridge.run_limited(match[1])
    if match := STORAGE_REQUEST.fullmatch(uri):
        from workspace_bridge import Bridge
        with Bridge(ROOT) as bridge:
            return bridge.run_storage(match[1])
    if match := UPDATE_REQUEST.fullmatch(uri):
        from program_update import serve
        return serve(ROOT, match[1])
    if match := PROJECT_TRASH_REQUEST.fullmatch(uri):
        from project_trash import serve
        return serve(ROOT, match[1])
    if match := PICK_REQUEST.fullmatch(uri):
        from file_location import serve
        return serve(ROOT, match[1], pick=True)
    if match := LOCATE_REQUEST.fullmatch(uri):
        from file_location import serve
        return serve(ROOT, match[1])
    if uri in {PDF_URI, PDF_URI + '/'}:
        from pdf_conversion import serve
        return serve(ROOT)
    if uri not in {URI, URI + '/'}:
        raise ValueError('Unsupported launch URI')
    return launch()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument('--register', action='store_true')
    action.add_argument('--unregister', action='store_true')
    action.add_argument('--uri')
    args = parser.parse_args()
    if args.register:
        register()
    elif args.unregister:
        remove_registration()
    else:
        handle_uri(args.uri)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        log = ROOT/'local/node-agent/launcher-error.json'
        log.parent.mkdir(parents=True, exist_ok=True)
        log.write_text(json.dumps({'at': time.time(), 'error': str(error)}, ensure_ascii=False), encoding='utf-8')
        if sys.stderr:
            print(str(error), file=sys.stderr)
        raise SystemExit(1)
