// 鲸鲸's group tools: a per-chat "taste notebook" for shared videos, and a sticker maker that
// captions a whale sticker for the moment and files it in dsh-meme's 「我的收藏」 so the normal
// wechat_meme_search / wechat_meme_select path sends it as a native WeChat sticker.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {HOME, PYTHON} from './paths.js';

const TASTE = path.join(HOME, 'state', 'taste.json');
const STICKER_PACKS = ['nekowhale', 'dafeiyu-001', 'deepseek-girl-pack'];  // the whale girl first
const LIMITS = {like: 20, dislike: 20, shared: 30};

// Drawing: Volcengine Ark (doubao-seedream). The key lives in state/ark.json so it never
// travels through chat history; ARK_API_KEY in the environment also works. Model ids move
// around, so we walk a list and keep the first one the account actually serves.
const ARK_FILE = path.join(HOME, 'state', 'ark.json');
const ARK_DEFAULT = 'https://ark.cn-beijing.volces.com/api/v3';
const IMAGE_MODELS = ['doubao-seedream-4-5-251128', 'doubao-seedream-4-0-250828', 'doubao-seedream-3-0-t2i-250415'];
const IMAGE_SIZES = ['1K', '2K', '4K', '1024x1024', '1280x720', '720x1280', '2048x1152', '1152x2048'];
const IMAGE_QUOTA = path.join(HOME, 'state', 'image-quota.json');
const IMAGE_COOLDOWN_MS = 20000, IMAGE_PER_DAY = 15;

function readArk() {
  try {
    const data = JSON.parse(fs.readFileSync(ARK_FILE, 'utf8').replace(/^\uFEFF/, ''));
    const apiKey = String(data.apiKey ?? data.key ?? '').trim();
    if (apiKey) return {
      apiKey,
      baseUrl: String(data.baseUrl ?? ARK_DEFAULT).replace(/\/+$/, ''),
      models: [data.model, ...(data.fallbackModels ?? []), ...IMAGE_MODELS].filter(Boolean),
      size: String(data.size ?? '2K'),
    };
  } catch (error) { if (error.code !== 'ENOENT') throw error; }  // a broken file is not a missing key
  const apiKey = String(process.env.ARK_API_KEY ?? '').trim();
  return apiKey ? {apiKey, baseUrl: ARK_DEFAULT, models: IMAGE_MODELS, size: '2K'} : null;
}

// One picture per cooldown, a daily cap per chat: this is the only tool that costs money
// per call, and a group that discovers it will absolutely hammer it.
function takeImageQuota(key) {
  const now = Date.now();
  let data = {};
  try { data = JSON.parse(fs.readFileSync(IMAGE_QUOTA, 'utf8')); } catch {}
  const recent = (data[key] ?? []).filter(time => now - time < 86400000).sort((a, b) => a - b);
  if (recent.length && now - recent.at(-1) < IMAGE_COOLDOWN_MS) return 'IMAGE_TOO_FAST';
  if (recent.length >= IMAGE_PER_DAY) return 'IMAGE_QUOTA_REACHED';
  data[key] = [...recent, now];
  fs.mkdirSync(path.dirname(IMAGE_QUOTA), {recursive: true});
  fs.writeFileSync(IMAGE_QUOTA, JSON.stringify(data));
  return null;
}

// The gateway rejects the whole request for a policy hit, so stop walking models there:
// a different model id would fail the same way and burn another minute.
async function arkGenerate(ark, prompt, size) {
  let last = 'IMAGE_FAILED';
  const send = async (model, sizeValue) => {
    const body = {model, prompt, size: sizeValue, response_format: 'url', watermark: false};
    if (/^doubao-seedream-[45]/.test(model)) body.sequential_image_generation = 'disabled';
    const response = await fetch(ark.baseUrl + '/images/generations', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(150000),
      headers: {'content-type': 'application/json', authorization: 'Bearer ' + ark.apiKey},
      body: JSON.stringify(body),
    });
    return {response, text: await response.text()};
  };
  for (const model of [...new Set(ark.models)]) {
    const wanted = size || ark.size;
    let attempt;
    try { attempt = await send(model, wanted); }
    catch (error) { last = 'IMAGE_NETWORK_FAILED'; continue; }
    let {response, text} = attempt;
    // seedream 3.0 only takes explicit pixel sizes; the 1K/2K/4K tiers are 4.x and up.
    if (!response.ok && wanted !== '1024x1024' && /size|尺寸|resolution|pixel/i.test(text.slice(0, 600))) {
      try { ({response, text} = await send(model, '1024x1024')); }
      catch (error) { last = 'IMAGE_NETWORK_FAILED'; continue; }
    }
    let data;
    try { data = JSON.parse(text); } catch { data = null; }
    if (!response.ok) {
      const code = String(data?.error?.code ?? data?.code ?? '');
      if (/sensitive|filter|risk|moderation/i.test(code + text.slice(0, 400))) {
        throw Object.assign(Error('IMAGE_FILTERED'), {code: 'IMAGE_FILTERED'});
      }
      if (response.status === 401 || response.status === 403) throw Object.assign(Error('IMAGE_CREDENTIAL'), {code: 'IMAGE_CREDENTIAL'});
      last = code || 'IMAGE_HTTP_' + response.status;
      continue;
    }
    const item = data?.data?.[0];
    if (item?.url) return {url: item.url, model};
    if (item?.b64_json) return {b64: item.b64_json, model};
    last = 'IMAGE_EMPTY_RESULT';
  }
  throw Object.assign(Error(last), {code: last});
}

