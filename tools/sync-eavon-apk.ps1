<#
.SYNOPSIS
  一键构建 eavon 本地版前端 -> 重打 APK -> 复制到 deliverables -> adb 覆盖安装并启动。

.DESCRIPTION
  用法（可在任意目录执行，路径均相对仓库根解析）：
    powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-eavon-apk.ps1
    powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-eavon-apk.ps1 -NoInstall
    powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-eavon-apk.ps1 -NoLaunch
    powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-eavon-apk.ps1 -Device <serial>
    powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-eavon-apk.ps1 -SkipWeb -SkipGradle   # 仅复制已有 APK 并安装

  说明：
  - 前端固定不设置 VITE_API_BASE（纯本地同源）；普通用户机器直接走 vite build。
  - 前端构建前固定设置 VITE_EAVON_OFFLINE=1（离线自持包：开放文件导入，隐藏换蛋 / 教程 / 登录）。
    普通 vite build（npm run build）与 relay 重试共用这个 env。
  - 如果普通 vite build 因 esbuild 子进程无法 spawn（本沙箱 EPERM）失败，且存在
    .dsh-tmp\eavon-relay\esbuild-relay-patch.cjs（或环境变量 EAVON_ESBUILD_RELAY_DIR 指向的目录），
    脚本会自动带 relay 补丁重试一次。
  - Gradle 离线构建：gradlew.bat --no-daemon --console=plain --offline -PeavonBuild=true assembleRelease。
    若存在 .dsh-tmp\eavon-gradle-home / .dsh-tmp\eavon-android-home 会优先作为本沙箱的
    GRADLE_USER_HOME / ANDROID_USER_HOME；否则沿用已有环境或 D:\roco-build\gradle-home。
  - adb 安装使用 install -r 保留数据；不会卸载应用、不会改系统设置。
#>
param(
    [switch]$NoInstall,   # 只打包并复制 deliverable，不连手机
    [switch]$NoLaunch,    # 只覆盖安装，不 force-stop / am start
    [string]$Device = '', # 多设备时用 adb -s <serial> 指定
    [switch]$SkipWeb,     # 调试：跳过前端构建，复用现有 dist-eavon
    [switch]$SkipGradle   # 调试：跳过 Gradle，复用现有 app-release.apk
)

$ErrorActionPreference = 'Continue'
try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch { }

$PACKAGE = 'com.localdatatool.toolbox.eavon'
$ACTIVITY = 'com.localdatatool.toolbox.MainActivity'
$DELIVERABLE_NAME = 'xiaobu-eavon-1.6.4.apk'

$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$androidDir = Join-Path $repoRoot 'android-shell'
$distDir = Join-Path $repoRoot 'dist-eavon'
$distIndex = Join-Path $distDir 'index.html'
$builtApk = Join-Path $androidDir 'app\build\outputs\apk\release\app-release.apk'
$deliverDir = Join-Path $repoRoot 'deliverables'
$deliverable = Join-Path $deliverDir $DELIVERABLE_NAME
$logDir = Join-Path $repoRoot '.dsh-tmp\eavon-sync'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$webLog = Join-Path $logDir "web-$stamp.log"
$gradleLog = Join-Path $logDir "gradle-$stamp.log"
$script:ExitCode = 0

