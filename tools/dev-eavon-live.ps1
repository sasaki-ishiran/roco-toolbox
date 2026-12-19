<#
.SYNOPSIS
  eavon 局域网开发模式：电脑起 Vite dev server，手机连同一个 Wi-Fi 直接加载并热更新（日常不需要 USB 线）。

.DESCRIPTION
  原理：
  - 手机装一次「小布助手·eavon dev」（独立包名 com.localdatatool.toolbox.eavon.dev，和发布版
    小布助手·eavon、纯本地版可共存，不会覆盖发布包）。这个 dev 包的默认页面地址在构建时写成
    http://<电脑局域网IP>:<端口>（本脚本自动探测并填进 -PeavonDevUrl）。
  - 本脚本随后在电脑上启动 Vite dev server（监听 0.0.0.0:<端口>）。手机上打开 dev 包，WebView 直接
    加载电脑的 Vite 页面；改 src/ 保存即 HMR 热更新 / 刷新。
  - 电脑局域网 IP 变了或 dev APK 不存在时，脚本会自动重建 dev 包（同一把 eavon keystore 签名），
    需要时重新安装一次（-InstallDev，或手动把 deliverables\xiaobu-eavon-dev.apk 传到手机安装）。
  - 发布 / 离线仍用 tools\sync-eavon-apk.ps1 重打包；dev 包与发布包产物完全分开：
    发布产物 deliverables\xiaobu-eavon-1.6.4.apk 不会被本脚本读写。

  用法（在仓库任意目录都可以）：
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-eavon-live.ps1
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-eavon-live.ps1 -LanIp 192.168.31.190 -Port 5173
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-eavon-live.ps1 -RebuildDev
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-eavon-live.ps1 -InstallDev   # 可选：adb 在线时覆盖安装并启动一次
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-eavon-live.ps1 -NoStart     # 只准备 APK，不启动 Vite
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\dev-eavon-live.ps1 -Stop        # 清理上次残留的 Vite（窗口被强关时用）

  退出：前台等待时按 Ctrl+C，会停掉它启动的 Vite 进程并删除 PID 记录。
  限制：开发模式 /api 没有本地后端（登录、云同步等联网功能不可用，属正常）；核心本地功能可用。
        手机与电脑必须在同一局域网（同一 Wi-Fi / 路由器，未开 AP 隔离），Windows 防火墙需放行 node 的入站 TCP。
#>
param(
    [string]$LanIp = '',       # 电脑局域网 IP；不传则自动探测默认路由所在的物理网卡
    [int]$Port = 5173,         # Vite dev server 端口
    [string]$Device = '',      # 需要 adb 安装/启动时指定设备 serial
    [switch]$RebuildDev,       # 强制重建 dev APK
    [switch]$InstallDev,       # 用 adb 安装并启动 dev APK（可选；日常不需要 USB）
    [switch]$NoStart,          # 不启动 Vite，只准备 dev APK / 可选安装
    [switch]$Stop,             # 停止上次脚本记录的 Vite 进程并退出
    [switch]$RequestLog        # Vite 日志里逐条打印 HTTP 请求（DEBUG=vite:time），排查手机是否连上时有用
)

$ErrorActionPreference = 'Continue'
try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch { }

$PACKAGE = 'com.localdatatool.toolbox.eavon.dev'
$RELEASE_PACKAGE = 'com.localdatatool.toolbox.eavon'
$ACTIVITY = 'com.localdatatool.toolbox.MainActivity'
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$androidDir = Join-Path $repoRoot 'android-shell'
$stateDir = Join-Path $repoRoot '.dsh-tmp\eavon-live'
$deliverDir = Join-Path $repoRoot 'deliverables'
$devDeliverable = Join-Path $deliverDir 'xiaobu-eavon-dev.apk'
$stampFile = Join-Path $stateDir 'dev-apk.json'
$viteBin = Join-Path $repoRoot 'node_modules\vite\bin\vite.js'
$devViteConfig = Join-Path $repoRoot 'tools\dev-eavon-vite.config.ts'
$script:ActiveViteId = 0

