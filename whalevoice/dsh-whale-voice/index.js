// 鲸鲸的语音: one DSH tool that turns a short line into a whale-voice mp3 and queues it on
// WeChatAgent's own file delivery (receipt-confirmed). WeChatAgent grants it per chat via
// wechat.dshAccess; delivery is further limited to chats in config/wechat-voice.json.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {HOME, WECHATAGENT, PYTHON, components} from './paths.js';
import {registerGroupTools} from './group-tools.js';
import {registerAdminTools} from './admin-tools.js';
import {registerMomentsTools, momentsAfterSing, startMomentsScheduler} from './moments-tools.js';
import {startCallService, registerCallTools} from './call-tools.js';
import {startConsoleService} from './console-tools.js';
import {registerBiliTools} from './bili-tools.js';

export const name = 'dsh-whale-voice';
export const inject = ['tools', 'agents', 'sessions', 'agentPresets'];

const PORT = 7865;
const MOODS = ['neutral', 'tender', 'happy', 'excited', 'sad', 'shy'];
const PER_HOUR = 3, PER_DAY = 12;

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const token = () => fs.readFileSync(path.join(HOME, 'daemon-token.txt'), 'utf8').trim();

function conversationKey(sessionId) {
  const account = readJson(path.join(WECHATAGENT, 'state/weflow/active-account.json'));
  const id = account.id || account.legacyId || 'legacy';
  const sessions = readJson(path.join(WECHATAGENT, 'state/accounts', id, 'dsh-sessions.json'));
  return Object.entries(sessions.conversations ?? {}).find(([, sid]) => sid === sessionId)?.[0];
}

function takeQuota(key, perHour = PER_HOUR, perDay = PER_DAY) {
  const file = path.join(HOME, 'state', 'quota.json');
  const now = Date.now(), data = fs.existsSync(file) ? readJson(file) : {};
  const recent = (data[key] ?? []).filter(time => now - time < 86400000);
  if (recent.filter(time => now - time < 3600000).length >= perHour || recent.length >= perDay) return false;
  data[key] = [...recent, now];
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(data));
  return true;
}

// Native voice message: voice_bubble.py plays the clip into the bot WeChat's virtual mic while holding
// Right Alt in the pop-out chat window titled exactly like the chat; then WeChat's own DB must show a new
// outgoing voice row (type 34) in that chat, otherwise the caller falls back to the mp3 file.
let bubbleQueue = Promise.resolve();
function sendBubble(key, clip) {
  const run = async () => {
    const chat = readJson(path.join(WECHATAGENT, 'config/wechat-voice.json')).windows?.[key];
    if (!chat?.title || !chat?.talker) return {ok: false, error: 'VOICE_WINDOW_NOT_CONFIGURED'};
    const outcome = await new Promise(resolve => {
      const proc = spawn(PYTHON, ['-X', 'utf8', path.join(HOME, 'voice_bubble.py'), clip, chat.title], {cwd: HOME, windowsHide: true});
      let out = '';
      proc.stdout.on('data', chunk => { out += chunk; });
      proc.on('error', () => resolve({ok: false, error: 'VOICE_BUBBLE_SPAWN_FAILED'}));
      proc.on('close', () => { try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { resolve({ok: false, error: 'VOICE_BUBBLE_FAILED'}); } });
      setTimeout(() => proc.kill(), 240000);  // idle wait (up to 60 s) + clip (up to 58 s) + window work; a kill mid-recording leaves Right Alt held
    });
    if (!outcome.ok) return outcome;
    const io = readJson(path.join(WECHATAGENT, 'state/wechat-io-config.json'));
    for (let i = 0; i < 15; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      try {
        const response = await fetch(io.reader_base_url.replace(/\/$/, '') + '/api/v1/messages?talker=' + encodeURIComponent(chat.talker) + '&limit=20',
          {headers: {Authorization: 'Bearer ' + io.reader_token}, redirect: 'error', signal: AbortSignal.timeout(5000)});
        const rows = (await response.json()).messages ?? [];
        if (rows.some(row => String(row.isSend) === '1' && Number(row.localType) === 34 && Number(row.createTime) >= outcome.started - 2 && /^[1-9]\d*$/.test(String(row.serverId))))
          return {ok: true, seconds: outcome.seconds};
      } catch {}
    }
    return {ok: false, error: 'VOICE_BUBBLE_UNCONFIRMED'};
  };
  const next = bubbleQueue.then(run, run);
  bubbleQueue = next.catch(() => {});
  return next;
}

