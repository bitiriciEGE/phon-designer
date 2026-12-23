"""Unit tests for BackupManager (including datetime & bytes plist round-trip)."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path

from phon_designer.backup_manager import BackupManager


def test_backup_roundtrip_preserves_datetime_and_bytes(tmp_path: Path):
    bm = BackupManager(backup_dir=tmp_path)
    original_dt = datetime(2026, 12, 23, 5, 30, 15)
    raw = [
        [{"bundleIdentifier": "com.apple.Music", "iconModDate": original_dt, "rawMeta": b"\x01\x02\x03"}],
        [{"bundleIdentifier": "com.openai.chat", "displayName": "ChatGPT"}],
    ]

    rec = bm.create_backup(
        udid="00000000-TEST-UDID",
        raw_icon_state=raw,
        reason="Test yedek",
        source="mcp",
        device_name="Test iPhone",
        ios_version="27.2",
    )
    assert rec.dock_count == 1
    assert rec.page_count == 1
    assert rec.app_count == 2
    assert rec.source == "mcp"

    listed = bm.list_backups(udid="00000000-TEST-UDID")
    assert len(listed) == 1
    assert listed[0].id == rec.id

    loaded_rec, loaded_raw = bm.get_backup(rec.id)
    assert loaded_rec.id == rec.id
    assert loaded_raw[0][0]["iconModDate"] == original_dt
    assert loaded_raw[0][0]["rawMeta"] == b"\x01\x02\x03"
