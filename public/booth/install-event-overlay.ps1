# Lucky Booths - install the event overlay updater on the rental booth
# Run once in an admin PowerShell:
#   irm https://cnk-booking-cc9e.vercel.app/booth/install-event-overlay.ps1 | iex
$ErrorActionPreference = 'Stop'
$server = 'https://cnk-booking-cc9e.vercel.app'
$Dir = 'C:\LuckyBooths'
New-Item -ItemType Directory -Force -Path $Dir | Out-Null

$booth = Read-Host 'Booth name (press Enter for "Booth 6 - Rentals")'
if (-not $booth) { $booth = 'Booth 6 - Rentals' }
$layout = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'PhotoboothImages\Short Term Rentals'
if (-not (Test-Path $layout)) { $layout = Read-Host 'Full path of the rental layout folder' }
if (-not (Test-Path $layout)) { throw "Folder not found: $layout" }

@{ server = $server; booth = $booth; layoutFolder = $layout; targetFile = 'overlay.png' } | ConvertTo-Json | Set-Content (Join-Path $Dir 'event-config.json') -Encoding UTF8
Invoke-WebRequest -Uri "$server/booth/event-overlay-update.ps1" -OutFile (Join-Path $Dir 'event-overlay-update.ps1') -UseBasicParsing

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Dir\event-overlay-update.ps1`""
$atLogon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$hourly = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Hours 1)
# Fires every time Windows connects to a network (Wi-Fi or cable).
$cls = Get-CimClass -ClassName MSFT_TaskEventTrigger -Namespace Root/Microsoft/Windows/TaskScheduler
$onNet = New-CimInstance -CimClass $cls -ClientOnly
$onNet.Enabled = $true
$onNet.Subscription = '<QueryList><Query Id="0" Path="Microsoft-Windows-NetworkProfile/Operational"><Select Path="Microsoft-Windows-NetworkProfile/Operational">*[System[(EventID=10000)]]</Select></Query></QueryList>'
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName 'Lucky Booths Event Overlay' -Action $action -Trigger @($atLogon, $hourly, $onNet) -Principal $principal -Settings $settings -Description 'Downloads the current event overlay from the Lucky Booths admin.' -Force | Out-Null

Start-ScheduledTask -TaskName 'Lucky Booths Event Overlay'
Write-Host ''
Write-Host "Installed for '$booth'. It checks on every Wi-Fi connect, at sign-in and hourly." -ForegroundColor Green
Write-Host "Event overlays go in: $layout\overlay.png  (make sure Print Layout has 'Show overlay.png' ticked)."
