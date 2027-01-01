#!/usr/bin/env python3
import json
import os
import signal
import subprocess
import sys
import urllib.parse

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
gi.require_version("WebKit2", "4.1")
gi.require_version("Notify", "0.7")
gi.require_version("AyatanaAppIndicator3", "0.1")

from gi.repository import AyatanaAppIndicator3, Gdk, GLib, Gtk, Notify, WebKit2

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from screentime_tracker import ScreenTimeTracker

APP_ID = "easy-there"
APP_NAME = "Easy There"
APP_URL = "https://easythere.dino.icu"
REPO_ROOT = os.path.dirname(SCRIPT_DIR)
ICON_PATH = os.path.join(REPO_ROOT, "favicon-512.png")
TRAY_ICON_PATH = os.path.join(REPO_ROOT, "favicon.png")
DATA_DIR = os.path.expanduser("~/.local/share/easy-there-desktop")
CACHE_DIR = os.path.expanduser("~/.cache/easy-there-desktop")
SCREENTIME_FILE = os.path.join(DATA_DIR, "screentime.json")
AUTOSTART_DIR = os.path.expanduser("~/.config/autostart")
AUTOSTART_FILE = os.path.join(AUTOSTART_DIR, f"{APP_ID}.desktop")
APPS_DIR = os.path.expanduser("~/.local/share/applications")
DESKTOP_FILE = os.path.join(APPS_DIR, f"{APP_ID}.desktop")

ALLOWED_HOSTS = {
    "easythere.dino.icu",
    "easy-there-7901.firebaseapp.com",
    "accounts.google.com",
    "accounts.youtube.com",
    "apis.google.com",
}

ALLOWED_SUFFIXES = (
    ".easythere.dino.icu",
    ".google.com",
    ".googleapis.com",
    ".gstatic.com",
    ".firebaseapp.com",
)


def ensure_private_dir(path):
    os.makedirs(path, mode=0o700, exist_ok=True)
    try:
        os.chmod(path, 0o700)
    except OSError:
        pass


def is_allowed_host(url):
    try:
        parsed = urllib.parse.urlparse(url)
    except Exception:
        return False
    if parsed.scheme not in ("https", "http"):
        return False
    host = (parsed.hostname or "").lower()
    if host in ALLOWED_HOSTS:
        return True
    return any(host.endswith(suffix) for suffix in ALLOWED_SUFFIXES)


def is_app_origin(url):
    try:
        parsed = urllib.parse.urlparse(url)
    except Exception:
        return False
    return parsed.scheme == "https" and (parsed.hostname or "").lower() == "easythere.dino.icu"


def desktop_entry_content(hidden):
    exec_path = os.path.abspath(__file__)
    args = f'python3 "{exec_path}"' + (" --hidden" if hidden else "")
    icon = ICON_PATH if os.path.exists(ICON_PATH) else "applications-internet"
    return (
        "[Desktop Entry]\n"
        "Type=Application\n"
        f"Name={APP_NAME}\n"
        "Comment=Tasks, Timetable, Projects, Notes, Calendar & AI\n"
        f"Exec={args}\n"
        f"Icon={icon}\n"
        "Terminal=false\n"
        "Categories=Office;Utility;\n"
        "StartupNotify=true\n"
        f"X-GNOME-Autostart-enabled={'true' if hidden else 'false'}\n"
    )


def set_autostart(enabled):
    if enabled:
        ensure_private_dir(AUTOSTART_DIR)
        with open(AUTOSTART_FILE, "w", encoding="utf-8") as fh:
            fh.write(desktop_entry_content(hidden=True))
        os.chmod(AUTOSTART_FILE, 0o600)
    else:
        if os.path.exists(AUTOSTART_FILE):
            os.remove(AUTOSTART_FILE)


def is_autostart_enabled():
    return os.path.exists(AUTOSTART_FILE)


