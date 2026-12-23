"""Automatic snapshot backup manager for Home Screen layouts."""

from __future__ import annotations

import base64
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from .models import BackupRecord
from .paths import get_backup_dir

MAX_BACKUP_BYTES = 10 * 1024 * 1024  # 10 MB safety limit

_DATETIME_TAG = "__phon_dt__"
_BYTES_TAG = "__phon_bytes__"


def encode_plist_value(value: Any) -> Any:
    """Losslessly convert plist-compatible Python objects to JSON-safe structures."""
    if isinstance(value, datetime):
        return {_DATETIME_TAG: value.isoformat()}
    if isinstance(value, (bytes, bytearray)):
        return {_BYTES_TAG: base64.b64encode(bytes(value)).decode("ascii")}
    if isinstance(value, dict):
        return {str(k): encode_plist_value(v) for k, v in value.items()}
    if isinstance(value, list):
        return [encode_plist_value(v) for v in value]
    if isinstance(value, tuple):
        return [encode_plist_value(v) for v in value]
    return value


def decode_plist_value(value: Any) -> Any:
    """Restore encoded datetime/bytes tags back into plist-native Python types."""
    if isinstance(value, dict):
        if list(value.keys()) == [_DATETIME_TAG]:
            raw = value[_DATETIME_TAG]
            try:
                dt = datetime.fromisoformat(raw)
                # Apple plistlib serializes naive datetimes cleanly as UTC dates
                if dt.tzinfo is not None:
                    return dt.astimezone(timezone.utc).replace(tzinfo=None)
                return dt
            except Exception:
                return raw
        if list(value.keys()) == [_BYTES_TAG]:
            try:
                return base64.b64decode(value[_BYTES_TAG])
            except Exception:
                return b""
        return {k: decode_plist_value(v) for k, v in value.items()}
    if isinstance(value, list):
        return [decode_plist_value(v) for v in value]
    return value


def _sanitize_slug(text: str, max_len: int = 36) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", text.strip()).strip("-").lower()
    return (slug[:max_len] or "snapshot").strip("-")


def _count_state_stats(raw_state: list[Any]) -> tuple[int, int, int, int]:
    dock_count = len(raw_state[0]) if raw_state and isinstance(raw_state[0], list) else 0
    pages = raw_state[1:] if len(raw_state) > 1 else []
    page_count = len(pages)
    folder_count = 0
    app_count = 0

    def walk_list(items: list[Any]) -> None:
        nonlocal folder_count, app_count
        for item in items:
            if isinstance(item, str):
                app_count += 1
            elif isinstance(item, dict):
                if item.get("listType") == "folder":
                    folder_count += 1
                    for subpage in item.get("iconLists", []):
                        if isinstance(subpage, list):
                            walk_list(subpage)
                elif item.get("bundleIdentifier") or item.get("displayIdentifier"):
                    app_count += 1

    for page in raw_state:
        if isinstance(page, list):
            walk_list(page)

    return dock_count, page_count, folder_count, app_count


