import json
import os
import re
import subprocess
import threading
import time
from datetime import datetime

POLL_SECONDS = 5
APP_ALIASES = {
    "brave-browser": "Brave",
    "brave": "Brave",
    "google-chrome": "Chrome",
    "chromium": "Chromium",
    "firefox": "Firefox",
    "code": "VS Code",
    "code-oss": "VS Code",
    "vscodium": "VSCodium",
    "cursor": "Cursor",
    "xfce4-terminal": "Terminal",
    "gnome-terminal-server": "Terminal",
    "alacritty": "Alacritty",
    "kitty": "Kitty",
    "wezterm": "WezTerm",
    "discord": "Discord",
    "slack": "Slack",
    "telegram-desktop": "Telegram",
    "spotify": "Spotify",
    "thunar": "Files",
    "nautilus": "Files",
    "dolphin": "Files",
    "vlc": "VLC",
    "obsidian": "Obsidian",
    "gimp": "GIMP",
    "easy_there_desktop.py": "Easy There",
    "easy-there": "Easy There",
}


def normalize_app_name(raw_class):
    if not raw_class:
        return ""
    key = raw_class.strip().strip('"').lower()
    if key in APP_ALIASES:
        return APP_ALIASES[key]
    for k, v in APP_ALIASES.items():
        if k in key:
            return v
    clean = re.sub(r"[^a-zA-Z0-9 .+-]", " ", raw_class).strip()
    if not clean:
        return ""
    return clean[:40].title() if clean.islower() else clean[:40]


def get_active_app_name():
    try:
        root_out = subprocess.check_output(
            ["xprop", "-root", "_NET_ACTIVE_WINDOW"],
            stderr=subprocess.DEVNULL,
            timeout=2,
            text=True,
        )
        m = re.search(r"0x[0-9a-fA-F]+", root_out)
        if not m or m.group(0) == "0x0":
            return ""
        win_id = m.group(0)
        class_out = subprocess.check_output(
            ["xprop", "-id", win_id, "WM_CLASS"],
            stderr=subprocess.DEVNULL,
            timeout=2,
            text=True,
        )
        parts = re.findall(r'"([^"]+)"', class_out)
        if not parts:
            return ""
        return normalize_app_name(parts[-1])
    except Exception:
        return ""


class ScreenTimeTracker:
    def __init__(self, storage_path, on_flush=None):
        self.storage_path = storage_path
        self.on_flush = on_flush
        self.lock = threading.Lock()
        self.stop_event = threading.Event()
        self.thread = None
        self.data = self._load()
        self._last_flush = 0.0

    def _load(self):
        try:
            if os.path.exists(self.storage_path):
                with open(self.storage_path, "r", encoding="utf-8") as fh:
                    parsed = json.load(fh)
                    if isinstance(parsed, dict):
                        return parsed
        except Exception:
            pass
        return {}

    def _save(self):
        try:
            os.makedirs(os.path.dirname(self.storage_path), mode=0o700, exist_ok=True)
            tmp = f"{self.storage_path}.tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(self.data, fh, separators=(",", ":"))
            os.chmod(tmp, 0o600)
            os.replace(tmp, self.storage_path)
        except Exception:
            pass

    def _ensure_day(self, date_str):
        bucket = self.data.get(date_str)
        if not isinstance(bucket, dict):
            bucket = {
                "date": date_str,
                "totalSeconds": 0,
                "apps": {},
                "hourly": [0] * 24,
            }
            self.data[date_str] = bucket
        if not isinstance(bucket.get("apps"), dict):
            bucket["apps"] = {}
        if not isinstance(bucket.get("hourly"), list) or len(bucket["hourly"]) != 24:
            bucket["hourly"] = [0] * 24
        return bucket

    def get_today_snapshot(self):
        date_str = datetime.now().strftime("%Y-%m-%d")
        with self.lock:
            bucket = self._ensure_day(date_str)
            return {
                "id": date_str,
                "date": date_str,
                "totalSeconds": int(bucket.get("totalSeconds", 0)),
                "apps": dict(bucket.get("apps", {})),
                "hourly": [int(x) for x in bucket.get("hourly", [0] * 24)],
                "updatedAt": datetime.utcnow().isoformat() + "Z",
            }

    def get_recent_snapshots(self, days=14):
        with self.lock:
            keys = sorted(self.data.keys())[-days:]
            out = []
            for k in keys:
                b = self.data.get(k)
                if not isinstance(b, dict):
                    continue
                out.append({
                    "id": k,
                    "date": k,
                    "totalSeconds": int(b.get("totalSeconds", 0)),
                    "apps": dict(b.get("apps", {})),
                    "hourly": [int(x) for x in b.get("hourly", [0] * 24)],
                    "updatedAt": datetime.utcnow().isoformat() + "Z",
                })
            return out

    def _tick(self):
        app_name = get_active_app_name()
        if not app_name:
            return
        now = datetime.now()
        date_str = now.strftime("%Y-%m-%d")
        hour = now.hour
        with self.lock:
            bucket = self._ensure_day(date_str)
            bucket["totalSeconds"] = int(bucket.get("totalSeconds", 0)) + POLL_SECONDS
            bucket["apps"][app_name] = int(bucket["apps"].get(app_name, 0)) + POLL_SECONDS
            bucket["hourly"][hour] = int(bucket["hourly"][hour]) + POLL_SECONDS
            self._save()

    def _loop(self):
        while not self.stop_event.wait(POLL_SECONDS):
            self._tick()
            now_mono = time.monotonic()
            if self.on_flush and (now_mono - self._last_flush >= 30.0):
                self._last_flush = now_mono
                try:
                    self.on_flush(self.get_today_snapshot())
                except Exception:
                    pass

    def start(self):
        if self.thread and self.thread.is_alive():
            return
        self.stop_event.clear()
        self.thread = threading.Thread(target=self._loop, daemon=True)
        self.thread.start()

    def stop(self):
        self.stop_event.set()
        with self.lock:
            self._save()
