"""Loopback-only batch OAuth UI. Real credentials stay in an encrypted private runtime."""
from __future__ import annotations

import argparse
from collections import Counter
import hmac
import io
from pathlib import Path
import secrets
import subprocess
import re
import threading

from flask import Flask, jsonify, redirect, render_template, request, send_file, session

from batch import BatchManager
from account_import import extract_import_text
from network_settings import get_system_proxy
from portable_paths import default_runtime_root
from security import DpapiCipher, local_keys, private_directory
from store import AccountStore, STATUSES, parse_accounts

SOURCE_ROOT = Path(__file__).resolve().parent
RUNTIME_ROOT = default_runtime_root()
from release_info import APP_VERSION, SERVICE, REQUIRED_CAPABILITIES


def create_app(runtime_root=None, *, cipher=None, keys=None, authorizer=None, web_checker=None):
    root = Path(runtime_root or RUNTIME_ROOT)
    private_root = root / 'private'
    private_directory(private_root)
    cipher = cipher or DpapiCipher()
    keys = keys or local_keys(private_root, cipher)
    store = AccountStore(private_root / 'accounts.sqlite3', cipher)
    manager = BatchManager(store, authorizer, get_system_proxy())
    from web_checks import WebCheckManager
    web_manager = WebCheckManager(store, checker=web_checker, proxy_url=get_system_proxy())
    from manual_windows import ManualWindowManager
    manual_window_manager = ManualWindowManager(store, proxy_url=get_system_proxy(), max_windows=8, timeout_seconds=1200)
    dispatch_lock = threading.RLock()
    app = Flask(__name__, template_folder=str(SOURCE_ROOT / 'templates'), static_folder=str(SOURCE_ROOT / 'static'))
    app.secret_key = keys['session_secret']
    app.config.update(MAX_CONTENT_LENGTH=3_000_000, SESSION_COOKIE_HTTPONLY=True,
                      SESSION_COOKIE_SAMESITE='Strict', SESSION_COOKIE_NAME='codex_batch_session')
    app.extensions['account_store'] = store
    app.extensions['batch_manager'] = manager
    app.extensions['web_check_manager'] = web_manager
    app.extensions['manual_window_manager'] = manual_window_manager
    def display_accounts():
        from exporters import plan_metadata
        accounts = store.list_accounts()
        for account in accounts:
            metadata = {'plan_type': 'unknown', 'is_plus': False, 'is_team': False,
                        'is_paid': False, 'is_free': False, 'is_exportable': False,
                        'export_reason': 'not_success'}
            if account['status'] == 'success':
                try:
                    metadata = plan_metadata(store.private_account(account['id']))
                except Exception:
                    # Do not leak decrypt/parser errors or treat unknown data as paid.
                    pass
            from verification_history import previous_verification
            history = previous_verification(account, store)
            if history:
                account['verification_history'] = history
            account['plan_type'] = metadata['plan_type']
            account['plan_label'] = metadata.get('plan_label', '尚未获取套餐')
            account['plan_raw'] = metadata.get('plan_raw', [])
            account['plan_group'] = metadata.get('plan_group', '其他')
            account['plan_source'] = metadata.get('source', 'not_available')
            account['plan_conflict'] = bool(metadata.get('plan_conflict'))
            account['is_plus'] = bool(metadata.get('is_plus'))
            account['is_team'] = bool(metadata.get('is_team'))
            account['is_free'] = bool(metadata.get('is_free'))
            account['export_reason'] = metadata.get('export_reason', 'unknown')
            # User-selected policy: only an explicit Free/trial claim is excluded.
            # A successful non-Free account with a newer/unknown paid claim stays
            # exportable; its UI reason remains visible instead of being mislabeled Plus.
            account['exportable'] = account['status'] == 'success' and bool(metadata.get('is_exportable'))
        return accounts

    def json_body():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            raise ValueError('请求应为 JSON 对象')
        return data

    @app.before_request
    def enforce_local_session():
        # Direct local entry is intentional. Keep loopback, DNS-rebinding and
        # cross-site protections; this mode must never be exposed remotely.
        if request.remote_addr not in ('127.0.0.1', '::1'):
            return jsonify(ok=False, error='仅允许本机访问'), 403
        if request.host.split(':')[0].lower() not in ('127.0.0.1', 'localhost'):
            return jsonify(ok=False, error='仅允许本机地址访问'), 400
        if request.headers.get('Sec-Fetch-Site', '') not in ('', 'same-origin', 'none'):
            return jsonify(ok=False, error='已拒绝跨站访问'), 403
        origin = request.headers.get('Origin')
        if origin and origin != request.host_url.rstrip('/'):
            return jsonify(ok=False, error='已拒绝跨站请求'), 403
        if request.endpoint in ('static', 'health'):
            return None
        if request.method in ('POST', 'PUT', 'PATCH', 'DELETE'):
            expected_csrf = session.get('csrf')
            if not expected_csrf or not hmac.compare_digest(request.headers.get('X-CSRF-Token', ''), expected_csrf):
                return jsonify(ok=False, error='请求校验失败，请刷新页面'), 403
        # The session and anti-CSRF token are generated automatically, not typed
        # by the user and not copied onto the clipboard.
        if not session.get('csrf'):
            session['csrf'] = secrets.token_urlsafe(24)
        session['authorized'] = True

    @app.after_request
    def private_responses(response):
        response.headers['Cache-Control'] = 'no-store'
        # no-referrer can turn a normal browser form POST's Origin into "null".
        # Keep same-origin CSRF checks functional without leaking referrers off-site.
        response.headers['Referrer-Policy'] = 'same-origin'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['X-Frame-Options'] = 'DENY'
        response.headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'"
        return response

    @app.get('/login')
    def login():
        # Old bookmarks and tabs should just reach the workbench.
        return redirect('/')

    @app.get('/api/health')
    def health():
        return jsonify(ok=True, service=SERVICE, version=APP_VERSION,
                       capabilities=list(REQUIRED_CAPABILITIES))

    @app.get('/')
    def index():
        return render_template('index.html', app_version=APP_VERSION)

    @app.get('/api/state')
    def state():
        from exporters import FORMATS
        # Never hold the queue lock during SQLite reads or DPAPI decoding:
        # UI polling must not block cancellation, worker completion or start.
        before = manager.snapshot()
        accounts = display_accounts()
        queue_state = manager.snapshot()
        if (before.get('task_ids') != queue_state.get('task_ids')
                or (before.get('running') and not queue_state.get('running'))):
            # Finish writes precede the final queue callback. Reload once if
            # that callback crossed this read, avoiding stale running rows.
            accounts = display_accounts()
            queue_state = manager.snapshot()
        counts = Counter(a['status'] for a in accounts)
        summary = {key: counts[key] for key in STATUSES}
        summary['total'] = len(accounts)
        summary['deactivated'] = sum(a.get('error_code') == 'account_deactivated' for a in accounts)
        summary['plus_ready'] = sum(a['exportable'] and a['is_plus'] for a in accounts)
        summary['team_ready'] = sum(a['exportable'] and a['is_team'] for a in accounts)
        summary['paid_ready'] = sum(a['exportable'] for a in accounts)
        summary['free_authorized'] = sum(a['status'] == 'success' and a['plan_type'] == 'free' for a in accounts)
        summary['business_prolite_excluded'] = sum(a['status'] == 'success' and a['export_reason'] == 'excluded_business_prolite' for a in accounts)
        return jsonify(ok=True, accounts=accounts, summary=summary, csrf_token=session['csrf'],
                       formats=FORMATS, version=APP_VERSION, concurrency_default='auto',
                       web_checks=web_manager.results(), web_queue=web_manager.snapshot(),
                       manual_windows=manual_window_manager.snapshot(), **queue_state)

    @app.post('/api/import')
    def import_accounts():
        data = json_body()
        records, errors = parse_accounts(data.get('text', ''))
        return import_parsed(records, errors,
                             reauth_all=bool(data.get('reauth_all')),
                             clear_unlisted=bool(data.get('clear_unlisted')))

    def import_parsed(records, errors, source_name=None, reauth_all=False, clear_unlisted=False):
        with manager.lock:
            if manager.snapshot()['running']:
                raise ValueError('当前已有授权队列运行中，请先停止或等待完成后再重新导入')
            if reauth_all:
                imported, skipped, imported_ids, created, updated = store.reimport_accounts(
                    records, clear_unlisted=clear_unlisted)
            else:
                before = {row['id'] for row in store.list_accounts()}
                imported, skipped = store.import_accounts(records)
                imported_ids = [row['id'] for row in store.list_accounts() if row['id'] not in before]
        if reauth_all:
            store.add_event('', f'全新重导 {imported} 个账号（新增 {created}、覆盖重置 {updated}），全部置为待重新授权')
        else:
            store.add_event('', f'导入 {imported} 个账号，跳过重复 {skipped} 个；未自动启动授权')
        return jsonify(ok=True, imported=imported, skipped=skipped, errors=errors,
                       detected=len(records), imported_ids=imported_ids, source_name=source_name,
                       reauth_all=bool(reauth_all))

    def uploaded_records():
        upload = request.files.get('file')
        if upload is None or not upload.filename:
            raise ValueError('请选择 DOCX、TXT、CSV 或 JSON 账号文件')
        filename = str(upload.filename).replace('\\', '/').rsplit('/', 1)[-1]
        text = extract_import_text(filename, upload.stream.read(2_000_001))
        records, errors = parse_accounts(text)
        return records, errors, re.sub(r'[\x00-\x1f\x7f]', '', filename)[:150]

    @app.post('/api/import-preview')
    def preview_import():
        if request.mimetype == 'multipart/form-data':
            records, errors, source_name = uploaded_records()
        else:
            records, errors = parse_accounts(json_body().get('text', ''))
            source_name = None
        existing = {row['email'].casefold() for row in store.list_accounts()}
        seen, rows, duplicates = set(), [], 0
        for record in records:
            email = record['email'].casefold()
            duplicate = email in existing or email in seen
            duplicates += int(duplicate)
            rows.append({'email': record['email'], 'has_totp': bool(record['totp_secret']),
                         'duplicate': duplicate})
            if record.get('mail_code_url'):
                rows[-1]['has_mail_code'] = True
            seen.add(email)
        # Return display-only fields. Never return parsed passwords or TOTP seeds.
        return jsonify(ok=True, detected=len(rows), new_count=len(rows)-duplicates,
                       duplicates=duplicates, errors=errors, rows=rows, source_name=source_name)

    @app.post('/api/import-file')
    def import_file():
        records, errors, source_name = uploaded_records()
        form = request.form
        reauth_all = str(form.get('reauth_all', '')).lower() in ('1', 'true', 'yes')
        clear_unlisted = str(form.get('clear_unlisted', '')).lower() in ('1', 'true', 'yes')
        return import_parsed(records, errors, source_name, reauth_all=reauth_all, clear_unlisted=clear_unlisted)

    @app.post('/api/account/update')
    def update_account():
        data = json_body()
        account_id = data.get('id')
        if not isinstance(account_id, str) or not account_id:
            raise ValueError('请选择需要修正的账号')
        with manager.lock:
            if manager.snapshot()['running']:
                raise ValueError('请先等待当前任务结束或停止任务，再修正账号资料')
            web_state = web_manager.snapshot()
            if web_state['running'] and account_id in web_state.get('task_ids', []):
                raise ValueError('此账号正在做网页版检查，请先等待检查完成再修正资料')
            store.correct_account(account_id, password=data.get('password'),
                                  totp_secret=data.get('totp_secret'))
        return jsonify(ok=True, message='资料已安全保存，账号已回到待处理；没有自动登录')

    @app.post('/api/manual/open')
    def open_manual_window():
        data = json_body()
        account_id = data.get('id')
        if not isinstance(account_id, str) or not account_id:
            raise ValueError('请选择需要打开验证窗口的账号')
        account_row = next((r for r in store.list_accounts() if r['id'] == account_id), None)
        if account_row is None:
            raise ValueError('账号不存在，请刷新列表')
        if account_row['status'] == 'success':
            return jsonify(ok=True, reused=False, already_success=True,
                           message='此账号 Codex 授权已经成功并保存，无需重复验证，可直接导出。')
        queue_now = manager.snapshot()
        if queue_now.get('running') and account_id in (queue_now.get('active_ids') or []):
            raise ValueError('这个账号正在批量队列里自动登录中，等它这一轮跑完再单独开窗口；其他未在跑的账号现在可以直接开窗口。')
        result = manual_window_manager.open(account_id)
        return jsonify(**result)

    @app.post('/api/manual/close')
    def close_manual_window():
        result = manual_window_manager.close(json_body().get('id'))
        return jsonify(**result)

    @app.post('/api/run')
    def run():
        data = json_body()
        mode = data.get('mode', 'background')
        requested = data.get('ids')
        if requested is not None and (not isinstance(requested, list) or any(not isinstance(ident, str) for ident in requested)):
            raise ValueError('账号选择格式错误')
        with dispatch_lock:
            web_state = web_manager.snapshot()
            if web_state['running']:
                if requested is None or not isinstance(requested, list) or set(requested) & set(web_state.get('task_ids', [])):
                    raise ValueError('所选账号正在检查网页版；请等待完成，或选择其他账号')
            count = manager.start(data.get('ids'), data.get('workers', 1 if mode == 'visible' else 'auto'), mode=mode, force=bool(data.get('force')))
        label = '后台授权队列（不弹出浏览器窗口）' if mode == 'background' else '所选账号的可见授权窗口'
        concurrency = manager.snapshot()
        return jsonify(ok=True, count=count, workers=concurrency['workers'],
                       worker_mode=concurrency.get('worker_mode', 'manual'),
                       message=f"已加入 {count} 个账号，使用{label}，本轮 {concurrency['workers']} 路（最多 20 路）")

    @app.post('/api/stop')
    def stop():
        json_body()
        manager.stop()
        web_manager.stop()
        return jsonify(ok=True, message='已请求停止，正在关闭本次授权窗口；已成功结果保留')

    @app.post('/api/web/run')
    def run_web_checks():
        data = json_body()
        ids = data.get('ids')
        if ids is not None and (not isinstance(ids, list) or any(not isinstance(ident, str) for ident in ids)):
            raise ValueError('账号选择格式错误')
        with dispatch_lock:
            oauth_state = manager.snapshot()
            if oauth_state['running']:
                if ids is None or not isinstance(ids, list) or set(ids) & set(oauth_state.get('task_ids', [])):
                    raise ValueError('所选账号正在处理 Codex 登录；请等待或选择其他账号做网页检查')
            count = web_manager.start(data.get('ids'), data.get('workers', 'auto'))
        concurrency = web_manager.snapshot()
        return jsonify(ok=True, count=count, workers=concurrency['workers'],
                       worker_mode=concurrency.get('worker_mode', 'manual'),
                       message=f"已开始 {count} 个账号的 ChatGPT 网页登录检查，本轮 {concurrency['workers']} 路（最多 20 路）；结果与 Codex 授权分开保存")

    @app.post('/api/web/stop')
    def stop_web_checks():
        json_body()
        web_manager.stop()
        return jsonify(ok=True, message='已停止网页检查队列；已取得的结果和原有 Codex 授权保留')

    @app.post('/api/web/open')
    def open_web_login():
        data = json_body()
        account_id = data.get('id')
        if not isinstance(account_id, str) or not account_id.strip():
            raise ValueError('请选择需要继续网页登录的账号')
        with dispatch_lock:
            oauth_state = manager.snapshot()
            if oauth_state['running'] and account_id in oauth_state.get('task_ids', []):
                raise ValueError('这个账号正在进行 Codex 授权；请等待结束后再继续网页登录')
            result = web_manager.open_account(account_id)
        return jsonify(ok=True, count=1, **result,
                       message='已打开此账号的官方网页登录窗口；有邮箱收码链接会继续自动收码，浏览器验证请按官网窗口完成。只有核对网页会话邮箱后才会显示网页可登录。')

    @app.post('/api/web/show')
    def show_web_login():
        account_id = json_body().get('id')
        if not isinstance(account_id, str) or not account_id.strip():
            raise ValueError('请选择需要查看的网页登录窗口')
        if not web_manager.show_account(account_id):
            raise ValueError('此账号的网页登录窗口已关闭，请点继续网页登录重新打开')
        return jsonify(ok=True, message='已请求显示此账号的官方网页登录窗口')

    @app.post('/api/web/close')
    def close_web_login():
        account_id = json_body().get('id')
        if not isinstance(account_id, str) or not account_id.strip():
            raise ValueError('请选择需要关闭的网页登录窗口')
        if not web_manager.close_account(account_id):
            raise ValueError('此账号没有正在打开的网页登录窗口')
        return jsonify(ok=True, message='已请求关闭此账号的网页登录窗口；原有 Codex 授权不变')

    @app.post('/api/delete')
    def delete():
        ids = json_body().get('ids')
        if not isinstance(ids, list) or len(ids) > 500 or any(not isinstance(v, str) for v in ids):
            raise ValueError('请选择需要删除的账号')
        if manager.snapshot()['running']:
            raise ValueError('请先停止授权队列，再删除账号')
        if web_manager.snapshot()['running']:
            raise ValueError('请先停止网页检查队列，再删除账号')
        return jsonify(ok=True, deleted=store.delete_accounts(ids))

    @app.get('/api/export')
    def export():
        from exporters import export_records
        format_id = request.args.get('format', 'cockpit')
        selected = set(filter(None, request.args.get('ids', '').split(',')))
        rows = [a for a in display_accounts() if a['exportable'] and (not selected or a['id'] in selected)]
        if not rows:
            raise ValueError('没有符合导出规则的成功账号；Business ProLite、Free/免费/试用均已排除')
        records = [store.private_account(row['id']) for row in rows]
        body, filename, mimetype = export_records(records, format_id)
        response = send_file(io.BytesIO(body), mimetype=mimetype, as_attachment=True,
                             download_name=filename, max_age=0)
        response.headers['X-Exported-Accounts'] = str(len(rows))
        response.headers['X-Plan-Policy'] = 'exclude-business-prolite-and-free'
        return response

    @app.get('/api/logs')
    def logs():
        try:
            after = max(0, int(request.args.get('after', '0')))
            limit = int(request.args.get('limit', '200'))
            if not 1 <= limit <= 200:
                raise ValueError()
        except ValueError:
            raise ValueError('日志游标和条数应为有效整数，条数范围 1–200') from None
        email = None
        account_id = request.args.get('account_id')
        if account_id:
            account = next((row for row in store.list_accounts() if row['id'] == account_id), None)
            if account is None:
                raise ValueError('账号不存在，请刷新列表')
            email = account['email']
        events = store.events(after, limit=limit, recent=request.args.get('recent') == '1', email=email)
        return jsonify(ok=True, events=events, last_id=events[-1]['id'] if events else after)

    @app.errorhandler(ValueError)
    def bad_request(error):
        from security import safe_message
        return jsonify(ok=False, error=safe_message(error)), 400

    @app.errorhandler(413)
    def too_large(_error):
        return jsonify(ok=False, error='上传请求过大；账号文件不能超过 2 MB'), 413

    @app.errorhandler(Exception)
    def unexpected(error):
        from werkzeug.exceptions import HTTPException
        if isinstance(error, HTTPException):
            return jsonify(ok=False, error='请求的资源不存在或方法不支持'), error.code
        # Do not serialize arbitrary exceptions: network libraries can embed tokens/URLs.
        return jsonify(ok=False, error='本机操作未完成；请检查运行状态，凭据未写入错误日志'), 500

    return app


def copy_local_login(runtime_root):
    # Backward-compatible CLI: do not unexpectedly replace the user's clipboard.
    print('No login code is required. Open http://127.0.0.1:8765/ directly.')


def main():
    parser = argparse.ArgumentParser(description='Local Codex batch OAuth authorizer')
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--runtime-root', default=str(RUNTIME_ROOT))
    parser.add_argument('--copy-login', action='store_true')
    args = parser.parse_args()
    if args.copy_login:
        copy_local_login(args.runtime_root)
        return
    if not 1024 <= args.port <= 65535:
        parser.error('port must be between 1024 and 65535')
    app = create_app(args.runtime_root)
    app.run(host='127.0.0.1', port=args.port, debug=False, threaded=True, use_reloader=False)


if __name__ == '__main__':
    main()


