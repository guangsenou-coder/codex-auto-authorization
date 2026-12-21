"""One-click local launch without administrator rights or PowerShell policy changes."""
from __future__ import annotations

import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
from urllib.request import ProxyHandler, build_opener
import webbrowser

from release_info import compatible_health

SOURCE = Path(__file__).resolve().parent
from portable_paths import default_runtime_root
RUNTIME = default_runtime_root()
URL = 'http://127.0.0.1:8765/'


def healthy():
    try:
        opener = build_opener(ProxyHandler({}))
        with opener.open(URL + 'api/health', timeout=2) as response:
            if response.status != 200:
                return False
            data = json.load(response)
        return compatible_health(data)
    except Exception:
        return False


def listening():
    try:
        with socket.create_connection(('127.0.0.1', 8765), timeout=1):
            return True
    except OSError:
        return False


def launch(*, open_browser=True):
    if not healthy():
        if listening():
            raise RuntimeError('本机 8765 端口已有旧版、不兼容版本或其他服务。请先退出旧版，再启动本新版；账号数据不删除。没有关闭任何进程或正在运行的任务。')
        app = SOURCE / 'app.py'
        if not app.is_file():
            raise RuntimeError('启动文件不完整，请把启动入口与源码放在同一目录。')
        logs = RUNTIME / 'logs'
        logs.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime('%Y%m%d-%H%M%S-%f')
        with (logs / ('python-launch-' + stamp + '.stdout.log')).open('xb') as out, (logs / ('python-launch-' + stamp + '.stderr.log')).open('xb') as err:
            process = subprocess.Popen([sys.executable, '-X', 'utf8', '-u', str(app)],
                cwd=str(SOURCE), stdout=out, stderr=err, close_fds=True,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        for _ in range(60):
            if healthy():
                break
            if process.poll() is not None:
                raise RuntimeError('本机服务没有启动成功，请查看运行目录的最新启动日志。账号数据没有删除。')
            time.sleep(.5)
        else:
            raise RuntimeError('本机服务启动超时。请稍后再次打开，或查看最新启动日志。')
        state = RUNTIME / 'launcher-state.json'
        if state.exists():
            backup = RUNTIME / 'backups'
            backup.mkdir(exist_ok=True)
            (backup / ('launcher-state.json.' + stamp + '.bak')).write_bytes(state.read_bytes())
        temporary = state.with_name('launcher-state.' + stamp + '.tmp')
        temporary.write_text(json.dumps({'process_ids': [process.pid], 'source': str(SOURCE), 'url': URL.rstrip('/')}), encoding='utf-8')
        os.replace(temporary, state)
    if open_browser:
        webbrowser.open(URL)
    return URL


def main():
    parser = argparse.ArgumentParser(description='Open the local Codex account workspace')
    parser.add_argument('--no-browser', action='store_true')
    parser.add_argument('--status', action='store_true')
    args = parser.parse_args()
    if args.status:
        print('RUNNING ' + URL if healthy() else '未运行、版本不兼容或服务不可用。请先退出旧版，再启动本新版；账号数据不删除。')
        return 0
    try:
        address = launch(open_browser=not args.no_browser)
        if sys.stdout is not None:
            print('RUNNING ' + address)
        return 0
    except Exception as error:
        # Show a finite local error; no credentials, response bodies or network URLs.
        message = str(error) if isinstance(error, RuntimeError) else '启动未完成，请检查本机环境和运行目录。账号数据没有删除。'
        if sys.stderr is not None:
            print(message, file=sys.stderr)
        elif os.name == 'nt':
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, message, 'Codex 账号工作台', 0x10)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
