#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(dirname "$SCRIPT_DIR")"
APP_SCRIPT="$SCRIPT_DIR/easy_there_desktop.py"
ICON_PATH="$REPO_ROOT/favicon-512.png"

chmod +x "$APP_SCRIPT"

mkdir -p "$HOME/.local/share/applications" "$HOME/.config/autostart"
mkdir -p "$HOME/.local/share/easy-there-desktop" "$HOME/.cache/easy-there-desktop"
chmod 700 "$HOME/.local/share/easy-there-desktop" "$HOME/.cache/easy-there-desktop"

cat > "$HOME/.local/share/applications/easy-there.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Easy There
Comment=Tasks, Timetable, Projects, Notes, Calendar & AI
Exec=python3 "$APP_SCRIPT"
Icon=$ICON_PATH
Terminal=false
Categories=Office;Utility;
StartupNotify=true
EOF

cat > "$HOME/.config/autostart/easy-there.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Easy There
Comment=Tasks, Timetable, Projects, Notes, Calendar & AI
Exec=python3 "$APP_SCRIPT" --hidden
Icon=$ICON_PATH
Terminal=false
Categories=Office;Utility;
StartupNotify=false
X-GNOME-Autostart-enabled=true
EOF

chmod 600 "$HOME/.config/autostart/easy-there.desktop"

echo "Installed Easy There desktop app launcher and autostart entry."
echo "Run now with: python3 \"$APP_SCRIPT\""
