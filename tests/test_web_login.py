"""Synthetic official-origin fixtures only; no real accounts or live requests."""
import json
from pathlib import Path
import sys
import threading
import time
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import web_login as web
from playwright.sync_api import sync_playwright


class SessionEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.evidence = web.SessionEvidence('expected@example.test')

    def test_empty_and_guest_session_are_not_success(self):
        for payload in ({}, {'user': {}}, {'user': None}, {'user': {'name': 'Guest'}}, {'error':'not_authenticated','user':{'email':'expected@example.test'}}):
            self.assertFalse(self.evidence.observe_payload('https://chatgpt.com/api/auth/session', payload))
        self.assertFalse(self.evidence.email)

    def test_exact_target_session_identity_and_explicit_plus(self):
        self.assertTrue(self.evidence.observe_payload('https://chatgpt.com/api/auth/session', {'user':{'email':'EXPECTED@example.test','plan_type':'plus'},'accessToken':'SYNTHETIC_ONLY'}))
        self.assertEqual(self.evidence.email, 'expected@example.test')
        self.assertEqual(self.evidence.plan_type, 'plus')
        self.assertFalse(self.evidence.mismatch)
        self.assertNotIn('SYNTHETIC_ONLY', repr(vars(self.evidence)))

    def test_identity_mismatch_is_not_success(self):
        self.evidence.observe_payload('https://chatgpt.com/api/auth/session', {'user':{'email':'other@example.test'}})
        self.assertTrue(self.evidence.mismatch)

    def test_expired_or_invalid_session_ignored(self):
        for expires in ('2020-01-01T00:00:00Z','garbage','2030-01-01'):
            self.assertFalse(self.evidence.observe_payload('https://chatgpt.com/api/auth/session', {'user':{'email':'expected@example.test'},'expires':expires}))

    def test_nonofficial_urls_ports_credentials_status_and_path_ignored(self):
        payload={'user':{'email':'expected@example.test'}}
        for url in ('http://chatgpt.com/api/auth/session','https://chatgpt.com.evil.test/api/auth/session','https://evil.test/api/auth/session','https://chatgpt.com:444/api/auth/session','https://user@chatgpt.com/api/auth/session','https://chatgpt.com/help'):
            self.assertFalse(self.evidence.observe_payload(url,payload),url)
        self.assertFalse(self.evidence.observe_payload('https://chatgpt.com/api/auth/session',payload,401))
        self.assertFalse(self.evidence.email)

    def test_no_inference_from_marketing_or_ambiguous_plan(self):
        for payload in ({'plan_type':'pro'}, {'plan_type':'plus','planType':'free'}, {'marketing':'Get Plus'}, {'plan_type':'unknown'}):
            self.assertEqual(web._explicit_plan(payload),'unknown')
        self.assertEqual(web._explicit_plan({'plan_type':'free'}),'free')

    def test_me_payload_identity_and_free(self):
        self.assertTrue(self.evidence.observe_payload('https://chatgpt.com/backend-api/me',{'email':'expected@example.test','plan_type':'free'}))
        self.assertEqual(self.evidence.plan_type,'free')

    def test_account_plan_requires_matching_email(self):
        self.assertFalse(self.evidence.observe_payload('https://chatgpt.com/backend-api/accounts/check/v1',{'accounts':{'one':{'account':{'plan_type':'plus'}}}}))
        self.evidence.observe_payload('https://chatgpt.com/api/auth/session',{'user':{'email':'expected@example.test'}})
        self.assertFalse(self.evidence.observe_payload('https://chatgpt.com/backend-api/accounts/check/v1',{'accounts':{'one':{'email':'other@example.test','account':{'plan_type':'plus'}}}}))
        self.assertTrue(self.evidence.observe_payload('https://chatgpt.com/backend-api/accounts/check/v1',{'accounts':{'one':{'email':'expected@example.test','account':{'plan_type':'plus'}}}}))
        self.assertEqual(self.evidence.plan_type,'plus')

    def test_sole_account_plan_allowed_only_after_verified_session(self):
        self.evidence.observe_payload('https://chatgpt.com/api/auth/session',{'user':{'email':'expected@example.test'}})
        self.assertTrue(self.evidence.observe_payload('https://chatgpt.com/backend-api/accounts/check/v1',{'accounts':{'one':{'account':{'plan_type':'plus'}}}}))
        self.assertEqual(self.evidence.plan_type,'plus')
        self.evidence.plan_type='unknown'
        self.assertFalse(self.evidence.observe_payload('https://chatgpt.com/backend-api/accounts/check/v1',{'accounts':{'one':{'account':{'plan_type':'plus'}},'two':{'account':{'plan_type':'free'}}}}))
        self.assertEqual(self.evidence.plan_type,'unknown')

    def test_account_response_can_precede_identity_without_premature_plan(self):
        self.assertFalse(self.evidence.observe_payload('https://chatgpt.com/backend-api/accounts/check/v1',{'accounts':{'one':{'account':{'plan_type':'plus'}}}}))
        self.assertEqual(self.evidence.plan_type,'unknown')
        self.evidence.observe_payload('https://chatgpt.com/api/auth/session',{'user':{'email':'expected@example.test'}})
        self.assertEqual(self.evidence.plan_type,'plus')

    def test_response_only_json_fetch_and_xhr(self):
        response=MagicMock(status=200,url='https://chatgpt.com/api/auth/session',headers={'content-type':'application/json'})
        response.json.return_value={'user':{'email':'expected@example.test'}}
        response.request.resource_type='image'
        self.evidence.observe_response(response)
        response.json.assert_not_called()
        response.request.resource_type='fetch'
        self.evidence.observe_response(response)
        self.assertEqual(self.evidence.email,'expected@example.test')

    def test_cancelled_before_launch(self):
        cancel=threading.Event();cancel.set()
        with patch('playwright.sync_api.sync_playwright') as launch:
            result=web.check_web_account({'email':'expected@example.test','password':'SYNTHETIC_ONLY'},lambda *x:None,cancel)
        self.assertEqual(result['status'],'cancelled');launch.assert_not_called()

    def test_invalid_timeout_and_browser_are_not_real_attempts(self):
        account={'email':'expected@example.test','password':'SYNTHETIC_ONLY'}
        for kwargs in ({'timeout_seconds':False},{'timeout_seconds':901},{'browser_channel':'unknown'}):
            self.assertEqual(web.check_web_account(account,lambda *x:None,threading.Event(),**kwargs)['status'],'unrecognized')

    def test_result_contract_does_not_expose_tokens_or_private_message(self):
        result=web._result('login_success','expected@example.test','plus',True)
        self.assertEqual(set(result),{'status','message','plan_type','identity_verified','checked_email'})
        self.assertTrue(result['identity_verified']);self.assertEqual(result['plan_type'],'plus')
        self.assertEqual(web._result('unexpected secret','expected@example.test')['status'],'unrecognized')


class WebDOMTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw=sync_playwright().start()
        cls.browser=cls.pw.chromium.launch(channel='chrome',headless=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close();cls.pw.stop()

    def setUp(self):
        self.context=self.browser.new_context()
        self.html=''
        self.context.route('**/*',lambda route:route.fulfill(status=200,content_type='text/html; charset=utf-8',body=self.html))
        self.page=self.context.new_page()
        self.cancel=threading.Event()
        self.account={'email':'expected@example.test','password':'SYNTHETIC_ONLY','totp_secret':'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'}
        self.evidence=web.SessionEvidence(self.account['email'])

    def tearDown(self):self.context.close()

    def load(self,html,url='https://chatgpt.com/'):
        self.html=html;self.page.goto(url,wait_until='domcontentloaded')

    def step(self,attempts=None):
        return web._step(self.page,self.account,self.evidence,attempts if attempts is not None else set(),lambda *x:None,self.cancel,time.monotonic()+10)

    def test_composer_alone_is_not_login_success(self):
        self.load('<textarea placeholder="Ask anything"></textarea><button>Send</button>')
        self.assertEqual(self.step(),'waiting')

    def test_exact_session_is_success_but_other_email_is_mismatch(self):
        self.load('<textarea></textarea>')
        self.evidence.observe_payload('https://chatgpt.com/api/auth/session',{'user':{'email':'expected@example.test'}})
        self.assertEqual(self.step(),'login_success')
        self.evidence.observe_payload('https://chatgpt.com/api/auth/session',{'user':{'email':'other@example.test'}})
        self.assertEqual(self.step(),'identity_mismatch')

    def test_foreign_origin_never_fills_or_uses_session(self):
        self.load('<input type=password><input type=email>','https://example.test/')
        self.evidence.observe_payload('https://chatgpt.com/api/auth/session',{'user':{'email':'expected@example.test'}})
        with patch('oauth_flow._automate_step') as automate:
            self.assertEqual(self.step(),'unrecognized');automate.assert_not_called()
        self.assertEqual(self.page.locator('input[type=password]').input_value(),'')

    def test_official_website_login_button_clicks_without_secret_url(self):
        self.load('<button onclick="this.textContent=\'Clicked\'">Log in</button>')
        self.assertEqual(self.step(),'waiting')
        self.assertEqual(self.page.get_by_role('button').inner_text(),'Clicked')

    def test_regular_password_fill_occurs_only_on_auth_origin(self):
        self.load('<form onsubmit="event.preventDefault()"><input type=email><input type=password></form>','https://auth.openai.com/log-in/password')
        self.assertEqual(self.step(),'waiting')
        self.assertEqual(self.page.locator('input[type=password]').input_value(),'SYNTHETIC_ONLY')
        self.assertEqual(self.page.locator('input[type=email]').input_value(),'expected@example.test')

    def test_email_challenge_never_uses_totp(self):
        self.load('<h1>Check your inbox</h1><input name=code autocomplete=one-time-code>','https://auth.openai.com/email-verification')
        with patch('oauth_flow._fresh_totp') as fresh:
            self.assertEqual(self.step(),'email_otp_required');fresh.assert_not_called()

    def test_browser_challenge_not_deactivated(self):
        self.load('<title>Just a moment</title><p>Checking your browser</p>')
        self.assertEqual(self.step(),'browser_verification_required')

    def test_explicit_deactivation_classified(self):
        self.load('<h1>Account has been deactivated</h1>','https://auth.openai.com/error')
        self.assertEqual(self.step(),'account_deactivated')

    def test_network_text_and_conversation_mentions_are_not_deactivation(self):
        self.load('<h1>Something went wrong</h1><div>network timeout</div>','https://auth.openai.com/error')
        self.assertEqual(self.step(),'waiting')
        self.load('<div class=conversation>account has been deactivated</div><textarea></textarea>')
        self.assertEqual(self.step(),'waiting')

    def test_visible_account_menu_email_is_identity_evidence(self):
        self.load('<div role=menu><div>expected@example.test</div><div>ChatGPT Plus</div></div>')
        self.assertEqual(self.step(),'login_success')
        self.assertEqual(self.evidence.plan_type,'plus')

    def test_upgrade_plus_marketing_not_plan_evidence(self):
        self.load('<div role=menu>expected@example.test\nUpgrade to Plus</div>')
        self.assertEqual(self.step(),'login_success')
        self.assertEqual(self.evidence.plan_type,'unknown')

    def test_codex_grant_never_clicked(self):
        self.load('<h1>Codex</h1><p>will share your account</p><button onclick="this.textContent=\'clicked\'">Continue</button>','https://auth.openai.com/consent?client_id='+web.auth.CLIENT_ID)
        self.assertEqual(self.step(),'unrecognized')
        self.assertEqual(self.page.get_by_role('button').inner_text(),'Continue')

    def test_cancellation_before_credentials(self):
        self.load('<input type=password>','https://auth.openai.com/log-in/password')
        self.cancel.set()
        with self.assertRaises(web.auth.AuthorizationError):self.step()
        self.assertEqual(self.page.locator('input').input_value(),'')

    def test_full_engine_uses_website_and_verifies_observed_session(self):
        requests=[]
        created=[]
        outer=self
        class OwnedBrowser:
            def new_context(self):
                context=outer.browser.new_context();created.append(context)
                def serve(route):
                    url=route.request.url;requests.append(url)
                    if '/api/auth/session' in url:
                        route.fulfill(content_type='application/json',body=json.dumps({'user':{'email':'expected@example.test','plan_type':'plus'}}));return
                    if 'auth.openai.com' in url:
                        html='<form onsubmit="event.preventDefault();location.href=\'https://chatgpt.com/app\'"><input type=email><input type=password><button>Continue</button></form>'
                    elif '/app' in url:
                        html='<textarea></textarea><script>fetch("/api/auth/session")</script>'
                    else:
                        html='<button onclick="location.href=\'https://auth.openai.com/log-in/password\'">Log in</button>'
                    route.fulfill(content_type='text/html; charset=utf-8',body=html)
                context.route('**/*',serve);return context
            def is_connected(self):return True
            def close(self):
                for context in created:context.close()
        owner=OwnedBrowser();factory=MagicMock();factory.__enter__.return_value.chromium.launch.return_value=owner
        terminal=[]
        with patch('playwright.sync_api.sync_playwright',return_value=factory):
            result=web.check_web_account(self.account,lambda *x:None,self.cancel,background_window=False,
                timeout_seconds=8,controls={'on_terminal':terminal.append})
        self.assertEqual(result['status'],'login_success',requests)
        self.assertEqual(result['plan_type'],'plus');self.assertTrue(result['identity_verified'])
        self.assertEqual(terminal,[result])
        self.assertEqual(requests[0],web.CHATGPT_URL)
        self.assertFalse(any('/oauth/authorize' in url or '127.0.0.1:1455' in url for url in requests))


if __name__=='__main__':unittest.main()

class TimeoutRecoveryTests(WebDOMTests):
    def test_same_origin_explicit_email_dialog_is_filled_and_submitted(self):
        self.load('<div role=dialog><h2>Log in or sign up</h2><form onsubmit="event.preventDefault();this.dataset.submitted=1"><input type=text name=email><button>Continue</button></form></div>')
        reports=[]
        attempts=set()
        action=web._step(self.page,self.account,self.evidence,attempts,lambda *x:reports.append(x),self.cancel,time.monotonic()+5)
        self.assertEqual(action,'waiting')
        self.assertEqual(self.page.locator('input').input_value(),self.account['email'])
        self.assertEqual(self.page.locator('form').get_attribute('data-submitted'),'1')
        self.assertIn(('web_stage','email_entry'),reports)
        self.assertIn(('web_stage','email_submitted'),reports)
        self.assertIn('web_email_submitted',attempts)

    def test_nonlogin_dialog_never_receives_email(self):
        self.load('<div role=dialog><h2>Send feedback</h2><input type=email name=email><button>Continue</button></div>')
        self.assertEqual(self.step(),'waiting')
        self.assertEqual(self.page.locator('input').input_value(),'')

    def test_same_origin_password_never_filled(self):
        self.load('<div role=dialog><h2>Log in</h2><input type=password><button>Continue</button></div>')
        self.assertEqual(self.step(),'waiting')
        self.assertEqual(self.page.locator('input').input_value(),'')

    def test_login_panel_without_dialog_role_requires_heading_and_no_composer(self):
        self.load('<h1>Welcome back</h1><form onsubmit="event.preventDefault();this.dataset.submitted=1"><input type=text name=email><button>Continue</button></form>')
        self.assertEqual(self.step(),'waiting')
        self.assertEqual(self.page.locator('input').input_value(),self.account['email'])
        self.load('<h1>Log in</h1><input type=text name=email><button>Continue</button><textarea placeholder="Ask anything"></textarea>')
        self.assertEqual(self.step(),'waiting')
        self.assertEqual(self.page.locator('input').input_value(),'')

    def test_auth_text_email_schema_is_filled(self):
        self.load('<form onsubmit="event.preventDefault();this.dataset.submitted=1"><input type=text name=email autocomplete=email><button>Continue</button></form>','https://auth.openai.com/log-in')
        self.assertEqual(self.step(),'waiting')
        self.assertEqual(self.page.locator('input').input_value(),self.account['email'])
        self.assertEqual(self.page.locator('form').get_attribute('data-submitted'),'1')

    def test_combined_and_localized_login_controls(self):
        for name in ('Log in or sign up','登录或注册','登入或註冊','Sign in or create an account'):
            self.load(f'<button onclick="this.dataset.clicked=1">{name}</button>')
            self.assertEqual(self.step(),'waiting')
            self.assertEqual(self.page.locator('button').get_attribute('data-clicked'),'1',name)

    def test_transient_failed_click_is_bounded_and_not_marked_success(self):
        page=MagicMock();item=MagicMock();item.is_visible.return_value=True;item.is_enabled.return_value=True
        page.get_by_role.return_value.all.return_value=[item]
        item.click.side_effect=[RuntimeError('synthetic overlay'),None]
        attempts=set()
        with patch('web_login.time.monotonic',side_effect=[100,103,103]):
            with self.assertRaises(RuntimeError):web._click_web_login(page,attempts)
            self.assertNotIn('web_login_clicked',attempts)
            self.assertTrue(web._click_web_login(page,attempts))
        self.assertIn('web_login_clicked',attempts)
        self.assertEqual(item.click.call_count,2)

    def _engine_route_fixture(self, mode):
        requests=[];created=[];reports=[];outer=self
        class OwnedBrowser:
            def new_context(self):
                context=outer.browser.new_context();created.append(context)
                def serve(route):
                    url=route.request.url;requests.append(url)
                    if '/api/auth/session' in url:
                        route.fulfill(content_type='application/json',body=json.dumps({'user':{'email':'expected@example.test','plan_type':'plus'}}));return
                    if 'auth.openai.com' in url:
                        html='<form onsubmit="event.preventDefault();location.href=\'https://chatgpt.com/app\'"><input type=email><input type=password><button>Continue</button></form>'
                    elif '/app' in url:
                        html='<textarea></textarea><script>fetch("/api/auth/session")</script>'
                    elif mode=='popup':
                        html='<button onclick="window.open(\'https://auth.openai.com/log-in/password\')">Log in or sign up</button>'
                    else:
                        html='<button onclick="document.querySelector(\'[role=dialog]\').hidden=false">登录或注册</button><div role=dialog hidden><h2>登录或注册</h2><form onsubmit="event.preventDefault();location.href=\'https://auth.openai.com/log-in/password\'"><input type=text name=email autocomplete=email><button>继续</button></form></div>'
                    route.fulfill(content_type='text/html; charset=utf-8',body=html)
                context.route('**/*',serve);return context
            def is_connected(self):return True
            def close(self):
                for context in created:context.close()
        factory=MagicMock();factory.__enter__.return_value.chromium.launch.return_value=OwnedBrowser()
        with patch('playwright.sync_api.sync_playwright',return_value=factory):
            result=web.check_web_account(self.account,lambda *x:reports.append(x),self.cancel,background_window=False,timeout_seconds=12)
        return result,requests,reports

    def test_full_homepage_modal_then_auth_then_session(self):
        result,requests,reports=self._engine_route_fixture('modal')
        self.assertEqual(result['status'],'login_success',(requests,reports))
        self.assertEqual(result['plan_type'],'plus')
        for key in ('homepage','login_entry','email_entry','email_submitted','password_submitted','logged_in'):
            self.assertIn(('web_stage',key),reports)
        self.assertEqual(result['diagnostic_stage'],'logged_in')

    def test_full_popup_auth_is_followed_and_session_observed(self):
        result,requests,reports=self._engine_route_fixture('popup')
        self.assertEqual(result['status'],'login_success',requests)
        self.assertTrue(result['identity_verified'])
        self.assertEqual(result['plan_type'],'plus')
        self.assertTrue(any('auth.openai.com' in u for u in requests))

    def test_repeated_dom_exceptions_exit_without_full_timeout(self):
        original_step=web._step
        with patch('web_login._step',side_effect=RuntimeError('SYNTHETIC_PRIVATE_URL_NOT_LEAKED')):
            started=time.monotonic()
            result,requests,reports=self._engine_route_fixture('modal')
        self.assertEqual(result['status'],'unrecognized')
        self.assertLess(time.monotonic()-started,6)
        self.assertNotIn('SYNTHETIC_PRIVATE',json.dumps(result))
