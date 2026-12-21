import base64
import json
import io
from pathlib import Path
import re
import tempfile
import threading
import time
import unittest

from app import create_app, APP_VERSION
from batch import BatchManager, diagnostic_hint
from network_settings import normalize_proxy
from security import DpapiCipher, safe_message
from store import AccountStore, normalize_totp, parse_accounts

_WORK_TEMP = tempfile.TemporaryDirectory(prefix='codex-account-workbench-tests-')
WORK = Path(_WORK_TEMP.name)
SEED = 'JBSWY3DPEHPK3PXP'


def jwt(payload):
    def part(v):
        return base64.urlsafe_b64encode(json.dumps(v).encode()).decode().rstrip('=')
    return part({'alg': 'RS256'}) + '.' + part(payload) + '.testsignature'


def fake_authorize(account, on_status, cancel, **_kwargs):
    on_status('running', '测试：完成正常授权')
    return {'access_token': jwt({'exp': int(time.time()) + 3600, 'iat': int(time.time()),
                                'https://api.openai.com/auth': {'chatgpt_account_id': 'test-account', 'chatgpt_plan_type': 'plus'}}),
            'refresh_token': 'fake_refresh_token',
            'id_token': jwt({'email': account['email'], 'https://api.openai.com/auth': {'chatgpt_account_id': 'test-account', 'chatgpt_plan_type': 'plus'}}),
            'email': account['email'], 'account_id': 'test-account',
            'expires_at': int(time.time()) + 3600}


class ParseTests(unittest.TestCase):
    def test_password_preserved_exactly(self):
        password = '  abc$N\\*with punctuation!  '
        records, errors = parse_accounts('owner@example.invalid----' + password + '----' + SEED)
        self.assertFalse(errors)
        self.assertEqual(records[0]['password'], password)

    def test_csv_and_json(self):
        rows, errors = parse_accounts('email,password,totp_secret\nowner@example.invalid,"abc----,p",' + SEED)
        self.assertFalse(errors)
        self.assertEqual(rows[0]['password'], 'abc----,p')
        rows, errors = parse_accounts(json.dumps([{'email': 'x@example.invalid', 'password': 'x', '2fa': SEED}]))
        self.assertFalse(errors)
        self.assertEqual(rows[0]['totp_secret'], SEED)

    def test_bad_rows_never_echo_secrets(self):
        _, errors = parse_accounts('bad-secret-password\nowner@example.invalid----secret-password----badseed')
        self.assertEqual(len(errors), 2)
        self.assertNotIn('secret-password', json.dumps(errors))

    def test_invalid_totp(self):
        with self.assertRaises(ValueError):
            normalize_totp('123456')

    def test_2fa_link_extracts_secret_locally_without_network(self):
        self.assertEqual(normalize_totp('https://2fa.live/tok/' + SEED), SEED)
        values, errors = parse_accounts('url@example.invalid----exact!*----https://2fa.live/tok/' + SEED)
        self.assertFalse(errors)
        self.assertEqual(values[0]['totp_secret'], SEED)
        self.assertEqual(values[0]['password'], 'exact!*')
        for value in ('https://evil.invalid/tok/' + SEED,
                      'https://2fa.live.example.invalid/tok/' + SEED,
                      'https://2fa.live/tok/' + SEED + '?secret=untrusted'):
            with self.assertRaises(ValueError):
                normalize_totp(value)

    def test_three_line_blocks_and_labels(self):
        records, errors = parse_accounts('账号：owner@example.invalid\n密码：&abc!l*\n2fa：' + SEED)
        self.assertFalse(errors)
        self.assertEqual(records[0]['password'], '&abc!l*')
        self.assertEqual(records[0]['totp_secret'], SEED)
        records, errors = parse_accounts('a@example.invalid\nabc\\*\n' + SEED + '\nb@example.invalid\n&password!*\n' + SEED)
        self.assertFalse(errors)
        self.assertEqual(len(records), 2)
        self.assertEqual(records[0]['password'], 'abc\\*')

    def test_tsv_delimiters_not_password_characters(self):
        records, errors = parse_accounts('owner@example.invalid\t&abc!l*\t' + SEED)
        self.assertFalse(errors)
        self.assertEqual(records[0]['password'], '&abc!l*')
        records, errors = parse_accounts('owner@example.invalid----&abc!l*----' + SEED)
        self.assertFalse(errors)
        self.assertEqual(records[0]['password'], '&abc!l*')

    def test_redaction(self):
        output = safe_message('pw secret http://example.invalid/callback?code=secret 123456', ['secret'])
        self.assertNotIn('secret', output)
        self.assertNotIn('123456', output)

    def test_diagnostic_hint_only_renders_fixed_categories(self):
        output = diagnostic_hint({'stage': 'after_totp', 'heading_category': 'email',
                                  'body': 'PASSWORD_DO_NOT_SHOW', 'code': '123456'})
        self.assertIn('验证器动态码已提交', output)
        self.assertIn('邮箱验证码', output)
        self.assertNotIn('PASSWORD', output)
        self.assertNotIn('123456', output)
        self.assertEqual(diagnostic_hint({'stage': [], 'heading_category': {}}), '')
        self.assertEqual(diagnostic_hint('arbitrary page text'), '')

    def test_existing_proxy_normalization(self):
        self.assertEqual(normalize_proxy('127.0.0.1:7897'), 'http://127.0.0.1:7897')
        self.assertEqual(normalize_proxy('http=127.0.0.1:8888;https=127.0.0.1:7897'), 'http://127.0.0.1:7897')
        self.assertEqual(normalize_proxy('http://proxy.example.invalid'), 'http://proxy.example.invalid:80')
        with self.assertRaises(ValueError):
            normalize_proxy('http://example.invalid/?secret=not-allowed')


class StoreAndApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=WORK)
        self.root = Path(self.temp.name)
        self.cipher = DpapiCipher()
        self.app = create_app(self.root, cipher=self.cipher,
                              keys={'login_code': 'test-local-login', 'session_secret': 'test-session'},
                              authorizer=fake_authorize)
        self.client = self.app.test_client()
        self.store = self.app.extensions['account_store']

    def tearDown(self):
        self.app.extensions['batch_manager'].stop()
        # sqlite connections are short-lived; wait for mocked workers before removing the temp DB.
        for _ in range(100):
            if not self.app.extensions['batch_manager'].snapshot()['running']:
                break
            time.sleep(.02)
        import gc
        gc.collect()
        self.temp.cleanup()

    def login(self):
        result = self.client.get('/')
        self.assertEqual(result.status_code, 200)
        self.assertNotIn('name="auth_code"', result.get_data(as_text=True))
        return self.client.get('/api/state').json['csrf_token']

    def test_auth_and_host_protection(self):
        self.assertEqual(self.client.get('/api/state').status_code, 200)
        self.assertEqual(self.client.get('/api/health', headers={'Host': 'evil.invalid'}).status_code, 400)
        self.assertEqual(self.client.get('/api/health').status_code, 200)
        self.assertEqual(self.client.get('/login').headers['Referrer-Policy'], 'same-origin')
        self.assertEqual(self.client.get('/api/state', environ_overrides={'REMOTE_ADDR': '192.168.1.4'}).status_code, 403)
        self.assertEqual(self.client.get('/api/state', headers={'Sec-Fetch-Site': 'cross-site'}).status_code, 403)
        self.assertEqual(self.client.get('/api/state', headers={'Sec-Fetch-Site': 'same-site'}).status_code, 403)
        self.assertEqual(self.client.get('/api/state', headers={'Origin': 'https://evil.invalid'}).status_code, 403)

    def test_old_login_link_redirects_without_code(self):
        result = self.client.get('/login', follow_redirects=True)
        self.assertEqual(result.status_code, 200)
        self.assertNotIn('粘贴本机登录码', result.get_data(as_text=True))
        self.assertIn('一键处理账号', result.get_data(as_text=True))
        self.assertFalse(self.client.get('/api/state').json['running'])

    def test_no_session_cannot_write_without_csrf(self):
        response = self.client.post('/api/import', json={'text': 'example@example.invalid----fixture'})
        self.assertEqual(response.status_code, 403)
        forged = self.client.post('/api/import', json={'text': 'example@example.invalid----fixture'},
                                  headers={'X-CSRF-Token': '!'})
        self.assertEqual(forged.status_code, 403)
        self.assertEqual(self.store.list_accounts(), [])

    def test_50_account_eight_worker_queue(self):
        csrf = self.login()
        headers = {'X-CSRF-Token': csrf}
        text = '\n'.join(f'batch{i}@example.invalid----fixture-only----{SEED}' for i in range(50))
        result = self.client.post('/api/import', json={'text': text}, headers=headers)
        self.assertEqual(result.json['imported'], 50)
        self.assertEqual(self.client.post('/api/run', json={'workers': 8}, headers=headers).status_code, 200)
        for _ in range(400):
            state = self.client.get('/api/state').json
            if not state['running']:
                break
            time.sleep(.02)
        self.assertEqual(state['summary']['success'], 50)
        self.assertEqual(state['workers'], 8)
        payload = self.client.get('/api/export?format=cockpit').json
        self.assertEqual(len(payload), 50)

    def test_custom_concurrency_20_is_real_scheduler_limit(self):
        csrf = self.login()
        headers = {'X-CSRF-Token': csrf}
        text = '\n'.join(f'custom{i}@example.invalid----fixture-only----{SEED}' for i in range(20))
        self.client.post('/api/import', json={'text': text}, headers=headers)
        for workers in (0, 21, 50, 51, -1, 3.5, True, '20'):
            response = self.client.post('/api/run', json={'workers': workers}, headers=headers)
            self.assertEqual(response.status_code, 400)
        manager = self.app.extensions['batch_manager']
        barrier = threading.Barrier(20)
        observed = []
        lock = threading.Lock()
        def concurrent(account, status, cancel, **kwargs):
            with lock:
                observed.append(threading.get_ident())
            barrier.wait(timeout=15)
            return fake_authorize(account, status, cancel)
        manager.authorizer = concurrent
        response = self.client.post('/api/run', json={'workers': 20}, headers=headers)
        self.assertEqual(response.status_code, 200)
        for _ in range(500):
            state = self.client.get('/api/state').json
            if not state['running']:
                break
            time.sleep(.02)
        self.assertEqual(state['summary']['success'], 20)
        self.assertEqual(state['workers'], 20)
        self.assertEqual(len(set(observed)), 20)

    def test_csrf_and_no_automatic_run(self):
        csrf = self.login()
        data = {'text': 'owner@example.invalid----test-password----' + SEED}
        self.assertEqual(self.client.post('/api/import', json=data).status_code, 403)
        self.assertEqual(self.client.post('/api/import', json=data,
            headers={'X-CSRF-Token': csrf, 'Origin': 'https://evil.invalid'}).status_code, 403)
        result = self.client.post('/api/import', json=data, headers={'X-CSRF-Token': csrf})
        self.assertEqual(result.json['imported'], 1)
        state = self.client.get('/api/state').json
        self.assertFalse(state['running'])
        self.assertEqual(state['accounts'][0]['status'], 'pending')
        self.assertNotIn('test-password', json.dumps(state))
        self.assertNotIn(SEED, json.dumps(state))
        self.assertNotIn(b'test-password', self.store.path.read_bytes())
        self.assertNotIn(SEED.encode(), self.store.path.read_bytes())

    def test_end_to_end_mock_and_three_exports(self):
        csrf = self.login()
        headers = {'X-CSRF-Token': csrf}
        result = self.client.post('/api/import', json={'text': '\n'.join(
            f'user{i}@example.invalid----test-password----{SEED}' for i in range(3))}, headers=headers)
        self.assertEqual(result.json['imported'], 3)
        self.assertEqual(self.client.post('/api/run', json={'workers': 2}, headers=headers).status_code, 200)
        for _ in range(200):
            state = self.client.get('/api/state').json
            if not state['running']:
                break
            time.sleep(.02)
        self.assertEqual(state['summary']['success'], 3)
        for format_id in ('cockpit', 'sub2api', 'cpa_zip'):
            response = self.client.get('/api/export?format=' + format_id)
            self.assertEqual(response.status_code, 200, response.get_data(as_text=True) if format_id != 'cpa_zip' else '')
            self.assertIn('attachment', response.headers['Content-Disposition'])
            self.assertNotIn(b'test-password', response.data)
            self.assertNotIn(SEED.encode(), response.data)
        self.assertEqual(self.client.post('/api/run', json={'workers': 2}, headers=headers).status_code, 400)

    def test_duplicate_email_case_insensitive(self):
        values, _ = parse_accounts('owner@example.invalid----p\nOWNER@EXAMPLE.INVALID----q')
        self.assertEqual(self.store.import_accounts(values), (1, 1))

    def test_file_import_formats_and_csrf(self):
        content = ('owner@example.invalid----p@ss*&----' + SEED).encode('utf-8')
        bad = self.client.post('/api/import-file', data={'file': (io.BytesIO(content), 'accounts.txt')})
        self.assertEqual(bad.status_code, 403)
        csrf = self.login()
        response = self.client.post('/api/import-file', data={'file': (io.BytesIO(content), 'accounts.txt')},
                                    headers={'X-CSRF-Token': csrf})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['detected'], 1)
        self.assertEqual(response.json['imported'], 1)
        self.assertEqual(response.json['source_name'], 'accounts.txt')
        self.assertNotIn('p@ss*&', response.get_data(as_text=True))
        self.assertNotIn(SEED, response.get_data(as_text=True))
        repeat = self.client.post('/api/import-file', data={'file': (io.BytesIO(content), 'accounts.txt')},
                                  headers={'X-CSRF-Token': csrf})
        self.assertEqual(repeat.json['skipped'], 1)
        self.assertFalse(self.client.get('/api/state').json['running'])

    def test_invalid_uploads_safe_errors(self):
        csrf = self.login()
        headers = {'X-CSRF-Token': csrf}
        for filename, content in [('bad.docx', b'PASSWORD-SECRET-NOT-A-ZIP'),
                                  ('script.exe', b'SECRET'),
                                  ('huge.txt', b'A' * 2_000_001)]:
            response = self.client.post('/api/import-file', data={'file': (io.BytesIO(content), filename)},
                                        headers=headers)
            self.assertEqual(response.status_code, 400)
            self.assertNotIn('PASSWORD-SECRET', response.get_data(as_text=True))
        self.assertEqual(self.store.list_accounts(), [])

    def test_wrong_identity_and_exception_redacted(self):
        def wrong(account, status, cancel, **_kwargs):
            answer = fake_authorize(account, status, cancel)
            answer['email'] = 'someoneelse@example.invalid'
            return answer
        manager = BatchManager(self.store, wrong)
        values, _ = parse_accounts('owner@example.invalid----sensitive-password----' + SEED)
        self.store.import_accounts(values)
        manager.start(workers=1)
        for _ in range(100):
            if not manager.snapshot()['running']:
                break
            time.sleep(.02)
        self.assertEqual(self.store.list_accounts()[0]['status'], 'failed')
        self.assertNotIn('sensitive-password', json.dumps(self.store.events()))

    def test_background_default_and_explicit_visible_contract(self):
        csrf = self.login()
        headers = {'X-CSRF-Token': csrf}
        values, _ = parse_accounts('mode@example.invalid----fixture-only----' + SEED)
        self.store.import_accounts(values)
        options_seen = []

        def capture(account, status, cancel, **kwargs):
            options_seen.append(kwargs)
            return fake_authorize(account, status, cancel)

        manager = self.app.extensions['batch_manager']
        manager.authorizer = capture
        response = self.client.post('/api/run', json={'workers': 1}, headers=headers)
        self.assertEqual(response.status_code, 200)
        for _ in range(100):
            if not manager.snapshot()['running']:
                break
            time.sleep(.02)
        self.assertFalse(options_seen[0]['headless'])
        self.assertTrue(options_seen[0]['background_window'])
        self.assertFalse(options_seen[0]['manual_wait'])
        self.assertEqual(self.client.get('/api/state').json['mode'], 'background')
        self.assertEqual(self.client.get('/api/health').json['version'], APP_VERSION)
        self.assertEqual(self.client.post('/api/run', json={'mode': 'invalid'}, headers=headers).status_code, 400)

    def test_failed_codes_preserved_visible_and_secrets_absent(self):
        self.login()
        values, _ = parse_accounts('disabled@example.invalid----fixture-only----' + SEED)
        self.store.import_accounts(values)
        account_id = self.store.list_accounts()[0]['id']
        self.store.update_status(account_id, 'failed', '账号已删除或停用',
                                 '官方页面提示账号已删除或停用', error_code='account_deactivated')
        state = self.client.get('/api/state').json
        self.assertEqual(state['summary']['deactivated'], 1)
        self.assertEqual(state['accounts'][0]['error_code'], 'account_deactivated')
        self.assertNotIn('fixture-only', json.dumps(state))
        self.assertNotIn(SEED, json.dumps(state))

    def test_released_manual_row_deletable_and_diagnostic_codes_retained(self):
        csrf = self.login()
        values, _ = parse_accounts('manual@example.invalid----fixture-only----' + SEED)
        self.store.import_accounts(values)
        account_id = self.store.list_accounts()[0]['id']
        for code in ('callback_port_busy', 'token_exchange_failed', 'oauth_denied',
                     'invalid_token_response', 'invalid_proxy', 'browser_closed'):
            self.store.update_status(account_id, 'failed', '离线测试', error_code=code)
            self.assertEqual(self.store.list_accounts()[0]['error_code'], code)
        self.store.update_status(account_id, 'needs_manual', '已释放', error_code='manual_required')
        response = self.client.post('/api/delete', json={'ids': [account_id]},
                                    headers={'X-CSRF-Token': csrf})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['deleted'], 1)

    def test_api_export_all_successful_non_free_not_explicit_free(self):
        self.login()
        plans = ('plus', 'team', 'free', 'pro', 'unknown')
        self.store.import_accounts([{'email': plan+'@example.invalid', 'password': 'FAKE_PASSWORD',
                                     'totp_secret': SEED} for plan in plans])
        ids = {}
        for account in self.store.list_accounts():
            plan = account['email'].split('@')[0]
            ids[plan] = account['id']
            auth = {'chatgpt_account_id': 'fixture-'+plan}
            if plan != 'unknown':
                auth['chatgpt_plan_type'] = plan
            tokens = fake_authorize(account, lambda *_: None, threading.Event())
            tokens['account_id'] = 'fixture-'+plan
            tokens['access_token'] = jwt({'exp': int(time.time())+3600, 'iat': int(time.time()),
                                          'https://api.openai.com/auth': auth})
            tokens['id_token'] = jwt({'email': account['email'], 'https://api.openai.com/auth': auth})
            self.store.save_tokens(account['id'], tokens)
        state = self.client.get('/api/state').json
        self.assertEqual(state['summary']['success'], 5)
        self.assertEqual(state['summary']['plus_ready'], 1)
        self.assertEqual(state['summary']['team_ready'], 1)
        self.assertEqual(state['summary']['paid_ready'], 4)
        self.assertEqual(state['summary']['free_authorized'], 1)
        self.assertEqual(sum(a['exportable'] for a in state['accounts']), 4)
        self.assertTrue(next(a for a in state['accounts'] if a['id']==ids['team'])['is_team'])
        for format_id in ('cockpit', 'sub2api', 'cpa_zip'):
            response = self.client.get('/api/export?format='+format_id)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers['X-Exported-Accounts'], '4')
            self.assertEqual(response.headers['X-Plan-Policy'], 'exclude-business-prolite-and-free')
            self.assertNotIn(b'FAKE_PASSWORD', response.data)
        self.assertEqual(len(self.client.get('/api/export?format=cockpit').json), 4)
        self.assertEqual(self.client.get('/api/export?format=cockpit&ids='+ids['free']).status_code, 400)
        self.assertEqual(self.client.get('/api/export?format=cockpit&ids='+ids['unknown']).status_code, 200)

    def test_state_updates_plan_immediately_even_with_same_timestamp(self):
        self.login()
        self.store.import_accounts([{'email': 'updated@example.invalid', 'password': 'fixture',
                                     'totp_secret': SEED}])
        account = self.store.private_account(self.store.list_accounts()[0]['id'])
        tokens = fake_authorize(account, lambda *_: None, threading.Event())
        self.store.save_tokens(account['id'], tokens)
        self.assertTrue(self.client.get('/api/state').json['accounts'][0]['exportable'])
        auth = {'chatgpt_account_id': 'test-account', 'chatgpt_plan_type': 'free'}
        tokens['access_token'] = jwt({'exp': int(time.time())+3600, 'https://api.openai.com/auth': auth})
        tokens['id_token'] = jwt({'email': account['email'], 'https://api.openai.com/auth': auth})
        self.store.save_tokens(account['id'], tokens)
        state = self.client.get('/api/state').json
        self.assertFalse(state['accounts'][0]['exportable'])
        self.assertEqual(state['accounts'][0]['plan_type'], 'free')


if __name__ == '__main__':
    unittest.main()
