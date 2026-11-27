# Calibración del hardware (en banco)

Todo lo que sigue son **valores que no se pueden saber sin la máquina**; el software los lee de `--hw-config contracts/hardware.example.json` (copiar y editar, sin recompilar).

| Valor | Cómo se calibra |
|---|---|
| `squareMm` | Medir el lado real de una casilla (centro a centro). Mandar el imán a (7.5, 0.5) y comprobar que llega al centro de h1; corregir proporcionalmente. |
| `xOffsetSq` | Columnas de zona de captura a la izquierda del cero de máquina (2 con zonas de 2 columnas). Con HOME (`$H`), el imán debe quedar bajo el punto (0, 8) del tablero. |
| `travelFeed` / `carryFeed` | Subir `carryFeed` hasta que la pieza más pesada (rey) empiece a soltarse; dejar un 30 % por debajo. Ajustar también `acceleration_mm_per_sec2` en el YAML de FluidNC. |
| `magnetOn` / `magnetOff` | `M62 P0` / `M63 P0` si el driver del imán está en `digital0_pin`; si es PWM de intensidad, `M3 S…` / `M5`. |
| `settleMs` | Espera tras activar el imán antes de arrastrar: lo mínimo con el que la pieza ya queda pegada. |
| `warnTempC` / `stopTempC` | Aviso y pausa automática de la partida por temperatura (Pi y sensores). |

## Etiquetas 125 kHz → pieza
1. Colocar las 32 piezas en la posición inicial, todas las antenas leyendo.
2. Con el robot real arrancado y **sin partida en curso**: `POST /api/v1/hardware/calibrate-tags`.
3. Respuesta `{ "ok": true, "tags": 32 }` y se guarda `tags.json` en la carpeta de estado. Errores posibles: `CALIBRATION_MISSING_PIECES` (faltan piezas o una antena no lee), `CALIBRATION_DUPLICATE_TAG` (dos piezas con la misma etiqueta), `CALIBRATION_WRONG_POSITION`, `CALIBRATION_PIECES_OUTSIDE` (hay piezas en zonas de captura).
4. Si se cambia una pieza o etiqueta, repetir.

## Medir el tiempo de detección (meta < 2 s)
`GET /api/v1/hardware` devuelve `detectionMs` (= barrido completo + edad del cambio, medido por la ESP32-T). Con 96 antenas: `scanMs` ≈ 96 × tiempo de lectura de una antena. Con 5 ms/antena son ~0,5 s por barrido, ~1 s hasta confirmar (2 barridos) y ~2 s con el imán activo (4 barridos). Si Diagnóstico marca el sensor «degradado», el retardo superó los 2 s: acortar el tiempo de lectura por antena o añadir un segundo ESP32-T para repartir los multiplexores.

## Interferencia del electroimán
El firmware pide el doble de barridos iguales mientras el imán está activo. Hay que **medir** con la placa real si hace falta más (ferritas `DET-12`, distancia, apantallado); eso no se puede resolver por software.

## Parada de emergencia y temperatura
- Botón físico → entrada `ESTOP_IN` de la ESP32-T (`TELEMETRY`) y, si está cableado a FluidNC, alarma `ALARM`; en ambos casos el núcleo corta el movimiento y la pantalla pide recuperación (`EMERGENCY_STOP_ACTIVE`).
- Temperaturas: 3 NTC en la ESP32-T + la propia Pi. A `warnTempC` aviso (`OVERHEAT_WARNING`); a `stopTempC` partida en pausa (`OVERHEAT`).
