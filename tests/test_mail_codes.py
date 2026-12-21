"""Synthetic mailbox contract tests; no live mailbox/OTP is read here."""
import json
import threading
import time
import unittest
from unittest.mock import MagicMock, patch

from mail_codes import MailCodeSession, normalize_mail_code_url, MAX_RESPONSE_BYTES

URL = 'https://hub.norelvia.com/mailcode/c/' + 'SYNTHETIC_TOKEN_0123456789ABCDEFGH'
EMAIL = 'fake@example.test'
NOW = 1800000000


class FakeResponse:
    def __init__(self, payload=None, *, status=200, headers=None, raw=None):
        self.status_code = status
        self.headers = {'Content-Type':'application/json', **(headers or {})}
        self.raw = raw if raw is not None else json.dumps(payload).encode()
        self.closed = False

    def iter_content(self, **kw):
        yield self.raw

    def close(self):
        self.closed = True


def pending(**more):
    return {'status':'waiting','code':None,'received_at':None,'retry_after':1,**more}


def ready(code='123456', **more):
    return {'status':'ready','code':code,'received_at':NOW,'expires_in':120,'retry_after':1,**more}


class MailCodeTests(unittest.TestCase):
    def setUp(self):
        self.clock = [0.0]
        self.event = MagicMock()
        self.event.is_set.return_value = False
        self.event.wait.side_effect = lambda delay: self.clock.__setitem__(0,self.clock[0]+delay) or False
        self.mono = patch('mail_codes.time.monotonic',side_effect=lambda:self.clock[0]).start()
        self.wall = patch('mail_codes.time.time',side_effect=lambda:NOW+self.clock[0]).start()
        self.addCleanup(patch.stopall)

    def client(self, payloads):
        session=MagicMock()
        values=[p if isinstance(p,FakeResponse) else FakeResponse(p) for p in payloads]
        session.get.side_effect=values
        return MailCodeSession(URL,EMAIL,self.event,50,session=session),session

    def test_normalize_plain_escaped_and_empty(self):
        self.assertEqual(normalize_mail_code_url(URL),URL)
        self.assertEqual(normalize_mail_code_url(URL.replace('https://','https\\://')),URL)
        self.assertEqual(normalize_mail_code_url(' '+URL+' '),URL)
        self.assertEqual(normalize_mail_code_url(''),'')
        self.assertEqual(normalize_mail_code_url(None),'')

    def test_reject_external_ip_credentials_paths_ports_and_queries(self):
        for url in ('http://hub.norelvia.com/mailcode/c/'+'x'*32,
                    URL.replace('hub.norelvia.com','hub.norelvia.com.evil.test'),
                    URL.replace('hub.norelvia.com','127.0.0.1'),
                    URL.replace('hub.norelvia.com','user:secret@hub.norelvia.com'),
                    URL.replace('hub.norelvia.com','hub.norelvia.com:444'),
                    URL+'?code=secret',URL+'#secret',URL.replace('/mailcode/c/','/admin/'),
                    URL+'%2f',URL+'\r\nHost: bad'):
            with self.assertRaises(ValueError) as cm:normalize_mail_code_url(url)
            self.assertNotIn('SYNTHETIC_TOKEN',str(cm.exception))

    def test_pending_baseline_then_fresh_code_only_once(self):
        c,s=self.client([pending(),ready('001234')])
        self.assertTrue(c.prepare())
        self.assertEqual(c.poll_code(NOW),'001234')
        self.assertIsNone(c.poll_code(NOW))
        self.assertEqual(c.last_reason,'code_used')
        self.assertEqual(s.get.call_count,2)

    def test_old_baseline_code_not_reused_even_with_new_timestamp(self):
        c,s=self.client([ready('111111',received_at=NOW-200),ready('111111',received_at=NOW),ready('222222')])
        c.prepare()
        self.assertEqual(c.poll_code(NOW),'222222')
        self.assertEqual(s.get.call_count,3)

    def test_old_message_id_not_reused(self):
        c,s=self.client([ready('111111',message_id='old'),ready('222222',message_id='old'),ready('333333',message_id='new')])
        c.prepare();self.assertEqual(c.poll_code(NOW),'333333')

    def test_received_timestamp_stale_or_future_rejected(self):
        c,s=self.client([pending(),ready('111111',received_at=NOW-100),ready('222222',received_at=NOW+1000),ready('333333')])
        c.prepare();self.assertEqual(c.poll_code(NOW),'333333')

    def test_missing_baseline_requires_timestamp(self):
        c,s=self.client([ready('111111',received_at=None),ready('222222')])
        self.assertEqual(c.poll_code(NOW),'222222')

    def test_wrong_recipient_never_accepted(self):
        c,s=self.client([pending(),ready('111111',email='other@example.test'),ready('222222',recipient=EMAIL)])
        c.prepare();self.assertEqual(c.poll_code(NOW),'222222')

    def test_structured_recipient_and_leading_zero(self):
        c,s=self.client([pending(),ready('000123',to=[{'address':EMAIL}])])
        c.prepare();self.assertEqual(c.poll_code(NOW),'000123')

    def test_expired_ambiguous_or_numeric_code_not_used(self):
        c,s=self.client([pending(),ready('111111',expires_in=0),ready(123456),ready('123456 654321'),ready('222222')])
        c.prepare();self.assertEqual(c.poll_code(NOW),'222222')

    def test_no_redirect_or_html_accepted(self):
        values=[FakeResponse(status=302,headers={'Location':'http://127.0.0.1/'}),
                FakeResponse(raw=b'<html>verification code 123456</html>',headers={'Content-Type':'text/html'}),
                pending(),ready()]
        c,s=self.client(values)
        self.assertFalse(c.prepare());self.assertEqual(c.poll_code(NOW),'123456')
        self.assertTrue(all(call.kwargs['allow_redirects'] is False for call in s.get.call_args_list))
        self.assertTrue(all(call.kwargs['verify'] is True for call in s.get.call_args_list))

    def test_size_invalid_json_unknown_status_are_nonfatal(self):
        c,s=self.client([FakeResponse(raw=b'x'*(MAX_RESPONSE_BYTES+1)),FakeResponse(raw=b'not JSON'),{'status':'error','message':URL},ready()])
        self.assertFalse(c.prepare());self.assertEqual(c.poll_code(NOW),'123456')
        self.assertNotIn('SYNTHETIC_TOKEN',c.last_reason)

    def test_provider_exception_never_leaks_url_or_code(self):
        c,s=self.client([])
        s.get.side_effect=RuntimeError(URL+' code=123456')
        self.assertFalse(c.prepare());self.assertIsNone(c.poll_code(NOW,timeout_seconds=2))
        self.assertNotIn('SYNTHETIC_TOKEN',c.last_reason)
        self.assertNotIn('123456',c.last_reason)

    def test_cancelled_before_and_during_poll(self):
        c,s=self.client([pending(),pending()])
        c.prepare();self.event.wait.side_effect=lambda delay:True
        self.assertIsNone(c.poll_code(NOW));self.assertEqual(c.last_reason,'cancelled')
        self.event.is_set.return_value=True
        c,s=self.client([]);self.assertFalse(c.prepare());s.get.assert_not_called()

    def test_deadline_and_poll_limit(self):
        c,s=self.client([pending()]*60)
        c.prepare();self.assertIsNone(c.poll_code(NOW,timeout_seconds=3))
        self.assertLessEqual(self.clock[0],3)
        c,s=self.client([]);self.assertIsNone(c.poll_code(NOW,timeout_seconds=46));s.get.assert_not_called()


if __name__=='__main__':unittest.main()
