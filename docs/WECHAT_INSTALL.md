# 匹配微信的下载与安装

一键启动发现缺少匹配微信时，会调用 `scripts/whale-wechat-install.ps1` 去上游取包并静默安装。
这份文档说明它为什么这么设计，以及怎么改。

## 不放进自己的服务器

`WeChatWin_4.1.10.27.exe` 是腾讯的微信客户端安装包，上游 `aixed/WeChat-Hook` 只是转载。
把它复制到本项目仓库、安装包或自己的对象存储，等于**再分发腾讯的软件**，会产生版权与合规风险，
也和 `WECHAT_HOOK.md` 里"本项目不分发微信程序"的约定冲突。

所以策略是：**不托管，只回退**。

## 多源回退

默认按顺序尝试，任意一个成功即停：

```
https://github.com/aixed/WeChat-Hook/releases/download/v4.1.10.27/WeChatWin_4.1.10.27.exe
https://ghproxy.net/<同上>
https://gh-proxy.com/<同上>
https://ghfast.top/<同上>
```

三面镜像实测都能取到同一个包（228.3 MB，HEAD 200）。

想换成自己的镜像（只放链接、不放文件也可以），在 `config/wechatagent.json` 里加：

```json
{ "hook": {
    "wechatInstallerUrls": ["https://your-mirror/WeChatWin_4.1.10.27.exe", "https://github.com/..."],
    "wechatInstallerSha256": "54203fc2b41983fa106b0af0d67f86befc56ccd3dc1005d4bab6de8ea36b4f74"
} }
```

## 完整性

脚本内置 v4.1.10.27 安装包的 SHA-256：

```
54203fc2b41983fa106b0af0d67f86befc56ccd3dc1005d4bab6de8ea36b4f74
```

下载完先校验再安装；镜像被替换或包被篡改会以 `WECHAT_HASH_MISMATCH` 中止。
上游如果重新打了包，这个值要跟着更新（配置里的值优先于内置值）。

## 断点续传

下载写 `.part`，带 `Range` 头续传（镜像实测返回 206）。换源时保留已下部分继续。
全部失败时抛 `WECHAT_DOWNLOAD_FAILED`，并在提示里给出手动放置目录：

```
state/hook/downloads/WeChatWin_4.1.10.27.exe
```

## 安装

微信安装器是 NSIS 风格，用 `/S /D=<目录>` 静默安装到
`config.hook.wechatExecutable` 指向的位置（默认 `state/hook/wechat-4.1.10.27/Weixin.exe`）。
装完最多等 90 秒等文件落盘，仍找不到就抛 `WECHAT_INSTALL_INCOMPLETE` 并提示手动安装。
