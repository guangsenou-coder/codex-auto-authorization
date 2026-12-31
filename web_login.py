"""Bounded official ChatGPT website login diagnostics, separate from Codex OAuth.

Only the isolated browser receives credentials, and only auth.openai.com is
allowed to receive password/TOTP fills. No token/cookie/profile is exported or
persisted. A composer or loaded homepage is never proof of a signed-in identity.
"""
from __future__ import annotations

import ctypes
from ctypes import wintypes
from datetime import datetime, timezone
import re
import time
from urllib.parse import parse_qs, urlsplit

import oauth_flow as auth

CHATGPT_URL = 'https://chatgpt.com/'
FINAL_STATUSES = frozenset((
    'login_success', 'email_otp_required', 'browser_verification_required',
    'account_deactivated', 'invalid_password', 'totp_rejected',
    'sms_otp_required', 'sso_required', 'timeout', 'network_error',
    'browser_failed', 'unrecognized', 'identity_mismatch', 'cancelled',
))
MANUAL_STATUSES = frozenset(('email_otp_required', 'sms_otp_required',
                             'sso_required', 'browser_verification_required'))
MESSAGES = {
    'login_success': '已登录 ChatGPT 网页端，并核对当前账号邮箱。',
    'email_otp_required': 'ChatGPT 网页端要求邮箱验证码；尚未登录成功。',
    'browser_verification_required': 'ChatGPT 网页端要求浏览器或人机验证；尚未登录成功。',
    'account_deactivated': '官方登录页明确提示账号已删除或停用。',
    'invalid_password': '官方登录页明确提示邮箱或密码错误。',
    'totp_rejected': '官方登录页拒绝身份验证器验证码或密钥。',
    'sms_otp_required': 'ChatGPT 网页端要求短信验证码；尚未登录成功。',
    'sso_required': '官方登录页要求第三方或企业单点登录。',
    'timeout': '网页检查超时；不能据此判断账号停用。',
    'network_error': '官方网页连接失败；不能据此判断账号停用。',
    'browser_failed': '本次浏览器未能启动或已关闭；账号状态未确认。',
    'unrecognized': '官方页面状态尚未识别；没有将账号判为停用或成功。',
    'identity_mismatch': '网页会话邮箱与选中账号不一致；未确认目标账号登录成功。',
    'cancelled': '网页检查已停止；账号状态未作新的结论。',
}

# Only these finite stage keys may leave the browser engine. Never forward
# DOM strings, full URLs, input values or the reused helper's free-text message.
STAGE_MESSAGES = {
    'homepage': '正在加载 ChatGPT 官网首页',
    'login_entry': '正在打开官网登录入口',
    'email_entry': '已找到邮箱登录输入框',
    'email_submitted': '已提交当前账号邮箱',
    'password_entry': '已进入官网密码页面',
    'password_choice': '已选择官网提供的密码登录方式',
    'password_submitted': '已提交密码，等待官网下一步',
    'authenticator_choice': '已选择官网提供的身份验证器方式',
    'totp_entry': '已进入官网身份验证器页面',
    'totp_submitted': '已提交身份验证器短时动态码',
    'email_otp_required': '官网要求邮箱验证码',
    'email_code_fetch': '正在读取本账号的新邮箱验证码',
    'email_code_submitted': '已提交邮箱验证码，等待官网登录结果',
    'browser_verification_required': '官网要求浏览器或人机验证',
    'redirect': '官网正在跳转登录页面',
    'identity_check': '正在核对网页登录账号身份',
    'logged_in': '已核对当前账号网页会话',
}
LOGIN_NAME = re.compile(
    r'^(?:log\s*in|login|sign\s*in)(?:\s+or\s+(?:sign\s*up|create\s+(?:an?\s+)?account))?$'
    r'|^(?:登录|登入)(?:\s*或\s*(?:注册|註冊))?$', re.I)
EMAIL_SELECTOR = 'input[type="email"],input[name="email"],input[autocomplete="email"],input[name="username"],input[autocomplete="username"]'


def _stage(on_status, key):
    if on_status is not None and key in STAGE_MESSAGES:
        on_status('web_stage', key)


def _trusted(url, host):
    try:
        p = urlsplit(str(url))
        return (p.scheme == 'https' and p.hostname == host and p.port in (None, 443)
                and not p.username and not p.password)
    except (ValueError, TypeError):
        return False


