# 打包 Firefox 扩展为 .xpi 文件（同时生成正式版与自行发布开发版，使用正斜杠路径以兼容 AMO 与跨平台 Firefox）
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$manifestPath = Join-Path $root 'manifest.json'
$manifestRaw = Get-Content -Raw -Encoding UTF8 $manifestPath
$manifest = $manifestRaw | ConvertFrom-Json
$version = $manifest.version

$distDir = Join-Path $root 'dist'
if (-not (Test-Path $distDir)) {
  New-Item -ItemType Directory -Path $distDir | Out-Null
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$includeFiles = @(
  'manifest.json',
  'background.js',
  'popup.html',
  'popup.css',
  'popup.js',
  'icons/icon.svg',
  'icons/toolbar-dark.svg',
  'icons/toolbar-light.svg',
  '_locales/en/messages.json',
  '_locales/zh_CN/messages.json'
)

function Write-Xpi {
  param(
    [string]$OutPath,
    [hashtable]$Overrides = @{}
  )
  if (Test-Path $OutPath) {
    Remove-Item -Force $OutPath
  }
  $archive = [System.IO.Compression.ZipFile]::Open($OutPath, [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach ($rel in $includeFiles) {
      if ($Overrides.ContainsKey($rel)) {
        $entry = $archive.CreateEntry($rel, [System.IO.Compression.CompressionLevel]::Optimal)
        $stream = $entry.Open()
        $writer = New-Object System.IO.StreamWriter($stream, $utf8NoBom)
        try {
          $writer.Write($Overrides[$rel])
        } finally {
          $writer.Dispose()
          $stream.Dispose()
        }
      } else {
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
    }
  } finally {
    $archive.Dispose()
  }
  Write-Host "Successfully built: $OutPath"
}

# 1. Formal AMO Release build
$outRelease = Join-Path $distDir "show-tab-overview-$version.xpi"
Write-Xpi -OutPath $outRelease

# 2. Self-distributed Dev build (dedicated dev gecko.id, suffix extName with " (Dev)")
$devGeckoId = '{3d7fed41-9415-46fd-8f02-45ca014910fe}'
$devManifest = [regex]::Replace($manifestRaw, '(?m)^(\s*"id"\s*:\s*)"[^"]+"', "`$1`"$devGeckoId`"")
$extNamePattern = '(?s)("extName"\s*:\s*\{\s*"message"\s*:\s*)"Show Tab Overview"'
$devEnMessages = [regex]::Replace((Get-Content -Raw -Encoding UTF8 (Join-Path $root '_locales\en\messages.json')), $extNamePattern, '$1"Show Tab Overview (Dev)"')
$devZhMessages = [regex]::Replace((Get-Content -Raw -Encoding UTF8 (Join-Path $root '_locales\zh_CN\messages.json')), $extNamePattern, '$1"Show Tab Overview (Dev)"')

# Validate generated dev JSON before packaging
$devManifest | ConvertFrom-Json | Out-Null
$devEnMessages | ConvertFrom-Json | Out-Null
$devZhMessages | ConvertFrom-Json | Out-Null

$outDev = Join-Path $distDir "show-tab-overview-dev-$version.xpi"
Write-Xpi -OutPath $outDev -Overrides @{
  'manifest.json' = $devManifest
  '_locales/en/messages.json' = $devEnMessages
  '_locales/zh_CN/messages.json' = $devZhMessages
}
