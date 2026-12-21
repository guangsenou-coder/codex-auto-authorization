"""Local synthetic login transitions; no live accounts or official requests."""
import threading
import time
import unittest
from unittest.mock import MagicMock, patch

from playwright.sync_api import sync_playwright
import oauth_flow as flow


class LoginTransitionFixTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(channel='chrome', headless=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def setUp(self):
        self.html = ''
        self.context = self.browser.new_context()
        self.context.route('**/*', lambda route: route.fulfill(
            status=200, content_type='text/html; charset=utf-8', body=self.html))
        self.page = self.context.new_page()
        self.account = {'email': 'synthetic@example.test', 'password': 'SYNTHETIC_PASSWORD',
                        'totp_secret': 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'}
        self.cancel = threading.Event()

    def tearDown(self):
        self.context.close()

    def load(self, html):
        self.html = html
        self.page.goto('https://auth.openai.com/local-transition-fixture', wait_until='domcontentloaded')

    def step(self, attempts):
        return flow._automate_step(self.page, self.account, attempts, lambda *args: None,
                                   self.cancel, time.monotonic() + 8)

    def test_generic_menu_click_never_promotes_unchanged_email_to_totp(self):
        self.load('''<h1>Check your email</h1><input name=code><button
           onclick="this.dataset.clicks=Number(this.dataset.clicks||0)+1">Try another way</button>''')
        attempts = {'password'}
        with patch('oauth_flow._fresh_totp') as generate, patch('oauth_flow.FACTOR_CHOICE_TRANSITION_SECONDS', .1):
            self.assertEqual(self.step(attempts), 'factor_pending')
            self.assertIn('factor_choice_other_method', attempts)
            self.assertNotIn('factor_choice_authenticator', attempts)
            self.page.wait_for_timeout(150)
            self.assertEqual(self.step(attempts), 'email_otp_required')
            self.assertEqual(self.step(attempts), 'email_otp_required')
            generate.assert_not_called()
        self.assertEqual(self.page.locator('input').input_value(), '')
        self.assertEqual(self.page.locator('button').get_attribute('data-clicks'), '1')

    def test_menu_then_explicit_option_then_observed_authenticator(self):
        self.load('''<h1>Check your email</h1><input name=code>
            <button onclick="document.querySelector('h1').textContent='Choose a method';
                document.getElementById('methods').hidden=false;this.remove()">Try another way</button>
            <div id=methods hidden><button onclick="document.querySelector('h1').textContent='Authenticator app';
                this.remove()">Use authenticator app</button></div>''')
        attempts = {'password'}
        with patch('oauth_flow._fresh_totp', return_value=('123456', 100)) as generate:
            self.assertEqual(self.step(attempts), 'factor_pending')
            self.assertIn('factor_choice_other_method', attempts)
            self.assertNotIn('factor_choice_authenticator', attempts)
            self.assertEqual(self.step(attempts), 'factor_pending')
            self.assertIn('factor_choice_authenticator', attempts)
            self.assertEqual(self.step(attempts), 'waiting')
            generate.assert_called_once()
        self.assertEqual(self.page.locator('input').input_value(), '123456')

    def test_explicit_option_with_no_page_change_does_not_fill_email(self):
        self.load('<h1>Check your inbox</h1><input name=code><button>Use authenticator app</button>')
        attempts = {'password'}
        with patch('oauth_flow._fresh_totp') as generate, patch('oauth_flow.FACTOR_CHOICE_TRANSITION_SECONDS', 0):
            self.assertEqual(self.step(attempts), 'factor_pending')
            self.assertIn('factor_choice_authenticator', attempts)
            self.assertEqual(self.step(attempts), 'email_otp_required')
            generate.assert_not_called()
        self.assertEqual(self.page.locator('input').input_value(), '')

    def test_authenticator_heading_wins_over_old_email_footer_after_real_switch(self):
        self.load('''<h1>Check your email</h1><p>Enter the code sent to your email.</p><input name=code>
             <button onclick="document.querySelector('h1').textContent='Authenticator app'">Use authenticator app</button>''')
        attempts = {'password'}
        with patch('oauth_flow._fresh_totp', return_value=('123456', 100)) as generate:
            self.assertEqual(self.step(attempts), 'factor_pending')
            self.assertEqual(self.step(attempts), 'waiting')
            generate.assert_called_once()
        self.assertEqual(self.page.locator('input').input_value(), '123456')

    def test_authenticator_choice_does_not_override_new_sms_or_email_challenge(self):
        for title, expected in (('Check your email', 'email_otp_required'), ('Text message', 'sms_otp_required')):
            self.load('<h1>' + title + '</h1><input name=code>')
            with patch('oauth_flow._fresh_totp') as generate:
                self.assertEqual(self.step({'password', 'totp', 'factor_choice_authenticator'}), expected)
                generate.assert_not_called()
            self.assertEqual(self.page.locator('input').input_value(), '')

    def test_cancel_before_step_prevents_click_fill_and_totp_generation(self):
        self.load('<h1>Authenticator app</h1><input name=code>')
        self.cancel.set()
        with patch('oauth_flow._fresh_totp') as generate:
            with self.assertRaises(flow.AuthorizationError) as caught:
                self.step(set())
            self.assertEqual(caught.exception.code, 'cancelled')
            generate.assert_not_called()
        self.assertEqual(self.page.locator('input').input_value(), '')

    def test_post_totp_stall_does_not_keep_password_extended_grace(self):
        self.load('''<h1>Authenticator app</h1><form onsubmit="event.preventDefault();
            document.body.innerHTML='<h1>Loading</h1>'"><input name=code></form>''')
        start = time.monotonic()
        with patch('oauth_flow._fresh_totp', return_value=('123456', 100)):
            with self.assertRaises(flow.AuthorizationError) as caught:
                flow._wait_for_callback(self.page, self.browser, flow.PendingCallback(), self.account,
                    lambda *args: None, self.cancel, start + 4, idle_seconds=.2,
                    password_transition_seconds=3)
        self.assertEqual(caught.exception.code, 'page_unrecognized')
        self.assertLess(time.monotonic() - start, 1.6)

    def test_cancelled_step_skips_any_more_dom_diagnostics(self):
        self.load('<h1>Loading</h1>')
        with patch('oauth_flow._automate_step', side_effect=flow.AuthorizationError('stopped', 'cancelled')), \
                patch('oauth_flow._page_diagnostic') as diagnostics:
            with self.assertRaises(flow.AuthorizationError) as caught:
                flow._wait_for_callback(self.page, self.browser, flow.PendingCallback(), self.account,
                    lambda *args: None, self.cancel, time.monotonic() + 5)
            self.assertEqual(caught.exception.code, 'cancelled')
            diagnostics.assert_not_called()


class NavigationCancellationTests(unittest.TestCase):
    def test_cancelled_navigation_does_not_open_page(self):
        page = MagicMock()
        cancel = threading.Event()
        cancel.set()
        with self.assertRaises(flow.AuthorizationError) as caught:
            flow._navigate_login(page, 'https://auth.openai.com/local-fixture', time.monotonic()+10,
                                 cancel_event=cancel)
        self.assertEqual(caught.exception.code, 'cancelled')
        page.goto.assert_not_called()

    def test_stop_during_dom_readiness_prevents_further_wait(self):
        page = MagicMock()
        cancel = threading.Event()
        def dom_wait(*args, **kwargs):
            cancel.set()
            raise TimeoutError()
        page.wait_for_load_state.side_effect = dom_wait
        with self.assertRaises(flow.AuthorizationError) as caught:
            flow._navigate_login(page, 'https://auth.openai.com/local-fixture', time.monotonic()+10,
                                 cancel_event=cancel)
        self.assertEqual(caught.exception.code, 'cancelled')
        self.assertEqual(page.wait_for_load_state.call_count, 1)
        self.assertEqual(page.goto.call_args.kwargs['wait_until'], 'commit')
        self.assertLessEqual(page.wait_for_load_state.call_args.kwargs['timeout'], 1000)


if __name__ == '__main__':
    unittest.main()
