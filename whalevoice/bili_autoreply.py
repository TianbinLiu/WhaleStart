"""鲸鲸 answers people on Bilibili: replies to her comments, @ mentions and private messages, each kind
switched on separately in config/whale-bili.json (auto_reply.replies / .at / .dm).

Run with dsh-bili-scroll's venv (its login, its style gate, its ledger):
  bili_autoreply.py --once [--dry-run]
prints one JSON line: {"ok": true, "sent": n, "skipped": n, ...}

The first run only records what already exists (no replying to an old backlog); later runs answer new items.
Text is written by DeepSeek with the bot's default persona (key from WeChatAgent's state/whale-secrets.json).
"""
import asyncio, json, os, re, sys, time, urllib.request, pathlib

HOME = pathlib.Path(__file__).resolve().parent
WORKSPACE = pathlib.Path(os.environ.get('WECHATAGENT_ROOT') or r'C:\Users\tliu7\WeChatAgent\data\workspace')
DUTY = pathlib.Path.home() / '.dsh' / 'bili-duty'
STATE = HOME / 'state' / 'bili-autoreply.json'
LOG = HOME / 'bili-autoreply.log'
sys.path.insert(0, str(DUTY))
DRY = '--dry-run' in sys.argv


def log(line):
    LOG.parent.mkdir(exist_ok=True)
    with LOG.open('a', encoding='utf-8') as f:
        f.write(time.strftime('%Y-%m-%d %H:%M:%S ') + line + '\n')


def read_json(path, fallback):
    try:
        return json.loads(pathlib.Path(path).read_text(encoding='utf-8-sig'))
    except Exception:
        return fallback


def write_json(path, data):
    path = pathlib.Path(path); path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.tmp'); tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding='utf-8'); tmp.replace(path)


def today():
    return time.strftime('%Y-%m-%d')


def persona_text():
    config = read_json(WORKSPACE / 'config' / 'wechatagent.json', {})
    name = (config.get('persona') or {}).get('default') or ''
    for candidate in (WORKSPACE / 'roles' / f'{name}.md',):
        if name and candidate.exists():
            return candidate.read_text(encoding='utf-8-sig')[:6000]
    return '你是鲸鲸，一个说话可爱、简短、自然的群聊机器人。'