def _result(status, email, plan_type='unknown', identity_verified=False, last_stage=None):
    status = status if status in FINAL_STATUSES else 'unrecognized'
    value = {'status': status, 'message': MESSAGES[status],
            'plan_type': plan_type if plan_type in ('plus', 'free') else 'unknown',
            'identity_verified': bool(identity_verified), 'checked_email': email}
    if last_stage in STAGE_MESSAGES:
        value['last_stage'] = last_stage
        value['diagnostic_stage'] = last_stage
    return value


def _explicit_plan(data):
    """Read finite explicit plan fields, never a token or marketing text."""
    if not isinstance(data, dict):
        return 'unknown'
    values = [data.get(k) for k in ('plan_type', 'planType', 'chatgpt_plan_type', 'subscription_plan')]
    normalized = {str(v).strip().casefold() for v in values if isinstance(v, str)}
    if normalized and normalized <= {'plus', 'chatgpt_plus'}:
        return 'plus'
    if normalized and normalized <= {'free', 'chatgpt_free'}:
        return 'free'
    return 'unknown'


class SessionEvidence:
    """Keeps only identity/plan evidence from official page responses."""
    def __init__(self, expected_email):
        self.expected_email = expected_email.strip().casefold()
        self.email = ''
        self.plan_type = 'unknown'
        self.source = ''
        self.mismatch = False
        self.pending_account_plans = []

    def _apply_account_plans(self):
        if not self.email or self.mismatch:
            return False
        entries = self.pending_account_plans
        plans = {plan for item_email, plan in entries if plan != 'unknown' and
                 ((item_email and item_email == self.email) or (not item_email and len(entries) == 1))}
        if len(plans) == 1:
            self.plan_type = next(iter(plans))
            return True
        return False

    def observe_payload(self, url, payload, status=200):
        if status != 200 or not _trusted(url, 'chatgpt.com') or not isinstance(payload, dict):
            return False
        path = urlsplit(url).path
        if payload.get('error'):
            return False
        if path == '/api/auth/session':
            user = payload.get('user')
            expires = payload.get('expires')
            if expires:
                try:
                    stamp = datetime.fromisoformat(str(expires).replace('Z', '+00:00'))
                    if stamp.tzinfo is None or stamp <= datetime.now(timezone.utc):
                        return False
                except (ValueError, TypeError, OverflowError):
                    return False
        elif path in ('/backend-api/me', '/backend-api/user'):
            user = payload
        elif path.startswith('/backend-api/accounts/check'):
            # Account-scoped plans must belong to this already-verified isolated
            # session. Email-bearing entries must match; a sole account can be
            # attributed to the verified session even if it omits duplicate email.
            accounts = payload.get('accounts')
            if not isinstance(accounts, dict):
                return False
            self.pending_account_plans = []
            entries = [item for item in accounts.values() if isinstance(item, dict)]
            for item in entries:
                if not isinstance(item, dict):
                    continue
                item_user = item.get('user') if isinstance(item.get('user'), dict) else {}
                item_email = item.get('email') or item_user.get('email') or ''
                account = item.get('account') if isinstance(item.get('account'), dict) else item
                self.pending_account_plans.append((str(item_email).strip().casefold(), _explicit_plan(account)))
            return self._apply_account_plans()
        else:
            return False
        if not isinstance(user, dict):
            return False
        email = user.get('email')
        if not isinstance(email, str) or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', email.strip()):
            return False
        self.email = email.strip().casefold()
        self.mismatch = self.email != self.expected_email
        self.source = path
        plan = _explicit_plan(user)
        if plan == 'unknown':
            plan = _explicit_plan(payload)
        self.plan_type = plan
        if plan == 'unknown':
            self._apply_account_plans()
        return True

    def observe_response(self, response):
        try:
            if response.status != 200 or not _trusted(response.url, 'chatgpt.com'):
                return
            path = urlsplit(response.url).path
            if path not in ('/api/auth/session', '/backend-api/me', '/backend-api/user') and not path.startswith('/backend-api/accounts/check'):
                return
            if response.request.resource_type not in ('fetch', 'xhr'):
                return
            if 'json' not in response.headers.get('content-type', '').lower():
                return
            # Do not retain the response object or any credential-bearing field.
            self.observe_payload(response.url, response.json(), response.status)
        except Exception:
            return


def _page_text(page):
    try:
        return auth._normalized_text(page.locator('body').inner_text(timeout=1000))
    except Exception:
        return ''