function Write-Step {
    param([string]$Message)
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Get-Sha256Lower {
    param([string]$Path)
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-PidFile {
    param([int]$AtPort)
    return (Join-Path $stateDir ("vite-{0}.pid.json" -f $AtPort))
}

# 查找 adb：ANDROID_HOME -> ANDROID_SDK_ROOT -> D:\roco-build\sdk -> PATH（与 sync-eavon-apk.ps1 同一思路）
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

# ---------------------------------------------------------------------------
# 局域网 IP 探测：默认路由所在、私网地址、优先非虚拟网卡（避开 Radmin / Hyper-V / WSL / VPN 等），按 metric 排序
# ---------------------------------------------------------------------------
$script:VirtualAdapterPattern = 'vEthernet|Hyper-V|WSL|Default Switch|VirtualBox|VMware|VMnet|Radmin|ZeroTier|Tailscale|WireGuard|TAP|TUN|OpenVPN|Loopback|Npcap|Bluetooth|Docker|Meta|Mihomo|Clash|Sing-box|Wireguard'
function Get-LanIPv4 {
    $routes = @(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
        Where-Object { $_.NextHop -and $_.NextHop -ne '0.0.0.0' })
    $addrs = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.AddressState -eq 'Preferred' -and $_.IPAddress -notmatch '^(127\.|169\.254\.)' })
    $candidates = @()
    foreach ($r in $routes) {
        $a = $addrs | Where-Object { $_.InterfaceIndex -eq $r.InterfaceIndex } | Select-Object -First 1
        if (-not $a) { continue }
        if ($a.IPAddress -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)') { continue }
        $alias = [string]$a.InterfaceAlias
        $metric = [int]$r.RouteMetric + [int]$r.InterfaceMetric
        $candidates += [pscustomobject]@{
            IP = [string]$a.IPAddress
            Alias = $alias
            NextHop = [string]$r.NextHop
            Metric = $metric
            Virtual = [bool]($alias -match $script:VirtualAdapterPattern)
        }
    }
    $picked = @($candidates | Where-Object { -not $_.Virtual } | Sort-Object Metric | Select-Object -First 1)
    if ($picked.Count -eq 0) {
        $picked = @($candidates | Sort-Object Metric | Select-Object -First 1)
    }
    if ($picked.Count -gt 0) { return $picked[0] }
    return $null
}

function Test-IsIPv4 {
    param([string]$Text)
    return ($Text -match '^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$')
}

# ---------------------------------------------------------------------------
# HTTP 探测（不走系统代理，PS 5.1 可用）
# ---------------------------------------------------------------------------
function Get-HttpText {
    param([string]$Url, [int]$TimeoutMs = 3000)
    try {
        $req = [System.Net.HttpWebRequest]::Create($Url)
        $req.Method = 'GET'
        $req.Proxy = $null
        $req.Timeout = $TimeoutMs
        $req.ReadWriteTimeout = $TimeoutMs
        $req.KeepAlive = $false
        $req.UserAgent = 'eavon-dev-live-preflight'
        $resp = $req.GetResponse()
        try {
            $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
            $text = $reader.ReadToEnd()
            $reader.Close()
            return [pscustomobject]@{ Ok = $true; Status = [int]$resp.StatusCode; Body = $text; Error = '' }
        } finally {
            $resp.Close()
        }
    } catch [System.Net.WebException] {
        $ex = $_.Exception
        $status = 0
        if ($ex.Response) {
            try { $status = [int]$ex.Response.StatusCode } catch { }
            try { $ex.Response.Close() } catch { }
        }
        return [pscustomobject]@{ Ok = $false; Status = $status; Body = ''; Error = $ex.Message }
    } catch {
        return [pscustomobject]@{ Ok = $false; Status = 0; Body = ''; Error = $_.Exception.Message }
    }
}

# ---------------------------------------------------------------------------
# Vite 进程管理
# ---------------------------------------------------------------------------
function Get-NodeExe {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $cmd) { $cmd = Get-Command node -ErrorAction SilentlyContinue }
    if (-not $cmd -or -not $cmd.Source) { throw 'PATH 中找不到 node.exe，请先安装 Node.js 22+。' }
    return $cmd.Source
}

function Get-ProcessCommandLine {
    param([int]$TargetId)
    try {
        $cim = Get-CimInstance Win32_Process -Filter "ProcessId = $TargetId" -ErrorAction Stop
        if ($cim) { return [string]$cim.CommandLine }
    } catch { }
    return ''
}

