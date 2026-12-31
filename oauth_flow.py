"""Isolated, normal-browser Codex authorization; never accesses Codex auth storage.

Protocol reference (reviewed 2026-12-18): openai/codex main,
codex-rs/login/src/server.rs build_authorize_url / exchange_code_for_tokens,
and codex-rs/tui/src/onboarding/auth.rs PRODUCTION_LENGTH_AUTH_URL.
https://github.com/openai/codex/blob/main/codex-rs/login/src/server.rs
UI selectors are conservative heuristics, not an upstream stable API.

Least privilege: this utility requests only openid/profile/email/offline_access,
as used by the official rust-v0.100.0 login/src/server.rs. Current main also
requests api.connectors.read/invoke; those connector permissions are outside
this utility's basic login/export purpose and intentionally omitted. Acceptance
of the reduced scopes by the current hosted login has not been live-tested.
https://github.com/openai/codex/blob/rust-v0.100.0/codex-rs/login/src/server.rs
"""
from __future__ import annotations

import base64
import hashlib
import json
import re
import secrets
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

ISSUER = 'https://auth.openai.com'
CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'
CALLBACK_PORT = 1455
REDIRECT_URI = 'http://127.0.0.1:1455/auth/callback'
SCOPE = 'openid profile email offline_access'


class AuthorizationError(Exception):
    def __init__(self, message, code='authorization_failed', diagnostic=None):
        super().__init__(message)
        self.code = code
        self.diagnostic = diagnostic


def generate_pkce():
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode('ascii')).digest()).rstrip(b'=').decode('ascii')
    return verifier, challenge


def build_authorization_url(state, challenge, email):
    return ISSUER + '/oauth/authorize?' + urlencode({
        'response_type': 'code', 'client_id': CLIENT_ID, 'redirect_uri': REDIRECT_URI,
        'scope': SCOPE, 'code_challenge': challenge, 'code_challenge_method': 'S256',
        'state': state, 'id_token_add_organizations': 'true',
        'codex_cli_simplified_flow': 'true', 'originator': 'codex_cli_rs',
        'login_hint': email, 'prompt': 'login',
    })


def is_secret_origin(url):
    try:
        p = urlsplit(url)
        return (p.scheme == 'https' and p.hostname == 'auth.openai.com'
                and p.port in (None, 443) and not p.username and not p.password)
    except ValueError:
        return False


@dataclass(repr=False)
class PendingCallback:
    event: threading.Event = field(default_factory=threading.Event)
    code: str | None = None
    failed: bool = False


class CallbackHub:
    """One loopback listener, distinct random state per concurrent attempt."""
    def __init__(self, port=CALLBACK_PORT):
        self.lock = threading.Lock()
        self.pending = {}
        hub = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass  # Base handler normally logs the full authorization code URL.

            def do_GET(self):
                if self.headers.get('Host') not in {f'127.0.0.1:{hub.port}', f'localhost:{hub.port}'}:
                    status = 400
                else:
                    status = hub.dispatch(self.path)
                body = b'Authorization received. Return to the local tool.' if status == 200 else b'Invalid or expired callback.'
                self.send_response(status)
                self.send_header('Content-Type', 'text/plain; charset=utf-8')
                self.send_header('Content-Length', str(len(body)))
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Referrer-Policy', 'no-referrer')
                self.end_headers()
                self.wfile.write(body)

        try:
            self.server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
        except OSError:
            raise AuthorizationError('OAuth 回调端口 1455 已被占用或无法绑定；请先结束另一项登录。不会终止已有进程。', 'callback_port_busy') from None
        self.port = self.server.server_port
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def register(self):
        with self.lock:
            state = secrets.token_urlsafe(32)
            while state in self.pending:
                state = secrets.token_urlsafe(32)
            item = PendingCallback()
            self.pending[state] = item
            return state, item

    def dispatch(self, path):
        if len(path) > 16384:
            return 400
        p = urlsplit(path)
        if p.scheme or p.netloc or p.path != '/auth/callback':
            return 404
        q = parse_qs(p.query, keep_blank_values=True)
        if any(len(q.get(k, [])) != 1 for k in ('state',)):
            return 400
        state = q['state'][0]
        with self.lock:
            item = self.pending.get(state)
            if item is None or item.event.is_set():
                return 400
            if 'error' in q:
                item.failed = True
            elif len(q.get('code', [])) == 1 and q['code'][0]:
                item.code = q['code'][0]
            else:
                return 400
            item.event.set()
        return 200

    def release(self, state):
        with self.lock:
            self.pending.pop(state, None)

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)


_hub_lock = threading.Lock()
_hub = None
_hub_users = 0


def _acquire_hub():
    global _hub, _hub_users
    with _hub_lock:
        if _hub is None:
            _hub = CallbackHub()
        _hub_users += 1
        return _hub


def _release_hub(hub, state):
    global _hub, _hub_users
    with _hub_lock:
        hub.release(state)
        _hub_users -= 1
        if not _hub_users:
            hub.close()
            _hub = None


def _claims(token):
    # Claims only come from the fixed, TLS-verified token endpoint. This is not
    # a generic JWT signature verifier and never accepts user-supplied tokens.
    try:
        part = token.split('.')[1]
        value = json.loads(base64.urlsafe_b64decode(part + '=' * (-len(part) % 4)))
        return value if isinstance(value, dict) else {}
    except (ValueError, IndexError, TypeError, AttributeError):
        return {}


def normalize_tokens(tokens, expected_email):
    if not isinstance(tokens, dict) or not all(isinstance(tokens.get(k), str) and tokens[k] for k in ('access_token', 'refresh_token', 'id_token')):
        raise AuthorizationError('官方令牌响应缺少必要字段。', 'invalid_token_response')
    identity = _claims(tokens['id_token'])
    email = identity.get('email')
    if not isinstance(email, str) or email.strip().casefold() != expected_email.strip().casefold():
        raise AuthorizationError('授权身份与导入邮箱不一致或无法核实，已拒绝保存。', 'identity_mismatch')
    auth = identity.get('https://api.openai.com/auth', {})
    if not isinstance(auth, dict):
        auth = {}
    access = _claims(tokens['access_token'])
    access_auth = access.get('https://api.openai.com/auth', {})
    if not isinstance(access_auth, dict):
        access_auth = {}
    result = dict(tokens)
    result['email'] = email.strip().casefold()
    result['account_id'] = auth.get('chatgpt_account_id') or access_auth.get('chatgpt_account_id')
    now = datetime.now(timezone.utc)
    result['last_refresh'] = now.isoformat().replace('+00:00', 'Z')
    expiry = access.get('exp')
    if not isinstance(expiry, (int, float)):
        lifetime = tokens.get('expires_in')
        expiry = now.timestamp() + lifetime if isinstance(lifetime, (int, float)) else None
    if expiry is not None:
        try:
            result['expires_at'] = datetime.fromtimestamp(expiry, timezone.utc).isoformat().replace('+00:00', 'Z')
        except (ValueError, OverflowError, OSError):
            raise AuthorizationError('官方令牌有效期无效。', 'invalid_token_response') from None
    return result


