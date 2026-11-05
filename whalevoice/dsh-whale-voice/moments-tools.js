// 鲸鲸的朋友圈: posts to the bot account's WeChat Moments from its PC WeChat (moments_post.py drives the UI).
// Every post carries a picture made from a whale-girl sticker (moments_card.py); after singing, a ≤28 s video of
// the song instead. Limits live in config/whale-moments.json and are enforced here, not left to the model.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {HOME, WECHATAGENT, PYTHON, STICKERS, DSH_HOME, BRIDGE, personaText, components} from './paths.js';

const STATE = path.join(HOME, 'state', 'moments.json');
export const MOMENT_MOODS = ['happy', 'like', 'shy', 'funny', 'daily', 'morning', 'work', 'meow', 'sigh', 'sad', 'surprised'];

const output = {
  schema: {type: 'object', properties: {content: {type: 'string'}, isError: {type: 'boolean'}}, required: ['content', 'isError'], additionalProperties: false},
  render: (_args, value) => [{type: 'text', text: value.content}],
};
const reply = (body, isError = false) => ({content: JSON.stringify(body), isError});
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return fallback; } };
const log = line => fs.appendFileSync(path.join(HOME, 'moments.log'), new Date().toISOString() + ' [plugin] ' + line + '\n');
const californiaDay = at => new Date(at).toLocaleDateString('en-CA', {timeZone: 'America/Los_Angeles'});

// no @mentions, WeChat ids, phone numbers or control characters in a public post
export const cleanMomentText = value => String(value ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/@\S+/g, '')
  .replace(/wxid_\w+/gi, '').replace(/\d{7,}/g, '').replace(/\s+/g, ' ').trim().slice(0, 140);

const config = () => ({enabled: true, visibility: 'all', max_per_day: 3, min_gap_minutes: 180, after_sing: true,
  spontaneous: true, spontaneous_per_day: 1, active_hours: ['10:00', '22:30'],
  ...readJson(path.join(WECHATAGENT, 'config/whale-moments.json'), {})});

function quotaProblem() {
  const cfg = config(), posts = readJson(STATE, {posts: []}).posts ?? [], now = Date.now();
  if (!cfg.enabled || !components().moments) return 'refused_disabled';
  if (posts.filter(p => californiaDay(p.at) === californiaDay(now)).length >= cfg.max_per_day) return 'refused_daily_limit';
  if (posts.length && now - posts.at(-1).at < cfg.min_gap_minutes * 60000) return 'refused_too_soon';
  return null;
}

function remember(kind, text, extra = {}) {
  const data = readJson(STATE, {posts: []});
  data.posts = [...(data.posts ?? []), {at: Date.now(), kind, text: text.slice(0, 60), ...extra}].slice(-60);
  fs.mkdirSync(path.dirname(STATE), {recursive: true});
  fs.writeFileSync(STATE, JSON.stringify(data, null, 1));
}

function run(script, args, timeoutMs) {
  return new Promise(resolve => {
    const proc = spawn(PYTHON, ['-X', 'utf8', path.join(HOME, script), ...args], {cwd: HOME, windowsHide: true});
    let out = '';
    proc.stdout.on('data', chunk => { out += chunk; });
    proc.on('error', () => resolve({ok: false, error: 'MOMENTS_SPAWN_FAILED'}));
    proc.on('close', () => { try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { resolve({ok: false, error: 'MOMENTS_FAILED'}); } });
    setTimeout(() => proc.kill(), timeoutMs);
  });
}

function pickSticker(mood) {
  const folder = path.join(STICKERS, MOMENT_MOODS.includes(mood) ? mood : 'happy');
  const files = fs.readdirSync(folder).filter(f => /\.(png|gif|jpe?g|webp)$/i.test(f));
  return path.join(folder, files[Math.floor(Math.random() * files.length)]);
}

let busy = false;
let queue = Promise.resolve();
// Makes the picture (or song video) and posts it; resolves with the poster's JSON result.
function post({kind, text, mood, title, audio, dry = false, extra = {}}) {
  const job = async () => {
    const base = path.join(HOME, 'moments', 'post-' + Date.now());
    fs.mkdirSync(path.dirname(base), {recursive: true});
    const card = await run('moments_card.py', [pickSticker(mood), base, ...(title ? ['--title', title] : []), ...(audio ? ['--audio', audio] : [])], 120000);
    if (!card.ok) return card;
    const result = await run('moments_post.py', [text, audio ? card.video : card.image, ...(config().visibility === 'private' ? ['--private'] : []), ...(dry ? ['--dry-run'] : [])], 300000);
    if (result.ok && !dry) remember(kind, text, extra);
    for (const file of [card.image, card.video]) if (file) fs.rmSync(file, {force: true});
    log(kind + ' ' + JSON.stringify({text, result}));
    return result;
  };
  const next = queue.then(job, job).finally(() => { busy = false; });
  queue = next.catch(() => {});
  busy = true;
  return next;
}

