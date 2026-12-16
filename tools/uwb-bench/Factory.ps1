param([ValidateSet("start","stop","status","restart-api")][string]$Action = "start")
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$apiPort = if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'private\xyz.flag')) {3102} else {3101}
$addr = "http://127.0.0.1:$apiPort"
$node = (Get-Command node.exe -ErrorAction Stop).Source
function Get-FactoryHealth {
    try { Invoke-RestMethod -Uri "$addr/api/health" -TimeoutSec 3 -MaximumRedirection 0 }
    catch { return $null }
}
function Test-FactoryProcess($health) {
    if (!$health -or $health.service -ne 'smartspace-api' -or !$health.pid) {return $false}
    $api = Get-CimInstance Win32_Process -Filter ("ProcessId=" + [int]$health.pid)
    if (!$api -or $api.Name -ne 'node.exe') {return $false}
    $target = Join-Path $PSScriptRoot 'lab.cjs'
    return ($api.CommandLine.Contains($target) -and $api.CommandLine.EndsWith(' serve'))
}
$health = Get-FactoryHealth
if ($Action -eq 'status') {
    if (!$health) {Write-Host 'No response'; exit 1}
    $health | Select-Object status,service,pid,checks
    exit 0
}
if ($Action -in 'stop','restart-api') {
    if ($health) {
        if (!(Test-FactoryProcess $health)) { throw "Another service is using port $apiPort." }
        $appProcess = Get-Process -Id $health.pid
        Stop-Process -InputObject $appProcess -ErrorAction Stop
        if (!$appProcess.WaitForExit(8000)) {throw 'API process did not stop'}
    } elseif (Get-NetTCPConnection -State Listen -LocalPort $apiPort -ErrorAction SilentlyContinue) {
        throw 'HTTP port occupied by unknown process. No changes made.'
    }
    if ($Action -eq 'stop') {
        & $node lab.cjs stop-db
        if ($LASTEXITCODE) {throw 'Could not stop the local database'}
        exit 0
    }
    $health = $null
}
if ($health) {
    if (!(Test-FactoryProcess $health)) { throw "Another service is using port $apiPort." }
    Write-Host "Already running: $addr/login"
    exit 0
}
if (Get-NetTCPConnection -State Listen -LocalPort $apiPort -ErrorAction SilentlyContinue) {throw "Port $apiPort already in use"}
& $node lab.cjs db
if ($LASTEXITCODE) { throw 'PostgreSQL start failed. See private\postgres.log' }
$api = Start-Process -FilePath $node -WorkingDirectory $PSScriptRoot -ArgumentList ('"'+(Join-Path $PSScriptRoot 'lab.cjs')+'" serve') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $PSScriptRoot 'private\api.log') -RedirectStandardError (Join-Path $PSScriptRoot 'private\api-errors.log')
for ($attempt=0; $attempt -lt 24; $attempt++) {
    Start-Sleep -Milliseconds 450
    if ($api.HasExited) {break}
    $health=Get-FactoryHealth
    if ($health.ok -and $health.pid -eq $api.Id) {
        Write-Host "Open Factory ready: $addr/login"
        exit 0
    }
}
throw 'Server is not ready. See private\api-errors.log'