def exchange_code(code, verifier, email, proxy_url=None, timeout=30):
    """Exchange the one-time code with bounded retries on transient network errors.

    Retries reuse the same PKCE verifier, redirect_uri and proxy exit (same IP),
    never mutate credentials, and never retry definitive 4xx rejections.
    """
    import requests
    max_attempts = 5
    last_error = None
    with requests.Session() as session:
        session.trust_env = False
        if proxy_url:
            session.proxies.update({'https': proxy_url})
        for attempt in range(1, max_attempts + 1):
            try:
                response = session.post(ISSUER + '/oauth/token', data={
                    'grant_type': 'authorization_code', 'client_id': CLIENT_ID,
                    'code': code, 'redirect_uri': REDIRECT_URI, 'code_verifier': verifier,
                }, timeout=timeout, allow_redirects=False, verify=True)
                if response.status_code != 200:
                    status = int(response.status_code)
                    if status in (502, 503, 504) and attempt < max_attempts:
                        last_error = AuthorizationError('令牌交换网关暂时不可用，正在重试。', 'token_exchange_failed')
                        time.sleep(min(2.0, attempt))
                        continue
                    raise AuthorizationError(f'官方令牌交换未成功（HTTP {status}），请重新授权。', 'token_exchange_failed')
                try:
                    tokens = response.json()
                except Exception:
                    raise AuthorizationError('令牌交换响应格式无效；未保存任何令牌。', 'token_exchange_failed') from None
                return normalize_tokens(tokens, email)
            except AuthorizationError as err:
                if getattr(err, 'code', '') == 'invalid_token_response' or str(err).startswith('官方令牌交换未成功（HTTP '):
                    raise
                last_error = err
                if attempt < max_attempts:
                    time.sleep(min(2.0, attempt))
            except Exception:
                last_error = AuthorizationError('令牌交换连接失败或响应无效；未保存任何令牌。', 'token_exchange_failed')
                if attempt < max_attempts:
                    time.sleep(min(2.0, attempt))
    raise last_error or AuthorizationError('令牌交换连接失败或响应无效；未保存任何令牌。', 'token_exchange_failed')


def _visible(page, selector):
    for item in page.locator(selector).all():
        if item.is_visible() and item.is_enabled():
            return item
    return None


def _raise_if_cancelled(cancel_event):
    if cancel_event is not None and cancel_event.is_set():
        raise AuthorizationError('授权已取消。', 'cancelled')


def _submit(field, cancel_event=None):
    # Submit only the field's own form, never an unrelated social-login button.
    _raise_if_cancelled(cancel_event)
    field.press('Enter', timeout=2500)
    _raise_if_cancelled(cancel_event)


def _normalized_text(text):
    return ' '.join(text.split()).casefold()


def _factor_kind(text):
    text = _normalized_text(text)
    compact = re.sub(r'\s+', '', text)
    # Explicit email/SMS challenge wording takes precedence over authenticator
    # references; a generic numeric input or "sent a code" is not a factor.
    if any(x in text for x in ('text message', 'sms verification', 'sms code', 'code via sms')) or '短信' in compact:
        return 'sms'
    if any(x in text for x in ('sent to your email', 'check your email', 'check your inbox', 'email verification',
                               'email code', 'code sent to your email', 'resend email', 'resend verification email')) or any(x in compact for x in (
                                   '发送至您的邮箱', '查看您的电子邮件', '查看你的电子邮件',
                                   '查看你的邮箱', '查看您的邮箱', '查看你的邮件', '邮箱验证码', '邮件验证码',
                                   '检查你的收件箱', '检查您的收件箱', '重新发送电子邮件')):
        return 'email'
    if re.search(r'authenticat(?:or|ion)\s+(?:app(?:lication)?|code)', text) or any(x in compact for x in (
            '身份验证器', '身份验证应用', '验证器应用')):
        return 'authenticator'
    return 'other'


AUTHENTICATOR_OPTION = re.compile(
    r'(?:use|choose|try|verify\s+with|continue\s+with|use\s+your).*?authenticator'
    r'|authenticator\s+app(?:lication)?|身份验证器(?:应用|app|应用程序)?|验证器应用|使用验证器|使用身份验证器',
    re.I,
)
EMAIL_ALTERNATIVE = re.compile(
    r'(?:try|use|choose|select|other|another).*?(?:way|method|option|verification)|'
    r'(?:其他|另一|其它).{0,8}(?:方式|方法|验证)', re.I,
)
PUSH_EMAIL_OPTION = re.compile(
    r'^(?:(?:try|use|via|continue\s+with)\s+e-?mail(?:\s+(?:instead|address))?|e-?mail)$|'
    r'^(?:试试|尝试|尝试使用|使用|通过|改用|用)?(?:电子邮件|电子邮箱|邮箱)(?:验证|接收验证码|收验证码|登录|继续)?$',
    re.I,
)
PUSH_EMAIL_TRANSITION_SECONDS = 8
PUSH_EMAIL_MAX_TRIES = 3
FACTOR_CHOICE_TRANSITION_SECONDS = 4
PASSWORD_CHOICE = re.compile(
    r'^(?:(?:use|enter)(?:\s+(?:your|a))?\s+password(?:\s+instead)?|'
    r'(?:log\s*in|sign\s*in|continue)\s+(?:using|with)\s+(?:a\s+|your\s+)?password|'
    r'(?:使用|改用|输入)(?:您的|你的)?密码(?:继续|繼續|登录|登入)?|'
    r'(?:使用|改用|輸入)(?:您的|你的)?密碼(?:继续|繼續|登录|登入)?|'
    r'密码(?:登录|登入)|密碼(?:登录|登入))$', re.I)
PASSWORD_CHOICE_TRANSITION_SECONDS = 6


def _password_choice_origin(page, allow_chatgpt=False):
    if is_secret_origin(page.url):
        return True
    if not allow_chatgpt:
        return False
    try:
        parsed = urlsplit(page.url)
        if (parsed.scheme != 'https' or parsed.hostname != 'chatgpt.com'
                or parsed.port not in (None, 443) or parsed.username or parsed.password):
            return False
        if parsed.path.startswith('/auth/'):
            return True
        for dialog in page.get_by_role('dialog').all():
            if not dialog.is_visible():
                continue
            headings = ' '.join(x.inner_text() for x in dialog.get_by_role('heading').all() if x.is_visible())
            if re.search(r'log\s*in|sign\s*in|welcome back|登录|登入', headings, re.I):
                return True
    except Exception:
        pass
    return False


def _password_navigation_pending(attempts):
    stamps = [float(value.split(':', 1)[1]) for value in attempts
              if value.startswith('password_navigation_at:')]
    return bool(stamps) and time.monotonic() - max(stamps) < PASSWORD_CHOICE_TRANSITION_SECONDS


def _choose_password_option(page, attempts, cancel_event=None, *, allow_chatgpt=False):
    """Prefer an explicitly offered password method, never fabricate a route.

    A successful choice is made only once per login. A failed click is allowed
    at most one later retry; no email send/resend control is ever clicked here.
    """
    if ('password' in attempts or 'totp' in attempts or 'password_choice' in attempts
            or not _password_choice_origin(page, allow_chatgpt)):
        return False
    # A real password field takes precedence over selecting another method.
    if any(x.is_visible() for x in page.locator('input[type="password"]').all()):
        return False
    tries = [float(x.split(':', 1)[1]) for x in attempts if x.startswith('password_choice_try_at:')]
    if len(tries) >= 2 or tries and time.monotonic() - max(tries) < 2:
        return False
    candidates = []
    for item in page.locator('button, a, [role="button"]').all():
        if not item.is_visible() or not item.is_enabled():
            continue
        labels = (item.inner_text(), item.get_attribute('aria-label') or '', item.get_attribute('title') or '')
        if any(PASSWORD_CHOICE.fullmatch(_normalized_text(label)) for label in labels if label):
            if item.evaluate('(e) => e.tagName.toLowerCase()') == 'a':
                href = item.get_attribute('href') or ''
                local_href = href.startswith('#') or (href.startswith('/') and not href.startswith('//'))
                if not local_href and not is_secret_origin(href):
                    try:
                        p = urlsplit(href)
                        if not (allow_chatgpt and p.scheme == 'https' and p.hostname == 'chatgpt.com'
                                and p.port in (None, 443) and not p.username and not p.password):
                            continue
                    except ValueError:
                        continue
            candidates.append(item)
    if len(candidates) != 1:
        return False
    _raise_if_cancelled(cancel_event)
    attempts.add('password_choice_try_at:' + str(time.monotonic()))
    candidates[0].click(timeout=2500)
    attempts.add('password_choice')
    attempts.add('password_navigation_at:' + str(time.monotonic()))
    _raise_if_cancelled(cancel_event)
    return True


