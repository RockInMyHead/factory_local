param([Parameter(Mandatory=$true)][string]$Port)
$ErrorActionPreference = 'Stop'
$Port = $Port.Trim().ToUpperInvariant()
if ($Port -cnotmatch '^COM[1-9][0-9]{0,3}$') { throw 'Invalid COM port.' }
$device = @(Get-PnpDevice -Class Ports -PresentOnly | Where-Object {
    $_.InstanceId -like 'USB\VID_303A&PID_1001&MI_00*' -and $_.FriendlyName.EndsWith("($Port)")
})
if ($device.Count -ne 1 -or $device[0].Status -ne 'OK') {throw 'Expected one ESP32-C3 on this port.'}
$parent = (Get-PnpDeviceProperty -InstanceId $device[0].InstanceId -KeyName 'DEVPKEY_Device_Parent').Data
if ($parent -notlike 'USB\VID_303A&PID_1001\*') { throw 'Expected an ESP32 USB parent.' }
$mac = ($parent.Split('\')[-1] -replace ':','').ToUpperInvariant()
if ($mac -notmatch '^[A-F0-9]{12}$') { throw 'Unexpected USB identity.' }
$serial = [IO.Ports.SerialPort]::new($Port,115200,[IO.Ports.Parity]::None,8,[IO.Ports.StopBits]::One)
$serial.DtrEnable = $true
$serial.RtsEnable = $false
$serial.ReadTimeout = 400
$serial.WriteTimeout = 1000
$serial.Encoding = [Text.Encoding]::ASCII
$serial.NewLine = [string][char]10
try {
    $serial.Open()
    $serial.DiscardInBuffer()
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $sendAt = 0
    while ($timer.ElapsedMilliseconds -lt 14000) {
        if ($timer.ElapsedMilliseconds -ge $sendAt) {
            $serial.WriteLine('PAIR')
            $sendAt = $timer.ElapsedMilliseconds + 2000
        }
        try { $line = $serial.ReadLine().Trim() } catch [TimeoutException] { continue }
        if ($line -cnotmatch '^TRACKING_PAIR mac=([0-9A-F]{12}) ssid=(UWB-Tag-[0-9]{1,3}-[0-9A-F]{4}) ap=([A-Z2-9]{16}) key=([0-9a-fA-F]{64})$') {continue}
        $ssid,$pass,$key = $Matches[2],$Matches[3],$Matches[4]
        if ($Matches[1] -ne $mac -or !$ssid.EndsWith($mac.Substring(8))) { throw 'USB MAC mismatch.' }
        $dir = Join-Path $env:LOCALAPPDATA 'UwbRoom'
        $null = New-Item -Path $dir -ItemType Directory -Force
        $keyPath = Join-Path $dir "$mac.key"
        $card = Join-Path $dir "$ssid.txt"
        if ((Test-Path -LiteralPath $keyPath) -and [IO.File]::ReadAllText($keyPath).Trim() -ne $key) {
            throw 'The previously paired key differs. Check the physical board and any NVS reset before replacing it.'
        }
        [IO.File]::WriteAllText($keyPath, $key, [Text.Encoding]::ASCII)
        [IO.File]::WriteAllLines($card, @("Wi-Fi: $ssid","Password: $pass",'Setup: http://192.168.4.1/'), [Text.Encoding]::ASCII)
        [IO.File]::WriteAllText((Join-Path $dir 'device.id'), $mac, [Text.Encoding]::ASCII)
        [pscustomobject]@{Device=$mac;AccessPoint=$ssid;Card=$card;Paired=$true}
        return
    }
    throw 'The board did not confirm pairing over USB.'
} finally {
    $serial.Dispose()
}
