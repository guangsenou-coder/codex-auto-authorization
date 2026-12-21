"""Synthetic bounded scheduling tests: no real service login is performed."""
import copy
import threading
import time
import unittest

from batch import BatchManager
from concurrency_policy import MAX_WORKERS, resolve_workers, validate_worker_request


class SyntheticStore:
    def __init__(self, count):
        self.lock = threading.RLock()
        self.rows = {str(i): {'id': str(i), 'email': f'fake{i}@example.test',
            'password': 'SYNTHETIC_ONLY', 'totp_secret': '',
            'status': 'pending', 'error_code': ''} for i in range(count)}

    def list_accounts(self):
        with self.lock:
            return copy.deepcopy(list(self.rows.values()))

    def private_account(self, ident):
        with self.lock:
            return copy.deepcopy(self.rows[ident])

    def update_status(self, ident, status, stage, error='', error_code=''):
        with self.lock:
            self.rows[ident].update(status=status, stage=stage, error=error, error_code=error_code)

    def update_status_many(self, ids, status, stage, error='', error_code=''):
        for ident in ids:
            self.update_status(ident, status, stage, error, error_code)

    def save_tokens(self, ident, tokens):
        with self.lock:
            self.rows[ident].update(status='success', tokens=tokens)

    def add_event(self, *_args):
        pass


def tokens(account, *_args, **_kwargs):
    return {'email': account['email'], 'access_token': 'SYNTHETIC_ACCESS',
            'refresh_token': 'SYNTHETIC_REFRESH'}


class ConcurrencyPolicyTests(unittest.TestCase):
    def test_automatic_counts_and_explicit_none(self):
        self.assertEqual(MAX_WORKERS, 20)
        for count in (1, 2, 3, 8, 20, 21, 85):
            for request in ('auto', None):
                with self.subTest(count=count, request=request):
                    self.assertEqual(validate_worker_request(request), 'auto')
                    self.assertEqual(resolve_workers(request, count), min(count, 20))

    def test_manual_capacity_is_useful_capacity_not_stale_total(self):
        for requested, count, expected in ((1, 85, 1), (20, 85, 20), (20, 3, 3), (8, 2, 2)):
            with self.subTest(requested=requested, count=count):
                self.assertEqual(validate_worker_request(requested), 'manual')
                self.assertEqual(resolve_workers(requested, count), expected)

    def test_reject_invalid_requests_without_coercion(self):
        for value in (True, False, 0, -1, 21, 50, 51, 1.5, '20', '', 'AUTO', [], {}):
            with self.subTest(value=value), self.assertRaises(ValueError):
                validate_worker_request(value)
        for count in (True, False, 0, -1, 2.5, '3', None):
            with self.subTest(count=count), self.assertRaises(ValueError):
                resolve_workers('auto', count)


class BatchAutomaticConcurrencyTests(unittest.TestCase):
    def wait(self, manager):
        deadline = time.monotonic() + 5
        while manager.snapshot()['running'] and time.monotonic() < deadline:
            time.sleep(.005)
        self.assertFalse(manager.snapshot()['running'])
        self.assertEqual(manager.snapshot()['remaining'], 0)

    def test_default_actual_workers_for_all_batch_sizes(self):
        for count in (1, 2, 3, 8, 20, 21, 85):
            with self.subTest(count=count):
                store = SyntheticStore(count)
                expected = min(count, 20)
                release, entered = threading.Event(), threading.Event()
                calls, lock = [], threading.Lock()
                def authorize(account, *_args, **_kwargs):
                    with lock:
                        calls.append(account['id'])
                        if len(calls) == expected:
                            entered.set()
                    if not release.wait(4):
                        raise RuntimeError('synthetic gate timed out')
                    return tokens(account)
                manager = BatchManager(store, authorize)
                try:
                    self.assertEqual(manager.start(), count)
                    self.assertTrue(entered.wait(2), 'actual useful worker count entered')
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
                self.assertTrue(all(r['status'] == 'success' for r in store.list_accounts()))

    def test_size_uses_actual_eligible_selected_rows_and_preserves_others(self):
        store = SyntheticStore(10)
        store.rows['0'].update(status='success', tokens={'saved': 'SYNTHETIC_SAVED'})
        store.rows['1'].update(status='failed', error_code='account_deactivated')
        store.rows['2'].update(status='running')
        store.rows['3'].update(status='cancelled')
        store.rows['4'].update(status='needs_manual')
        before = store.list_accounts()
        manager = BatchManager(store, tokens)
        self.assertEqual(manager.start(['0', '1', '2', '3', '4', '5']), 3)
        self.wait(manager)
        self.assertEqual(manager.snapshot()['workers'], 3)
        self.assertEqual(set(manager.snapshot()['task_ids']), {'3', '4', '5'})
        after = store.list_accounts()
        for index in (0, 1, 2, 6, 7, 8, 9):
            self.assertEqual(after[index], before[index])

    def test_manual_one_is_not_inherited_by_following_default_round(self):
        store = SyntheticStore(85)
        manager = BatchManager(store, tokens)
        self.assertEqual(manager.start(['0'], workers=1), 1)
        self.wait(manager)
        self.assertEqual(manager.snapshot()['workers'], 1)
        self.assertEqual(manager.snapshot()['worker_mode'], 'manual')
        self.assertEqual(manager.start(), 84)
        self.wait(manager)
        self.assertEqual(manager.snapshot()['workers'], 20)
        self.assertEqual(manager.snapshot()['worker_mode'], 'auto')

    def test_manual_requests_and_invalid_requests_before_any_mutation(self):
        store = SyntheticStore(3)
        manager = BatchManager(store, tokens)
        before, snapshot = store.list_accounts(), manager.snapshot()
        for value in (True, False, 0, 21, 50, '20', 1.5):
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    manager.start(workers=value)
                self.assertEqual(store.list_accounts(), before)
                self.assertEqual(manager.snapshot(), snapshot)
        self.assertEqual(manager.start(workers=20), 3)
        self.wait(manager)
        self.assertEqual(manager.snapshot()['workers'], 3)
        self.assertEqual(manager.snapshot()['worker_mode'], 'manual')

    def test_preparing_snapshot_is_numeric_without_pool_or_store_mutation(self):
        store = SyntheticStore(3)
        entered, release = threading.Event(), threading.Event()
        original = store.list_accounts
        def gated_list():
            entered.set()
            release.wait(4)
            return original()
        store.list_accounts = gated_list
        manager = BatchManager(store, tokens)
        errors = []
        def start():
            try:
                manager.start()
            except Exception as exc:
                errors.append(exc)
        thread = threading.Thread(target=start)
        thread.start()
        try:
            self.assertTrue(entered.wait(2))
            snap = manager.snapshot()
            self.assertTrue(snap['preparing'])
            self.assertIs(type(snap['workers']), int)
            self.assertEqual(snap['workers'], 1)
            self.assertEqual(snap['worker_mode'], 'auto')
            self.assertIsNone(manager.pool)
            self.assertTrue(all(r['status'] == 'pending' for r in original()))
        finally:
            release.set()
            thread.join(4)
            self.wait(manager)
        self.assertFalse(errors)
        self.assertEqual(manager.snapshot()['workers'], 3)


if __name__ == '__main__':
    unittest.main()
