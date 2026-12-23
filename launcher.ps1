[CmdletBinding()]
param(
    [ValidateSet('Start','Stop','Status')][string]$Action = 'Start',
    [switch]$NoBrowser,
    [switch]$NoClipboard
)
$ErrorActionPreference = 'Stop'
$PackageRoot = $PSScriptRoot
$Runtime = if ($env:CODEX_BATCH_RUNTIME) {
    [IO.Path]::GetFullPath($env:CODEX_BATCH_RUNTIME)
} elseif ($env:LOCALAPPDATA) {
    Join-Path $env:LOCALAPPDATA 'CodexBatchAuthorizer'
} else {
    Join-Path $PackageRoot 'runtime-data'
}
$BundledPython = Join-Path $PackageRoot 'runtime\python.exe'
$Python = if (Test-Path -LiteralPath $BundledPython) {
    $BundledPython
} elseif ($env:CODEX_BATCH_PYTHON -and (Test-Path -LiteralPath $env:CODEX_BATCH_PYTHON)) {
    $env:CODEX_BATCH_PYTHON
} else {
    $candidate = Get-Command python.exe -ErrorAction SilentlyContinue
    if ($candidate) { $candidate.Source } else { $null }
}
$App = Join-Path $PSScriptRoot 'app.py'
$Url = 'http://127.0.0.1:8765'
$LogDir = Join-Path $Runtime 'logs'
$StatePath = Join-Path $Runtime 'launcher-state.json'

$ReleasePath = Join-Path $PSScriptRoot 'service_release.json'
try {
    $ExpectedRelease = Get-Content -LiteralPath $ReleasePath -Raw -Encoding UTF8 | ConvertFrom-Json -ErrorAction Stop
    if ($ExpectedRelease -is [array] -or $ExpectedRelease.service -cne 'codex-batch-authorizer' -or
        $ExpectedRelease.version -isnot [string] -or -not $ExpectedRelease.version -or
        $ExpectedRelease.required_capabilities -isnot [array] -or
        $ExpectedRelease.required_capabilities.Count -eq 0) { throw 'invalid release metadata' }
    foreach ($capability in $ExpectedRelease.required_capabilities) {
        if ($capability -isnot [string] -or -not $capability) { throw 'invalid release capabilities' }
    }
} catch { throw '本新版的发布信息缺失或损坏。请完整解压最新版分享包；账号数据不删除。' }

