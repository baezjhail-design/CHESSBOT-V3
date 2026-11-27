#!/usr/bin/env bash
# Arranca el núcleo y la API. El lanzador supervisa este proceso: al salir, se apaga todo.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
PORT="${CHESSBOT_PORT:-3000}"
STATE="${CHESSBOT_STATE_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/chessbot}"
SOCK="${XDG_RUNTIME_DIR:-/tmp}/chessbot-core-$PORT.sock"
mkdir -p "$STATE"
command -v node >/dev/null || { echo "[run] Falta Node.js 20 o superior (sudo apt install nodejs)"; exit 1; }
SF="${CHESSBOT_STOCKFISH:-$(command -v stockfish || true)}"; [ -z "$SF" ] && [ -x /usr/games/stockfish ] && SF=/usr/games/stockfish
[ -n "$SF" ] || echo "[run] Sin Stockfish: se usa el motor integrado (más débil). Instala con: sudo apt install stockfish"
"$HERE/bin/chessbot-core" --sim --socket "$SOCK" --state-dir "$STATE" ${SF:+--stockfish "$SF"} &
CORE=$!
# Voz: Piper (maestros hablan) y Vosk (órdenes por voz). Se comprueba en segundo plano para
# no retrasar el arranque: la primera apertura descarga los modelos, las siguientes no tocan
# red. Si Python o internet faltan, la pantalla cae a la voz del sistema y oculta el micrófono.
HOME_DIR="${CHESSBOT_HOME:-$HOME/.local/share/chessbot}"
VOICE=''
BOOT_PY="$(command -v python3 || command -v python || true)"
if [ -n "$BOOT_PY" ] && [ -f "$HERE/voice/instalar-voces.py" ]; then
  CHESSBOT_HOME="$HOME_DIR" CHESSBOT_VOICE_DIR="$HERE/voice" \
    "$BOOT_PY" "$HERE/voice/instalar-voces.py" --serve --quiet & VOICE=$!
  echo "[run] Voz: Piper y Vosk se comprueban en segundo plano (solo se descargan la primera vez)."
else
  echo "[run] Sin Python 3 o sin el gestor de voz: voz del sistema y sin micrófono."
fi
API=''
# Las señales solo se atienden entre comandos: por eso la API corre en segundo plano y el script espera con `wait`.
# $VOICE es el gestor de voz; al cerrar, él apaga a sus propios servidores hijos.
trap 'kill $CORE $API ${VOICE:+$VOICE} 2>/dev/null; wait 2>/dev/null; exit 0' EXIT INT TERM
for _ in $(seq 1 50); do [ -S "$SOCK" ] && break; sleep 0.1; done
# Modo online: la dirección del servidor de partidas va en CHESSBOT_ONLINE_URL o en el archivo $STATE/online-url (una línea).
if [ -z "${CHESSBOT_ONLINE_URL:-}" ] && [ -f "$STATE/online-url" ]; then CHESSBOT_ONLINE_URL="$(head -1 "$STATE/online-url" | tr -d '[:space:]')"; fi
export CHESSBOT_ONLINE_URL="${CHESSBOT_ONLINE_URL:-}"
CHESSBOT_SOCKET="$SOCK" CHESSBOT_PORT="$PORT" CHESSBOT_HOST="${CHESSBOT_HOST:-127.0.0.1}" \
  CHESSBOT_STATIC_DIR="${CHESSBOT_STATIC_DIR:-$HERE/../ui}" CHESSBOT_DATA_DIR="$HERE/data" \
  node "$HERE/api.mjs" &
API=$!
wait "$API"
