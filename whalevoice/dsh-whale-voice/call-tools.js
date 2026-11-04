// 鲸鲸接电话: call/call_watch.py answers the bot WeChat's incoming voice calls and runs the listen → think → speak
// loop; this module gives it 鲸鲸's words. It serves one local endpoint that streams a short spoken reply from
// DSH's own model connection (no API key leaves DSH), with the same persona file the group chat uses.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {HOME, WECHATAGENT, BRIDGE, CALL_PYTHON, personaText} from './paths.js';

const PORT = 7868;

// spoken-reply rules appended to the persona; files, so they can be tuned without restarting DSH
const RULES = {call: HOME + '/call/rules-call.md', group: HOME + '/call/rules-group.md'};

const token = () => fs.readFileSync(path.join(HOME, 'daemon-token.txt'), 'utf8').trim();
const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

function modelRoute() {
  const patch = fs.readFileSync(BRIDGE + '/cordis.patch.yml', 'utf8');
  return {provider: patch.match(/provider:\s*"?([\w.-]+)/)?.[1] ?? 'deepseek-account', model: patch.match(/model:\s*"?([\w.-]+)/)?.[1] ?? 'deepseek-flash'};
}

export function startCallService(ctx) {
  let llmModule;
  const server = http.createServer(async (req, res) => {
    const auth = String(req.headers.authorization ?? ''), expected = 'Bearer ' + token();
    if (req.method !== 'POST' || req.url !== '/call/reply' || auth.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(auth), Buffer.from(expected))) {
      res.writeHead(404).end(); return;
    }
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 20000) { res.writeHead(413).end(); return; } }
    const signal = AbortSignal.timeout(30000);
    try {
      const body = JSON.parse(raw), caller = clean(body.caller, 30) || '朋友', group = body.group === true;
      const history = (Array.isArray(body.history) ? body.history : []).slice(-12)
        .map(turn => (turn.role === 'jj' ? '鲸鲸：' : group ? '群友：' : '对方：') + clean(turn.text, 120)).join('\n');
      const prompt = group
        ? `群语音（${caller}拉你进来的）\n${history ? '刚才的通话：\n' + history + '\n' : ''}刚听到：${clean(body.heard, 200)}\n这句需要鲸鲸接话吗？需要就直接写要说的话，不需要就只写 [沉默]。`
        : `通话对象：${caller}\n${body.context ? clean(body.context, 300) + '\n' : ''}${history ? '刚才的通话：\n' + history + '\n' : ''}${body.opening ? '电话刚接通，先打个招呼。' : '对方刚说：' + clean(body.heard, 200)}\n现在轮到鲸鲸说话（直接写要说的话）。`;
      llmModule ??= await import(pathToFileURL(BRIDGE + '/node_modules/@deepseek-ai/dsh-llm/lib/index.js').href);
      const llm = ctx.get('llm');
      if (!llm) throw Error('CALL_LLM_UNAVAILABLE');
      const {provider, model} = modelRoute();
      const system = personaText() + '\n\n' + fs.readFileSync(group ? RULES.group : RULES.call, 'utf8').replaceAll('{caller}', caller);
      res.writeHead(200, {'Content-Type': 'text/plain; charset=utf-8'});
      for await (const chunk of llm.stream({provider, model, system, messages: [llmModule.createUserMessage({content: [{type: 'text', text: prompt}]})], tools: [], maxTokens: 160, signal})) {
        if (chunk.type === 'text-delta') res.write(chunk.text);
      }
      res.end();
    } catch (error) {
      if (!res.headersSent) res.writeHead(500, {'Content-Type': 'text/plain'});
      res.end();
      fs.appendFileSync(path.join(HOME, 'call', 'calls.log'), new Date().toISOString() + ' reply error ' + (error?.message ?? error) + '\n');
    }
  });
  server.on('error', () => {});
  server.listen(PORT, '127.0.0.1');

  // the watcher that answers calls; restarted if it dies while DSH is up
  let watcher, stopped = false;
  const log = fs.openSync(path.join(HOME, 'call', 'watch.log'), 'a');
  const launch = () => {
    if (stopped) return;
    watcher = spawn(CALL_PYTHON, ['-X', 'utf8', path.join(HOME, 'call', 'call_watch.py')], {cwd: HOME, windowsHide: true, stdio: ['ignore', log, log]});
    watcher.on('error', () => {});
    watcher.on('exit', () => { if (!stopped) setTimeout(launch, 30000); });
  };
  launch();
  return () => { stopped = true; try { watcher?.kill(); } catch {} server.close(); };
}

// 鲸鲸打电话: whale_call rings one group member (call_watch.py → call_out.py starts a group voice call with only
// that member invited). The tool checks that someone in the group really asked for it (the latest call request in
// WeChatAgent's message log, never the model's word), keeps limits, then leaves the UI work to the watcher.
const OUT_REQUEST = HOME + '/state/call-out.json', OUT_RESULT = HOME + '/state/call-out-result.json', OUT_STATE = HOME + '/state/calls-out.json';
const CALL_ASK = /电话|打给|拨给|通话|打个?语音|call/i;
const BOT_NAMES = ['哦鲸鲸', '鲸鲸', '小鲸鱼'];
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return fallback; } };
const californiaClock = at => new Date(at).toLocaleTimeString('en-GB', {timeZone: 'America/Los_Angeles', hour12: false}).slice(0, 5);
const californiaDay = at => new Date(at).toLocaleDateString('en-CA', {timeZone: 'America/Los_Angeles'});
const outLog = line => fs.appendFileSync(path.join(HOME, 'call', 'calls.log'), new Date().toISOString() + ' [plugin] ' + line + '\n');

