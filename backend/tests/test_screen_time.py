"""Unit & integration tests for the hybrid Screen Time engine."""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from phon_designer import api_server, mcp_server
from phon_designer.ios_bridge import DEMO_UDID, IOSBridge
from phon_designer.models import AppInfo
from phon_designer.screen_time import (
    ScreenTimeStore,
    parse_duration_to_minutes,
    parse_screentime_ocr_text,
    parse_shortcuts_log,
)


def test_parse_duration_tr_en_de():
    assert parse_duration_to_minutes("2 sa 15 dk") == 135.0
    assert parse_duration_to_minutes("45 dk") == 45.0
    assert parse_duration_to_minutes("1 sa") == 60.0
    assert parse_duration_to_minutes("30 sn") == 0.5
    assert parse_duration_to_minutes("2h 15m") == 135.0
    assert parse_duration_to_minutes("1 hr 20 min") == 80.0
    assert parse_duration_to_minutes("1 Std. 20 Min.") == 80.0
    assert parse_duration_to_minutes("no duration here") is None


def test_parse_ocr_lines_same_and_adjacent_line():
    apps = [
        AppInfo(bundle_id="com.google.ios.youtube", display_name="YouTube", category="Medya & Müzik"),
        AppInfo(bundle_id="com.burbn.instagram", display_name="Instagram", category="Sosyal"),
        AppInfo(bundle_id="com.openai.chat", display_name="ChatGPT", category="Yapay Zeka"),
    ]
    lines = [
        "Ekran Süresi",
        "Günlük Ortalama",
        "YouTube 2 sa 15 dk",
        "Instagram",
        "45 dk",
        "ChatGPT",
        "1h 10m",
        "En Çok Kullanılan",
        "09:41",
    ]
    parsed = parse_screentime_ocr_text(lines, apps=apps, target_date="2026-12-23")
    by_name = {r["app_name"]: r for r in parsed}
    assert by_name["YouTube"]["minutes"] == 135.0
    assert by_name["YouTube"]["bundle_id"] == "com.google.ios.youtube"
    assert by_name["ChatGPT"]["minutes"] == 70.0
    assert by_name["Instagram"]["minutes"] == 45.0
    assert "Ekran Süresi" not in by_name


def test_parse_shortcuts_jsonl_and_csv(tmp_path: Path):
    now = datetime.now(timezone.utc)
    t_open = (now - timedelta(minutes=25)).isoformat()
    t_close = (now - timedelta(minutes=10)).isoformat()
    orphan_open = (now - timedelta(hours=6)).isoformat()
    orphan_close = (now - timedelta(minutes=1)).isoformat()

    log = tmp_path / "screen_time.jsonl"
    log.write_text(
        "\n".join([
            json.dumps({"event": "open", "app": "YouTube", "ts": t_open}),
            json.dumps({"event": "close", "app": "YouTube", "ts": t_close}),
            json.dumps({"event": "open", "app": "Safari", "ts": orphan_open}),
            json.dumps({"event": "close", "app": "Safari", "ts": orphan_close}),  # >180m capped/ignored
            json.dumps({"app": "Notion", "minutes": 30, "date": now.date().isoformat()}),
            "Spotify,20," + now.date().isoformat(),
        ]),
        encoding="utf-8",
    )
    entries, raw_count = parse_shortcuts_log(log, days=7)
    assert raw_count == 6
    by_app = {e["app_name"]: e["minutes"] for e in entries}
    assert round(by_app["YouTube"]) == 15
    assert "Safari" not in by_app
    assert by_app["Notion"] == 30.0
    assert by_app["Spotify"] == 20.0


def test_api_and_mcp_screen_time(tmp_path: Path, monkeypatch):
    store = ScreenTimeStore(store_dir=tmp_path / "st", icloud_log_path=tmp_path / "missing.jsonl")
    bridge = IOSBridge()
    token = "st-test-token-123456"
    headers = {"X-Phon-Token": token}

    monkeypatch.setattr(api_server, "screen_time_store", store)
    monkeypatch.setattr(api_server, "bridge", bridge)
    monkeypatch.setattr(api_server, "_SESSION_TOKEN", token)
    monkeypatch.setattr(mcp_server, "screen_time_store", store)
    monkeypatch.setattr(mcp_server, "bridge", bridge)

    async def _noop(*args, **kwargs):
        return None

    monkeypatch.setattr(mcp_server, "_notify_ui", _noop)

    client = TestClient(api_server.app, base_url="http://127.0.0.1")

    # Auth enforced
    assert client.get(f"/api/devices/{DEMO_UDID}/screen-time").status_code == 401

    # Demo sample data available before any import
    r = client.get(f"/api/devices/{DEMO_UDID}/screen-time?days=7", headers=headers)
    assert r.status_code == 200
    assert r.json()["using_demo_data"] is True
    assert r.json()["total_minutes"] > 0

    # Import manual entry
    r = client.post(
        f"/api/devices/{DEMO_UDID}/screen-time/import",
        headers=headers,
        json={"entries": [{"app_name": "YouTube", "minutes": 50}]},
    )
    assert r.status_code == 200
    assert r.json()["saved_count"] == 1
    assert r.json()["report"]["using_demo_data"] is False

    # MCP tools
    async def run_mcp():
        rep = json.loads(await mcp_server.get_screen_time(DEMO_UDID, days=7))
        assert rep["total_minutes"] == 50.0
        imp = json.loads(await mcp_server.import_screen_time(DEMO_UDID, [{"app_name": "ChatGPT", "minutes": 25}]))
        assert imp["saved_count"] == 1
        assert imp["report"]["total_minutes"] == 75.0
        synced = json.loads(await mcp_server.sync_icloud_screen_time(DEMO_UDID, days=7))
        assert synced["total_minutes"] == 75.0

    asyncio.run(run_mcp())

    # Clear
    r = client.post(f"/api/devices/{DEMO_UDID}/screen-time/clear", headers=headers)
    assert r.status_code == 200


def test_ocr_rejects_oversized_resolution(monkeypatch):
    import io

    import pytest
    from PIL import Image

    from phon_designer import screen_time

    monkeypatch.setattr(screen_time, "MAX_OCR_PIXELS", 100)
    buf = io.BytesIO()
    Image.new("RGB", (20, 20)).save(buf, format="PNG")
    with pytest.raises(ValueError, match="çözünürlüğü"):
        screen_time.run_windows_ocr(buf.getvalue())
