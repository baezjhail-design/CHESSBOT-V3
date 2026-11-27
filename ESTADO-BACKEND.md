# Estado del backend (entrega local, sin subir al repo)

**Funciona y está probado aquí**
- Núcleo C++20: reglas (perft), FSM, reloj, planificador, Stockfish/UCI + motor de reserva, simuladores, IPC, persistencia. 54 pruebas.
- API Fastify: 12 endpoints + WebSocket + puente online; 17 pruebas de extremo a extremo con el núcleo real, cada mensaje validado con los esquemas zod de la pantalla.
- Recorrido completo en navegador: pantalla real → API → núcleo → Stockfish → imán simulado con la animación de trazado.
- Entrada por voz: botón «Hablar» (jugadas y órdenes en español), gramática cerrada para Vosk.
- **Modo online** (tablero físico contra una persona en el navegador, o contra otro tablero): servidor de salas `services/online` (19 pruebas), puente en la API, modo «Online» en la pantalla, y página web para el rival (`/play/CÓDIGO`). Probado de extremo a extremo con dos navegadores. Guía: `services/online/README.md`.
- Lanzador de pantalla completa (Linux) arrancando el backend y apagándolo limpio.

**No hecho / no probado**
- Controladores UART reales y firmware ESP32 (sin hardware). El backend corre con tablero y robot **simulados**.
- Ejecutable de Windows: compilado, no ejecutado. No incluye backend (el núcleo es POSIX): úsalo con `url=` apuntando a la Pi, o en modo demo.
- Build aarch64 (Raspberry Pi 5): ejecuta `scripts/package-backend.sh` y `launcher/build-linux.sh` en la Pi (o el workflow `.github/workflows/launcher.yml`).
- Voz: Piper y Vosk quedan integrados **y se instalan solos al abrir el ejecutable** (`scripts/voice/instalar-voces.py`, idempotente por marcador, en segundo plano para no bloquear el arranque; enganchado en `server/run.sh`, en los scripts de inicio web y en el launcher). **Los dos `.exe` de Windows (principal y dev-test) se recompilaron aquí con MSYS2** y llevan el pre-vuelo dentro: se verificó que son PE válidos y que contienen la cadena `instalar-voces.bat`; los originales están en `launcher/dist/windows-x64/*.sin-voces.bak`. En Linux dev-test el pre-vuelo lanza el `.py` porque no hay `server/run.sh`. La API reenvía `/tts` y `/stt` y la pantalla vuelve a sondear hasta que los servicios aparecen. **Sigue sin probarse con audio real**: en este entorno HuggingFace y alphacephei están bloqueados, así que no se descargaron los modelos. Probado: sintaxis y `--status` del gestor, idempotencia (apertura posterior sin red/pip), candado anti-duplicados, arranque degradado sin servicios, parser de órdenes, grabación/PCM, servidores con reconocedor simulado y el botón «Hablar» con micrófono y reconocedor simulados. Instalación manual (Linux): `voice/instalar-piper.sh` y `voice/instalar-vosk.sh`.
- Maestros: se sustituyeron los ~42 textos repetidos por **532 frases originales** en `services/api/data/commentary.json` (saludos, apertura, capturas, jaques, chistes, cierres, duelos, espejos y 10 rivalidades a medida), con bolsa sin repetición por maestro y categoría. Robot vs robot ahora tiene **dos voces** (o el mismo maestro contra sí mismo), se presenta, se pica y se despide por parejas; el vestíbulo deja elegir al rival. Verificado con typecheck, 90 pruebas de la pantalla y 7 de la API.
- Modo online, límites conocidos: no probado en un VPS real con internet (solo en local: latencia, TLS y proxy sin medir); sin tablas por acuerdo; sin cuentas (invitados con nombre); si se reinicia el núcleo en plena partida online, esa partida no se recupera (la sala sigue en el servidor, pero el tablero empieza de cero y debes salir); dos tableros físicos a la vez: el puente lo permite (cada uno une su sala) pero solo se probó contra el navegador.
- `compose.yaml`/mosquitto no se tocaron (la arquitectura usa UART, no MQTT).

## Hardware real (UART)
Hecho y probado **solo contra placas simuladas** (62 pruebas del núcleo, 18 de la API):
- Controladores serie: sensores (96 antenas) y movimiento (FluidNC por G-code o protocolo propio). `--board-port/--motor-port`. Protocolo: `contracts/uart/protocol.md`.
- Registro de etiquetas 125 kHz → pieza (`tags.json`) con calibración desde la posición inicial: `POST /api/v1/hardware/calibrate-tags`.
- Telemetría de la ESP32-T: 3 temperaturas, ventilador, parada de emergencia. La Pi corta el movimiento con el botón de emergencia, avisa a `warnTempC` (60 °C) y pausa a `stopTempC` (75 °C), vigilando también su propia temperatura. `GET /api/v1/hardware`.
- Medición del retardo de detección (barrido + edad del cambio), visible en Diagnóstico; el sensor pasa a «degradado» si supera 2 s.
- Firmware ESP32-T: lógica portable probada en PC (`firmware/sensor-esp32/include`: barrido, antirrebote, curva del ventilador, NTC) y pegamento ESP-IDF (`src/main.cpp`).
- Plantilla de FluidNC (`firmware/motor-esp32/fluidnc-config.yaml`), calibración en JSON (`contracts/hardware.example.json`, `--hw-config`) y guía `docs/CALIBRACION.md`.

**Sin hacer / sin validar (necesita la placa):**
- La lectura real del chip 125 kHz tras los multiplexores y los ADC de los termistores (`TODO(hw)` en `main.cpp`); los pines de `pins.h` son de plantilla.
- El YAML de FluidNC y el firmware **no se compilaron ni cargaron en una ESP32**; la sintaxis de FluidNC debe revisarse con la versión instalada.
- Valores a calibrar en banco: casilla 50 mm, avances, aceleración, línea del imán, espera del imán, cero de máquina.
- Medir de verdad: tiempo de detección con 96 antenas, interferencia del electroimán, deriva de la lectura entre casillas vecinas.
- El enlace físico Pi↔ESP32 (cableado, niveles 3,3 V, `dtoverlay` de UART en la Pi 5) no se probó.
