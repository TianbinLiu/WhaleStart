// Exercise 鲸鲸's spontaneous Moments outside DSH: compose with the DeepSeek API (key read from the client's
// secrets file, never printed) and, with --post, run the real poster in dry-run mode (opens the compose
// window, fills it, does not press 发表). Usage: node moments_spontaneous_test.mjs [daily|musing|share] [--post]
import fs from 'node:fs';
import path from 'node:path';
import {WECHATAGENT} from './dsh-whale-voice/paths.js';
import {composeSpontaneous, resourcePool, spontaneousOnce} from './dsh-whale-voice/moments-tools.js';

const key = JSON.parse(fs.readFileSync(path.join(WECHATAGENT, 'state', 'whale-secrets.json'), 'utf8')).deepseekKey;
if (!key) throw Error('no DeepSeek key in the client');
const llmText = async (system, prompt) => {
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + key},
    body: JSON.stringify({model: 'deepseek-chat', temperature: 1.1, max_tokens: 400, response_format: {type: 'json_object'}, messages: [{role: 'system', content: system}, {role: 'user', content: prompt}]}),
    signal: AbortSignal.timeout(60000),
  });
  const data = await response.json();
  if (!response.ok) throw Error('deepseek ' + response.status + ' ' + JSON.stringify(data).slice(0, 200));
  return data.choices[0].message.content;
};

const kind = process.argv.find(a => ['daily', 'musing', 'share'].includes(a)) ?? null;
console.log('resource pool:', resourcePool().slice(0, 3).map(r => r.bvid + ' ' + r.title.slice(0, 30)));
if (process.argv.includes('--post')) {
  console.log(JSON.stringify(await spontaneousOnce({llmText, dry: true, kind}), null, 1));
} else {
  for (const k of kind ? [kind] : ['daily', 'musing', 'share']) {
    const pool = resourcePool();
    const resource = k === 'share' ? pool[0] ?? null : null;
    const draft = await composeSpontaneous({llmText, kind: resource ? 'share' : k === 'share' ? 'daily' : k, resource});
    console.log(JSON.stringify(draft, null, 1));
  }
}
