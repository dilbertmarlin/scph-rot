param(
  [string]$TargetDir = ""
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$proj = Split-Path -Parent $PSScriptRoot
if (-not $TargetDir) {
  $TargetDir = Join-Path $proj "emulator"
}

$exePath = Join-Path $TargetDir "pcsx-redux.exe"
if (Test-Path $exePath) {
  Write-Host "[SCPH-ROT] PCSX-Redux is already installed at $exePath" -ForegroundColor Green
  exit 0
}

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  SCPH-ROT First-Run Setup: Downloading PCSX-Redux (Win64)" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "Fetching latest official build manifest from distrib.app..."

$manifestBase = "https://distrib.app/storage/manifests/pcsx-redux/dev-win-x64/"
$storageBase  = "https://distrib.app/"

try {
  $catalog = Invoke-RestMethod -Uri ($manifestBase + "manifest.json") -Headers @{ "User-Agent" = "SCPH-ROT" }
  if (-not $catalog.builds -or $catalog.builds.Count -eq 0) {
    throw "No builds found in PCSX-Redux manifest."
  }
  $latest = $catalog.builds | Sort-Object -Property id -Descending | Select-Object -First 1
  $buildInfo = Invoke-RestMethod -Uri ($manifestBase + "manifest-" + $latest.id + ".json") -Headers @{ "User-Agent" = "SCPH-ROT" }
  if (-not $buildInfo.path) {
    throw "Build manifest did not include a download path."
  }

  $downloadUrl = $storageBase + ($buildInfo.path.TrimStart('/'))
  $versionLabel = if ($buildInfo.manifest -and $buildInfo.manifest.version) { $buildInfo.manifest.version } else { "build-$($latest.id)" }
  Write-Host "Downloading PCSX-Redux ($versionLabel)..." -ForegroundColor Yellow

  $tmpRoot = Join-Path $env:TEMP ("scph_rot_pcsx_" + [System.Guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Force -Path $tmpRoot | Out-Null
  $zipPath = Join-Path $tmpRoot "pcsx-redux.zip"
  $extractDir = Join-Path $tmpRoot "extracted"

  try {
    $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
    if ($curl) {
      & $curl.Source -fL --progress-bar -o $zipPath $downloadUrl
      if ($LASTEXITCODE -ne 0) { throw "curl.exe failed with exit code $LASTEXITCODE" }
    } else {
      Invoke-WebRequest -Uri $downloadUrl -OutFile $zipPath -UseBasicParsing
    }

    Write-Host "Extracting PCSX-Redux into $TargetDir ..." -ForegroundColor Yellow
    Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force

    $foundExe = Get-ChildItem -Path $extractDir -Filter "pcsx-redux.exe" -Recurse -File | Select-Object -First 1
    if (-not $foundExe) {
      throw "pcsx-redux.exe was not found inside the downloaded archive."
    }

    $sourceDir = $foundExe.Directory.FullName
    New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
    Copy-Item -Path (Join-Path $sourceDir "*") -Destination $TargetDir -Recurse -Force

    if (-not (Test-Path $exePath)) {
      throw "Installation check failed: $exePath missing after copy."
    }

    Write-Host "[SCPH-ROT] PCSX-Redux installed successfully!" -ForegroundColor Green
  } finally {
    if (Test-Path $tmpRoot) {
      Remove-Item -Recurse -Force $tmpRoot -ErrorAction SilentlyContinue
    }
  }
} catch {
  Write-Host ""
  Write-Host "[SCPH-ROT] Automatic PCSX-Redux download failed: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "Please download the Windows x64 zip manually from:" -ForegroundColor Yellow
  Write-Host "  https://distrib.app/pub/org/pcsx-redux/project/dev-win-x64" -ForegroundColor White
  Write-Host "And extract its contents into:" -ForegroundColor Yellow
  Write-Host "  $TargetDir" -ForegroundColor White
  Write-Host "(so that $exePath exists), then run launch.bat again." -ForegroundColor Yellow
  exit 1
}
