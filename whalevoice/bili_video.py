"""Make a short video for 鲸鲸's Bilibili account and (optionally) publish it.

  bili_video.py <pending.json> [--dry-run]

pending.json: {"prompt": "...", "images": ["C:/.../a.jpg", ...], "publish": true, "title": ""}

Steps (each printed as "==> …" so the console shows progress):
 1. DeepSeek writes the title, description, tags, a short narration and one scene prompt per clip
 2. the bot's own voice (whale_voice_daemon, 127.0.0.1:7865) reads the narration
 3. 火山引擎方舟 (Seedance) turns each material image + scene prompt into a clip (text-to-video when no images)
 4. ffmpeg joins the clips, lays the narration over them and grabs a cover
 5. bilibili-api uploads it with the 小号's login
--dry-run skips 火山引擎 and the upload (clips become colour cards) so the pipeline can be tested for free.
Keys: state/whale-secrets.json (deepseekKey, volcengineKey) under WeChatAgent's workspace. Never printed.
"""
import asyncio, base64, json, mimetypes, os, pathlib, re, subprocess, sys, time, urllib.request, urllib.error

HOME = pathlib.Path(__file__).resolve().parent
WORKSPACE = pathlib.Path(os.environ.get('WECHATAGENT_ROOT') or r'C:\Users\tliu7\WeChatAgent\data\workspace')
DUTY = pathlib.Path.home() / '.dsh' / 'bili-duty'
VIDEOS = HOME / 'videos'
STATE = HOME / 'state' / 'bili-videos.json'
LOG = HOME / 'bili-video.log'
ARK = 'https://ark.cn-beijing.volces.com/api/v3'
VOICE = 'http://127.0.0.1:7865'
NO_WINDOW = 0x08000000
sys.path.insert(0, str(DUTY))
DRY = '--dry-run' in sys.argv


def say(text):
    print('==> ' + text, flush=True)
    LOG.parent.mkdir(exist_ok=True)
    with LOG.open('a', encoding='utf-8') as f:
        f.write(time.strftime('%Y-%m-%d %H:%M:%S ') + text + '\n')


def read_json(path, fallback):
    try: return json.loads(pathlib.Path(path).read_text(encoding='utf-8-sig'))
    except Exception: return fallback


def write_json(path, data):
    path = pathlib.Path(path); path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.tmp'); tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding='utf-8'); tmp.replace(path)


def http_json(url, body=None, headers=None, timeout=120):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(url, data=data, headers={'Content-Type': 'application/json', **(headers or {})}, method='POST' if data else 'GET')
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        detail = error.read().decode('utf-8', 'replace')[:300]
        raise RuntimeError(f'HTTP {error.code}: {detail}')


def secrets():
    return read_json(WORKSPACE / 'state' / 'whale-secrets.json', {}) or {}


def persona_text():
    config = read_json(WORKSPACE / 'config' / 'wechatagent.json', {})
    name = (config.get('persona') or {}).get('default') or ''
    file = WORKSPACE / 'roles' / f'{name}.md'
    return file.read_text(encoding='utf-8-sig')[:4000] if name and file.exists() else '你是鲸鲸，一个可爱、简短、自然的小鲸鱼。'


def run(cmd, timeout=600):
    result = subprocess.run(cmd, capture_output=True, creationflags=NO_WINDOW, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f'{cmd[0]} failed: ' + result.stderr.decode('utf-8', 'replace')[-400:])
    return result.stdout


def probe_seconds(file):
    out = run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(file)])
    return float(out.decode().strip() or 0)


# ---------- 1. the plan
def plan(prompt, clips, config):
    key = secrets().get('deepseekKey')
    if not key: raise RuntimeError('NO_DEEPSEEK_KEY: 先在客户端里填 DeepSeek API Key')
    seconds = int(config.get('duration') or 5)
    ask = (f'主人要发一条 B 站视频，要求：「{prompt}」。视频由 {clips} 个每段 {seconds} 秒的画面组成，旁白由你自己念。'
           f'请只输出 JSON，字段：title（≤30 字，带一点你的语气）、desc（≤120 字）、tags（3-6 个短词数组）、'
           f'narration（旁白正文，总长 {min(60 * clips, 220)} 字以内，口语，按句号分句，每句不超过 70 字）、'
           f'scenes（长度为 {clips} 的数组，每项是给视频生成模型的英文画面描述，具体、有镜头感，不要文字和水印）。')
    body = {'model': 'deepseek-chat', 'temperature': 0.8, 'max_tokens': 900, 'response_format': {'type': 'json_object'},
            'messages': [{'role': 'system', 'content': persona_text() + '\n\n你在给自己的 B 站视频写文案，保持这个人格的语气。'}, {'role': 'user', 'content': ask}]}
    data = http_json('https://api.deepseek.com/chat/completions', body, {'Authorization': 'Bearer ' + key})
    text = (data.get('choices') or [{}])[0].get('message', {}).get('content', '{}')
    plan = json.loads(text)
    plan['title'] = str(plan.get('title') or prompt)[:80]
    plan['desc'] = str(plan.get('desc') or '')[:250]
    plan['tags'] = [str(t)[:20] for t in (plan.get('tags') or ['鲸鲸'])][:6] or ['鲸鲸']
    plan['narration'] = str(plan.get('narration') or '')
    scenes = [str(s) for s in (plan.get('scenes') or [])]
    while len(scenes) < clips: scenes.append(scenes[-1] if scenes else prompt)
    plan['scenes'] = scenes[:clips]
    return plan