// Called by whale_sing once the song was delivered: share a short clip of it, captioned in 鲸鲸's own words.
export function momentsAfterSing(song, text, audio) {
  const words = cleanMomentText(text);
  if (!words || !config().after_sing || busy || quotaProblem()) return Promise.resolve({ok: false, error: 'MOMENTS_SKIPPED'});
  return post({kind: 'sing', text: words, mood: 'happy', title: '鲸鲸翻唱《' + song.split(/\s+/)[0].slice(0, 12) + '》', audio});
}

export function registerMomentsTools(ctx, conversationKey) {
  const tool = {
    name: 'whale_moments_post',
    description: '发一条鲸鲸自己的微信朋友圈（配一张鲸鲸表情图），像真人一样分享生活：今天干了什么、吃了什么、心情、群里发生的好玩的事（不点名、不泄露别人的聊天内容）。text 是朋友圈文案；mood 选配图表情的情绪；title 可选，写在图片下方的一行小字。每天最多几条，两条之间至少隔几个小时，工具会判断。发出要几十秒，工具立刻返回。',
    parameters: {
      type: 'object',
      properties: {
        text: {type: 'string', minLength: 1, maxLength: 140, description: '朋友圈文案，口语、可爱，像真人发的'},
        mood: {type: 'string', enum: MOMENT_MOODS, description: '配图情绪：happy 开心、like 喜欢、shy 害羞、funny 搞笑、daily 日常、morning 早安、work 打工、meow 卖萌、sigh 叹气、sad 难过、surprised 惊讶'},
        title: {type: 'string', maxLength: 16, description: '可选：图片下方的一行小字'},
      },
      required: ['text', 'mood'],
      additionalProperties: false,
    },
    async execute(args, exec) {
      if (!conversationKey(String(exec?.agent?.session?.id ?? ''))) return reply({status: 'refused_chat_unknown'}, true);
      const text = cleanMomentText(args?.text);
      if (!text) return reply({status: 'refused_empty'}, true);
      const problem = busy ? 'refused_busy' : quotaProblem();
      if (problem) return reply({status: problem, notice: '这次不发朋友圈，正常聊天就好，不要说已经发了。'});
      void post({kind: 'life', text, mood: args?.mood, title: String(args?.title ?? '').replace(/[\u0000-\u001f]/g, '').slice(0, 16)})
        .catch(error => log('error ' + (error?.message ?? error)));
      return reply({status: 'started', notice: '朋友圈正在发，几十秒后出现。可以在群里自然提一句（比如“鲸鲸发了条朋友圈嘿嘿”），但不要说已经发好了。'});
    },
  };
  return [ctx.tools.register({...tool, output})];
}

// ---------------------------------------------------------------------------------------------------
// 鲸鲸自己想发的朋友圈: a few random moments a day (inside the configured hours) where she posts like a
// person does — what she is up to, a small thought, or something good she saw lately (a B站 video the
// duty plugin picked, a video the group liked). The words come from DSH's own model connection with the
// same persona as the group chat; limits, timing and the no-leak rules stay in code.
const RULES_SPONTANEOUS = path.join(HOME, 'moments', 'rules-spontaneous.md');
const KIND_LABEL = {daily: '生活日常', musing: '小感悟', share: '分享资源'};
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const toMinutes = hhmm => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? '')); return m ? Math.min(1439, Number(m[1]) * 60 + Number(m[2])) : null; };
const californiaNow = at => { const d = new Date(at), parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: 'America/Los_Angeles', hour12: false, weekday: 'short', hour: '2-digit', minute: '2-digit'}).formatToParts(d).map(x => [x.type, x.value]));
  return {minutes: Number(parts.hour) % 24 * 60 + Number(parts.minute), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday)}; };

