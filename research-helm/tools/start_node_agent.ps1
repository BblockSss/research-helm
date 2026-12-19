param([switch]$FirstSetup)

$ErrorActionPreference = 'Stop'
$bridgeRoot = Split-Path $PSScriptRoot -Parent
$bridgeScript = Join-Path $PSScriptRoot 'node_agent_launcher.py'
$bridgeStatus = Join-Path $bridgeRoot 'interactions\agent-service.json'
$bridgeLogs = Join-Path $bridgeRoot 'local\node-agent'

function Find-AtlasPython {
    $bundled = Join-Path $bridgeRoot 'runtime\python\python.exe'
    if (Test-Path -LiteralPath $bundled -PathType Leaf) {
        & $bundled -B -X utf8 -c 'import ssl, tkinter, workspace, workspace_bridge' | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'The bundled Python runtime is incomplete. Please repair the runtime folder.' }
        return $bundled
    }
    $candidates = @(Get-Command python.exe -CommandType Application -All -ErrorAction SilentlyContinue |
        ForEach-Object { $_.Path })
    $pythonLauncher = (Get-Command py.exe -CommandType Application -TotalCount 1 -ErrorAction SilentlyContinue).Path
    if ($pythonLauncher) {
        try {
            foreach ($line in (& $pythonLauncher -0p 2>$null)) {
                if ($line -match '^\s*-\S+\s+\*?\s*"?(?<path>(?:[A-Za-z]:\\|\\\\).+?\.exe)"?\s*$') {
                    $candidates += $Matches.path
                }
            }
        } catch { }
    }

    $appAliases = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Microsoft\WindowsApps'
    foreach ($candidate in ($candidates | Select-Object -Unique)) {
        $directory = Split-Path $candidate -Parent
        # Windows also exposes installation aliases under this directory.
        if ($directory -eq $appAliases -or -not (Test-Path -LiteralPath (Join-Path $directory 'pythonw.exe') -PathType Leaf)) { continue }
        try {
            & $candidate -I -S -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' 2>$null | Out-Null
            if ($LASTEXITCODE -eq 0) { return $candidate }
        } catch { }
    }
}

try {
    $workspace = Get-Content -LiteralPath (Join-Path $bridgeRoot 'data\workspace.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $bridgePage = Join-Path $bridgeRoot $workspace.html
    foreach ($requiredFile in @($bridgePage, $bridgeScript, (Join-Path $bridgeRoot 'interactions\atlas-interactions.json'))) {
        if (-not (Test-Path -LiteralPath $requiredFile -PathType Leaf)) {
            throw "$($workspace.label) is missing $requiredFile. Check this folder and run SetupOrRepair.cmd again."
        }
    }
    $bridgePython = Find-AtlasPython
    if (-not $bridgePython) {
        throw 'Windows Python 3.10 or later was not found. Install Python with pythonw.exe and run SetupOrRepair.cmd again.'
    }

    New-Item -ItemType Directory -Path $bridgeLogs -Force | Out-Null
    $bridgeStamp = [guid]::NewGuid().ToString('N')
    $launchError = Join-Path $bridgeLogs ($bridgeStamp + '.err.log')

    if ($FirstSetup) {
        Write-Host 'Registering the web launcher for this installation...'
        $registerError = Join-Path $bridgeLogs ($bridgeStamp + '.register.err.log')
        $bridgeRegisterArgs = '-X utf8 "' + $bridgeScript + '" --register'
        $registration = Start-Process -FilePath $bridgePython -ArgumentList $bridgeRegisterArgs -WorkingDirectory $bridgeRoot -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput (Join-Path $bridgeLogs ($bridgeStamp + '.register.out.log')) -RedirectStandardError $registerError
        if ($registration.ExitCode -ne 0) {
            throw "Launcher registration failed. See $registerError"
        }
        Write-Host 'Launcher registered. The local service for basic operations will start automatically.'
    }

    # The local workspace does not depend on Codex or its login.
    $bridgeOpen = Join-Path $PSScriptRoot 'workspace_bridge.py'
    # Pass only a UI default. The page gives saved preferences priority.
    $uiLanguage = if ((Get-UICulture).TwoLetterISOLanguageName -eq 'zh') { 'zh-CN' } else { 'en' }
    $bridgeOpenArgs = '-B -X utf8 "' + $bridgeOpen + '" --ui-language ' + $uiLanguage
    $openLog = Join-Path $bridgeLogs ($bridgeStamp + '.workspace.err.log')
    $opening = Start-Process -FilePath $bridgePython -ArgumentList $bridgeOpenArgs -WorkingDirectory $bridgeRoot -WindowStyle Hidden -PassThru -RedirectStandardError $openLog
    Write-Host 'Opening the page and connecting to this folder...'
    Write-Host 'Waiting for the local AI service...'
    $bridgeArguments = '-X utf8 "' + $bridgeScript + '" --uri ' + $workspace.scheme + '://start'
    $startedAt = [DateTimeOffset]::UtcNow
    $startTimestamp = $startedAt.ToUnixTimeMilliseconds() / 1000
    $launcher = Start-Process -FilePath $bridgePython -ArgumentList $bridgeArguments -WorkingDirectory $bridgeRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $bridgeLogs ($bridgeStamp + '.out.log')) -RedirectStandardError $launchError
    # Keep the process handle open so Windows PowerShell can read its exit code.
    try { $null = $launcher.Handle } catch { }
    $ready = $false
    do {
        $launcher.Refresh()
        if ($launcher.HasExited -and $null -ne $launcher.ExitCode -and $launcher.ExitCode -ne 0) {
            Write-Warning "The AI launcher exited. See $launchError"
            break
        }
        # The first heartbeat may not exist yet, or it may be replaced during this read.
        try { $status = [IO.File]::ReadAllText($bridgeStatus) | ConvertFrom-Json }
        catch { $status = $null }
        if ($status.kind -eq 'atlas-node-agent' -and $status.heartbeat -ge $startTimestamp) {
            $age = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() / 1000 - [double]$status.heartbeat
            $ready = $status.state -eq 'ready' -and $age -ge 0 -and $age -lt 12
            if ($status.state -eq 'offline') { break }
        }
        if (-not $ready) { Start-Sleep -Milliseconds 500 }
    } until ($ready -or [DateTimeOffset]::UtcNow -ge $startedAt.AddSeconds(40))
    if ($opening.HasExited) {
        Write-Warning "Automatic connection failed. See $openLog or connect to $bridgeRoot manually from Connection Status."
        Start-Process -FilePath $bridgePage
    }
    if ($ready) {
        Write-Host 'Local AI service ready.' -ForegroundColor Green
    } else {
        Write-Warning "The local AI service is unavailable. Basic features still work. Check Codex or see $bridgeLogs"
    }

} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