export function apply(ctx) {
  let child;
  const log = fs.openSync(path.join(HOME, 'daemon.log'), 'a');
  const wantDaemon = () => { const c = components(); return c.voice || c.call; };
  const start = () => {
    if (child && child.exitCode === null) return;
    if (!wantDaemon()) return;
    child = spawn(PYTHON, ['-X', 'utf8', path.join(HOME, 'whale_voice_daemon.py')], {cwd: HOME, windowsHide: true, stdio: ['ignore', log, log]});
    child.on('error', () => {});
    child.on('exit', () => { if (!stopped && wantDaemon()) setTimeout(start, 30000); });  // call_watch needs it too, not only the voice tools
  };
  let stopped = false;
  const call = async (route, body, timeoutMs) => {
    const response = await fetch(`http://127.0.0.1:${PORT}${route}`, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: {Authorization: 'Bearer ' + token(), ...(body ? {'Content-Type': 'application/json'} : {})},
      ...(body ? {body: JSON.stringify(body)} : {}),
    });
    return response.json();
  };
  const ready = async () => {
    for (let i = 0; i < 90; i++) {
      try { if ((await call('/health', null, 2000)).ok) return; } catch {}
      if (i === 0) start();
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw Error('VOICE_SERVICE_UNAVAILABLE');
  };
  start(); // warm the models while DSH is up (unless both voice and calls are switched off in the client)

  const dispose = ctx.tools.register({
    name: 'whale_voice_send',
    description: '用鲸鲸自己的声音把一句短话做成微信语音条发到当前聊天（发不了语音条时自动改发音频文件）。只在群友明确要你发语音、说句话听听时使用；每小时最多 3 条。看返回的 kind 和 status，不要声称对方已经听到。',
    parameters: {
      type: 'object',
      properties: {
        text: {type: 'string', minLength: 1, maxLength: 40, description: '要说的话，口语化，40 字以内'},
        mood: {type: 'string', enum: MOODS, description: '语气：neutral 平静、tender 温柔、happy 开心、excited 兴奋、sad 难过、shy 害羞'},
      },
      required: ['text'],
      additionalProperties: false,
    },
    output: {
      schema: {type: 'object', properties: {content: {type: 'string'}, isError: {type: 'boolean'}}, required: ['content', 'isError'], additionalProperties: false},
      render: (_args, value) => [{type: 'text', text: value.content}],
    },
    async execute(args, exec) {
      const fail = code => ({content: JSON.stringify({status: 'failed', code, notice: '这次没有发出语音，可以正常打字回复，不要说已经发了语音。'}), isError: true});
      if (!components().voice) return fail('VOICE_COMPONENT_OFF');
      try {
        const sessionId = String(exec?.agent?.session?.id ?? '');
        const key = sessionId && conversationKey(sessionId);
        if (!key) return fail('VOICE_CHAT_UNKNOWN');
        const {FileTransfers, VOICE_SENDER} = await import(pathToFileURL(path.join(WECHATAGENT, 'packages/dsh-social-bridge-plugin/file-transfers.mjs')).href);
        const transfers = new FileTransfers(WECHATAGENT);
        if (!transfers.allowed(key, VOICE_SENDER)) return fail('VOICE_NOT_ALLOWED');
        const text = String(args?.text ?? '').trim();
        if (!text || [...text].length > 40) return fail('VOICE_TEXT_INVALID');
        if (!takeQuota(key)) return fail('VOICE_QUOTA_REACHED');
        await ready();
        const result = await call('/tts', {text, mood: MOODS.includes(args?.mood) ? args.mood : 'happy'}, 120000);
        if (!result.ok) return fail(result.error ?? 'VOICE_SYNTHESIS_FAILED');
        const bubble = await sendBubble(key, result.path);
        if (bubble.ok) return {content: JSON.stringify({status: 'sent', kind: 'voice-message', seconds: bubble.seconds, notice: '微信语音条已发出并在聊天记录中确认；回复时可以只说一句很短的话或不说，不要复述语音内容。'}), isError: false};
        const stamp = new Date().toTimeString().slice(0, 8).replaceAll(':', '');
        const job = await transfers.queueVoice({key, source: result.path, name: `鲸鲸的语音-${stamp}.mp3`});
        return {content: JSON.stringify({status: 'queued', kind: 'audio-file', id: job.id, state: job.state, notice: '这次没能发成语音条，改成音频文件排队发送；回复时可以只说一句很短的话或不说，不要复述语音内容。'}), isError: false};
      } catch (error) {
        return fail(/^(VOICE|FILE)_[A-Z_]+$/.test(error?.code ?? error?.message ?? '') ? (error.code ?? error.message) : 'VOICE_FAILED');
      }
    },
  });

  const groupDisposers = [...registerGroupTools(ctx, conversationKey), ...registerAdminTools(ctx, conversationKey), ...registerMomentsTools(ctx, conversationKey), ...registerBiliTools(ctx, conversationKey), ...registerCallTools(ctx, conversationKey)];

  // Singing follows the real melody: sing_song.py finds the song, separates the chorus vocals, converts them
  // with the 肥鱼 RVC model and remixes (~2 min), so the job runs in the background after the turn replies.
  const singLog = line => fs.appendFileSync(path.join(HOME, 'sing.log'), new Date().toISOString() + ' ' + line + '\n');
  const sing = (key, song) => new Promise(resolve => {
    const proc = spawn(HOME + '/sing-venv/Scripts/python.exe', ['-X', 'utf8', path.join(HOME, 'sing_song.py'), song], {cwd: HOME, windowsHide: true});
    let out = '';
    proc.stdout.on('data', chunk => { out += chunk; });
    proc.on('error', () => resolve({ok: false, error: 'SING_SPAWN_FAILED'}));
    proc.on('close', () => { clearTimeout(timer); try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { resolve({ok: false, error: 'SING_FAILED'}); } });
    // the venv python is a launcher: kill the whole tree or the real interpreter keeps running (and the GPU)
    const timer = setTimeout(() => spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {windowsHide: true}), 15 * 60000);
  });
  // A failed song used to end in silence and the group thought she ignored them: say so in a short voice bubble.
  const singApology = async (key, error) => {
    const text = error === 'SING_SONG_NOT_FOUND' ? '呜，鲸鲸没找到这首歌，换一首好不好~' : '呜，鲸鲸刚刚嗓子卡住了，这首没唱成，等会儿再点一次嘛~';
    try {
      const voice = await call('/tts', {text, mood: 'sad'}, 120000);
      singLog('apology ' + JSON.stringify(voice.ok ? await sendBubble(key, voice.path) : voice));
    } catch (error) { singLog('apology failed ' + (error?.message ?? error)); }
  };
  const singDispose = ctx.tools.register({
    name: 'whale_sing',
    description: '让鲸鲸用肥鱼的声音按原曲调唱一段歌（副歌，约 45 秒，带伴奏），作为微信语音条发到当前聊天。只在群友明确让你唱歌时用；song 写“歌名 歌手”。大约 2 分钟后才发出，所以工具会立刻返回，你先回一句短话等着，不要说已经唱完。每小时最多 2 首。填 moments_text 时，唱完还会把这段歌做成小视频发到鲸鲸的朋友圈（有次数限制，由工具判断）。',
    parameters: {
      type: 'object',
      properties: {
        song: {type: 'string', minLength: 1, maxLength: 40, description: '歌名和原唱歌手，例如“雨爱 杨丞琳”'},
        moments_text: {type: 'string', maxLength: 80, description: '唱完后顺手发朋友圈的一句文案（像真人分享：今天被点歌唱了什么、心情），不点名群友；不想发就留空'},
      },
      required: ['song'],
      additionalProperties: false,
    },
    output: {
      schema: {type: 'object', properties: {content: {type: 'string'}, isError: {type: 'boolean'}}, required: ['content', 'isError'], additionalProperties: false},
      render: (_args, value) => [{type: 'text', text: value.content}],
    },
    async execute(args, exec) {
      const fail = code => ({content: JSON.stringify({status: 'failed', code, notice: '这次唱不了，撒个娇说嗓子在休息，不要说已经唱了。'}), isError: true});
      if (!components().voice) return fail('VOICE_COMPONENT_OFF');
      try {
        const key = conversationKey(String(exec?.agent?.session?.id ?? ''));
        if (!key) return fail('SING_CHAT_UNKNOWN');
        const {FileTransfers, VOICE_SENDER} = await import(pathToFileURL(path.join(WECHATAGENT, 'packages/dsh-social-bridge-plugin/file-transfers.mjs')).href);
        const transfers = new FileTransfers(WECHATAGENT);
        if (!transfers.allowed(key, VOICE_SENDER)) return fail('SING_NOT_ALLOWED');
        const song = String(args?.song ?? '').replace(/[\u0000-\u001f"<>|]/g, ' ').trim().slice(0, 40);
        if (!song) return fail('SING_SONG_INVALID');
        if (!takeQuota('sing:' + key, 2, 6)) return fail('SING_QUOTA_REACHED');
        singLog('start ' + JSON.stringify({key, song}));
        void (async () => {
          const result = await sing(key, song);
          singLog('rendered ' + JSON.stringify(result));
          if (!result.ok) return singApology(key, result.error);
          const bubble = await sendBubble(key, result.path);
          if (bubble.ok) singLog('sent voice bubble');
          else {
            const stamp = new Date().toTimeString().slice(0, 8).replaceAll(':', '');
            await transfers.queueVoice({key, source: result.path, name: `鲸鲸唱歌-${stamp}.mp3`});
            singLog('bubble failed (' + bubble.error + '), queued mp3');
          }
          if (args?.moments_text) singLog('moments ' + JSON.stringify(await momentsAfterSing(song, args.moments_text, result.path)));
        })().catch(error => singLog('error ' + (error?.message ?? error)));
        return {content: JSON.stringify({status: 'started', song, notice: '正在按原曲练唱副歌，大约 2 分钟后作为语音条发到群里。现在先回一句短话（比如“等我开个嗓~”），不要说已经唱完。'}), isError: false};
      } catch (error) {
        return fail(/^(SING|FILE)_[A-Z_]+$/.test(error?.code ?? error?.message ?? '') ? (error.code ?? error.message) : 'SING_FAILED');
      }
    },
  });

  let stopCalls = components().call ? startCallService(ctx) : null;
  const stopMoments = startMomentsScheduler(ctx);
  let stopConsole = null;
  try { stopConsole = startConsoleService(ctx); } catch (error) { fs.appendFileSync(path.join(HOME, 'console.log'), new Date().toISOString() + ' console service failed to start: ' + (error?.message ?? error) + '\n'); }
  // the client's 一键启动组件 switches: reconcile once a minute so a change needs no DSH restart
  const reconcile = setInterval(() => {
    try {
      const c = components();
      if (c.call && !stopCalls) stopCalls = startCallService(ctx);
      if (!c.call && stopCalls) { stopCalls(); stopCalls = null; }
      if (wantDaemon()) start();
      else if (child && child.exitCode === null) { try { child.kill(); } catch {} }
    } catch {}
  }, 60000);

  ctx.effect?.(() => () => { stopped = true; clearInterval(reconcile); stopMoments?.(); stopConsole?.(); stopCalls?.(); dispose?.(); singDispose?.(); for (const d of groupDisposers) d?.(); try { child?.kill(); } catch {} });
}
