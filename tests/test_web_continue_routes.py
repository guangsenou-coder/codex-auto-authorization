"""Visible website continuation HTTP: synthetic checker only, no real login."""
import tempfile,threading,time,unittest
from pathlib import Path
from app import create_app
from security import DpapiCipher
from test_backend import fake_authorize

class ContinueRoutesTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.entered=threading.Event();self.release=threading.Event();self.calls=[]
        def check(account,on_status,cancel,**options):
            self.calls.append(options)
            self.entered.set()
            on_status('web_manual','browser_verification_required')
            self.release.wait(3)
            controls=options.get('controls',{})
            value={'status':'login_success','identity_verified':True,'checked_email':account['email'],'plan_type':'plus'}
            cb=controls.get('on_terminal')
            if cb: cb(value)
            return value
        self.app=create_app(Path(self.tmp.name),cipher=DpapiCipher(),keys={'session_secret':'SYNTHETIC_SESSION'},web_checker=check,authorizer=fake_authorize)
        self.client=self.app.test_client();self.store=self.app.extensions['account_store'];self.web=self.app.extensions['web_check_manager']
        self.store.import_accounts([{'email':'continue@example.test','password':'SYNTHETIC_PASSWORD','totp_secret':''}])
        self.ident=self.store.list_accounts()[0]['id']
        self.headers={'X-CSRF-Token':self.client.get('/api/state').json['csrf_token']}
    def tearDown(self):
        self.release.set();self.web.stop();self.app.extensions['batch_manager'].stop()
        end=time.monotonic()+5
        while self.web.snapshot()['running'] and time.monotonic()<end:time.sleep(.01)
        self.tmp.cleanup()
    def post(self,path,body):return self.client.post(path,json=body,headers=self.headers)
    def test_open_is_real_visible_website_route_and_repeated_open_reuses(self):
        before=self.store.list_accounts()
        r=self.post('/api/web/open',{'id':self.ident})
        self.assertEqual(r.status_code,200,r.text)
        self.assertTrue(self.entered.wait(2))
        self.assertFalse(self.calls[0]['background_window'])
        self.assertTrue(self.calls[0]['manual_wait'])
        self.assertEqual(self.calls[0]['manual_timeout_seconds'],600)
        again=self.post('/api/web/open',{'id':self.ident})
        self.assertEqual(again.status_code,200,again.text)
        self.assertTrue(again.json['existing'])
        self.assertEqual(len(self.calls),1)
        state=self.client.get('/api/state').json
        self.assertTrue(state['web_checks'][self.ident]['window_open'])
        self.assertEqual(state['summary']['success'],0)
        self.assertEqual(self.store.list_accounts(),before)
        self.assertNotIn('SYNTHETIC_PASSWORD',state)
    def test_csrf_protects_open_show_close(self):
        for path in ['/api/web/open','/api/web/show','/api/web/close']:
            self.assertEqual(self.client.post(path,json={'id':self.ident}).status_code,403)
    def test_invalid_ids_do_not_open_anything(self):
        for value in [None,False,0,[],{},'missing']:
            self.assertEqual(self.post('/api/web/open',{'id':value}).status_code,400)
        self.assertEqual(self.calls,[])
    def test_show_close_existing_session(self):
        self.assertEqual(self.post('/api/web/open',{'id':self.ident}).status_code,200)
        self.assertTrue(self.entered.wait(2))
        self.assertEqual(self.post('/api/web/show',{'id':self.ident}).status_code,200)
        self.assertEqual(self.post('/api/web/close',{'id':self.ident}).status_code,200)
        self.release.set()
    def test_website_open_not_legacy_oauth_run(self):
        r=self.post('/api/web/open',{'id':self.ident})
        self.assertEqual(r.status_code,200,r.text)
        self.assertTrue(self.entered.wait(2))
        self.assertFalse(self.app.extensions['batch_manager'].snapshot()['running'])
        self.assertNotIn('tokens',self.calls[0])

if __name__=='__main__':unittest.main()