function Write-Step {
    param([string]$Message)
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

# 运行原生命令：逐行回显并收集输出；可选写入 UTF-8 日志。返回 ExitCode / Lines。
function Invoke-NativeLogged {
    param(
        [Parameter(Mandatory = $true)][string]$Exe,
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [string]$LogFile = '',
        [string]$WorkingDirectory = ''
    )
    $lines = New-Object 'System.Collections.Generic.List[string]'
    $pushed = $false
    if ($WorkingDirectory) {
        Push-Location -LiteralPath $WorkingDirectory
        $pushed = $true
    }
    try {
        & $Exe @Arguments 2>&1 | ForEach-Object {
            if ($_ -is [System.Management.Automation.ErrorRecord]) {
                $line = $_.Exception.Message
            } else {
                $line = "$_"
            }
            $lines.Add($line)
            Write-Host $line
        }
        $code = $LASTEXITCODE
    } finally {
        if ($pushed) { Pop-Location }
    }
    if ($LogFile) {
        $parent = Split-Path -Parent $LogFile
        if ($parent -and -not (Test-Path -LiteralPath $parent)) {
            New-Item -ItemType Directory -Force -Path $parent | Out-Null
        }
        [System.IO.File]::WriteAllLines($LogFile, $lines, (New-Object System.Text.UTF8Encoding($false)))
    }
    return [pscustomobject]@{ ExitCode = $code; Lines = $lines.ToArray() }
}

function Get-Sha256Lower {
    param([string]$Path)
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

# 查找 adb：ANDROID_HOME -> ANDROID_SDK_ROOT -> D:\roco-build\sdk -> PATH
function Find-Adb {
    $candidates = @()
    if (-not [string]::IsNullOrWhiteSpace($env:ANDROID_HOME)) {
        $candidates += (Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe')
    }
    if (-not [string]::IsNullOrWhiteSpace($env:ANDROID_SDK_ROOT)) {
        $candidates += (Join-Path $env:ANDROID_SDK_ROOT 'platform-tools\adb.exe')
    }
    $candidates += 'D:\roco-build\sdk\platform-tools\adb.exe'
    $cmd = Get-Command adb.exe -ErrorAction SilentlyContinue
    if (-not $cmd) { $cmd = Get-Command adb -ErrorAction SilentlyContinue }
    if ($cmd -and $cmd.Source) { $candidates += $cmd.Source }
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            return $candidate
        }
    }
    return $null
}

try {
    Write-Host "仓库根目录: $repoRoot"
    Write-Host "目标 APK : $deliverable"

    # ---------------------------------------------------------------
    # 1. 前端构建（不设置 VITE_API_BASE）
    # ---------------------------------------------------------------
    if ($SkipWeb) {
        Write-Step "跳过前端构建（-SkipWeb），使用现有 dist-eavon"
        if (-not (Test-Path -LiteralPath $distIndex -PathType Leaf)) {
            throw "缺少 dist-eavon\index.html，无法跳过前端构建；请去掉 -SkipWeb 重新运行。"
        }
    } else {
        Write-Step "构建前端 -> dist-eavon（不设置 VITE_API_BASE；注入 VITE_EAVON_OFFLINE=1）"
        $env:VITE_API_BASE = $null
        Remove-Item Env:VITE_API_BASE -ErrorAction SilentlyContinue
        # 离线自持包开关：开放文件导入、隐藏换蛋页 / 新手引导 / 登录、单次采集给出「停止采集」。
        # 只在本脚本的构建进程里设置（普通 vite build 与 relay 重试都继承同一个 env），其它构建不受影响。
        $env:VITE_EAVON_OFFLINE = '1'

        $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
        if (-not $nodeCmd -or -not $nodeCmd.Source) { throw "PATH 中找不到 node，请先安装 Node.js。" }
        $nodeExe = $nodeCmd.Source
        $viteBin = Join-Path $repoRoot 'node_modules\vite\bin\vite.js'
        if (-not (Test-Path -LiteralPath $viteBin -PathType Leaf)) {
            throw "缺少 $viteBin，请先在仓库根目录执行 npm install（或 pnpm install）。"
        }

        $webStart = Get-Date
        $web = Invoke-NativeLogged -Exe $nodeExe -Arguments @($viteBin, 'build', '--outDir', 'dist-eavon') -LogFile $webLog -WorkingDirectory $repoRoot
        $usedRelay = $false

        if ($web.ExitCode -ne 0) {
            $relayDir = if (-not [string]::IsNullOrWhiteSpace($env:EAVON_ESBUILD_RELAY_DIR)) {
                $env:EAVON_ESBUILD_RELAY_DIR
            } else {
                Join-Path $repoRoot '.dsh-tmp\eavon-relay'
            }
            $relayPatch = Join-Path $relayDir 'esbuild-relay-patch.cjs'
            if (Test-Path -LiteralPath $relayPatch -PathType Leaf) {
                Write-Host ""
                Write-Host "[提示] 普通 vite build 失败（exit=$($web.ExitCode)），检测到 esbuild relay 补丁，自动带补丁重试：" -ForegroundColor Yellow
                Write-Host "       $relayPatch"
                $env:EAVON_ESBUILD_RELAY_DIR = $relayDir
                if ([string]::IsNullOrWhiteSpace($env:EAVON_JAVA_EXE)) {
                    $javaCandidates = @()
                    if (-not [string]::IsNullOrWhiteSpace($env:JAVA_HOME)) {
                        $javaCandidates += (Join-Path $env:JAVA_HOME 'bin\java.exe')
                    }
                    $javaCandidates += 'C:\Program Files\Microsoft\jdk-21.0.8.9-hotspot\bin\java.exe'
                    foreach ($jc in $javaCandidates) {
                        if (Test-Path -LiteralPath $jc -PathType Leaf) {
                            $env:EAVON_JAVA_EXE = $jc
                            break
                        }
                    }
                }
                $env:ESBUILD_WORKER_THREADS = '0'
                $web = Invoke-NativeLogged -Exe $nodeExe -Arguments @('-r', $relayPatch, $viteBin, 'build', '--outDir', 'dist-eavon') -LogFile $webLog -WorkingDirectory $repoRoot
                $usedRelay = $true
            }
        }

        if ($web.ExitCode -ne 0) {
            Write-Host ""
            $tail = @($web.Lines | Select-Object -Last 40)
            if ($tail.Count -gt 0) {
                Write-Host "---- 前端构建失败输出（最后 $($tail.Count) 行）----" -ForegroundColor Red
                foreach ($l in $tail) { Write-Host $l }
                Write-Host "---------------------------------------------" -ForegroundColor Red
            }
            throw "前端构建失败（exit=$($web.ExitCode)）。完整日志: $webLog"
        }
        if (-not (Test-Path -LiteralPath $distIndex -PathType Leaf)) {
            throw "vite build 返回 0，但未找到 $distIndex。"
        }
        $idxItem = Get-Item -LiteralPath $distIndex
        if ($idxItem.LastWriteTime -lt $webStart.AddSeconds(-3)) {
            throw "vite build 返回 0，但 dist-eavon\index.html 未刷新（$($idxItem.LastWriteTime)）。"
        }
        $modeText = if ($usedRelay) { '（经 esbuild relay 回退重试成功）' } else { '' }
        Write-Host "前端构建完成${modeText}: $distIndex ($($idxItem.Length) bytes, $($idxItem.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss')))"
        Write-Host "前端日志: $webLog"
    }

    # ---------------------------------------------------------------
    # 2. Gradle 离线构建 release APK
    # ---------------------------------------------------------------
    if ($SkipGradle) {
        Write-Step "跳过 Gradle 构建（-SkipGradle），使用现有 app-release.apk"
        if (-not (Test-Path -LiteralPath $builtApk -PathType Leaf)) {
            throw "缺少现有产物 $builtApk，无法跳过 Gradle。"
        }
        $apkItem = Get-Item -LiteralPath $builtApk
        Write-Host "现有 APK: $builtApk ($($apkItem.Length) bytes, $($apkItem.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss')))"
    } else {
        Write-Step "Gradle 离线构建 eavon release APK（assembleRelease -PeavonBuild=true）"
        $gradlew = Join-Path $androidDir 'gradlew.bat'
        if (-not (Test-Path -LiteralPath $gradlew -PathType Leaf)) {
            throw "找不到 $gradlew。"
        }

        # 环境：沙箱可写缓存副本优先，否则沿用用户环境 / D:\roco-build 回落
        $sandboxGradle = Join-Path $repoRoot '.dsh-tmp\eavon-gradle-home'
        if (Test-Path -LiteralPath $sandboxGradle -PathType Container) {
            $env:GRADLE_USER_HOME = $sandboxGradle
        } elseif ([string]::IsNullOrWhiteSpace($env:GRADLE_USER_HOME)) {
            if (Test-Path -LiteralPath 'D:\roco-build\gradle-home' -PathType Container) {
                $env:GRADLE_USER_HOME = 'D:\roco-build\gradle-home'
            }
        }
        $sandboxAndroid = Join-Path $repoRoot '.dsh-tmp\eavon-android-home'
        if (Test-Path -LiteralPath $sandboxAndroid -PathType Container) {
            $env:ANDROID_USER_HOME = $sandboxAndroid
        }
        $javaOk = $false
        if (-not [string]::IsNullOrWhiteSpace($env:JAVA_HOME)) {
            if (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin\java.exe') -PathType Leaf) { $javaOk = $true }
        }
        if (-not $javaOk) {
            foreach ($jdk in @('C:\Program Files\Microsoft\jdk-21.0.8.9-hotspot', 'D:\roco-build\tools\jdk21')) {
                if (Test-Path -LiteralPath (Join-Path $jdk 'bin\java.exe') -PathType Leaf) {
                    $env:JAVA_HOME = $jdk
                    $javaOk = $true
                    break
                }
            }
        }
        Write-Host "JAVA_HOME        = $(if ($env:JAVA_HOME) { $env:JAVA_HOME } else { '(未设置，使用 PATH 中 java)' })"
        Write-Host "GRADLE_USER_HOME = $(if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { '(默认 ~/.gradle)' })"
        if ($env:ANDROID_USER_HOME) { Write-Host "ANDROID_USER_HOME = $env:ANDROID_USER_HOME" }

        $gradleStart = Get-Date
        $gradle = Invoke-NativeLogged -Exe $gradlew -Arguments @('--no-daemon', '--console=plain', '--offline', '-PeavonBuild=true', 'assembleRelease') -LogFile $gradleLog -WorkingDirectory $androidDir
        if ($gradle.ExitCode -ne 0) {
            Write-Host ""
            Write-Host "---- Gradle 失败输出（最后 60 行，完整日志: $gradleLog）----" -ForegroundColor Red
            foreach ($l in @($gradle.Lines | Select-Object -Last 60)) { Write-Host $l }
            Write-Host "---------------------------------------------------------" -ForegroundColor Red
            throw "Gradle 构建失败（exit=$($gradle.ExitCode)）。完整日志: $gradleLog"
        }
        $gradleText = ($gradle.Lines -join "`n")
        if ($gradleText -notmatch '(?m)^BUILD SUCCESSFUL') {
            throw "Gradle 退出码为 0，但输出中没有 BUILD SUCCESSFUL。日志: $gradleLog"
        }
        if (-not (Test-Path -LiteralPath $builtApk -PathType Leaf)) {
            throw "Gradle 构建成功，但未找到 APK: $builtApk"
        }
        $apkItem = Get-Item -LiteralPath $builtApk
        if ($apkItem.LastWriteTime -lt $gradleStart.AddSeconds(-3)) {
            if ($gradleText -match 'UP-TO-DATE|FROM-CACHE') {
                Write-Host "[提示] APK 为 Gradle 增量缓存产物（UP-TO-DATE / FROM-CACHE），未重新写入磁盘。"
            } else {
                throw "Gradle 返回成功，但 APK 未在本次构建中刷新（$($apkItem.LastWriteTime)）。"
            }
        }
        Write-Host "Gradle BUILD SUCCESSFUL；产物: $builtApk"
        Write-Host "Gradle 日志: $gradleLog"
    }

    # ---------------------------------------------------------------
    # 3. 计算哈希并复制到 deliverable（只覆盖本任务自己的 APK）
    # ---------------------------------------------------------------
    $builtLen = $apkItem.Length
    $builtHash = Get-Sha256Lower -Path $builtApk
    Write-Step "校验并复制 APK -> $DELIVERABLE_NAME"
    Write-Host ("构建产物: {0} bytes  SHA-256 {1}" -f $builtLen, $builtHash)

    if (-not (Test-Path -LiteralPath $deliverDir -PathType Container)) {
        New-Item -ItemType Directory -Force -Path $deliverDir | Out-Null
    }
    $tmpDeliverable = Join-Path $deliverDir ($DELIVERABLE_NAME + '.tmp')
    Copy-Item -LiteralPath $builtApk -Destination $tmpDeliverable -Force
    $tmpHash = Get-Sha256Lower -Path $tmpDeliverable
    if ($tmpHash -ne $builtHash) {
        Remove-Item -LiteralPath $tmpDeliverable -Force -ErrorAction SilentlyContinue
        throw "复制到临时文件后 SHA-256 不一致，已中止覆盖 deliverable。"
    }
    Move-Item -LiteralPath $tmpDeliverable -Destination $deliverable -Force
    $finalItem = Get-Item -LiteralPath $deliverable
    $finalHash = Get-Sha256Lower -Path $deliverable
    if ($finalHash -ne $builtHash -or $finalItem.Length -ne $builtLen) {
        throw "deliverable 校验失败: $deliverable"
    }
    Write-Host ("已复制: {0} bytes  SHA-256 {1}" -f $finalItem.Length, $finalHash)
    Write-Host "交付路径: $deliverable"

    # ---------------------------------------------------------------
    # 4. adb 覆盖安装并启动（-NoInstall 时跳过）
    # ---------------------------------------------------------------
    if ($NoInstall) {
        Write-Step "已指定 -NoInstall：跳过 adb 安装与启动"
    } else {
        Write-Step "通过 adb 覆盖安装并启动"
        $adb = Find-Adb
        if (-not $adb) {
            throw "找不到 adb.exe（已查 ANDROID_HOME / ANDROID_SDK_ROOT / D:\roco-build\sdk\platform-tools / PATH）。可先连接电脑准备 adb，或使用 -NoInstall 只打包。"
        }
        Write-Host "adb: $adb"

        $devRes = Invoke-NativeLogged -Exe $adb -Arguments @('devices')
        if ($devRes.ExitCode -ne 0) {
            throw "adb devices 失败（exit=$($devRes.ExitCode)）。输出: $($devRes.Lines -join ' | ')"
        }
        $ready = @()
        $other = @()
        foreach ($line in $devRes.Lines) {
            $text = ("$line").Trim()
            if (-not $text) { continue }
            if ($text -match '^List of devices attached') { continue }
            if ($text.StartsWith('*')) { continue }
            if ($text -match '^(\S+)\s+device(\s|$)') {
                $ready += $Matches[1]
            } else {
                $other += $text
            }
        }
        if ($other.Count -gt 0) {
            Write-Host "未就绪设备/状态: $($other -join '; ')"
        }
        if ($ready.Count -gt 0) {
            Write-Host "已就绪设备: $($ready -join ', ')"
        }

        $serial = ''
        if (-not [string]::IsNullOrWhiteSpace($Device)) {
            $serial = $Device.Trim()
            if ($ready -notcontains $serial) {
                $hint = if ($ready.Count -gt 0) { "当前已就绪设备: $($ready -join ', ')" } else { '当前没有已就绪设备' }
                throw "指定的设备 '$serial' 未连接、未授权或不在线（$hint）。"
            }
        } else {
            if ($ready.Count -eq 0) {
                throw "未检测到可用 adb 设备（请确认手机已连接并授权 USB 调试）。可加 -NoInstall 只打包，不安装。"
            }
            if ($ready.Count -gt 1) {
                throw "检测到多个 adb 设备: $($ready -join ', ')。请加 -Device <serial> 指定目标，例如 -Device $($ready[0])"
            }
            $serial = $ready[0]
        }
        Write-Host "目标设备: $serial"

        $install = Invoke-NativeLogged -Exe $adb -Arguments @('-s', $serial, 'install', '-r', $deliverable)
        $installText = ($install.Lines -join "`n")
        if ($install.ExitCode -ne 0 -or $installText -notmatch '(?m)^\s*Success\s*$') {
            throw "adb install -r 失败（exit=$($install.ExitCode)）。输出: $($install.Lines -join ' | ')"
        }
        Write-Host "adb install 结果: Success（exit=0）"

        if ($NoLaunch) {
            Write-Host "已指定 -NoLaunch：跳过启动。"
        } else {
            $stopRes = Invoke-NativeLogged -Exe $adb -Arguments @('-s', $serial, 'shell', 'am', 'force-stop', $PACKAGE)
            if ($stopRes.ExitCode -ne 0) {
                throw "am force-stop 失败（exit=$($stopRes.ExitCode)）。输出: $($stopRes.Lines -join ' | ')"
            }
            $startRes = Invoke-NativeLogged -Exe $adb -Arguments @('-s', $serial, 'shell', 'am', 'start', '-W', '-n', "$PACKAGE/$ACTIVITY")
            $startText = ($startRes.Lines -join "`n")
            if ($startRes.ExitCode -ne 0 -or $startText -notmatch '(?m)^\s*Status:\s*ok\s*$') {
                throw "am start 未返回 Status: ok（exit=$($startRes.ExitCode)）。输出: $($startRes.Lines -join ' | ')"
            }
            Write-Host "启动成功: Status: ok（$PACKAGE/$ACTIVITY）"
        }
    }

    Write-Step "完成"
    Write-Host ("APK     : {0}" -f $deliverable)
    Write-Host ("大小    : {0} bytes" -f $finalItem.Length)
    Write-Host ("SHA-256 : {0}" -f $finalHash)
    if (-not $NoInstall) {
        $mode = if ($NoLaunch) { "已覆盖安装到 $serial（未启动）" } else { "已覆盖安装并启动于 $serial（Status: ok）" }
        Write-Host ("设备    : {0}" -f $mode)
    } else {
        Write-Host "设备    : 未安装（-NoInstall）"
    }
} catch {
    Write-Host ""
    Write-Host ("[失败] " + $_.Exception.Message) -ForegroundColor Red
    Write-Host "已完成的前序步骤产物保留在磁盘上；可修复后重跑本脚本。"
    $script:ExitCode = 1
}
exit $script:ExitCode
