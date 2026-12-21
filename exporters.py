"""Offline, allowlist-only OAuth exports. See FORMAT_NOTES.md for parser evidence."""
from __future__ import annotations

import base64
import hashlib
import io
import json
import math
import re
import zipfile
from datetime import datetime, timezone

FORMATS = [
    {"id": "cockpit", "label": "Cockpit Tools JSON（排除 Business ProLite / Free）", "can_copy": True},
    {"id": "cpa_zip", "label": "CPA ZIP（排除 Business ProLite / Free，每号独立 JSON）", "can_copy": False},
    {"id": "sub2api", "label": "sub2api 数据导入 JSON（排除 Business ProLite / Free）", "can_copy": True},
]
AUTH = "https://api.openai.com/auth"
CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann"
NO_PLUS_MESSAGE = "没有符合导出规则的成功账号；Business ProLite、Free/免费/试用账号均已排除"

FREE_ALIASES = frozenset((
    'free', 'freeplan', 'chatgptfreeplan', 'chatgpt_free', 'chatgpt-free',
    'trial', 'trialplan', 'chatgpttrialplan',
))

# Preserve distinct official plan values. In particular Business ProLite is
# not the personal Pro tier. Display definitions were checked against
# https://github.com/openai/codex/blob/main/codex-rs/protocol/src/auth.rs
PRO_ALIASES = frozenset((
    'pro', 'chatgptproplan', 'chatgpt_pro', 'chatgpt-pro',
))
BUSINESS_PROLITE_ALIASES = frozenset((
    'self_serve_business_prolite', 'business_pro_lite',
))
PLAN_LABELS = {
    'free': 'Free', 'trial': 'Trial', 'go': 'Go', 'plus': 'Plus',
    'pro': 'Pro', 'prolite': 'Pro Lite', 'promax': 'Pro Max',
    'team': 'Team', 'business': 'Business',
    'self_serve_business_prolite': 'Business ProLite',
    'self_serve_business_usage_based': 'Business 按量计费',
    'ent26': 'Enterprise', 'enterprise': 'Enterprise',
    'enterprise_cbp_automation': 'Enterprise Automation',
    'enterprise_cbp_usage_based': 'Enterprise 按量计费',
    'hc_consumption': 'Enterprise', 'law': 'Enterprise Law',
    'finserv': 'Enterprise FinServ', 'edu': 'Edu',
    'edu_plus': 'Edu Plus', 'edu_pro': 'Edu Pro',
    'sci': 'Academic Researchers', 'sci_plus': 'Academic Researchers Plus',
    'organization': 'Organization',
}


def _text(value):
    return value.strip() if isinstance(value, str) else ""


def _jwt(token):
    # Metadata decoding only, NOT signature verification or proof of authorization.
    try:
        parts = token.split(".")
        if len(parts) != 3 or not all(parts):
            raise ValueError()
        result = json.loads(base64.urlsafe_b64decode(parts[1] + "=" * (-len(parts[1]) % 4)))
        if not isinstance(result, dict):
            raise ValueError()
        return result
    except (ValueError, TypeError, UnicodeError):
        raise ValueError("授权结果中的 JWT 结构无效，请重新授权") from None


def normalize_plus_aliases(value):
    """Normalize known plan labels without changing Free/export semantics."""
    value = _text(value).casefold()
    compact = re.sub(r'[\s-]+', '_', value)
    if value in ('plus', 'chatgptplusplan'):
        return 'plus'
    if value in ('team', 'chatgptteamplan'):
        return 'team'
    if value in PRO_ALIASES or compact in PRO_ALIASES:
        return 'pro'
    if compact in BUSINESS_PROLITE_ALIASES:
        return 'self_serve_business_prolite'
    if value in ('education', 'hc'):
        return {'education': 'edu', 'hc': 'enterprise'}[value]
    return value or 'unknown'


def normalize_free_alias(value):
    """Return True only for an explicit free/trial plan claim.

    Missing or unfamiliar metadata is intentionally not treated as free: a
    successful OAuth record with valid tokens must remain exportable unless the
    provider explicitly says it is free. This avoids losing paid/organization
    accounts whose claim name is newer than this client.
    """
    return _text(value).casefold().replace(' ', '') in FREE_ALIASES


