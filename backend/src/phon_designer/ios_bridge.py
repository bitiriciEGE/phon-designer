"""Async USB + Wi-Fi iOS bridge using pymobiledevice3, with Demo/Mock device support.

IMPORTANT:
- Windows requires SelectorEventLoop for pymobiledevice3 async socket operations.
- Every write to a device (real or mock) creates an automatic backup snapshot FIRST.
"""

from __future__ import annotations

import asyncio
import copy
import hashlib
import io
import re
import sys
from pathlib import Path
from typing import Any, Literal

from PIL import Image, ImageDraw
from pymobiledevice3 import usbmux
from pymobiledevice3.lockdown import create_using_usbmux
from pymobiledevice3.services.installation_proxy import InstallationProxyService
from pymobiledevice3.services.springboard import SpringBoardServicesService

from .backup_manager import BackupManager
from .paths import get_icon_cache_dir
from .layout_engine import (
    classify_app,
    collect_app_locations,
    compute_diff,
    parse_layout,
)
from .models import (
    AppInfo,
    BackupRecord,
    DeviceInfo,
    HomeScreenLayout,
    IconMetrics,
    LayoutDiff,
    TransportMode,
)

DEMO_UDID = "demo-iphone-16-pro"

_UDID_RE = re.compile(r"^[A-Za-z0-9_-]{4,80}$")
_BUNDLE_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,200}$")


def validate_udid(udid: str) -> str:
    if not _UDID_RE.fullmatch(udid or ""):
        raise ValueError("Geçersiz cihaz kimliği (UDID).")
    return udid


def validate_bundle_id(bundle_id: str) -> str:
    if not _BUNDLE_ID_RE.fullmatch(bundle_id or ""):
        raise ValueError("Geçersiz uygulama kimliği (bundle ID).")
    return bundle_id


def _make_demo_apps() -> list[dict[str, Any]]:
    raw = [
        ("com.apple.mobilephone", "Telefon", "System", "1.0"),
        ("com.apple.mobilesafari", "Safari", "System", "27.2"),
        ("com.apple.MobileSMS", "Mesajlar", "System", "27.2"),
        ("com.apple.Music", "Müzik", "System", "4.0"),
        ("com.apple.Preferences", "Ayarlar", "System", "27.2"),
        ("com.apple.camera", "Kamera", "System", "27.2"),
        ("com.apple.mobileslideshow", "Fotoğraflar", "System", "27.2"),
        ("com.apple.mobilenotes", "Notlar", "System", "27.2"),
        ("com.apple.AppStore", "App Store", "System", "27.2"),
        ("com.openai.chat", "ChatGPT", "User", "2.1.0"),
        ("com.anthropic.claude", "Claude", "User", "1.9.4"),
        ("net.whatsapp.WhatsApp", "WhatsApp", "User", "26.1"),
        ("com.burbn.instagram", "Instagram", "User", "360.0"),
        ("com.atebits.Tweetie2", "X", "User", "11.2"),
        ("com.google.ios.youtube", "YouTube", "User", "21.5"),
        ("com.spotify.client", "Spotify", "User", "9.1"),
        ("com.netflix.Netflix", "Netflix", "User", "17.0"),
        ("notion.id", "Notion", "User", "4.5"),
        ("com.google.Gmail", "Gmail", "User", "6.2"),
        ("com.github.stormbreaker.prod", "GitHub", "User", "1.28"),
        ("com.revolut.revolut", "Revolut", "User", "10.4"),
        ("com.paypal.PPClient", "PayPal", "User", "8.9"),
        ("com.google.Maps", "Google Maps", "User", "6.140"),
        ("com.example.transit", "City Transit", "User", "3.4"),
        ("com.amazon.Amazon", "Amazon", "User", "24.2"),
        ("com.example.shophub", "ShopHub", "User", "4.1"),
        ("com.google.Authenticator", "Authenticator", "User", "5.2"),
        ("com.example.fitness", "Fitness+", "User", "2.9"),
    ]
    return [
        {"bundle_id": bid, "display_name": name, "app_type": app_type, "version": ver}
        for bid, name, app_type, ver in raw
    ]


