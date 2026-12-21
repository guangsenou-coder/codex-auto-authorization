"""User policy: Business ProLite and free/trial never reach any export format."""
import copy
import io
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

from app import create_app
from exporters import export_records, plan_metadata
from security import DpapiCipher
from test_exporters import record


class ExportExclusionTests(unittest.TestCase):
    def test_all_three_formats_exclude_business_prolite_and_free(self):
        values = ['plus', 'team', 'pro', 'business', 'self_serve_business_usage_based',
                  'self_serve_business_prolite', 'business_pro_lite', 'self-serve-business-prolite',
                  'free', 'trial', 'ChatGPTFreePlan']
        rows = [record(i, plan) for i, plan in enumerate(values)]
        before = copy.deepcopy(rows)
        expected = {row['email'] for row in rows[:5]}
        excluded = {row['email'] for row in rows[5:]}
        for fmt in ('cockpit', 'sub2api', 'cpa_zip'):
            with self.subTest(fmt=fmt):
                body, _, _ = export_records(rows, fmt)
                if fmt == 'cockpit':
                    emails = {item['email'] for item in json.loads(body)}
                elif fmt == 'sub2api':
                    emails = {item['credentials']['email'] for item in json.loads(body)['accounts']}
                else:
                    with zipfile.ZipFile(io.BytesIO(body)) as archive:
                        self.assertIsNone(archive.testzip())
                        emails = {json.loads(archive.read(name))['email'] for name in archive.namelist()}
                self.assertEqual(emails, expected)
                self.assertTrue(excluded.isdisjoint(emails))
        self.assertEqual(rows, before, 'Export must not delete accounts or mutate private records')

    def test_mixed_claim_cannot_smuggle_excluded_business_as_plus(self):
        r = record(1, 'plus')
        r['tokens']['id_token'] = record(1, 'self_serve_business_prolite')['tokens']['id_token']
        metadata = plan_metadata(r)
        self.assertFalse(metadata['is_exportable'])
        self.assertEqual(metadata['export_reason'], 'excluded_business_prolite')
        for fmt in ('cockpit', 'cpa_zip', 'sub2api'):
            with self.assertRaises(ValueError):
                export_records([r], fmt)

    def test_api_keeps_records_visible_but_denies_selected_excluded_exports(self):
        with tempfile.TemporaryDirectory() as temp:
            app = create_app(Path(temp), cipher=DpapiCipher(), keys={'session_secret': 'SYNTHETIC_ONLY'})
            store = app.extensions['account_store']
            ids = {}
            for number, plan in enumerate(('plus', 'self_serve_business_prolite', 'free')):
                r = record(number, plan)
                store.import_accounts([{'email': r['email'], 'password': 'FAKE_PASSWORD', 'totp_secret': ''}])
                row = next(row for row in store.list_accounts() if row['email'] == r['email'])
                ids[plan] = row['id']
                store.save_tokens(row['id'], r['tokens'])
            client = app.test_client()
            state = client.get('/api/state').json
            self.assertEqual(state['summary']['success'], 3)
            self.assertEqual(state['summary']['paid_ready'], 1)
            self.assertEqual(state['summary']['business_prolite_excluded'], 1)
            self.assertEqual(len(state['accounts']), 3)
            for fmt in ('cockpit', 'sub2api', 'cpa_zip'):
                result = client.get('/api/export?format=' + fmt)
                self.assertEqual(result.status_code, 200)
                self.assertEqual(result.headers['X-Exported-Accounts'], '1')
                self.assertEqual(result.headers['X-Plan-Policy'], 'exclude-business-prolite-and-free')
                for plan in ('self_serve_business_prolite', 'free'):
                    result = client.get('/api/export?format=' + fmt + '&ids=' + ids[plan])
                    self.assertEqual(result.status_code, 400)
                    self.assertNotIn('FAKE_PASSWORD', result.text)
            self.assertEqual(len(store.list_accounts()), 3)


if __name__ == '__main__':
    unittest.main()