def _observed_factor(page, text):
    """Use current challenge headings, not the fact that a menu was clicked.

    Hosted pages may retain old email help below a new Authenticator heading.
    Conversely, clicking an alternative must never turn an unchanged email/SMS
    challenge into TOTP. Multiple contradictory headings remain ambiguous.
    """
    body_factor = _factor_kind(text)
    try:
        headings = ' '.join(h.inner_text() for h in page.get_by_role('heading').all()
                            if h.is_visible())
        heading_factor = _factor_kind(headings)
        if heading_factor in ('email', 'sms'):
            return heading_factor
        if heading_factor == 'authenticator':
            return 'authenticator'
    except Exception:
        pass
    return body_factor


def _factor_navigation_pending(attempts):
    stamps = [float(value.split(':', 1)[1]) for value in attempts
              if value.startswith('factor_navigation_at:')]
    return bool(stamps) and time.monotonic() - max(stamps) < FACTOR_CHOICE_TRANSITION_SECONDS


def _choose_authenticator_option(page, text, attempts):
    """Select an explicitly offered authenticator factor; never guess from an OTP input.

    Some hosted login pages land on an email-OTP screen after the password even when
    the account has an authenticator configured.  If the page visibly offers a
    clearly-labelled authenticator option, clicking it is a normal user action and
    lets the next poll fill the imported TOTP.  Generic "other method" is only
    clicked while the current page is explicitly an email challenge; no arbitrary
    controls are touched.
    """
    if 'factor_choice_authenticator' in attempts or 'totp' in attempts:
        return False
    current_factor = _observed_factor(page, text)
    selecting_from_menu = 'factor_choice_other_method' in attempts
    if not is_secret_origin(page.url) or (current_factor not in ('email', 'other')
            and not (selecting_from_menu and current_factor == 'authenticator')):
        return False
    candidates = []
    try:
        # Iterate the small set of interactive elements and inspect their
        # accessible/visible label.  Playwright's role-name regex can miss
        # labels split across nested spans on the hosted page.
        for item in page.locator('button, a, [role="button"]').all():
            if not item.is_visible() or not item.is_enabled():
                continue
            label = ' '.join(filter(None, (
                item.inner_text(), item.get_attribute('aria-label'), item.get_attribute('title'))))
            if AUTHENTICATOR_OPTION.search(_normalized_text(label)):
                candidates.append(item)
        explicit_authenticator = bool(candidates)
        if not candidates and current_factor == 'email' and 'factor_choice_other_method' not in attempts:
            # A single generic alternative is safe only on a page already identified
            # as email verification; it must be a visible enabled button/link.
            for item in page.locator('button, a, [role="button"]').all():
                if not item.is_visible() or not item.is_enabled():
                    continue
                label = ' '.join(filter(None, (
                    item.inner_text(), item.get_attribute('aria-label'), item.get_attribute('title'))))
                if EMAIL_ALTERNATIVE.search(_normalized_text(label)):
                    candidates.append(item)
    except Exception:
        return False
    if len(candidates) != 1:
        return False
    candidates[0].click(timeout=2500)
    attempts.add('factor_choice_authenticator' if explicit_authenticator else 'factor_choice_other_method')
    attempts.add('factor_navigation_at:' + str(time.monotonic()))
    return True


def _is_push_auth_page(page, text=''):
    """Official push-approval page ('open ChatGPT on ...' offering '试试电子邮件')."""
    if not is_secret_origin(page.url):
        return False
    try:
        path = (urlsplit(page.url).path or '').lower()
    except Exception:
        path = ''
    if '/push-auth' in path:
        return True
    compact = re.sub(r'\s+', '', _normalized_text(text or ''))
    if not compact:
        return False
    return (
        ('批准此请求后即可继续' in compact and 'chatgpt' in compact)
        or ('approve this request' in compact and 'chatgpt' in compact)
        or ('重新发送提示' in compact and ('上打开' in compact or 'chatgpt' in compact))
        or ('resend prompt' in compact and 'chatgpt' in compact)
    )


def _push_email_tries(attempts):
    out = []
    for item in attempts:
        if isinstance(item, str) and item.startswith('push_email_try_at:'):
            try:
                out.append(float(item.split(':', 1)[1]))
            except ValueError:
                pass
    return out


def _choose_push_email_option(page, text, account, attempts, cancel_event=None, on_status=None, manual_wait=False):
    """Switch an official push-approval screen to email verification.

    Never clicks resend-prompt and never guesses buttons. Bounded retries keep
    the loop from hammering a page that does not advance. Returns None when the
    current page is not a push-auth screen, otherwise a normal step action.
    """
    if not _is_push_auth_page(page, text):
        return None
    if _visible(page, 'input[type="password"], input[autocomplete="one-time-code"], '
                     'input[name="code"], input[name="otp"], input[inputmode="numeric"]') is not None:
        # SPA transition can keep /push-auth URL while mounting an OTP field:
        # hand back to normal factor detection instead of forcing manual mode.
        return None
    if not (account.get('mail_code_url') or manual_wait):
        return 'manual'
    tries = _push_email_tries(attempts)
    now = time.monotonic()
    if tries and now - max(tries) < PUSH_EMAIL_TRANSITION_SECONDS:
        return 'factor_pending'
    if len(tries) >= PUSH_EMAIL_MAX_TRIES:
        return 'manual'
    candidates = []
    try:
        for item in page.locator('button, a, [role="button"]').all():
            try:
                if not item.is_visible() or not item.is_enabled():
                    continue
                labels = (
                    item.inner_text() or '',
                    item.get_attribute('aria-label') or '',
                    item.get_attribute('title') or '',
                )
                if any(PUSH_EMAIL_OPTION.fullmatch(_normalized_text(x)) for x in labels if x and x.strip()):
                    candidates.append(item)
            except Exception:
                continue
    except Exception:
        candidates = []
    if len(candidates) != 1:
        return 'factor_pending' if tries else 'manual'
    _raise_if_cancelled(cancel_event)
    try:
        candidates[0].click(timeout=2500)
    except Exception:
        return 'waiting'
    _raise_if_cancelled(cancel_event)
    stamp = time.monotonic()
    attempts.add('push_email_choice')
    attempts.add('push_email_try_at:' + str(stamp))
    attempts.add('factor_navigation_at:' + str(stamp))
    _progress(on_status, attempts, 'push_email', '检测到设备推送批准页，已自动点击「试试电子邮件」，改用邮箱验证码。')
    return 'factor_pending'


