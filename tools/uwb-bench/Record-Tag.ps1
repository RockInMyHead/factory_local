param([int]$Seconds=0)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
& "$PSScriptRoot\Factory.ps1" start
if ($LASTEXITCODE -ne 0) {throw 'Cannot start local factory server'}
$node = (Get-Command node.exe -ErrorAction Stop).Source
if ($Seconds -eq 0) { & $node record-live.cjs --live }
else { & $node record-live.cjs --seconds $Seconds }
exit $LASTEXITCODE
