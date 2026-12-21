import base64
import hashlib
import json
import sys
import threading
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import oauth_flow as flow


def jwt(payload):
    encoded = base64.urlsafe_b64encode(json.dumps(payload).encode()).rstrip(b'=').decode()
    return 'test.' + encoded + '.not-a-real-signature'


def tokens(email='owned@example.test'):
    return {'id_token': jwt({'email': email, 'https://api.openai.com/auth': {'chatgpt_account_id': 'fake-account'}}),
            'access_token': jwt({'exp': 2000000000}), 'refresh_token': 'fake-refresh', 'expires_in': 3600}


class ProtocolTests(unittest.TestCase):
    def test_pkce(self):
        verifier, challenge = flow.generate_pkce()
        expected = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b'=').decode()
        self.assertEqual(challenge, expected)
        self.assertGreaterEqual(len(verifier), 43)
        self.assertLessEqual(len(verifier), 128)
        self.assertNotEqual(flow.generate_pkce()[0], verifier)

    def test_authorize_parameters(self):
        p = urlsplit(flow.build_authorization_url('random-state', 'challenge', 'owned@example.test'))
        q = parse_qs(p.query)
        self.assertEqual(p.netloc, 'auth.openai.com')
        self.assertEqual(q['code_challenge_method'], ['S256'])
        self.assertEqual(q['redirect_uri'], [flow.REDIRECT_URI])
        self.assertEqual(q['state'], ['random-state'])
        self.assertIn('offline_access', q['scope'][0])
        self.assertEqual(q['scope'], ['openid profile email offline_access'])

    def test_secret_origin(self):
        self.assertTrue(flow.is_secret_origin('https://auth.openai.com/login'))
        for url in ('http://auth.openai.com', 'https://auth.openai.com.evil.test',
                    'https://evil.test/auth.openai.com', 'https://auth.openai.com:444',
                    'https://user@auth.openai.com', 'https://login.microsoftonline.com'):
            self.assertFalse(flow.is_secret_origin(url), url)

    def test_identity_and_expiry(self):
        result = flow.normalize_tokens(tokens('Owned@Example.Test'), 'owned@example.test')
        self.assertEqual(result['email'], 'owned@example.test')
        self.assertEqual(result['account_id'], 'fake-account')
        self.assertTrue(result['expires_at'].endswith('Z'))

    def test_identity_mismatch(self):
        for email in ('other@example.test', None):
            with self.assertRaises(flow.AuthorizationError) as cm:
                flow.normalize_tokens(tokens(email), 'owned@example.test')
            self.assertEqual(cm.exception.code, 'identity_mismatch')
            self.assertNotIn('other@example.test', str(cm.exception))

    def test_missing_token(self):
        value = tokens()
        del value['refresh_token']
        with self.assertRaises(flow.AuthorizationError):
            flow.normalize_tokens(value, 'owned@example.test')

    @patch('requests.Session')
    def test_exchange_fixed_endpoint_tls_and_form(self, session_cls):
        session = session_cls.return_value.__enter__.return_value
        session.post.return_value.status_code = 200
        session.post.return_value.json.return_value = tokens()
        flow.exchange_code('fake-code', 'fake-verifier', 'owned@example.test')
        args, kwargs = session.post.call_args
        self.assertEqual(args[0], 'https://auth.openai.com/oauth/token')
        self.assertTrue(kwargs['verify'])
        self.assertFalse(kwargs['allow_redirects'])
        self.assertEqual(kwargs['data']['code_verifier'], 'fake-verifier')
        self.assertFalse(session.trust_env)

    @patch('requests.Session')
    def test_exchange_error_redaction(self, session_cls):
        session_cls.return_value.__enter__.return_value.post.side_effect = RuntimeError('SECRET URL TOKEN')
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow.exchange_code('fake-code', 'fake-verifier', 'owned@example.test')
        self.assertNotIn('SECRET', str(cm.exception))

    @patch('requests.Session')
    def test_exchange_http_status_only_no_sensitive_response(self, session_cls):
        response = session_cls.return_value.__enter__.return_value.post.return_value
        for status in (400, 403, 500):
            response.status_code = status
            response.text = 'SECRET-BODY fake-token fake-code'
            response.headers = {'SECRET-HEADER': 'private-value'}
            response.url = 'https://auth.openai.com/oauth/token?code=SECRET-URL'
            with self.assertRaises(flow.AuthorizationError) as cm:
                flow.exchange_code('fake-code', 'fake-verifier', 'owned@example.test')
            self.assertEqual(cm.exception.code, 'token_exchange_failed')
            self.assertIn('HTTP ' + str(status), str(cm.exception))
            for secret in ('SECRET', 'fake-token', 'fake-code', 'fake-verifier',
                           'private-value', 'https://', 'owned@example.test'):
                self.assertNotIn(secret, str(cm.exception))
        response.json.assert_not_called()

    def test_proxy_redaction(self):
        value = flow._browser_proxy('http://user:p%40ss@localhost:8888')
        self.assertEqual(value['server'], 'http://localhost:8888')
        self.assertEqual(value['password'], 'p@ss')
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow._browser_proxy('garbage-SECRET')
        self.assertNotIn('SECRET', str(cm.exception))