def _make_demo_icon_state() -> list[Any]:
    def node(bid: str, name: str) -> dict[str, str]:
        return {"bundleIdentifier": bid, "displayIdentifier": bid, "displayName": name}

    dock = [
        node("com.apple.mobilephone", "Telefon"),
        node("com.apple.mobilesafari", "Safari"),
        node("net.whatsapp.WhatsApp", "WhatsApp"),
        node("com.apple.Music", "Müzik"),
    ]
    page0 = [
        node("com.apple.Preferences", "Ayarlar"),
        node("com.openai.chat", "ChatGPT"),
        node("com.anthropic.claude", "Claude"),
        node("com.apple.MobileSMS", "Mesajlar"),
        node("com.apple.camera", "Kamera"),
        node("com.apple.mobileslideshow", "Fotoğraflar"),
        node("com.google.ios.youtube", "YouTube"),
        node("com.spotify.client", "Spotify"),
        node("com.burbn.instagram", "Instagram"),
        node("com.revolut.revolut", "Revolut"),
        node("notion.id", "Notion"),
        node("com.github.stormbreaker.prod", "GitHub"),
    ]
    page1 = [
        node("com.google.Maps", "Google Maps"),
        node("com.example.transit", "City Transit"),
        node("com.amazon.Amazon", "Amazon"),
        node("com.example.shophub", "ShopHub"),
        node("com.google.Authenticator", "Authenticator"),
        node("com.example.fitness", "Fitness+"),
        {
            "listType": "folder",
            "displayName": "Sosyal & Medya",
            "iconLists": [[
                node("com.atebits.Tweetie2", "X"),
                node("com.netflix.Netflix", "Netflix"),
            ]],
        },
    ]
    return [dock, page0, page1]


