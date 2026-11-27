# Contrato HTTP y WebSocket: puzzles

Versión 1. Todo es **aditivo**: ninguna ruta, código de error ni evento existente cambia.
Convenciones: prefijo `/api/v1`; errores `{ "code", "message" }`; límite de 20 órdenes POST por segundo y por IP;
token opcional (`Authorization: Bearer <token>`, exigido solo en POST).

**Garantía de seguridad:** ninguna respuesta ni evento durante una partida incluye la solución (`moves`, `accepts`),
los temas tácticos ni las posiciones de inicio o fin. Los nombres de los patrones solo aparecen en `result`, al terminar.

**Disponibilidad:** si falta o no es válido el catálogo, la API arranca igual y todas las rutas de puzzles responden
`503 PUZZLES_UNAVAILABLE` (el mensaje no revela rutas ni detalles internos).

## Tipos

### Modo de sesión (`mode`)
| Valor | Descripción |
| :--- | :--- |
| `campaign` | Nivel de la campaña (`world`, `level`). Guarda progreso y desbloquea el siguiente. |
| `rated` | Clásico. Puzzle dentro de `Elo ± 100`. Actualiza el Elo del jugador. |
| `quick` | Setup Rápido. ≤ 6 piezas, el más cercano a la disposición física actual. |
| `timed` | Caza de Errores. 18 s de reloj; al agotarse, el robot ejecuta la solución. |

### Fase (`phase`)
`IDLE`, `SETUP`, `OPPONENT_MOVE`, `USER_TURN`, `VALIDATING`, `REVERTING`, `COMPLETED`, `FAILED_HARDWARE`.

### Resultado (`result`, solo en `COMPLETED`)
| Campo | Tipo | Notas |
| :--- | :--- | :--- |
| `mode` | string | Modo de la sesión. |
| `outcome` | `"solved"` \| `"timeout"` | `timeout` solo en `timed`. |
| `stars` | 0–3 | `timeout` = 0. Con errores = 1. Sin errores: 3 − pistas (mínimo 1). |
| `timeMs` | integer | Tiempo en turno del usuario (no cuenta preparación ni devolución de pieza). |
| `errors`, `hintsUsed` | integer | |
| `patterns` | string[] | Nombres en español de los patrones tácticos. |
| `tip` | string \| null | Solo en el nivel 10 de campaña. |
| `improved`, `newBest` | boolean | Solo campaña (no empeoran nunca el registro). |
| `unlocked` | `{world, level}` \| null | Solo campaña. |
| `persisted` | boolean | `false` si no se pudo escribir el archivo de progreso. |
| `elo` | `{before, after}` \| null | Solo `rated`. |

### Instantánea de sesión (`session`)
`mode`, `puzzleId`, `world`, `level`, `kind` (`normal` \| `mini-boss` \| `boss`, solo campaña), `userColor` (`w`/`b`),
`userMoves`, `step`, `errors`, `hintsUsed`, `hintsAllowed`, `board: {placement, lastMove}`, `failure`, `result`,
`timeLeftMs` (solo `timed`, `null` en el resto).

`placement` es el primer campo de una FEN (disposición de piezas), y es lo que el tablero **confirmó**, no lo esperado.

## REST

| Método | Ruta | Respuesta | Errores |
| :--- | :--- | :--- | :--- |
| GET | `/api/v1/puzzles/worlds` | Mundos con estrellas (`X / 90`), desbloqueo y niveles disponibles. | 503 |
| GET | `/api/v1/puzzles/worlds/:id` | 30 niveles: `kind`, `available`, `unlocked`, `stars`, `bestTimeMs`. | 404 `WORLD_NOT_FOUND` |
| GET | `/api/v1/puzzles/progress` | Estrellas, registro por nivel, `warning`, `saveError`. | 503 |
| GET | `/api/v1/puzzles/player` | `{elo, games, initialElo}`. | 503 |
| GET | `/api/v1/puzzles/session` | Instantánea (`phase` = `IDLE` si no hay sesión). | 503 |
| POST | `/api/v1/puzzles/session` | Instantánea. Cuerpo: `{mode:"campaign",world,level}` \| `{mode:"rated"}` \| `{mode:"quick"}` \| `{mode:"timed"}`. | 400 `INVALID_REQUEST`, 403 `LEVEL_LOCKED`, 404 `LEVEL_NOT_FOUND` / `NO_PUZZLE_AVAILABLE`, 409 `SESSION_ACTIVE`, 503 |
| POST | `/api/v1/puzzles/session/move` | `{ok:true}`. Cuerpo: `{from, to, promotion?}`. La validación llega por evento. | 400 `INVALID_MOVE`, 404 `NO_SESSION`, 409 `NOT_USER_TURN`, 422 `INVALID_MOVE` / `PROMOTION_REQUIRED`, 503 `BOARD_UNAVAILABLE` |
| POST | `/api/v1/puzzles/session/hint` | `{level:1, text}` o `{level:2, text, square}`. | 404 `NO_SESSION`, 409 `NOT_USER_TURN` / `HINTS_DISABLED` / `NO_MORE_HINTS` |
| POST | `/api/v1/puzzles/session/abort` | Instantánea en `IDLE`. Si el robot se movía, el tablero queda sin estado conocido. | — |

## WebSocket (`/ws`)

Mensajes `{ "type", "data" }` por el canal existente. Un cliente que se conecta con una sesión activa recibe
`puzzle.state` además del estado de la partida normal.

| Evento | `data` | Cuándo |
| :--- | :--- | :--- |
| `puzzle.state` | Instantánea completa | Cada cambio de fase o de tablero. |
| `puzzle.wrong-move` | `{uci, errors}` | Jugada fuera de la solución. |
| `puzzle.hint` | `{level, text, square?}` | Al pedir una pista. |
| `puzzle.completed` | `result` | Al terminar (resuelto o agotado el tiempo). |
| `puzzle.failed` | `{code}` | Avería del tablero. La sesión queda en `FAILED_HARDWARE`. |
| `puzzle.ignored-move` | `{uci, phase}` | Jugada física fuera de turno; no cambia el estado. |

Los códigos de `failed` son los del puerto del tablero: `MOTION_TIMEOUT`, `MOTION_FAILED`, `DEVICE_OFFLINE`,
`BOARD_STATE_MISMATCH`, `BOARD_NOT_READY`, `CANCELLED`.

## Reglas de cada modo

- **Estrellas de campaña:** 3 sin errores ni pistas; 2 con una pista; 1 con dos pistas o cualquier error.
- **Pistas:** dos por jugada. La 1 es conceptual; la 2 indica la casilla de origen. El nivel 20 no admite pistas.
- **Clásico:** Elo inicial 1200. Puntuación 1 / 0,5 / 0 (sin errores ni pistas / con pistas / con error).
  K = 40 durante las primeras 20 partidas, después 20. Fórmula Elo estándar, mínimo 100.
- **Setup Rápido:** elige el puzzle de ≤ 6 piezas con menor distancia física desde el tablero confirmado.
- **Caza de Errores:** el reloj corre solo en `USER_TURN`. Un error no lo reinicia. Al agotarse, el robot juega la
  solución completa y la sesión termina en `COMPLETED` con `outcome: "timeout"`, sin estrellas ni progreso.
- Los modos libres **no modifican el progreso de campaña**, salvo el Elo en Clásico.
