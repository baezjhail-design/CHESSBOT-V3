# Servidor online de ChessBot

Salas de partida entre dos jugadores. **El servidor manda** en reglas (chess.js), relojes y resultado; los clientes son:
- el **tablero físico**, a través de la API local (`services/api`, puente `online-bridge.ts`), y
- el **navegador** de cualquier persona, con la página incluida (`public/play.html`, en `/play/CÓDIGO`).

No hay cuentas: cada persona entra con un nombre; el servidor le da un token firmado (HMAC).

## Arrancar (local o VPS)
```
cd services/online && npm ci && npm run build
ONLINE_HOST=0.0.0.0 ONLINE_PORT=8090 DATA_DIR=./data SECRET=<32+ caracteres al azar> npm start
```
Con Docker: `docker compose -f services/online/compose.yaml up -d --build` (define `ONLINE_SECRET` en el entorno).
Pon **un proxy con TLS** delante (Caddy: `tuservidor.com { reverse_proxy 127.0.0.1:8090 }`) y `TRUST_PROXY=1`. Sin TLS los navegadores modernos no dejan abrir `wss://`.

Variables: `ONLINE_HOST`, `ONLINE_PORT` (8090), `DATA_DIR`, `PUBLIC_DIR`, `SECRET`, `WAITING_TTL_MS` (30 min), `IDLE_TTL_MS` (24 h), `MAX_ROOMS`, `TRUST_PROXY`.

## Conectar el tablero
En el equipo del robot: `CHESSBOT_ONLINE_URL=https://tuservidor.com` o un archivo `~/.local/share/chessbot/online-url` con esa línea. En la pantalla aparece el modo **Online** (solo con el robot real, no en demo): *Crear sala* (sale un código y un enlace) o *Unirme* con código.

## Protocolo
REST: `GET /api/health`, `POST /api/guest {name}` → `{token,id,name}`, `POST /api/rooms` (Bearer) `{color,minutes,incrementSeconds}` → `{code,hostColor}`, `GET /api/rooms/:code`.
WebSocket `/ws?room=CODE&token=T`: cliente→servidor `{t:'move',from,to,promotion?,ply?}`, `{t:'resign'}`, `{t:'hold',on}`, `{t:'ping'}`; servidor→cliente `{t:'state',state}`, `{t:'error',code}`, `{t:'pong'}`. `ply` hace idempotente el reenvío de una jugada (`STALE_MOVE` se ignora).
Cierres: 4000 error al entrar, 4001 reemplazada por otra conexión, 4002 sala caducada.

## Reglas de funcionamiento
- Abandono tras 90 s sin conexión. El anfitrión puede pausar su reloj (máx. 30 s) mientras el robot mueve la pieza del rival (`hold`).
- Límites: máx. 3 salas abiertas por jugador, límites por IP y por jugador.
- Persistencia en `DATA_DIR/rooms.json`; al reiniciar no se cobra el tiempo caído.
- Pruebas: `npm test` (19). El puente con el núcleo real: `services/api` → `CHESSBOT_CORE_BIN=… npx vitest run tests/online.test.ts`.
