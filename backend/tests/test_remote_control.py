"""Tests for BLE HID remote control manager and UxPlay Windows auto-detection."""

from __future__ import annotations

from fastapi.testclient import TestClient

from phon_designer import api_server
from phon_designer.ble_hid_manager import BleHidManager, find_ble_hid_binary
from phon_designer.uxplay_manager import UxPlayManager


def test_uxplay_detects_installed_or_validates():
    mgr = UxPlayManager()
    st = mgr.status()
    assert "installed" in st
    assert "setup_guide" in st


def test_ble_hid_binary_and_status():
    assert find_ble_hid_binary() is not None
    mgr = BleHidManager()
    st = mgr.status()
    assert st["supported"] is True
    assert st["advertising"] is False


def test_remote_control_api_auth_and_validation(monkeypatch):
    tok = "remote-test-token-777"
    monkeypatch.setattr(api_server, "_SESSION_TOKEN", tok)
    client = TestClient(api_server.app, base_url="http://127.0.0.1")

    # Auth check
    assert client.get("/api/remote-control/status").status_code == 401

    headers = {"X-Phon-Token": tok}
    r = client.get("/api/remote-control/status", headers=headers)
    assert r.status_code == 200
    assert r.json()["supported"] is True

    # Invalid action rejected with 400
    r = client.post("/api/remote-control/action", headers=headers, json={"action": "unknown_action"})
    assert r.status_code == 400
