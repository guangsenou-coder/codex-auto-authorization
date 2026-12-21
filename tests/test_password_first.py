"""Normal password/TOTP first; mailbox only an additional explicit factor."""
import json,threading,time,unittest
from unittest.mock import MagicMock,patch
from playwright.sync_api import sync_playwright
import oauth_flow as auth
import web_login as web

class PasswordFirstTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw=sync_playwright().start();cls.browser=cls.pw.chromium.launch(channel='chrome',headless=True)
    @classmethod
    def tearDownClass(cls):cls.browser.close();cls.pw.stop()
    def setUp(self):
        self.context=self.browser.new_context();self.html='';self.page=self.context.new_page()
        self.context.route('**/*',lambda r:r.fulfill(content_type='text/html; charset=utf-8',body=self.html))
        self.account={'email':'expected@example.test','password':'SYNTHETIC_PASSWORD','totp_secret':'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP','mail_code_url':'https://hub.norelvia.com/mailcode/c/SYNTHETIC_TOKEN_ONLY'}
        self.cancel=threading.Event()
    def tearDown(self):self.context.close()
    def load(self,html,url='https://auth.openai.com/email-verification'):
        self.html=html;self.page.goto(url)
    def step(self,attempts):return auth._automate_step(self.page,self.account,attempts,lambda *x:None,self.cancel,time.monotonic()+8)
    def test_password_field_beats_factor_buttons_and_is_submitted_once(self):
        self.load('<h1>Check your email</h1><form onsubmit="event.preventDefault();this.dataset.n=String(Number(this.dataset.n||0)+1)"><input type=email><input type=password><button>Continue</button></form><button onclick="this.dataset.clicked=1">Use authenticator app</button>')
        attempts=set()
        for _ in range(20):self.assertEqual(self.step(attempts),'waiting')
        self.assertEqual(self.page.locator('form').get_attribute('data-n'),'1')
        self.assertEqual(self.page.locator('input[type=password]').input_value(),'SYNTHETIC_PASSWORD')
        self.assertIsNone(self.page.get_by_role('button',name='Use authenticator app').get_attribute('data-clicked'))
    def test_visible_password_option_selected_before_otp_once(self):
        self.load('<h1>Check your email</h1><input name=code autocomplete=one-time-code><button onclick="this.dataset.n=String(Number(this.dataset.n||0)+1)">Use password</button><button>Use authenticator app</button>')
        attempts=set()
        self.assertEqual(self.step(attempts),'factor_pending')
        self.assertIn('password_choice',attempts)
        for _ in range(10):self.assertEqual(self.step(attempts),'factor_pending')
        self.assertEqual(self.page.get_by_role('button',name='Use password').get_attribute('data-n'),'1')
        self.assertNotIn('factor_choice_authenticator',attempts)
    def test_screenshot_chinese_password_continue_beats_email_code(self):
        for label in ('使用密码继续','使用密碼繼續'):
            self.load('<h1>检查你的收件箱</h1><form onsubmit="event.preventDefault();this.dataset.email_submit=1"><input name=code autocomplete=one-time-code><button>继续</button></form><button onclick="this.dataset.n=String(Number(this.dataset.n||0)+1)">'+label+'</button>')
            attempts=set();source=MagicMock()
            evidence=web.SessionEvidence(self.account['email'])
            self.assertEqual(web._step(self.page,self.account,evidence,attempts,lambda *x:None,self.cancel,time.monotonic()+8),'waiting')
            self.assertIn('password_choice',attempts)
            self.assertEqual(self.page.get_by_role('button',name=label,exact=True).get_attribute('data-n'),'1')
            self.assertEqual(auth._email_code_action(self.page,self.account,attempts,source,self.cancel,time.monotonic()+8),'manual')
            source.poll_code.assert_not_called()
            self.assertEqual(self.page.locator('input').input_value(),'')
            self.assertIsNone(self.page.locator('form').get_attribute('data-email_submit'))
            for _ in range(8):
                web._step(self.page,self.account,evidence,attempts,lambda *x:None,self.cancel,time.monotonic()+8)
            self.assertEqual(self.page.get_by_role('button',name=label,exact=True).get_attribute('data-n'),'1')
    def test_no_passwordless_mailbox_autofill_before_password(self):
        self.load('<h1>Check your email</h1><form><input name=code autocomplete=one-time-code></form>')
        source=MagicMock();source.poll_code.return_value='123456'
        self.assertEqual(auth._email_code_action(self.page,self.account,set(),source,self.cancel,time.monotonic()+8),'manual')
        source.poll_code.assert_not_called();self.assertEqual(self.page.locator('input').input_value(),'')
    def test_after_totp_additional_email_does_not_bounce_authenticator(self):
        self.load('<h1>Check your email</h1><form onsubmit="event.preventDefault();this.dataset.n=String(Number(this.dataset.n||0)+1)"><input name=code autocomplete=one-time-code></form><button onclick="this.dataset.clicked=1">Use authenticator app</button>')
        attempts={'password','totp'};source=MagicMock();source.poll_code.return_value='123456'
        self.assertEqual(self.step(attempts),'email_otp_required')
        self.assertEqual(auth._email_code_action(self.page,self.account,attempts,source,self.cancel,time.monotonic()+8),'submitted')
        for _ in range(10):
            self.assertEqual(self.step(attempts),'email_otp_required')
            self.assertEqual(auth._email_code_action(self.page,self.account,attempts,source,self.cancel,time.monotonic()+8),'waiting')
        source.poll_code.assert_called_once();self.assertEqual(self.page.locator('form').get_attribute('data-n'),'1')
        self.assertIsNone(self.page.locator('button').get_attribute('data-clicked'))
    def test_no_offered_alternative_retains_explicit_email_status(self):
        self.load('<h1>Check your email</h1><input name=code autocomplete=one-time-code>')
        self.assertEqual(self.step(set()),'email_otp_required')
    def test_challenge_never_clicks_password_or_any_otp(self):
        self.load('<title>Just a moment</title><h1>Verify you are human</h1><button onclick="this.dataset.clicked=1">Use password</button><input name=code autocomplete=one-time-code>')
        with self.assertRaises(auth.AuthorizationError) as cm:self.step(set())
        self.assertEqual(cm.exception.code,'browser_verification_required')
        self.assertIsNone(self.page.locator('button').get_attribute('data-clicked'))
    def test_wrong_password_stops_not_switch_to_email(self):
        self.load('<h1>Incorrect password</h1><button>Use password</button><input name=code autocomplete=one-time-code>')
        with self.assertRaises(auth.AuthorizationError) as cm:self.step({'password'})
        self.assertEqual(cm.exception.code,'invalid_password')
    def test_visible_auth_link_rejects_protocol_relative_foreign_destination(self):
        self.load('<h1>Check your email</h1><a href="//foreign.invalid/log-in/password">Use password</a>')
        self.assertFalse(auth._choose_password_option(self.page,set(),self.cancel))
    def test_web_password_email_field_not_refilled_after_submit(self):
        self.load('<h1>Welcome back</h1><form onsubmit="event.preventDefault();this.dataset.n=String(Number(this.dataset.n||0)+1)"><input type=text name=email oninput="this.dataset.n=String(Number(this.dataset.n||0)+1)"><input type=password><button>Continue</button></form>','https://auth.openai.com/log-in/password')
        attempts=set();evidence=web.SessionEvidence(self.account['email'])
        for _ in range(20):self.assertEqual(web._step(self.page,self.account,evidence,attempts,lambda *x:None,self.cancel,time.monotonic()+8),'waiting')
        self.assertEqual(self.page.locator('input[name=email]').get_attribute('data-n'),'1')
        self.assertEqual(self.page.locator('form').get_attribute('data-n'),'1')
    def test_same_origin_login_modal_prefers_password_before_email_send(self):
        self.load('<div role=dialog><h2>Log in</h2><form onsubmit="event.preventDefault();this.dataset.n=1"><input name=email><button>Continue</button></form><button onclick="this.dataset.n=1">Use password</button></div>','https://chatgpt.com/')
        attempts=set();evidence=web.SessionEvidence(self.account['email'])
        web._step(self.page,self.account,evidence,attempts,lambda *x:None,self.cancel,time.monotonic()+8)
        self.assertEqual(self.page.get_by_role('button',name='Use password').get_attribute('data-n'),'1')
        self.assertIsNone(self.page.locator('form').get_attribute('data-n'))

    def engine_flow(self, mandatory_email=False):
        created=[];outer=self;reports=[];order=[]
        class OwnedBrowser:
            def new_context(self):
                context=outer.browser.new_context();created.append(context)
                def serve(route):
                    url=route.request.url
                    if '/api/auth/session' in url:
                        route.fulfill(content_type='application/json',body=json.dumps({'user':{'email':outer.account['email'],'plan_type':'plus'}}));return
                    if '/password' in url:
                        order.append('password')
                        html='<h1>Welcome back</h1><form onsubmit="event.preventDefault();location.href=\'https://auth.openai.com/authenticator\'"><input type=password><button>Continue</button></form>'
                    elif '/authenticator' in url:
                        order.append('totp')
                        destination='https://auth.openai.com/additional-email' if mandatory_email else 'https://chatgpt.com/app'
                        html='<h1>Authenticator app</h1><form onsubmit="event.preventDefault();location.href=\''+destination+'\'"><input name=code autocomplete=one-time-code><button>Continue</button></form>'
                    elif '/additional-email' in url:
                        order.append('additional-email')
                        html='<h1>Check your email</h1><form onsubmit="event.preventDefault();location.href=\'https://chatgpt.com/app\'"><input name=code autocomplete=one-time-code><button>Continue</button></form><button>Use authenticator app</button>'
                    elif '/initial-email' in url:
                        order.append('initial-email')
                        html='<h1>检查你的收件箱</h1><input name=code autocomplete=one-time-code><button onclick="location.href=\'https://auth.openai.com/password\'">使用密码继续</button>'
                    elif '/app' in url:
                        html='<textarea></textarea><script>fetch("/api/auth/session")</script>'
                    else:
                        html='<button onclick="location.href=\'https://auth.openai.com/initial-email\'">Log in</button>'
                    route.fulfill(content_type='text/html; charset=utf-8',body=html)
                context.route('**/*',serve);return context
            def is_connected(self):return True
            def close(self):
                for context in created:context.close()
        source=MagicMock();source.poll_code.return_value='123456'
        factory=MagicMock();factory.__enter__.return_value.chromium.launch.return_value=OwnedBrowser()
        try:
            with patch('playwright.sync_api.sync_playwright',return_value=factory),patch('oauth_flow._prepare_mail_code_session',return_value=source),patch('oauth_flow._fresh_totp',return_value=('654321',1)):
                result=web.check_web_account(self.account,lambda *x:reports.append(x),self.cancel,background_window=False,timeout_seconds=16)
            return result,source,order,reports
        finally:
            for context in created:
                try:context.close()
                except Exception:pass

    def test_full_email_initial_prefers_password_then_totp_without_mail_poll(self):
        result,source,order,reports=self.engine_flow()
        self.assertEqual(result['status'],'login_success',(order,reports,result))
        self.assertTrue(result['identity_verified'])
        self.assertEqual(order,['initial-email','password','totp'])
        source.poll_code.assert_not_called()
        self.assertIn(('web_stage','password_choice'),reports)
        self.assertIn(('web_stage','password_submitted'),reports)
        self.assertIn(('web_stage','totp_submitted'),reports)

    def test_full_additional_email_after_password_totp_fetches_once_no_bounce(self):
        result,source,order,reports=self.engine_flow(mandatory_email=True)
        self.assertEqual(result['status'],'login_success',(order,reports,result))
        self.assertTrue(result['identity_verified'])
        self.assertEqual(order,['initial-email','password','totp','additional-email'])
        source.poll_code.assert_called_once()
        self.assertIn(('web_stage','email_code_submitted'),reports)

if __name__=='__main__':unittest.main()
