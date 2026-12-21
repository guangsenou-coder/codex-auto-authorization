import base64
import copy
import io
import json
import time
import unittest
import zipfile

from exporters import AUTH, CLIENT_ID, FORMATS, NO_PLUS_MESSAGE, export_records, plan_metadata, normalize_plus_aliases, normalize_free_alias


def jwt(payload):
    def enc(value):
        return base64.urlsafe_b64encode(json.dumps(value).encode()).rstrip(b"=").decode()
    return enc({"alg": "RS256", "typ": "JWT"}) + "." + enc(payload) + "." + base64.urlsafe_b64encode(b"fake-signature-not-a-real-token").decode().rstrip("=")


def record(index=1, plan='plus'):
    now = int(time.time())
    email = f"test{index}@example.invalid"
    auth = {"chatgpt_account_id": f"account-{index}", "chatgpt_user_id": f"user-{index}"}
    if plan is not None:
        auth['chatgpt_plan_type'] = plan
    return {"id": str(index), "email": email, "status": "success", "password": "DO_NOT_EXPORT_PASSWORD",
            "totp_secret": "DO_NOT_EXPORT_TOTP", "tokens": {
                "access_token": jwt({"exp": now + 3600, "iat": now, AUTH: auth}),
                "id_token": jwt({"email": email, "sub": f"user-{index}", AUTH: auth}),
                "refresh_token": f"fake-refresh-{index}", "expires_in": 3600,
                "password": "NESTED_PASSWORD", "totp_secret": "NESTED_TOTP"}}


