"""Responsive queue bookkeeping using synthetic in-memory accounts only."""
import threading
import time
import unittest
from unittest.mock import patch

from batch import BatchManager


class MemoryStore:
    def __init__(self, count=20):
        self.lock = threading.Lock()
        self.rows = {str(i): {'id': str(i), 'email': f'fake{i}@example.test',
                    'password': 'SYNTHETIC_PASSWORD', 'totp_secret': '',
                    'status': 'pending', 'error_code': ''} for i in range(count)}
        self.events_seen = []
        self.pending_gate = None
        self.pending_entered = threading.Event()
        self.cancel_gate = None
        self.cancel_entered = threading.Event()

    def list_accounts(self):
        with self.lock:
            return [dict(r) for r in self.rows.values()]

    def private_account(self, account_id):
        with self.lock:
            return dict(self.rows[account_id])

    def update_status(self, account_id, status, stage, error='', error_code=''):
        with self.lock:
            self.rows[account_id].update(status=status, stage=stage, error=error, error_code=error_code)

    def update_status_many(self, ids, status, stage, error='', error_code=''):
        if status == 'pending' and self.pending_gate:
            self.pending_entered.set()
            self.pending_gate.wait(4)
        if status == 'cancelled' and self.cancel_gate:
            self.cancel_entered.set()
            self.cancel_gate.wait(4)
        for ident in ids:
            self.update_status(ident, status, stage, error, error_code)

    def add_event(self, email, message):
        with self.lock:
            self.events_seen.append((email, message))

    def save_tokens(self, account_id, tokens):
        with self.lock:
            self.rows[account_id].update(status='success', tokens=tokens)


def tokens(account):
    return {'email': account['email'], 'access_token': 'SYNTHETIC_ACCESS',
            'refresh_token': 'SYNTHETIC_REFRESH'}


