"""Read a supplied per-account mailbox code link for normal official login.

The bearer link stays in encrypted account storage. This module never prints
mail contents, URLs or codes, never receives account passwords/TOTP secrets,
and never submits a code on its own. Callers must first identify an official
email-code challenge. No CAPTCHA or other authentication factor is bypassed.
"""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import html as _html
import http.client
import ipaddress
import socket
import ssl
import json
import math
import re
import time
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit, urlunsplit

import os
import struct
import subprocess
import threading
from collections import deque

import requests


MAIL_HOST = 'hub.norelvia.com'
ICMAIL_HOST = 'icmail.jipwo.com'
ANTS_HOST = 'mail.antsgo.xyz'
WD_HOST = 'api.wdmail.top'
# Local proxy TUN fake-IP DNS (198.18.0.0/15) or unstable proxy exits can drop
# TLS to api.wdmail.top. For real network sessions we pin the resolved public
# origin IPs directly (no HTTP proxy, no fake-IP lookup) while still verifying
# the real hostname certificate over SNI, and rotate IPs on transient resets.
_WDMAIL_FALLBACK_IPS = ('172.67.219.88', '104.21.51.26')
_WDMAIL_DOH_IPS = ('223.5.5.5', '120.53.53.53')
_WDMAIL_UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
              '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')
_WDMAIL_IP_CACHE = {'ips': [], 'at': 0.0}
_WDMAIL_IP_LOCK = threading.Lock()


_NIC_CACHE = {'info': None, 'at': 0.0}
_NIC_LOCK = threading.Lock()
IP_UNICAST_IF = 31  # Windows IP_UNICAST_IF socket option


def _physical_outbound_iface(force=False):
    """Find physical default-gateway NIC (ifIndex, IPv4) so we can bypass TUN adapters.

    Only used on Windows to keep local mailbox fetching off unstable proxy nodes;
    falls back to None when unavailable (caller uses normal socket routing).
    """
    if os.name != 'nt':
        return None
    now = time.monotonic()
    with _NIC_LOCK:
        if not force and _NIC_CACHE['info'] and now - float(_NIC_CACHE['at'] or 0) < 600:
            return _NIC_CACHE['info']
    info = None
    ps_cmd = (
        "$r = Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | "
        "Where-Object { $_.NextHop -and $_.NextHop -notlike '198.18.*' -and $_.NextHop -ne '10.0.0.0' "
        "-and $_.InterfaceAlias -notmatch 'Meta|TUN|TAP|Wintun|WireGuard|Tailscale|Loopback' } | "
        "Sort-Object RouteMetric,InterfaceMetric | Select-Object -First 1; "
        "if ($r) { $a = Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $r.InterfaceIndex -ErrorAction SilentlyContinue | "
        "Where-Object { $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1; "
        "if ($a) { @{ifIndex=[int]$r.InterfaceIndex; ip=$a.IPAddress} | ConvertTo-Json -Compress } }"
    )
    try:
        out = subprocess.run(
            ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', ps_cmd],
            capture_output=True, text=True, timeout=5,
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
        )
        if out.returncode == 0 and out.stdout.strip():
            data = json.loads(out.stdout.strip())
            idx = int(data['ifIndex'])
            ip = str(data['ip'])
            ipaddress.IPv4Address(ip)
            info = (idx, ip)
    except Exception:
        info = None
    with _NIC_LOCK:
        _NIC_CACHE['info'] = info
        _NIC_CACHE['at'] = time.monotonic()
    return info


class _FixedIPHTTPSConnection(http.client.HTTPSConnection):
    """Direct HTTPS to a pinned public IP with verified SNI/hostname TLS."""

    def __init__(self, connect_ip, server_hostname, timeout=8, iface_info=None):
        super().__init__(server_hostname, port=443, timeout=timeout, context=ssl.create_default_context())
        self._connect_ip = connect_ip
        self._sni_host = server_hostname
        self._iface_info = iface_info

    def connect(self):
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            if self._iface_info is not None:
                if_index, bind_ip = self._iface_info
                sock.setsockopt(socket.IPPROTO_IP, IP_UNICAST_IF, struct.pack('!I', int(if_index)))
                if bind_ip:
                    sock.bind((bind_ip, 0))
            sock.settimeout(self.timeout)
            sock.connect((self._connect_ip, self.port))
            ctx = getattr(self, '_context', None) or ssl.create_default_context()
            self.sock = ctx.wrap_socket(sock, server_hostname=self._sni_host)
        except Exception:
            sock.close()
            raise


def _fixed_ip_https_get(host, path, ip, timeout, accept, max_bytes, iface_info=None):
    """One verified direct HTTPS GET. Returns (status, lower_headers, body) or raises."""
    if iface_info is None and host == WD_HOST:
        iface_info = _physical_outbound_iface()
    conn = _FixedIPHTTPSConnection(ip, host, timeout=timeout, iface_info=iface_info)
    try:
        conn.request('GET', path, headers={
            'Host': host,
            'Accept': accept,
            'User-Agent': _WDMAIL_UA,
            'Cache-Control': 'no-cache',
            'Connection': 'close',
        })
        resp = conn.getresponse()
        status = int(resp.status)
        headers = {str(k).lower(): str(v) for k, v in resp.getheaders()}
        body = resp.read(max_bytes + 1)
        if len(body) > max_bytes:
            raise ValueError('response too large')
        return status, headers, body
    finally:
        try:
            conn.close()
        except Exception:
            pass


def _valid_public_ip(value):
    try:
        ip = ipaddress.ip_address(str(value).strip())
    except (ValueError, TypeError):
        return None
    if not ip.is_global:
        return None
    if any(ip in net for net in _FAKE_IP_NETWORKS):
        return None
    return str(ip)


