// 鲸鲸组件中心: one place in the console for everything the group bot runs besides WeChatAgent itself —
// the voice/singing daemons, calls, group admin, Moments, Bilibili and the weekly plugin scout.
// It reads the WhaleVoice state files and the whale-*.json configs, and exposes a few jobs (one-click
// start/stop, component restarts). Secrets (tokens, wxids) never leave this module.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { windowsPowerShellExecutable } from './console-process.mjs';

export const WHALE_HOME = process.env.WHALE_HOME || path.join(os.homedir(), 'WhaleVoice');
const DUTY_HOME = path.join(os.homedir(), '.dsh', 'bili-duty');
const SCOUT_TASK = path.join(os.homedir(), '.claude', 'scheduled-tasks', 'whale-plugin-scout', 'SKILL.md');
const BILI_PYTHON = path.join(DUTY_HOME, '.venv', 'Scripts', 'python.exe');
const VOICE_PORT = 7865, FEIYU_PORT = 7866;
const DSH_PROFILE = path.join(os.homedir(), '.dsh', 'profiles', 'desktop');
const DSH_CLI = path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd');
const COMPONENT_DEFAULTS = { voice: true, call: true, moments: true, bili_autoreply: false, video: false };
const COMPONENT_LABELS = { voice: '语音服务', call: '来电接听', moments: '朋友圈', bili_autoreply: 'B站自动回复', video: 'B站发视频' };
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 1)); fs.renameSync(file + '.tmp', file); };

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
const optionalJson = (file, fallback = {}) => { try { return fs.existsSync(file) ? readJson(file) : fallback; } catch { return fallback; } };
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const fault = (message, status = 400) => Object.assign(new Error(message), { status });
const startOfDay = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const sinceMidnight = (stamps = []) => stamps.filter(at => Number(at) * (Number(at) < 1e12 ? 1000 : 1) >= startOfDay()).length;
const tail = (file, bytes = 60000) => {
  if (!fs.existsSync(file)) return '';
  const fd = fs.openSync(file, 'r');
  try { const size = fs.fstatSync(fd).size; const buffer = Buffer.alloc(Math.min(size, bytes)); fs.readSync(fd, buffer, 0, buffer.length, size - buffer.length); return buffer.toString('utf8'); }
  finally { fs.closeSync(fd); }
};
const lastLine = file => tail(file, 4000).trim().split('\n').filter(Boolean).at(-1) ?? '';
const portOpen = port => new Promise(resolve => {
  const socket = net.connect({ host: '127.0.0.1', port });
  const finish = value => { socket.destroy(); resolve(value); };
  socket.setTimeout(600); socket.once('connect', () => finish(true)); socket.once('error', () => finish(false)); socket.once('timeout', () => finish(false));
});
async function health(port, token) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, { headers: token ? { Authorization: 'Bearer ' + token } : {}, signal: AbortSignal.timeout(2500) });
    if (!response.ok) return null;
    return await response.json();
  } catch { return null; }
}

// Editable settings per config file. Only these paths can be changed from the console; everything else in
// the file (owner wxids, chat ids) is kept as is. `path` segments ending in '*' are filled per chat key.
const SCHEMAS = {
  call: { file: 'config/whale-call.json', title: '语音通话', fields: [
    ['enabled', 'bool', '接听来电', '群成员给鲸鲸打语音电话时自动接听。'],
    ['max_per_day', 'int', '每天最多接听', '', 0, 50],
    ['max_minutes', 'int', '单次最长分钟', '', 1, 60],
    ['video', 'bool', '接听视频通话', '关闭时只接语音。'],
    ['outbound.enabled', 'bool', '允许主动打电话', '群里有人让她打给某个成员时拨出。'],
    ['outbound.max_per_day', 'int', '每天最多拨出', '', 0, 50],
    ['outbound.per_target_gap_minutes', 'int', '同一个人间隔分钟', '', 0, 1440],
    ['outbound.quiet_hours.0', 'time', '安静时段开始', '这段时间不打给别人；本人要求打给自己不受限制。'],
    ['outbound.quiet_hours.1', 'time', '安静时段结束', ''],
    ['debug', 'bool', '保存通话截图', '排查问题时打开，会把通话窗口截图和来电录音存到 call\\seen。'],
  ] },
  bili: { file: 'config/whale-bili.json', title: 'B站评论', fields: [
    ['comment', 'bool', '允许发评论', '只有主人在群里要求时才会发。'],
    ['max_comments_per_day', 'int', '每天最多评论', '', 0, 20],
    ['min_gap_minutes', 'int', '两条评论间隔分钟', '', 0, 1440],
    ['request_window_seconds', 'int', '要求有效秒数', '主人的要求在这段时间内有效；她读视频可能要几分钟。', 60, 3600],
    ['auto_reply.replies', 'bool', '自动回复：回复我评论的人', '有人在评论区回复鲸鲸的评论时，用她的人格回一句。'],
    ['auto_reply.at', 'bool', '自动回复：@我的', '评论区里 @鲸鲸 的也回。'],
    ['auto_reply.dm', 'bool', '自动回复：私信', '收到私信时回复（只回文字）。'],
    ['auto_reply.max_per_day', 'int', '自动回复每天上限', '', 0, 100],
    ['auto_reply.interval_minutes', 'int', '检查间隔分钟', '多久看一次新消息。', 2, 120],
  ] },
  video: { file: 'config/whale-video.json', title: '发视频', fields: [
    ['enabled', 'bool', '允许发视频', '关掉后「生成并发布」按钮不可用。'],
    ['model', 'text', '火山引擎模型 ID', '方舟控制台开通的视频生成模型或接入点，例如 doubao-seedance-1-0-lite-i2v-250428。'],
    ['resolution', 'choice:480p,720p,1080p', '分辨率', ''],
    ['ratio', 'choice:16:9,9:16,1:1', '画幅', ''],
    ['duration', 'int', '每段画面秒数', '每张素材图生成一段。', 2, 12],
    ['max_per_day', 'int', '每天最多发布', '', 0, 10],
    ['tid', 'int', 'B站分区 ID', '21 = 日常，138 = 搞笑，171 = 电子竞技，230 = 软件应用。', 1, 999],
  ] },
  moments: { file: 'config/whale-moments.json', title: '朋友圈', defaults: { enabled: true, visibility: 'all', max_per_day: 3, min_gap_minutes: 180, after_sing: true, spontaneous: true, spontaneous_per_day: 1, active_hours: ['10:00', '22:30'] }, fields: [
    ['enabled', 'bool', '允许发朋友圈', ''],
    ['visibility', 'choice:all,private', '可见范围', 'private 只有她自己能看到，用来测试。'],
    ['max_per_day', 'int', '每天最多发', '', 0, 20],
    ['min_gap_minutes', 'int', '两条间隔分钟', '', 0, 1440],
    ['after_sing', 'bool', '唱完歌顺便发一条', '把唱歌片段做成朋友圈视频。'],
    ['spontaneous', 'bool', '自己想发就发', '不用谁要求：像真人一样时不时发生活日常、小感悟，或分享最近看到的好东西（B站视频等）。'],
    ['spontaneous_per_day', 'int', '每天主动发几条', '时间在下面的时段里随机，和其他朋友圈共用每天上限。', 0, 5],
    ['active_hours.0', 'time', '主动发的时段开始', ''],
    ['active_hours.1', 'time', '主动发的时段结束', ''],
  ] },
  components: { file: 'config/whale-components.json', title: '一键启动组件', defaults: COMPONENT_DEFAULTS, fields: [
    ['voice', 'bool', '语音服务', '发语音条和唱歌要用；关掉后鲸鲸只打字。'],
    ['call', 'bool', '来电接听', '机器人的微信来电话时自动接听（需要语音服务）。'],
    ['moments', 'bool', '朋友圈', '允许鲸鲸发朋友圈，细节在「朋友圈设置」里。'],
    ['bili_autoreply', 'bool', 'B站自动回复', '按「B站评论设置」里勾选的类型自动回复。'],
    ['video', 'bool', 'B站发视频', '允许生成并发布视频（需要火山引擎 Key）。'],
  ] },
  admin: { file: 'config/whale-admin.json', title: '群管理', fields: [
    ['max_kicks_per_day', 'int', '每天最多踢人', '', 0, 20],
    ['protect_affinity', 'int', '好感度保护线', '好感度不低于这个值的成员，群主要再确认一次才踢。', 0, 100],
    ['chats.*.kick', 'bool', '允许在「{title}」踢人', '只有群主本人要求时执行。'],
  ] },
  voice: { file: 'config/wechat-voice.json', title: '语音消息', fields: [
    ['chats.*', 'bool', '允许在「{title}」发语音', '关闭后语音和唱歌都退回文字。'],
  ] },
};

