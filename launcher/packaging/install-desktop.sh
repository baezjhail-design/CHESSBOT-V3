#!/bin/sh
# Instala el lanzador (.desktop) de esta carpeta en el menú del usuario, con rutas absolutas.
set -e
D="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$HOME/.local/share/applications"
for f in "$D"/*.desktop; do
  [ -f "$f" ] || continue
  b=$(basename "$f")
  EXE=chessbot; case "$b" in *devtest*) EXE=chessbot-devtest;; esac
  sed -e "s|^Exec=.*|Exec=$D/$EXE|" -e "s|^Icon=.*|Icon=$D/chessbot.png|" -e "s|^Path=.*|Path=$D|" "$f" > "$HOME/.local/share/applications/$b"
  chmod +x "$HOME/.local/share/applications/$b"
  echo "Instalado: ~/.local/share/applications/$b"
done
