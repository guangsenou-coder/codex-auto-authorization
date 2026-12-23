"""Concurrent ChatGPT website diagnostics, independent of saved Codex OAuth results.

Only finite, public observations are persisted.  Browser sessions, passwords,
TOTP secrets and tokens are never returned by this module.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import threading

from concurrency_policy import MAX_WORKERS, resolve_workers, validate_worker_request


MESSAGES = {
    'queued': '等待网页版登录检查',
    'running': '正在检查官方 ChatGPT 网页登录',
    'login_success': '已确认此账号登录 ChatGPT 网页版',
    'email_otp_required': '网页版仍需邮箱验证码，尚未确认登录成功',
    'browser_verification_required': '网页版需要官方浏览器或人机验证，尚未确认登录成功',
    'account_deactivated': '官方网页版明确提示账号已删除或停用',
    'invalid_password': '网页版提示密码不正确；不等于账号停用',
    'totp_rejected': '网页版拒绝验证器码；不等于账号停用',
    'sms_otp_required': '网页版需要短信验证码，尚未确认登录成功',
    'sso_required': '网页版需要第三方登录，尚未确认登录成功',
    'timeout': '网页版检查超时，状态未确认；不等于账号停用',
    'network_error': '网页版网络异常，状态未确认；不等于账号停用',
    'browser_failed': '网页版浏览器检查未完成，状态未确认',
    'unrecognized': '网页版登录身份或页面未能确认，不能标为成功或停用',
    'identity_mismatch': '网页版返回的登录账号不一致，未计为成功',
    'cancelled': '网页版检查已中断，可再次检查；不代表账号停用',
}
FINAL_STATUSES = frozenset(MESSAGES) - {'queued', 'running'}
MANUAL_STATUSES = frozenset(('email_otp_required', 'sms_otp_required',
                             'sso_required', 'browser_verification_required'))
PLAN_TYPES = frozenset(('plus', 'pro', 'team', 'business', 'enterprise', 'edu', 'go',
                        'free', 'trial', 'unknown'))
STAGE_MESSAGES = {
    'homepage': '正在加载 ChatGPT 网页',
    'login_entry': '正在进入网页登录',
    'email_entry': '正在填写网页登录邮箱',
    'email_submitted': '已提交邮箱，等待官方登录页',
    'password_entry': '正在填写官网密码',
    'password_choice': '优先选择官网密码登录方式',
    'password_submitted': '已提交密码，等待下一步',
    'authenticator_choice': '优先选择身份验证器方式',
    'totp_entry': '正在填写身份验证器动态码',
    'totp_submitted': '已提交身份验证器动态码',
    'email_otp_required': '官方网页要求邮箱验证码',
    'email_code_fetch': '正在读取本账号的新邮箱验证码',
    'email_code_submitted': '已提交邮箱验证码，等待官网登录结果',
    'browser_verification_required': '官方网页要求浏览器或人机验证',
    'redirect': '正在等待官方登录跳转',
    'identity_check': '正在核对网页会话邮箱',
    'logged_in': '网页身份已核对一致',
}


def _stamp():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


class WebCheckManager:
    """One bounded background generation; never modifies account/OAuth columns."""

    def __init__(self, store, checker=None, proxy_url=None):
        self.store, self.checker, self.proxy_url = store, checker, proxy_url
        self.lock = threading.RLock()
        self.cancel_event = threading.Event()
        self.running, self.workers = False, 1
        self.worker_mode = 'auto'
        self._generation = 0
        self._preparing = self._stop_cleanup = False
        self._task_ids, self._missing, self._futures = [], set(), {}
        self._account_locks = {}
        self._pool = None
        self.mode = 'background'
        self._visible_controls = {}
        self.queue_error = ''
        with self.store.connect() as db:
            db.execute('''CREATE TABLE IF NOT EXISTS web_checks (
                account_id TEXT PRIMARY KEY, status TEXT NOT NULL,
                message TEXT NOT NULL, plan_type TEXT NOT NULL DEFAULT 'unknown',
                identity_verified INTEGER NOT NULL DEFAULT 0,
                checked_email TEXT NOT NULL DEFAULT '', checked_at TEXT NOT NULL)''')
            columns = {row['name'] for row in db.execute('PRAGMA table_info(web_checks)')}
            if 'stage' not in columns:
                db.execute("ALTER TABLE web_checks ADD COLUMN stage TEXT NOT NULL DEFAULT ''")
            db.execute('''UPDATE web_checks SET status='cancelled', message=?,
                identity_verified=0, checked_email='', checked_at=?
                WHERE status IN ('queued','running')''', (MESSAGES['cancelled'], _stamp()))

    def _write_many(self, ids, status):
        if not ids:
            return
        stamp = _stamp()
        with self.store.connect() as db:
            db.executemany('''INSERT INTO web_checks
                (account_id,status,message,plan_type,identity_verified,checked_email,checked_at)
                VALUES (?,?,?,'unknown',0,'',?) ON CONFLICT(account_id) DO UPDATE SET
                status=excluded.status,message=excluded.message,plan_type='unknown',
                identity_verified=0,checked_email='',checked_at=excluded.checked_at,stage='' ''',
                [(ident, status, MESSAGES[status], stamp) for ident in ids])

    def _write_result(self, ident, result):
        with self.store.connect() as db:
            db.execute('''INSERT INTO web_checks
                (account_id,status,message,plan_type,identity_verified,checked_email,checked_at,stage)
                VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET
                status=excluded.status,message=excluded.message,plan_type=excluded.plan_type,
                identity_verified=excluded.identity_verified,checked_email=excluded.checked_email,
                checked_at=excluded.checked_at,stage=excluded.stage''',
                (ident, result['status'], result['message'], result['plan_type'],
                 int(result['identity_verified']), result['checked_email'], result['checked_at'], result.get('stage', '')))

    def _write_progress(self, ident, stage):
        if stage not in STAGE_MESSAGES:
            return
        with self.store.connect() as db:
            db.execute("UPDATE web_checks SET message=?,stage=?,checked_at=? WHERE account_id=? AND status='running'",
                       (STAGE_MESSAGES[stage], stage, _stamp(), ident))

    def results(self):
        with self.store.connect() as db:
            rows = db.execute('''SELECT w.* FROM web_checks w
                JOIN accounts a ON a.id=w.account_id''').fetchall()
        result = {}
        for row in rows:
            item = dict(row)
            ident = item.pop('account_id')
            item['identity_verified'] = bool(item['identity_verified'])
            with self.lock:
                control = self._visible_controls.get(ident)
                item['window_open'] = bool(control and control.get('_window_ready')
                                           and not control['close_event'].is_set())
            result[ident] = item
        return result

    @staticmethod
    def _public_result(value, expected_email, cancelled=False):
        value = value if isinstance(value, dict) else {}
        raw_status = value.get('status')
        status = raw_status if isinstance(raw_status, str) and raw_status in FINAL_STATUSES else 'unrecognized'
        if cancelled and status not in MANUAL_STATUSES:
            status = 'cancelled'
        email = value.get('checked_email')
        matches = isinstance(email, str) and email.strip().casefold() == expected_email.strip().casefold()
        verified = value.get('identity_verified') is True and matches
        if status == 'login_success' and not verified:
            status = 'identity_mismatch' if isinstance(email, str) and email.strip() and not matches else 'unrecognized'
        # Plan claims without a verified account identity must not be displayed.
        plan = value.get('plan_type', 'unknown')
        if not isinstance(plan, str) or plan not in PLAN_TYPES or status != 'login_success':
            plan = 'unknown'
        verified = status == 'login_success' and verified
        stage = value.get('stage', value.get('diagnostic_stage', ''))
        stage = stage if isinstance(stage, str) and stage in STAGE_MESSAGES else ''
        message = MESSAGES[status]
        if cancelled and status in MANUAL_STATUSES:
            message = '本轮已停止；' + message
        if status in ('timeout', 'unrecognized') and stage:
            message += '（最后步骤：' + STAGE_MESSAGES[stage] + '）'
        return {'status': status, 'message': message, 'plan_type': plan, 'stage': stage,
                'identity_verified': verified,
                'checked_email': expected_email.strip().casefold() if verified else '',
                'checked_at': _stamp()}

    def start(self, ids=None, workers='auto'):
        return self._start(ids, workers, visible=False)

    def open_account(self, account_id):
        """Open or reveal this account's isolated official website window.

        Visible login is deliberately user-initiated. It never changes the
        ordinary background batch's options or silently stops another batch.
        """
        if not isinstance(account_id, str) or not account_id.strip():
            raise ValueError('请选择需要打开网页版的账号')
        count = self._start([account_id], 1, visible=True)
        return {'opened': count == 1, 'existing': count == 0,
                'account_id': account_id}

    def show_account(self, account_id):
        if not isinstance(account_id, str) or not account_id.strip():
            return False
        with self.lock:
            control = self._visible_controls.get(account_id)
            if not control or control['close_event'].is_set():
                return False
            control['show_event'].set()
            return True

    def close_account(self, account_id):
        if not isinstance(account_id, str) or not account_id.strip():
            return False
        with self.lock:
            control = self._visible_controls.get(account_id)
            if not control:
                return False
            control['close_event'].set()
            return True

    def _start(self, ids=None, workers='auto', *, visible=False):
        worker_mode = validate_worker_request(workers)
        if ids is not None and (not isinstance(ids, list) or
                any(not isinstance(ident, str) or not ident.strip() for ident in ids)):
            raise ValueError('账号选择格式错误')
        if ids is not None and len(ids) != len(set(ids)):
            raise ValueError('账号选择包含重复项')
        if ids == []:
            raise ValueError('没有选择需要检查的账号')
        with self.lock:
            if self.running:
                if visible and self.mode == 'visible' and len(ids) == 1:
                    control = self._visible_controls.get(ids[0])
                    if control and not control['close_event'].is_set():
                        control['show_event'].set()
                        return 0
                raise ValueError('网页版检查正在运行，请先停止或等待完成')
            self._generation += 1
            generation = self._generation
            cancel = self.cancel_event = threading.Event()
            self.running, self.workers = True, (1 if worker_mode == 'auto' else workers)
            self.worker_mode = worker_mode
            self._preparing, self._stop_cleanup = True, False
            self._task_ids, self._missing, self._futures = [], set(), {}
            self._pool, self.queue_error = None, ''
            self.mode = 'visible' if visible else 'background'
            self._visible_controls = {}
            if visible:
                self._visible_controls[ids[0]] = {
                    'show_event': threading.Event(), 'close_event': threading.Event(),
                    'retain_seconds': 600, '_window_ready': False,
                    '_manual_status': '', '_generation': generation,
                }
        rows = []
        try:
            accounts = self.store.list_accounts()
            by_id = {a['id']: a for a in accounts}
            if ids is not None:
                if any(ident not in by_id for ident in ids):
                    raise ValueError('选择中有不存在的账号，请刷新后重试')
                rows = [by_id[ident] for ident in ids]
            else:
                rows = [a for a in accounts if a['status'] != 'success'
                        and a['status'] != 'running'
                        and a.get('error_code') != 'account_deactivated']
            if not rows:
                raise ValueError('没有符合条件的网页版待检查账号')
            effective_workers = resolve_workers(workers, len(rows))
            with self.lock:
                self.workers = effective_workers
                self._task_ids = [row['id'] for row in rows]
            self._write_many(self._task_ids, 'queued')
            if rows and not cancel.is_set():
                pool = ThreadPoolExecutor(max_workers=effective_workers, thread_name_prefix='chatgpt-web')
                with self.lock:
                    self._pool = pool
                for row in rows:
                    if cancel.is_set():
                        break
                    control = self._visible_controls.get(row['id']) if visible else None
                    future = pool.submit(self._run_one, row['id'], cancel, control)
                    with self.lock:
                        self._futures[row['id']] = future
                    future.add_done_callback(lambda done, g=generation: self._finished(g))
            return len(rows)
        except Exception:
            cancel.set()
            with self.lock:
                futures = list(self._futures.items())
            self._cancel_pending(generation, futures)
            raise
        finally:
            with self.lock:
                missing = [row['id'] for row in rows if row['id'] not in self._futures]
            if missing:
                try:
                    self._write_many(missing, 'cancelled')
                finally:
                    with self.lock:
                        self._missing.update(missing)
                        for ident in missing:
                            self._visible_controls.pop(ident, None)
            with self.lock:
                self._preparing = False
                pool = self._settle_locked()
            if pool:
                pool.shutdown(wait=False)

    def _run_one(self, ident, cancel, visible_control=None):
        with self.lock:
            per_account = self._account_locks.setdefault(ident, threading.Lock())
        with per_account:
            if cancel.is_set():
                self._write_many([ident], 'cancelled')
                with self.lock:
                    self._visible_controls.pop(ident, None)
                return
            account = None
            terminal = None
            try:
                stored = self.store.private_account(ident)
                # Website inspection performs a fresh normal login, never reuses
                # or injects the account's saved Codex OAuth tokens.
                account = {key: stored.get(key, '')
                           for key in ('id', 'email', 'password', 'totp_secret')}
                if stored.get('mail_code_url'):
                    account['mail_code_url'] = stored['mail_code_url']
                self._write_many([ident], 'running')
                checker = self.checker
                if checker is None:
                    from web_login import check_web_account
                    checker = check_web_account

                last_stage = ''
                def on_status(status, message=''):
                    nonlocal last_stage
                    # Arbitrary browser/page strings may contain private data.
                    # Persist only known public stage messages, never that text.
                    if cancel.is_set() or terminal is not None:
                        return
                    if visible_control is not None:
                        if status == 'web_manual':
                            if message == '':
                                visible_control['_manual_status'] = ''
                                self._write_many([ident], 'running')
                            elif message in ('email_otp_required', 'browser_verification_required',
                                             'sms_otp_required', 'sso_required'):
                                visible_control['_window_ready'] = True
                                if visible_control['_manual_status'] != message:
                                    visible_control['_manual_status'] = message
                                    manual = self._public_result({'status': message, 'stage': message}, account['email'])
                                    manual['message'] = '窗口已打开，等待完成官方验证；' + MESSAGES[message]
                                    self._write_result(ident, manual)
                            return
                        if status == 'web_stage' and message in STAGE_MESSAGES:
                            if message != 'homepage':
                                visible_control['_window_ready'] = True
                            # A repeated observation of the same official
                            # challenge is not progress. Preserve its waiting
                            # state instead of flickering running/manual on
                            # every poll. Only a real later-stage transition
                            # (or an explicit web_manual clear) resumes work.
                            if visible_control['_manual_status'] and message == visible_control['_manual_status']:
                                return
                            if visible_control['_manual_status']:
                                visible_control['_manual_status'] = ''
                                self._write_many([ident], 'running')
                    if status == 'web_stage' and message in STAGE_MESSAGES and message != last_stage:
                        last_stage = message
                        self._write_progress(ident, message)

                options = {'timeout_seconds': 120, 'proxy_url': self.proxy_url,
                           'background_window': visible_control is None}
                if visible_control is not None:
                    def on_terminal(value):
                        nonlocal terminal
                        terminal = self._public_result(value, account['email'])
                        visible_control['_window_ready'] = True
                        self._write_result(ident, terminal)
                    visible_control['on_terminal'] = on_terminal
                    options.update(manual_wait=True, manual_timeout_seconds=600,
                                   controls=visible_control)
                value = checker(account, on_status, cancel, **options)
                if isinstance(value, dict) and not value.get('stage') and last_stage:
                    value = {**value, 'stage': last_stage}
                # Compatibility with an interrupted checker: retain only its
                # currently observed finite challenge, not earlier run history.
                known_manual = visible_control.get('_manual_status', '') if visible_control else ''
                if (known_manual in MANUAL_STATUSES and isinstance(value, dict)
                        and value.get('status') in ('cancelled', 'timeout', 'browser_failed')):
                    value = {**value, 'status': known_manual}
                result = self._public_result(value, account['email'], cancel.is_set())
            except Exception as exc:
                code = getattr(exc, 'code', 'unrecognized')
                code = code if isinstance(code, str) and code in FINAL_STATUSES else 'unrecognized'
                known_manual = visible_control.get('_manual_status', '') if visible_control else ''
                if known_manual in MANUAL_STATUSES and code in ('cancelled', 'timeout', 'browser_failed', 'unrecognized'):
                    code = known_manual
                result = self._public_result({'status': code}, account['email'] if account else '', cancel.is_set())
            # Closing or stopping a retained, verified session must not erase
            # the fact that this exact account already completed web login.
            if terminal is not None and terminal['status'] == 'login_success':
                result = terminal
            try:
                self._write_result(ident, result)
            finally:
                if visible_control is not None:
                    with self.lock:
                        if self._visible_controls.get(ident) is visible_control:
                            self._visible_controls.pop(ident, None)

    def _settle_locked(self):
        completed = sum(f.done() for f in self._futures.values()) + len(self._missing)
        remaining = max(0, len(self._task_ids) - completed)
        self.running = self._preparing or self._stop_cleanup or remaining > 0
        if not self.running:
            self._visible_controls.clear()
        if not self.running and self._pool is not None:
            pool, self._pool = self._pool, None
            return pool
        return None

    def _finished(self, generation):
        with self.lock:
            if generation != self._generation:
                return
            pool = self._settle_locked()
        if pool:
            pool.shutdown(wait=False)

    def _cancel_pending(self, generation, futures):
        cancelled = []
        for ident, future in futures:
            if future.cancel():
                cancelled.append(ident)
        if cancelled:
            self._write_many(cancelled, 'cancelled')

    def stop(self):
        with self.lock:
            self.cancel_event.set()
            for control in self._visible_controls.values():
                control['close_event'].set()
            if not self.running or self._stop_cleanup:
                return
            self._stop_cleanup = True
            generation = self._generation
            futures = list(self._futures.items())

        def cleanup():
            try:
                self._cancel_pending(generation, futures)
            except Exception:
                with self.lock:
                    self.queue_error = '部分网页检查停止状态未能写入；账号资料和授权结果保留'
            finally:
                with self.lock:
                    if generation != self._generation:
                        return
                    self._stop_cleanup = False
                    pool = self._settle_locked()
                if pool:
                    pool.shutdown(wait=False)
        threading.Thread(target=cleanup, name='chatgpt-web-stop', daemon=True).start()

    def snapshot(self):
        with self.lock:
            active = [ident for ident, future in self._futures.items() if future.running()]
            finished = sum(f.done() for f in self._futures.values()) + len(self._missing)
            waiting = max(0, len(self._task_ids) - finished - len(active))
            return {'running': self.running, 'workers': self.workers,
                    'worker_mode': self.worker_mode, 'worker_limit': MAX_WORKERS,
                    'mode': self.mode,
                    'visible_count': sum(bool(c.get('_window_ready')) and not c['close_event'].is_set()
                                         for c in self._visible_controls.values()),
                    'visible_ids': [ident for ident, c in self._visible_controls.items()
                                    if c.get('_window_ready') and not c['close_event'].is_set()],
                    'active_count': len(active), 'waiting_count': waiting,
                    'task_total': len(self._task_ids), 'task_finished': finished,
                    'task_ids': list(self._task_ids), 'active_ids': active,
                    'stopping': bool(self.running and self.cancel_event.is_set()),
                    'preparing': self._preparing, 'queue_error': self.queue_error,
                    'remaining': max(0, len(self._task_ids) - finished)}
