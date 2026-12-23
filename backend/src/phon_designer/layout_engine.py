"""Lossless iOS formatVersion='2' SpringBoard layout engine & analyzer."""

from __future__ import annotations

import copy
from typing import Any

from .models import (
    AppInfo,
    AppLocation,
    FolderSpec,
    HomeScreenLayout,
    IconMetrics,
    LayoutDiff,
    LayoutItem,
    LayoutPage,
    MoveSpec,
)

# Heuristic app categorizer (Turkish folder names)
_CATEGORY_RULES: list[tuple[str, tuple[str, ...]]] = [
    ("Yapay Zeka", ("openai", "chatgpt", "anthropic", "claude", "gemini", "perplexity", "copilot", "grok", "deepseek", "midjourney", "poe")),
    ("Sosyal", ("whatsapp", "instagram", "twitter", "x.", "tiktok", "snapchat", "telegram", "discord", "reddit", "facebook", "messenger", "linkedin", "threads", "signal", "wechat")),
    ("Finans", ("bank", "pay", "revolut", "n26", "sparkasse", "deutsche", "commerzbank", "ing.", "wise", "paypal", "stripe", "coin", "crypto", "binance", "trade", "scalable", "klarna", "garanti", "akbank", "isbank", "yapikredi", "papara", "enpara", "ziraat", "finanz")),
    ("Medya & Müzik", ("youtube", "spotify", "netflix", "music", "podcast", "twitch", "disney", "primevideo", "apple.tv", "soundcloud", "shazam", "vlc", "plex", "hbo", "mubi", "tiktok", "camera", "photos", "photo", "capcut", "lightroom", "canva")),
    ("Üretkenlik", ("notion", "obsidian", "slack", "teams", "zoom", "gmail", "outlook", "mail", "calendar", "notes", "reminders", "todo", "things", "goodnotes", "notability", "docs", "sheets", "slides", "word", "excel", "powerpoint", "drive", "dropbox", "onedrive", "acrobat", "pdf", "translator", "deepl", "duolingo")),
    ("Geliştirici", ("github", "gitlab", "term", "ssh", "code", "xcode", "testflight", "shortcuts", "scriptable", "workingcopy", "postman", "cloudflare", "vercel")),
    ("Ulaşım & Seyahat", ("uber", "bolt", "lyft", "maps", "google.maps", "waze", "bahn", "bvg", "flx", "flix", "booking", "airbnb", "flight", "lufthansa", "thy", "ryanair", "easyjet", "train", "lime", "tier", "freenow", "jelbi", "scoot", "citymapper")),
    ("Alışveriş", ("amazon", "ebay", "zalando", "ikea", "kleinanzeigen", "idealo", "trendyol", "hepsiburada", "getir", "wolt", "lieferando", "uber.eats", "rewe", "lidl", "aldi", "edeka", "dm.", "rossmann", "apple.store", "shopify", "etsy", "shein")),
    ("Sağlık & Spor", ("health", "fitness", "strava", "nike", "adidas", "myfitness", "doctolib", "tk.", "aok", "barmer", "med", "sleep", "calm", "headspace", "gym", "workout", "yazio")),
    ("Oyun", ("game", "roblox", "minecraft", "supercell", "brawl", "clash", "pubg", "cod", "fortnite", "chess", "lichess", "candy", "steam", "epic", "playstation", "xbox", "nintendo")),
    ("Araçlar", ("preferences", "settings", "calculator", "compass", "measure", "files", "weather", "clock", "voice", "magnifier", "authenticator", "1password", "bitwarden", "authy", "vpn", "nordvpn", "proton", "tailscale", "wireguard", "home", "findmy", "wallet", "pass", "translate")),
]

