"""Shared bounded scheduling policy for explicit account-processing rounds.

Automatic requests are resolved only after eligible account rows are selected.
The public worker count is always a positive integer, never the string "auto".
"""
from __future__ import annotations

MAX_WORKERS = 20
AUTO_MAX_WORKERS = 5


def validate_worker_request(request):
    """Validate before any queue or stored account state is changed."""
    if request is None or request == 'auto':
        return 'auto'
    if isinstance(request, bool) or not isinstance(request, int) or not 1 <= request <= MAX_WORKERS:
        raise ValueError('并发数必须为自动或 1–20 的整数')
    return 'manual'


def resolve_workers(request, candidate_count):
    """Return useful capacity for this actual, nonempty batch; auto caps at 5 for stability."""
    mode = validate_worker_request(request)
    if isinstance(candidate_count, bool) or not isinstance(candidate_count, int) or candidate_count < 1:
        raise ValueError('待处理账号数必须为正整数')
    requested = AUTO_MAX_WORKERS if mode == 'auto' else request
    return min(candidate_count, requested)
