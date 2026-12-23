"""Local, no-network state regressions. All records and browser objects synthetic."""
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import MagicMock, patch

import batch
import oauth_flow as flow
from store import AccountStore
import web_checks
import web_login as web


class Cipher:
    def encrypt(self, value): return json.dumps(value).encode()
    def decrypt(self, value): return json.loads(value)


class ChallengeStateTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.store = AccountStore(Path(self.temp.name) / 'synthetic.sqlite3', Cipher())
        self.store.import_accounts([{'email':'synthetic@example.test', 'password':'SYNTHETIC', 'totp_secret':''}])
        self.ident = self.store.list_accounts()[0]['id']
    def tearDown(self): self.temp.cleanup()
    def row(self): return self.store.list_accounts()[0]
    def wait(self, manager):
        until = time.monotonic() + 3
        while manager.snapshot()['running'] and time.monotonic() < until: time.sleep(.01)
        self.assertFalse(manager.snapshot()['running'])

    def test_visible_challenge_persisted_during_wait_and_after_end(self):
        for ending in ('cancelled', 'timeout', 'browser_closed', 'browser_failed'):
            with self.subTest(ending=ending):
                cancel = threading.Event()
                observed = []
                def authorize(account, status, event, **options):
                    status('needs_manual', flow.MANUAL_MESSAGES['email_otp_required'])
                    observed.append(self.row()['error_code'])
                    if ending == 'cancelled': event.set()
                    raise flow.AuthorizationError('Synthetic end', ending)
                manager = batch.BatchManager(self.store, authorize)
                manager._run_one(self.ident, cancel, 'visible')
                self.assertEqual(observed, ['email_otp_required'])
                self.assertEqual(self.row()['status'], 'needs_manual')
                self.assertEqual(self.row()['error_code'], 'email_otp_required')
                self.assertEqual(self.row()['stage'].count(flow.MANUAL_MESSAGES['email_otp_required']), 1)

    def test_new_attempt_does_not_retain_prior_generic_challenge(self):
        calls=[]
        def authorize(account, status, event, **options):
            calls.append(1)
            if len(calls)==1: status('needs_manual', 'Synthetic unrecognized page')
            raise flow.AuthorizationError('Synthetic timeout', 'timeout')
        manager=batch.BatchManager(self.store,authorize)
        with patch('batch.RECHECK_BACKOFF_SECONDS',.001):
            manager.start(); self.wait(manager)
        self.assertEqual(len(calls),2)
        self.assertEqual(self.row()['error_code'],'timeout')
        self.assertEqual(self.row()['status'],'failed')

    def test_progress_after_challenge_clears_old_reason(self):
        def authorize(account, status, event, **options):
            status('needs_manual', flow.MANUAL_MESSAGES['email_otp_required'])
            status('running', '已继续账号登录，等待官方回调。')
            raise flow.AuthorizationError('Synthetic end', 'timeout')
        batch.BatchManager(self.store, authorize)._run_one(self.ident, threading.Event(), 'visible')
        self.assertEqual(self.row()['error_code'], 'timeout')
        self.assertEqual(self.row()['status'], 'failed')

    def test_known_email_without_link_skipped_in_background_without_private_read(self):
        for status in ('needs_manual', 'cancelled', 'failed'):
            self.store.update_status(self.ident, status, 'synthetic challenge', error_code='email_otp_required')
            with patch.object(self.store, 'private_account') as private:
                authorizer = MagicMock()
                manager = batch.BatchManager(self.store, authorizer)
                with self.assertRaisesRegex(ValueError, '没有可自动处理'): manager.start()
                private.assert_not_called(); authorizer.assert_not_called()
                self.assertFalse(manager.snapshot()['running'])
                self.assertEqual(self.row()['error_code'], 'email_otp_required')

    def test_empty_selection_never_expands_to_all(self):
        manager = batch.BatchManager(self.store, MagicMock())
        with self.assertRaisesRegex(ValueError, '没有选择'): manager.start([])
        self.assertFalse(manager.snapshot()['running'])
        self.assertEqual(self.row()['status'], 'pending')

    def test_known_email_visible_is_still_explicitly_available(self):
        self.store.update_status(self.ident, 'needs_manual', 'email', error_code='email_otp_required')
        authorizer = MagicMock(side_effect=flow.AuthorizationError('email', 'email_otp_required'))
        manager = batch.BatchManager(self.store, authorizer)
        self.assertEqual(manager.start([self.ident], 1, 'visible'), 1)
        self.wait(manager)
        authorizer.assert_called_once()

    def test_email_with_link_can_be_rechecked(self):
        self.store.update_status(self.ident, 'needs_manual', 'email', error_code='email_otp_required')
        with self.store.connect() as db: db.execute('UPDATE accounts SET has_mail_code=1 WHERE id=?',(self.ident,))
        authorizer = MagicMock(side_effect=flow.AuthorizationError('email', 'email_otp_required'))
        manager = batch.BatchManager(self.store, authorizer)
        self.assertEqual(manager.start(), 1); self.wait(manager); authorizer.assert_called_once()

    def test_explicit_callback_challenge_does_not_repeat(self):
        called = []
        def authorize(account, status, event, **options):
            called.append(1); status('needs_manual', flow.MANUAL_MESSAGES['email_otp_required'])
        manager = batch.BatchManager(self.store, authorize)
        manager.start(); self.wait(manager)
        self.assertEqual(called, [1]); self.assertEqual(self.row()['error_code'], 'email_otp_required')

    def test_restart_retains_typed_challenge_without_guessing_history(self):
        self.store.update_status(self.ident, 'running', 'synthetic', error_code='email_otp_required')
        restored = AccountStore(self.store.path, Cipher())
        self.assertEqual(restored.list_accounts()[0]['status'], 'needs_manual')
        self.assertEqual(restored.list_accounts()[0]['error_code'], 'email_otp_required')
        self.store.update_status(self.ident, 'running', 'unknown')
        restored = AccountStore(self.store.path, Cipher())
        self.assertEqual(restored.list_accounts()[0]['status'], 'cancelled')
        self.assertEqual(restored.list_accounts()[0]['error_code'], '')

    def test_stop_before_observation_remains_cancelled(self):
        cancel=threading.Event(); cancel.set()
        batch.BatchManager(self.store, MagicMock())._run_one(self.ident, cancel, 'visible')
        self.assertEqual(self.row()['status'], 'cancelled')

    def test_web_manager_keeps_current_manual_on_stop_and_preserves_accounts(self):
        before = self.row()
        for ending in ('cancelled', 'timeout', 'browser_failed'):
            cancel=threading.Event()
            control={'_manual_status':'', '_window_ready':False, 'close_event':threading.Event()}
            def checker(account, status, event, **options):
                status('web_manual', 'email_otp_required')
                if ending == 'cancelled': event.set()
                return {'status':ending}
            manager=web_checks.WebCheckManager(self.store, checker=checker)
            manager._run_one(self.ident, cancel, control)
            result=manager.results()[self.ident]
            self.assertEqual(result['status'], 'email_otp_required')
            self.assertFalse(result['identity_verified'])
            self.assertEqual(self.row(), before)

    def test_web_public_cancel_unknown_not_promoted(self):
        result=web_checks.WebCheckManager._public_result({'status':'timeout'}, 'synthetic@example.test', True)
        self.assertEqual(result['status'], 'cancelled')


