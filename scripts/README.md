# scripts — Utilidades

Esta carpeta contiene scripts de ayuda para desarrollo y despliegue.

## Qué incluye

- Scripts para compilar, probar o desplegar el sistema.
- Herramientas de automatización simples.
- `voice/instalar-voces.py`: gestor de Piper y Vosk (instala la primera vez que se abre un
  ejecutable, recuerda lo instalado con un marcador y arranca los dos servicios). Es la entrada
  única y multiplataforma; `tts/instalar-piper.sh` y `stt/instalar-vosk.sh` quedan para
  instalación manual en Linux. `python scripts/voice/instalar-voces.py --status` consulta el
  estado sin usar red. Escribe su progreso en `voice.log` (o en `CHESSBOT_VOICE_LOG`) incluso
  con `--quiet`. Importante: la carpeta de datos se crea **antes** de adquirir el candado;
  si se hace al revés, el primer arranque en un Windows limpio aborta en silencio y no se
  instala ni Piper ni Vosk.
- `voice/permitir-firewall.bat`: utilitario opcional de Windows (se autoeleva a administrador)
  que abre el Firewall de Windows para las descargas de modelos de voz (salida 80/443), el
  Python del venv, el ejecutable y los puertos locales 5002/5003. Idempotente: borra y recrea
  sus reglas `ChessBotVoz-*` por nombre, porque `netsh` exige nombres únicos y no admite
  `group=` en `delete`/`show`. `launcher/package.sh` lo deja junto al `.exe` en las entregas
  `chessbot-windows-x64/` y `dev-test/`.