_SYSTEM_DEFAULTS = {
    "com.apple.Preferences": "Ayarlar",
    "com.apple.mobilephone": "Telefon",
    "com.apple.MobileSMS": "Mesajlar",
    "com.apple.mobilesafari": "Safari",
    "com.apple.Music": "Müzik",
    "com.apple.camera": "Kamera",
    "com.apple.mobileslideshow": "Fotoğraflar",
    "com.apple.mobilemail": "Mail",
    "com.apple.mobilecal": "Takvim",
    "com.apple.Maps": "Harita",
    "com.apple.weather": "Hava Durumu",
    "com.apple.mobiletimer": "Saat",
    "com.apple.mobilenotes": "Notlar",
    "com.apple.reminders": "Anımsatıcılar",
    "com.apple.calculator": "Hesap Makinesi",
    "com.apple.AppStore": "App Store",
    "com.apple.Passbook": "Cüzdan",
    "com.apple.Health": "Sağlık",
    "com.apple.DocumentsApp": "Dosyalar",
    "com.apple.MobileAddressBook": "Kişiler",
    "com.apple.facetime": "FaceTime",
    "com.apple.shortcuts": "Kestirmeler",
    "com.apple.findmy": "Bul",
}


def classify_app(bundle_id: str, display_name: str = "") -> str:
    """Return a clean Turkish category name for an app bundle ID and display name."""
    haystack = f"{bundle_id} {display_name}".lower()
    for category, keywords in _CATEGORY_RULES:
        if any(kw in haystack for kw in keywords):
            return category
    return "Diğer"


def _get_item_bundle_id(item: Any) -> str | None:
    if isinstance(item, str):
        return item
    if isinstance(item, dict):
        if item.get("listType") == "folder":
            return None
        bid = item.get("bundleIdentifier") or item.get("displayIdentifier")
        if isinstance(bid, str) and bid:
            # Exclude widgets / stacks that also have an identifier
            if _is_widget_node(item):
                return None
            return bid
    return None


def _is_folder_node(item: Any) -> bool:
    return isinstance(item, dict) and item.get("listType") == "folder"


def _is_widget_node(item: Any) -> bool:
    if not isinstance(item, dict):
        return False
    if item.get("listType") == "folder":
        return False
    if any(
        k in item
        for k in ("widget", "elements", "userSelectedElementIdentifier", "elementType", "gridSize")
    ):
        return True
    if item.get("iconType") == "custom":
        return True
    return False


def _is_webclip_node(item: Any) -> bool:
    return isinstance(item, dict) and (
        item.get("iconType") == "webClip" or "webClipURL" in item
    )


def _display_name_for(
    bundle_id: str,
    raw_item: Any = None,
    apps_by_bundle: dict[str, AppInfo] | None = None,
) -> str:
    if apps_by_bundle and bundle_id in apps_by_bundle:
        return apps_by_bundle[bundle_id].display_name
    if isinstance(raw_item, dict):
        dn = raw_item.get("displayName")
        if isinstance(dn, str) and dn.strip():
            # Strip invisible LTR/RTL marks iOS sometimes embeds (e.g. "\u200eWhatsApp")
            return dn.replace("\u200e", "").replace("\u200f", "").strip()
    if bundle_id in _SYSTEM_DEFAULTS:
        return _SYSTEM_DEFAULTS[bundle_id]
    return bundle_id.split(".")[-1]


def _make_app_node(
    bundle_id: str,
    existing_nodes: dict[str, Any] | None = None,
    apps_by_bundle: dict[str, AppInfo] | None = None,
) -> Any:
    """Create a faithful SpringBoard app node, preserving original dict metadata if known."""
    if existing_nodes and bundle_id in existing_nodes:
        return copy.deepcopy(existing_nodes[bundle_id])
    disp = _display_name_for(bundle_id, apps_by_bundle=apps_by_bundle)
    node: dict[str, Any] = {
        "bundleIdentifier": bundle_id,
        "displayIdentifier": bundle_id,
        "displayName": disp,
    }
    if apps_by_bundle and bundle_id in apps_by_bundle and apps_by_bundle[bundle_id].version:
        node["bundleVersion"] = apps_by_bundle[bundle_id].version
    return node


