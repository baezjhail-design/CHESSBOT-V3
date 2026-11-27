# ChessBot launcher

Ejecutable de escritorio que muestra la interfaz de ChessBot en una ventana nativa a pantalla
completa y sin bordes, con un webview del sistema (WebKit2GTK en Linux, WebView2 de Edge en
Windows). No abre el navegador ni una terminal. Pensado para la Raspberry Pi 5 (kiosco) y para
Windows.

Hay dos productos, compilados desde el mismo código:

| Carpeta | Ejecutable | Qué hace |
|---|---|---|
| `chessbot-linux-<arch>/`, `chessbot-windows-x64/` | `chessbot` / `chessbot.exe` | **Principal.** Modo real: habla con el backend/robot. |
| `dev-test/` | `chessbot-devtest` / `chessbot-devtest.exe` | **Prueba sin robot.** Simulador interno, no usa red ni backend. |

## Modos

* **Real (por defecto).** Sin `chessbot.ini` y sin argumentos se muestra `http://127.0.0.1:3000`.
  Si junto al binario existe `server/run.sh` (Linux) o `server\run.bat` (Windows) y la URL es local,
  se arranca ese script como hijo (en su propio grupo de procesos / trabajo de Windows), se espera
  a que `<url>/api/v1/status` responda (máx. 30 s, con pantalla "Iniciando ChessBot…") y se navega.
  Al cerrar la ventana se mata al hijo y a todo su grupo. Si el hijo muere antes, se muestra su
  registro en pantalla.
* **Real contra otra máquina.** `--url http://tablero.local:3000` (o `CHESSBOT_URL`). Si no responde,
  aparece "No se encontró el tablero" y reintenta cada 3 s. Si la carga falla más tarde, vuelve a
  esa pantalla.
* **Real con servidor propio.** `--url http://127.0.0.1:3000 --server "node server.js --port 3000"`.
* **Demo.** `--demo` o `mode=demo` en el ini: sirve `ui/` en `127.0.0.1` (puerto libre, solo GET/HEAD)
  e inyecta `window.__CHESSBOT_SOURCE__='demo'`. En los modos reales se inyecta `'real'`.

## Voz (Piper y Vosk)

Al abrir el ejecutable se comprueba si las voces están instaladas y, si faltan, se descargan en
segundo plano: la ventana no espera. El gestor es `voice/instalar-voces.py` (`scripts/voice/`),
que además deja corriendo Piper (5002) y Vosk (5003).

* **Linux:** `server/run.sh` lo lanza con `--serve`, como hijo del backend; al cerrar la ventana
  se apaga todo el árbol de procesos.
* **Windows:** el launcher ejecuta `voice/instalar-voces.bat` antes de crear la ventana, porque
  este ejecutable no trae backend. `package.sh` copia esa carpeta a las tres entregas. **Los dos
  `.exe` entregados ya están recompilados con este pre-vuelo** (el principal y el de dev-test son
  el mismo binario); los anteriores se guardaron en `dist/windows-x64/*.sin-voces.bak`.
* **dev-test:** el pre-vuelo corre antes de decidir el modo, así que también instala las voces
  en modo demo. En Windows usa el `.bat`; en Linux, como no hay `server/run.sh`, lanza el `.py`
  directamente. El `StaticServer` del launcher (`src/net.hpp`) reenvía `/tts` y `/stt` a
  5002/5003 igual que hace Vite en desarrollo y la API en modo real; sin ese proxy la interfaz
  servida en modo demo recibía 404 en `/tts/health` y 405 en el POST `/tts` aunque Piper y
  Vosk estuvieran corriendo. Ahora las voces funcionan también en dev-test.
* **Linux principal:** lo hace `server/run.sh`; el pre-vuelo del launcher se omite a propósito
  para no abrir dos veces los puertos 5002 y 5003.

Un marcador en disco evita repetir la descarga en futuras aperturas.
`CHESSBOT_SKIP_VOICE_INSTALL=1` salta la descarga sin impedir que arranquen los servicios ya
instalados. Hacen falta Python 3 e internet solo la primera vez; si faltan, ChessBot abre igual
con la voz del sistema y sin botón de micrófono.