def plan_metadata(record):
    """Read OAuth JWT metadata only; no signature verification or live quota query.

    Top-level/cache plan fields are intentionally ignored. Conflicting JWT claims
    fail closed, including Plus vs Free; this function never modifies the record.
    """
    tokens = record.get('tokens') if isinstance(record, dict) else None
    plans, raw_plans = [], []
    if isinstance(tokens, dict):
        for key in ('id_token', 'access_token'):
            try:
                claims = _jwt(_text(tokens.get(key)))
            except ValueError:
                continue
            auth = claims.get(AUTH)
            if isinstance(auth, dict):
                value = _text(auth.get('chatgpt_plan_type'))
                if value:
                    plans.append(normalize_plus_aliases(value))
                    # A plan label is metadata, never return token/input blobs.
                    if re.fullmatch(r'[A-Za-z0-9_ -]{1,96}', value):
                        raw_plans.append(value)
    unique = set(plans)
    explicit_free = any(normalize_free_alias(value) for value in plans)
    excluded_business = 'self_serve_business_prolite' in unique
    plan = next(iter(unique)) if len(unique) == 1 else 'unknown'
    conflict = len(unique) > 1
    label = ('套餐字段不一致' if conflict else
             ('未返回套餐信息' if not plans else PLAN_LABELS.get(plan, '未识别套餐标签')))
    group = ('Business' if plan in ('business', 'self_serve_business_prolite', 'self_serve_business_usage_based')
             else 'Enterprise' if label.startswith('Enterprise')
             else 'Edu' if plan in ('edu', 'edu_plus', 'edu_pro')
             else label if plan in ('go', 'plus', 'pro', 'prolite', 'promax', 'team', 'free', 'trial')
             else '其他')
    return {'plan_type': plan, 'plan_label': label,
            'plan_raw': list(dict.fromkeys(raw_plans)), 'plan_group': group,
            'plan_conflict': conflict, 'is_plus': plan == 'plus',
            'is_team': plan == 'team', 'is_free': explicit_free,
            # Backward-compatible name, now meaning "not explicitly free and
            # therefore exportable if the token normalization succeeds".
            'is_paid': not explicit_free,
            'is_exportable': not explicit_free and not excluded_business,
            'source': 'oauth_jwt_metadata' if plans else 'oauth_jwt_missing_plan',
            'export_reason': ('explicit_free' if explicit_free else
                              'excluded_business_prolite' if excluded_business else 'non_free_or_unconfirmed')}


def _epoch(value):
    if isinstance(value, bool):
        raise ValueError("授权结果中的时间字段无效")
    try:
        if isinstance(value, (int, float)) or (isinstance(value, str) and value.isdigit()):
            result = float(value)
        else:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if parsed.tzinfo is None:
                raise ValueError()
            result = parsed.timestamp()
        if not math.isfinite(result) or result <= 0:
            raise ValueError()
        return result
    except (ValueError, TypeError, AttributeError, OverflowError):
        raise ValueError("授权结果中的时间字段无效") from None


