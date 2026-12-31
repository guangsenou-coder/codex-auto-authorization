"""Bounded, explicit-start queue; background manual challenges release their slot."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import threading

from concurrency_policy import MAX_WORKERS, resolve_workers, validate_worker_request
from security import safe_message
from store import ERROR_CODES

MANUAL_CODES = frozenset(('manual_required', 'email_otp_required', 'sms_otp_required',
                         'sso_required', 'captcha_required', 'page_unrecognized',
                         'browser_verification_required'))


RECHECK_CODES = frozenset(('manual_required', 'page_unrecognized', 'navigation_failed', 'timeout'))
RECHECK_BACKOFF_SECONDS = 2


def diagnostic_hint(value):
    """Render only finite diagnostic enums; never echo arbitrary page values."""
    if not isinstance(value, dict):
        return ''
    stage_key = value.get('stage')
    heading_key = value.get('heading_category')
    if value.get('password_rejected') is True:
        return '（复核位置：登录密码页已提交密码，官网明确返回账号或密码错误提示）'
    stage = {'before_password': '尚未提交密码', 'after_password': '密码已提交',
             'after_totp': '验证器动态码已提交'}.get(stage_key if isinstance(stage_key, str) else '')
    heading = {'authenticator': '当前是验证器页面', 'email': '当前需要邮箱验证码',
               'sms': '当前需要短信验证码', 'security_confirmation': '当前需要安全确认',
               'other': '当前步骤未能明确识别'}.get(heading_key if isinstance(heading_key, str) else '')
    parts = [part for part in (stage, heading) if part]
    etype = value.get('exception_type')
    if isinstance(etype, str) and __import__('re').fullmatch(r'[A-Za-z_]{3,40}', etype):
        parts.append('内部异常：' + etype)
    return '（复核位置：' + '；'.join(parts) + '）' if parts else ''


class ManualRequired(ValueError):
    def __init__(self, message, code='manual_required'):
        super().__init__(message)
        self.code = code if code in MANUAL_CODES else 'manual_required'


class BatchManager:
    def __init__(self, store, authorizer=None, proxy_url=None):
        self.store, self.authorizer = store, authorizer
        self.proxy_url = proxy_url
        self.lock = threading.RLock()
        self.cancel_event = threading.Event()
        self.running = False
        self.workers = 1
        self.worker_mode = 'auto'
        self.mode = 'background'
        self.futures = {}
        self.remaining = 0
        self.pool = None
        self._generation = 0
        self._preparing = False
        self._stop_cleanup = False
        self._task_ids = []
        self._unsubmitted_terminal = set()
        self._cancelled_pending = set()
        self._pool_shutdown = False
        self.queue_error = ''

    def start(self, ids=None, workers='auto', mode='background', force=False):
        worker_mode = validate_worker_request(workers)
        if ids is not None and (not isinstance(ids, list) or any(not isinstance(v, str) for v in ids)):
            raise ValueError('账号选择格式错误')
        if ids == []:
            raise ValueError('没有选择需要处理的账号')
        if mode not in ('background', 'visible'):
            raise ValueError('授权运行模式无效')
        if mode == 'visible' and (workers != 1 or not ids or len(ids) != 1):
            raise ValueError('显示窗口仅支持一个选中账号，并发数必须为 1')
        # Reserve a generation quickly. Store preparation and pool calls must not
        # hold the UI/state/stop lock: SQLite contention can otherwise freeze all
        # controls for each pending row while stopping a large batch.
        with self.lock:
            if self.running:
                raise ValueError('已有授权队列运行中，请先停止或等待完成')
            self._generation += 1
            generation = self._generation
            cancel = self.cancel_event = threading.Event()
            self.running, self.workers, self.mode = True, (1 if worker_mode == 'auto' else workers), mode
            self.worker_mode = worker_mode
            self._preparing, self._stop_cleanup = True, False
            self.remaining, self.futures, self.pool = 0, {}, None
            self._task_ids, self._unsubmitted_terminal = [], set()
            self._cancelled_pending, self._pool_shutdown = set(), False
            self.queue_error = ''
        rows, pool = [], None
        try:
            selected = set(ids or [])
            if force and ids is not None:
                rows = [a for a in self.store.list_accounts()
                        if a['id'] in selected and a['status'] != 'running']
            else:
                rows = [a for a in self.store.list_accounts()
                        if a['status'] in ('pending', 'failed', 'cancelled', 'needs_manual')
                        and (a.get('error_code') != 'account_deactivated' or mode == 'visible')
                        and (mode == 'visible' or a.get('error_code') != 'email_otp_required'
                             or bool(a.get('has_mail_code')))
                        and (not selected or a['id'] in selected)]
            if not rows:
                raise ValueError('所选账号正在运行中或不存在，无法重新授权' if force else '没有可自动处理的账号；成功、已停用及缺少收码方式的邮箱验证账号不会自动重试')
            effective_workers = resolve_workers(workers, len(rows))
            with self.lock:
                self.workers = effective_workers
                self._task_ids = [row['id'] for row in rows]
                self.remaining = len(rows)
            self._update_many(self._task_ids, 'pending', '已加入本次授权队列')
            if not cancel.is_set():
                pool = ThreadPoolExecutor(max_workers=effective_workers, thread_name_prefix='codex-oauth')
                with self.lock:
                    self.pool = pool
                for row in rows:
                    if cancel.is_set():
                        break
                    future = pool.submit(self._run_one, row['id'], cancel, mode)
                    with self.lock:
                        self.futures[row['id']] = future
                    # Immediate completion is safe: _preparing keeps this
                    # generation live until all submit/cleanup work is finished.
                    future.add_done_callback(lambda done, g=generation: self._finished(done, g))
            return len(rows)
        except Exception:
            cancel.set()
            with self.lock:
                self.queue_error = '队列启动未完成；已取消本轮未启动任务，可稍后重试'
                submitted = list(self.futures.items())
            self._cancel_pending(generation, submitted)
            raise
        finally:
            # These ids never reached an executor. Cancel them before publishing
            # idle; a caller cannot accidentally restart them during stale writes.
            with self.lock:
                missing = [row['id'] for row in rows if row['id'] not in self.futures]
            if missing:
                try:
                    self._update_many(missing, 'cancelled', '队列已停止，未发起登录', error_code='cancelled')
                except Exception:
                    with self.lock:
                        self.queue_error = '部分停止状态未能写入；账号凭据与已有结果保留'
                finally:
                    with self.lock:
                        self._unsubmitted_terminal.update(missing)
            with self.lock:
                self._preparing = False
                finished_pool = self._settle_locked()
            self._shutdown_pool(finished_pool)

    def _update_many(self, account_ids, status, stage, error='', error_code=''):
        if not account_ids:
            return
        bulk = getattr(self.store, 'update_status_many', None)
        if callable(bulk):
            bulk(account_ids, status, stage, error, error_code=error_code)
        else:
            for account_id in account_ids:
                self.store.update_status(account_id, status, stage, error, error_code=error_code)

    def _settle_locked(self):
        completed = sum(future.done() for future in self.futures.values())
        self.remaining = max(0, len(self._task_ids) - completed - len(self._unsubmitted_terminal))
        self.running = self._preparing or self._stop_cleanup or self.remaining > 0
        if not self.running and self.pool is not None and not self._pool_shutdown:
            self._pool_shutdown = True
            return self.pool
        return None

    @staticmethod
    def _shutdown_pool(pool):
        if pool is not None:
            pool.shutdown(wait=False)

    def _cancel_pending(self, generation, futures):
        cancelled = []
        for account_id, future in futures:
            if future.cancel():
                with self.lock:
                    if generation != self._generation or account_id in self._cancelled_pending:
                        continue
                    self._cancelled_pending.add(account_id)
                cancelled.append(account_id)
        if cancelled:
            self._update_many(cancelled, 'cancelled', '已停止，未发起登录', error_code='cancelled')

    def _run_one(self, account_id, cancel, mode):
        account, sensitive = None, []
        attempt, max_attempts = 0, 2 if mode == 'background' else 1
        last_manual = ''
        try:
            if cancel.is_set():
                self.store.update_status(account_id, 'cancelled', '已停止，未发起登录')
                return
            account = self.store.private_account(account_id)
            sensitive = [account.get('password'), account.get('totp_secret'), account.get('mail_code_url')]
            self.store.update_status(account_id, 'running', '正在后台授权' if mode == 'background' else '正在打开所选授权窗口')
            self.store.add_event(account['email'], '开始授权')

            def on_status(status, message):
                nonlocal last_manual
                if cancel.is_set():
                    return
                # The engine's finite messages retain the original two-argument
                # callback contract. Never infer a factor from arbitrary text.
                from oauth_flow import MANUAL_MESSAGES
                known = next((key for key, text in MANUAL_MESSAGES.items()
                              if status == 'needs_manual' and message == text), '')
                message = safe_message(message, sensitive)
                if status == 'needs_manual':
                    last_manual = known or 'manual_required'
                    if mode == 'background':
                        raise ManualRequired(message, last_manual)
                else:
                    last_manual = ''
                status = status if status in ('running', 'needs_manual') else 'running'
                prefix = f'第{attempt}/2次：' if mode == 'background' else ''
                self.store.update_status(account_id, status, prefix + message,
                                         error_code=last_manual if status == 'needs_manual' else '')
                self.store.add_event(account['email'], prefix + message)

            if self.authorizer is None:
                from oauth_flow import authorize_account
                authorizer = authorize_account
            else:
                authorizer = self.authorizer
            # Use ordinary browser rendering for this site. Windows belonging
            # only to the newly-created worker process are hidden in background
            # mode; no fingerprint/UA or security checks are overridden.
            options = {'headless': False, 'background_window': mode == 'background',
                       'manual_wait': mode == 'visible'}
            # Give mail-configured background logins enough session budget for
            # multi-round mailbox polling so a slow email does not trigger a
            # wasteful second full login via the 180s loop timeout.
            if mode == 'background' and account.get('mail_code_url'):
                options['timeout_seconds'] = 380
            if self.proxy_url:
                options['proxy_url'] = self.proxy_url
            for attempt in range(1, max_attempts + 1):
                if cancel.is_set():
                    self.store.update_status(account_id, 'cancelled', '已停止', error_code='cancelled')
                    return
                # A new isolated attempt must not inherit the previous window's challenge.
                last_manual = ''
                stage = ('第1/2次：正在后台授权' if attempt == 1 else '正在自动复核(2/2)') if mode == 'background' else '正在打开所选授权窗口'
                self.store.update_status(account_id, 'running', stage)
                self.store.add_event(account['email'], stage)
                try:
                    # Each engine invocation owns and closes its own isolated browser context.
                    tokens = authorizer(account, on_status, cancel, **options)
                    break
                except Exception as exc:
                    if (cancel.is_set() or mode != 'background' or attempt >= max_attempts
                            or getattr(exc, 'code', '') not in RECHECK_CODES):
                        raise
                    self.store.update_status(account_id, 'running', '第1/2次需复核，等待2秒后自动复核(2/2)')
                    self.store.add_event(account['email'], '第1/2次未完成，即将自动复核(2/2)')
                    if cancel.wait(RECHECK_BACKOFF_SECONDS):
                        self.store.update_status(account_id, 'cancelled', '已停止，自动复核已取消', error_code='cancelled')
                        return
            if cancel.is_set():
                self.store.update_status(account_id, 'cancelled', '已停止，请显式重新授权', error_code='cancelled')
                return
            if not isinstance(tokens, dict) or not tokens.get('access_token') or not tokens.get('refresh_token'):
                raise ValueError('未获得完整 OAuth 凭据，不能标记为成功')
            returned_email = str(tokens.get('email') or account['email']).strip()
            if returned_email.casefold() != account['email'].casefold():
                raise ValueError('授权账号与输入邮箱不一致，已拒绝保存')
            self.store.save_tokens(account_id, tokens)
            self.store.add_event(account['email'], '授权成功，可显式导出 JSON')
        except Exception as exc:
            code = getattr(exc, 'code', '')
            code = code if code in ERROR_CODES else 'authorization_failed'
            email = account.get('email', '') if account else ''
            # Decryption failures may contain opaque bytes; never expose exception text before secrets are known.
            message = safe_message(exc, sensitive) if account else '无法读取账号凭据，请检查本机加密存储'
            diag = getattr(exc, 'diagnostic', None)
            if code == 'invalid_password':
                diag = dict(diag) if isinstance(diag, dict) else {}
                diag['password_rejected'] = True
            message += diagnostic_hint(diag)
            if attempt == 2 and not cancel.is_set() and code != 'cancelled':
                message = '已自动复核两次，仍未完成：' + message
            known_manual = code if code in MANUAL_CODES else last_manual
            interrupted = cancel.is_set() or code in ('cancelled', 'timeout', 'browser_closed', 'browser_failed')
            if interrupted and known_manual:
                from oauth_flow import MANUAL_MESSAGES
                status, code = 'needs_manual', known_manual
                end = '本轮已停止' if cancel.is_set() or getattr(exc, 'code', '') == 'cancelled' else '本轮已结束'
                message = end + '；' + MANUAL_MESSAGES[code]
                stage = message
            elif cancel.is_set() or code == 'cancelled':
                status, stage, code = 'cancelled', '已停止', 'cancelled'
            elif code in MANUAL_CODES:
                status, stage = 'needs_manual', message
            elif code == 'account_deactivated':
                status, stage = 'failed', '账号已删除或停用'
            else:
                status, stage = 'failed', ('已自动复核两次，仍未完成授权' if attempt == 2 else '授权未完成')
            self.store.update_status(account_id, status, stage, message, error_code=code)
            self.store.add_event(email, stage if status == 'cancelled' or stage == message else stage + '：' + message)

    def _finished(self, future, generation=None):
        with self.lock:
            if generation is not None and generation != self._generation:
                return
            pool = self._settle_locked()
        self._shutdown_pool(pool)

    def stop(self):
        # Return promptly even if a store write or ordinary browser operation is
        # slow. Do not pretend live workers have exited: snapshot remains
        # running/stopping until cooperative exit plus status writes complete.
        with self.lock:
            self.cancel_event.set()
            if not self.running or self._stop_cleanup:
                return
            self._stop_cleanup = True
            generation = self._generation
            futures = list(self.futures.items())

        def cleanup():
            try:
                self._cancel_pending(generation, futures)
            except Exception:
                with self.lock:
                    if generation == self._generation:
                        self.queue_error = '部分停止状态未能写入；账号凭据与已有结果保留'
            finally:
                with self.lock:
                    if generation != self._generation:
                        return
                    self._stop_cleanup = False
                    pool = self._settle_locked()
                self._shutdown_pool(pool)

        threading.Thread(target=cleanup, name='codex-queue-stop', daemon=True).start()

    def snapshot(self):
        with self.lock:
            active_ids = [account_id for account_id, future in self.futures.items() if future.running()]
            completed = sum(future.done() for future in self.futures.values()) + len(self._unsubmitted_terminal)
            waiting = max(0, len(self._task_ids) - completed - len(active_ids))
            return {'running': self.running, 'workers': self.workers,
                    'worker_mode': self.worker_mode, 'worker_limit': MAX_WORKERS,
                    'mode': self.mode, 'remaining': self.remaining,
                    'stopping': bool(self.running and self.cancel_event.is_set()),
                    'preparing': self._preparing, 'active_count': len(active_ids),
                    'waiting_count': waiting, 'queue_error': self.queue_error,
                    'task_ids': list(self._task_ids),
                    'task_total': len(self._task_ids), 'task_finished': completed,
                    'active_ids': active_ids}
