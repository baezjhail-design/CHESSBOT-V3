#!/usr/bin/env bash
# Instala Piper y las voces en español para los maestros de ChessBot (Raspberry Pi OS / Debian / Ubuntu).
# Es seguro ejecutarlo más de una vez: no repite lo que ya está.
#
#   scripts/tts/instalar-piper.sh
#
# Deja todo en ~/.local/share/chessbot (entorno de Python y voces). Necesita internet solo esta vez.
set -euo pipefail

BASE="${CHESSBOT_HOME:-$HOME/.local/share/chessbot}"
VENV="$BASE/venv"
VOICES="${PIPER_VOICES_DIR:-$BASE/voices}"
# Las voces que usa scripts/tts/voices.json: las dos de calidad "high" (22 kHz, más parámetros) y las medianas
# para los maestros que no lleven una "high". Se ha quitado es_ES-carlfm-x_low (16 kHz, suena metálico).
LIST=(es_MX-claude-high es_AR-daniela-high es_ES-sharvard-medium es_ES-davefx-medium es_MX-ald-medium)

command -v python3 >/dev/null || { echo "Falta python3 (sudo apt install python3 python3-venv)."; exit 1; }
python3 -c "import venv, ensurepip" 2>/dev/null || { echo "Falta python3-venv (sudo apt install python3-venv)."; exit 1; }

mkdir -p "$BASE" "$VOICES"
if [ ! -x "$VENV/bin/python" ]; then
  echo "Creando entorno de Python en $VENV ..."
  python3 -m venv "$VENV"
fi
if ! "$VENV/bin/python" -c "import piper" 2>/dev/null; then
  echo "Instalando Piper (puede tardar unos minutos en una Raspberry) ..."
  "$VENV/bin/pip" install --quiet --upgrade pip
  "$VENV/bin/pip" install --quiet piper-tts
fi

for v in "${LIST[@]}"; do
  if [ -f "$VOICES/$v.onnx" ] && [ -f "$VOICES/$v.onnx.json" ]; then
    echo "Voz $v: ya instalada."
  else
    echo "Descargando voz $v ..."
    "$VENV/bin/python" -m piper.download_voices --download-dir "$VOICES" "$v"
  fi
done

cat <<MSG

Listo. Para probarlo:
  $VENV/bin/python $(cd "$(dirname "$0")" && pwd)/piper_tts_server.py
  curl -s localhost:5002/tts/health

Para que arranque solo: scripts/chessbot-tts.service (instrucciones dentro).
MSG
