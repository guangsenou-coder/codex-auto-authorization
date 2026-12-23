"""Read a supplied per-account mailbox code link for normal official login.

The bearer link stays in encrypted account storage. This module never prints
mail contents, URLs or codes, never receives account passwords/TOTP secrets,
and never submits a code on its own. Callers must first identify an official
email-code challenge. No CAPTCHA or other authentication factor is bypassed.
"""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import ipaddress
import socket
import json
import math
import re
import time
from urllib.parse import urlsplit, urlunsplit

import requests


MAIL_HOST = 'hub.norelvia.com'
ICMAIL_HOST = 'icmail.jipwo.com'
_ICMAIL_QUERY = re.compile(r'token=icm_[A-Za-z0-9_-]{16,256}')
_MAILBOX_ID = re.compile(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}')
MAX_RESPONSE_BYTES = 512 * 1024
MAX_POLL_SECONDS = 45
_PATH = re.compile(r'/mailcode/c/[A-Za-z0-9_-]{16,256}')
_CODE = re.compile(r'[0-9]{6}')
_READY = frozenset(('ok', 'success', 'ready', 'received', 'available', 'found'))
_WAITING = frozenset(('waiting', 'pending', 'no_code', 'not_found', 'empty'))


def normalize_mail_code_url(value):
    """Preserve each imported public HTTPS link instead of fixing one provider.

    Syntax validation is offline. Actual destinations are additionally checked
    before a real fetch; private/local IP endpoints and redirects are refused.
    """
    if value is None or value == '':
        return ''
    if not isinstance(value, str):
        raise ValueError('邮箱收码链接格式不正确')
    value = value.strip()
    if not value:
        return ''
    value = re.sub(r'^https\\://', 'https://', value, flags=re.I)
    try:
        parts = urlsplit(value)
        host = (parts.hostname or '').encode('idna').decode('ascii').lower()
        if (len(value) > 4096 or parts.scheme.lower() != 'https'
                or parts.port not in (None, 443) or parts.username or parts.password
                or parts.fragment or not host or len(host) > 253
                or any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in value)
                or host.endswith(('.localhost', '.local', '.internal', '.test', '.invalid'))
                or '.' not in host or host.endswith('.') or host.split('.')[-1].isdigit()
                or not all(re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label)
                           for label in host.split('.'))):
            raise ValueError()
        try:
            ipaddress.ip_address(host)
        except ValueError:
            pass
        else:
            raise ValueError()
    except (ValueError, TypeError, UnicodeError):
        raise ValueError('收码链接应为公网 HTTPS 完整地址，不支持本机地址、非标准端口或网址中的账号密码') from None
    return urlunsplit(('https', host, parts.path, parts.query, ''))


def _public_destination(url):
    """Reject localhost/private/link-local destinations before normal HTTPS I/O."""
    try:
        host = urlsplit(url).hostname
        addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
        return bool(addresses) and all(ipaddress.ip_address(row[4][0]).is_global for row in addresses)
    except (ValueError, OSError):
        return False


def _generic_payload(payload):
    """Accept dedicated JSON OTP fields only; never guess digits from mail HTML."""
    if isinstance(payload, str):
        return {'code': payload.strip(), 'status': 'ready' if payload.strip() else 'waiting'}
    if not isinstance(payload, dict):
        return None
    if payload.get('error') not in (None, '', False) or ('success' in payload and payload['success'] is not True):
        return None
    status = payload.get('status')
    if status is not None and (not isinstance(status, str) or status.casefold() not in _READY | _WAITING):
        return None
    inner = payload.get('data')
    selected = inner if isinstance(inner, dict) else payload
    if selected is not payload:
        if selected.get('error') not in (None, '', False) or ('success' in selected and selected['success'] is not True):
            return None
        inner_status = selected.get('status')
        if inner_status is not None and (not isinstance(inner_status, str) or inner_status.casefold() not in _READY | _WAITING):
            return None
    keys = [key for key in ('code', 'verification_code', 'otp') if key in selected]
    if not keys:
        return None
    codes = [selected[key] for key in keys]
    if any(value != codes[0] for value in codes):
        return None
    result = dict(payload)
    result.update(selected)
    result['code'] = codes[0]
    # A top-level waiting/error must never be overridden by nested ready data.
    if isinstance(status, str) and status.casefold() in _WAITING:
        result['status'] = status
    elif 'status' not in result:
        result['status'] = 'ready' if codes[0] else 'waiting'
    return result


