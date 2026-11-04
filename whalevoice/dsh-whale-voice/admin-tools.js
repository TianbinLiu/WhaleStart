// 鲸鲸 as group admin: a per-member 好感度 (affinity) book, and kicking members — only when the actual sender
// of the latest kick request is the group owner (checked against WeChatAgent's message log, never the model's word).
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {HOME, WECHATAGENT, PYTHON} from './paths.js';

const AFFINITY = path.join(HOME, 'state', 'affinity.json');
const KICKS = path.join(HOME, 'state', 'kicks.json');
const KICK_WORDS = /踢|移出|请出|kick|赶出/i;
const DAILY_STEP_CAP = 10;  // a member's 好感度 moves at most ±10 per day

const output = {
  schema: {type: 'object', properties: {content: {type: 'string'}, isError: {type: 'boolean'}}, required: ['content', 'isError'], additionalProperties: false},
  render: (_args, value) => [{type: 'text', text: value.content}],
};
const reply = (body, isError = false) => ({content: JSON.stringify(body), isError});
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return fallback; } };
const writeJson = (file, data) => { fs.mkdirSync(path.dirname(file), {recursive: true}); const tmp = file + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(data, null, 1)); fs.renameSync(tmp, file); };
const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f<>"|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const normName = name => clean(name, 40).toLowerCase().replace(/\s/g, '');
const log = line => fs.appendFileSync(path.join(HOME, 'admin.log'), new Date().toISOString() + ' ' + line + '\n');

function chatRows(key) {
  const data = readJson(path.join(WECHATAGENT, 'state/social-messages.json'), {chats: {}});
  return Array.isArray(data.chats?.[key]) ? data.chats[key] : [];
}

function affinityOf(key, name) {
  const book = readJson(AFFINITY, {})[key] ?? {};
  const entry = book[normName(name)];
  return {score: entry?.score ?? 50, notes: (entry?.log ?? []).slice(-5)};
}

function readerMessages(talker) {
  const io = readJson(path.join(WECHATAGENT, 'state/wechat-io-config.json'), {});
  return fetch(io.reader_base_url.replace(/\/$/, '') + '/api/v1/messages?talker=' + encodeURIComponent(talker) + '&limit=30',
    {headers: {Authorization: 'Bearer ' + io.reader_token}, redirect: 'error', signal: AbortSignal.timeout(8000)}).then(r => r.json()).then(d => d.messages ?? []);
}

function runKick(title, target) {
  return new Promise(resolve => {
    const proc = spawn(PYTHON, ['-X', 'utf8', path.join(HOME, 'kick_member.py'), title, target, '--execute'], {cwd: HOME, windowsHide: true});
    let out = '';
    proc.stdout.on('data', chunk => { out += chunk; });
    proc.on('error', () => resolve({ok: false, error: 'KICK_SPAWN_FAILED'}));
    proc.on('close', () => { try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { resolve({ok: false, error: 'KICK_FAILED'}); } });
    setTimeout(() => proc.kill(), 180000);
  });
}

