"""Visible official-window continuation; all pages/accounts are synthetic."""
import json
import threading
import time
import unittest
from unittest.mock import MagicMock, patch

from playwright.sync_api import sync_playwright
import web_login as web


class VisibleContinuationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw=sync_playwright().start()
        cls.browser=cls.pw.chromium.launch(channel='chrome',headless=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close();cls.pw.stop()

    def setUp(self):
        self.account={'email':'expected@example.test','password':'SYNTHETIC_PASSWORD',
                      'totp_secret':'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'}
        self.cancel=threading.Event()
        self.created=[];self.reports=[];self.requests=[];self.launch_options=[]
        self.pages=[]

    def tearDown(self):
        for context in self.created:
            try:context.close()
            except Exception:pass

    def run_engine(self, mode='challenge_then_success', **kwargs):
        outer=self
        class OwnedBrowser:
            def new_context(self):
                context=outer.browser.new_context();outer.created.append(context)
                context.on('page',lambda p:outer.pages.append(p))
                def serve(route):
                    url=route.request.url;outer.requests.append(url)
                    if '/api/auth/session' in url:
                        body={'user':{'email':'expected@example.test','plan_type':'plus'}}
                        route.fulfill(content_type='application/json',body=json.dumps(body));return
                    if 'auth.openai.com' in url:
                        if mode == 'email_auto' and '/log-in/password' in url:
                            html='<h1>Enter your password</h1><form onsubmit="event.preventDefault();location.href=\'https://auth.openai.com/email-verification\'"><input type=password><button>Continue</button></form>'
                        elif mode in ('email','email_auto'):
                            submit="event.preventDefault();location.href='https://chatgpt.com/app'" if mode=='email_auto' else 'event.preventDefault()'
                            html=f'<h1>Check your email</h1><form onsubmit="{submit}"><input name=code autocomplete=one-time-code><button>Continue</button></form>'
                        elif mode=='sms':
                            html='<h1>Check your phone</h1><p>Enter the SMS code</p><form onsubmit="event.preventDefault()"><input name=code autocomplete=one-time-code><button>Continue</button></form>'
                        else:
                            html='<h1>Welcome back</h1><form onsubmit="event.preventDefault();location.href=\'https://chatgpt.com/app\'"><input type=email><input type=password><button>Continue</button></form>'
                    elif '/app' in url:
                        html='<textarea></textarea><script>fetch("/api/auth/session")</script>'
                    elif mode in ('email','email_auto','sms'):
                        destination='https://auth.openai.com/log-in/password' if mode == 'email_auto' else 'https://auth.openai.com/email-verification'
                        html='<button onclick="location.href=\''+destination+'\'">Log in</button>'
                    elif mode=='immediate_success':
                        html='<textarea></textarea><script>fetch("/api/auth/session")</script>'
                    else:
                        html='<title>Just a moment</title><h1>Verify you are human</h1>'
                        if mode=='challenge_then_success':
                            # The fixture simulates a user completing the
                            # external challenge. Engine never clicks it.
                            html+='<script>setTimeout(()=>location.href="https://auth.openai.com/log-in/password",2200)</script>'
                    route.fulfill(content_type='text/html; charset=utf-8',body=html)
                context.route('**/*',serve)
                return context
            def is_connected(self):return True
            def close(self):
                for context in outer.created:
                    try:context.close()
                    except Exception:pass
        factory=MagicMock()
        def launch(**options):outer.launch_options.append(options);return OwnedBrowser()
        factory.__enter__.return_value.chromium.launch.side_effect=launch
        options={'background_window':False,'manual_wait':True,'manual_timeout_seconds':7,'timeout_seconds':4}
        options.update(kwargs)
        cancel_on_manual=options.pop('cancel_on_manual',False)
        def status(status,key=''):
            self.reports.append((status,key))
            if cancel_on_manual and status=='web_manual':self.cancel.set()
        with patch('playwright.sync_api.sync_playwright',return_value=factory):
            return web.check_web_account(self.account,status,self.cancel,**options)

    def test_same_visible_window_continues_after_user_challenge_and_verifies_email(self):
        terminal=[]
        result=self.run_engine(controls={'on_terminal':terminal.append})
        self.assertEqual(result['status'],'login_success',self.reports)
        self.assertTrue(result['identity_verified'])
        self.assertEqual(result['checked_email'],self.account['email'])
        self.assertEqual(result['plan_type'],'plus')
        self.assertEqual(len(self.created),1,'do not discard and relaunch a new session after challenge')
        self.assertIn(('web_manual','browser_verification_required'),self.reports)
        self.assertEqual(sum(x==('web_manual','browser_verification_required') for x in self.reports),1)
        self.assertIn(('web_manual',''),self.reports)
        self.assertEqual(terminal,[result])
        self.assertFalse(self.launch_options[0]['headless'])
        self.assertFalse(any('--window-position' in arg for arg in self.launch_options[0]['args']))
        self.assertTrue(any('/log-in/password' in u for u in self.requests))
        self.assertTrue(any('/api/auth/session' in u for u in self.requests))

    def test_stable_challenge_expires_as_challenge_not_timeout_or_success(self):
        result=self.run_engine('challenge',manual_timeout_seconds=2.5)
        self.assertEqual(result['status'],'browser_verification_required')
        self.assertFalse(result['identity_verified'])
        self.assertEqual(sum(x==('web_manual','browser_verification_required') for x in self.reports),1)

    def test_background_default_still_returns_challenge_and_closes(self):
        result=self.run_engine('challenge',manual_wait=False,timeout_seconds=4)
        self.assertEqual(result['status'],'browser_verification_required')
        self.assertFalse(any(s=='web_manual' for s,k in self.reports))

    def test_email_manual_wait_never_fills_authenticator_code(self):
        captured=[]
        def terminal(result):
            captured.append(self.pages[-1].locator('input[name=code]').input_value())
        with patch('oauth_flow._fresh_totp') as fresh:
            result=self.run_engine('email',manual_timeout_seconds=2.5,controls={'on_terminal':terminal})
            fresh.assert_not_called()
        self.assertEqual(result['status'],'email_otp_required')
        self.assertEqual(captured,[''])
        self.assertIn(('web_manual','email_otp_required'),self.reports)
        self.assertFalse(result['identity_verified'])

    def test_visible_mode_automatic_mail_source_is_used_once_then_verified(self):
        source=MagicMock();source.poll_code.return_value='012345'
        with patch('oauth_flow._prepare_mail_code_session',return_value=source),patch('oauth_flow._fresh_totp') as totp:
            result=self.run_engine('email_auto')
            totp.assert_not_called()
        self.assertEqual(result['status'],'login_success')
        self.assertTrue(result['identity_verified'])
        self.assertIn(('web_stage','email_code_submitted'),self.reports)
        source.poll_code.assert_called_once();source.close.assert_called_once()

    def test_cancel_during_manual_wait_preserves_observed_challenge(self):
        result=self.run_engine('challenge',cancel_on_manual=True)
        self.assertEqual(result['status'],'browser_verification_required')
        self.assertFalse(result['identity_verified'])

    def test_sms_stable_manual_page_remains_open_without_submitting_totp(self):
        captured=[]
        def terminal(result):captured.append(self.pages[-1].locator('input[name=code]').input_value())
        with patch('oauth_flow._fresh_totp') as fresh:
            result=self.run_engine('sms',manual_timeout_seconds=3.5,controls={'on_terminal':terminal})
            fresh.assert_not_called()
        self.assertEqual(result['status'],'sms_otp_required')
        self.assertIn(('web_manual','sms_otp_required'),self.reports)
        self.assertEqual(captured,[''])

    def test_close_event_before_success_returns_cancelled(self):
        close=threading.Event();close.set()
        result=self.run_engine('challenge',controls={'close_event':close})
        self.assertEqual(result['status'],'cancelled')

    def test_user_closes_verified_window_retention_preserves_success(self):
        terminal=[]
        def completed(result):
            terminal.append(result)
            self.pages[-1].close()
        result=self.run_engine('immediate_success',controls={'on_terminal':completed,'retain_seconds':600})
        self.assertEqual(result['status'],'login_success')
        self.assertTrue(result['identity_verified'])
        self.assertEqual(terminal,[result])

    def test_playwright_target_closed_during_retention_preserves_success(self):
        result={'status':'login_success','identity_verified':True}
        page=MagicMock();page.is_closed.return_value=False;page.wait_for_timeout.side_effect=RuntimeError('synthetic target closed')
        browser=MagicMock();browser.is_connected.return_value=True
        called=[]
        self.assertIsNone(web._retain_if_requested(page,browser,result,
            {'retain_seconds':600,'on_terminal':called.append},self.cancel,None))
        self.assertEqual(called,[result])

    def test_show_event_selects_existing_visible_page_on_owner_thread(self):
        show=threading.Event();show.set()
        page=MagicMock();page.is_closed.return_value=False
        self.assertIsNone(web._process_controls({'show_event':show},None,page))
        page.bring_to_front.assert_called_once_with()
        self.assertFalse(show.is_set())

    def test_cancel_after_verified_result_does_not_erase_login_proof(self):
        terminal=[]
        def completed(result):terminal.append(result);self.cancel.set()
        result=self.run_engine('immediate_success',controls={'on_terminal':completed,'retain_seconds':600})
        self.assertEqual(result['status'],'login_success')
        self.assertTrue(result['identity_verified'])
        self.assertEqual(terminal,[result])

    def test_terminal_callback_exception_does_not_erase_verified_login(self):
        def completed(result):raise RuntimeError('synthetic manager storage error')
        result=self.run_engine('immediate_success',controls={'on_terminal':completed})
        self.assertEqual(result['status'],'login_success')
        self.assertTrue(result['identity_verified'])

    def test_hidden_manual_and_invalid_wait_budget_rejected_without_launch(self):
        with patch('playwright.sync_api.sync_playwright') as launch:
            for kwargs in ({'manual_wait':True,'background_window':True},
                           {'manual_wait':True,'background_window':False,'manual_timeout_seconds':True},
                           {'manual_wait':True,'background_window':False,'manual_timeout_seconds':901}):
                result=web.check_web_account(self.account,lambda *x:None,self.cancel,**kwargs)
                self.assertEqual(result['status'],'unrecognized')
            launch.assert_not_called()

if __name__=='__main__':unittest.main()
