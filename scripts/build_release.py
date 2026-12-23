"""Build an offline Windows portable ZIP from reviewed source + a prepared runtime.

This does not install or update packages and never reads a personal runtime-data
directory. Review dependencies/notices when changing the supplied runtime.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import uuid
import zipfile

ROOT_FILES = (
    'account_import.py', 'app.py', 'background_window.py', 'batch.py',
    'concurrency_policy.py', 'exporters.py', 'local_client.py', 'mail_codes.py',
    'network_settings.py', 'oauth_flow.py', 'open_workspace.py', 'portable_paths.py',
    'release_info.py', 'remote_workspace.py', 'security.py', 'store.py',
    'web_checks.py', 'web_login.py', 'verification_history.py', 'launcher.ps1', 'requirements.txt',
    'service_release.json', '启动工作台.cmd', '停止工具.cmd', '检查状态.cmd',
    '检查环境.cmd', '启动并复制登录码.cmd', '一键复制成功账号JSON.cmd',
    'README.md', 'LICENSE', 'SECURITY.md', 'CHANGELOG.md', 'THIRD_PARTY_NOTICES.md',
)
SOURCE_TREES = {
    'static': {'.js', '.css'}, 'templates': {'.html'}, 'tests': {'.py', '.mjs'},
    'docs': {'.md'}, 'scripts': {'.py'}, 'examples': {'.txt'},
    'third_party': {'.txt', '.md', '.json'},
}
FORBIDDEN_PARTS = frozenset({
    '.git', '.venv', 'venv', '__pycache__', '.pytest_cache', 'private',
    'runtime-data', 'logs', 'backups', 'work', 'exports', 'verified-exports',
    'node_modules', 'credentials', 'cookies',
})
FORBIDDEN_SUFFIXES = frozenset({
    '.pyc', '.pyo', '.sqlite', '.sqlite3', '.db', '.log', '.bak', '.tmp',
    '.dpapi', '.key', '.pfx', '.p12', '.env',
})
RUNTIME_TOP = frozenset({
    'license.txt', 'python.cat', 'python.exe', 'pythonw.exe', 'python3.dll',
    'python311.dll', 'python311.zip', 'python311._pth', 'libcrypto-3.dll',
    'libssl-3.dll', 'libffi-8.dll', 'sqlite3.dll', 'vcruntime140.dll',
    'vcruntime140_1.dll', '_asyncio.pyd', '_bz2.pyd', '_ctypes.pyd',
    '_decimal.pyd', '_elementtree.pyd', '_hashlib.pyd', '_lzma.pyd', '_msi.pyd',
    '_multiprocessing.pyd', '_overlapped.pyd', '_queue.pyd', '_socket.pyd',
    '_sqlite3.pyd', '_ssl.pyd', '_uuid.pyd', '_zoneinfo.pyd', 'pyexpat.pyd',
    'select.pyd', 'unicodedata.pyd', 'winsound.pyd',
})
PACKAGE_NAMES = frozenset({
    '_distutils_hack', 'blinker', 'certifi', 'charset_normalizer', 'click',
    'flask', 'greenlet', 'idna', 'itsdangerous', 'jinja2', 'markupsafe',
    'playwright', 'pyotp', 'requests', 'urllib3', 'werkzeug',
})


def checked_path(root: Path, path: Path) -> Path:
    if path.is_symlink() or not path.resolve().is_relative_to(root.resolve()):
        raise ValueError('Refusing symlink or path outside reviewed input root')
    rel = path.relative_to(root)
    if any(part.casefold() in FORBIDDEN_PARTS for part in rel.parts):
        raise ValueError('Private/build/cache directory in release inputs: ' + str(rel))
    if path.suffix.casefold() in FORBIDDEN_SUFFIXES:
        raise ValueError('Private/build/cache suffix in release inputs: ' + str(rel))
    if any(part.casefold().startswith('.env') for part in rel.parts):
        raise ValueError('Environment file in release inputs: ' + str(rel))
    return rel


def source_files(root: Path) -> dict[str, Path]:
    files: dict[str, Path] = {}
    # Some upstream licenses are named LICENSE / LICENSE.PSF rather than .txt.
    # Allow only the exact reviewed paths recorded in the attribution inventory,
    # not every arbitrary filename or extension under third_party.
    inventory = json.loads((root / 'third_party/COMPONENTS.json').read_text(encoding='utf-8-sig'))
    notice_names = {'third_party/COMPONENTS.json', 'third_party/sqlite-3.45.1-NOTICE.txt'}
    for item in inventory['notice_provenance']:
        name = item['file']
        if not isinstance(name, str) or not name.startswith('third_party/') or len(Path(name).parts) != 2:
            raise ValueError('Invalid public notice inventory path')
        notice_names.add(name)
    for name in ROOT_FILES:
        path = root / name
        if not path.is_file():
            raise ValueError('Required public source file missing: ' + name)
        checked_path(root, path)
        files[name] = path
    for name in ('static/cloudlight-inter.woff2', 'static/cloudlight-inter-LICENSE.txt'):
        path = root / name
        checked_path(root, path)
        if not path.is_file():
            raise ValueError('Required local font asset missing: ' + name)
        files[name] = path
    for folder, extensions in SOURCE_TREES.items():
        tree = root / folder
        if not tree.is_dir():
            raise ValueError('Required public source directory missing: ' + folder)
        for path in sorted(tree.rglob('*')):
            if not path.is_file():
                continue
            rel = path.relative_to(root)
            # Test execution may leave caches; never package those artifacts.
            if any(part.casefold() in FORBIDDEN_PARTS for part in rel.parts):
                continue
            if folder == 'third_party':
                if rel.as_posix() not in notice_names:
                    raise ValueError('Unreviewed third-party notice: ' + str(rel))
            elif path.suffix.casefold() not in extensions:
                continue
            checked_path(root, path)
            files[rel.as_posix()] = path
    if not notice_names <= files.keys():
        raise ValueError('Public notice files missing from source inventory')
    return files


def runtime_files(root: Path) -> dict[str, Path]:
    for required in ('python.exe', 'python311.dll', 'python311.zip', 'python311._pth', 'LICENSE.txt'):
        if not (root / required).is_file():
            raise ValueError('Expected CPython 3.11 Windows embedded file missing: ' + required)
    files: dict[str, Path] = {}
    for path in sorted(root.rglob('*')):
        if not path.is_file():
            continue
        rel = path.relative_to(root)
        if any(part.casefold() in FORBIDDEN_PARTS for part in rel.parts):
            continue
        if path.suffix.casefold() in FORBIDDEN_SUFFIXES:
            continue
        checked_path(root, path)
        parts = rel.parts
        if len(parts) == 1:
            if parts[0].casefold() not in RUNTIME_TOP:
                raise ValueError('Unreviewed top-level runtime file: ' + str(rel))
        else:
            if len(parts) < 4 or tuple(p.casefold() for p in parts[:2]) != ('lib', 'site-packages'):
                raise ValueError('Unreviewed runtime directory: ' + str(rel))
            package = parts[2].casefold()
            dist = re.fullmatch(r'(.+)-[^/]+\.dist-info', package)
            base = dist.group(1) if dist else package
            if base not in PACKAGE_NAMES:
                raise ValueError('Unreviewed runtime package: ' + str(rel))
        if path.suffix.casefold() == '.pem' and rel.as_posix().casefold() != 'lib/site-packages/certifi/cacert.pem':
            raise ValueError('Unexpected PEM file outside public certifi CA bundle')
        files['runtime/' + rel.as_posix()] = path
    return files


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime-dir', type=Path, required=True,
                        help='Prepared and reviewed Windows CPython 3.11 embedded runtime with dependencies')
    parser.add_argument('--output', type=Path, required=True,
                        help='New output ZIP path; existing files are never overwritten')
    args = parser.parse_args(argv)
    source = Path(__file__).resolve().parents[1]
    runtime = args.runtime_dir.expanduser().resolve()
    output = args.output.expanduser().resolve()
    if output.exists():
        parser.error('Output already exists. Keep it or explicitly back it up before rebuilding.')
    if output.suffix.casefold() != '.zip':
        parser.error('--output must end in .zip')
    if not runtime.is_dir() or runtime == source:
        parser.error('--runtime-dir must identify a separate prepared runtime directory')
    release = json.loads((source / 'service_release.json').read_text(encoding='utf-8-sig'))
    if release.get('service') != 'codex-batch-authorizer' or not release.get('required_capabilities'):
        parser.error('Invalid source release contract')
    files = source_files(source)
    files.update(runtime_files(runtime))
    inventory = json.loads((source / 'third_party/COMPONENTS.json').read_text(encoding='utf-8-sig'))
    info = {
        'name': 'Codex账号全自动授权', 'version': release['version'],
        'service': release['service'], 'required_capabilities': release['required_capabilities'],
        'includes_accounts': False, 'runtime': 'Windows CPython 3.11 embedded, bundled dependencies',
        'runtime_components': inventory['versions'],
        'built_at_utc': datetime.now(timezone.utc).isoformat(),
        'validation_scope': 'Packaging integrity only; run the test suite and isolated HTTP smoke tests before publishing',
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    pending = output.with_name(output.stem + '.' + uuid.uuid4().hex + '.partial.zip')
    manifest: list[str] = []
    with zipfile.ZipFile(pending, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for name, path in sorted(files.items()):
            data = path.read_bytes()
            # These inputs are public code and dependencies, never private credentials.
            if (b'-----BEGIN ' + b'PRIVATE KEY-----') in data or (b'-----BEGIN ' + b'RSA PRIVATE KEY-----') in data:
                raise ValueError('Private-key header detected in release input: ' + name)
            archive.writestr(name, data)
            manifest.append(hashlib.sha256(data).hexdigest() + '  ' + name)
        info_bytes = (json.dumps(info, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
        archive.writestr('发布包信息.json', info_bytes)
        manifest.append(hashlib.sha256(info_bytes).hexdigest() + '  发布包信息.json')
        archive.writestr('SHA256SUMS.txt', ('\n'.join(manifest) + '\n').encode('utf-8'))
    with zipfile.ZipFile(pending) as archive:
        if archive.testzip() is not None:
            raise ValueError('ZIP CRC verification failed')
        for line in manifest:
            digest, name = line.split('  ', 1)
            if hashlib.sha256(archive.read(name)).hexdigest() != digest:
                raise ValueError('ZIP manifest verification failed: ' + name)
    # Refuse a racing overwrite even after the initial output check.
    if output.exists():
        raise ValueError('Output appeared during build; verified partial ZIP retained without overwriting it')
    os.rename(pending, output)
    result = {
        'zip': str(output), 'bytes': output.stat().st_size, 'members': len(manifest) + 1,
        'version': release['version'], 'includes_accounts': False,
        'sha256': hashlib.sha256(output.read_bytes()).hexdigest(),
    }
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
