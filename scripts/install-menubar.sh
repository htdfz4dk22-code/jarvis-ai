#!/usr/bin/env bash
# Compile le bouton JARVIS et l'installe au démarrage de session (barre des menus).
set -euo pipefail
cd "$(dirname "$0")/.."
PROJECT="$(pwd)"
mkdir -p macos ~/Applications

echo "== compilation"
swiftc -O macos/JarvisMenu.swift -o macos/JARVIS

echo "== installation"
cp macos/JARVIS ~/Applications/JARVIS-menubar
chmod +x ~/Applications/JARVIS-menubar

PLIST="$HOME/Library/LaunchAgents/com.jarvis.menubar.plist"
cat > "$PLIST" <<PLISTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.jarvis.menubar</string>
  <key>ProgramArguments</key>
  <array><string>$HOME/Applications/JARVIS-menubar</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>JARVIS_HOME</key><string>$PROJECT</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
</dict>
</plist>
PLISTEOF

launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"

echo "== démarré : un bouton JARVIS est maintenant dans la barre des menus (à droite)."
