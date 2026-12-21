"""Four-field import HTTP and export privacy, synthetic accounts only."""
import json
from pathlib import Path
import tempfile
import time
import unittest

from app import create_app
from security import DpapiCipher, safe_message
from test_backend import fake_authorize

SEED='JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
TOKEN='SYNTHETIC_MAILBOX_BEARER_0123456789_ABCD'
URL='https://hub.norelvia.com/mailcode/c/'+TOKEN
PASSWORD=' #PASSWORD!@with punctuation '

class FourFieldRouteTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.calls=[]
        def authorize(account,on_status,cancel,**options):
            self.calls.append({k:account.get(k) for k in ('email','password','totp_secret','mail_code_url')})
            return fake_authorize(account,on_status,cancel,**options)
        self.app=create_app(Path(self.tmp.name),cipher=DpapiCipher(),keys={'session_secret':'SYNTHETIC'},authorizer=authorize)
        self.client=self.app.test_client()
        self.store=self.app.extensions['account_store']
        self.manager=self.app.extensions['batch_manager']
        self.headers={'X-CSRF-Token':self.client.get('/api/state').json['csrf_token']}
    def tearDown(self):
        self.manager.stop()
        self.app.extensions['web_check_manager'].stop()
        end=time.monotonic()+5
        while self.manager.snapshot()['running'] and time.monotonic()<end: time.sleep(.01)
        self.tmp.cleanup()
    def post(self,path,value):return self.client.post(path,json=value,headers=self.headers)
    def record(self,i=0):return f'new{i}@example.test----{PASSWORD}----{SEED}----{URL}{i}'
    def assert_private(self,text):
        for private in (TOKEN,URL,PASSWORD,SEED): self.assertNotIn(private,text)
    def test_twenty_new_four_fields_preview_marks_without_bearer(self):
        text='\n'.join(self.record(i) for i in range(20))
        response=self.post('/api/import-preview',{'text':text})
        self.assertEqual(response.status_code,200)
        data=response.json
        self.assertEqual((data['new_count'],data['duplicates'],len(data['errors'])),(20,0,0))
        self.assertTrue(all(r.get('has_mail_code') is True for r in data['rows']))
        self.assert_private(response.text)
        self.assertEqual(self.store.list_accounts(),[])
    def test_import_then_process_delivers_encrypted_mail_link_and_export_excludes_it(self):
        data=self.post('/api/import',{'text':self.record()}).json
        self.assertEqual(data['imported'],1)
        ident=data['imported_ids'][0]
        self.assertEqual(self.store.private_account(ident)['mail_code_url'],URL+'0')
        self.assertNotIn(TOKEN.encode(),self.store.path.read_bytes())
        run=self.post('/api/run',{'ids':[ident],'workers':1,'mode':'background'})
        self.assertEqual(run.status_code,200,run.text)
        end=time.monotonic()+5
        while self.manager.snapshot()['running'] and time.monotonic()<end: time.sleep(.01)
        self.assertEqual(self.calls[0]['mail_code_url'],URL+'0')
        self.assertEqual(self.store.private_account(ident)['mail_code_url'],URL+'0')
        state=self.client.get('/api/state')
        self.assertTrue(state.json['accounts'][0]['has_mail_code'])
        self.assertTrue(state.json['accounts'][0]['exportable'])
        self.assert_private(state.text)
        export=self.client.get('/api/export?format=cockpit')
        self.assertEqual(export.status_code,200,export.text)
        self.assert_private(export.text)
    def test_old_85_plus_new_20_one_preview_no_lost_accounts(self):
        old='\n'.join(f'old{i}@example.test----OLD----{SEED}' for i in range(85))
        new='\n'.join(self.record(i) for i in range(20))
        data=self.post('/api/import-preview',{'text':old+'\n'+new}).json
        self.assertEqual((data['new_count'],len(data['errors'])),(105,0))
        self.assertEqual(sum(bool(r.get('has_mail_code')) for r in data['rows']),20)
    def test_safe_message_also_redacts_mailbox_path_token(self):
        for url in [URL,URL.replace('https://','https\\://')]:
            self.assertNotIn(TOKEN,safe_message('cannot fetch '+url))

if __name__=='__main__':unittest.main()
