"""Short-lived local process lock, automatically released on process exit."""
import os
import random
import time
from contextlib import contextmanager
from uuid import uuid4


@contextmanager
def file_lock(path, timeout=10):
    path.parent.mkdir(parents=True, exist_ok=True)
    # Never remove the file: simultaneous callers must lock the same inode.
    with path.open("a+b") as handle:
        if handle.seek(0, 2) == 0:
            handle.write(b"0")
            handle.flush()
        deadline = time.monotonic() + timeout
        while True:
            handle.seek(0)
            try:
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise TimeoutError(f"Another process is updating {path}; retry shortly")
                time.sleep(0.05)
        try:
            yield
        finally:
            handle.seek(0)
            if os.name == "nt":
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle, fcntl.LOCK_UN)


@contextmanager
def overview_write_lock(root):
    """Coordinate native rebuilds with the browser's HTML updates."""
    with file_lock(root / 'local/build.lock', timeout=35):
        reservations = root / 'local/html-writers'
        reservations.mkdir(parents=True, exist_ok=True)
        token = reservations / (uuid4().hex + '.lock')
        deadline = time.monotonic() + 35
        while time.monotonic() < deadline:
            expires = time.monotonic() + 29
            token.touch(exist_ok=False)
            try:
                occupied = False
                for candidate in reservations.glob('*.lock'):
                    if candidate != token:
                        try:
                            occupied = time.time() - candidate.stat().st_mtime < 30
                        except FileNotFoundError:
                            continue
                        if occupied:
                            break
                if not occupied:
                    yield expires
                    return
            finally:
                token.unlink(missing_ok=True)
            time.sleep(random.uniform(0.03, 0.1))
        raise TimeoutError('网页正在更新，请稍后重试。')
