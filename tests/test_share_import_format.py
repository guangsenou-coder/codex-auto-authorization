"""Friend-share format regressions, using only synthetic credentials offline."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

from app import create_app
from security import DpapiCipher
from store import parse_accounts


SEED = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
PASSWORD = '  #Synthetic@password!with\\slash  '
TOKEN = 'SYNTHETIC_MAILBOX_TOKEN_12345678901234567890'
URL = 'https://hub.norelvia.com/mailcode/c/' + TOKEN


def supplied_structure(email='share-case@example.test', *, wrapped=False):
    escaped = URL.replace('https:', 'https\\:')
    if wrapped:
        return f'{email}----{PASSWORD}----\r\n{SEED}----\r\n{escaped}\u00a0   '
    return f'{email}----{PASSWORD}----{SEED}----{escaped}\u00a0   '


def mixed_batch():
    return '\r\n'.join(
        supplied_structure(f'share{i}@example.test', wrapped=i % 4 == 0)
        if i % 2 == 0 else f'legacy{i}@example.test----{PASSWORD}----{SEED}'
        for i in range(20)
    )


class ShareImportFormatTests(unittest.TestCase):
    def test_supplied_shape_escaped_scheme_and_nbsp(self):
        records, errors = parse_accounts(supplied_structure())
        self.assertEqual(errors, [])
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]['password'], PASSWORD)
        self.assertEqual(records[0]['totp_secret'], SEED)
        self.assertEqual(records[0]['mail_code_url'], URL)

    def test_password_boundary_nbsp_is_not_normalized(self):
        password = '\u00a0  #Exact!\\Literal@  \u00a0'
        text = supplied_structure().replace(PASSWORD, password)
        records, errors = parse_accounts(text)
        self.assertEqual(errors, [])
        self.assertEqual(records[0]['password'], password)

    def test_crlf_twenty_mixed_legacy_new_and_wrapped(self):
        records, errors = parse_accounts(mixed_batch())
        self.assertEqual(errors, [])
        self.assertEqual(len(records), 20)
        self.assertEqual(len({r['email'] for r in records}), 20)
        self.assertEqual(sum(bool(r.get('mail_code_url')) for r in records), 10)
        self.assertTrue(all(r['password'] == PASSWORD for r in records))


class SharePreviewOfflineTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.authorizer = Mock(side_effect=AssertionError('Unexpected login'))
        self.web_checker = Mock(side_effect=AssertionError('Unexpected web login'))
        self.app = create_app(Path(self.temp.name), cipher=DpapiCipher(),
                              keys={'login_code': 'synthetic', 'session_secret': 'synthetic-session'},
                              authorizer=self.authorizer, web_checker=self.web_checker)
        self.client = self.app.test_client()
        self.csrf = self.client.get('/api/state').json['csrf_token']

    def tearDown(self):
        self.app.extensions['batch_manager'].stop()
        self.app.extensions['web_check_manager'].stop()
        import gc
        gc.collect()
        self.temp.cleanup()

    def preview(self, text):
        with patch('requests.sessions.Session.request', side_effect=AssertionError('Unexpected network request')) as request:
            response = self.client.post('/api/import-preview', json={'text': text},
                                        headers={'X-CSRF-Token': self.csrf})
        request.assert_not_called()
        self.assertEqual(response.status_code, 200)
        body = response.get_data(as_text=True)
        for secret in (PASSWORD, SEED, TOKEN, URL):
            self.assertNotIn(secret, body)
        self.authorizer.assert_not_called()
        self.web_checker.assert_not_called()
        self.assertEqual(self.app.extensions['account_store'].list_accounts(), [])
        state = self.client.get('/api/state').json
        self.assertFalse(state['running'])
        self.assertFalse(state['web_queue']['running'])
        return response.json

    def test_preview_supplied_shape_private_and_does_not_import_or_log_in(self):
        result = self.preview(supplied_structure())
        self.assertEqual(result['detected'], 1)
        self.assertEqual(result['new_count'], 1)
        self.assertEqual(result['errors'], [])
        self.assertTrue(result['rows'][0]['has_totp'])
        self.assertTrue(result['rows'][0]['has_mail_code'])

    def test_preview_mixed_twenty_has_correct_mail_flags(self):
        result = self.preview(mixed_batch())
        self.assertEqual(result['detected'], 20)
        self.assertEqual(result['new_count'], 20)
        self.assertEqual(result['errors'], [])
        self.assertEqual(sum(bool(r.get('has_mail_code')) for r in result['rows']), 10)


if __name__ == '__main__':
    unittest.main()
