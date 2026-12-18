"""Collect local Markdown illustrations used by node details."""
import os
import re
import shutil
import tempfile
from pathlib import Path
from urllib.parse import unquote


IMAGE = re.compile(r"^[ \t]*!\[[^\]\r\n]*\]\((?:<([^<>\r\n]+)>|([^\s()<>]+))\)[ \t]*$", re.M)
EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif", ".avif", ".bmp", ".ico"}


def references(value):
    if isinstance(value, str) and "![" in value:
        for match in IMAGE.finditer(value.replace("\r\n", "\n")):
            parts = unquote(match[1] or match[2]).split("/")
            if (Path(parts[-1]).suffix.lower() in EXTENSIONS
                    and all(part and not re.search(r'[<>:"\\|?*\x00-\x1f]|[. ]$', part) for part in parts)):
                yield tuple(parts)
    elif isinstance(value, (list, dict)):
        for item in value.values() if isinstance(value, dict) else value:
            yield from references(item)


def inside(directory, *parts):
    path = directory.joinpath(*parts).resolve()
    if not path.is_relative_to(directory.resolve()):
        raise ValueError(f"图片路径超出目录: {path}")
    return path


def collect_node_images(root, projects, records, check):
    image_root = inside(root, "data", "images")
    seen = set()
    for owner, record in records:
        for parts in references(record):
            if (owner, parts) in seen:
                continue
            seen.add((owner, parts))
            if parts[:2] in {("data", "images"), ("assets", "images"), ("assets", "正文图片")}:
                target = inside(image_root, *parts[2:])
                if not target.is_file() or not target.stat().st_size:
                    raise ValueError(f"节点图片缺失或为空: {target}")
                continue
            target = inside(image_root, owner, "project", *parts)
            if target.is_file() and target.stat().st_size:
                continue
            if check:
                raise ValueError(f"缺少节点图片副本，请重新构建: {target}")
            directory = inside(root.parent, projects[owner])
            original = inside(directory, *parts)
            if not original.is_file() or not original.stat().st_size:
                raise ValueError(f"找不到节点引用的图片或图片为空: {original}")
            target.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as stream:
                temporary = Path(stream.name)
            try:
                shutil.copyfile(original, temporary)
                os.replace(temporary, target)
            finally:
                temporary.unlink(missing_ok=True)