class CallbackTests(unittest.TestCase):
    def setUp(self):
        # Exercise dispatch without opening any network socket.
        self.hub = flow.CallbackHub.__new__(flow.CallbackHub)
        self.hub.lock = threading.Lock()
        self.hub.pending = {}

    def test_three_concurrent_states(self):
        registered = [self.hub.register() for _ in range(3)]
        self.assertEqual(len(set(s for s, _ in registered)), 3)
        for i in (2, 0, 1):
            state, item = registered[i]
            self.assertEqual(self.hub.dispatch('/auth/callback?state=' + state + '&code=fake-' + str(i)), 200)
            self.assertEqual(item.code, 'fake-' + str(i))
        for _, item in registered:
            self.assertTrue(item.event.is_set())

    def test_invalid_replay_and_duplicate_params(self):
        state, item = self.hub.register()
        for query in ('state=unknown&code=x', 'state=' + state + '&state=evil&code=x',
                      'state=' + state + '&code=a&code=b', 'state=' + state):
            self.assertEqual(self.hub.dispatch('/auth/callback?' + query), 400)
            self.assertFalse(item.event.is_set())
        path = '/auth/callback?state=' + state + '&code=fake'
        self.assertEqual(self.hub.dispatch(path), 200)
        self.assertEqual(self.hub.dispatch(path), 400)

    def test_eight_concurrent_states_reverse_callbacks(self):
        registered = [self.hub.register() for _ in range(8)]
        self.assertEqual(len({state for state, _ in registered}), 8)
        completed = set()
        for index in reversed(range(8)):
            state, item = registered[index]
            self.assertEqual(self.hub.dispatch(
                '/auth/callback?state=' + state + '&code=fake-owned-account-' + str(index)), 200)
            completed.add(index)
            for other_index, (_, other_item) in enumerate(registered):
                self.assertEqual(other_item.event.is_set(), other_index in completed)
                self.assertEqual(other_item.code,
                                 'fake-owned-account-' + str(other_index) if other_index in completed else None)
        for state, _ in registered:
            self.hub.release(state)
        self.assertEqual(self.hub.pending, {})

    def test_release_and_error_isolation(self):
        state, item = self.hub.register()
        other, untouched = self.hub.register()
        self.assertEqual(self.hub.dispatch('/auth/callback?state=' + state + '&error=access_denied'), 200)
        self.assertTrue(item.failed)
        self.assertFalse(untouched.event.is_set())
        self.hub.release(other)
        self.assertEqual(self.hub.dispatch('/auth/callback?state=' + other + '&code=x'), 400)

    @patch('oauth_flow.ThreadingHTTPServer', side_effect=OSError('secret os detail'))
    def test_port_conflict(self, _server):
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow.CallbackHub()
        self.assertEqual(cm.exception.code, 'callback_port_busy')
        self.assertNotIn('secret', str(cm.exception))


