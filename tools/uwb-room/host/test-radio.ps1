param([switch] $Routes,[switch]$Spatial)
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    $compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
$test = Join-Path ([System.IO.Path]::GetTempPath()) ("UwbRoomTest-" + [guid]::NewGuid().ToString("N") + ".exe")
try {
    $options = @()
    if ($Spatial) { $options = @('/define:SPATIAL') }
    & $compiler @options /nologo /target:exe /main:TestRadio /codepage:65001 /warn:4 /warnaserror+ "/out:$test" /r:System.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll "$PSScriptRoot\Host.cs" "$PSScriptRoot\Radio.cs" "$PSScriptRoot\TestRadio.cs"
    if ($LASTEXITCODE -ne 0) { throw 'Test compile failed.' }
    if ($Routes) { & $test --routes } else { & $test }
    if ($LASTEXITCODE -ne 0) { throw 'Radio tests failed.' }
} finally {
    if (Test-Path -LiteralPath $test) { Remove-Item -LiteralPath $test }
}
