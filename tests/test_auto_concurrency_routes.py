"""Default automatic concurrency, hard20cap; no external login or real accounts."""
from pathlib import Path
import json,tempfile,threading,time,unittest
from app import create_app
from test_backend import fake_authorize

class TestCipher:
    def encrypt(self,value):return json.dumps(value).encode()
    def decrypt(self,value):return json.loads(value)

class AutoConcurrencyRouteTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.release=threading.Event();self.entered20=threading.Event();self.lock=threading.Lock()
        self.active=0;self.max_active=0;self.calls=[]
        def wait_work(account,cancel,kind):
            with self.lock:
                self.active+=1;self.max_active=max(self.active,self.max_active);self.calls.append((kind,account['id']))
                if self.active==20:self.entered20.set()
            try:
                end=time.monotonic()+8
                while not self.release.wait(.01) and not cancel.is_set() and time.monotonic()<end:pass
            finally:
                with self.lock:self.active-=1
        def authorize(account,on_status,cancel,**kw):
            wait_work(account,cancel,'oauth')
            return fake_authorize(account,on_status,cancel,**kw)
        def web(account,on_status,cancel,**kw):
            wait_work(account,cancel,'web')
            return {'status':'login_success','identity_verified':True,'checked_email':account['email'],'plan_type':'plus'}
        self.app=create_app(Path(self.tmp.name),cipher=TestCipher(),keys={'session_secret':'SYNTHETIC_SESSION'},authorizer=authorize,web_checker=web)
        self.client=self.app.test_client();self.store=self.app.extensions['account_store'];self.oauth=self.app.extensions['batch_manager'];self.web=self.app.extensions['web_check_manager']
        self.headers={'X-CSRF-Token':self.client.get('/api/state').json['csrf_token']}
    def tearDown(self):
        self.release.set();self.oauth.stop();self.web.stop();end=time.monotonic()+8
        while (self.oauth.snapshot()['running'] or self.web.snapshot()['running']) and time.monotonic()<end:time.sleep(.01)
        self.tmp.cleanup()
    def add(self,n,prefix='account'):
        values=[{'email':f'{prefix}{i}@example.test','password':'SYNTHETIC_PASSWORD','totp_secret':''} for i in range(n)]
        self.store.import_accounts(values)
        return [r for r in self.store.list_accounts() if r['email'].startswith(prefix)]
    def post(self,path,body):return self.client.post(path,json=body,headers=self.headers)
    def wait(self,manager):
        end=time.monotonic()+8
        while manager.snapshot()['running'] and time.monotonic()<end:time.sleep(.01)
        self.assertFalse(manager.snapshot()['running'])
    def account_snapshot(self):
        with self.store.connect() as db:return [tuple(r) for r in db.execute('SELECT * FROM accounts ORDER BY id')]
    def test_85_default_oauth_starts_real20_workers_and65_wait(self):
        self.add(85)
        response=self.post('/api/run',{})
        self.assertEqual(response.status_code,200,response.text)
        self.assertTrue(self.entered20.wait(3),'20syntheticauthorizers concurrently entered')
        state=self.client.get('/api/state').json
        self.assertEqual((state['workers'],state['active_count'],state['waiting_count'],state['task_total']),(20,20,65,85))
        self.assertEqual(state['worker_mode'],'auto');self.assertEqual(state['worker_limit'],20)
        self.assertEqual((response.json['workers'],response.json['count']),(20,85))
        self.assertEqual(self.max_active,20)
    def test_85_default_website_starts20_without_oauth_mutation(self):
        self.add(85);before=self.account_snapshot()
        response=self.post('/api/web/run',{})
        self.assertEqual(response.status_code,200,response.text)
        self.assertTrue(self.entered20.wait(3))
        state=self.client.get('/api/state').json
        q=state['web_queue'];self.assertEqual((q['workers'],q['active_count'],q['waiting_count']),(20,20,65))
        self.assertEqual(q['worker_mode'],'auto');self.assertEqual(q['worker_limit'],20)
        self.assertEqual(self.account_snapshot(),before)
    def test_last_manual1_does_not_reduce_new20_import_start(self):
        first=self.add(1,'first')[0]
        self.release.set();r=self.post('/api/run',{'ids':[first['id']],'workers':1})
        self.assertEqual(r.status_code,200);self.wait(self.oauth)
        self.release.clear();self.entered20.clear();self.calls.clear();self.max_active=0
        text='\n'.join(f'fresh{i}@example.test----SYNTHETIC_PASSWORD' for i in range(20))
        imported=self.post('/api/import',{'text':text}).json
        self.assertEqual(imported['imported'],20)
        r=self.post('/api/run',{'ids':imported['imported_ids'],'workers':'auto'})
        self.assertEqual(r.status_code,200,r.text);self.assertTrue(self.entered20.wait(3))
        self.assertEqual(self.oauth.snapshot()['workers'],20)
        self.assertEqual(self.oauth.snapshot()['task_total'],20)
        self.assertNotIn(first['id'],[ident for _,ident in self.calls])
    def test_selected2_automatic_uses2_not_entire105(self):
        rows=self.add(105)
        r=self.post('/api/run',{'ids':[rows[0]['id'],rows[1]['id']],'workers':'auto'})
        self.assertEqual(r.status_code,200,r.text)
        self.assertEqual((r.json['workers'],r.json['count']),(2,2))
        self.assertEqual(self.oauth.snapshot()['worker_mode'],'auto')
    def test_manual_over20_rejected_before_mutating_records(self):
        rows=self.add(3);before=self.account_snapshot()
        for path in ('/api/run','/api/web/run'):
            for workers in (0,21,50,True,'20','manual',-1):
                response=self.post(path,{'ids':[r['id'] for r in rows],'workers':workers})
                self.assertEqual(response.status_code,400,(path,workers,response.text))
                self.assertEqual(self.account_snapshot(),before)
        self.assertEqual(self.calls,[])
    def test_missing_and_null_workers_both_choose_auto(self):
        rows=self.add(8)
        response=self.post('/api/web/run',{'ids':[r['id'] for r in rows],'workers':None})
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json['workers'],8)
        self.assertEqual(self.web.snapshot()['worker_mode'],'auto')
    def test_manual_setting_keeps_user_intent(self):
        rows=self.add(8)
        response=self.post('/api/run',{'ids':[r['id'] for r in rows],'workers':2})
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json['workers'],2)
        self.assertEqual(self.oauth.snapshot()['worker_mode'],'manual')
    def test_default_counts_only_eligible_records(self):
        rows=self.add(5)
        self.store.save_tokens(rows[0]['id'],{'access_token':'SYNTHETIC','refresh_token':'SYNTHETIC'})
        self.store.update_status(rows[1]['id'],'failed','synthetic stop',error_code='account_deactivated')
        response=self.post('/api/run',{})
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual((response.json['count'],response.json['workers']),(3,3))
        self.assertEqual(self.oauth.snapshot()['worker_mode'],'auto')

if __name__=='__main__':unittest.main()
