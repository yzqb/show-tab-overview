# 打包 Firefox 扩展为 .xpi 文件（使用正斜杠路径以兼容 AMO 与跨平台 Firefox）
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$manifestPath = Join-Path $root 'manifest.json'
$manifest = Get-Content -Raw -Encoding UTF8 $manifestPath | ConvertFrom-Json
$version = $manifest.version

$distDir = Join-Path $root 'dist'
if (-not (Test-Path $distDir)) {
  New-Item -ItemType Directory -Path $distDir | Out-Null
}

$outXpi = Join-Path $distDir "show-tab-overview-$version.xpi"
if (Test-Path $outXpi) {
  Remove-Item -Force $outXpi
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$includeFiles = @(
  'manifest.json',
  'background.js',
  'popup.html',
  'popup.css',
  'firefox-icons.js',
  'popup.js',
  'icons/icon.svg',
  'icons/toolbar-dark.svg',
  'icons/toolbar-light.svg',
  '_locales/en/messages.json',
  '_locales/zh_CN/messages.json'
)

$archive = [System.IO.Compression.ZipFile]::Open($outXpi, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($rel in $includeFiles) {
    $fullPath = Join-Path $root ($rel -replace '/', '\')
    if (-not (Test-Path $fullPath)) {
      throw "Missing required file: $rel"
    }
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $archive,
      $fullPath,
      $rel,
      [System.IO.Compression.CompressionLevel]::Optimal
    ) | Out-Null
  }
} finally {
  $archive.Dispose()
}

Write-Host "Successfully built: $outXpi"
