from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor

from batch import BatchManager
from store import AccountStore

WORK = Path(__file__).resolve().parents[3] / 'work'
WORK.mkdir(exist_ok=True)


class Cipher:
    def encrypt(self, value):
        return json.dumps(value).encode()
    def decrypt(self, value):
        return json.loads(value)


class AuthError(ValueError):
    def __init__(self, message, code):
        super().__init__(message)
        self.code = code


def tokens(account):
    return {'access_token': 'fake-access', 'refresh_token': 'fake-refresh', 'email': account['email']}


class QueueRepairTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='queue-repair-', dir=WORK)
        self.path = Path(self.temp.name) / 'fake.db'
        self.store = AccountStore(self.path, Cipher())

    def tearDown(self):
        self.temp.cleanup()

    def import_rows(self, count):
        self.store.import_accounts([{'email': f'fake{i}@example.invalid', 'password': 'SECRET_PASSWORD', 'totp_secret': ''} for i in range(count)])
        return self.store.list_accounts()

    def wait(self, manager):
        deadline = time.monotonic() + 12
        while manager.snapshot()['running'] and time.monotonic() < deadline:
            time.sleep(.01)
        self.assertFalse(manager.snapshot()['running'])
        self.assertEqual(manager.snapshot()['remaining'], 0)
        self.assertTrue(all(f.done() for f in manager.futures.values()))

    def test_eight_manual_release_ninth_and_later_execute(self):
        rows = self.import_rows(43)
        manual_ids = {r['id'] for r in rows[:8]}
        called = []
        barrier = threading.Barrier(8)
        def authorize(account, on_status, cancel, **options):
            self.assertFalse(options['headless'])
            self.assertTrue(options['background_window'])
            self.assertFalse(options['manual_wait'])
            called.append(account['id'])
            if account['id'] in manual_ids:
                barrier.wait(5)
                on_status('needs_manual', '需要邮箱人工验证码')
                raise AssertionError('callback must release background slot')
            return tokens(account)
        manager = BatchManager(self.store, authorize)
        self.assertEqual(manager.start(workers=8), 43)
        self.wait(manager)
        self.assertEqual(len(called), 51)  # Eight generic manual results each receive one bounded recheck.
        states = self.store.list_accounts()
        self.assertEqual(sum(r['status'] == 'needs_manual' for r in states), 8)
        self.assertEqual(sum(r['status'] == 'success' for r in states), 35)

    def test_fifty_mixed_and_deactivated_not_retried(self):
        rows = self.import_rows(50)
        kinds = {r['id']: i % 5 for i, r in enumerate(rows)}
        def authorize(account, callback, cancel, **options):
            kind = kinds[account['id']]
            if kind == 0: return tokens(account)
            if kind == 1: raise AuthError('密码错误 SECRET_PASSWORD', 'invalid_password')
            if kind == 2: raise AuthError('需要人工', 'email_otp_required')
            if kind == 3: raise AuthError('已停用', 'account_deactivated')
            raise AuthError('2FA拒绝', 'totp_rejected')
        manager = BatchManager(self.store, authorize)
        manager.start(workers=8)
        self.wait(manager)
        states = self.store.list_accounts()
        self.assertEqual(sum(r['status'] == 'success' for r in states), 10)
        self.assertEqual(sum(r['status'] == 'needs_manual' for r in states), 10)
        self.assertEqual(sum(r['error_code'] == 'account_deactivated' for r in states), 10)
        self.assertNotIn('SECRET_PASSWORD', str(states) + str(self.store.events()))
        manager.authorizer = lambda account, *args, **kwargs: tokens(account)
        # Known email challenges without a mailbox do not become auto-retries.
        queued = manager.start(workers=8)
        self.wait(manager)
        self.assertEqual(queued, 20)
        self.assertEqual(sum(r['status'] == 'success' for r in self.store.list_accounts()), 30)
        self.assertEqual(sum(r['error_code'] == 'email_otp_required' for r in self.store.list_accounts()), 10)

    def test_stop_cancel_and_restart_preserves_success(self):
        rows = self.import_rows(50)
        self.store.save_tokens(rows[0]['id'], tokens(rows[0]))
        entered = threading.Event()
        def authorize(account, callback, cancel, **options):
            entered.set()
            cancel.wait(5)
            raise AuthError('停止', 'cancelled')
        manager = BatchManager(self.store, authorize)
        manager.start(workers=8)
        self.assertTrue(entered.wait(3))
        manager.stop()
        self.wait(manager)
        self.assertEqual(sum(r['status'] == 'success' for r in self.store.list_accounts()), 1)
        self.assertEqual(sum(r['status'] == 'cancelled' for r in self.store.list_accounts()), 49)
        manager.authorizer = lambda account, *args, **kwargs: tokens(account)
        self.assertEqual(manager.start(workers=8), 49)
        self.wait(manager)
        self.assertTrue(all(r['status'] == 'success' for r in self.store.list_accounts()))

    def test_private_read_and_post_read_exception_do_not_stall(self):
        rows = self.import_rows(12)
        original = self.store.private_account
        broken = rows[0]['id']
        def read(account_id):
            if account_id == broken: raise ValueError('OPAQUE_SECRET')
            return original(account_id)
        self.store.private_account = read
        manager = BatchManager(self.store, lambda *args, **kwargs: (_ for _ in ()).throw(ValueError('SECRET_PASSWORD')))
        manager.start(workers=8)
        self.wait(manager)
        self.assertTrue(all(r['status'] == 'failed' for r in self.store.list_accounts()))
        self.assertNotIn('OPAQUE_SECRET', str(self.store.events()))
        self.assertNotIn('SECRET_PASSWORD', str(self.store.events()))

    def test_visible_requires_explicit_one_selected(self):
        rows = self.import_rows(2)
        called = []
        def authorize(account, callback, cancel, **options):
            called.append(options)
            return tokens(account)
        manager = BatchManager(self.store, authorize)
        for ids, workers in [(None, 1), ([r['id'] for r in rows], 1), ([rows[0]['id']], 8)]:
            with self.assertRaises(ValueError): manager.start(ids, workers, mode='visible')
        manager.start([rows[0]['id']], 1, mode='visible')
        self.wait(manager)
        self.assertEqual(called, [{'headless': False, 'background_window': False, 'manual_wait': True}])
        self.assertEqual(manager.snapshot()['mode'], 'visible')

    def test_fast_completions_and_explicit_visible_deactivated(self):
        rows = self.import_rows(50)
        manager = BatchManager(self.store, lambda account, *args, **kwargs: tokens(account))
        self.store.update_status(rows[0]['id'], 'failed', '已停用', error_code='account_deactivated')
        self.assertEqual(manager.start(workers=8), 49)
        self.wait(manager)
        self.assertEqual(manager.start([rows[0]['id']], workers=1, mode='visible'), 1)
        self.wait(manager)
        self.assertTrue(all(r['status'] == 'success' for r in self.store.list_accounts()))

    def test_partial_submit_failure_drains_before_restart(self):
        self.import_rows(12)
        class BrokenPool(ThreadPoolExecutor):
            count = 0
            def submit(self, *args, **kwargs):
                self.count += 1
                if self.count == 3:
                    raise RuntimeError('fake submit failure')
                return super().submit(*args, **kwargs)
        def authorize(account, callback, cancel, **options):
            cancel.wait(3)
            raise AuthError('停止', 'cancelled')
        manager = BatchManager(self.store, authorize)
        with patch('batch.ThreadPoolExecutor', BrokenPool):
            with self.assertRaises(RuntimeError): manager.start(workers=8)
        self.wait(manager)
        self.assertTrue(all(r['status'] == 'cancelled' for r in self.store.list_accounts()))
        manager.authorizer = lambda account, *args, **kwargs: tokens(account)
        manager.start(workers=8)
        self.wait(manager)
        self.assertTrue(all(r['status'] == 'success' for r in self.store.list_accounts()))

    def test_old_schema_migration_and_explicit_insert_preserve_tokens(self):
        legacy = Path(self.temp.name) / 'legacy.db'
        private = Cipher().encrypt({'password': 'fake', 'totp_secret': '', 'tokens': {'access_token': 'saved'}})
        with closing(sqlite3.connect(legacy)) as db:
            db.execute("CREATE TABLE accounts (id TEXT PRIMARY KEY,email TEXT UNIQUE,private BLOB,has_totp INTEGER,status TEXT,stage TEXT,error TEXT,created_at TEXT,updated_at TEXT)")
            db.execute("INSERT INTO accounts VALUES (?,?,?,?,?,?,?,?,?)", ('old', 'old@example.invalid', private, 0, 'success', 'done', '', 'date', 'date'))
            db.commit()
        store = AccountStore(legacy, Cipher())
        self.assertEqual(store.private_account('old')['tokens'], {'access_token': 'saved'})
        self.assertEqual(store.list_accounts()[0]['error_code'], '')
        self.assertEqual(store.import_accounts([{'email':'new@example.invalid','password':'fake','totp_secret':''}]), (1,0))
        store.update_status('old', 'failed', 'failed', error_code='NOT_WHITELISTED')
        self.assertEqual(store.private_account('old')['error_code'], '')
        store.update_status('old', 'needs_manual', 'manual', error_code='captcha_required')
        restarted = AccountStore(legacy, Cipher())
        self.assertEqual(restarted.private_account('old')['status'], 'needs_manual')
        restarted.save_tokens('old', {'access_token': 'still-saved'})
        self.assertEqual(restarted.private_account('old')['error_code'], '')
        self.assertEqual(restarted.private_account('old')['tokens'], {'access_token': 'still-saved'})


if __name__ == '__main__':
    unittest.main()
