# 鲸鲸启动！ 客户端说明（给对话栏里的 DSH 助手读）

这份文档描述「鲸鲸启动！」客户端的结构、组件如何登记、以及安装组件 / 排查问题 / 改设置的标准路径。
对话栏发来的消息如果带 `[任务：…]` 标签，先完整读本文档，再按对应小节执行。做不到的事直接说，不要猜。

## 1. 它是什么

- 一个 Windows 桌面客户端（Electron），把一个微信群机器人「鲸鲸」所需的一切画成一张星图：中心是「一键启动」，周围是组件圆圈。
- 机器人本体 = WeChatAgent 0.4.0（微信读取与发送链路）+ DeepSeek Harness（DSH，模型与工具运行时）+ 可选的 WhaleVoice 组件（语音、唱歌、通话、朋友圈、B站）。
- 你（DSH 里的「鲸鲸启动！ 控制台」会话）就是这个客户端的本机助手，工作目录已经设在客户端的运行工作区（见下）。

## 2. 目录（所有路径都在本机）

| 用途 | 路径 |
| --- | --- |
| 运行工作区（**你要改的就是这里**；控制台从这里读配置、脚本、页面） | `%USERPROFILE%\WeChatAgent\data\workspace`（便携版在 `WhaleStart\data\workspace`） |
| 源码母本（安装包自带；客户端更新时会按 `deployment.json` 清单把这里的文件覆盖到运行工作区） | `%USERPROFILE%\WeChatAgent\app\resources\project` |
| WhaleVoice 组件（语音模型、Python 环境、朋友圈、B站脚本、DSH 插件 `dsh-whale-voice`） | `%USERPROFILE%\WhaleVoice`（或环境变量 `WHALE_HOME`） |
| DSH 的 desktop 配置（已登记的插件） | `%USERPROFILE%\.dsh\profiles\desktop\package.json`（`dependencies` + `dsh.profile.bundles`）、`cordis.patch.yml` |
| DSH 自带命令行 | `%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd` |
| 控制台端口与进程 | `%USERPROFILE%\WeChatAgent\data\desktop\runtime.json`（`port`, `pid`） |

运行工作区里：

- `config/wechatagent.json`：WeChatAgent 主配置（微信白名单、人格、端口、DSH 程序位置 `runtime.dshDesktop`）。**不要手改**，它由控制台的表单维护。
- `config/whale-*.json`：各组件设置，每个都有对应的表单（见 §4）。可以改，改完值要符合范围。
- `config/whale-components.json`：一键启动会带起哪些组件：`voice, call, moments, bili_autoreply, video`（布尔）。
- `state/whale-map.json`：星图布局（`hidden` 收起的圆圈、`labels` 重命名、`order`、`folders`）。
- `state/whale-plugins.json`：**组件登记表**（§3）。星图上每个插件圆圈都来自这里。
- `state/whale-secrets.json`：DeepSeek / 火山引擎 API Key。**永远不要读出来、打印、复制或发到任何地方。**
- `scripts/whale-center.mjs`：组件中心后端（星图数据、设置表单 schema、各种 job）。`scripts/console-server.mjs`：控制台 HTTP 服务。
- `scripts/whale-plugin.ps1`：按 `state/whale-plugin-pending.json` 安装/卸载一个 DSH 插件并重开 DSH。`scripts/whale-dsh-setup.ps1`：把微信插件和语音组件登记进 DSH。`scripts/whale-dsh-restart.ps1`：完整重开 DSH 并拉起服务。
- `public/console/whale-center.js` / `.css`：星图界面。`roots()` 决定圆圈，`SCHEMAS` 对应的设置表单由 `whaleConfigSquare(name)` 渲染。
- `roles/*.md`：人格文件；默认人格名在 `config/wechatagent.json` 的 `persona.default`。
- `docs/`：WeChatAgent 原有文档（DSH_CHAT_ACCESS.md 讲每个聊天如何授权 DSH 工具）。

## 3. 组件（插件）怎么登记、怎么出现在星图上

一个「组件」= 一个 DSH 插件（npm 包，来源通常是 GitHub 仓库）。流程：

1. **登记进 DSH**：`"<dsh.cmd>" plugin --profile desktop add github:<owner>/<repo>`（本地目录用 `link:<绝对路径，用正斜杠>`）。它会改 `profiles/desktop/package.json` 的 `dependencies` 并用 pnpm 安装。
2. **加进 bundle 列表**：同一个 `package.json` 的 `dsh.profile.bundles` 数组里加上包名（命令行不会自动加；没加 DSH 不会加载它）。
3. **写组件登记表** `state/whale-plugins.json`：
   ```json
   {"plugins":[{"name":"<包名>","repo":"<owner>/<repo>","url":"https://github.com/<owner>/<repo>","title":"<星图上显示的中文名，≤10 字>","description":"<一句话>","version":"<版本>","verdict":"clean|review","findings":{},"installedAt":<毫秒时间戳>}]}
   ```
   写完后星图自动出现一个新圆圈（控制台每几秒读一次这个文件，不用重启控制台）。
4. **重开 DSH**：DSH 只在启动时加载插件。让主人在客户端点「重启 DSH」（DSH 圆圈 → 「重启 DSH」），或你自己运行 `scripts/whale-dsh-restart.ps1`（会先停服务、关 DSH、重开、再启动服务，约 1–2 分钟，期间机器人下线）。**注意：重开 DSH 也会结束你当前这一轮**，所以把重开放在最后一步，并在重开前把结论说完。
5. 插件如果有设置项（它自己的 `cordis.patch.yml` 的 `config`），写到 `profiles/desktop/cordis.patch.yml` 里对应 `id` 的 `config` 下（YAML 数组，每项 `- id / name / config`）。