function Listener {
    $items = @(Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue)
    if ($items.Count) { return $items[0] }
    return $null
}
function Owned([int]$Number) {
    $entry = Get-CimInstance Win32_Process -Filter "ProcessId=$Number" -ErrorAction SilentlyContinue
    return ($null -ne $entry -and $entry.CommandLine -and
        $entry.CommandLine.IndexOf($App,[StringComparison]::OrdinalIgnoreCase) -ge 0)
}
function ParseHealth([string]$Body, [int]$StatusCode = 200) {
    if ($StatusCode -ne 200) { return $null }
    try {
        $data = $Body | ConvertFrom-Json -ErrorAction Stop
        if ($null -eq $data -or $data.GetType().FullName -cne 'System.Management.Automation.PSCustomObject') { return $null }
        return $data
    } catch { return $null }
}
function ReadHealth {
    try {
        $request = [Net.HttpWebRequest]::Create($Url + '/api/health')
        $request.Proxy = $null
        $request.Timeout = 2000
        $response = $request.GetResponse()
        $reader = New-Object IO.StreamReader($response.GetResponseStream())
        try { return (ParseHealth $reader.ReadToEnd() ([int]$response.StatusCode)) }
        finally { $reader.Dispose(); $response.Dispose() }
    } catch { return $null }
}
function ServiceHealth($Data) {
    return ($null -ne $Data -and $Data -isnot [array] -and $Data.ok -is [bool] -and $Data.ok -eq $true -and
        $Data.service -is [string] -and $Data.service -ceq 'codex-batch-authorizer')
}
function CompatibleHealth($Data) {
    if (-not (ServiceHealth $Data)) { return $false }
    if ($Data.version -isnot [string] -or $Data.version -cne $ExpectedRelease.version) { return $false }
    if ($Data.capabilities -isnot [array]) { return $false }
    foreach ($capability in $Data.capabilities) {
        if ($capability -isnot [string]) { return $false }
    }
    foreach ($capability in $ExpectedRelease.required_capabilities) {
        if ($Data.capabilities -cnotcontains $capability) { return $false }
    }
    return $true
}
function Healthy { return (CompatibleHealth (ReadHealth)) }
function ServiceHealthy { return (ServiceHealth (ReadHealth)) }
function AssertStartCompatible($ExistingListener, [bool]$OwnedProcess) {
    if ($null -ne $ExistingListener -and -not $OwnedProcess) {
        throw '本机 8765 端口由其他目录的旧版或其他程序占用。请先退出旧版，再启动本新版；账号数据不删除。没有关闭任何进程或正在运行的任务。'
    }
    if ($OwnedProcess -and -not (Healthy)) {
        throw '检测到本目录的旧版、不兼容版本或无响应服务。请先退出旧版，再启动本新版；账号数据不删除。可使用旧版目录中的“停止工具”结束任务后重启，没有自动关闭任何进程。'
    }
}
function Backup([string]$Path) {
    if (Test-Path -LiteralPath $Path) {
        $backup = Join-Path $Runtime 'backups'
        New-Item -ItemType Directory -Path $backup -Force | Out-Null
        Copy-Item -LiteralPath $Path -Destination (Join-Path $backup ([IO.Path]::GetFileName($Path)+'.'+(Get-Date -Format 'yyyyMMdd-HHmmss-ffff')+'.bak'))
    }
}
if (-not (Test-Path -LiteralPath $Python)) { throw 'The dedicated Python environment is missing.' }
$listener = Listener
$owned = ($null -ne $listener -and (Owned ([int]$listener.OwningProcess)))
if ($Action -eq 'Status') {
    if ($owned -and (Healthy)) { Write-Host "RUNNING $Url (loopback only)" }
    elseif ($null -ne $listener) { Write-Host '旧版、不兼容或其他服务占用 8765。请先退出旧版，再启动本新版；账号数据不删除。' }
    else { Write-Host 'STOPPED' }
    exit 0
}
if ($Action -eq 'Stop') {
    if ($null -eq $listener) {
        Write-Host 'STOPPED. No listening service was found; accounts and saved state retained. No process was closed.'
        exit 0
    }
    if ($null -ne $listener -and -not $owned) { throw 'Refusing to stop an unrelated process.' }
    if ($owned -and (ServiceHealthy)) {
        & $Python -X utf8 (Join-Path $PSScriptRoot 'local_client.py')
        if ($LASTEXITCODE -ne 0) { throw 'Could not stop active OAuth jobs cleanly. No process was force-killed.' }
    }
    if ($owned -and -not (ServiceHealthy)) { throw '无法确认本目录服务及任务状态，未关闭进程。请检查原版窗口或日志；账号数据不删除。' }
    $numbers = @()
    if ($owned) { $numbers += [int]$listener.OwningProcess }
    if (Test-Path -LiteralPath $StatePath) { $numbers += @((Get-Content -LiteralPath $StatePath -Raw -Encoding UTF8 | ConvertFrom-Json).process_ids) }
    foreach ($number in ($numbers | Select-Object -Unique)) {
        if ($number -and (Owned ([int]$number))) { Stop-Process -Id ([int]$number) -ErrorAction SilentlyContinue }
    }
    Write-Host 'STOPPED. Accounts and successful OAuth results retained.'
    exit 0
}
AssertStartCompatible $listener $owned
if (-not $owned) {
    New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
    $stdout = Join-Path $LogDir 'web.stdout.log'
    $stderr = Join-Path $LogDir 'web.stderr.log'
    Backup $stdout
    Backup $stderr
    $process = Start-Process -FilePath $Python -WindowStyle Hidden -WorkingDirectory $PSScriptRoot -PassThru `
        -ArgumentList @('-X','utf8','-u',('"'+$App+'"')) `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    $ready = $false
    for ($attempt=0; $attempt -lt 60; $attempt++) {
        if (Healthy) { $ready=$true; break }
        $process.Refresh()
        if ($process.HasExited) { break }
        Start-Sleep -Milliseconds 500
    }
    if (-not $ready) { throw 'Startup failed. Check the private runtime logs.' }
    $listener = Listener
    if ($null -eq $listener -or -not (Owned ([int]$listener.OwningProcess))) { throw 'Cannot verify ownership of the responding service.' }
    $state = @{ process_ids=@($process.Id,[int]$listener.OwningProcess)|Select-Object -Unique; source=$PSScriptRoot; url=$Url } | ConvertTo-Json
    Backup $StatePath
    $temporary = $StatePath + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
    [IO.File]::WriteAllText($temporary,$state,(New-Object Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $temporary -Destination $StatePath -Force
}
Write-Host "RUNNING $Url (loopback only)"
Write-Host 'Open the workbench directly. No login code or clipboard step is required.'
if (-not $NoBrowser) { Start-Process $Url }
