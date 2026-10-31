# Apply the plugin change queued by the map's search bar (state\whale-plugin-pending.json): add or remove a
# DSH plugin in the desktop profile through DSH's own command line (pnpm underneath), keep the profile's
# bundle list in step, record it in state\whale-plugins.json, then fully reopen DSH so it loads the change.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$root = Split-Path -Parent $PSScriptRoot
$pendingFile = Join-Path $root 'state\whale-plugin-pending.json'
$registryFile = Join-Path $root 'state\whale-plugins.json'
$cli = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
$profileDir = Join-Path $env:USERPROFILE '.dsh\profiles\desktop'
$packageFile = Join-Path $profileDir 'package.json'
$utf8 = [Text.UTF8Encoding]::new($false)
function Step($text) { Write-Output ('==> ' + $text) }
function Read-Json($file) { [IO.File]::ReadAllText($file, $utf8) | ConvertFrom-Json }
function Write-Json($file, $value) { [IO.File]::WriteAllText($file, ($value | ConvertTo-Json -Depth 10), $utf8) }

if (-not (Test-Path -LiteralPath $pendingFile)) { throw '没有待处理的插件改动。' }
if (-not (Test-Path -LiteralPath $cli)) { throw 'DSH_CLI_MISSING: 找不到 DSH 自带的命令行工具。' }
if (-not (Test-Path -LiteralPath $packageFile)) { throw 'DSH_PROFILE_MISSING: 找不到 DSH 的 desktop profile。' }
$pending = Read-Json $pendingFile
$name = [string]$pending.name
$op = [string]$pending.op
if ($name -notmatch '^(@[a-z0-9][\w.-]*/)?[a-z0-9][\w.-]*$') { throw ('插件名不合法: ' + $name) }

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item -LiteralPath $packageFile -Destination ($packageFile + '.bak-' + $stamp)
Step ('已备份 profile 的 package.json (' + $stamp + ')')

if ($op -eq 'add') {
    $spec = [string]$pending.spec
    if ($spec -notmatch '^github:[\w.-]+/[\w.-]+$') { throw ('只接受 github:owner/repo 形式的来源: ' + $spec) }
    Step ('通过 DSH 命令行安装 ' + $name + ' (' + $spec + ')')
    & cmd.exe /c ('"' + $cli + '" plugin --profile desktop add ' + $spec + ' 2>&1')
    if ($LASTEXITCODE -ne 0) { throw 'PLUGIN_ADD_FAILED: 安装没有成功，请看上面的输出；profile 已有备份。' }
} elseif ($op -eq 'remove') {
    Step ('通过 DSH 命令行卸载 ' + $name)
    & cmd.exe /c ('"' + $cli + '" plugin --profile desktop remove ' + $name + ' 2>&1')
    if ($LASTEXITCODE -ne 0) { Write-Output '卸载命令报错，继续清理 profile 的 bundle 列表。' }
} else { throw ('未知操作: ' + $op) }

Step '更新 profile 的 bundle 列表'
$package = Read-Json $packageFile
$bundles = @($package.dsh.profile.bundles)
if ($op -eq 'add') { if ($bundles -notcontains $name) { $bundles += $name } }
else { $bundles = @($bundles | Where-Object { $_ -ne $name }) }
$package.dsh.profile.bundles = $bundles
Write-Json $packageFile $package

Step '记录到组件登记表'
$plugins = @()
if (Test-Path -LiteralPath $registryFile) { $plugins = @((Read-Json $registryFile).plugins | Where-Object { $_.name -ne $name }) }
if ($op -eq 'add') {
    $plugins += [pscustomobject]@{
        name = $name; repo = [string]$pending.repo; url = [string]$pending.url; title = [string]$pending.title
        description = [string]$pending.description; version = [string]$pending.version; verdict = [string]$pending.verdict
        findings = $pending.findings; installedAt = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
    }
}
Write-Json $registryFile ([pscustomobject]@{ plugins = @($plugins) })
Remove-Item -LiteralPath $pendingFile -Force

Step '重开 DSH 让改动生效'
& (Join-Path $PSScriptRoot 'whale-dsh-restart.ps1')
Step '完成'