def _wdmail_resolve_real_ips(deadline_monotonic, force=False):
    """Resolve api.wdmail.top real A records via direct DoH (bypassing fake-IP DNS)."""
    now = time.monotonic()
    with _WDMAIL_IP_LOCK:
        cached = list(_WDMAIL_IP_CACHE['ips'] or [])
        fresh = (not force) and cached and now - float(_WDMAIL_IP_CACHE['at'] or 0) < 600
    if fresh:
        return cached
    iface_info = _physical_outbound_iface(force=force)
    found = []
    for doh_ip in _WDMAIL_DOH_IPS:
        if deadline_monotonic is not None and deadline_monotonic - time.monotonic() < 2:
            break
        timeout = max(1.0, min(3.5, (deadline_monotonic - time.monotonic()) if deadline_monotonic is not None else 3.5))
        try:
            status, _hdrs, body = _fixed_ip_https_get(
                'dns.alidns.com', '/resolve?name=api.wdmail.top&type=A', doh_ip,
                timeout=timeout, accept='application/dns-json', max_bytes=65536, iface_info=iface_info)
            if status != 200:
                continue
            payload = json.loads(body.decode('utf-8-sig'))
            for ans in payload.get('Answer') or []:
                if isinstance(ans, dict) and ans.get('type') == 1:
                    ip = _valid_public_ip(ans.get('data'))
                    if ip and ip not in found:
                        found.append(ip)
        except Exception:
            continue
    if not found:
        found = [ip for ip in (_valid_public_ip(v) for v in _WDMAIL_FALLBACK_IPS) if ip]
    with _WDMAIL_IP_LOCK:
        _WDMAIL_IP_CACHE['ips'] = list(found)
        _WDMAIL_IP_CACHE['at'] = time.monotonic()
    return found
_ICMAIL_QUERY = re.compile(r'token=icm_[A-Za-z0-9_-]{16,256}')
_ICMAIL_TOKEN_FULL = re.compile(r'icm_[A-Za-z0-9_-]{16,256}')
_ICMAIL_CURSOR = re.compile(r'[0-9A-Za-z_-]{1,64}')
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


_FAKE_IP_NETWORKS = (ipaddress.ip_network('198.18.0.0/15'),)


