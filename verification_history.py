"""Read-only historical evidence for interrupted rows; never rewrites current outcome."""
from datetime import datetime

def previous_verification(account, store):
    if account.get('status') not in ('cancelled', 'failed'):
        return None
    if account.get('error_code') not in ('cancelled', 'timeout', 'browser_failed', 'browser_closed', 'manual_required', 'page_unrecognized', ''):
        return None
    # Only the application's finite diagnostic phrases, not arbitrary mailbox text.
    phrases = ('需要人工输入邮箱验证码', '当前需要邮箱验证码')
    reset_phrases = ('授权成功', '授权完成，可以导出', '修正', '更新账号资料')
    for event in reversed(store.events(0, limit=200, recent=True, email=account['email'])):
        message = str(event.get('message', ''))
        if any(marker in message for marker in reset_phrases):
            return None
        if any(marker in message for marker in phrases):
            try:
                at = datetime.fromisoformat(str(event['at'])).isoformat(timespec='seconds')
            except (ValueError, KeyError, TypeError):
                return None
            return {'code': 'email_otp_required', 'observed_at': at, 'source': 'previous_attempt'}
    return None