def _timestamp(value):
    if isinstance(value, bool) or value in (None, ''):
        return None
    try:
        if isinstance(value, (int, float)):
            stamp = float(value)
            if stamp > 10**12:
                stamp /= 1000
            return stamp if math.isfinite(stamp) and stamp > 0 else None
        if not isinstance(value, str):
            return None
        value = value.strip()
        if re.fullmatch(r'[0-9]{10,13}(?:\.[0-9]+)?', value):
            return _timestamp(float(value))
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        stamp = parsed.timestamp()
        return stamp if math.isfinite(stamp) and stamp > 0 else None
    except (ValueError, TypeError, OverflowError):
        return None


def _digest(code):
    return hashlib.sha256(code.encode('ascii')).digest() if code else None


def _recipient_matches(payload, expected_email):
    """If the provider identifies recipients, every explicit one must match."""
    values = []
    for key in ('email', 'recipient', 'to', 'mailbox', 'recipient_email'):
        value = payload.get(key)
        if value in (None, '', []):
            continue
        if isinstance(value, dict):
            value = value.get('email') or value.get('address')
        if isinstance(value, list):
            values.extend(value)
        else:
            values.append(value)
    for value in values:
        if isinstance(value, dict):
            value = value.get('email') or value.get('address')
        if not isinstance(value, str):
            return False
        # Support ordinary "display name <email>" recipient fields only.
        found = re.findall(r'[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+', value)
        if not found or any(email.strip().casefold() != expected_email for email in found):
            return False
    return True


