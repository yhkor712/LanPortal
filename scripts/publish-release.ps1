# 兼容旧入口：转发到 release.ps1
# 推荐直接用: .\scripts\release.ps1

param(
  [string]$Version = "",
  [string]$Notes = ""
)

$argsList = @()
if ($Version) { $argsList += @("-Version", $Version) }
if ($Notes) { $argsList += @("-Notes", $Notes) }
$argsList += "-SkipBuildApp"

& (Join-Path $PSScriptRoot "release.ps1") @argsList