class BackupManager:
    def __init__(self, backup_dir: Path | None = None) -> None:
        self.backup_dir = Path(backup_dir) if backup_dir else get_backup_dir()
        self.backup_dir.mkdir(parents=True, exist_ok=True)

    def create_backup(
        self,
        udid: str,
        raw_icon_state: list[Any],
        reason: str = "Otomatik yedek",
        source: Literal["manual", "mcp", "probe", "restore"] = "manual",
        device_name: str | None = None,
        ios_version: str | None = None,
    ) -> BackupRecord:
        now = datetime.now(timezone.utc)
        ts = now.strftime("%Y%m%d_%H%M%S_%f")[:19]
        short_udid = _sanitize_slug(udid.replace("-", "")[-8:], max_len=12)
        slug = _sanitize_slug(reason, max_len=28)
        backup_id = f"{ts}_{short_udid}_{slug}"
        path = self.backup_dir / f"{backup_id}.json"

        dock_count, page_count, folder_count, app_count = _count_state_stats(raw_icon_state)
        payload = {
            "id": backup_id,
            "udid": udid,
            "device_name": device_name,
            "ios_version": ios_version,
            "created_at": now.isoformat(),
            "source": source,
            "reason": reason,
            "stats": {
                "dock_count": dock_count,
                "page_count": page_count,
                "folder_count": folder_count,
                "app_count": app_count,
            },
            "raw_icon_state": encode_plist_value(raw_icon_state),
        }
        path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

        return BackupRecord(
            id=backup_id,
            udid=udid,
            device_name=device_name,
            ios_version=ios_version,
            created_at=payload["created_at"],
            source=source,
            reason=reason,
            path=str(path),
            dock_count=dock_count,
            page_count=page_count,
            folder_count=folder_count,
            app_count=app_count,
        )

    def list_backups(self, udid: str | None = None) -> list[BackupRecord]:
        records: list[BackupRecord] = []
        if not self.backup_dir.exists():
            return records

        for p in sorted(self.backup_dir.glob("*.json"), reverse=True):
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
                rec_udid = str(data.get("udid", ""))
                if udid and rec_udid != udid:
                    continue
                raw_state = data.get("raw_icon_state", [])
                stats = data.get("stats")
                if not isinstance(stats, dict):
                    dc, pc, fc, ac = _count_state_stats(raw_state if isinstance(raw_state, list) else [])
                else:
                    dc = int(stats.get("dock_count", 0))
                    pc = int(stats.get("page_count", 0))
                    fc = int(stats.get("folder_count", 0))
                    ac = int(stats.get("app_count", 0))
                source = data.get("source", "manual")
                if source not in ("manual", "mcp", "probe", "restore"):
                    source = "manual"
                records.append(
                    BackupRecord(
                        id=str(data.get("id", p.stem)),
                        udid=rec_udid,
                        device_name=data.get("device_name"),
                        ios_version=data.get("ios_version"),
                        created_at=str(data.get("created_at", "")),
                        source=source,
                        reason=str(data.get("reason", "")),
                        path=str(p),
                        dock_count=dc,
                        page_count=pc,
                        folder_count=fc,
                        app_count=ac,
                    )
                )
            except Exception:
                continue

        records.sort(key=lambda r: r.created_at, reverse=True)
        return records

    def get_backup(self, backup_id: str) -> tuple[BackupRecord, list[Any]]:
        # Strict path traversal prevention
        if not backup_id or any(sep in backup_id for sep in ("/", "\\", "..")) or "\x00" in backup_id:
            raise ValueError(f"Invalid backup id: {backup_id}")
        safe_name = backup_id if backup_id.endswith(".json") else f"{backup_id}.json"
        base_resolved = self.backup_dir.resolve()
        target = (base_resolved / safe_name).resolve()
        if not target.is_relative_to(base_resolved):
            raise ValueError(f"Invalid backup path: {backup_id}")
        if not target.exists() or not target.is_file():
            raise FileNotFoundError(f"Backup not found: {backup_id}")
        if target.stat().st_size > MAX_BACKUP_BYTES:
            raise ValueError(f"Backup file exceeds safety limit: {backup_id}")

        data = json.loads(target.read_text(encoding="utf-8"))
        raw_state = decode_plist_value(data.get("raw_icon_state", []))
        if not isinstance(raw_state, list):
            raise ValueError(f"Backup {backup_id} has invalid raw_icon_state format")

        dc, pc, fc, ac = _count_state_stats(raw_state)
        source = data.get("source", "manual")
        if source not in ("manual", "mcp", "probe", "restore"):
            source = "manual"
        record = BackupRecord(
            id=str(data.get("id", target.stem)),
            udid=str(data.get("udid", "")),
            device_name=data.get("device_name"),
            ios_version=data.get("ios_version"),
            created_at=str(data.get("created_at", "")),
            source=source,
            reason=str(data.get("reason", "")),
            path=str(target),
            dock_count=dc,
            page_count=pc,
            folder_count=fc,
            app_count=ac,
        )
        return record, raw_state
