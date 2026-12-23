"""Hybrid Screen Time engine for Windows without jailbreak.

Supports three privacy-first, local-only data sources:
1. iCloud Drive iOS Shortcuts log (`~/iCloudDrive/PhonDesigner/screen_time.jsonl`)
   for automatic 24/7 app open/close session logging.
2. Offline Windows 11 WinRT OCR on uploaded iPhone Screen Time screenshots
   (Turkish, English, German duration formats supported).
3. Direct manual or MCP JSON entry import.
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
import subprocess
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from PIL import Image

from .layout_engine import classify_app
from .models import AppInfo
from .paths import get_cache_dir, get_default_icloud_log_path, get_screen_time_dir

DEMO_UDID = "demo-iphone-16-pro"
MAX_OCR_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_OCR_PIXELS = 40_000_000  # Reject decompression bombs before decoding
MAX_SESSION_MINUTES = 180.0  # Cap orphan open sessions safely
MAX_LOG_BYTES = 10 * 1024 * 1024

_SAFE_UDID_RE = re.compile(r"^[A-Za-z0-9_-]{4,80}$")

# Duration regex matching TR / EN / DE Screen Time strings
_HOUR_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:saat|sa\.?|std\.?|hours?|hrs?|h)\b", re.IGNORECASE)
_MIN_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:dakika|dk\.?|min\.?|minutes?|m)\b", re.IGNORECASE)
_SEC_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:saniye|sn\.?|sek\.?|seconds?|secs?|s)\b", re.IGNORECASE)
_PURE_DURATION_RE = re.compile(
    r"^\s*(?:\d+(?:[.,]\d+)?\s*(?:saat|sa\.?|std\.?|hours?|hrs?|h|dakika|dk\.?|min\.?|minutes?|m|saniye|sn\.?|sek\.?|seconds?|secs?|s)\s*)+$",
    re.IGNORECASE,
)

# Common UI noise words in iOS Screen Time screenshots (TR / EN / DE)
_NOISE_PHRASES = (
    "ekran süresi",
    "screen time",
    "bildschirmzeit",
    "günlük ortalama",
    "daily average",
    "tagesdurchschnitt",
    "tüm etkinliği gör",
    "see all activity",
    "alle aktivitäten",
    "en çok kullanılan",
    "most used",
    "am häufigsten",
    "günlük toplam",
    "toplam",
    "total",
    "bugün",
    "today",
    "heute",
    "hafta",
    "week",
    "woche",
    "gün",
    "day",
    "uygulama ve web",
    "apps & websites",
    "kategoriler",
    "categories",
    "sınır ekle",
    "add limit",
    "kaldırma",
    "pickups",
    "bildirimler",
    "notifications",
    "ayarlar",
    "settings",
    "ara",
    "search",
    "paylaş",
    "share",
)

# PowerShell WinRT OCR script: the path is passed via environment, never as code
_PS_WINRT_OCR_SCRIPT = r"""
param([string]$ImagePath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
[void][Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function AwaitOp($op, [Type]$resultType) {
    $netTask = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
    $netTask.Wait() | Out-Null
    return $netTask.Result
}

$file = AwaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ImagePath)) ([Windows.Storage.StorageFile])
$stream = AwaitOp ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = AwaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = AwaitOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

