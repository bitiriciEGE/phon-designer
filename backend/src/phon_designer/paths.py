"""Portable runtime path helpers (zero hardcoded personal paths)."""

from __future__ import annotations

import os
import sys
from pathlib import Path


def get_data_dir() -> Path:
    """Return writable data root for backups, icon cache, and runtime state."""
    override = os.environ.get("PHON_DATA_DIR", "").strip()
    if override:
        root = Path(override)
    elif getattr(sys, "frozen", False):
        base = os.environ.get("LOCALAPPDATA") or str(Path.home())
        root = Path(base) / "PhonDesigner"
    else:
        root = Path(__file__).resolve().parents[3]
    root.mkdir(parents=True, exist_ok=True)
    return root


def get_backup_dir() -> Path:
    d = get_data_dir() / "backups"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_cache_dir() -> Path:
    d = get_data_dir() / ".cache"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_icon_cache_dir() -> Path:
    d = get_cache_dir() / "icons"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_uxplay_dir() -> Path:
    d = get_data_dir() / "tools" / "uxplay"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_runtime_state_file() -> Path:
    return get_cache_dir() / "runtime.json"


def get_screen_time_dir() -> Path:
    d = get_data_dir() / "screen_time"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_default_icloud_log_path() -> Path:
    return Path.home() / "iCloudDrive" / "PhonDesigner" / "screen_time.jsonl"
