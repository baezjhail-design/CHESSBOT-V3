# apps/web — Pantalla del usuario

Frontend de ChessBot: React 19 + TypeScript estricto + Vite. Muestra el estado **confirmado** del tablero y envía solicitudes a la API. No decide si una jugada es válida, no habla con MQTT ni con las ESP32 (ver `softwarerules.md` §5.1).

## Arrancar (la forma fácil)

Solo necesitas [Node.js LTS](https://nodejs.org) instalado. Vite, React y el resto se instalan solos dentro del proyecto.

- **Windows:** doble clic en `iniciar-web.bat` (en la raíz del repo).
- **Mac / Linux:** `./iniciar-web.sh`
- **Terminal de VS Code:** `cd apps/web` y `npm start`.

La primera vez instala las dependencias y después abre el navegador en http://localhost:5173 con el simulador (no necesita backend ni hardware).

## Personalizar el aspecto

En **Ajustes > Aspecto**: color de acento (6 colores + selector libre), tema de la interfaz (Medianoche, Grafito, Bosque, Ciruela, Claro), estilo de piezas, tablero (6 temas), esquinas, tamaño del texto y animaciones. Se guarda en el navegador.

Para añadir un color o tema propio edita `src/styles/tokens.css` (bloques `[data-accent]`, `[data-ui]`, `[data-pieces]`, `[data-board]`) y registra la opción en `features/settings/SettingsScreen.tsx` y `state/prefs-store.ts`. Todo es solo CSS/preferencias: no toca la lógica ni la comunicación con la API.

## Arrancar a mano

```bash
cd apps/web
npm install
npm run dev        # http://localhost:5173
npm test           # las pruebas (lógica pura, voz, red lenta, CSS por pantalla, simulador)
npm run build      # comprueba tipos y genera dist/
```

Sin `VITE_API_URL` arranca en **modo simulador**: un sistema completo falso (validación, motor, imán, sensores, fallos) para desarrollar y hacer demostraciones sin hardware. Con `VITE_API_URL` apunta a la API real. Se cambia en Ajustes > Conexión.

## En una Raspberry Pi (o cualquier equipo modesto)

No uses el modo desarrollo en el robot: compila una vez y sirve los archivos ya listos.

```bash
VITE_API_URL=http://localhost:3000 ./iniciar-web.sh --produccion   # compila si hace falta y sirve en :5173
scripts/kiosco-linux.sh                                              # Chromium a pantalla completa
```

`scripts/chessbot-web.service` es una unidad de systemd para que arranque sola (con límite de memoria).
`VITE_API_URL` se fija al compilar: si cambias la dirección de la API, borra `dist/` para recompilar.

Qué se hizo para que pese poco (el aspecto no cambió):

- **El reloj se repinta solo él**, una vez por segundo (y por décimas en los últimos 10 s), no toda la pantalla cada 100 ms.
- **El tablero va por capas memoizadas**: mientras el imán se mueve solo se repinta lo que depende de él, no las 64 casillas ni los controles.
- **Los mensajes del WebSocket se agrupan por fotograma** y se descartan los que ya quedaron viejos (posiciones del imán repetidas, sensores iguales). Un snapshot o una lectura idénticos no repintan nada.
- **Carga diferida**: cada pantalla es su propio archivo; el simulador y `chess.js` solo se descargan en modo simulador (con el robot real no se bajan nunca).
- **Audio**: un único `AudioContext` con compresor, `latencyHint: 'playback'` y suspensión tras 6 s de silencio.
- **Portada** limitada a 30 imágenes por segundo.

## Con el backend y Stockfish

- Las **consultas** reintentan una vez ante un fallo de red y nunca usan la caché. Las **órdenes** (jugada, pausa…) esperan hasta 20 s y **no se reintentan solas**.
- Si una orden agota el tiempo, la interfaz **pregunta el estado real** antes de dar error: a Elo alto Stockfish puede tardar y la jugada pudo aplicarse igualmente.
- Si la partida lleva 8 s en `THINKING`/`EXECUTING_ROBOT_MOVE` sin noticias, consulta `GET /api/v1/game`. También al volver a mostrarse la pestaña o recuperar la red.
- Sin conexión, sigue reintentando cada 20 s en segundo plano (la Pi puede tardar más de un minuto en levantar la API). Reconexión con variación aleatoria.
- El catálogo se pide hasta conseguirlo, no una sola vez.

## Voz de los maestros

Cada maestro tiene un **avatar ilustrado** (un busto de persona dibujado en estilo plano, con rasgos propios; `components/MasterAvatar.tsx`) dentro de su escudo, que mueve la boca mientras habla, un **sello sonoro** propio sintetizado (`services/voice/motifs.ts`) y un **perfil de voz** (`profiles.ts`). La prosodia (`prosody.ts`) parte cada comentario en frases y varía tono, velocidad y pausas según los signos (`!`, `?`, `…`), el maestro y lo que pasó (captura, jaque, victoria, derrota, tablas). Saludan al empezar. Un maestro nuevo del catálogo recibe avatar, sello y voz propios calculados de su id, color y pieza. Son arquetipos originales, no retratos.

La voz usa **Piper** (síntesis neuronal local, sin internet) cuando su servidor está activo, y si no, la síntesis del navegador.

```bash
scripts/tts/instalar-piper.sh                 # instala Piper y descarga las voces de scripts/tts/voices.json
sudo cp scripts/chessbot-tts.service /etc/systemd/system/ && sudo systemctl enable --now chessbot-tts
```

El servidor (`scripts/tts/piper_tts_server.py`) mantiene los modelos en memoria, guarda en disco lo ya sintetizado y atiende una frase a la vez. El navegador lo alcanza por `/tts` (proxy de Vite hacia `TTS_URL`, por defecto `http://127.0.0.1:5002`; con `VITE_TTS_URL` se cambia). En producción conviene que la API sirva `/tts`, porque el navegador solo habla con la API. Ajustes muestra si Piper está disponible. Cada maestro usa la voz y el tono definidos en `voices.json`.

## Pantallas

| Ruta | Qué hace |
| --- | --- |
| `#/` Jugar | Portada con una partida de exhibición y configuración: modo, color, maestro, dificultad, tiempo, comentarios. |
| `#/partida` | Tablero con arrastrar/clic, relojes, estado del turno, jugadas, panel del maestro, pausa, girar, sensores, rendirse, detener robot, coronación, recuperación de errores. |
| `#/diagnostico` | Estado de dispositivos, rejilla de sensores contra posición esperada, herramientas y registro de eventos. |
| `#/ajustes` | Tema del tablero, sonido, voz, ayudas, origen de datos. |

## Estructura (softwarerules §4.1)

```
src/
  app/            composición, rutas, avisos de error
  components/     botones, diálogos, iconos, escudo y avatar de maestro
  features/
    board/        tablero SVG, piezas propias, seguimiento de piezas, geometría
    game/         portada/configuración, partida, estado, jugadas
    diagnostics/  dispositivos, sensores, registro
    settings/
  hooks/          reloj local
  services/
    api-client.ts HTTP (única puerta de salida), respuestas validadas con zod
    realtime.ts   WebSocket con reconexión limitada; pide snapshot al reconectar
    gateway.ts    interfaz UI <-> sistema (real o simulador)
    demo/         simulador (aquí, y solo aquí, vive chess.js)
  state/          zustand: partida y preferencias
  types/          esquemas zod = contratos
```

## Decisiones de diseño que importan

- **La UI no muestra nada como hecho sin confirmación.** Una jugada enviada se ve translúcida con un borde punteado hasta que llega el snapshot. La pieza que mueve el robot sigue al imán y solo "aterriza" al confirmarse.
- **Las reglas viven fuera.** Los destinos legales llegan en el snapshot (`legalTargets`); la UI no calcula jugadas.
- **Los datos de red son no confiables.** Cada respuesta y cada mensaje WebSocket se valida con zod; los inválidos se descartan. Un snapshot con revisión anterior se ignora.
- **Reconexión:** hasta 8 reintentos con espera creciente; después, estado "Sin conexión" con reintento manual. Al reabrir siempre se pide el estado actual.
- **Errores:** los códigos de §11 se traducen a "qué pasó + qué hacer" (`types/errors.ts`).
- **Identidad:** el imán de cobre como protagonista (anillo de cobre en cada pieza, recorrido por pasillos bajo el tablero), paleta azul medianoche + cobre, Big Shoulders Display + Hanken Grotesk. Juego de piezas y escudos de maestros propios, sin retratos ni activos de terceros.

## Pendiente con otros módulos

Ver `contracts/http/web-requirements.md`.
