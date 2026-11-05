// Where everything lives. Nothing here is tied to one user account: WhaleVoice sits next to the home folder
// (or where WHALE_HOME points), the WeChatAgent workspace is whatever the client last announced in
// ~/.dsh/whale-workspace.json (its default location otherwise), and DSH's home follows DSH_HOME.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const fwd = p => String(p).replace(/\\/g, '/');
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return fallback; } };

export const DSH_HOME = fwd(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'));
export const HOME = fwd(process.env.WHALE_HOME || path.join(os.homedir(), 'WhaleVoice'));
const announced = readJson(path.join(DSH_HOME, 'whale-workspace.json'), {}).workspace;
export const WECHATAGENT = fwd(process.env.WECHATAGENT_WORKSPACE || (announced && fs.existsSync(announced) ? announced : path.join(os.homedir(), 'WeChatAgent', 'data', 'workspace')));
export const PYTHON = HOME + '/Applio/.venv/Scripts/python.exe';
export const CALL_PYTHON = HOME + '/asr-venv/Scripts/python.exe';
export const BILI_PYTHON = DSH_HOME + '/bili-duty/.venv/Scripts/python.exe';
export const STICKERS = DSH_HOME + '/meme-packs/nekowhale/memes';
export const BRIDGE = WECHATAGENT + '/packages/dsh-social-bridge-plugin';

// the persona the group chat uses (config persona.default), so every spoken or posted word is in her voice
export function personaFile() {
  const name = readJson(path.join(WECHATAGENT, 'config', 'wechatagent.json'), {}).persona?.default;
  const roles = path.join(WECHATAGENT, 'roles');
  const candidates = [name && path.join(roles, name + '.md'), path.join(roles, '小鲸鱼-可爱版.md')].filter(Boolean);
  const found = candidates.find(f => fs.existsSync(f));
  if (found) return found;
  const any = fs.existsSync(roles) ? fs.readdirSync(roles).find(f => f.endsWith('.md')) : null;
  return any ? path.join(roles, any) : null;
}
export const personaText = () => { const f = personaFile(); return f ? fs.readFileSync(f, 'utf8') : '你是鲸鲸，一个可爱、口语化的微信群小助手。'; };
export const personaName = () => { const f = personaFile(); return f ? path.basename(f, '.md') : '鲸鲸'; };

// which optional parts the client's 一键启动 brings up (config/whale-components.json, edited in the client)
export const COMPONENT_DEFAULTS = {voice: true, call: true, moments: true, bili_autoreply: false, video: false};
export const components = () => ({...COMPONENT_DEFAULTS, ...readJson(path.join(WECHATAGENT, 'config', 'whale-components.json'), {})});
