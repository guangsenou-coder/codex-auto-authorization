"""Synthetic push-auth-verification and wdmail direct-IP retry tests (offline only)."""
from pathlib import Path
import sys
import threading
import time
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from playwright.sync_api import sync_playwright
import mail_codes
import oauth_flow as flow
import web_login as web


class PushEmailFlowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(channel='chrome', headless=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def setUp(self):
        self.context = self.browser.new_context()
        self.html = ''
        self.context.route('**/*', lambda route: route.fulfill(
            status=200, content_type='text/html; charset=utf-8', body=self.html))
        self.page = self.context.new_page()
        self.cancel = threading.Event()
        self.account = {
            'email': 'synthetic@example.test',
            'password': 'SYNTHETIC_PASSWORD',
            'totp_secret': 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
            'mail_code_url': 'https://api.wdmail.top/m?f=html&e=synthetic@example.test:TOKEN',
        }

    def tearDown(self):
        self.context.close()

    def load_push_zh(self, navigate=True):
        next_html = (
            "<h1>查看您的邮箱</h1><p>验证码已发送至您的邮箱</p>"
            "<form onsubmit=\"event.preventDefault();this.dataset.submitted=1\">"
            "<input name=code autocomplete=one-time-code><button type=submit>继续</button></form>"
        )
        self.html = (
            "<template id='next'>" + next_html + "</template>"
            "<h1>在你的 RMX2205 上打开 ChatGPT</h1>"
            "<p>打开你已登录的应用，批准此请求后即可继续。</p>"
            "<button id='resend' onclick='window.__resend=(window.__resend||0)+1'>重新发送提示</button>"
            "<button id='try' onclick='"
            + ("document.body.innerHTML=document.getElementById(\"next\").innerHTML" if navigate
               else "window.__tryCount=(window.__tryCount||0)+1")
            + "'>试试电子邮件</button>"
        )
        self.page.goto('https://auth.openai.com/push-auth-verification/abc123', wait_until='domcontentloaded')

    def test_zh_push_after_totp_clicks_try_email_and_submits_mail_code_not_totp(self):
        self.load_push_zh(navigate=True)
        attempts = {'password', 'totp'}
        reports = []
        result = flow._automate_step(
            self.page, self.account, attempts, lambda *a: reports.append(a),
            self.cancel, time.monotonic() + 20, manual_wait=False)
        self.assertEqual(result, 'factor_pending')
        self.assertIn('push_email_choice', attempts)
        self.assertNotIn('factor_choice_authenticator', attempts)
        self.assertEqual(self.page.evaluate('window.__resend || 0'), 0)
        self.assertTrue(any('试试电子邮件' in str(x) for x in reports))

        with patch('oauth_flow._fresh_totp') as fresh:
            # Transition grace right after click keeps factor_pending
            grace_action = flow._automate_step(
                self.page, self.account, attempts, None, self.cancel, time.monotonic() + 20)
            self.assertEqual(grace_action, 'factor_pending')
            attempts.difference_update(x for x in list(attempts) if x.startswith('factor_navigation_at:'))
            next_action = flow._automate_step(
                self.page, self.account, attempts, None, self.cancel, time.monotonic() + 20)
            self.assertEqual(next_action, 'email_otp_required')
            fresh.assert_not_called()

        source = MagicMock()
        source.poll_code.return_value = '654321'
        mail_action = flow._email_code_action(
            self.page, self.account, attempts, source, self.cancel, time.monotonic() + 20)
        self.assertEqual(mail_action, 'submitted')
        self.assertEqual(self.page.locator('input[name=code]').input_value(), '654321')
        self.assertEqual(self.page.locator('form').get_attribute('data-submitted'), '1')

    def test_english_push_try_email(self):
        self.html = (
            "<h1>Open ChatGPT on RMX2205</h1>"
            "<p>Open the app you're already signed in to and approve this request to continue.</p>"
            "<button onclick=\"window.__resend=1\">Resend prompt</button>"
            "<button onclick=\"document.body.innerHTML='<h1>Check your email</h1><input name=code>'\">Try email</button>"
        )
        self.page.goto('https://auth.openai.com/push-auth-verification/xyz', wait_until='domcontentloaded')
        attempts = {'password', 'totp'}
        self.assertEqual(
            flow._automate_step(self.page, self.account, attempts, None, self.cancel, time.monotonic() + 20),
            'factor_pending')
        self.assertIn('push_email_choice', attempts)
        self.assertIsNone(self.page.evaluate('window.__resend || null'))

    def test_cooldown_and_bounded_retries_when_still_on_push_page(self):
        self.load_push_zh(navigate=False)
        attempts = {'password', 'totp'}
        with patch.object(flow, 'PUSH_EMAIL_TRANSITION_SECONDS', 0.05), \
                patch.object(flow, 'PUSH_EMAIL_MAX_TRIES', 3):
            for _ in range(3):
                time.sleep(0.06)
                r = flow._automate_step(self.page, self.account, attempts, None, self.cancel, time.monotonic() + 20)
                self.assertEqual(r, 'factor_pending')
            # Cooldown right after 3rd click -> factor_pending without new click
            self.assertEqual(
                flow._automate_step(self.page, self.account, attempts, None, self.cancel, time.monotonic() + 20),
                'factor_pending')
            time.sleep(0.06)
            self.assertEqual(
                flow._automate_step(self.page, self.account, attempts, None, self.cancel, time.monotonic() + 20),
                'manual')
        self.assertEqual(self.page.evaluate('window.__tryCount'), 3)
        self.assertEqual(self.page.evaluate('window.__resend || 0'), 0)

    def test_without_mail_link_only_manual_wait_clicks_push_email(self):
        self.load_push_zh(navigate=True)
        no_mail = dict(self.account, mail_code_url='')
        attempts = {'password', 'totp'}
        self.assertEqual(
            flow._automate_step(self.page, no_mail, attempts, None, self.cancel, time.monotonic() + 10),
            'manual')
        self.assertEqual(self.page.evaluate('window.__tryCount || 0'), 0)
        self.assertNotIn('push_email_choice', attempts)
        self.assertEqual(
            flow._automate_step(self.page, no_mail, attempts, None, self.cancel, time.monotonic() + 10, manual_wait=True),
            'factor_pending')
        self.assertIn('push_email_choice', attempts)

    def test_push_page_never_overrides_existing_input_or_foreign_origin(self):
        self.load_push_zh(navigate=False)
        self.page.evaluate("document.body.insertAdjacentHTML('beforeend', '<input name=code>')")
        attempts = {'password', 'totp'}
        self.assertEqual(
            flow._automate_step(self.page, self.account, attempts, None, self.cancel, time.monotonic() + 10),
            'factor_pending')  # ambiguous input without known factor never receives codes
        self.assertNotIn('push_email_choice', attempts)

        attempts2 = {'password', 'push_email_choice'}
        self.load('https://foreign.invalid/push-auth-verification/1', '<h1>试试电子邮件</h1>')
        self.assertFalse(flow._is_push_auth_page(self.page, '试试电子邮件'))
        for heading in ('Authenticator app', '短信验证码'):
            self.load('https://auth.openai.com/test', f'<h1>{heading}</h1><input name=code>')
            self.assertFalse(flow._is_email_otp_target(self.page, heading, attempts2))

    def load(self, url, body_html):
        self.html = body_html
        self.page.goto(url, wait_until='domcontentloaded')

    def test_web_login_step_handles_push_page_with_mail_url(self):
        self.load_push_zh(navigate=True)
        evidence = MagicMock()
        evidence.email = None
        attempts = {'password', 'totp'}
        result = web._step(self.page, self.account, evidence, attempts, lambda *a: None, self.cancel, time.monotonic() + 20)
        self.assertEqual(result, 'waiting')
        self.assertIn('push_email_choice', attempts)


class WdmailDirectRetryTests(unittest.TestCase):
    def test_real_session_retries_and_rotates_ips_until_valid_json(self):
        s = mail_codes.MailCodeSession(
            'https://api.wdmail.top/m?f=html&e=a@example.test:tok', 'a@example.test',
            threading.Event(), time.monotonic() + 30)
        s._owns_session = True
        calls = []

        def fake_get(host, path, ip, timeout, accept, max_bytes, iface_info=None):
            calls.append((host, path, ip))
            self.assertEqual(host, 'api.wdmail.top')
            if len(calls) < 3:
                raise TimeoutError('synthetic reset')
            return 200, {'content-type': 'application/json; charset=utf-8'}, b'{"code":0,"data":{"messages":[]}}'

        with patch.object(mail_codes, '_wdmail_resolve_real_ips', return_value=['172.67.219.88', '104.21.51.26']), \
                patch.object(mail_codes, '_fixed_ip_https_get', side_effect=fake_get):
            result = s._wdmail_http_json(s._wdmail_api_url(), time.monotonic() + 20)
        self.assertEqual(result, {'code': 0, 'data': {'messages': []}})
        self.assertEqual(len(calls), 3)
        self.assertEqual(calls[0][2], '172.67.219.88')
        self.assertEqual(calls[1][2], '104.21.51.26')
        self.assertIn('e=a%40example.test%3Atok', calls[0][1])

    def test_injected_test_session_keeps_requests_path(self):
        fake_session = MagicMock()
        fake_resp = MagicMock()
        fake_resp.status_code = 200
        fake_resp.headers = {'Content-Type': 'application/json'}
        fake_resp.iter_content.return_value = [b'{"code":0}']
        fake_session.get.return_value = fake_resp
        s = mail_codes.MailCodeSession(
            'https://api.wdmail.top/m?f=html&e=a@example.test:tok', 'a@example.test',
            threading.Event(), time.monotonic() + 30, session=fake_session)
        with patch.object(mail_codes, '_public_destination', return_value=True):
            result = s._wdmail_http_json('https://api.wdmail.top/m?f=json&e=a', time.monotonic() + 20)
        self.assertEqual(result, {'code': 0})
        fake_session.get.assert_called_once()


class NetworkRetryTests(unittest.TestCase):
    def test_exchange_code_retries_network_drop_and_keeps_same_proxy_and_verifier(self):
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {'access_token': 'a', 'refresh_token': 'r', 'id_token': 'i'}
        with patch('requests.Session') as cls, patch('oauth_flow.time.sleep'):
            session = cls.return_value.__enter__.return_value
            session.post.side_effect = [RuntimeError('reset1'), RuntimeError('reset2'), resp]
            with patch('oauth_flow.normalize_tokens', return_value={'ok': True}) as norm:
                out = flow.exchange_code('CODE', 'VER', 'a@example.test', proxy_url='http://127.0.0.1:7897', timeout=10)
            self.assertEqual(out, {'ok': True})
            self.assertEqual(session.post.call_count, 3)
            for call in session.post.call_args_list:
                self.assertEqual(call.kwargs['data']['code'], 'CODE')
                self.assertEqual(call.kwargs['data']['code_verifier'], 'VER')
            session.proxies.update.assert_called_with({'https': 'http://127.0.0.1:7897'})

    def test_exchange_code_does_not_retry_400_or_leak_error_text(self):
        resp = MagicMock()
        resp.status_code = 400
        resp.text = 'SECRET invalid_grant'
        with patch('requests.Session') as cls, patch('oauth_flow.time.sleep') as slp:
            session = cls.return_value.__enter__.return_value
            session.post.return_value = resp
            with self.assertRaises(flow.AuthorizationError) as cm:
                flow.exchange_code('CODE', 'VER', 'a@example.test')
            self.assertEqual(cm.exception.code, 'token_exchange_failed')
            self.assertNotIn('SECRET', str(cm.exception))
            self.assertEqual(session.post.call_count, 1)
            slp.assert_not_called()
            resp.json.assert_not_called()

    def test_navigate_login_retries_transient_proxy_error_with_same_url(self):
        page = MagicMock()
        page.url = 'chrome-error://chromewebdata/'
        page.title.return_value = ''
        ok_resp = MagicMock()
        ok_resp.status = 200
        page.goto.side_effect = [RuntimeError('ERR_PROXY_CONNECTION_FAILED'), RuntimeError('ERR_CONNECTION_RESET'), ok_resp]
        page.wait_for_load_state.return_value = None
        url = 'https://auth.openai.com/oauth/authorize?state=SAME&code_challenge=SAME'
        flow._navigate_login(page, url, time.monotonic() + 60, manual_wait=True, cancel_event=threading.Event())
        self.assertEqual(page.goto.call_count, 3)
        for call in page.goto.call_args_list:
            self.assertEqual(call.args[0], url)


class OpenAIErrorPageRecoveryTests(unittest.TestCase):
    def test_detect_error_page_only_without_inputs_and_on_official_origin(self):
        self._t = OpenAIErrorPageRecoveryTests()
        pw = sync_playwright().start()
        b = pw.chromium.launch(channel='chrome', headless=True)
        try:
            ctx = b.new_context()
            html = ['<h1>糟糕，出错了！</h1><p>请稍后再试</p>']
            ctx.route('**/*', lambda r: r.fulfill(status=200, content_type='text/html; charset=utf-8', body=html[0]))
            p = ctx.new_page()
            p.goto('https://auth.openai.com/error', wait_until='domcontentloaded')
            self.assertTrue(flow._is_openai_error_page(p, '糟糕，出错了！'))
            p.goto('https://foreign.invalid/error', wait_until='domcontentloaded')
            self.assertFalse(flow._is_openai_error_page(p, '糟糕，出错了！'))
            ctx.close()
        finally:
            b.close()
            pw.stop()

    def _make_loop_fakes(self):
        page = MagicMock()
        page.url = 'https://auth.openai.com/error'
        page.locator.return_value.inner_text.return_value = '糟糕，出错了！'
        page.is_closed.return_value = False
        browser = MagicMock()
        browser.is_connected.return_value = True
        callback = MagicMock()
        return page, browser, callback

    def test_error_page_triggers_bounded_restart_of_start_url(self):
        page, browser, callback = self._make_loop_fakes()
        done = {'go': False}
        start_url = 'https://auth.openai.com/oauth/authorize?state=KEEPME'
        def fake_goto(url, **kw):
            done['go'] = True
        page.goto.side_effect = fake_goto
        callback.event.is_set.side_effect = lambda: done['go']
        with patch('oauth_flow._automate_step', return_value='oauth_error_page'):
            flow._wait_for_callback(page, browser, callback, {'email': 'a@b.test'}, lambda *a: None,
                                    threading.Event(), time.monotonic() + 10, True, start_url=start_url)
        self.assertEqual(page.goto.call_count, 1)
        self.assertEqual(page.goto.call_args.args[0], start_url)

    def test_persistent_error_page_does_not_spin_forever(self):
        page, browser, callback = self._make_loop_fakes()
        callback.event.is_set.return_value = False
        with patch('oauth_flow._automate_step', return_value='oauth_error_page'):
            with self.assertRaises(flow.AuthorizationError) as cm:
                flow._wait_for_callback(page, browser, callback, {'email': 'a@b.test'}, lambda *a: None,
                                        threading.Event(), time.monotonic() + 10, True, start_url='https://auth.openai.com/oauth/authorize?state=S')
        self.assertEqual(cm.exception.code, 'page_unrecognized')
        self.assertEqual(page.goto.call_count, 1)


if __name__ == '__main__':
    unittest.main()
