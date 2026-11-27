#!/usr/bin/env python3
"""Instala y, si se le pide, arranca Piper y Vosk la primera vez que se abre ChessBot.

El problema que resuelve: hasta hoy los ejecutables solo *detectaban* si las voces estaban
instaladas; si no lo estaban, la pantalla caía en la voz del sistema y el micrófono desaparecía,
y había que ejecutar a mano `instalar-piper.sh` e `instalar-vosk.sh` (dos scripts de Bash que
además no funcionan en Windows). Este archivo es el punto de entrada único para Linux, Windows
y el modo desarrollo:

    python instalar-voces.py                 # instala lo que falte y sale
    python instalar-voces.py --serve        # instala y deja corriendo los dos servicios
    python instalar-voces.py --status       # solo consulta, sin red y sin tocar nada

Reglas de comportamiento, que son las que pidió el usuario:

* **Idempotente.** Un marcador `.voces-listas.json` se escribe SOLO cuando están el entorno,
  los dos paquetes, las cuatro voces Piper y el modelo Vosk verificados. En las aperturas
  siguientes se comprueba ese marcador y, si todo sigue en su sitio, el programa sale sin
  abrir una sola conexión de red ni llamar a pip. Si alguien borra un modelo, se descarga
  únicamente ese modelo.
* **No bloquea la aplicación.** Desde `run.sh` y desde los scripts de inicio web se lanza en
  segundo plano: el backend y la interfaz arrancan igual aunque la descarga tarde minutos o
  no haya internet. Los servicios de voz se levantan cuando la instalación termina, y la
  pantalla los detecta sola (los health-checks reintentan, ver `voice/piper.ts` y `stt.ts`).
* **Falla bien.** Cualquier error de red, de pip o de permisos se informa y se deja sin
  marcador, para reintentar en la próxima apertura. Nunca se propaga como error de arranque:
  con `--strict` (pensado para diagnóstico) sí se devuelve un código de salida distinto de 0.
* **Opt-out.** `CHESSBOT_SKIP_VOICE_INSTALL=1` desactiva la descarga (no los servicios ya
  instalados). `CHESSBOT_HOME` cambia la carpeta de datos; `CHESSBOT_VOICE_DIR` indica dónde
  están las carpetas `tts/` y `stt/` con los servidores y sus configuraciones.

No usa curl, unzip ni nada que no venga con Python: `urllib` descarga y `zipfile` descomprime.
Eso es lo que lo hace válido también en Windows, donde el entorno virtual vive en
`venv/Scripts/python.exe` en vez de `venv/bin/python`.
"""

from __future__ import annotations

import argparse
import atexit
import json
import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

# ── Qué se instala ────────────────────────────────────────────────────────────
# Las cuatro voces son exactamente las que nombra scripts/tts/voices.json. Si se añade una
# voz al catálogo, hay que añadirla aquí también; el marcador guarda la lista para detectar
# el cambio y descargar solo la nueva.
# Modelos de voz. Se sustituyeron los 'medium'/'x_low' de baja calidad por dos modelos
# 'high' (22 kHz) y se conservó sharvard, que trae dos hablantes (0 = M, 1 = F) y nos da
# la segunda voz femenina sin descargar otro modelo. es_ES-carlfm-x_low era 16 kHz y
# sonaba metalico: queda fuera. Si se anade una voz aqui, el marcador cambia de version
# y solo se descarga la nueva.
PIPER_VOICES: tuple[str, ...] = (
    "es_AR-daniela-high",
    "es_MX-claude-high",
    "es_ES-sharvard-medium",
    "es_ES-davefx-medium",
)
VOSK_MODEL = "vosk-model-small-es-0.42"
VOSK_URL = f"https://alphacephei.com/vosk/models/{VOSK_MODEL}.zip"
PACKAGES = {"piper": "piper-tts", "vosk": "vosk"}
STAMP_VERSION = 3  # sube al cambiar PIPER_VOICES: fuerza revalidar el conjunto instalado
LOCK_MAX_SECONDS = 30 * 60  # media hora: más tiempo sería un proceso muerto, no una instalación