// B站 videos the duty plugin flagged as worth it in the last two weeks, newest first, minus ones already shared
export function resourcePool() {
  const dir = path.join(DSH_HOME, 'bili-duty', 'digest');
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter(f => /^\d{4}-\d{2}\.md$/.test(f)).sort().slice(-2);
  const shared = new Set((readJson(STATE, {posts: []}).posts ?? []).map(p => p.url).filter(Boolean));
  const since = Date.now() - 14 * 86400000;
  const items = [];
  for (const file of files) for (const line of fs.readFileSync(path.join(dir, file), 'utf8').split('\n')) {
    const m = /^-?\s*(\d{4}-\d{2}-\d{2})\s*·\s*(BV\w+)\s*·\s*(.+?)\s*·\s*(.+?)\s*·\s*挑了[：:]\s*(.*?)\s*·\s*(https?:\/\/\S+)/.exec(line.trim());
    if (!m || new Date(m[1]).getTime() < since || shared.has(m[6])) continue;
    items.push({date: m[1], bvid: m[2], title: m[3].slice(0, 60), author: m[4].slice(0, 24), why: m[5].slice(0, 80), url: m[6]});
  }
  return items.reverse();
}

// today's random slots, drawn once a day and kept in the state file so restarts do not redraw them
function planFor(cfg, now = Date.now()) {
  const data = readJson(STATE, {posts: []});
  const day = californiaDay(now);
  const start = toMinutes(cfg.active_hours?.[0]) ?? 600, end = toMinutes(cfg.active_hours?.[1]) ?? 1350;
  const count = Math.max(0, Math.min(5, Number(cfg.spontaneous_per_day) || 0));
  if (data.plan?.day === day && data.plan.count === count && data.plan.start === start && data.plan.end === end) return data.plan;
  const gap = Math.max(30, Number(cfg.min_gap_minutes) || 0);
  const span = Math.max(0, end - start);
  const slots = [];
  for (let tries = 0; slots.length < count && tries < 200; tries++) {
    const minute = start + Math.floor(Math.random() * (span + 1));
    if (slots.every(s => Math.abs(s - minute) >= gap)) slots.push(minute);
  }
  slots.sort((a, b) => a - b);
  data.plan = {day, count, start, end, slots, done: []};
  fs.mkdirSync(path.dirname(STATE), {recursive: true});
  fs.writeFileSync(STATE, JSON.stringify(data, null, 1));
  return data.plan;
}
function markSlot(minute) {
  const data = readJson(STATE, {posts: []});
  if (data.plan) { data.plan.done = [...new Set([...(data.plan.done ?? []), minute])]; fs.writeFileSync(STATE, JSON.stringify(data, null, 1)); }
}

function pickKind(pool) {
  const r = Math.random();
  if (pool.length && r < 0.3) return 'share';
  return r < 0.65 ? 'daily' : 'musing';
}

// Writes one post. llmText(system, prompt) -> string is injected so the same code runs inside DSH and in a test.
export async function composeSpontaneous({llmText, kind, resource, now = Date.now()}) {
  const cal = californiaNow(now);
  const hour = Math.floor(cal.minutes / 60), minute = cal.minutes % 60;
  const recent = (readJson(STATE, {posts: []}).posts ?? []).slice(-6).map(p => `${californiaDay(p.at)} ${KIND_LABEL[p.kind] ?? p.kind}：${p.text}`);
  const rules = fs.existsSync(RULES_SPONTANEOUS) ? fs.readFileSync(RULES_SPONTANEOUS, 'utf8') : '';
  const system = personaText() + '\n\n' + rules;
  const prompt = [
    `现在是加州时间${WEEKDAYS[cal.weekday]} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}。`,
    `这条朋友圈的类型：${KIND_LABEL[kind]}。`,
    kind === 'share' && resource ? `要分享的东西：B站视频《${resource.title}》（UP主 ${resource.author}），你当时觉得它好的原因：${resource.why}。链接 ${resource.url} 会自动接在文案末尾，文案里不要再写链接，用一两句说为什么推荐。` : '',
    recent.length ? '最近发过的（不要重复同样的事、同样的句式）：\n' + recent.join('\n') : '最近没发过朋友圈。',
    '只输出一个 JSON 对象：{"text": "朋友圈文案", "mood": "配图情绪", "title": "图片下方一行小字，可留空"}。',
  ].filter(Boolean).join('\n');
  const raw = String(await llmText(system, prompt) ?? '');
  const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
  let parsed = {};
  try { parsed = JSON.parse(json); } catch { throw Error('MOMENTS_COMPOSE_INVALID'); }
  let text = cleanMomentText(parsed.text);
  if (!text) throw Error('MOMENTS_COMPOSE_EMPTY');
  if (kind === 'share' && resource) text = cleanMomentText(text.replace(/https?:\/\/\S+/g, '')).slice(0, 110) + ' ' + resource.url;
  const mood = MOMENT_MOODS.includes(parsed.mood) ? parsed.mood : kind === 'musing' ? 'sigh' : kind === 'share' ? 'like' : 'daily';
  const title = String(parsed.title ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 16);
  return {kind, text, mood, title, url: resource?.url ?? null};
}