class FormTests(unittest.TestCase):
    def page(self, text):
        page = MagicMock()
        page.url = 'https://auth.openai.com/challenge'
        page.locator.return_value.inner_text.return_value = text
        return page

    def test_invalid_password_stops(self):
        page = self.page('Invalid email or password')
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow._automate_step(page, {}, set())
        self.assertEqual(cm.exception.code, 'invalid_password')

    @patch('oauth_flow._visible')
    def test_email_otp_never_uses_totp(self, visible):
        otp = MagicMock()
        visible.side_effect = [None, None, otp]
        result = flow._automate_step(self.page('Check your email for your code'),
                                    {'totp_secret': 'FAKE'}, set())
        self.assertEqual(result, 'email_otp_required')
        otp.fill.assert_not_called()

    @patch('oauth_flow._visible')
    @patch('oauth_flow._fresh_totp')
    def test_authenticator_only_once(self, totp, visible):
        otp = MagicMock()
        visible.side_effect = [None, None, otp, None, None, otp]
        totp.return_value = ('123456', 100)
        attempts = set()
        account = {'totp_secret': 'FAKE'}
        page = self.page('Enter code from your authenticator app')
        self.assertEqual(flow._automate_step(page, account, attempts), 'waiting')
        self.assertEqual(flow._automate_step(page, account, attempts), 'waiting')
        otp.fill.assert_called_once_with('123456', timeout=2500)

    def test_foreign_domain_never_reads_or_fills(self):
        page = self.page('Authenticator app')
        page.url = 'https://evil.test'
        self.assertEqual(flow._automate_step(page, {}, set()), 'manual')
        page.locator.assert_not_called()

    def test_cancelled_before_browser(self):
        event = threading.Event()
        event.set()
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow.authorize_account({'email': 'owned@example.test', 'password': 'fake'}, lambda *x: None, event)
        self.assertEqual(cm.exception.code, 'cancelled')

    @patch('oauth_flow._visible')
    def test_combined_email_password_filled_before_single_submit(self, visible):
        password, email = MagicMock(), MagicMock()
        calls = []
        email.fill.side_effect = lambda *a, **k: calls.append('email')
        password.fill.side_effect = lambda *a, **k: calls.append('password')
        password.press.side_effect = lambda *a, **k: calls.append('submit')
        visible.side_effect = [password, email, password]
        page = self.page('Sign in')
        account = {'email': 'fake@example.test', 'password': 'FAKE-PASSWORD'}
        attempts, statuses = set(), []
        report = lambda status, message: statuses.append((status, message))
        self.assertEqual(flow._automate_step(page, account, attempts, report), 'waiting')
        self.assertEqual(flow._automate_step(page, account, attempts, report), 'waiting')
        self.assertEqual(calls, ['email', 'password', 'submit'])
        email.fill.assert_called_once_with(account['email'], timeout=2500)
        password.press.assert_called_once()
        self.assertEqual(len(statuses), 2)
        self.assertNotIn('FAKE-PASSWORD', str(statuses))
        self.assertNotIn('fake@example.test', str(statuses))

    @patch('oauth_flow._visible')
    def test_wrong_password_stops_before_any_fill_even_with_both_fields(self, visible):
        page = self.page('Incorrect password')
        with self.assertRaises(flow.AuthorizationError) as cm:
            flow._automate_step(page, {}, set(), MagicMock())
        self.assertEqual(cm.exception.code, 'invalid_password')
        visible.assert_not_called()

    def test_totp_uri_and_seed(self):
        import pyotp
        uri = pyotp.TOTP('JBSWY3DPEHPK3PXP', digits=8, interval=60).provisioning_uri('fake@example.test', issuer_name='UnitTest')
        code = flow._totp_code(uri)
        self.assertEqual(len(code), 8)
        self.assertTrue(code.isdigit())
        self.assertEqual(len(flow._totp_code('JBSW Y3DP EHPK 3PXP')), 6)

    def test_hotp_uri_rejected(self):
        import pyotp
        uri = pyotp.HOTP('JBSWY3DPEHPK3PXP').provisioning_uri('fake@example.test', initial_count=0)
        with self.assertRaises(ValueError):
            flow._totp_code(uri)

    def test_fixed_progress_reported_once(self):
        attempts, reports = set(), []
        for _ in range(2):
            for stage in ('email', 'password', 'totp', 'consent'):
                flow._progress(lambda *x: reports.append(x), attempts, stage, '固定脱敏阶段')
        self.assertEqual(len(reports), 4)


class ConsentTests(unittest.TestCase):
    def page(self, heading='Sign in to Codex', url='https://auth.openai.com/consent'):
        page = MagicMock()
        page.url = url
        title = MagicMock()
        title.inner_text.return_value = heading
        title.is_visible.return_value = True
        button = MagicMock()
        button.is_visible.return_value = True
        button.is_enabled.return_value = True
        page.get_by_role.side_effect = lambda role, **kw: self.locator([title] if role == 'heading' else [button])
        page.locator.return_value.all.return_value = []
        return page, button

    @staticmethod
    def locator(items):
        result = MagicMock()
        result.all.return_value = items
        return result

    def test_standard_consent_once_even_without_codex_in_url(self):
        page, button = self.page()
        attempts = set()
        text = 'sign in to codex. by continuing, chatgpt will share your name and email with codex.'
        self.assertTrue(flow._confirm_codex_consent(page, text, attempts))
        self.assertFalse(flow._confirm_codex_consent(page, text, attempts))
        button.click.assert_called_once_with(timeout=2500)

    def test_challenge_never_clicked(self):
        for challenge in ('enter the code', 'captcha', 'verify your email', '验证码', 'sso'):
            page, button = self.page()
            self.assertFalse(flow._confirm_codex_consent(page, 'by continuing will share ' + challenge, set()))
            button.click.assert_not_called()

    def test_unknown_visible_input_prevents_click(self):
        page, button = self.page()
        field = MagicMock()
        field.is_visible.return_value = True
        page.locator.return_value.all.return_value = [field]
        self.assertFalse(flow._confirm_codex_consent(page, 'by continuing will share', set()))
        button.click.assert_not_called()

    def test_other_client_unknown_heading_and_domain(self):
        for heading, url in (
            ('Sign in to Other Client', 'https://auth.openai.com/consent'),
            ('Sign in to Codex', 'https://auth.openai.com/consent?client_id=other'),
            ('Sign in to Codex', 'https://evil.test/consent'),
            ('Continue', 'https://auth.openai.com/sign-in-with-chatgpt/codex'),
        ):
            page, button = self.page(heading, url)
            self.assertFalse(flow._confirm_codex_consent(page, 'by continuing will share', set()))
            button.click.assert_not_called()

    def test_no_grant_text_no_click(self):
        page, button = self.page()
        self.assertFalse(flow._confirm_codex_consent(page, 'sign in to codex', set()))
        button.click.assert_not_called()


if __name__ == '__main__':
    unittest.main()