安装前**必须**做只读安全扫描：`python <WhaleVoice>\scout\scan_one.py <仓库 URL>`（输出 JSON：`is_plugin`、`verdict`=clean/review/veto、`findings`、`name`、`version`）。`veto` 一律不装；`review` 要把 findings 讲给主人听，再装；不是 DSH 插件（`is_plugin` 为假）就说明原因，不装。

也可以直接让客户端走它自己的安装路径：往 `state/whale-plugin-pending.json` 写
`{"op":"add","name":"<包名>","spec":"github:<owner>/<repo>","repo":"<owner>/<repo>","url":"<仓库URL>","title":"<中文名>","description":"...","version":"...","verdict":"clean","findings":{}}`
然后运行 `scripts/whale-plugin.ps1`（它完成 1–4 全部步骤，含重开 DSH）。这是最省事、最不容易漏步骤的做法，优先用它。

卸载：`dsh.cmd plugin --profile desktop remove <包名>`，从 bundles 删掉，从登记表删掉，重开 DSH。

### 与客户端对接（可选）

- 只是多一个 DSH 工具/技能的插件：登记后不需要改客户端，鲸鲸在群里就能用（每个聊天的 DSH 工具授权在控制台「能力 → DSH 工具授权」里，由主人勾选）。
- 需要在星图上多几个设置项：在 `scripts/whale-center.mjs` 的 `SCHEMAS` 里加一个条目（`file`、`title`、`fields:[[path,type,label,help,min,max]]`，type 有 bool/int/time/text/choice:a,b），再在 `public/console/whale-center.js` 对应圆圈的子项里加 `whaleConfigSquare('<name>')`，并在 `loadForPath` 里把该圆圈 id 映射到这个 name。改完控制台需要重启（§5）。
- 不要改 `app/resources/project` 母本之外还漏改运行工作区：**两边都改**（先改运行工作区，再把同一文件复制到母本），否则下次更新会丢。

## 4. 设置表单（`SCHEMAS`）

| name | 文件 | 内容 |
| --- | --- | --- |
| voice | config/wechat-voice.json | 每个聊天是否允许发语音 |
| call | config/whale-call.json | 来电接听、拨出、安静时段 |
| admin | config/whale-admin.json | 踢人上限、好感度保护线 |
| moments | config/whale-moments.json | 朋友圈：开关、可见范围、每天条数、唱完歌顺便发、自己想发就发 + 时段 |
| bili | config/whale-bili.json | B站评论、自动回复（回复我的/@我的/私信）与间隔 |
| video | config/whale-video.json | 发视频：模型 ID、分辨率、画幅、秒数、每天上限、分区 |
| components | config/whale-components.json | 一键启动组件开关 |

改这些 JSON 时保持原字段、类型和范围；控制台表单会显示修改后的值。

## 5. 控制台 API（需要时）

- 端口在 `data/desktop/runtime.json`。`GET http://127.0.0.1:<port>/api/info` 的响应头 `x-console-token` 是后续请求的 `X-Console-Token`。
- `GET /api/whale/overview` 星图数据；`GET /api/whale/env` 环境检查；`GET /api/whale/config?name=<schema>` / `POST /api/whale/config {name, revision, values}` 读写设置表单。
- `POST /api/jobs {action}` 跑一个任务：`whale-start-all` 一键启动、`whale-stop-all` 全部关闭、`whale-dsh-restart` 重开 DSH、`whale-plugin-apply` 应用插件改动、`whale-voice-restart`、`whale-call-restart`。`GET /api/job?id=` 看进度。
- 重启控制台本身：`POST /api/quit` 然后重新打开 `WeChatAgent.exe`（**这会把机器人服务一起停掉**，之后要再跑一次一键启动）。非必要不要重启控制台；改静态页面只需主人按 F5。

## 6. 排查问题时看哪里

- 日志：`WhaleVoice/*.log`（sing/bubble/daemon/calls/watch/moments/admin/bili/bili-autoreply/bili-video/console/restart-all）、`data/workspace/state/logs/`（WeChatAgent 服务）、`%USERPROFILE%\.dsh\bili-duty\duty.log`（刷B站）。
- 环境检查：`GET /api/whale/env`（DSH、首次设置、插件、Python、微信客户端、读取凭据、Key、聊天、gh、语音、B站）。
- 常见情况：机器人微信登录要主人在手机上确认；重启后第一次一键启动常常打不开微信，再点一次即可；DSH 插件改动必须完整重开 DSH 才生效；语音/来电没反应先看 `config/whale-components.json` 是否关了。
- 结论要写清楚：是什么、证据在哪个文件哪一行、建议主人点哪里。不要擅自删除日志或状态文件。

## 7. 边界

- 不读、不打印 `state/whale-secrets.json`、`state/hook/*token*`、`state/social-dsh-token.txt`、`WhaleVoice/daemon-token.txt` 和任何 `*.json` 里的 token / wxid / 密钥。
- 不碰主人自己的个人微信（`C:\Program Files\Tencent\Weixin`），不改系统设置，不装与任务无关的东西。
- 安装任何插件前先扫描并告诉主人结论；主人在对话里说「装」才算同意。
- 一次只做一件事，做完汇报：改了哪些文件、还需要主人在客户端点什么。
