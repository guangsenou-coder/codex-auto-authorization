"""Local-only credential protection and safe status text. Never sends secrets."""
from __future__ import annotations

import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import re
import secrets
import subprocess


class _Blob(ctypes.Structure):
    _fields_ = [('size', wintypes.DWORD), ('data', ctypes.POINTER(ctypes.c_ubyte))]


class DpapiCipher:
    """Encrypt with the current Windows user's DPAPI identity (not machine-wide)."""
    def __init__(self):
        if os.name != 'nt':
            raise RuntimeError('This build uses Windows user-bound DPAPI encryption.')
        self.crypt = ctypes.WinDLL('crypt32', use_last_error=True)
        self.kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        common = [ctypes.POINTER(_Blob), ctypes.c_void_p, ctypes.POINTER(_Blob),
                  ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(_Blob)]
        self.crypt.CryptProtectData.argtypes = common
        self.crypt.CryptProtectData.restype = wintypes.BOOL
        self.crypt.CryptUnprotectData.argtypes = common
        self.crypt.CryptUnprotectData.restype = wintypes.BOOL
        self.kernel.LocalFree.argtypes = [ctypes.c_void_p]
        self.kernel.LocalFree.restype = ctypes.c_void_p

    def _transform(self, raw: bytes, decrypt: bool) -> bytes:
        buf = (ctypes.c_ubyte * len(raw)).from_buffer_copy(raw)
        source = _Blob(len(raw), ctypes.cast(buf, ctypes.POINTER(ctypes.c_ubyte)))
        output = _Blob()
        fn = self.crypt.CryptUnprotectData if decrypt else self.crypt.CryptProtectData
        if not fn(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(output)):
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            return ctypes.string_at(output.data, output.size)
        finally:
            self.kernel.LocalFree(ctypes.cast(output.data, ctypes.c_void_p))

    def encrypt(self, value: dict) -> bytes:
        return self._transform(json.dumps(value, ensure_ascii=False).encode('utf-8'), False)

    def decrypt(self, value: bytes) -> dict:
        return json.loads(self._transform(bytes(value), True).decode('utf-8'))


def private_directory(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)
    if os.name == 'nt':
        # Resolve the current SID rather than assuming a localized account name.
        sid = subprocess.check_output(
            ['powershell.exe', '-NoProfile', '-Command',
             '[Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],
            text=True, creationflags=subprocess.CREATE_NO_WINDOW,
        ).strip()
        result = subprocess.run(
            ['icacls.exe', str(path), '/inheritance:r', '/grant:r',
             f'*{sid}:(OI)(CI)F', '*S-1-5-18:(OI)(CI)F'],
            capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW,
        )
        if result.returncode:
            raise RuntimeError('Could not restrict the private runtime directory permissions.')


def atomic_write(path: Path, body: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        backup = path.with_name(path.name + '.' + secrets.token_hex(5) + '.bak')
        backup.write_bytes(path.read_bytes())
    tmp = path.with_name(path.name + '.' + secrets.token_hex(6) + '.tmp')
    tmp.write_bytes(body)
    os.replace(tmp, path)


def local_keys(private_root: Path, cipher: DpapiCipher) -> dict:
    path = private_root / 'local-keys.dpapi'
    if path.exists():
        return cipher.decrypt(path.read_bytes())
    values = {'login_code': secrets.token_urlsafe(24), 'session_secret': secrets.token_hex(48)}
    atomic_write(path, cipher.encrypt(values))
    return values


def safe_message(value: object, sensitive_values=()) -> str:
    text = str(value)
    for item in sensitive_values:
        if item and len(str(item)) >= 3:
            text = text.replace(str(item), '[已隐藏]')
    # Both the raw escaped export URL and its normalized form are private.
    text = re.sub(r'https?\\?://icmail\.jipwo\.com(?::443)?/v1/code\?[^\s<>"\']+',
                  '[收码链接已隐藏]', text, flags=re.I)
    text = re.sub(r'\bicm_[A-Za-z0-9_-]{16,256}', '[收码凭据已隐藏]', text)
    # Mailbox links are bearer credentials even without a query string.
    # Never expose their path tokens in status/errors/problem reports.
    text = re.sub(r'https?\\?://hub\.norelvia\.com(?::443)?/mailcode/c/[^\s<>"\']+',
                  '[收码链接已隐藏]', text, flags=re.I)
    text = re.sub(r'(https?\\?://[^\s?#]+)[?#][^\s]*', r'\1?[已隐藏]', text)
    text = re.sub(r'\b(?:eyJ|rt_|at_)[A-Za-z0-9_.~-]{16,}', '[凭据已隐藏]', text)
    text = re.sub(r'(?<!\w)\d{6}(?!\w)', '[动态码已隐藏]', text)
    return text[:500]
