"""Synthetic concurrent website checks; never authenticates real accounts."""
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest

from store import AccountStore
from web_checks import WebCheckManager


class TestCipher:
    def encrypt(self, value):
        return json.dumps(value).encode()

    def decrypt(self, value):
        return json.loads(value)


def success(account, *_args, **_kwargs):
    return {'status': 'login_success', 'message': 'ignored page text',
            'plan_type': 'plus', 'identity_verified': True,
            'checked_email': account['email']}


class WebCheckTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.store = AccountStore(Path(self.temp.name) / 'accounts.sqlite3', TestCipher())

    def tearDown(self):
        self.temp.cleanup()

    def add(self, count):
        self.store.import_accounts([{'email': f'fake{i}@example.test',
            'password': 'SYNTHETIC_PASSWORD', 'totp_secret': 'SYNTHETIC_SEED'}
            for i in range(count)])
        return self.store.list_accounts()

    def wait(self, manager, timeout=8):
        deadline = time.monotonic() + timeout
        while manager.snapshot()['running'] and time.monotonic() < deadline:
            time.sleep(.005)
        self.assertFalse(manager.snapshot()['running'])
        self.assertEqual(manager.snapshot()['remaining'], 0)

    def account_snapshot(self):
        with self.store.connect() as db:
            return [tuple(row) for row in db.execute('SELECT * FROM accounts ORDER BY id')]

    def test_default_automatic_counts_for_all_actual_web_batches(self):
        for count in (1, 2, 3, 8, 20, 21, 85):
            with self.subTest(count=count):
                rows = self.add(count)
                expected = min(count, 20)
                release, entered = threading.Event(), threading.Event()
                calls, lock = [], threading.Lock()
                def check(account, *_args, **_kwargs):
                    with lock:
                        calls.append(account['id'])
                        if len(calls) == expected:
                            entered.set()
                    if not release.wait(6):
                        raise RuntimeError('synthetic web gate timed out')
                    return success(account)
                manager = WebCheckManager(self.store, check)
                before = self.account_snapshot()
                try:
                    self.assertEqual(manager.start(), count)
                    self.assertTrue(entered.wait(4), 'all useful website workers actually entered')
                    snap = manager.snapshot()
                    self.assertEqual(snap['workers'], expected)
                    self.assertEqual(snap['worker_mode'], 'auto')
                    self.assertEqual(snap['worker_limit'], 20)
                    self.assertEqual(snap['active_count'], expected)
                    self.assertEqual(snap['waiting_count'], count - expected)
                finally:
                    release.set()
                    self.wait(manager)
                self.assertEqual(len(calls), count)
                self.assertEqual(self.account_snapshot(), before)
                self.assertTrue(all(manager.results()[row['id']]['status'] == 'login_success' for row in rows))

    def test_web_manual_one_is_not_inherited_and_manual_capacity_is_useful(self):
        rows = self.add(3)
        manager = WebCheckManager(self.store, success)
        self.assertEqual(manager.start([rows[0]['id']], workers=1), 1)
        self.wait(manager)
        self.assertEqual(manager.snapshot()['workers'], 1)
        self.assertEqual(manager.snapshot()['worker_mode'], 'manual')
        self.assertEqual(manager.start(), 3)
        self.wait(manager)
        self.assertEqual(manager.snapshot()['workers'], 3)
        self.assertEqual(manager.snapshot()['worker_mode'], 'auto')
        self.assertEqual(manager.start(workers=20), 3)
        self.wait(manager)
        self.assertEqual(manager.snapshot()['workers'], 3)
        self.assertEqual(manager.snapshot()['worker_mode'], 'manual')

    def test_invalid_web_workers_do_not_mutate_queue_or_either_result_table(self):
        self.add(3)
        manager = WebCheckManager(self.store, success)
        before_accounts, before_results = self.account_snapshot(), manager.results()
        before_queue = manager.snapshot()
        for value in (True, False, 0, 21, 50, '20', 1.5):
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    manager.start(workers=value)
                self.assertEqual(self.account_snapshot(), before_accounts)
                self.assertEqual(manager.results(), before_results)
                self.assertEqual(manager.snapshot(), before_queue)

    def test_finite_progress_is_visible_and_timeout_retains_last_step(self):
        row = self.add(1)[0]
        progress, finish = threading.Event(), threading.Event()
        def check(account, on_status, cancel, **kw):
            on_status('web_stage', 'email_submitted')
            on_status('web_stage', 'RAW_PRIVATE_PASSWORD_OR_TOKEN')
            progress.set()
            finish.wait(3)
            return {'status': 'timeout'}
        manager = WebCheckManager(self.store, check)
        manager.start([row['id']], workers=1)
        self.assertTrue(progress.wait(2))
        current = manager.results()[row['id']]
        self.assertEqual(current['stage'], 'email_submitted')
        self.assertIn('已提交邮箱', current['message'])
        self.assertNotIn('RAW_PRIVATE', json.dumps(current))
        finish.set()
        self.wait(manager)
        result = manager.results()[row['id']]
        self.assertEqual(result['status'], 'timeout')
        self.assertEqual(result['stage'], 'email_submitted')
        self.assertIn('最后步骤', result['message'])

    def test_stage_schema_migrates_existing_web_results_without_oauth_edits(self):
        row = self.add(1)[0]
        with self.store.connect() as db:
            db.execute('''CREATE TABLE web_checks (account_id TEXT PRIMARY KEY,
                status TEXT NOT NULL,message TEXT NOT NULL,plan_type TEXT NOT NULL,
                identity_verified INTEGER NOT NULL,checked_email TEXT NOT NULL,checked_at TEXT NOT NULL)''')
            db.execute("INSERT INTO web_checks VALUES (?, 'timeout', 'old result', 'unknown', 0, '', '')", (row['id'],))
        before = self.account_snapshot()
        manager = WebCheckManager(self.store, success)
        self.assertEqual(manager.results()[row['id']]['status'], 'timeout')
        self.assertEqual(manager.results()[row['id']]['stage'], '')
        self.assertEqual(self.account_snapshot(), before)

    def test_twenty_simultaneous_workers_and_separate_results(self):
        rows = self.add(25)
        before = self.account_snapshot()
        gate, all_entered = threading.Event(), threading.Event()
        counter, lock, options = [0, 0], threading.Lock(), []
        def check(account, on_status, cancel, **kw):
            with lock:
                counter[0] += 1
                counter[1] = max(counter[1], counter[0])
                options.append(kw)
                if counter[0] == 20:
                    all_entered.set()
            try:
                gate.wait(5)
                return success(account)
            finally:
                with lock:
                    counter[0] -= 1
        manager = WebCheckManager(self.store, check)
        self.assertEqual(manager.start(), 25)
        self.assertTrue(all_entered.wait(4), 'twenty checkers actually entered')
        try:
            snap = manager.snapshot()
            self.assertEqual(snap['workers'], 20)
            self.assertEqual(snap['worker_mode'], 'auto')
            self.assertEqual(snap['worker_limit'], 20)
            self.assertEqual(snap['active_count'], 20)
            self.assertEqual(snap['waiting_count'], 5)
            self.assertEqual(counter[1], 20)
            with self.assertRaises(ValueError):
                manager.start()
        finally:
            gate.set()
        self.wait(manager)
        self.assertEqual(len(manager.results()), 25)
        self.assertTrue(all(x['status'] == 'login_success' for x in manager.results().values()))
        self.assertEqual(self.account_snapshot(), before)
        self.assertTrue(all(o['background_window'] is True and o['timeout_seconds'] == 120 for o in options))

    def test_default_selects_unresolved_but_explicit_can_recheck_any(self):
        rows = self.add(5)
        self.store.save_tokens(rows[0]['id'], {'access_token': 'FAKE_TOKEN'})
        self.store.update_status(rows[1]['id'], 'failed', 'deactivated', error_code='account_deactivated')
        self.store.update_status(rows[2]['id'], 'needs_manual', 'email', error_code='email_otp_required')
        self.store.update_status(rows[3]['id'], 'cancelled', 'stopped', error_code='cancelled')
        called = []
        manager = WebCheckManager(self.store, lambda a, *args, **kw: called.append(a['id']) or success(a))
        self.assertEqual(manager.start(), 3)
        self.assertEqual(manager.snapshot()['workers'], 3)
        self.assertEqual(manager.snapshot()['worker_mode'], 'auto')
        self.wait(manager)
        self.assertEqual(set(called), {r['id'] for r in rows[2:]})
        before = self.account_snapshot()
        self.assertEqual(manager.start([rows[0]['id'], rows[1]['id']]), 2)
        self.assertEqual(manager.snapshot()['workers'], 2)
        self.wait(manager)
        self.assertEqual(self.account_snapshot(), before)

    def test_empty_ids_is_not_all_and_bad_selection_no_mutation(self):
        rows = self.add(2)
        manager = WebCheckManager(self.store, success)
        with self.assertRaises(ValueError):
            manager.start([])
        self.assertFalse(manager.snapshot()['running'])
        self.assertFalse(manager.results())
        for ids in ([rows[0]['id'], rows[0]['id']], ['missing'], [None], 'all'):
            with self.assertRaises(ValueError):
                manager.start(ids)
        self.assertFalse(manager.results())
        self.assertFalse(manager.snapshot()['running'])
        for workers in (True, False, 0, 21, 50, 51, 1.5, '20'):
            with self.assertRaises(ValueError):
                manager.start(workers=workers)

    def test_verified_identity_required_and_claims_sanitized(self):
        rows = self.add(5)
        answers = [
            {'status': 'login_success', 'plan_type': 'plus'},
            {'status': 'login_success', 'plan_type': 'plus', 'identity_verified': True, 'checked_email': 'foreign@example.test'},
            {'status': 'login_success', 'identity_verified': True, 'checked_email': rows[2]['email'].upper(), 'plan_type': 'untrusted_plan'},
            {'status': 'email_otp_required', 'plan_type': 'plus', 'identity_verified': True, 'checked_email': rows[3]['email']},
            {'status': ['invalid'], 'plan_type': {'untrusted': True}},
        ]
        by = {row['id']: answer for row, answer in zip(rows, answers)}
        manager = WebCheckManager(self.store, lambda a, *args, **kw: by[a['id']])
        manager.start(workers=5)
        self.wait(manager)
        values = manager.results()
        self.assertEqual(values[rows[0]['id']]['status'], 'unrecognized')
        self.assertEqual(values[rows[1]['id']]['status'], 'identity_mismatch')
        self.assertEqual(values[rows[2]['id']]['status'], 'login_success')
        self.assertEqual(values[rows[2]['id']]['plan_type'], 'unknown')
        self.assertEqual(values[rows[3]['id']]['plan_type'], 'unknown')
        self.assertFalse(values[rows[3]['id']]['identity_verified'])
        self.assertEqual(values[rows[4]['id']]['status'], 'unrecognized')

    def test_no_raw_page_exception_tokens_or_secrets_in_results(self):
        rows = self.add(2)
        secret = 'SYNTHETIC_PASSWORD SYNTHETIC_SEED at_PRIVATE_TOKEN secret@example.test'
        def check(a, on_status, *args, **kw):
            self.assertNotIn('tokens', a)
            on_status('running', secret)
            if a['id'] == rows[0]['id']:
                raise RuntimeError(secret)
            result = success(a)
            result.update(message=secret, cookies=secret, access_token=secret, password=secret)
            return result
        manager = WebCheckManager(self.store, check)
        manager.start(workers=2)
        self.wait(manager)
        output = json.dumps(manager.results())
        for value in ('SYNTHETIC_PASSWORD', 'SYNTHETIC_SEED', 'at_PRIVATE_TOKEN', 'secret@example.test', 'cookies', 'access_token'):
            self.assertNotIn(value, output)
        self.assertEqual(manager.results()[rows[0]['id']]['status'], 'unrecognized')

    def test_stop_cancels_pending_and_can_restart(self):
        rows = self.add(12)
        entered = threading.Event()
        called = []
        def check(a, status, cancel, **kw):
            called.append(a['id'])
            entered.set()
            cancel.wait(5)
            return success(a)
        manager = WebCheckManager(self.store, check)
        manager.start(workers=1)
        self.assertTrue(entered.wait(2))
        start = time.monotonic()
        manager.stop()
        self.assertLess(time.monotonic() - start, .2)
        self.wait(manager)
        self.assertTrue(all(v['status'] == 'cancelled' for v in manager.results().values()))
        self.assertLess(len(called), 12)
        self.assertEqual(manager.snapshot()['task_finished'], 12)
        manager.checker = success
        manager.start(workers=3)
        self.wait(manager)
        self.assertTrue(all(v['status'] == 'login_success' for v in manager.results().values()))

    def test_exception_known_status_is_finite_not_exception_text(self):
        rows = self.add(1)
        class WebsiteError(Exception):
            code = 'timeout'
        def check(*args, **kw):
            raise WebsiteError('SECRET_PASSWORD')
        manager = WebCheckManager(self.store, check)
        manager.start()
        self.wait(manager)
        value = manager.results()[rows[0]['id']]
        self.assertEqual(value['status'], 'timeout')
        self.assertIn('不等于账号停用', value['message'])
        self.assertNotIn('SECRET', value['message'])

    def test_persistent_results_restart_and_no_stale_running(self):
        row = self.add(1)[0]
        manager = WebCheckManager(self.store, success)
        manager.start()
        self.wait(manager)
        self.assertEqual(WebCheckManager(self.store).results()[row['id']]['status'], 'login_success')
        manager._write_many([row['id']], 'running')
        recovered = WebCheckManager(self.store)
        self.assertEqual(recovered.results()[row['id']]['status'], 'cancelled')


if __name__ == '__main__':
    unittest.main()
