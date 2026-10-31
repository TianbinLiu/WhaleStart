## 鲸鲸启动！ 0.5.0

第一个公开版本。基于 WeChatAgent 0.4.0，界面与启动流程全部重做。

### 下载
- **WhaleStart-Setup-0.5.0.exe**：安装包。装到当前用户目录，不需要管理员权限，自带卸载；安装时可勾选创建桌面快捷方式。
- **WhaleStart-portable-0.5.0.zip**：便携版。解压后运行 `WhaleStart\app\WeChatAgent.exe`，数据会放在旁边的 `WhaleStart\data`。

两种包都内置匹配版本的微信客户端与 Node/Python 运行时。使用前请自行安装 [DeepSeek Harness（DSH）](https://www.deepseek.com/harness/)。

### 主要功能
- 围绕「一键启动」的星图界面：组件圆、板块方块、多层环、文件夹与拖拽整理、右键重命名
- 初次启动环境检查与 DeepSeek API Key 引导
- 左下角小鲸鱼桌宠：点一下显示 DeepSeek 余额（带充值入口）和搜索栏
- 搜索栏：贴 GitHub 链接扫描并安装 DSH 插件；直接提问让 DeepSeek 去找合适的组件
- 深色/浅色主题波浪切换、带封面与动画的启动页

### 已知限制
- 语音/唱歌、来电、B站等功能依赖单独的本地组件（WhaleVoice），本版本不包含；没有它们客户端照常运行，对应圆圈显示未就绪。
- 仅支持 Windows x64。
