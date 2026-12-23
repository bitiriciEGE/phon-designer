"""Native Windows 10/11 Bluetooth LE HID (0x1812) Mouse + Keyboard + iOS Button manager.

Communicates with the compiled `phon-ble-hid.exe` WinRT helper over stdin/stdout
so the Windows PC acts directly as a Bluetooth Mouse & Keyboard for the iPhone
(no ESP32 dongle, no jailbreak, no Mac/Xcode required).
"""

from __future__ import annotations

import json
import subprocess
import sys
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any

# USB HID Keyboard modifier bitmask
MOD_LCTRL = 0x01
MOD_LSHIFT = 0x02
MOD_LALT = 0x04
MOD_LGUI = 0x08  # Command (Cmd) key on iOS!

# USB HID keycodes for printable US-layout ASCII characters -> (modifier, keycode)
_CHAR_TO_HID: dict[str, tuple[int, int]] = {}


def _init_keymap() -> None:
    # a-z -> 0x04..0x1D
    for idx, ch in enumerate("abcdefghijklmnopqrstuvwxyz"):
        code = 0x04 + idx
        _CHAR_TO_HID[ch] = (0, code)
        _CHAR_TO_HID[ch.upper()] = (MOD_LSHIFT, code)
    # 1-9 -> 0x1E..0x26, 0 -> 0x27
    digits = "1234567890"
    shifted_digits = "!@#$%^&*()"
    for idx, ch in enumerate(digits):
        code = 0x1E + idx
        _CHAR_TO_HID[ch] = (0, code)
        _CHAR_TO_HID[shifted_digits[idx]] = (MOD_LSHIFT, code)

    extras = [
        ("\n", 0, 0x28),
        ("\r", 0, 0x28),
        ("\t", 0, 0x2B),
        (" ", 0, 0x2C),
        ("-", 0, 0x2D),
        ("_", MOD_LSHIFT, 0x2D),
        ("=", 0, 0x2E),
        ("+", MOD_LSHIFT, 0x2E),
        ("[", 0, 0x2F),
        ("{", MOD_LSHIFT, 0x2F),
        ("]", 0, 0x30),
        ("}", MOD_LSHIFT, 0x30),
        ("\\", 0, 0x31),
        ("|", MOD_LSHIFT, 0x31),
        (";", 0, 0x33),
        (":", MOD_LSHIFT, 0x33),
        ("'", 0, 0x34),
        ('"', MOD_LSHIFT, 0x34),
        ("`", 0, 0x35),
        ("~", MOD_LSHIFT, 0x35),
        (",", 0, 0x36),
        ("<", MOD_LSHIFT, 0x36),
        (".", 0, 0x37),
        (">", MOD_LSHIFT, 0x37),
        ("/", 0, 0x38),
        ("?", MOD_LSHIFT, 0x38),
    ]
    for ch, mod, code in extras:
        _CHAR_TO_HID[ch] = (mod, code)


_init_keymap()


def find_ble_hid_binary() -> Path | None:
    candidates: list[Path] = []
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            candidates.append(Path(meipass) / "phon_designer" / "bin" / "phon-ble-hid.exe")
        exe_dir = Path(sys.executable).resolve().parent
        candidates.append(exe_dir / "phon-ble-hid.exe")
        candidates.append(exe_dir / "_internal" / "phon_designer" / "bin" / "phon-ble-hid.exe")
    here = Path(__file__).resolve().parent
    candidates.append(here / "bin" / "phon-ble-hid.exe")
    for c in candidates:
        if c.exists() and c.is_file():
            return c
    return None


