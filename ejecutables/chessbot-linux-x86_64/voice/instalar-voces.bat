@echo off
rem Entrada de Windows para el gestor de voces de ChessBot.
rem
rem El launcher nativo (launcher/src/chessbot.cpp) ejecuta este archivo al abrir cualquier
rem ejecutable de Windows, y tambien lo puede usar a mano quien quiera. No instala nada por
rem su cuenta: delega en instalar-voces.py, que comprueba el marcador, descarga solo lo que
rem falte la primera vez y despues deja corriendo Piper y Vosk en segundo plano.
rem
rem Se buscan los dos nombres habituales del interprete: el lanzador `py -3` (instalador
rem oficial de python.org) y, si no esta, `python`. Si no hay ninguno se sale sin error:
rem la aplicacion debe abrir igual, con la voz del sistema y sin microfono.
rem
rem REGISTRO: el gestor Python escribe TODOS sus pasos (incluso con --quiet) en el archivo
rem que le pasamos con CHESSBOT_VOICE_LOG, que queda junto al .exe porque este .bat vive en
rem voice/. Aqui se anade ademas si llego a arrancar y con que codigo termino: antes, si el
rem gestor fallaba en silencio, voice.log quedaba de 0 bytes y no habia forma de diagnosticar.
rem El launcher, por su parte, captura stdout/stderr de este .bat en
rem %LOCALAPPDATA%\ChessBot\voice.log (ahi aparecen los tracebacks inesperados).
setlocal
set "CHESSBOT_VOICE_DIR=%~dp0"
set "SCRIPT=%~dp0instalar-voces.py"
set "CHESSBOT_VOICE_LOG=%~dp0..\voice.log"
set "LOGFILE=%CHESSBOT_VOICE_LOG%"

where py >nul 2>nul
if not errorlevel 1 goto :conPy
where python >nul 2>nul
if errorlevel 1 (
    >> "%LOGFILE%" echo [%DATE% %TIME%] voz: no hay interprete Python; la app abre sin voces
    exit /b 0
)
set "PY=python"
goto :run
:conPy
set "PY=py -3"

:run
>> "%LOGFILE%" echo [%DATE% %TIME%] voz: lanzando gestor con %PY%
%PY% "%SCRIPT%" --serve --quiet
set "RC=%ERRORLEVEL%"
>> "%LOGFILE%" echo [%DATE% %TIME%] voz: gestor termino, codigo %RC%
endlocal & exit /b %RC%
