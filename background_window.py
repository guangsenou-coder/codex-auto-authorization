"""Windows UI-only hiding of one newly launched browser's verified PID.

Does not alter browser fingerprint, security settings, cookies or challenges.
Never enumerates processes by name or hides windows belonging to other PIDs.
"""
import ctypes
from ctypes import wintypes
import os
import threading


class BackgroundWindowError(RuntimeError):
    pass


def _api():
    if os.name != 'nt':
        raise BackgroundWindowError('后台窗口管理仅支持 Windows。')
    user = ctypes.WinDLL('user32', use_last_error=True)
    user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user.GetWindowThreadProcessId.restype = wintypes.DWORD
    user.IsWindowVisible.argtypes = [wintypes.HWND]
    user.IsWindowVisible.restype = wintypes.BOOL
    user.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    user.ShowWindow.restype = wintypes.BOOL
    user.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
    user.GetWindowLongW.restype = ctypes.c_long
    user.SetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_long]
    user.SetWindowLongW.restype = ctypes.c_long
    return user


def windows_for_pid(pid, visible_only=False):
    user = _api()
    found = []
    callback_type = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def visit(hwnd, _param):
        owner = wintypes.DWORD()
        user.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and (not visible_only or user.IsWindowVisible(hwnd)):
            found.append(hwnd)
        return True
    callback = callback_type(visit)
    user.EnumWindows.argtypes = [callback_type, wintypes.LPARAM]
    user.EnumWindows.restype = wintypes.BOOL
    if not user.EnumWindows(callback, 0):
        raise BackgroundWindowError('无法枚举目标浏览器窗口。')
    return found


def browser_pid(browser):
    session = None
    try:
        session = browser.new_browser_cdp_session()
        processes = session.send('SystemInfo.getProcessInfo')['processInfo']
        pids = [p['id'] for p in processes if p.get('type') == 'browser']
        if len(pids) != 1 or not isinstance(pids[0], int) or pids[0] <= 0 or pids[0] == os.getpid():
            raise ValueError()
        return pids[0]
    except Exception:
        raise BackgroundWindowError('无法核实本次启动浏览器 PID，已停止后台窗口管理。') from None
    finally:
        if session is not None:
            try:
                session.detach()
            except Exception:
                pass


class BackgroundWindow:
    def __init__(self, browser):
        self.user = _api()
        self.pid = browser_pid(browser)
        self.stop_event = threading.Event()
        self.error = False
        self.thread = None

    def hide_now(self):
        for hwnd in windows_for_pid(self.pid):
            # Verify ownership again immediately before touching the HWND.
            owner = wintypes.DWORD()
            self.user.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
            if owner.value != self.pid:
                continue
            self.user.ShowWindow(hwnd, 0)  # SW_HIDE, target PID only.
            style = self.user.GetWindowLongW(hwnd, -20)
            self.user.SetWindowLongW(hwnd, -20, (style | 0x80) & ~0x40000)

    def start(self):
        self.hide_now()
        def run():
            try:
                while not self.stop_event.wait(.05):
                    self.hide_now()
            except Exception:
                self.error = True
        self.thread = threading.Thread(target=run, name='owned-browser-window', daemon=True)
        self.thread.start()
        return self

    def check(self):
        if self.error:
            raise BackgroundWindowError('后台窗口管理失败，已停止当前授权。')

    def close(self):
        self.stop_event.set()
        if self.thread is not None:
            self.thread.join(timeout=2)
            if self.thread.is_alive():
                raise BackgroundWindowError('后台窗口管理线程未正常退出。')
