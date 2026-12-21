"""Synthetic mailbox and official-origin DOM tests; never contact real accounts."""
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import oauth_flow as flow
import web_login as web
from playwright.sync_api import sync_playwright


class EmailCodeDOMTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(channel='chrome', headless=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def setUp(self):
        self.context = self.browser.new_context()
        self.html = ''
        self.context.route('**/*', lambda route: route.fulfill(status=200, content_type='text/html; charset=utf-8', body=self.html))
        self.page = self.context.new_page()
        self.cancel = threading.Event()
        self.account = {'email':'fake@example.test','password':'SYNTHETIC_PASSWORD',
                        'totp_secret':'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
                        'mail_code_url':'https://hub.norelvia.com/mailcode/c/SYNTHETIC_TOKEN_ONLY'}
        self.source = MagicMock()
        self.source.poll_code.return_value = '123456'

    def tearDown(self):
        self.context.close()

    def load(self, text='Check your email', origin='https://auth.openai.com/email-verification'):
        self.html = f'<h1>{text}</h1><form onsubmit="event.preventDefault();this.dataset.submitted=1"><input name=code autocomplete=one-time-code><button>Continue</button></form>'
        self.page.goto(origin, wait_until='domcontentloaded')

    def run_action(self, attempts, report=None):
        return flow._email_code_action(self.page, self.account, attempts, self.source,
                                       self.cancel, time.monotonic()+10, report)

    def test_explicit_email_after_totp_uses_mail_code_once_never_totp(self):
        self.load()
        attempts={'password','totp'}
        reports=[]
        with patch('oauth_flow._fresh_totp') as fresh:
            self.assertEqual(self.run_action(attempts,reports.append),'submitted')
            fresh.assert_not_called()
        self.assertEqual(self.page.locator('input').input_value(),'123456')
        self.assertEqual(self.page.locator('form').get_attribute('data-submitted'),'1')
        self.assertIn('email_code_submitted',attempts)
        self.assertEqual(reports,['email_code_fetch','email_code_submitted'])
        self.assertEqual(self.run_action(attempts),'waiting')
        self.source.poll_code.assert_called_once()
        old={x for x in attempts if not x.startswith('email_code_submit_at:')}
        old.add('email_code_submit_at:0')
        self.assertEqual(self.run_action(old),'manual')
        self.source.poll_code.assert_called_once()

    def test_totp_or_unknown_factor_never_receives_mail_code(self):
        for text in ('Authenticator app','Enter code'):
            self.load(text)
            self.assertEqual(self.run_action(set()),'manual')
            self.assertEqual(self.page.locator('input').input_value(),'')
        self.source.poll_code.assert_not_called()

    def test_foreign_or_chatgpt_origin_not_filled_by_auth_helper(self):
        for origin in ('https://foreign.invalid/email-verification','https://chatgpt.com/email-verification'):
            self.load(origin=origin)
            self.assertEqual(self.run_action(set()),'manual')
            self.assertEqual(self.page.locator('input').input_value(),'')
        self.source.poll_code.assert_not_called()

    def test_unavailable_stale_or_malformed_code_keeps_manual_no_retry(self):
        for code in (None,'','old123456','12345678','12345',123456):
            self.load()
            self.source.poll_code.return_value=code
            attempts={'password','totp'}
            before=self.source.poll_code.call_count
            self.assertEqual(self.run_action(attempts),'manual')
            self.assertEqual(self.run_action(attempts),'manual')
            self.assertEqual(self.source.poll_code.call_count,before+1)
            self.assertEqual(self.page.locator('input').input_value(),'')

    def test_transport_exception_does_not_escape_or_fill(self):
        self.load()
        self.source.poll_code.side_effect=RuntimeError('SYNTHETIC_PRIVATE_URL_OR_TOKEN')
        self.assertEqual(self.run_action({'password','totp'}),'manual')
        self.assertEqual(self.page.locator('input').input_value(),'')

    def test_cancel_before_or_during_mail_poll_never_submits(self):
        self.load()
        self.cancel.set()
        with self.assertRaises(flow.AuthorizationError) as cm:self.run_action({'password','totp'})
        self.assertEqual(cm.exception.code,'cancelled')
        self.source.poll_code.assert_not_called()
        self.cancel.clear()
        def stop(**kw):self.cancel.set();return '123456'
        self.source.poll_code.side_effect=stop
        with self.assertRaises(flow.AuthorizationError) as cm:self.run_action({'password','totp'})
        self.assertEqual(cm.exception.code,'cancelled')
        self.assertEqual(self.page.locator('input').input_value(),'')

    def test_revalidate_domain_after_poll_before_filling(self):
        self.load()
        def redirect(**kw):self.page.goto('https://foreign.invalid/email-verification');return '123456'
        self.source.poll_code.side_effect=redirect
        self.assertEqual(self.run_action({'password','totp'}),'manual')
        self.assertEqual(self.page.locator('input').input_value(),'')

    def test_oauth_wait_receives_callback_only_after_official_form_submit(self):
        callback=flow.PendingCallback()
        self.html='<h1>Check your email</h1><form onsubmit="event.preventDefault();fetch(\'/fixture-callback\')"><input name=code autocomplete=one-time-code><button>Continue</button></form>'
        def serve(route):
            if '/fixture-callback' in route.request.url:
                callback.code='SYNTHETIC_CODE';callback.event.set();route.fulfill(body='ok')
            elif '/log-in/password' in route.request.url:
                html='<h1>Enter your password</h1><form onsubmit="event.preventDefault();location.href=\'https://auth.openai.com/email-verification\'"><input type=password><button>Continue</button></form>'
                route.fulfill(content_type='text/html; charset=utf-8',body=html)
            else:route.fulfill(content_type='text/html; charset=utf-8',body=self.html)
        self.context.unroute('**/*')
        self.context.route('**/*',serve)
        self.page.goto('https://auth.openai.com/log-in/password')
        reports=[]
        flow._wait_for_callback(self.page,self.browser,callback,self.account,lambda *x:reports.append(x),
                                self.cancel,time.monotonic()+10,mail_code_session=self.source)
        self.assertEqual(callback.code,'SYNTHETIC_CODE')
        self.assertTrue(any('已提交邮箱验证码' in message for _,message in reports))
        self.source.poll_code.assert_called_once()

    def test_web_engine_after_email_submit_still_needs_verified_session(self):
        created=[];requests=[];source=self.source;outer=self
        class OwnedBrowser:
            def new_context(self):
                context=outer.browser.new_context();created.append(context)
                def serve(route):
                    url=route.request.url;requests.append(url)
                    if '/api/auth/session' in url:
                        route.fulfill(content_type='application/json',body=json.dumps({'user':{'email':'fake@example.test','plan_type':'plus'}}));return
                    if '/log-in/password' in url:
                        html='<h1>Enter your password</h1><form onsubmit="event.preventDefault();location.href=\'https://auth.openai.com/email-verification\'"><input type=password><button>Continue</button></form>'
                    elif 'auth.openai.com' in url:
                        html='<h1>Check your email</h1><form onsubmit="event.preventDefault();location.href=\'https://chatgpt.com/app\'"><input name=code autocomplete=one-time-code><button>Continue</button></form>'
                    elif '/app' in url:
                        html='<textarea></textarea><script>fetch("/api/auth/session")</script>'
                    else:
                        html='<button onclick="location.href=\'https://auth.openai.com/log-in/password\'">Log in</button>'
                    route.fulfill(content_type='text/html; charset=utf-8',body=html)
                context.route('**/*',serve);return context
            def is_connected(self):return True
            def close(self):
                for c in created:c.close()
        factory=MagicMock();factory.__enter__.return_value.chromium.launch.return_value=OwnedBrowser()
        reports=[]
        with patch('playwright.sync_api.sync_playwright',return_value=factory),patch('oauth_flow._prepare_mail_code_session',return_value=source):
            result=web.check_web_account(self.account,lambda *x:reports.append(x),self.cancel,background_window=False,timeout_seconds=8)
        self.assertEqual(result['status'],'login_success',result)
        self.assertTrue(result['identity_verified'])
        self.assertEqual(result['checked_email'],'fake@example.test')
        self.assertIn(('web_stage','email_code_fetch'),reports)
        self.assertIn(('web_stage','email_code_submitted'),reports)
        self.assertTrue(any('/api/auth/session' in url for url in requests))
        source.poll_code.assert_called_once();source.close.assert_called_once()

    def test_web_email_submission_without_identity_never_becomes_success(self):
        created=[];outer=self
        class OwnedBrowser:
            def new_context(self):
                context=outer.browser.new_context();created.append(context)
                def serve(route):
                    if '/log-in/password' in route.request.url:
                        html='<h1>Enter your password</h1><form onsubmit="event.preventDefault();location.href=\'https://auth.openai.com/email-verification\'"><input type=password><button>Continue</button></form>'
                    elif 'auth.openai.com' in route.request.url:
                        html='<h1>Check your email</h1><form onsubmit="event.preventDefault();location.href=\'https://chatgpt.com/app\'"><input name=code autocomplete=one-time-code><button>Continue</button></form>'
                    elif '/app' in route.request.url: html='<textarea></textarea>'
                    else:html='<button onclick="location.href=\'https://auth.openai.com/log-in/password\'">Log in</button>'
                    route.fulfill(content_type='text/html; charset=utf-8',body=html)
                context.route('**/*',serve);return context
            def is_connected(self):return True
            def close(self):
                for c in created:c.close()
        factory=MagicMock();factory.__enter__.return_value.chromium.launch.return_value=OwnedBrowser()
        with patch('playwright.sync_api.sync_playwright',return_value=factory),patch('oauth_flow._prepare_mail_code_session',return_value=self.source):
            result=web.check_web_account(self.account,lambda *x:None,self.cancel,background_window=False,timeout_seconds=5)
        self.assertNotEqual(result['status'],'login_success')
        self.assertFalse(result['identity_verified'])
        self.source.poll_code.assert_called_once()


class MailPreparationTests(unittest.TestCase):
    def test_legacy_accounts_do_not_instantiate_or_poll_mailbox(self):
        with patch.dict(sys.modules,{'mail_codes':MagicMock()}) as modules:
            self.assertIsNone(flow._prepare_mail_code_session({'email':'fake@example.test'},threading.Event(),time.monotonic()+5))
            modules['mail_codes'].MailCodeSession.assert_not_called()

    def test_baseline_prepared_before_oauth_navigation_and_cleanup(self):
        source=MagicMock();order=[]
        source.prepare.side_effect=lambda:order.append('baseline')
        factory=MagicMock();hub=MagicMock();hub.register.return_value=('synthetic-state',flow.PendingCallback())
        def navigate(*a,**kw):order.append('navigation')
        module=MagicMock();module.MailCodeSession.return_value=source
        with patch.dict(sys.modules,{'mail_codes':module}),patch('playwright.sync_api.sync_playwright',return_value=factory),patch('oauth_flow._acquire_hub',return_value=hub),patch('oauth_flow._release_hub'),patch('oauth_flow._navigate_login',side_effect=navigate),patch('oauth_flow._wait_for_callback',side_effect=flow.AuthorizationError('stop','cancelled')) as wait:
            with self.assertRaises(flow.AuthorizationError):
                flow.authorize_account({'email':'fake@example.test','password':'SYNTHETIC','mail_code_url':'https://hub.norelvia.com/mailcode/c/SYNTHETIC'},lambda *a:None,threading.Event(),headless=False)
        self.assertEqual(order,['baseline','navigation'])
        self.assertIs(wait.call_args.kwargs['mail_code_session'],source)
        source.close.assert_called_once()

    def test_parallel_web_checks_keep_mailbox_urls_account_scoped_and_private(self):
        from store import AccountStore
        from web_checks import WebCheckManager
        class TestCipher:
            def encrypt(self, value):return json.dumps(value).encode()
            def decrypt(self, value):return json.loads(value)
        with tempfile.TemporaryDirectory() as folder:
            store=AccountStore(Path(folder)/'accounts.sqlite3',TestCipher())
            values=[{'email':f'fake{i}@example.test','password':'SYNTHETIC_PASSWORD','totp_secret':'',
                     'mail_code_url':f'https://hub.norelvia.com/mailcode/c/SYNTHETIC_ACCOUNT_{i:04d}'} for i in range(4)]
            store.import_accounts(values)
            before=store.list_accounts()
            seen={};lock=threading.Lock()
            def check(account,on_status,cancel,**options):
                with lock:seen[account['email']]=account['mail_code_url']
                self.assertNotIn('tokens',account)
                on_status('web_stage','email_code_fetch')
                return {'status':'email_otp_required'}
            manager=WebCheckManager(store,checker=check)
            manager.start(workers=4)
            end=time.monotonic()+5
            while manager.snapshot()['running'] and time.monotonic()<end:time.sleep(.01)
            self.assertFalse(manager.snapshot()['running'])
            self.assertEqual(seen,{v['email']:v['mail_code_url'] for v in values})
            self.assertEqual(store.list_accounts(),before)
            self.assertNotIn('SYNTHETIC_ACCOUNT',json.dumps(manager.results()))


if __name__=='__main__':unittest.main()
