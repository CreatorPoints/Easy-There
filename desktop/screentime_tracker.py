import json
import os
import re
import subprocess
import threading
import time
from datetime import datetime

ALLOWED_INTERVALS = (1, 5, 10, 30, 60, 600)
DEFAULT_INTERVAL = 5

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


def normalize_window_title(raw_title, app_name):
    title = re.sub(r"\s+", " ", str(raw_title or "")).strip()
    if not title:
        return ""
    if app_name:
        suffix_pat = re.compile(rf"\s*[-–—]\s*{re.escape(app_name)}(\s*[-–—]\s*.*)?$", re.IGNORECASE)
        stripped = suffix_pat.sub("", title).strip()
        if stripped:
            title = stripped
    for suffix in (" - Google Chrome", " - Visual Studio Code", " - Mozilla Firefox", " - Chromium"):
        if title.endswith(suffix) and len(title) > len(suffix):
            title = title[: -len(suffix)].strip()
    return title[:120]


def get_active_window_info():
    try:
        root_out = subprocess.check_output(
            ["xprop", "-root", "_NET_ACTIVE_WINDOW"],
            stderr=subprocess.DEVNULL,
            timeout=2,
            text=True,
        )
        m = re.search(r"0x[0-9a-fA-F]+", root_out)
        if not m or m.group(0) == "0x0":
            return "", ""
        win_id = m.group(0)
        class_out = subprocess.check_output(
            ["xprop", "-id", win_id, "WM_CLASS"],
            stderr=subprocess.DEVNULL,
            timeout=2,
            text=True,
        )
        parts = re.findall(r'"([^"]+)"', class_out)
        if not parts:
            return "", ""
        app_name = normalize_app_name(parts[-1])
        title = ""
        try:
            name_out = subprocess.check_output(
                ["xprop", "-id", win_id, "_NET_WM_NAME", "WM_NAME"],
                stderr=subprocess.DEVNULL,
                timeout=2,
                text=True,
            )
            title_matches = re.findall(r'=\s*"((?:\\.|[^"\\])*)"', name_out)
            if title_matches:
                raw_title = title_matches[0].replace('\\"', '"').replace("\\\\", "\\")
                title = normalize_window_title(raw_title, app_name)
        except Exception:
            title = ""
        return app_name, title
    except Exception:
        return "", ""


def get_active_app_name():
    app_name, _title = get_active_window_info()
    return app_name


class ScreenTimeTracker:
    def __init__(self, storage_path, on_flush=None, interval_seconds=DEFAULT_INTERVAL):
        self.storage_path = storage_path
        self.on_flush = on_flush
        self.lock = threading.Lock()
        self.stop_event = threading.Event()
        self.wake_event = threading.Event()
        self.thread = None
        self.interval_seconds = interval_seconds if interval_seconds in ALLOWED_INTERVALS else DEFAULT_INTERVAL
        self.data = self._load()
        self._last_flush = 0.0
        self._dirty = False

    def set_interval(self, seconds):
        try:
            val = int(seconds)
        except Exception:
            return False
        if val not in ALLOWED_INTERVALS:
            return False
        with self.lock:
            self.interval_seconds = val
        self.wake_event.set()
        return True

    def get_interval(self):
        with self.lock:
            return self.interval_seconds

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
                "titles": {},
                "hourly": [0] * 24,
            }
            self.data[date_str] = bucket
        if not isinstance(bucket.get("apps"), dict):
            bucket["apps"] = {}
        if not isinstance(bucket.get("titles"), dict):
            bucket["titles"] = {}
        if not isinstance(bucket.get("hourly"), list) or len(bucket["hourly"]) != 24:
            bucket["hourly"] = [0] * 24
        return bucket

    def _trim_titles(self, titles_map):
        out = {}
        for app_name, inner in (titles_map or {}).items():
            if not isinstance(inner, dict):
                continue
            top = sorted(
                ((str(t)[:120], int(s)) for t, s in inner.items() if t and int(s) > 0),
                key=lambda kv: kv[1],
                reverse=True,
            )[:25]
            if top:
                out[str(app_name)[:60]] = dict(top)
        return out

    def get_today_snapshot(self):
        date_str = datetime.now().strftime("%Y-%m-%d")
        with self.lock:
            bucket = self._ensure_day(date_str)
            return {
                "id": date_str,
                "date": date_str,
                "totalSeconds": int(bucket.get("totalSeconds", 0)),
                "apps": dict(bucket.get("apps", {})),
                "titles": self._trim_titles(bucket.get("titles", {})),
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
                    "titles": self._trim_titles(b.get("titles", {})),
                    "hourly": [int(x) for x in b.get("hourly", [0] * 24)],
                    "updatedAt": datetime.utcnow().isoformat() + "Z",
                })
            return out

    def _tick(self, elapsed_seconds):
        app_name, win_title = get_active_window_info()
        if not app_name or elapsed_seconds <= 0:
            return
        now = datetime.now()
        date_str = now.strftime("%Y-%m-%d")
        hour = now.hour
        with self.lock:
            bucket = self._ensure_day(date_str)
            bucket["totalSeconds"] = int(bucket.get("totalSeconds", 0)) + elapsed_seconds
            bucket["apps"][app_name] = int(bucket["apps"].get(app_name, 0)) + elapsed_seconds
            if win_title:
                app_titles = bucket["titles"].get(app_name)
                if not isinstance(app_titles, dict):
                    app_titles = {}
                    bucket["titles"][app_name] = app_titles
                app_titles[win_title] = int(app_titles.get(win_title, 0)) + elapsed_seconds
            bucket["hourly"][hour] = int(bucket["hourly"][hour]) + elapsed_seconds
            self._dirty = True
            self._save()

    def _loop(self):
        last_poll = time.monotonic()
        while not self.stop_event.is_set():
            poll_step = 1 if self.get_interval() == 1 else min(self.get_interval(), 5)
            self.wake_event.wait(poll_step)
            self.wake_event.clear()
            if self.stop_event.is_set():
                break

            now_mono = time.monotonic()
            elapsed = max(1, int(round(now_mono - last_poll)))
            last_poll = now_mono
            self._tick(elapsed)

            interval = self.get_interval()
            if self.on_flush and self._dirty and (now_mono - self._last_flush >= interval):
                self._last_flush = now_mono
                with self.lock:
                    self._dirty = False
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
        self.wake_event.set()
        with self.lock:
            self._save()
