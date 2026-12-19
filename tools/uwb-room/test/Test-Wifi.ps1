param(
    [ValidateRange(1,600)] [int]$WaitSeconds=30,
    [ValidateRange(5,90)] [int]$Seconds=15
)
# Run with UwbRoom.exe open. No stored secrets or direct network probes.
# Only pause the USB reader once the host has verified signed radio replies.
$ErrorActionPreference='Stop'
$url='http://127.0.0.1:8765'
function Read-TagSnapshot([long]$After) {
    Invoke-RestMethod -Uri "$url/data?after=$After" -TimeoutSec 4
}
function Set-TagUsbState([string]$Action) {
    $null=Invoke-RestMethod -Uri "$url/$Action" -Headers @{Origin=$url} -Method Post -TimeoutSec 5
}
$timer=[Diagnostics.Stopwatch]::StartNew()
do {
    $before=Read-TagSnapshot 0
    if ($before.link -eq 'wifi' -and $before.wifiSeen) {break}
    if ($timer.Elapsed.TotalSeconds -ge $WaitSeconds) {
        Write-Output "Waiting for Wi-Fi. Input=$($before.link) AP=$($before.portalSsid) No change to USB."
        return
    }
    Start-Sleep -Milliseconds 700
} while ($true)
$resume= -not $before.usbPaused
$rows=[Collections.Generic.List[object]]::new()
$gaps=0
try {
    if ($resume) {Set-TagUsbState 'pause'}
    $start=Read-TagSnapshot $before.seq
    if (!$start.usbPaused -or $start.usbConnected -or $start.link -ne 'wifi') {
        throw 'Wi-Fi did not stay connected while pausing USB.'
    }
    $seq=$start.seq
    $timer.Restart()
    do {
        Start-Sleep -Milliseconds 500
        $snap=Read-TagSnapshot $seq
        if ($snap.run -ne $start.run -or !$snap.usbPaused -or $snap.usbConnected) {
            throw 'Host restarted or USB resumed during the test.'
        }
        if ($snap.link -ne 'wifi') {$gaps++}
        foreach ($row in $snap.samples) {
            if ($row.link -ne 'wifi') {throw 'Unexpected sample source.'}
            # Ignore values that were already measured before the USB pause.
            if ($row.t -gt $start.now) {$rows.Add($row)}
        }
        $seq=$snap.seq
    } while ($timer.Elapsed.TotalSeconds -lt $Seconds)
    $all= $gaps -eq 0
    $stats=foreach ($id in 21..24) {
        $r=@($rows | Where-Object id -eq $id)
        $stat=$r|Measure-Object -Property d -Average
        $old=if ($r.Count) {$snap.now-$r[-1].t} else {$null}
        if ($r.Count -lt 2 -or $old -gt 3000) {$all=$false}
        [pscustomobject]@{
            Anchor=$id; WifiSamples=$r.Count
            MeanMetres=if($r.Count){[Math]::Round($stat.Average,3)}else{$null}
            LatestAgeMs=$old
        }
    }
    $stats|Format-Table -AutoSize
    "Tag=$($start.tag) IP=$($start.wifiIp) USB=off WiFiSamples=$($rows.Count) LostChecks=$gaps AllFour=$all"
} finally {
    if ($resume) {
        $last=Read-TagSnapshot $seq
        if ($last.run -eq $before.run -and $last.usbPaused) {Set-TagUsbState 'resume'}
    }
}