# ---------- 2. narration in the bot's voice
def narrate(text, out_dir):
    token = (HOME / 'daemon-token.txt').read_text(encoding='utf-8').strip()
    sentences = [s.strip() for s in re.split(r'(?<=[。！？!?；;\n])', text) if s.strip()]
    pieces = []
    for sentence in sentences:
        while sentence:
            chunk, sentence = sentence[:78], sentence[78:]
            result = http_json(VOICE + '/tts', {'text': chunk, 'mood': 'happy'}, {'Authorization': 'Bearer ' + token}, timeout=180)
            if not result.get('ok'): raise RuntimeError('VOICE_FAILED')
            pieces.append(pathlib.Path(result['path']))
    if not pieces: raise RuntimeError('NARRATION_EMPTY')
    listing = out_dir / 'narration.txt'
    listing.write_text(''.join(f"file '{p.as_posix()}'\n" for p in pieces), encoding='utf-8')
    out = out_dir / 'narration.m4a'
    run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', str(listing), '-af', 'apad=pad_dur=0.4', '-c:a', 'aac', '-b:a', '128k', str(out)])
    return out, probe_seconds(out)


# ---------- 3. clips from 火山引擎
def data_url(image):
    mime = mimetypes.guess_type(str(image))[0] or 'image/jpeg'
    return f'data:{mime};base64,' + base64.b64encode(pathlib.Path(image).read_bytes()).decode()


def ark_clip(scene, image, config, out_file):
    key = secrets().get('volcengineKey')
    if not key: raise RuntimeError('NO_VOLCENGINE_KEY: 先在「发视频」里填火山引擎 API Key')
    headers = {'Authorization': 'Bearer ' + key}
    content = [{'type': 'text', 'text': scene}]
    if image: content.append({'type': 'image_url', 'image_url': {'url': data_url(image)}, 'role': 'first_frame'})
    body = {'model': config.get('model') or 'doubao-seedance-1-0-lite-i2v-250428', 'content': content,
            'resolution': config.get('resolution') or '720p', 'ratio': config.get('ratio') or '16:9', 'duration': int(config.get('duration') or 5), 'watermark': False}
    task = http_json(ARK + '/contents/generations/tasks', body, headers)
    task_id = task.get('id')
    if not task_id: raise RuntimeError('ARK_NO_TASK_ID: ' + json.dumps(task)[:200])
    started = time.time()
    while time.time() - started < 1200:
        time.sleep(10)
        info = http_json(ARK + '/contents/generations/tasks/' + task_id, headers=headers)
        status = info.get('status')
        if status == 'succeeded':
            url = (info.get('content') or {}).get('video_url')
            if not url: raise RuntimeError('ARK_NO_VIDEO_URL')
            with urllib.request.urlopen(url, timeout=300) as response, open(out_file, 'wb') as f:
                f.write(response.read())
            return out_file
        if status in ('failed', 'expired'):
            raise RuntimeError('ARK_TASK_' + status.upper() + ': ' + json.dumps(info.get('error') or '')[:200])
    raise RuntimeError('ARK_TIMEOUT')


def dry_clip(scene, image, config, out_file):
    seconds = int(config.get('duration') or 5)
    if image:
        run(['ffmpeg', '-v', 'error', '-y', '-loop', '1', '-i', str(image), '-t', str(seconds), '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,zoompan=z=1.04:d=1:s=1280x720', '-r', '30', '-pix_fmt', 'yuv420p', str(out_file)])
    else:
        run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', f'color=c=0x1a2a6c:s=1280x720:d={seconds}', '-pix_fmt', 'yuv420p', str(out_file)])
    return out_file


