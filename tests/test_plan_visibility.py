"""Plan display must preserve identity and must not rewrite OAuth tokens."""
import copy
import json
from pathlib import Path
import tempfile
import unittest

from app import create_app
from security import DpapiCipher
from exporters import plan_metadata, export_records
from test_exporters import record


class PlanVisibilityTests(unittest.TestCase):
    def test_official_business_prolite_is_not_personal_pro_or_unknown(self):
        for raw in ('self_serve_business_prolite', 'self-serve-business-prolite', 'business_pro_lite'):
            with self.subTest(raw=raw):
                result = plan_metadata(record(1, raw))
                self.assertEqual(result['plan_type'], 'self_serve_business_prolite')
                self.assertEqual(result['plan_label'], 'Business ProLite')
                self.assertEqual(result['plan_group'], 'Business')
                self.assertFalse(result['is_exportable'])
                self.assertEqual(result['export_reason'], 'excluded_business_prolite')
                self.assertFalse(result['plan_conflict'])

    def test_personal_and_workspace_plan_labels_remain_distinct(self):
        for raw, label in [('plus', 'Plus'), ('team', 'Team'), ('pro', 'Pro'),
                           ('prolite', 'Pro Lite'), ('promax', 'Pro Max'),
                           ('business', 'Business'), ('enterprise', 'Enterprise'),
                           ('edu', 'Edu'), ('go', 'Go')]:
            self.assertEqual(plan_metadata(record(1, raw))['plan_label'], label)

    def test_missing_and_conflicting_plan_have_explanatory_labels(self):
        missing = plan_metadata(record(1, None))
        self.assertEqual(missing['plan_label'], '未返回套餐信息')
        self.assertEqual(missing['plan_raw'], [])
        r = record(1, 'plus')
        r['tokens']['id_token'] = record(1, 'free')['tokens']['id_token']
        conflict = plan_metadata(r)
        self.assertEqual(conflict['plan_label'], '套餐字段不一致')
        self.assertTrue(conflict['plan_conflict'])
        self.assertEqual(set(conflict['plan_raw']), {'free', 'plus'})
        self.assertFalse(conflict['is_exportable'])

    def test_display_metadata_does_not_rewrite_exported_provider_claim(self):
        r = record(1, 'self_serve_business_usage_based')
        before = copy.deepcopy(r)
        plan_metadata(r)
        output = json.loads(export_records([r], 'cockpit')[0])[0]
        self.assertEqual(output['plan_type'], 'self_serve_business_usage_based')
        self.assertEqual(r, before)
        self.assertEqual(output['access_token'], r['tokens']['access_token'])

    def test_account_api_exposes_label_and_raw_field_without_secrets(self):
        with tempfile.TemporaryDirectory() as temp:
            app = create_app(Path(temp), cipher=DpapiCipher(), keys={'session_secret': 'SYNTHETIC_ONLY'})
            store = app.extensions['account_store']
            r = record(1, 'self_serve_business_prolite')
            store.import_accounts([{'email': r['email'], 'password': 'PRIVATE_TEST_PASSWORD', 'totp_secret': ''}])
            row = store.list_accounts()[0]
            store.save_tokens(row['id'], r['tokens'])
            client = app.test_client()
            response = client.get('/api/state')
            a = response.json['accounts'][0]
            self.assertEqual(a['plan_label'], 'Business ProLite')
            self.assertEqual(a['plan_raw'], ['self_serve_business_prolite'])
            self.assertEqual(a['plan_group'], 'Business')
            self.assertEqual(a['plan_source'], 'oauth_jwt_metadata')
            self.assertFalse(a['exportable'])
            self.assertEqual(a['export_reason'], 'excluded_business_prolite')
            for secret in ('PRIVATE_TEST_PASSWORD', r['tokens']['access_token'], r['tokens']['refresh_token']):
                self.assertNotIn(secret, response.text)


if __name__ == '__main__':
    unittest.main()