El gestor escribe **siempre** su progreso, incluso cuando el launcher lo llama en modo
silencioso: `voice.log` queda junto al `.exe` (lo fija `instalar-voces.bat` con
`CHESSBOT_VOICE_LOG`) y el launcher captura además stdout/stderr en
`%LOCALAPPDATA%\ChessBot\voice.log`. Si algo falla, esos dos archivos dicen en qué paso.
`python scripts/voice/instalar-voces.py --status` consulta el estado sin abrir red.

### Calidad de las voces y diálogos

El plantel son cinco maestros con personalidad propia, dos de ellos mujeres (Vera Menchik y
Judit Polgár), y Fischer deliberadamente cínico. Cada uno tiene su modelo: dos voces `high`
a 22 kHz, el modelo `es_ES-sharvard-medium` con hablantes M y F, y una voz masculina seca.
Se retiró `es_ES-carlfm-x_low` (16 kHz), que sonaba metálica. El servidor TTS conserva la
puntuación de cada frase, que es lo que da entonación natural, y la pantalla ya no fuerza la
velocidad de reproducción para simular tono (eso desplazaba el timbre). Los comentarios se
encolan: un diálogo **no se corta** al llegar otro, salvo que sea el remate de la partida,
una partida nueva o que apagues la voz. El reconocimiento de voz, por su parte, ya no devuelve
el micrófono a los altavoces (evita el acople), calibra el ruido ambiente y reintenta sin
gramática cuando una frase natural no encaja en el vocabulario cerrado.

### Si el Firewall bloquea las descargas (Windows)

Si en Ajustes → Sonido sigue apareciendo «no disponible» y `voice.log` muestra errores de
conexión, ejecuta **una sola vez** `permitir-firewall.bat`, que está junto al `.exe`. Se eleva
solo a administrador (UAC) y crea reglas de permitir en el Firewall de Windows para: la salida
HTTP/HTTPS (80/443, por donde bajan los modelos), el Python del entorno de voces, el propio
ejecutable y los puertos locales 5002/5003. Es idempotente: borra sus propias reglas antes de
recrearlas, así que se puede repetir sin acumular duplicados. Para deshacerlo, elimina las
reglas `ChessBotVoz-*` con `netsh` (el `.bat` imprime los comandos exactos al terminar).
Esto solo toca el Firewall de Windows: no afecta a firewalls de terceros ni a reglas de bloqueo
explícitas, que tienen prioridad sobre las de permitir.

## Configuración: `chessbot.ini`

Se lee de la carpeta del binario (o `--config FILE`). Precedencia: **línea de comandos > ini >
valores por defecto** (`CHESSBOT_URL` queda entre el ini y la línea de comandos). Claves:
`mode` (real|demo), `url`, `server`, `ui`, `health`, `fullscreen`, `hide_cursor`, `width`, `height`,
`devtools`, `gpu`, `log`. Claves desconocidas o valores inválidos se ignoran y se anotan en el log.
Plantillas en `packaging/chessbot.ini` y `packaging/chessbot-devtest.ini`.

## Opciones

```
--url URL            --server "CMD ARGS"   --no-server    --health RUTA
--demo | --mode demo|real                  --config FILE
--ui-dir DIR (--ui)  --windowed | --fullscreen   --width N --height N
--hide-cursor        --gpu    --devtools   --log FILE     --help  --version
```

Salir: **Ctrl+Shift+Q** (y SIGTERM/SIGINT en Linux). Solo corre un ejemplar a la vez.

## Kiosco

Sin menú contextual, sin zoom por teclado/rueda/gesto, sin herramientas de desarrollo (salvo
`--devtools`), sin ventanas nuevas; solo se puede navegar al origen inicial (lo demás se bloquea y
se anota en el log). Permisos (cámara, geolocalización, notificaciones) denegados; WebGL, WebRTC y
MediaStream desactivados; audio permitido sin gesto previo (WebKitGTK).

## Compilar

Linux (también en la propia Pi, tarda segundos; instala dependencias con apt si faltan):

```
launcher/build-linux.sh          # -> launcher/dist/linux-<arch>/chessbot  (ejecuta las pruebas)
```

