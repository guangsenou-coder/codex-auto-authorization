"""Real headless Chrome, all page requests fulfilled locally; no live accounts."""
import inspect
import sys
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch, MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import oauth_flow as flow
from playwright.sync_api import sync_playwright


class LiveDOMTests(unittest.TestCase):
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
        self.context.route('**/*', lambda route: route.fulfill(status=200, content_type='text/html; charset=utf-8', body=self.html))
        self.page = self.context.new_page()
        self.account = {'email': 'fake@example.test', 'password': 'FAKE',
                        'totp_secret': 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'}
        self.cancel = threading.Event()

    def tearDown(self):
        self.context.close()

    def load(self, html):
        self.html = html
        self.page.goto('https://auth.openai.com/unit-test', wait_until='domcontentloaded')

    def step(self, attempts):
        return flow._automate_step(self.page, self.account, attempts, lambda *x: None,
                                   self.cancel, time.monotonic() + 5)

    def test_chinese_totp_and_explicit_rejection_retry_once(self):
        self.load('<h1>身份验证器</h1><form onsubmit="event.preventDefault()"><input name="code"><button>继续</button></form>')
        attempts = set()
        with patch('oauth_flow._fresh_totp', return_value=('123456', 100)) as fresh:
            self.assertEqual(self.step(attempts), 'waiting')
            self.assertEqual(self.page.locator('input').input_value(), '123456')
            self.assertIsNone(fresh.call_args.args[3])
        self.page.locator('body').evaluate("e => e.insertAdjacentHTML('beforeend', '<p>验证码不正确。请重试</p>')")
        with patch('oauth_flow._fresh_totp', return_value=('654321', 101)) as fresh:
            self.assertEqual(self.step(attempts), 'waiting')
            self.assertEqual(fresh.call_args.args[3], 100)
            self.assertEqual(self.page.locator('input').input_value(), '654321')
        self.assertEqual(self.step(attempts), 'waiting')  # stale error loading grace
        self.page.wait_for_timeout(2100)
        with self.assertRaises(flow.AuthorizationError) as cm:
            self.step(attempts)
        self.assertEqual(cm.exception.code, 'totp_rejected')

    def test_account_deactivated_visible_only(self):
        self.load('<h1>账户已删除或停用</h1><p>account_deactivated</p><input type="password">')
        with self.assertRaises(flow.AuthorizationError) as cm:
            self.step(set())
        self.assertEqual(cm.exception.code, 'account_deactivated')
        self.load('<script>var hidden="account_deactivated"</script><p hidden>账户已停用</p><p>Loading</p>')
        self.assertEqual(self.step(set()), 'manual')

    def test_background_manual_releases_and_transition_has_grace(self):
        self.load('<p>Loading</p><script>setTimeout(()=>document.body.innerHTML="<p>Check your email</p><input name=code>",100)</script>')
        start = time.monotonic()
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow._wait_for_callback(self.page, self.browser, flow.PendingCallback(), self.account,
                                    lambda *x: None, self.cancel, start + 5, idle_seconds=.5)
        self.assertEqual(cm.exception.code, 'email_otp_required')
        self.assertGreater(time.monotonic() - start, .45)
        self.assertLess(time.monotonic() - start, 3)

    def test_unknown_static_page_bounded(self):
        self.load('<p>Unknown page</p>')
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow._wait_for_callback(self.page, self.browser, flow.PendingCallback(), self.account,
                                    lambda *x: None, self.cancel, time.monotonic() + 5, idle_seconds=.3)
        self.assertEqual(cm.exception.code, 'page_unrecognized')

    def test_visible_manual_wait_cancellable(self):
        self.load('<p>Check your email</p><input name="code">')
        statuses = []
        def report(status, message):
            statuses.append(status)
            self.cancel.set()
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow._wait_for_callback(self.page, self.browser, flow.PendingCallback(), self.account,
                                    report, self.cancel, time.monotonic() + 5,
                                    manual_wait=True, idle_seconds=.2)
        self.assertEqual(cm.exception.code, 'email_otp_required')
        self.assertTrue(self.cancel.is_set())
        self.assertFalse(self.page.is_closed())
        self.assertIn('needs_manual', statuses)

    def test_visible_verification_gate_preserved_for_human(self):
        self.html = '<title>Just a moment...</title><body></body>'
        self.context.unroute('**/*')
        self.context.route('**/*', lambda route: route.fulfill(status=403,
            content_type='text/html; charset=utf-8', body=self.html))
        flow._navigate_login(self.page, 'https://auth.openai.com/offline-gate',
                             time.monotonic()+5, manual_wait=True)
        statuses=[]
        def report(status, message):
            statuses.append(status)
            self.cancel.set()
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow._wait_for_callback(self.page, self.browser, flow.PendingCallback(), self.account,
                                    report, self.cancel, time.monotonic()+5,
                                    manual_wait=True, idle_seconds=.2)
        self.assertEqual(cm.exception.code, 'browser_verification_required')
        self.assertTrue(self.cancel.is_set())
        self.assertIn('needs_manual', statuses)
        self.assertFalse(self.page.is_closed())

    def test_defaults_headless_and_total_timeout(self):
        params = inspect.signature(flow.authorize_account).parameters
        self.assertTrue(params['headless'].default)
        self.assertFalse(params['manual_wait'].default)
        self.assertEqual(params['timeout_seconds'].default, 180)
        self.load('<p>Loading</p>')
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow._wait_for_callback(self.page, self.browser, flow.PendingCallback(), self.account,
                                    lambda *x: None, self.cancel, time.monotonic() + .1)
        self.assertEqual(cm.exception.code, 'timeout')

    def test_near_boundary_waits_next_step_without_old_code(self):
        generator = flow._totp_generator(self.account['totp_secret'])
        with patch('oauth_flow.time.time', side_effect=[29., 30.]), patch('oauth_flow.time.sleep') as wait:
            code, step = flow._fresh_totp(self.account['totp_secret'], None, None)
        wait.assert_called_once()
        self.assertEqual(step, 1)
        self.assertEqual(code, generator.at(30.))

    def test_authorize_background_closes_real_browser_on_manual(self):
        # The actual engine runs against a real headless browser, but its
        # network is entirely route-fulfilled and callback hub is a local mock.
        browser = self.pw.chromium.launch(channel='chrome', headless=True)
        context = browser.new_context()
        context.route('**/*', lambda route: route.fulfill(
            status=200, content_type='text/html; charset=utf-8',
            body='<p>Check your email</p><input name="code">'))
        wrapper = MagicMock(wraps=browser)
        wrapper.new_context.return_value = context
        pw = MagicMock()
        pw.chromium.launch.return_value = wrapper
        factory = MagicMock()
        factory.return_value.__enter__.return_value = pw
        hub = MagicMock()
        hub.register.return_value = ('fake-state', flow.PendingCallback())
        try:
            with patch('playwright.sync_api.sync_playwright', factory), patch('oauth_flow._acquire_hub', return_value=hub), patch('oauth_flow._release_hub') as release:
                with self.assertRaises(flow.AuthorizationError) as cm:
                    flow.authorize_account(self.account, lambda *x: None, self.cancel, timeout_seconds=10)
                self.assertEqual(cm.exception.code, 'email_otp_required')
                self.assertTrue(pw.chromium.launch.call_args.kwargs['headless'])
                self.assertFalse(browser.is_connected())
                release.assert_called_once_with(hub, 'fake-state')
        finally:
            browser.close()

    def test_empty_body_403_title_verification_gate(self):
        self.context.unroute('**/*')
        self.context.route('**/*', lambda route: route.fulfill(
            status=403, content_type='text/html; charset=utf-8',
            body='<html><head><title>Just a moment…</title></head><body></body></html>'))
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow._navigate_login(self.page, 'https://auth.openai.com/fake', time.monotonic() + 5)
        self.assertEqual(cm.exception.code, 'browser_verification_required')
        self.assertEqual(str(cm.exception), flow.VERIFICATION_MESSAGE)
        self.assertEqual(self.page.locator('body').inner_text(), '')
        self.assertEqual(self.page.locator('input').count(), 0)

    def test_normal_email_navigation_unaffected(self):
        self.html = '<form onsubmit="event.preventDefault()"><input type="email"></form>'
        flow._navigate_login(self.page, 'https://auth.openai.com/fake', time.monotonic() + 5)
        self.assertEqual(self.step(set()), 'waiting')
        self.assertEqual(self.page.locator('input').input_value(), self.account['email'])

    def test_navigation_http_error_and_network_failure_sanitized(self):
        self.context.unroute('**/*')
        self.context.route('**/*', lambda route: route.fulfill(status=502, body='SECRET-BODY'))
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow._navigate_login(self.page, 'https://auth.openai.com/fake?code=SECRET', time.monotonic() + 5)
        self.assertEqual(cm.exception.code, 'navigation_failed')
        self.assertIn('HTTP 502', str(cm.exception))
        self.assertNotIn('SECRET', str(cm.exception))
        self.context.unroute('**/*')
        self.context.route('**/*', lambda route: route.abort('connectionfailed'))
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow._navigate_login(self.page, 'https://auth.openai.com/fake?code=SECRET', time.monotonic() + 5)
        self.assertEqual(cm.exception.code, 'navigation_failed')
        self.assertNotIn('SECRET', str(cm.exception))
        self.assertNotIn('https://', str(cm.exception))

    def test_factor_input_before_delayed_chinese_authenticator_heading(self):
        self.load('<form onsubmit="event.preventDefault()"><input name="code" autocomplete="one-time-code" inputmode="numeric"></form>'
                  '<script>setTimeout(()=>document.body.insertAdjacentHTML("afterbegin", "<h1>查看你的身份验证器应用</h1><p>输入身份验证器应用中为你的账户生成的当前 6 位验证码。</p>"),2400)</script>')
        callback = flow.PendingCallback()
        reports = []
        def report(status, message):
            reports.append((status, message))
            if message == '已提交身份验证器动态验证码，等待官方验证结果。':
                callback.event.set()
        with patch('oauth_flow._fresh_totp', return_value=('123456', 100)) as fresh:
            flow._wait_for_callback(self.page, self.browser, callback, self.account, report,
                                    self.cancel, time.monotonic() + 8, idle_seconds=.2,
                                    factor_grace_seconds=4)
        fresh.assert_called_once()
        self.assertEqual(fresh.call_args.args[0], self.account['totp_secret'])
        self.assertEqual(self.page.locator('input').input_value(), '123456')
        self.assertNotIn('needs_manual', [x[0] for x in reports])

    def test_genuinely_unknown_factor_exits_after_grace_without_code(self):
        self.load('<input name="code" autocomplete="one-time-code">')
        start = time.monotonic()
        with patch('oauth_flow._fresh_totp') as fresh:
            with self.assertRaises(flow.AuthorizationError) as cm:
                flow._wait_for_callback(self.page, self.browser, flow.PendingCallback(), self.account,
                                        lambda *x: None, self.cancel, start + 5,
                                        idle_seconds=.1, factor_grace_seconds=.5)
        self.assertEqual(cm.exception.code, 'manual_required')
        self.assertGreater(time.monotonic() - start, .45)
        fresh.assert_not_called()
        self.assertEqual(self.page.locator('input').input_value(), '')

    def test_invalid_totp_has_specific_sanitized_error(self):
        self.load('<h1>查看你的身份验证器应用</h1><input name="code">')
        with patch('oauth_flow._fresh_totp', side_effect=ValueError('SECRET-SEED')):
            with self.assertRaises(flow.AuthorizationError) as cm:
                self.step(set())
        self.assertEqual(cm.exception.code, 'invalid_totp')
        self.assertNotIn('SECRET', str(cm.exception))

    def test_password_submission_transition_has_bounded_extended_grace(self):
        self.load('<form onsubmit="event.preventDefault();document.body.innerHTML=\'Loading\'"><input type=password></form>')
        callback = flow.PendingCallback()
        timer = threading.Timer(.8, callback.event.set)
        try:
            timer.start()
            flow._wait_for_callback(self.page, self.browser, callback, self.account,
                                    lambda *x: None, self.cancel, time.monotonic() + 5,
                                    idle_seconds=.1, password_transition_seconds=1)
        finally:
            timer.cancel()

    def test_post_totp_residual_input_and_heading_transition_no_resubmit(self):
        self.load('<h1>Authenticator<br>app</h1><form onsubmit="event.preventDefault();document.querySelector(\'h1\').innerHTML=\'Loading\';setTimeout(()=>document.querySelector(\'h1\').innerHTML=\'Security confirmation\',1200)"><input name=code autocomplete=one-time-code><button>Continue</button></form>')
        callback = flow.PendingCallback()
        timer = threading.Timer(2.8, callback.event.set)
        reports = []
        try:
            timer.start()
            with patch('oauth_flow._fresh_totp', return_value=('123456', 100)) as fresh:
                flow._wait_for_callback(self.page, self.browser, callback, self.account,
                                        lambda *x: reports.append(x), self.cancel, time.monotonic() + 8,
                                        idle_seconds=.1, factor_grace_seconds=4)
            fresh.assert_called_once()
            self.assertEqual(self.page.locator('input').input_value(), '123456')
            self.assertNotIn('needs_manual', [x[0] for x in reports])
        finally:
            timer.cancel()

    def test_post_totp_unknown_diagnostic_has_only_safe_categories(self):
        self.load('<h1>查看你的身份验证器应用</h1><form onsubmit="event.preventDefault();document.querySelector(\'h1\').innerHTML=\'Security confirmation\'"><input name=code><button>Continue</button></form><p>fake@example.test SECRET-PASSWORD SECRET-SEED</p>')
        with patch('oauth_flow._fresh_totp', return_value=('123456', 100)):
            with self.assertRaises(flow.AuthorizationError) as cm:
                flow._wait_for_callback(self.page, self.browser, flow.PendingCallback(), self.account,
                                        lambda *x: None, self.cancel, time.monotonic() + 5,
                                        idle_seconds=.1, factor_grace_seconds=.5)
        self.assertEqual(cm.exception.code, 'manual_required')
        self.assertEqual(cm.exception.diagnostic, {
            'stage': 'after_totp', 'heading_category': 'security_confirmation',
            'visible_code_inputs': 1, 'last_action': 'totp', 'has_submit_button': True})
        for secret in ('123456', 'fake@example.test', 'SECRET-PASSWORD', 'SECRET-SEED', self.account['totp_secret']):
            self.assertNotIn(secret, str(cm.exception.diagnostic))

    def test_explicit_email_and_sms_after_totp_never_receive_totp(self):
        for heading, expected in (
            ('Check your<br>email', 'email_otp_required'),
            ('查看你的<br>邮箱', 'email_otp_required'),
            ('Text<br>message', 'sms_otp_required'),
        ):
            self.load('<h1>' + heading + '</h1><p>Authenticator app alternative</p><input name=code>')
            with patch('oauth_flow._fresh_totp') as fresh:
                self.assertEqual(self.step({'totp', 'password'}), expected)
                fresh.assert_not_called()
            self.assertEqual(self.page.locator('input').input_value(), '')

    def test_chinese_split_authenticator_text_recognized(self):
        self.load('<h1>查看你的身份验证<br>器应用</h1><form onsubmit="event.preventDefault()"><input name=code></form>')
        with patch('oauth_flow._fresh_totp', return_value=('123456', 100)) as fresh:
            self.assertEqual(self.step(set()), 'waiting')
            fresh.assert_called_once()

    def test_exact_post_totp_chinese_inbox_is_email_not_totp(self):
        self.load('<title>检查你的收件箱 - OpenAI</title><h1>检查你的收件箱</h1>'
                  '<p>输入我们刚刚向 [邮箱已隐藏] 发送的验证码</p>'
                  '<form onsubmit="event.preventDefault()"><label>验证码<input type=text name=code autocomplete=one-time-code inputmode=numeric></label>'
                  '<button>继续</button><button>重新发送电子邮件</button></form><footer>适用ChatGPT条款</footer>')
        attempts = {'password', 'totp'}
        with patch('oauth_flow._fresh_totp') as fresh:
            self.assertEqual(self.step(attempts), 'email_otp_required')
            fresh.assert_not_called()
        self.assertEqual(self.page.locator('input').input_value(), '')
        diagnostic = flow._page_diagnostic(self.page, attempts)
        self.assertEqual(diagnostic['stage'], 'after_totp')
        self.assertEqual(diagnostic['heading_category'], 'email')
        for heading in ('检查您的收件箱', 'Check your inbox'):
            self.page.locator('h1').inner_text()
            self.page.locator('h1').evaluate('(e, text)=>e.textContent=text', heading)
            self.assertEqual(flow._page_diagnostic(self.page, attempts)['heading_category'], 'email')
        self.load('<h1>输入代码</h1><input name=code autocomplete=one-time-code>')
        with patch('oauth_flow._fresh_totp') as fresh:
            self.assertEqual(self.step(attempts), 'factor_pending')
            fresh.assert_not_called()
        self.assertEqual(flow._page_diagnostic(self.page, attempts)['heading_category'], 'other')


if __name__ == '__main__':
    unittest.main()