def _generate_demo_icon_png(bundle_id: str, display_name: str = "") -> bytes:
    """Generate a crisp deterministic rounded icon PNG for the Demo device."""
    digest = hashlib.md5(bundle_id.encode("utf-8")).digest()
    c1 = (60 + digest[0] % 150, 70 + digest[1] % 150, 90 + digest[2] % 150)
    c2 = (30 + digest[3] % 120, 40 + digest[4] % 120, 80 + digest[5] % 160)
    size = 180
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    for y in range(size):
        t = y / (size - 1)
        r = int(c1[0] * (1 - t) + c2[0] * t)
        g = int(c1[1] * (1 - t) + c2[1] * t)
        b = int(c1[2] * (1 - t) + c2[2] * t)
        draw.line([(0, y), (size, y)], fill=(r, g, b, 255))

    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=40, fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)

    label = (display_name or bundle_id.split(".")[-1])[:2].upper()
    od = ImageDraw.Draw(out)
    # Draw subtle center circle + large readable initials without external fonts
    od.ellipse([44, 44, 136, 136], fill=(255, 255, 255, 42))
    try:
        from PIL import ImageFont
        font = ImageFont.truetype("arial.ttf", 62)
    except Exception:
        font = ImageFont.load_default()
    bbox = od.textbbox((0, 0), label, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    od.text(((size - tw) / 2, (size - th) / 2 - bbox[1]), label, fill=(255, 255, 255, 245), font=font)

    buf = io.BytesIO()
    out.save(buf, format="PNG")
    return buf.getvalue()


def _generate_demo_wallpaper_png() -> bytes:
    """Generate a dark iOS-style gradient wallpaper PNG for the Demo device."""
    w, h = 393, 852
    img = Image.new("RGB", (w, h), (10, 12, 24))
    draw = ImageDraw.Draw(img)
    for y in range(h):
        t = y / (h - 1)
        r = int(14 + 34 * (1 - abs(t - 0.35) * 1.4))
        g = int(20 + 48 * t * 0.8)
        b = int(42 + 86 * (1 - t * 0.5))
        draw.line([(0, y), (w, y)], fill=(max(0, min(255, r)), max(0, min(255, g)), max(0, min(255, b))))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _transport_to_mux(mode: TransportMode, available: list[str]) -> str | None:
    """Map user transport preference to pymobiledevice3 connection_type ('USB' | 'Network' | None)."""
    avail_upper = {a.upper() for a in available}
    if mode == "usb":
        return "USB"
    if mode == "wifi":
        return "Network"
    # Auto: prefer USB when both are available for fastest reliability, else Wi-Fi
    if "USB" in avail_upper:
        return "USB"
    if "WIFI" in avail_upper or "WI-FI" in avail_upper or "NETWORK" in avail_upper:
        return "Network"
    return None


def _friendly_transport(conn_type: str | None) -> str:
    if not conn_type:
        return "USB"
    c = str(conn_type).upper()
    if c == "NETWORK":
        return "Wi-Fi"
    if c == "USB":
        return "USB"
    return str(conn_type)


class IOSBridge:
    """Unified USB + Wi-Fi + Demo iOS device bridge."""

    def __init__(self, backup_manager: BackupManager | None = None) -> None:
        self.backup_manager = backup_manager or BackupManager()
        self.icon_cache_dir = get_icon_cache_dir()
        self.icon_cache_dir.mkdir(parents=True, exist_ok=True)
        self._demo_state: list[Any] = _make_demo_icon_state()
        self._demo_apps: list[dict[str, Any]] = _make_demo_apps()
        self._wallpaper_bytes_cache: dict[str, bytes] = {}
        self._device_meta_cache: dict[str, dict[str, Any]] = {}

    async def _connect_lockdown(self, udid: str, transport: TransportMode = "auto"):
        validate_udid(udid)
        devices = await usbmux.list_devices()
        matching = [d for d in devices if d.serial == udid]
        if not matching:
            raise RuntimeError(
                f"Cihaz ({udid}) USB veya Wi-Fi üzerinde bulunamadı. "
                "USB kablosunu kontrol edin veya aynı Wi-Fi ağında Wi-Fi eşitlemenin açık olduğundan emin olun."
            )
        avail = [_friendly_transport(d.connection_type) for d in matching]
        mux_type = _transport_to_mux(transport, avail)
        if transport == "usb" and not any(str(d.connection_type).upper() == "USB" for d in matching):
            raise RuntimeError("Bu cihaz şu an USB ile bağlı değil. 'Wi-Fi' veya 'Otomatik' seçeneğini kullanın.")
        if transport == "wifi" and not any(str(d.connection_type).upper() == "NETWORK" for d in matching):
            raise RuntimeError(
                "Bu cihaz şu an Wi-Fi üzerinde görünmüyor. Önce USB ile bağlayıp 'Wi-Fi Bağlantısını Aç' "
                "düğmesine basın ve aynı ağda olduğunuzdan emin olun."
            )

        lockdown = await create_using_usbmux(
            serial=udid,
            connection_type=mux_type,
            autopair=True,
        )
        active = _friendly_transport(mux_type or matching[0].connection_type)
        return lockdown, active

    async def list_devices(self, include_demo: bool = True) -> list[DeviceInfo]:
        grouped: dict[str, dict[str, Any]] = {}
        mux_error: str | None = None
        try:
            mux_devices = await usbmux.list_devices()
        except Exception as exc:
            mux_devices = []
            mux_error = str(exc)

        for d in mux_devices:
            serial = d.serial
            t = _friendly_transport(d.connection_type)
            if serial not in grouped:
                grouped[serial] = {"udid": serial, "transports": [], "mux_types": []}
            if t not in grouped[serial]["transports"]:
                grouped[serial]["transports"].append(t)
                grouped[serial]["mux_types"].append(d.connection_type)

        result: list[DeviceInfo] = []
        for serial, meta in grouped.items():
            transports = sorted(meta["transports"], key=lambda x: (0 if x == "USB" else 1))
            active = transports[0] if transports else None
            info = DeviceInfo(
                udid=serial,
                name=serial[:12],
                transports=transports,
                active_transport=active,
                is_mock=False,
            )
            try:
                mux_type = "USB" if "USB" in transports else "Network"
                async with await create_using_usbmux(
                    serial=serial,
                    connection_type=mux_type,
                    autopair=True,
                ) as lockdown:
                    name = await lockdown.get_value(key="DeviceName")
                    model = await lockdown.get_value(key="ProductType")
                    ios_ver = await lockdown.get_value(key="ProductVersion")
                    build_ver = await lockdown.get_value(key="BuildVersion")
                    wifi_enabled: bool | None = None
                    try:
                        wifi_enabled = bool(await lockdown.get_enable_wifi_connections())
                    except Exception:
                        wifi_enabled = None
                    info.name = str(name or serial[:12])
                    info.model = str(model or "iPhone")
                    info.ios_version = str(ios_ver or "Unknown")
                    info.build_version = str(build_ver) if build_ver else None
                    info.wifi_enabled = wifi_enabled
                    self._device_meta_cache[serial] = {
                        "name": info.name,
                        "model": info.model,
                        "ios_version": info.ios_version,
                    }
            except Exception as exc:
                info.error = str(exc)
            result.append(info)

        if include_demo:
            result.append(
                DeviceInfo(
                    udid=DEMO_UDID,
                    name="Demo iPhone 16 Pro",
                    model="iPhone17,1 (Simülasyon)",
                    ios_version="27.2",
                    transports=["Demo"],
                    active_transport="Demo",
                    wifi_enabled=True,
                    is_mock=True,
                    error=mux_error if not result else None,
                )
            )
        return result

    async def enable_wifi_connection(self, udid: str, enable: bool = True) -> dict[str, Any]:
        """Enable or disable wireless (Wi-Fi usbmux) sync connections on a paired USB device."""
        if udid == DEMO_UDID:
            return {
                "udid": udid,
                "wifi_enabled": enable,
                "message": "Demo cihazda Wi-Fi modu simüle edildi.",
            }
        async with (await self._connect_lockdown(udid, transport="usb"))[0] as lockdown:
            await lockdown.set_enable_wifi_connections(enable)
            verified = await lockdown.get_enable_wifi_connections()
            return {
                "udid": udid,
                "wifi_enabled": bool(verified),
                "message": (
                    "Wi-Fi bağlantısı etkinleştirildi! Artık USB kablosunu çıkarıp aynı Wi-Fi ağında bağlanabilirsiniz."
                    if verified
                    else "Wi-Fi bağlantısı kapatıldı."
                ),
            }

    async def get_raw_icon_state(self, udid: str, transport: TransportMode = "auto") -> tuple[list[Any], IconMetrics, dict[str, Any]]:
        if udid == DEMO_UDID:
            return (
                copy.deepcopy(self._demo_state),
                IconMetrics(),
                {"name": "Demo iPhone 16 Pro", "ios_version": "27.2", "active_transport": "Demo"},
            )

        lockdown, active = await self._connect_lockdown(udid, transport=transport)
        async with lockdown:
            name = str(await lockdown.get_value(key="DeviceName") or udid[:12])
            ios_version = str(await lockdown.get_value(key="ProductVersion") or "Unknown")
            self._device_meta_cache[udid] = {"name": name, "ios_version": ios_version}
            async with SpringBoardServicesService(lockdown=lockdown) as sb:
                raw_state = await sb.get_icon_state(format_version="2")
                metrics = IconMetrics()
                try:
                    m = await sb.get_homescreen_icon_metrics()
                    metrics = IconMetrics(
                        columns=int(m.get("homeScreenIconColumns", 4)),
                        rows=int(m.get("homeScreenIconRows", 6)),
                        dock_max_count=int(m.get("homeScreenIconDockMaxCount", 4)),
                        folder_columns=int(m.get("homeScreenIconFolderColumns", 3)),
                        folder_rows=int(m.get("homeScreenIconFolderRows", 3)),
                        folder_max_pages=int(m.get("homeScreenIconFolderMaxPages", 15)),
                        max_pages=int(m.get("homeScreenIconMaxPages", 15)),
                        screen_width=float(m.get("homeScreenWidth", 393.0)),
                        screen_height=float(m.get("homeScreenHeight", 852.0)),
                        icon_width=float(m.get("homeScreenIconWidth", 64.0)),
                        icon_height=float(m.get("homeScreenIconHeight", 64.0)),
                    )
                except Exception:
                    pass
                return (
                    raw_state if isinstance(raw_state, list) else [],
                    metrics,
                    {"name": name, "ios_version": ios_version, "active_transport": active},
                )

    async def get_installed_apps(
        self,
        udid: str,
        include_system: bool = False,
        transport: TransportMode = "auto",
        raw_state: list[Any] | None = None,
    ) -> list[AppInfo]:
        if raw_state is None:
            raw_state, _, _ = await self.get_raw_icon_state(udid, transport=transport)
        locations = collect_app_locations(raw_state)

        apps: list[AppInfo] = []
        if udid == DEMO_UDID:
            for a in self._demo_apps:
                if not include_system and a["app_type"] == "System" and a["bundle_id"] not in locations:
                    continue
                apps.append(
                    AppInfo(
                        bundle_id=a["bundle_id"],
                        display_name=a["display_name"],
                        version=a["version"],
                        app_type=a["app_type"],
                        category=classify_app(a["bundle_id"], a["display_name"]),
                        location=locations.get(a["bundle_id"]),
                    )
                )
            apps.sort(key=lambda x: x.display_name.lower())
            return apps

        lockdown, _ = await self._connect_lockdown(udid, transport=transport)
        async with lockdown:
            async with InstallationProxyService(lockdown=lockdown) as ip:
                app_type = "Any" if include_system else "User"
                raw_apps = await ip.get_apps(application_type=app_type)
                # Also fetch system apps that are currently placed on the home screen
                hs_system_bids = [bid for bid in locations if bid not in raw_apps]
                if not include_system and hs_system_bids:
                    try:
                        extra = await ip.get_apps(application_type="System", bundle_identifiers=hs_system_bids)
                        raw_apps.update(extra)
                    except Exception:
                        pass

        for bid, info in raw_apps.items():
            disp = str(info.get("CFBundleDisplayName") or info.get("CFBundleName") or bid)
            disp = disp.replace("\u200e", "").replace("\u200f", "").strip()
            ver = info.get("CFBundleShortVersionString")
            atype_raw = str(info.get("ApplicationType") or "User")
            atype: Literal["User", "System"] = "System" if atype_raw == "System" else "User"
            apps.append(
                AppInfo(
                    bundle_id=bid,
                    display_name=disp,
                    version=str(ver) if ver else None,
                    app_type=atype,
                    category=classify_app(bid, disp),
                    location=locations.get(bid),
                )
            )
        apps.sort(key=lambda x: x.display_name.lower())
        return apps

    async def get_layout(
        self,
        udid: str,
        include_system_apps: bool = False,
        transport: TransportMode = "auto",
    ) -> tuple[HomeScreenLayout, list[AppInfo], list[Any]]:
        raw_state, metrics, meta = await self.get_raw_icon_state(udid, transport=transport)
        apps = await self.get_installed_apps(
            udid,
            include_system=include_system_apps,
            transport=transport,
            raw_state=raw_state,
        )
        apps_map = {a.bundle_id: a for a in apps}
        layout = parse_layout(
            raw_state=raw_state,
            udid=udid,
            device_name=meta["name"],
            ios_version=meta["ios_version"],
            metrics=metrics,
            apps_by_bundle=apps_map,
        )
        layout.stats["active_transport"] = meta["active_transport"]
        return layout, apps, raw_state

    async def set_raw_icon_state(
        self,
        udid: str,
        new_state: list[Any],
        reason: str = "Düzen güncellemesi",
        source: Literal["manual", "mcp", "restore"] = "manual",
        transport: TransportMode = "auto",
        apps_by_bundle: dict[str, AppInfo] | None = None,
    ) -> tuple[BackupRecord, LayoutDiff, dict[str, Any]]:
        """MANDATORY automatic backup BEFORE writing, then apply new icon_state."""
        before_raw, _, meta = await self.get_raw_icon_state(udid, transport=transport)
        backup = self.backup_manager.create_backup(
            udid=udid,
            raw_icon_state=before_raw,
            reason=reason,
            source=source,
            device_name=meta.get("name"),
            ios_version=meta.get("ios_version"),
        )
        diff = compute_diff(before_raw, new_state, apps_by_bundle=apps_by_bundle)

        if udid == DEMO_UDID:
            self._demo_state = copy.deepcopy(new_state)
            return backup, diff, {"verified": True, "active_transport": "Demo"}

        lockdown, active = await self._connect_lockdown(udid, transport=transport)
        async with lockdown:
            async with SpringBoardServicesService(lockdown=lockdown) as sb:
                await sb.set_icon_state(new_state)
                verified = True
                try:
                    _ = await sb.get_icon_state(format_version="2")
                except Exception:
                    verified = False
                return backup, diff, {"verified": verified, "active_transport": active}

    async def get_icon_png(self, udid: str, bundle_id: str, transport: TransportMode = "auto") -> bytes:
        validate_udid(udid)
        validate_bundle_id(bundle_id)
        safe_name = hashlib.sha256(f"{udid}:{bundle_id}".encode("utf-8")).hexdigest()[:24] + ".png"
        cache_path = self.icon_cache_dir / safe_name
        if cache_path.exists():
            return cache_path.read_bytes()

        if udid == DEMO_UDID:
            match = next((a["display_name"] for a in self._demo_apps if a["bundle_id"] == bundle_id), "")
            data = _generate_demo_icon_png(bundle_id, match)
            cache_path.write_bytes(data)
            return data

        try:
            lockdown, _ = await self._connect_lockdown(udid, transport=transport)
            async with lockdown:
                async with SpringBoardServicesService(lockdown=lockdown) as sb:
                    data = await sb.get_icon_pngdata(bundle_id)
            if data and len(data) > 0:
                cache_path.write_bytes(data)
                return data
        except Exception:
            pass

        # Fallback generated placeholder so UI never shows broken images
        return _generate_demo_icon_png(bundle_id)

    async def get_wallpaper_png(self, udid: str, transport: TransportMode = "auto") -> bytes | None:
        if udid in self._wallpaper_bytes_cache:
            return self._wallpaper_bytes_cache[udid]

        if udid == DEMO_UDID:
            data = _generate_demo_wallpaper_png()
            self._wallpaper_bytes_cache[udid] = data
            return data

        lockdown, _ = await self._connect_lockdown(udid, transport=transport)
        async with lockdown:
            async with SpringBoardServicesService(lockdown=lockdown) as sb:
                # iOS 16+ poster-based wallpapers succeed via get_wallpaper_preview_image('homescreen')
                for fn in (
                    lambda: sb.get_wallpaper_preview_image("homescreen"),
                    lambda: sb.get_wallpaper_pngdata(),
                ):
                    try:
                        data = await fn()
                        if data and len(data) > 100:
                            self._wallpaper_bytes_cache[udid] = data
                            return data
                    except Exception:
                        continue
        return None


def run_async_windows(coro):
    """Run an async coroutine using SelectorEventLoop on Windows for pymobiledevice3."""
    if sys.platform == "win32":
        return asyncio.run(coro, loop_factory=asyncio.SelectorEventLoop)
    return asyncio.run(coro)
