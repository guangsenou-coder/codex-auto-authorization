"""Workspace UX endpoints: isolated encrypted stores and synthetic records only."""
import io
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest

from app import create_app, APP_VERSION
from security import DpapiCipher

SEED = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'


class WorkspaceUXTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.cancelled = threading.Event()
        def authorize(account, callback, cancel, **options):
            self.cancelled.set()
            cancel.wait(5)
            error = ValueError('synthetic cancelled')
            error.code = 'cancelled'
            raise error
        self.app = create_app(Path(self.temp.name), cipher=DpapiCipher(),
                              keys={'session_secret': 'SYNTHETIC_SESSION'}, authorizer=authorize)
        self.client = self.app.test_client()
        self.store = self.app.extensions['account_store']
        self.manager = self.app.extensions['batch_manager']
        self.csrf = self.client.get('/api/state').json['csrf_token']
        self.headers = {'X-CSRF-Token': self.csrf}

    def tearDown(self):
        self.manager.stop()
        end = time.monotonic() + 6
        while self.manager.snapshot()['running'] and time.monotonic() < end:
            time.sleep(.01)
        self.temp.cleanup()

    def post(self, path, body):
        return self.client.post(path, json=body, headers=self.headers)

    def row(self):
        self.store.import_accounts([{'email': 'synthetic@example.test', 'password': 'ORIGINAL_PASSWORD', 'totp_secret': SEED}])
        return self.store.list_accounts()[0]

    def test_preview_has_no_write_or_secrets(self):
        response = self.post('/api/import-preview', {'text': f'new@example.test----PRIVATE_PASSWORD----{SEED}\ninvalid'})
        self.assertEqual(response.status_code, 200)
        value = response.json
        self.assertEqual(value['new_count'], 1)
        self.assertEqual(len(value['errors']), 1)
        self.assertEqual(set(value['rows'][0]), {'email', 'duplicate', 'has_totp'})
        self.assertNotIn('PRIVATE_PASSWORD', response.text)
        self.assertNotIn(SEED, response.text)
        self.assertEqual(self.store.list_accounts(), [])
        self.assertEqual(self.store.events(), [])

    def test_preview_existing_and_in_file_duplicates(self):
        self.row()
        value = self.post('/api/import-preview', {'text': 'synthetic@example.test----FAKE\nNEW@example.test----FAKE\nnew@example.test----FAKE'}).json
        self.assertEqual((value['new_count'], value['duplicates']), (1, 2))
        self.assertEqual(len(self.store.list_accounts()), 1)

    def test_file_preview_and_import_ids_match(self):
        file_data = b'new@example.test----SYNTHETIC_PASSWORD'
        with self.client.post('/api/import-preview', data={'file': (io.BytesIO(file_data), 'synthetic.txt')}, headers=self.headers) as response:
            self.assertEqual(response.json['new_count'], 1)
            self.assertEqual(self.store.list_accounts(), [])
        with self.client.post('/api/import-file', data={'file': (io.BytesIO(file_data), 'synthetic.txt')}, headers=self.headers) as response:
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json['imported_ids'], [self.store.list_accounts()[0]['id']])
            self.assertFalse(self.manager.running)

    def test_import_reports_only_new_ids(self):
        old = self.row()
        data = self.post('/api/import', {'text': 'synthetic@example.test----NEW\nnew@example.test----FAKE'}).json
        self.assertEqual((data['imported'], data['skipped']), (1, 1))
        self.assertNotIn(old['id'], data['imported_ids'])
        self.assertEqual(self.store.private_account(old['id'])['password'], 'ORIGINAL_PASSWORD')

    def test_correction_preserves_other_private_values_and_resets_error(self):
        row = self.row()
        # A failed row may retain its previous successful result. Do not throw it away.
        self.store.save_tokens(row['id'], {'access_token': 'SYNTHETIC_ACCESS', 'refresh_token': 'SYNTHETIC_REFRESH'})
        self.store.update_status(row['id'], 'failed', '密码有误', '错误', 'invalid_password')
        response = self.post('/api/account/update', {'id': row['id'], 'password': 'CORRECTED!PASSWORD '})
        self.assertEqual(response.status_code, 200)
        value = self.store.private_account(row['id'])
        self.assertEqual(value['password'], 'CORRECTED!PASSWORD ')
        self.assertEqual(value['totp_secret'], SEED)
        self.assertEqual(value['tokens']['refresh_token'], 'SYNTHETIC_REFRESH')
        self.assertEqual((value['status'], value['error_code']), ('pending', ''))
        self.assertFalse(self.manager.running)
        output = self.client.get('/api/state').text + self.client.get('/api/logs').text
        for secret in ('CORRECTED!PASSWORD ', SEED, 'SYNTHETIC_REFRESH'):
            self.assertNotIn(secret, output)
        self.assertNotIn(b'CORRECTED!PASSWORD', self.store.path.read_bytes())

    def test_invalid_correction_has_no_partial_write_or_secret_echo(self):
        row = self.row()
        for body in ({'id': row['id']}, {'id': row['id'], 'password': ''},
                     {'id': row['id'], 'password': 'SHOULD_NOT_WRITE', 'totp_secret': 'BAD_SECRET!'},
                     {'id': row['id'], 'totp_secret': 'otpauth://broken?secret=DO_NOT_ECHO'}):
            result = self.post('/api/account/update', body)
            self.assertEqual(result.status_code, 400)
            self.assertNotIn('DO_NOT_ECHO', result.text)
            self.assertEqual(self.store.private_account(row['id'])['password'], 'ORIGINAL_PASSWORD')

    def test_correction_rejects_success_running_and_missing(self):
        row = self.row()
        for status in ('success', 'running'):
            self.store.update_status(row['id'], status, 'synthetic')
            result = self.post('/api/account/update', {'id': row['id'], 'password': 'CHANGED'})
            self.assertEqual(result.status_code, 400)
        self.assertEqual(self.post('/api/account/update', {'id': 'missing', 'password': 'CHANGED'}).status_code, 400)

    def test_correction_blocked_during_queue(self):
        row = self.row()
        self.manager.start([row['id']], workers=1)
        self.assertTrue(self.cancelled.wait(3))
        result = self.post('/api/account/update', {'id': row['id'], 'password': 'CHANGED'})
        self.assertEqual(result.status_code, 400)
        self.assertEqual(self.store.private_account(row['id'])['password'], 'ORIGINAL_PASSWORD')

    def test_new_endpoints_need_csrf(self):
        self.assertEqual(self.client.post('/api/import-preview', json={'text': ''}).status_code, 403)
        self.assertEqual(self.client.post('/api/account/update', json={'id': 'missing'}).status_code, 403)

    def test_recent_logs_are_tail_and_account_scoped(self):
        row = self.row()
        for number in range(8):
            self.store.add_event(row['email'] if number % 2 == 0 else 'other@example.test', str(number))
        result = self.client.get('/api/logs?recent=1&limit=3').json
        self.assertEqual([r['message'] for r in result['events']], ['5', '6', '7'])
        self.assertEqual(result['last_id'], result['events'][-1]['id'])
        scoped = self.client.get(f'/api/logs?account_id={row["id"]}&recent=1&limit=2').json
        self.assertEqual([r['message'] for r in scoped['events']], ['4', '6'])
        for suffix in ('limit=0', 'limit=201', 'limit=abc', 'account_id=missing'):
            self.assertEqual(self.client.get('/api/logs?' + suffix).status_code, 400)

    def test_queue_reports_actual_round_not_lifetime_completion(self):
        row = self.row()
        empty = self.manager.snapshot()
        self.assertEqual(empty['task_total'], 0)
        self.manager.start([row['id']], workers=1)
        self.assertTrue(self.cancelled.wait(3))
        state = self.client.get('/api/state').json
        self.assertEqual(state['task_ids'], [row['id']])
        self.assertEqual(state['active_ids'], [row['id']])
        self.assertEqual((state['task_total'], state['task_finished']), (1, 0))
        self.assertEqual(state['version'], APP_VERSION)


if __name__ == '__main__':
    unittest.main()