def index_raw_nodes(raw_state: list[Any]) -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    """Index all original app nodes (by bundle_id) and non-app raw nodes (widgets/webclips)."""
    app_nodes: dict[str, Any] = {}
    other_nodes: dict[str, dict[str, Any]] = {}
    counter = 0

    def walk(items: list[Any]) -> None:
        nonlocal counter
        for item in items:
            if _is_folder_node(item):
                for subpage in item.get("iconLists", []):
                    if isinstance(subpage, list):
                        walk(subpage)
            else:
                bid = _get_item_bundle_id(item)
                if bid:
                    app_nodes[bid] = item
                elif isinstance(item, dict):
                    counter += 1
                    other_nodes[f"raw-{counter}"] = item

    for page in raw_state:
        if isinstance(page, list):
            walk(page)

    return app_nodes, other_nodes


def collect_app_locations(raw_state: list[Any]) -> dict[str, AppLocation]:
    """Map every app bundle_id present on the Home Screen to its exact AppLocation."""
    locations: dict[str, AppLocation] = {}
    if not raw_state:
        return locations

    dock = raw_state[0] if isinstance(raw_state[0], list) else []
    for pos, item in enumerate(dock):
        bid = _get_item_bundle_id(item)
        if bid:
            locations[bid] = AppLocation(zone="dock", position=pos)

    for p_idx, page in enumerate(raw_state[1:]):
        if not isinstance(page, list):
            continue
        for pos, item in enumerate(page):
            if _is_folder_node(item):
                fname = str(item.get("displayName", "Klasör"))
                fid = f"folder-p{p_idx}-{pos}"
                for fp_idx, subpage in enumerate(item.get("iconLists", [])):
                    if not isinstance(subpage, list):
                        continue
                    for fpos, subitem in enumerate(subpage):
                        bid = _get_item_bundle_id(subitem)
                        if bid:
                            locations[bid] = AppLocation(
                                zone="folder",
                                page_index=p_idx,
                                folder_id=fid,
                                folder_name=fname,
                                folder_page=fp_idx,
                                position=fpos,
                            )
            else:
                bid = _get_item_bundle_id(item)
                if bid:
                    locations[bid] = AppLocation(zone="page", page_index=p_idx, position=pos)

    return locations


def parse_layout(
    raw_state: list[Any],
    udid: str,
    device_name: str,
    ios_version: str,
    metrics: IconMetrics | None = None,
    apps_by_bundle: dict[str, AppInfo] | None = None,
) -> HomeScreenLayout:
    """Parse raw iOS icon_state into a structured HomeScreenLayout with lossless raw_ref_ids."""
    m = metrics or IconMetrics()
    apps_map = apps_by_bundle or {}
    raw_counter = 0

    def parse_item(item: Any, prefix: str, idx: int) -> LayoutItem:
        nonlocal raw_counter
        if _is_folder_node(item):
            folder_pages: list[list[LayoutItem]] = []
            for fp_idx, subpage in enumerate(item.get("iconLists", [])):
                if isinstance(subpage, list):
                    folder_pages.append(
                        [parse_item(sub, f"{prefix}-f{idx}-p{fp_idx}", si) for si, sub in enumerate(subpage)]
                    )
            return LayoutItem(
                id=f"{prefix}-folder-{idx}",
                type="folder",
                display_name=str(item.get("displayName") or "Klasör"),
                folder_pages=folder_pages,
            )

        bid = _get_item_bundle_id(item)
        if bid:
            disp = _display_name_for(bid, raw_item=item, apps_by_bundle=apps_map)
            return LayoutItem(
                id=f"app:{bid}",
                type="app",
                bundle_id=bid,
                display_name=disp,
                category=classify_app(bid, disp),
            )

        raw_counter += 1
        ref_id = f"raw-{raw_counter}"
        if _is_widget_node(item):
            grid_size = str(item.get("gridSize") or "medium")
            disp = str(
                item.get("displayName")
                or (item.get("elements") or [{}])[0].get("displayName")
                or "Widget"
            )
            return LayoutItem(
                id=f"widget:{ref_id}",
                type="widget",
                display_name=disp,
                grid_size=grid_size,
                widget_kind=str(item.get("elementType") or item.get("iconType") or "widget"),
                raw_ref_id=ref_id,
            )

        if _is_webclip_node(item):
            return LayoutItem(
                id=f"webclip:{ref_id}",
                type="webclip",
                display_name=str(item.get("displayName") or "Web Klip"),
                raw_ref_id=ref_id,
            )

        return LayoutItem(
            id=f"unknown:{ref_id}",
            type="unknown",
            display_name=str(item.get("displayName") if isinstance(item, dict) else "Öğe"),
            raw_ref_id=ref_id,
        )

    dock_raw = raw_state[0] if raw_state and isinstance(raw_state[0], list) else []
    dock_items = [parse_item(it, "dock", i) for i, it in enumerate(dock_raw)]

    pages: list[LayoutPage] = []
    for p_idx, page_raw in enumerate(raw_state[1:] if len(raw_state) > 1 else []):
        if not isinstance(page_raw, list):
            continue
        pages.append(
            LayoutPage(
                index=p_idx,
                items=[parse_item(it, f"p{p_idx}", i) for i, it in enumerate(page_raw)],
            )
        )

    if not pages:
        pages.append(LayoutPage(index=0, items=[]))

    # Stats
    folder_count = 0
    widget_count = 0
    apps_on_hs = 0
    loose_apps = 0

    for it in dock_items:
        if it.type == "app":
            apps_on_hs += 1
        elif it.type == "widget":
            widget_count += 1
    for pg in pages:
        for it in pg.items:
            if it.type == "app":
                apps_on_hs += 1
                loose_apps += 1
            elif it.type == "folder":
                folder_count += 1
                for sub in it.folder_pages:
                    for sub_it in sub:
                        if sub_it.type == "app":
                            apps_on_hs += 1
            elif it.type == "widget":
                widget_count += 1

    return HomeScreenLayout(
        udid=udid,
        device_name=device_name,
        ios_version=ios_version,
        metrics=m,
        dock=dock_items,
        pages=pages,
        stats={
            "dock_count": len(dock_items),
            "page_count": len(pages),
            "folder_count": folder_count,
            "widget_count": widget_count,
            "apps_on_homescreen": apps_on_hs,
            "loose_apps": loose_apps,
            "total_known_apps": len(apps_map),
        },
    )


