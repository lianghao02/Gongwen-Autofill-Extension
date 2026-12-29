# 公文自動填入小幫手（SPEED30／DocNet）安裝與覆蓋更新精靈
# 僅做本機免權限資料夾複製、路徑複製與開啟瀏覽器擴充管理頁，不修改登錄檔、不連網。

[CmdletBinding()]
param(
    [ValidateSet('', 'Edge', 'Chrome', 'Both', 'None')]
    [string]$Browser = '',

    [string]$TargetDir = '',

    [switch]$NoPause
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Read-ManifestVersion([string]$DirPath) {
    $mf = Join-Path $DirPath 'manifest.json'
    if (-not (Test-Path -LiteralPath $mf)) { return $null }
    try {
        $raw = [System.IO.File]::ReadAllText($mf, [System.Text.Encoding]::UTF8)
        $obj = $raw | ConvertFrom-Json
        return [string]$obj.version
    } catch {
        return $null
    }
}

function Find-BrowserExe([string]$Kind) {
    $candidates = @()
    $pf = [Environment]::GetFolderPath('ProgramFiles')
    $pf86 = [Environment]::GetFolderPath('ProgramFilesX86')
    $localApp = [Environment]::GetFolderPath('LocalApplicationData')

    if ($Kind -eq 'Edge') {
        if ($pf86) { $candidates += (Join-Path $pf86 'Microsoft\Edge\Application\msedge.exe') }
        if ($pf) { $candidates += (Join-Path $pf 'Microsoft\Edge\Application\msedge.exe') }
        if ($localApp) { $candidates += (Join-Path $localApp 'Microsoft\Edge\Application\msedge.exe') }
        $cmd = Get-Command 'msedge.exe' -ErrorAction SilentlyContinue
        if ($cmd) { $candidates += $cmd.Source }
    } elseif ($Kind -eq 'Chrome') {
        if ($pf) { $candidates += (Join-Path $pf 'Google\Chrome\Application\chrome.exe') }
        if ($pf86) { $candidates += (Join-Path $pf86 'Google\Chrome\Application\chrome.exe') }
        if ($localApp) { $candidates += (Join-Path $localApp 'Google\Chrome\Application\chrome.exe') }
        $cmd = Get-Command 'chrome.exe' -ErrorAction SilentlyContinue
        if ($cmd) { $candidates += $cmd.Source }
    }

    foreach ($p in $candidates) {
        if ($p -and (Test-Path -LiteralPath $p)) { return $p }
    }
    return $null
}

function Invoke-WithRetry([scriptblock]$Action, [string]$Label, [int]$MaxAttempts = 3) {
    for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
        try {
            & $Action
            return
        } catch {
            if ($attempt -ge $MaxAttempts) {
                throw "[$Label] 失敗（可能被防毒軟體或瀏覽器佔用檔案）：$($_.Exception.Message)"
            }
            Start-Sleep -Milliseconds (300 * $attempt)
        }
    }
}

