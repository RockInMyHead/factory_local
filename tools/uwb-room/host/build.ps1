param([switch]$Spatial)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    $compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}

# Make an icon from the same simple range geometry as the monitor.
Add-Type -AssemblyName System.Drawing
$file = Join-Path $PSScriptRoot 'UwbRoom.ico'
$bitmap = [System.Drawing.Bitmap]::new(64, 64)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$dark = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#10243C'))
$aqua = [System.Drawing.Pen]::new([System.Drawing.ColorTranslator]::FromHtml('#59E4CE'), 4)
$dot = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#FFFFFF'))
try {
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.FillEllipse($dark, 0, 0, 63, 63)
    $graphics.DrawEllipse($aqua, 9, 9, 45, 45)
    $graphics.DrawEllipse($aqua, 18, 18, 27, 27)
    $graphics.FillEllipse($dot, 25, 25, 13, 13)
    $icon = [System.Drawing.Icon]::FromHandle($bitmap.GetHicon())
    $stream = [System.IO.File]::Create($file)
    try { $icon.Save($stream) } finally { $stream.Close(); $icon.Dispose() }
} finally {
    $dot.Dispose()
    $aqua.Dispose()
    $dark.Dispose()
    $graphics.Dispose()
    $bitmap.Dispose()
}
$output = Join-Path $root 'UwbRoom.exe'
$options = @()
if ($Spatial) {
    & node.exe "$root\spatial\build.cjs"
    if ($LASTEXITCODE -ne 0) { throw 'XYZ web build failed.' }
    $output = Join-Path $root 'dist-xyz\UwbRoomXYZ.exe'
    $options = @('/define:SPATIAL')
}
& $compiler @options /nologo /target:winexe /codepage:65001 /optimize+ /platform:anycpu /warn:4 /warnaserror+ "/win32icon:$file" "/out:$output" /r:System.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll "$PSScriptRoot\Host.cs" "$PSScriptRoot\Radio.cs"
if ($LASTEXITCODE -ne 0) { throw 'C# compile failed.' }
Get-Item -LiteralPath $output | Select-Object Name, Length, LastWriteTime
