# core — Núcleo C++20

Autoridad única sobre la partida: reglas, máquina de estados, reloj, planificación de rutas del imán y confirmación con sensores.
Un solo hilo (bucle de eventos propio, con modo de tiempo virtual para pruebas deterministas).

```
domain/          reglas completas de ajedrez (perft verificado), SAN, finales
ports/           IMotionDriver, IBoardSensor, IEngine (lo que el núcleo necesita del mundo)
motion/          planificador: rutas por pasillos, zonas de captura, enroque, al paso, regreso a casa
application/     GameController: FSM (IDLE…GAME_OVER), reloj, recuperación, persistencia
engine/          StockfishEngine (UCI por pipes) + BuiltinEngine (reserva, siempre disponible)
sim/             SimBoard y SimMotion: tablero y robot simulados
link/            trama UART (0x7E, relleno de bytes, CRC-16) — ver "Estado"
infrastructure/  Loop, IpcServer (NDJSON sobre socket Unix)
```

## Compilar y probar
```bash
sudo apt install cmake ninja-build g++ nlohmann-json3-dev stockfish
cmake -S core -B build -G Ninja && cmake --build build
./build/tests/core_tests          # 37 pruebas
./build/chessbot-core --sim --socket /tmp/chessbot-core.sock --stockfish /usr/games/stockfish
```
Opciones: `--socket`, `--state-dir`, `--stockfish`, `--speed` (casillas/s del robot simulado), `--think-ms`. Variables `CHESSBOT_SOCKET`, `CHESSBOT_STATE_DIR`, `CHESSBOT_STOCKFISH`.

## Estado (qué hay y qué falta)
Hecho y probado: reglas, FSM, planificador, simuladores, Stockfish/UCI, IPC, persistencia, trama UART con CRC.
**Falta** (necesita hardware): los controladores reales `UartMotion` (FluidNC/ESP32-M) y `UartBoard` (ESP32-T con 96 lectores NFC) que
implementan `IMotionDriver`/`IBoardSensor` sobre `link::Frame`; el firmware de las ESP32. Hasta entonces el núcleo corre con `--sim`.
Pregunta abierta de hardware: en una promoción, qué pieza física queda en la casilla (el núcleo asume que el peón llega y la persona lo cambia).
