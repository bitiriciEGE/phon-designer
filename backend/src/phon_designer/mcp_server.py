"""Standard MCP (stdio) server for Phon Designer (built on mcp 2.x MCPServer).

Allows AI agents (Antigravity, Claude Desktop, Codex, Cursor) to:
- Discover USB, Wi-Fi, and Demo iPhones
- Inspect all installed apps and current Home Screen layout
- Analyze clutter & suggest categories
- Preview diffs or directly organize apps into folders (MANDATORY auto-backup before every write)
- List & restore backups
- Notify the running Electron desktop app via WebSocket so the UI updates live
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import secrets
import sys
from typing import Any

import httpx
from mcp.server.mcpserver import MCPServer

from .backup_manager import BackupManager
from .ble_hid_manager import BleHidManager
from .ios_bridge import IOSBridge
from .paths import get_runtime_state_file
from .screen_time import ScreenTimeStore
from .layout_engine import (
    analyze_homescreen as engine_analyze,
    compute_diff,
    create_folder_in_state,
    move_apps_in_state,
    organize_homescreen_state,
)
from .models import FolderSpec, MoveSpec, TransportMode

API_URL = os.environ.get("PHON_DESIGNER_API_URL", "http://127.0.0.1:8765").rstrip("/")

backup_manager = BackupManager()
bridge = IOSBridge(backup_manager=backup_manager)
screen_time_store = ScreenTimeStore()
ble_hid = BleHidManager()

mcp = MCPServer(
    name="phon-designer",
    instructions=(
        "Phon Designer manages an iPhone Home Screen connected via USB or Wi-Fi (or the demo device). "
        "Before organizing, call list_devices, list_installed_apps, and analyze_homescreen. "
        "Every write tool automatically creates a full backup snapshot first and notifies the desktop UI."
    ),
)


def _read_runtime_token() -> str:
    env_tok = os.environ.get("PHON_API_TOKEN", "").strip()
    if env_tok:
        return env_tok
    try:
        state_file = get_runtime_state_file()
        if state_file.exists():
            data = json.loads(state_file.read_text(encoding="utf-8"))
            return str(data.get("token", "")).strip()
    except Exception:
        pass
    return ""


async def _notify_ui(event: str, udid: str | None = None, message: str | None = None, backup_id: str | None = None, summary: str | None = None) -> None:
    """Best-effort notification to the desktop UI backend so open mirrors update live."""
    token = _read_runtime_token()
    if not token:
        return
    try:
        async with httpx.AsyncClient(timeout=1.5) as client:
            # Never hand the token to an unrelated process that grabbed the port.
            nonce = secrets.token_urlsafe(24)
            health = await client.get(f"{API_URL}/api/health", params={"nonce": nonce})
            expected = hmac.new(token.encode("utf-8"), nonce.encode("utf-8"), hashlib.sha256).hexdigest()
            if not hmac.compare_digest(str(health.json().get("proof", "")), expected):
                return
            await client.post(
                f"{API_URL}/api/internal/notify",
                headers={"X-Phon-Token": token},
                json={
                    "event": event,
                    "udid": udid,
                    "message": message,
                    "backup_id": backup_id,
                    "summary": summary,
                },
            )
    except Exception:
        # UI might not be running; ignore gracefully.
        pass


def _json(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, indent=2)


@mcp.tool()
async def list_devices(include_demo: bool = True) -> str:
    """List connected iPhones over USB and Wi-Fi (plus optional Demo simulation device)."""
    devices = await bridge.list_devices(include_demo=include_demo)
    return _json({"devices": [d.model_dump() for d in devices]})


@mcp.tool()
async def enable_wifi_connection(udid: str, enable: bool = True) -> str:
    """Enable or disable Wi-Fi (wireless usbmux) connections for a paired USB iPhone."""
    result = await bridge.enable_wifi_connection(udid=udid, enable=enable)
    return _json(result)


@mcp.tool()
async def list_installed_apps(
    udid: str,
    include_system: bool = False,
    transport: TransportMode = "auto",
) -> str:
    """Return all installed apps on the iPhone with bundle_id, display_name, category, and current location."""
    apps = await bridge.get_installed_apps(udid=udid, include_system=include_system, transport=transport)
    return _json({"udid": udid, "count": len(apps), "apps": [a.model_dump() for a in apps]})


@mcp.tool()
async def get_homescreen_layout(
    udid: str,
    transport: TransportMode = "auto",
) -> str:
    """Get the structured Home Screen layout (Dock, pages, folders, widgets, and stats)."""
    layout, _, _ = await bridge.get_layout(udid=udid, include_system_apps=False, transport=transport)
    return _json(layout.model_dump())


@mcp.tool()
async def analyze_homescreen(
    udid: str,
    include_system: bool = False,
    transport: TransportMode = "auto",
) -> str:
    """Analyze installed apps, loose Home Screen icons, App Library apps, existing folders, and suggested categories."""
    raw_state, _, _ = await bridge.get_raw_icon_state(udid=udid, transport=transport)
    apps = await bridge.get_installed_apps(udid=udid, include_system=include_system, transport=transport, raw_state=raw_state)
    analysis = engine_analyze(raw_state, apps)
    st = screen_time_store.build_report(udid, days=7, apps=apps)
    if st["total_minutes"] > 0:
        analysis["screen_time"] = {
            "total_formatted": st["total_formatted"],
            "daily_average_formatted": st["daily_average_formatted"],
            "top_apps": st["top_apps"][:8],
            "insights": st["insights"],
        }
    return _json(analysis)


@mcp.tool()
async def preview_layout_diff(
    udid: str,
    folders: list[dict[str, Any]],
    dock: list[str] | None = None,
    keep_unlisted_on_homescreen: bool = True,
    keep_widgets: bool = True,
    transport: TransportMode = "auto",
) -> str:
    """Dry-run preview showing what organize_homescreen would change without modifying the iPhone.

    Each folder item in `folders` should have: {"name": "Folder Name", "bundle_ids": ["com.example.app", ...], "page_index": optional int}.
    """
    specs = [FolderSpec(**f) for f in folders]
    raw_state, metrics, _ = await bridge.get_raw_icon_state(udid=udid, transport=transport)
    apps = await bridge.get_installed_apps(udid=udid, include_system=True, transport=transport, raw_state=raw_state)
    apps_map = {a.bundle_id: a for a in apps}
    new_raw = organize_homescreen_state(
        raw_state,
        folders=specs,
        dock=dock,
        keep_unlisted_on_homescreen=keep_unlisted_on_homescreen,
        keep_widgets=keep_widgets,
        apps_by_bundle=apps_map,
        metrics=metrics,
    )
    diff = compute_diff(raw_state, new_raw, apps_by_bundle=apps_map)
    return _json(diff.model_dump())


@mcp.tool()
async def create_folder(
    udid: str,
    folder_name: str,
    bundle_ids: list[str],
    page_index: int | None = None,
    transport: TransportMode = "auto",
) -> str:
    """Create a folder (or merge into an existing folder with the same name). Automatically backs up first."""
    raw_state, metrics, _ = await bridge.get_raw_icon_state(udid=udid, transport=transport)
    apps = await bridge.get_installed_apps(udid=udid, include_system=True, transport=transport, raw_state=raw_state)
    apps_map = {a.bundle_id: a for a in apps}
    new_raw = create_folder_in_state(
        raw_state,
        folder_name=folder_name,
        bundle_ids=bundle_ids,
        page_index=page_index,
        apps_by_bundle=apps_map,
        folder_per_page=metrics.folder_columns * metrics.folder_rows,
    )
    backup, diff, status = await bridge.set_raw_icon_state(
        udid=udid,
        new_state=new_raw,
        reason=f"MCP klasör: {folder_name}",
        source="mcp",
        transport=transport,
        apps_by_bundle=apps_map,
    )
    await _notify_ui("layout_updated", udid=udid, message=f"MCP ajanı '{folder_name}' klasörünü oluşturdu.", backup_id=backup.id, summary=diff.summary)
    return _json({"backup": backup.model_dump(), "diff": diff.model_dump(), "status": status})


@mcp.tool()
async def move_apps(
    udid: str,
    moves: list[dict[str, Any]],
    transport: TransportMode = "auto",
) -> str:
    """Move one or more apps to dock, page, folder, or app_library. Automatically backs up first.

    Each move dict: {"bundle_id": "...", "target_zone": "dock|page|folder|app_library", "page_index": optional int, "folder_name": optional str, "position": optional int}.
    """
    specs = [MoveSpec(**m) for m in moves]
    raw_state, metrics, _ = await bridge.get_raw_icon_state(udid=udid, transport=transport)
    apps = await bridge.get_installed_apps(udid=udid, include_system=True, transport=transport, raw_state=raw_state)
    apps_map = {a.bundle_id: a for a in apps}
    new_raw = move_apps_in_state(
        raw_state,
        moves=specs,
        apps_by_bundle=apps_map,
        dock_max=metrics.dock_max_count,
        folder_per_page=metrics.folder_columns * metrics.folder_rows,
    )
    backup, diff, status = await bridge.set_raw_icon_state(
        udid=udid,
        new_state=new_raw,
        reason=f"MCP taşıma ({len(specs)} uygulama)",
        source="mcp",
        transport=transport,
        apps_by_bundle=apps_map,
    )
    await _notify_ui("layout_updated", udid=udid, message="MCP ajanı uygulamaları taşıdı.", backup_id=backup.id, summary=diff.summary)
    return _json({"backup": backup.model_dump(), "diff": diff.model_dump(), "status": status})


@mcp.tool()
async def organize_homescreen(
    udid: str,
    folders: list[dict[str, Any]],
    dock: list[str] | None = None,
    keep_unlisted_on_homescreen: bool = True,
    keep_widgets: bool = True,
    reason: str = "MCP otomatik klasörleme",
    transport: TransportMode = "auto",
) -> str:
    """Classify and organize Home Screen apps into folders and apply immediately. Automatically backs up first."""
    specs = [FolderSpec(**f) for f in folders]
    raw_state, metrics, _ = await bridge.get_raw_icon_state(udid=udid, transport=transport)
    apps = await bridge.get_installed_apps(udid=udid, include_system=True, transport=transport, raw_state=raw_state)
    apps_map = {a.bundle_id: a for a in apps}
    new_raw = organize_homescreen_state(
        raw_state,
        folders=specs,
        dock=dock,
        keep_unlisted_on_homescreen=keep_unlisted_on_homescreen,
        keep_widgets=keep_widgets,
        apps_by_bundle=apps_map,
        metrics=metrics,
    )
    backup, diff, status = await bridge.set_raw_icon_state(
        udid=udid,
        new_state=new_raw,
        reason=reason,
        source="mcp",
        transport=transport,
        apps_by_bundle=apps_map,
    )
    await _notify_ui("layout_updated", udid=udid, message=f"MCP ajanı ana ekranı düzenledi: {diff.summary}", backup_id=backup.id, summary=diff.summary)
    return _json({"backup": backup.model_dump(), "diff": diff.model_dump(), "status": status})


@mcp.tool()
async def list_backups(udid: str | None = None) -> str:
    """List saved automatic and manual Home Screen backup snapshots."""
    records = backup_manager.list_backups(udid=udid)
    return _json({"backups": [r.model_dump() for r in records]})


@mcp.tool()
async def restore_backup(
    udid: str,
    backup_id: str,
    transport: TransportMode = "auto",
) -> str:
    """Restore a previous Home Screen backup snapshot (creates a safety backup of current state first)."""
    rec, target_state = backup_manager.get_backup(backup_id)
    safety, diff, status = await bridge.set_raw_icon_state(
        udid=udid,
        new_state=target_state,
        reason=f"MCP geri yükleme ({rec.id})",
        source="restore",
        transport=transport,
    )
    await _notify_ui("layout_updated", udid=udid, message=f"Yedek geri yüklendi: {rec.reason or rec.id}", backup_id=safety.id, summary=diff.summary)
    return _json({"restored_from": rec.model_dump(), "safety_backup": safety.model_dump(), "diff": diff.model_dump(), "status": status})


@mcp.tool()
async def get_screen_time(
    udid: str,
    days: int = 7,
    transport: TransportMode = "auto",
) -> str:
    """Get Screen Time usage report (top apps, categories, daily totals, and layout insights)."""
    try:
        apps = await bridge.get_installed_apps(udid=udid, include_system=False, transport=transport)
    except Exception:
        apps = []
    report = screen_time_store.build_report(udid, days=days, apps=apps)
    return _json(report)


@mcp.tool()
async def import_screen_time(
    udid: str,
    entries: list[dict[str, Any]],
    date: str | None = None,
    transport: TransportMode = "auto",
) -> str:
    """Import Screen Time entries into Phon Designer.

    Each entry dict: {"app_name": "YouTube", "bundle_id": optional str, "minutes": 45, "date": optional "YYYY-MM-DD"}.
    """
    try:
        apps = await bridge.get_installed_apps(udid=udid, include_system=False, transport=transport)
    except Exception:
        apps = []
    normalized = []
    for e in entries:
        row = dict(e)
        if date and not row.get("date"):
            row["date"] = date
        normalized.append(row)
    saved = screen_time_store.add_entries(udid, normalized, source="mcp", apps=apps)
    report = screen_time_store.build_report(udid, days=7, apps=apps)
    await _notify_ui(
        "screen_time_updated",
        udid=udid,
        message=f"MCP ajanı {len(saved)} Ekran Süresi kaydı ekledi.",
    )
    return _json({"saved_count": len(saved), "report": report})


@mcp.tool()
async def sync_icloud_screen_time(
    udid: str,
    days: int = 7,
    transport: TransportMode = "auto",
) -> str:
    """Read and return latest Screen Time data synced from iCloud Drive Shortcuts log."""
    try:
        apps = await bridge.get_installed_apps(udid=udid, include_system=False, transport=transport)
    except Exception:
        apps = []
    report = screen_time_store.build_report(udid, days=days, apps=apps)
    await _notify_ui(
        "screen_time_updated",
        udid=udid,
        message="iCloud Kestirmeler Ekran Süresi verisi yenilendi.",
    )
    return _json(report)


@mcp.tool()
async def remote_control_action(action: str) -> str:
    """Send a hardware/system action to a Bluetooth-HID-paired iPhone.

    Supported actions: home, app_switcher, spotlight, screenshot, lock, vol_up, vol_down, mute, play_pause, enter, backspace, escape.
    """
    if not ble_hid.status().get("advertising"):
        await asyncio.to_thread(ble_hid.start)
    res = await asyncio.to_thread(ble_hid.send_action, action)
    return _json(res)


@mcp.tool()
async def remote_control_type(text: str) -> str:
    """Type ASCII text onto a Bluetooth-HID-paired iPhone."""
    if not ble_hid.status().get("advertising"):
        await asyncio.to_thread(ble_hid.start)
    res = await asyncio.to_thread(ble_hid.send_text, text)
    return _json(res)


def main() -> None:
    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