def apply_structured_layout(
    original_raw_state: list[Any],
    edited_layout: HomeScreenLayout,
    apps_by_bundle: dict[str, AppInfo] | None = None,
) -> list[Any]:
    """Serialize a HomeScreenLayout back into iOS formatVersion='2' raw icon_state.

    Preserves original app node metadata (iconModDate, bundleVersion) and all
    widget/webclip dictionaries verbatim using raw_ref_id matching.
    """
    app_nodes, other_nodes = index_raw_nodes(original_raw_state)
    seen_apps: set[str] = set()

    def build_node(item: LayoutItem) -> Any | None:
        if item.type == "folder":
            icon_lists: list[list[Any]] = []
            max_per_page = edited_layout.metrics.folder_columns * edited_layout.metrics.folder_rows
            flat_children: list[Any] = []
            for fp in item.folder_pages:
                for child in fp:
                    built = build_node(child)
                    if built is not None:
                        flat_children.append(built)
            if not flat_children:
                return None
            for i in range(0, len(flat_children), max_per_page):
                icon_lists.append(flat_children[i : i + max_per_page])
            return {
                "listType": "folder",
                "displayName": (item.display_name or "Klasör").strip()[:40],
                "iconLists": icon_lists,
            }

        if item.type == "app" and item.bundle_id:
            if item.bundle_id in seen_apps:
                return None
            seen_apps.add(item.bundle_id)
            return _make_app_node(item.bundle_id, app_nodes, apps_by_bundle)

        if item.raw_ref_id and item.raw_ref_id in other_nodes:
            return copy.deepcopy(other_nodes[item.raw_ref_id])

        return None

    dock_out: list[Any] = []
    for it in edited_layout.dock[: edited_layout.metrics.dock_max_count]:
        node = build_node(it)
        if node is not None:
            dock_out.append(node)

    raw_out: list[Any] = [dock_out]
    for pg in sorted(edited_layout.pages, key=lambda p: p.index):
        page_nodes: list[Any] = []
        for it in pg.items:
            node = build_node(it)
            if node is not None:
                page_nodes.append(node)
        if page_nodes or len(edited_layout.pages) == 1:
            raw_out.append(page_nodes)

    if len(raw_out) == 1:
        raw_out.append([])

    return raw_out


