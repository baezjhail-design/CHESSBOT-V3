#!/usr/bin/env bash
# Compila chessbot.exe (Windows x64, subsistema GUI).
# Salida: launcher/dist/windows-x64/chessbot.exe
#
# Dos caminos, porque Omega trabaja en Windows y el CI se hace en Linux:
#   * Windows con MSYS2 (ucrt64): se usa el g++ nativo de mingw-w64. No se llama a apt-get.
#   * Linux: cross-compilación con x86_64-w64-mingw32-g++-posix (variante posix: necesaria
#     para std::thread). Si falta, se intenta instalar con apt.
# En UCRT no se puede usar `-static` a secas (libucrt es dinámico), pero SÍ hay que
# enlazar estáticamente libgcc, libstdc++ y winpthread: si no, el .exe queda colgado de
# libwinpthread-1.dll (runtime de std::thread/mutex) que no está en el PATH de Windows
# normal y dispara 0xc000007b al abrirlo desde el Explorador.
set -euo pipefail
cd "$(dirname "$0")"

if [ -x /c/msys64/ucrt64/bin/g++.exe ]; then
  # g++.exe busca as/ld/cc1plus y sus DLL en el PATH: sin esto falla en silencio en Git Bash.
  export PATH="/c/msys64/ucrt64/bin:$PATH"
  CXX=/c/msys64/ucrt64/bin/g++.exe
  WINDRES=/c/msys64/ucrt64/bin/windres.exe
  STRIP=/c/msys64/ucrt64/bin/strip.exe
  STATIC="-static-libgcc -static-libstdc++"
  echo "== compilando en Windows con MSYS2 (ucrt64) =="
else
  command -v x86_64-w64-mingw32-g++-posix >/dev/null || {
    echo "Instalando mingw-w64..."; sudo apt-get install -y mingw-w64; }
  CXX=x86_64-w64-mingw32-g++-posix
  WINDRES=x86_64-w64-mingw32-windres
  STRIP=x86_64-w64-mingw32-strip
  STATIC="-static -static-libgcc -static-libstdc++"
  echo "== cross-compilando desde Linux =="
fi

OUT=dist/windows-x64
mkdir -p "$OUT" build/win
# Icono incrustado (si windres falla, se compila sin icono)
OBJ=()
if (cd packaging && "$WINDRES" chessbot.rc -O coff -o ../build/win/icon.o) 2>/dev/null; then OBJ=(build/win/icon.o); fi
"$CXX" -std=c++17 -O2 -Wall -Wextra -DWIN32_LEAN_AND_MEAN -DNOMINMAX -D_WIN32_WINNT=0x0A00 -DWEBVIEW_STATIC \
  -Isrc -isystem third_party/webview -isystem third_party/webview/webview -isystem third_party/shim src/chessbot.cpp "${OBJ[@]}" -o "$OUT/chessbot.exe" \
  -mwindows $STATIC \
  -lws2_32 -lole32 -lshell32 -lshlwapi -luser32 -ladvapi32 -lversion -loleaut32 -lgdi32 -luuid \
  -Wl,-Bstatic -Wl,--start-group -lstdc++ -lpthread -Wl,--end-group -Wl,-Bdynamic
"$STRIP" "$OUT/chessbot.exe"
ls -la "$OUT/chessbot.exe"
