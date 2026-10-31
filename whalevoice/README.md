# whalevoice（B站相关的本地脚本）

这些脚本运行在 dsh-bili-scroll 插件的 Python 环境里（`~/.dsh/bili-duty/.venv`），用它的登录态和评论风格检查：

- `bili_comment.py`：主人在群里要求时发一条评论。
- `bili_autoreply.py --once [--dry-run]`：自动回复一轮（回复我评论的人 / @我的 / 私信，各自在客户端「B站评论设置」里勾选）。第一次运行只记录基线，不回旧消息。
- `bili_video.py <pending.json> [--dry-run]`：DeepSeek 写文案 → 鲸鲸的声音配音 → 火山引擎方舟（Seedance）生成画面 → ffmpeg 合成 → bilibili-api 上传。`--dry-run` 不调用火山引擎也不上传。

客户端的组件中心（`project/scripts/whale-center.mjs`）负责按设置定时调用它们；放到 `%USERPROFILE%\WhaleVoice\` 下即可被识别。