def _chunk_folder_items(items: list[Any], per_page: int = 9) -> list[list[Any]]:
    return [items[i : i + per_page] for i in range(0, len(items), per_page)] or [[]]


def _remove_bundle_ids(raw_state: list[Any], remove_set: set[str]) -> list[Any]:
    """Return a deep copy of raw_state with the specified bundle IDs removed."""
    state = copy.deepcopy(raw_state)
    new_state: list[Any] = []

    for page_idx, page in enumerate(state):
        if not isinstance(page, list):
            new_state.append(page)
            continue
        new_page: list[Any] = []
        for item in page:
            if _is_folder_node(item):
                new_icon_lists: list[list[Any]] = []
                for subpage in item.get("iconLists", []):
                    if not isinstance(subpage, list):
                        continue
                    filtered = [sub for sub in subpage if _get_item_bundle_id(sub) not in remove_set]
                    if filtered:
                        new_icon_lists.append(filtered)
                if new_icon_lists:
                    updated_folder = dict(item)
                    updated_folder["iconLists"] = new_icon_lists
                    new_page.append(updated_folder)
            else:
                bid = _get_item_bundle_id(item)
                if bid and bid in remove_set:
                    continue
                new_page.append(item)
        if page_idx == 0 or new_page:
            new_state.append(new_page)

    if len(new_state) == 0:
        new_state.append([])
    if len(new_state) == 1:
        new_state.append([])
    return new_state


def create_folder_in_state(
    raw_state: list[Any],
    folder_name: str,
    bundle_ids: list[str],
    page_index: int | None = None,
    apps_by_bundle: dict[str, AppInfo] | None = None,
    folder_per_page: int = 9,
) -> list[Any]:
    """Create or merge a named folder containing bundle_ids, removing duplicates elsewhere."""
    unique_bids = list(dict.fromkeys(b for b in bundle_ids if b))
    if not unique_bids:
        return copy.deepcopy(raw_state)

    app_nodes, _ = index_raw_nodes(raw_state)
    cleaned = _remove_bundle_ids(raw_state, set(unique_bids))

    # Check if folder with same name already exists
    target_folder = None
    for page in cleaned[1:]:
        if not isinstance(page, list):
            continue
        for item in page:
            if _is_folder_node(item) and str(item.get("displayName", "")).strip().lower() == folder_name.strip().lower():
                target_folder = item
                break
        if target_folder:
            break

    new_nodes = [_make_app_node(bid, app_nodes, apps_by_bundle) for bid in unique_bids]
    if target_folder is not None:
        existing_children: list[Any] = []
        for subpage in target_folder.get("iconLists", []):
            if isinstance(subpage, list):
                existing_children.extend(subpage)
        target_folder["iconLists"] = _chunk_folder_items(existing_children + new_nodes, folder_per_page)
        return cleaned

    folder_node = {
        "listType": "folder",
        "displayName": folder_name.strip()[:40] or "Klasör",
        "iconLists": _chunk_folder_items(new_nodes, folder_per_page),
    }

    target_idx = 1 if page_index is None else max(1, page_index + 1)
    while len(cleaned) <= target_idx:
        cleaned.append([])
    cleaned[target_idx].append(folder_node)
    return cleaned


