"""Deterministic workspace operations. This process never starts an AI client."""
from pathlib import Path
import logging
import os
import subprocess
import threading
import time
from uuid import uuid4

from file_lock import file_lock
import interaction_tasks as tasks

ROOT = Path(__file__).resolve().parents[1]
STATUS = 'interactions/basic-service.json'


def running(root):
    try:
        with file_lock(root / 'local/basic-service.lock', timeout=0):
            return False
    except TimeoutError:
        return True


def ensure(root):
    """Serialize launches across tabs and bridge processes, including slow starts."""
    root = root.resolve()
    with file_lock(root / 'local/basic-launcher.lock', timeout=7):
        if (root / 'local/pending-program-update.json').exists():
            return False
        if running(root):
            return True
        python = root / 'runtime/python/python.exe'
        if not python.is_file():
            return False
        with (root / 'local/basic-service.log').open('ab') as log:
            worker = subprocess.Popen([str(python), '-B', '-X', 'utf8', str(root / 'tools/basic_service.py')],
                cwd=root, stdin=subprocess.DEVNULL, stdout=log, stderr=log, close_fds=True,
                creationflags=subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and worker.poll() is None:
            if running(root):
                return True
            time.sleep(.1)
        return False


def active_client(root, instance=None, version=None):
    for path in (root / 'interactions/agent-clients').glob('*.json'):
        try:
            if time.time() - path.stat().st_mtime < 150:
                row = tasks.read(path)
                if row and not row.get('closed') and 0 <= time.time() - row.get('heartbeat', 0) < 150:
                    if instance is None or (row.get('basic_instance') == instance
                                            and row.get('update_version') == version):
                        return True
        except (OSError, ValueError, TypeError, AttributeError):
            continue
    return False


def serve(root):
    import material_files
    import project_create
    import review_revert

    ident = 'basic-' + str(uuid4())
    last_client = time.monotonic()
    signature = (root / 'build.py').stat().st_mtime_ns

    update_notice = None

    def check_updates():
        from program_update import weekly_check
        nonlocal update_notice
        while not stop.is_set():
            update_notice = weekly_check(root, lambda v: active_client(root, ident, v))
            stop.wait(5)

    def heartbeat(state):
        row = dict(kind='helm-basic', schema_version=1, instance_id=ident, pid=os.getpid(),
                   heartbeat=time.time(), state=state, material_tracking=os.name == 'nt')
        if state == 'ready' and update_notice:
            row['program_update'] = update_notice
        # Chromium may briefly hold the old file while reading a manual connection.
        for delay in (.02, .05, .1, None):
            try:
                tasks.atomic_json(root / STATUS, row)
                return
            except OSError as error:
                if delay is None or getattr(error, 'winerror', None) not in (5, 32, 33):
                    raise
                time.sleep(delay)

    # A browser that closed during a write can hold a reservation for 30 s.
    # Keep signalling liveness while waiting for it or rebuilding the page.
    stop = threading.Event()

    def pulse():
        while not stop.wait(3):
            try:
                heartbeat('ready')
            except OSError:
                logging.exception('Cannot refresh local service status')

    heartbeat('ready')
    thread = threading.Thread(target=pulse, daemon=True)
    thread.start()
    threading.Thread(target=check_updates, daemon=True).start()
    next_client_check = 0
    try:
        while time.monotonic() - last_client < 180:
            if (root / 'local/pending-program-update.json').exists() or (root / 'build.py').stat().st_mtime_ns != signature:
                break
            if time.monotonic() >= next_client_check:
                next_client_check = time.monotonic() + 10
                if active_client(root):
                    last_client = time.monotonic()
            try:
                if os.name == 'nt':
                    material_files.process_requests(root, local=True)
                try:
                    agent = tasks.read(root / 'interactions/agent-service.json')
                    busy = (agent and agent.get('active_job') and agent.get('state') == 'ready'
                            and time.time() - agent.get('heartbeat', 0) < 15)
                except (OSError, ValueError, TypeError, AttributeError):
                    # Individual operations still check claims under the queue lock.
                    busy = False
                if not busy:
                    project_create.process_one(root, ident, local=True)
                    review_revert.process_one(root, ident, local=True)
            except (OSError, ValueError, TypeError, AttributeError):
                logging.exception('Local operation failed')
            time.sleep(.5)
    finally:
        stop.set()
        thread.join()
        heartbeat('offline')


if __name__ == '__main__':
    with file_lock(ROOT / 'local/basic-service.lock', timeout=0):
        serve(ROOT)
