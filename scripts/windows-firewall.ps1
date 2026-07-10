# LanPortal Windows Firewall rules (run as Administrator)
# Usage:
#   cd C:\path\to\LanPortal
#   .\scripts\windows-firewall.ps1

$ErrorActionPreference = "Stop"

$rules = @(
  @{ Name = "LanPortal Server TCP 8787"; Port = 8787; Protocol = "TCP"; Desc = "LanPortal HTTP WebSocket" },
  @{ Name = "LanPortal Discovery UDP 29765"; Port = 29765; Protocol = "UDP"; Desc = "LanPortal UDP discovery" },
  @{ Name = "LanPortal Dev Vite TCP 3456"; Port = 3456; Protocol = "TCP"; Desc = "LanPortal dev server localhost" }
)

$root = Split-Path -Parent $PSScriptRoot
$serverExe = Join-Path $root "release\lanportal-server.exe"
$backendExe = Join-Path $root "backend\lanportal-server.exe"
$clientInstalled = Join-Path $root "frontend\release\win-unpacked\LanPortal.exe"
$clientPortable = Join-Path $root "frontend\release\LanPortal-Portable-0.1.0.exe"
$clientElectron = Join-Path $root "frontend\node_modules\electron\dist\electron.exe"

function Add-ProgramRule {
  param(
    [string]$ExePath,
    [string]$Label
  )
  if (-not (Test-Path $ExePath)) { return }
  $name = "LanPortal Client ($Label)"
  $existing = Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue
  if ($existing) {
    Write-Host "  exists: $name" -ForegroundColor Yellow
    return
  }
  New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Program $ExePath -Profile Private,Domain,Public -Description "LanPortal client inbound" | Out-Null
  New-NetFirewallRule -DisplayName "$name Out" -Direction Outbound -Action Allow -Program $ExePath -Profile Private,Domain,Public -Description "LanPortal client outbound" | Out-Null
  Write-Host "  added: $ExePath" -ForegroundColor Green
}

Write-Host "==> Port rules" -ForegroundColor Cyan
foreach ($r in $rules) {
  $existing = Get-NetFirewallRule -DisplayName $r.Name -ErrorAction SilentlyContinue
  if ($existing) {
    Write-Host "  exists: $($r.Name)" -ForegroundColor Yellow
    continue
  }
  New-NetFirewallRule -DisplayName $r.Name -Direction Inbound -Action Allow -Protocol $r.Protocol -LocalPort $r.Port -Profile Private,Domain,Public -Description $r.Desc | Out-Null
  Write-Host "  added: $($r.Name)" -ForegroundColor Green
}

Write-Host "==> Server program rules" -ForegroundColor Cyan
foreach ($exe in @($serverExe, $backendExe)) {
  if (-not (Test-Path $exe)) { continue }
  $name = "LanPortal Server ($([IO.Path]::GetFileName($exe)))"
  $existing = Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue
  if ($existing) {
    Write-Host "  exists: $name" -ForegroundColor Yellow
    continue
  }
  New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Program $exe -Profile Private,Domain,Public -Description "LanPortal Go server" | Out-Null
  Write-Host "  added: $exe" -ForegroundColor Green
}

Write-Host "==> Client program rules" -ForegroundColor Cyan
Add-ProgramRule -ExePath $clientInstalled -Label "installed"
Add-ProgramRule -ExePath $clientPortable -Label "portable"
Add-ProgramRule -ExePath $clientElectron -Label "electron-dev"

Write-Host ""
Write-Host "Done. Allow LanPortal/Electron/Node on firewall prompts." -ForegroundColor Green
Write-Host "If dev UI is blank, run: cd frontend; npm run dev:safe" -ForegroundColor Cyan