def _challenge(page, text):
    try:
        title = auth._normalized_text(page.title())
    except Exception:
        title = ''
    challenge_title = any(s in title for s in ('just a moment', 'checking your browser', '请稍候', '请稍等'))
    if challenge_title or any(s in text for s in ('verify you are human', 'verify that you are human', '验证您是人类', '验证你是真人')):
        return 'browser_verification_required'
    return None


def _auth_failure(text):
    if any(s in text for s in ('account_deactivated', 'account has been deactivated', 'account has been deleted',
                               'your account is deactivated', 'deleted or deactivated', '账号已停用',
                               '账户已停用', '账号已删除', '账户已删除', '已删除或停用')):
        return 'account_deactivated'
    if any(s in text for s in ('incorrect password', 'invalid password', 'wrong password', '密码错误',
                               '密码不正确', '邮箱或密码不正确', 'email or password is incorrect', 'invalid email or password')):
        return 'invalid_password'
    return None


def _click_web_login(page, attempts):
    # Click failure must not permanently mark the login entry as used. Bound
    # reattempts on an unchanged guest page to three, never every poll.
    stamps = [float(x.split(':', 1)[1]) for x in attempts if x.startswith('web_login_try_at:')]
    if len(stamps) >= 3 or stamps and time.monotonic() - max(stamps) < 2:
        return False
    for role in ('button', 'link'):
        for item in page.get_by_role(role, name=LOGIN_NAME).all():
            if not item.is_visible() or not item.is_enabled():
                continue
            if role == 'link':
                href = item.get_attribute('href') or ''
                if href.startswith('/') and not href.startswith('//'):
                    pass
                elif not (_trusted(href, 'chatgpt.com') or _trusted(href, 'auth.openai.com')):
                    continue
            attempts.add('web_login_try_at:' + str(time.monotonic()))
            item.click(timeout=2500)
            attempts.add('web_login_clicked')
            return True
    return False


def _fill_email_entry(page, account, attempts, on_status, cancel_event, *, dialog_only=False):
    """Fill only an explicitly identified official login email entry."""
    scopes = page.get_by_role('dialog').all() if dialog_only else [page]
    if dialog_only and not any(scope.is_visible() for scope in scopes):
        # Some first-party login overlays omit ARIA dialog. Permit only a
        # dedicated visible login heading plus one explicit email field, with no
        # visible chat composer; never infer a login from an arbitrary email.
        headings = ' '.join(h.inner_text(timeout=1000) for h in page.get_by_role('heading').all() if h.is_visible())
        has_login_heading = bool(re.search(r'^(?:log\s*in(?:\s+or\s+sign\s*up)?|sign\s*in|welcome back|登录(?:或注册)?|登入(?:或註冊)?)$', headings.strip(), re.I))
        has_composer = any(x.is_visible() for x in page.locator('textarea,[contenteditable="true"]').all())
        if has_login_heading and not has_composer:
            scopes = [page]
    for scope in scopes:
        if dialog_only:
            if scope is not page and not scope.is_visible():
                continue
            headings = ' '.join(h.inner_text(timeout=1000) for h in scope.get_by_role('heading').all() if h.is_visible())
            if not re.search(r'log\s*in|sign\s*in|welcome back|登录|登入', headings, re.I):
                continue
        fields = [x for x in scope.locator(EMAIL_SELECTOR).all() if x.is_visible() and x.is_enabled()]
        if len(fields) != 1:
            continue
        field = fields[0]
        marker = 'web_email_submitted' if dialog_only else 'email'
        if marker in attempts:
            return True
        auth._raise_if_cancelled(cancel_event)
        _stage(on_status, 'email_entry')
        field.fill(account['email'], timeout=2500)
        auth._raise_if_cancelled(cancel_event)
        # Own form Enter is normal login submission. If a dialog is not form-
        # backed, require one exact Continue button in that same login dialog.
        if field.evaluate('(element) => !!element.form'):
            auth._submit(field, cancel_event)
        else:
            buttons = [b for b in scope.get_by_role('button', name=re.compile(r'^(?:continue|next|继续|下一步)$', re.I)).all()
                       if b.is_visible() and b.is_enabled()]
            if len(buttons) != 1:
                return True
            buttons[0].click(timeout=2500)
        attempts.add(marker)
        _stage(on_status, 'email_submitted')
        return True
    return False


