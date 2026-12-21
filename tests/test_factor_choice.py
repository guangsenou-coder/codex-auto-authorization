"""Synthetic local pages for the normal authenticator-factor choice."""
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from playwright.sync_api import sync_playwright

import oauth_flow as flow


class FactorChoiceTests(unittest.TestCase):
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
        self.page = self.context.new_page()
        self.account = {'email': 'synthetic@example.test', 'password': 'SYNTHETIC',
                        'totp_secret': 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'}
        self.cancel = threading.Event()
        self.context.route('**/*', lambda route: route.fulfill(status=200,
            content_type='text/html; charset=utf-8', body=self.html))

    def tearDown(self):
        self.context.close()

    def load(self, html):
        self.html = html
        self.page.goto('https://auth.openai.com/unit-test', wait_until='domcontentloaded')

    def test_email_page_explicit_authenticator_option_is_selected_then_totp_filled(self):
        self.load('''<h1>Check your email</h1><p>Enter the code sent to your email.</p>
          <button id="auth" onclick="document.querySelector('h1').textContent='Use your authenticator app'">Use authenticator app</button>
          <input name=code>''')
        attempts = {'password'}
        reports = []
        with patch('oauth_flow._fresh_totp', return_value=('123456', 100)) as fresh:
            self.assertEqual(flow._automate_step(self.page, self.account, attempts, lambda *x: reports.append(x), self.cancel, time.monotonic()+5), 'factor_pending')
            self.assertIn('factor_choice_authenticator', attempts)
            self.assertEqual(self.page.locator('h1').inner_text(), 'Use your authenticator app')
            self.assertEqual(flow._automate_step(self.page, self.account, attempts, lambda *x: reports.append(x), self.cancel, time.monotonic()+5), 'waiting')
            fresh.assert_called_once()
            self.assertEqual(self.page.locator('input[name=code]').input_value(), '123456')
        self.assertIn('身份验证器', str(reports))

    def test_email_page_without_alternative_remains_email_manual(self):
        self.load('<h1>Check your inbox</h1><p>Enter the code sent to your email.</p><input name=code>')
        attempts = {'password'}
        with patch('oauth_flow._fresh_totp') as fresh:
            self.assertEqual(flow._automate_step(self.page, self.account, attempts, lambda *x: None, self.cancel, time.monotonic()+5), 'email_otp_required')
            fresh.assert_not_called()

    def test_generic_other_method_only_clicks_on_explicit_email_page(self):
        self.load('''<h1>Check your email</h1><p>Enter the code sent to your email.</p>
          <button onclick="document.querySelector('h1').textContent='身份验证器应用'">Try another way</button><input name=code>''')
        attempts = {'password'}
        self.assertEqual(flow._automate_step(self.page, self.account, attempts, lambda *x: None, self.cancel, time.monotonic()+5), 'factor_pending')
        self.assertIn('factor_choice_other_method', attempts)
        self.assertNotIn('factor_choice_authenticator', attempts)

    def test_no_authenticator_option_is_not_guessed_from_numeric_input(self):
        self.load('<h1>输入代码</h1><input name=code inputmode=numeric>')
        attempts = {'password'}
        with patch('oauth_flow._fresh_totp') as fresh:
            self.assertEqual(flow._automate_step(self.page, self.account, attempts, lambda *x: None, self.cancel, time.monotonic()+5), 'factor_pending')
            fresh.assert_not_called()
            self.assertNotIn('factor_choice_authenticator', attempts)


if __name__ == '__main__':
    unittest.main()
