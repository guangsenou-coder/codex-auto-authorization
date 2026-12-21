"""One release contract for the app, Python launcher and PowerShell launcher."""
from pathlib import Path
import json

_release = json.loads(Path(__file__).with_name('service_release.json').read_text(encoding='utf-8-sig'))
SERVICE = _release['service']
APP_VERSION = _release['version']
REQUIRED_CAPABILITIES = tuple(_release['required_capabilities'])


def compatible_health(data):
    """Never silently open an old parser or accept loosely matching response text."""
    if not isinstance(data, dict):
        return False
    capabilities = data.get('capabilities')
    return (
        data.get('ok') is True
        and data.get('service') == SERVICE
        and data.get('version') == APP_VERSION
        and isinstance(capabilities, list)
        and all(isinstance(value, str) for value in capabilities)
        and all(value in capabilities for value in REQUIRED_CAPABILITIES)
    )