def _iso(epoch):
    try:
        return datetime.fromtimestamp(epoch, timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    except (ValueError, OverflowError, OSError):
        raise ValueError("授权结果中的时间字段超出范围") from None


def _normalize(record, now):
    tokens = record.get("tokens")
    if not isinstance(tokens, dict):
        raise ValueError("成功记录缺少授权结果")
    access, identity = _text(tokens.get("access_token")), _text(tokens.get("id_token"))
    refresh = _text(tokens.get("refresh_token"))
    if not access or not identity:
        raise ValueError("成功记录缺少 access_token 或 id_token，请重新授权")
    access_claims, claims = _jwt(access), _jwt(identity)
    auth = claims.get(AUTH) or {}
    access_auth = access_claims.get(AUTH) or {}
    if not isinstance(auth, dict) or not isinstance(access_auth, dict):
        raise ValueError("授权结果中的账号声明无效")
    email = _text(tokens.get("email")) or _text(record.get("email"))
    claimed_email = _text(claims.get("email"))
    if not email or "@" not in email or (claimed_email and claimed_email.casefold() != email.casefold()):
        raise ValueError("授权结果邮箱缺失或不匹配")
    ids = [_text(x) for x in (tokens.get("account_id"), auth.get("chatgpt_account_id"), access_auth.get("chatgpt_account_id"))]
    ids = [x for x in ids if x]
    if not ids or len(set(ids)) != 1:
        raise ValueError("授权结果 account_id 缺失或不匹配")
    expiry = tokens.get("expires_at") or access_claims.get("exp")
    last = tokens.get("last_refresh")
    if not expiry and last and tokens.get("expires_in"):
        expiry = _epoch(last) + _epoch(tokens["expires_in"])
    if not expiry:
        raise ValueError("授权结果缺少可确定的到期时间，请重新授权")
    expiry = _epoch(expiry)
    if access_claims.get("exp") is not None:
        expiry = min(expiry, _epoch(access_claims["exp"]))
    if expiry <= now:
        raise ValueError("访问令牌已过期，请重新授权后导出（导出不会刷新令牌）")
    last_epoch = _epoch(last) if last else _epoch(access_claims.get("iat") or now)
    portable = {"id_token": identity, "access_token": access, "refresh_token": refresh,
                "account_id": ids[0], "last_refresh": _iso(last_epoch), "email": email,
                "type": "codex", "expired": _iso(expiry)}
    plan = _text(auth.get("chatgpt_plan_type")) or _text(access_auth.get("chatgpt_plan_type"))
    if plan:
        portable["plan_type"] = plan
    return portable, auth, access_auth, claims


def _json(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8")


def export_records(records, format_id):
    """Return (bytes, filename, mimetype); export successful Plus/Team accounts only.

    Errors intentionally contain no account/token input. No files, network or refresh calls.
    """
    if format_id not in {item["id"] for item in FORMATS}:
        raise ValueError("不支持的导出格式")
    now = datetime.now(timezone.utc).timestamp()
    selected = [r for r in records if isinstance(r, dict) and r.get("status") == "success"
                and plan_metadata(r)['is_exportable']]
    if not selected:
        raise ValueError(NO_PLUS_MESSAGE)
    normalized = [_normalize(record, now) for record in selected]
    portable = [item[0] for item in normalized]
    if format_id == "cockpit":
        return _json(portable), "cockpit-codex-plus-team-only-accounts.json", "application/json"
    if format_id == "cpa_zip":
        output = io.BytesIO()
        with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for index, item in enumerate(portable, 1):
                # Fixed prefix and whitelist prevent ZIP traversal/reserved Windows names.
                safe = re.sub(r"[^a-zA-Z0-9@._-]", "_", item["email"])[:72]
                digest = hashlib.sha256(item["account_id"].encode()).hexdigest()[:10]
                archive.writestr(f"codex-{index:04d}-{safe}-{digest}.json", _json(item))
        return output.getvalue(), "cpa-codex-plus-team-only-accounts.zip", "application/zip"
    accounts = []
    for item, auth, access_auth, claims in normalized:
        credentials = {key: item[key] for key in ("access_token", "id_token", "email")}
        credentials.update(chatgpt_account_id=item["account_id"], expires_at=item["expired"])
        if item["refresh_token"]:
            credentials.update(refresh_token=item["refresh_token"], client_id=CLIENT_ID)
        for key, source in (("chatgpt_user_id", "chatgpt_user_id"), ("organization_id", "organization_id")):
            value = _text(auth.get(source)) or _text(access_auth.get(source))
            if value:
                credentials[key] = value
        if "chatgpt_user_id" not in credentials and _text(claims.get("sub")):
            credentials["chatgpt_user_id"] = claims["sub"]
        if "plan_type" in item:
            credentials["plan_type"] = item["plan_type"]
        account = {"name": item["email"], "platform": "openai", "type": "oauth",
                   "credentials": credentials, "concurrency": 3, "priority": 50}
        if not item["refresh_token"]:
            account.update(expires_at=int(_epoch(item["expired"])), auto_pause_on_expired=True)
        accounts.append(account)
    payload = {"type": "sub2api-data", "version": 1, "exported_at": _iso(now), "proxies": [], "accounts": accounts}
    return _json(payload), "sub2api-codex-plus-team-only-accounts.json", "application/json"
