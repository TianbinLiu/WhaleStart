# Shut the whole bot down: WeChatAgent services, then DSH (which takes the voice daemon and call watcher
# with it), then the matching WeChat client and the WSL voice model. The user's own WeChat is never touched.
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$root = Split-Path -Parent $PSScriptRoot
$config = Get-Content -LiteralPath (Join-Path $root 'config\wechatagent.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$botExe = if ([IO.Path]::IsPathRooted($config.hook.wechatExecutable)) { [IO.Path]::GetFullPath($config.hook.wechatExecutable) } else { [IO.Path]::GetFullPath((Join-Path $root $config.hook.wechatExecutable)) }
function Step($text) { Write-Output ('==> ' + $text) }

Step '停止 WeChatAgent 服务'
& (Join-Path $PSScriptRoot 'manage.ps1') -Action stop
Write-Output ('manage.ps1 stop -> ' + $LASTEXITCODE)

Step '关闭 DSH'
$procs = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue)
foreach ($p in $procs) { try { $p.CloseMainWindow() | Out-Null } catch {} }
if ($procs.Count) { Start-Sleep -Seconds 6 }
foreach ($p in @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue)) { try { Stop-Process -Id $p.Id -Force -ErrorAction Stop } catch {} }
Write-Output ('DSH 进程剩余: ' + @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue).Count)

Step '关闭语音和通话的后台程序'
foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -match 'whale_voice_daemon\.py|call_watch\.py|sing_song\.py|voice_bubble\.py' })) {
    try { & taskkill /PID $p.ProcessId /T /F *> $null } catch {}
}
try { & wsl.exe -d Ubuntu-24.04 -- pkill -f feiyu_daemon.py *> $null } catch {}

Step '关闭机器人的微信'
foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='Weixin.exe'" | Where-Object { $_.ExecutablePath -eq $botExe -and $_.CommandLine -notmatch '--type=|--crashpad-handler' })) {
    try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch {}
}
Start-Sleep -Seconds 2
Write-Output ('机器人微信进程剩余: ' + @(Get-CimInstance Win32_Process -Filter "Name='Weixin.exe'" | Where-Object { $_.ExecutablePath -eq $botExe }).Count)
Step '已全部关闭'
exit 0
