"""Four-field imports and private mailbox links; only synthetic accounts/URLs."""
import csv
import io
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from security import DpapiCipher
from store import AccountStore, parse_accounts
from account_import import extract_import_text

SEED='JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
URL='https://hub.norelvia.com/mailcode/c/SYNTHETIC_PRIVATE_MAIL_TOKEN_123456789'
PASSWORD=' #Synthetic!comma, spaces @ pwd '


def row(email='one@example.test', url=URL):
    return f'{email}----{PASSWORD}----{SEED}----{url}'


class FourFieldImportTests(unittest.TestCase):
    def test_legacy_outputs_unchanged(self):
        records,errors=parse_accounts('old@example.test----p\nold2@example.test----p2----'+SEED)
        self.assertEqual(errors,[])
        self.assertEqual(records,[{'email':'old@example.test','password':'p','totp_secret':''},
                                 {'email':'old2@example.test','password':'p2','totp_secret':SEED}])

    def test_four_fields_and_escaped_https_are_normalized_without_password_changes(self):
        for url in (URL,URL.replace('https:',r'https\:')):
            records,errors=parse_accounts(row(url=url))
            self.assertEqual(errors,[])
            self.assertEqual(records[0]['mail_code_url'],URL)
            self.assertEqual(records[0]['password'],PASSWORD)
            self.assertEqual(records[0]['totp_secret'],SEED)

    def test_four_csv_tab_and_json_aliases(self):
        out=io.StringIO();csv.writer(out).writerow(['one@example.test',PASSWORD,SEED,URL])
        values=[out.getvalue(),'\t'.join(['one@example.test',PASSWORD,SEED,URL])]
        for key in ('mail_code_url','mailbox_url','mail_url'):
            values.append(json.dumps([{'email':'one@example.test','password':PASSWORD,'2fa':SEED,key:URL}]))
        for text in values:
            records,errors=parse_accounts(text)
            self.assertEqual(errors,[])
            self.assertEqual(records[0]['mail_code_url'],URL)
            self.assertEqual(records[0]['password'],PASSWORD)

    def test_json_legacy_without_link_stays_legacy(self):
        records,errors=parse_accounts('[{"email":"old@example.test","password":"pass"}]')
        self.assertEqual(errors,[])
        self.assertNotIn('mail_code_url',records[0])

    def test_mixed_eightyfive_legacy_and_twenty_new_records(self):
        text='\n\n'.join([f'old{i}@example.test----p{i}----{SEED}' for i in range(85)] +
                         [row(f'new{i}@example.test',URL+str(i)) for i in range(20)])
        records,errors=parse_accounts(text)
        self.assertEqual(errors,[])
        self.assertEqual(len(records),105)
        self.assertEqual(sum('mail_code_url' in a for a in records),20)
        self.assertEqual(len({a['email'] for a in records}),105)

    def test_screenshot_wrapped_twenty_records(self):
        values=[]
        for i in range(20):
            values.extend([f'new{i}@example.test----#Exact!@Pwd----',SEED+'----',URL+str(i),'Suffix',''])
        records,errors=parse_accounts('\n'.join(values))
        self.assertEqual(errors,[])
        self.assertEqual(len(records),20)
        for i,account in enumerate(records):
            self.assertEqual(account['email'],f'new{i}@example.test')
            self.assertEqual(account['password'],'#Exact!@Pwd')
            self.assertEqual(account['mail_code_url'],URL+str(i)+'Suffix')

    def test_wrap_does_not_append_following_account(self):
        records,errors=parse_accounts(row()+'\nnext@example.test----p----'+SEED)
        self.assertEqual(errors,[])
        self.assertEqual(len(records),2)
        self.assertEqual(records[0]['mail_code_url'],URL)
        self.assertNotIn('mail_code_url',records[1])

    def test_bare_four_lines_password_starts_hash(self):
        records,errors=parse_accounts('one@example.test\n#Exact!@Pwd\n'+SEED+'\n'+URL)
        self.assertEqual(errors,[])
        self.assertEqual(records[0]['password'],'#Exact!@Pwd')
        self.assertEqual(records[0]['mail_code_url'],URL)

    def test_link_can_be_absent_or_blank(self):
        records,errors=parse_accounts('one@example.test----p----'+SEED+'----')
        self.assertEqual(errors,[])
        self.assertNotIn('mail_code_url',records[0])

    def test_bad_link_errors_are_static_and_keep_good_neighbor(self):
        # http:// public mail links are auto-upgraded to https:// on import
        recs_http, errs_http = parse_accounts('auto@example.test----pwd--------http://hub.norelvia.com/mailcode/c/SYNTHETIC_TOKEN')
        self.assertEqual(len(recs_http), 1)
        self.assertEqual(errs_http, [])
        self.assertEqual(recs_http[0]['mail_code_url'], 'https://hub.norelvia.com/mailcode/c/SYNTHETIC_TOKEN')
        for invalid in ('https://127.0.0.1/mailcode/c/SYNTHETIC_TOKEN',
                        'https://hub.norelvia.com.evil.test/mailcode/c/SYNTHETIC_TOKEN',
                        'https://user:password@hub.norelvia.com/mailcode/c/SYNTHETIC_TOKEN',
                        URL+'#SYNTHETIC_PRIVATE'):
            records,errors=parse_accounts(row(url=invalid)+'\ngood@example.test----pwd')
            self.assertEqual(len(records),1)
            self.assertEqual(records[0]['email'],'good@example.test')
            self.assertEqual(len(errors),1)
            self.assertEqual(errors[0]['line'],1)
            self.assertIn('收码链接格式',errors[0]['error'])
            self.assertNotIn('SYNTHETIC',json.dumps(errors))
            self.assertNotIn('password@',json.dumps(errors))

    def test_password_field_with_mail_like_text_is_not_rewritten(self):
        password=r'https\://not-a-link;#literal!'
        records,errors=parse_accounts('one@example.test----'+password+'----'+SEED+'----'+URL)
        self.assertEqual(errors,[])
        self.assertEqual(records[0]['password'],password)

    def test_oversized_rows_limit_is_unchanged(self):
        with self.assertRaises(ValueError):
            parse_accounts('\n'.join(row(f'a{i}@example.test') for i in range(501)))


class MailCodeStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.db=Path(self.temp.name)/'accounts.sqlite3'
        self.store=AccountStore(self.db,DpapiCipher())
        self.values,_=parse_accounts(row())

    def tearDown(self): self.temp.cleanup()

    def test_private_url_encrypted_and_public_flag_only(self):
        self.assertEqual(self.store.import_accounts(self.values),(1,0))
        public=self.store.list_accounts()[0]
        self.assertEqual(public['has_mail_code'],1)
        self.assertNotIn(URL,json.dumps(public))
        self.assertNotIn('mail_code_url',public)
        private=self.store.private_account(public['id'])
        self.assertEqual(private['mail_code_url'],URL)
        with self.store.connect() as db:
            blob=db.execute('SELECT private FROM accounts').fetchone()['private']
        self.assertNotIn(URL.encode(),blob)
        self.assertNotIn(PASSWORD.encode(),blob)
        self.assertNotIn(URL,self.db.read_text(encoding='latin1'))

    def test_save_tokens_and_local_correction_preserve_mail_link(self):
        self.store.import_accounts(self.values);ident=self.store.list_accounts()[0]['id']
        self.store.save_tokens(ident,{'access_token':'SYNTHETIC_ONLY','refresh_token':'SYNTHETIC_REFRESH'})
        self.assertEqual(self.store.private_account(ident)['mail_code_url'],URL)
        self.store.update_status(ident,'failed','synthetic',error_code='invalid_password')
        self.store.correct_account(ident,password='replacement')
        result=self.store.private_account(ident)
        self.assertEqual(result['mail_code_url'],URL)
        self.assertEqual(result['tokens']['refresh_token'],'SYNTHETIC_REFRESH')
        self.assertNotIn(URL,json.dumps(self.store.events()))
        self.assertEqual(self.store.list_accounts()[0]['has_mail_code'],1)

    def test_duplicate_does_not_overwrite_password_or_seed_or_link(self):
        self.store.import_accounts(self.values)
        other={**self.values[0],'password':'NOT_TO_WRITE','totp_secret':'','mail_code_url':URL+'other'}
        self.assertEqual(self.store.import_accounts([other]),(0,1))
        result=self.store.private_account(self.store.list_accounts()[0]['id'])
        self.assertEqual(result['password'],PASSWORD)
        self.assertEqual(result['totp_secret'],SEED)
        self.assertEqual(result['mail_code_url'],URL)

    def test_existing_db_migrates_flag_without_losing_private_values(self):
        self.store.import_accounts([{'email':'old@example.test','password':'old','totp_secret':''}])
        ident=self.store.list_accounts()[0]['id']
        self.assertEqual(self.store.list_accounts()[0]['has_mail_code'],0)
        self.assertEqual(self.store.private_account(ident)['mail_code_url'],'')
        reopened=AccountStore(self.db,DpapiCipher())
        self.assertEqual(reopened.private_account(ident)['password'],'old')
        self.assertEqual(reopened.list_accounts()[0]['has_mail_code'],0)

    def test_real_legacy_schema_adds_only_flag_and_keeps_encrypted_blob(self):
        path=Path(self.temp.name)/'legacy.sqlite3'
        cipher=DpapiCipher()
        private=cipher.encrypt({'password':'old-private','totp_secret':'','tokens':None})
        with sqlite3.connect(path) as db:
            db.execute('''CREATE TABLE accounts (id TEXT PRIMARY KEY,email TEXT UNIQUE,
                private BLOB,has_totp INTEGER,status TEXT,stage TEXT,error TEXT,
                created_at TEXT,updated_at TEXT)''')
            db.execute('INSERT INTO accounts VALUES (?,?,?,?,?,?,?,?,?)',
                       ('legacy','legacy@example.test',private,0,'success','done','','old','old'))
        db.close()
        migrated=AccountStore(path,cipher)
        self.assertEqual(migrated.list_accounts()[0]['has_mail_code'],0)
        self.assertEqual(migrated.list_accounts()[0]['status'],'success')
        self.assertEqual(migrated.private_account('legacy')['password'],'old-private')
        with migrated.connect() as db:
            self.assertEqual(db.execute('SELECT private FROM accounts').fetchone()['private'],private)


if __name__=='__main__':unittest.main()
