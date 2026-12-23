"""Strictly READ-ONLY live USB/Wi-Fi probe for a connected iPhone.

Never modifies the device layout! Saves a baseline reference snapshot under the
app's local backups directory (backups/initial_probe_snapshot.json).
"""

from __future__ import annotations

import asyncio
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from pymobiledevice3 import usbmux
from pymobiledevice3.lockdown import create_using_usbmux
from pymobiledevice3.services.installation_proxy import InstallationProxyService
from pymobiledevice3.services.springboard import SpringBoardServicesService

PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKUP_DIR = PROJECT_ROOT / "backups"


def summarize_node(node: Any) -> dict[str, Any]:
    if isinstance(node, dict):
        return {
            "type": "dict",
            "keys": sorted(list(node.keys())),
            "listType": node.get("listType"),
            "displayName": node.get("displayName"),
            "bundleIdentifier": node.get("bundleIdentifier"),
            "elementType": node.get("elementType"),
            "gridSize": node.get("gridSize"),
            "has_iconLists": "iconLists" in node,
            "has_widget": "widget" in node or "elements" in node or "userSelectedElementIdentifier" in node,
        }
    return {"type": type(node).__name__, "value": str(node)[:80]}


async def run_probe() -> int:
    devices = await usbmux.list_devices()
    print(f"Found {len(devices)} mux device(s):")
    for d in devices:
        print(f"  - serial={d.serial} connection_type={d.connection_type} devid={getattr(d, 'devid', None)}")

    if not devices:
        print("ERROR: No iOS device visible via usbmux.")
        return 1

    # Prefer USB for initial probe
    target = next((d for d in devices if str(d.connection_type).upper() == "USB"), devices[0])
    print(f"\nConnecting to {target.serial} via {target.connection_type}...")

    async with await create_using_usbmux(
        serial=target.serial,
        connection_type=target.connection_type,
        autopair=True,
    ) as lockdown:
        name = await lockdown.get_value(key="DeviceName")
        product_type = await lockdown.get_value(key="ProductType")
        product_version = await lockdown.get_value(key="ProductVersion")
        build_version = await lockdown.get_value(key="BuildVersion")
        try:
            wifi_enabled = await lockdown.get_enable_wifi_connections()
        except Exception as exc:
            wifi_enabled = f"error: {exc}"

        print(f"Device Name   : {name}")
        print(f"Model         : {product_type}")
        print(f"iOS Version   : {product_version} ({build_version})")
        print(f"Wi-Fi Sync On : {wifi_enabled}")

        async with InstallationProxyService(lockdown=lockdown) as ip:
            user_apps = await ip.get_apps(application_type="User")
            system_apps = await ip.get_apps(application_type="System")
        print(f"\nUser apps   : {len(user_apps)}")
        print(f"System apps : {len(system_apps)}")
        for bid, info in list(user_apps.items())[:5]:
            disp = info.get("CFBundleDisplayName") or info.get("CFBundleName") or bid
            print(f"  - {disp} ({bid}) v{info.get('CFBundleShortVersionString', '?')}")

        async with SpringBoardServicesService(lockdown=lockdown) as sb:
            try:
                metrics = await sb.get_homescreen_icon_metrics()
                print(f"\nIcon metrics: {metrics}")
            except Exception as exc:
                print(f"\nIcon metrics error: {exc}")

            icon_state = await sb.get_icon_state(format_version="2")
            print(f"\nget_icon_state(format_version='2') returned {len(icon_state)} top-level list(s):")
            dock = icon_state[0] if len(icon_state) > 0 else []
            pages = icon_state[1:] if len(icon_state) > 1 else []
            print(f"  Dock items : {len(dock)}")
            print(f"  Pages      : {len(pages)}")

            folder_count = 0
            widget_count = 0
            app_count = 0
            sample_folder = None
            sample_widget = None
            sample_app = None
            observed_item_keys: set[str] = set()
            observed_page_types: set[str] = set()

            for p_idx, page in enumerate(icon_state):
                observed_page_types.add(type(page).__name__)
                if isinstance(page, list):
                    for item in page:
                        if isinstance(item, dict):
                            observed_item_keys.update(item.keys())
                            if item.get("listType") == "folder":
                                folder_count += 1
                                if sample_folder is None:
                                    sample_folder = {k: (v if k != "iconLists" else f"<{len(v)} page(s), first={len(v[0]) if v else 0} items>") for k, v in item.items()}
                            elif "widget" in item or item.get("elementType") or item.get("iconType") == "custom" or "elements" in item or "gridSize" in item:
                                widget_count += 1
                                if sample_widget is None:
                                    sample_widget = item
                            elif "bundleIdentifier" in item:
                                app_count += 1
                                if sample_app is None:
                                    sample_app = item
                            else:
                                # Unknown dict type
                                if sample_widget is None:
                                    sample_widget = item
                        elif isinstance(item, str):
                            app_count += 1

            print(f"  Top-level apps    : {app_count}")
            print(f"  Top-level folders : {folder_count}")
            print(f"  Widgets/Other     : {widget_count}")
            print(f"  Page types        : {sorted(observed_page_types)}")
            print(f"  Observed item keys: {sorted(observed_item_keys)}")
            if sample_app:
                print(f"  Sample app node   : {json.dumps(sample_app, ensure_ascii=False, default=str)[:400]}")
            if sample_folder:
                print(f"  Sample folder node: {json.dumps(sample_folder, ensure_ascii=False, default=str)[:400]}")
            if sample_widget:
                print(f"  Sample widget/dict: {json.dumps(sample_widget, ensure_ascii=False, default=str)[:500]}")

            # Check sample icon PNG
            sample_bid = next(iter(user_apps.keys()), "com.apple.Preferences")
            try:
                icon_bytes = await sb.get_icon_pngdata(sample_bid)
                print(f"\nIcon PNG check ({sample_bid}): {len(icon_bytes)} bytes, magic={icon_bytes[:8]!r}")
            except Exception as exc:
                print(f"\nIcon PNG check error ({sample_bid}): {exc}")

            # Check wallpaper PNG
            try:
                wp_bytes = await sb.get_wallpaper_pngdata()
                print(f"Wallpaper PNG check: {len(wp_bytes)} bytes, magic={wp_bytes[:8]!r}")
            except Exception as exc:
                print(f"Wallpaper PNG check error: {exc}")

            try:
                wp_prev = await sb.get_wallpaper_preview_image("homescreen")
                print(f"Wallpaper preview ('homescreen'): {len(wp_prev)} bytes, magic={wp_prev[:8]!r}")
            except Exception as exc:
                print(f"Wallpaper preview ('homescreen') error: {exc}")

            # Save baseline read-only snapshot (convert bytes/datetime safely via default=str)
            BACKUP_DIR.mkdir(parents=True, exist_ok=True)
            snapshot_path = BACKUP_DIR / "initial_probe_snapshot.json"
            payload = {
                "id": "initial_probe_snapshot",
                "udid": target.serial,
                "device_name": name,
                "model": product_type,
                "ios_version": product_version,
                "build_version": build_version,
                "connection_type": str(target.connection_type),
                "wifi_enabled": wifi_enabled if isinstance(wifi_enabled, bool) else None,
                "created_at": datetime.now(timezone.utc).isoformat(),
                "source": "probe",
                "reason": "İlk salt-okunur USB doğrulama yedeği",
                "raw_icon_state": icon_state,
            }
            snapshot_path.write_text(
                json.dumps(payload, ensure_ascii=False, indent=2, default=str),
                encoding="utf-8",
            )
            print(f"\nSaved read-only baseline snapshot to: {snapshot_path}")

    return 0


def main() -> int:
    if sys.platform == "win32":
        return asyncio.run(run_probe(), loop_factory=asyncio.SelectorEventLoop)
    return asyncio.run(run_probe())


if __name__ == "__main__":
    raise SystemExit(main())
