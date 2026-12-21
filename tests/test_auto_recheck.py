from collections import Counter
import threading
import time
import unittest
from unittest.mock import patch

from batch import BatchManager, RECHECK_CODES
import test_queue_repair as queue_tests
from test_queue_repair import AuthError, tokens


class AutoRecheckTests(queue_tests.QueueRepairTests):
    def test_eight_manual_release_ninth_and_later_execute(self):
        rows = self.import_rows(43)
        manual_ids = {r['id'] for r in rows[:8]}
        barrier = threading.Barrier(8)
        calls = Counter()
        def authorize(account, callback, cancel, **options):
            calls[account['id']] += 1
            if account['id'] in manual_ids:
                if calls[account['id']] == 1:
                    barrier.wait(5)
                callback('needs_manual', '未知页面需复核')
                raise AssertionError('background callback should release slot')
            return tokens(account)
        manager = BatchManager(self.store, authorize)
        with patch('batch.RECHECK_BACKOFF_SECONDS', .001):
            manager.start(workers=8)
            self.wait(manager)
        self.assertEqual(len(calls), 43)
        self.assertEqual(sum(calls.values()), 51)
        self.assertTrue(all(calls[ident] == 2 for ident in manual_ids))
        states = self.store.list_accounts()
        self.assertEqual(sum(r['status'] == 'needs_manual' for r in states), 8)
        self.assertEqual(sum(r['status'] == 'success' for r in states), 35)

    def test_first_unknown_then_success(self):
        self.import_rows(1)
        calls = []
        def authorize(account, callback, cancel, **options):
            calls.append(account['id'])
            if len(calls) == 1:
                raise AuthError('未知页 SECRET_PASSWORD', 'page_unrecognized')
            return tokens(account)
        manager = BatchManager(self.store, authorize)
        with patch('batch.RECHECK_BACKOFF_SECONDS', .001):
            manager.start()
            self.wait(manager)
        self.assertEqual(len(calls), 2)
        self.assertEqual(self.store.list_accounts()[0]['status'], 'success')
        stages = str(self.store.events())
        self.assertIn('第1/2次', stages)
        self.assertIn('正在自动复核(2/2)', stages)
        self.assertNotIn('SECRET_PASSWORD', stages)

    def test_each_soft_code_twice_and_final_specific_reason(self):
        self.import_rows(1)
        for code in RECHECK_CODES:
            calls = []
            def authorize(account, callback, cancel, **options):
                calls.append(1)
                raise AuthError('固定原因 SECRET_PASSWORD', code)
            manager = BatchManager(self.store, authorize)
            with patch('batch.RECHECK_BACKOFF_SECONDS', .001):
                manager.start()
                self.wait(manager)
            row = self.store.list_accounts()[0]
            self.assertEqual(len(calls), 2, code)
            self.assertEqual(row['error_code'], code)
            self.assertIn('已自动复核两次', row['error'])
            self.assertIn('固定原因', row['error'])
            self.assertNotIn('SECRET_PASSWORD', row['error'])

    def test_hard_codes_once(self):
        codes = ['account_deactivated', 'invalid_password', 'invalid_totp', 'totp_rejected',
                 'captcha_required', 'browser_verification_required', 'email_otp_required',
                 'sms_otp_required', 'sso_required', 'identity_mismatch', 'oauth_denied', 'cancelled']
        rows = self.import_rows(len(codes))
        mapping = {r['id']: code for r, code in zip(rows, codes)}
        calls = Counter()
        def authorize(account, callback, cancel, **options):
            calls[account['id']] += 1
            raise AuthError('固定错误', mapping[account['id']])
        manager = BatchManager(self.store, authorize)
        manager.start(workers=8)
        self.wait(manager)
        self.assertEqual(set(calls.values()), {1})
        self.assertEqual(len(calls), len(codes))
        self.assertEqual({r['error_code'] for r in self.store.list_accounts()}, set(codes))

    def test_visible_no_recheck(self):
        row = self.import_rows(1)[0]
        calls = []
        def authorize(account, callback, cancel, **options):
            calls.append(1)
            raise AuthError('未知', 'manual_required')
        manager = BatchManager(self.store, authorize)
        manager.start([row['id']], workers=1, mode='visible')
        self.wait(manager)
        self.assertEqual(len(calls), 1)
        self.assertEqual(self.store.list_accounts()[0]['status'], 'needs_manual')

    def test_stop_during_backoff(self):
        self.import_rows(1)
        calls = []
        def authorize(account, callback, cancel, **options):
            calls.append(1)
            raise AuthError('未知', 'manual_required')
        manager = BatchManager(self.store, authorize)
        manager.start()
        deadline = time.monotonic() + 4
        while '等待2秒' not in self.store.list_accounts()[0]['stage'] and time.monotonic() < deadline:
            time.sleep(.005)
        started = time.monotonic()
        manager.stop()
        self.wait(manager)
        self.assertLess(time.monotonic() - started, 1)
        self.assertEqual(len(calls), 1)
        self.assertEqual(self.store.list_accounts()[0]['status'], 'cancelled')

    def test_stop_second_login(self):
        self.import_rows(1)
        entered = threading.Event()
        calls = []
        def authorize(account, callback, cancel, **options):
            calls.append(1)
            if len(calls) == 1:
                raise AuthError('未知', 'timeout')
            entered.set()
            cancel.wait(5)
            raise AuthError('取消', 'cancelled')
        manager = BatchManager(self.store, authorize)
        with patch('batch.RECHECK_BACKOFF_SECONDS', .001):
            manager.start()
            self.assertTrue(entered.wait(3))
            manager.stop()
            self.wait(manager)
        self.assertEqual(len(calls), 2)
        self.assertEqual(self.store.list_accounts()[0]['status'], 'cancelled')

    def test_mixed_fifty_drain(self):
        rows = self.import_rows(50)
        kind = {r['id']: i % 5 for i, r in enumerate(rows)}
        calls = Counter()
        def authorize(account, callback, cancel, **options):
            account_id = account['id']
            calls[account_id] += 1
            if kind[account_id] == 0:
                return tokens(account)
            if kind[account_id] == 1 and calls[account_id] == 2:
                return tokens(account)
            if kind[account_id] in (1, 2):
                raise AuthError('未知 SECRET_PASSWORD', 'page_unrecognized')
            if kind[account_id] == 3:
                raise AuthError('停用', 'account_deactivated')
            raise AuthError('邮箱验证', 'email_otp_required')
        manager = BatchManager(self.store, authorize)
        with patch('batch.RECHECK_BACKOFF_SECONDS', .001):
            manager.start(workers=8)
            self.wait(manager)
        self.assertEqual(len(calls), 50)
        self.assertTrue(all(calls[ident] == (2 if number in (1, 2) else 1) for ident, number in kind.items()))
        self.assertEqual(sum(r['status'] == 'success' for r in self.store.list_accounts()), 20)
        self.assertNotIn('SECRET_PASSWORD', str(self.store.events()))


if __name__ == '__main__':
    unittest.main()
