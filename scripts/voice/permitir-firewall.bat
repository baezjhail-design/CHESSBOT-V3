@echo off
SETLOCAL ENABLEEXTENSIONS
title ChessBot - Permitir descargas de voces en el Firewall de Windows
cls

:: =============================================================================
::  permitir-firewall.bat
::  Abre el Firewall de Windows para que ChessBot pueda descargar los modelos de
::  voz (Piper desde HuggingFace, Vosk desde alphacephei.com) y para que los
::  servidores locales de TTS/STT (puertos 5002 y 5003) sean alcanzables.
::
::  Se autoeleva a administrador: modificar el Firewall lo exige. Se puede
::  ejecutar tantas veces como se quiera: antes de crear nada borra sus propias
::  reglas anteriores por nombre, asi que nunca acumula duplicados. Dejar este
::  .bat AL LADO del chessbot.exe (o del chessbot-devtest.exe): la ruta del
::  ejecutable se deduce sola con %~dp0, asi que el mismo archivo sirve para
::  la entrega normal y para la de dev-test.
::
::  Detalles de netsh que motivan este diseno (verificados con "add rule /?" y
::  "delete rule /?"): delete rule NO admite group=, solo name=; show rule
::  tampoco admite group=; y el nombre de cada regla debe ser unico. Por eso
::  usamos un conjunto fijo de nombres unicos y los borramos uno por uno.
::
::  Nota: esto solo configura el Firewall de Windows. Si hay un antivirus con
::  firewall propio, o una regla de BLOQUEO explicita, hay que revisarlo aparte:
::  las reglas de bloqueo tienen prioridad sobre las de permitir.
::  Texto sin tildes a proposito: la consola cmd no siempre usa UTF-8.
:: =============================================================================

:: --- Autoelevacion a administrador (UAC) -------------------------------------
NET SESSION >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo  [i] Hacen falta permisos de administrador para tocar el Firewall.
    echo      Se vuelve a abrir esta ventana como administrador...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

echo.
echo  === ChessBot: reglas de Firewall para las voces (Piper / Vosk) ===
echo.

set "BASE=%~dp0"
set "EXE1=%BASE%chessbot.exe"
set "EXE2=%BASE%chessbot-devtest.exe"
set "VENV_PY=%LOCALAPPDATA%\ChessBot\voice\venv\Scripts\python.exe"

:: 0) Limpiar nuestras reglas previas. Son las mismas que se crean mas abajo;
::    las que no existen simplemente no hacen nada (el error se silencia).
echo  [0/5] Borrando reglas anteriores de ChessBot (si las habia)...
for %%R in ("ChessBotVoz-exe-in" "ChessBotVoz-exe-out" "ChessBotVoz-exe2-in" "ChessBotVoz-exe2-out" "ChessBotVoz-py-venv" "ChessBotVoz-https" "ChessBotVoz-puertos") do (
    netsh advfirewall firewall delete rule name="%%~R" >nul 2>&1
)

:: 1) Permitir el ejecutable de ChessBot, de entrada y de salida.
echo  [1/5] Permitiendo el ejecutable de ChessBot (entrada y salida)...
if exist "%EXE1%" (
    netsh advfirewall firewall add rule name="ChessBotVoz-exe-in"  dir=in  action=allow program="%EXE1%" enable=yes profile=any >nul 2>&1
    netsh advfirewall firewall add rule name="ChessBotVoz-exe-out" dir=out action=allow program="%EXE1%" enable=yes profile=any >nul 2>&1
)
if exist "%EXE2%" (
    netsh advfirewall firewall add rule name="ChessBotVoz-exe2-in"  dir=in  action=allow program="%EXE2%" enable=yes profile=any >nul 2>&1
    netsh advfirewall firewall add rule name="ChessBotVoz-exe2-out" dir=out action=allow program="%EXE2%" enable=yes profile=any >nul 2>&1
)

:: 2) Permitir el Python del venv, que es quien descarga los modelos. La ruta
::    puede no existir aun si todavia no se abrio ChessBot: si netsh la rechaza,
::    la regla generica de salida del paso 4 cubre las descargas igualmente.
echo  [2/5] Permitiendo el Python del entorno de voces (descargas)...
netsh advfirewall firewall add rule name="ChessBotVoz-py-venv" dir=out action=allow program="%VENV_PY%" enable=yes profile=any >nul 2>&1

:: 3) (El Python del sistema ya queda cubierto por el paso 4. Antes se creaba
::    una regla por cada python.exe encontrado con "where", pero eso generaba
::    nombres repetidos -netsh exige nombres unicos- y metia ruido con los
::    alias de la Microsoft Store. Una sola regla de salida es mas limpia.)
echo  [3/5] Python del sistema: cubierto por la regla de salida HTTPS.

:: 4) Salida HTTP/HTTPS generica. Es la que de verdad desbloquea las descargas:
::    cubre cualquier proceso (el venv que aun no existe, py.exe, el sistema)
::    y las redirecciones a los CDN de HuggingFace. En Windows la salida ya
::    esta permitida por defecto; esto blinda el caso de un perfil con bloqueo
::    de salida por defecto.
echo  [4/5] Permitiendo salida HTTP/HTTPS (80/443) para las descargas...
netsh advfirewall firewall add rule name="ChessBotVoz-https" dir=out action=allow protocol=TCP remoteport=80,443 enable=yes profile=any >nul 2>&1

:: 5) Entrada en los puertos locales de TTS (5002) y STT (5003). El trafico
::    localhost no suele pasar por el Firewall, pero asi queda explicito.
echo  [5/5] Permitiendo puertos locales de TTS/STT (5002/5003)...
netsh advfirewall firewall add rule name="ChessBotVoz-puertos" dir=in action=allow protocol=TCP localport=5002,5003 enable=yes profile=any >nul 2>&1

echo.
echo  --- Reglas ChessBotVoz activas ---
netsh advfirewall firewall show rule name=all | findstr /i /c:"ChessBotVoz"
echo.
echo  Listo. Cierra esta ventana y abre ChessBot con normalidad: las voces se
echo  descargaran en el primer arranque (mira voice.log al lado del exe).
echo.
echo  Para revertirlo todo, en una ventana de administrador ejecuta cada linea:
echo     netsh advfirewall firewall delete rule name="ChessBotVoz-https"
echo     netsh advfirewall firewall delete rule name="ChessBotVoz-py-venv"
echo     netsh advfirewall firewall delete rule name="ChessBotVoz-puertos"
echo     netsh advfirewall firewall delete rule name="ChessBotVoz-exe-in"
echo     netsh advfirewall firewall delete rule name="ChessBotVoz-exe-out"
echo     netsh advfirewall firewall delete rule name="ChessBotVoz-exe2-in"
echo     netsh advfirewall firewall delete rule name="ChessBotVoz-exe2-out"
echo.
pause
