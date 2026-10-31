# Restart one WhaleVoice background program. The DSH plugin relaunches both within 30 s of their exit,
# so "restart" means: kill the process tree, then wait for it to come back.
#   voice -> whale_voice_daemon.py (port 7865; also restarts the WSL voice model if it is down)
#   call  -> call/call_watch.py (incoming and outgoing calls)
param([Parameter(Mandatory = $true)][ValidateSet('voice', 'call')][string]$Component)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$whale = if ($env:WHALE_HOME) { $env:WHALE_HOME } else { Join-Path $env:USERPROFILE 'WhaleVoice' }
$pattern = if ($Component -eq 'voice') { 'whale_voice_daemon\.py' } else { 'call_watch\.py' }
if (-not (Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue)) { throw 'DSH 没有运行，这个程序由 DSH 启动。请先一键启动。' }

$procs = @(Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -match $pattern })
Write-Output ("找到 {0} 个进程，正在结束…" -f $procs.Count)
# taskkill complains on stderr when the tree is already gone (the launcher dies with its child); that is not an error here.
$ErrorActionPreference = 'Continue'
foreach ($p in $procs) { & cmd.exe /c "taskkill /PID $($p.ProcessId) /T /F >nul 2>&1" }
$ErrorActionPreference = 'Stop'

if ($Component -eq 'voice') {
    $token = (Get-Content -LiteralPath (Join-Path $whale 'daemon-token.txt') -Raw).Trim()
    for ($i = 1; $i -le 120; $i++) {
        Start-Sleep -Seconds 1
        try {
            $health = Invoke-RestMethod 'http://127.0.0.1:7865/health' -Headers @{Authorization = 'Bearer ' + $token} -TimeoutSec 2
            if ($health.ok) { Write-Output ("语音服务 {0} 秒后恢复" -f $i); exit 0 }
        } catch {}
    }
    throw '语音服务没有在 2 分钟内恢复。看一下日志里的「语音服务」。'
} else {
    $log = Join-Path $whale 'call\calls.log'
    $before = if (Test-Path $log) { (Get-Item $log).Length } else { 0 }
    for ($i = 1; $i -le 120; $i++) {
        Start-Sleep -Seconds 1
        if ((Test-Path $log) -and (Get-Item $log).Length -gt $before) {
            $fresh = Get-Content -LiteralPath $log -Tail 5 -Encoding UTF8
            if ($fresh -match 'watcher ready') { Write-Output ("来电监听 {0} 秒后恢复" -f $i); exit 0 }
        }
    }
    throw '来电监听没有在 2 分钟内恢复。看一下日志里的「通话」。'
}
