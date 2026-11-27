#!/usr/bin/env bash
# Abre ChessBot a pantalla completa en Linux (pensado para Raspberry Pi OS con Chromium).
# Uso: scripts/kiosco-linux.sh [url]     (por defecto http://localhost:5173)
#
# Cada opción tiene un motivo; ninguna cambia el aspecto de la interfaz:
#  --kiosk / --noerrdialogs ...  pantalla completa sin barras ni avisos
#  --enable-features=...         vídeo y gráficos por GPU cuando el sistema los ofrece
#  --disable-background-*        no gastar procesador en pestañas ocultas ni en servicios que aquí no sirven
#  --autoplay-policy             deja sonar la voz de los maestros sin esperar un clic
#  --js-flags                    limita la memoria de JavaScript: la interfaz usa poco, esto evita sorpresas
set -e
URL="${1:-http://localhost:5173}"

BROWSER=""
for candidate in chromium-browser chromium google-chrome; do
  if command -v "$candidate" >/dev/null 2>&1; then BROWSER="$candidate"; break; fi
done
if [ -z "$BROWSER" ]; then
  echo "No encuentro Chromium. En Raspberry Pi OS: sudo apt install chromium-browser (o chromium)."
  exit 1
fi

exec "$BROWSER" \
  --kiosk "$URL" \
  --noerrdialogs --disable-infobars --no-first-run --disable-session-crashed-bubble \
  --password-store=basic \
  --enable-features=VaapiVideoDecoder,CanvasOopRasterization \
  --ignore-gpu-blocklist \
  --disable-background-networking --disable-component-update --disable-sync --disable-translate \
  --disable-features=Translate,MediaRouter,OptimizationHints \
  --autoplay-policy=no-user-gesture-required \
  --js-flags="--max-old-space-size=256"