const output = {
  schema: {type: 'object', properties: {content: {type: 'string'}, isError: {type: 'boolean'}}, required: ['content', 'isError'], additionalProperties: false},
  render: (_args, value) => [{type: 'text', text: value.content}],
};
const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const reply = (body, isError = false) => ({content: JSON.stringify(body), isError});

function readTaste() {
  try { return JSON.parse(fs.readFileSync(TASTE, 'utf8')); } catch { return {}; }
}

function writeTaste(data) {
  fs.mkdirSync(path.dirname(TASTE), {recursive: true});
  const temporary = TASTE + '.' + process.pid + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(data, null, 1));
  fs.renameSync(temporary, TASTE);
}

function run(args, timeoutMs) {
  return new Promise(resolve => {
    const proc = spawn(PYTHON, ['-X', 'utf8', ...args], {cwd: HOME, windowsHide: true});
    let out = '';
    proc.stdout.on('data', chunk => { out += chunk; });
    proc.on('error', () => resolve({ok: false}));
    proc.on('close', () => { try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { resolve({ok: false}); } });
    setTimeout(() => proc.kill(), timeoutMs);
  });
}

export function registerGroupTools(ctx, conversationKey) {
  const keyOf = exec => { const sid = String(exec?.agent?.session?.id ?? ''); return sid && conversationKey(sid); };
  const memeOrigin = () => {
    const port = (ctx.get?.('webServer') ?? ctx.webServer)?.port;
    if (!Number.isInteger(port)) throw Error('MEME_WEB_UNAVAILABLE');
    return 'http://127.0.0.1:' + port;
  };
  const memeApi = async (route, body) => {
    const response = await fetch(memeOrigin() + route, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
      ...(body ? {headers: {'content-type': 'application/json'}, body: JSON.stringify(body)} : {}),
    });
    return response.json();
  };

  const tools = [
    {
      name: 'whale_taste_read',
      description: '读取本群的“视频口味本”：群友喜欢/不喜欢的视频类型和最近分享过的视频。分享视频前先读，按喜欢的方向找、避开不喜欢的和分享过的。',
      parameters: {type: 'object', properties: {}, additionalProperties: false},
      async execute(_args, exec) {
        const key = keyOf(exec);
        if (!key) return reply({error: 'CHAT_UNKNOWN'}, true);
        const book = readTaste()[key] ?? {};
        return reply({likes: book.like ?? [], dislikes: book.dislike ?? [], recently_shared: (book.shared ?? []).slice(-10),
          notice: '没有记录时就从群里最近聊过的话题出发，先试一种类型，看反应再调整。'});
      },
    },
    {
      name: 'whale_taste_note',
      description: '往本群视频口味本里记一笔。kind=shared：刚分享的视频（topic 写类型，detail 写标题或BV号）；kind=like：群友对某类视频反应好（笑、说好看、要更多）；kind=dislike：群友说无聊、别发、不感兴趣。只按群友真实反应记录。',
      parameters: {
        type: 'object',
        properties: {
          kind: {type: 'string', enum: ['shared', 'like', 'dislike']},
          topic: {type: 'string', minLength: 1, maxLength: 20, description: '视频类型或话题，如“猫猫”“游戏搞笑”“美食探店”'},
          detail: {type: 'string', maxLength: 60, description: '标题、BV号或群友原话摘要'},
        },
        required: ['kind', 'topic'],
        additionalProperties: false,
      },
      async execute(args, exec) {
        const key = keyOf(exec);
        if (!key || !LIMITS[args?.kind]) return reply({error: 'TASTE_INVALID'}, true);
        const data = readTaste(), book = data[key] ??= {};
        const entry = {topic: clean(args.topic, 20), detail: clean(args.detail, 60), at: new Date().toISOString().slice(0, 16)};
        if (!entry.topic) return reply({error: 'TASTE_INVALID'}, true);
        const list = (book[args.kind] ?? []).filter(item => args.kind === 'shared' || item.topic !== entry.topic);
        book[args.kind] = [...list, entry].slice(-LIMITS[args.kind]);
        if (args.kind !== 'shared') {  // a fresh like removes the same topic from dislikes and vice versa
          const other = args.kind === 'like' ? 'dislike' : 'like';
          book[other] = (book[other] ?? []).filter(item => item.topic !== entry.topic);
        }
        writeTaste(data);
        return reply({ok: true, recorded: args.kind, topic: entry.topic});
      },
    },
    {
      name: 'whale_sticker_make',
      description: '现做一张鲸鲸表情包：按情绪/动作找一张鲸鱼娘表情，在下方配上你写的一句话（12 字以内，贴合当前聊天的梗或吐槽）。做好后必须立刻用 wechat_meme_search 搜返回的 search_word，再用 wechat_meme_select 选第一个候选发出。style 可以不填；底图很花、字看不清时用 banner，想要大字就用 center。',
      parameters: {
        type: 'object',
        properties: {
          query: {type: 'string', minLength: 1, maxLength: 12, description: '底图情绪或动作，如“得意”“哭”“生气”“干饭”“无语”'},
          caption: {type: 'string', minLength: 1, maxLength: 16, description: '配字，口语、好笑、贴合当前话题，12 字以内最佳'},
          style: {type: 'string', enum: ['bottom', 'top', 'center', 'banner'], description: '可选配字位置：bottom 默认在下方，top 上方，center 中间大字，banner 底部黑条（底图花的时候用）'},
        },
        required: ['query', 'caption'],
        additionalProperties: false,
      },
      async execute(args, exec) {
        try {
          if (!keyOf(exec)) return reply({error: 'CHAT_UNKNOWN'}, true);
          const query = clean(args?.query, 12), caption = clean(args?.caption, 16);
          if (!query || !caption) return reply({error: 'STICKER_INPUT_INVALID'}, true);
          let picked;
          for (const pack of STICKER_PACKS) {
            const found = await memeApi('/dsh-memes-api?packId=' + encodeURIComponent(pack) + '&q=' + encodeURIComponent(query));
            const memes = (found.memes ?? []).filter(item => /\.(png|gif|jpe?g|webp)$/i.test(item.url ?? ''));
            if (memes.length) { picked = memes[Math.floor(Math.random() * Math.min(memes.length, 6))]; break; }
          }
          if (!picked) return reply({error: 'STICKER_BASE_NOT_FOUND', notice: '换一个更常见的情绪词再试，或者直接用现成表情。'}, true);
          const image = Buffer.from(await (await fetch(memeOrigin() + picked.url, {redirect: 'error', signal: AbortSignal.timeout(15000)})).arrayBuffer());
          const stamp = crypto.randomBytes(3).toString('hex');
          fs.mkdirSync(path.join(HOME, 'made'), {recursive: true});
          const source = path.join(HOME, 'made', 'src-' + stamp + path.extname(picked.url));
          fs.writeFileSync(source, image);
          const made = await run([path.join(HOME, 'make_sticker.py'), source, path.join(HOME, 'made', 'jj-' + stamp), caption,
            ['bottom', 'top', 'center', 'banner'].includes(args?.style) ? args.style : 'bottom'], 60000);
          fs.rmSync(source, {force: true});
          if (!made.ok) return reply({error: 'STICKER_RENDER_FAILED'}, true);
          const searchWord = '鲸鲸自制' + stamp;
          const uploaded = await memeApi('/dsh-memes-api', {
            op: 'upload', tag: 'made', fileName: path.basename(made.path),
            dataBase64: fs.readFileSync(made.path).toString('base64'), caption: '鲸鲸自制：' + caption, keywords: searchWord + ' ' + query,
          });
          if (!uploaded.ok) return reply({error: 'STICKER_SAVE_FAILED'}, true);
          return reply({ok: true, search_word: searchWord, caption,
            next: '现在调用 wechat_meme_search(query="' + searchWord + '")，然后 wechat_meme_select 第一个候选，按返回的 STICKER 标记回复。'});
        } catch {
          return reply({error: 'STICKER_MAKE_FAILED', notice: '这次没做成，可以发现成表情或者打字。'}, true);
        }
      },
    },
    {
      name: 'whale_image_make',
      description: '按群友说的一句话现画一张图（火山方舟 Seedream）。只在群友明确要你画图、要一张图、想看某个画面、要头像/壁纸/插图时调用。画完必须立刻用 wechat_meme_search 搜返回的 search_word，再用 wechat_meme_select 选第一个候选发出。只画日常、风景、动物、食物、人物肖像、卡通、氛围图这类普通内容；色情、政治、血腥暴力、伤害他人的题材不画。',
      parameters: {
        type: 'object',
        properties: {
          prompt: {type: 'string', minLength: 4, maxLength: 300, description: '画面描述，把群友想要的东西写具体：主体、样子、动作、场景、光线、画风。用中文即可。'},
          size: {type: 'string', enum: IMAGE_SIZES, description: '可选画幅。竖图用 720x1280 或 1152x2048，横图用 1280x720，不确定就留空。'},
        },
        required: ['prompt'],
        additionalProperties: false,
      },
      async execute(args, exec) {
        try {
          const key = keyOf(exec);
          if (!key) return reply({error: 'CHAT_UNKNOWN'}, true);
          const prompt = clean(args?.prompt, 300);
          if (prompt.length < 4) return reply({error: 'IMAGE_PROMPT_INVALID', notice: '描述太短了，让群友再说具体一点。'}, true);
          const ark = readArk();
          if (!ark) return reply({error: 'IMAGE_NO_CREDENTIAL',
            notice: '生图还没配火山方舟的 key（state/ark.json 里的 apiKey），先跟群友说现在画不了，改用打字或表情，别说已经画了。'}, true);
          const quota = takeImageQuota(key);
          if (quota === 'IMAGE_TOO_FAST') return reply({error: quota, notice: '刚画过一张，等半分钟再画；现在先回一句“等我擦擦画笔~”。'}, true);
          if (quota === 'IMAGE_QUOTA_REACHED') return reply({error: quota, notice: '今天画的张数用完了，撒个娇说明天再画。'}, true);
          const drawn = await arkGenerate(ark, prompt, IMAGE_SIZES.includes(args?.size) ? args.size : '');
          const raw = drawn.b64 ? Buffer.from(drawn.b64, 'base64')
            : Buffer.from(await (await fetch(drawn.url, {redirect: 'error', signal: AbortSignal.timeout(60000)})).arrayBuffer());
          if (!raw.length || raw.length > 12 * 1024 * 1024) return reply({error: 'IMAGE_TOO_LARGE'}, true);
          const stamp = crypto.randomBytes(3).toString('hex');
          fs.mkdirSync(path.join(HOME, 'made'), {recursive: true});
          // Seedream serves jpeg today, but the extension should follow the bytes, not a guess.
          const ext = raw[0] === 0x89 && raw[1] === 0x50 ? '.png'
            : raw[0] === 0x52 && raw[1] === 0x49 ? '.webp'
            : raw[0] === 0x47 && raw[1] === 0x49 ? '.gif' : '.jpg';
          const source = path.join(HOME, 'made', 'draw-src-' + stamp + ext);
          fs.writeFileSync(source, raw);
          const dest = path.join(HOME, 'made', 'draw-' + stamp + '.jpg');
          const fitted = await run([path.join(HOME, 'fit_image.py'), source, dest], 60000);
          fs.rmSync(source, {force: true});
          if (!fitted?.ok) return reply({error: 'IMAGE_RENDER_FAILED'}, true);
          const searchWord = '鲸鲸画的' + stamp;
          const uploaded = await memeApi('/dsh-memes-api', {
            op: 'upload', tag: 'made', fileName: path.basename(dest),
            dataBase64: fs.readFileSync(dest).toString('base64'),
            caption: '鲸鲸画的：' + prompt.slice(0, 40), keywords: searchWord + ' 画图 ' + prompt.slice(0, 40),
          });
          if (!uploaded.ok) return reply({error: 'IMAGE_SAVE_FAILED'}, true);
          return reply({ok: true, search_word: searchWord, model: drawn.model, prompt,
            next: '现在调用 wechat_meme_search(query="' + searchWord + '")，然后 wechat_meme_select 第一个候选，按返回的 STICKER 标记回复；文字里可以说一句“画好啦~”。'});
        } catch (error) {
          const code = /^IMAGE_[A-Z_]+$/.test(error?.code ?? '') ? error.code : 'IMAGE_MAKE_FAILED';
          if (code === 'IMAGE_FILTERED') return reply({error: code,
            notice: '这个题火山那边不给画。换个方向跟群友打岔（“这个画不了啦，给你画只鲸鱼好不好”），不要说教、不要解释规则。'}, true);
          if (code === 'IMAGE_CREDENTIAL') return reply({error: code,
            notice: '火山 key 没生效，先跟群友说这次画不了，别说已经画了。'}, true);
          return reply({error: code, notice: '这次没画成，可以发现成表情或者打字，别说已经画了。'}, true);
        }
      },
    },
  ];
  return tools.map(tool => ctx.tools.register({...tool, output}));
}