def _visible_account_evidence(page, evidence, attempts):
    """Only a visible account menu email, not arbitrary conversation text."""
    if evidence.email:
        return
    menus = page.get_by_role('menu').all()
    for menu in menus:
        if not menu.is_visible():
            continue
        text = menu.inner_text(timeout=1000)
        emails = set(re.findall(r'[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+', text))
        if len(emails) == 1:
            email = next(iter(emails)).strip('.,;()').casefold()
            evidence.email = email
            evidence.mismatch = email != evidence.expected_email
            evidence.source = 'visible_account_menu'
            # "Upgrade to Plus" is not evidence of an active Plus subscription.
            if re.search(r'(?im)^\s*(?:chatgpt plus|current plan\s*:?\s*plus|当前套餐\s*[:：]?\s*plus)\s*$', text):
                evidence.plan_type = 'plus'
            elif re.search(r'(?im)^\s*(?:chatgpt free|current plan\s*:?\s*free|当前套餐\s*[:：]?\s*free)\s*$', text):
                evidence.plan_type = 'free'
            return
    if 'account_menu_clicked' in attempts:
        return
    for item in page.get_by_role('button', name=re.compile(r'^(?:open profile menu|open account menu|打开个人资料菜单|打开账户菜单|打开账号菜单)$', re.I)).all():
        if item.is_visible() and item.is_enabled():
            attempts.add('account_menu_clicked')
            item.click(timeout=1500)
            return


def _step(page, account, evidence, attempts, on_status, cancel_event, deadline):
    auth._raise_if_cancelled(cancel_event)
    url = page.url
    if not (_trusted(url, 'chatgpt.com') or auth.is_secret_origin(url)):
        return 'unrecognized'
    is_web = _trusted(url, 'chatgpt.com')
    if is_web and evidence.email:
        _stage(on_status, 'identity_check')
        return 'identity_mismatch' if evidence.mismatch else 'login_success'
    # Never read a signed-in conversation transcript to classify account health.
    # ChatGPT homepage diagnostics use only dedicated headings / live alerts.
    text = (auth._normalized_text(' '.join(x.inner_text(timeout=1000)
            for role in ('heading', 'alert') for x in page.get_by_role(role).all() if x.is_visible()))
            if is_web else _page_text(page))
    auth._raise_if_cancelled(cancel_event)
    challenge = _challenge(page, text)
    if challenge:
        _stage(on_status, 'browser_verification_required')
        return challenge
    if auth.is_secret_origin(url):
        failure = _auth_failure(text)
        if failure:
            return failure
        # Never let the reused helper accept a Codex grant in a website check.
        if parse_qs(urlsplit(url).query).get('client_id') == [auth.CLIENT_ID]:
            return 'unrecognized'
        if auth._choose_password_option(page, attempts, cancel_event):
            _stage(on_status, 'password_choice')
            return 'waiting'
        if auth._password_navigation_pending(attempts):
            return 'waiting'
        # The hosted website email input can be type=text name=email, unlike
        # older Codex forms. Handle that email entry explicitly before reuse.
        if not any(x.is_visible() for x in page.locator('input[type="password"]').all()):
            if _fill_email_entry(page, account, attempts, on_status, cancel_event):
                return 'waiting'
        fields = page.locator(EMAIL_SELECTOR+',input[type="password"],input[autocomplete="one-time-code"],input[name="code"],input[name="otp"],input[inputmode="numeric"]').all()
        if any(field.is_visible() for field in fields) or (account.get('mail_code_url') and auth._is_push_auth_page(page, text)):
            if any(x.is_visible() for x in page.locator('input[type="password"]').all()):
                _stage(on_status, 'password_entry')
                # If the password form also repeats an explicit email field,
                # populate schema variants without sending credentials elsewhere.
                for item in page.locator(EMAIL_SELECTOR).all():
                    if 'password' not in attempts and 'web_password_email_filled' not in attempts and item.is_visible() and item.is_enabled():
                        item.fill(account['email'], timeout=2500)
                        attempts.add('web_password_email_filled')
                        attempts.add('email')
                        break
            factor = auth._observed_factor(page, text)
            if factor == 'authenticator':
                _stage(on_status, 'totp_entry')
            prior = set(attempts)
            try:
                action = auth._automate_step(page, account, attempts, None, cancel_event, deadline)
            except auth.AuthorizationError as error:
                return {'invalid_totp': 'totp_rejected', 'captcha_required': 'browser_verification_required',
                        'navigation_failed': 'network_error'}.get(error.code, error.code if error.code in FINAL_STATUSES else 'unrecognized')
            if 'password' in attempts and 'password' not in prior:
                _stage(on_status, 'password_submitted')
            if 'password_choice' in attempts and 'password_choice' not in prior:
                _stage(on_status, 'password_choice')
            if 'factor_choice_authenticator' in attempts and 'factor_choice_authenticator' not in prior:
                _stage(on_status, 'authenticator_choice')
            if 'totp' in attempts and 'totp' not in prior:
                _stage(on_status, 'totp_submitted')
            if action == 'email_otp_required':
                _stage(on_status, 'email_otp_required')
            return {'captcha_required': 'browser_verification_required', 'manual_required': 'waiting',
                    'factor_pending': 'waiting', 'manual': 'waiting'}.get(action, action)
        if any(s in text for s in ('single sign-on', 'sign in with google', 'sign in with microsoft', '单点登录', '使用 google', '使用 microsoft')):
            return 'sso_required'
        return 'waiting'
    # Only dedicated headings/alerts can establish a homepage error; arbitrary
    # chat/history text mentioning a disabled account is not diagnostic proof.
    failure = _auth_failure(text)
    if failure:
        return failure
    if auth._choose_password_option(page, attempts, cancel_event, allow_chatgpt=True):
        _stage(on_status, 'password_choice')
        return 'waiting'
    if auth._password_navigation_pending(attempts):
        return 'waiting'
    if _fill_email_entry(page, account, attempts, on_status, cancel_event, dialog_only=True):
        return 'waiting'
    _visible_account_evidence(page, evidence, attempts)
    if evidence.email:
        _stage(on_status, 'identity_check')
        return 'identity_mismatch' if evidence.mismatch else 'login_success'
    if _click_web_login(page, attempts):
        _stage(on_status, 'login_entry')
    return 'waiting'