class ConcurrencyRecoveryTests(unittest.TestCase):
    def wait(self, manager):
        deadline = time.monotonic() + 5
        while manager.snapshot()['running'] and time.monotonic() < deadline:
            time.sleep(.005)
        self.assertFalse(manager.snapshot()['running'])
        self.assertEqual(manager.snapshot()['remaining'], 0)
        self.assertFalse(manager.snapshot()['stopping'])

    def test_prepare_storage_does_not_hold_queue_lock_or_block_stop(self):
        store = MemoryStore()
        store.pending_gate = threading.Event()
        called = []
        manager = BatchManager(store, lambda account, *a, **kw: called.append(account['id']) or tokens(account))
        errors = []
        def start():
            try:
                manager.start(workers=8)
            except Exception as exc:
                errors.append(exc)
        thread = threading.Thread(target=start)
        thread.start()
        self.assertTrue(store.pending_entered.wait(2))
        try:
            before = time.monotonic()
            snapshot = manager.snapshot()
            manager.stop()
            self.assertLess(time.monotonic() - before, .2)
            self.assertTrue(snapshot['preparing'])
            self.assertTrue(manager.snapshot()['stopping'])
            self.assertTrue(manager.snapshot()['running'])
        finally:
            store.pending_gate.set()
            thread.join(3)
        self.wait(manager)
        self.assertFalse(errors)
        self.assertEqual(called, [])
        self.assertEqual(manager.snapshot()['task_finished'], 20)
        self.assertTrue(all(row['status'] == 'cancelled' for row in store.list_accounts()))

    def test_stop_returns_before_slow_cancel_storage_and_never_publishes_fake_idle(self):
        store = MemoryStore()
        store.cancel_gate = threading.Event()
        entered = threading.Event()
        release_worker = threading.Event()
        def authorize(account, callback, cancel, **options):
            entered.set()
            release_worker.wait(4)
            raise ValueError('SYNTHETIC_CANCELLED')
        manager = BatchManager(store, authorize)
        manager.start(workers=1)
        self.assertTrue(entered.wait(2))
        before = time.monotonic()
        manager.stop()
        self.assertLess(time.monotonic() - before, .2)
        self.assertTrue(store.cancel_entered.wait(2))
        try:
            before = time.monotonic()
            snapshot = manager.snapshot()
            self.assertLess(time.monotonic() - before, .2)
            self.assertTrue(snapshot['running'])
            self.assertTrue(snapshot['stopping'])
            with self.assertRaises(ValueError):
                manager.start(workers=8)
        finally:
            store.cancel_gate.set()
            release_worker.set()
        self.wait(manager)
        self.assertFalse(manager.snapshot()['stopping'])
        self.assertEqual(manager.snapshot()['task_finished'], 20)

    def test_uncooperative_worker_is_still_reported_active_after_stop(self):
        store = MemoryStore(3)
        entered, release = threading.Event(), threading.Event()
        def authorize(account, callback, cancel, **options):
            entered.set()
            release.wait(4)
            return tokens(account)
        manager = BatchManager(store, authorize)
        manager.start(workers=1)
        self.assertTrue(entered.wait(2))
        manager.stop()
        try:
            snapshot = manager.snapshot()
            self.assertTrue(snapshot['running'])
            self.assertTrue(snapshot['stopping'])
            self.assertEqual(snapshot['active_count'], 1)
            self.assertEqual(len(snapshot['active_ids']), 1)
        finally:
            release.set()
        self.wait(manager)
        self.assertTrue(all(row['status'] == 'cancelled' for row in store.list_accounts()))

    def test_workers_are_actually_parallel_and_waiting_count_is_distinct(self):
        store = MemoryStore(30)
        barrier = threading.Barrier(8)
        release = threading.Event()
        lock = threading.Lock()
        entered = []
        def authorize(account, callback, cancel, **options):
            with lock:
                number = len(entered)
                entered.append(account['id'])
            if number < 8:
                barrier.wait(3)
                release.wait(3)
            return tokens(account)
        manager = BatchManager(store, authorize)
        manager.start(workers=8)
        deadline = time.monotonic() + 2
        while len(entered) < 8 and time.monotonic() < deadline:
            time.sleep(.005)
        try:
            snapshot = manager.snapshot()
            self.assertEqual(snapshot['workers'], 8)
            self.assertEqual(snapshot['active_count'], 8)
            self.assertEqual(snapshot['waiting_count'], 22)
            self.assertEqual(snapshot['task_finished'], 0)
        finally:
            release.set()
        self.wait(manager)
        self.assertTrue(all(row['status'] == 'success' for row in store.list_accounts()))

    def test_stale_generation_callback_cannot_finish_new_round(self):
        store = MemoryStore(1)
        manager = BatchManager(store, lambda account, *args, **kwargs: tokens(account))
        manager.start()
        self.wait(manager)
        previous = manager._generation
        old_future = next(iter(manager.futures.values()))
        store.update_status('0', 'pending', 'synthetic')
        entered, release = threading.Event(), threading.Event()
        def authorize(account, *args, **kwargs):
            entered.set()
            release.wait(3)
            return tokens(account)
        manager.authorizer = authorize
        manager.start()
        self.assertTrue(entered.wait(2))
        try:
            manager._finished(old_future, previous)
            snapshot = manager.snapshot()
            self.assertTrue(snapshot['running'])
            self.assertEqual(snapshot['task_finished'], 0)
            self.assertEqual(snapshot['remaining'], 1)
        finally:
            release.set()
        self.wait(manager)

    def test_eighty_five_tasks_default_to_twenty_real_parallel_workers(self):
        store = MemoryStore(85)
        barrier = threading.Barrier(20)
        release = threading.Event()
        lock = threading.Lock()
        entered = []
        peak, live = [0], [0]
        def authorize(account, callback, cancel, **options):
            with lock:
                number = len(entered)
                entered.append(account['id'])
                live[0] += 1
                peak[0] = max(peak[0], live[0])
            try:
                if number < 20:
                    barrier.wait(4)
                    release.wait(4)
                return tokens(account)
            finally:
                with lock:
                    live[0] -= 1
        manager = BatchManager(store, authorize)
        manager.start()
        deadline = time.monotonic() + 3
        while len(entered) < 20 and time.monotonic() < deadline:
            time.sleep(.005)
        try:
            snapshot = manager.snapshot()
            self.assertEqual(snapshot['workers'], 20)
            self.assertEqual(snapshot['worker_mode'], 'auto')
            self.assertEqual(snapshot['worker_limit'], 20)
            self.assertEqual(snapshot['active_count'], 20)
            self.assertEqual(snapshot['waiting_count'], 65)
            self.assertEqual(snapshot['task_total'], 85)
            self.assertEqual(peak[0], 20)
        finally:
            release.set()
        self.wait(manager)
        self.assertEqual(len(entered), 85)

    def test_queued_cancel_writes_finish_before_restart_can_begin(self):
        store = MemoryStore(85)
        entered = threading.Event()
        release_worker = threading.Event()
        store.cancel_gate = threading.Event()
        def authorize(account, callback, cancel, **options):
            entered.set()
            release_worker.wait(4)
            return tokens(account)
        manager = BatchManager(store, authorize)
        manager.start(workers=3)
        self.assertTrue(entered.wait(2))
        manager.stop()
        self.assertTrue(store.cancel_entered.wait(2))
        release_worker.set()
        try:
            self.assertTrue(manager.snapshot()['running'])
            self.assertTrue(manager.snapshot()['stopping'])
            with self.assertRaises(ValueError):
                manager.start()
        finally:
            store.cancel_gate.set()
        self.wait(manager)
        self.assertTrue(all(a['status'] == 'cancelled' for a in store.list_accounts()))
        manager.authorizer = lambda account, *a, **kw: tokens(account)
        self.assertEqual(manager.start(), 85)
        self.wait(manager)
        self.assertTrue(all(a['status'] == 'success' for a in store.list_accounts()))
        self.assertEqual(manager.snapshot()['task_finished'], 85)



if __name__ == '__main__':
    unittest.main()
