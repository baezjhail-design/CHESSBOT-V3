# Enlace Raspberry Pi 5 ↔ ESP32 (UART)

Dos puertos serie independientes, 115200 8N1 por defecto (`--baud`). En la Pi 5 son UART del GPIO (`/dev/ttyAMA1`, `/dev/ttyAMA2`… tras activarlos con `dtoverlay=uart1/uart2` en `config.txt`) o USB (`/dev/ttyUSB0`). Niveles lógicos 3,3 V: no conectar a 5 V.

```
chessbot-core --board-port /dev/ttyAMA1 --motor-port /dev/ttyAMA2 [--motor-proto fluidnc|chessbot]
```
Sin puertos = simulador. Los dos puertos van juntos.

## Movimiento: ESP32-M con FluidNC (por defecto)
Texto Grbl, una línea por comando. El núcleo envía: `G90 G21 G94`, `G0/G1 X.. Y.. F..`, `M62 P0` / `M63 P0` (imán; configurable con `--magnet-on/--magnet-off`, p. ej. `M3 S1000`), `G4 P..`. Tiempo real: `?` (estado cada 100 ms en movimiento), `!` (retención) y `0x18` (reinicio) para parar.
- Ventana de 3 líneas en vuelo (búfer pequeño de FluidNC); el `ok` solo confirma que la línea entró.
- **Solo `<Idle…>` con todo enviado y confirmado cierra el movimiento** (`Completed`). `<Alarm>`/`ALARM:n` → `EMERGENCY_STOP_ACTIVE`. `error:n` → `MOTION_COMMAND_REJECTED` y se aborta.
- Coordenadas: la máquina tiene su cero en `x = -xOffset` (2 columnas de zona de captura), `y = HOME`. `X = (x + 2)·mm`, `Y = (8 − y)·mm`; `--square-mm` (50 por defecto). **Estos valores son supuestos hasta que Wilbert calibre el CoreXY**: ajustar `--square-mm`, el offset y los avances (`GcodeConfig`).
- Sin respuesta 3 s → `DEVICE_OFFLINE`. Tiempo máximo del tramo: 4 s por casilla + 8 s → `MOTION_TIMEOUT`.

## Movimiento: protocolo propio (`--motor-proto chessbot`)
Si el equipo programa un firmware propio en la ESP32-M. Tramas `0x7E | byte-stuffing(tipo, seq, payload, CRC16-CCITT) | 0x7E` (ver `core/include/chessbot/link/frame.h` y `messages.h`): `MOVE`(Pi→ESP, se reenvía 4 veces cada 300 ms sin ACK; el firmware ignora un id repetido), `ACK/NAK`, `PROGRESS`, `DONE`, `STOP`, `HELLO` (1/s).

## Sensado: ESP32-T (siempre protocolo propio)
`HELLO` rol `S` cada segundo (el Pi marca offline tras 3 s sin tramas y reconecta solo). `BOARD_STATE` (solo cuando algo cambia, o con `REQUEST_STATE`): `occupied u64` (bit i = casilla i, a1 = 0), `zoneLeft u16`, `zoneRight u16` (16 lectores por zona: 64 + 32 = 96), y opcional 64 bytes con la pieza de cada casilla (`0` vacía, `1..6` peón..rey, `+8` negras).
Además: `TAG_MAP` (0x22: n u8 | n×(antena u8 0..95, uid u32)) con el UID de la etiqueta de cada antena ocupada (la Pi lo traduce a pieza con `tags.json`); `TELEMETRY` (0x23: 3×i16 décimas de °C, -32768 = sin sensor | ventilador % | flags bit0 = parada de emergencia) cada segundo; y `BOARD_STATE` con flags bit1 = tiempos (`scanMs u16`, `ageMs u16`, tras las piezas). 
El firmware ESP32-T decide cómo barre los multiplexores 16:1 y qué etiquetas hay; el núcleo solo necesita ese resultado.

## Probar sin hardware
`core/include/chessbot/sim/fake_esp.h` trae ESP32-S, ESP32-M y FluidNC simulados sobre pty; `core/tests/test_uart.cpp` los usa.