_LOG_FILE: Path | None = None


def set_log_file(path: Path | None) -> None:
    """Fija el archivo donde se registra el progreso, incluso en modo --quiet."""
    global _LOG_FILE
    _LOG_FILE = path


def log(message: str, quiet: bool) -> None:
    """Mensajes en español: a la consola solo si no es --quiet, pero AL ARCHIVO siempre.

    Antes, con --quiet (que es como lo lanza el launcher de Windows) no se escribia
    absolutamente nada y un fallo dejaba voice.log de 0 bytes: imposible diagnosticar.
    Ahora cada paso queda registrado con hora, venga o no de un ejecutable. Si no se
    puede escribir el log por permisos, se ignora: la aplicacion debe abrir igual.
    """
    if not quiet:
        print(f"[voces] {message}", flush=True)
    if _LOG_FILE is not None:
        try:
            _LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
            with _LOG_FILE.open("a", encoding="utf-8") as handle:
                handle.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {message}\n")
        except OSError:
            pass


def base_dir() -> Path:
    """Carpeta de datos. En Linux coincide con la que ya usa `server/run.sh`."""
    override = os.environ.get("CHESSBOT_HOME")
    if override:
        return Path(override).expanduser()
    if os.name == "nt":
        local = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(local) / "ChessBot" / "voice"
    return Path.home() / ".local" / "share" / "chessbot"


def venv_python(base: Path) -> Path:
    """Intérprete del entorno virtual, con la ruta que corresponda al sistema."""
    if os.name == "nt":
        return base / "venv" / "Scripts" / "python.exe"
    return base / "venv" / "bin" / "python"


def voice_dir() -> Path:
    """Carpeta con `tts/` y `stt/`. En la entrega es `server/voice/`; en el repo es `scripts/`."""
    override = os.environ.get("CHESSBOT_VOICE_DIR")
    if override:
        return Path(override).expanduser()
    here = Path(__file__).resolve().parent
    if (here / "tts").is_dir():
        return here
    return here.parent


def run(cmd: list[str], quiet: bool, timeout: int = 300, env: dict[str, str] | None = None) -> bool:
    """Ejecuta un comando con límite de tiempo. Devuelve False en vez de reventar."""
    try:
        subprocess.run(
            cmd,
            check=True,
            timeout=timeout,
            env=env,
            stdout=subprocess.DEVNULL if quiet else None,
            stderr=subprocess.DEVNULL if quiet else None,
        )
        return True
    except (subprocess.SubprocessError, OSError) as exc:
        log(f"no se pudo ejecutar {' '.join(cmd[:3])}: {exc}", quiet)
        return False


def pip_ok(py: Path, module: str, quiet: bool) -> bool:
    """Comprueba el import dentro del venv (no del Python del sistema)."""
    return run([str(py), "-c", f"import {module}"], True, timeout=60)


def download(url: str, target: Path, quiet: bool, attempts: int = 3) -> bool:
    """Descarga con reintentos y un límite por intento. Sin curl: urllib + disco."""
    for attempt in range(1, attempts + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "ChessBot/3 (instalador de voces)"})
            with urllib.request.urlopen(req, timeout=60) as response, target.open("wb") as out:
                shutil.copyfileobj(response, out)
            return True
        except Exception as exc:  # red caída, DNS, TLS, proxy... se reintenta sin romper nada
            log(f"descarga fallida (intento {attempt}/{attempts}): {exc}", quiet)
            target.unlink(missing_ok=True)
            if attempt < attempts:
                time.sleep(2 * attempt)
    return False


def extract_zip(archive: Path, destination: Path) -> None:
    """Descomprime evitando rutas que se salgan de la carpeta de destino."""
    with zipfile.ZipFile(archive) as zf:
        for member in zf.infolist():
            name = Path(member.filename)
            if name.is_absolute() or ".." in name.parts:
                continue
            zf.extract(member, destination)