def move_apps_in_state(
    raw_state: list[Any],
    moves: list[MoveSpec],
    apps_by_bundle: dict[str, AppInfo] | None = None,
    dock_max: int = 4,
    folder_per_page: int = 9,
) -> list[Any]:
    """Move apps to dock, page, folder, or remove from Home Screen (app_library)."""
    if not moves:
        return copy.deepcopy(raw_state)

    app_nodes, _ = index_raw_nodes(raw_state)
    remove_set = {m.bundle_id for m in moves}
    state = _remove_bundle_ids(raw_state, remove_set)

    for mv in moves:
        if mv.target_zone == "app_library":
            continue
        node = _make_app_node(mv.bundle_id, app_nodes, apps_by_bundle)
        if mv.target_zone == "dock":
            if len(state[0]) < dock_max:
                pos = mv.position if mv.position is not None else len(state[0])
                pos = max(0, min(pos, len(state[0])))
                state[0].insert(pos, node)
            else:
                # Overflow goes to page 0
                state[1].append(node)
        elif mv.target_zone == "folder":
            fname = (mv.folder_name or "Klasör").strip()
            placed = False
            for page in state[1:]:
                if not isinstance(page, list):
                    continue
                for item in page:
                    if _is_folder_node(item) and str(item.get("displayName", "")).strip().lower() == fname.lower():
                        children: list[Any] = []
                        for sp in item.get("iconLists", []):
                            if isinstance(sp, list):
                                children.extend(sp)
                        children.append(node)
                        item["iconLists"] = _chunk_folder_items(children, folder_per_page)
                        placed = True
                        break
                if placed:
                    break
            if not placed:
                state = create_folder_in_state(
                    state,
                    folder_name=fname,
                    bundle_ids=[mv.bundle_id],
                    page_index=mv.page_index,
                    apps_by_bundle=apps_by_bundle,
                    folder_per_page=folder_per_page,
                )
        elif mv.target_zone == "page":
            target_idx = 1 if mv.page_index is None else max(1, mv.page_index + 1)
            while len(state) <= target_idx:
                state.append([])
            pos = mv.position if mv.position is not None else len(state[target_idx])
            pos = max(0, min(pos, len(state[target_idx])))
            state[target_idx].insert(pos, node)

    return state


def organize_homescreen_state(
    raw_state: list[Any],
    folders: list[FolderSpec],
    dock: list[str] | None = None,
    keep_unlisted_on_homescreen: bool = True,
    keep_widgets: bool = True,
    apps_by_bundle: dict[str, AppInfo] | None = None,
    metrics: IconMetrics | None = None,
) -> list[Any]:
    """Reorganize Home Screen into clean folders while preserving widgets and Dock."""
    m = metrics or IconMetrics()
    app_nodes, _ = index_raw_nodes(raw_state)
    per_page = m.columns * m.rows
    folder_per_page = m.folder_columns * m.folder_rows

    # Preserve widgets if requested
    preserved_widgets: list[Any] = []
    if keep_widgets:
        for page in raw_state[1:]:
            if isinstance(page, list):
                for item in page:
                    if _is_widget_node(item):
                        preserved_widgets.append(copy.deepcopy(item))

    # Track assigned bundle IDs (avoid duplicates)
    assigned: set[str] = set()

    # Build Dock
    if dock is not None:
        dock_bids = list(dict.fromkeys(b for b in dock if b))[: m.dock_max_count]
    else:
        dock_bids = []
        for item in raw_state[0] if raw_state and isinstance(raw_state[0], list) else []:
            bid = _get_item_bundle_id(item)
            if bid:
                dock_bids.append(bid)
        dock_bids = dock_bids[: m.dock_max_count]

    dock_nodes = [_make_app_node(b, app_nodes, apps_by_bundle) for b in dock_bids]
    assigned.update(dock_bids)

    # Build Folder nodes grouped by optional page_index
    explicit_pages: dict[int, list[Any]] = {}
    auto_folders: list[Any] = []

    for fspec in folders:
        fname = fspec.name.strip()[:40]
        if not fname:
            continue
        bids: list[str] = []
        for bid in fspec.bundle_ids:
            if bid and bid not in assigned:
                bids.append(bid)
                assigned.add(bid)
        if not bids:
            continue
        children = [_make_app_node(b, app_nodes, apps_by_bundle) for b in bids]
        fnode = {
            "listType": "folder",
            "displayName": fname,
            "iconLists": _chunk_folder_items(children, folder_per_page),
        }
        if fspec.page_index is not None and fspec.page_index >= 0:
            explicit_pages.setdefault(fspec.page_index, []).append(fnode)
        else:
            auto_folders.append(fnode)

    # Keep unlisted apps if requested (preserve their existing loose/page order)
    unlisted_nodes: list[Any] = []
    if keep_unlisted_on_homescreen:
        def collect_unlisted(items: list[Any]) -> None:
            for item in items:
                if _is_folder_node(item):
                    for sp in item.get("iconLists", []):
                        if isinstance(sp, list):
                            collect_unlisted(sp)
                else:
                    bid = _get_item_bundle_id(item)
                    if bid and bid not in assigned:
                        unlisted_nodes.append(copy.deepcopy(item))
                        assigned.add(bid)

        for page in raw_state[1:]:
            if isinstance(page, list):
                collect_unlisted(page)

    # Assemble pages cleanly
    max_explicit = max(explicit_pages.keys()) if explicit_pages else -1
    pages: list[list[Any]] = [[] for _ in range(max(1, max_explicit + 1))]
    for p_idx, fnodes in explicit_pages.items():
        pages[p_idx].extend(fnodes)

    # Place widgets + auto_folders + unlisted nodes into pages respecting capacity
    def append_items(items_to_place: list[Any]) -> None:
        for obj in items_to_place:
            placed = False
            for pg in pages:
                if len(pg) < per_page:
                    pg.append(obj)
                    placed = True
                    break
            if not placed:
                pages.append([obj])

    append_items(preserved_widgets)
    append_items(unlisted_nodes)
    append_items(auto_folders)

    # Trim empty trailing pages (keep at least 1 page)
    while len(pages) > 1 and not pages[-1]:
        pages.pop()

    return [dock_nodes] + pages


