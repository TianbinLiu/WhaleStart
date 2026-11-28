# 下载并安装"匹配微信"（魔改客户端）。
# 来源：aixed/WeChat-Hook 的 Release（WeChatWin_4.1.10.27.exe）。项目本身不分发微信程序，
# 所以这一步必须是"从上游下载"，而不是从本项目的安装包里取。
#
# 用法：
#   -Check        只检查目标目录是否就绪
#   -Download     只下载安装包到 state\hook\downloads
#   -Install      下载（如需要）并静默安装到 state\hook\wechat-4.1.10.27
param([switch]$Check, [switch]$Download, [switch]$Install)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

$root = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $root 'config\wechatagent.json'
$config = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json

$VERSION = '4.1.10.27'
$DEFAULT_URL = "https://github.com/aixed/WeChat-Hook/releases/download/v$VERSION/WeChatWin_$VERSION.exe"
$url = if ($config.hook.wechatInstallerUrl) { $config.hook.wechatInstallerUrl } else { $DEFAULT_URL }

$exeRel = if ($config.hook.wechatExecutable) { $config.hook.wechatExecutable } else { "state/hook/wechat-$VERSION/Weixin.exe" }
$exe = if ([IO.Path]::IsPathRooted($exeRel)) { $exeRel } else { Join-Path $root $exeRel }
$targetDir = Split-Path -Parent $exe
$downloads = Join-Path $root 'state\hook\downloads'
$installer = Join-Path $downloads "WeChatWin_$VERSION.exe"

function Step($text) { Write-Output ('==> ' + $text) }

if ($Check) {
    if (Test-Path -LiteralPath $exe) { Write-Output '匹配微信已就绪。'; exit 0 }
    Write-Output ('缺少匹配微信：' + $exe)
    exit 3
}
if (-not $Check -and -not $Download -and -not $Install) { $Install = $true }

# 1. 下载（断点续传：有 .part 就往里追加）
if (-not (Test-Path -LiteralPath $installer) -or $Download) {
    if (Test-Path -LiteralPath $exe) { Write-Output '匹配微信已就绪，不需要下载。'; if (-not $Install) { exit 0 } else { exit 0 } }
    New-Item -ItemType Directory -Force -Path $downloads | Out-Null
    Step "从 GitHub 下载匹配微信 4.1.10.27（约 239 MB）：$url"
    $part = $installer + '.part'
    $have = if (Test-Path -LiteralPath $part) { (Get-Item -LiteralPath $part).Length } else { 0 }
    if ($have -gt 0) { Step ("继续上次的下载，已有 " + [math]::Round($have / 1MB, 1) + ' MB') }
    try {
        $request = [System.Net.HttpWebRequest]::Create($url)
        $request.UserAgent = 'WeChatAgent'
        $request.Timeout = 30000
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
        Move-Item -LiteralPath $part -Destination $installer -Force
        Step ("下载完成：" + [math]::Round((Get-Item -LiteralPath $installer).Length / 1MB, 1) + ' MB')
    } catch {
        throw ('WECHAT_DOWNLOAD_FAILED: ' + $_.Exception.Message + '（可手动下载放到 ' + $downloads + '）')
    }
}
if ($Download -and -not $Install) { exit 0 }

# 2. 静默安装到目标目录。微信安装器是 NSIS 风格，/S /D= 指定目录。
if (Test-Path -LiteralPath $exe) { Write-Output '匹配微信已就绪。'; exit 0 }
Step '静默安装匹配微信（会关闭它自己，不影响你自己的微信）'
New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
$proc = Start-Process -FilePath $installer -ArgumentList '/S', ('/D=' + $targetDir) -PassThru -Wait
if ($proc.ExitCode -ne 0) { Write-Output ('安装器返回 ' + $proc.ExitCode + '，继续等待文件落盘…') }
for ($i = 0; $i -lt 60; $i++) {
    if (Test-Path -LiteralPath $exe) { break }
    Start-Sleep -Seconds 1
}
if (-not (Test-Path -LiteralPath $exe)) {
    throw ('WECHAT_INSTALL_INCOMPLETE: 安装后没有找到 ' + $exe + '。可以手动运行 ' + $installer + ' 安装到该目录。')
}
Step '匹配微信安装完成。'
