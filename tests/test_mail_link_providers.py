"""Provider-independent import and code read regressions: synthetic data only."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from app import create_app
from mail_codes import MailCodeSession, normalize_mail_code_url, _public_destination
from store import parse_accounts
from security import safe_message
from test_mail_codes import FakeResponse, NOW

TOKEN = 'icm_' + 'a' * 64
URL = 'https://icmail.jipwo.com/v1/code?token=' + TOKEN
BOX = '11111111-2222-3333-4444-555555555555'
SEED = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
PASSWORD = '  #Synthetic!Password\\WithSymbols  '


class LinkImports(unittest.TestCase):
    def test_ten_actual_shape_and_password_preservation(self):
        text = '\n\n'.join(f'synthetic{i}@example.test----{PASSWORD}----{SEED}----{URL}' for i in range(10))
        rows, errors = parse_accounts(text)
        self.assertFalse(errors)
        self.assertEqual(len(rows), 10)
        self.assertTrue(all(r['password'] == PASSWORD and r['mail_code_url'] == URL for r in rows))

    def test_escaped_and_query_linewrap(self):
        for url in (URL, URL.replace('https:', 'https\\:'), URL.replace('?token=', '?\ntoken=')):
            rows, errors = parse_accounts(f'synthetic@example.test----{PASSWORD}----{SEED}----{url}\u00a0 ')
            self.assertFalse(errors)
            self.assertEqual(rows[0]['mail_code_url'], URL)

    def test_different_provider_query_kept(self):
        url = 'https://mail.example.com/custom/inbox/abc?access_token=SYNTHETIC&format=json'
        self.assertEqual(normalize_mail_code_url(url), url)
        rows, errors = parse_accounts(f'synthetic@example.test----x----{SEED}----{url}')
        self.assertFalse(errors)
        self.assertEqual(rows[0]['mail_code_url'], url)

    def test_local_urls_credentials_and_insecure_links_rejected(self):
        for url in ('https://127.0.0.1/v1/code', 'https://localhost/a', 'https://[::1]/a',
                    'https://169.254.169.254/a', 'https://user:pass@mail.example.com/a',
                    'http://mail.example.com/a', 'https://mail.example.com:8080/a',
                    'https://mail.local/a', URL+'\nX:evil', URL+'#frag'):
            with self.subTest(url_kind=url.split('/')[0]):
                with self.assertRaises(ValueError): normalize_mail_code_url(url)

    def test_resolution_private_and_mixed_blocked(self):
        def addr(ip): return (2, 1, 6, '', (ip, 443))
        for values, expected in [([addr('127.0.0.1')], False),
                                 ([addr('8.8.8.8'), addr('10.0.0.1')], False),
                                 ([addr('8.8.8.8')], True), ([], False)]:
            with patch('mail_codes.socket.getaddrinfo', return_value=values):
                self.assertEqual(_public_destination(URL), expected)

    def test_errors_redact_url_query_even_escaped(self):
        for url in (URL, URL.replace('https:', 'https\\:'),
                    'https://mail.example.com/a?token=SYNTHETIC_SECRET'):
            text = safe_message('fetch failed ' + url)
            self.assertNotIn(TOKEN, text)
            self.assertNotIn('SYNTHETIC_SECRET', text)

    def test_preview_and_encrypted_import_no_login(self):
        with tempfile.TemporaryDirectory() as root:
            authorize = MagicMock(side_effect=AssertionError('no login allowed'))
            app = create_app(Path(root), keys={'session_secret':'synthetic'}, authorizer=authorize,
                             web_checker=authorize)
            client = app.test_client()
            headers = {'X-CSRF-Token':client.get('/api/state').json['csrf_token']}
            text = '\n'.join(f'synthetic{i}@example.test----{PASSWORD}----{SEED}----{URL}' for i in range(10))
            with patch('requests.sessions.Session.request', side_effect=AssertionError('no network allowed')):
                preview = client.post('/api/import-preview', json={'text':text}, headers=headers)
                self.assertEqual((preview.json['new_count'], preview.json['errors']), (10, []))
                self.assertEqual(app.extensions['account_store'].list_accounts(), [])
                imported = client.post('/api/import', json={'text':text}, headers=headers)
            self.assertEqual(imported.json['imported'], 10)
            for response in (preview, imported, client.get('/api/state')):
                for secret in (TOKEN, PASSWORD, SEED): self.assertNotIn(secret, response.text)
            private = app.extensions['account_store'].private_account(imported.json['imported_ids'][0])
            self.assertEqual(private['mail_code_url'], URL)
            self.assertNotIn(TOKEN.encode(), app.extensions['account_store'].path.read_bytes())
            authorize.assert_not_called()
            app.extensions['batch_manager'].stop()
            app.extensions['web_check_manager'].stop()


class ProviderCodeReads(unittest.TestCase):
    def setUp(self):
        self.clock = [0.0]
        self.event = MagicMock()
        self.event.is_set.return_value = False
        self.event.wait.side_effect = lambda delay: self.clock.__setitem__(0, self.clock[0]+delay) or False
        patch('mail_codes.time.monotonic', side_effect=lambda:self.clock[0]).start()
        patch('mail_codes.time.time', side_effect=lambda:NOW+self.clock[0]).start()
        self.addCleanup(patch.stopall)

    def session(self, payloads, url=URL):
        s = MagicMock()
        s.get.side_effect = [x if isinstance(x, FakeResponse) else FakeResponse(x) for x in payloads]
        return MailCodeSession(url,'synthetic@example.test',self.event,50,session=s), s

    def test_icmail_empty_baseline_then_code_same_mailbox(self):
        c, s = self.session([{'code':'','mailbox_id':BOX}, {'code':'001234','mailbox_id':BOX}])
        self.assertTrue(c.prepare())
        self.assertEqual(c.poll_code(NOW), '001234')
        self.assertIsNone(c.poll_code(NOW))
        self.assertEqual(s.get.call_count, 2)
        self.assertFalse(s.get.call_args.kwargs['allow_redirects'])
        self.assertTrue(s.get.call_args.kwargs['verify'])

    def test_old_code_and_wrong_mailbox_not_used(self):
        c, s = self.session([{'code':'111111','mailbox_id':BOX}, {'code':'111111','mailbox_id':BOX},
                             {'code':'222222','mailbox_id':BOX.replace('1','9')},
                             {'code':'003456','mailbox_id':BOX}])
        c.prepare(); self.assertEqual(c.poll_code(NOW),'003456')
        self.assertEqual(s.get.call_count, 4)

    def test_missing_baseline_without_timestamp_fails_closed(self):
        c, s = self.session([{'code':'001234','mailbox_id':BOX}])
        self.assertIsNone(c.poll_code(NOW,timeout_seconds=1))

    def test_generic_nested_and_plain_code(self):
        for payloads in ([{'code':''}, {'data':{'verification_code':'004321'}}],
                         [FakeResponse(raw=b'',headers={'Content-Type':'text/plain'}),
                          FakeResponse(raw=b'004321\n',headers={'Content-Type':'text/plain'})]):
            c, s = self.session(payloads, 'https://mail.example.com/inbox?token=SYNTHETIC')
            self.assertTrue(c.prepare());self.assertEqual(c.poll_code(NOW),'004321')

    def test_html_numbers_ambiguous_codes_recipients_and_errors_rejected(self):
        bad = [ {'code':'123456','otp':'654321'}, {'code':123456}, {'code':'123456','error':'bad'},
                {'status':'error','code':'123456'}, {'code':'123456','success':False},
                {'data':{'code':'123456','email':'other@example.test'}},
                FakeResponse(raw=b'<p>123456</p>',headers={'Content-Type':'text/html'}),
                FakeResponse(raw=b'123456 654321',headers={'Content-Type':'text/plain'}) ]
        for payload in bad:
            self.clock[0] = 0
            c, s = self.session([{'code':''}, payload], 'https://mail.example.com/inbox?token=SYNTHETIC')
            self.assertTrue(c.prepare()); self.assertIsNone(c.poll_code(NOW, timeout_seconds=1))


if __name__ == '__main__': unittest.main()