def _public_destination(url):
    """Reject localhost/private/link-local destinations before normal HTTPS I/O.

    Local proxy TUN / fake-IP DNS (Clash/Mihomo default 198.18.0.0/15, RFC 2544
    benchmarking space) maps public HTTPS domains to 198.18.x.x placeholders.
    Those placeholders are never LAN hosts, and HTTPS certificate verification
    (verify=True) plus hostname SNI still bind the TLS session to the real host.
    RFC1918, loopback, CGNAT (100.64.0.0/10) and link-local addresses stay blocked.
    """
    try:
        host = urlsplit(url).hostname
        addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
        if not addresses:
            return False
        for row in addresses:
            ip = ipaddress.ip_address(row[4][0])
            if any(ip in net for net in _FAKE_IP_NETWORKS):
                continue
            if not ip.is_global:
                return False
        return True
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
        self._preparing = False
        self._baseline_hashes = set()
        self._baseline_ids = set()
        self._baseline_received = None
        self._mailbox_id = None
        self._ants_baseline_ids = set()
        self._wdmail_baseline_ids = set()
        self._wdmail_checked_ids = set()
        self._browser_preferred = False
        self._b_pw = None
        self._b_browser = None
        self._b_ctx = None
        self._b_page = None
        self._b_net = deque(maxlen=20)
        self._b_last_load = 0.0
        self._b_last_click = 0.0
        self._b_loaded_once = False
        self._ants_checked_ids = set()
        self._icmail_mode = None
        self._icmail_baseline_cursors = set()
        self._icmail_checked_cursors = set()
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
        if (urlsplit(self.url).hostname or '').lower() == ANTS_HOST:
            return self._read_antsgo(local_deadline)
        if (urlsplit(self.url).hostname or '').lower() == WD_HOST:
            return self._read_wdmail(local_deadline)
        if (urlsplit(self.url).hostname or '').lower() == ICMAIL_HOST:
            return self._read_icmail(local_deadline)
        if self._browser_preferred and self._owns_session:
            return self._read_browser_page(local_deadline)
        response = None
        try:
            # The injected transport used by offline tests owns resolution.
            if self._owns_session and not _public_destination(self.url):
                self.last_reason = 'provider_unavailable'
                return None
            session = self._transport()
            session.cookies.clear()
            timeout = max(.1, min(10, remaining / 2))
            response = session.get(self.url, timeout=(timeout, timeout),
                allow_redirects=False, stream=True, verify=True,
                headers={'Accept': 'application/json', 'Cache-Control': 'no-cache'})
            if response.status_code != 200:
                self.last_reason = 'provider_unavailable'
                if self._owns_session and response.status_code in (301, 302, 303, 307, 308, 403, 404):
                    self._browser_preferred = True
                    return self._read_browser_page(local_deadline)
                return None
            # Redirects or HTML pages are opened by the real headless browser so
            # JS rendering and public redirects behave just like user opening the link.
            if response.headers.get('Location'):
                self.last_reason = 'provider_unavailable'
                if self._owns_session:
                    self._browser_preferred = True
                    return self._read_browser_page(local_deadline)
                return None
            content_type = response.headers.get('Content-Type', '').lower()
            is_json = 'application/json' in content_type or '+json' in content_type
            is_plain = content_type.split(';', 1)[0].strip() == 'text/plain'
            if not (is_json or is_plain):
                self.last_reason = 'invalid_response'
                if self._owns_session:
                    self._browser_preferred = True
                    return self._read_browser_page(local_deadline)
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
                if self._owns_session:
                    self._browser_preferred = True
                    return self._read_browser_page(local_deadline)
                return None
            if not _recipient_matches(payload, self.expected_email):
                self.last_reason = 'wrong_recipient'
                return None
            mailbox_id = None
            status = payload.get('status')
            if not isinstance(status, str) or status.casefold() not in _READY | _WAITING:
                self.last_reason = 'provider_error'
                if self._owns_session and urlsplit(self.url).hostname != MAIL_HOST:
                    self._browser_preferred = True
                    return self._read_browser_page(local_deadline)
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
            if self._owns_session:
                self._browser_preferred = True
                return self._read_browser_page(local_deadline)
            return None
        finally:
            if response is not None:
                response.close()

    def _icmail_http_json(self, url, local_deadline, bearer=''):
        """Bounded HTTPS GET returning (json_payload, status_code); never logs URLs/tokens."""
        remaining = self._remaining(local_deadline)
        if remaining <= 0:
            return None, 0
        response = None
        try:
            if self._owns_session and not _public_destination(url):
                self.last_reason = 'provider_unavailable'
                return None, 0
            session = self._transport()
            session.cookies.clear()
            timeout = max(.2, min(10.0, remaining / 2))
            headers = {'Accept': 'application/json', 'Cache-Control': 'no-cache'}
            if bearer:
                headers['Authorization'] = 'Bearer ' + bearer
            response = session.get(url, timeout=(timeout, timeout),
                allow_redirects=False, stream=True, verify=True, headers=headers)
            status_code = response.status_code
            if response.headers.get('Location'):
                self.last_reason = 'provider_unavailable'
                return None, status_code
            if status_code != 200:
                self.last_reason = 'provider_unavailable'
                return None, status_code
            content_type = response.headers.get('Content-Type', '').lower()
            if 'application/json' not in content_type and '+json' not in content_type:
                self.last_reason = 'invalid_response'
                return None, status_code
            length = response.headers.get('Content-Length')
            if length and (not str(length).isdigit() or int(length) > MAX_RESPONSE_BYTES):
                self.last_reason = 'invalid_response'
                return None, status_code
            chunks, size = [], 0
            for chunk in response.iter_content(chunk_size=8192):
                if self._remaining(local_deadline) <= 0:
                    return None, status_code
                size += len(chunk)
                if size > MAX_RESPONSE_BYTES:
                    self.last_reason = 'invalid_response'
                    return None, status_code
                chunks.append(chunk)
            payload = json.loads(b''.join(chunks).decode('utf-8-sig'))
            return payload, status_code
        except Exception:
            self.last_reason = 'provider_unavailable'
            return None, 0
        finally:
            if response is not None:
                response.close()

    def _icmail_token(self):
        try:
            qs = parse_qs(urlsplit(self.url).query)
            tok = (qs.get('token') or [''])[0]
            return tok if _ICMAIL_TOKEN_FULL.fullmatch(tok) else ''
        except Exception:
            return ''

    def _icmail_legacy_snapshot_from_payload(self, payload):
        """Original /v1/code {code, mailbox_id} contract."""
        if not isinstance(payload, dict):
            self.last_reason = 'invalid_response'
            return None
        payload = _generic_payload(payload)
        if not isinstance(payload, dict):
            self.last_reason = 'invalid_response'
            return None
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
        payload = dict(payload)
        if 'status' not in payload:
            payload['status'] = 'ready' if payload['code'] else 'waiting'
        status = payload.get('status')
        if not isinstance(status, str) or status.casefold() not in _READY | _WAITING:
            self.last_reason = 'provider_error'
            return None
        code = payload.get('code')
        if code not in (None, '') and (not isinstance(code, str) or not _CODE.fullmatch(code.strip())):
            self.last_reason = 'ambiguous_code'
            return None
        code = code.strip() if isinstance(code, str) else ''
        if status.casefold() in _WAITING and code:
            self.last_reason = 'invalid_response'
            return None
        self._mailbox_id = mailbox_id
        identity = payload.get('message_id', payload.get('id'))
        identity = str(identity) if isinstance(identity, (str, int)) and not isinstance(identity, bool) else ''
        retry = payload.get('retry_after', 2)
        retry = max(1, min(10, float(retry))) if isinstance(retry, (int, float)) and not isinstance(retry, bool) and math.isfinite(retry) else 2
        expires = payload.get('expires_in')
        expired = isinstance(expires, (int, float)) and not isinstance(expires, bool) and expires <= 0 and bool(code)
        return {'code': code, 'id': identity, 'received': _timestamp(payload.get('received_at')),
                'retry': retry, 'expired': expired}

    def _read_icmail(self, local_deadline=None):
        """Read icmail via official /v1/inbox/messages Bearer API (same as pickup page).

        Legacy /v1/code returns {"code": ""} even when OTP mails exist in the inbox;
        the pickup inbox API exposes every message with cursor + ISO received_at.
        """
        tok = self._icmail_token()
        if self._icmail_mode == 'legacy' or not tok:
            payload, _ = self._icmail_http_json(self.url, local_deadline)
            return self._icmail_legacy_snapshot_from_payload(payload)

        inbox_url = 'https://icmail.jipwo.com/v1/inbox/messages'
        payload, _ = self._icmail_http_json(inbox_url, local_deadline, bearer=tok)
        if isinstance(payload, dict) and isinstance(payload.get('messages'), list):
            self._icmail_mode = 'inbox'
            return self._icmail_inbox_snapshot(payload, local_deadline, tok)

        # Legacy fallback contract (or old offline unit fixture returning {code, mailbox_id})
        self._icmail_mode = 'legacy'
        if payload is not None:
            return self._icmail_legacy_snapshot_from_payload(payload)
        legacy_payload, _ = self._icmail_http_json(self.url, local_deadline)
        return self._icmail_legacy_snapshot_from_payload(legacy_payload)

    def _icmail_inbox_snapshot(self, first_payload, local_deadline, tok):
        inbox_email = str(first_payload.get('email') or '').strip().casefold()
        if inbox_email and inbox_email != self.expected_email:
            self.last_reason = 'wrong_recipient'
            return None

        messages = list(first_payload.get('messages') or [])
        if self._preparing:
            # Collect all inbox cursors as baseline so old codes are never reused
            next_before = first_payload.get('next_before')
            pages = 0
            while next_before is not None and pages < 5 and self._remaining(local_deadline) > 2:
                page_url = 'https://icmail.jipwo.com/v1/inbox/messages?' + urlencode({'before': next_before})
                page_data, _ = self._icmail_http_json(page_url, local_deadline, bearer=tok)
                if not isinstance(page_data, dict) or not isinstance(page_data.get('messages'), list):
                    break
                messages.extend(page_data['messages'])
                next_before = page_data.get('next_before')
                pages += 1
            for m in messages:
                if isinstance(m, dict) and m.get('cursor') is not None:
                    self._icmail_baseline_cursors.add(str(m['cursor']))
            return {'code': '', 'id': '', 'received': time.time(), 'retry': 2, 'expired': False}

        now_wall = time.time()
        candidates = []
        for m in messages:
            if not isinstance(m, dict) or m.get('cursor') is None:
                continue
            cid = str(m['cursor'])
            if not _ICMAIL_CURSOR.fullmatch(cid):
                continue
            if cid in self._icmail_baseline_cursors or cid in self._icmail_checked_cursors:
                continue
            received = _timestamp(m.get('received_at'))
            # Only consider codes received at/after this login session started (allow 30s clock skew)
            if received is not None and (received < self.started_at - 30 or received > now_wall + 60):
                self._icmail_checked_cursors.add(cid)
                continue
            subj = str(m.get('subject') or '').casefold()
            if 'new sign-in' in subj or not ('code' in subj or 'verification' in subj or '验证码' in subj):
                self._icmail_checked_cursors.add(cid)
                continue
            candidates.append((cid, received))

        for cid, received in candidates[:3]:
            if self._remaining(local_deadline) <= 1:
                break
            self._icmail_checked_cursors.add(cid)
            detail_url = 'https://icmail.jipwo.com/v1/inbox/messages/' + cid
            det, _ = self._icmail_http_json(detail_url, local_deadline, bearer=tok)
            if not isinstance(det, dict):
                continue
            if det.get('body_status') not in (None, 'available'):
                continue
            raw_text = str(det.get('body') or '') + ' ' + str(det.get('body_html') or '')
            clean = _html.unescape(re.sub(r'<[^>]+>', ' ', raw_text))
            for zw in ('\u200b', '\u200c', '\u200d', '\u2060', '\ufeff'):
                clean = clean.replace(zw, '')
            found = set(re.findall(r'(?<![0-9])([0-9]{6})(?![0-9])', clean))
            if len(found) == 1:
                code = next(iter(found))
                if _CODE.fullmatch(code):
                    return {'code': code, 'id': cid, 'received': received if received is not None else now_wall,
                            'retry': 2, 'expired': False}

        return {'code': '', 'id': '', 'received': None, 'retry': 2, 'expired': False}

    def _ants_http_get(self, url, local_deadline, accept):
        """Bounded same-origin HTML fetch for antsgo mail pages; never exposes URLs."""
        remaining = self._remaining(local_deadline)
        if remaining <= 0:
            return None
        response = None
        try:
            if self._owns_session and not _public_destination(url):
                self.last_reason = 'provider_unavailable'
                return None
            session = self._transport()
            session.cookies.clear()
            timeout = max(.5, min(10.0, remaining / 2))
            response = session.get(url, timeout=(timeout, timeout),
                allow_redirects=False, stream=True, verify=True,
                headers={'Accept': accept, 'Cache-Control': 'no-cache'})
            if response.status_code != 200 or response.headers.get('Location'):
                self.last_reason = 'provider_unavailable'
                return None
            content_type = response.headers.get('Content-Type', '').lower()
            base_type = content_type.split(';', 1)[0].strip()
            if base_type not in ('text/html', 'application/xhtml+xml'):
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
            return b''.join(chunks).decode('utf-8-sig')
        except Exception:
            self.last_reason = 'provider_unavailable'
            return None
        finally:
            if response is not None:
                response.close()

    @staticmethod
    def _clean_ants_text(raw):
        text = _html.unescape(re.sub(r'<[^>]+>', ' ', raw or ''))
        for zw in ('\u200b', '\u200c', '\u200d', '\u2060', '\ufeff'):
            text = text.replace(zw, '')
        return re.sub(r'\s+', ' ', text).strip()

    @classmethod
    def _looks_like_ants_code_mail(cls, subject, sender):
        s, snd = subject.casefold(), sender.casefold()
        non_code = ('new sign-in', 'sign-in to', 'chào mừng', 'welcome',
                    'kế hoạch', 'receipt', 'invoice', 'payment', 'billing')
        if any(k in s for k in non_code):
            return False
        return ('openai' in snd or any(k in s for k in ('code', 'verification', '验证码', 'mã', '認証', 'コード')))

    @classmethod
    def _extract_ants_code(cls, html_text, subject):
        pre_blocks = re.findall(r'<pre\b[^>]*>([\s\S]*?)</pre>', html_text, re.I)
        body = cls._clean_ants_text(' '.join(pre_blocks)) if pre_blocks else cls._clean_ants_text(html_text)
        candidates = set()
        # 1) Standalone 6-digit code in subject
        candidates.update(re.findall(r'(?<![0-9])([0-9]{6})(?![0-9])', cls._clean_ants_text(subject)))
        # 2) Body contexts: explicit code keywords or short dedicated code line
        for kw in ('verification code', 'code', '验证码', 'verification', 'mã xác', 'mã'):
            for m in re.finditer(re.escape(kw), body, re.I):
                window = body[max(0, m.start() - 12):m.end() + 80]
                for num in re.findall(r'(?<![0-9])([0-9]{6})(?![0-9])', window):
                    candidates.add(num)
                # Support digit-by-digit spacing such as 1 2 3 4 5 6 or 123 456
                for grp in re.findall(r'(?:[0-9][ \t.]*?){6}', window):
                    digits = re.sub(r'\D', '', grp)
                    if len(digits) == 6:
                        candidates.add(digits)
        # Only accept an unambiguous single code
        if len(candidates) == 1:
            code = next(iter(candidates))
            if _CODE.fullmatch(code):
                return code
        return ''

    def _wdmail_api_url(self):
        parts = urlsplit(self.url)
        qs = parse_qs(parts.query)
        e_val = (qs.get('e') or [''])[0]
        if not e_val:
            # Maybe f=json already present or email passed directly
            e_val = (qs.get('email') or [''])[0]
        if not e_val:
            return ''
        return 'https://api.wdmail.top/m?' + urlencode({'f': 'json', 'e': e_val})

    def _wdmail_http_json(self, url, local_deadline):
        remaining = self._remaining(local_deadline)
        if remaining <= 0:
            return None
        if self._owns_session:
            return self._wdmail_direct_json(url, local_deadline)
        response = None
        try:
            if self._owns_session and not _public_destination(url):
                self.last_reason = 'provider_unavailable'
                return None
            session = self._transport()
            session.cookies.clear()
            timeout = max(.5, min(10.0, remaining / 2))
            response = session.get(url, timeout=(timeout, timeout),
                allow_redirects=False, stream=True, verify=True,
                headers={'Accept': 'application/json', 'Cache-Control': 'no-cache',
                         'User-Agent': 'Mozilla/5.0'})
            if response.status_code != 200 or response.headers.get('Location'):
                self.last_reason = 'provider_unavailable'
                return None
            content_type = response.headers.get('Content-Type', '').lower()
            if 'json' not in content_type:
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
            return json.loads(b''.join(chunks).decode('utf-8-sig'))
        except Exception:
            self.last_reason = 'provider_unavailable'
            return None
        finally:
            if response is not None:
                response.close()

    def _wdmail_direct_json(self, url, local_deadline):
        """Fetch wdmail JSON directly on verified real IPs, retrying past proxy resets."""
        parts = urlsplit(url)
        if parts.scheme != 'https' or (parts.hostname or '').lower() != WD_HOST:
            self.last_reason = 'invalid_url'
            return None
        path = (parts.path or '/m') + (('?' + parts.query) if parts.query else '')
        ips = _wdmail_resolve_real_ips(local_deadline)
        if not ips:
            self.last_reason = 'provider_unavailable'
            return None
        iface_info = _physical_outbound_iface()
        start_idx = getattr(self, '_wdmail_ip_idx', 0)
        self._wdmail_ip_idx = start_idx + 1
        ordered = ips[start_idx % len(ips):] + ips[:start_idx % len(ips)]
        max_attempts = max(8, len(ordered) * 3)
        for attempt in range(max_attempts):
            remaining = self._remaining(local_deadline)
            if remaining <= 0.4:
                break
            if self.cancel_event is not None and self.cancel_event.is_set():
                self.last_reason = 'cancelled'
                return None
            if attempt == 3:
                # Network or NIC may have changed: refresh route and DNS once.
                iface_info = _physical_outbound_iface(force=True)
                refreshed = _wdmail_resolve_real_ips(local_deadline, force=True)
                if refreshed:
                    ordered = refreshed + [i for i in ordered if i not in refreshed]
            ip = ordered[attempt % len(ordered)]
            timeout = max(1.0, min(6.0, remaining / 2))
            try:
                status, headers, body = _fixed_ip_https_get(
                    WD_HOST, path, ip, timeout=timeout,
                    accept='application/json, */*;q=0.5', max_bytes=MAX_RESPONSE_BYTES, iface_info=iface_info)
                if status == 200 and 'location' not in headers and 'json' in headers.get('content-type', '').lower():
                    try:
                        return json.loads(body.decode('utf-8-sig'))
                    except Exception:
                        self.last_reason = 'invalid_response'
                        return None
                self.last_reason = 'provider_unavailable'
            except Exception:
                self.last_reason = 'provider_unavailable'
            delay = min(0.3, max(0.0, self._remaining(local_deadline) - 0.1))
            if delay > 0:
                if self.cancel_event is not None:
                    if self.cancel_event.wait(delay):
                        self.last_reason = 'cancelled'
                        return None
                else:
                    time.sleep(delay)
        if self.last_reason != 'cancelled':
            self.last_reason = 'provider_unavailable'
        return None

    @staticmethod
    def _wdmail_extract_code(subject, body):
        raw = _html.unescape(str(body or ''))
        # Strip <style>/<script> first, then tags
        raw = re.sub(r'<(?:script|style)\b[^>]*>[\s\S]*?</(?:script|style)>', ' ', raw, flags=re.I)
        raw = _html.unescape(re.sub(r'<[^>]+>', ' ', raw))
        text = subject + '\n' + re.sub(r'\s+', ' ', raw)
        # Remove URLs and long alphanumeric tokens so tracking links never yield false 6-digit codes
        text = re.sub(r'https?://\S+', ' ', text, flags=re.I)
        text = re.sub(r'\b(?=\w*\d)(?=\w*[A-Za-z])\w{7,}\b', ' ', text)
        kw = re.compile(
            r'(?:verification\s*code|login\s*code|security\s*code|one[- ]time\s*code|your\s*code|code\s*(?:is|:)|enter\s*this\s*code|验证码(?:是|为|：|:)?|校验码)\D{0,15}([0-9]{6})(?![0-9])',
            re.I)
        m = kw.search(text)
        if m:
            return m.group(1)
        m2 = re.search(r'(?<![0-9])([0-9]{6})(?![0-9])', text)
        return m2.group(1) if m2 else ''

    # ------------------------------------------------------------------
    # Universal browser mail reader ("open the link and read the code")
    # Runs only for real network sessions (_owns_session); offline tests
    # injecting a fake HTTP session never start a browser.
    # ------------------------------------------------------------------
    def _close_browser_quietly(self):
        for obj, meth in ((self._b_ctx, 'close'), (self._b_browser, 'close')):
            try:
                if obj is not None:
                    getattr(obj, meth)()
            except Exception:
                pass
        try:
            if self._b_pw is not None:
                self._b_pw.stop()
        except Exception:
            pass
        self._b_ctx = None
        self._b_browser = None
        self._b_pw = None
        self._b_page = None
        self._b_loaded_once = False
        self._b_last_load = 0.0

    def _on_b_response(self, resp):
        # Never call blocking Playwright methods inside event callbacks.
        try:
            self._b_net.append(resp)
        except Exception:
            pass

    def _ensure_browser(self):
        if self._b_page is not None:
            try:
                if not self._b_page.is_closed():
                    return
            except Exception:
                pass
        self._close_browser_quietly()
        import contextlib
        try:
            from oauth_flow import browser_spawn_guard as _bsg
        except Exception:
            _bsg = contextlib.nullcontext
        from playwright.sync_api import sync_playwright
        with _bsg():
            self._b_pw = sync_playwright().start()
        chrome_exe = r'C:\Program Files\Google\Chrome\Application\chrome.exe'
        if not os.path.exists(chrome_exe):
            chrome_exe = r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe'
        args = [
            '--disable-blink-features=AutomationControlled',
            '--no-first-run', '--no-default-browser-check',
            '--disable-quic', '--disable-sync',
        ]
        launch_kw = dict(headless=True, args=args)
        if os.path.exists(chrome_exe):
            launch_kw['executable_path'] = chrome_exe
        try:
            with _bsg():
                self._b_browser = self._b_pw.chromium.launch(**launch_kw)
        except Exception:
            self._close_browser_quietly()
            raise
        ver = str(getattr(self._b_browser, 'version', '') or '131.0.0.0')
        ua = f'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{ver} Safari/537.36'
        self._b_ctx = self._b_browser.new_context(
            user_agent=ua, locale='zh-CN', viewport={'width': 1280, 'height': 900},
        )
        self._b_page = self._b_ctx.new_page()
        self._b_page.on('response', self._on_b_response)
        self._b_loaded_once = False

    def _browser_open_url(self, force=False):
        page = self._b_page
        if not self._b_loaded_once or force:
            page.goto(self.url, wait_until='domcontentloaded', timeout=20000)
            self._b_loaded_once = True
            self._b_last_load = time.time()
            page.wait_for_timeout(1800)
            return

    def _browser_click_refresh(self):
        now = time.monotonic()
        if now - self._b_last_click < 6:
            return False
        rx = re.compile(
            r'^(?:获取验证码|获取邮件|获取邮箱|提取验证码|取码|查询|查询邮件|查收邮件|刷新|刷新邮件|刷新列表|'
            r'检查新邮件|读取邮件|同步|Receive|Get Code|Get Mail|Check Mail|Refresh|Reload|Fetch|Update)$', re.I)
        try:
            for el in self._b_page.locator('button, a, [role="button"], input[type="button"], input[type="submit"]').all():
                try:
                    if not el.is_visible() or not el.is_enabled():
                        continue
                    label = (el.inner_text(timeout=300) or '').strip()
                    if not label:
                        label = (el.get_attribute('value') or el.get_attribute('title') or '').strip()
                    if rx.fullmatch(label):
                        el.click(timeout=1500)
                        self._b_last_click = now
                        self._b_page.wait_for_timeout(2000)
                        self._b_last_load = time.time()
                        return True
                except Exception:
                    continue
        except Exception:
            pass
        return False

    @staticmethod
    def _clean_mail_text(raw):
        s = _html.unescape(str(raw or ''))
        s = re.sub(r'<(?:script|style)\b[^>]*>[\s\S]*?</(?:script|style)>', ' ', s, flags=re.I)
        s = _html.unescape(re.sub(r'<[^>]+>', ' ', s))
        s = re.sub(r'https?://\S+', ' ', s, flags=re.I)
        s = re.sub(r'\S+@\S+', ' ', s)
        s = re.sub(r'\d{4}[-/]\d{1,2}[-/]\d{1,2}', ' ', s)
        s = re.sub(r'\d{1,2}:\d{2}(?::\d{2})?', ' ', s)
        # Join 6 digits split across separate spans ("1 2 3 4 5 6")
        s = re.sub(r'(?<!\d)((?:\d[\s\u00a0]+){5}\d)(?!\s*\d)',
                   lambda m: re.sub(r'\s+', '', m.group(1)), s)
        return re.sub(r'[ \t\u00a0]+', ' ', s)

    def _browser_candidates(self, include_weak=False):
        parts = []
        try:
            parts.append(self._b_page.locator('body').inner_text(timeout=3000))
        except Exception:
            pass
        for resp in list(self._b_net)[-12:]:
            try:
                ct = (resp.headers.get('content-type') or '').lower()
                if 'json' not in ct and 'text' not in ct:
                    continue
                txt = resp.text()
                if txt and len(txt) <= 200000:
                    parts.append(txt)
            except Exception:
                pass
        text = self._clean_mail_text('\n'.join(parts))
        scored = []
        seen = set()
        for m in re.finditer(r'(?<!\d)(\d{6})(?!\d)', text):
            code = m.group(1)
            if code in seen:
                continue
            ctx = text[max(0, m.start() - 90):m.end() + 90].lower()
            score = 0
            if re.search(r'login\s*code|verification\s*code|security\s*code|temporary.*login.*code|'
                         r'one[- ]time\s*(?:code|password)|passcode|code\s*(?:is|:)|enter\s*this\s*code|'
                         r'验证码|校验码|动态密码|登录码', ctx):
                score += 12
            if 'openai' in ctx or 'chatgpt' in ctx:
                score += 5
            if re.search(r'订单|金额|amount|order\s*(?:id|no)|手机号', ctx):
                score -= 8
            if include_weak or score >= 12:
                seen.add(code)
                scored.append((score, code))
        scored.sort(key=lambda x: -x[0])
        return [c for _, c in scored]

    def _read_browser_page(self, local_deadline=None):
        try:
            if self._owns_session and not _public_destination(self.url):
                self.last_reason = 'provider_unavailable'
                return None
            self._ensure_browser()
            if self._preparing:
                self._browser_open_url(force=True)
                self._browser_click_refresh()
                # Block every 6-digit number currently visible on page as baseline
                raw_txt = ''
                try:
                    raw_txt = self._b_page.locator('body').inner_text(timeout=3000)
                except Exception:
                    pass
                clean = self._clean_mail_text(raw_txt)
                for c in re.findall(r'(?<!\d)(\d{6})(?!\d)', clean):
                    self._baseline_hashes.add(_digest(c))
                self.last_reason = 'baseline_ready'
                return {'code': '', 'id': 'br_base', 'received': time.time(), 'retry': 4, 'expired': False}

            # Poll mode: inspect current DOM first; refresh or click fetch when needed
            if not self._b_loaded_once:
                self._browser_open_url(force=True)
            codes = self._browser_candidates(include_weak=False)
            fresh = [c for c in codes if _digest(c) not in self._baseline_hashes]
            if not fresh:
                clicked = self._browser_click_refresh()
                if time.time() - self._b_last_load > 6:
                    try:
                        self._b_page.goto(self.url, wait_until='domcontentloaded', timeout=15000)
                        self._b_last_load = time.time()
                        self._b_page.wait_for_timeout(1800)
                    except Exception:
                        pass
                codes = self._browser_candidates(include_weak=False)
                fresh = [c for c in codes if _digest(c) not in self._baseline_hashes]

            if fresh:
                best = fresh[0]
                self.last_reason = 'code_ready'
                return {'code': best, 'id': 'br_' + _digest(best).hex()[:16],
                        'received': time.time(), 'retry': 4, 'expired': False}
            self.last_reason = 'browser_waiting'
            return {'code': '', 'id': '', 'received': None, 'retry': 4, 'expired': False}
        except Exception as exc:
            self.last_reason = 'browser_error'
            try:
                import traceback as _tb
                last = _tb.extract_tb(exc.__traceback__)[-1]
                self.last_error_detail = f'{type(exc).__name__}@{last.lineno}'
            except Exception:
                self.last_error_detail = type(exc).__name__
            self._close_browser_quietly()
            return {'code': '', 'id': '', 'received': None, 'retry': 3, 'expired': False}

    def _read_wdmail(self, local_deadline=None):
        """Read api.wdmail.top via its official ?f=json inbox API with baseline message-id dedup."""
        api_url = self._wdmail_api_url()
        if not api_url:
            self.last_reason = 'invalid_url'
            return None
        payload = self._wdmail_http_json(api_url, local_deadline)
        if not isinstance(payload, dict):
            return None
        if payload.get('code') != 0 or not isinstance(payload.get('data'), dict):
            self.last_reason = 'provider_error'
            return None
        data = payload['data']
        if not _recipient_matches(data, self.expected_email):
            self.last_reason = 'wrong_recipient'
            return None
        raw_msgs = data.get('messages')
        if not isinstance(raw_msgs, list):
            self.last_reason = 'invalid_response'
            return None

        rows = []
        for item in raw_msgs[:50]:
            if isinstance(item, str):
                item = {'body': item}
            if not isinstance(item, dict):
                continue
            def g(*keys):
                for k in keys:
                    v = item.get(k)
                    if isinstance(v, str) and v:
                        return v
                    if isinstance(v, (int, float)) and not isinstance(v, bool) and v:
                        return str(v)
                return ''
            subject = g('subject', 'title', 'Subject')
            sender = g('from', 'sender', 'from_address', 'fromAddress', 'From')
            parts_text = [g('text', 'plain', 'text_body', 'body_text', 'preview', 'snippet')]
            body_raw = item.get('body')
            if isinstance(body_raw, str):
                parts_text.append(body_raw)
            elif isinstance(body_raw, dict):
                parts_text.append(g('text', 'plain') or '')
            for hk in ('html', 'html_body', 'body_html', 'content', 'Content'):
                hv = item.get(hk)
                if isinstance(hv, str) and hv:
                    parts_text.append(hv)
            content = '\n'.join(x for x in parts_text if x)
            date_raw = ''
            for dk in ('received_at', 'receivedAt', 'date', 'created_at', 'createdAt', 'timestamp', 'time', 'Date'):
                dv = item.get(dk)
                if isinstance(dv, (str, int, float)) and not isinstance(dv, bool) and dv not in ('', 0):
                    date_raw = dv
                    break
            ts = _timestamp(date_raw)
            if ts is None and isinstance(date_raw, str):
                try:
                    from email.utils import parsedate_to_datetime
                    ts = parsedate_to_datetime(date_raw).timestamp()
                except Exception:
                    ts = None
            mid = g('id', 'message_id', 'messageId', 'mid', 'uid', 'uuid')
            if not mid:
                mid = hashlib.sha256((subject + '|' + sender + '|' + str(date_raw) + '|' + content[:200]).encode('utf-8', errors='ignore')).hexdigest()[:32]
            rows.append({'id': mid, 'subject': subject, 'sender': sender, 'body': content, 'received': ts})

        if self._preparing:
            self._wdmail_baseline_ids.update(r['id'] for r in rows)
            self.last_reason = 'baseline_ready'
            return {'code': '', 'id': '', 'received': time.time(), 'retry': 4, 'expired': False}

        fresh = [r for r in rows if r['id'] not in self._wdmail_baseline_ids and r['id'] not in self._wdmail_checked_ids]
        # Newest first when timestamps exist
        fresh.sort(key=lambda r: (r['received'] is not None, r['received'] or 0), reverse=True)
        for r in fresh[:8]:
            self._wdmail_checked_ids.add(r['id'])
            blob = (r['sender'] + ' ' + r['subject']).lower()
            if not any(k in blob for k in ('openai', 'chatgpt', 'verification', 'verify', 'code', '验证码', '验证', 'sign')):
                continue
            code = self._wdmail_extract_code(r['subject'], r['body'])
            if code and _CODE.fullmatch(code):
                self.last_reason = 'code_ready'
                return {'code': code, 'id': r['id'], 'received': r['received'] or time.time(), 'retry': 3, 'expired': False}
        return {'code': '', 'id': '', 'received': None, 'retry': 4, 'expired': False}

    def _read_antsgo(self, local_deadline=None):
        """Read mail.antsgo.xyz HTML inbox by unique deliveryId baseline."""
        try:
            parts = urlsplit(self.url)
            qs = parse_qs(parts.query)
            code_val = (qs.get('code') or [''])[0]
            mail_val = (qs.get('mail') or [''])[0]
        except Exception:
            code_val = mail_val = ''
        if not code_val or not mail_val:
            self.last_reason = 'invalid_url'
            return None
        history_url = 'https://mail.antsgo.xyz/history?' + urlencode({'code': code_val, 'mail': mail_val})
        page = self._ants_http_get(history_url, local_deadline, 'text/html,application/xhtml+xml')
        if page is None:
            return None
        rows = []
        nav_m = re.search(r'<nav\b[^>]*class="[^"]*\bmessage-list\b[^"]*"[^>]*>([\s\S]*?)</nav>', page, re.I)
        nav_html = nav_m.group(1) if nav_m else page
        for a_m in re.finditer(r'<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)</a>', nav_html, re.I):
            href = _html.unescape(a_m.group(1))
            inner = a_m.group(2)
            id_m = re.search(r'(?:[?&])deliveryId=([0-9a-fA-F]{16,128})', href)
            if not id_m:
                continue
            rid = id_m.group(1).lower()

            def span_text(cls_name):
                sm = re.search(r'<span\b[^>]*class="[^"]*\b' + cls_name + r'\b[^"]*"[^>]*>([\s\S]*?)</span>', inner, re.I)
                return self._clean_ants_text(sm.group(1)) if sm else ''

            rows.append({'id': rid, 'href': href,
                         'subject': span_text('message-subject'),
                         'sender': span_text('message-sender')})
        if self._preparing:
            self._ants_baseline_ids.update(r['id'] for r in rows)
            self.last_reason = 'baseline_ready'
            return {'code': '', 'id': '', 'received': time.time(), 'retry': 4, 'expired': False}

        fresh_rows = [r for r in rows
                      if r['id'] not in self._ants_baseline_ids and r['id'] not in self._ants_checked_ids]
        for row in fresh_rows[:5]:
            if self._remaining(local_deadline) <= 1:
                break
            self._ants_checked_ids.add(row['id'])
            if not self._looks_like_ants_code_mail(row['subject'], row['sender']):
                continue
            detail_url = urljoin('https://mail.antsgo.xyz', row['href'])
            detail = self._ants_http_get(detail_url, local_deadline, 'text/html')
            if detail is None:
                continue
            code = self._extract_ants_code(detail, row['subject'])
            if code:
                self.last_reason = 'code_ready'
                return {'code': code, 'id': row['id'], 'received': time.time(), 'retry': 3, 'expired': False}
        return {'code': '', 'id': '', 'received': None, 'retry': 4, 'expired': False}

    def prepare(self):
        if self._used or self._closed:
            return False
        self._preparing = True
        try:
            snapshot = self._read()
        finally:
            self._preparing = False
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
            # Keep the session and its baseline alive after a timed-out round so
            # the caller may poll again within the same login session. Only close
            # once a code has been consumed; outer authorize flow always calls close().
            if self._used:
                self.close()

    def close(self):
        if self._session is not None and self._owns_session and not self._closed:
            self._session.close()
        self._close_browser_quietly()
        self._closed = True

