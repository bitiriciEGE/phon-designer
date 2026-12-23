"""Optional UxPlay AirPlay live video mirroring process manager."""

from __future__ import annotations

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
            self.local_dir / "bin" / "uxplay.exe",
        ]
        for c in candidates:
            if c.exists() and c.is_file():
                return c
        found = shutil.which("uxplay") or shutil.which("uxplay.exe")
        if found:
            return Path(found)
        return None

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
        expected = str(self.local_dir)
        with self._lock:
            running = self._proc is not None and self._proc.poll() is None
            if not running and self._proc is not None:
                self._proc = None
            logs = list(self._logs)

        return {
            "installed": binary is not None,
            "binary_path": str(binary) if binary else None,
            "expected_dir": expected,
            "running": running,
            "server_name": self._server_name,
            "pid": self._proc.pid if running and self._proc else None,
            "logs": logs,
            "setup_guide": [
                f"1. Windows için derlenmiş `uxplay.exe` (UxPlay + GStreamer) dosyasını `{expected}` klasörüne koyun veya sistem PATH'ine ekleyin.",
                "2. iPhone ve Windows bilgisayarın aynı Wi-Fi ağında olduğundan emin olun (en düşük gecikme için iPhone'u USB ile bağlayıp Kişisel Erişim Noktası / USB Tethering açabilirsiniz).",
                "3. 'Canlı Mirror'ı Başlat' düğmesine basın.",
                "4. iPhone'da Denetim Merkezi → Ekran Yansıtma → 'Phon Designer' seçeneğini seçin.",
            ],
            "note": "iOS kısıtlaması nedeniyle canlı video mirror yalnızca görüntü/ses aktarır; uygulama düzenleme işlemleri USB/Wi-Fi SpringBoard protokolüyle yapılır.",
        }

    def start(self, server_name: str = "Phon Designer") -> dict[str, Any]:
        safe_name = validate_server_name(server_name)
        binary = self.find_binary()
        if binary is None:
            return {
                **self.status(),
                "error": f"uxplay.exe bulunamadı. Lütfen `{self.local_dir}` klasörüne yerleştirin.",
            }

        with self._lock:
            if self._proc is not None and self._proc.poll() is None:
                return self.status()
            self._server_name = safe_name
            self._logs.clear()
            try:
                self._proc = subprocess.Popen(
                    [str(binary), "-n", self._server_name, "-p"],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if hasattr(subprocess, "CREATE_NEW_PROCESS_GROUP") else 0,
                )
                if self._proc.stdout is not None:
                    threading.Thread(target=self._reader_thread, args=(self._proc.stdout,), daemon=True).start()
                self._logs.append(f"UxPlay başlatıldı: {self._server_name} ({binary})")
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
