# 一键打包 Windows 可执行文件
# 用法: .\scripts\build.ps1

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Release = Join-Path $Root "release"
New-Item -ItemType Directory -Force -Path $Release | Out-Null

Write-Host "==> Building Go server..." -ForegroundColor Cyan
Push-Location (Join-Path $Root "backend")
go build -ldflags="-s -w" -o (Join-Path $Release "lanportal-server.exe") ./cmd/server
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
Pop-Location

Write-Host "==> Building Electron client..." -ForegroundColor Cyan
Push-Location (Join-Path $Root "frontend")
if (-not (Test-Path "node_modules")) {
  npm install
}
npm run pack
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
Pop-Location

Write-Host ""
Write-Host "Done. Output:" -ForegroundColor Green
Write-Host "  Server:  $Release\lanportal-server.exe"
Write-Host "  Client:  $Root\frontend\release\"
Get-ChildItem (Join-Path $Root "frontend\release") -Filter "*.exe" | ForEach-Object {
  Write-Host "           $($_.FullName)"
}
