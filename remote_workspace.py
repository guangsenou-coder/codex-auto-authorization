"""Temporary, authenticated read-only bridge to the existing loopback workbench.

No passwords, OAuth tokens, exports, mutations, browser sessions or public shells
are exposed. Cloudflared only forwards to this gateway, never to the workbench.
"""
from __future__ import annotations

import argparse
from collections import deque
import hmac
import json
import logging
import os
from pathlib import Path
import re
import secrets
import subprocess
import threading
import time
from urllib.parse import urlsplit
import webbrowser

import requests
from flask import Flask, Response, jsonify, redirect, render_template_string, request, session
from werkzeug.serving import make_server

from security import private_directory

SOURCE = Path(__file__).resolve().parent
from portable_paths import default_runtime_root
RUNTIME = default_runtime_root()
PORT = 8877
LOCAL_ORIGIN = f'http://127.0.0.1:{PORT}'
UPSTREAM = 'http://127.0.0.1:8765'
PUBLIC_PATTERN = re.compile(r'^https://([a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com)$')
ALLOWED_ASSETS = frozenset(('app.js', 'workspace-model.js', 'style.css'))

STYLE = '''
*{box-sizing:border-box}body{margin:0;background:#f3f6fa;color:#243044;font:15px/1.7 "Segoe UI","Microsoft YaHei",sans-serif}main{max-width:640px;margin:9vh auto;padding:30px;background:white;border:1px solid #e1e7f0;border-radius:18px;box-shadow:0 8px 40px #2430440a}h1{font-size:23px;margin:5px 0 12px}p{color:#718098;margin:10px 0}.tag{font-size:12px;color:#3b66dd;font-weight:600}label{display:block;margin:18px 0 6px;font-size:13px}input{width:100%;padding:12px;border:1px solid #ccd6e6;border-radius:9px;font:16px Consolas,monospace}button{border:0;padding:11px 18px;background:#365ee8;border-radius:9px;color:white;font-size:14px;cursor:pointer;margin-top:15px}a{color:#365ee8;overflow-wrap:anywhere}.box{background:#f5f7fc;border:1px solid #e2e8f4;border-radius:10px;padding:15px;margin:17px 0}.code{font:19px Consolas,monospace;letter-spacing:1px;user-select:all;color:#233653;overflow-wrap:anywhere}.error{color:#be4e5b}.muted{font-size:12px}strong{color:#34455f}@media(max-width:650px){main{margin:16px;padding:24px}}
'''
LOGIN = '''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><title>Codex 工作台 · 远程访问</title><style>{{style}}</style></head><body><main><span class="tag">临时私有访问 · 登录后仅可查看</span><h1>打开 Codex 账号工作台</h1><p>请输入这次临时连接的访问码。访问码由工作台所在电脑显示，不是账号密码或邮箱验证码。</p>{% if error %}<p class="error" role="alert">{{error}}</p>{% endif %}<form action="/login" method="post"><input type="hidden" name="csrf" value="{{csrf}}"><label for="code">临时访问码</label><input id="code" name="code" type="password" autocomplete="off" required maxlength="100" autofocus><button>验证并打开工作台</button></form><div class="box muted">本入口只允许查看、搜索和筛选。不能远程启动登录、改资料、删除账号或导出登录凭据。当前临时连接到期或由本机关闭后失效。</div></main></body></html>'''
LOCAL = '''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>临时只读工作台</title><style>{{style}}</style></head><body><main><span class="tag">这页只在你的 Windows 本机可见</span><h1>打开临时只读工作台</h1><p>将下面的网址交给查看者，在对方浏览器里打开，再由你输入访问码。</p><div class="box"><strong>临时网址</strong><p>{% if url %}<a href="{{url}}" target="_blank" rel="noreferrer">{{url}}</a>{% else %}临时网址正在生成，请稍后刷新这页。{% endif %}</p><strong>本次访问码</strong><p class="code">{{code}}</p></div><p>有效至：<strong>{{expires}}</strong>（本机时间）。不要把访问码当成普通聊天内容公开。</p><p class="muted">只开放工作台查看和筛选，不传出密码、2FA 密钥或 Token。Windows 需要保持开机联网。本机执行任务的位置不会因远程查看而改变。</p><form action="/local/stop" method="post"><input name="csrf" type="hidden" value="{{stop_csrf}}"><button>关闭临时远程访问</button></form><p class="muted">关闭临时访问不会停止本机工作台，也不会删除账号。</p></main></body></html>'''