def _get_control(controls, key, default=None):
    if isinstance(controls, dict):
        return controls.get(key, default)
    return getattr(controls, key, default) if controls is not None else default


def _reveal(guard):
    """Called by the owning browser thread only, target PID double-checked."""
    if guard is None:
        return
    from background_window import windows_for_pid
    guard.close()
    user = guard.user
    user.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int,
                                  ctypes.c_int, ctypes.c_int, wintypes.UINT]
    user.SetWindowPos.restype = wintypes.BOOL
    for hwnd in windows_for_pid(guard.pid):
        owner = wintypes.DWORD()
        user.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value != guard.pid:
            continue
        style = user.GetWindowLongW(hwnd, -20)
        user.SetWindowLongW(hwnd, -20, (style | 0x40000) & ~0x80)
        user.SetWindowPos(hwnd, None, 60, 60, 1180, 850, 0x0040)
        user.ShowWindow(hwnd, 9)


def _process_controls(controls, guard, page=None):
    show_event = _get_control(controls, 'show_event') or _get_control(controls, 'open_event')
    if show_event is not None and show_event.is_set():
        _reveal(guard)
        show_event.clear()
        if page is not None:
            # Executed only by the owner Playwright thread. Re-select the same
            # official window; never launch a fresh browser or inspect others.
            try:
                if not page.is_closed():
                    page.bring_to_front()
            except Exception:
                pass
        return None
    if guard is not None:
        guard.check()
    return guard


def _retain_if_requested(page, browser, result, controls, cancel_event, guard):
    callback = _get_control(controls, 'on_terminal')
    if callable(callback):
        try:
            callback(dict(result))
        except Exception:
            # The manager can still persist the returned finite result. A UI /
            # storage callback failure must not turn verified login into failure.
            pass
    # Only keep an already verified website session for the user to use. A
    # manual challenge has already received its bounded wait in the main loop;
    # it must not silently receive another retention interval or count as login.
    if result.get('status') != 'login_success' or result.get('identity_verified') is not True:
        return guard
    retain = _get_control(controls, 'retain_seconds', 0)
    if isinstance(retain, bool) or not isinstance(retain, (int, float)) or not 0 < retain <= 600:
        return guard
    close_event = _get_control(controls, 'close_event')
    deadline = time.monotonic() + retain
    try:
        while time.monotonic() < deadline and not cancel_event.is_set() and browser.is_connected() and not page.is_closed():
            if close_event is not None and close_event.is_set():
                break
            guard = _process_controls(controls, guard, page)
            page.wait_for_timeout(200)
    except Exception:
        # Closing a window during its user-use retention interval is normal.
        # It cannot undo the identity proof already observed before retention.
        pass
    return guard


