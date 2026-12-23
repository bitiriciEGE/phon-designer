"""UxPlay / uxplay-windows AirPlay live video receiver detector & process manager."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import threading
from collections import deque
from pathlib import Path
from typing import Any

from .paths import get_uxplay_dir

_SERVER_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.-]{0,31}$")


def validate_server_name(server_name: str) -> str:
    """Validate AirPlay server name to prevent CLI argument injection."""
    cleaned = server_name.strip()
    if not _SERVER_NAME_RE.fullmatch(cleaned):
        raise ValueError(
            "Geçersiz AirPlay sunucu adı. Yalnızca harf, rakam, boşluk, '.', '_' ve '-' kullanabilirsiniz (tire ile başlayamaz, en fazla 32 karakter)."
        )
    return cleaned


def _system_uxplay_candidates() -> list[Path]:
    """Return standard Windows installation paths for uxplay and leapbtw/uxplay-windows."""
    cands: list[Path] = []
    pf = os.environ.get("ProgramFiles")
    pf86 = os.environ.get("ProgramFiles(x86)")
    local_app = os.environ.get("LOCALAPPDATA")
    for root in (pf, pf86, local_app):
        if not root:
            continue
        base = Path(root)
        cands.extend([
            base / "uxplay-windows" / "uxplay-windows.exe",
            base / "uxplay-windows" / "uxplay.exe",
            base / "Programs" / "uxplay-windows" / "uxplay-windows.exe",
            base / "UxPlay" / "uxplay.exe",
        ])
    return cands


def _is_external_uxplay_running() -> bool:
    """Check if uxplay-windows.exe or uxplay.exe is already running on Windows."""
    try:
        proc = subprocess.run(
            ["tasklist", "/FO", "CSV", "/NH"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=3,
            creationflags=subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0,
        )
        low = (proc.stdout or "").lower()
        return '"uxplay-windows.exe"' in low or '"uxplay.exe"' in low
    except Exception:
        return False


class UxPlayManager:
    def __init__(self) -> None:
        self._proc: subprocess.Popen[str] | None = None
        self._logs: deque[str] = deque(maxlen=120)
        self._server_name: str = "Phon Designer"
        self._lock = threading.Lock()

    @property
    def local_dir(self) -> Path:
        return get_uxplay_dir()

    def find_binary(self) -> Path | None:
        candidates = [
            self.local_dir / "uxplay.exe",
            self.local_dir / "uxplay-windows.exe",
            self.local_dir / "bin" / "uxplay.exe",
            *_system_uxplay_candidates(),
        ]
        for c in candidates:
            if c.exists() and c.is_file():
                return c
        for exe_name in ("uxplay-windows.exe", "uxplay-windows", "uxplay.exe", "uxplay"):
            found = shutil.which(exe_name)
            if found:
                return Path(found)
        return None

    def _is_gui_variant(self, binary: Path | None) -> bool:
        return bool(binary and binary.name.lower() == "uxplay-windows.exe")

    def _reader_thread(self, stream: Any) -> None:
        try:
            for line in iter(stream.readline, ""):
                cleaned = line.strip()
                if cleaned:
                    with self._lock:
                        self._logs.append(cleaned)
        except Exception:
            pass

    def status(self) -> dict[str, Any]:
        binary = self.find_binary()
        is_gui = self._is_gui_variant(binary)
        expected = str(self.local_dir)
        with self._lock:
            own_running = self._proc is not None and self._proc.poll() is None
            if not own_running and self._proc is not None:
                self._proc = None
            logs = list(self._logs)

        ext_running = False if own_running else (binary is not None and _is_external_uxplay_running())
        running = own_running or ext_running

        return {
            "installed": binary is not None,
            "is_gui_app": is_gui,
            "binary_path": str(binary) if binary else None,
            "expected_dir": expected,
            "running": running,
            "external_running": ext_running,
            "server_name": self._server_name,
            "pid": self._proc.pid if own_running and self._proc else None,
            "logs": logs,
            "setup_guide": [
                "1. 'AirPlay Alıcısını Başlat' ile UxPlay'i açın ve iPhone Denetim Merkezi → Ekran Yansıtma'dan bilgisayarınızı seçin.",
                "2. 'Pencereyi Göm' listesinden açılan AirPlay video penceresini seçin — görüntü doğrudan bu ekrana gömülür.",
                "3. Doğrudan fare/klavye kontrolü için sağdaki 'Bluetooth Kumanda (HID)' panelini başlatın ve iPhone'da AssistiveTouch açıkken Bluetooth'tan bilgisayarınızla eşleştirin.",
            ],
            "note": "Görüntü AirPlay (UxPlay) üzerinden 60 FPS gelir; tıklama, kaydırma ve klavye kontrolü doğrudan Windows Bluetooth LE HID üzerinden iPhone'a iletilir.",
        }

    def start(self, server_name: str = "Phon Designer") -> dict[str, Any]:
        safe_name = validate_server_name(server_name)
        binary = self.find_binary()
        if binary is None:
            return {
                **self.status(),
                "error": f"UxPlay bulunamadı. `winget install -e --id leapbtw.uxplay` ile kurun veya `{self.local_dir}` klasörüne yerleştirin.",
            }

        is_gui = self._is_gui_variant(binary)
        with self._lock:
            if (self._proc is not None and self._proc.poll() is None) or _is_external_uxplay_running():
                self._logs.append("UxPlay zaten çalışıyor.")
                return self.status()
            self._server_name = safe_name
            self._logs.clear()
            try:
                cmd = [str(binary)] if is_gui else [str(binary), "-n", self._server_name, "-p"]
                self._proc = subprocess.Popen(
                    cmd,
                    cwd=str(binary.parent),
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if hasattr(subprocess, "CREATE_NEW_PROCESS_GROUP") else 0,
                )
                if self._proc.stdout is not None:
                    threading.Thread(target=self._reader_thread, args=(self._proc.stdout,), daemon=True).start()
                self._logs.append(f"UxPlay başlatıldı: {binary.name}")
            except Exception as exc:
                self._proc = None
                self._logs.append(f"Başlatma hatası: {exc}")
                return {**self.status(), "error": str(exc)}

        return self.status()

    def stop(self) -> dict[str, Any]:
        with self._lock:
            if self._proc is not None and self._proc.poll() is None:
                try:
                    self._proc.terminate()
                    self._proc.wait(timeout=3)
                except Exception:
                    try:
                        self._proc.kill()
                    except Exception:
                        pass
                self._logs.append("UxPlay durduruldu.")
            self._proc = None
        return self.status()
