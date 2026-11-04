# 鲸鲸启动！（WhaleStart）

一个给微信群机器人「鲸鲸」用的桌面客户端：把微信接入、DeepSeek Harness（DSH）、语音/唱歌、通话、群管理、朋友圈、B站、插件安装……所有组件画成一张围绕「一键启动」的星图，点一下就能把机器人完整拉起来。

基于 [WeChatAgent](https://github.com/sourcepro5/WeChatAgent) 0.4.0 魔改，保留其微信读取与发送链路，重做了整个界面与启动流程。

## 下载

- 安装包：`WhaleStart-Setup-x.y.z.exe`（装到当前用户目录，不需要管理员权限，自带卸载）
- 便携版：`WhaleStart-portable-x.y.z.zip`（解压后运行 `WhaleStart\app\WeChatAgent.exe`，数据放在旁边的 `WhaleStart\data`）

两种包都在 [Releases](https://github.com/TianbinLiu/WhaleStart/releases) 页面。安装包和便携包里都带了匹配版本的微信客户端和 Node/Python 运行时，体积约 1.2 GB。

## 第一次使用

1. 安装 [DeepSeek Harness（DSH）](https://www.deepseek.com/harness/)，打开它，按向导登录 DeepSeek 账号或填入 API Key，走到聊天界面即可。
2. 打开鲸鲸启动！，点中间的「一键启动」。第一次会弹出环境检查，按从上到下的顺序补齐：
   - DSH 是否安装、是否完成首次设置；
   - 「DSH 里的微信插件」：点「装进 DSH」，客户端会用 DSH 自带的命令行把微信插件（和语音组件，如果装了）登记进去并重开 DSH；
   - DeepSeek API Key：直接在弹窗里粘贴，附获取指南和平台链接，保存前会向 DeepSeek 校验；
   - 机器人的微信登录、读取凭据、允许参与的聊天。
3. 弹窗底部会列出一键启动会一起带起的组件（语音、来电、朋友圈等），在「设置 → 一键启动组件」或右键组件圆圈里可以改。之后每次只要点「一键启动」。

新装好的地图上只有围绕微信机器人的组件（微信、DSH、语音、聊天、人格、表情包、群管理、朋友圈、B站、能力、设置、日志）；「发视频」「插件周报」默认收在左下角搜索栏的「已移出地图」里，需要时点一下放回。

## 界面

- **星图**：中心是一键启动/全部关闭的大圆，组件是围绕它的小圆，状态点表示运行情况；点组件圆展开它的各个板块（方块），再点可进入下一层。组件太多会自动分成多层环。
- **整理**：右键圆圈可重命名、移出地图、新建文件夹；拖拽圆圈可排序、拖进文件夹、从文件夹拖回。
- **桌宠与托盘**：左下角的小鲸鱼点一下弹出搜索栏和 DeepSeek 余额（带充值入口），闲置几秒自动收起。
- **搜索栏**：输入 GitHub 链接 → 只读扫描仓库 → 一键安装 DSH 插件（安装前有安全检查）；直接打字提问，DeepSeek 会自己去插件登记表和 GitHub 找合适的组件并给出可安装的卡片。
- **主题**：深色/浅色从中心按钮像波浪一样扩散切换。

## 目录说明

- `app/`：Electron 主进程（启动页、窗口、托盘、数据目录定位）
- `project/`：控制台与后端脚本（`public/console/whale-center.*` 是星图界面，`scripts/whale-center.mjs` 是组件中心后端）

运行时（Electron、Node、Python、匹配版微信客户端）不在仓库里，只随 Releases 分发。

## 可选组件

语音/唱歌、来电、B站等功能依赖一组单独的本地组件（WhaleVoice：语音模型、ASR、B站登录态等），不包含在本仓库中；没有它们客户端照常运行，只是对应的圆圈会显示未就绪。

## 许可

本仓库沿用 WeChatAgent 的 MIT 许可（见 `LICENSE`），第三方组件的许可见 `project/LICENSES.md` 与 `app/THIRD-PARTY-NOTICES.txt`。左下角桌宠素材来自 [MeteorNOX/DeepSeek-Balance-Whale-Widget](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget)（MIT）。微信、DeepSeek 及其客户端/服务的使用须遵守各自的条款。
