#!/bin/bash
set -euo pipefail
umask 077
export DISPLAY=:99
PASS=/data/vnc-password
[ -s "$PASS" ] || node -e 'process.stdout.write(require("crypto").randomBytes(6).toString("base64url"))' > "$PASS"
x11vnc -storepasswd "$(cat "$PASS")" /tmp/vncauth >/dev/null 2>&1

rm -f /tmp/.X99-lock /profile/Singleton*
Xvfb :99 -screen 0 1366x850x24 -nolisten tcp >/dev/null 2>&1 &
for _ in $(seq 50); do [ -S /tmp/.X11-unix/X99 ] && break; sleep 0.1; done
fluxbox >/dev/null 2>&1 &
x11vnc -display :99 -rfbauth /tmp/vncauth -localhost -forever -shared -noxdamage -quiet >/dev/null 2>&1 &
websockify --web /usr/share/novnc 6080 127.0.0.1:5900 >/dev/null 2>&1 &

node /app/idle.mjs &
(while node /app/agent.mjs; [ $? -ne 0 ]; do sleep 5; done) &

# Chromium normal; el puerto de depuración solo existe dentro del contenedor.
while true; do
  chromium --user-data-dir=/profile --no-first-run --no-default-browser-check --hide-crash-restore-bubble --lang=es-VE \
    --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 \
    --window-position=0,0 --window-size=1366,850 "$BANK_URL" >/dev/null 2>&1 || true
  sleep 2
done