function Sync-DirectoryClean([string]$SourceDir, [string]$DestDir, [bool]$IsDefaultTarget) {
    $srcRoot = (Resolve-Path -LiteralPath $SourceDir).Path.TrimEnd('\')
    if (Test-Path -LiteralPath $DestDir) {
        $existingDest = (Resolve-Path -LiteralPath $DestDir).Path.TrimEnd('\')
        if ([System.StringComparer]::OrdinalIgnoreCase.Equals($srcRoot, $existingDest)) {
            throw '來源與目標資料夾相同，無需覆蓋自己；請從解壓縮後的暫存資料夾執行安裝精靈。'
        }
        if (-not $IsDefaultTarget) {
            $hasManifest = Test-Path -LiteralPath (Join-Path $existingDest 'manifest.json')
            $hasFiles = @(Get-ChildItem -LiteralPath $existingDest -Force -ErrorAction SilentlyContinue).Count -gt 0
            if ($hasFiles -and -not $hasManifest) {
                throw "目標目錄「$existingDest」已存在其他非擴充檔案（缺少 manifest.json），為避免誤刪已中止；請指定空資料夾或既有的 extension 資料夾。"
            }
        }
    } else {
        New-Item -ItemType Directory -Path $DestDir -Force | Out-Null
    }

    $srcItems = Get-ChildItem -LiteralPath $srcRoot -Recurse -Force
    $expectedRel = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

    foreach ($item in $srcItems) {
        $rel = $item.FullName.Substring($srcRoot.Length).TrimStart('\')
        [void]$expectedRel.Add($rel)
        $destPath = Join-Path $DestDir $rel
        if ($item.PSIsContainer) {
            if (-not (Test-Path -LiteralPath $destPath)) {
                New-Item -ItemType Directory -Path $destPath -Force | Out-Null
            }
        } else {
            $parent = Split-Path -Parent $destPath
            if (-not (Test-Path -LiteralPath $parent)) {
                New-Item -ItemType Directory -Path $parent -Force | Out-Null
            }
            Invoke-WithRetry -Label "複製 $rel" -Action {
                Copy-Item -LiteralPath $item.FullName -Destination $destPath -Force
            }
        }
    }

    # 清除舊版已移除的多餘檔案，確保目錄整潔（保留資料夾路徑本身不變，擴充 ID 與範本不遺失）
    $destRoot = (Resolve-Path -LiteralPath $DestDir).Path.TrimEnd('\')
    $destItems = Get-ChildItem -LiteralPath $destRoot -Recurse -Force | Sort-Object { $_.FullName.Length } -Descending
    foreach ($item in $destItems) {
        $rel = $item.FullName.Substring($destRoot.Length).TrimStart('\')
        if (-not $expectedRel.Contains($rel)) {
            Invoke-WithRetry -Label "清理舊檔 $rel" -Action {
                Remove-Item -LiteralPath $item.FullName -Recurse -Force
            }
        }
    }
}

$sourceExtDir = Join-Path $PSScriptRoot 'extension'
$pkgVersion = Read-ManifestVersion $sourceExtDir
if (-not $pkgVersion) {
    Write-Host ''
    Write-Host '[錯誤] 找不到 extension\manifest.json。' -ForegroundColor Red
    Write-Host '請先將壓縮檔「全部解壓縮」成資料夾後，再執行資料夾內的「點我安裝或更新.bat」。' -ForegroundColor Yellow
    if (-not $NoPause) { Read-Host '按 Enter 鍵結束' | Out-Null }
    exit 1
}

$isDefaultTarget = [string]::IsNullOrWhiteSpace($TargetDir)
if ($isDefaultTarget) {
    $localApp = [Environment]::GetFolderPath('LocalApplicationData')
    $targetExtDir = Join-Path (Join-Path $localApp 'Gongwen-Autofill-Extension') 'extension'
} else {
    $targetExtDir = $TargetDir
}

$oldVersion = Read-ManifestVersion $targetExtDir
$isUpdate = [bool]$oldVersion

Write-Host ''
Write-Host '============================================================' -ForegroundColor Green
Write-Host "  公文自動填入小幫手（SPEED30／DocNet）v$pkgVersion" -ForegroundColor Green
Write-Host '  純本機・免管理員權限・覆蓋更新保留所有範本與設定' -ForegroundColor DarkGray
Write-Host '============================================================' -ForegroundColor Green
Write-Host ''

if ($isUpdate) {
    Write-Host "偵測到已安裝舊版（v$oldVersion），將原地覆蓋升級至 v$pkgVersion。" -ForegroundColor Cyan
    Write-Host '（原地覆蓋不會變更擴充 ID，您原本儲存的簽／函範本與設定皆會保留）'
} else {
    Write-Host '即將把擴充檔案安裝至固定本機目錄（避免留在下載夾被誤刪）：' -ForegroundColor Cyan
    Write-Host '（若您過去是從其他自訂資料夾手動載入舊版，請先匯出設定 JSON 備份，並於載入新版後移除舊路徑擴充以免衝突）' -ForegroundColor Yellow
}
Write-Host "  目標路徑：$targetExtDir"
Write-Host ''

try {
    Sync-DirectoryClean -SourceDir $sourceExtDir -DestDir $targetExtDir -IsDefaultTarget $isDefaultTarget
} catch {
    Write-Host "[錯誤] $($_.Exception.Message)" -ForegroundColor Red
    Write-Host '提示：若檔案被防毒軟體或瀏覽器鎖定，請暫關瀏覽器後重試，或改參考「安裝與更新說明.txt」方法二手動安裝。' -ForegroundColor Yellow
    if (-not $NoPause) { Read-Host '按 Enter 鍵結束' | Out-Null }
    exit 1
}

$installedVersion = Read-ManifestVersion $targetExtDir
if ($installedVersion -ne $pkgVersion) {
    Write-Host '[錯誤] 檔案複製驗證未通過，請確認目錄權限或關閉佔用檔案後重試。' -ForegroundColor Red
    if (-not $NoPause) { Read-Host '按 Enter 鍵結束' | Out-Null }
    exit 1
}

Write-Host "[完成] 已複製 v$installedVersion 檔案至固定目錄。" -ForegroundColor Green

$clipboardOk = $false
try {
    Set-Clipboard -Value $targetExtDir
    $clipboardOk = $true
} catch {
    $clipboardOk = $false
}

$choice = $Browser
if ([string]::IsNullOrWhiteSpace($choice)) {
    Write-Host ''
    Write-Host '請選擇要開啟擴充管理頁的瀏覽器：' -ForegroundColor Yellow
    Write-Host '  [1] Microsoft Edge（公務電腦推薦，直接按 Enter 預設此項）'
    Write-Host '  [2] Google Chrome'
    Write-Host '  [3] Edge 與 Chrome 都要'
    Write-Host '  [0] 只複製檔案，暫不開啟瀏覽器'
    $ans = (Read-Host '請輸入 1 / 2 / 3 / 0 [預設 1]').Trim()
    switch ($ans) {
        ''  { $choice = 'Edge' }
        '1' { $choice = 'Edge' }
        '2' { $choice = 'Chrome' }
        '3' { $choice = 'Both' }
        '0' { $choice = 'None' }
        default { $choice = 'Edge' }
    }
}

$targets = @()
if ($choice -eq 'Edge') { $targets = @('Edge') }
elseif ($choice -eq 'Chrome') { $targets = @('Chrome') }
elseif ($choice -eq 'Both') { $targets = @('Edge', 'Chrome') }

foreach ($b in $targets) {
    $exe = Find-BrowserExe $b
    $extUrl = if ($b -eq 'Edge') { 'edge://extensions/' } else { 'chrome://extensions/' }
    if ($exe) {
        Write-Host "正在開啟 $b 擴充功能管理頁（$extUrl）..." -ForegroundColor Cyan
        Start-Process -FilePath $exe -ArgumentList $extUrl | Out-Null
    } else {
        Write-Host "[提醒] 找不到 $b 執行檔，請手動開啟 $b 並在網址列輸入 $extUrl" -ForegroundColor Yellow
    }
}

Write-Host ''
Write-Host '------------------------------------------------------------' -ForegroundColor DarkGray
if ($clipboardOk) {
    Write-Host '★ 安裝資料夾路徑已自動複製到剪貼簿，待會按 Ctrl+V 即可貼上！' -ForegroundColor Green
} else {
    Write-Host "★ 請手動複製以下路徑：$targetExtDir" -ForegroundColor Yellow
}
Write-Host ''

if ($isUpdate) {
    Write-Host '【覆蓋更新最後一步】' -ForegroundColor Yellow
    Write-Host '  1. 在剛剛打開的瀏覽器擴充頁找到「公文自動填入小幫手」。'
    Write-Host "  2. 點卡片上的「重新載入（↻）」按鈕，確認版本變成 v$pkgVersion。"
    Write-Host '  3. 回到公文系統分頁按一次 F5 重新整理即可！'
    Write-Host '  （若先前未曾在此瀏覽器載入過，請改照下方首次安裝步驟）'
    Write-Host ''
}

Write-Host '【首次安裝最後 2 步】' -ForegroundColor Yellow
Write-Host '  1. 打開擴充頁右上角（或左側）的「開發人員模式」開關。'
Write-Host '  2. 點「載入未封裝項目」（Chrome 為「載入解壓縮的擴充功能」）：'
Write-Host '     → 在跳出的視窗上方路徑列（或資料夾欄位）按 Ctrl+V 貼上 → 按「選擇資料夾」。'
Write-Host '  3. 登入公文系統後，點擊畫面右下角綠色「公文小幫手」膠囊即可使用！'
Write-Host '------------------------------------------------------------' -ForegroundColor DarkGray
Write-Host ''

if (-not $NoPause) {
    Read-Host '完成以上操作後，按 Enter 鍵關閉本視窗' | Out-Null
}
exit 0
