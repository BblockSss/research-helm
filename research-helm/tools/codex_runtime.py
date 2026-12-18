"""Resolve the desktop app's current Codex without changing global PATH."""
import os
from pathlib import Path
import shutil
import subprocess


def desktop_codex():
    if os.name != "nt":
        return None
    # Query the current user's registered package on every service start, so
    # an app update does not leave a versioned WindowsApps path pinned forever.
    powershell = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    script = ("[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new(); "
              "$ErrorActionPreference='Stop'; "
              "Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | "
              "Select-Object -First 1 -ExpandProperty InstallLocation")
    try:
        result = subprocess.run([str(powershell), "-NoProfile", "-NonInteractive", "-Command", script],
                                capture_output=True, text=True, encoding="utf-8", errors="replace",
                                check=True, timeout=10, creationflags=subprocess.CREATE_NO_WINDOW)
        location = result.stdout.strip()
        candidate = Path(location) / "app/resources/codex.exe"
        if location and candidate.is_absolute() and candidate.is_file():
            return str(candidate)
    except (OSError, subprocess.SubprocessError):
        pass
    # Also works when launched from the desktop app but package discovery is
    # unavailable. Edge normally has no such environment variable.
    hint = os.environ.get("CODEX_APP_RUNTIME_CLI_PATH", "")
    if hint and Path(hint).is_absolute() and Path(hint).is_file():
        return hint
    return None


def resolve_codex_command():
    return [desktop_codex() or shutil.which("codex") or "codex"]
