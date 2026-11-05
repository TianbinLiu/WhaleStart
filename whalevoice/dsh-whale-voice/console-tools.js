// 鲸鲸启动！ 的对话栏: the client's chat bar talks to one real DSH session ("鲸鲸启动！ 控制台"), created and
// resumed here the same way the WeChat bridge runs its sessions. The session shows up in the DSH app like any
// other conversation, so what the user types in the client and what the model answers are both visible there.
// The preset (whale-console, see cordis.patch.yml) carries DSH's own file / shell / job tools, and DSH keeps
// its own approval flow for them. Only the client (bearer token) can reach this endpoint.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {HOME, WECHATAGENT, BRIDGE, personaText, personaName} from './paths.js';

const PORT = 7869;
const PRESET = 'whale-console';
const STATE = path.join(HOME, 'state', 'console-session.json');
const TURN_TIMEOUT_MS = 45 * 60000;
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return fallback; } };
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 1)); };
const token = () => fs.readFileSync(path.join(HOME, 'daemon-token.txt'), 'utf8').trim();
const log = line => { try { fs.appendFileSync(path.join(HOME, 'console.log'), new Date().toISOString() + ' ' + line + '\n'); } catch {} };
const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);

export function assistantReplyText(message) {
  const blocks = Array.isArray(message?.content) ? message.content : [];
  if (message?.toolCalls?.length || blocks.some(block => ['tool-call', 'tool_call', 'tool_use'].includes(block.type))) return '';
  return blocks.filter(block => block.type === 'text' && typeof block.text === 'string').map(block => block.text).join('');
}
function modelRoute() {
  try {
    const patch = fs.readFileSync(BRIDGE + '/cordis.patch.yml', 'utf8');
    return {provider: patch.match(/provider:\s*"?([\w.-]+)/)?.[1] ?? 'deepseek-account', model: patch.match(/model:\s*"?([\w.-]+)/)?.[1] ?? 'deepseek-flash'};
  } catch { return {provider: 'deepseek-account', model: 'deepseek-flash'}; }
}

