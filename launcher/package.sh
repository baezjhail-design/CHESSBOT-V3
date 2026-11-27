#!/usr/bin/env bash
# Arma las carpetas de entrega:
#   <out>/chessbot-linux-<arch>/   principal (modo real)   - una por arquitectura compilada
#   <out>/chessbot-windows-x64/    principal (modo real)
#   <out>/dev-test/                simulador sin robot (Linux + Windows)
# Uso: package.sh UI_DIR [--server-dir DIR] [--out DIR]
#   UI_DIR       carpeta compilada de la interfaz (apps/web/dist)
#   --server-dir copia ese backend como server/ en las carpetas de Linux (debe traer run.sh). El núcleo es POSIX:
#                en Windows el ejecutable se conecta a un backend remoto (url= en chessbot.ini) o usa el modo demo.
# Los binarios se toman de launcher/dist/ (build-linux.sh, build-windows.sh); si faltan, se intentan compilar.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
UI=""; SERVER=""; OUT="/home/claude/launcher-out"
while [ $# -gt 0 ]; do
  case "$1" in
    --server-dir) SERVER="$2"; shift 2;;
    --out) OUT="$2"; shift 2;;
    -h|--help) sed -n 2,11p "$0"; exit 0;;
    *) UI="$1"; shift;;
  esac
done
[ -f "$UI/index.html" ] || { echo "Falta UI_DIR con index.html (uso: package.sh UI_DIR)"; exit 2; }
[ -z "$SERVER" ] || [ -d "$SERVER" ] || { echo "--server-dir no existe: $SERVER"; exit 2; }
P="$HERE/packaging"
HOST=$(uname -m)
[ -x "$HERE/dist/linux-$HOST/chessbot" ] || "$HERE/build-linux.sh"
[ -f "$HERE/dist/windows-x64/chessbot.exe" ] || "$HERE/build-windows.sh" || echo "AVISO: sin build de Windows"

mkdir -p "$OUT"
copy_voice() {  # $1 = carpeta destino. Gestor de voz + servidores Python.
  # El launcher de Windows ejecuta instalar-voces.bat al abrir el ejecutable. Incluimos
  # los servidores y sus configuraciones para que la entrega sea autonoma. En Linux el
  # backend usa su propia copia en server/voice/ (scripts/package-backend.sh).
  # Esta funcion se llama en LAS TRES entregas: antes solo se llamaba desde copy_common,
  # que es exclusiva de Linux, y un re-empaquetado dejaba Windows/dev-test sin voice/.
  mkdir -p "$1/voice/tts" "$1/voice/stt"
  cp "$HERE/../scripts/voice/instalar-voces.py" "$HERE/../scripts/voice/instalar-voces.bat" "$1/voice/"
  cp "$HERE/../scripts/tts/piper_tts_server.py" "$HERE/../scripts/tts/voices.json" "$1/voice/tts/"
  cp "$HERE/../scripts/stt/stt_server.py" "$HERE/../scripts/stt/grammar.json" "$1/voice/stt/"
}
copy_common() {  # $1 = carpeta destino
  cp -r "$UI" "$1/ui"
  cp "$P/chessbot.png" "$1/"
  cp "$P/install-desktop.sh" "$1/"
  copy_voice "$1"
}
copy_server() {  # $1 = carpeta destino
  [ -z "$SERVER" ] && return 0
  rm -rf "$1/server"; cp -r "$SERVER" "$1/server"; chmod +x "$1/server/run.sh" 2>/dev/null || true
}

# --- principal Linux (una por arquitectura compilada) ---
for d in "$HERE"/dist/linux-*/; do
  [ -x "${d}chessbot" ] || continue
  arch=$(basename "$d"); arch=${arch#linux-}
  T="$OUT/chessbot-linux-$arch"; rm -rf "$T"; mkdir -p "$T"
  cp "${d}chessbot" "$T/chessbot"
  copy_common "$T"; copy_server "$T"
  cp "$P/chessbot.ini" "$T/chessbot.ini"
  cp "$P/chessbot.desktop" "$T/"
  cp -r "$P/autostart" "$P/systemd" "$T/"
  cp "$HERE/README.md" "$T/README.md"
done

# --- principal Windows ---
if [ -f "$HERE/dist/windows-x64/chessbot.exe" ]; then
  T="$OUT/chessbot-windows-x64"; rm -rf "$T"; mkdir -p "$T"
  cp "$HERE/dist/windows-x64/chessbot.exe" "$T/"
  cp -r "$UI" "$T/ui"
  copy_voice "$T"
  # Utilitario opcional: abre el Firewall de Windows para las descargas de modelos.
  # Se deja junto al .exe para que el usuario lo ejecute una sola vez si hace falta.
  cp "$HERE/../scripts/voice/permitir-firewall.bat" "$T/"
  cp "$P/chessbot.ini" "$T/chessbot.ini"
  cp "$HERE/README.md" "$T/README.md"
fi

# --- dev-test: simulador, sin robot ---
T="$OUT/dev-test"; rm -rf "$T"; mkdir -p "$T"
cp -r "$UI" "$T/ui"
copy_voice "$T"
cp "$HERE/../scripts/voice/permitir-firewall.bat" "$T/"
cp "$P/chessbot-devtest.ini" "$T/chessbot.ini"
cp "$P/dev-test-README.txt" "$T/README.txt"
cp "$P/chessbot.png" "$P/chessbot-devtest.desktop" "$P/install-desktop.sh" "$T/"
for d in "$HERE"/dist/linux-*/; do
  [ -x "${d}chessbot" ] || continue
  arch=$(basename "$d"); arch=${arch#linux-}
  if [ "$arch" = "x86_64" ]; then n=chessbot-devtest; else n="chessbot-devtest-$arch"; fi
  cp "${d}chessbot" "$T/$n"
done
[ -f "$HERE/dist/windows-x64/chessbot.exe" ] && cp "$HERE/dist/windows-x64/chessbot.exe" "$T/chessbot-devtest.exe"

echo "Entregables en $OUT:"; (cd "$OUT" && du -sh chessbot-linux-* chessbot-windows-x64 dev-test 2>/dev/null)
