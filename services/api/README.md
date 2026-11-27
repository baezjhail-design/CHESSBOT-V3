# services/api — API (Node 20 + TypeScript + Fastify)

Traduce entre la pantalla (HTTP + WebSocket, contratos de `apps/web/src/types`) y el núcleo (NDJSON por socket Unix, ver `contracts/ipc/core-api.md`).
No tiene reglas de ajedrez ni estado de partida: valida la forma de lo que entra, reenvía y publica lo que el núcleo dice.

Endpoints: `GET /api/v1/status|game|catalog|health`, `POST /api/v1/games|game/pause|resume|reset|resign|move|motion/stop|home|board/verify`, `WS /ws`.
Añade a lo del núcleo: dispositivo `api`, `game.commentary` (derivado de los snapshots), catálogo (`data/catalog.json`), y sirve la interfaz compilada
(`CHESSBOT_STATIC_DIR`) inyectando `window.__CHESSBOT_SOURCE__='real'`.

| Variable | Defecto | |
|---|---|---|
| `CHESSBOT_HOST` / `CHESSBOT_PORT` | `127.0.0.1` / `8080` | Para usarla desde otro equipo: `0.0.0.0` **y** `CHESSBOT_TOKEN` |
| `CHESSBOT_SOCKET` | `/tmp/chessbot-core.sock` | |
| `CHESSBOT_STATIC_DIR` | — | `apps/web/dist` |
| `CHESSBOT_CORS_ORIGINS` | — | Orígenes separados por coma |
| `CHESSBOT_TOKEN` | — | Si existe, los `POST` exigen `Authorization: Bearer` y el WS `?token=` (la pantalla actual no lo envía aún) |
| `CHESSBOT_DEV=1` | — | `POST /api/v1/dev/sim` para manipular el mundo simulado |

```bash
npm install && npm run typecheck
CHESSBOT_CORE_BIN=../../build/chessbot-core npm test    # extremo a extremo contra el núcleo real
npm run dev
```
Errores HTTP: `{code, message}`; `INVALID_MOVE`→422, `BOARD_STATE_MISMATCH`→409, núcleo caído→503 `DEVICE_OFFLINE`.
Límite de 20 órdenes/s por IP.
