"""Adversarial tests for temporary read-only access; never read real account data."""
import json
import re
import unittest

from remote_workspace import AccessState, create_gateway, PORT, LOCAL_ORIGIN


class FakeResponse:
    status_code = 200
    def __init__(self, path):
        self.path = path
        self.text = '<!doctype html><body data-app-version="synthetic"><h1>Workbench</h1></body>'
        self.content = b'/* synthetic asset */'
    def json(self):
        if self.path == '/api/logs':
            return {'ok': True, 'events': [{'id': 1, 'email': 'synthetic@example.test', 'message': 'Ready', 'secret': 'NEVER_FORWARD'}], 'last_id': 1}
        return {'ok': True, 'accounts': [{'id': 'synthetic', 'email': 'synthetic@example.test', 'status': 'success', 'password': 'NEVER_FORWARD', 'totp_secret': 'NEVER_FORWARD', 'tokens': 'NEVER_FORWARD'}],
                'summary': {'total': 1}, 'csrf_token': 'UPSTREAM_SECRET_CSRF', 'formats': [{'id': 'cockpit'}]}


class RemoteWorkspaceTests(unittest.TestCase):
    def setUp(self):
        self.now = [1000]
        self.state = AccessState(clock=lambda: self.now[0], code='SYNTHETIC-ACCESS-CODE')
        self.url = 'https://synthetic-only-workspace.trycloudflare.com'
        self.state.set_public(self.url)
        self.calls = []
        def fetch(path, query):
            self.calls.append((path, query))
            return FakeResponse(path)
        self.app = create_gateway(self.state, fetcher=fetch)
        self.client = self.app.test_client()

    def get(self, path, **kw):
        headers = {'X-Forwarded-Proto': 'https'}
        headers.update(kw.pop('headers', {}))
        return self.client.get(path, base_url=self.url, headers=headers, **kw)

    def post(self, path, data=None, **kw):
        headers = {'X-Forwarded-Proto': 'https', 'Origin': self.url}
        headers.update(kw.pop('headers', {}))
        return self.client.post(path, base_url=self.url, headers=headers, data=data, **kw)

    def csrf(self):
        response = self.get('/login')
        self.assertEqual(response.status_code, 200)
        return re.search(r'name="csrf" value="([^"]+)"', response.text).group(1)

    def login(self):
        nonce = self.csrf()
        response = self.post('/login', {'csrf': nonce, 'code': self.state.code})
        self.assertEqual(response.status_code, 303)
        self.assertEqual(response.headers['Location'], '/')
        return response

    def test_unauthenticated_cannot_read_workbench_assets_or_accounts(self):
        self.assertEqual(self.get('/').status_code, 303)
        for path in ('/api/state', '/api/logs', '/api/export'):
            result = self.get(path)
            self.assertEqual(result.status_code, 401)
            self.assertNotIn('synthetic@example.test', result.text)
        self.assertEqual(self.get('/static/app.js').status_code, 303)
        self.assertEqual(self.calls, [])

    def test_login_csrf_and_secure_http_only_host_cookie(self):
        self.assertEqual(self.post('/login', {'code': self.state.code}).status_code, 403)
        cookie = self.login().headers['Set-Cookie']
        for fragment in ('__Host-codex_remote', 'Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/'):
            self.assertIn(fragment, cookie)
        self.assertNotIn('Domain=', cookie)

    def test_wrong_password_is_bounded_and_unicode_does_not_crash(self):
        nonce = self.csrf()
        for _ in range(12):
            result = self.post('/login', {'code': '密码错误', 'csrf': nonce})
            self.assertEqual(result.status_code, 401)
            self.assertNotIn(self.state.code, result.text)
        self.assertEqual(self.post('/login', {'code': self.state.code, 'csrf': nonce}).status_code, 429)
        self.now[0] += 301
        self.assertEqual(self.post('/login', {'code': self.state.code, 'csrf': nonce}).status_code, 303)

    def test_no_public_local_controller_before_or_after_login(self):
        for auth in (False, True):
            if auth:
                self.login()
            for path in ('/local', '/local/stop', '/local/anything'):
                self.assertEqual(self.get(path).status_code, 403)
                self.assertEqual(self.post(path, {'csrf': self.state.stop_csrf}).status_code, 403)
            self.assertFalse(self.state.stopping.is_set())

    def test_local_controller_rejects_cross_origin_and_forwarded_remote(self):
        client = self.app.test_client()
        result = client.get('/local', base_url=LOCAL_ORIGIN)
        self.assertEqual(result.status_code, 200)
        self.assertIn(self.state.code, result.text)
        for headers in ({'Origin': 'https://evil.invalid'}, {'Sec-Fetch-Site': 'cross-site'}, {'CF-Connecting-IP': '1.2.3.4'}, {'X-Forwarded-For': '1.2.3.4'}):
            self.assertEqual(client.get('/local', base_url=LOCAL_ORIGIN, headers=headers).status_code, 403)
        self.assertEqual(client.get('/api/state', base_url=LOCAL_ORIGIN).status_code, 404)
        result = client.post('/local/stop', base_url=LOCAL_ORIGIN,
                             data={'csrf': self.state.stop_csrf}, headers={'Origin': LOCAL_ORIGIN})
        self.assertEqual(result.status_code, 200)
        self.assertTrue(self.state.stopping.is_set())

    def test_upstream_field_allowlist_excludes_secrets_and_backend_csrf(self):
        self.login()
        response = self.get('/api/state')
        self.assertEqual(response.status_code, 200)
        self.assertNotIn('NEVER_FORWARD', response.text)
        self.assertNotIn('UPSTREAM_SECRET_CSRF', response.text)
        self.assertEqual(response.json['accounts'][0]['email'], 'synthetic@example.test')
        self.assertEqual(response.json['formats'], [])
        self.assertTrue(response.json['remote_read_only'])
        self.assertEqual(self.get('/api/logs').status_code, 200)
        self.assertNotIn('NEVER_FORWARD', self.get('/api/logs').text)

    def test_mutations_and_token_export_blocked_even_with_authentication(self):
        self.login()
        for path in ('/api/run', '/api/stop', '/api/delete', '/api/import', '/api/import-file', '/api/account/update', '/api/import-preview'):
            self.assertEqual(self.post(path, {'id': 'synthetic'}).status_code, 403)
        for path in ('/api/export?format=cockpit', '/api/export', '/static/security.py', '/app.py', '/private/accounts.sqlite3', '/api/state/../export', '/favicon.ico'):
            self.assertEqual(self.get(path).status_code, 403)
        self.assertEqual(self.calls, [])

    def test_host_https_origin_and_method_override_checked(self):
        self.assertEqual(self.client.get('/login', base_url='https://evil.invalid', headers={'X-Forwarded-Proto': 'https'}).status_code, 400)
        self.assertEqual(self.get('/login', headers={'X-Forwarded-Proto': 'http'}).status_code, 403)
        self.assertEqual(self.get('/login', headers={'Origin': 'https://evil.invalid'}).status_code, 403)
        self.assertEqual(self.post('/login', {}, headers={'Origin': 'null'}).status_code, 403)
        self.assertEqual(self.get('/api/state', headers={'X-HTTP-Method-Override': 'DELETE'}).status_code, 400)

    def test_expiry_and_logout_revoke_access(self):
        self.login()
        response = self.get('/')
        csrf = re.search(r'data-remote-csrf="([^"]+)"', response.text).group(1)
        self.assertEqual(self.post('/logout', {'csrf': csrf}).status_code, 303)
        self.assertEqual(self.get('/api/state').status_code, 401)
        self.login()
        self.now[0] = self.state.expires
        self.assertEqual(self.get('/api/state').status_code, 410)

    def test_noindex_no_cache_and_remote_read_only_banner(self):
        self.login()
        result = self.get('/')
        self.assertIn('/remote-mode.js', result.text)
        self.assertIn('noindex', result.headers['X-Robots-Tag'])
        self.assertIn('no-store', result.headers['Cache-Control'])
        self.assertEqual(result.headers['X-Frame-Options'], 'DENY')
        self.assertNotIn('Access-Control-Allow-Origin', result.headers)
        self.assertIn('only', self.get('/remote-mode.js').text)
        self.assertIn('Disallow: /', self.get('/robots.txt').text)

    def test_public_host_validation_is_exact(self):
        fresh = AccessState()
        for value in ('http://fake.trycloudflare.com', 'https://evil.invalid', 'https://ok-long.trycloudflare.com.evil.invalid', 'https://user@ok-long.trycloudflare.com', 'https://ok-long.trycloudflare.com/path'):
            with self.assertRaises(ValueError):
                fresh.set_public(value)
        fresh.set_public('https://ok-long.trycloudflare.com')
        with self.assertRaises(ValueError):
            fresh.set_public('https://other-long.trycloudflare.com')


if __name__ == '__main__':
    unittest.main()