export function startConsoleService(ctx) {
  let llmModule;
  const loadLlm = async () => (llmModule ??= await import(pathToFileURL(BRIDGE + '/node_modules/@deepseek-ai/dsh-llm/lib/index.js').href));
  const state = readJson(STATE, {});
  let pending = null, last = null, starting = null;
  // The progress trace mirrors what DSH shows while it works: reasoning deltas, interim text, tool calls and results.
  const TRACE_MAX = 60, REASON_MAX = 6000, TEXT_MAX = 3000, ARG_MAX = 220, OUT_MAX = 240;
  const tail = (s, n) => s.length > n ? '…' + s.slice(-n) : s;
  const textOf = (value, limit = OUT_MAX, acc = []) => {  // string leaves of a tool result message, in order, bounded
    if (acc.join('').length >= limit) return acc;
    if (typeof value === 'string') acc.push(value);
    else if (Array.isArray(value)) for (const v of value) textOf(v, limit, acc);
    else if (value && typeof value === 'object') for (const k of ['text', 'output', 'stdout', 'content', 'result', 'message', 'error']) if (value[k] !== undefined) textOf(value[k], limit, acc);
    return acc;
  };
  const argSummary = (name, args) => {
    try {
      let a = args;
      if (typeof a === 'string') { try { a = JSON.parse(a); } catch { return clean(a, ARG_MAX); } }
      if (!a || typeof a !== 'object') return '';
      const pick = a.path ?? a.file_path ?? a.file ?? a.command ?? a.cmd ?? a.pattern ?? a.query ?? a.url ?? a.glob ?? a.target;
      return clean(typeof pick === 'string' ? pick : JSON.stringify(a), ARG_MAX);
    } catch { return ''; }
  };
  const view = turn => turn ? {id: turn.id, sessionId: turn.sid, done: turn.done, stage: turn.stage, tools: turn.tools.slice(-6), steps: turn.tools.length, startedAt: turn.startedAt, finishedAt: turn.finishedAt ?? null,
    text: turn.done ? turn.output?.text ?? '' : '', error: turn.done ? turn.output?.error ?? null : null, detail: turn.done ? turn.output?.detail ?? null : null,
    thinking: turn.live.reasoning ? tail(turn.live.reasoning, 1600) : '', partial: turn.live.text ? tail(turn.live.text, 1200) : '',
    trace: turn.trace.slice(-TRACE_MAX).map(item => item.kind === 'tool' ? {kind: 'tool', name: item.name, args: item.args, done: item.done, ok: item.ok, out: item.out} : {kind: item.kind, text: tail(item.text, item.kind === 'reasoning' ? 1200 : 800)})} : null;
  // live assistant stream: frames come per attempt; each attempt's reasoning and text are separate trace items
  const disposeStream = ctx.on('agent/assistant-stream', ({agent, frame}) => {
    try {
      if (!pending || String(agent?.session?.id ?? '') !== pending.sid) return;
      const chunk = frame?.chunk; if (!chunk) return;
      const live = pending.live;
      if (frame.attemptId !== undefined && frame.attemptId !== live.attemptId) { live.attemptId = frame.attemptId; live.reasoning = ''; live.text = ''; live.reasonItem = null; live.textItem = null; }
      if (chunk.type === 'reasoning-delta' && chunk.text) {
        if (!live.reasonItem) { live.reasonItem = {kind: 'reasoning', text: ''}; pending.trace.push(live.reasonItem); pending.stage = '正在思考'; }
        live.reasonItem.text = tail(live.reasonItem.text + chunk.text, REASON_MAX); live.reasoning = live.reasonItem.text;
      } else if (chunk.type === 'text-delta' && chunk.text) {
        if (!live.textItem) { live.textItem = {kind: 'text', text: ''}; pending.trace.push(live.textItem); pending.stage = '正在回复'; }
        live.textItem.text = tail(live.textItem.text + chunk.text, TEXT_MAX); live.text = live.textItem.text;
      } else if (chunk.type === 'tool-call-delta' && chunk.name) pending.stage = '准备调用 ' + clean(chunk.name, 60);
      if (pending.trace.length > TRACE_MAX * 2) pending.trace.splice(0, pending.trace.length - TRACE_MAX);
    } catch (error) { log('stream frame skipped: ' + (error?.message ?? error)); }
  }, {global: true});

  async function agentFor() {
    if (starting) return starting;
    starting = (async () => {
      const selected = await ctx.agentPresets.resolve(PRESET);
      if (selected?.id !== PRESET) throw Error('CONSOLE_PRESET_UNAVAILABLE');
      const {provider, model} = modelRoute();
      const cwd = path.resolve(WECHATAGENT);
      let sid = state.sid;
      const live = sid && ctx.agents.get(sid);
      if (live) return {sid, agent: live};
      // the client's bot persona rides along in every system prompt, read fresh each time so edits in the client apply on the next turn
      const setup = async agentCtx => {
        const mounted = await ctx.agentPresets.mount(agentCtx, PRESET);
        if (mounted?.id !== PRESET) throw Error('CONSOLE_PRESET_MOUNT_FAILED');
        agentCtx.on('system-prompt/assemble', async (_assembly, _context, next) => {
          const assembled = await next();
          let persona = '', name = '鲸鲸';
          try { persona = personaText(); name = personaName(); } catch (error) { log('persona read failed: ' + (error?.message ?? error)); }
          if (!persona.trim()) return assembled;
          const section = {name: 'whale-console-persona', text: `【机器人人格 · ${name}】下面是客户端里设置的机器人人格，和她在微信群里用的是同一份，客户端改了设置这里就会跟着变。你在客户端对话栏里依然是这个人格：说话方式照她的来；但做安装、排查、改设置这类任务时要准确、有条理，不要为了卖萌省掉关键信息。

${persona.trim()}`};
          const sections = (assembled?.sections ?? []).filter(item => item?.name !== section.name);
          return {...assembled, sections: [...sections, section]};
        });
      };
      if (sid) {
        try { await ctx.agents.resume({resumeSessionId: sid, agentOptions: {provider, model}, setup}); }
        catch (error) { log('resume failed, starting a fresh session: ' + (error?.message ?? error)); sid = null; }
      }
      if (!sid) {
        sid = 'whale-console-' + crypto.randomBytes(8).toString('hex');
        await ctx.agents.create({sessionId: sid, meta: {cwd, agentPreset: PRESET}, agentOptions: {provider, model}, setup});
        state.sid = sid; state.createdAt = Date.now(); writeJson(STATE, state);
      }
      try {
        const registry = ctx.get?.('workspaceRegistry');
        if (registry?.resolveByPath) { const workspace = await registry.resolveByPath(cwd) ?? await registry.create?.(cwd, '鲸鲸启动！'); await workspace?.attachSession?.(sid); }
      } catch (error) { log('workspace attach skipped: ' + (error?.message ?? error)); }
      const agent = ctx.agents.get(sid);
      if (!agent) throw Error('CONSOLE_AGENT_MISSING');
      syncTitle(agent);
      return {sid, agent};
    })();
    try { return await starting; } finally { starting = null; }
  }

  // the DSH sidebar shows which persona the console is wearing; renamed whenever the client's default persona changes
  function syncTitle(agent) {
    try {
      let name = '鲸鲸'; try { name = personaName(); } catch {}
      const title = `鲸鲸启动！ 控制台 · ${name}`.slice(0, 60), titles = ctx.get?.('sessionTitle');
      const current = titles?.get?.(agent.session) ?? agent.session.snapshotEvents().filter(event => event.type === 'session/title').at(-1)?.data;
      if (current?.title !== title) { if (titles?.rename) titles.rename(agent.session, title); else agent.session.append('session/title', {title, messageSeqs: [], source: {kind: 'user'}}); }
    } catch (error) { log('title skipped: ' + (error?.message ?? error)); }
  }
  const personaDigest = () => { try { return crypto.createHash('sha256').update(personaName() + ' ' + personaText()).digest('hex'); } catch { return ''; } };
  const finish = output => {
    const turn = pending; if (!turn) return;
    clearTimeout(turn.timer);
    turn.done = true; turn.output = output; turn.finishedAt = Date.now(); turn.stage = output.error ? '出错了' : '完成';
    last = turn; pending = null;
    log(`turn ${turn.id} ${output.error ? 'error ' + output.error : 'ok ' + (output.text ?? '').length + ' chars'} tools=${turn.tools.length}`);
  };
  const disposeEvents = ctx.on('session/event', (session, event) => {
    if (!pending || String(session.id) !== pending.sid) return;
    if (event.type === 'turn/start' && pending.turn === undefined) pending.turn = event.data.turn;
    if (event.type === 'tool/call') { const name = clean(event.data.name ?? event.data.call?.name ?? 'tool', 60); pending.tools.push(name); pending.stage = '正在执行 ' + name; pending.trace.push({kind: 'tool', callId: event.data.callId ?? null, name, args: argSummary(name, event.data.arguments ?? event.data.call?.arguments), done: false, ok: null, out: ''}); pending.live.reasonItem = null; pending.live.textItem = null; }
    if (event.type === 'tool/result') {
      pending.stage = '工具已返回，继续思考';
      const callId = event.data.message?.toolCallId ?? event.data.message?.source?.callId ?? event.data.callId ?? null;
      const item = [...pending.trace].reverse().find(x => x.kind === 'tool' && !x.done && (callId === null || x.callId === null || x.callId === callId));
      if (item) { item.done = true; item.ok = !event.data.error; item.out = clean(textOf(event.data.error ?? event.data.message).join(' '), OUT_MAX); }
    }
    if (event.type === 'assistant/message' && event.data.turn === pending.turn) { const text = assistantReplyText(event.data.message); if (text) pending.text = text; }
    if (event.type === 'turn/end' && event.data.turn === pending.turn) {
      const reason = event.data.reason?.kind, failure = event.data.reason?.error;
      finish(reason === 'completed' ? {text: pending.text} : {error: 'turn_' + (reason ?? 'failed'), detail: clean(failure?.message ?? '', 400)});
    }
  }, {global: true});

  async function run(message) {
    if (pending) throw Object.assign(Error('CONSOLE_BUSY'), {status: 409});
    const {sid, agent} = await agentFor();
    if (agent.status === 'running') throw Object.assign(Error('CONSOLE_BUSY'), {status: 409});
    const llm = await loadLlm();
    // a changed persona gets a one-line notice ahead of the message, so the model switches voice instead of drifting
    const digest = personaDigest();
    let outgoing = message;
    if (digest && state.personaDigest && digest !== state.personaDigest) { let name = '鲸鲸'; try { name = personaName(); } catch {} outgoing = `[客户端提示：机器人人格设置刚更新为「${name}」，系统提示里已经是新的人格，从这句开始按新人格说话。]
` + message; syncTitle(agent); log('persona changed → ' + name); }
    if (digest && digest !== state.personaDigest) { state.personaDigest = digest; writeJson(STATE, state); }
    const turn = {id: 'c' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), sid, agent, text: '', tools: [], trace: [], live: {attemptId: undefined, reasoning: '', text: '', reasonItem: null, textItem: null}, stage: '正在思考', startedAt: Date.now(), done: false, turn: undefined};
    pending = turn;
    turn.timer = setTimeout(() => { try { agent.cancel({kind: 'user'}); } catch {} finish({error: 'agent_timeout'}); }, TURN_TIMEOUT_MS);
    try { agent.followup(llm.createUserMessage({content: [{type: 'text', text: outgoing}], source: {kind: 'whale-console', form: 'relay'}})); }
    catch (error) { finish({error: 'followup_failed', detail: clean(error?.message, 300)}); throw error; }
    log(`turn ${turn.id} started (${message.length} chars)`);
    return view(turn);
  }
  function cancel() {
    const turn = pending; if (!turn) return false;
    try { turn.agent.cancel({kind: 'user'}); } catch {}
    finish({error: 'cancelled'}); return true;
  }

  const server = http.createServer(async (req, res) => {
    const reply = (code, body) => { if (!res.destroyed) { res.writeHead(code, {'Content-Type': 'application/json; charset=utf-8'}); res.end(JSON.stringify(body)); } };
    const auth = String(req.headers.authorization ?? ''), expected = 'Bearer ' + token();
    if (auth.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(auth), Buffer.from(expected))) return reply(401, {error: 'unauthorized'});
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'GET' && url.pathname === '/health') return reply(200, {ok: true, sessionId: state.sid ?? null, running: !!pending, preset: PRESET});
      if (req.method === 'GET' && url.pathname === '/turn') { const id = url.searchParams.get('id'); const turn = [pending, last].find(t => t && t.id === id); return reply(turn ? 200 : 404, turn ? view(turn) : {error: 'turn_not_found'}); }
      if (req.method === 'POST' && url.pathname === '/cancel') return reply(200, {ok: true, cancelled: cancel()});
      if (req.method === 'POST' && url.pathname === '/chat') {
        let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 200000) throw Object.assign(Error('request_too_large'), {status: 413}); }
        const message = clean(JSON.parse(raw).message, 18000);
        if (!message) throw Object.assign(Error('empty_message'), {status: 400});
        return reply(202, await run(message));
      }
      reply(404, {error: 'not_found'});
    } catch (error) { reply(error?.status ?? 503, {error: clean(error?.message ?? error, 200)}); }
  });
  server.on('error', error => log('console server error: ' + error.message));
  server.listen(PORT, '127.0.0.1', () => log('console service on 127.0.0.1:' + PORT));
  return () => { disposeEvents?.(); disposeStream?.(); if (pending) cancel(); server.close(); };
}
