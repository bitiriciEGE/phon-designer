"""Unit tests for the lossless iOS Home Screen layout engine."""

from __future__ import annotations

from datetime import datetime

from phon_designer.layout_engine import (
    analyze_homescreen,
    apply_structured_layout,
    classify_app,
    compute_diff,
    create_folder_in_state,
    move_apps_in_state,
    organize_homescreen_state,
    parse_layout,
)
from phon_designer.models import AppInfo, FolderSpec, MoveSpec


def _sample_state():
    return [
        [
            {"bundleIdentifier": "com.apple.mobilephone", "displayIdentifier": "com.apple.mobilephone", "displayName": "Telefon", "iconModDate": datetime(2026, 11, 6, 8, 52, 57)},
            {"bundleIdentifier": "com.apple.mobilesafari", "displayIdentifier": "com.apple.mobilesafari", "displayName": "Safari"},
        ],
        [
            {"bundleIdentifier": "com.apple.Preferences", "displayIdentifier": "com.apple.Preferences", "displayName": "Ayarlar"},
            {"bundleIdentifier": "com.openai.chat", "displayIdentifier": "com.openai.chat", "displayName": "ChatGPT"},
            {"bundleIdentifier": "com.anthropic.claude", "displayIdentifier": "com.anthropic.claude", "displayName": "Claude"},
            {
                "widget": True,
                "gridSize": "medium",
                "elementType": "widget",
                "userSelectedElementIdentifier": "weather-widget-uuid-123",
                "displayName": "Hava Durumu",
            },
            {
                "listType": "folder",
                "displayName": "Medya",
                "iconLists": [
                    [
                        {"bundleIdentifier": "com.google.ios.youtube", "displayIdentifier": "com.google.ios.youtube", "displayName": "YouTube"},
                        {"bundleIdentifier": "com.spotify.client", "displayIdentifier": "com.spotify.client", "displayName": "Spotify"},
                    ]
                ],
            },
        ],
    ]


def _sample_apps():
    return [
        AppInfo(bundle_id="com.apple.mobilephone", display_name="Telefon", app_type="System", category="Araçlar"),
        AppInfo(bundle_id="com.apple.mobilesafari", display_name="Safari", app_type="System", category="Araçlar"),
        AppInfo(bundle_id="com.apple.Preferences", display_name="Ayarlar", app_type="System", category="Araçlar"),
        AppInfo(bundle_id="com.openai.chat", display_name="ChatGPT", app_type="User", category="Yapay Zeka"),
        AppInfo(bundle_id="com.anthropic.claude", display_name="Claude", app_type="User", category="Yapay Zeka"),
        AppInfo(bundle_id="com.google.ios.youtube", display_name="YouTube", app_type="User", category="Medya & Müzik"),
        AppInfo(bundle_id="com.spotify.client", display_name="Spotify", app_type="User", category="Medya & Müzik"),
        AppInfo(bundle_id="com.revolut.revolut", display_name="Revolut", app_type="User", category="Finans"),
    ]


def test_parse_and_roundtrip_preserves_widgets_and_datetimes():
    raw = _sample_state()
    apps_map = {a.bundle_id: a for a in _sample_apps()}
    layout = parse_layout(raw, "u1", "Test", "27.2", apps_by_bundle=apps_map)

    assert len(layout.dock) == 2
    assert len(layout.pages) == 1
    assert layout.stats["folder_count"] == 1
    assert layout.stats["widget_count"] == 1

    rebuilt = apply_structured_layout(raw, layout, apps_by_bundle=apps_map)
    # Check datetime preserved
    assert isinstance(rebuilt[0][0]["iconModDate"], datetime)
    # Check widget dict preserved verbatim
    widgets = [x for x in rebuilt[1] if isinstance(x, dict) and x.get("userSelectedElementIdentifier") == "weather-widget-uuid-123"]
    assert len(widgets) == 1


def test_create_folder_removes_duplicates():
    raw = _sample_state()
    updated = create_folder_in_state(raw, "Yapay Zeka", ["com.openai.chat", "com.anthropic.claude"])
    # They should no longer be loose on page 0
    loose_bids = [x.get("bundleIdentifier") for x in updated[1] if isinstance(x, dict) and x.get("listType") != "folder"]
    assert "com.openai.chat" not in loose_bids
    assert "com.anthropic.claude" not in loose_bids
    # Folder exists with both
    ai_folder = next(x for x in updated[1] if isinstance(x, dict) and x.get("displayName") == "Yapay Zeka")
    assert len(ai_folder["iconLists"][0]) == 2


def test_move_apps_to_dock_and_folder():
    raw = _sample_state()
    moves = [
        MoveSpec(bundle_id="com.openai.chat", target_zone="dock", position=2),
        MoveSpec(bundle_id="com.revolut.revolut", target_zone="folder", folder_name="Finans"),
    ]
    updated = move_apps_in_state(raw, moves)
    assert updated[0][2]["bundleIdentifier"] == "com.openai.chat"
    fin_folder = next(x for x in updated[1] if isinstance(x, dict) and x.get("displayName") == "Finans")
    assert fin_folder["iconLists"][0][0]["bundleIdentifier"] == "com.revolut.revolut"


def test_organize_homescreen_preserves_widgets_and_unlisted():
    raw = _sample_state()
    folders = [
        FolderSpec(name="Yapay Zeka", bundle_ids=["com.openai.chat", "com.anthropic.claude"]),
        FolderSpec(name="Finans", bundle_ids=["com.revolut.revolut"]),
    ]
    updated = organize_homescreen_state(raw, folders=folders, keep_unlisted_on_homescreen=True, keep_widgets=True)
    # Widget still present
    assert any(isinstance(x, dict) and x.get("userSelectedElementIdentifier") == "weather-widget-uuid-123" for x in updated[1])
    diff = compute_diff(raw, updated)
    assert "Finans" in diff.created_folders
    assert "Yapay Zeka" in diff.created_folders
    assert any(x["bundle_id"] == "com.revolut.revolut" for x in diff.added_to_homescreen)


def test_analyze_and_classify():
    raw = _sample_state()
    apps = _sample_apps()
    analysis = analyze_homescreen(raw, apps)
    assert analysis["summary"]["total_user_apps"] == 5
    assert analysis["summary"]["in_app_library"] == 1  # Revolut
    assert classify_app("com.openai.chat", "ChatGPT") == "Yapay Zeka"
    assert classify_app("com.revolut.revolut", "Revolut") == "Finans"