def _page_diagnostic(page, attempts):
    """Only finite categories/counts/booleans, never DOM strings or values."""
    result = {
        'stage': 'after_totp' if 'totp' in attempts else ('after_password' if 'password' in attempts else 'before_password'),
        'heading_category': 'other', 'visible_code_inputs': 0,
        'last_action': next((x for x in ('consent', 'totp_retry', 'totp', 'password', 'email') if x in attempts), 'none'),
        'has_submit_button': False,
    }
    try:
        heading_text = ' '.join(h.inner_text() for h in page.get_by_role('heading').all() if h.is_visible())
        category = _factor_kind(heading_text)
        if category == 'other' and any(x in _normalized_text(heading_text) for x in (
                'security confirmation', 'confirm your', '安全确认', '确认身份')):
            category = 'security_confirmation'
        result['heading_category'] = category
        result['visible_code_inputs'] = min(99, sum(1 for x in page.locator(
            'input[autocomplete="one-time-code"], input[name="code"], input[name="otp"], input[inputmode="numeric"]'
        ).all() if x.is_visible()))
        result['has_submit_button'] = any(x.is_visible() for x in page.get_by_role(
            'button', name=re.compile(r'^(Continue|Submit|Verify|Allow|Authorize|继续|提交|验证|允许|授权)$', re.I)
        ).all())
    except Exception:
        pass
    return result


def _confirm_codex_consent(page, text, attempts):
    """Click only an identifiable basic Codex grant, at most once per flow."""
    if not is_secret_origin(page.url) or 'consent' in attempts:
        return False
    params = parse_qs(urlsplit(page.url).query)
    if 'client_id' in params and params['client_id'] != [CLIENT_ID]:
        return False
    # Consent is never inferred from the Continue button alone, URL, or the
    # presence of a Codex logo. Require an explicit Codex sign-in/grant heading.
    heading_pattern = re.compile(
        r'(?:sign in to|log in to|continue to|authorize|connect to|登录到?|登入|授权|连接到?)\s*codex'
        r'|use your chatgpt account to sign in to codex|codex', re.I)
    headings = page.get_by_role('heading').all()
    recognized = any(h.is_visible() and heading_pattern.fullmatch(_normalized_text(h.inner_text()))
                     for h in headings)
    if not recognized:
        return False
    # A standard grant must describe the requested account/profile sharing.
    grant_text = any(x in text for x in (
        'will share', 'share your', 'access your', 'allow codex',
        'by continuing', 'you agree', '将共享', '将分享', '共享您的', '分享你的',
        '允许 codex', '继续即表示', '继续操作即表示'))
    if not grant_text:
        return False
    challenge_words = (
        'captcha', 'verify', 'verification', 'authenticator', 'enter a code',
        'enter the code', 'check your email', 'text message', 'security check',
        'sso', 'single sign-on', '验证码', '验证身份', '身份验证', '验证器', '短信', '单点登录',
    )
    if any(word in text for word in challenge_words):
        return False
    # Even unrecognized code inputs / embedded challenges block auto-confirm.
    if any(x.is_visible() for x in page.locator('input:not([type="hidden"]), textarea, select, iframe').all()):
        return False
    buttons = [b for b in page.get_by_role(
        'button', name=re.compile(r'^(Allow|Authorize|Continue|允许|授权|继续)$', re.I)
    ).all() if b.is_visible() and b.is_enabled()]
    if len(buttons) != 1:
        return False
    attempts.add('consent')  # Do not retry if a click triggers a slow navigation.
    buttons[0].click(timeout=2500)
    return True


def _totp_generator(secret):
    import pyotp
    value = secret.strip()
    generator = pyotp.parse_uri(value) if value.lower().startswith('otpauth://') else pyotp.TOTP(value.replace(' ', ''))
    if not isinstance(generator, pyotp.TOTP):
        raise ValueError('Only authenticator-app TOTP is supported')
    return generator


def _totp_code(secret):
    return _totp_generator(secret).now()