# ── Estado ────────────────────────────────────────────────────────────────────
def voice_files_ok(base: Path) -> bool:
    voices = base / "voices"
    return all((voices / f"{name}.onnx").is_file() and (voices / f"{name}.onnx.json").is_file() for name in PIPER_VOICES)


def vosk_ok(base: Path) -> bool:
    return (base / "vosk" / VOSK_MODEL).is_dir()


def status(base: Path, quiet: bool) -> dict[str, Any]:
    """Estado real de la instalación, sin abrir red."""
    py = venv_python(base)
    stamp = base / ".voces-listas.json"
    try:
        saved = json.loads(stamp.read_text(encoding="utf-8")) if stamp.is_file() else {}
    except (OSError, ValueError):
        saved = {}
    ok_piper = py.is_file() and pip_ok(py, "piper", quiet) and voice_files_ok(base)
    ok_vosk = py.is_file() and pip_ok(py, "vosk", quiet) and vosk_ok(base)
    return {
        "base": str(base),
        "venv": py.is_file(),
        "piper": ok_piper,
        "voces": [n for n in PIPER_VOICES if (base / "voices" / f"{n}.onnx").is_file()],
        "vosk": ok_vosk,
        "modelo": VOSK_MODEL if vosk_ok(base) else None,
        "marcador": saved.get("version") == STAMP_VERSION and saved.get("voces") == list(PIPER_VOICES),
        "lista": ok_piper and ok_vosk,
    }


