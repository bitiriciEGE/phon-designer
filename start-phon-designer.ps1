$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Desktop = Join-Path $Root "desktop"
$DistIndex = Join-Path $Desktop "dist\index.html"

Set-Location $Desktop
if (-not (Test-Path $DistIndex)) {
    Write-Host "Ilk derleme yapiliyor (npm run build)..." -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

Write-Host "Phon Designer baslatiliyor..." -ForegroundColor Green
& (Join-Path $Desktop "node_modules\.bin\electron.cmd") $Desktop
