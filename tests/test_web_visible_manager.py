"""Visible official-session continuation uses synthetic workers, never real login."""
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest

from store import AccountStore
from web_checks import WebCheckManager

class TestCipher:
    def encrypt(self, value): return json.dumps(value).encode()
    def decrypt(self, value): return json.loads(value)

def verified(account):
    return {'status':'login_success','identity_verified':True,
            'checked_email':account['email'],'plan_type':'plus'}

class VisibleWebManagerTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.store=AccountStore(Path(self.temp.name)/'accounts.sqlite3',TestCipher())
        self.store.import_accounts([{'email':'one@example.test','password':'PRIVATE_PASSWORD','totp_secret':'PRIVATE_SEED'},
                                   {'email':'two@example.test','password':'PRIVATE_PASSWORD','totp_secret':'PRIVATE_SEED'}])
        self.rows=self.store.list_accounts()
        self.managers=[]
    def tearDown(self):
        for m in self.managers: m.stop()
        end=time.monotonic()+4
        while any(m.snapshot()['running'] for m in self.managers) and time.monotonic()<end: time.sleep(.01)
        self.temp.cleanup()
    def manager(self, checker):
        m=WebCheckManager(self.store,checker=checker);self.managers.append(m);return m
    def wait(self,manager):
        end=time.monotonic()+4
        while manager.snapshot()['running'] and time.monotonic()<end:time.sleep(.01)
        self.assertFalse(manager.snapshot()['running'])
    def snapshot_accounts(self):
        with self.store.connect() as db:return [tuple(r) for r in db.execute('SELECT * FROM accounts ORDER BY id')]
    def test_visible_options_manual_state_reveal_reuses_window_and_close(self):
        entered=threading.Event();calls=[];saved={}
        def checker(account,status,cancel,**kw):
            calls.append(account['id']);saved.update(kw)
            status('web_stage','login_entry')
            status('web_manual','browser_verification_required')
            entered.set()
            while not cancel.is_set() and not kw['controls']['close_event'].wait(.01):pass
            return {'status':'browser_verification_required'}
        m=self.manager(checker);row=self.rows[0];before=self.snapshot_accounts()
        value=m.open_account(row['id'])
        self.assertEqual(value,{'opened':True,'existing':False,'account_id':row['id']})
        self.assertTrue(entered.wait(2))
        self.assertFalse(saved['background_window'])
        self.assertTrue(saved['manual_wait'])
        self.assertEqual(saved['manual_timeout_seconds'],600)
        self.assertEqual(saved['controls']['retain_seconds'],600)
        result=m.results()[row['id']]
        self.assertEqual(result['status'],'browser_verification_required')
        self.assertFalse(result['identity_verified']);self.assertTrue(result['window_open'])
        self.assertIn('窗口已打开',result['message'])
        self.assertEqual(m.snapshot()['mode'],'visible')
        self.assertEqual(m.snapshot()['visible_count'],1)
        again=m.open_account(row['id'])
        self.assertTrue(again['existing'])
        self.assertTrue(saved['controls']['show_event'].is_set())
        self.assertEqual(calls,[row['id']])
        with self.assertRaises(ValueError):m.open_account(self.rows[1]['id'])
        self.assertTrue(m.close_account(row['id']))
        self.wait(m)
        self.assertFalse(m.results()[row['id']]['window_open'])
        self.assertEqual(m.snapshot()['visible_count'],0)
        self.assertEqual(self.snapshot_accounts(),before)
    def test_terminal_success_published_before_window_closed_and_preserved_after_stop(self):
        published=threading.Event();saved={}
        def checker(account,status,cancel,**kw):
            saved.update(kw)
            status('web_stage','logged_in')
            kw['controls']['on_terminal'](verified(account))
            published.set()
            cancel.wait(3)
            return {'status':'cancelled'}
        m=self.manager(checker);row=self.rows[0]
        m.open_account(row['id']);self.assertTrue(published.wait(2))
        result=m.results()[row['id']]
        self.assertEqual(result['status'],'login_success');self.assertTrue(result['identity_verified'])
        self.assertEqual(result['plan_type'],'plus');self.assertTrue(result['window_open'])
        self.assertTrue(m.snapshot()['running']);self.assertEqual(m.snapshot()['task_finished'],0)
        m.stop();self.wait(m)
        result=m.results()[row['id']]
        self.assertEqual(result['status'],'login_success');self.assertFalse(result['window_open'])
        self.assertEqual(m.snapshot()['task_finished'],1)
    def test_unverified_terminal_callback_never_publishes_false_success(self):
        published=threading.Event()
        def checker(account,status,cancel,**kw):
            status('web_stage','login_entry')
            value={'status':'login_success','checked_email':account['email'],'plan_type':'plus',
                   'password':'PRIVATE_PASSWORD','message':'PRIVATE_SEED'}
            kw['controls']['on_terminal'](value);published.set();cancel.wait(3)
            return value
        m=self.manager(checker);row=self.rows[0]
        m.open_account(row['id']);self.assertTrue(published.wait(2))
        result=m.results()[row['id']]
        self.assertEqual(result['status'],'unrecognized');self.assertFalse(result['identity_verified'])
        self.assertEqual(result['plan_type'],'unknown')
        self.assertNotIn('PRIVATE_',json.dumps(result))
        m.stop();self.wait(m)
    def test_manual_clear_resumes_finite_progress(self):
        entered=threading.Event();gate=threading.Event()
        def checker(account,status,cancel,**kw):
            status('web_manual','email_otp_required')
            status('web_manual','')
            status('web_stage','password_submitted')
            entered.set();gate.wait(2)
            return {'status':'timeout'}
        m=self.manager(checker);row=self.rows[0]
        m.open_account(row['id']);self.assertTrue(entered.wait(2))
        result=m.results()[row['id']]
        self.assertEqual(result['status'],'running')
        self.assertEqual(result['stage'],'password_submitted')
        gate.set();self.wait(m)
        self.assertEqual(m.results()[row['id']]['status'],'timeout')
    def test_same_challenge_stage_never_clears_manual_wait_or_flickers(self):
        entered=threading.Event();gate=threading.Event()
        def checker(account,status,cancel,**kw):
            status('web_stage','browser_verification_required')
            status('web_manual','browser_verification_required')
            for _ in range(20):
                status('web_stage','browser_verification_required')
            entered.set();gate.wait(2)
            return {'status':'browser_verification_required'}
        m=self.manager(checker);row=self.rows[0]
        m.open_account(row['id']);self.assertTrue(entered.wait(2))
        result=m.results()[row['id']]
        self.assertEqual(result['status'],'browser_verification_required')
        self.assertIn('窗口已打开',result['message'])
        self.assertTrue(result['window_open'])
        self.assertFalse(result['identity_verified'])
        gate.set();self.wait(m)
    def test_background_stays_unmodified_and_visible_cannot_interrupt_it(self):
        entered=threading.Event();saved={}
        def checker(account,status,cancel,**kw):
            saved.update(kw);entered.set();cancel.wait(3);return {'status':'cancelled'}
        m=self.manager(checker);m.start([self.rows[0]['id']],workers=1)
        self.assertTrue(entered.wait(2));self.assertTrue(saved['background_window'])
        self.assertNotIn('manual_wait',saved);self.assertNotIn('controls',saved)
        self.assertEqual(m.snapshot()['mode'],'background');self.assertEqual(m.snapshot()['visible_count'],0)
        with self.assertRaises(ValueError):m.open_account(self.rows[0]['id'])
        self.assertFalse(m.show_account(self.rows[0]['id']))
        m.stop();self.wait(m)
    def test_invalid_visible_account_does_not_create_stale_registry(self):
        m=self.manager(lambda a,*args,**kw: verified(a))
        for ident in ('',None,3,'missing'):
            with self.assertRaises(ValueError):m.open_account(ident)
        self.assertFalse(m.snapshot()['running']);self.assertEqual(m.snapshot()['visible_count'],0)
        self.assertFalse(m.show_account('missing'));self.assertFalse(m.close_account('missing'))
        m.open_account(self.rows[0]['id']);self.wait(m)
        self.assertEqual(m.results()[self.rows[0]['id']]['status'],'login_success')
        self.assertFalse(m.results()[self.rows[0]['id']]['window_open'])

if __name__=='__main__':unittest.main()