def acquire_lock(base: Path, quiet: bool) -> bool:
    """Evita dos instalaciones a la vez si se abren varios ejecutables seguidos."""
    lock = base / ".voces-instalando.lock"
    if lock.is_file():
        try:
            age = time.time() - float(lock.read_text(encoding="utf-8").strip() or "0")
        except (OSError, ValueError):
            age = LOCK_MAX_SECONDS + 1
        if age < LOCK_MAX_SECONDS:
            log("otra instalación de voces está en marcha; no duplico el trabajo", quiet)
            return False
        lock.unlink(missing_ok=True)
    try:
        # O_EXCL es atómico: dos procesos no pueden crearlo a la vez.
        fd = os.open(str(lock), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(str(time.time()))
    except OSError as exc:
        log(f"no se pudo crear el candado de instalación: {exc}", quiet)
        return False
    atexit.register(lambda: lock.unlink(missing_ok=True))
    return True


def prune_voices(base: Path, quiet: bool) -> None:
    """Retira modelos que ya no están en PIPER_VOICES.

    Son descargas del propio instalador, no datos del usuario: dejarlas ocuparía casi
    90 MB de modelos que la aplicación ya no usa. Solo se tocan pares .onnx/.onnx.json
    dentro de la carpeta de voces y cada retirada queda anotada en el registro.
    """
    voices = base / "voices"
    if not voices.is_dir():
        return
    for model in voices.glob("*.onnx"):
        if model.stem in PIPER_VOICES:
            continue
        try:
            model.unlink()
            model.with_suffix(".onnx.json").unlink(missing_ok=True)
            log(f"retirada la voz obsoleta {model.stem}", quiet)
        except OSError as exc:
            log(f"no se pudo retirar {model.stem}: {exc}", quiet)


def install(base: Path, quiet: bool) -> bool:
    """Instala solo lo que falta. Devuelve True si al terminar está todo verificado."""
    if os.environ.get("CHESSBOT_SKIP_VOICE_INSTALL", "").strip() in {"1", "true", "TRUE", "yes"}:
        log("descarga desactivada por CHESSBOT_SKIP_VOICE_INSTALL", quiet)
        return False

    current = status(base, quiet)
    if current["lista"] and current["marcador"]:
        # Este es el camino de todas las aperturas posteriores: cero red, cero pip, cero espera.
        log("Piper y Vosk ya están instalados; no se descarga nada", quiet)
        (base / ".voces-listas.json").touch()
        return True

    # El candado vive DENTRO de base, así que la carpeta tiene que existir ANTES de
    # intentar crearlo. En un equipo limpio no existe y os.open() fallaba con
    # FileNotFoundError: install() devolvia False sin crear nada, sin descargar nada
    # y, con --quiet, sin escribir una sola linea. Era el motivo por el que en Windows
    # no arrancaba ni Piper ni Vosk. Se crea aqui y tambien en main() por si acaso.
    base.mkdir(parents=True, exist_ok=True)
    if not acquire_lock(base, quiet):
        return False

    voices = base / "voices"
    vosk_dir = base / "vosk"
    voices.mkdir(parents=True, exist_ok=True)
    vosk_dir.mkdir(parents=True, exist_ok=True)
    py = venv_python(base)

    # 1) Entorno virtual. Se usa el intérprete que ejecutó este script, no `python3` a ciegas:
    #    en Windows ese nombre casi nunca existe y en su lugar está el lanzador `py -3`.
    if not py.is_file():
        log(f"creando el entorno de Python en {base / 'venv'}", quiet)
        if not run([sys.executable, "-m", "venv", str(base / "venv")], quiet, timeout=180):
            return False
    if not py.is_file():
        log("el entorno virtual no dejó un intérprete utilizable", quiet)
        return False

    # 2) Paquetes. Un solo pip por paquete que falte; los que ya están no se tocan.
    for module, package in PACKAGES.items():
        if pip_ok(py, module, quiet):
            continue
        log(f"instalando {package} (solo la primera vez)", quiet)
        if not run([str(py), "-m", "pip", "install", "--quiet", "--disable-pip-version-check", package], quiet, timeout=600):
            log(f"no se pudo instalar {package}; se reintentará al volver a abrir ChessBot", quiet)
            return False

    # 3) Voces Piper. Es el propio módulo el que sabe las URL de HuggingFace: no se hardcodean
    #    aquí para no romper el instalador cuando cambian de sitio los modelos.
    for name in PIPER_VOICES:
        onnx, config = voices / f"{name}.onnx", voices / f"{name}.onnx.json"
        if onnx.is_file() and config.is_file():
            continue
        log(f"descargando la voz {name}", quiet)
        onnx.unlink(missing_ok=True)
        config.unlink(missing_ok=True)
        if not run([str(py), "-m", "piper.download_voices", "--download-dir", str(voices), name], quiet, timeout=600):
            log(f"no se pudo descargar {name}; se reintentará en la próxima apertura", quiet)

    # 4) Modelo Vosk. ~50 MB, se descarga a un temporal y se descomprime solo si hace falta.
    if not vosk_ok(base):
        log(f"descargando el modelo {VOSK_MODEL}", quiet)
        tmp = base / f".{VOSK_MODEL}.zip"
        if download(VOSK_URL, tmp, quiet):
            try:
                extract_zip(tmp, vosk_dir)
            except (OSError, zipfile.BadZipFile) as exc:
                log(f"el modelo descargado no se pudo descomprimir: {exc}", quiet)
            finally:
                tmp.unlink(missing_ok=True)

    final = status(base, quiet)
    if final["lista"]:
        # Con el nuevo conjunto verificado, los modelos antiguos ya no sirven para nada.
        prune_voices(base, quiet)
        stamp = {
            "version": STAMP_VERSION,
            "voces": list(PIPER_VOICES),
            "modelo": VOSK_MODEL,
            "instaladoEn": time.strftime("%Y-%m-%dT%H:%M:%S"),
        }
        (base / ".voces-listas.json").write_text(json.dumps(stamp, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        log("Piper y Vosk listos. Las próximas aperturas no descargarán nada", quiet)
        return True
    log("la instalación quedó incompleta: se volverá a intentar al abrir ChessBot", quiet)
    return False


# ── Servicios ─────────────────────────────────────────────────────────────────
def serve(base: Path, quiet: bool) -> int:
    """Arranca los servidores de voz y se queda vivo hasta que el ejecutable lo cierre.

    Este proceso es hijo de `run.sh` (o del script de inicio en Windows), así que al cerrar
    la ventana recibe la señal y apaga a sus propios hijos: no quedan Piper ni Vosk huérfanos.
    """
    current = status(base, quiet)
    root = voice_dir()
    py = venv_python(base)
    children: list[subprocess.Popen[bytes]] = []
    no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0

    def spawn(script: Path, extra: dict[str, str]) -> None:
        if not script.is_file():
            log(f"no encuentro {script}; ese servicio no se arranca", quiet)
            return
        env = {**os.environ, **extra}
        try:
            children.append(subprocess.Popen([str(py), str(script)], env=env, creationflags=no_window))
        except OSError as exc:
            log(f"no se pudo arrancar {script.name}: {exc}", quiet)

    if current["piper"]:
        spawn(root / "tts" / "piper_tts_server.py", {
            "PORT": "5002",
            "PIPER_VOICES_DIR": str(base / "voices"),
            "TTS_VOICES_CONFIG": str(root / "tts" / "voices.json"),
        })
    else:
        log("sin Piper: los maestros usarán la voz del sistema", quiet)

    if current["vosk"]:
        spawn(root / "stt" / "stt_server.py", {
            "PORT": "5003",
            "VOSK_MODEL": str(base / "vosk" / VOSK_MODEL),
            "STT_GRAMMAR": str(root / "stt" / "grammar.json"),
        })
    else:
        log("sin Vosk: el botón «Hablar» seguirá oculto", quiet)

    if not children:
        log("Piper y Vosk aún no están listos: no hay servicios que arrancar", quiet)
        return 0

    def shutdown(*_args: object) -> None:
        for child in children:
            if child.poll() is None:
                child.terminate()
        for child in children:
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()

    atexit.register(shutdown)
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, shutdown)  # type: ignore[arg-type]
        except (ValueError, OSError):
            pass
    try:
        while any(child.poll() is None for child in children):
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    shutdown()
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Instala Piper y Vosk la primera vez que se abre ChessBot")
    parser.add_argument("--serve", action="store_true", help="tras instalar, arranca los servicios y se queda esperando")
    parser.add_argument("--status", action="store_true", help="solo informa del estado, sin descargar nada")
    parser.add_argument("--quiet", action="store_true", help="no imprime el progreso")
    parser.add_argument("--strict", action="store_true", help="devuelve código de error si algo falla (diagnóstico)")
    args = parser.parse_args()
    base = base_dir()
    if args.status:
        # --status promete no tocar nada: ni crear la carpeta ni abrir el log.
        print(json.dumps(status(base, args.quiet), ensure_ascii=False, indent=2))
        return 0
    # Carpeta de datos y log desde el primer momento, antes de cualquier instalacion.
    # CHESSBOT_VOICE_LOG permite al .bat de Windows dejar el registro junto al .exe;
    # por defecto queda en la carpeta de datos, que es donde estan los modelos.
    base.mkdir(parents=True, exist_ok=True)
    override_log = os.environ.get("CHESSBOT_VOICE_LOG", "").strip()
    set_log_file(Path(override_log).expanduser() if override_log else base / "voice.log")
    log(f"gestor iniciado (datos={base}, servidores={voice_dir()})", args.quiet)
    try:
        ok = install(base, args.quiet)
    except Exception as exc:  # ni un error raro de permisos debe impedir que abra la app
        log(f"instalación interrumpida: {exc}", args.quiet)
        ok = False
    if args.serve:
        return serve(base, args.quiet)
    log(f"instalación {'completa' if ok else 'incompleta'}; fin del gestor", args.quiet)
    return 0 if ok or not args.strict else 1


if __name__ == "__main__":
    sys.exit(main())
