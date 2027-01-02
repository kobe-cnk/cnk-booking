# Lucky Booths - event overlay updater (rental booth)
# LUCKY-BOOTHS-EVENT-UPDATER v1
# Runs when the booth connects to a network, at sign-in, and every hour.
# Downloads the current event's full-strip overlay from the Lucky Booths admin
# (Booth Overlays page > Event overlay) and puts it in the rental layout folder
# as overlay.png, replacing the previous event's overlay.
# Settings live in C:\LuckyBooths\event-config.json (written by the installer).

$ErrorActionPreference = 'Stop'
$Dir = 'C:\LuckyBooths'
$Log = Join-Path $Dir 'event-overlay.log'
function Write-Log($m) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $m" | Out-File -FilePath $Log -Append -Encoding utf8 }
function Test-Png($path) {
  if (-not (Test-Path $path)) { return $false }
  $b = [IO.File]::ReadAllBytes($path)
  return ($b.Length -ge 100 -and $b[0] -eq 0x89 -and $b[1] -eq 0x50 -and $b[2] -eq 0x4E -and $b[3] -eq 0x47)
}

try {
  $cfg = Get-Content (Join-Path $Dir 'event-config.json') -Raw | ConvertFrom-Json
  $layout = $cfg.layoutFolder
  if (-not (Test-Path $layout)) { throw "Layout folder not found: $layout" }
  $target = Join-Path $layout $cfg.targetFile
  $verFile = Join-Path $Dir 'event-overlay-version.txt'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $url = $cfg.server.TrimEnd('/') + '/api/booth-overlay?asset=event&booth=' + [uri]::EscapeDataString($cfg.booth)
  $tmp = Join-Path $Dir 'event.download.png'
  if (Test-Path $tmp) { Remove-Item $tmp -Force }

  # Wi-Fi often connects before the internet actually works, so retry for a couple of minutes.
  $resp = $null
  for ($i = 1; $i -le 8 -and -not $resp; $i++) {
    try { $resp = Invoke-WebRequest -Uri $url -OutFile $tmp -UseBasicParsing -TimeoutSec 60 -PassThru }
    catch { if ($i -eq 8) { Write-Log "Could not reach the server: $($_.Exception.Message)" }; Start-Sleep -Seconds 15 }
  }
  if (-not $resp) { exit 0 }
  if ($resp.StatusCode -eq 204) { if (Test-Path $tmp) { Remove-Item $tmp -Force }; Write-Log 'No event overlay set in the admin; keeping what is on the booth.'; exit 0 }
  if (-not (Test-Png $tmp)) { if (Test-Path $tmp) { Remove-Item $tmp -Force }; throw 'Download was not a PNG; leaving the current overlay alone.' }

  $ver = [string]$resp.Headers['X-Event-Version']
  $name = [uri]::UnescapeDataString([string]$resp.Headers['X-Event-Name'])
  $have = if (Test-Path $verFile) { (Get-Content $verFile -Raw).Trim() } else { '' }
  if ($ver -and $ver -eq $have -and (Test-Path $target)) { Remove-Item $tmp -Force; Write-Log "Event overlay up to date: $name"; exit 0 }

  if (Test-Path $target) { Remove-Item $target -Force }   # delete the old event's overlay
  Move-Item -Path $tmp -Destination $target -Force
  Set-Content -Path $verFile -Value $ver
  Write-Log "Installed event overlay: $name"

  # Refresh the updater itself for next time.
  try {
    $stmp = Join-Path $Dir 'event-overlay-update.new.ps1'
    Invoke-WebRequest -Uri ($cfg.server.TrimEnd('/') + '/booth/event-overlay-update.ps1') -OutFile $stmp -UseBasicParsing -TimeoutSec 30
    $self = Join-Path $Dir 'event-overlay-update.ps1'
    if ((Get-Content $stmp -Raw) -match 'LUCKY-BOOTHS-EVENT-UPDATER' -and ((Get-FileHash $stmp).Hash -ne (Get-FileHash $self).Hash)) { Move-Item $stmp $self -Force; Write-Log 'Updater refreshed' }
    elseif (Test-Path $stmp) { Remove-Item $stmp -Force }
  } catch {}
} catch {
  Write-Log "ERROR: $($_.Exception.Message)"
  exit 1
}
