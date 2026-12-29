# 打包 GitHub Release 乾淨安裝包（僅含主擴充 extension/ 與一鍵安裝精靈，不含側錄器與測試檔）
# 用法：powershell -ExecutionPolicy Bypass -File release\build-github-release.ps1

[CmdletBinding()]
param(
    [string]$OutDir = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$projectRoot = Split-Path -Parent $PSScriptRoot
$extDir = Join-Path $projectRoot 'extension'
$installerDir = Join-Path $PSScriptRoot 'installer'
$manifestPath = Join-Path $extDir 'manifest.json'

if (-not (Test-Path -LiteralPath $manifestPath)) {
    throw "找不到 $manifestPath"
}

$manifest = [System.IO.File]::ReadAllText($manifestPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$ver = [string]$manifest.version
if (-not $ver) { throw 'extension/manifest.json 缺少 version 欄位。' }

if ([string]::IsNullOrWhiteSpace($OutDir)) {
    $OutDir = Join-Path $PSScriptRoot 'dist'
}
if (-not (Test-Path -LiteralPath $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

$zipName = "Gongwen-Autofill-v$ver.zip"
$zipPath = Join-Path $OutDir $zipName
$stageRoot = Join-Path $env:TEMP ("gw-release-stage-" + [guid]::NewGuid().ToString('N'))
$bundleRootName = '公文自動填入小幫手'
$bundleDir = Join-Path $stageRoot $bundleRootName
$bundleExtDir = Join-Path $bundleDir 'extension'

try {
    New-Item -ItemType Directory -Path $bundleExtDir -Force | Out-Null

    # 僅複製主擴充執行必需檔案，排除隱藏檔、備份檔與暫存檔
    $extFiles = Get-ChildItem -LiteralPath $extDir -Recurse -File | Where-Object {
        $_.Name -notmatch '^\.' -and $_.Extension -notin @('.map', '.log', '.tmp', '.bak')
    }
    $extRootNorm = (Resolve-Path -LiteralPath $extDir).Path.TrimEnd('\')
    foreach ($f in $extFiles) {
        $rel = $f.FullName.Substring($extRootNorm.Length).TrimStart('\')
        $dst = Join-Path $bundleExtDir $rel
        $dstParent = Split-Path -Parent $dst
        if (-not (Test-Path -LiteralPath $dstParent)) {
            New-Item -ItemType Directory -Path $dstParent -Force | Out-Null
        }
        Copy-Item -LiteralPath $f.FullName -Destination $dst -Force
    }

    # 複製一鍵安裝精靈與純文字說明
    foreach ($name in @('點我安裝或更新.bat', 'install-helper.ps1', '安裝與更新說明.txt')) {
        $src = Join-Path $installerDir $name
        if (-not (Test-Path -LiteralPath $src)) {
            throw "找不到安裝輔助檔：$src"
        }
        Copy-Item -LiteralPath $src -Destination (Join-Path $bundleDir $name) -Force
    }

    if (Test-Path -LiteralPath $zipPath) {
        Remove-Item -LiteralPath $zipPath -Force
    }

    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory(
        $stageRoot,
        $zipPath,
        [System.IO.Compression.CompressionLevel]::Optimal,
        $false,
        [System.Text.Encoding]::UTF8
    )

    # 驗收壓縮包內容結構
    $archive = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Read, [System.Text.Encoding]::UTF8)
    try {
        $entries = @($archive.Entries | ForEach-Object { $_.FullName -replace '\\', '/' })
    } finally {
        $archive.Dispose()
    }

    $required = @(
        "$bundleRootName/點我安裝或更新.bat",
        "$bundleRootName/install-helper.ps1",
        "$bundleRootName/安裝與更新說明.txt",
        "$bundleRootName/extension/manifest.json"
    )
    foreach ($req in $required) {
        if ($entries -notcontains $req) {
            throw "壓縮包缺少必要檔案：$req"
        }
    }

    $hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash
    $sizeKb = [Math]::Round((Get-Item -LiteralPath $zipPath).Length / 1KB, 1)

    Write-Host "OK: $zipPath ($sizeKb KB, $($entries.Count) files)" -ForegroundColor Green
    Write-Host "SHA256: $hash"
} finally {
    if (Test-Path -LiteralPath $stageRoot) {
        Remove-Item -LiteralPath $stageRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
