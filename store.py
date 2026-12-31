"""Encrypted local account queue. Passwords, TOTP seeds and tokens never leave this store via list APIs."""
from __future__ import annotations

import base64
from contextlib import contextmanager
import csv
from datetime import datetime, timezone
import io
import json
from pathlib import Path
import re
import sqlite3
import uuid
from urllib.parse import urlsplit, unquote

import pyotp

from security import safe_message

ERROR_CODES = frozenset(('account_deactivated', 'totp_rejected', 'invalid_password',
    'manual_required', 'email_otp_required', 'sms_otp_required', 'sso_required',
    'captcha_required', 'page_unrecognized', 'timeout', 'cancelled', 'browser_failed',
    'identity_mismatch', 'invalid_tokens', 'store_error', 'authorization_failed',
    'network_error', 'callback_error', 'port_in_use', 'invalid_totp', 'oauth_failed',
    'callback_port_busy', 'token_exchange_failed', 'oauth_denied', 'invalid_token_response',
    'invalid_account', 'invalid_browser', 'invalid_proxy', 'browser_closed',
    'browser_verification_required', 'navigation_failed'))

STATUSES = ('pending', 'running', 'needs_manual', 'success', 'failed', 'cancelled')


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def normalize_totp(value: str) -> str:
    value = str(value or '').strip()
    if not value:
        return ''
    if value.lower().startswith(('http://', 'https://')):
        # Some account lists contain a 2fa.live/tok/<BASE32> convenience link.
        # Extract locally: NEVER request that service or transmit the secret.
        try:
            link = urlsplit(value)
            segments = [unquote(s) for s in link.path.split('/') if s]
            if (link.hostname != '2fa.live' or link.username or link.password or
                    link.query or link.fragment or len(segments) != 2 or segments[0] != 'tok'):
                raise ValueError()
            value = segments[1]
        except (ValueError, TypeError):
            raise ValueError('2FA 网址格式不支持，请填写长期密钥或 otpauth 链接') from None
    if value.lower().startswith('otpauth://'):
        parsed = pyotp.parse_uri(value)
        if not isinstance(parsed, pyotp.TOTP):
            raise ValueError('仅支持 TOTP，不支持 HOTP')
        # Preserve period/digits/algorithm in the URI for the browser engine.
        candidate = parsed.secret
    else:
        candidate = re.sub(r'[\s-]', '', value).upper().rstrip('=')
    if not re.fullmatch(r'[A-Z2-7]{16,256}', candidate.upper()):
        raise ValueError('2FA 密钥应为有效的 Base32 密钥或 otpauth 链接')
    try:
        decoded = base64.b32decode(candidate.upper() + '=' * (-len(candidate) % 8))
    except Exception:
        raise ValueError('2FA 密钥无法解析') from None
    if len(decoded) < 10:
        raise ValueError('2FA 密钥过短')
    return value if value.lower().startswith('otpauth://') else candidate


def _mail_url_start(value):
    """Recognize only a URL field; never normalize the password."""
    return bool(re.match(r'^https(?:\\)?:\/\/', str(value or '').strip(), re.I))


