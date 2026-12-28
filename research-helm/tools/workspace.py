"""Configuration for one independently runnable copy of the workbench."""
import json
import sys
import os
import stat
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def program_python(root=ROOT):
    """Run subprocesses with this copy's interpreter, even under an older registration."""
    bundled = root / 'runtime/python/python.exe'
    if bundled.is_file():
        return str(bundled)
    return sys.executable


def read_workspace(root=ROOT):
    path = root / 'data/workspace.json'
    if not path.is_file() and root != ROOT:
        path = ROOT / 'data/workspace.json'
    return json.loads(path.read_text(encoding='utf-8-sig'))


UNPACKAGED_VERSION = '1.0.1'
LEGACY_MANIFEST = 'program-release.json'
MANIFEST = 'update/' + LEGACY_MANIFEST


def release_path(root):
    """Find a single installed manifest without following redirects into user files."""
    current, legacy = root / MANIFEST, root / LEGACY_MANIFEST
    for path in (current.parent, current, legacy):
        if os.path.lexists(path):
            info = path.lstat()
            if (path.is_symlink() or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                    or (path != current.parent and (not path.is_file() or info.st_nlink != 1))):
                raise ValueError('程序清单路径无效，请核对 update 目录。')
    if current.exists() and legacy.exists():
        raise ValueError('存在两份程序清单，请核对后再更新。')
    return legacy if legacy.exists() else current
