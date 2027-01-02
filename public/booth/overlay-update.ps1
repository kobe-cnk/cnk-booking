# Lucky Booths - seasonal overlay + welcome screen updater
# LUCKY-BOOTHS-UPDATER v3
# Runs at sign-in and every hour. Downloads from the Lucky Booths admin:
#   1. today's seasonal overlay  -> overlay.png  in the layout folder ("The Long Term File")
#      Checked once a day (first run of each day) and on every restart, not every hour.
#   2. the welcome screen, if one is set -> Welcome.png in the layout folder (every run)
# It also keeps itself up to date for the next run.
# Settings live in C:\LuckyBooths\overlay-config.json (written by the installer).

$ErrorActionPreference = 'Stop'
$Dir = 'C:\LuckyBooths'
$Log = Join-Path $Dir 'overlay-update.log'
function Write-Log($m) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $m" | Out-File -FilePath $Log -Append -Encoding utf8 }
function Test-Png($path) {
  if (-not (Test-Path $path)) { return $false }
  $b = [IO.File]::ReadAllBytes($path)
  return ($b.Length -ge 100 -and $b[0] -eq 0x89 -and $b[1] -eq 0x50 -and $b[2] -eq 0x4E -and $b[3] -eq 0x47)
}
function Same-File($a, $b) { (Test-Path $a) -and (Test-Path $b) -and ((Get-FileHash $a).Hash -eq (Get-FileHash $b).Hash) }

try {
  $cfg = Get-Content (Join-Path $Dir 'overlay-config.json') -Raw | ConvertFrom-Json
  $layout = $cfg.layoutFolder
  if (-not (Test-Path $layout)) { throw "Layout folder not found: $layout" }
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $base = $cfg.server.TrimEnd('/')
  $boothQ = [uri]::EscapeDataString($cfg.booth)

  # --- 1. Seasonal overlay: once a day, or right after a restart ---
  $stamp = Join-Path $Dir 'overlay-last-check.txt'
  $today = Get-Date -Format 'yyyy-MM-dd'
  $last = if (Test-Path $stamp) { (Get-Content $stamp -Raw).Trim() } else { '' }
  $uptimeMin = ((Get-Date) - (Get-CimInstance Win32_OperatingSystem).LastBootUpTime).TotalMinutes
  $target = Join-Path $layout 'overlay.png'
  if ($last -ne $today -or $uptimeMin -lt 20 -or -not (Test-Path $target)) {
    try {
      $tmp = Join-Path $Dir 'overlay.download.png'
      $resp = $null
      for ($i = 1; $i -le 6 -and -not $resp; $i++) {
        try { $resp = Invoke-WebRequest -Uri "$base/api/booth-overlay?booth=$boothQ" -OutFile $tmp -UseBasicParsing -TimeoutSec 30 -PassThru }
        catch { Write-Log "Attempt $i failed: $($_.Exception.Message)"; Start-Sleep -Seconds 20 }
      }
      if (-not $resp) { throw 'Could not reach the server.' }
      if (-not (Test-Png $tmp)) { throw 'Overlay download was not a PNG; leaving the current overlay alone.' }
      $name = $resp.Headers['X-Overlay-Name']; if (-not $name) { $name = '?' }
      if (Same-File $target $tmp) { Remove-Item $tmp -Force; Write-Log "Overlay up to date: $name" }
      else { Move-Item -Path $tmp -Destination $target -Force; Write-Log "Updated overlay: $name" }
      Set-Content -Path $stamp -Value $today
    } catch { Write-Log "Overlay check failed (will retry next hour): $($_.Exception.Message)" }
  }

  # --- 2. Welcome screen (only if one has been uploaded in the admin) ---
  try {
    $wtmp = Join-Path $Dir 'welcome.download.png'
    if (Test-Path $wtmp) { Remove-Item $wtmp -Force }
    $w = Invoke-WebRequest -Uri "$base/api/booth-overlay?asset=welcome&booth=$boothQ" -OutFile $wtmp -UseBasicParsing -TimeoutSec 60 -PassThru
    if ($w.StatusCode -eq 200 -and (Test-Png $wtmp)) {
      $wTarget = Join-Path $layout 'Welcome.png'
      $backup = Join-Path $Dir 'Welcome.original.png'
      if ((Test-Path $wTarget) -and -not (Test-Path $backup)) { Copy-Item $wTarget $backup }
      if (Same-File $wTarget $wtmp) { Remove-Item $wtmp -Force; Write-Log 'Welcome screen up to date' }
      else { Move-Item -Path $wtmp -Destination $wTarget -Force; Write-Log 'Updated welcome screen' }
    } else {
      if (Test-Path $wtmp) { Remove-Item $wtmp -Force }
    }
  } catch { Write-Log "Welcome screen check skipped: $($_.Exception.Message)" }

  # --- 3. Keep this updater current (takes effect next run) ---
  try {
    $stmp = Join-Path $Dir 'overlay-update.new.ps1'
    Invoke-WebRequest -Uri "$base/booth/overlay-update.ps1" -OutFile $stmp -UseBasicParsing -TimeoutSec 30
    $self = Join-Path $Dir 'overlay-update.ps1'
    if ((Get-Content $stmp -Raw) -match 'LUCKY-BOOTHS-UPDATER' -and -not (Same-File $self $stmp)) {
      Move-Item -Path $stmp -Destination $self -Force; Write-Log 'Updater refreshed'
    } elseif (Test-Path $stmp) { Remove-Item $stmp -Force }
  } catch { Write-Log "Self-update skipped: $($_.Exception.Message)" }
} catch {
  Write-Log "ERROR: $($_.Exception.Message)"
  exit 1
}