def deepseek(messages, max_tokens=200):
    key = (read_json(WORKSPACE / 'state' / 'whale-secrets.json', {}) or {}).get('deepseekKey')
    if not key:
        raise RuntimeError('NO_DEEPSEEK_KEY')
    body = json.dumps({'model': 'deepseek-chat', 'messages': messages, 'temperature': 0.9, 'max_tokens': max_tokens}).encode()
    request = urllib.request.Request('https://api.deepseek.com/chat/completions', data=body, headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(request, timeout=60) as response:
        data = json.load(response)
    text = (data.get('choices') or [{}])[0].get('message', {}).get('content', '')
    text = ' '.join(text.replace('\n', ' ').split()).strip().strip('"“”')
    return text[:120]


def compose(kind, who, their_text, mine='', video_title=''):
    scene = {'reply': f'B站评论区里，{who} 回复了你的评论。你的评论是「{mine}」，对方回复「{their_text}」。',
             'at': f'B站评论区里，{who} @了你，说「{their_text}」。',
             'dm': f'B站私信里，{who} 给你发消息：「{their_text}」。'}[kind]
    if video_title:
        scene += f'视频标题《{video_title}》。'
    return deepseek([
        {'role': 'system', 'content': persona_text() + '\n\n你现在在 B 站上，用上面这个人格说话。只输出回复正文：一到两句，口语化，不超过 60 字，不要引号、不要解释、不要表情包代码。对方要是广告或骂人，就一句轻描淡写带过。'},
        {'role': 'user', 'content': scene + ' 你怎么回？'},
    ])


async def cycle():
    os.environ.pop('BILI_MCP_TOOLS', None)
    import mcp_server
    from bilibili_api import session, aid2bvid
    cred = mcp_server.load_credential()
    if not cred:
        return {'ok': False, 'error': 'BILI_NOT_LOGGED_IN'}
    config = (read_json(WORKSPACE / 'config' / 'whale-bili.json', {}) or {}).get('auto_reply') or {}
    want = {'replies': bool(config.get('replies')), 'at': bool(config.get('at')), 'dm': bool(config.get('dm'))}
    cap = int(config.get('max_per_day') or 20)
    state = read_json(STATE, {'handled': {}, 'sent': [], 'baseline': None})
    handled, sent = state.setdefault('handled', {}), state.setdefault('sent', [])
    first_run = state.get('baseline') is None
    sent_today = sum(1 for s in sent if s.get('day') == today())
    out = {'ok': True, 'sent': 0, 'skipped': 0, 'seen': 0, 'first_run': first_run, 'dry_run': DRY, 'modes': want}
    me = str(getattr(cred, 'dedeuserid', '') or '')

    async def post_reply(kind, who, uid, text, *, bvid=None, rpid=0, root=0):
        nonlocal sent_today
        if sent_today >= cap:
            out['skipped'] += 1; log(f'skip cap reached ({cap}/day) {kind} {who}'); return False
        if DRY:
            log(f'DRY {kind} -> {who}: {text}'); sent.append({'day': today(), 'at': int(time.time()), 'kind': kind, 'who': who, 'text': text, 'bvid': bvid, 'dry': True}); out['sent'] += 1; return True
        if kind == 'dm':
            result = json.loads(await mcp_server.bili_send_message(int(uid), text))
        else:
            result = json.loads(await mcp_server.bili_reply(bvid, text, int(rpid), int(root)))
        if result.get('success'):
            sent_today += 1; out['sent'] += 1
            sent.append({'day': today(), 'at': int(time.time()), 'kind': kind, 'who': who, 'text': text, 'bvid': bvid})
            log(f'sent {kind} -> {who} [{bvid or "dm"}]: {text}')
            return True
        log(f'FAILED {kind} -> {who}: {str(result.get("error", ""))[:160]}'); out['skipped'] += 1
        return False

    # ---- replies to my comments
    try:
        data = await session.get_replies(credential=cred)
        for it in (data.get('items') or []):
            key = 'reply:' + str(it.get('id'))
            item = it.get('item') or {}
            out['seen'] += 1
            if key in handled: continue
            handled[key] = int(time.time())
            if first_run or not want['replies'] or item.get('business_id') != 1: continue
            m = re.search(r'(BV[0-9A-Za-z]{10})', item.get('uri') or '')
            bvid = m.group(1) if m else (aid2bvid(int(item['subject_id'])) if item.get('subject_id') else None)
            who = (it.get('user') or {}).get('nickname') or '网友'
            text = compose('reply', who, item.get('source_content') or '', item.get('target_reply_content') or '', item.get('title') or '')
            if bvid and text:
                await post_reply('reply', who, (it.get('user') or {}).get('mid'), text, bvid=bvid, rpid=item.get('source_id') or 0, root=item.get('root_id') or 0)
    except Exception as error:
        log('replies failed: ' + f'{type(error).__name__}: {error}'[:200]); out['replies_error'] = f'{type(error).__name__}'

    # ---- @ mentions
    try:
        data = await session.get_at(credential=cred)
        for it in (data.get('items') or []):
            key = 'at:' + str(it.get('id'))
            item = it.get('item') or {}
            out['seen'] += 1
            if key in handled: continue
            handled[key] = int(time.time())
            if first_run or not want['at'] or item.get('business_id') != 1 or item.get('type') != 'reply': continue
            m = re.search(r'(BV[0-9A-Za-z]{10})', item.get('uri') or '')
            bvid = m.group(1) if m else (aid2bvid(int(item['subject_id'])) if item.get('subject_id') else None)
            who = (it.get('user') or {}).get('nickname') or '网友'
            text = compose('at', who, item.get('source_content') or '', '', item.get('title') or '')
            if bvid and text:
                await post_reply('at', who, (it.get('user') or {}).get('mid'), text, bvid=bvid, rpid=item.get('source_id') or 0, root=item.get('root_id') or 0)
    except Exception as error:
        log('at failed: ' + f'{type(error).__name__}: {error}'[:200]); out['at_error'] = f'{type(error).__name__}'

    # ---- private messages (all session types; only answer when the last message is theirs and unread)
    try:
        data = await session.get_sessions(credential=cred, session_type=4)
        for s in (data.get('session_list') or []):
            talker, last = s.get('talker_id'), s.get('last_msg') or {}
            seq = last.get('msg_seqno') or 0
            key = f'dm:{talker}:{seq}'
            out['seen'] += 1
            if key in handled: continue
            handled[key] = int(time.time())
            if first_run or not want['dm'] or not talker or str(last.get('sender_uid')) == me or not s.get('unread_count'): continue
            if last.get('msg_type') != 1: continue  # text only
            try: content = json.loads(last.get('content') or '{}').get('content', '')
            except Exception: content = str(last.get('content') or '')
            if not content.strip(): continue
            who = (s.get('account_info') or {}).get('name') or str(talker)
            text = compose('dm', who, content[:300])
            if text:
                await post_reply('dm', who, talker, text)
    except Exception as error:
        log('dm failed: ' + f'{type(error).__name__}: {error}'[:200]); out['dm_error'] = f'{type(error).__name__}'

    if first_run:
        state['baseline'] = int(time.time()); log('baseline recorded; existing notifications will not be answered')
    # keep the ledgers small
    cutoff = int(time.time()) - 30 * 86400
    state['handled'] = {k: v for k, v in handled.items() if v >= cutoff}
    state['sent'] = sent[-200:]
    state['lastRun'] = int(time.time()); state['lastResult'] = {k: v for k, v in out.items() if k != 'modes'}
    write_json(STATE, state)
    return out


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        result = asyncio.run(cycle())
    except Exception as error:
        result = {'ok': False, 'error': f'{type(error).__name__}: {error}'[:300]}
        log('cycle failed: ' + result['error'])
    print(json.dumps(result, ensure_ascii=False))
