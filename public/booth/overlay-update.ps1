# Lucky Booths - seasonal overlay updater
# Downloads today's overlay from the Lucky Booths admin and saves it as overlay.png
# in the booth's print layout folder ("The Long Term File"). Runs at sign-in and every hour.
# Settings live in C:\LuckyBooths\overlay-config.json (written by the installer).

$ErrorActionPreference = 'Stop'
$Dir = 'C:\LuckyBooths'
$Log = Join-Path $Dir 'overlay-update.log'
function Write-Log($m) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $m" | Out-File -FilePath $Log -Append -Encoding utf8 }

try {
  $cfg = Get-Content (Join-Path $Dir 'overlay-config.json') -Raw | ConvertFrom-Json
  $layout = $cfg.layoutFolder
  if (-not (Test-Path $layout)) { throw "Layout folder not found: $layout" }

  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $url = $cfg.server.TrimEnd('/') + '/api/booth-overlay?booth=' + [uri]::EscapeDataString($cfg.booth)
  $tmp = Join-Path $Dir 'overlay.download.png'

  # Try a few times in case the venue wifi is still connecting after power-on.
  $ok = $false
  for ($i = 1; $i -le 6 -and -not $ok; $i++) {
    try {
      $resp = Invoke-WebRequest -Uri $url -OutFile $tmp -UseBasicParsing -TimeoutSec 30 -PassThru
      $ok = $true
    } catch {
      Write-Log "Attempt $i failed: $($_.Exception.Message)"
      Start-Sleep -Seconds 20
    }
  }
  if (-not $ok) { throw 'Could not reach the server.' }

  # Make sure it's really a PNG before touching the booth's layout.
  $bytes = [IO.File]::ReadAllBytes($tmp)
  if ($bytes.Length -lt 100 -or $bytes[0] -ne 0x89 -or $bytes[1] -ne 0x50 -or $bytes[2] -ne 0x4E -or $bytes[3] -ne 0x47) {
    throw 'Download was not a PNG; leaving the current overlay alone.'
  }

  $name = $resp.Headers['X-Overlay-Name']; if (-not $name) { $name = '?' }
  $target = Join-Path $layout 'overlay.png'
  $same = (Test-Path $target) -and ((Get-FileHash $target).Hash -eq (Get-FileHash $tmp).Hash)
  if ($same) {
    Remove-Item $tmp -Force
    Write-Log "Up to date: $name"
  } else {
    Move-Item -Path $tmp -Destination $target -Force
    Write-Log "Updated overlay: $name"
  }
} catch {
  Write-Log "ERROR: $($_.Exception.Message)"
  exit 1
}
