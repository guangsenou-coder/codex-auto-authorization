"""Authenticated local helper. Secrets go in POST bodies, never command arguments or URLs."""
from pathlib import Path
import argparse
import json
import re
import subprocess
import time

import requests

from app import RUNTIME_ROOT
from security import DpapiCipher, local_keys


def authenticated_session(base='http://127.0.0.1:8765'):
    client = requests.Session()
    client.trust_env = False
    response = client.get(base + '/api/state', timeout=10)
    if response.status_code == 401:
        # Migration only: the pre-2.1 process may still be running while the
        # source is updated. This lets the stop helper shut it down cleanly.
        code = local_keys(Path(RUNTIME_ROOT) / 'private', DpapiCipher())['login_code']
        login = client.get(base + '/login', timeout=10)
        login.raise_for_status()
        match = re.search(r'name="csrf_login" value="([^"]+)"', login.text)
        if not match:
            raise RuntimeError('The previous local service could not be opened.')
        login = client.post(base + '/login', data={'csrf_login': match.group(1), 'auth_code': code}, timeout=10)
        login.raise_for_status()
        response = client.get(base + '/api/state', timeout=10)
    response.raise_for_status()
    state = response.json()
    client.headers['X-CSRF-Token'] = state['csrf_token']
    return client


def stop_jobs():
    client = authenticated_session()
    response = client.post('http://127.0.0.1:8765/api/stop', json={}, timeout=10)
    response.raise_for_status()
    for _ in range(40):
        response = client.get('http://127.0.0.1:8765/api/state', timeout=5)
        response.raise_for_status()
        state = response.json()
        if not state['running'] and not state.get('web_queue', {}).get('running', False):
            print('OAuth and website queues stopped; existing successful results retained.')
            return
        time.sleep(.25)
    raise RuntimeError('OAuth or website workers have not stopped yet. No process was force-killed.')


def copy_cockpit_json():
    client = authenticated_session()
    response = client.get('http://127.0.0.1:8765/api/export', params={'format': 'cockpit'}, timeout=20)
    if response.status_code != 200:
        raise RuntimeError('No valid successful authorization is available to copy. Open the account list to inspect failures.')
    records = response.json()
    if not isinstance(records, list) or not records:
        raise RuntimeError('The export is not a nonempty account array.')
    body = json.dumps(records, ensure_ascii=False, indent=2)
    subprocess.run(['powershell.exe', '-NoProfile', '-Command',
                    'Set-Clipboard -Value ([Console]::In.ReadToEnd())'],
                   input=body, text=True, check=True, creationflags=subprocess.CREATE_NO_WINDOW)
    print(f'Copied real Cockpit JSON for {len(records)} Plus / Team account(s). FREE, unknown and failed accounts excluded.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--copy-cockpit', action='store_true')
    args = parser.parse_args()
    if args.copy_cockpit:
        copy_cockpit_json()
    else:
        stop_jobs()