# ---------- 4. assembly
def assemble(clips, narration, narration_seconds, out_dir):
    listing = out_dir / 'clips.txt'
    normalized = []
    for i, clip in enumerate(clips):
        n = out_dir / f'norm{i}.mp4'
        run(['ffmpeg', '-v', 'error', '-y', '-i', str(clip), '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,fps=30', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', str(n)])
        normalized.append(n)
    listing.write_text(''.join(f"file '{p.as_posix()}'\n" for p in normalized), encoding='utf-8')
    joined = out_dir / 'joined.mp4'
    run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', str(listing), '-c', 'copy', str(joined)])
    video_seconds = probe_seconds(joined)
    total = max(video_seconds, narration_seconds + 0.6)
    final = out_dir / 'final.mp4'
    # freeze the last frame if the narration runs longer than the pictures
    vf = f'tpad=stop_mode=clone:stop_duration={max(0.0, total - video_seconds):.2f}'
    run(['ffmpeg', '-v', 'error', '-y', '-i', str(joined), '-i', str(narration), '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-t', f'{total:.2f}', str(final)])
    cover = out_dir / 'cover.jpg'
    run(['ffmpeg', '-v', 'error', '-y', '-ss', '1', '-i', str(final), '-frames:v', '1', '-q:v', '2', str(cover)])
    return final, cover, total


# ---------- 5. upload
async def upload(final, cover, meta, config):
    os.environ.pop('BILI_MCP_TOOLS', None)
    import mcp_server
    from bilibili_api.video_uploader import VideoUploader, VideoUploaderPage, VideoMeta
    cred = mcp_server.load_credential()
    if not cred: raise RuntimeError('BILI_NOT_LOGGED_IN')
    vmeta = VideoMeta(tid=int(config.get('tid') or 21), title=meta['title'], desc=meta['desc'], cover=str(cover), tags=meta['tags'], original=True, no_reprint=True)
    uploader = VideoUploader(pages=[VideoUploaderPage(path=str(final), title=meta['title'], description=meta['desc'])], meta=vmeta, credential=cred, cover=str(cover))
    result = await uploader.start()
    return result


def main():
    pending = read_json(sys.argv[1], None) if len(sys.argv) > 1 and not sys.argv[1].startswith('--') else None
    if not pending or not str(pending.get('prompt', '')).strip(): raise RuntimeError('NO_PENDING: 没有待制作的视频')
    config = read_json(WORKSPACE / 'config' / 'whale-video.json', {}) or {}
    if not config.get('enabled', True): raise RuntimeError('VIDEO_DISABLED: 「发视频」设置里关着')
    state = read_json(STATE, {'videos': []})
    today = time.strftime('%Y-%m-%d')
    cap = int(config.get('max_per_day') or 2)
    done_today = sum(1 for v in state['videos'] if v.get('day') == today and v.get('status') == 'published')
    publish = bool(pending.get('publish', True)) and not DRY
    if publish and done_today >= cap: raise RuntimeError(f'CAP_REACHED: 今天已经发了 {done_today} 条，上限 {cap}')
    images = [pathlib.Path(p) for p in (pending.get('images') or []) if pathlib.Path(p).is_file()][:6]
    clips_n = max(1, len(images)) if images else 2
    stamp = time.strftime('%Y%m%d-%H%M%S')
    out_dir = VIDEOS / stamp; out_dir.mkdir(parents=True, exist_ok=True)
    record = {'id': stamp, 'day': today, 'at': int(time.time()), 'prompt': str(pending['prompt'])[:300], 'images': len(images), 'status': 'making', 'dry': DRY}
    state['videos'].append(record); write_json(STATE, state)
    try:
        say(f'让 DeepSeek 写文案与分镜（{clips_n} 段画面）')
        meta = plan(str(pending['prompt']), clips_n, config)
        if pending.get('title'): meta['title'] = str(pending['title'])[:80]
        record.update({'title': meta['title']}); write_json(STATE, state)
        say('标题：' + meta['title'])
        say('用鲸鲸的声音念旁白')
        narration, narration_seconds = narrate(meta['narration'], out_dir)
        say(f'旁白 {narration_seconds:.1f} 秒')
        clips = []
        for i, scene in enumerate(meta['scenes']):
            image = images[i] if i < len(images) else None
            say(f'生成第 {i + 1}/{clips_n} 段画面' + ('（火山引擎）' if not DRY else '（试运行：本地色卡）'))
            clip = out_dir / f'clip{i}.mp4'
            (dry_clip if DRY else ark_clip)(scene, image, config, clip)
            clips.append(clip)
        say('合成视频与封面')
        final, cover, total = assemble(clips, narration, narration_seconds, out_dir)
        record.update({'file': str(final), 'cover': str(cover), 'seconds': round(total, 1), 'status': 'made'}); write_json(STATE, state)
        say(f'成片 {total:.1f} 秒：{final}')
        if publish:
            say('上传到 B 站')
            result = asyncio.run(upload(final, cover, meta, config))
            bvid = (result or {}).get('bvid') or ''
            record.update({'status': 'published', 'bvid': bvid, 'aid': (result or {}).get('aid')}); write_json(STATE, state)
            say('已发布 ' + (f'https://www.bilibili.com/video/{bvid}' if bvid else json.dumps(result)[:120]))
        else:
            say('按要求只生成不发布' if not DRY else '试运行结束，没有上传')
        print(json.dumps({'ok': True, 'id': stamp, 'file': str(final), 'bvid': record.get('bvid'), 'status': record['status']}, ensure_ascii=False))
    except Exception as error:
        record.update({'status': 'failed', 'error': f'{type(error).__name__}: {error}'[:300]}); write_json(STATE, state)
        say('失败：' + record['error'])
        print(json.dumps({'ok': False, 'error': record['error']}, ensure_ascii=False))
        sys.exit(1)


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