export function registerCallTools(ctx, conversationKey) {
  const output = {
    schema: {type: 'object', properties: {content: {type: 'string'}, isError: {type: 'boolean'}}, required: ['content', 'isError'], additionalProperties: false},
    render: (_args, value) => [{type: 'text', text: value.content}],
  };
  const reply = (body, isError = false) => ({content: JSON.stringify(body), isError});
  return [ctx.tools.register({
    name: 'whale_call',
    description: '给群里某个人打微信语音电话（用群语音只拉他一个人，对方手机会响）。只有群友明确让你给某人打电话时才用，不主动打。target 写对方在群里显示的名字，照聊天记录或 @ 里的原样写（例如“ZC Mark Kenway Z”），不要写外号；purpose 写电话里要跟他说的事（一句话，可空）。工具会核对确实有人提出、限制次数和时间；返回 started 就是正在拨，接没接由后台处理，先回一句“这就打给他”之类，不要说已经打通或聊完了。',
    parameters: {
      type: 'object',
      properties: {
        target: {type: 'string', minLength: 1, maxLength: 40, description: '要打给的群成员名字（群里显示的原样）'},
        purpose: {type: 'string', maxLength: 80, description: '电话里要说的事'},
      },
      required: ['target'],
      additionalProperties: false,
    },
    async execute(args, exec) {
      const key = conversationKey(String(exec?.agent?.session?.id ?? ''));
      const cfg = {enabled: true, max_per_day: 4, per_target_gap_minutes: 30, quiet_hours: ['23:30', '09:00'], ...(readJson(WECHATAGENT + '/config/whale-call.json', {}).outbound ?? {})};
      const title = readJson(WECHATAGENT + '/config/wechat-voice.json', {}).windows?.[key]?.title;
      if (!key || !title || !cfg.enabled) return reply({status: 'refused_disabled'}, true);
      const target = String(args?.target ?? '').replace(/^@/, '').replace(/[\u0000-\u001f ]/g, ' ').trim();
      if (!target || BOT_NAMES.some(name => target.includes(name))) return reply({status: 'refused_self', notice: '不能给自己打电话呀。'});
      const now = Date.now();
      const rows = readJson(WECHATAGENT + '/state/social-messages.json', {chats: {}}).chats?.[key] ?? [];
      const request = rows.filter(row => !row.outgoing && now / 1000 - Number(row.timestamp) < 180 && CALL_ASK.test(String(row.text ?? ''))).at(-1);
      if (!request) { outLog('call refused no_request ' + target); return reply({status: 'refused_no_request', notice: '没看到有人让你打电话，就不打。'}); }
      const clock = californiaClock(now), [quietFrom, quietTo] = cfg.quiet_hours;
      const callsRequester = target === String(request.sender_name ?? '').trim();  // quiet hours protect others, not someone asking to be called
      if (!callsRequester && (quietFrom > quietTo ? clock >= quietFrom || clock < quietTo : clock >= quietFrom && clock < quietTo))
        return reply({status: 'refused_quiet_hours', notice: `现在太晚/太早了（加州时间 ${clock}），别吵人睡觉，可爱地拒绝。`});
      const state = readJson(OUT_STATE, {calls: []}), today = californiaDay(now);
      if (state.calls.filter(call => californiaDay(call.at) === today).length >= cfg.max_per_day)
        return reply({status: 'refused_daily_limit', notice: '今天打电话次数用完了，明天再说。'});
      const last = state.calls.filter(call => call.target === target).at(-1);
      if (last && now - last.at < cfg.per_target_gap_minutes * 60000)
        return reply({status: 'refused_too_soon', notice: '刚给他打过，过一会儿再打，别轰炸人家。'});
      const result = readJson(OUT_RESULT, {}), pending = state.calls.at(-1);
      if (fs.existsSync(OUT_REQUEST) || (pending && pending.id !== result.id && now - pending.at < 8 * 60000))
        return reply({status: 'refused_busy', notice: '鲸鲸正在打另一通电话，等一下。'});
      const id = crypto.randomBytes(6).toString('hex');
      const body = {id, at: Math.floor(now / 1000), title, target, requester: request.sender_name ?? '群友', request: clean(request.text, 120), purpose: clean(args?.purpose, 80)};
      fs.mkdirSync(path.dirname(OUT_REQUEST), {recursive: true});
      fs.writeFileSync(OUT_REQUEST + '.tmp', JSON.stringify(body));
      fs.renameSync(OUT_REQUEST + '.tmp', OUT_REQUEST);
      state.calls = [...state.calls, {id, at: now, target, requester: body.requester}].slice(-100);
      fs.writeFileSync(OUT_STATE, JSON.stringify(state, null, 1));
      outLog('call requested ' + JSON.stringify({target, requester: body.requester}));
      return reply({status: 'started', notice: '正在拨，后台会处理接通和聊天；先回一句短话，不要说已经打通。如果名字不对，后台会找不到人，不用管。'});
    },
    output,
  })];
}
