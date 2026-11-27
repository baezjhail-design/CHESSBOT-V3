# IPC núcleo ↔ API

Socket Unix (`CHESSBOT_SOCKET`, por defecto `/tmp/chessbot-core.sock`, permisos 0600). Un objeto JSON por línea (NDJSON).
La API es el único cliente previsto; el núcleo admite varios y difunde los eventos a todos.

## Cliente → núcleo
`{"id": 7, "cmd": "<orden>", "data": { ... }}` → respuesta `{"id": 7, "ok": true, "data": ...}` o `{"id": 7, "ok": false, "code": "INVALID_MOVE"}`.

| cmd | data | Respuesta |
|---|---|---|
| `newGame` | `NewGameRequest` (igual que `POST /games`) | `ok` |
| `pause`, `resume`, `reset`, `resign`, `stop`, `verify`, `home` | — | `ok` |
| `move` | `{from, to, promotion?}` | `ok` o `INVALID_MOVE` / `BOARD_STATE_MISMATCH` |
| `getGame` | — | `data`: `GameSnapshot` o `null` si no hay partida |
| `getSnapshot` | — | `data`: `GameSnapshot` (con partida o instantánea `IDLE`) |
| `getStatus` | — | `data`: `{core, phase, active, engine}` |
| `getDevices` | — | `data`: `DeviceStatus[]` (núcleo, sensores, motores, motor de ajedrez) |
| `sim` | `{action, square?}` | Solo simulador: `lift`/`drop` (persona mueve una pieza), `motionHang`/`motionFail`/`motionReject`, `sensorsOffline`/`Online`, `motorsOffline`/`Online` |

## Núcleo → clientes
- Al conectar: `{"hello": {"version": "0.1.0", "status": {...}}}`.
- Eventos: `{"event": {"type": "...", "data": ...}}` con los mismos tipos y formas que el WebSocket de la pantalla:
  `game.snapshot`, `motion.progress`, `sensors.observation`, `devices.status` (solo dispositivos del núcleo), `system.error`.
  La API añade `game.commentary` y el dispositivo `api`.

Los códigos de error son los de `softwarerules.md` §11. `INVALID_MOVE` se devuelve en la respuesta (la API lo traduce a HTTP 422);
no se difunde como `system.error`, para que la pantalla no muestre el aviso dos veces.

## Garantías
- Una orden no se da por ejecutada hasta que el robot confirma el paso **y** los sensores coinciden con la posición esperada
  (hasta 3 relecturas); si no, `RECOVERY_REQUIRED` + `BOARD_STATE_MISMATCH`.
- Un paso del robot que no termina en 30 s es `MOTION_TIMEOUT`; el robot se detiene y nadie sigue solo.
- La partida se guarda en `<state-dir>/game.json` (escritura atómica) tras cada jugada; al reiniciar el núcleo la partida vuelve **en pausa**
  y `resume` exige que el tablero coincida.

## Modo online (`mode: "online"`)
`newGame` con `mode:"online"`, `humanColor:"w"|"b"` (obligatorio) y `peerName`. No hay motor: tras la jugada local el núcleo espera `remoteMove`.
- `remoteMove {uci}`: el rival remoto jugó; el robot la ejecuta. Si llega antes de tiempo se encola. Jugada ilegal → `INVALID_MOVE` y `ONLINE_DESYNC`.
- `setClocks {w,b,running,held}`: el servidor manda los relojes (el núcleo no los corre ni da tiempo agotado). `running` puede ser `null`.
- `remoteEnd {winner,reason}`: resultado dado por el servidor (incluye `abandonment`).
- Eventos nuevos: `online.local-move {uci,ply}` (la persona movió en el tablero) y `online.hold {on}` (el robot empieza/termina de mover la pieza del rival).
- `pause` se rechaza; la partida online no se persiste. El snapshot trae `peer:{name}` y `opponent:null`.
