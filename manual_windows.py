"""Independent per-account visible Codex verification windows (semi-automatic).

Each window runs in its own thread with its own cancel_event and browser context:
- Never stops, joins or shares cancel_event with the main batch queue or other windows.
- Software automates email/password/TOTP and (when a mailbox link is configured)
  mailbox OTP; human verification steps are left to the user in a visible window
  kept open for `timeout_seconds` (default 20 minutes).
- Re-opening an account whose window is already open brings the EXISTING browser
  window back onto the visible desktop instead of starting a fresh login.
- Only touches HWNDs belonging to the exact browser PID recorded from CDP.
"""
from __future__ import annotations

import ctypes
from ctypes import wintypes
import threading
import time


class ManualWindowManager:
    def __init__(self, store, proxy_url=None, max_windows=8, timeout_seconds=1200):
        self.store = store
        self.proxy_url = proxy_url
        self.max_windows = max_windows
        self.timeout_seconds = timeout_seconds
        self.lock = threading.RLock()
        self.windows = {}

    def snapshot(self):
        now = time.time()
        with self.lock:
            for aid in [k for k, v in self.windows.items() if not v['thread'].is_alive() and now - v['opened_at'] > 5]:
                self.windows.pop(aid, None)
            return {
                aid: {
                    'email': info['email'],
                    'message': info.get('message', ''),
                    'opened_seconds': int(now - info['opened_at']),
                }
                for aid, info in self.windows.items()
            }

    def open(self, account_id):
        if not isinstance(account_id, str) or not account_id:
            raise ValueError('请选择需要打开验证窗口的账号')
        with self.lock:
            existing = self.windows.get(account_id)
            if existing is not None and existing['thread'].is_alive():
                self._focus_window(existing)
                return {
                    'ok': True,
                    'reused': True,
                    'window_count': len(self.windows),
                    'message': '此账号的验证窗口已经开着，已帮你把原窗口切回桌面显示（不会重新登录、不会打断当前进度）。',
                }
            # Prune finished entries
            for aid in [k for k, v in self.windows.items() if not v['thread'].is_alive()]:
                self.windows.pop(aid, None)
            if len(self.windows) >= self.max_windows:
                raise ValueError(f'当前已同时打开 {len(self.windows)} 个独立验证窗口，请先完成其中几个（或关闭几个窗口）再开新窗口，避免浏览器过多卡顿。')

            account = self.store.private_account(account_id)
            cancel = threading.Event()
            pid_list = []
            info = {
                'email': account['email'],
                'cancel': cancel,
                'pid_list': pid_list,
                'opened_at': time.time(),
                'message': '正在启动独立官方浏览器…',
                'thread': None,
            }
            th = threading.Thread(
                target=self._run,
                args=(account_id, account, cancel, pid_list, info),
                name=f'manual-verify-{account_id[:8]}',
                daemon=True,
            )
            info['thread'] = th
            self.windows[account_id] = info
            th.start()
            self.store.add_event(account['email'], '打开独立半自动验证窗口（不影响其他任务，窗口最长保留 20 分钟）')
            return {
                'ok': True,
                'reused': False,
                'window_count': len(self.windows),
                'message': f"已为 {account['email']} 打开独立官方验证窗口：软件会自动填账号、密码和 2FA 并尝试自动收码，需要邮箱码或人机验证时直接在窗口里操作即可，完成后自动保存 Codex 授权。",
            }

    def close(self, account_id):
        with self.lock:
            info = self.windows.get(account_id)
            if info is None:
                raise ValueError('此账号当前没有正在打开的独立验证窗口')
            info['cancel'].set()
        return {'ok': True, 'message': '已请求关闭此账号的独立验证窗口。'}

    def _focus_window(self, info):
        pids = list(info.get('pid_list') or [])
        if not pids:
            # Browser still launching: do not spawn a duplicate
            return
        try:
            from background_window import windows_for_pid
            user = ctypes.WinDLL('user32', use_last_error=True)
            user.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
            user.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
            user.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_uint]
            user.SetForegroundWindow.argtypes = [wintypes.HWND]
            cascade = (pids[0] % 6) * 30
            for pid in pids:
                for hwnd in windows_for_pid(pid):
                    try:
                        user.ShowWindow(hwnd, 9)  # SW_RESTORE
                        rect = wintypes.RECT()
                        user.GetWindowRect(hwnd, ctypes.byref(rect))
                        w = rect.right - rect.left
                        h = rect.bottom - rect.top
                        if w < 500 or w > 2600:
                            w = 1280
                        if h < 400 or h > 1600:
                            h = 860
                        # Move onto visible desktop and place at top of Z-order
                        # SWP_SHOWWINDOW = 0x0040, HWND_TOP = 0
                        user.SetWindowPos(hwnd, wintypes.HWND(0), 120 + cascade, 60 + cascade, w, h, 0x0040)
                        user.SetForegroundWindow(hwnd)
                    except Exception:
                        pass
        except Exception:
            pass

    def _run(self, account_id, account, cancel, pid_list, info):
        store = self.store
        try:
            def on_status(status, message):
                if cancel.is_set():
                    return
                if status == 'needs_manual':
                    # Window stays alive; keep row visibly active rather than marking failed/manual-ended.
                    if '邮箱' in message:
                        friendly = '窗口等待邮箱验证码：正在自动收码（如已配置），也可在窗口里手动输入'
                    elif '人机' in message or '验证' in message and '浏览器' in message:
                        friendly = '窗口等待人机/站点验证：请在官方窗口里勾选或确认一下，软件会自动接管后续步骤'
                    else:
                        friendly = '官方窗口处理中：可直接在窗口里操作下一步，软件会自动接管并核对结果'
                    store.update_status(account_id, 'running', friendly)
                    info['message'] = friendly
                else:
                    store.update_status(account_id, 'running', message)
                    info['message'] = message

            from oauth_flow import authorize_account
            tokens = authorize_account(
                account,
                on_status,
                cancel,
                headless=False,
                background_window=False,
                manual_wait=True,
                manual_timeout_seconds=self.timeout_seconds,
                proxy_url=self.proxy_url,
                browser_pid_out=pid_list,
            )
            if cancel.is_set():
                store.update_status(account_id, 'cancelled', '独立验证窗口已停止，未保存新授权', error_code='cancelled')
                store.add_event(account['email'], '独立验证窗口已停止')
                return
            if not isinstance(tokens, dict) or not tokens.get('access_token') or not tokens.get('refresh_token'):
                raise ValueError('未获得完整 OAuth 凭据')
            returned_email = str(tokens.get('email') or account['email']).strip()
            if returned_email.casefold() != account['email'].casefold():
                raise ValueError('返回授权账号与当前账号不一致，已拒绝保存')
            store.save_tokens(account_id, tokens)
            store.add_event(account['email'], '独立验证窗口授权成功，Codex 授权已保存，可直接导出')
            info['message'] = '授权成功，可以导出'
        except Exception as exc:
            from oauth_flow import AuthorizationError, MANUAL_MESSAGES
            code = getattr(exc, 'code', '') or ''
            if cancel.is_set() or code == 'cancelled':
                store.update_status(account_id, 'cancelled', '已关闭此独立验证窗口', error_code='cancelled')
                store.add_event(account['email'], '独立验证窗口已关闭（未重跑）')
            else:
                # Determine whether an email/manual challenge was reached in DB so the
                # account stays under the "等验证" filter after window closes.
                cur = next((r for r in store.list_accounts() if r['id'] == account_id), None)
                prev_ec = (cur.get('error_code') if cur else '') or ''
                manual_codes = ('email_otp_required', 'browser_verification_required', 'captcha_required',
                                'manual_required', 'sms_otp_required', 'sso_required')
                safe_err = str(exc)[:220] if isinstance(exc, AuthorizationError) else '官方验证窗口已结束，未完成 Codex 授权'

                if code in ('email_otp_required', 'browser_verification_required', 'captcha_required', 'manual_required'):
                    store.update_status(account_id, 'needs_manual', safe_err, error=safe_err, error_code=code)
                    store.add_event(account['email'], '独立验证窗口未完成：' + MANUAL_MESSAGES.get(code, '仍需验证'))
                elif prev_ec in manual_codes or code in ('timeout', 'browser_closed'):
                    keep_code = code if code in manual_codes else (prev_ec if prev_ec in manual_codes else 'email_otp_required')
                    msg = MANUAL_MESSAGES.get(keep_code, '需要继续在官方窗口完成验证')
                    store.update_status(account_id, 'needs_manual', msg, error=msg, error_code=keep_code)
                    store.add_event(account['email'], '独立验证窗口已结束（窗口关闭或超时），授权未完成，可再次单独打开窗口')
                else:
                    store.update_status(account_id, 'failed', safe_err[:120], error=safe_err, error_code=code or 'authorization_failed')
                    store.add_event(account['email'], '独立验证窗口未完成授权')
        finally:
            with self.lock:
                if self.windows.get(account_id) is info:
                    self.windows.pop(account_id, None)
