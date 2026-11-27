# sensor-esp32 (ESP32-T) — lectura de las 96 antenas

Estado: **lógica portable probada en PC; pegamento de hardware sin validar.**
- `include/scanner.h` — barrido de 96 antenas (64 casillas + 2×16 zonas), antirrebote (2 barridos iguales; 4 con el imán activo), tiempo de barrido y edad del cambio. Probado en `core/tests/test_firmware.cpp`.
- `include/thermal.h` — curva del ventilador con histéresis y conversión de termistor NTC 10 k.
- `include/pins.h` — pines **de plantilla**: rellenar con la ficha de pines del equipo.
- `src/main.cpp` — ESP-IDF: UART con la Pi, HELLO 1/s, `BOARD_STATE`+`TAG_MAP` solo al cambiar, `TELEMETRY` 1/s (parada de emergencia por GPIO). **Pendiente (`TODO(hw)`)**: la lectura real del chip 125 kHz tras los multiplexores y los 3 ADC.

Protocolo: `contracts/uart/protocol.md`. Meta: cambio visible en la Pi en < 2 s → un barrido de 96 antenas debe durar < ~0,6 s (2 barridos de confirmación); la Pi muestra `scanMs + ageMs` en Diagnóstico y avisa si supera 2 s.