def _account_start(value):
    first = re.split(r'----|\t|,', value, maxsplit=1)[0].strip()
    first = re.sub(r'^\s*(?:账号|帐号|邮箱|email|account)\s*[:：]\s*', '', first, flags=re.I)
    return bool(re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', first))



def _mail_url_continuation(url, suffix):
    # Legacy bearer paths may wrap inside a token. A query-key continuation is
    # allowed ONLY after this specific provider's exact '/v1/code?' endpoint.
    if re.fullmatch(r'[A-Za-z0-9_-]{1,512}', suffix):
        return True
    normalized = re.sub(r'^https\\://', 'https://', str(url).strip(), flags=re.I)
    return bool(re.fullmatch(r'https://icmail\.jipwo\.com(?::443)?/v1/code\?', normalized, re.I)
                and re.fullmatch(r'token=icm_[A-Za-z0-9_-]{1,256}', suffix))


def _wrapped_rows(lines):
    """Join strictly typed visual-wrap continuations without merging accounts.

    Only the TOTP/URL portions of a delimiter record are joined. Password fields
    are never stripped, appended to, or split speculatively. A new email line is
    always a hard record boundary, and URL token suffixes need physical adjacency.
    """
    result, position = [], 0
    while position < len(lines):
        number, line = lines[position]
        position += 1
        if '----' not in line or not _account_start(line):
            result.append((number, line))
            continue
        last_number = number
        parts = line.split('----')
        if len(parts) == 3 and not parts[2].strip() and position < len(lines):
            next_number, following = lines[position]
            if (not _account_start(following) and
                    re.fullmatch(r'\s*[A-Za-z2-7\s=-]{16,256}(?:----.*)?\s*', following)):
                line += following.strip()
                last_number = next_number
                position += 1
                parts = line.split('----')
        if len(parts) == 4 and not parts[3].strip() and position < len(lines):
            next_number, following = lines[position]
            if _mail_url_start(following) and not _account_start(following):
                line += following.strip()
                last_number = next_number
                position += 1
                parts = line.split('----')
        if len(parts) == 4 and _mail_url_start(parts[3]):
            # Explicit line breaks can occur inside a long bearer URL. Join only
            # adjacent URL-safe token text, never another email/account or field.
            while position < len(lines):
                next_number, following = lines[position]
                suffix = following.strip()
                if (next_number != last_number + 1 or _account_start(following) or
                        not _mail_url_continuation(line.split('----', 3)[3], suffix)):
                    break
                line += suffix
                last_number = next_number
                position += 1
        result.append((number, line))
    return result


def _parse_accounts_legacy(text: str):
    """Parse legacy 2/3 fields or optional fourth private mailbox-code URL.

    Validation errors contain only a line number and finite explanation. The
    mailbox URL is a bearer secret: do not echo it in UI, logs or list APIs.
    """
    text = str(text or '').lstrip('\ufeff')
    if len(text.encode('utf-8')) > 2_000_000:
        raise ValueError('单次导入不能超过 2 MB')
    rows = []
    if text.strip().startswith('['):
        try:
            values = json.loads(text)
        except json.JSONDecodeError:
            raise ValueError('JSON 格式不正确；也可使用邮箱----密码----2FA----收码链接') from None
        if not isinstance(values, list):
            raise ValueError('JSON 导入应为账号数组')
        for i, item in enumerate(values, 1):
            if not isinstance(item, dict):
                rows.append((i, []))
            else:
                parts = [item.get('email', ''), item.get('password', ''),
                         item.get('totp_secret', item.get('2fa', ''))]
                mail = item.get('mail_code_url', item.get('mailbox_url', item.get('mail_url', '')))
                if mail:
                    parts.append(mail)
                rows.append((i, parts))
    else:
        # Comments are ignored only at a record boundary, not when a bare
        # password starts with '#'. Empty lines keep their original line numbers.
        physical = [(i, line) for i, line in enumerate(text.splitlines(), 1)
                    if line.strip() and not line.lstrip().startswith('```')]
        lines = _wrapped_rows(physical)
        position = 0
        email_pattern = r'[^\s@]+@[^\s@]+\.[^\s@]+'
        while position < len(lines):
            i, line = lines[position]
            if line.lstrip().startswith('#'):
                position += 1
                continue
            email_line = re.sub(r'^\s*(?:账号|帐号|邮箱|email|account)\s*[:：]\s*', '', line, flags=re.I).strip()
            if not any(sep in line for sep in ('----', '\t', ',')) and re.fullmatch(email_pattern, email_line) and position + 1 < len(lines):
                password = re.sub(r'^\s*(?:密码|password|pwd)\s*[:：]\s?', '', lines[position + 1][1], flags=re.I)
                parts = [email_line, password]
                position += 2
                if position < len(lines):
                    next_line = lines[position][1]
                    next_email = re.sub(r'^\s*(?:账号|帐号|邮箱|email|account)\s*[:：]\s*', '', next_line, flags=re.I).strip()
                    if not re.fullmatch(email_pattern, next_email) and '----' not in next_line and '\t' not in next_line and not _mail_url_start(next_line):
                        totp = re.sub(r'^\s*(?:2fa|totp(?:_secret)?|两步验证|二步验证|密钥)\s*[:：]\s*', '', next_line, flags=re.I)
                        parts.append(totp)
                        position += 1
                if position < len(lines) and _mail_url_start(lines[position][1]):
                    if len(parts) == 2:
                        parts.append('')
                    last_number, url = lines[position]
                    position += 1
                    while position < len(lines):
                        next_number, continuation = lines[position]
                        if (next_number != last_number + 1 or
                                not _mail_url_continuation(url, continuation.strip()) or
                                _account_start(continuation)):
                            break
                        url += continuation.strip()
                        last_number = next_number
                        position += 1
                    parts.append(url)
                rows.append((i, parts))
                continue
            if '----' in line and (',' not in line or line.index('----') < line.index(',')):
                parts = line.split('----')
            elif '\t' in line:
                parts = line.split('\t')
            else:
                try:
                    parts = next(csv.reader(io.StringIO(line), strict=True))
                except csv.Error:
                    parts = []
            position += 1
            if parts and str(parts[0]).strip().lower() in ('email', '邮箱'):
                continue
            rows.append((i, parts))
    if len(rows) > 500:
        raise ValueError('单次最多导入 500 个账号')
    accounts, errors = [], []
    for line_number, parts in rows:
        field = 'count'
        try:
            if len(parts) not in (2, 3, 4):
                raise ValueError()
            field = 'email'
            email = str(parts[0]).strip()
            password = str(parts[1])
            if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', email):
                raise ValueError()
            field = 'password'
            if not password:
                raise ValueError()
            field = 'totp'
            totp = normalize_totp(parts[2] if len(parts) >= 3 else '')
            value = {'email': email, 'password': password, 'totp_secret': totp}
            field = 'mail_code_url'
            if len(parts) == 4 and parts[3]:
                from mail_codes import normalize_mail_code_url
                value['mail_code_url'] = normalize_mail_code_url(parts[3])
            accounts.append(value)
        except (ValueError, TypeError):
            messages = {
                'count': '字段数量错误，应为邮箱----密码----2FA；可选第4段收码链接',
                'email': '邮箱格式不正确',
                'password': '密码不能为空',
                'totp': '2FA 密钥格式不正确，请检查长期密钥或 otpauth 链接',
                'mail_code_url': '收码链接格式不正确，应为完整的公网 HTTPS 地址（包括链接参数）',
            }
            errors.append({'line': line_number, 'error': messages[field]})
    return accounts, errors


_SMART_EMAIL_RE = re.compile(r'[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}')
_SMART_B32_RE = re.compile(r'^[A-Za-z2-7]{16,64}$')
_SMART_LABEL_RE = re.compile(
    r'(?:^|\s|[|｜,，;；]|-{2,})(账号|帐号|邮箱|email|account|密码|password|pwd|pass|'
    r'2fa|totp(?:_secret)?|验证器(?:密钥)?|身份验证器|两步验证|二步验证|密钥|'
    r'接码(?:地址|链接)?|收码(?:地址|链接)?|邮箱链接|取件(?:链接|地址)?)\s*[:：]\s*', re.I)
_SMART_PREFIX_STRIP = re.compile(
    r'^\s*(?:账号|帐号|邮箱|email|account|密码|password|pwd|pass|2fa|totp(?:_secret)?|'
    r'验证器(?:密钥)?|身份验证器|两步验证|二步验证|密钥|接码(?:地址|链接)?|收码(?:地址|链接)?|'
    r'邮箱链接|取件(?:链接|地址)?)\s*[:：=]\s*', re.I)

_SMART_EMAIL_TAGS = {'账号', '帐号', '邮箱', 'email', 'account'}
_SMART_PASS_TAGS = {'密码', 'password', 'pwd', 'pass'}
_SMART_TOTP_TAGS = {'2fa', 'totp', 'totp_secret', '验证器', '验证器密钥', '身份验证器', '两步验证', '二步验证', '密钥'}
_SMART_MAIL_TAGS = {'接码', '接码地址', '接码链接', '收码', '收码地址', '收码链接', '邮箱链接', '取件', '取件链接', '取件地址'}


def _smart_split_row(raw):
    s = str(raw or '').strip().strip('`').strip()
    if not s:
        return []
    matches = list(_SMART_LABEL_RE.finditer(s))
    if len(matches) >= 2:
        out = []
        for idx, m in enumerate(matches):
            end = matches[idx + 1].start() if idx + 1 < len(matches) else len(s)
            val = s[m.end():end].strip().strip('，,;；|｜').strip()
            if val:
                out.append((m.group(1).lower(), val))
        return out
    parts = re.split(r'\s*(?:-{2,}|—{1,2}|－{2,}|\t|\||｜)\s*', s)
    if len(parts) == 1 and ' ' in s and '\n' not in s:
        chunks = s.split()
        fieldish = sum(1 for c in chunks if ('@' in c or c.lower().startswith('http') or _SMART_B32_RE.fullmatch(c)))
        if fieldish >= 2 and len(chunks) <= 8:
            parts = chunks
    out = []
    for p in parts:
        p = _SMART_PREFIX_STRIP.sub('', p.strip().strip('`').strip()).strip()
        if p:
            out.append(('', p))
    return out


def _smart_classify(tag, val):
    v = str(val or '').strip().strip('"').strip("'").strip('`').strip()
    if not v:
        return None, ''
    tl = tag.lower()
    if tl in _SMART_EMAIL_TAGS:
        m = _SMART_EMAIL_RE.search(v)
        return ('email', m.group(0)) if m else (None, '')
    if tl in _SMART_PASS_TAGS:
        return 'password', v
    if tl in _SMART_TOTP_TAGS:
        if v.lower().startswith('otpauth://'):
            return 'totp', v
        return 'totp', re.sub(r'\s+', '', v)
    if tl in _SMART_MAIL_TAGS:
        v_fix = re.sub(r'^(https?)\\://', lambda m: m.group(1) + '://', v, flags=re.I).strip()
        if v_fix.lower().startswith('http://'):
            v_fix = 'https://' + v_fix[7:]
        elif not v_fix.lower().startswith('https://') and '/' in v_fix:
            v_fix = 'https://' + v_fix
        return 'mail', v_fix

    # Untagged: classify by content shape
    v_fix = re.sub(r'^(https?)\://', lambda m: m.group(1) + '://', v, flags=re.I)
    low = v_fix.lower()
    if low.startswith('otpauth://'):
        return 'totp', v_fix
    if re.match(r'^https?://', v_fix, re.I):
        # Upgrade plain http:// bearer mail links to https:// for compatibility
        if low.startswith('http://'):
            v_fix = 'https://' + v_fix[7:]
        return 'mail', v_fix
    # Bare domain/path link without scheme (e.g. hub.xxx.com/mailcode/c/...)
    if ('/' in v_fix and ' ' not in v_fix and '@' not in v_fix
            and re.match(r'^[A-Za-z0-9.-]+\.[A-Za-z]{2,}/\S+$', v_fix)):
        return 'mail', 'https://' + v_fix

    em = _SMART_EMAIL_RE.search(v_fix)
    if em and em.group(0) == v_fix.strip('.,;，；'):
        return 'email', em.group(0)

    compact = re.sub(r'\s+', '', v_fix)
    # TOTP base32: uppercase preferred; 16-64 chars of A-Z2-7
    if _SMART_B32_RE.fullmatch(compact):
        upp = compact.upper()
        # Strings with special symbols were excluded by regex; lowercase base32 is still TOTP-ish
        return 'totp', upp
    return 'password', v_fix


def _smart_rescue_line(raw_line):
    from mail_codes import normalize_mail_code_url
    toks = _smart_split_row(raw_line)
    if not toks:
        return None
    emails, passes, totps, mails = [], [], [], []
    for tag, val in toks:
        kind, cleaned = _smart_classify(tag, val)
        if kind == 'email':
            emails.append(cleaned)
        elif kind == 'password':
            passes.append(cleaned)
        elif kind == 'totp':
            totps.append((tag != '', cleaned))
        elif kind == 'mail':
            mails.append(cleaned)

    if not emails:
        return None

    # Disambiguate when multiple base32-looking strings exist:
    # Score TOTP likelihood (32 chars exact, pure uppercase, tagged as 2FA).
    def totp_score(item):
        tagged, c = item
        sc = 10 if tagged else 0
        if len(c) == 32:
            sc += 8
        elif len(c) in (16, 20, 24):
            sc += 3
        if c.isupper() and re.fullmatch(r'[A-Z2-7]+', c):
            sc += 4
        return sc

    totps_sorted = sorted(totps, key=totp_score, reverse=True)
    chosen_totp = ''
    if totps_sorted:
        best_tagged, best_str = totps_sorted[0]
        # Only treat as TOTP if tagged, valid base32, or a strong 32-char uppercase candidate
        if best_tagged or normalize_totp_safe(best_str):
            chosen_totp = best_str
            # Any other unclaimed totp-like strings become password candidates if not duplicates
            for tagged, c in totps_sorted[1:]:
                if c != chosen_totp and c not in passes:
                    passes.append(c)

    # Pick password: prefer explicit strings containing symbols or lowercase letters
    pw_pool = [p for p in passes if p and not _SMART_EMAIL_RE.fullmatch(p.strip()) and not p.lower().startswith('http')]
    if not pw_pool:
        return None

    def pw_score(p):
        sc = 0
        if re.search(r'[^A-Za-z0-9]', p):
            sc += 6
        if re.search(r'[a-z]', p) and re.search(r'[A-Z0-9]', p):
            sc += 3
        if 8 <= len(p) <= 40:
            sc += 2
        if re.fullmatch(r'[A-Z2-7]{32}', p):
            sc -= 5
        if re.search(r'会员|到期|有效期|备注|订阅|Plus|plus', p):
            sc -= 12
        return sc

    password = sorted(pw_pool, key=pw_score, reverse=True)[0]
    # Avoid picking the exact same string as TOTP unless truly duplicated by user
    if chosen_totp and password == chosen_totp and len(pw_pool) > 1:
        alts = [p for p in pw_pool if p != chosen_totp]
        if alts:
            password = sorted(alts, key=pw_score, reverse=True)[0]

    email = emails[0].strip()
    if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', email) or not password:
        return None
    try:
        totp = normalize_totp(chosen_totp) if chosen_totp else ''
        rec = {'email': email, 'password': password, 'totp_secret': totp}
        if mails:
            # Never silently drop a user-supplied link: surface a link error instead.
            rec['mail_code_url'] = normalize_mail_code_url(mails[0])
        return rec
    except Exception:
        return None


def normalize_totp_safe(value):
    try:
        return bool(normalize_totp(value))
    except Exception:
        return False


def parse_accounts(text: str):
    """Smart wrapper: legacy order first; auto-rescue scrambled/misordered rows."""
    accounts, errors = _parse_accounts_legacy(text)
    if not errors:
        return accounts, errors
    if isinstance(text, str) and text.lstrip().startswith('['):
        # JSON input: rescue dict items by keys even if password/totp missing keys
        return accounts, errors

    lines = str(text or '').splitlines()
    rescued = []
    rescued_line_nums = set()
    for err in errors:
        ln = err.get('line')
        if not isinstance(ln, int) or ln < 1 or ln > len(lines):
            continue
        raw_line = lines[ln - 1]
        if len(raw_line) > 5000 or raw_line.lstrip().startswith('#'):
            continue
        rec = _smart_rescue_line(raw_line)
        if rec is not None:
            rescued.append((ln, rec))
            rescued_line_nums.add(ln)

    if not rescued:
        return accounts, errors

    final_errors = [e for e in errors if e.get('line') not in rescued_line_nums]
    merged = list(accounts) + [r for _, r in rescued]
    # Preserve original line order by locating email position in input text
    order_map = {}
    for idx, l in enumerate(lines):
        for m in _SMART_EMAIL_RE.finditer(l):
            order_map.setdefault(m.group(0).lower(), idx)
    merged.sort(key=lambda r: order_map.get(r['email'].lower(), 10**6))
    return merged, final_errors


class AccountStore:
    def __init__(self, path: Path, cipher):
        self.path, self.cipher = Path(path), cipher
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            # Configure WAL once at database initialization, not on every read
            # while dozens of workers are writing short status transactions.
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('''CREATE TABLE IF NOT EXISTS accounts (
                id TEXT PRIMARY KEY, email TEXT UNIQUE COLLATE NOCASE NOT NULL,
                private BLOB NOT NULL, has_totp INTEGER NOT NULL, status TEXT NOT NULL,
                stage TEXT NOT NULL, error TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL)''')
            db.execute('''CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL,
                email TEXT NOT NULL, message TEXT NOT NULL)''')
            columns = {row['name'] for row in db.execute('PRAGMA table_info(accounts)')}
            if 'error_code' not in columns:
                db.execute("ALTER TABLE accounts ADD COLUMN error_code TEXT NOT NULL DEFAULT ''")
            if 'has_mail_code' not in columns:
                db.execute("ALTER TABLE accounts ADD COLUMN has_mail_code INTEGER NOT NULL DEFAULT 0")
            # A persisted explicit challenge survives a process restart. Do not
            # infer one from free-text history or touch already completed rows.
            challenge_codes = ('email_otp_required', 'sms_otp_required', 'sso_required',
                               'captcha_required', 'browser_verification_required', 'manual_required', 'page_unrecognized')
            placeholders = ','.join('?' for _ in challenge_codes)
            db.execute(f"UPDATE accounts SET status='needs_manual', stage='上次任务已中断；仍需完成已识别的官方验证', updated_at=? WHERE status='running' AND error_code IN ({placeholders})",
                       (now_iso(), *challenge_codes))
            db.execute("UPDATE accounts SET status='cancelled', stage='上次运行已中断，可重新授权', updated_at=? WHERE status='running'", (now_iso(),))

    @contextmanager
    def connect(self):
        db = sqlite3.connect(str(self.path), timeout=20)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def import_accounts(self, values):
        imported = skipped = 0
        with self.connect() as db:
            for value in values:
                stamp = now_iso()
                mail_code_url = value.get('mail_code_url', '')
                if mail_code_url:
                    from mail_codes import normalize_mail_code_url
                    mail_code_url = normalize_mail_code_url(mail_code_url)
                private = self.cipher.encrypt({'password': value['password'],
                    'totp_secret': value['totp_secret'], 'mail_code_url': mail_code_url, 'tokens': None})
                cursor = db.execute('INSERT OR IGNORE INTO accounts (id,email,private,has_totp,has_mail_code,status,stage,error,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
                    (uuid.uuid4().hex, value['email'], private, bool(value['totp_secret']), bool(mail_code_url),
                     'pending', '等待授权', '', stamp, stamp))
                imported += int(cursor.rowcount == 1)
                skipped += int(cursor.rowcount != 1)
        return imported, skipped

    def list_accounts(self):
        with self.connect() as db:
            rows = db.execute('SELECT id,email,has_totp,has_mail_code,status,stage,error,error_code,created_at,updated_at FROM accounts ORDER BY created_at,id').fetchall()
        return [{**dict(row), 'has_totp': bool(row['has_totp']), 'has_mail_code': bool(row['has_mail_code'])} for row in rows]

    def reimport_accounts(self, values, clear_unlisted=False):
        """Fresh re-import: every supplied email is updated, reset to pending and
        returned in target_ids for full re-authorization. Old tokens are kept only
        as fallback archive (never read by OAuth login; overwritten on success)."""
        dedup = {}
        for value in values:
            dedup[str(value['email']).strip().casefold()] = value
        from mail_codes import normalize_mail_code_url
        target_ids = []
        updated = 0
        created = 0
        with self.connect() as db:
            existing = {row['email'].casefold(): row for row in db.execute('SELECT id, email, private FROM accounts').fetchall()}
            if clear_unlisted:
                for em_l, row in existing.items():
                    if em_l not in dedup:
                        db.execute('DELETE FROM accounts WHERE id=?', (row['id'],))
            for em_l, value in dedup.items():
                mail_code_url = value.get('mail_code_url', '')
                if mail_code_url:
                    mail_code_url = normalize_mail_code_url(mail_code_url)
                stamp = now_iso()
                row = existing.get(em_l)
                if row is not None:
                    old_private = self.private_account(row['id'])
                    private = {
                        'password': value['password'],
                        'totp_secret': value['totp_secret'],
                        'mail_code_url': mail_code_url,
                        'tokens': old_private.get('tokens'),
                    }
                    aid = row['id']
                    db.execute(
                        "UPDATE accounts SET private=?, has_totp=?, has_mail_code=?, status='pending', stage='已重新导入，待全新授权', error='', error_code='', updated_at=? WHERE id=?",
                        (self.cipher.encrypt(private), bool(value['totp_secret']), bool(mail_code_url), stamp, aid))
                    updated += 1
                else:
                    aid = uuid.uuid4().hex
                    private = {
                        'password': value['password'],
                        'totp_secret': value['totp_secret'],
                        'mail_code_url': mail_code_url,
                        'tokens': None,
                    }
                    db.execute(
                        "INSERT INTO accounts (id,email,private,has_totp,has_mail_code,status,stage,error,error_code,created_at,updated_at) VALUES (?,?,?,?,?,'pending','等待授权','','',?,?)",
                        (aid, value['email'], self.cipher.encrypt(private), bool(value['totp_secret']), bool(mail_code_url), stamp, stamp))
                    created += 1
                target_ids.append(aid)
        return len(target_ids), 0, target_ids, created, updated

    def private_account(self, account_id):
        with self.connect() as db:
            row = db.execute('SELECT * FROM accounts WHERE id=?', (account_id,)).fetchone()
        if not row:
            raise KeyError('账号不存在')
        data = dict(row)
        private = self.cipher.decrypt(data.pop('private'))
        data.update(private)
        data.setdefault('mail_code_url', '')
        return data

    def update_status(self, account_id, status, stage, error='', error_code=''):
        if status not in STATUSES:
            raise ValueError('未知状态')
        error_code = error_code if error_code in ERROR_CODES else ''
        with self.connect() as db:
            db.execute('UPDATE accounts SET status=?,stage=?,error=?,error_code=?,updated_at=? WHERE id=?',
                       (status, safe_message(stage), safe_message(error), error_code, now_iso(), account_id))

    def update_status_many(self, ids, status, stage, error='', error_code=''):
        """One short transaction for queue preparation/cancelled pending rows.

        The queue supplies only rows it owns. No secret fields, tokens or account
        membership are changed, and readers remain available through WAL.
        """
        if status not in STATUSES:
            raise ValueError('未知状态')
        if not isinstance(ids, (list, tuple)) or len(ids) > 500 or any(not isinstance(v, str) for v in ids):
            raise ValueError('账号选择格式错误')
        if not ids:
            return
        code = error_code if error_code in ERROR_CODES else ''
        values = (status, safe_message(stage), safe_message(error), code, now_iso())
        with self.connect() as db:
            db.executemany('UPDATE accounts SET status=?,stage=?,error=?,error_code=?,updated_at=? WHERE id=?',
                           [values + (account_id,) for account_id in ids])

    def save_tokens(self, account_id, tokens):
        value = self.private_account(account_id)
        private = {key: value[key] for key in ('password', 'totp_secret')}
        private['mail_code_url'] = value.get('mail_code_url', '')
        private['tokens'] = tokens
        with self.connect() as db:
            db.execute("UPDATE accounts SET private=?,status='success',stage='授权完成，可以导出',error='',error_code='',updated_at=? WHERE id=?",
                       (self.cipher.encrypt(private), now_iso(), account_id))

    def correct_account(self, account_id, *, password=None, totp_secret=None):
        """Correct supplied local inputs without revealing old values or losing tokens."""
        if password is None and totp_secret is None:
            raise ValueError('请至少填写一项需要修正的资料；留空表示保留原值')
        if password is not None and (not isinstance(password, str) or not password or len(password) > 4096):
            raise ValueError('密码不能为空，且不能超过 4096 个字符')
        if totp_secret is not None:
            if not isinstance(totp_secret, str) or not totp_secret.strip():
                raise ValueError('请填写有效的验证器长期密钥')
            try:
                totp_secret = normalize_totp(totp_secret)
            except Exception:
                raise ValueError('2FA 密钥格式不正确，请检查长期密钥或 otpauth 链接') from None
        with self.connect() as db:
            row = db.execute('SELECT * FROM accounts WHERE id=?', (account_id,)).fetchone()
            if not row:
                raise ValueError('账号不存在，请刷新列表')
            if row['status'] in ('success', 'running'):
                raise ValueError('已成功或正在运行的账号不能在这里修改资料')
            private = self.cipher.decrypt(row['private'])
            if password is not None:
                private['password'] = password
            if totp_secret is not None:
                private['totp_secret'] = totp_secret
            db.execute("UPDATE accounts SET private=?,has_totp=?,status='pending',stage='资料已修正，等待重新授权',error='',error_code='',updated_at=? WHERE id=?",
                       (self.cipher.encrypt(private), bool(private.get('totp_secret')), now_iso(), account_id))
        self.add_event(row['email'], '已修正本机保存的账号资料；未自动启动登录，已有授权数据保留')

    def delete_accounts(self, ids):
        count = 0
        with self.connect() as db:
            for account_id in ids:
                # The API blocks deletion while the queue is running. A released
                # background needs_manual result is inactive and may be removed.
                count += db.execute("DELETE FROM accounts WHERE id=? AND status != 'running'", (account_id,)).rowcount
        return count

    def add_event(self, email, message):
        with self.connect() as db:
            db.execute('INSERT INTO events(at,email,message) VALUES (?,?,?)', (now_iso(), email, safe_message(message)))

    def events(self, after=0, *, limit=200, recent=False, email=None):
        with self.connect() as db:
            clause, args = 'id>?', [after]
            if email is not None:
                clause += ' AND email=? COLLATE NOCASE'
                args.append(email)
            order = 'DESC' if recent else 'ASC'
            rows = db.execute(f'SELECT * FROM events WHERE {clause} ORDER BY id {order} LIMIT ?', (*args, limit)).fetchall()
            if recent:
                rows = reversed(rows)
            return [dict(row) for row in rows]