REMOTE_JS = '''"use strict";(()=>{
 const blocked=['open-import','hero-action','run-btn','verify-next-btn','stop-btn','delete-btn','save-edit','detail-edit','detail-action','verify-open','copy-btn','download-btn','import-only-btn','import-start-btn','preview-btn','copy-email-btn'];
 const message='远程查看模式：这里只能查看、搜索和筛选；登录任务仍在 Windows 本机，导出、资料修改和任务操作未开放。';
 const banner=document.createElement('div');banner.textContent=message;banner.style.cssText='padding:12px 20px;background:#fff4d9;color:#81601a;border-bottom:1px solid #eadcb8;font:13px/1.7 sans-serif;position:sticky;top:0;z-index:50';document.body.prepend(banner);
 const apply=()=>{for(const id of blocked){const node=document.getElementById(id);if(node){node.hidden=true;node.disabled=true;}}
  for(const node of document.querySelectorAll('.row-actions button:not(.icon-button)')){node.disabled=true;node.title='仅在 Windows 本机操作';}
  const localNote=document.querySelector('.privacy-note p');if(localNote)localNote.textContent='临时远程查看 · 不包含密码、长期密钥或 Token';};
 apply();new MutationObserver(apply).observe(document.getElementById('accounts-body'),{childList:true,subtree:true});
 const strip=()=>{for(const id of blocked){const node=document.getElementById(id);if(node){node.hidden=true;node.disabled=true;}}};
 document.addEventListener('click',(e)=>{if(e.target.closest('[id="detail-action"], [id="verify-open"], [id="save-edit"], [id="open-import"], [id="run-btn"], [id="delete-btn"], [id="download-btn"], [id="copy-btn"]')){e.preventDefault();e.stopImmediatePropagation();}},true);
 window.setInterval(strip,1500);
 const footer=document.querySelector('footer');if(footer){const out=document.createElement('form');out.method='post';out.action='/logout';const nonce=document.createElement('input');nonce.type='hidden';nonce.name='csrf';nonce.value=document.body.dataset.remoteCsrf||'';const b=document.createElement('button');b.textContent='退出远程查看';out.append(nonce,b);footer.append(out);}
})();'''


class AccessState:
    def __init__(self, *, clock=time.time, duration=7200, code=None):
        self.clock = clock
        self.expires = clock() + duration
        self.code = code or secrets.token_urlsafe(24)
        self.public_url = ''
        self.host = ''
        self.stop_csrf = secrets.token_urlsafe(32)
        self.failures = deque()
        self.lock = threading.RLock()
        self.stopping = threading.Event()

    def set_public(self, url):
        match = PUBLIC_PATTERN.fullmatch(url)
        if not match:
            raise ValueError('Unexpected tunnel hostname')
        with self.lock:
            if self.host:
                raise ValueError('Cannot change a live gateway hostname')
            self.public_url, self.host = url, match.group(1)

    def expired(self):
        return self.stopping.is_set() or self.clock() >= self.expires

    def rate_limited(self):
        with self.lock:
            while self.failures and self.failures[0] < self.clock() - 300:
                self.failures.popleft()
            return len(self.failures) >= 12

    def fail(self):
        with self.lock:
            self.failures.append(self.clock())


def fetch_upstream(path, query):
    # Fixed destination: no request-controlled host, cookies, auth or redirects.
    client = requests.Session()
    client.trust_env = False
    try:
        return client.get(UPSTREAM + path, params=query, timeout=12,
                          allow_redirects=False, headers={'Accept': 'application/json' if path.startswith('/api/') else '*/*'})
    finally:
        client.close()


