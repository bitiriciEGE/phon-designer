"""FastAPI + WebSocket backend server for Phon Designer desktop app.

Security model:
- Binds strictly to 127.0.0.1:8765 (loopback only).
- Enforces DNS-rebinding protection via Host header allowlist.
- Requires a per-session 256-bit bearer token (`X-Phon-Token` header or `?token=`
  for image/WebSocket URLs) on every endpoint except `/api/health`.
- Restricts CORS to explicit local origins.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import os
import secrets
import sys
from contextlib import asynccontextmanager
from typing import Any

import uvicorn
from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from .backup_manager import BackupManager
from .ble_hid_manager import BleHidManager
from .ios_bridge import IOSBridge
from .layout_engine import (
    analyze_homescreen,
    apply_structured_layout,
    compute_diff,
    create_folder_in_state,
    move_apps_in_state,
    organize_homescreen_state,
    parse_layout,
)
from .models import (
    ApplyLayoutRequest,
    MoveSpec,
    OrganizeRequest,
    TransportMode,
)
from .paths import get_runtime_state_file
from .screen_time import (
    MAX_OCR_IMAGE_BYTES,
    ScreenTimeStore,
    parse_screentime_ocr_text,
    run_windows_ocr,
)
from .uxplay_manager import UxPlayManager

ALLOWED_HOSTS = {"127.0.0.1", "localhost", "::1"}
API_HOST = "127.0.0.1"
API_PORT = 8765

_SESSION_TOKEN: str | None = None


def get_api_token() -> str:
    """Return active session token (env-provided or freshly generated & persisted)."""
    global _SESSION_TOKEN
    if _SESSION_TOKEN is None:
        env_tok = os.environ.get("PHON_API_TOKEN", "").strip()
        _SESSION_TOKEN = env_tok if env_tok else secrets.token_urlsafe(32)
    return _SESSION_TOKEN


def health_proof(token: str, nonce: str) -> str:
    """Prove knowledge of the session token without revealing it."""
    return hmac.new(token.encode("utf-8"), nonce.encode("utf-8"), hashlib.sha256).hexdigest()


def _write_runtime_state(token: str) -> None:
    try:
        path = get_runtime_state_file()
        path.write_text(
            json.dumps({"token": token, "host": API_HOST, "port": API_PORT}, indent=2),
            encoding="utf-8",
        )
    except Exception:
        pass


def _strip_host(raw_host: str) -> str:
    host = raw_host.strip().lower()
    if host.startswith("["):
        return host.split("]")[0].lstrip("[")
    return host.split(":")[0]


def _extract_token(request: Request) -> str:
    header_tok = request.headers.get("x-phon-token", "").strip()
    if header_tok:
        return header_tok
    return request.query_params.get("token", "").strip()


class ConnectionHub:
    def __init__(self) -> None:
        self._clients: list[WebSocket] = []

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self._clients.append(ws)

    def disconnect(self, ws: WebSocket) -> None:
        if ws in self._clients:
            self._clients.remove(ws)

    async def broadcast(self, event: dict[str, Any]) -> None:
        stale: list[WebSocket] = []
        payload = json.dumps(event, ensure_ascii=False)
        for ws in list(self._clients):
            try:
                await ws.send_text(payload)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self.disconnect(ws)


backup_manager = BackupManager()
bridge = IOSBridge(backup_manager=backup_manager)
screen_time_store = ScreenTimeStore()
uxplay = UxPlayManager()
ble_hid = BleHidManager()
hub = ConnectionHub()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    tok = get_api_token()
    _write_runtime_state(tok)
    yield
    uxplay.stop()
    ble_hid.shutdown()


app = FastAPI(
    title="Phon Designer API",
    version="0.1.0",
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)

# Restrict CORS to local Vite dev server and packaged Electron file:// renderer.
# Every state-reading/mutating endpoint still enforces the secret X-Phon-Token.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "null",
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Phon-Token"],
)


@app.middleware("http")
async def security_middleware(request: Request, call_next):
    # 1. DNS-rebinding defense: reject unexpected Host headers
    raw_host = request.headers.get("host", "")
    if raw_host and _strip_host(raw_host) not in ALLOWED_HOSTS:
        return JSONResponse(status_code=403, content={"detail": "Forbidden host header."})

    path = request.url.path
    # 2. Allow unauthenticated health probe and CORS preflight
    if request.method == "OPTIONS" or path == "/api/health":
        response = await call_next(request)
    elif path.startswith("/api/"):
        provided = _extract_token(request)
        expected = get_api_token()
        if not provided or not secrets.compare_digest(provided, expected):
            return JSONResponse(status_code=401, content={"detail": "Unauthorized: invalid session token."})
        response = await call_next(request)
    else:
        response = await call_next(request)

    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    return response


class InternalNotifyBody(BaseModel):
    event: str
    udid: str | None = None
    message: str | None = None
    backup_id: str | None = None
    summary: str | None = None


class CreateFolderBody(BaseModel):
    folder_name: str
    bundle_ids: list[str]
    page_index: int | None = None
    source: str = "manual"
    transport: TransportMode = "auto"


class MoveAppsBody(BaseModel):
    moves: list[MoveSpec]
    source: str = "manual"
    transport: TransportMode = "auto"


class VideoMirrorStartBody(BaseModel):
    server_name: str = "Phon Designer"


class EnableWifiBody(BaseModel):
    enable: bool = True


class RestoreBackupBody(BaseModel):
    backup_id: str
    transport: TransportMode = "auto"


class ScreenTimeImportEntry(BaseModel):
    app_name: str
    bundle_id: str | None = None
    minutes: float
    date: str | None = None


class ScreenTimeImportBody(BaseModel):
    entries: list[ScreenTimeImportEntry]
    source: str = "manual"
    transport: TransportMode = "auto"


class ScreenTimeOcrBody(BaseModel):
    image_base64: str
    date: str | None = None
    transport: TransportMode = "auto"


class RemoteActionBody(BaseModel):
    action: str


class RemoteTypeBody(BaseModel):
    text: str


class RemoteMouseBody(BaseModel):
    btn: int = 0
    dx: int = 0
    dy: int = 0
    wheel: int = 0


class RemoteKeyBody(BaseModel):
    mod: int = 0
    code: int = 0


@app.get("/api/health")
async def health(nonce: str | None = Query(default=None, min_length=16, max_length=128)) -> dict[str, Any]:
    body: dict[str, Any] = {"status": "ok", "service": "phon-designer", "version": "0.1.0"}
    if nonce:
        # Lets local clients verify this is the real backend before sending it the token.
        body["proof"] = health_proof(get_api_token(), nonce)
    return body


@app.get("/api/devices")
async def list_devices(include_demo: bool = True) -> dict[str, Any]:
    devices = await bridge.list_devices(include_demo=include_demo)
    return {"devices": [d.model_dump() for d in devices]}


@app.post("/api/devices/{udid}/enable-wifi")
async def enable_wifi(udid: str, body: EnableWifiBody | None = None) -> dict[str, Any]:
    enable = True if body is None else body.enable
    try:
        return await bridge.enable_wifi_connection(udid, enable=enable)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/devices/{udid}/apps")
async def get_apps(
    udid: str,
    include_system: bool = False,
    transport: TransportMode = Query(default="auto"),
) -> dict[str, Any]:
    try:
        apps = await bridge.get_installed_apps(udid, include_system=include_system, transport=transport)
        return {"udid": udid, "count": len(apps), "apps": [a.model_dump() for a in apps]}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/devices/{udid}/layout")
async def get_layout(
    udid: str,
    include_system_apps: bool = False,
    transport: TransportMode = Query(default="auto"),
) -> dict[str, Any]:
    try:
        layout, apps, raw_state = await bridge.get_layout(
            udid,
            include_system_apps=include_system_apps,
            transport=transport,
        )
        analysis = analyze_homescreen(raw_state, apps)
        return {
            "layout": layout.model_dump(),
            "apps": [a.model_dump() for a in apps],
            "analysis": analysis,
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/devices/{udid}/analysis")
async def get_analysis(
    udid: str,
    include_system: bool = False,
    transport: TransportMode = Query(default="auto"),
) -> dict[str, Any]:
    try:
        raw_state, _, _ = await bridge.get_raw_icon_state(udid, transport=transport)
        apps = await bridge.get_installed_apps(
            udid,
            include_system=include_system,
            transport=transport,
            raw_state=raw_state,
        )
        analysis = analyze_homescreen(raw_state, apps)
        st = screen_time_store.build_report(udid, days=7, apps=apps)
        if st["total_minutes"] > 0:
            analysis["screen_time_summary"] = {
                "total_formatted": st["total_formatted"],
                "daily_average_formatted": st["daily_average_formatted"],
                "top_apps": st["top_apps"][:5],
                "insights": st["insights"],
            }
        return analysis
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/devices/{udid}/icon/{bundle_id}")
async def get_icon(
    udid: str,
    bundle_id: str,
    transport: TransportMode = Query(default="auto"),
) -> Response:
    try:
        png = await bridge.get_icon_png(udid, bundle_id, transport=transport)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return Response(
        content=png,
        media_type="image/png",
        headers={"Cache-Control": "private, max-age=3600"},
    )


@app.get("/api/devices/{udid}/wallpaper")
async def get_wallpaper(
    udid: str,
    transport: TransportMode = Query(default="auto"),
) -> Response:
    try:
        png = await bridge.get_wallpaper_png(udid, transport=transport)
    except Exception as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if not png:
        raise HTTPException(status_code=404, detail="Duvar kağıdı görüntüsü alınamadı.")
    return Response(
        content=png,
        media_type="image/png",
        headers={"Cache-Control": "private, max-age=1800"},
    )


@app.post("/api/devices/{udid}/layout/preview")
async def preview_layout(udid: str, req: OrganizeRequest) -> dict[str, Any]:
    try:
        raw_state, metrics, meta = await bridge.get_raw_icon_state(udid, transport=req.transport)
        apps = await bridge.get_installed_apps(udid, include_system=False, transport=req.transport, raw_state=raw_state)
        apps_map = {a.bundle_id: a for a in apps}
        new_raw = organize_homescreen_state(
            raw_state,
            folders=req.folders,
            dock=req.dock,
            keep_unlisted_on_homescreen=req.keep_unlisted_on_homescreen,
            keep_widgets=req.keep_widgets,
            apps_by_bundle=apps_map,
            metrics=metrics,
        )
        diff = compute_diff(raw_state, new_raw, apps_by_bundle=apps_map)
        parsed = parse_layout(new_raw, udid, meta["name"], meta["ios_version"], metrics=metrics, apps_by_bundle=apps_map)
        return {"layout": parsed.model_dump(), "diff": diff.model_dump()}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/devices/{udid}/layout/apply")
async def apply_layout(udid: str, req: ApplyLayoutRequest) -> dict[str, Any]:
    try:
        raw_state, metrics, meta = await bridge.get_raw_icon_state(udid, transport=req.transport)
        apps = await bridge.get_installed_apps(udid, include_system=True, transport=req.transport, raw_state=raw_state)
        apps_map = {a.bundle_id: a for a in apps}
        new_raw = apply_structured_layout(raw_state, req.layout, apps_by_bundle=apps_map)
        backup, diff, status = await bridge.set_raw_icon_state(
            udid=udid,
            new_state=new_raw,
            reason=req.reason,
            source=req.source,
            transport=req.transport,
            apps_by_bundle=apps_map,
        )
        updated_layout = parse_layout(new_raw, udid, meta["name"], meta["ios_version"], metrics=metrics, apps_by_bundle=apps_map)
        await hub.broadcast({
            "event": "layout_updated",
            "udid": udid,
            "source": req.source,
            "backup_id": backup.id,
            "summary": diff.summary,
        })
        return {
            "backup": backup.model_dump(),
            "diff": diff.model_dump(),
            "status": status,
            "layout": updated_layout.model_dump(),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/devices/{udid}/layout/organize")
async def organize_layout(udid: str, req: OrganizeRequest) -> dict[str, Any]:
    try:
        raw_state, metrics, meta = await bridge.get_raw_icon_state(udid, transport=req.transport)
        apps = await bridge.get_installed_apps(udid, include_system=True, transport=req.transport, raw_state=raw_state)
        apps_map = {a.bundle_id: a for a in apps}
        new_raw = organize_homescreen_state(
            raw_state,
            folders=req.folders,
            dock=req.dock,
            keep_unlisted_on_homescreen=req.keep_unlisted_on_homescreen,
            keep_widgets=req.keep_widgets,
            apps_by_bundle=apps_map,
            metrics=metrics,
        )
        backup, diff, status = await bridge.set_raw_icon_state(
            udid=udid,
            new_state=new_raw,
            reason=req.reason,
            source=req.source,
            transport=req.transport,
            apps_by_bundle=apps_map,
        )
        updated_layout = parse_layout(new_raw, udid, meta["name"], meta["ios_version"], metrics=metrics, apps_by_bundle=apps_map)
        await hub.broadcast({
            "event": "layout_updated",
            "udid": udid,
            "source": req.source,
            "backup_id": backup.id,
            "summary": diff.summary,
        })
        return {
            "backup": backup.model_dump(),
            "diff": diff.model_dump(),
            "status": status,
            "layout": updated_layout.model_dump(),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/devices/{udid}/layout/create-folder")
async def api_create_folder(udid: str, body: CreateFolderBody) -> dict[str, Any]:
    try:
        raw_state, metrics, _ = await bridge.get_raw_icon_state(udid, transport=body.transport)
        apps = await bridge.get_installed_apps(udid, include_system=True, transport=body.transport, raw_state=raw_state)
        apps_map = {a.bundle_id: a for a in apps}
        new_raw = create_folder_in_state(
            raw_state,
            folder_name=body.folder_name,
            bundle_ids=body.bundle_ids,
            page_index=body.page_index,
            apps_by_bundle=apps_map,
            folder_per_page=metrics.folder_columns * metrics.folder_rows,
        )
        backup, diff, status = await bridge.set_raw_icon_state(
            udid=udid,
            new_state=new_raw,
            reason=f"Klasör oluşturuldu: {body.folder_name}",
            source="mcp" if body.source == "mcp" else "manual",
            transport=body.transport,
            apps_by_bundle=apps_map,
        )
        await hub.broadcast({
            "event": "layout_updated",
            "udid": udid,
            "source": body.source,
            "backup_id": backup.id,
            "summary": diff.summary,
        })
        return {"backup": backup.model_dump(), "diff": diff.model_dump(), "status": status}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/devices/{udid}/layout/move-apps")
async def api_move_apps(udid: str, body: MoveAppsBody) -> dict[str, Any]:
    try:
        raw_state, metrics, _ = await bridge.get_raw_icon_state(udid, transport=body.transport)
        apps = await bridge.get_installed_apps(udid, include_system=True, transport=body.transport, raw_state=raw_state)
        apps_map = {a.bundle_id: a for a in apps}
        new_raw = move_apps_in_state(
            raw_state,
            moves=body.moves,
            apps_by_bundle=apps_map,
            dock_max=metrics.dock_max_count,
            folder_per_page=metrics.folder_columns * metrics.folder_rows,
        )
        backup, diff, status = await bridge.set_raw_icon_state(
            udid=udid,
            new_state=new_raw,
            reason="Uygulamalar taşındı",
            source="mcp" if body.source == "mcp" else "manual",
            transport=body.transport,
            apps_by_bundle=apps_map,
        )
        await hub.broadcast({
            "event": "layout_updated",
            "udid": udid,
            "source": body.source,
            "backup_id": backup.id,
            "summary": diff.summary,
        })
        return {"backup": backup.model_dump(), "diff": diff.model_dump(), "status": status}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/backups")
async def list_backups(udid: str | None = None) -> dict[str, Any]:
    records = backup_manager.list_backups(udid=udid)
    return {"backups": [r.model_dump() for r in records]}


@app.post("/api/devices/{udid}/backups/create")
async def create_manual_backup(udid: str, transport: TransportMode = Query(default="auto")) -> dict[str, Any]:
    try:
        raw_state, _, meta = await bridge.get_raw_icon_state(udid, transport=transport)
        rec = backup_manager.create_backup(
            udid=udid,
            raw_icon_state=raw_state,
            reason="Manuel yedek",
            source="manual",
            device_name=meta.get("name"),
            ios_version=meta.get("ios_version"),
        )
        await hub.broadcast({"event": "backup_created", "udid": udid, "backup_id": rec.id})
        return {"backup": rec.model_dump()}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/devices/{udid}/backups/restore")
async def restore_backup(udid: str, body: RestoreBackupBody) -> dict[str, Any]:
    try:
        rec, target_state = backup_manager.get_backup(body.backup_id)
        safety_backup, diff, status = await bridge.set_raw_icon_state(
            udid=udid,
            new_state=target_state,
            reason=f"Geri yükleme öncesi ({rec.id})",
            source="restore",
            transport=body.transport,
        )
        await hub.broadcast({
            "event": "layout_updated",
            "udid": udid,
            "source": "restore",
            "backup_id": safety_backup.id,
            "summary": f"Yedek geri yüklendi: {rec.reason or rec.id}",
        })
        return {
            "restored_from": rec.model_dump(),
            "safety_backup": safety_backup.model_dump(),
            "diff": diff.model_dump(),
            "status": status,
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/devices/{udid}/screen-time")
async def get_screen_time(
    udid: str,
    days: int = Query(default=7, ge=1, le=90),
    transport: TransportMode = Query(default="auto"),
) -> dict[str, Any]:
    try:
        try:
            apps = await bridge.get_installed_apps(udid, include_system=False, transport=transport)
        except Exception:
            apps = []
        return screen_time_store.build_report(udid, days=days, apps=apps)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/devices/{udid}/screen-time/import")
async def import_screen_time(udid: str, body: ScreenTimeImportBody) -> dict[str, Any]:
    try:
        try:
            apps = await bridge.get_installed_apps(udid, include_system=False, transport=body.transport)
        except Exception:
            apps = []
        saved = screen_time_store.add_entries(
            udid,
            [e.model_dump() for e in body.entries],
            source="mcp" if body.source == "mcp" else "manual",
            apps=apps,
        )
        report = screen_time_store.build_report(udid, days=7, apps=apps)
        await hub.broadcast({
            "event": "screen_time_updated",
            "udid": udid,
            "message": f"Ekran Süresi güncellendi ({len(saved)} kayıt eklendi).",
        })
        return {"saved_count": len(saved), "saved": saved, "report": report}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/devices/{udid}/screen-time/ocr")
async def ocr_screen_time(udid: str, body: ScreenTimeOcrBody) -> dict[str, Any]:
    raw_b64 = body.image_base64.strip()
    if "," in raw_b64 and raw_b64.startswith("data:image/"):
        raw_b64 = raw_b64.split(",", 1)[1]
    if len(raw_b64) > (MAX_OCR_IMAGE_BYTES * 4 // 3) + 1024:
        raise HTTPException(status_code=400, detail="Görsel 10 MB sınırını aşıyor.")
    try:
        img_bytes = base64.b64decode(raw_b64, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Geçersiz base64 görsel verisi.") from exc
    if len(img_bytes) > MAX_OCR_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail="Görsel 10 MB sınırını aşıyor.")

    try:
        lines = await asyncio.to_thread(run_windows_ocr, img_bytes)
        try:
            apps = await bridge.get_installed_apps(udid, include_system=False, transport=body.transport)
        except Exception:
            apps = []
        parsed = parse_screentime_ocr_text(lines, apps=apps, target_date=body.date)
        saved = screen_time_store.add_entries(udid, parsed, source="ocr", apps=apps) if parsed else []
        report = screen_time_store.build_report(udid, days=7, apps=apps)
        if saved:
            await hub.broadcast({
                "event": "screen_time_updated",
                "udid": udid,
                "message": f"Ekran görüntüsünden {len(saved)} uygulama süresi içe aktarıldı.",
            })
        return {"raw_lines": lines, "parsed_entries": parsed, "saved_count": len(saved), "report": report}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/devices/{udid}/screen-time/clear")
async def clear_screen_time(udid: str) -> dict[str, Any]:
    try:
        screen_time_store.clear(udid)
        await hub.broadcast({
            "event": "screen_time_updated",
            "udid": udid,
            "message": "Kayıtlı Ekran Süresi verileri temizlendi.",
        })
        return {"ok": True}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/video-mirror/status")
async def video_mirror_status() -> dict[str, Any]:
    return uxplay.status()


@app.post("/api/video-mirror/start")
async def video_mirror_start(body: VideoMirrorStartBody | None = None) -> dict[str, Any]:
    name = "Phon Designer" if body is None else body.server_name
    try:
        return uxplay.start(server_name=name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/video-mirror/stop")
async def video_mirror_stop() -> dict[str, Any]:
    return uxplay.stop()


@app.get("/api/remote-control/status")
async def remote_control_status() -> dict[str, Any]:
    return ble_hid.status()


@app.post("/api/remote-control/start")
async def remote_control_start() -> dict[str, Any]:
    try:
        return await asyncio.to_thread(ble_hid.start)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/remote-control/stop")
async def remote_control_stop() -> dict[str, Any]:
    return await asyncio.to_thread(ble_hid.stop)


@app.post("/api/remote-control/action")
async def remote_control_action(body: RemoteActionBody) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(ble_hid.send_action, body.action)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/remote-control/type")
async def remote_control_type(body: RemoteTypeBody) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(ble_hid.send_text, body.text)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/remote-control/mouse")
async def remote_control_mouse(body: RemoteMouseBody) -> dict[str, Any]:
    try:
        ble_hid.send_mouse(body.btn, body.dx, body.dy, body.wheel)
        return {"ok": True}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/remote-control/key")
async def remote_control_key(body: RemoteKeyBody) -> dict[str, Any]:
    try:
        ble_hid.send_key(body.mod, body.code)
        return {"ok": True}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/mcp-config")
async def mcp_config() -> dict[str, Any]:
    is_frozen = bool(getattr(sys, "frozen", False))
    executable = str(sys.executable)
    args = ["--mode", "mcp"] if is_frozen else ["-m", "phon_designer.mcp_server"]
    server_entry = {
        "command": executable,
        "args": args,
        "env": {
            "PYTHONIOENCODING": "utf-8",
            "PHON_DESIGNER_API_URL": f"http://{API_HOST}:{API_PORT}",
        },
    }
    args_toml = ", ".join(f'"{a}"' for a in args)
    return {
        "server_name": "phon-designer",
        "python_executable": executable,
        "mcp_json": {
            "mcpServers": {
                "phon-designer": server_entry,
            }
        },
        "codex_toml": (
            "[mcp_servers.phon-designer]\n"
            f'command = "{executable.replace(chr(92), chr(92) * 2)}"\n'
            f"args = [{args_toml}]\n"
            f'env = {{ PYTHONIOENCODING = "utf-8", PHON_DESIGNER_API_URL = "http://{API_HOST}:{API_PORT}" }}\n'
        ),
        "tools": [
            {"name": "list_devices", "desc": "USB, Wi-Fi ve Demo cihazları listeler."},
            {"name": "enable_wifi_connection", "desc": "USB bağlı cihazda kablosuz Wi-Fi bağlantısını açar/kapatır."},
            {"name": "list_installed_apps", "desc": "Yüklü tüm uygulamaları kategori ve konumlarıyla getirir."},
            {"name": "get_homescreen_layout", "desc": "Dock, sayfalar, klasörler ve widget'ları döner."},
            {"name": "analyze_homescreen", "desc": "Dağınıklık, App Library ve kategori önerisi analizi üretir."},
            {"name": "preview_layout_diff", "desc": "Değişiklikleri telefona yazmadan önce dry-run diff gösterir."},
            {"name": "create_folder", "desc": "Yeni klasör oluşturur (veya mevcutla birleştirir), otomatik yedek alır."},
            {"name": "move_apps", "desc": "Uygulamaları Dock/sayfa/klasör/App Library arasında taşır, otomatik yedek alır."},
            {"name": "organize_homescreen", "desc": "Tüm ana ekranı klasörlere ayırıp uygular, otomatik yedek alır."},
            {"name": "list_backups", "desc": "Otomatik ve manuel yedekleri listeler."},
            {"name": "restore_backup", "desc": "Seçilen yedeği geri yükler (öncesinde güvenlik yedeği alır)."},
            {"name": "get_screen_time", "desc": "Günlük/haftalık Ekran Süresi raporu, kategoriler ve düzen önerilerini getirir."},
            {"name": "import_screen_time", "desc": "Uygulama kullanım sürelerini (dk) kaydeder ve arayüzü günceller."},
            {"name": "sync_icloud_screen_time", "desc": "iCloud Drive Kestirmeler (Shortcuts) kullanım günlüğünü yeniden okuyup raporlar."},
            {"name": "remote_control_action", "desc": "Bluetooth HID üzerinden iPhone'a fiziksel tuş/kısayol (home, spotlight, screenshot, ses vb.) gönderir."},
            {"name": "remote_control_type", "desc": "Bluetooth HID klavye üzerinden iPhone'a metin yazar."},
        ],
    }


@app.post("/api/internal/notify")
async def internal_notify(body: InternalNotifyBody) -> dict[str, bool]:
    await hub.broadcast(body.model_dump())
    return {"ok": True}


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    token = ws.query_params.get("token", "").strip()
    if not token or not secrets.compare_digest(token, get_api_token()):
        await ws.close(code=1008)
        return
    await hub.connect(ws)
    try:
        await ws.send_text(json.dumps({"event": "connected", "service": "phon-designer"}))
        while True:
            raw_msg = await ws.receive_text()
            try:
                msg = json.loads(raw_msg)
            except Exception:
                continue
            if not isinstance(msg, dict):
                continue
            mtype = msg.get("type")
            try:
                if mtype == "mouse":
                    ble_hid.send_mouse(
                        buttons=int(msg.get("btn", 0)),
                        dx=int(msg.get("dx", 0)),
                        dy=int(msg.get("dy", 0)),
                        wheel=int(msg.get("wheel", 0)),
                    )
                elif mtype == "key":
                    ble_hid.send_key(
                        modifiers=int(msg.get("mod", 0)),
                        keycode=int(msg.get("code", 0)),
                    )
                elif mtype == "action":
                    ble_hid.send_action(str(msg.get("action", "")))
            except Exception:
                pass
    except WebSocketDisconnect:
        hub.disconnect(ws)
    except Exception:
        hub.disconnect(ws)


def main() -> None:
    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    tok = get_api_token()
    _write_runtime_state(tok)
    uvicorn.run(
        app,
        host=API_HOST,
        port=API_PORT,
        reload=False,
        # Info-level logs include request URLs, which may carry ?token=
        log_level="warning",
    )


if __name__ == "__main__":
    main()