class BleHidManager:
    """Persistent manager for the native WinRT BLE HID helper."""

    def __init__(self) -> None:
        self._proc: subprocess.Popen[str] | None = None
        self._lock = threading.Lock()
        self._state: dict[str, Any] = {
            "advertising": False,
            "advertisement_status": "Stopped",
            "pc_name": "",
            "connected_clients": 0,
            "connected": False,
            "last_error": None,
        }
        self._events: deque[str] = deque(maxlen=60)

    def _ensure_helper_locked(self) -> subprocess.Popen[str]:
        if self._proc is not None and self._proc.poll() is None:
            return self._proc

        binary = find_ble_hid_binary()
        if binary is None:
            raise RuntimeError("phon-ble-hid.exe bulunamadı.")

        flags = subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0
        proc = subprocess.Popen(
            [str(binary)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            creationflags=flags,
        )
        self._proc = proc
        if proc.stdout is not None:
            threading.Thread(target=self._reader_loop, args=(proc.stdout,), daemon=True).start()
        return proc

    def _reader_loop(self, stream: Any) -> None:
        try:
            for raw in iter(stream.readline, ""):
                line = raw.strip()
                if not line:
                    continue
                try:
                    msg = json.loads(line)
                except Exception:
                    with self._lock:
                        self._events.append(line)
                    continue
                with self._lock:
                    if msg.get("type") == "status":
                        self._state["advertising"] = bool(msg.get("advertising", False))
                        self._state["advertisement_status"] = str(msg.get("advertisement_status", "Stopped"))
                        if msg.get("pc_name"):
                            self._state["pc_name"] = str(msg["pc_name"])
                        self._state["connected_clients"] = int(msg.get("connected_clients", 0))
                        self._state["connected"] = bool(msg.get("connected", False))
                        if msg.get("message"):
                            self._events.append(str(msg["message"]))
                    elif msg.get("type") == "error":
                        err = str(msg.get("error", "Bilinmeyen BLE hatası"))
                        self._state["last_error"] = err
                        self._events.append(f"Hata: {err}")
        except Exception:
            pass

    def _send_cmd(self, payload: dict[str, Any]) -> None:
        with self._lock:
            proc = self._ensure_helper_locked()
            if proc.stdin is None:
                raise RuntimeError("BLE HID stdin kapalı.")
            proc.stdin.write(json.dumps(payload, separators=(",", ":")) + "\n")
            proc.stdin.flush()

    def status(self) -> dict[str, Any]:
        binary = find_ble_hid_binary()
        with self._lock:
            running = self._proc is not None and self._proc.poll() is None
            if not running:
                self._state["advertising"] = False
                self._state["advertisement_status"] = "Stopped"
                self._state["connected"] = False
                self._state["connected_clients"] = 0
            snap = dict(self._state)
            events = list(self._events)

        return {
            "supported": sys.platform == "win32" and binary is not None,
            "helper_running": running,
            **snap,
            "events": events[-15:],
            "pairing_steps": [
                "1. 'Bluetooth Kumandayı Başlat' düğmesine basın.",
                "2. iPhone'da Ayarlar → Erişilebilirlik → Dokunma → AssistiveTouch = Açık yapın (fare imleci için gereklidir).",
                f"3. iPhone'da Ayarlar → Bluetooth ekranını açın ve Diğer Aygıtlar altında bilgisayarınızı ({snap.get('pc_name') or 'Windows PC'}) seçip 'Eşleştir' deyin.",
                "4. Eşleştiğinde soldaki canlı ekranın üzerine tıklayarak farenizle dokunabilir, sürükleyebilir ve klavyenizle yazabilirsiniz (İmleci bırakmak için ESC).",
            ],
        }

    def start(self) -> dict[str, Any]:
        with self._lock:
            self._state["last_error"] = None
        self._send_cmd({"cmd": "start"})
        # Wait briefly for WinRT GattServiceProvider to transition to Started
        for _ in range(12):
            time.sleep(0.08)
            with self._lock:
                if self._state["advertisement_status"] == "Started" or self._state["last_error"]:
                    break
        return self.status()

    def stop(self) -> dict[str, Any]:
        with self._lock:
            running = self._proc is not None and self._proc.poll() is None
        if running:
            try:
                self._send_cmd({"cmd": "stop"})
                time.sleep(0.1)
            except Exception:
                pass
        return self.status()

    def shutdown(self) -> None:
        with self._lock:
            proc = self._proc
            self._proc = None
        if proc is not None and proc.poll() is None:
            try:
                if proc.stdin:
                    proc.stdin.write('{"cmd":"quit"}\n')
                    proc.stdin.flush()
                proc.wait(timeout=1.5)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass

    def send_mouse(self, buttons: int = 0, dx: int = 0, dy: int = 0, wheel: int = 0) -> None:
        self._send_cmd({
            "cmd": "mouse",
            "btn": max(0, min(7, int(buttons))),
            "dx": max(-127, min(127, int(dx))),
            "dy": max(-127, min(127, int(dy))),
            "wheel": max(-127, min(127, int(wheel))),
        })

    def send_key(self, modifiers: int, keycode: int) -> None:
        self._send_cmd({
            "cmd": "key",
            "mod": max(0, min(255, int(modifiers))),
            "code": max(0, min(101, int(keycode))),
        })

    def send_consumer(self, usage: int) -> None:
        self._send_cmd({"cmd": "consumer", "usage": max(0, min(1023, int(usage)))})

    def send_action(self, action: str) -> dict[str, Any]:
        act = (action or "").strip().lower()
        if act == "home":
            # Cmd+H works universally on iOS + Consumer AC Home (0x0223) / Menu (0x0040)
            self.send_key(MOD_LGUI, 0x0B)  # Gui + H
            self.send_consumer(0x0040)
        elif act == "app_switcher":
            self.send_key(MOD_LGUI, 0x2B)  # Gui + Tab
        elif act == "spotlight":
            self.send_key(MOD_LGUI, 0x2C)  # Gui + Space
        elif act == "screenshot":
            self.send_key(MOD_LGUI | MOD_LSHIFT, 0x20)  # Gui + Shift + 3
        elif act == "lock":
            self.send_key(MOD_LCTRL | MOD_LGUI, 0x14)  # Ctrl + Gui + Q
            self.send_consumer(0x0030)  # Power
        elif act == "vol_up":
            self.send_consumer(0x00E9)
        elif act == "vol_down":
            self.send_consumer(0x00EA)
        elif act == "mute":
            self.send_consumer(0x00E2)
        elif act == "play_pause":
            self.send_consumer(0x00CD)
        elif act == "enter":
            self.send_key(0, 0x28)
        elif act == "backspace":
            self.send_key(0, 0x2A)
        elif act == "escape":
            self.send_key(0, 0x29)
        else:
            raise ValueError(f"Bilinmeyen kumanda eylemi: {action}")
        return {"ok": True, "action": act}

    def send_text(self, text: str) -> dict[str, Any]:
        if not text:
            return {"ok": True, "typed": 0}
        if len(text) > 500:
            raise ValueError("Tek seferde en fazla 500 karakter gönderilebilir.")
        typed = 0
        for ch in text:
            mapped = _CHAR_TO_HID.get(ch)
            if mapped is not None:
                self.send_key(mapped[0], mapped[1])
                typed += 1
                time.sleep(0.012)
        return {"ok": True, "typed": typed}
