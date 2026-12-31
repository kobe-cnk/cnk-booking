# Lucky Booths - one-time install of the seasonal overlay updater on a booth PC.
# Run in PowerShell on the booth:
#   irm https://cnk-booking-cc9e.vercel.app/booth/install-overlay.ps1 | iex
# It asks for the booth's name, finds the print layout folder, installs the updater,
# schedules it (at sign-in and every hour), and runs it once.

$ErrorActionPreference = 'Stop'
$Server = 'https://cnk-booking-cc9e.vercel.app'
$Dir = 'C:\LuckyBooths'

Write-Host ''
Write-Host 'Lucky Booths - overlay updater setup' -ForegroundColor Red
Write-Host ''

# 1. Booth name (shown on the admin Overlays page)
$default = $env:COMPUTERNAME
$booth = Read-Host "Booth name, e.g. 'Booth 4 - 21 Mercantile' (Enter for $default)"
if ([string]::IsNullOrWhiteSpace($booth)) { $booth = $default }

# 2. Find the print layout folder
$candidates = @()
foreach ($root in @("$env:USERPROFILE\Documents\PhotoboothImages", 'C:\Users\Administrator\Documents\PhotoboothImages')) {
  if (Test-Path $root) { $candidates += Get-ChildItem $root -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'The Long Term File' } }
}
$candidates = $candidates | Select-Object -Unique -ExpandProperty FullName
if ($candidates.Count -eq 1) {
  $layout = $candidates
} else {
  $layout = Read-Host 'Could not find "The Long Term File" folder automatically. Paste its full path'
}
if (-not (Test-Path $layout)) { throw "Folder not found: $layout" }
Write-Host "Layout folder: $layout"

# 3. Install files
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Invoke-WebRequest -Uri "$Server/booth/overlay-update.ps1" -OutFile (Join-Path $Dir 'overlay-update.ps1') -UseBasicParsing
@{ server = $Server; booth = $booth; layoutFolder = $layout } | ConvertTo-Json | Out-File (Join-Path $Dir 'overlay-config.json') -Encoding utf8

# Keep a copy of any overlay.png that was already there.
$existing = Join-Path $layout 'overlay.png'
if ((Test-Path $existing) -and -not (Test-Path (Join-Path $Dir 'overlay.original.png'))) {
  Copy-Item $existing (Join-Path $Dir 'overlay.original.png')
}

# 4. Schedule it: at sign-in, then every hour
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Dir\overlay-update.ps1`""
$atLogon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$hourly = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Hours 1)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName 'Lucky Booths Overlay Update' -Action $action -Trigger @($atLogon, $hourly) -Settings $settings -Description 'Downloads the seasonal print overlay from the Lucky Booths admin.' -Force | Out-Null

# 5. Run once now
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Dir\overlay-update.ps1"
Write-Host ''
Get-Content (Join-Path $Dir 'overlay-update.log') -Tail 3
Write-Host ''
Write-Host 'Done. Last step: in DSLR Remote Pro open Print Layout, tick "Show overlay.png", click OK.' -ForegroundColor Green