def open_external(url):
    try:
        subprocess.Popen(
            ["xdg-open", url],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except Exception:
        pass


class EasyThereDesktop:
    def __init__(self, start_hidden=False):
        self.start_hidden = start_hidden
        self.quitting = False
        self.popup_windows = []
        self.active_notifications = {}

        ensure_private_dir(DATA_DIR)
        ensure_private_dir(CACHE_DIR)

        Notify.init(APP_NAME)

        self.data_manager = WebKit2.WebsiteDataManager(
            base_data_directory=DATA_DIR,
            base_cache_directory=CACHE_DIR,
        )
        self.web_context = WebKit2.WebContext.new_with_website_data_manager(
            self.data_manager
        )
        self.web_context.set_cache_model(WebKit2.CacheModel.WEB_BROWSER)

        cookie_mgr = self.data_manager.get_cookie_manager()
        cookie_path = os.path.join(DATA_DIR, "cookies.sqlite")
        cookie_mgr.set_persistent_storage(
            cookie_path, WebKit2.CookiePersistentStorage.SQLITE
        )
        cookie_mgr.set_accept_policy(WebKit2.CookieAcceptPolicy.ALWAYS)

        self.settings = WebKit2.Settings()
        self.settings.set_enable_javascript(True)
        self.settings.set_enable_html5_local_storage(True)
        self.settings.set_enable_html5_database(True)
        self.settings.set_enable_javascript_markup(True)
        self.settings.set_javascript_can_open_windows_automatically(True)
        self.settings.set_enable_webgl(False)
        self.settings.set_enable_developer_extras(False)
        self.settings.set_user_agent(
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36 EasyThereDesktop/1.0"
        )

        self.window = Gtk.Window(title=APP_NAME)
        self.window.set_default_size(1240, 820)
        self.window.set_position(Gtk.WindowPosition.CENTER)
        if os.path.exists(ICON_PATH):
            self.window.set_icon_from_file(ICON_PATH)

        bg = Gdk.RGBA(0.039, 0.039, 0.039, 1.0)
        css = Gtk.CssProvider()
        css.load_from_data(b"window { background-color: #0a0a0a; }")
        Gtk.StyleContext.add_provider_for_screen(
            Gdk.Screen.get_default(),
            css,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION,
        )

        self.content_manager = WebKit2.UserContentManager()
        self.content_manager.register_script_message_handler("screentimeInterval")
        self.content_manager.connect("script-message-received::screentimeInterval", self.on_interval_message)
        self.content_manager.register_script_message_handler("desktopNotify")
        self.content_manager.connect("script-message-received::desktopNotify", self.on_desktop_notify_message)

        self.webview = WebKit2.WebView(
            web_context=self.web_context,
            user_content_manager=self.content_manager,
        )
        self.webview.set_settings(self.settings)
        self.webview.set_background_color(bg)

        self.webview.connect("permission-request", self.on_permission_request)
        self.webview.connect("show-notification", self.on_show_notification)
        self.webview.connect("decide-policy", self.on_decide_policy)
        self.webview.connect("create", self.on_create_popup)
        self.webview.connect("web-process-terminated", self.on_web_process_terminated)

        self.window.add(self.webview)
        self.window.connect("delete-event", self.on_delete_event)
        self.window.connect("key-press-event", self.on_key_press)

        self.indicator = self.build_tray()
        self.tracker = ScreenTimeTracker(SCREENTIME_FILE, on_flush=self.push_screentime_to_web)
        self.webview.connect("load-changed", self.on_load_changed)
        self.webview.load_uri(APP_URL)
        self.tracker.start()

        if not self.start_hidden:
            self.window.show_all()

    def on_desktop_notify_message(self, _manager, js_result):
        try:
            raw = js_result.get_js_value().to_string()
            data = json.loads(raw)
            title = str(data.get("title") or APP_NAME)[:120]
            body = str(data.get("body") or "")[:300]
            self.send_native_notification(title, body)
        except Exception:
            pass

    def send_native_notification(self, title, body):
        icon = ICON_PATH if os.path.exists(ICON_PATH) else "dialog-information"
        existing = self.active_notifications.get(title)
        if existing is not None:
            try:
                existing.update(title, body, icon)
                existing.show()
                return
            except Exception:
                pass
        n = Notify.Notification.new(title, body, icon)
        n.set_urgency(Notify.Urgency.NORMAL)
        try:
            n.add_action("default", "Open", self.on_notification_clicked, None)
        except Exception:
            pass
        try:
            n.show()
            self.active_notifications[title] = n
        except Exception:
            pass

    def on_interval_message(self, _manager, js_result):
        try:
            val = js_result.get_js_value().to_int32()
            if hasattr(self, "tracker") and self.tracker:
                self.tracker.set_interval(val)
        except Exception:
            pass

    def push_screentime_to_web(self, day_doc):
        if not day_doc or self.quitting:
            return
        payload = json.dumps(day_doc)
        js = f"if (window.EasyThereScreenTimeBridge) {{ window.EasyThereScreenTimeBridge.ingestDay({payload}); }}"
        GLib.idle_add(self._run_js_safe, js)

    def _run_js_safe(self, js):
        if not self.quitting:
            try:
                self.webview.evaluate_javascript(js, -1, None, None, None, None, None)
            except Exception:
                pass
        return False

    def on_load_changed(self, _webview, load_event):
        if load_event == WebKit2.LoadEvent.FINISHED:
            for snap in self.tracker.get_recent_snapshots(days=7):
                self.push_screentime_to_web(snap)
            self._run_js_safe(
                "if (window.EasyThereScreenTime && window.EasyThereScreenTime.getInterval) { "
                "try { window.webkit.messageHandlers.screentimeInterval.postMessage(window.EasyThereScreenTime.getInterval()); } catch(e) {} }"
            )

    def on_web_process_terminated(self, _webview, reason):
        print(f"Web process terminated: {reason}", file=sys.stderr, flush=True)
        GLib.timeout_add(300, lambda: (self.webview.reload(), False)[1])

    def build_tray(self):
        icon = TRAY_ICON_PATH if os.path.exists(TRAY_ICON_PATH) else ICON_PATH
        indicator = AyatanaAppIndicator3.Indicator.new(
            APP_ID,
            icon if os.path.exists(icon) else "applications-internet",
            AyatanaAppIndicator3.IndicatorCategory.APPLICATION_STATUS,
        )
        indicator.set_status(AyatanaAppIndicator3.IndicatorStatus.ACTIVE)
        indicator.set_title(APP_NAME)

        menu = Gtk.Menu()

        open_item = Gtk.MenuItem(label="Open Easy There")
        open_item.connect("activate", self.show_window)
        menu.append(open_item)

        reload_item = Gtk.MenuItem(label="Reload")
        reload_item.connect("activate", lambda _w: self.webview.reload())
        menu.append(reload_item)

        menu.append(Gtk.SeparatorMenuItem())

        self.autostart_item = Gtk.CheckMenuItem(label="Start on Login")
        self.autostart_item.set_active(is_autostart_enabled())
        self.autostart_item.connect("toggled", self.on_toggle_autostart)
        menu.append(self.autostart_item)

        menu.append(Gtk.SeparatorMenuItem())

        quit_item = Gtk.MenuItem(label="Quit")
        quit_item.connect("activate", self.quit_app)
        menu.append(quit_item)

        menu.show_all()
        indicator.set_menu(menu)
        return indicator

    def on_toggle_autostart(self, widget):
        set_autostart(widget.get_active())

    def show_window(self, _widget=None):
        self.window.show_all()
        self.window.deiconify()
        self.window.present()

    def on_delete_event(self, _widget, _event):
        if self.quitting:
            return False
        self.window.hide()
        return True

    def on_key_press(self, _widget, event):
        ctrl = bool(event.state & Gdk.ModifierType.CONTROL_MASK)
        if ctrl and event.keyval == Gdk.KEY_q:
            self.quit_app()
            return True
        if ctrl and event.keyval == Gdk.KEY_r:
            self.webview.reload()
            return True
        if ctrl and event.keyval == Gdk.KEY_w:
            self.window.hide()
            return True
        return False

    def on_permission_request(self, _webview, request):
        if isinstance(request, WebKit2.NotificationPermissionRequest):
            uri = _webview.get_uri() or ""
            if is_app_origin(uri):
                request.allow()
            else:
                request.deny()
            return True
        request.deny()
        return True

    def on_show_notification(self, _webview, notification):
        title = notification.get_title() or APP_NAME
        body = notification.get_body() or ""
        self.send_native_notification(title, body)
        return True

    def on_notification_clicked(self, _notif, _action, _user_data):
        GLib.idle_add(self.show_window)

    def on_decide_policy(self, webview, decision, decision_type):
        if decision_type == WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
            action = decision.get_navigation_action()
            uri = action.get_request().get_uri()
            if uri and uri.startswith(("http://", "https://")) and not is_allowed_host(uri):
                decision.ignore()
                open_external(uri)
                return True
        return False

    def on_create_popup(self, _webview, navigation_action):
        request = navigation_action.get_request()
        uri = request.get_uri() if request else ""
        if uri and uri.startswith(("http://", "https://")) and not is_allowed_host(uri):
            open_external(uri)
            return None

        popup = Gtk.Window(title=APP_NAME)
        popup.set_default_size(520, 680)
        popup.set_position(Gtk.WindowPosition.CENTER_ON_PARENT)
        popup.set_transient_for(self.window)
        if os.path.exists(ICON_PATH):
            popup.set_icon_from_file(ICON_PATH)

        popup_view = WebKit2.WebView.new_with_related_view(_webview)
        popup.add(popup_view)
        popup_view.show()

        entry = (popup, popup_view)
        closed = {"done": False}

        def close_popup():
            if closed["done"]:
                return False
            closed["done"] = True
            if entry in self.popup_windows:
                self.popup_windows.remove(entry)
            popup.destroy()
            return False

        def on_ready(_view):
            popup.show_all()

        def on_close(_view):
            GLib.idle_add(close_popup)

        def on_destroy(_win):
            closed["done"] = True
            if entry in self.popup_windows:
                self.popup_windows.remove(entry)

        popup_view.connect("ready-to-show", on_ready)
        popup_view.connect("close", on_close)
        popup_view.connect("decide-policy", self.on_decide_policy)
        popup.connect("destroy", on_destroy)

        self.popup_windows.append(entry)
        popup.show_all()
        return popup_view

    def quit_app(self, _widget=None):
        self.quitting = True
        if hasattr(self, "tracker") and self.tracker:
            self.tracker.stop()
        for popup, _view in list(self.popup_windows):
            try:
                popup.destroy()
            except Exception:
                pass
        try:
            Notify.uninit()
        except Exception:
            pass
        Gtk.main_quit()


def main():
    start_hidden = "--hidden" in sys.argv
    app = EasyThereDesktop(start_hidden=start_hidden)
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGINT, app.quit_app)
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, app.quit_app)
    Gtk.main()


if __name__ == "__main__":
    main()