def compute_diff(
    before_raw: list[Any],
    after_raw: list[Any],
    apps_by_bundle: dict[str, AppInfo] | None = None,
) -> LayoutDiff:
    """Compute a human-readable diff between two raw icon_state structures."""
    apps_map = apps_by_bundle or {}
    before_locs = collect_app_locations(before_raw)
    after_locs = collect_app_locations(after_raw)

    def folder_names(state: list[Any]) -> dict[str, set[str]]:
        out: dict[str, set[str]] = {}
        for page in state[1:]:
            if not isinstance(page, list):
                continue
            for item in page:
                if _is_folder_node(item):
                    name = str(item.get("displayName", "Klasör"))
                    members: set[str] = set()
                    for sp in item.get("iconLists", []):
                        if isinstance(sp, list):
                            for sub in sp:
                                bid = _get_item_bundle_id(sub)
                                if bid:
                                    members.add(bid)
                    out[name] = out.get(name, set()) | members
        return out

    before_folders = folder_names(before_raw)
    after_folders = folder_names(after_raw)

    created_folders = sorted(set(after_folders) - set(before_folders))
    removed_folders = sorted(set(before_folders) - set(after_folders))
    modified_folders = sorted(
        name for name in (set(before_folders) & set(after_folders))
        if before_folders[name] != after_folders[name]
    )

    moved_apps: list[dict[str, Any]] = []
    added_to_hs: list[dict[str, str]] = []
    removed_from_hs: list[dict[str, str]] = []

    all_bids = sorted(set(before_locs) | set(after_locs))
    for bid in all_bids:
        name = _display_name_for(bid, apps_by_bundle=apps_map)
        b_loc = before_locs.get(bid)
        a_loc = after_locs.get(bid)
        if b_loc is None and a_loc is not None:
            added_to_hs.append({"bundle_id": bid, "display_name": name, "to": a_loc.folder_name or a_loc.zone})
        elif b_loc is not None and a_loc is None:
            removed_from_hs.append({"bundle_id": bid, "display_name": name, "from": b_loc.folder_name or b_loc.zone})
        elif b_loc != a_loc:
            moved_apps.append({
                "bundle_id": bid,
                "display_name": name,
                "from": b_loc.model_dump() if b_loc else None,
                "to": a_loc.model_dump() if a_loc else None,
            })

    before_dock = [_get_item_bundle_id(x) for x in (before_raw[0] if before_raw else [])]
    after_dock = [_get_item_bundle_id(x) for x in (after_raw[0] if after_raw else [])]
    dock_changed = before_dock != after_dock

    warnings: list[str] = []
    if removed_from_hs:
        warnings.append(
            f"{len(removed_from_hs)} uygulama ana ekrandan kaldırıldı; iOS App Library davranışına bağlı olarak son sayfaya düşebilir."
        )

    page_count_before = max(0, len(before_raw) - 1)
    page_count_after = max(0, len(after_raw) - 1)

    parts = []
    if created_folders:
        parts.append(f"{len(created_folders)} yeni klasör")
    if modified_folders:
        parts.append(f"{len(modified_folders)} klasör güncellendi")
    if removed_folders:
        parts.append(f"{len(removed_folders)} klasör silindi")
    if added_to_hs:
        parts.append(f"{len(added_to_hs)} uygulama ana ekrana eklendi")
    if moved_apps:
        parts.append(f"{len(moved_apps)} uygulama taşındı")
    if removed_from_hs:
        parts.append(f"{len(removed_from_hs)} uygulama kaldırıldı")
    if dock_changed:
        parts.append("Dock değişti")
    summary = ", ".join(parts) if parts else "Değişiklik yok."

    return LayoutDiff(
        moved_apps=moved_apps,
        added_to_homescreen=added_to_hs,
        removed_from_homescreen=removed_from_hs,
        created_folders=created_folders,
        modified_folders=modified_folders,
        removed_folders=removed_folders,
        page_count_before=page_count_before,
        page_count_after=page_count_after,
        dock_changed=dock_changed,
        warnings=warnings,
        summary=summary,
    )


