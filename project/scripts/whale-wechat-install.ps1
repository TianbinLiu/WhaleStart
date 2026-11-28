# 下载并安装"匹配微信"（魔改客户端）。
#
# 来源说明：本项目自身不分发微信程序（见 docs/WECHAT_HOOK.md）。这个脚本只是去"上游"取包，
# 因此不要把这个 exe 放进本仓库、安装包或自己的服务器——那是再分发腾讯的客户端。
# 稳定性靠"多源回退"解决：官方 Release + 公开的 GitHub 加速镜像，任意一个能用就行。
#
# 用法：
#   -Check        只检查目标目录是否就绪
#   -Download     只下载到 state\hook\downloads
#   -Install      下载（如需要）并静默安装到 config.hook.wechatExecutable 指向的目录
param([switch]$Check, [switch]$Download, [switch]$Install)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

$root = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $root 'config\wechatagent.json'
$config = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json

$VERSION = '4.1.10.27'
$ASSET = "WeChatWin_$VERSION.exe"
$OFFICIAL = "https://github.com/aixed/WeChat-Hook/releases/download/v$VERSION/$ASSET"
# 顺序即回退顺序：官方在前，镜像在后。
$MIRRORS = @(
    $OFFICIAL,
    "https://ghproxy.net/$OFFICIAL",
    "https://gh-proxy.com/$OFFICIAL",
    "https://ghfast.top/$OFFICIAL"
)
$urls = if ($config.hook.wechatInstallerUrls -and @($config.hook.wechatInstallerUrls).Count) {
    @($config.hook.wechatInstallerUrls)
} else { $MIRRORS }
$expectedSha = if ($config.hook.wechatInstallerSha256) { ([string]$config.hook.wechatInstallerSha256).ToLower() } else { '' }

$exeRel = if ($config.hook.wechatExecutable) { $config.hook.wechatExecutable } else { "state/hook/wechat-$VERSION/Weixin.exe" }
$exe = if ([IO.Path]::IsPathRooted($exeRel)) { $exeRel } else { Join-Path $root $exeRel }
$targetDir = Split-Path -Parent $exe
$downloads = Join-Path $root 'state\hook\downloads'
$installer = Join-Path $downloads $ASSET

function Step($text) { Write-Output ('==> ' + $text) }

if ($Check) {
    if (Test-Path -LiteralPath $exe) { Write-Output '匹配微信已就绪。'; exit 0 }
    Write-Output ('缺少匹配微信：' + $exe)
    exit 3
}
if (-not $Download -and -not $Install) { $Install = $true }
if (Test-Path -LiteralPath $exe) { Write-Output '匹配微信已就绪，不需要下载。'; exit 0 }

# 1. 下载：逐个源试，支持断点续传，下完可校验哈希
if (-not (Test-Path -LiteralPath $installer)) {
    New-Item -ItemType Directory -Force -Path $downloads | Out-Null
    $part = $installer + '.part'
    $ok = $false
    foreach ($url in $urls) {
        Step ("下载匹配微信 $VERSION（约 228 MB）：$url")
        try {
            $have = if (Test-Path -LiteralPath $part) { (Get-Item -LiteralPath $part).Length } else { 0 }
            $request = [System.Net.HttpWebRequest]::Create($url)
            $request.UserAgent = 'WeChatAgent'
            $request.Timeout = 30000
            $request.ReadWriteTimeout = 60000
            $request.AllowAutoRedirect = $true
            if ($have -gt 0) { $request.AddRange($have) }
            $response = $request.GetResponse()
            $total = $response.ContentLength + $have
            $stream = $response.GetResponseStream()
            $file = [System.IO.File]::Open($part, [System.IO.FileMode]::Append)
            $buffer = New-Object byte[] (1MB)
            $written = $have
            $lastReport = [DateTime]::MinValue
            while (($read = $stream.Read($buffer, 0, $buffer.Length)) -gt 0) {
                $file.Write($buffer, 0, $read)
                $written += $read
                if (([DateTime]::UtcNow - $lastReport).TotalSeconds -ge 3) {
                    $lastReport = [DateTime]::UtcNow
                    Write-Output ("下载中 " + [math]::Round($written / 1MB, 1) + ' / ' + [math]::Round($total / 1MB, 1) + ' MB')
                }
            }
            $file.Close(); $stream.Close(); $response.Close()
            if ($total -gt 0 -and $written -lt $total) { throw '连接提前结束' }
            Move-Item -LiteralPath $part -Destination $installer -Force
            $ok = $true
            break
        } catch {
            Write-Output ('这个源不行：' + $_.Exception.Message + '，换下一个。')
        }
    }
    if (-not $ok) {
        throw ('WECHAT_DOWNLOAD_FAILED: 所有下载源都失败了。可手动下载 ' + $ASSET + ' 放到 ' + $downloads)
    }
    Step ("下载完成：" + [math]::Round((Get-Item -LiteralPath $installer).Length / 1MB, 1) + ' MB')
}

# 2. 校验（配置了哈希才校验）
if ($expectedSha) {
    $actual = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLower()
    if ($actual -ne $expectedSha) {
        throw ('WECHAT_HASH_MISMATCH: 安装包哈希不符。期望 ' + $expectedSha + '，实际 ' + $actual)
    }
    Step '安装包哈希校验通过。'
}
if ($Download -and -not $Install) { exit 0 }

# 3. 静默安装（NSIS 风格：/S /D=目录）
Step '静默安装匹配微信（只影响机器人这份，不动你自己的微信）'
New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
$proc = Start-Process -FilePath $installer -ArgumentList '/S', ('/D=' + $targetDir) -PassThru -Wait
if ($proc.ExitCode -ne 0) { Write-Output ('安装器返回 ' + $proc.ExitCode + '，继续等待文件落盘…') }
for ($i = 0; $i -lt 90; $i++) {
    if (Test-Path -LiteralPath $exe) { break }
    Start-Sleep -Seconds 1
}
if (-not (Test-Path -LiteralPath $exe)) {
    throw ('WECHAT_INSTALL_INCOMPLETE: 安装后没有找到 ' + $exe + '。可以手动运行 ' + $installer + ' 安装到该目录。')
}
Step '匹配微信安装完成。'
