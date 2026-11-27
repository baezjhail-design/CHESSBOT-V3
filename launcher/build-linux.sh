#!/usr/bin/env bash
# Compila chessbot en Linux (también en la propia Raspberry Pi; tarda unos segundos).
# Instala dependencias con apt si faltan, ejecuta las pruebas y copia a launcher/dist/linux-<arch>/.
set -euo pipefail
cd "$(dirname "$0")"
ARCH=$(uname -m)
need=()
command -v cmake >/dev/null || need+=(cmake)
command -v g++ >/dev/null || need+=(build-essential)
command -v pkg-config >/dev/null || need+=(pkg-config)
pkg-config --exists gtk+-3.0 2>/dev/null || need+=(libgtk-3-dev)
pkg-config --exists webkit2gtk-4.1 2>/dev/null || need+=(libwebkit2gtk-4.1-dev)
if [ ${#need[@]} -gt 0 ]; then
  echo "Instalando dependencias: ${need[*]}"
  sudo apt-get update && sudo apt-get install -y "${need[@]}"
fi
cmake -S . -B build/linux -DCMAKE_BUILD_TYPE=Release
cmake --build build/linux -j"$(nproc)"
ctest --test-dir build/linux --output-on-failure
mkdir -p "dist/linux-$ARCH"
cp build/linux/chessbot "dist/linux-$ARCH/chessbot"
strip "dist/linux-$ARCH/chessbot" 2>/dev/null || true
ls -la "dist/linux-$ARCH/chessbot"
