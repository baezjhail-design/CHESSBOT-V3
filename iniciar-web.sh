#!/usr/bin/env bash
# Arranca la pantalla web de ChessBot. Solo requiere Node.js (https://nodejs.org).
#
#   ./iniciar-web.sh              Desarrollo (recarga en caliente). Cómodo en un PC potente.
#   ./iniciar-web.sh --produccion Versión compilada: la que debe usarse en la Raspberry Pi.
#                                 Gasta una fracción de la memoria y el procesador del modo desarrollo.
#
# Variables opcionales: VITE_API_URL (dirección de la API), PORT (por defecto 5173).
set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT/apps/web"

if ! command -v node >/dev/null 2>&1; then
  echo "Falta Node.js. Instala la versión LTS desde https://nodejs.org y vuelve a ejecutar este script."
  exit 1
fi

MODE=dev
for arg in "$@"; do
  [ "$arg" = "--produccion" ] && MODE=prod
done

if [ ! -d node_modules ]; then
  echo "Primera vez: instalando dependencias (puede tardar un par de minutos)..."
  if [ "$MODE" = prod ] && [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
fi

# Voz: Piper y Vosk se instalan solos la primera vez, en segundo plano, para no retrasar la
# apertura de la pantalla. El gestor escribe un marcador y en las siguientes aperturas sale
# sin usar red. Si no hay Python o falla internet, la app sigue con la voz del sistema.
BOOT_PY="$(command -v python3 || command -v python || true)"
if [ -n "$BOOT_PY" ] && [ -f "$ROOT/scripts/voice/instalar-voces.py" ]; then
  CHESSBOT_VOICE_DIR="$ROOT/scripts" "$BOOT_PY" "$ROOT/scripts/voice/instalar-voces.py" --serve --quiet >/dev/null 2>&1 &
fi

PORT="${PORT:-5173}"
if [ "$MODE" = prod ]; then
  # Se recompila solo si el código cambió desde la última vez.
  if [ ! -d dist ] || [ -n "$(find src index.html package.json vite.config.ts -newer dist/index.html -print -quit 2>/dev/null)" ]; then
    echo "Compilando la interfaz (una sola vez, puede tardar en una Raspberry)..."
    NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=1024}" npx vite build
  fi
  echo "ChessBot en http://localhost:${PORT}  (Ctrl+C para detener)"
  exec npx vite preview --host 0.0.0.0 --port "$PORT" --strictPort
fi

echo "Abriendo ChessBot en http://localhost:${PORT}  (Ctrl+C para detener)"
exec npm run dev -- --open --port "$PORT"