Windows con MSYS2 (`C:\msys64\ucrt64`) o Linux con mingw-w64 (cross): el mismo script detecta
el entorno. En UCRT no se usa `-static` completo y se añade el PATH de MSYS2, porque sin él
`g++.exe` no encuentra `as`/`ld` y falla en silencio:

```
bash launcher/build-windows.sh   # -> launcher/dist/windows-x64/chessbot.exe
```

Empaquetar todo (necesita la interfaz compilada, p. ej. `apps/web/dist`):

```
launcher/package.sh apps/web/dist [--server-dir RUTA_BACKEND] [--out DIR]
```

Genera `chessbot-linux-<arch>/`, `chessbot-windows-x64/` y `dev-test/` (por defecto en
`/home/claude/launcher-out`). `--server-dir` copia el backend como `server/` (con `run.sh` y/o
`run.bat`). Pruebas sin pantalla: `ctest --test-dir launcher/build/linux`.
El workflow `.github/workflows/launcher.yml` compila Linux x86_64, Linux arm64 y Windows.

## Kiosco en la Raspberry Pi

1. Copia `chessbot-linux-aarch64/` a `~/` y compílalo allí con `build-linux.sh` si no tienes el binario arm64.
2. Autostart: copia `autostart/chessbot.desktop` a `~/.config/autostart/` y ajusta la ruta.
   Alternativa: `systemd/chessbot.service` en `~/.config/systemd/user/` y
   `systemctl --user enable --now chessbot.service`.
3. Pantalla táctil: `--hide-cursor` (o `hide_cursor=true`). Para salir con teclado: Ctrl+Shift+Q.
4. Menú de aplicaciones: `./install-desktop.sh`.

### Variables WEBKIT_* y `--gpu`

Por defecto (Linux) el launcher define, **solo si no están ya definidas**,
`WEBKIT_DISABLE_DMABUF_RENDERER=1` y `WEBKIT_DISABLE_COMPOSITING_MODE=1`, y pone la aceleración de
WebKit en "nunca". Es el remedio habitual contra la pantalla en blanco de WebKitGTK en la Pi, a costa
de renderizar por software (suficiente para esta interfaz). Con `--gpu` (o `gpu=true`) no se toca nada.

## Solución de problemas

* **Pantalla en blanco en la Pi:** comprueba que no usas `--gpu`; prueba
  `WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1 ./chessbot`; mira el log.
* **Log:** Linux `~/.local/state/chessbot/launcher.log`; Windows `%LOCALAPPDATA%\ChessBot\launcher.log`
  (se rota a `.1` al pasar de 1 MB). El log del servidor hijo está en `server.log` en la misma carpeta.
* **"Falta la interfaz":** no hay `ui/index.html` junto al binario; usa `--ui-dir`.
* **No arranca y no dice nada:** otro ejemplar ya está abierto (el log lo indica).
* **Windows sin ventana:** falta el runtime WebView2 (viene con Windows 10/11 actualizados).

## Límites honestos

* Compilado y probado en Linux x86_64 (Xvfb). **El `.exe` de Windows no se ha ejecutado** (solo
  compilado y comprobado con `file`/`objdump`); el bloqueo de navegación, el cierre del hijo (job
  object) y los ajustes de WebView2 son código sin probar en Windows.
* **aarch64 (Pi) no se pudo cross-compilar** desde el entorno de desarrollo (sin acceso a
  `ports.ubuntu.com`): compílalo en la Pi con `build-linux.sh` o con el workflow de CI.
* Con `--url https://…` el sondeo solo comprueba la conexión TCP; sin `--url` http no hay detección fina.
* Pellizcar para ampliar en pantalla táctil se limita con CSS (`touch-action`) y eventos de gesto;
  el motor puede conservar algún gesto.
* En Wayland la pantalla completa la hace el compositor; sin gestor de ventanas se ajusta el tamaño al monitor.
* Si el launcher muere con SIGKILL, el hijo recibe SIGTERM (no sus nietos).
* El soporte de ventanas Windows usa `main` ANSI: rutas con caracteres fuera de la página de códigos actual pueden fallar.
* `third_party/webview`: webview/webview (MIT) commit f244320 (0.12.0+58) y `WebView2.h` 1.0.664.37 (BSD,
  Microsoft), con `EventToken.h` sustituto propio para mingw. No se necesita el SDK de NuGet.
