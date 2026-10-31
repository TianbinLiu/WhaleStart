"""Post one Bilibili comment through dsh-bili-scroll's own bilibili-mcp code (its login, its anti-boilerplate
style gate, its comment ledger). Run with that plugin's venv python.

usage: bili_comment.py <BV号> <text> [rpid]
prints one JSON line: {"ok": true, "rpid": ...} or {"ok": false, "error": "..."}
"""
import asyncio, json, os, re, sys

DUTY = os.path.join(os.path.expanduser('~'), '.dsh', 'bili-duty')
sys.path.insert(0, DUTY)


def main(bvid, text, rpid=0):
    if not re.fullmatch(r'BV[0-9A-Za-z]{10}', bvid):
        return {'ok': False, 'error': 'BILI_BVID_INVALID'}
    text = ' '.join(text.split())
    if not 2 <= len(text) <= 120:
        return {'ok': False, 'error': 'BILI_TEXT_INVALID'}
    os.environ.pop('BILI_MCP_TOOLS', None)  # the plugin's allow-list is for its own duty rounds
    import mcp_server
    if not mcp_server.load_credential():
        return {'ok': False, 'error': 'BILI_NOT_LOGGED_IN'}
    result = json.loads(asyncio.run(mcp_server.bili_reply(bvid, text, int(rpid))))
    if result.get('success'):
        return {'ok': True, 'rpid': result.get('rpid')}
    if result.get('blocked_by') == 'style':
        return {'ok': False, 'error': 'BILI_STYLE_BLOCKED', 'hint': result.get('error', '')[:300]}
    return {'ok': False, 'error': 'BILI_POST_FAILED', 'detail': str(result.get('error', ''))[:200]}


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        out = main(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else 0)
    except Exception as error:
        out = {'ok': False, 'error': 'BILI_FAILED:' + type(error).__name__}
    print(json.dumps(out, ensure_ascii=False))