function expandFields(name, config) {
  const schema = SCHEMAS[name];
  const chats = Object.entries(config.chats ?? {});
  return schema.fields.flatMap(([field, type, label, help, min, max]) => {
    if (!field.includes('*')) return [{ path: field, type, label, help, min, max }];
    return chats.map(([key, value]) => {
      const title = value?.title ?? config.windows?.[key]?.title ?? key.split(':').at(-1);
      return { path: field.replace('*', key), type, label: label.replace('{title}', title), help, min, max };
    });
  });
}
const getPath = (object, route) => route.split('.').reduce((value, key) => value?.[key], object);
function setPath(object, route, value) { const keys = route.split('.'); const last = keys.pop(); let target = object; for (const key of keys) target = target[key] ??= {}; target[last] = value; }

export function createWhaleCenter({ root, backup, getStatus }) {
  // tell the DSH plugins (dsh-whale-voice) where this client's workspace is, so nothing is tied to one user folder
  try { writeJson(path.join(os.homedir(), '.dsh', 'whale-workspace.json'), { workspace: root, at: Date.now() }); } catch {}
  const whale = file => path.join(WHALE_HOME, file);
  const token = () => { try { return fs.readFileSync(whale('daemon-token.txt'), 'utf8').trim(); } catch { return ''; } };
  let processCache = { at: 0, rows: [] };

  // One PowerShell call lists the processes we care about; the result is reused for a few seconds. Get-Process is
  // quick for the two apps; WMI is only asked for python command lines (to tell the daemons apart). A failed or
  // slow query keeps the previous answer instead of reporting everything as stopped.
  async function processes() {
    if (Date.now() - processCache.at < 5000) return processCache.rows;
    const rows = await new Promise(resolve => {
      const script = "$a=@(Get-Process -Name Weixin,'DeepSeek Harness' -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{ProcessId=$_.Id;Name=$_.ProcessName+'.exe';ExecutablePath=$_.Path;CommandLine=''} });"
        + "$b=@(Get-CimInstance Win32_Process -Filter \"Name='python.exe'\" | Select-Object ProcessId,Name,CommandLine,ExecutablePath);"
        + "ConvertTo-Json -Compress -InputObject @($a+$b)";
      const child = spawn(windowsPowerShellExecutable(), ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
      let output = ''; child.stdout.on('data', chunk => { output += chunk; });
      const timer = setTimeout(() => { child.kill(); resolve(null); }, 20000);
      child.on('close', () => { clearTimeout(timer); try { const parsed = JSON.parse(output || '[]'); resolve(Array.isArray(parsed) ? parsed : [parsed]); } catch { resolve(null); } });
      child.on('error', () => resolve(null));
    });
    if (rows) processCache = { at: Date.now(), rows };
    else processCache = { ...processCache, at: Date.now() - 4000 };  // retry soon, keep what we knew
    return processCache.rows;
  }
  const find = (rows, test) => rows.filter(row => test(String(row.CommandLine ?? ''), String(row.ExecutablePath ?? ''), String(row.Name ?? '')));

  // Map state: which built-in circles the owner has folded away, and the plugins installed from the map's
  // search bar. A plugin counts as installed when the DSH desktop profile lists it and pnpm put it on disk.
  const MAP_FILE = path.join(root, 'state', 'whale-map.json'), PLUGINS_FILE = path.join(root, 'state', 'whale-plugins.json'), PENDING_FILE = path.join(root, 'state', 'whale-plugin-pending.json');
  function plugins(dshRunning) {
    const registry = optionalJson(PLUGINS_FILE, { plugins: [] }).plugins ?? [];
    const profile = optionalJson(path.join(DSH_PROFILE, 'package.json'));
    const deps = profile.dependencies ?? {}, bundles = profile.dsh?.profile?.bundles ?? [];
    const pending = optionalJson(PENDING_FILE, null);
    return registry.filter(p => p && typeof p.name === 'string').map(p => {
      const installed = !!deps[p.name] && fs.existsSync(path.join(DSH_PROFILE, 'node_modules', ...p.name.split('/')));
      return { name: p.name, title: p.title || p.name, repo: p.repo ?? '', url: p.url ?? '', description: p.description ?? '', version: p.version ?? '', verdict: p.verdict ?? '',
        findings: p.findings && typeof p.findings === 'object' ? p.findings : {}, installedAt: p.installedAt ?? null, installed, bundled: bundles.includes(p.name), loaded: installed && dshRunning,
        pending: pending?.name === p.name ? pending.op : '' };
    });
  }
  function scanRepo(url) {
    const match = /github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?].*)?$/i.exec(String(url ?? '').trim());
    if (!match) throw fault('只支持 github.com/<owner>/<repo> 这样的链接。');
    if (!fs.existsSync(whale('scout/scan_one.py'))) throw fault('缺少扫描脚本 scout/scan_one.py。');
    const python = fs.existsSync(BILI_PYTHON) ? BILI_PYTHON : 'python';
    return new Promise((resolve, reject) => {
      const child = spawn(python, ['-X', 'utf8', whale('scout/scan_one.py'), `https://github.com/${match[1]}/${match[2]}`], { windowsHide: true });
      let out = '', err = '';
      const timer = setTimeout(() => { try { child.kill(); } catch {} reject(fault('扫描超时（90 秒），GitHub 可能连不上。')); }, 90000);
      child.stdout.on('data', chunk => { out += chunk; }); child.stderr.on('data', chunk => { err += chunk; });
      child.on('error', error => { clearTimeout(timer); reject(fault('无法启动扫描：' + error.message)); });
      child.on('close', () => {
        clearTimeout(timer);
        const line = out.trim().split('\n').filter(Boolean).at(-1) ?? '';
        let result = null;
        try { result = JSON.parse(line); } catch { reject(fault('扫描没有返回结果：' + (err.trim().split('\n').at(-1) ?? '').slice(0, 200))); return; }
        if (!result.ok) { reject(fault(result.error || '扫描失败')); return; }
        resolve(result);
      });
    });
  }
  function queuePlugin(body = {}) {
    const op = body.op === 'remove' ? 'remove' : 'add';
    const name = String(body.name ?? '');
    if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name)) throw fault('插件名不合法。');
    const repo = String(body.repo ?? '');
    if (op === 'add') {
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw fault('来源必须是 GitHub 的 owner/repo。');
      if (body.verdict === 'veto') throw fault('扫描判定这个插件不可安装。');
      if (!body.is_plugin) throw fault('这个仓库不是 DSH 插件，无法自动安装。');
      if (!fs.existsSync(DSH_CLI)) throw fault('找不到 DSH 自带的命令行工具，无法安装。');
    }
    const pending = { op, name, repo, spec: op === 'add' ? 'github:' + repo : '', url: op === 'add' ? 'https://github.com/' + repo : '', title: String(body.title || name.split('/').pop()).slice(0, 60),
      description: String(body.package_description || body.description || '').slice(0, 300), version: String(body.version ?? '').slice(0, 40), verdict: String(body.verdict ?? ''),
      findings: body.findings && typeof body.findings === 'object' ? body.findings : {}, queuedAt: Date.now() };
    writeJson(PENDING_FILE, pending);
    return pending;
  }
  // ---- first-run checks, the DeepSeek key (kept only in state/whale-secrets.json, never returned), balance, chat ----
  const SECRETS_FILE = path.join(root, 'state', 'whale-secrets.json');
  const secrets = () => optionalJson(SECRETS_FILE, {});
  const deepseekKey = () => { const key = secrets().deepseekKey; return typeof key === 'string' ? key : ''; };
  async function deepseek(pathname, init = {}, key = deepseekKey()) {
    if (!key) throw fault('还没有填 DeepSeek API Key。', 428);
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 20000);
    try {
      const response = await fetch('https://api.deepseek.com' + pathname, { method: init.method ?? 'GET', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: init.body ? JSON.stringify(init.body) : undefined, signal: controller.signal });
      const text = await response.text(); let data = null; try { data = JSON.parse(text); } catch {}
      if (response.status === 401) throw fault('DeepSeek 不接受这个 API Key（401）。', 401);
      if (response.status === 402) throw fault('DeepSeek 账户余额不足（402），先充值再试。', 402);
      if (!response.ok) throw fault('DeepSeek 接口返回 ' + response.status + (data?.error?.message ? '：' + data.error.message : ''), 502);
      return data;
    } catch (error) {
      if (error.status) throw error;
      throw fault('连不上 DeepSeek：' + (error.name === 'AbortError' ? '超时' : error.message), 504);
    } finally { clearTimeout(timer); }
  }
  let balanceCache = { at: 0, value: null };
  async function balance(force = false) {
    if (!deepseekKey()) return { configured: false };
    if (!force && balanceCache.value && Date.now() - balanceCache.at < 60000) return balanceCache.value;
    try {
      const data = await deepseek('/user/balance');
      const value = { configured: true, available: data.is_available === true, at: Date.now(), topUpUrl: 'https://platform.deepseek.com/top_up',
        balances: (data.balance_infos ?? []).map(b => ({ currency: b.currency, total: b.total_balance, granted: b.granted_balance, topped: b.topped_up_balance })) };
      balanceCache = { at: Date.now(), value };
      return value;
    } catch (error) { return { configured: true, error: error.message, at: Date.now(), stale: balanceCache.value }; }
  }
  async function saveSecret(body = {}) {
    if ('volcengineKey' in body) {
      const volc = String(body.volcengineKey ?? '').trim();
      if (volc && !/^[A-Za-z0-9_-]{16,}$/.test(volc)) throw fault('这不像火山引擎方舟的 API Key。');
      writeJson(SECRETS_FILE, { ...secrets(), volcengineKey: volc }); try { fs.chmodSync(SECRETS_FILE, 0o600); } catch {}
      return { volcengineKey: !!volc };
    }
    const key = String(body.deepseekKey ?? '').trim();
    if (!key) { writeJson(SECRETS_FILE, { ...secrets(), deepseekKey: '' }); balanceCache = { at: 0, value: null }; return { configured: false }; }
    if (!/^sk-[A-Za-z0-9_-]{16,}$/.test(key)) throw fault('这不像 DeepSeek 的 API Key（应以 sk- 开头的一串字母数字）。');
    await deepseek('/user/balance', {}, key);  // the key must work before it is kept
    writeJson(SECRETS_FILE, { ...secrets(), deepseekKey: key }); try { fs.chmodSync(SECRETS_FILE, 0o600); } catch {}
    balanceCache = { at: 0, value: null };
    return balance(true);
  }
  function envCheck() {
    const config = optionalJson(path.join(root, 'config', 'wechatagent.json'));
    const has = file => typeof file === 'string' && !!file && fs.existsSync(file);
    const dshExe = config.runtime?.dshDesktop || path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe');
    const reader = optionalJson(path.join(root, 'state', 'weflow', 'WeFlow-config.json'));
    const hookDir = path.join(root, 'state', 'hook');
    const wechat = fs.existsSync(hookDir) && fs.readdirSync(hookDir).some(name => /^wechat-/.test(name) && fs.existsSync(path.join(hookDir, name, 'Weixin.exe')));
    const onPath = cmd => { try { return spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { windowsHide: true, timeout: 5000 }).status === 0; } catch { return false; } };
    const chats = (config.wechat?.whitelist?.groups?.length ?? 0) + (config.wechat?.whitelist?.private?.length ?? 0);
    const readerOk = !!reader.dbPath && !!reader.myWxid && !!reader.decryptKey;
    const gh = onPath('gh'), voice = fs.existsSync(path.join(WHALE_HOME, 'asr-venv')) && fs.existsSync(path.join(WHALE_HOME, 'feiyu')), bili = fs.existsSync(BILI_PYTHON);
    const dshPatch = (() => { try { return fs.readFileSync(path.join(DSH_PROFILE, 'cordis.patch.yml'), 'utf8'); } catch { return ''; } })();
    const dshDone = /id:\s*ui-settings-account[\s\S]{0,400}?step:\s*done/.test(dshPatch);
    const profilePkg = optionalJson(path.join(DSH_PROFILE, 'package.json'));
    const registered = name => !!profilePkg.dependencies?.[name] && (profilePkg.dsh?.profile?.bundles ?? []).includes(name);
    const bridgeDir = path.join(root, 'packages', 'dsh-social-bridge-plugin');
    const voicePlugin = fs.existsSync(path.join(WHALE_HOME, 'dsh-whale-voice', 'index.js'));
    const pluginsOk = registered('dsh-social-bridge-plugin') && (!voicePlugin || registered('dsh-whale-voice'));
    const pathSaved = has(config.runtime?.dshDesktop);
    const checks = [
      { id: 'dsh', required: true, label: 'DeepSeek Harness（DSH）', ok: has(dshExe), detail: has(dshExe) ? (pathSaved ? '已安装' : '已安装；点「装进 DSH」时会一起记下它的位置') : '没找到 DSH 程序。鲸鲸靠它调用模型：下载安装后再点「重新检查」', fix: has(dshExe) ? null : { link: 'https://www.deepseek.com/harness/', text: '下载安装 DSH' } },
      { id: 'dshAccount', required: true, label: 'DSH 首次设置（登录）', ok: dshDone, detail: dshDone ? '已完成' : '打开 DSH，按它的向导登录 DeepSeek 账号或填入 API Key（和下面那个 Key 是同一个），走到聊天界面就算完成', fix: has(dshExe) ? { action: 'dsh-open', text: '打开 DSH' } : null },
      { id: 'dshPlugin', required: true, label: 'DSH 里的微信插件', ok: pluginsOk, detail: pluginsOk ? '已登记' + (voicePlugin ? '（含语音组件）' : '') : fs.existsSync(bridgeDir) ? '鲸鲸靠这个插件在 DSH 和微信之间传话；点一下自动装进 DSH 并重开它' + (voicePlugin ? '，语音组件一起装' : '') : '安装包不完整，缺少 packages/dsh-social-bridge-plugin', fix: has(dshExe) && fs.existsSync(DSH_CLI) && dshDone && fs.existsSync(bridgeDir) ? { whaleAction: 'whale-dsh-setup', text: '装进 DSH' } : null },
      { id: 'dshCli', required: false, label: 'DSH 命令行', ok: fs.existsSync(DSH_CLI), detail: fs.existsSync(DSH_CLI) ? '可以从搜索栏安装插件' : '从搜索栏装插件要用到，它随 DSH 一起安装' },
      { id: 'python', required: true, label: '内置 Python 运行时', ok: has(config.runtime?.python), detail: has(config.runtime?.python) ? '完整' : '安装包不完整，请重新安装（会保留数据）' },
      { id: 'wechat', required: true, label: '机器人的微信客户端', ok: wechat, detail: wechat ? '已就位' : '缺少匹配版本的微信客户端（4.1.10.27）', fix: { action: 'setup', text: '验证内置环境' } },
      { id: 'reader', required: true, label: '微信读取凭据', ok: readerOk, detail: readerOk ? '已配置' : '第一次要让客户端读到机器人微信的数据库', fix: { hash: '#settings/connections', text: '去配置' } },
      { id: 'key', required: true, label: 'DeepSeek API Key', ok: !!deepseekKey(), detail: deepseekKey() ? '已保存，只存在这台电脑上' : '用来显示余额、以及搜索栏里和 DeepSeek 聊天找插件', fix: { input: 'deepseekKey', link: 'https://platform.deepseek.com/api_keys', text: '去 DeepSeek 开放平台创建' } },
      { id: 'chats', required: false, label: '允许的聊天', ok: chats > 0, detail: chats > 0 ? `${chats} 个` : '还没有选择允许鲸鲸参与的聊天，启动后群里不会有回复', fix: { focus: 'chats', text: '去添加' } },
      { id: 'gh', required: false, label: 'GitHub 命令行（gh）', ok: gh, detail: gh ? '可以扫描 GitHub 上的插件' : '装插件前的安全扫描要用它', fix: { link: 'https://cli.github.com/', text: '安装 gh' } },
      { id: 'voice', required: false, label: '语音组件', ok: voice, detail: voice ? '已就位' : '唱歌与语音条需要 WhaleVoice 组件，没有也能聊天' },
      { id: 'bili', required: false, label: 'B站组件', ok: bili, detail: bili ? '已就位' : '刷B站与评论需要 dsh-bili-scroll 的运行环境' },
    ];
    return { checks, ready: checks.every(c => c.ok || !c.required), missing: checks.filter(c => !c.ok).map(c => c.id), components: componentsOn(), componentLabels: COMPONENT_LABELS };
  }
  const componentsOn = () => ({ ...COMPONENT_DEFAULTS, ...optionalJson(path.join(root, 'config', 'whale-components.json')) });
  // 一键启动 on a machine that has DSH but never told the client where: record the default install path
  function ensureDshPath() {
    const file = path.join(root, 'config', 'wechatagent.json');
    const config = optionalJson(file);
    if (typeof config.runtime?.dshDesktop === 'string' && config.runtime.dshDesktop && fs.existsSync(config.runtime.dshDesktop)) return config.runtime.dshDesktop;
    const candidate = path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe');
    if (!fs.existsSync(candidate)) throw fault('没找到 DSH 程序，先安装 DSH。');
    config.runtime = { ...config.runtime, dshDesktop: candidate };
    backup(file);
    fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
    return candidate;
  }
  // the search bar's chat: DeepSeek with three read-only tools (registry search, GitHub search, repo scan)
  const REGISTRY_URL = 'https://dsh.works/awesome-dsh-plugins/plugins.json';
  let registryCache = { at: 0, items: [] };
  async function registry() {
    if (registryCache.items.length && Date.now() - registryCache.at < 3600000) return registryCache.items;
    const response = await fetch(REGISTRY_URL, { signal: AbortSignal.timeout(20000) });
    const data = await response.json();
    const items = (Array.isArray(data) ? data : data.plugins ?? data.items ?? []).filter(item => item && typeof item.repo === 'string');
    registryCache = { at: Date.now(), items };
    return items;
  }
  function searchRegistry(items, query) {
    const terms = String(query ?? '').toLowerCase().split(/[\s,，、/]+/).filter(Boolean);
    if (!terms.length) return [];
    return items.map(item => {
      const text = `${item.name ?? ''} ${item.description ?? ''} ${item.repo}`.toLowerCase();
      const hits = terms.filter(term => text.includes(term)).length;
      return { item, score: hits + Math.min(1, Math.log10((item.stars ?? 0) + 1) / 3) };
    }).filter(x => x.score >= 1).sort((a, b) => b.score - a.score).slice(0, 8)
      .map(({ item }) => ({ name: item.name, repo: item.repo, description: String(item.description ?? '').slice(0, 200), stars: item.stars ?? 0, verifiedAgainst: item.verifiedAgainst ?? '' }));
  }
  function searchGithub(query) {
    try {
      const out = spawnSync('gh', ['search', 'repos', String(query ?? '').slice(0, 80), '--limit', '8', '--json', 'fullName,description,stargazersCount,updatedAt'], { windowsHide: true, encoding: 'utf8', timeout: 30000 });
      if (out.status !== 0) return [];
      return JSON.parse(out.stdout || '[]').map(r => ({ name: r.fullName.split('/').pop(), repo: r.fullName, description: String(r.description ?? '').slice(0, 200), stars: r.stargazersCount ?? 0, updated: (r.updatedAt || '').slice(0, 10) }));
    } catch { return []; }
  }
  const ASK_TOOLS = [
    { type: 'function', function: { name: 'search_plugins', description: '在 DSH 插件登记表（dsh.works）里按关键词找插件，中英文关键词都可以', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
    { type: 'function', function: { name: 'search_github', description: '在 GitHub 上搜仓库；关键词里加上 dsh 或 deepseek-harness 更准', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
    { type: 'function', function: { name: 'scan_repo', description: '只读扫描一个 GitHub 仓库：是不是 DSH 插件、代码里有没有需要注意的地方。推荐安装前必须扫', parameters: { type: 'object', properties: { repo: { type: 'string', description: 'owner/repo' } }, required: ['repo'] } } },
  ];
  const ASK_SYSTEM = `你是「鲸鲸启动！」客户端里的助手。主人在微信群里跑着一个叫鲸鲸的机器人（基于 DeepSeek Harness，简称 DSH），你帮主人找、评估 DSH 插件，也可以聊聊机器人本身。
规则：
1. 主人想要某种功能时，先用 search_plugins 搜插件登记表，结果不够再用 search_github（关键词加 dsh 或 deepseek-harness）。
2. 推荐前对候选逐个 scan_repo；只推荐 is_plugin 为真且 verdict 不是 veto 的；verdict 是 review 的要说明需要注意什么。
3. 用简体中文，简短：每个候选说清是什么、为什么合适、要注意什么。安装由主人在卡片上点按钮确认，你不要说已经安装了。
4. 闲聊或问机器人的事直接回答，不必搜。`;
  async function ask(body = {}) {
    const message = String(body.message ?? '').trim().slice(0, 2000);
    if (!message) throw fault('说点什么吧。');
    const history = (Array.isArray(body.history) ? body.history : []).slice(-10).filter(m => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string').map(m => ({ role: m.role, content: m.content.slice(0, 2000) }));
    const messages = [{ role: 'system', content: ASK_SYSTEM }, ...history, { role: 'user', content: message }];
    const candidates = new Map();
    const remember = (list, extra = {}) => { for (const r of list) if (r?.repo) candidates.set(r.repo, { ...candidates.get(r.repo), ...r, ...extra }); };
    for (let round = 0; round < 6; round++) {
      const data = await deepseek('/chat/completions', { method: 'POST', body: { model: 'deepseek-chat', messages, tools: ASK_TOOLS, temperature: 0.3, max_tokens: 1200 }, timeoutMs: 90000 });
      const reply = data.choices?.[0]?.message;
      if (!reply) throw fault('DeepSeek 没有返回内容。', 502);
      messages.push(reply);
      const calls = reply.tool_calls ?? [];
      if (!calls.length) return { reply: reply.content ?? '', candidates: [...candidates.values()], usage: data.usage };
      for (const call of calls) {
        let args = {}; try { args = JSON.parse(call.function?.arguments || '{}'); } catch {}
        let result;
        try {
          if (call.function.name === 'search_plugins') { result = searchRegistry(await registry(), args.query ?? message); remember(result); }
          else if (call.function.name === 'search_github') { result = searchGithub(args.query ?? message); remember(result); }
          else if (call.function.name === 'scan_repo') {
            const scan = await scanRepo('https://github.com/' + String(args.repo ?? '').replace(/^https?:\/\/github\.com\//, ''));
            result = { repo: scan.repo, name: scan.name, version: scan.version, verdict: scan.verdict, findings: scan.findings, is_plugin: scan.is_plugin, installed: scan.installed, description: scan.package_description || scan.description, stars: scan.stars, license: scan.license, only_other: scan.only_other };
            remember([result], { scan });
          } else result = { error: '未知工具' };
        } catch (error) { result = { error: error.message }; }
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 12000) });
      }
    }
    return { reply: '查了几轮还没有定论，换个说法再问问？', candidates: [...candidates.values()] };
  }

  const ID_OK = id => /^[\w:.@/-]+$/.test(id) && id.length <= 120;
  const cleanIds = list => [...new Set((Array.isArray(list) ? list : []).map(String).filter(ID_OK))].slice(0, 300);
  const cleanName = name => String(name ?? '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 24);
  const DEFAULT_HIDDEN = ['publish', 'scout'];
  function mapRead() {
    if (!fs.existsSync(MAP_FILE)) return { hidden: [...DEFAULT_HIDDEN], labels: {}, order: [], folders: [] };
    const saved = optionalJson(MAP_FILE, {});
    return { hidden: cleanIds(saved.hidden), labels: Object.fromEntries(Object.entries(saved.labels ?? {}).filter(([id, name]) => ID_OK(id) && cleanName(name)).map(([id, name]) => [id, cleanName(name)])),
      order: cleanIds(saved.order), folders: (Array.isArray(saved.folders) ? saved.folders : []).filter(f => f && /^folder:[\w-]+$/.test(String(f.id))).slice(0, 40).map(f => ({ id: String(f.id), name: cleanName(f.name) || '文件夹', items: cleanIds(f.items) })) };
  }
  const PENDING_VIDEO = path.join(root, 'state', 'whale-video-pending.json');
  function queueVideo(body = {}) {
    const prompt = String(body.prompt ?? '').trim().slice(0, 1000);
    if (prompt.length < 4) throw fault('先写清楚这条视频要讲什么。');
    const images = [...new Set((Array.isArray(body.images) ? body.images : []).map(String))].filter(p => /\.(png|jpe?g|webp|bmp)$/i.test(p) && path.isAbsolute(p) && fs.existsSync(p)).slice(0, 6);
    if (!body.dry && !componentsOn().video) throw fault('「一键启动组件」里关着 B站发视频。');
    if (!body.dry && !secrets().volcengineKey) throw fault('先填火山引擎 API Key。');
    if (!secrets().deepseekKey) throw fault('先填 DeepSeek API Key（写文案要用）。');
    const pending = { prompt, images, publish: body.publish !== false && !body.dry, dry: !!body.dry, title: String(body.title ?? '').trim().slice(0, 80), queuedAt: Date.now() };
    writeJson(PENDING_VIDEO, pending);
    return { ...pending, images: images.length };
  }
  // the auto-reply cycle runs on its own clock while any of its switches is on
  let autoReplyBusy = false, autoReplyLast = 0;
  function autoReplyTick() {
    try {
      const a = optionalJson(path.join(root, 'config/whale-bili.json')).auto_reply ?? {};
      if (!(a.replies || a.at || a.dm) || autoReplyBusy || !componentsOn().bili_autoreply) return;
      if (!fs.existsSync(BILI_PYTHON) || !fs.existsSync(whale('bili_autoreply.py'))) return;
      const every = Math.max(2, Number(a.interval_minutes) || 10) * 60000;
      if (Date.now() - autoReplyLast < every) return;
      autoReplyLast = Date.now(); autoReplyBusy = true;
      const child = spawn(BILI_PYTHON, ['-X', 'utf8', whale('bili_autoreply.py'), '--once'], { windowsHide: true, cwd: WHALE_HOME });
      let out = '';
      child.stdout.on('data', chunk => { out += chunk; });
      child.on('error', () => { autoReplyBusy = false; });
      child.on('close', () => { autoReplyBusy = false; });
      setTimeout(() => { try { child.kill(); } catch {} }, 240000);
    } catch { autoReplyBusy = false; }
  }
  const autoReplyTimer = setInterval(autoReplyTick, 60000); autoReplyTimer.unref?.();

  // 「反馈问题或建议」：客户端把一封邮件（正文、内嵌图、附件、可选诊断信息）交给 api.ideahubs.org 转发到支持邮箱。
  // 密钥、聊天记录、微信 id 一概不随诊断信息走；诊断信息只有版本、系统、环境检查的勾叉和组件开关。
  const FEEDBACK_URL = process.env.WHALE_FEEDBACK_URL || 'https://api.ideahubs.org/api/support/feedback-mail';
  const FEEDBACK_TO = 'support@ideahubs.org';
  async function feedback(body = {}) {
    const subject = String(body.subject ?? '').trim().slice(0, 120);
    if (!subject) throw fault('先写一个主题。');
    const text = String(body.text ?? '').slice(0, 10000);
    const html = String(body.html ?? '').slice(0, 60000);
    if (!text.trim() && !html.replace(/<[^>]+>/g, '').trim() && !/<img/i.test(html)) throw fault('写点内容再发。');
    const replyTo = String(body.replyTo ?? '').trim().slice(0, 120);
    if (replyTo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyTo)) throw fault('邮箱格式不对。');
    const attachments = (Array.isArray(body.attachments) ? body.attachments : []).slice(0, 5).map(a => ({
      filename: String(a?.filename ?? '附件').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || '附件',
      contentType: String(a?.contentType ?? 'application/octet-stream').slice(0, 80),
      content: String(a?.content ?? '').replace(/[\r\n]/g, ''),
      ...(a?.contentId ? { contentId: String(a.contentId).replace(/[^\w.-]/g, '').slice(0, 80) } : {}),
    })).filter(a => a.content);
    let total = 0;
    for (const a of attachments) {
      if (!/^[A-Za-z0-9+/=]+$/.test(a.content)) throw fault(`附件「${a.filename}」不是有效的文件内容。`);
      const bytes = Math.floor(a.content.length * 3 / 4);
      if (bytes > 4 * 1024 * 1024) throw fault(`附件「${a.filename}」超过 4MB。`);
      total += bytes;
    }
    if (total > 8 * 1024 * 1024) throw fault('附件合计超过 8MB。');
    const meta = {};
    if (body.diagnostics !== false) {
      const dist = optionalJson(path.join(root, 'config', 'distribution.json'));
      meta['客户端版本'] = String(dist.version ?? '未知').slice(0, 40);
      meta['系统'] = `${os.type()} ${os.release()} ${os.arch()}`.slice(0, 80);
      try { const env = envCheck(); meta['环境检查'] = env.checks.map(c => `${c.ok ? '✓' : '✗'}${c.label}`).join(' ').slice(0, 400); } catch {}
      meta['一键启动组件'] = (Object.entries(componentsOn()).filter(([, on]) => on).map(([k]) => COMPONENT_LABELS[k]).join('、') || '无').slice(0, 200);
      meta['发送时间'] = new Date().toString().slice(0, 60);
    }
    const payload = { app: '鲸鲸启动！', subject, text, ...(html ? { html } : {}), ...(replyTo ? { replyTo } : {}), meta, attachments };
    let response;
    try {
      response = await fetch(FEEDBACK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(90000) });
    } catch (error) {
      throw fault(`连不上反馈服务器（${error?.cause?.code ?? error?.name ?? '网络错误'}）。可以改用系统邮件发到 ${FEEDBACK_TO}。`, 502);
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw fault(response.status === 404 ? `反馈服务器还没开通这个入口。可以改用系统邮件发到 ${FEEDBACK_TO}。` : data.message ? `反馈服务器没有接收：${data.message}` : `反馈服务器返回 ${response.status}。`, response.status === 429 ? 429 : 502);
    return { ok: true, to: data.to ?? FEEDBACK_TO };
  }

  // ---- the chat bar: every message goes to the "鲸鲸启动！ 控制台" session inside the running DSH (dsh-whale-voice's
  // console service on 7869) and the reply comes back here. Task tags prepend the client doc path and a plan.
  const CONSOLE_PORT = 7869;
  const CONSOLE_TASKS = [
    { id: 'install', label: '安装组件', hint: '粘贴 GitHub 链接或说出想要的功能', prompt: '[任务：安装组件]\n客户端说明：{doc}\n先完整读客户端说明的 §2、§3，再执行：1) 弄清要装的仓库（给了链接就用链接，只给功能描述就先在 dsh.works 插件登记表或 GitHub 上找候选并说明理由）；2) 用 scan_one.py 做只读扫描并把结论告诉主人（veto 不装，review 要讲清 findings）；3) 主人在这条消息里已经明确要求安装时，优先走 state/whale-plugin-pending.json + scripts/whale-plugin.ps1 的客户端安装路径，否则给出计划等主人确认；4) 若插件有设置项或需要对接星图，按 §3「与客户端对接」处理；5) 最后汇报改了什么、哪些要主人点一下。\n主人说：{input}' },
    { id: 'diagnose', label: '排查问题', hint: '描述现象，它会去读日志和环境检查', prompt: '[任务：排查问题]\n客户端说明：{doc}\n先读客户端说明的 §2、§5、§6，再用文件工具看相关日志与状态（只读；不要删任何文件、不要读密钥文件），必要时调用控制台 API 看环境检查。给出：现象 → 证据（文件与关键行）→ 原因 → 建议主人在客户端点什么或改什么。\n主人说：{input}' },
    { id: 'config', label: '改设置', hint: '说要改什么，它会改对应的 config/whale-*.json', prompt: '[任务：改设置]\n客户端说明：{doc}\n先读客户端说明的 §4。确定要改的是哪个表单、哪个字段，改运行工作区里对应的 config/whale-*.json（保持字段、类型、范围），改完把改动前后的值列出来；config/wechatagent.json 不要手改，涉及它就告诉主人在客户端哪个圆圈里改。\n主人说：{input}' },
  ];
  const consoleToken = () => { const file = whale('daemon-token.txt'); return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : ''; };
  async function consoleCall(route, body) {
    const token = consoleToken();
    if (!token) throw fault('对话栏需要 WhaleVoice 组件里的 DSH 插件（dsh-whale-voice），这台机器上还没有。', 503);
    let response;
    try {
      response = await fetch(`http://127.0.0.1:${CONSOLE_PORT}${route}`, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
    } catch { throw fault('连不上 DSH 里的控制台会话。先点一键启动把 DSH 打开并登录；刚重开 DSH 的话等它加载完插件再试。', 503); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw fault(data.error === 'CONSOLE_BUSY' ? '上一句还在处理中，等它说完再发。' : data.error === 'CONSOLE_PRESET_UNAVAILABLE' ? 'DSH 还没加载控制台预设，完整重开一次 DSH。' : `DSH 会话出错：${data.error ?? response.status}`, response.status === 409 ? 409 : 502);
    return data;
  }
  async function chatHealth() {
    const status = await getStatus();
    const dshUp = !!status?.services?.find?.(s => s.id === 'dsh')?.ready;
    let service = null, error = '';
    if (dshUp) { try { service = await consoleCall('/health'); } catch (e) { error = e.message; } }
    const ready = dshUp && !!service?.ok;
    return { ready, dshUp, running: !!service?.running, sessionId: service?.sessionId ?? null, reason: ready ? '' : !dshUp ? '对话栏要先启动 DSH 并登录：点中间的一键启动。' : error, tasks: CONSOLE_TASKS.map(({ id, label, hint }) => ({ id, label, hint })), doc: path.join(root, 'docs', 'WHALE_CLIENT.md') };
  }
  async function chatSend(body = {}) {
    const input = String(body.message ?? '').trim().slice(0, 12000);
    if (!input) throw fault('说点什么吧。');
    const task = CONSOLE_TASKS.find(t => t.id === body.task);
    const doc = path.join(root, 'docs', 'WHALE_CLIENT.md');
    const message = task ? task.prompt.replace('{doc}', doc).replace('{input}', input) : input;
    const turn = await consoleCall('/chat', { message });
    return { ...turn, task: task?.id ?? null };
  }
  const chatTurn = id => consoleCall('/turn?id=' + encodeURIComponent(String(id ?? '')));
  const chatCancel = () => consoleCall('/cancel', {});

  function mapWrite(body = {}) {
    const current = mapRead();
    const next = {
      hidden: 'hidden' in body ? cleanIds(body.hidden) : current.hidden,
      labels: 'labels' in body ? Object.fromEntries(Object.entries(body.labels && typeof body.labels === 'object' ? body.labels : {}).filter(([id, name]) => ID_OK(id) && cleanName(name)).slice(0, 300).map(([id, name]) => [id, cleanName(name)])) : current.labels,
      order: 'order' in body ? cleanIds(body.order) : current.order,
      folders: 'folders' in body ? (Array.isArray(body.folders) ? body.folders : []).filter(f => f && /^folder:[\w-]+$/.test(String(f.id))).slice(0, 40).map(f => ({ id: String(f.id), name: cleanName(f.name) || '文件夹', items: cleanIds(f.items) })) : current.folders,
    };
    writeJson(MAP_FILE, next);
    return next;
  }

  async function overview() {
    const rows = await processes();
    const botWeChat = find(rows, (cmd, exe, name) => name === 'Weixin.exe' && /WeChatAgent/i.test(exe) && !/--type=/.test(cmd));
    const otherWeChat = find(rows, (cmd, exe, name) => name === 'Weixin.exe' && !/WeChatAgent/i.test(exe) && !/--type=/.test(cmd));
    const dsh = find(rows, (cmd, exe, name) => name === 'DeepSeek Harness.exe' && !/--type=/.test(cmd));
    const voiceDaemon = find(rows, cmd => /whale_voice_daemon\.py/.test(cmd));
    const callWatcher = find(rows, cmd => /call_watch\.py/.test(cmd));
    const singing = find(rows, cmd => /sing_song\.py/.test(cmd));
    const [voice, feiyu, status] = await Promise.all([health(VOICE_PORT, token()), health(FEIYU_PORT, token()), getStatus().catch(() => null)]);
    const quota = optionalJson(whale('state/quota.json'));
    const images = optionalJson(whale('state/image-quota.json'));
    const calls = optionalJson(whale('state/calls.json'), { calls: [] }).calls ?? [];
    const callsOut = optionalJson(whale('state/calls-out.json'), { calls: [] }).calls ?? [];
    const moments = optionalJson(whale('state/moments.json'), { posts: [] }).posts ?? [];
    const comments = optionalJson(whale('state/bili-comments.json'), { posts: [] }).posts ?? [];
    const affinity = optionalJson(whale('state/affinity.json'));
    const callConfig = optionalJson(path.join(root, 'config/whale-call.json'));
    const momentsConfig = optionalJson(path.join(root, 'config/whale-moments.json'));
    const biliConfig = optionalJson(path.join(root, 'config/whale-bili.json'));
    const adminConfig = optionalJson(path.join(root, 'config/whale-admin.json'));
    const dutyConfig = optionalJson(path.join(DUTY_HOME, 'config.json'));
    const dutyState = optionalJson(path.join(DUTY_HOME, 'state.json'));
    const reports = fs.existsSync(whale('scout/reports')) ? fs.readdirSync(whale('scout/reports')).filter(name => /^\d{4}-\d{2}-\d{2}\.md$/.test(name)).sort() : [];
    const credential = path.join(DUTY_HOME, 'bili_credential.json');
    const voiceToday = Object.entries(quota).filter(([key]) => !key.startsWith('sing:')).reduce((sum, [, stamps]) => sum + sinceMidnight(stamps), 0);
    const singToday = Object.entries(quota).filter(([key]) => key.startsWith('sing:')).reduce((sum, [, stamps]) => sum + sinceMidnight(stamps), 0);
    const members = Object.values(affinity).flatMap(chat => Object.values(chat ?? {})).filter(item => typeof item?.score === 'number');
    const stickersMade = fs.existsSync(whale('made')) ? fs.readdirSync(whale('made')).length : 0;
    const watcherLine = lastLine(whale('call/calls.log'));
    const sing = lastLine(whale('sing.log'));
    return {
      updatedAt: Date.now(),
      plugins: plugins(dsh.length > 0),
      map: mapRead(),
      components: componentsOn(),
      wechat: {
        bot: { running: botWeChat.length > 0, pid: botWeChat[0]?.ProcessId ?? null },
        other: otherWeChat.length,
        dsh: { running: dsh.length > 0 },
        services: status?.services ?? [], ready: status?.ready === true, servicesRunning: status?.running === true,
        pendingApply: status?.pendingApply === true, dshRestartRequired: status?.dshRestartRequired === true,
      },
      voice: {
        daemon: { running: voiceDaemon.length > 0, healthy: voice?.ok === true, loaded: voice?.loaded === true },
        feiyu: { healthy: feiyu?.ok === true, style: feiyu?.style ?? '' },
        today: { voice: voiceToday, voiceLimit: 12, sing: singToday, singLimit: 6 },
        singing: singing.length > 0, lastSing: sing.slice(0, 200), lastBubble: lastLine(whale('bubble.log')).slice(0, 200),
      },
      call: {
        watcher: { running: callWatcher.length > 0, ready: /watcher ready/.test(watcherLine), lastLine: watcherLine.slice(0, 160) },
        today: { inbound: calls.filter(item => item.day === today()).length, inboundLimit: callConfig.max_per_day ?? 0, outbound: sinceMidnight(callsOut.map(item => item.at)), outboundLimit: callConfig.outbound?.max_per_day ?? 0 },
        enabled: callConfig.enabled === true, outboundEnabled: callConfig.outbound?.enabled === true,
        recent: [...calls.slice(-3).map(item => ({ kind: 'in', who: item.caller, at: item.at * 1000, seconds: item.seconds })), ...callsOut.slice(-3).map(item => ({ kind: 'out', who: item.target, at: item.at, requester: item.requester }))].sort((a, b) => b.at - a.at).slice(0, 5),
      },
      group: {
        kick: Object.values(adminConfig.chats ?? {}).some(chat => chat.kick === true), kickLimit: adminConfig.max_kicks_per_day ?? 0, protect: adminConfig.protect_affinity ?? 0,
        members: members.map(item => ({ name: item.name, score: item.score })).sort((a, b) => b.score - a.score),
        moments: (() => { const plan = optionalJson(whale('state/moments.json'), {}).plan ?? {}; const planned = plan.day === today(); const nextSlot = planned ? (() => { const m = (plan.slots ?? []).find(s => !(plan.done ?? []).includes(s)); if (m === undefined) return null; const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() + m * 60000; })() : null;
          return { enabled: momentsConfig.enabled === true && componentsOn().moments, today: sinceMidnight(moments.map(item => item.at)), limit: momentsConfig.max_per_day ?? 0, visibility: momentsConfig.visibility ?? 'all', spontaneous: momentsConfig.spontaneous === true, spontaneousPerDay: momentsConfig.spontaneous_per_day ?? 0, nextSlot, planned, recent: moments.slice(-3).reverse().map(item => ({ at: item.at, kind: item.kind ?? '', text: String(item.text ?? '').slice(0, 80) })) }; })(),
        images: { today: Object.values(images).reduce((sum, stamps) => sum + sinceMidnight(stamps), 0), stickersMade },
      },
      bili: {
        loggedIn: fs.existsSync(credential), loginAt: fs.existsSync(credential) ? fs.statSync(credential).mtimeMs : null,
        duty: { perDay: dutyConfig.perDay ?? 0, peakValley: dutyConfig.peakValley === true, pickedToday: dutyState.day === today() ? dutyState.picked ?? 0 : 0 },
        comment: { enabled: biliConfig.comment === true, today: sinceMidnight(comments.map(item => item.at)), limit: biliConfig.max_comments_per_day ?? 0, recent: comments.slice(-3).reverse().map(item => ({ at: item.at, bvid: item.bvid, text: String(item.text ?? '').slice(0, 80) })) },
        scout: { latest: reports.at(-1)?.slice(0, 10) ?? null, scheduled: fs.existsSync(SCOUT_TASK), available: fs.existsSync(whale('scout/scout.py')) && fs.existsSync(BILI_PYTHON) },
        autoReply: (() => { const s = optionalJson(whale('state/bili-autoreply.json'), {}); const a = biliConfig.auto_reply ?? {}; return { on: !!(a.replies || a.at || a.dm) && componentsOn().bili_autoreply, modes: { replies: !!a.replies, at: !!a.at, dm: !!a.dm }, interval: a.interval_minutes ?? 10, limit: a.max_per_day ?? 20,
          today: (s.sent ?? []).filter(x => x.day === today()).length, lastRun: s.lastRun ? s.lastRun * 1000 : null, lastResult: s.lastResult ?? null, recent: (s.sent ?? []).slice(-3).reverse().map(x => ({ at: x.at * 1000, kind: x.kind, who: x.who, text: x.text, bvid: x.bvid ?? null, dry: !!x.dry })), available: fs.existsSync(whale('bili_autoreply.py')) && fs.existsSync(BILI_PYTHON) }; })(),
        video: (() => { const vc = optionalJson(path.join(root, 'config/whale-video.json')); const list = optionalJson(whale('state/bili-videos.json'), { videos: [] }).videos ?? []; return { enabled: vc.enabled !== false && componentsOn().video, model: vc.model ?? '', limit: vc.max_per_day ?? 2, today: list.filter(v => v.day === today() && v.status === 'published').length,
          recent: list.slice(-4).reverse().map(v => ({ id: v.id, at: v.at * 1000, title: v.title ?? '', status: v.status, bvid: v.bvid ?? null, error: v.error ?? '', seconds: v.seconds ?? null, file: v.file ?? '', dry: !!v.dry })), keyConfigured: !!secrets().volcengineKey, available: fs.existsSync(whale('bili_video.py')) && fs.existsSync(BILI_PYTHON), voiceReady: voice?.ok === true }; })(),
      },
    };
  }

  const LOGS = {
    'sing.log': ['唱歌', whale('sing.log')], 'bubble.log': ['语音气泡', whale('bubble.log')], 'daemon.log': ['语音服务', whale('daemon.log')],
    'feiyu-daemon.log': ['肥鱼声音模型', whale('feiyu-daemon.log')], 'calls.log': ['通话', whale('call/calls.log')], 'watch.log': ['来电监听', whale('call/watch.log')],
    'moments.log': ['朋友圈', whale('moments.log')], 'admin.log': ['群管理', whale('admin.log')], 'bili.log': ['B站评论', whale('bili.log')],
    'duty.log': ['刷B站', path.join(DUTY_HOME, 'duty.log')], 'bili-autoreply.log': ['B站自动回复', whale('bili-autoreply.log')], 'bili-video.log': ['发视频', whale('bili-video.log')], 'restart-all.log': ['DSH 重启', whale('restart-all.log')],
  };

  function configRead(name) {
    if (!SCHEMAS[name]) throw fault('没有这个设置。', 404);
    const file = path.join(root, SCHEMAS[name].file);
    const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : JSON.stringify(SCHEMAS[name].defaults ?? {});
    const config = JSON.parse(raw.replace(/^﻿/, ''));
    const fields = expandFields(name, config).map(field => ({ ...field, value: getPath(config, field.path) ?? (field.type === 'bool' ? false : '') }));
    return { name, title: SCHEMAS[name].title, revision: hash(raw), fields };
  }

  function configWrite(body) {
    const { name, revision, values } = body ?? {};
    if (!SCHEMAS[name]) throw fault('没有这个设置。', 404);
    if (!values || typeof values !== 'object') throw fault('表单内容无效。');
    const file = path.join(root, SCHEMAS[name].file);
    const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : JSON.stringify(SCHEMAS[name].defaults ?? {});
    if (revision !== hash(raw)) throw fault('这份设置刚被别的程序改过，请刷新后再保存。', 409);
    const config = JSON.parse(raw.replace(/^﻿/, ''));
    const allowed = new Map(expandFields(name, config).map(field => [field.path, field]));
    for (const [route, value] of Object.entries(values)) {
      const field = allowed.get(route);
      if (!field) throw fault('不能从这里修改 ' + route + '。');
      let next;
      if (field.type === 'bool') next = value === true || value === 'true';
      else if (field.type === 'int') { next = Number(value); if (!Number.isInteger(next) || next < field.min || next > field.max) throw fault(`「${field.label}」需要 ${field.min}–${field.max} 的整数。`); }
      else if (field.type === 'time') { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(value))) throw fault(`「${field.label}」请填 HH:MM。`); next = String(value); }
      else if (field.type.startsWith('choice:')) { const options = field.type.slice(7).split(','); if (!options.includes(String(value))) throw fault(`「${field.label}」只能是 ${options.join(' / ')}。`); next = String(value); }
      else if (field.type === 'text') next = String(value ?? '').replace(/[\r\n]/g, ' ').trim().slice(0, 200);
      else throw fault('不支持的字段类型。');
      setPath(config, route, next);
    }
    backup(file);
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(config, null, 1) + '\n');
    fs.renameSync(temp, file);
    return configRead(name);
  }

  function logRead(name) {
    const entry = LOGS[name];
    if (!entry) throw fault('日志文件不存在。', 404);
    return { files: Object.entries(LOGS).map(([id, [label]]) => ({ id, label })), file: name, label: entry[0], content: tail(entry[1], 120000) };
  }

  function report() {
    const dir = whale('scout/reports');
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => /^\d{4}-\d{2}-\d{2}\.md$/.test(name)).sort() : [];
    const latest = files.at(-1);
    return { files, file: latest ?? '', content: latest ? fs.readFileSync(path.join(dir, latest), 'utf8').slice(0, 200000) : '' };
  }

  // Console jobs. Each returns the spec the console runner executes; names start with whale- so the
  // console can give them a longer timeout.
  function command(action) {
    const ps = (file, ...args) => ({ exe: windowsPowerShellExecutable(), args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts', 'console-powershell.ps1'), '-ScriptPath', path.join(root, 'scripts', file), '-ArgumentsBase64', Buffer.from(JSON.stringify(args)).toString('base64')] });
    if (action === 'whale-start-all') return { ...ps('whale-start-all.ps1'), timeoutMs: 480000 };   // 启动要等 DSH 与微信登录，3 分钟不够
    if (action === 'whale-stop-all') return ps('whale-stop-all.ps1');
    if (action === 'whale-dsh-restart') return ps('whale-dsh-restart.ps1');
    if (action === 'whale-wechat-login') return ps('whale-start-all.ps1', '-WeChatOnly');
    if (action === 'whale-voice-restart') return ps('whale-component.ps1', 'voice');
    if (action === 'whale-call-restart') return ps('whale-component.ps1', 'call');
    if (action === 'whale-scout') return { exe: BILI_PYTHON, args: ['-X', 'utf8', whale('scout/scout.py')] };
    if (action === 'whale-plugin-apply') return ps('whale-plugin.ps1');
    if (action === 'whale-dsh-setup') { ensureDshPath(); return ps('whale-dsh-setup.ps1'); }
    if (action === 'whale-video-make') return { exe: BILI_PYTHON, args: ['-X', 'utf8', whale('bili_video.py'), PENDING_VIDEO] };
    if (action === 'whale-video-dry') return { exe: BILI_PYTHON, args: ['-X', 'utf8', whale('bili_video.py'), PENDING_VIDEO, '--dry-run'] };
    if (action === 'whale-autoreply-run') return { exe: BILI_PYTHON, args: ['-X', 'utf8', whale('bili_autoreply.py'), '--once'] };
    return null;
  }

  async function handle(method, route, url, body) {
    if (method === 'GET' && route === '/api/whale/overview') return overview();
    if (method === 'GET' && route === '/api/whale/config') return configRead(url.searchParams.get('name'));
    if (method === 'GET' && route === '/api/whale/log') return logRead(url.searchParams.get('file') ?? 'sing.log');
    if (method === 'GET' && route === '/api/whale/report') return report();
    if (method === 'POST' && route === '/api/whale/config') return configWrite(body);
    if (method === 'GET' && route === '/api/whale/map') return mapRead();
    if (method === 'POST' && route === '/api/whale/map') return mapWrite(body);
    if (method === 'POST' && route === '/api/whale/plugin-scan') return scanRepo(body?.url);
    if (method === 'POST' && route === '/api/whale/plugin-queue') return queuePlugin(body);
    if (method === 'GET' && route === '/api/whale/env') return envCheck();
    if (method === 'GET' && route === '/api/whale/balance') return balance(url.searchParams.get('force') === '1');
    if (method === 'POST' && route === '/api/whale/secret') return saveSecret(body);
    if (method === 'POST' && route === '/api/whale/ask') return ask(body);
    if (method === 'POST' && route === '/api/whale/video-queue') return queueVideo(body);
    if (method === 'POST' && route === '/api/whale/feedback') return feedback(body);
    if (method === 'GET' && route === '/api/whale/chat-health') return chatHealth();
    if (method === 'GET' && route === '/api/whale/chat-turn') return chatTurn(url.searchParams.get('id'));
    if (method === 'POST' && route === '/api/whale/chat') return chatSend(body);
    if (method === 'POST' && route === '/api/whale/chat-cancel') return chatCancel();
    throw fault('接口不存在。', 404);
  }

  return { handle, command, isWhaleRoute: route => route.startsWith('/api/whale/') };
}
