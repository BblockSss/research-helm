"""Select an existing local file or enter a local folder in Windows Explorer."""
import ctypes
import os
from pathlib import Path
import re
import stat
import time
from urllib.parse import unquote, urlsplit

from file_lock import file_lock
from interaction_tasks import UUID, atomic_json, read


def local_file(file_url, *, must_exist=True, folder=False):
    if not isinstance(file_url, str) or len(file_url) > 16000:
        raise ValueError('文件地址无效。')
    address = urlsplit(file_url)
    if address.scheme != 'file' or address.netloc or address.query or address.fragment:
        raise ValueError('只能定位本机文件。')
    path = unquote(address.path, errors='strict')
    if folder and re.fullmatch(r'/[A-Za-z]:/', path):
        target = Path(path[1:])
        if not target.is_dir():
            raise ValueError('找不到这个文件夹，请核对盘符。')
        return target
    if folder:
        path = path.removesuffix('/')
    if not re.fullmatch(r'/[A-Za-z]:/[^<>:"\\|?*\x00-\x1f\x7f]+', path):
        raise ValueError('本机文件路径无效。')
    if any(part in {'', '.', '..'} or part.endswith(('.', ' ')) for part in path[4:].split('/')):
        raise ValueError('本机文件路径无效。')
    target = Path(path[1:])
    if folder:
        if any(Path(part).is_reserved() for part in target.parts[1:]) or not target.is_dir():
            raise ValueError('找不到这个文件夹，或路径指向文件。请核对材料路径。')
        return target
    if target.is_reserved() or (must_exist and not target.is_file()):
        raise ValueError('找不到这个文件，请核对相关文件的路径。')
    return target


def select_file(path):
    system32 = 0x800  # LOAD_LIBRARY_SEARCH_SYSTEM32
    ole = ctypes.WinDLL('ole32', winmode=system32)
    shell = ctypes.WinDLL('shell32', winmode=system32)
    pointer = ctypes.c_void_p
    ole.CoInitialize.argtypes = [pointer]
    ole.CoTaskMemFree.argtypes = [pointer]
    ole.CoTaskMemFree.restype = None
    ole.CoUninitialize.restype = None
    shell.SHParseDisplayName.argtypes = [ctypes.c_wchar_p, pointer, ctypes.POINTER(pointer), ctypes.c_ulong, pointer]
    shell.SHOpenFolderAndSelectItems.argtypes = [pointer, ctypes.c_uint, pointer, ctypes.c_ulong]

    if ole.CoInitialize(None) < 0:
        raise OSError('无法连接 Windows 资源管理器。')
    item = pointer()
    try:
        if shell.SHParseDisplayName(str(path), None, ctypes.byref(item), 0, None) < 0 or not item:
            raise OSError('资源管理器无法定位此文件。')
        # Zero child items selects the item itself in its parent folder.
        if shell.SHOpenFolderAndSelectItems(item, 0, None, 0) < 0:
            raise OSError('无法在资源管理器中打开文件所在的文件夹。')
    finally:
        ole.CoTaskMemFree(item)
        ole.CoUninitialize()


def configure_tk():
    import sys
    runtime = Path(sys.executable).parent
    if (runtime / 'runtime.json').is_file():
        os.environ['TCL_LIBRARY'] = str(runtime / 'tcl/tcl8.6')
        os.environ['TK_LIBRARY'] = str(runtime / 'tcl/tk8.6')


def pick_files(*, folder=False, english=False):
    configure_tk()
    import tkinter as tk
    from tkinter import filedialog

    window = tk.Tk()
    try:
        window.withdraw()
        window.attributes('-topmost', True)
        if folder:
            title = 'Select a material folder' if english else '选择材料文件夹'
            path = filedialog.askdirectory(parent=window, title=title, mustexist=True)
            return [path] if path else []
        return list(filedialog.askopenfilenames(parent=window, title='Select material files' if english else '选择材料文件'))
    finally:
        window.destroy()


def picker_english(path):
    # This optional hint never grants access or initiates a request.
    try:
        info = path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > 32
                or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                or not -0.001 <= time.time() - info.st_mtime < 30 or path.resolve() != path):
            return False
        return read(path) == 'en'
    except (OSError, ValueError):
        return False


def serve(root, ident, *, pick=False):
    if not UUID.fullmatch(ident):
        raise ValueError('无效的文件定位请求。')
    queue = root.resolve() / 'local' / 'file-locations'
    request_file = queue / (ident + '.json')
    result_file = queue / (ident + '.result.json')
    lock = queue / ('picker.lock' if pick else 'worker.lock')
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        if queue.resolve() != queue or request_file.is_symlink() or lock.is_symlink():
            raise ValueError('文件定位请求目录无效。')
        try:
            ready = request_file.is_file() and request_file.stat().st_size > 0
        except FileNotFoundError:
            return
        if ready:
            break
        time.sleep(0.1)
    else:
        return
    with file_lock(lock):
        if result_file.exists() or result_file.is_symlink():
            return
        try:
            age = time.time() - request_file.stat().st_mtime
            # On Windows a fresh file's mtime can round up past time.time().
            request = read(request_file) if -0.001 <= age < 30 else None
        except (FileNotFoundError, ValueError):
            return
        if not isinstance(request, dict):
            return
        if pick:
            if type(request.get('schema_version')) is not int:
                return
            folder = request == {'schema_version': 1, 'action': 'pick-folder'}
            if not folder and request != {'schema_version': 1, 'action': 'pick-files'}:
                return
            try:
                options = {'folder': folder}
                if picker_english(queue / (ident + '.progress.json')):
                    options['english'] = True
                result = {'ok': True, 'paths': pick_files(**options)}
            except Exception as error:
                result = {'ok': False, 'error': ('文件夹选择框打开失败：' if folder else '文件选择框打开失败：') + str(error)}
            if request_file.exists():
                atomic_json(result_file, result)
            return
        tracked = request.get('schema_version') == 2 and request.keys() == {'schema_version', 'file_url', 'ref'}
        folder = (request.get('schema_version') == 1 and request.get('action') == 'open-folder'
                  and request.keys() == {'schema_version', 'action', 'file_url'})
        if not folder and not tracked and not (request.get('schema_version') == 1 and request.keys() == {'schema_version', 'file_url'}):
            return
        try:
            path = local_file(request['file_url'], must_exist=not tracked, folder=folder)
            from project_locations import guard_path
            if tracked:
                from material_files import index, valid_ref
                if not valid_ref(request['ref']):
                    raise ValueError('无效的材料标识')
                with index(root) as registry:
                    guard_path(root, path, link=registry.data['links'].get(request['ref']))
                    path = registry.resolve(request['ref'], path, tracking_only=True)
            guard_path(root, path, folder=folder)
            if folder:
                # The explore verb opens the directory itself. Never run a file or a shell command.
                os.startfile(str(path), 'explore')
            else:
                select_file(path)
            result = {'ok': True}
        except (OSError, ValueError) as error:
            result = {'ok': False, 'error': str(error)}
        if request_file.exists():
            atomic_json(result_file, result)