def _fresh_totp(secret, cancel_event, deadline, after_step=None):
    generator = _totp_generator(secret)
    while True:
        if cancel_event is not None and cancel_event.is_set():
            raise AuthorizationError('授权已取消。', 'cancelled')
        if deadline is not None and time.monotonic() >= deadline:
            raise AuthorizationError('授权总等待时间已到。', 'timeout')
        now = time.time()
        step = int(now // generator.interval)
        if generator.interval - now % generator.interval >= 8 and (after_step is None or step > after_step):
            return generator.at(now), step
        if cancel_event is not None:
            cancel_event.wait(0.2)
        else:
            time.sleep(0.2)


def _progress(on_status, attempts, stage, message):
    marker = 'reported_' + stage
    if on_status is not None and marker not in attempts:
        attempts.add(marker)
        on_status('running', message)


VERIFICATION_MESSAGE = '登录页被站点验证拦截，尚未进入邮箱/密码校验；需要在普通浏览器完成人工验证'


def _verification_gate(page):
    if not is_secret_origin(page.url):
        return False
    try:
        title = page.title().strip().lower()
    except Exception:
        return False  # Failed/closed navigation may not have a readable title.
    return any(x in title for x in ('just a moment', 'checking your browser', '请稍候', '请稍等'))


def _navigate_login(page, url, deadline, manual_wait=False, cancel_event=None):
    """Navigate to OAuth login with bounded refresh retries on transient proxy drops.

    Re-navigating the exact same authorize URL (same state and PKCE challenge)
    behaves like a normal user browser refresh and does not start a new state.
    """
    last_error = None
    max_attempts = 4
    for attempt in range(1, max_attempts + 1):
        _raise_if_cancelled(cancel_event)
        try:
            # Commit returns before slow page resources finish. Pump DOM readiness in
            # short slices, so Stop is not stuck behind a 30-second load-state wait.
            response = page.goto(url, wait_until='commit',
                                 timeout=max(1, min(30000, int((deadline - time.monotonic()) * 1000))))
            _raise_if_cancelled(cancel_event)
            load_deadline = min(deadline, time.monotonic() + 30)
            while True:
                _raise_if_cancelled(cancel_event)
                remaining = load_deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError()
                try:
                    page.wait_for_load_state('domcontentloaded', timeout=max(1, min(1000, int(remaining * 1000))))
                    break
                except Exception as error:
                    _raise_if_cancelled(cancel_event)
                    if type(error).__name__ != 'TimeoutError':
                        raise
            _raise_if_cancelled(cancel_event)
        except AuthorizationError:
            raise
        except Exception as error:
            _raise_if_cancelled(cancel_event)
            # Never forward Playwright exception strings: they include full URLs.
            if _verification_gate(page):
                if manual_wait:
                    return
                raise AuthorizationError(VERIFICATION_MESSAGE, 'browser_verification_required') from None
            last_error = error
            if attempt < max_attempts and time.monotonic() < deadline - 5:
                # Transient proxy/network drop: retry once the page is about:blank
                # or even after an error page (error page is not a loaded form).
                if cancel_event is not None:
                    cancel_event.wait(min(2.0, attempt))
                else:
                    time.sleep(min(2.0, attempt))
                continue
            kind = '超时' if type(error).__name__ == 'TimeoutError' else '网络或浏览器错误'
            raise AuthorizationError('登录页导航失败（' + kind + '），尚未完成登录。', 'navigation_failed') from None
        if _verification_gate(page):
            if manual_wait:
                return
            raise AuthorizationError(VERIFICATION_MESSAGE, 'browser_verification_required')
        if response is not None and not 200 <= response.status < 300:
            status = int(response.status)
            if status in (502, 503, 504) and attempt < max_attempts and time.monotonic() < deadline - 5:
                if cancel_event is not None:
                    cancel_event.wait(1.0)
                else:
                    time.sleep(1.0)
                continue
            raise AuthorizationError(f'登录页导航失败（HTTP {status}），尚未完成登录。', 'navigation_failed')
        return


def _is_create_password_page(page, text):
    """Identify official signup / create-account password pages so we never POST registration."""
    try:
        path = (urlsplit(page.url).path or '').lower()
    except Exception:
        path = ''
    compact = re.sub(r'\s+', '', text)
    return (
        '/create-account' in path
        or any(x in compact for x in ('创建密码', '創建密碼', '你将使用此密码登录', '你將使用此密碼登入', '账户已存在', '帳戶已存在'))
        or any(x in text for x in ('create a password', 'create your password', 'username_already_exists'))
    )


def _recover_create_password_page(page, attempts, cancel_event, on_status=None):
    """Navigate away from signup/create-password back to official /log-in, bounded attempts."""
    navs = [float(x.split(':', 1)[1]) for x in attempts if x.startswith('create_pw_recover_at:')]
    now = time.monotonic()
    if navs and now - max(navs) < 4:
        return 'factor_pending'
    if len(navs) >= 3:
        raise AuthorizationError('官网将账号分流到注册创建密码页，自动切回登录页未完成，请单独手动验证。', 'page_unrecognized')
    _raise_if_cancelled(cancel_event)
    # Prefer an explicit official login link (已有账户？请登录 / Log in)
    clicked = False
    for link in page.locator('a, button').all():
        try:
            if not link.is_visible():
                continue
            label = _normalized_text(link.inner_text() or '')
            href = link.get_attribute('href') or ''
            if href and '/create-account' in href:
                continue
            if any(x in label for x in ('请登录', '请登入', '去登录', '去登入', '已有账户', '已有帳戶', 'log in', 'sign in')) and len(label) <= 30:
                link.click(timeout=2500)
                clicked = True
                break
        except Exception:
            continue
    if not clicked:
        page.goto('https://auth.openai.com/log-in', wait_until='commit', timeout=20000)
    attempts.add('create_pw_recover_at:' + str(now))
    _progress(on_status, attempts, 'create_pw_recover', '官网进入注册页，已自动切回登录页处理。')
    return 'factor_pending'


def _password_submit_count(attempts):
    for x in attempts:
        if isinstance(x, str) and x.startswith('password_submit_count:'):
            try:
                return int(x.split(':', 1)[1])
            except ValueError:
                return 0
    return 0


def _last_password_submit_at(attempts):
    stamps = []
    for x in attempts:
        if isinstance(x, str) and x.startswith('password_submit_at:'):
            try:
                stamps.append(float(x.split(':', 1)[1]))
            except ValueError:
                pass
    return max(stamps) if stamps else None


def _record_password_submit(attempts):
    prev_count = _password_submit_count(attempts)
    for x in list(attempts):
        if isinstance(x, str) and (x.startswith('password_submit_at:') or x.startswith('password_submit_count:')):
            attempts.discard(x)
    attempts.add('password_submit_count:' + str(prev_count + 1))
    attempts.add('password_submit_at:' + str(time.monotonic()))


def _click_password_submit(page, password, cancel_event):
    """Click the form's real submit button so React handlers run reliably; fallback to Enter."""
    _raise_if_cancelled(cancel_event)
    try:
        for btn in page.locator('button[type="submit"]').all():
            try:
                if btn.is_visible() and btn.is_enabled():
                    btn.click(timeout=2500)
                    return
            except Exception:
                continue
    except Exception:
        pass
    try:
        buttons = page.locator('button:not([type])').all()
    except Exception:
        buttons = []
    for b in buttons:
        try:
            if not b.is_visible() or not b.is_enabled():
                continue
            label = _normalized_text(b.inner_text() or '')
            if label in ('继续', '继续登录', 'continue', 'log in', 'sign in', '登录', '登入', 'submit'):
                b.click(timeout=2500)
                return
        except Exception:
            continue
    _submit(password, cancel_event)


def _is_openai_error_page(page, text):
    """Official 'Oops / 糟糕，出错了' error page. Pure string check, no extra DOM calls."""
    url = page.url if isinstance(page.url, str) else ''
    if not is_secret_origin(url):
        return False
    try:
        path = (urlsplit(url).path or '').lower()
    except Exception:
        path = ''
    if path == '/error' or path.startswith('/error/'):
        return True
    compact = re.sub(r'\s+', '', text or '')
    return ('糟糕，出错了' in compact or 'oops!somethingwentwrong' in compact
            or 'oops,somethingwentwrong' in compact)


def _automate_step(page, account, attempts, on_status=None, cancel_event=None, deadline=None, manual_wait=False):
    """Return a fixed status, never DOM text or exception details."""
    _raise_if_cancelled(cancel_event)
    if not is_secret_origin(page.url):
        return 'manual'
    if _verification_gate(page):
        raise AuthorizationError(VERIFICATION_MESSAGE, 'browser_verification_required')
    text = _normalized_text(page.locator('body').inner_text(timeout=2500))
    _raise_if_cancelled(cancel_event)
    if any(x in text for x in ('account_deactivated', 'account has been deactivated', 'account has been deleted', '账号已停用', '账户已停用', '账号已删除', '账户已删除', '已删除或停用', 'deleted or deactivated')) or re.search(r'(?:账号|账户|帐户).{0,8}(?:删除|停用|禁用)', text):
        raise AuthorizationError('账号已删除或停用，已停止授权。', 'account_deactivated')
    if any(x in text for x in ('incorrect password', 'invalid password', 'wrong password', '密码错误', '密码不正确', '邮箱或密码不正确', '电子邮箱地址或密码不正确', '邮箱地址或密码不正确', 'email or password is incorrect', 'incorrect email or password', 'invalid email or password')):
        raise AuthorizationError('页面明确提示账号或密码错误，已停止；不会猜测或重试密码。', 'invalid_password')
    if any(x in text for x in ('captcha', 'verify you are human', 'checking your browser', '验证您是人类', '验证你是真人')):
        return 'captcha_required'
    if _is_create_password_page(page, text):
        return _recover_create_password_page(page, attempts, cancel_event, on_status)
    password = _visible(page, 'input[type="password"]')
    if password is not None:
        if 'password' not in attempts:
            # Some hosted login versions display both fields together. Fill the
            # current imported identity before password submission.
            email = _visible(page, 'input[type="email"], input[name="username"], input[autocomplete="username"]')
            if email is not None and 'email' not in attempts:
                email.fill(account['email'], timeout=2500)
                attempts.add('email')
                _progress(on_status, attempts, 'email', '已自动填写当前账号邮箱。')
            attempts.add('password')
            _raise_if_cancelled(cancel_event)
            password.fill(account['password'], timeout=2500)
            _click_password_submit(page, password, cancel_event)
            _record_password_submit(attempts)
            _progress(on_status, attempts, 'password', '已提交密码，等待官方验证结果。')
            return 'waiting'
        # Bounded recovery for swallowed client-side submits (e.g. Enter pressed before
        # Cloudflare Turnstile / React submit handler is ready): only if the password form
        # is still sitting unchanged without any error banner for >= 8 seconds, click the
        # submit button one more time (at most 2 submissions per browser run, never guesses).
        last_ts = _last_password_submit_at(attempts)
        cnt = _password_submit_count(attempts)
        if cnt < 2 and (last_ts is None or time.monotonic() - last_ts >= 8):
            _raise_if_cancelled(cancel_event)
            password.fill(account['password'], timeout=2500)
            _click_password_submit(page, password, cancel_event)
            _record_password_submit(attempts)
            _progress(on_status, attempts, 'password_resubmit', '密码表单仍未推进，已补点一次提交按钮（上限两次）。')
        return 'waiting'
    push_action = _choose_push_email_option(page, text, account, attempts, cancel_event, on_status, manual_wait=manual_wait)
    if push_action is not None:
        return push_action
    if _choose_password_option(page, attempts, cancel_event):
        _progress(on_status, attempts, 'password_choice', '已选择官网提供的密码登录方式。')
        return 'factor_pending'
    if _password_navigation_pending(attempts):
        return 'factor_pending'
    rejected = any(x in text for x in ('invalid code', 'incorrect code', 'code is incorrect')) or any(x in re.sub(r'\s+', '', text) for x in ('验证码不正确', '验证码错误'))
    if account.get('totp_secret') and _choose_authenticator_option(page, text, attempts):
        _raise_if_cancelled(cancel_event)
        message = ('已选择页面提供的身份验证器验证方式，等待页面确认。'
                   if 'factor_choice_authenticator' in attempts else '已打开其他验证方式，等待明确的身份验证器选项。')
        _progress(on_status, attempts, 'factor_choice', message)
        return 'factor_pending'
    factor = _observed_factor(page, text)
    if factor in ('email', 'other') and _factor_navigation_pending(attempts):
        return 'factor_pending'
    authenticator = factor == 'authenticator'
    if rejected and 'totp' in attempts and factor not in ('email', 'sms'):
        retry_at = next((float(x.split(':')[1]) for x in attempts if x.startswith('totp_retry_at:')), None)
        if retry_at is not None and time.monotonic() - retry_at < 2:
            return 'waiting'  # Allow the old inline error to clear after submit.
        if 'totp_retry' in attempts or not authenticator:
            raise AuthorizationError('身份验证器验证码再次被拒绝，已停止；请核对密钥和系统时间。', 'totp_rejected')

    email = _visible(page, 'input[type="email"], input[name="username"], input[autocomplete="username"]')
    if email is not None:
        if 'email' not in attempts:
            attempts.add('email')
            email.fill(account['email'], timeout=2500)
            _progress(on_status, attempts, 'email', '已自动填写当前账号邮箱。')
            _submit(email, cancel_event)
        return 'waiting'
    otp = _visible(page, 'input[autocomplete="one-time-code"], input[name="code"], input[name="otp"], input[inputmode="numeric"]')
    if otp is not None:
        # An OTP field alone is NOT evidence of an authenticator challenge.
        if factor in ('email', 'sms'):
            return 'sms_otp_required' if factor == 'sms' else 'email_otp_required'
        if authenticator and account.get('totp_secret') and ('totp' not in attempts or rejected):
            try:
                previous = next((int(x.split(':')[1]) for x in attempts if x.startswith('totp_step:')), None)
                if rejected:
                    attempts.add('totp_retry')
                    _progress(on_status, attempts, 'totp_retry', '动态验证码被拒绝，等待下一个有效时间步后仅重试一次。')
                code, step = _fresh_totp(account['totp_secret'], cancel_event, deadline, previous if rejected else None)
            except AuthorizationError:
                raise
            except Exception:
                raise AuthorizationError('身份验证器密钥格式无效或无法生成动态验证码，请核对该账号配置。', 'invalid_totp') from None
            attempts.add('totp')
            attempts.add('totp_step:' + str(step))
            _raise_if_cancelled(cancel_event)
            otp.fill(code, timeout=2500)
            _submit(otp, cancel_event)
            if rejected:
                attempts.add('totp_retry_at:' + str(time.monotonic()))
            _progress(on_status, attempts, 'totp', '已提交身份验证器动态验证码，等待官方验证结果。')
            return 'waiting'
        if authenticator:
            return 'waiting' if 'totp' in attempts else 'manual_required'
        # Hydrated login pages can mount the input before their factor heading.
        # Never choose a factor from the input alone or send a TOTP speculatively.
        return 'factor_pending'
    if _confirm_codex_consent(page, text, attempts):
        _progress(on_status, attempts, 'consent', '已确认标准 Codex 授权，等待官方回调。')
        return 'waiting'
    if any(x in text for x in ('single sign-on', 'sign in with google', 'sign in with microsoft', '单点登录', '使用 google', '使用 microsoft')):
        return 'sso_required'
    if _is_openai_error_page(page, text):
        return 'oauth_error_page'
    return 'manual'  # Unknown page receives a bounded transition grace period.


MANUAL_MESSAGES = {
    'browser_verification_required': VERIFICATION_MESSAGE + '；此窗口会保留等待你操作。',
    'captcha_required': '需要人工完成人机验证，请选择显示所选授权窗口。',
    'email_otp_required': '需要人工输入邮箱验证码，请选择显示所选授权窗口。',
    'sms_otp_required': '需要人工输入短信验证码，请选择显示所选授权窗口。',
    'sso_required': '需要人工完成 SSO 登录，请选择显示所选授权窗口。',
    'manual_required': '需要人工完成身份验证，请选择显示所选授权窗口。',
    'page_unrecognized': '页面未继续推进，需要人工检查；请选择显示所选授权窗口。',
}


def _prepare_mail_code_session(account, cancel_event, deadline):
    """Capture the inbox baseline before this login can trigger a new email.

    Mailbox transport errors are not authentication success/failure. Accounts
    without a configured URL keep the old manual-email behavior unchanged.
    """
    _raise_if_cancelled(cancel_event)
    if not account.get('mail_code_url'):
        return None
    source = None
    try:
        from mail_codes import MailCodeSession
        source = MailCodeSession(account['mail_code_url'], account['email'], cancel_event, deadline)
        source.prepare()
        _raise_if_cancelled(cancel_event)
        return source
    except AuthorizationError:
        if source is not None:
            try:
                source.close()
            except Exception:
                pass
        raise
    except Exception:
        if source is not None:
            try:
                source.close()
            except Exception:
                pass
        _raise_if_cancelled(cancel_event)
        return None


def _is_email_otp_target(page, text, attempts):
    """Email factor check; post-push pages may use a neutral heading with a code box."""
    factor = _observed_factor(page, text)
    if factor == 'email':
        return True
    # Never send mailbox codes to authenticator or SMS pages, even after push click.
    return factor == 'other' and 'push_email_choice' in attempts


def _email_code_action(page, account, attempts, mail_source, cancel_event, deadline, on_stage=None):
    """Submit at most one fresh mailbox code, only on an explicit email factor.

    Returns submitted/waiting/manual. Fetching/submitting a code is never proof
    of login success; callers must still observe the normal official result.
    """
    _raise_if_cancelled(cancel_event)
    if mail_source is None or not is_secret_origin(page.url):
        return 'manual'
    # The mailbox link is a backup for an explicit additional email factor,
    # never the default passwordless login path. A caller must first have
    # submitted this account's normal password in the current login attempt.
    if 'password' not in attempts:
        return 'manual'
    if _password_navigation_pending(attempts) or _factor_navigation_pending(attempts):
        return 'waiting'
    if 'email_code_submitted' in attempts:
        submitted_at = next((float(x.split(':', 1)[1]) for x in attempts
                             if x.startswith('email_code_submit_at:')), 0)
        return 'waiting' if time.monotonic() - submitted_at < 8 else 'manual'
    if 'email_code_attempted' in attempts:
        return 'manual'
    text = _normalized_text(page.locator('body').inner_text(timeout=1000))
    if not _is_email_otp_target(page, text, attempts):
        return 'manual'
    selector = 'input[autocomplete="one-time-code"],input[name="code"],input[name="otp"],input[inputmode="numeric"]'
    otp = _visible(page, selector)
    if otp is None:
        return 'manual'
    attempts.add('email_code_attempted')
    if on_stage is not None:
        on_stage('email_code_fetch')
    remaining = max(0, deadline - time.monotonic())
    if remaining < 1:
        return 'manual'
    try:
        code = mail_source.poll_code(timeout_seconds=min(45, remaining))
    except Exception:
        _raise_if_cancelled(cancel_event)
        return 'manual'
    _raise_if_cancelled(cancel_event)
    if not isinstance(code, str) or not re.fullmatch(r'[0-9]{6}', code):
        return 'manual'
    # The page may have redirected while inbox polling was active. Recheck the
    # exact origin and factor immediately before touching the form.
    if not is_secret_origin(page.url):
        return 'manual'
    text = _normalized_text(page.locator('body').inner_text(timeout=1000))
    if not _is_email_otp_target(page, text, attempts):
        return 'manual'
    otp = _visible(page, selector)
    if otp is None:
        return 'manual'
    otp.fill(code, timeout=2500)
    _submit(otp, cancel_event)
    attempts.add('email_code_submitted')
    attempts.add('email_code_submit_at:' + str(time.monotonic()))
    if on_stage is not None:
        on_stage('email_code_submitted')
    return 'submitted'


EMAIL_POLL_MAX_ROUNDS = 4
EMAIL_POLL_COOLDOWN_SECONDS = 8


def _wait_for_callback(page, browser, callback, account, on_status, cancel_event,
                       deadline, manual_wait=False, idle_seconds=20, window_guard=None,
                       factor_grace_seconds=10, password_transition_seconds=35,
                       mail_code_session=None, start_url=None):
    attempts, fingerprint, idle_since = set(), None, time.monotonic()
    last_manual = None
    factor_since = None
    email_poll_rounds, email_next_poll_at = 0, 0.0
    error_restarts, last_error_restart_at = 0, 0.0

    def ended(message, code, diagnostic=None):
        # Ending an operation does not erase a factor actually observed in this
        # window. Queue liveness remains independent of account diagnosis.
        if last_manual in MANUAL_MESSAGES:
            return AuthorizationError(message + '；' + MANUAL_MESSAGES[last_manual],
                                      last_manual, diagnostic)
        return AuthorizationError(message, code, diagnostic)

    while not callback.event.is_set():
        if window_guard is not None:
            window_guard.check()
        if cancel_event.is_set():
            raise ended('本轮已停止', 'cancelled')
        now = time.monotonic()
        if now >= deadline:
            raise ended('本轮等待时间已到', 'timeout', _page_diagnostic(page, attempts))
        if not browser.is_connected() or page.is_closed():
            raise ended('授权窗口已关闭', 'browser_closed')
        try:
            visible_text = page.locator('body').inner_text(timeout=1000)
            current = hashlib.sha256((page.url + visible_text).encode()).digest()
            if current != fingerprint:
                fingerprint, idle_since = current, now
            before = len(attempts)
            action = _automate_step(page, account, attempts, on_status, cancel_event, deadline, manual_wait)
            if action == 'oauth_error_page' and start_url and is_secret_origin(start_url):
                if error_restarts < 2 and now - last_error_restart_at >= 5:
                    error_restarts += 1
                    last_error_restart_at = now
                    attempts.add('oauth_error_restart:' + str(error_restarts))
                    on_status('running', f'官网返回临时错误页，正在自动重新打开登录页（第 {error_restarts}/2 次重试）…')
                    try:
                        page.goto(start_url, wait_until='commit', timeout=max(1, min(15000, int((deadline - now) * 1000))))
                    except AuthorizationError:
                        raise
                    except Exception:
                        pass
                    idle_since = time.monotonic()
                    page.wait_for_timeout(200)
                    continue
                raise AuthorizationError(
                    '官网持续返回临时错误页（可能短时登录尝试过多），请稍后再试。',
                    'page_unrecognized', _page_diagnostic(page, attempts))
            if action == 'email_otp_required' and mail_code_session is not None:
                now_poll = time.monotonic()

                def report_mail_stage(stage):
                    message = {'email_code_fetch': '正在读取本账号的新邮箱验证码。',
                               'email_code_submitted': '已提交邮箱验证码，等待官方授权结果。'}[stage]
                    on_status('running', message)

                if 'email_code_submitted' in attempts:
                    mail_action = _email_code_action(page, account, attempts, mail_code_session,
                                                    cancel_event, deadline, report_mail_stage)
                    if mail_action in ('submitted', 'waiting'):
                        action = 'waiting'
                        idle_since = time.monotonic()
                elif email_poll_rounds == 0:
                    # Round 1 always runs immediately, preserving original behavior.
                    mail_action = _email_code_action(page, account, attempts, mail_code_session,
                                                    cancel_event, deadline, report_mail_stage)
                    if mail_action in ('submitted', 'waiting'):
                        action = 'waiting'
                        idle_since = time.monotonic()
                    else:
                        email_poll_rounds = 1
                        if time.monotonic() < deadline - 50:
                            email_next_poll_at = time.monotonic() + EMAIL_POLL_COOLDOWN_SECONDS
                            action = 'waiting'
                            idle_since = time.monotonic()
                elif email_poll_rounds < EMAIL_POLL_MAX_ROUNDS and now_poll < deadline - 50:
                    if email_next_poll_at > now_poll:
                        # Cooldown between bounded poll rounds: keep the official
                        # window/session alive so late emails can still be read.
                        action = 'waiting'
                        idle_since = now_poll
                    else:
                        attempts.discard('email_code_attempted')
                        mail_action = _email_code_action(page, account, attempts, mail_code_session,
                                                        cancel_event, deadline, report_mail_stage)
                        if mail_action in ('submitted', 'waiting'):
                            action = 'waiting'
                            idle_since = time.monotonic()
                        else:
                            email_poll_rounds += 1
                            if email_poll_rounds < EMAIL_POLL_MAX_ROUNDS and time.monotonic() < deadline - 50:
                                email_next_poll_at = time.monotonic() + EMAIL_POLL_COOLDOWN_SECONDS
                                action = 'waiting'
                                idle_since = time.monotonic()
            if len(attempts) != before:
                idle_since = time.monotonic()
        except AuthorizationError as error:
            if error.code == 'cancelled':
                # Preserve a known challenge without further DOM access on stop.
                raise ended('本轮已停止', 'cancelled') from None
            if manual_wait and error.code == 'browser_verification_required':
                action = 'browser_verification_required'
            else:
                error.diagnostic = _page_diagnostic(page, attempts)
                raise
        except Exception:
            action = 'manual'
        idle = time.monotonic() - idle_since
        reason = action if action in MANUAL_MESSAGES else None
        if action == 'factor_pending':
            if factor_since is None:
                factor_since = time.monotonic()
            if time.monotonic() - factor_since >= factor_grace_seconds:
                reason = 'manual_required'
        else:
            factor_since = None
        # Known manual challenges get a brief loading grace; unknown or stalled
        # submitted pages receive at most twenty seconds, never the total 180s.
        if reason is not None and idle < min(2, idle_seconds):
            reason = None
        # The extended grace belongs only to the password-to-factor transition.
        # Retaining the password marker must not keep a stalled post-TOTP page
        # alive for 35 seconds on every login attempt.
        idle_limit = max(idle_seconds, password_transition_seconds) if 'password' in attempts and 'totp' not in attempts else idle_seconds
        if reason is None and action != 'factor_pending' and idle >= idle_limit:
            reason = 'page_unrecognized'
        if reason:
            if not manual_wait:
                raise AuthorizationError(MANUAL_MESSAGES[reason], reason, _page_diagnostic(page, attempts))
            if reason != last_manual:
                on_status('needs_manual', MANUAL_MESSAGES[reason])
                last_manual = reason
        elif action in ('waiting', 'factor_pending') and last_manual:
            on_status('running', '已继续账号登录，等待官方回调。')
            last_manual = None
        # Playwright needs event-loop pumping for scripted page transitions.
        if cancel_event.is_set():
            raise ended('本轮已停止', 'cancelled')
        try:
            page.wait_for_timeout(200)
        except Exception:
            if last_manual in MANUAL_MESSAGES:
                raise ended('授权窗口已结束', 'browser_closed') from None
            raise


def _browser_proxy(proxy_url):
    if not proxy_url:
        return None
    try:
        p = urlsplit(proxy_url)
        if p.scheme not in ('http', 'https', 'socks5') or not p.hostname or not p.port:
            raise ValueError()
        host = '[' + p.hostname + ']' if ':' in p.hostname else p.hostname
        result = {'server': f'{p.scheme}://{host}:{p.port}'}
        if p.username:
            from urllib.parse import unquote
            result.update(username=unquote(p.username), password=unquote(p.password or ''))
        return result
    except ValueError:
        raise AuthorizationError('代理地址格式无效。', 'invalid_proxy') from None


def _authorization_timeout(timeout_seconds, manual_wait, manual_timeout_seconds):
    """Human verification needs time to read an inbox, not unlimited retries."""
    duration = manual_timeout_seconds if manual_wait else timeout_seconds
    if isinstance(duration, bool) or not isinstance(duration, (int, float)) or not 1 <= duration <= 1800:
        raise AuthorizationError('授权等待时间应在 1–1800 秒之间。', 'invalid_account')
    return duration


_BROWSER_SPAWN_LOCK = threading.Lock()
_LAST_SPAWN_AT = [0.0]


@__import__('contextlib').contextmanager
def browser_spawn_guard(min_gap=1.2):
    """Serialize subprocess creation (Playwright driver / Chrome) so concurrent
    threads never inherit each other's pipe handles on Windows."""
    with _BROWSER_SPAWN_LOCK:
        gap = min_gap - (time.monotonic() - _LAST_SPAWN_AT[0])
        if gap > 0:
            time.sleep(gap)
        try:
            yield
        finally:
            _LAST_SPAWN_AT[0] = time.monotonic()


@__import__('contextlib').contextmanager
def _serialized_pw():
    from playwright.sync_api import sync_playwright
    cm = sync_playwright()
    with browser_spawn_guard(min_gap=1.2):
        pw = cm.__enter__()
    try:
        yield pw
    finally:
        try:
            cm.__exit__(None, None, None)
        except Exception:
            pass



def authorize_account(account, on_status, cancel_event, *, timeout_seconds=180,
                      browser_channel='chrome', headless=True, proxy_url=None,
                      manual_wait=False, background_window=False, manual_timeout_seconds=600,
                      browser_pid_out=None):
    if background_window and (headless or manual_wait):
        raise AuthorizationError('后台隐藏窗口模式不能与 headless 或人工可见等待同时启用。', 'invalid_browser')
    if browser_channel not in ('chrome', 'msedge', 'edge'):
        raise AuthorizationError('只支持正常 Chrome 或 Edge 浏览器。', 'invalid_browser')
    if not all(isinstance(account.get(k), str) and account[k] for k in ('email', 'password')):
        raise AuthorizationError('邮箱或密码为空。', 'invalid_account')
    if cancel_event.is_set():
        raise AuthorizationError('授权已取消。', 'cancelled')
    duration = _authorization_timeout(timeout_seconds, manual_wait, manual_timeout_seconds)
    proxy = _browser_proxy(proxy_url)
    hub = _acquire_hub()
    state, callback = hub.register()
    verifier, challenge = generate_pkce()
    deadline = time.monotonic() + duration
    mail_source = None
    try:
        mail_source = _prepare_mail_code_session(account, cancel_event, deadline)
        from playwright.sync_api import sync_playwright
        on_status('running', '正在打开独立浏览器，使用官方 Codex OAuth 登录。')
        with _serialized_pw() as pw:
            # Playwright's fresh BrowserContext is already isolated; these flags
            # make the intended clean/incognito behavior explicit and prevent
            # extensions or prior browser UI state from entering the flow.
            options = {'channel': 'msedge' if browser_channel == 'edge' else browser_channel,
                       'headless': headless,
                       'args': ['--incognito', '--disable-extensions', '--no-first-run',
                                '--no-default-browser-check', '--disable-sync', '--disable-quic']}
            if background_window:
                options['args'].append('--window-position=-32000,-32000')
            if proxy:
                options['proxy'] = proxy
            with browser_spawn_guard(min_gap=1.2):
                browser = pw.chromium.launch(**options)
            if isinstance(browser_pid_out, list):
                try:
                    from background_window import browser_pid
                    browser_pid_out.append(browser_pid(browser))
                except Exception:
                    pass
            window_guard = None
            try:
                if background_window:
                    from background_window import BackgroundWindow
                    window_guard = BackgroundWindow(browser).start()
                context = browser.new_context()
                page = context.new_page()
                if window_guard is not None:
                    window_guard.hide_now()
                    window_guard.check()
                page.set_default_timeout(2500)
                login_url = build_authorization_url(state, challenge, account['email'])
                _navigate_login(page, login_url, deadline,
                                manual_wait=manual_wait, cancel_event=cancel_event)
                attempts = set()
                _wait_for_callback(page, browser, callback, account, on_status,
                                   cancel_event, deadline, manual_wait, window_guard=window_guard,
                                   mail_code_session=mail_source, start_url=login_url)
                if cancel_event.is_set():
                    raise AuthorizationError('授权已取消。', 'cancelled')
                if callback.failed or not callback.code:
                    raise AuthorizationError('官方授权被拒绝或取消。', 'oauth_denied')
                on_status('running', '已收到隔离回调，正在交换令牌并核实邮箱。')
                return exchange_code(callback.code, verifier, account['email'], proxy_url,
                                     timeout=max(1, min(30, deadline - time.monotonic())))
            finally:
                try:
                    if window_guard is not None:
                        window_guard.close()
                finally:
                    try:
                        browser.close()
                    except Exception:
                        pass
    except AuthorizationError:
        raise
    except Exception as exc:
        etype = type(exc).__name__
        ecode = 'navigation_failed' if 'Timeout' in etype else 'browser_failed'
        emsg = ('登录页加载失败（网络或浏览器超时），可重试。' if ecode == 'navigation_failed'
                else '浏览器启动或授权失败；请确认已安装所选 Chrome/Edge 和 Playwright。')
        raise AuthorizationError(emsg, ecode, {'exception_type': etype}) from None
    finally:
        if mail_source is not None:
            try:
                mail_source.close()
            except Exception:
                pass
        _release_hub(hub, state)
