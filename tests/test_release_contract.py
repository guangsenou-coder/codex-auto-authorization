"""Release/stop regressions: no browser, real credentials or listening service."""
import copy
import unittest
from unittest.mock import Mock, patch

import local_client
from release_info import APP_VERSION, REQUIRED_CAPABILITIES, SERVICE, compatible_health


class ReleaseContractTests(unittest.TestCase):
    def payload(self):
        return dict(ok=True, service=SERVICE, version=APP_VERSION,
                    capabilities=list(REQUIRED_CAPABILITIES))

    def test_current_release_has_explicit_parser_capability(self):
        self.assertEqual(APP_VERSION, '3.6.3-verification-state-ux')
        self.assertIn('four_field_import_v1', REQUIRED_CAPABILITIES)
        self.assertTrue(compatible_health(self.payload()))

    def test_older_release_is_not_reused_even_with_matching_capability(self):
        value = self.payload()
        value['version'] = '3.6.0-auto-concurrency-20'
        self.assertFalse(compatible_health(value))

    def test_missing_keys_loosely_truthy_and_malformed_payloads_are_rejected(self):
        for key in ('ok', 'service', 'version', 'capabilities'):
            with self.subTest(missing=key):
                value = self.payload()
                value.pop(key)
                self.assertFalse(compatible_health(value))
        for value in (None, [], SERVICE, True, 1):
            with self.subTest(payload_type=type(value).__name__):
                self.assertFalse(compatible_health(value))
        for key, value in [('ok', 1), ('ok', 'true'), ('service', SERVICE + '-fake'),
                           ('capabilities', 'four_field_import_v1'),
                           ('capabilities', []), ('capabilities', [None])]:
            with self.subTest(key=key, value=value):
                data = self.payload()
                data[key] = value
                self.assertFalse(compatible_health(data))


class CleanShutdownTests(unittest.TestCase):
    def fake_session(self, snapshots):
        session = Mock()
        replies = []
        for value in snapshots:
            reply = Mock()
            reply.json.return_value = copy.deepcopy(value)
            replies.append(reply)
        session.get.side_effect = replies
        return session, replies

    def test_stop_waits_for_both_oauth_and_website_queue(self):
        client, replies = self.fake_session([
            {'running': False, 'web_queue': {'running': True}},
            {'running': False, 'web_queue': {'running': False}},
        ])
        with patch.object(local_client, 'authenticated_session', return_value=client), \
             patch.object(local_client.time, 'sleep') as sleep, patch('builtins.print'):
            local_client.stop_jobs()
        self.assertEqual(client.get.call_count, 2)
        sleep.assert_called_once_with(.25)
        for reply in replies:
            reply.raise_for_status.assert_called_once()

    def test_old_version_without_web_queue_still_stops(self):
        client, _ = self.fake_session([{'running': False}])
        with patch.object(local_client, 'authenticated_session', return_value=client), patch('builtins.print'):
            local_client.stop_jobs()
        self.assertEqual(client.get.call_count, 1)

    def test_active_website_queue_times_out_instead_of_claiming_stopped(self):
        client, _ = self.fake_session([{'running': False, 'web_queue': {'running': True}}] * 40)
        with patch.object(local_client, 'authenticated_session', return_value=client), \
             patch.object(local_client.time, 'sleep'), patch('builtins.print'):
            with self.assertRaisesRegex(RuntimeError, 'No process was force-killed'):
                local_client.stop_jobs()
        self.assertEqual(client.get.call_count, 40)


if __name__ == '__main__':
    unittest.main()
