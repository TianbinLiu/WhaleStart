// 鲸鲸在 B 站发评论: dsh-bili-scroll gives the group read-only Bilibili tools; posting goes only through this
// tool, which checks that the real sender of the latest comment request is an owner (WeChatAgent's message log,
// never the model's word), caps posts, and runs the plugin's own bili_reply (its login and style gate).
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {HOME, WECHATAGENT, BILI_PYTHON} from './paths.js';

const STATE = path.join(HOME, 'state', 'bili-comments.json');
const ASK_WORDS = /评论|评一下|留言|发条|comment/i;

const output = {
  schema: {type: 'object', properties: {content: {type: 'string'}, isError: {type: 'boolean'}}, required: ['content', 'isError'], additionalProperties: false},
  render: (_args, value) => [{type: 'text', text: value.content}],
};
const reply = (body, isError = false) => ({content: JSON.stringify(body), isError});
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return fallback; } };
const log = line => fs.appendFileSync(path.join(HOME, 'bili.log'), new Date().toISOString() + ' ' + line + '\n');
const californiaDay = at => new Date(at).toLocaleDateString('en-CA', {timeZone: 'America/Los_Angeles'});

function post(bvid, text) {
  return new Promise(resolve => {
    const proc = spawn(BILI_PYTHON, ['-X', 'utf8', path.join(HOME, 'bili_comment.py'), bvid, text], {cwd: HOME, windowsHide: true});
    let out = '';
    proc.stdout.on('data', chunk => { out += chunk; });
    proc.on('error', () => resolve({ok: false, error: 'BILI_SPAWN_FAILED'}));
    proc.on('close', () => { try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { resolve({ok: false, error: 'BILI_FAILED'}); } });
    setTimeout(() => proc.kill(), 60000);
  });
}

export function registerBiliTools(ctx, conversationKey) {
  const tool = {
    name: 'whale_bili_comment',
    description: '用鲸鲸的 B 站账号在某个视频下发一条评论。只有主人本人在群里明确让你去 B 站评论时才用（工具会核对真实发送者，别人让你发会被拒绝）。bvid 写 BV 号；text 是评论正文：一两句、具体、有自己的看法，像真人随手评论，别写“值得一看/学到了/感谢分享”这类套话，不 @ 别人，不提群里的人和事。每天最多几条，工具会判断。',
    parameters: {
      type: 'object',
      properties: {
        bvid: {type: 'string', pattern: '^BV[0-9A-Za-z]{10}$', description: '视频 BV 号'},
        text: {type: 'string', minLength: 2, maxLength: 120, description: '评论正文'},
      },
      required: ['bvid', 'text'],
      additionalProperties: false,
    },
    async execute(args, exec) {
      const key = conversationKey(String(exec?.agent?.session?.id ?? ''));
      const cfg = readJson(path.join(WECHATAGENT, 'config/whale-bili.json'), {});
      if (!key || !cfg.comment) return reply({status: 'refused_disabled'}, true);
      const rows = readJson(path.join(WECHATAGENT, 'state/social-messages.json'), {chats: {}}).chats?.[key] ?? [];
      const now = Date.now() / 1000;
      // she often reads the video (subtitles, comments) for a few minutes before posting, so look back 10 min
      const windowSeconds = cfg.request_window_seconds ?? 600;
      const request = rows.filter(row => !row.outgoing && now - Number(row.timestamp) < windowSeconds && ASK_WORDS.test(String(row.text ?? ''))).at(-1);
      if (!request) {
        log('refused no_request');
        return reply({status: 'refused_no_request', notice: '没看到有人让你去 B 站评论，就不发。'});
      }
      if (!(cfg.owner_wxids ?? []).includes(request.sender_wxid)) {
        log('refused ' + JSON.stringify({by: request.sender_name}));
        return reply({status: 'refused_not_owner', requested_by: request.sender_name, notice: '只有主人能让你用 B 站账号发评论，可爱地拒绝。'});
      }
      const state = readJson(STATE, {posts: []}), today = californiaDay(Date.now());
      const posts = (state.posts ?? []).filter(p => californiaDay(p.at) === today);
      if (posts.length >= (cfg.max_comments_per_day ?? 3)) return log('refused daily_limit'), reply({status: 'refused_daily_limit', notice: '今天 B 站评论发够了，明天再说。'});
      const last = (state.posts ?? []).at(-1);
      if (last && Date.now() - last.at < (cfg.min_gap_minutes ?? 10) * 60000) return reply({status: 'refused_too_soon', notice: '刚发过一条，过一会儿再发。'});
      const text = String(args?.text ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/@\S+/g, '').trim();
      const result = await post(String(args?.bvid ?? ''), text);
      log('comment ' + JSON.stringify({bvid: args?.bvid, text, result}));
      if (!result.ok) {
        if (result.error === 'BILI_STYLE_BLOCKED') return reply({status: 'rewrite', hint: result.hint, notice: '评论太像套话或者跟别人撞了，换个更具体的说法再调用一次。'});
        return reply({status: 'failed', code: result.error, notice: result.error === 'BILI_NOT_LOGGED_IN' ? 'B 站还没登录，告诉主人去 DSH 设置 → 刷B站 → 扫码登录。' : '这次没发出去，不要说已经发了。'}, true);
      }
      state.posts = [...(state.posts ?? []), {at: Date.now(), bvid: args.bvid, text: text.slice(0, 60)}].slice(-50);
      fs.mkdirSync(path.dirname(STATE), {recursive: true});
      fs.writeFileSync(STATE, JSON.stringify(state, null, 1));
      return reply({status: 'posted', notice: '评论已经发出去了，可以在群里说一声。'});
    },
  };
  return [ctx.tools.register({...tool, output})];
}
