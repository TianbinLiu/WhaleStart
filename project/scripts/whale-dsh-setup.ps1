# First-run wiring between this client and DSH: register the WeChatAgent bridge plugin (and the WhaleVoice
# plugin when that bundle is present) in DSH's desktop profile through DSH's own command line, keep the
# profile's bundle list in step, then fully reopen DSH so it loads them. Safe to run again: anything already
# registered is skipped, and with nothing to do DSH is left alone.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$root = Split-Path -Parent $PSScriptRoot
$cli = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
$profileDir = Join-Path $env:USERPROFILE '.dsh\profiles\desktop'
$packageFile = Join-Path $profileDir 'package.json'
$whale = if ($env:WHALE_HOME) { $env:WHALE_HOME } else { Join-Path $env:USERPROFILE 'WhaleVoice' }
$utf8 = [Text.UTF8Encoding]::new($false)
function Step($text) { Write-Output ('==> ' + $text) }
function Read-Json($file) { [IO.File]::ReadAllText($file, $utf8) | ConvertFrom-Json }
function Write-Json($file, $value) { [IO.File]::WriteAllText($file, ($value | ConvertTo-Json -Depth 10), $utf8) }

if (-not (Test-Path -LiteralPath $cli)) { throw 'DSH_CLI_MISSING: 找不到 DSH 自带的命令行工具，请先安装 DSH。' }
if (-not (Test-Path -LiteralPath $packageFile)) { throw 'DSH_PROFILE_MISSING: DSH 还没有 desktop 配置。先打开 DSH 完成一次首次设置（登录），再回来点这里。' }

$wanted = @([pscustomobject]@{ name = 'dsh-social-bridge-plugin'; path = (Join-Path $root 'packages\dsh-social-bridge-plugin'); label = '微信插件' })
$voicePlugin = Join-Path $whale 'dsh-whale-voice'
if (Test-Path -LiteralPath (Join-Path $voicePlugin 'index.js')) { $wanted += [pscustomobject]@{ name = 'dsh-whale-voice'; path = $voicePlugin; label = '语音组件' } }
foreach ($item in $wanted) { if (-not (Test-Path -LiteralPath (Join-Path $item.path 'package.json'))) { throw ('缺少 ' + $item.label + ' 的文件: ' + $item.path) } }

$package = Read-Json $packageFile
$bundles = @($package.dsh.profile.bundles)
$deps = $package.dependencies
$changed = $false
$backedUp = $false
foreach ($item in $wanted) {
    $registered = ($null -ne $deps) -and ($null -ne $deps.PSObject.Properties[$item.name])
    if (-not $registered) {
        if (-not $backedUp) { $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'; Copy-Item -LiteralPath $packageFile -Destination ($packageFile + '.bak-' + $stamp); Step ('已备份 profile 的 package.json (' + $stamp + ')'); $backedUp = $true }
        $spec = 'link:' + ($item.path -replace '\\', '/')
        Step ('通过 DSH 命令行登记' + $item.label + ' ' + $item.name)
        & cmd.exe /c ('"' + $cli + '" plugin --profile desktop add "' + $spec + '" 2>&1')
        if ($LASTEXITCODE -ne 0) { throw ('PLUGIN_ADD_FAILED: ' + $item.label + '没有登记成功，请看上面的输出；profile 已有备份。') }
        $package = Read-Json $packageFile
        $bundles = @($package.dsh.profile.bundles)
        $changed = $true
    } else { Write-Output ($item.label + ' ' + $item.name + ' 已经登记过。') }
    if ($bundles -notcontains $item.name) { $bundles += $item.name; $changed = $true; Step ('加入 bundle 列表: ' + $item.name) }
}
if ($changed) {
    $package.dsh.profile.bundles = $bundles
    Write-Json $packageFile $package
    Step '完整重开 DSH 让它加载插件'
    & (Join-Path $PSScriptRoot 'whale-dsh-restart.ps1')
} else {
    Write-Output '没有需要改动的地方，DSH 保持原样。'
}
Step '全部完成'
