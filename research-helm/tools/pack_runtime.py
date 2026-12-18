"""Build an isolated Windows runtime from a trusted, installed x64 CPython 3.12."""
import json
import hashlib
from pathlib import Path
import shutil
import struct
import sys
from zipfile import ZipFile, ZIP_DEFLATED


def pack(dst):
    if sys.platform != 'win32' or sys.version_info[:2] != (3,12) or struct.calcsize('P') != 8:
        raise RuntimeError('Use Windows x64 Python 3.12')
    src = Path(sys.base_prefix)
    dst.mkdir(parents=True, exist_ok=False)
    for name in ('python.exe','pythonw.exe','python3.dll','python312.dll','vcruntime140.dll',
                 'vcruntime140_1.dll','LICENSE.txt'):
        shutil.copyfile(src/name, dst/name)
    for name in ('_asyncio _bz2 _ctypes _decimal _elementtree _hashlib _lzma _multiprocessing '
                 '_overlapped _queue _socket _ssl _tkinter _uuid _wmi _zoneinfo pyexpat select '
                 'unicodedata winsound').split():
        shutil.copyfile(src/'DLLs'/(name+'.pyd'), dst/(name+'.pyd'))
    for name in ('libcrypto-3.dll','libffi-8.dll','libssl-3.dll','tcl86t.dll','tk86t.dll','zlib1.dll'):
        shutil.copyfile(src/'DLLs'/name, dst/name)
    for name in ('tcl8','tcl8.6','tk8.6'):
        shutil.copytree(src/'tcl'/name, dst/'tcl'/name, ignore=shutil.ignore_patterns('demos','tests'))
    # Exclude third-party packages, test suites, installers and developer tools.
    exclude = set('site-packages __pycache__ test tests idlelib turtledemo ensurepip venv lib2to3 sqlite3'.split())
    with ZipFile(dst/'python312.zip','x',ZIP_DEFLATED) as archive:
        for f in sorted((src/'Lib').rglob('*.py')):
            rel = f.relative_to(src/'Lib')
            if not exclude.intersection(rel.parts) and f.name not in ('sitecustomize.py','usercustomize.py'):
                archive.write(f,rel.as_posix())
    # A trailing slash matters when both path components are '..' on Windows.
    # Never import site: it can load packages from the user's Python profile.
    (dst/'python312._pth').write_text('python312.zip\n.\n../../tools\n../../\n', encoding='ascii')
    files = {f.relative_to(dst).as_posix():hashlib.sha256(f.read_bytes()).hexdigest()
             for f in sorted(dst.rglob('*')) if f.is_file()}
    (dst/'runtime.json').write_text(json.dumps({'version':sys.version.split()[0], 'files':files},
                                                indent=2)+'\n', encoding='utf-8')


if __name__ == '__main__':
    pack(Path(sys.argv[1]))