def create_gateway(state, *, fetcher=fetch_upstream):
    app = Flask(__name__, static_folder=None)
    app.secret_key = secrets.token_bytes(48)
    app.config.update(MAX_CONTENT_LENGTH=4096, SESSION_COOKIE_NAME='__Host-codex_remote',
                      SESSION_COOKIE_SECURE=True, SESSION_COOKIE_HTTPONLY=True,
                      SESSION_COOKIE_SAMESITE='Strict', SESSION_COOKIE_PATH='/')

    def valid_csrf():
        value = session.get('login_csrf', '')
        candidate = request.form.get('csrf', '')
        return isinstance(value, str) and bool(value) and hmac.compare_digest(candidate, value)

    @app.before_request
    def boundary():
        host = request.host
        if host == f'127.0.0.1:{PORT}':
            if request.remote_addr != '127.0.0.1' or request.headers.get('CF-Connecting-IP') or request.headers.get('X-Forwarded-For'):
                return 'Local controller unavailable', 403
            if request.path not in ('/local', '/local/stop'):
                return 'Not found', 404
            if request.headers.get('Sec-Fetch-Site', '') not in ('', 'same-origin', 'none'):
                return 'Cross-site access rejected', 403
            if request.headers.get('Origin') not in (None, LOCAL_ORIGIN):
                return 'Cross-origin access rejected', 403
            return None
        if not state.host or host != state.host or request.remote_addr != '127.0.0.1':
            return 'Unknown gateway host', 400
        if request.path.startswith('/local'):
            return 'Local controller is not available remotely', 403
        if state.expired():
            return 'This temporary connection has expired.', 410
        if request.headers.get('X-Forwarded-Proto', '').lower() != 'https':
            return 'HTTPS is required.', 403
        if request.headers.get('Origin') not in (None, state.public_url):
            return 'Cross-origin access rejected', 403
        if request.method not in ('GET', 'HEAD') and request.headers.get('Origin') != state.public_url:
            return 'Same-origin request required', 403
        if request.headers.get('Sec-Fetch-Site', '') not in ('', 'same-origin', 'none'):
            return 'Cross-site access rejected', 403
        if request.headers.get('X-HTTP-Method-Override') or request.headers.get('X-Method-Override'):
            return 'Method override rejected', 400
        if request.path in ('/login', '/robots.txt'):
            return None
        if not session.get('authenticated') or session.get('bound_host') != state.host:
            if request.path.startswith('/api/'):
                return jsonify(ok=False, error='请先输入临时访问码'), 401
            return redirect('/login', code=303)
        if request.method not in ('GET', 'HEAD') and request.path != '/logout':
            return jsonify(ok=False, error='远程入口只开放查看；此操作必须在 Windows 本机完成'), 403

    @app.after_request
    def headers(response):
        response.headers['Cache-Control'] = 'no-store, private'
        response.headers['X-Robots-Tag'] = 'noindex, nofollow, noarchive, nosnippet'
        response.headers['Referrer-Policy'] = 'same-origin'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['X-Frame-Options'] = 'DENY'
        response.headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"
        return response

    @app.get('/robots.txt')
    def robots():
        return Response('User-agent: *\nDisallow: /\n', mimetype='text/plain')

    @app.route('/login', methods=['GET', 'POST'])
    def login():
        if request.method == 'POST':
            if not valid_csrf():
                return 'Login form expired; reload this page.', 403
            if state.rate_limited():
                return render_template_string(LOGIN, style=STYLE, csrf=session['login_csrf'], error='尝试次数过多，请 5 分钟后再试。'), 429
            candidate = request.form.get('code', '')
            if not hmac.compare_digest(candidate.encode('utf-8'), state.code.encode('utf-8')):
                state.fail()
                return render_template_string(LOGIN, style=STYLE, csrf=session['login_csrf'], error='访问码不正确，请检查本机面板中显示的完整访问码。'), 401
            session.clear()
            session.update(authenticated=True, bound_host=state.host,
                           login_csrf=secrets.token_urlsafe(24))
            return redirect('/', code=303)
        session.setdefault('login_csrf', secrets.token_urlsafe(24))
        return render_template_string(LOGIN, style=STYLE, csrf=session['login_csrf'], error='')

    @app.post('/logout')
    def logout():
        if not valid_csrf():
            return 'Invalid logout request', 403
        session.clear()
        return redirect('/login', code=303)

    @app.get('/local')
    def local():
        return render_template_string(LOCAL, style=STYLE, url=state.public_url,
                                      code=state.code, stop_csrf=state.stop_csrf,
                                      expires=time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(state.expires)))

    @app.post('/local/stop')
    def stop_local():
        if request.host != f'127.0.0.1:{PORT}' or request.headers.get('Origin') != LOCAL_ORIGIN:
            return 'Local stop requires same-origin browser', 403
        if not hmac.compare_digest(request.form.get('csrf', ''), state.stop_csrf):
            return 'Invalid controller request', 403
        state.stopping.set()
        return Response('<!doctype html><meta charset="utf-8"><h2>临时远程访问已关闭</h2><p>本机工作台和账号数据不受影响。</p>', mimetype='text/html')

    @app.get('/remote-mode.js')
    def remote_script():
        return Response(REMOTE_JS, mimetype='application/javascript')

    @app.route('/', defaults={'asset_path': ''}, methods=['GET', 'HEAD'])
    @app.route('/<path:asset_path>', methods=['GET', 'HEAD'])
    def proxy(asset_path):
        path = '/' + asset_path
        if path not in ('/', '/api/state', '/api/logs') and not (path.startswith('/static/') and path[8:] in ALLOWED_ASSETS):
            return jsonify(ok=False, error='这个功能未开放远程访问'), 403
        if path == '/api/logs':
            if set(request.args) - {'after', 'limit', 'recent', 'account_id'} or len(request.query_string) > 512:
                return 'Invalid log query', 400
        try:
            upstream = fetcher(path, request.args if path != '/' else {})
            if upstream.status_code != 200:
                return jsonify(ok=False, error='本机工作台当前无法返回这个页面'), 502
            if path == '/api/state':
                value = upstream.json()
                # Defense in depth: finite metadata allowlist, never backend secrets.
                fields = {'id', 'email', 'status', 'stage', 'error', 'error_code', 'has_totp',
                          'created_at', 'updated_at', 'plan_type', 'is_plus', 'is_team', 'exportable'}
                accounts = [{key: account[key] for key in fields if key in account}
                            for account in value.get('accounts', [])]
                return jsonify(ok=True, accounts=accounts, summary=value.get('summary', {}),
                               version=value.get('version', ''), running=value.get('running', False),
                               workers=value.get('workers', 3), mode=value.get('mode', 'background'),
                               task_ids=value.get('task_ids', []), active_ids=value.get('active_ids', []),
                               task_total=value.get('task_total', 0), task_finished=value.get('task_finished', 0),
                               formats=[], csrf_token='read-only-no-upstream-session', remote_read_only=True)
            if path == '/api/logs':
                value = upstream.json()
                fields = {'id', 'at', 'email', 'message'}
                return jsonify(ok=True, events=[{k: row[k] for k in fields if k in row} for row in value.get('events', [])], last_id=value.get('last_id', 0))
            if path == '/':
                nonce = session['login_csrf']
                body = upstream.text.replace('<body ', '<body data-remote-csrf="' + nonce + '" ', 1)
                body = body.replace('</body>', '<script src="/remote-mode.js" defer></script></body>')
                return Response(body, mimetype='text/html')
            return Response(upstream.content, mimetype='text/css' if path.endswith('.css') else 'application/javascript')
        except Exception:
            return jsonify(ok=False, error='无法连接 Windows 本机工作台，请稍后再试'), 502

    @app.errorhandler(405)
    def method_not_allowed(_):
        return jsonify(ok=False, error='远程入口只开放查看，不允许这个操作'), 403

    return app