class MailCodeSession:
    """One login attempt's bounded mailbox-code reader.

    ``deadline`` uses time.monotonic(); ``challenge_started_at`` uses Unix wall
    time. Call prepare() BEFORE requesting an official login code to remember
    and exclude the mailbox's old code. poll_code() returns at most one code;
    unavailable/empty/stale sources return None for normal manual fallback.
    """
    def __init__(self, url, expected_email, cancel_event, deadline, *, session=None):
        self.expected_email = str(expected_email or '').strip().casefold()
        self.cancel_event = cancel_event
        self.deadline = deadline
        self.started_at = time.time()
        self.last_reason = 'not_prepared'
        self._prepared = False
        self._baseline_hashes = set()
        self._baseline_ids = set()
        self._baseline_received = None
        self._mailbox_id = None
        self._used = False
        self._session = session
        self._owns_session = session is None
        self._closed = False
        try:
            self.url = normalize_mail_code_url(url)
        except ValueError:
            self.url = ''
            self.last_reason = 'invalid_url'

    def _remaining(self, local_deadline=None):
        now = time.monotonic()
        if self.cancel_event is not None and self.cancel_event.is_set():
            self.last_reason = 'cancelled'
            return 0
        deadline = self.deadline
        if not isinstance(deadline, (int, float)) or isinstance(deadline, bool) or not math.isfinite(deadline):
            self.last_reason = 'deadline'
            return 0
        if local_deadline is not None:
            deadline = min(deadline, local_deadline)
        if deadline <= now:
            self.last_reason = 'deadline'
            return 0
        return deadline - now

    def _transport(self):
        if self._session is None:
            self._session = requests.Session()
            self._session.trust_env = False
            # Reuse the workstation's normal route, not an arbitrary imported
            # proxy. The mailbox endpoint only receives its own bearer link.
            from network_settings import get_system_proxy
            proxy = get_system_proxy()
            if proxy:
                self._session.proxies.update({'http': proxy, 'https': proxy})
        return self._session

    def _read(self, local_deadline=None):
        remaining = self._remaining(local_deadline)
        if remaining <= 0 or not self.url:
            if not self.url and self.last_reason != 'invalid_url':
                self.last_reason = 'no_url'
            return None
        response = None
        try:
            # The injected transport used by offline tests owns resolution.
            if self._owns_session and not _public_destination(self.url):
                self.last_reason = 'provider_unavailable'
                return None
            session = self._transport()
            session.cookies.clear()
            timeout = max(.1, min(4, remaining / 2))
            response = session.get(self.url, timeout=(timeout, timeout),
                allow_redirects=False, stream=True, verify=True,
                headers={'Accept': 'application/json', 'Cache-Control': 'no-cache'})
            if response.status_code != 200:
                self.last_reason = 'provider_unavailable'
                return None
            # No redirect is followed, even if it points to this same host.
            if response.headers.get('Location'):
                self.last_reason = 'provider_unavailable'
                return None
            content_type = response.headers.get('Content-Type', '').lower()
            is_json = 'application/json' in content_type or '+json' in content_type
            is_plain = content_type.split(';', 1)[0].strip() == 'text/plain'
            if not (is_json or is_plain):
                self.last_reason = 'invalid_response'
                return None
            length = response.headers.get('Content-Length')
            if length and (not str(length).isdigit() or int(length) > MAX_RESPONSE_BYTES):
                self.last_reason = 'invalid_response'
                return None
            chunks, size = [], 0
            for chunk in response.iter_content(chunk_size=8192):
                if self._remaining(local_deadline) <= 0:
                    return None
                size += len(chunk)
                if size > MAX_RESPONSE_BYTES:
                    self.last_reason = 'invalid_response'
                    return None
                chunks.append(chunk)
            body = b''.join(chunks).decode('utf-8-sig')
            payload = json.loads(body) if is_json else body.strip()
            if isinstance(payload, dict) and (not _recipient_matches(payload, self.expected_email)
                    or isinstance(payload.get('data'), dict) and not _recipient_matches(payload['data'], self.expected_email)):
                self.last_reason = 'wrong_recipient'
                return None
            if urlsplit(self.url).hostname != MAIL_HOST:
                payload = _generic_payload(payload)
            if not isinstance(payload, dict):
                self.last_reason = 'invalid_response'
                return None
            if not _recipient_matches(payload, self.expected_email):
                self.last_reason = 'wrong_recipient'
                return None
            # icmail's observed contract is {code: "", mailbox_id: UUID} when
            # empty, and a dedicated code field when available. mailbox_id is a
            # stable mailbox identity, NOT a per-message id or a timestamp.
            mailbox_id = None
            if urlsplit(self.url).hostname == ICMAIL_HOST:
                mailbox_id = payload.get('mailbox_id')
                if ('code' not in payload or not isinstance(mailbox_id, str)
                        or not _MAILBOX_ID.fullmatch(mailbox_id)):
                    self.last_reason = 'invalid_response'
                    return None
                mailbox_id = mailbox_id.casefold()
                if (payload.get('error') not in (None, '', False)
                        or ('success' in payload and payload['success'] is not True)):
                    self.last_reason = 'provider_error'
                    return None
                if self._mailbox_id is not None and mailbox_id != self._mailbox_id:
                    self.last_reason = 'wrong_recipient'
                    return None
                # Synthesize only the local status, never freshness evidence.
                # A code without a received_at time still needs prepare()'s
                # successful baseline and must differ from the baseline code.
                payload = dict(payload)
                if 'status' not in payload:
                    payload['status'] = 'ready' if payload['code'] else 'waiting'
            status = payload.get('status')
            if not isinstance(status, str) or status.casefold() not in _READY | _WAITING:
                self.last_reason = 'provider_error'
                return None
            code = payload.get('code')
            # Preserve leading zeros; integers, body text or six-digit years
            # are not treated as an OTP. The actual provider exposes a code
            # string in the dedicated code field.
            if code not in (None, '') and (not isinstance(code, str) or not _CODE.fullmatch(code.strip())):
                self.last_reason = 'ambiguous_code'
                return None
            code = code.strip() if isinstance(code, str) else ''
            if status.casefold() in _WAITING and code:
                self.last_reason = 'invalid_response'
                return None
            if mailbox_id is not None:
                self._mailbox_id = mailbox_id
            identity = payload.get('message_id', payload.get('id'))
            identity = str(identity) if isinstance(identity, (str, int)) and not isinstance(identity, bool) else ''
            retry = payload.get('retry_after', 2)
            retry = max(1, min(10, float(retry))) if isinstance(retry, (int, float)) and not isinstance(retry, bool) and math.isfinite(retry) else 2
            expires = payload.get('expires_in')
            expired = isinstance(expires, (int, float)) and not isinstance(expires, bool) and expires <= 0 and bool(code)
            return {'code': code, 'id': identity, 'received': _timestamp(payload.get('received_at')),
                    'retry': retry, 'expired': expired}
        except Exception:
            # HTTP exceptions embed bearer URLs. Never expose their text.
            self.last_reason = 'provider_unavailable'
            return None
        finally:
            if response is not None:
                response.close()

    def prepare(self):
        if self._used or self._closed:
            return False
        snapshot = self._read()
        if snapshot is None:
            return False
        self._prepared = True
        if snapshot['code']:
            self._baseline_hashes.add(_digest(snapshot['code']))
        if snapshot['id']:
            self._baseline_ids.add(snapshot['id'])
        self._baseline_received = snapshot['received']
        self.last_reason = 'baseline_ready'
        return True

    def poll_code(self, challenge_started_at=None, timeout_seconds=MAX_POLL_SECONDS):
        if self._used:
            self.last_reason = 'code_used'
            return None
        if self._closed or not self.url:
            self.last_reason = 'invalid_url' if not self.url else 'closed'
            return None
        if isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, (int, float)) or not 0 < timeout_seconds <= MAX_POLL_SECONDS:
            self.last_reason = 'deadline'
            return None
        local_deadline = time.monotonic() + timeout_seconds
        requested = float(challenge_started_at) if isinstance(challenge_started_at, (int, float)) and not isinstance(challenge_started_at, bool) and math.isfinite(challenge_started_at) else self.started_at
        # An email can arrive between password submit and the OTP page rendering.
        # The baseline is the stronger filter. A small wall-clock skew allowance
        # never permits reuse of the baseline code/message.
        earliest = min(self.started_at, requested) - 5
        try:
            while self._remaining(local_deadline) > 0:
                snapshot = self._read(local_deadline)
                if snapshot is not None:
                    code = snapshot['code']
                    if not code:
                        self.last_reason = 'waiting'
                    elif snapshot['expired']:
                        self.last_reason = 'stale_code'
                    elif _digest(code) in self._baseline_hashes or snapshot['id'] and snapshot['id'] in self._baseline_ids:
                        self.last_reason = 'stale_code'
                    elif snapshot['received'] is not None and (snapshot['received'] < earliest or snapshot['received'] > time.time() + 60):
                        self.last_reason = 'stale_code'
                    elif not self._prepared and snapshot['received'] is None:
                        self.last_reason = 'no_fresh_code'
                    else:
                        self._used = True
                        self.last_reason = 'code_ready'
                        return code
                delay = snapshot['retry'] if snapshot is not None else 2
                remaining = self._remaining(local_deadline)
                if remaining <= 0:
                    break
                if self.cancel_event is not None:
                    if self.cancel_event.wait(min(delay, remaining)):
                        self.last_reason = 'cancelled'
                        break
                else:
                    time.sleep(min(delay, remaining))
            if self.last_reason not in ('cancelled', 'wrong_recipient', 'stale_code', 'provider_unavailable', 'provider_error', 'invalid_response', 'ambiguous_code', 'no_fresh_code'):
                self.last_reason = 'no_fresh_code'
            return None
        finally:
            self.close()

    def close(self):
        if self._session is not None and self._owns_session and not self._closed:
            self._session.close()
        self._closed = True