$engine = $null
foreach ($tag in @('tr', 'tr-TR', 'en-US', 'en')) {
    $lang = New-Object Windows.Globalization.Language($tag)
    if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lang)) {
        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
        if ($engine) { break }
    }
}
if (-not $engine) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
}
if (-not $engine) {
    throw 'No Windows OCR language engine available.'
}
$result = AwaitOp ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$lines = @($result.Lines | ForEach-Object { $_.Text })
ConvertTo-Json -InputObject $lines -Compress
"""


def _safe_udid(udid: str) -> str:
    if not _SAFE_UDID_RE.fullmatch(udid or ""):
        raise ValueError("Geçersiz cihaz kimliği (UDID).")
    return udid


def _normalize_ocr_digits(text: str) -> str:
    """Fix common Turkish/Latin OCR confusion (e.g. 'ı sa' / 'l dk' -> '1 sa' / '1 dk')."""
    return re.sub(
        r"(?<!\w)[ıIl](?=\s*(?:saat|sa\.?|std\.?|hours?|hrs?|h|dakika|dk\.?|min\.?|minutes?|m|saniye|sn\.?|seconds?|s)\b)",
        "1",
        text,
    )


def parse_duration_to_minutes(text: str) -> float | None:
    """Parse TR/EN/DE Screen Time duration text into minutes."""
    if not text:
        return None
    text = _normalize_ocr_digits(text)
    total = 0.0
    matched = False
    for m in _HOUR_RE.finditer(text):
        total += float(m.group(1).replace(",", ".")) * 60.0
        matched = True
    for m in _MIN_RE.finditer(text):
        total += float(m.group(1).replace(",", "."))
        matched = True
    for m in _SEC_RE.finditer(text):
        total += float(m.group(1).replace(",", ".")) / 60.0
        matched = True
    if not matched or total <= 0:
        return None
    return round(total, 2)


def _format_minutes_tr(minutes: float) -> str:
    mins = max(0, int(round(minutes)))
    h, m = divmod(mins, 60)
    if h and m:
        return f"{h} sa {m} dk"
    if h:
        return f"{h} sa"
    return f"{m} dk"


def _normalize_name(text: str) -> str:
    return re.sub(r"[^a-z0-9çğıöşü]+", "", (text or "").lower())


def _is_noise_line(text: str) -> bool:
    low = text.strip().lower()
    if len(low) < 2:
        return True
    if re.fullmatch(r"[\d:.,\s%/+\-()]+", low):
        return True
    # Clock times like 09:41 or dates like 23 Ara
    if re.fullmatch(r"\d{1,2}:\d{2}", low):
        return True
    for phrase in _NOISE_PHRASES:
        if low == phrase or (len(phrase) >= 6 and phrase in low):
            return True
    return False


def match_app_info(app_name: str, apps: list[AppInfo]) -> AppInfo | None:
    """Match an extracted app name to an installed AppInfo entry."""
    norm = _normalize_name(app_name)
    if not norm:
        return None
    # Exact normalized match on display_name
    for a in apps:
        if _normalize_name(a.display_name) == norm:
            return a
    # Exact match on bundle_id suffix
    for a in apps:
        tail = a.bundle_id.split(".")[-1]
        if _normalize_name(tail) == norm:
            return a
    # Substring match (prefer shortest display_name)
    candidates = [
        a for a in apps
        if len(norm) >= 3 and (norm in _normalize_name(a.display_name) or _normalize_name(a.display_name) in norm)
    ]
    if candidates:
        candidates.sort(key=lambda a: len(a.display_name))
        return candidates[0]
    return None


def parse_screentime_ocr_text(
    lines: list[str],
    apps: list[AppInfo] | None = None,
    target_date: str | None = None,
) -> list[dict[str, Any]]:
    """Extract {app_name, bundle_id, category, minutes, date} pairs from OCR lines."""
    app_list = apps or []
    use_date = target_date or date.today().isoformat()
    cleaned = [
        _normalize_ocr_digits(re.sub(r"\s+", " ", (ln or "")).strip())
        for ln in lines
        if (ln or "").strip()
    ]
    results: list[dict[str, Any]] = []
    seen_names: set[str] = set()

    def add_entry(raw_name: str, minutes: float) -> None:
        name = re.sub(r"^[\s•\-–—|>\[\]()]+|[\s•\-–—|>\[\]()]+$", "", raw_name).strip()
        if not name or _is_noise_line(name) or minutes <= 0 or minutes > 1440:
            return
        matched = match_app_info(name, app_list)
        final_name = matched.display_name if matched else name
        key = _normalize_name(final_name)
        if not key or key in seen_names:
            return
        seen_names.add(key)
        bundle_id = matched.bundle_id if matched else None
        category = matched.category if matched else classify_app(bundle_id or "", final_name)
        results.append({
            "app_name": final_name,
            "bundle_id": bundle_id,
            "category": category,
            "minutes": round(minutes, 2),
            "date": use_date,
        })

    i = 0
    while i < len(cleaned):
        line = cleaned[i]
        if _is_noise_line(line):
            i += 1
            continue

        # Case 1: Pure duration line paired with previous candidate app name line
        if _PURE_DURATION_RE.fullmatch(line):
            dur = parse_duration_to_minutes(line)
            if dur and i > 0 and not _is_noise_line(cleaned[i - 1]) and not _PURE_DURATION_RE.fullmatch(cleaned[i - 1]):
                add_entry(cleaned[i - 1], dur)
            i += 1
            continue

        # Case 2: Same-line "App Name 2 sa 15 dk"
        dur_match = re.search(
            r"(\d+(?:[.,]\d+)?\s*(?:saat|sa\.?|std\.?|hours?|hrs?|h)(?:\s*\d+(?:[.,]\d+)?\s*(?:dakika|dk\.?|min\.?|minutes?|m))?|\d+(?:[.,]\d+)?\s*(?:dakika|dk\.?|min\.?|minutes?|m|saniye|sn\.?|seconds?|s))\s*$",
            line,
            re.IGNORECASE,
        )
        if dur_match:
            dur = parse_duration_to_minutes(dur_match.group(1))
            prefix = line[: dur_match.start()].strip()
            if dur and prefix and not _is_noise_line(prefix):
                add_entry(prefix, dur)
                i += 1
                continue

        # Case 3: App name followed by pure duration on next line
        if i + 1 < len(cleaned) and _PURE_DURATION_RE.fullmatch(cleaned[i + 1]):
            dur = parse_duration_to_minutes(cleaned[i + 1])
            if dur:
                add_entry(line, dur)
                i += 2
                continue

        i += 1

    results.sort(key=lambda r: -r["minutes"])
    return results


def run_windows_ocr(image_bytes: bytes) -> list[str]:
    """Run offline Windows 11 WinRT OCR on PNG/JPEG image bytes."""
    if not image_bytes or len(image_bytes) > MAX_OCR_IMAGE_BYTES:
        raise ValueError("Görsel boyutu geçersiz veya 10 MB sınırını aşıyor.")

    # Validate & normalize image via Pillow before invoking WinRT OCR
    try:
        with Image.open(io.BytesIO(image_bytes)) as img:
            if img.format not in ("PNG", "JPEG", "WEBP", "BMP"):
                raise ValueError("Desteklenmeyen görsel formatı (PNG/JPEG/WEBP/BMP yükleyin).")
            if img.width * img.height > MAX_OCR_PIXELS:
                raise ValueError("Görsel çözünürlüğü çok yüksek.")
            rgb = img.convert("RGB")
            # Upscale small screenshots gently for sharper OCR
            if rgb.width < 900:
                scale = 2
                rgb = rgb.resize((rgb.width * scale, rgb.height * scale), Image.Resampling.LANCZOS)
            ocr_dir = get_cache_dir() / "ocr_tmp"
            ocr_dir.mkdir(parents=True, exist_ok=True)
            tmp_path = ocr_dir / f"st_{uuid.uuid4().hex}.png"
            rgb.save(tmp_path, format="PNG")
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"Görsel okunamadı: {exc}") from exc

    try:
        proc = subprocess.run(
            [
                str(Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"),
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                f"& {{ {_PS_WINRT_OCR_SCRIPT} }} $env:PHON_OCR_IMAGE",
            ],
            env={**os.environ, "PHON_OCR_IMAGE": str(tmp_path)},
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=30,
        )
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout or "").strip()
            raise RuntimeError(f"Windows OCR hatası: {err[:300]}")
        out = (proc.stdout or "").strip()
        if not out:
            return []
        parsed = json.loads(out)
        if isinstance(parsed, str):
            return [parsed]
        if isinstance(parsed, list):
            return [str(x) for x in parsed if str(x).strip()]
        return []
    finally:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except Exception:
            pass


def parse_shortcuts_log(log_path: Path, days: int = 7) -> tuple[list[dict[str, Any]], int]:
    """Parse iCloud Drive iOS Shortcuts JSONL or CSV usage log.

    Returns (entries, raw_event_count).
    """
    if not log_path.exists() or not log_path.is_file():
        return [], 0
    if log_path.stat().st_size > MAX_LOG_BYTES:
        return [], 0

    cutoff_dt = datetime.now(timezone.utc) - timedelta(days=max(1, days))
    cutoff_date = (date.today() - timedelta(days=max(1, days) - 1)).isoformat()

    raw_events = 0
    open_sessions: dict[str, tuple[datetime, str | None]] = {}
    entries: list[dict[str, Any]] = []

    text = log_path.read_text(encoding="utf-8", errors="replace")
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        raw_events += 1

        # JSONL format
        if line.startswith("{"):
            try:
                obj = json.loads(line)
            except Exception:
                continue
            app_name = str(obj.get("app") or obj.get("app_name") or "").strip()
            bundle_id = str(obj.get("bundle_id")).strip() if obj.get("bundle_id") else None
            if not app_name and bundle_id:
                app_name = bundle_id.split(".")[-1]
            if not app_name:
                continue

            # Direct minutes entry
            if "minutes" in obj and obj["minutes"] is not None:
                try:
                    mins = float(obj["minutes"])
                except Exception:
                    continue
                if mins <= 0 or mins > 1440:
                    continue
                entry_date = str(obj.get("date") or "")[:10]
                if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", entry_date):
                    entry_date = date.today().isoformat()
                if entry_date >= cutoff_date:
                    entries.append({
                        "app_name": app_name,
                        "bundle_id": bundle_id,
                        "minutes": round(mins, 2),
                        "date": entry_date,
                        "source": "icloud_shortcuts",
                    })
                continue

            # open / close event pair
            ev = str(obj.get("event") or "").strip().lower()
            ts_raw = str(obj.get("ts") or obj.get("timestamp") or "").strip()
            if not ts_raw:
                continue
            try:
                ts = datetime.fromisoformat(ts_raw.replace("Z", "+00:00"))
                if ts.tzinfo is None:
                    ts = ts.replace(tzinfo=timezone.utc)
            except Exception:
                continue

            key = _normalize_name(bundle_id or app_name)
            if ev in ("open", "opened", "start"):
                open_sessions[key] = (ts, bundle_id)
            elif ev in ("close", "closed", "end", "stop") and key in open_sessions:
                start_ts, start_bid = open_sessions.pop(key)
                diff_min = (ts - start_ts).total_seconds() / 60.0
                if 0.05 <= diff_min <= MAX_SESSION_MINUTES and ts >= cutoff_dt:
                    entries.append({
                        "app_name": app_name,
                        "bundle_id": bundle_id or start_bid,
                        "minutes": round(diff_min, 2),
                        "date": ts.date().isoformat(),
                        "source": "icloud_shortcuts",
                    })
            continue

        # Simple CSV fallback: "app_name,minutes[,YYYY-MM-DD]"
        parts = [p.strip() for p in line.split(",")]
        if len(parts) >= 2:
            app_name = parts[0]
            try:
                mins = float(parts[1])
            except Exception:
                continue
            if not app_name or mins <= 0 or mins > 1440:
                continue
            entry_date = parts[2][:10] if len(parts) >= 3 and re.fullmatch(r"\d{4}-\d{2}-\d{2}", parts[2][:10]) else date.today().isoformat()
            if entry_date >= cutoff_date:
                entries.append({
                    "app_name": app_name,
                    "bundle_id": None,
                    "minutes": round(mins, 2),
                    "date": entry_date,
                    "source": "icloud_shortcuts",
                })

    return entries, raw_events


def _demo_entries() -> list[dict[str, Any]]:
    """Deterministic realistic 7-day sample entries for Demo iPhone 16 Pro."""
    today = date.today()
    patterns = [
        ("YouTube", "com.google.ios.youtube", [68, 54, 72, 41, 88, 95, 62]),
        ("Instagram", "com.burbn.instagram", [45, 52, 38, 49, 61, 74, 42]),
        ("WhatsApp", "net.whatsapp.WhatsApp", [32, 28, 35, 30, 41, 38, 29]),
        ("Safari", "com.apple.mobilesafari", [24, 31, 19, 27, 22, 18, 26]),
        ("ChatGPT", "com.openai.chat", [22, 35, 29, 40, 31, 15, 28]),
        ("Spotify", "com.spotify.client", [40, 30, 45, 35, 50, 60, 42]),
        ("Notion", "notion.id", [18, 24, 21, 19, 14, 8, 22]),
        ("Claude", "com.anthropic.claude", [15, 22, 19, 28, 20, 10, 18]),
        ("Revolut", "com.revolut.revolut", [5, 3, 6, 4, 8, 2, 5]),
        ("GitHub", "com.github.stormbreaker.prod", [12, 16, 14, 18, 10, 6, 14]),
    ]
    out: list[dict[str, Any]] = []
    for name, bid, daily in patterns:
        for offset, mins in enumerate(daily):
            d = (today - timedelta(days=offset)).isoformat()
            out.append({
                "app_name": name,
                "bundle_id": bid,
                "category": classify_app(bid, name),
                "minutes": float(mins),
                "date": d,
                "source": "demo",
            })
    return out


class ScreenTimeStore:
    def __init__(self, store_dir: Path | None = None, icloud_log_path: Path | None = None) -> None:
        self.store_dir = Path(store_dir) if store_dir else get_screen_time_dir()
        self.store_dir.mkdir(parents=True, exist_ok=True)
        self.icloud_log_path = Path(icloud_log_path) if icloud_log_path else get_default_icloud_log_path()

    def _device_file(self, udid: str) -> Path:
        safe = _safe_udid(udid)
        base = self.store_dir.resolve()
        target = (base / f"{safe}.json").resolve()
        if not target.is_relative_to(base):
            raise ValueError("Geçersiz Ekran Süresi dosya yolu.")
        return target

    def load_stored(self, udid: str) -> list[dict[str, Any]]:
        path = self._device_file(udid)
        if not path.exists():
            return []
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("entries"), list):
                return data["entries"]
        except Exception:
            pass
        return []

    def add_entries(
        self,
        udid: str,
        entries: list[dict[str, Any]],
        source: str = "manual",
        apps: list[AppInfo] | None = None,
    ) -> list[dict[str, Any]]:
        existing = self.load_stored(udid)
        app_list = apps or []
        saved: list[dict[str, Any]] = []
        now_iso = datetime.now(timezone.utc).isoformat()
        today_str = date.today().isoformat()

        for raw in entries:
            name = str(raw.get("app_name") or raw.get("app") or "").strip()
            bundle_id = str(raw.get("bundle_id")).strip() if raw.get("bundle_id") else None
            if not name and bundle_id:
                name = bundle_id.split(".")[-1]
            try:
                minutes = float(raw.get("minutes", 0))
            except Exception:
                continue
            if not name or minutes <= 0 or minutes > 1440:
                continue
            entry_date = str(raw.get("date") or today_str)[:10]
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", entry_date):
                entry_date = today_str

            matched = match_app_info(bundle_id.split(".")[-1] if bundle_id and not name else name, app_list)
            if not matched and bundle_id:
                matched = next((a for a in app_list if a.bundle_id == bundle_id), None)

            item = {
                "app_name": matched.display_name if matched else name,
                "bundle_id": matched.bundle_id if matched else bundle_id,
                "category": matched.category if matched else classify_app(bundle_id or "", name),
                "minutes": round(minutes, 2),
                "date": entry_date,
                "source": source,
                "recorded_at": now_iso,
            }
            existing.append(item)
            saved.append(item)

        path = self._device_file(udid)
        path.write_text(
            json.dumps({"udid": udid, "updated_at": now_iso, "entries": existing}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        return saved

    def clear(self, udid: str) -> None:
        path = self._device_file(udid)
        if path.exists():
            path.write_text(json.dumps({"udid": udid, "entries": []}, indent=2), encoding="utf-8")

    def build_report(
        self,
        udid: str,
        days: int = 7,
        apps: list[AppInfo] | None = None,
    ) -> dict[str, Any]:
        days = max(1, min(90, int(days)))
        app_list = apps or []
        apps_by_bid = {a.bundle_id: a for a in app_list}
        cutoff_date = (date.today() - timedelta(days=days - 1)).isoformat()

        stored = self.load_stored(udid)
        icloud_entries, icloud_events = parse_shortcuts_log(self.icloud_log_path, days=days)

        combined: list[dict[str, Any]] = []
        using_demo = False
        for e in stored:
            if str(e.get("date", "")) >= cutoff_date:
                combined.append(e)
        # Only mix iCloud Shortcuts log for real devices (keep Demo device clean)
        if udid != DEMO_UDID:
            combined.extend(icloud_entries)
        elif not combined:
            combined = [e for e in _demo_entries() if e["date"] >= cutoff_date]
            using_demo = True

        # Aggregate by app and category and day
        app_totals: dict[str, dict[str, Any]] = {}
        cat_totals: dict[str, float] = {}
        day_totals: dict[str, float] = {}

        for offset in range(min(days, 14)):
            d = (date.today() - timedelta(days=offset)).isoformat()
            day_totals[d] = 0.0

        total_minutes = 0.0
        for e in combined:
            mins = float(e.get("minutes", 0))
            if mins <= 0:
                continue
            raw_name = str(e.get("app_name") or "Bilinmeyen")
            bid = e.get("bundle_id")
            matched = apps_by_bid.get(bid) if bid else match_app_info(raw_name, app_list)
            final_name = matched.display_name if matched else raw_name
            final_bid = matched.bundle_id if matched else bid
            cat = matched.category if matched else str(e.get("category") or classify_app(final_bid or "", final_name))
            key = final_bid or _normalize_name(final_name)

            if key not in app_totals:
                app_totals[key] = {
                    "app_name": final_name,
                    "bundle_id": final_bid,
                    "category": cat,
                    "minutes": 0.0,
                    "location": matched.location.model_dump() if matched and matched.location else None,
                }
            app_totals[key]["minutes"] += mins
            cat_totals[cat] = cat_totals.get(cat, 0.0) + mins
            ed = str(e.get("date", ""))[:10]
            if ed in day_totals:
                day_totals[ed] += mins
            total_minutes += mins

        top_apps = sorted(app_totals.values(), key=lambda x: -x["minutes"])
        for row in top_apps:
            row["minutes"] = round(row["minutes"], 1)
            row["formatted"] = _format_minutes_tr(row["minutes"])
            row["share_pct"] = round((row["minutes"] / total_minutes) * 100.0, 1) if total_minutes > 0 else 0.0

        by_category = [
            {
                "category": cat,
                "minutes": round(mins, 1),
                "formatted": _format_minutes_tr(mins),
                "share_pct": round((mins / total_minutes) * 100.0, 1) if total_minutes > 0 else 0.0,
            }
            for cat, mins in sorted(cat_totals.items(), key=lambda kv: -kv[1])
        ]

        daily_series = [
            {"date": d, "minutes": round(m, 1), "formatted": _format_minutes_tr(m)}
            for d, m in sorted(day_totals.items())
        ]

        # Actionable layout insights combining Screen Time + Home Screen positions
        insights: list[dict[str, str]] = []
        for row in top_apps[:5]:
            loc = row.get("location")
            if row["bundle_id"] and loc is None:
                insights.append({
                    "kind": "promote",
                    "title": f"{row['app_name']} çok kullanılıyor ama App Library'de",
                    "detail": f"Son {days} günde {row['formatted']} kullanıldı. Dock veya 1. sayfaya alabilirsiniz.",
                })
            elif row["category"] in ("Sosyal", "Medya & Müzik", "Oyun") and row["share_pct"] >= 18:
                insights.append({
                    "kind": "focus",
                    "title": f"{row['app_name']} toplam sürenin %{row['share_pct']}'i",
                    "detail": "Odaklanmak için ayrı bir klasöre veya 2. sayfaya taşımayı düşünebilirsiniz.",
                })

        active_days = sum(1 for d in day_totals.values() if d > 0) or 1
        daily_avg = round(total_minutes / (active_days if using_demo else max(1, min(days, active_days))), 1) if total_minutes > 0 else 0.0

        return {
            "udid": udid,
            "days": days,
            "using_demo_data": using_demo,
            "total_minutes": round(total_minutes, 1),
            "total_formatted": _format_minutes_tr(total_minutes),
            "daily_average_minutes": daily_avg,
            "daily_average_formatted": _format_minutes_tr(daily_avg),
            "sources": {
                "icloud_path": str(self.icloud_log_path),
                "icloud_exists": self.icloud_log_path.exists(),
                "icloud_events_count": icloud_events,
                "stored_entries_count": len(stored),
            },
            "top_apps": top_apps,
            "by_category": by_category,
            "daily_totals": daily_series,
            "insights": insights[:5],
            "shortcuts_guide": [
                "1. iPhone'da Kestirmeler (Shortcuts) → Otomasyon → + → 'Uygulama' seçin.",
                "2. İzlemek istediğiniz uygulamaları seçip 'Açıldığında' ve 'Kapandığında' işaretleyin ('Hemen Çalıştır').",
                "3. Eylem olarak 'Metin' ekleyin: {\"event\":\"open\",\"app\":\"[Uygulama]\",\"ts\":\"[Geçerli Tarih (ISO 8601)]\"} (kapanışta event='close').",
                "4. Ardından 'Dosyaya Ekle (Append to File)' seçip yolu 'iCloud Drive/PhonDesigner/screen_time.jsonl' olarak ayarlayın.",
                "5. iCloud Drive otomatik senkronize olur; Phon Designer bu dosyayı 7/24 okuyup grafikleri ve MCP raporunu günceller.",
            ],
        }