// the LLM bridge inside DSH: the plugin's model route and persona, nothing leaves DSH
function dshLlmText(ctx) {
  let llmModule;
  return async (system, prompt) => {
    llmModule ??= await import(pathToFileURL(BRIDGE + '/node_modules/@deepseek-ai/dsh-llm/lib/index.js').href);
    const llm = ctx.get('llm');
    if (!llm) throw Error('MOMENTS_LLM_UNAVAILABLE');
    const patch = fs.readFileSync(BRIDGE + '/cordis.patch.yml', 'utf8');
    const provider = patch.match(/provider:\s*"?([\w.-]+)/)?.[1] ?? 'deepseek-account', model = patch.match(/model:\s*"?([\w.-]+)/)?.[1] ?? 'deepseek-flash';
    let out = '';
    for await (const chunk of llm.stream({provider, model, system, messages: [llmModule.createUserMessage({content: [{type: 'text', text: prompt}]})], tools: [], maxTokens: 400, signal: AbortSignal.timeout(60000)})) {
      if (chunk.type === 'text-delta') out += chunk.text;
    }
    return out;
  };
}

// One spontaneous post now (used by the scheduler and by the test script). dry: go through the UI but do not press 发表.
export async function spontaneousOnce({llmText, dry = false, kind = null} = {}) {
  const pool = resourcePool();
  const chosen = kind ?? pickKind(pool);
  const resource = chosen === 'share' ? pool[Math.floor(Math.random() * Math.min(3, pool.length))] ?? null : null;
  const draft = await composeSpontaneous({llmText, kind: resource ? 'share' : chosen === 'share' ? 'daily' : chosen, resource});
  log('spontaneous draft ' + JSON.stringify(draft));
  const result = await post({...draft, dry, extra: draft.url ? {url: draft.url} : {}});
  return {...draft, result};
}

// the bot's WeChat must be logged in with the reader up, or the Moments UI automation has nothing to drive
async function wechatReady() {
  try {
    const io = readJson(path.join(WECHATAGENT, 'state/wechat-io-config.json'), {});
    if (!io.reader_base_url || !io.reader_token) return false;
    const response = await fetch(io.reader_base_url.replace(/\/$/, '') + '/api/v1/sessions?limit=1', {headers: {Authorization: 'Bearer ' + io.reader_token}, redirect: 'error', signal: AbortSignal.timeout(4000)});
    return response.ok;
  } catch { return false; }
}
export function startMomentsScheduler(ctx) {
  const llmText = dshLlmText(ctx);
  const attempts = {};
  let running = false;
  const tick = async () => {
    if (running) return;
    const cfg = config();
    if (!cfg.enabled || !cfg.spontaneous || !components().moments) return;
    const plan = planFor(cfg);
    const cal = californiaNow(Date.now());
    const due = plan.slots.find(s => !plan.done.includes(s) && cal.minutes >= s && cal.minutes - s < 90);
    if (due === undefined) return;
    // a slot stays open for 90 minutes: WeChat may be logged out or the UI busy when it first comes due
    const giveUp = () => { if (cal.minutes - due >= 85) { markSlot(due); log('spontaneous slot ' + due + ' given up'); } };
    if (busy || quotaProblem()) { giveUp(); return; }
    if (attempts[due] && Date.now() - attempts[due] < 20 * 60000) return;  // at most one try every 20 minutes
    if (!(await wechatReady())) { log('spontaneous slot ' + due + ' waiting: bot WeChat not ready'); giveUp(); return; }
    running = true; attempts[due] = Date.now();
    try {
      const outcome = await spontaneousOnce({llmText});
      log('spontaneous ' + JSON.stringify(outcome));
      if (outcome.result?.ok) markSlot(due); else giveUp();
    } catch (error) { log('spontaneous error ' + (error?.message ?? error)); giveUp(); }
    finally { running = false; }
  };
  const timer = setInterval(() => { tick().catch(error => log('spontaneous tick error ' + (error?.message ?? error))); }, 5 * 60000);
  const first = setTimeout(() => { tick().catch(() => {}); }, 120000);
  return () => { clearInterval(timer); clearTimeout(first); };
}