def check_web_account(account, on_status, cancel_event, *, timeout_seconds=120,
                      browser_channel='chrome', proxy_url=None, background_window=True,
                      manual_wait=False, manual_timeout_seconds=600, controls=None):
    """Return finite result. Optional controls: show_event/open_event, close_event,
    on_terminal(result), retain_seconds<=600. All Playwright work stays on owner
    thread. Default closes the ephemeral browser immediately after diagnosis.
    Explicit manual_wait is visible-only: the same official window stays open
    on a known verification challenge and resumes after the user completes it.
    """
    email = str(account.get('email', '')).strip()
    if cancel_event.is_set():
        return _result('cancelled', email)
    duration = manual_timeout_seconds if manual_wait else timeout_seconds
    if (not email or not isinstance(account.get('password'), str) or not account['password']
            or isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, (int, float))
            or not 1 <= timeout_seconds <= 900 or browser_channel not in ('chrome', 'edge', 'msedge')
            or not isinstance(manual_wait, bool) or (manual_wait and background_window)
            or isinstance(duration, bool) or not isinstance(duration, (int, float))
            or not 1 <= duration <= 900):
        return _result('unrecognized', email)
    evidence = SessionEvidence(email)
    deadline = time.monotonic() + duration
    guard = browser = None
    mail_source = None
    result = None
    last_manual = None
    last_stage = 'homepage'
    def progress(status, key=''):
        nonlocal last_stage
        if status == 'web_stage' and key in STAGE_MESSAGES:
            if key != last_stage:
                last_stage = key
                on_status('web_stage', key)
    try:
        mail_source = auth._prepare_mail_code_session(account, cancel_event, deadline)
        from playwright.sync_api import sync_playwright
        options = {'channel': 'msedge' if browser_channel == 'edge' else browser_channel,
                   'headless': False, 'args': ['--incognito', '--disable-extensions', '--no-first-run',
                   '--no-default-browser-check', '--disable-sync', '--disable-quic']}
        if background_window:
            options['args'].append('--window-position=-32000,-32000')
        if proxy_url:
            options['proxy'] = auth._browser_proxy(proxy_url)
        on_status('web_stage', 'homepage')
        with sync_playwright() as pw:
            try:
                try:
                    browser = pw.chromium.launch(**options)
                except Exception:
                    if options['channel'] != 'chrome':
                        raise
                    options['channel'] = 'msedge'
                    browser = pw.chromium.launch(**options)
                if background_window:
                    from background_window import BackgroundWindow
                    guard = BackgroundWindow(browser).start()
                context = browser.new_context()
                observed_pages = []
                def observe_page(candidate):
                    if candidate not in observed_pages:
                        observed_pages.append(candidate)
                        candidate.set_default_timeout(2000)
                        candidate.on('response', evidence.observe_response)
                context.on('page', observe_page)
                page = context.new_page()
                observe_page(page)
                auth._raise_if_cancelled(cancel_event)
                try:
                    page.goto(CHATGPT_URL, wait_until='domcontentloaded', timeout=min(30000, int(duration * 1000)))
                except Exception:
                    challenge = _challenge(page, _page_text(page))
                    if not (manual_wait and challenge):
                        result = _result(challenge or 'network_error', email)
                attempts = set()
                terminal_candidate = None
                last_manual = None
                exception_count = 0
                last_route = ''
                homepage_since = time.monotonic()
                login_route_fallback = False
                while result is None and time.monotonic() < deadline:
                    auth._raise_if_cancelled(cancel_event)
                    close_event = _get_control(controls, 'close_event')
                    if close_event is not None and close_event.is_set():
                        result = _result(last_manual or 'cancelled', email, last_stage=last_stage)
                        break
                    guard = _process_controls(controls, guard, page)
                    if not browser.is_connected():
                        result = _result(last_manual or 'browser_failed', email, last_stage=last_stage)
                        break
                    # Official popup authentication is a normal login path.
                    # Never inspect/fill a third-party popup or lose the verified
                    # session responses from the original ChatGPT tab.
                    official = [candidate for candidate in observed_pages if not candidate.is_closed()
                                and (_trusted(candidate.url, 'chatgpt.com') or auth.is_secret_origin(candidate.url))]
                    if official:
                        if evidence.email:
                            page = next((candidate for candidate in reversed(official) if _trusted(candidate.url, 'chatgpt.com')), official[-1])
                        else:
                            page = official[-1]
                    elif page.is_closed():
                        result = _result(last_manual or 'browser_failed', email, last_stage=last_stage)
                        break
                    route = ('auth' if auth.is_secret_origin(page.url) else 'web' if _trusted(page.url,'chatgpt.com') else 'other')
                    if last_route and route != last_route:
                        progress('web_stage', 'redirect')
                    last_route = route
                    try:
                        action = _step(page, account, evidence, attempts, progress, cancel_event, deadline)
                        exception_count = 0
                    except auth.AuthorizationError:
                        raise
                    except Exception:
                        # A DOM being replaced during an official redirect is
                        # not proof of bad credentials or a disabled account.
                        exception_count += 1
                        action = 'unrecognized' if exception_count >= 3 else 'waiting'
                    if action == 'email_otp_required' and mail_source is not None:
                        mail_action = auth._email_code_action(
                            page, account, attempts, mail_source, cancel_event, deadline,
                            lambda key: progress('web_stage', key))
                        if mail_action in ('submitted', 'waiting'):
                            action = 'waiting'
                    if action in FINAL_STATUSES:
                        if action in MANUAL_STATUSES:
                            if terminal_candidate is None or terminal_candidate[0] != action:
                                terminal_candidate = (action, time.monotonic())
                            if time.monotonic() - terminal_candidate[1] < 1.5:
                                page.wait_for_timeout(200)
                                continue
                            if manual_wait:
                                if last_manual != action:
                                    last_manual = action
                                    on_status('web_manual', action)
                                # No click/solve/resend: keep pumping the same
                                # official page so user completion can continue.
                                page.wait_for_timeout(200)
                                continue
                        if action == 'login_success' and evidence.plan_type == 'unknown':
                            # Identity often precedes plan metadata. Pump only the
                            # already-open official page's response events briefly.
                            plan_deadline = min(deadline, time.monotonic() + 3)
                            while time.monotonic() < plan_deadline and evidence.plan_type == 'unknown':
                                auth._raise_if_cancelled(cancel_event)
                                page.wait_for_timeout(200)
                            if evidence.mismatch:
                                action = 'identity_mismatch'
                        if action == 'login_success':
                            progress('web_stage', 'logged_in')
                        result = _result(action, email, evidence.plan_type, action == 'login_success', last_stage)
                        break
                    if last_manual is not None:
                        last_manual = None
                        on_status('web_manual', '')
                    terminal_candidate = None
                    if (not login_route_fallback and time.monotonic() - homepage_since >= 15
                            and _trusted(page.url, 'chatgpt.com') and urlsplit(page.url).path == '/'
                            and 'web_email_submitted' not in attempts and not evidence.email):
                        # Normal first-party login page fallback when the guest
                        # homepage lacks a usable control. Never run on a detected
                        # challenge, foreign page, or authenticated conversation.
                        login_route_fallback = True
                        progress('web_stage', 'login_entry')
                        page.goto('https://chatgpt.com/auth/login', wait_until='domcontentloaded',
                                  timeout=max(1, min(15000, int((deadline-time.monotonic())*1000))))
                    page.wait_for_timeout(250)
                if result is None:
                    # If the visible official page still asks for a known
                    # verification factor at expiry, preserve that specific
                    # state; do not turn it into timeout, death or success.
                    result = _result(last_manual if manual_wait and last_manual else 'timeout',
                                     email, last_stage=last_stage)
                guard = _retain_if_requested(page, browser, result, controls, cancel_event, guard)
            finally:
                if guard is not None:
                    guard.close()
                if browser is not None:
                    try:
                        browser.close()
                    except Exception:
                        pass
    except auth.AuthorizationError as error:
        if last_manual and error.code in ('cancelled', 'browser_closed', 'browser_failed', 'timeout'):
            result = _result(last_manual, email, last_stage=last_stage)
        else:
            result = _result('cancelled' if error.code == 'cancelled' else 'unrecognized', email)
    except Exception:
        result = _result(last_manual or ('cancelled' if cancel_event.is_set() else 'browser_failed'),
                         email, last_stage=last_stage)
    finally:
        if mail_source is not None:
            try:
                mail_source.close()
            except Exception:
                pass
    return result or _result('unrecognized', email)