def analyze_homescreen(raw_state: list[Any], apps: list[AppInfo]) -> dict[str, Any]:
    """Produce a structured analysis of the device's Home Screen & installed apps for AI agents."""
    locations = collect_app_locations(raw_state)
    user_apps = [a for a in apps if a.app_type == "User"]
    by_category: dict[str, list[dict[str, str]]] = {}
    app_library_apps: list[dict[str, str]] = []
    loose_apps: list[dict[str, Any]] = []

    for app in user_apps:
        cat = app.category or classify_app(app.bundle_id, app.display_name)
        entry = {"bundle_id": app.bundle_id, "display_name": app.display_name, "category": cat}
        by_category.setdefault(cat, []).append(entry)
        loc = locations.get(app.bundle_id)
        if loc is None:
            app_library_apps.append(entry)
        elif loc.zone == "page":
            loose_apps.append({**entry, "page_index": loc.page_index})

    existing_folders: list[dict[str, Any]] = []
    for p_idx, page in enumerate(raw_state[1:] if len(raw_state) > 1 else []):
        if not isinstance(page, list):
            continue
        for item in page:
            if _is_folder_node(item):
                members = []
                for sp in item.get("iconLists", []):
                    if isinstance(sp, list):
                        for sub in sp:
                            bid = _get_item_bundle_id(sub)
                            if bid:
                                members.append(bid)
                existing_folders.append({
                    "name": str(item.get("displayName", "Klasör")),
                    "page_index": p_idx,
                    "app_count": len(members),
                    "bundle_ids": members,
                })

    suggested_folders = [
        {
            "name": cat,
            "app_count": len(items),
            "bundle_ids": [it["bundle_id"] for it in items],
            "apps": [it["display_name"] for it in items],
        }
        for cat, items in sorted(by_category.items(), key=lambda kv: (-len(kv[1]), kv[0]))
        if len(items) >= 2
    ]

    return {
        "summary": {
            "total_user_apps": len(user_apps),
            "total_apps_with_system": len(apps),
            "on_homescreen": len(locations),
            "in_app_library": len(app_library_apps),
            "loose_on_pages": len(loose_apps),
            "existing_folder_count": len(existing_folders),
            "page_count": max(0, len(raw_state) - 1),
            "dock_count": len(raw_state[0]) if raw_state and isinstance(raw_state[0], list) else 0,
        },
        "existing_folders": existing_folders,
        "loose_apps": loose_apps,
        "app_library_apps": app_library_apps,
        "by_category": by_category,
        "suggested_folders": suggested_folders,
    }