def write_state(path, value):
    temp = path.with_suffix('.json.next')
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    os.replace(temp, path)


def run(duration, *, open_panel=True):
    root = RUNTIME / 'remote-view'
    private_directory(root)
    binary = RUNTIME / 'tools' / 'cloudflared.exe'
    if not binary.is_file():
        raise RuntimeError('Official cloudflared binary is not installed')
    # Refuse to publish an unhealthy target; never run the login queue here.
    upstream = requests.Session()
    upstream.trust_env = False
    health = upstream.get(UPSTREAM + '/api/health', timeout=8)
    health.raise_for_status()
    if health.json().get('service') != 'codex-batch-authorizer':
        raise RuntimeError('Unexpected local workbench')
    upstream.close()
    state = AccessState(duration=duration)
    app = create_gateway(state)
    logging.getLogger('werkzeug').setLevel(logging.ERROR)
    server = make_server('127.0.0.1', PORT, app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    stamp = time.strftime('%Y%m%d-%H%M%S')
    log = root / ('tunnel-' + stamp + '.log')
    child = None
    state_path = root / 'state.json'
    try:
        with log.open('xb') as output:
            child = subprocess.Popen([str(binary), 'tunnel', '--url', LOCAL_ORIGIN,
                '--protocol', 'http2', '--no-autoupdate'], stdout=output, stderr=output,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        found = None
        for _ in range(180):
            if child.poll() is not None:
                raise RuntimeError('Tunnel process exited; inspect local tunnel log')
            if log.exists():
                content = log.read_text(encoding='utf-8', errors='replace')
                found = re.search(r'https://[a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com', content)
                if found:
                    state.set_public(found.group(0))
                    break
            time.sleep(.5)
        if not found:
            raise RuntimeError('No tunnel URL was issued within 90 seconds')
        write_state(state_path, {'gateway_pid': os.getpid(), 'tunnel_pid': child.pid,
                    'url': state.public_url, 'expires': state.expires,
                    'local_panel': LOCAL_ORIGIN + '/local', 'status': 'running',
                    'mode': 'authenticated-read-only', 'log_path': str(log)})
        # Access code stays only in gateway memory and the same-origin local panel.
        if open_panel:
            webbrowser.open(LOCAL_ORIGIN + '/local')
        while not state.expired():
            if child.poll() is not None:
                break
            time.sleep(.5)
    finally:
        state.stopping.set()
        if child is not None and child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=3)
        write_state(state_path, {'status': 'closed', 'url': state.public_url,
                                'expired_at': time.time(), 'mode': 'authenticated-read-only'})
        server.shutdown()
        server.server_close()


def main():
    parser = argparse.ArgumentParser(description='Temporary authenticated read-only remote workspace')
    parser.add_argument('--duration', type=int, default=7200)
    parser.add_argument('--no-browser', action='store_true')
    args = parser.parse_args()
    if not 60 <= args.duration <= 7200:
        parser.error('duration must be between 60 seconds and two hours')
    run(args.duration, open_panel=not args.no_browser)


if __name__ == '__main__':
    main()
