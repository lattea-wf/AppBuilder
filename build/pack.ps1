# Pack script: build -> electron-builder -> assemble offline toolchain.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File build\pack.ps1 [-SkipBuild]
param(
  [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

$projectRoot = Split-Path $PSScriptRoot -Parent
$resourceRoot = Join-Path (Split-Path $projectRoot -Parent) 'resource'

# ---- locate node ----
$nodeExe = $null
$nodeDir = Get-ChildItem (Join-Path $resourceRoot 'node') -Directory -ErrorAction SilentlyContinue |
  Sort-Object Name -Descending | Select-Object -First 1
if ($nodeDir) {
  $candidate = Join-Path $nodeDir.FullName 'node.exe'
  if (Test-Path $candidate) { $nodeExe = $candidate }
}
if (-not $nodeExe) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { $nodeExe = $cmd.Source }
}
if (-not $nodeExe) { throw 'node.exe not found' }
Write-Host "[1/5] node: $nodeExe"

Push-Location $projectRoot
try {
  if (-not $SkipBuild) {
    Write-Host '[2/5] electron-vite build'
    & $nodeExe 'node_modules\electron-vite\bin\electron-vite.js' build
    if ($LASTEXITCODE -ne 0) { throw 'electron-vite build failed' }
  } else {
    Write-Host '[2/5] skip source build'
  }

  Write-Host '[3/5] electron-builder'
  $env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
  $env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'
  $env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
  & $nodeExe 'node_modules\electron-builder\cli.js' --win --x64
  if ($LASTEXITCODE -ne 0) { throw 'electron-builder failed' }

  $outDir = Join-Path $projectRoot 'dist\win-unpacked'
  $targetResource = Join-Path $outDir 'resource'

  Write-Host '[4/5] assemble offline toolchain'
  New-Item -ItemType Directory -Force -Path $targetResource | Out-Null

  # JDK: skip jmods / demo / man / src.zip
  $jdkDir = Get-ChildItem (Join-Path $resourceRoot 'jdk') -Directory -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending | Select-Object -First 1
  if ($jdkDir) {
    $jdkTarget = Join-Path $targetResource ('jdk\' + $jdkDir.Name)
    New-Item -ItemType Directory -Force -Path $jdkTarget | Out-Null
    robocopy $jdkDir.FullName $jdkTarget /E /XD jmods demo man /XF src.zip /NFL /NDL /NJH /NJS /NP | Out-Null
  }

  # Gradle: skip sources and docs
  $gradleDir = Get-ChildItem (Join-Path $resourceRoot 'gradle') -Directory -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending | Select-Object -First 1
  if ($gradleDir) {
    $gradleTarget = Join-Path $targetResource ('gradle\' + $gradleDir.Name)
    New-Item -ItemType Directory -Force -Path $gradleTarget | Out-Null
    robocopy $gradleDir.FullName $gradleTarget /E /XD src docs /NFL /NDL /NJH /NJS /NP | Out-Null
  }

  # Android SDK: keep only build-tools / platforms / platform-tools / licenses
  $sdkSrc = Join-Path $resourceRoot 'android-sdk'
  $sdkTarget = Join-Path $targetResource 'android-sdk'
  $sdkParts = @('build-tools', 'platforms', 'platform-tools', 'licenses')
  foreach ($part in $sdkParts) {
    $from = Join-Path $sdkSrc $part
    if (-not (Test-Path $from)) { continue }
    $to = Join-Path $sdkTarget $part
    New-Item -ItemType Directory -Force -Path $to | Out-Null
    robocopy $from $to /E /NFL /NDL /NJH /NJS /NP | Out-Null
  }

  Write-Host '[5/5] summary'
  $resSize = (Get-ChildItem $targetResource -Recurse -File | Measure-Object -Property Length -Sum).Sum
  $allSize = (Get-ChildItem $outDir -Recurse -File | Measure-Object -Property Length -Sum).Sum
  Write-Host ("  toolchain resource: {0:N0} MB" -f ($resSize / 1MB))
  Write-Host ("  release total     : {0:N0} MB" -f ($allSize / 1MB))
  Write-Host "  executable        : $outDir\ApkBuilder.exe"
} finally {
  Pop-Location
}
