# Fully restart DSH and bring the services back. Needed after a plugin change: DSH loads plugins at start.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$root = Split-Path -Parent $PSScriptRoot
$config = Get-Content -LiteralPath (Join-Path $root 'config\wechatagent.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$port = [int]$config.ports.dshPlugin
function Step($text) { Write-Output ('==> ' + $text) }
function Test-Port([int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try { $client.Connect('127.0.0.1', $Port); $client.Close(); return $true } catch { try { $client.Close() } catch {}; return $false }
}

Step '停止 WeChatAgent 服务'
try { & (Join-Path $PSScriptRoot 'manage.ps1') -Action stop } catch { Write-Output ('停止服务时出错: ' + $_.Exception.Message) }
Start-Sleep -Seconds 2

Step '关闭 DSH'
$procs = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue)
foreach ($p in $procs) { try { $p.CloseMainWindow() | Out-Null } catch {} }
if ($procs.Count) { Start-Sleep -Seconds 6 }
foreach ($p in @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue)) { try { Stop-Process -Id $p.Id -Force -ErrorAction Stop } catch {} }
foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -match 'whale_voice_daemon\.py|call_watch\.py' })) {
    & cmd.exe /c "taskkill /PID $($p.ProcessId) /T /F >nul 2>&1"
}
for ($i = 0; $i -lt 20 -and (Test-Port $port); $i++) { Start-Sleep -Seconds 1 }

Step '重新打开 DSH'
& (Join-Path $PSScriptRoot 'launch-dsh.ps1') | Out-Null
$ready = $false
for ($i = 1; $i -le 150; $i++) { if (Test-Port $port) { $ready = $true; Write-Output ("插件端口 {0} 秒后就绪" -f $i); break }; Start-Sleep -Seconds 1 }
if (-not $ready) { throw 'DSH_PLUGIN_NOT_READY: DSH 重开后插件没有就绪，请在 DSH 里确认 WeChatAgent 插件已启用。' }

Step '启动服务'
& (Join-Path $PSScriptRoot 'manage.ps1') -Action start
if ($LASTEXITCODE -ne 0) { throw '服务启动失败，请看上面的提示。' }
Step '完成'
