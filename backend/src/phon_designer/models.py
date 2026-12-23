"""Shared Pydantic data models for Phon Designer."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

TransportMode = Literal["auto", "usb", "wifi"]
LayoutItemType = Literal["app", "folder", "widget", "webclip", "unknown"]


class DeviceInfo(BaseModel):
    udid: str
    name: str
    model: str = "iPhone"
    ios_version: str = "Unknown"
    build_version: str | None = None
    transports: list[str] = Field(default_factory=list)
    active_transport: str | None = None
    wifi_enabled: bool | None = None
    is_mock: bool = False
    error: str | None = None


class IconMetrics(BaseModel):
    columns: int = 4
    rows: int = 6
    dock_max_count: int = 4
    folder_columns: int = 3
    folder_rows: int = 3
    folder_max_pages: int = 15
    max_pages: int = 15
    screen_width: float = 393.0
    screen_height: float = 852.0
    icon_width: float = 64.0
    icon_height: float = 64.0


class AppLocation(BaseModel):
    zone: Literal["dock", "page", "folder", "app_library"]
    page_index: int | None = None
    folder_id: str | None = None
    folder_name: str | None = None
    folder_page: int | None = None
    position: int | None = None


class AppInfo(BaseModel):
    bundle_id: str
    display_name: str
    version: str | None = None
    app_type: Literal["User", "System"] = "User"
    category: str = "Diğer"
    location: AppLocation | None = None


class LayoutItem(BaseModel):
    id: str
    type: LayoutItemType
    bundle_id: str | None = None
    display_name: str = ""
    category: str | None = None
    # Folder fields
    folder_pages: list[list["LayoutItem"]] = Field(default_factory=list)
    # Widget / unknown metadata for lossless rendering
    grid_size: str | None = None
    widget_kind: str | None = None
    raw_ref_id: str | None = None


class LayoutPage(BaseModel):
    index: int
    items: list[LayoutItem] = Field(default_factory=list)


class HomeScreenLayout(BaseModel):
    udid: str
    device_name: str
    ios_version: str
    metrics: IconMetrics = Field(default_factory=IconMetrics)
    dock: list[LayoutItem] = Field(default_factory=list)
    pages: list[LayoutPage] = Field(default_factory=list)
    stats: dict[str, Any] = Field(default_factory=dict)


class FolderSpec(BaseModel):
    name: str
    bundle_ids: list[str]
    page_index: int | None = None


class MoveSpec(BaseModel):
    bundle_id: str
    target_zone: Literal["dock", "page", "folder", "app_library"]
    page_index: int | None = None
    folder_name: str | None = None
    position: int | None = None


class LayoutDiff(BaseModel):
    moved_apps: list[dict[str, Any]] = Field(default_factory=list)
    added_to_homescreen: list[dict[str, str]] = Field(default_factory=list)
    removed_from_homescreen: list[dict[str, str]] = Field(default_factory=list)
    created_folders: list[str] = Field(default_factory=list)
    modified_folders: list[str] = Field(default_factory=list)
    removed_folders: list[str] = Field(default_factory=list)
    page_count_before: int = 0
    page_count_after: int = 0
    dock_changed: bool = False
    warnings: list[str] = Field(default_factory=list)
    summary: str = ""


class BackupRecord(BaseModel):
    id: str
    udid: str
    device_name: str | None = None
    ios_version: str | None = None
    created_at: str
    source: Literal["manual", "mcp", "probe", "restore"] = "manual"
    reason: str = ""
    path: str
    dock_count: int = 0
    page_count: int = 0
    folder_count: int = 0
    app_count: int = 0


class OrganizeRequest(BaseModel):
    folders: list[FolderSpec]
    dock: list[str] | None = None
    keep_unlisted_on_homescreen: bool = True
    keep_widgets: bool = True
    reason: str = "AI / Kullanıcı klasörleme düzeni"
    source: Literal["manual", "mcp"] = "manual"
    transport: TransportMode = "auto"


class ApplyLayoutRequest(BaseModel):
    layout: HomeScreenLayout
    reason: str = "Ana ekran düzeni güncellendi"
    source: Literal["manual", "mcp"] = "manual"
    transport: TransportMode = "auto"
