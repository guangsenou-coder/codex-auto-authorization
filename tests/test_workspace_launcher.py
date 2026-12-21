"""Launcher tests do not start a browser, alter execution policy, or access real data."""
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import MagicMock, patch

import open_workspace as launcher
from release_info import APP_VERSION, REQUIRED_CAPABILITIES


def health_payload(**changes):
    data = {'ok': True, 'service': 'codex-batch-authorizer',
            'version': APP_VERSION, 'capabilities': list(REQUIRED_CAPABILITIES)}
    data.update(changes)
    return data


def fake_opener(body, status=200):
    response = io.BytesIO(body.encode('utf-8') if isinstance(body, str) else json.dumps(body).encode('utf-8'))
    response.status = status
    opener = MagicMock()
    opener.open.return_value = response
    return opener


class WorkspaceLauncherTests(unittest.TestCase):
    def test_reuse_healthy_service_no_new_process_or_login(self):
        with patch.object(launcher, 'healthy', return_value=True), patch.object(launcher.subprocess, 'Popen') as process, patch.object(launcher.webbrowser, 'open') as browser:
            self.assertEqual(launcher.launch(open_browser=False), launcher.URL)
            process.assert_not_called()
            browser.assert_not_called()

    def test_explicit_open_only_opens_loopback(self):
        with patch.object(launcher, 'healthy', return_value=True), patch.object(launcher.webbrowser, 'open') as browser:
            launcher.launch()
            browser.assert_called_once_with('http://127.0.0.1:8765/')

    def test_refuse_unrelated_port_without_killing(self):
        with patch.object(launcher, 'healthy', return_value=False), patch.object(launcher, 'listening', return_value=True), patch.object(launcher.subprocess, 'Popen') as process:
            with self.assertRaisesRegex(RuntimeError, '没有关闭任何进程'):
                launcher.launch(open_browser=False)
            process.assert_not_called()

    def test_incomplete_source_fails_before_spawn(self):
        with tempfile.TemporaryDirectory() as root:
            with patch.object(launcher, 'SOURCE', Path(root)), patch.object(launcher, 'healthy', return_value=False), patch.object(launcher, 'listening', return_value=False), patch.object(launcher.subprocess, 'Popen') as process:
                with self.assertRaisesRegex(RuntimeError, '启动文件不完整'):
                    launcher.launch(open_browser=False)
                process.assert_not_called()

    def test_health_rejects_old_version_missing_capabilities_and_malformed_json(self):
        invalid = [health_payload(version='2.0-old-parser'),
                   health_payload(capabilities=[]), health_payload(capabilities=REQUIRED_CAPABILITIES[0]),
                   health_payload(capabilities=[*REQUIRED_CAPABILITIES, 1]),
                   health_payload(ok=1), health_payload(service='other'), [], '{not-json']
        for body in invalid:
            with self.subTest(body=body), patch.object(launcher, 'build_opener', return_value=fake_opener(body)):
                self.assertFalse(launcher.healthy())

    def test_health_requires_http_200_even_for_current_payload(self):
        for status in (201, 302, 400, 500):
            with self.subTest(status=status), patch.object(launcher, 'build_opener', return_value=fake_opener(health_payload(), status)):
                self.assertFalse(launcher.healthy())

    def test_current_health_accepts_additional_capabilities(self):
        with patch.object(launcher, 'build_opener', return_value=fake_opener(health_payload(capabilities=[*REQUIRED_CAPABILITIES, 'future_optional']))):
            self.assertTrue(launcher.healthy())

    def test_old_service_with_active_queues_never_spawn_open_stop_or_mutate(self):
        body = health_payload(version='2.0-old-parser', running=True, web_queue={'running': True})
        with patch.object(launcher, 'build_opener', return_value=fake_opener(body)), patch.object(launcher, 'listening', return_value=True), patch.object(launcher.subprocess, 'Popen') as spawn, patch.object(launcher.subprocess, 'run') as command, patch.object(launcher.webbrowser, 'open') as browser, patch.object(launcher.os, 'replace') as replace:
            with self.assertRaisesRegex(RuntimeError, '请先退出旧版，再启动本新版'):
                launcher.launch()
            spawn.assert_not_called()
            command.assert_not_called()
            browser.assert_not_called()
            replace.assert_not_called()

    def test_status_does_not_call_old_version_running(self):
        with patch.object(launcher, 'build_opener', return_value=fake_opener(health_payload(version='2.0-old-parser'))), patch.object(launcher.sys, 'argv', ['open_workspace.py', '--status']), patch('sys.stdout', new_callable=io.StringIO) as output:
            self.assertEqual(launcher.main(), 0)
            self.assertNotIn('RUNNING', output.getvalue())
            self.assertIn('请先退出旧版，再启动本新版', output.getvalue())

    def test_current_service_reuse_checks_real_compatibility_without_spawn(self):
        with patch.object(launcher, 'build_opener', return_value=fake_opener(health_payload())), patch.object(launcher.subprocess, 'Popen') as spawn, patch.object(launcher, 'listening') as listening, patch.object(launcher.webbrowser, 'open') as browser:
            self.assertEqual(launcher.launch(), launcher.URL)
            spawn.assert_not_called()
            listening.assert_not_called()
            browser.assert_called_once_with(launcher.URL)


if __name__ == '__main__':
    unittest.main()
