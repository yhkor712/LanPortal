# One-shot: bump version, cross-build Server, pack Windows App, publish into downloader/releases
# Usage:
#   .\scripts\release.ps1                      # auto bump patch (0.2.0 -> 0.2.1), build, publish
#   .\scripts\release.ps1 -Bump minor          # 0.2.0 -> 0.3.0
#   .\scripts\release.ps1 -Bump major          # 0.2.0 -> 1.0.0
#   .\scripts\release.ps1 -Version 0.3.0       # set exact version (writes package.json)
#   .\scripts\release.ps1 -NoBump              # keep current package.json version
#   .\scripts\release.ps1 -Notes "fix" -SkipBuildApp
#   .\scripts\release.ps1 -SkipApp

param(
  [string]$Version = "",
  [ValidateSet("patch", "minor", "major")]
  [string]$Bump = "patch",
  [switch]$NoBump,
  [string]$Notes = "",
  [switch]$SkipApp,
  [switch]$SkipBuildApp
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$FrontendPkg = Join-Path $Root "frontend\package.json"
$FrontendLock = Join-Path $Root "frontend\package-lock.json"
$FrontendRelease = Join-Path $Root "frontend\release"
$DestRoot = Join-Path $Root "downloader\releases"
$DestApp = Join-Path $DestRoot "app"
$DestServer = Join-Path $DestRoot "server"
$ManifestPath = Join-Path $DestRoot "manifest.json"
$ManifestExample = Join-Path $Root "downloader\manifest.example.json"
$BackendDir = Join-Path $Root "backend"

function Get-PackageVersion([string]$path) {
  $pkg = Get-Content $path -Raw -Encoding UTF8 | ConvertFrom-Json
  return [string]$pkg.version
}

function Set-PackageVersion([string]$path, [string]$newVersion) {
  $raw = Get-Content $path -Raw -Encoding UTF8
  if ($raw -notmatch '"version"\s*:\s*"[^"]+"') {
    Write-Error "Cannot find version field in $path"
  }
  # Only replace the first (package root) version field
  $updated = [regex]::Replace($raw, '"version"\s*:\s*"[^"]+"', ('"version": "' + $newVersion + '"'), 1)
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($path, $updated, $utf8)
}

function Set-LockfileRootVersion([string]$path, [string]$newVersion) {
  if (-not (Test-Path $path)) { return }
  $raw = Get-Content $path -Raw -Encoding UTF8
  # package-lock v2/v3: top-level "version" and packages[""].version
  $updated = [regex]::Replace($raw, '(?m)^(\s*"version"\s*:\s*")[^"]+(")', ('${1}' + $newVersion + '${2}'), 1)
  # Also update packages[""].version if present (second occurrence often)
  if ($updated -match '"packages"\s*:\s*\{\s*""\s*:\s*\{[^}]*"version"') {
    $updated = [regex]::Replace(
      $updated,
      '("packages"\s*:\s*\{\s*""\s*:\s*\{[^}]*?"version"\s*:\s*")[^"]+(")',
      ('${1}' + $newVersion + '${2}'),
      1
    )
  }
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($path, $updated, $utf8)
}

function Bump-SemVer([string]$current, [string]$part) {
  $clean = $current -replace '^v', ''
  $bits = $clean.Split('.')
  while ($bits.Count -lt 3) { $bits += '0' }
  $major = [int]$bits[0]
  $minor = [int]$bits[1]
  $patch = [int]$bits[2]
  switch ($part) {
    'major' { $major++; $minor = 0; $patch = 0 }
    'minor' { $minor++; $patch = 0 }
    default { $patch++ }
  }
  return "$major.$minor.$patch"
}

$currentVersion = Get-PackageVersion $FrontendPkg
if (-not $currentVersion) { Write-Error "Missing version in frontend/package.json" }

if ($Version) {
  # Explicit version wins
} elseif ($NoBump) {
  $Version = $currentVersion
} else {
  $Version = Bump-SemVer $currentVersion $Bump
}

if ($Version -ne $currentVersion) {
  Write-Host "==> Bumping version $currentVersion -> $Version" -ForegroundColor Cyan
  Set-PackageVersion $FrontendPkg $Version
  Set-LockfileRootVersion $FrontendLock $Version
} else {
  Write-Host "==> Using version $Version (no bump)" -ForegroundColor DarkCyan
}

$releasedAt = Get-Date -Format "yyyy-MM-dd"
if (-not $Notes) { $Notes = "v$Version" }

New-Item -ItemType Directory -Force -Path $DestApp, $DestServer | Out-Null

$ServerTargets = @(
  @{ GOOS = "windows"; GOARCH = "amd64"; Key = "windows-amd64"; Label = "Windows x64"; Ext = ".exe" }
  @{ GOOS = "darwin";  GOARCH = "arm64"; Key = "darwin-arm64";  Label = "macOS Apple Silicon"; Ext = "" }
  @{ GOOS = "darwin";  GOARCH = "amd64"; Key = "darwin-amd64";  Label = "macOS Intel"; Ext = "" }
  @{ GOOS = "linux";   GOARCH = "arm64"; Key = "linux-arm64";   Label = "Raspberry Pi / Linux ARM64"; Ext = "" }
)

Write-Host "==> Cross-building servers for $Version ..." -ForegroundColor Cyan
Push-Location $BackendDir
$platforms = [ordered]@{}
foreach ($t in $ServerTargets) {
  $outName = "lanportal-server-$Version-$($t.Key)$($t.Ext)"
  $outPath = Join-Path $DestServer $outName
  Write-Host "  $($t.Key) -> $outName"
  $env:CGO_ENABLED = "0"
  $env:GOOS = $t.GOOS
  $env:GOARCH = $t.GOARCH
  go build -ldflags="-s -w" -o $outPath ./cmd/server
  if ($LASTEXITCODE -ne 0) {
    Pop-Location
    Remove-Item Env:GOOS -ErrorAction SilentlyContinue
    Remove-Item Env:GOARCH -ErrorAction SilentlyContinue
    Write-Error "go build failed for $($t.Key)"
  }
  $platforms[$t.Key] = @{
    label = $t.Label
    file  = "server/$outName"
  }
}
Remove-Item Env:GOOS -ErrorAction SilentlyContinue
Remove-Item Env:GOARCH -ErrorAction SilentlyContinue
Pop-Location

# Raspberry Pi bundle: binary + systemd installer
$packPi = Join-Path $PSScriptRoot "pack-pi-server.ps1"
if (Test-Path $packPi) {
  Write-Host "==> Packing Raspberry Pi installer bundle ..." -ForegroundColor Cyan
  & $packPi -Version $Version
}

$plainWin = Join-Path $Root "release"
New-Item -ItemType Directory -Force -Path $plainWin | Out-Null
$plainServer = Join-Path $plainWin "lanportal-server.exe"
try {
  Copy-Item -Force (Join-Path $DestRoot $platforms["windows-amd64"].file) $plainServer
} catch {
  Write-Host "==> Warning: could not refresh $plainServer (in use). Continuing." -ForegroundColor Yellow
}

$setupName = "LanPortal-Setup-$Version.exe"
$portableName = "LanPortal-Portable-$Version.exe"
$setupSrc = Join-Path $FrontendRelease $setupName
$portableSrc = Join-Path $FrontendRelease $portableName
$appSetupRel = $null
$appPortableRel = $null
$appVersion = $Version

if (-not $SkipApp) {
  if (-not $SkipBuildApp) {
    # Version changed or artifacts missing → always rebuild so exe names match
    $needPack = -not ((Test-Path $setupSrc) -and (Test-Path $portableSrc))
    if ($Version -ne $currentVersion) { $needPack = $true }
    if ($needPack) {
      Write-Host "==> Building Windows App $Version ..." -ForegroundColor Cyan
      Push-Location (Join-Path $Root "frontend")
      if (-not (Test-Path "node_modules")) { npm install }
      npm run pack
      if ($LASTEXITCODE -ne 0) { Pop-Location; Write-Error "npm run pack failed" }
      Pop-Location
    } else {
      Write-Host "==> Reusing existing App artifacts for $Version" -ForegroundColor DarkCyan
    }
  }

  if (-not (Test-Path $setupSrc)) { Write-Error "Missing $setupSrc — run without -SkipBuildApp" }
  if (-not (Test-Path $portableSrc)) { Write-Error "Missing $portableSrc — run without -SkipBuildApp" }

  Copy-Item -Force $setupSrc (Join-Path $DestApp $setupName)
  Copy-Item -Force $portableSrc (Join-Path $DestApp $portableName)
  $appSetupRel = "app/$setupName"
  $appPortableRel = "app/$portableName"
  Write-Host "==> App copied to downloader/releases/app" -ForegroundColor Cyan
} else {
  Write-Host "==> SkipApp: keep previous app in manifest if any" -ForegroundColor Yellow
  if (Test-Path $ManifestPath) {
    try {
      $prev = Get-Content $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($prev.app.version) { $appVersion = [string]$prev.app.version }
      if ($prev.app.setup) { $appSetupRel = [string]$prev.app.setup }
      if ($prev.app.portable) { $appPortableRel = [string]$prev.app.portable }
    } catch {}
  }
}

$platformObj = [ordered]@{}
foreach ($key in $platforms.Keys) {
  $platformObj[$key] = [ordered]@{
    label = $platforms[$key].label
    file  = $platforms[$key].file
  }
}

$manifest = [ordered]@{
  app = [ordered]@{
    version    = $(if ($appSetupRel) { $appVersion } else { "" })
    setup      = $appSetupRel
    portable   = $appPortableRel
    releasedAt = $releasedAt
    notes      = $Notes
  }
  server = [ordered]@{
    version    = $Version
    file       = $platforms["windows-amd64"].file
    releasedAt = $releasedAt
    platforms  = $platformObj
  }
}

$utf8 = New-Object System.Text.UTF8Encoding $false
$jsonText = ($manifest | ConvertTo-Json -Depth 6)
[System.IO.File]::WriteAllText($ManifestPath, $jsonText + "`n", $utf8)

# Keep example in sync with latest shape/version for docs
if (Test-Path $ManifestExample) {
  $example = [ordered]@{
    app = [ordered]@{
      version    = $(if ($appSetupRel) { $appVersion } else { $Version })
      setup      = $(if ($appSetupRel) { $appSetupRel } else { "app/LanPortal-Setup-$Version.exe" })
      portable   = $(if ($appPortableRel) { $appPortableRel } else { "app/LanPortal-Portable-$Version.exe" })
      releasedAt = $releasedAt
      notes      = "example"
    }
    server = [ordered]@{
      version    = $Version
      file       = $platforms["windows-amd64"].file
      releasedAt = $releasedAt
      platforms  = $platformObj
    }
  }
  [System.IO.File]::WriteAllText($ManifestExample, (($example | ConvertTo-Json -Depth 6) + "`n"), $utf8)
}

Write-Host ""
Write-Host "Released $Version -> $DestRoot" -ForegroundColor Green
Write-Host "  package.json: $Version"
Write-Host "  Manifest:     $ManifestPath"
if ($appSetupRel) {
  Write-Host "  App:          $appSetupRel"
  Write-Host "                $appPortableRel"
}
foreach ($key in $platforms.Keys) {
  Write-Host "  Server:       $($platforms[$key].file)"
}
Write-Host ""
Write-Host "Refresh the download page (uvicorn hot-reads manifest)." -ForegroundColor Green
Write-Host "  http://127.0.0.1:8090"
Write-Host "In-app update: Settings -> check update -> 立即更新"
