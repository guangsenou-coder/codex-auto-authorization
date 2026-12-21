"""Synthetic HTTP contracts for independent ChatGPT website diagnostics."""
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest

from app import create_app
from security import DpapiCipher


class WebRoutesTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.calls = []
        self.release = threading.Event()
        self.entered = threading.Event()
        self.block = False
        def checker(account, callback, cancel, **options):
            self.calls.append(account['id'])
            self.entered.set()
            if self.block:
                while not self.release.wait(.01):
                    if cancel.is_set():
                        return {'status': 'cancelled'}
            return {'status': 'login_success', 'identity_verified': True,
                    'checked_email': account['email'], 'plan_type': 'plus',
                    'message': 'synthetic completed', 'access_token': 'MUST_NOT_LEAK'}
        self.app = create_app(Path(self.tmp.name), cipher=DpapiCipher(),
            keys={'session_secret': 'SYNTHETIC_SESSION'}, web_checker=checker)
        self.store = self.app.extensions['account_store']
        self.web = self.app.extensions['web_check_manager']
        self.client = self.app.test_client()
        state = self.client.get('/api/state').json
        self.headers = {'X-CSRF-Token': state['csrf_token']}
        self.store.import_accounts([{'email':'web1@example.test','password':'SYNTHETIC_PASSWORD','totp_secret':''},
                                    {'email':'web2@example.test','password':'SYNTHETIC_PASSWORD','totp_secret':''}])
        self.rows = self.store.list_accounts()

    def tearDown(self):
        self.release.set()
        self.web.stop()
        self.app.extensions['batch_manager'].stop()
        end = time.monotonic()+5
        while self.web.snapshot()['running'] and time.monotonic()<end:
            time.sleep(.01)
        self.tmp.cleanup()

    def post(self, path, body):
        return self.client.post(path,json=body,headers=self.headers)

    def wait(self):
        end=time.monotonic()+5
        while self.web.snapshot()['running'] and time.monotonic()<end:
            time.sleep(.01)
        self.assertFalse(self.web.snapshot()['running'])

    def test_web_result_separate_and_never_makes_oauth_exportable(self):
        before=self.store.list_accounts()
        r=self.post('/api/web/run',{'ids':[self.rows[0]['id']],'workers':2})
        self.assertEqual(r.status_code,200,r.text)
        self.wait()
        state=self.client.get('/api/state').json
        self.assertEqual(self.store.list_accounts(),before)
        self.assertEqual(state['summary']['success'],0)
        self.assertFalse(state['accounts'][0]['exportable'])
        self.assertEqual(state['web_checks'][self.rows[0]['id']]['status'],'login_success')
        for secret in ['SYNTHETIC_PASSWORD','MUST_NOT_LEAK','access_token','refresh_token']:
            self.assertNotIn(secret,json.dumps(state))

    def test_csrf_and_origins_preserved(self):
        self.assertEqual(self.client.post('/api/web/run',json={}).status_code,403)
        self.assertEqual(self.client.post('/api/web/stop',json={}).status_code,403)
        r=self.client.post('/api/web/run',json={},headers={**self.headers,'Origin':'https://foreign.invalid'})
        self.assertEqual(r.status_code,403)

    def test_empty_ids_is_not_all_accounts(self):
        r=self.post('/api/web/run',{'ids':[],'workers':2})
        self.assertEqual(r.status_code,400)
        self.assertEqual(self.calls,[])

    def test_invalid_workers_and_ids_do_not_launch(self):
        for body in [{'ids':[self.rows[0]['id']],'workers':0}, {'ids':[self.rows[0]['id']],'workers':51},
                     {'ids':[self.rows[0]['id']],'workers':True},{'ids':['missing'],'workers':2}]:
            self.assertEqual(self.post('/api/web/run',body).status_code,400)
        self.assertEqual(self.calls,[])

    def test_stop_and_double_start(self):
        self.block=True
        self.assertEqual(self.post('/api/web/run',{'ids':[self.rows[0]['id']],'workers':1}).status_code,200)
        self.assertTrue(self.entered.wait(2))
        self.assertEqual(self.post('/api/web/run',{'ids':[self.rows[1]['id']],'workers':1}).status_code,400)
        self.assertEqual(self.post('/api/web/stop',{}).status_code,200)
        self.wait()

    def test_oauth_overlap_and_delete_rejected_while_web_running(self):
        self.block=True
        self.assertEqual(self.post('/api/web/run',{'ids':[self.rows[0]['id']],'workers':1}).status_code,200)
        self.assertTrue(self.entered.wait(2))
        self.assertEqual(self.post('/api/run',{'ids':[self.rows[0]['id']],'workers':1}).status_code,400)
        self.assertEqual(self.post('/api/delete',{'ids':[self.rows[0]['id']]}).status_code,400)
        self.assertEqual(self.post('/api/account/update',{'id':self.rows[0]['id'],'password':'CHANGE'}).status_code,400)
        self.assertEqual(self.post('/api/stop',{}).status_code,200)
        self.wait()

if __name__=='__main__': unittest.main()
