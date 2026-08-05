# Pack Raspberry Pi (linux-arm64) server + installer into a .tar.gz under downloader/releases/server
# Usage:
#   .\scripts\pack-pi-server.ps1              # use version from frontend/package.json
#   .\scripts\pack-pi-server.ps1 -Version 0.2.13

param(
  [string]$Version = ""
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$FrontendPkg = Join-Path $Root "frontend\package.json"
$DestServer = Join-Path $Root "downloader\releases\server"
$InstallSh = Join-Path $PSScriptRoot "install-pi-server.sh"
$ServiceUnit = Join-Path $PSScriptRoot "lanportal-server.service"

if (-not $Version) {
  $pkg = Get-Content $FrontendPkg -Raw -Encoding UTF8 | ConvertFrom-Json
  $Version = [string]$pkg.version
}
if (-not $Version) { Write-Error "Missing version" }

$binName = "lanportal-server-$Version-linux-arm64"
$binPath = Join-Path $DestServer $binName
if (-not (Test-Path $binPath)) {
  Write-Error "Missing $binPath — run .\scripts\release.ps1 first (or -SkipApp)"
}
if (-not (Test-Path $InstallSh)) { Write-Error "Missing $InstallSh" }
if (-not (Test-Path $ServiceUnit)) { Write-Error "Missing $ServiceUnit" }

$stage = Join-Path $env:TEMP "lanportal-pi-$Version"
$tarName = "lanportal-server-$Version-pi.tar.gz"
$tarPath = Join-Path $DestServer $tarName

Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $stage | Out-Null
Copy-Item -Force $binPath (Join-Path $stage $binName)
Copy-Item -Force $InstallSh (Join-Path $stage "install-pi-server.sh")
Copy-Item -Force $ServiceUnit (Join-Path $stage "lanportal-server.service")

# README inside the tarball (short, for the Pi user)
@"
LanPortal server for Raspberry Pi (64-bit / aarch64)
Version: $Version

Install:
  tar -xzf $tarName
  cd lanportal-pi-$Version   # or the extracted folder name
  sudo bash install-pi-server.sh ./$binName

Or download-only install (from your Windows downloader PC):
  sudo UPDATE_BASE=http://<windows-pc-ip>:8090 bash install-pi-server.sh

Firewall ports: TCP 8787, UDP 29765
"@ | Set-Content -Encoding UTF8 (Join-Path $stage "README.txt")

# Prefer tar if available (Windows 10+), else fal back to .zip
$folderForArchive = Join-Path $env:TEMP "lanportal-pi-wrap-$Version"
Remove-Item -Recurse -Force $folderForArchive -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $folderForArchive | Out-Null
$wrap = Join-Path $folderForArchive "lanportal-pi-$Version"
Move-Item $stage $wrap

Push-Location $folderForArchive
try {
  if (Get-Command tar -ErrorAction SilentlyContinue) {
    if (Test-Path $tarPath) { Remove-Item -Force $tarPath }
    tar -czf $tarPath "lanportal-pi-$Version"
    Write-Host "==> Packed $tarPath" -ForegroundColor Green
  } else {
    $zipPath = Join-Path $DestServer ("lanportal-server-$Version-pi.zip")
    if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
    Compress-Archive -Path "lanportal-pi-$Version" -DestinationPath $zipPath
    Write-Host "==> Packed $zipPath (tar not found)" -ForegroundColor Yellow
  }
} finally {
  Pop-Location
  Remove-Item -Recurse -Force $folderForArchive -ErrorAction SilentlyContinue
}

Write-Host "Copy to Pi, then: sudo bash install-pi-server.sh ./$binName"
Write-Host "Or: scp + curl from http://<this-pc>:8090/files/server/$tarName"
