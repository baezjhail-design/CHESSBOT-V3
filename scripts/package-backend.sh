#!/usr/bin/env bash
# Arma la carpeta `server/` que el lanzador ejecuta: núcleo C++ + API (un solo archivo) + datos.
# Uso: scripts/package-backend.sh [--out DIR]     (por defecto ./dist/server)
# Requiere: cmake, ninja o make, g++ >= 11, nlohmann-json3-dev, node >= 20 y npm (para empaquetar la API).
# Se compila para la arquitectura de esta máquina: ejecútalo en la Raspberry Pi para obtener el binario aarch64.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/dist/server"
while [ $# -gt 0 ]; do case "$1" in --out) OUT="$2"; shift 2;; *) echo "Uso: $0 [--out DIR]"; exit 2;; esac; done
BUILD="$(mktemp -d)"; trap 'rm -rf "$BUILD"' EXIT

echo "== núcleo C++ =="
GEN=(); command -v ninja >/dev/null && GEN=(-G Ninja)
cmake -S "$ROOT/core" -B "$BUILD" "${GEN[@]}" -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build "$BUILD" -j"$(nproc)" >/dev/null
"$BUILD/tests/core_tests" | tail -1

echo "== API =="
( cd "$ROOT/services/api" && { [ -d node_modules ] || npm ci --no-audit --no-fund; } && npm run bundle >/dev/null )

rm -rf "$OUT"; mkdir -p "$OUT/bin"
cp "$BUILD/chessbot-core" "$OUT/bin/"
cp "$ROOT/services/api/bundle/api.mjs" "$OUT/"
cp -r "$ROOT/services/api/data" "$OUT/data"
# Servicios de voz (Python): se arrancan solo si están instalados (scripts/tts/instalar-piper.sh y scripts/stt/instalar-vosk.sh).
mkdir -p "$OUT/voice/tts" "$OUT/voice/stt"
cp "$ROOT/scripts/tts/piper_tts_server.py" "$ROOT/scripts/tts/voices.json" "$OUT/voice/tts/"
cp "$ROOT/scripts/stt/stt_server.py" "$ROOT/scripts/stt/grammar.json" "$OUT/voice/stt/"
cp "$ROOT/scripts/tts/instalar-piper.sh" "$ROOT/scripts/stt/instalar-vosk.sh" "$OUT/voice/"
# Gestor de arranque: instala Piper/Vosk la primera vez y levanta los servicios. Los dos .sh
# anteriores siguen ahí para quien prefiera instalar a mano en Linux.
cp "$ROOT/scripts/voice/instalar-voces.py" "$OUT/voice/"
cat > "$OUT/run.sh" <<'RUN'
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
RUN
chmod +x "$OUT/run.sh" "$OUT/bin/chessbot-core"
echo "Listo: $OUT"; du -sh "$OUT"
