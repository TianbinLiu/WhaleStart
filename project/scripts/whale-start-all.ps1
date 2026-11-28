# One-click start for the whole bot: matching WeChat (login included) -> DSH -> WeChatAgent services.
# Each stage is skipped when it is already up, so this is also the "fix whatever is down" button.
# -WeChatOnly stops after the WeChat login stage.
param([switch]$WeChatOnly)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$root = Split-Path -Parent $PSScriptRoot
$config = Get-Content -LiteralPath (Join-Path $root 'config\wechatagent.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$whale = if ($env:WHALE_HOME) { $env:WHALE_HOME } else { Join-Path $env:USERPROFILE 'WhaleVoice' }
$uiPython = Join-Path $whale 'Applio\.venv\Scripts\python.exe'
$node = (Get-Command node -ErrorAction Stop).Source
$botExe = if ([IO.Path]::IsPathRooted($config.hook.wechatExecutable)) { [IO.Path]::GetFullPath($config.hook.wechatExecutable) } else { [IO.Path]::GetFullPath((Join-Path $root $config.hook.wechatExecutable)) }

function Step($text) { Write-Output ('==> ' + $text) }
function Test-Port([int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try { $client.Connect('127.0.0.1', $Port); $client.Close(); return $true } catch { try { $client.Close() } catch {}; return $false }
}
function Wait-Port([int]$Port, [int]$Seconds) {
    for ($i = 0; $i -lt $Seconds; $i++) { if (Test-Port $Port) { return $true }; Start-Sleep -Seconds 1 }
    return $false
}
$hookToken = (Get-Content -LiteralPath (Join-Path $root 'state\hook\native-token.txt') -Raw -Encoding UTF8).Trim()
function Hook-Ready {
    # The native component reports the logged-in account list; it is empty while the login window is up.
    try {
        $h = Invoke-RestMethod ($config.hook.baseUrl.TrimEnd('/') + '/WeChatAgent/health') -Headers @{Authorization = 'Bearer ' + $hookToken} -TimeoutSec 2
        return ($h.startupState -eq 'ready' -and @($h.databaseAccounts).Count -gt 0)
    } catch { return $false }
}

# 0. Say which optional parts this start brings up (config\whale-components.json, edited in the client).
$componentsFile = Join-Path $root 'config\whale-components.json'
$components = @{ voice = $true; call = $true; moments = $true; bili_autoreply = $false; video = $false }
if (Test-Path -LiteralPath $componentsFile) { $saved = Get-Content -LiteralPath $componentsFile -Raw -Encoding UTF8 | ConvertFrom-Json; foreach ($p in $saved.PSObject.Properties) { $components[$p.Name] = [bool]$p.Value } }
$labels = [ordered]@{ voice = '语音服务'; call = '来电接听'; moments = '朋友圈'; bili_autoreply = 'B站自动回复'; video = 'B站发视频' }
$on = @($labels.Keys | Where-Object { $components[$_] } | ForEach-Object { $labels[$_] })
Write-Output ('一键启动组件: ' + $(if ($on.Count) { $on -join '、' } else { '只有微信、DSH 和基础服务' }))

# 1. The matching WeChat client. The user's everyday WeChat is never touched: the two cannot run together.
# 0.5 缺匹配微信就下载安装（上游发布的 4.1.10.27，约 239 MB）
if (-not (Test-Path -LiteralPath $botExe)) {
    Step '没有找到匹配微信，先下载并安装（约 239 MB，第一次会久一点）'
    & (Join-Path $PSScriptRoot 'whale-wechat-install.ps1') -Install
}
Step '检查微信客户端'
$wechats = @(Get-CimInstance Win32_Process -Filter "Name='Weixin.exe'" | Where-Object { $_.CommandLine -notmatch '--type=|--crashpad-handler' })
$others = @($wechats | Where-Object { $_.ExecutablePath -ne $botExe })
$ours = @($wechats | Where-Object { $_.ExecutablePath -eq $botExe })
if ($others.Count -and -not $ours.Count) { throw 'PERSONAL_WECHAT_RUNNING: 你自己的微信正开着。机器人的微信和它不能同时运行，请先从托盘退出个人微信，再点一次。' }
if (-not $ours.Count) {
    Step '打开机器人的微信'
    # The first launch after a reboot often dies during the launcher handoff (WECHAT_LAUNCH_EXITED); a second try works.
    $opened = $false
    foreach ($attempt in 1, 2, 3) {
        try { & (Join-Path $PSScriptRoot 'launch-hook-wechat.ps1'); if ($LASTEXITCODE -eq 0 -or $null -eq $LASTEXITCODE) { $opened = $true; break } }
        catch { Write-Output ('第 ' + $attempt + ' 次打开失败: ' + $_.Exception.Message) }
        if ($attempt -lt 3) { Write-Output '等 10 秒再试一次…'; Start-Sleep -Seconds 10 }
    }
    if (-not $opened) { throw '微信客户端三次都没有打开。重启后第一次常常这样，请再点一次一键启动。' }
} else { Write-Output '机器人的微信已经在运行。' }

if (Hook-Ready) { Write-Output '微信已登录，发送连接正常。' }
else {
    Step '点击登录窗口的「进入微信」'
    $click = & $uiPython -X utf8 (Join-Path $whale 'login_click.py') 2>&1
    Write-Output ($click | Out-String).Trim()
    $ok = $false
    for ($i = 0; $i -lt 90; $i++) { if (Hook-Ready) { $ok = $true; break }; Start-Sleep -Seconds 1 }
    if (-not $ok) { throw 'WECHAT_LOGIN_PENDING: 微信还没有登录完成。如果屏幕上有确认提示，请手动点一下，然后再点一键启动。' }
    Write-Output '微信已登录。'
}
if ($WeChatOnly) { exit 0 }

# 2. DSH. launch-dsh.ps1 knows the right DSH_HOME / user-data-dir for this install.
Step '检查 DSH'
if (-not (Test-Port ([int]$config.ports.dshPlugin))) {
    $running = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue)
    if (-not $running.Count) { & (Join-Path $PSScriptRoot 'launch-dsh.ps1') | Out-Null; Write-Output '正在打开 DSH…' }
    else { Write-Output 'DSH 已打开，等待它的 WeChatAgent 插件就绪…' }
    if (-not (Wait-Port ([int]$config.ports.dshPlugin) 150)) { throw 'DSH_PLUGIN_NOT_READY: DSH 打开了，但 WeChatAgent 插件没有就绪。请在 DSH 里确认插件已启用，然后从托盘完整退出并重开 DSH。' }
}
Write-Output 'DSH 插件端口已就绪。'

# 3. WeChatAgent services. prepare refreshes bridge-config from the saved settings first.
Step '准备配置并启动服务'
& (Join-Path $PSScriptRoot 'manage.ps1') -Action prepare
if ($LASTEXITCODE -ne 0) { throw '准备配置失败。' }
& (Join-Path $PSScriptRoot 'manage.ps1') -Action start
if ($LASTEXITCODE -ne 0) { throw '服务启动失败，请看上面的提示。' }
Step '全部完成'
