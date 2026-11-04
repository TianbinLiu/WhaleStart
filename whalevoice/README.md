# whalevoice（B站相关的本地脚本）

这些脚本运行在 dsh-bili-scroll 插件的 Python 环境里（`~/.dsh/bili-duty/.venv`），用它的登录态和评论风格检查：

- `bili_comment.py`：主人在群里要求时发一条评论。
- `bili_autoreply.py --once [--dry-run]`：自动回复一轮（回复我评论的人 / @我的 / 私信，各自在客户端「B站评论设置」里勾选）。第一次运行只记录基线，不回旧消息。
- `bili_video.py <pending.json> [--dry-run]`：DeepSeek 写文案 → 鲸鲸的声音配音 → 火山引擎方舟（Seedance）生成画面 → ffmpeg 合成 → bilibili-api 上传。`--dry-run` 不调用火山引擎也不上传。

客户端的组件中心（`project/scripts/whale-center.mjs`）负责按设置定时调用它们；放到 `%USERPROFILE%\WhaleVoice\` 下即可被识别。

## dsh-whale-voice（DSH 插件）

`dsh-whale-voice/` 是鲸鲸在 DSH 里的工具集：语音条、唱歌、通话、群管理、朋友圈、B站评论。路径不再写死：WhaleVoice 目录取 `WHALE_HOME` 或 `%USERPROFILE%\WhaleVoice`，客户端工作区取客户端启动时写到 `~/.dsh/whale-workspace.json` 的位置。客户端的「一键启动组件」开关（`config/whale-components.json`）在这里生效：语音服务、来电接听、朋友圈、B站自动回复、B站发视频，改动一分钟内生效，不用重开 DSH。

朋友圈除了被要求时和唱完歌后发，还会「自己想发就发」：每天在设定时段里随机挑几个时间，发生活日常、小感悟，或分享 dsh-bili-scroll 最近挑中的 B站视频；文案由 DSH 的模型按群聊同一份人格写（规则在 `moments/rules-spontaneous.md`）。`node moments_spontaneous_test.mjs [daily|musing|share] [--post]` 可以在 DSH 之外试写文案，`--post` 会走一遍发布流程但不点「发表」。
