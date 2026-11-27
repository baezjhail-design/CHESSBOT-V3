# Chessbot V3 — entrega local (no subida al repo)

Todo está dentro de esta carpeta:

- `ejecutables/chessbot-linux-x86_64/` — app de pantalla completa para Linux con el backend incluido: `./chessbot` (Node 20+; Stockfish opcional).
- `ejecutables/chessbot-windows-x64/` — mismo visor para Windows (sin backend: `url=` en `chessbot.ini` o modo demo).
- `ejecutables/dev-test/` — probar sin robot (simulador interno): `chessbot-devtest` (Linux) y `chessbot-devtest.exe` (Windows).
- `apps/web` frontend · `core` núcleo C++ · `services/api` API · `launcher` ejecutables · `scripts` empaquetado y voz.

Lee `ESTADO-BACKEND.md` (qué funciona y qué falta). Cerrar la app: botón «Cerrar» de la barra lateral (o Ctrl+Shift+Q).

## Modo online (opcional)
Tablero físico contra una persona en su navegador. 1) Monta `services/online` en un servidor (guía y Docker en `services/online/README.md`). 2) En el equipo del robot escribe la dirección en `~/.local/share/chessbot/online-url` (o `CHESSBOT_ONLINE_URL`). 3) En Jugar → modo **Online** → *Crear sala*: sale un código; el rival abre `https://tuservidor/play/CÓDIGO`.

## Hardware real (ESP32 por UART)
`chessbot-core --board-port /dev/ttyAMA1 --motor-port /dev/ttyAMA2` (movimiento = FluidNC por G-code; `--motor-proto chessbot` para firmware propio). Protocolo y supuestos a calibrar: `contracts/uart/protocol.md`. Calibración: `docs/CALIBRACION.md` y `contracts/hardware.example.json` (`--hw-config`). Probado solo con placas simuladas.

## Voz (automática la primera vez, con internet)

**No hay que instalar nada a mano.** Al abrir cualquiera de los ejecutables se comprueba y, si
falta, se descargan los modelos de voz de Piper (dos de calidad *high* y un modelo con
hablantes masculino y femenino) y el modelo de Vosk en segundo plano: la interfaz abre igual
y los maestros empiezan a hablar en cuanto termina. En las aperturas siguientes el
gestor lee su marcador (`~/.local/share/chessbot/.voces-listas.json`, o
`%LOCALAPPDATA%\ChessBot\voice` en Windows) y no vuelve a usar la red ni a instalar nada.

- Ejecutable Linux: `server/run.sh` lanza `voice/instalar-voces.py --serve`.
- Ejecutable Windows: **el `.exe` entregado ya está recompilado** con el pre-vuelo de voz y
  ejecuta `voice/instalar-voces.bat` antes de abrir la ventana. El de `dev-test/` es el mismo
  binario, así que también lo hace, aunque esté en modo demo. Los originales están respaldados
  en `launcher/dist/windows-x64/*.sin-voces.bak`. Para recompilar en Windows con MSYS2:
  `bash launcher/build-windows.sh` (detecta `C:\msys64\ucrt64` automáticamente).
- Desarrollo: `iniciar-web.bat` / `iniciar-web.sh` también lo lanzan, y el proxy de Vite
  reenvía `/tts` y `/stt` a los servicios locales.

Si no hay internet o falla la descarga, la app sigue funcionando con la voz del sistema y sin
botón de micrófono; se reintenta sola en la próxima apertura. Para desactivar solo la descarga:
`CHESSBOT_SKIP_VOICE_INSTALL=1`. Para consultar el estado sin tocar nada:
`python scripts/voice/instalar-voces.py --status`.

Instalación manual (opcional, Linux) y detalles del reconocimiento:
`ejecutables/chessbot-linux-x86_64/server/voice/instalar-piper.sh`,
`instalar-vosk.sh` y `scripts/stt/README.md`.

Raspberry Pi 5 (aarch64): en la Pi, `scripts/package-backend.sh` y `launcher/build-linux.sh`, luego `launcher/package.sh apps/web/dist --server-dir dist/server --out ejecutables`.
Dependencias Linux del visor: `libgtk-3-0 libwebkit2gtk-4.1-0`.