class ExportTests(unittest.TestCase):
    def test_formats_contract(self):
        self.assertEqual({f["id"] for f in FORMATS}, {"cockpit", "cpa_zip", "sub2api"})
        self.assertFalse(next(f for f in FORMATS if f["id"] == "cpa_zip")["can_copy"])
        self.assertTrue(all('Business ProLite' in f['label'] and 'Free' in f['label'] for f in FORMATS))

    def test_mixed_plans_plus_only_all_formats_preserve_input(self):
        rows = [record(i, plan) for i, plan in enumerate(['plus', 'free', 'team', 'pro', None, 'chatgptplusplan', 'unrecognized', 'chatgptteamplan'])]
        before = copy.deepcopy(rows)
        expected = {'test0@example.invalid', 'test2@example.invalid', 'test3@example.invalid', 'test4@example.invalid', 'test5@example.invalid', 'test6@example.invalid', 'test7@example.invalid'}
        for fmt in ['cockpit', 'sub2api', 'cpa_zip']:
            body, filename, _ = export_records(rows, fmt)
            self.assertIn('plus-team-only', filename)
            if fmt == 'cpa_zip':
                with zipfile.ZipFile(io.BytesIO(body)) as archive:
                    exported = [json.loads(archive.read(name)) for name in archive.namelist()]
                emails = {r['email'] for r in exported}
                self.assertEqual({r.get('plan_type') for r in exported}, {'plus', 'team', 'pro', None, 'chatgptplusplan', 'chatgptteamplan', 'unrecognized'})
            elif fmt == 'sub2api':
                exported = json.loads(body)['accounts']
                emails = {r['credentials']['email'] for r in exported}
                self.assertEqual({r['credentials'].get('plan_type') for r in exported}, {'plus', 'team', 'pro', None, 'chatgptplusplan', 'chatgptteamplan', 'unrecognized'})
            else:
                exported = json.loads(body)
                emails = {r['email'] for r in exported}
                self.assertEqual({r.get('plan_type') for r in exported}, {'plus', 'team', 'pro', None, 'chatgptplusplan', 'chatgptteamplan', 'unrecognized'})
            self.assertEqual(emails, expected)
        self.assertEqual(rows, before)

    def test_only_explicit_free_rejected_fixed_message(self):
        for plan in ['free']:
            for fmt in ['cockpit', 'sub2api', 'cpa_zip']:
                with self.assertRaises(ValueError) as caught:
                    export_records([record(1, plan)], fmt)
                self.assertEqual(str(caught.exception), NO_PLUS_MESSAGE)

    def test_team_metadata_and_paid_allowlist(self):
        self.assertEqual(normalize_plus_aliases(' ChatGPTTeamPlan '), 'team')
        for plan in ['team', 'CHATGPTTEAMPLAN']:
            meta = plan_metadata(record(1, plan))
            self.assertEqual(meta['plan_type'], 'team')
            self.assertTrue(meta['is_team'])
            self.assertTrue(meta['is_paid'])
            self.assertFalse(meta['is_plus'])
        self.assertTrue(plan_metadata(record(1, 'free'))['is_free'])
        for plan in ['pro', None, 'unknown']:
            self.assertTrue(plan_metadata(record(1, plan))['is_exportable'])
        self.assertTrue(plan_metadata(record(1, 'plus'))['is_paid'])
        # Official Codex keeps this workspace type separate from personal Pro.
        self.assertEqual(normalize_plus_aliases('self_serve_business_prolite'), 'self_serve_business_prolite')
        meta = plan_metadata(record(1, 'self_serve_business_prolite'))
        self.assertEqual(meta['plan_type'], 'self_serve_business_prolite')
        self.assertEqual(meta['plan_label'], 'Business ProLite')
        self.assertEqual(meta['plan_raw'], ['self_serve_business_prolite'])
        self.assertEqual(meta['plan_group'], 'Business')
        self.assertFalse(meta['is_exportable'])
        self.assertEqual(meta['export_reason'], 'excluded_business_prolite')
        self.assertFalse(meta['is_free'])
        r = record(1, 'team')
        r['tokens']['id_token'] = record(1, 'plus')['tokens']['id_token']
        self.assertEqual(plan_metadata(r)['plan_type'], 'unknown')
        self.assertTrue(plan_metadata(r)['is_exportable'])

    def test_plan_metadata_ignores_cache_fields_and_rejects_conflict(self):
        self.assertEqual(normalize_plus_aliases(' ChatGPTPlusPlan '), 'plus')
        r = record(1, 'free')
        r['plan_type'] = 'plus'
        r['tokens']['plan_type'] = 'plus'
        self.assertEqual(plan_metadata(r)['plan_type'], 'free')
        self.assertFalse(plan_metadata(r)['is_plus'])
        r['tokens']['id_token'] = record(1, 'plus')['tokens']['id_token']
        self.assertEqual(plan_metadata(r)['plan_type'], 'unknown')
        self.assertFalse(plan_metadata(r)['is_plus'])
        self.assertFalse(plan_metadata({'tokens': {'access_token':'BAD'}})['is_plus'])
        self.assertNotIn('BAD', str(plan_metadata({'tokens': {'access_token':'BAD'}})))

    def test_only_free_aliases_are_excluded(self):
        for value in ('free', 'FREE', 'ChatGPTFreePlan', 'trial', ' chatgpt-free '):
            self.assertTrue(normalize_free_alias(value), value)
        for value in ('pro', 'team', 'organization', 'enterprise', 'unknown', ''):
            self.assertFalse(normalize_free_alias(value), value)

    def test_plus_aliases_both_tokens_and_non_success_filtered(self):
        r = record(1, ' ChatGPTPlusPlan ')
        r['tokens']['access_token'] = record(1, 'PLUS')['tokens']['access_token']
        self.assertEqual(plan_metadata(r)['plan_type'], 'plus')
        failed = record(2)
        failed['status'] = 'failed'
        self.assertEqual(len(json.loads(export_records([r, failed], 'cockpit')[0])), 1)

    def test_cockpit_array_and_flat_tokens_parser_shape(self):
        records = [record(1), record(2), {"status": "failed", "tokens": {"access_token": "BAD"}}]
        before = copy.deepcopy(records)
        body, name, mime = export_records(records, "cockpit")
        self.assertEqual(records, before)
        self.assertFalse(body.startswith(b"\xef\xbb\xbf"))
        rows = json.loads(body)
        self.assertEqual(len(rows), 2)
        self.assertEqual(mime, "application/json")
        self.assertTrue(name.endswith(".json"))
        for row in rows:
            # Cockpit extract_codex_tokens_from_value, top-level branch.
            self.assertTrue(all(isinstance(row[x], str) and row[x] for x in ["id_token", "access_token", "refresh_token", "account_id"]))
            self.assertEqual(row["type"], "codex")
        for secret in [b"DO_NOT_EXPORT", b"NESTED_PASSWORD", b"NESTED_TOTP", b"BAD"]:
            self.assertNotIn(secret, body)

    def test_sub2api_real_data_payload(self):
        payload = json.loads(export_records([record(1), record(2)], "sub2api")[0])
        self.assertEqual(payload["type"], "sub2api-data")
        self.assertEqual(payload["version"], 1)
        self.assertEqual(payload["proxies"], [])
        self.assertEqual(len(payload["accounts"]), 2)
        for row in payload["accounts"]:
            self.assertEqual(row["platform"], "openai")
            self.assertEqual(row["type"], "oauth")
            self.assertGreaterEqual(row["concurrency"], 0)
            self.assertGreaterEqual(row["priority"], 0)
            self.assertEqual(row["credentials"]["client_id"], CLIENT_ID)
            self.assertIn("chatgpt_account_id", row["credentials"])
            self.assertTrue(row["credentials"]["expires_at"].endswith("Z"))
            self.assertNotIn("expires_at", row)  # Refreshable: do not expire the account itself.

    def test_access_only_auto_pause(self):
        row = record()
        row["tokens"].pop("refresh_token")
        payload = json.loads(export_records([row], "sub2api")[0])["accounts"][0]
        self.assertTrue(payload["auto_pause_on_expired"])
        self.assertIsInstance(payload["expires_at"], int)
        self.assertNotIn("client_id", payload["credentials"])

    def test_cpa_per_account_zip_even_single(self):
        for count in [1, 2, 50]:
            body, name, mime = export_records([record(i) for i in range(count)], "cpa_zip")
            self.assertEqual(mime, "application/zip")
            self.assertTrue(name.endswith(".zip"))
            with zipfile.ZipFile(io.BytesIO(body)) as archive:
                self.assertEqual(len(archive.namelist()), count)
                self.assertEqual(len(set(archive.namelist())), count)
                self.assertIsNone(archive.testzip())
                for entry in archive.namelist():
                    self.assertNotIn("/", entry)
                    item = json.loads(archive.read(entry))
                    self.assertIsInstance(item, dict)
                    self.assertEqual(item["type"], "codex")
                    self.assertEqual(set(item), {"id_token", "access_token", "refresh_token", "account_id", "email", "last_refresh", "expired", "type", "plan_type"})

    def test_invalid_and_expired_fail_closed_no_secret_echo(self):
        mutations = [
            lambda r: r.update(tokens=None),
            lambda r: r["tokens"].update(access_token="SECRET_BAD_JWT"),
            lambda r: r["tokens"].update(id_token=""),
            lambda r: r["tokens"].update(account_id="wrong-account"),
            lambda r: r["tokens"].update(email="wrong@example.invalid"),
            lambda r: r["tokens"].update(expires_at=1),
            lambda r: r["tokens"].update(expires_at="not-a-time"),
            lambda r: r["tokens"].update(expires_at=float("inf")),
        ]
        for change in mutations:
            r = record()
            change(r)
            for format_id in ["cockpit", "sub2api", "cpa_zip"]:
                with self.subTest(change=change, format_id=format_id):
                    with self.assertRaises(ValueError) as caught:
                        export_records([r], format_id)
                    self.assertNotIn("SECRET_BAD_JWT", str(caught.exception))

    def test_empty_unknown_and_no_status(self):
        for rows, fmt in [([], "cockpit"), ([{"tokens": {}}], "cockpit"), ([record()], "unknown")]:
            with self.assertRaises(ValueError):
                export_records(rows, fmt)

    def test_expired_jwt_cannot_be_extended_by_outer_expiry(self):
        r = record()
        r["tokens"]["expires_at"] = int(time.time()) + 7200
        r["tokens"]["access_token"] = jwt({"exp": 1, AUTH: {"chatgpt_account_id": "account-1"}})
        with self.assertRaises(ValueError):
            export_records([r], "cockpit")

    def test_duplicate_filename_unique_and_allowlisted(self):
        r = record()
        body = export_records([r, r], "cpa_zip")[0]
        with zipfile.ZipFile(io.BytesIO(body)) as archive:
            self.assertEqual(len(set(archive.namelist())), 2)


if __name__ == "__main__":
    unittest.main()
