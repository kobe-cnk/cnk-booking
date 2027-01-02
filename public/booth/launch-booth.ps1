# Lucky Booths - Booth auto launch (v2)
# Runs at sign-in: starts the MDB Payment Utility, then DSLR Remote Pro, then full-screen photo booth mode.
$log = 'C:\LuckyBooths\launch-booth.log'
function Log($m){ "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $m" | Out-File $log -Append -Encoding utf8 }
Add-Type -Namespace LB -Name W -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h);'
$mdb    = 'C:\Program Files (x86)\BreezeSys\MDB Payment Utility\MDBPayment.exe'
$breeze = 'C:\Program Files (x86)\BreezeSys\DSLR Remote Pro\DSlrRemote.exe'
function WaitWin($name, $secs){ for($i=0;$i -lt $secs;$i++){ $p=Get-Process $name -ErrorAction SilentlyContinue | ? { $_.MainWindowHandle -ne 0 } | select -First 1; if($p){return $p}; Start-Sleep 1 }; return $null }
Start-Sleep -Seconds 20   # let Windows, USB and Wi-Fi settle
# Give the event overlay a chance to download before the booth starts
if (Test-Path 'C:\LuckyBooths\event-overlay-update.ps1') { try { & powershell -NoProfile -ExecutionPolicy Bypass -File 'C:\LuckyBooths\event-overlay-update.ps1' } catch {} }
# 1. MDB Payment Utility first, then tuck it away behind the booth
if (-not (Get-Process MDBPayment -ErrorAction SilentlyContinue)) { Start-Process $mdb -WorkingDirectory (Split-Path $mdb); Log 'Started MDB Payment Utility' }
$m = WaitWin 'MDBPayment' 60
if ($m) { [void][LB.W]::ShowWindow($m.MainWindowHandle, 6); Log 'MDB Payment Utility ready (minimized)' } else { Log 'MDB window not seen' }
Start-Sleep -Seconds 5
# 2. DSLR Remote Pro
if (-not (Get-Process DSlrRemote -ErrorAction SilentlyContinue)) { Start-Process $breeze -WorkingDirectory (Split-Path $breeze); Log 'Started DSLR Remote Pro' }
$p = WaitWin 'DSlrRemote' 120
if (-not $p) { Log 'DSLR Remote Pro window never appeared'; exit 1 }
Start-Sleep -Seconds 15   # give the camera time to connect
# 3. Photo booth mode (Ctrl+F4) with Remote Pro in front
$ws = New-Object -ComObject WScript.Shell
[void][LB.W]::SetForegroundWindow($p.MainWindowHandle); [void]$ws.AppActivate($p.Id); Start-Sleep -Milliseconds 800
$ws.SendKeys('^{F4}')
Log 'Sent Ctrl+F4 to start photo booth mode'
# keep the payment window behind the booth screen
Start-Sleep -Seconds 8
$m = Get-Process MDBPayment -ErrorAction SilentlyContinue | ? { $_.MainWindowHandle -ne 0 } | select -First 1
if ($m) { [void][LB.W]::ShowWindow($m.MainWindowHandle, 6) }
$p.Refresh(); [void][LB.W]::SetForegroundWindow($p.MainWindowHandle)
Log 'Booth screen brought to front'
