"""Verification patience is independent from background retry and OTP validity."""
import inspect
import unittest
from unittest.mock import patch, MagicMock
import threading

import oauth_flow as flow


class ManualWaitBudgetTests(unittest.TestCase):
    def test_default_manual_wait_ten_minutes_background_three_minutes(self):
        params = inspect.signature(flow.authorize_account).parameters
        self.assertEqual(params['timeout_seconds'].default, 180)
        self.assertEqual(params['manual_timeout_seconds'].default, 600)
        self.assertEqual(flow._authorization_timeout(180, False, 600), 180)
        self.assertEqual(flow._authorization_timeout(180, True, 600), 600)

    def test_selected_mode_uses_its_own_explicit_budget(self):
        self.assertEqual(flow._authorization_timeout(5, True, 12), 12)
        self.assertEqual(flow._authorization_timeout(5, False, 12), 5)

    def test_reject_invalid_or_unbounded_selected_budget(self):
        for value in (0, -1, 1801, float('inf'), float('nan'), True, '600', None):
            with self.subTest(value=value):
                with self.assertRaises(flow.AuthorizationError):
                    flow._authorization_timeout(180, True, value)
                with self.assertRaises(flow.AuthorizationError):
                    flow._authorization_timeout(value, False, 600)

    def test_cancelled_login_exits_before_browser_or_callback(self):
        event = threading.Event()
        event.set()
        with patch('oauth_flow._acquire_hub') as hub:
            with self.assertRaises(flow.AuthorizationError) as cm:
                flow.authorize_account({'email': 'synthetic@example.test', 'password': 'SYNTHETIC'}, lambda *args: None,
                                       event, headless=False, manual_wait=True)
            self.assertEqual(cm.exception.code, 'cancelled')
            hub.assert_not_called()

    def test_engine_passes_ten_minute_deadline_and_closes_owned_browser(self):
        account = {'email': 'synthetic@example.test', 'password': 'SYNTHETIC'}
        for manual, duration in ((False, 180), (True, 600)):
            with self.subTest(manual=manual):
                browser = MagicMock()
                factory = MagicMock()
                factory.return_value.__enter__.return_value.chromium.launch.return_value = browser
                hub = MagicMock()
                hub.register.return_value = ('synthetic-state', flow.PendingCallback())
                with patch('playwright.sync_api.sync_playwright', factory), \
                        patch('oauth_flow._acquire_hub', return_value=hub), \
                        patch('oauth_flow._release_hub'), \
                        patch('oauth_flow.time.monotonic', return_value=100), \
                        patch('oauth_flow._navigate_login') as navigate, \
                        patch('oauth_flow._wait_for_callback', side_effect=flow.AuthorizationError('local synthetic cancellation', 'cancelled')) as wait:
                    with self.assertRaises(flow.AuthorizationError):
                        flow.authorize_account(account, lambda *args: None, threading.Event(),
                                               headless=False, manual_wait=manual)
                self.assertEqual(navigate.call_args.args[2], 100 + duration)
                self.assertEqual(wait.call_args.args[6], 100 + duration)
                self.assertEqual(wait.call_args.args[7], manual)
                browser.close.assert_called_once()

    def test_engine_launches_explicit_clean_browser_args(self):
        account = {'email': 'synthetic@example.test', 'password': 'SYNTHETIC'}
        browser = MagicMock()
        factory = MagicMock()
        factory.return_value.__enter__.return_value.chromium.launch.return_value = browser
        hub = MagicMock()
        hub.register.return_value = ('synthetic-state', flow.PendingCallback())
        with patch('playwright.sync_api.sync_playwright', factory), \
                patch('oauth_flow._acquire_hub', return_value=hub), \
                patch('oauth_flow._release_hub'), \
                patch('oauth_flow._navigate_login'), \
                patch('oauth_flow._wait_for_callback', side_effect=flow.AuthorizationError('synthetic', 'cancelled')):
            with self.assertRaises(flow.AuthorizationError):
                flow.authorize_account(account, lambda *args: None, threading.Event(), headless=False)
        args = factory.return_value.__enter__.return_value.chromium.launch.call_args.kwargs['args']
        self.assertIn('--incognito', args)
        self.assertIn('--disable-extensions', args)
        self.assertIn('--disable-sync', args)


if __name__ == '__main__':
    unittest.main()
