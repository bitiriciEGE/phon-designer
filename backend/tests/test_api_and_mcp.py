"""Integration & security regression tests for FastAPI endpoints and MCP tools (Demo device only)."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

import httpx
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from phon_designer import api_server, mcp_server
from phon_designer.backup_manager import BackupManager
from phon_designer.ios_bridge import DEMO_UDID, IOSBridge

TEST_TOKEN = "test-session-token-1234567890"
AUTH_HEADERS = {"X-Phon-Token": TEST_TOKEN}


def _setup_client(tmp_path: Path, monkeypatch) -> TestClient:
    bm = BackupManager(backup_dir=tmp_path)
    bridge = IOSBridge(backup_manager=bm)
    monkeypatch.setattr(api_server, "backup_manager", bm)
    monkeypatch.setattr(api_server, "bridge", bridge)
    monkeypatch.setattr(api_server, "_SESSION_TOKEN", TEST_TOKEN)
    return TestClient(api_server.app, base_url="http://127.0.0.1")


def test_api_security_auth_and_host_checks(tmp_path: Path, monkeypatch):
    client = _setup_client(tmp_path, monkeypatch)

    # /api/health is intentionally public
    assert client.get("/api/health").status_code == 200

    # Protected endpoints require session token
    assert client.get("/api/devices").status_code == 401
    assert client.get("/api/devices", headers={"X-Phon-Token": "wrong-token"}).status_code == 401
    assert client.get("/api/backups").status_code == 401

    # DNS-rebinding defense: reject external Host header
    assert client.get("/api/health", headers={"Host": "evil.example.com"}).status_code == 403
    assert client.get("/api/devices", headers={**AUTH_HEADERS, "Host": "evil.example.com"}).status_code == 403

    # CLI argument injection defense on UxPlay server_name
    r = client.post("/api/video-mirror/start", headers=AUTH_HEADERS, json={"server_name": "--inject"})
    assert r.status_code == 400

    # Path traversal defense on backup restore
    r = client.post(
        f"/api/devices/{DEMO_UDID}/backups/restore",
        headers=AUTH_HEADERS,
        json={"backup_id": "../../etc/passwd"},
    )
    assert r.status_code == 400

    # Unauthenticated WebSocket rejected with policy violation (1008)
    try:
        with client.websocket_connect("/ws") as ws:
            ws.receive_text()
            raise AssertionError("Expected unauthenticated WebSocket to close")
    except WebSocketDisconnect as exc:
        assert exc.code == 1008

    # Authenticated WebSocket connects cleanly
    with client.websocket_connect(f"/ws?token={TEST_TOKEN}") as ws:
        msg = json.loads(ws.receive_text())
        assert msg["event"] == "connected"


def test_api_demo_lifecycle_and_auto_backup(tmp_path: Path, monkeypatch):
    client = _setup_client(tmp_path, monkeypatch)

    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    r = client.get("/api/devices?include_demo=true", headers=AUTH_HEADERS)
    assert r.status_code == 200
    assert any(d["udid"] == DEMO_UDID for d in r.json()["devices"])

    r = client.get(f"/api/devices/{DEMO_UDID}/layout", headers=AUTH_HEADERS)
    assert r.status_code == 200
    assert r.json()["layout"]["udid"] == DEMO_UDID

    r = client.get(f"/api/devices/{DEMO_UDID}/icon/com.openai.chat", headers=AUTH_HEADERS)
    assert r.status_code == 200
    assert r.content[:8] == b"\x89PNG\r\n\x1a\n"

    r = client.get(f"/api/devices/{DEMO_UDID}/wallpaper", headers=AUTH_HEADERS)
    assert r.status_code == 200
    assert r.content[:8] == b"\x89PNG\r\n\x1a\n"

    # Organize creates an automatic backup first
    r = client.post(
        f"/api/devices/{DEMO_UDID}/layout/organize",
        headers=AUTH_HEADERS,
        json={
            "folders": [{"name": "AI", "bundle_ids": ["com.openai.chat", "com.anthropic.claude"]}],
            "keep_unlisted_on_homescreen": True,
            "source": "manual",
        },
    )
    assert r.status_code == 200
    backup_id = r.json()["backup"]["id"]
    assert "AI" in r.json()["diff"]["created_folders"]

    # Backups list contains it
    r = client.get(f"/api/backups?udid={DEMO_UDID}", headers=AUTH_HEADERS)
    assert r.status_code == 200
    assert any(b["id"] == backup_id for b in r.json()["backups"])

    # Restore works and creates a safety backup
    r = client.post(
        f"/api/devices/{DEMO_UDID}/backups/restore",
        headers=AUTH_HEADERS,
        json={"backup_id": backup_id},
    )
    assert r.status_code == 200
    assert "AI" in r.json()["diff"]["removed_folders"]

    # MCP config endpoint returns valid config
    r = client.get("/api/mcp-config", headers=AUTH_HEADERS)
    assert r.status_code == 200
    assert "phon-designer" in r.json()["mcp_json"]["mcpServers"]
    assert len(r.json()["tools"]) >= 10


def test_mcp_tools_demo_auto_backup(tmp_path: Path, monkeypatch):
    bm = BackupManager(backup_dir=tmp_path)
    bridge = IOSBridge(backup_manager=bm)
    monkeypatch.setattr(mcp_server, "backup_manager", bm)
    monkeypatch.setattr(mcp_server, "bridge", bridge)

    async def _noop(*args, **kwargs):
        return None

    monkeypatch.setattr(mcp_server, "_notify_ui", _noop)

    async def run():
        devs = json.loads(await mcp_server.list_devices(include_demo=True))
        assert any(d["udid"] == DEMO_UDID for d in devs["devices"])

        apps = json.loads(await mcp_server.list_installed_apps(DEMO_UDID))
        assert apps["count"] >= 10

        analysis = json.loads(await mcp_server.analyze_homescreen(DEMO_UDID))
        assert len(analysis["suggested_folders"]) >= 1

        res = json.loads(await mcp_server.organize_homescreen(
            udid=DEMO_UDID,
            folders=[{"name": "Yapay Zeka", "bundle_ids": ["com.openai.chat", "com.anthropic.claude"]}],
        ))
        assert res["backup"]["source"] == "mcp"
        assert "Yapay Zeka" in res["diff"]["created_folders"]

        backups = json.loads(await mcp_server.list_backups(udid=DEMO_UDID))
        assert len(backups["backups"]) == 1

        restored = json.loads(await mcp_server.restore_backup(DEMO_UDID, res["backup"]["id"]))
        assert "Yapay Zeka" in restored["diff"]["removed_folders"]

    asyncio.run(run())


def test_health_proof_never_reveals_token(tmp_path: Path, monkeypatch):
    client = _setup_client(tmp_path, monkeypatch)
    nonce = "n" * 32
    res = client.get("/api/health", params={"nonce": nonce})
    assert res.json()["proof"] == api_server.health_proof(TEST_TOKEN, nonce)
    assert TEST_TOKEN not in res.text
    assert "proof" not in client.get("/api/health").json()
    assert client.get("/api/health", params={"nonce": "short"}).status_code == 422


def test_mcp_does_not_send_token_to_impostor(monkeypatch):
    sent: list[str] = []

    def impostor(request: httpx.Request) -> httpx.Response:
        sent.append(request.url.path)
        assert TEST_TOKEN not in str(request.headers) + str(request.url)
        return httpx.Response(200, json={"status": "ok", "proof": "forged"})

    real_client = httpx.AsyncClient
    monkeypatch.setenv("PHON_API_TOKEN", TEST_TOKEN)
    monkeypatch.setattr(
        mcp_server.httpx,
        "AsyncClient",
        lambda **kw: real_client(transport=httpx.MockTransport(impostor), **kw),
    )
    asyncio.run(mcp_server._notify_ui("layout_updated"))
    assert sent == ["/api/health"]
