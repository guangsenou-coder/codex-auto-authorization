"""Portable path resolution shared by the local launchers.

The source ZIP is allowed to live anywhere.  Runtime data is deliberately kept
per Windows user under LOCALAPPDATA instead of beside the ZIP so credentials are
not written to a shared/download folder and updates do not overwrite them.
"""
from __future__ import annotations

import os
from pathlib import Path


def default_runtime_root() -> Path:
    configured = os.environ.get("CODEX_BATCH_RUNTIME", "").strip()
    if configured:
        return Path(configured).expanduser()
    local_app_data = os.environ.get("LOCALAPPDATA", "").strip()
    if local_app_data:
        return Path(local_app_data) / "CodexBatchAuthorizer"
    # Fallback for unusual Windows shells or test environments.
    return Path(__file__).resolve().parent / "runtime-data"