class EngineChallengeTests(unittest.TestCase):
    def test_oauth_end_preserves_observed_factor_without_dom_after_cancel(self):
        for ending in ('timeout', 'cancelled', 'closed', 'wait_closed'):
            with self.subTest(ending=ending):
                clock=[0.0]; cancelled=threading.Event(); reports=[]; closed=[False]
                page=MagicMock(); page.url='https://auth.openai.com/synthetic'
                page.locator.return_value.inner_text.return_value='Synthetic email challenge'
                page.is_closed.side_effect=lambda:closed[0]
                browser=MagicMock(); browser.is_connected.return_value=True
                callback=MagicMock(); callback.event.is_set.return_value=False
                def status(kind, message):
                    reports.append((kind,message))
                    if kind=='needs_manual':
                        if ending=='cancelled': cancelled.set()
                        if ending=='closed': closed[0]=True
                def wait(ms):
                    if ending=='wait_closed' and reports: raise RuntimeError('Synthetic closed page')
                    clock[0] += ms/1000
                page.wait_for_timeout.side_effect=wait
                with patch('oauth_flow.time.monotonic',side_effect=lambda:clock[0]), patch('oauth_flow._automate_step',return_value='email_otp_required'), patch('oauth_flow._page_diagnostic',return_value={'heading_category':'email'}):
                    with self.assertRaises(flow.AuthorizationError) as cm:
                        flow._wait_for_callback(page,browser,callback,{},status,cancelled,4,True)
                self.assertEqual(cm.exception.code,'email_otp_required')
                self.assertTrue(any(x[0]=='needs_manual' for x in reports))

    def test_oauth_factor_navigation_clears_preceding_challenge(self):
        clock=[0.0]; progressed=[False]; reports=[]
        page=MagicMock();page.url='https://auth.openai.com/synthetic';page.is_closed.return_value=False
        page.locator.return_value.inner_text.return_value='Synthetic transition'
        browser=MagicMock();browser.is_connected.return_value=True
        callback=MagicMock();callback.event.is_set.return_value=False
        def status(kind,message):
            reports.append((kind,message))
            if kind=='needs_manual':progressed[0]=True
        def wait(ms):clock[0]+=ms/1000
        page.wait_for_timeout.side_effect=wait
        def step(*args):return 'factor_pending' if progressed[0] else 'email_otp_required'
        with patch('oauth_flow.time.monotonic',side_effect=lambda:clock[0]),patch('oauth_flow._automate_step',side_effect=step),patch('oauth_flow._page_diagnostic',return_value={}):
            with self.assertRaises(flow.AuthorizationError) as cm:
                flow._wait_for_callback(page,browser,callback,{},status,threading.Event(),4,True)
        self.assertEqual(cm.exception.code,'timeout')
        self.assertTrue(any(kind=='running' for kind,_ in reports))

    def test_web_end_preserves_observed_factor_with_mock_browser_only(self):
        for ending in ('timeout','cancelled','closed','disconnect','wait_closed'):
            with self.subTest(ending=ending):
                clock=[0.0]; cancel=threading.Event(); closed=[False]; connected=[True]; seen=[False]
                page=MagicMock();page.url='https://auth.openai.com/synthetic';page.is_closed.side_effect=lambda:closed[0]
                browser=MagicMock();browser.is_connected.side_effect=lambda:connected[0]
                browser.new_context.return_value.new_page.return_value=page
                factory=MagicMock();factory.return_value.__enter__.return_value.chromium.launch.return_value=browser
                def status(kind,key=''):
                    if kind=='web_manual':
                        seen[0]=True
                        if ending=='cancelled':cancel.set()
                        if ending=='closed':closed[0]=True
                        if ending=='disconnect':connected[0]=False
                def wait(ms):
                    if ending=='wait_closed' and seen[0]:raise RuntimeError('Synthetic closed page')
                    clock[0]+=ms/1000
                page.wait_for_timeout.side_effect=wait
                with patch('playwright.sync_api.sync_playwright',factory),patch('web_login.time.monotonic',side_effect=lambda:clock[0]),patch('web_login._step',return_value='email_otp_required'),patch('oauth_flow._prepare_mail_code_session',return_value=None):
                    result=web.check_web_account({'email':'synthetic@example.test','password':'SYNTHETIC'},status,cancel,background_window=False,manual_wait=True,manual_timeout_seconds=4)
                self.assertTrue(seen[0]);self.assertEqual(result['status'],'email_otp_required')
                self.assertFalse(result['identity_verified'])
                browser.close.assert_called_once()


if __name__ == '__main__': unittest.main()