# 只认「本仓库的 vite.js」启动的进程，避免 PID 被系统复用后误杀无关程序
function Test-IsOurVite {
    param([int]$TargetId)
    $cmdLine = Get-ProcessCommandLine $TargetId
    if ([string]::IsNullOrWhiteSpace($cmdLine)) { return $false }
    if ($cmdLine.IndexOf($viteBin, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true }
    return [bool]($cmdLine -match 'node_modules[\\/]vite[\\/]bin[\\/]vite[.]js')
}

function Stop-ProcessTreeSafe {
    param([int]$TargetId)
    if ($TargetId -le 0) { return }
    $proc = Get-Process -Id $TargetId -ErrorAction SilentlyContinue
    if (-not $proc) { return }
    try { & taskkill.exe /PID $TargetId /T /F 2>&1 | Out-Null } catch { }
    Start-Sleep -Milliseconds 400
    try {
        $proc.Refresh()
        if (-not $proc.HasExited) { Stop-Process -Id $TargetId -Force -ErrorAction SilentlyContinue }
    } catch { }
}

function Stop-SavedVite {
    param([int]$AtPort, [switch]$Quiet)
    $pf = Get-PidFile -AtPort $AtPort
    if (-not (Test-Path -LiteralPath $pf -PathType Leaf)) {
        if (-not $Quiet) { Write-Host "没有找到端口 $AtPort 的 PID 记录（$pf），无需清理。" }
        return $false
    }
    $info = $null
    try { $info = Get-Content -LiteralPath $pf -Raw -Encoding UTF8 | ConvertFrom-Json } catch { }
    $stopped = $false
    if ($info -and $info.pid) {
        $target = [int]$info.pid
        if (Test-IsOurVite $target) {
            if (-not $Quiet) { Write-Host "停止 Vite 开发服务器（PID $target，端口 $AtPort）..." -ForegroundColor Yellow }
            Stop-ProcessTreeSafe $target
            $stopped = $true
        } else {
            if (-not $Quiet) { Write-Host "PID $target 已退出或不是本仓库的 vite 进程，只清理 PID 记录。" }
        }
    }
    Remove-Item -LiteralPath $pf -Force -ErrorAction SilentlyContinue
    return $stopped
}

function Set-VitePidFile {
    param($Started, [string]$Url)
    $data = [ordered]@{
        pid = [int]$Started.Process.Id
        port = $Port
        url = $Url
        mode = $Started.Mode
        node = (Get-NodeExe)
        startedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
        outLog = $Started.OutLog
        errLog = $Started.ErrLog
    }
    [System.IO.File]::WriteAllText((Get-PidFile -AtPort $Port), ($data | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
}

function Get-LogTail {
    param([string[]]$Paths, [int]$Lines = 12)
    $out = @()
    foreach ($p in $Paths) {
        if ($p -and (Test-Path -LiteralPath $p -PathType Leaf)) {
            $tail = @(Get-Content -LiteralPath $p -Tail $Lines -ErrorAction SilentlyContinue | ForEach-Object { "$_" })
            if ($tail.Count -gt 0) {
                $out += ("--- {0} ---" -f (Split-Path -Leaf $p))
                $out += $tail
            }
        }
    }
    return $out
}

function Start-Vite {
    param([string]$Mode)  # plain | relay
    if (-not (Test-Path -LiteralPath $viteBin -PathType Leaf)) {
        throw "缺少 $viteBin，请先在仓库根目录执行 npm install（或 pnpm install）。"
    }
    $nodeExe = Get-NodeExe
    $relayDir = if (-not [string]::IsNullOrWhiteSpace($env:EAVON_ESBUILD_RELAY_DIR)) { $env:EAVON_ESBUILD_RELAY_DIR } else { Join-Path $repoRoot '.dsh-tmp\eavon-relay' }
    $relayPatch = Join-Path $relayDir 'esbuild-relay-patch.cjs'
    if ($Mode -eq 'relay') {
        if (-not (Test-Path -LiteralPath $relayPatch -PathType Leaf)) { throw "找不到 esbuild relay 补丁：$relayPatch" }
        $env:EAVON_ESBUILD_RELAY_DIR = $relayDir
        if ([string]::IsNullOrWhiteSpace($env:EAVON_JAVA_EXE)) {
            $javaCandidates = @()
            if (-not [string]::IsNullOrWhiteSpace($env:JAVA_HOME)) { $javaCandidates += (Join-Path $env:JAVA_HOME 'bin\java.exe') }
            $javaCandidates += 'C:\Program Files\Microsoft\jdk-21.0.8.9-hotspot\bin\java.exe'
            foreach ($jc in $javaCandidates) {
                if (Test-Path -LiteralPath $jc -PathType Leaf) { $env:EAVON_JAVA_EXE = $jc; break }
            }
        }
        $env:ESBUILD_WORKER_THREADS = '0'
    }
    # 开发模式保持同源 /api 行为：明确不注入 VITE_API_BASE
    Remove-Item Env:VITE_API_BASE -ErrorAction SilentlyContinue

    $outLog = Join-Path $stateDir ("vite-{0}-{1}.out.log" -f $Port, $Mode)
    $errLog = Join-Path $stateDir ("vite-{0}-{1}.err.log" -f $Port, $Mode)
    foreach ($f in @($outLog, $errLog)) {
        if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
    }

    if (-not (Test-Path -LiteralPath $devViteConfig -PathType Leaf)) { throw "缺少 dev 专用 Vite 配置：$devViteConfig" }
    $argList = @()
    if ($Mode -eq 'relay') { $argList += @('-r', $relayPatch) }
    # --config：只把应用入口 index.html 当依赖扫描入口（见 tools/dev-eavon-vite.config.ts 注释），
    # 避免仓库里原型/预览 HTML 的试验性 import 把手机 dev server 拖垮；其余配置沿用根目录 vite.config.ts。
    $argList += @($viteBin, '--config', $devViteConfig, '--host', '0.0.0.0', '--port', "$Port", '--strictPort')
    $argList = @($argList | ForEach-Object { if ("$_" -match '\s') { '"' + ("$_" -replace '"', '\"') + '"' } else { "$_" } })

    $prevDebug = $env:DEBUG
    $changedDebug = $false
    if ($RequestLog) {
        $env:DEBUG = if ($prevDebug) { "$prevDebug,vite:time" } else { 'vite:time' }
        $changedDebug = $true
    }
    try {
        $proc = Start-Process -FilePath $nodeExe -ArgumentList $argList -WorkingDirectory $repoRoot `
            -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru -WindowStyle Hidden
    } finally {
        if ($changedDebug) {
            if ($null -eq $prevDebug) { Remove-Item Env:DEBUG -ErrorAction SilentlyContinue } else { $env:DEBUG = $prevDebug }
        }
    }
    return [pscustomobject]@{ Process = $proc; OutLog = $outLog; ErrLog = $errLog; Mode = $Mode }
}

# 就绪判定：根页面必须是 Vite dev index（含 /@vite/client），并且 /src/main.tsx 能被转换（会触发 esbuild）。
function Wait-ViteReady {
    param($Started, [int]$TimeoutSec = 30)
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    $lastReason = '未收到响应'
    while ((Get-Date) -lt $deadline) {
        try { $Started.Process.Refresh() } catch { }
        if ($Started.Process.HasExited) {
            return [pscustomobject]@{ Ready = $false; Reason = "Vite 进程提前退出（exit=$($Started.Process.ExitCode)）" }
        }
        $root = Get-HttpText -Url ("http://127.0.0.1:{0}/" -f $Port) -TimeoutMs 1500
        if ($root.Ok -and ($root.Body -match '/@vite/client')) {
            $mod = Get-HttpText -Url ("http://127.0.0.1:{0}/src/main.tsx" -f $Port) -TimeoutMs 15000
            if ($mod.Ok -and $mod.Status -eq 200 -and $mod.Body.Length -gt 50 -and ($mod.Body -notmatch 'Failed to scan for dependencies')) {
                return [pscustomobject]@{ Ready = $true; Reason = ''; Index = $root.Body; ModuleStatus = $mod.Status }
            }
            $detail = if ($mod.Error) { $mod.Error } else { "HTTP $($mod.Status)" }
            $lastReason = "index 已就绪，但 /src/main.tsx 转换失败（$detail）"
        } else {
            $lastReason = if ($root.Error) { $root.Error } else { "HTTP $($root.Status)（不是 Vite dev index）" }
        }
        Start-Sleep -Milliseconds 400
    }
    return [pscustomobject]@{ Ready = $false; Reason = "等待 $TimeoutSec 秒仍未就绪：$lastReason" }
}

function Start-ViteWithFallback {
    $relayDir = if (-not [string]::IsNullOrWhiteSpace($env:EAVON_ESBUILD_RELAY_DIR)) { $env:EAVON_ESBUILD_RELAY_DIR } else { Join-Path $repoRoot '.dsh-tmp\eavon-relay' }
    $relayPatch = Join-Path $relayDir 'esbuild-relay-patch.cjs'

    Write-Step "启动 Vite dev server（监听 0.0.0.0:$Port，不设置 VITE_API_BASE）"
    $first = Start-Vite -Mode 'plain'
    $ready = Wait-ViteReady -Started $first -TimeoutSec 30
    if ($ready.Ready) {
        Write-Host "Vite 已就绪（普通方式，PID $($first.Process.Id)）。日志：$($first.OutLog) / $($first.ErrLog)"
        return $first
    }
    Write-Host "[提示] 普通方式启动 Vite 失败：$($ready.Reason)" -ForegroundColor Yellow
    foreach ($l in @(Get-LogTail -Paths @($first.ErrLog, $first.OutLog) -Lines 10)) { Write-Host "    $l" }
    Stop-ProcessTreeSafe ([int]$first.Process.Id)

    if (-not (Test-Path -LiteralPath $relayPatch -PathType Leaf)) {
        throw "Vite dev server 启动失败：$($ready.Reason)。日志：$($first.OutLog) / $($first.ErrLog)（未检测到 esbuild relay 补丁，不做回退）"
    }
    Write-Host "[提示] 检测到 esbuild relay 补丁，自动带补丁重试：$relayPatch" -ForegroundColor Yellow
    $second = Start-Vite -Mode 'relay'
    $ready2 = Wait-ViteReady -Started $second -TimeoutSec 45
    if ($ready2.Ready) {
        Write-Host "Vite 已就绪（经 esbuild relay 回退，PID $($second.Process.Id)）。日志：$($second.OutLog) / $($second.ErrLog)"
        return $second
    }
    $tail = @(Get-LogTail -Paths @($second.ErrLog, $second.OutLog) -Lines 12)
    Stop-ProcessTreeSafe ([int]$second.Process.Id)
    throw ("Vite dev server（带 esbuild relay）仍未就绪：{0}。日志：{1} / {2}`n{3}" -f $ready2.Reason, $second.OutLog, $second.ErrLog, ($tail -join "`n"))
}

# ---------------------------------------------------------------------------
# dev APK：存在、IP/端口没变就复用；否则自动重建（独立 flavor dev，不碰发布构建产物）
# ---------------------------------------------------------------------------
function Get-DevStamp {
    if (-not (Test-Path -LiteralPath $stampFile -PathType Leaf)) { return $null }
    try { return (Get-Content -LiteralPath $stampFile -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { return $null }
}

function Build-DevApk {
    param([string]$Url, [string]$Ip)
    $gradlew = Join-Path $androidDir 'gradlew.bat'
    if (-not (Test-Path -LiteralPath $gradlew -PathType Leaf)) { throw "找不到 $gradlew，无法构建 dev APK。" }
    if (-not (Test-Path -LiteralPath $deliverDir -PathType Container)) { New-Item -ItemType Directory -Force -Path $deliverDir | Out-Null }

    Write-Step "构建 eavon 局域网开发包（-PeavonDev=true -PeavonDevUrl=$Url）"
    # 环境沿用 sync-eavon-apk.ps1：沙箱缓存副本优先，否则用户环境 / D:\roco-build 回落
    $sandboxGradle = Join-Path $repoRoot '.dsh-tmp\eavon-gradle-home'
    if (Test-Path -LiteralPath $sandboxGradle -PathType Container) {
        $env:GRADLE_USER_HOME = $sandboxGradle
    } elseif ([string]::IsNullOrWhiteSpace($env:GRADLE_USER_HOME)) {
        if (Test-Path -LiteralPath 'D:\roco-build\gradle-home' -PathType Container) { $env:GRADLE_USER_HOME = 'D:\roco-build\gradle-home' }
    }
    $sandboxAndroid = Join-Path $repoRoot '.dsh-tmp\eavon-android-home'
    if (Test-Path -LiteralPath $sandboxAndroid -PathType Container) { $env:ANDROID_USER_HOME = $sandboxAndroid }
    $javaOk = $false
    if (-not [string]::IsNullOrWhiteSpace($env:JAVA_HOME)) {
        if (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin\java.exe') -PathType Leaf) { $javaOk = $true }
    }
    if (-not $javaOk) {
        foreach ($jdk in @('C:\Program Files\Microsoft\jdk-21.0.8.9-hotspot', 'D:\roco-build\tools\jdk21')) {
            if (Test-Path -LiteralPath (Join-Path $jdk 'bin\java.exe') -PathType Leaf) { $env:JAVA_HOME = $jdk; $javaOk = $true; break }
        }
    }
    Write-Host "JAVA_HOME        = $(if ($env:JAVA_HOME) { $env:JAVA_HOME } else { '(未设置，使用 PATH 中 java)' })"
    Write-Host "GRADLE_USER_HOME = $(if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { '(默认 ~/.gradle)' })"
    Write-Host "dev 页面地址     = $Url（写进 dev APK 的默认站；dev 与发布版使用同一把 eavon keystore 签名，包名不同）"

    $logFile = Join-Path $stateDir 'gradle-dev-build.log'
    $gargs = @('--no-daemon', '--console=plain', '--offline', '-PeavonDev=true', "-PeavonDevUrl=$Url", 'assembleDevRelease')
    $lines = New-Object 'System.Collections.Generic.List[string]'
    $startedAt = Get-Date
    Push-Location -LiteralPath $androidDir
    try {
        & $gradlew @gargs 2>&1 | ForEach-Object {
            if ($_ -is [System.Management.Automation.ErrorRecord]) {
                $line = $_.Exception.Message
            } else {
                $line = "$_"
            }
            $lines.Add($line)
        }
        $code = $LASTEXITCODE
    } finally {
        Pop-Location
    }
    [System.IO.File]::WriteAllLines($logFile, $lines, (New-Object System.Text.UTF8Encoding($false)))
    $text = $lines -join "`n"
    if ($code -ne 0 -or $text -notmatch '(?m)^BUILD SUCCESSFUL') {
        Write-Host "---- Gradle 失败输出（最后 25 行，完整日志：$logFile）----" -ForegroundColor Red
        foreach ($l in @($lines | Select-Object -Last 25)) { Write-Host $l }
        Write-Host "---------------------------------------------------------" -ForegroundColor Red
        throw "dev APK 构建失败（exit=$code）。完整日志：$logFile"
    }
    $builtApk = Join-Path $androidDir 'app\build\outputs\apk\dev\release\app-dev-release.apk'
    if (-not (Test-Path -LiteralPath $builtApk -PathType Leaf)) { throw "Gradle 成功，但找不到 dev 产物：$builtApk" }
    $builtItem = Get-Item -LiteralPath $builtApk
    if ($builtItem.LastWriteTime -lt $startedAt.AddSeconds(-3) -and $text -notmatch 'UP-TO-DATE|FROM-CACHE') {
        throw "Gradle 返回成功，但 dev APK 未在本次构建中刷新（$($builtItem.LastWriteTime)）。"
    }
    foreach ($mark in @('壳不变量校验通过', '通道校验', '[签名校验]')) {
        $hit = @($lines | Where-Object { $_ -like "*$mark*" } | Select-Object -Last 1)
        if ($hit.Count -gt 0) { Write-Host ("  " + $hit[0]) }
    }

    $builtHash = Get-Sha256Lower -Path $builtApk
    $tmp = $devDeliverable + '.tmp'
    Copy-Item -LiteralPath $builtApk -Destination $tmp -Force
    if ((Get-Sha256Lower -Path $tmp) -ne $builtHash) {
        Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
        throw '复制到临时文件后 SHA-256 不一致，已中止覆盖 dev APK。'
    }
    Move-Item -LiteralPath $tmp -Destination $devDeliverable -Force
    $finalItem = Get-Item -LiteralPath $devDeliverable
    $finalHash = Get-Sha256Lower -Path $devDeliverable
    if ($finalHash -ne $builtHash -or $finalItem.Length -ne $builtItem.Length) { throw "dev APK 复制校验失败：$devDeliverable" }
    $stamp = [ordered]@{
        package = $PACKAGE
        url = $Url
        lanIp = $Ip
        port = $Port
        sha256 = $finalHash
        size = $finalItem.Length
        builtAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
        gradleLog = $logFile
    }
    [System.IO.File]::WriteAllText($stampFile, ($stamp | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
    Write-Host ("dev APK 已生成：{0}（{1} bytes）" -f $devDeliverable, $finalItem.Length)
    Write-Host ("SHA-256：{0}" -f $finalHash)
    Write-Host "Gradle 日志：$logFile"
}

function Install-DevApk {
    Write-Step "通过 adb 安装并启动 dev APK（可选步骤）"
    $adb = Find-Adb
    if (-not $adb) {
        throw '找不到 adb.exe（已查 ANDROID_HOME / ANDROID_SDK_ROOT / D:\roco-build\sdk\platform-tools / PATH）。可去掉 -InstallDev 运行，再手动把 deliverables\xiaobu-eavon-dev.apk 传到手机安装。'
    }
    $devOut = @(& $adb devices 2>&1 | ForEach-Object { "$_" })
    $ready = @()
    foreach ($rawLine in $devOut) {
        $line = $rawLine.Trim()
        if (-not $line) { continue }
        if ($line -match '^List of devices attached') { continue }
        if ($line.StartsWith('*')) { continue }
        if ($line -match '^(\S+)\s+device(\s|$)') { $ready += $Matches[1] }
    }
    if ($ready.Count -eq 0) {
        throw '未检测到可用的 adb 设备（需要 USB 调试授权）。可去掉 -InstallDev 运行，再手动安装 deliverables\xiaobu-eavon-dev.apk。'
    }
    $serial = ''
    if (-not [string]::IsNullOrWhiteSpace($Device)) {
        $serial = $Device.Trim()
        if ($ready -notcontains $serial) { throw "指定的设备 '$serial' 不在线。当前已就绪：$($ready -join ', ')" }
    } else {
        if ($ready.Count -gt 1) { throw "检测到多个 adb 设备：$($ready -join ', ')。请加 -Device <serial> 指定目标。" }
        $serial = $ready[0]
    }
    Write-Host "目标设备：$serial"
    $instOut = @(& $adb -s $serial install -r $devDeliverable 2>&1 | ForEach-Object { "$_" })
    $instText = $instOut -join "`n"
    if ($LASTEXITCODE -ne 0 -or $instText -notmatch '(?m)^\s*Success\s*$') {
        throw "adb install -r 失败（exit=$LASTEXITCODE）。输出：$($instOut -join ' | ')"
    }
    Write-Host 'adb install -r：Success（保留 dev 包原有数据；发布版/纯本地版完全不动）'
    & $adb -s $serial shell am force-stop $PACKAGE 2>&1 | Out-Null
    $startOut = @(& $adb -s $serial shell am start -W -n "$PACKAGE/$ACTIVITY" 2>&1 | ForEach-Object { "$_" })
    $startText = $startOut -join "`n"
    if ($startText -match '(?m)^\s*Status:\s*ok\s*$') {
        Write-Host "已启动 dev 包：$PACKAGE/$ACTIVITY（Status: ok）"
    } else {
        Write-Host "[警告] dev APK 已安装，但自动启动未返回 Status: ok：$($startOut -join ' | ')" -ForegroundColor Yellow
    }
}

# ===========================================================================
# 主流程
# ===========================================================================
if ($Stop) {
    Write-Host "清理端口 $Port 上由本脚本启动的 Vite 开发服务器..."
    Stop-SavedVite -AtPort $Port | Out-Null
    Write-Host '完成。'
    exit 0
}

if ($Port -lt 1 -or $Port -gt 65535) { throw "端口不合法：$Port" }
if (-not (Test-Path -LiteralPath $stateDir -PathType Container)) { New-Item -ItemType Directory -Force -Path $stateDir | Out-Null }

Write-Host "仓库根目录: $repoRoot"
Write-Host "dev 包     : $PACKAGE（小布助手·eavon dev）"
Write-Host "发布包     : deliverables\xiaobu-eavon-1.6.4.apk（本脚本不改动）"

# 1) 探测局域网 IP
if ([string]::IsNullOrWhiteSpace($LanIp)) {
    $detected = Get-LanIPv4
    if (-not $detected) {
        throw '没有自动探测到可用的局域网 IPv4 地址。请确认电脑已连 Wi-Fi/有线，或用 -LanIp <电脑局域网IP> 手动指定。'
    }
    $LanIp = $detected.IP
    Write-Host ("自动探测局域网 IP：{0}（网卡 {1}，默认网关 {2}，metric {3}）" -f $detected.IP, $detected.Alias, $detected.NextHop, $detected.Metric)
} else {
    $LanIp = $LanIp.Trim()
    if (-not (Test-IsIPv4 $LanIp)) { throw "-LanIp 不是合法的 IPv4 地址：$LanIp" }
    if ($LanIp -match '^127\.') { throw '-LanIp 不能是回环地址 127.x（手机访问不到电脑的 127.0.0.1）。' }
    Write-Host "使用指定局域网 IP：$LanIp（-LanIp）"
}
$url = "http://{0}:{1}" -f $LanIp, $Port
Write-Host "手机将访问  : $url/"

# 2) 准备 dev APK（缺失 / IP 或端口变了 / -RebuildDev 时重建）
$apkOk = $false
$stamp = Get-DevStamp
if (-not $RebuildDev -and (Test-Path -LiteralPath $devDeliverable -PathType Leaf) -and $stamp) {
    if ($stamp.url -eq $url -and $stamp.sha256 -and ((Get-Sha256Lower -Path $devDeliverable) -eq $stamp.sha256)) {
        $apkOk = $true
    }
}
if ($apkOk) {
    Write-Step "复用已有 dev APK（页面地址已是 $url）"
    Write-Host ("路径：{0}（{1} bytes）" -f $devDeliverable, (Get-Item -LiteralPath $devDeliverable).Length)
    Write-Host ("SHA-256：{0}（构建于 {1}）" -f $stamp.sha256, $stamp.builtAt)
} else {
    $reason = if ($RebuildDev) { '指定了 -RebuildDev' } elseif (-not (Test-Path -LiteralPath $devDeliverable -PathType Leaf)) { 'dev APK 不存在' } elseif (-not $stamp) { '没有构建记录（无法确认包内地址）' } else { "局域网地址/端口变化（包内是 $($stamp.url)，当前是 $url）" }
    Write-Host "需要构建 dev APK：$reason"
    Build-DevApk -Url $url -Ip $LanIp
}

if ($InstallDev) {
    Install-DevApk
} else {
    Write-Host "如需现在用 USB 安装/覆盖到手机并启动一次：加 -InstallDev；否则把 deliverables\xiaobu-eavon-dev.apk 传到手机安装即可（只需装一次，之后日常不用连线）。"
}

if ($NoStart) {
    Write-Step "已指定 -NoStart：不启动 Vite"
    Write-Host "手动启动命令（在仓库根目录）：node node_modules\vite\bin\vite.js --host 0.0.0.0 --port $Port --strictPort"
    exit 0
}

# 3) 清理同端口上次可能残留的 Vite（仅限本脚本 PID 记录且命令行确认是本仓库 vite）
if (Test-Path -LiteralPath (Get-PidFile -AtPort $Port) -PathType Leaf) {
    $hadStale = Stop-SavedVite -AtPort $Port -Quiet
    if ($hadStale) { Write-Host "已清理上次残留的 Vite 进程（端口 $Port）。" -ForegroundColor Yellow }
}

# 4) 启动 Vite（普通方式失败且 relay 补丁存在时自动回退）
$started = $null
$script:ActiveViteId = 0
try {
    $started = Start-ViteWithFallback
    $script:ActiveViteId = [int]$started.Process.Id
    Set-VitePidFile -Started $started -Url $url

    # 5) 本机经局域网地址自检（验证监听 0.0.0.0 与防火墙）
    $lanProbe = Get-HttpText -Url ("http://{0}:{1}/" -f $LanIp, $Port) -TimeoutMs 4000
    if ($lanProbe.Ok -and ($lanProbe.Body -match '/@vite/client')) {
        Write-Host "本机经局域网地址访问成功：http://${LanIp}:${Port}/ 返回 Vite dev index（含 /@vite/client）" -ForegroundColor Green
    } else {
        $why = if ($lanProbe.Error) { $lanProbe.Error } else { "HTTP $($lanProbe.Status)" }
        Write-Host "[警告] 本机访问 http://${LanIp}:${Port}/ 失败：$why" -ForegroundColor Yellow
        Write-Host "       常见原因：Windows 防火墙未放行 node.exe / TCP $Port；或电脑当前网络是「公用网络」；或 -LanIp 选错网卡。"
        Write-Host "       管理员 PowerShell 放行一次（按需）："
        Write-Host "         New-NetFirewallRule -DisplayName 'eavon Vite dev TCP $Port' -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private"
        Write-Host "       并在「设置 → 网络和 Internet → Wi-Fi → 当前网络」把网络配置文件改为「专用网络」。"
    }

    # 6) 使用说明
    Write-Host ""
    Write-Host "======================================================================" -ForegroundColor Green
    Write-Host "  手机（和电脑连同一个 Wi-Fi）打开「小布助手·eavon dev」" -ForegroundColor Green
    Write-Host "  页面地址：$url/   （Vite 监听 0.0.0.0:$Port，PID $($started.Process.Id)）" -ForegroundColor Green
    Write-Host "  编辑 src/ 保存即可热更新（HMR）；若手机没反应，下拉刷新或重开 dev 包。" -ForegroundColor Green
    Write-Host "  按 Ctrl+C 退出：会自动停掉本次启动的 Vite；窗口被强关时用同命令加 -Stop 清理。" -ForegroundColor Green
    Write-Host "  Vite 日志：$($started.OutLog)" -ForegroundColor DarkGray
    Write-Host "             $($started.ErrLog)" -ForegroundColor DarkGray
    if ($RequestLog) { Write-Host "  （已开启 -RequestLog：日志会逐条打印请求来源与耗时）" -ForegroundColor DarkGray }
    Write-Host "  限制：开发模式没有本地 /api 后端，登录/云同步等联网功能不可用；离线发布仍用 tools\sync-eavon-apk.ps1。" -ForegroundColor DarkGray
    Write-Host "======================================================================" -ForegroundColor Green

    # 轮询等待（不用 Wait-Process：某些非交互宿主里它会立即返回，导致误杀刚起来的 Vite）。
    # Start-Sleep 可被 Ctrl+C 打断，随后进入 finally 清理。
    $waitStartedAt = Get-Date
    while ($true) {
        try { $started.Process.Refresh() } catch { break }
        if ($started.Process.HasExited) {
            $exitCode = '?'
            try { $exitCode = $started.Process.ExitCode } catch { }
            Write-Host ("Vite 进程已退出（运行 {0:0.0} 秒，exit={1}）。日志：{2} / {3}" -f ((Get-Date) - $waitStartedAt).TotalSeconds, $exitCode, $started.OutLog, $started.ErrLog) -ForegroundColor Yellow
            break
        }
        Start-Sleep -Milliseconds 500
    }
} finally {
    $cleanupId = $script:ActiveViteId
    if ($cleanupId -gt 0 -and (Test-IsOurVite $cleanupId)) {
        Stop-ProcessTreeSafe $cleanupId
    }
    $pf = Get-PidFile -AtPort $Port
    if (Test-Path -LiteralPath $pf -PathType Leaf) { Remove-Item -LiteralPath $pf -Force -ErrorAction SilentlyContinue }
    if ($script:ActiveViteId -gt 0) {
        Write-Host "已停止本次启动的 Vite 进程并清理 PID 记录（手机上的发布版未改动）。" -ForegroundColor Yellow
    }
}
