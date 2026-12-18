"""Convert a selected PDF page for the overview's image editor."""
from __future__ import annotations

import shutil
import subprocess
import time
from pathlib import Path

from file_lock import file_lock
from interaction_tasks import UUID, atomic_json, read

ROOT = Path(__file__).resolve().parents[1]


def convert_job(job: Path, request: dict) -> None:
    output = job / 'result.json'
    source = job / 'source.pdf'
    try:
        fmt, page = request.get('format'), request.get('page')
        if fmt not in ('svg', 'png') or type(page) is not int or not 1 <= page <= 2_147_483_647:
            raise ValueError('转换格式或页码无效。')
        if not source.is_file() or source.is_symlink():
            raise ValueError('没有找到待转换的 PDF。')
        with source.open('rb') as stream:
            if b'%PDF-' not in stream.read(1024):
                raise ValueError('文件无法识别为 PDF。')
        converter = shutil.which('pdftocairo')
        if not converter:
            raise ValueError('本机找不到 Poppler 的 pdftocairo。安装或配置后可重试。')

        # Relative ASCII filenames also work when the overview is under a
        # non-ASCII path on Windows.
        command = [converter, '-' + fmt, '-f', str(page), '-l', str(page)]
        if fmt == 'png':
            command += ['-singlefile', '-scale-to', '2200']
        target = 'converted.svg' if fmt == 'svg' else 'converted'
        image = job / ('converted.' + fmt)
        if image.is_symlink():
            raise ValueError('转换输出位置无效。')
        completed = subprocess.run(
            [*command, 'source.pdf', target], cwd=job, capture_output=True,
            timeout=30, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
        )
        if completed.returncode or not image.is_file() or not image.stat().st_size:
            raise ValueError(f'无法转换 PDF 第 {page} 页，请核对页码与文件。')
        result = {'ok': True, 'format': fmt}
    except subprocess.TimeoutExpired:
        result = {'ok': False, 'error': '转换超时。可以选较简单的页面，或从原工具导出后插入。'}
    except (ValueError, OSError) as error:
        result = {'ok': False, 'error': str(error)}
    if not source.is_symlink():
        source.unlink(missing_ok=True)
    atomic_json(output, result)


def serve(root: Path = ROOT) -> None:
    queue = (root / 'local/pdf-conversion').resolve()
    if not queue.is_relative_to(root.resolve()):
        raise ValueError('PDF 转换目录超出当前工作目录。')
    try:
        with file_lock(queue / 'worker.lock', timeout=0.1):
            deadline = time.monotonic() + 12
            while time.monotonic() < deadline:
                for job in queue.iterdir():
                    if not UUID.fullmatch(job.name) or not job.is_dir() or job.resolve().parent != queue or job.is_symlink() or (job / 'result.json').exists():
                        continue
                    request_path = job / 'request.json'
                    try:
                        if time.time() - request_path.stat().st_mtime > 60 or request_path.is_symlink():
                            continue
                        request = read(request_path)
                    except (OSError, ValueError):
                        continue  # The browser may still be writing the request.
                    if isinstance(request, dict):
                        convert_job(job, request)
                        deadline = time.monotonic() + 12
                time.sleep(0.2)
    except TimeoutError:
        pass  # Another invocation is already servicing this overview.
