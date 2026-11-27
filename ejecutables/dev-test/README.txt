ChessBot - versión de prueba (sin robot)
=========================================

Qué hace
  Abre la interfaz de ChessBot con el SIMULADOR interno. NO habla con el robot ni con
  ningún backend: la partida no usa la red, solo un servidor local en 127.0.0.1 con ui/.
  Aunque sea modo demo, TAMBIEN instala Piper y Vosk la primera vez: el pre-vuelo de voz
  corre antes de decidir el modo. En Windows usa voice/instalar-voces.bat; en Linux, como no
  hay server/run.sh, lanza voice/instalar-voces.py. El servidor local de la interfaz reenvia
  /tts y /stt a esos servicios, asi que los maestros hablan y el microfono funciona tambien
  en modo demo. Para que no compruebe ni descargue nada:
  CHESSBOT_SKIP_VOICE_INSTALL=1.

Cómo usarla
  Linux:    doble clic en chessbot-devtest (o ./chessbot-devtest). Para tener un icono en el
            menú: ./install-desktop.sh (usa chessbot-devtest.desktop).
  Windows:  doble clic en chessbot-devtest.exe (necesita el runtime WebView2 de Edge,
            ya incluido en Windows 10/11).
  Linux en Raspberry Pi: usa chessbot-devtest-aarch64 si existe.

Salir
  Ctrl+Shift+Q (la ventana es de pantalla completa y sin bordes).

Ventana normal
  chessbot-devtest --windowed        (Windows: chessbot-devtest.exe --windowed)
  Tamaño: --width 1000 --height 700. Más opciones: --help. O edita chessbot.ini.

Si algo falla
  Revisa el registro: Linux ~/.local/state/chessbot/launcher.log,
  Windows %LOCALAPPDATA%\ChessBot\launcher.log.
  Si las voces no se descargan y voice.log muestra errores de conexion, ejecuta UNA VEZ
  permitir-firewall.bat (al lado del .exe). Se eleva a administrador y abre el Firewall de
  Windows para las descargas HTTPS y los puertos 5002/5003. Se puede repetir sin problema;
  el propio .bat indica como revertir las reglas ChessBotVoz-*.
