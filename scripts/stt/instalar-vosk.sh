#!/usr/bin/env bash
# Instala el reconocimiento de voz local (Vosk + modelo pequeño en español) para ChessBot.
# Es seguro ejecutarlo más de una vez. Comparte el entorno de Python con Piper (scripts/tts/instalar-piper.sh).
# Necesita internet solo esta vez (~50 MB).
set -euo pipefail
BASE="${CHESSBOT_HOME:-$HOME/.local/share/chessbot}"
VENV="$BASE/venv"
MODEL_NAME="vosk-model-small-es-0.42"
MODEL_DIR="${VOSK_MODEL_DIR:-$BASE/vosk}"

command -v python3 >/dev/null || { echo "Falta python3 (sudo apt install python3 python3-venv)."; exit 1; }
python3 -c "import venv, ensurepip" 2>/dev/null || { echo "Falta python3-venv (sudo apt install python3-venv)."; exit 1; }
command -v unzip >/dev/null || { echo "Falta unzip (sudo apt install unzip)."; exit 1; }
mkdir -p "$BASE" "$MODEL_DIR"
[ -x "$VENV/bin/python" ] || python3 -m venv "$VENV"
if ! "$VENV/bin/python" -c "import vosk" 2>/dev/null; then
  echo "Instalando Vosk ..."
  "$VENV/bin/pip" install --quiet --upgrade pip
  "$VENV/bin/pip" install --quiet vosk
fi
if [ ! -d "$MODEL_DIR/$MODEL_NAME" ]; then
  echo "Descargando el modelo $MODEL_NAME ..."
  TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
  curl -fL --retry 3 -o "$TMP/m.zip" "https://alphacephei.com/vosk/models/$MODEL_NAME.zip"
  unzip -q "$TMP/m.zip" -d "$MODEL_DIR"
fi
echo
echo "Listo. Probar:  VOSK_MODEL=$MODEL_DIR/$MODEL_NAME $VENV/bin/python $(cd "$(dirname "$0")" && pwd)/stt_server.py"
echo "                curl -s localhost:5003/stt/health"
echo "Si el micrófono no responde en el ejecutable, revisa que el sistema lo detecte (arecord -l)."