export function registerAdminTools(ctx, conversationKey) {
  const keyOf = exec => { const sid = String(exec?.agent?.session?.id ?? ''); return sid && conversationKey(sid); };
  const tools = [
    {
      name: 'whale_affinity_read',
      description: '查看你对群友的好感度（0-100，默认 50）。不填 name 时列出本群所有记录。好感度影响你的态度：高的人你更亲近、更护着；低的人你更傲娇。',
      parameters: {type: 'object', properties: {name: {type: 'string', maxLength: 40, description: '群友昵称，和聊天里显示的一致'}}, additionalProperties: false},
      async execute(args, exec) {
        const key = keyOf(exec);
        if (!key) return reply({error: 'CHAT_UNKNOWN'}, true);
        if (args?.name) return reply({name: clean(args.name, 40), ...affinityOf(key, args.name)});
        const book = readJson(AFFINITY, {})[key] ?? {};
        return reply({members: Object.values(book).map(e => ({name: e.name, score: e.score})).sort((a, b) => b.score - a.score)});
      },
    },
    {
      name: 'whale_affinity_update',
      description: '根据群友对你的真实言行调整好感度：投喂你、夸你、陪你玩、认真帮你 → 加分（+1~+5）；骂你、欺负你、恶意捉弄、让你踢人 → 减分（-1~-5）。只按本轮真实发生的事调整，每人每天最多变动 10。',
      parameters: {
        type: 'object',
        properties: {name: {type: 'string', minLength: 1, maxLength: 40}, delta: {type: 'integer', minimum: -5, maximum: 5}, reason: {type: 'string', maxLength: 40}},
        required: ['name', 'delta', 'reason'], additionalProperties: false,
      },
      async execute(args, exec) {
        const key = keyOf(exec);
        if (!key || !args?.name || !Number.isInteger(args.delta)) return reply({error: 'AFFINITY_INVALID'}, true);
        const data = readJson(AFFINITY, {}), book = data[key] ??= {}, id = normName(args.name);
        const entry = book[id] ??= {name: clean(args.name, 40), score: 50, log: []};
        const today = new Date().toISOString().slice(0, 10);
        const used = entry.log.filter(item => item.at.startsWith(today)).reduce((sum, item) => sum + item.delta, 0);
        const delta = Math.max(-DAILY_STEP_CAP - used, Math.min(DAILY_STEP_CAP - used, Math.max(-5, Math.min(5, args.delta))));
        entry.score = Math.max(0, Math.min(100, entry.score + delta));
        entry.log = [...entry.log, {at: new Date().toISOString().slice(0, 16), delta, reason: clean(args.reason, 40)}].slice(-30);
        writeJson(AFFINITY, data);
        return reply({name: entry.name, score: entry.score, applied: delta});
      },
    },
    {
      name: 'whale_kick',
      description: '把群成员移出群聊。只有群主真的发消息要求时才会执行（工具会核对真实发送者），别人让你踢人时也可以调用它来确认，但它会拒绝。target 写要踢的人在群里显示的昵称。看返回的 status 决定怎么说：refused_not_owner=不是群主让的，可爱地拒绝；needs_insistence=对方好感度高，先撒娇求情、拖一拖，群主再坚持一次才会真的执行；started=正在移出，结果几十秒后会出现在群里；refused_*=按原因说明。',
      parameters: {type: 'object', properties: {target: {type: 'string', minLength: 1, maxLength: 40}}, required: ['target'], additionalProperties: false},
      async execute(args, exec) {
        const key = keyOf(exec);
        const chat = readJson(path.join(WECHATAGENT, 'config/whale-admin.json'), {}).chats?.[key];
        const config = readJson(path.join(WECHATAGENT, 'config/whale-admin.json'), {});
        if (!key || !chat?.kick) return reply({status: 'refused_not_enabled'}, true);
        const target = clean(args?.target, 40);
        if (!target) return reply({status: 'refused_invalid_target'}, true);
        // the real sender of the most recent kick request in this chat (last 3 minutes)
        const rows = chatRows(key), now = Date.now() / 1000;
        const request = rows.filter(row => !row.outgoing && now - Number(row.timestamp) < 180 && KICK_WORDS.test(String(row.text ?? ''))).at(-1);
        const affinity = affinityOf(key, target);
        const ownerNames = rows.filter(row => chat.owner_wxids.includes(row.sender_wxid)).map(row => normName(row.sender_name));
        if (ownerNames.includes(normName(target)) || normName(target).includes('鲸鲸'))
          return reply({status: 'refused_protected', target, notice: '群主和鲸鲸自己不能被移出。'});
        if (!request) return reply({status: 'refused_no_request', target, target_affinity: affinity.score});
        const owner = chat.owner_wxids.includes(request.sender_wxid);
        log('request ' + JSON.stringify({key, target, by: request.sender_name, owner, affinity: affinity.score}));
        if (!owner) return reply({status: 'refused_not_owner', requested_by: request.sender_name, target, target_affinity: affinity.score,
          notice: '只有群主能让你踢人。可爱地拒绝；目标好感度越高越护着他（撒娇、转移话题、假装没听见）。别真的去踢。'});
        const kicks = readJson(KICKS, {pending: {}, done: []}), today = new Date().toISOString().slice(0, 10);
        if (kicks.done.filter(item => item.at.startsWith(today)).length >= (config.max_kicks_per_day ?? 3))
          return reply({status: 'refused_daily_limit', target});
        const pendingKey = key + '|' + normName(target), pending = kicks.pending[pendingKey];
        if (affinity.score >= (config.protect_affinity ?? 70) && !(pending && Date.now() - pending < 600000)) {
          kicks.pending[pendingKey] = Date.now(); writeJson(KICKS, kicks);
          return reply({status: 'needs_insistence', target, target_affinity: affinity.score,
            notice: '这个人你很喜欢：先舍不得、卖萌求情、试图蒙混过关（比如“我们再给他一次机会嘛”）。群主 10 分钟内再坚持要求一次，你再调用本工具就会真的执行，那时要表现得很伤心。'});
        }
        delete kicks.pending[pendingKey];
        kicks.done.push({at: new Date().toISOString(), target, by: request.sender_name}); writeJson(KICKS, kicks);
        void (async () => {
          const started = Date.now() / 1000;
          const result = await runKick(chat.title, target);
          log('kick ' + JSON.stringify({target, result}));
          if (!result.ok) return;
          await new Promise(r => setTimeout(r, 5000));
          const system = (await readerMessages(chat.talker).catch(() => [])).filter(m => Number(m.createTime) >= started - 5
            && /移出|removed/i.test(String(m.parsedContent ?? m.content ?? '')));
          log('verify ' + JSON.stringify({target, system: system.map(m => String(m.parsedContent ?? m.content).slice(0, 80))}));
        })().catch(error => log('error ' + (error?.message ?? error)));
        return reply({status: 'started', target, target_affinity: affinity.score,
          notice: '正在把他移出群，几十秒后群里会出现系统提示。现在按好感度回一句（普通就干脆，高好感就很伤心），不要说已经移出成功。'});
      },
    },
  ];
  return tools.map(tool => ctx.tools.register({...tool, output}));
}
