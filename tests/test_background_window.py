import os
from pathlib import Path
import sys
import unittest
from unittest.mock import MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from background_window import BackgroundWindow, BackgroundWindowError, browser_pid, windows_for_pid


class PIDTests(unittest.TestCase):
    def test_pid_must_be_unique_verified_cdp_browser(self):
        for rows in ([], [{'type': 'renderer', 'id': 3}],
                     [{'type': 'browser', 'id': 1}, {'type': 'browser', 'id': 2}],
                     [{'type': 'browser', 'id': os.getpid()}]):
            browser = MagicMock()
            browser.new_browser_cdp_session.return_value.send.return_value = {'processInfo': rows}
            with self.assertRaises(BackgroundWindowError):
                browser_pid(browser)

    def test_mutually_exclusive_modes(self):
        import oauth_flow
        for options in ({'background_window': True},
                        {'background_window': True, 'headless': False, 'manual_wait': True}):
            with self.assertRaises(oauth_flow.AuthorizationError):
                oauth_flow.authorize_account({}, lambda *a: None, None, **options)


@unittest.skipUnless(os.name == 'nt', 'Windows UI only')
class RealWindowTests(unittest.TestCase):
    def test_headed_hidden_fill_cleanup_and_other_browser_untouched(self):
        from playwright.sync_api import sync_playwright
        with sync_playwright() as pw:
            browsers = []
            guard = None
            try:
                # Both are isolated test launches; never enumerate user Chrome.
                other = pw.chromium.launch(channel='chrome', headless=False,
                                            args=['--window-position=-32000,-32000'])
                browsers.append(other)
                other_page = other.new_page()
                other_page.route('**/*', lambda route: route.fulfill(body='<input>', content_type='text/html'))
                other_page.goto('http://local.test/')
                other_pid = browser_pid(other)
                before = set(windows_for_pid(other_pid, visible_only=True))
                self.assertTrue(before)
                target = pw.chromium.launch(channel='chrome', headless=False,
                                             args=['--window-position=-32000,-32000'])
                browsers.append(target)
                guard = BackgroundWindow(target).start()
                self.assertNotEqual(guard.pid, other_pid)
                page = target.new_page()
                page.route('**/*', lambda route: route.fulfill(body='<input type=email>', content_type='text/html'))
                page.goto('http://local.test/')
                page.wait_for_timeout(300)
                guard.check()
                self.assertEqual(windows_for_pid(guard.pid, visible_only=True), [])
                page.locator('input').fill('fake@example.test')
                self.assertEqual(page.locator('input').input_value(), 'fake@example.test')
                self.assertEqual(set(windows_for_pid(other_pid, visible_only=True)), before)
                guard.close()
                self.assertFalse(guard.thread.is_alive())
                target.close()
                self.assertEqual(windows_for_pid(guard.pid, visible_only=True), [])
            finally:
                if guard is not None:
                    guard.close()
                for browser in browsers:
                    browser.close()


if __name__ == '__main__':
    unittest.main()
