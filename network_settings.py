"""Use the same existing network route for the browser and token exchange."""
import os
from urllib.parse import urlsplit


def normalize_proxy(value):
    value = str(value or '').strip()
    if not value:
        return None
    if ';' in value or '=' in value and '://' not in value:
        parts = {}
        for item in value.split(';'):
            if '=' in item:
                key, item_value = item.split('=', 1)
                parts[key.strip().lower()] = item_value.strip()
        value = parts.get('https') or parts.get('http') or ''
    if not value:
        return None
    if '://' not in value:
        value = 'http://' + value
    try:
        parsed = urlsplit(value)
        if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.query or parsed.fragment or parsed.path not in ('', '/'):
            raise ValueError()
        if parsed.port is None:
            value = value.rstrip('/') + (':443' if parsed.scheme == 'https' else ':80')
        return value.rstrip('/')
    except (ValueError, TypeError):
        raise ValueError('系统代理格式不支持；请在 Windows 中设置正常 HTTP/HTTPS 代理') from None


def get_system_proxy():
    if os.name == 'nt':
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Microsoft\Windows\CurrentVersion\Internet Settings') as key:
                enabled = winreg.QueryValueEx(key, 'ProxyEnable')[0]
                if enabled:
                    return normalize_proxy(winreg.QueryValueEx(key, 'ProxyServer')[0])
        except FileNotFoundError:
            pass
    # Explicit existing process proxy is a fallback. Never print access-bearing URLs.
    return normalize_proxy(os.environ.get('HTTPS_PROXY') or os.environ.get('https_proxy') or
                           os.environ.get('HTTP_PROXY') or os.environ.get('http_proxy'))
