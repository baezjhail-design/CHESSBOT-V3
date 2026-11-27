#!/usr/bin/env python3
"""Servidor de voz local para ChessBot, con Piper (https://github.com/rhasspy/piper).

Por qué existe: Piper no corre dentro del navegador de forma razonable en una Raspberry Pi. Este servicio vive en la
misma máquina, carga cada modelo UNA vez (lanzar `piper` por frase recargaría el modelo cada vez y tardaría segundos) y
devuelve audio WAV. La pantalla web le habla a través del proxy de Vite (`/tts`), nunca directamente.

    POST /tts          {"masterId": "tal", "text": "¡Jaque!", "lengthScale": 0.9, "noiseScale": 0.8, "noiseW": 0.9}  ->  audio/wav
    GET  /tts/health   {"ok": true, "voices": ["es_ES-davefx-medium", ...]}

Solo usa la biblioteca estándar de Python y `piper-tts`. Se une a 127.0.0.1: no se expone a la red.
Variables de entorno: PORT (5002), HOST (127.0.0.1), PIPER_VOICES_DIR, PIPER_CACHE_DIR, TTS_VOICES_CONFIG.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import sys
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Optional

LOG = logging.getLogger("chessbot-tts")

HERE = Path(__file__).resolve().parent
MAX_BODY = 4096
MAX_TEXT = 400
MAX_CACHE_FILES = 800


def clamp(value: Any, low: float, high: float, default: float) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    if number != number:  # NaN
        return default
    return max(low, min(high, number))


def normalize_text(text: str) -> str:
    """Prepara el texto para que Piper entone de verdad.

    La puntuación es la única forma que tiene Piper de decidir dónde subir, bajar o
    hacer una pausa. Antes la pantalla enviaba las frases SIN el signo de cierre y aqui
    se colapsaban los espacios, así que todo salía con la misma entonación plana. Se
    conservan los signos, se unifican los repetidos y se quitan los caracteres que el
    motor pronuncia literalmente (comillas tipográficas, rayas, puntos suspensivos
    unicode). Las pausas largas se convierten en '...', que espeak-ng sí interpreta.
    """
    text = " ".join(text.split())
    text = text.replace("…", "...").replace("—", ", ").replace("–", ", ")
    text = text.replace("«", "").replace("»", "").replace("“", "").replace("”", "")
    text = text.replace(";", ",").replace(":", ",")
    text = re.sub(r"([!?¡¿])\1+", r"\1", text)
    text = re.sub(r"\.{4,}", "...", text)
    text = re.sub(r",{2,}", ",", text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > MAX_TEXT:
        corte = text.rfind(" ", 0, MAX_TEXT)
        text = text[: corte if corte > MAX_TEXT // 2 else MAX_TEXT]
    return text


class TtsService:
    """Lógica de síntesis, separada del HTTP para poder probarla sin red ni modelos."""

    def __init__(self, voices_dir: Path, cache_dir: Path, config_path: Path) -> None:
        self.voices_dir = voices_dir
        self.cache_dir = cache_dir
        self.config = json.loads(config_path.read_text(encoding="utf-8"))
        self._voices: dict[str, Any] = {}
        # Piper comparte los hilos de ONNX: una síntesis a la vez rinde más en una Pi que varias a medias.
        self._synth_lock = threading.Lock()
        self._load_lock = threading.Lock()
        self.cache_dir.mkdir(parents=True, exist_ok=True)

    # ── Voces ────────────────────────────────────────────────────────────────
    def installed(self) -> list[str]:
        return sorted(p.stem for p in self.voices_dir.glob("*.onnx") if p.with_suffix(".onnx.json").exists())

    def _load(self, name: str) -> Any:
        with self._load_lock:
            if name not in self._voices:
                from piper import PiperVoice  # import tardío: el resto del módulo funciona sin piper

                model = self.voices_dir / f"{name}.onnx"
                LOG.info("Cargando voz %s", name)
                self._voices[name] = PiperVoice.load(model, config_path=self.voices_dir / f"{name}.onnx.json")
            return self._voices[name]

    def resolve(self, master_id: str) -> Optional[dict[str, Any]]:
        """Voz y ajustes del maestro.

        - Su voz está instalada: se usa tal cual.
        - Es un maestro conocido pero su voz falta: la voz por defecto (o la primera instalada).
        - Es un maestro desconocido (lo añadió la API): una voz instalada elegida por hash de su id, siempre la misma.
        """
        installed = self.installed()
        if not installed:
            return None
        masters = self.config.get("masters", {})
        entry = dict(masters.get(master_id, {}))
        if entry.get("voz") in installed:
            return entry
        if master_id in masters:
            default = self.config.get("default")
            name = default if default in installed else installed[0]
        else:
            name = installed[int(hashlib.sha1(master_id.encode("utf-8")).hexdigest(), 16) % len(installed)]
        # El hablante configurado pertenece a otro modelo: no vale para este.
        entry["voz"] = name
        entry["speaker"] = None
        return entry

    # ── Síntesis ─────────────────────────────────────────────────────────────
    def synthesize(self, master_id: str, text: str, length: Optional[float], noise: Optional[float], noise_w: Optional[float]) -> tuple[bytes, bool]:
        """Devuelve (wav, vino_de_la_caché). Lanza ValueError si el texto no es válido y LookupError si no hay voces."""
        text = normalize_text(text)
        if not text:
            raise ValueError("texto vacío")
        voice = self.resolve(master_id)
        if voice is None:
            raise LookupError("no hay voces instaladas")
        length_scale = clamp(length, 0.5, 2.0, 1.0) * clamp(voice.get("length"), 0.5, 2.0, 1.0)
        # La pantalla manda la variación según la energía de la frase; 'noise' y 'noiseW'
        # del catálogo son un pequeño sesgo de carácter por maestro (antes se ignoraban
        # porque solo se usaban como valor por defecto cuando la UI no mandaba nada).
        noise_scale = clamp(clamp(noise, 0.0, 1.5, 0.667) + clamp(voice.get("noise"), -0.3, 0.3, 0.0), 0.0, 1.5, 0.667)
        noise_w_scale = clamp(clamp(noise_w, 0.0, 1.5, 0.8) + clamp(voice.get("noiseW"), -0.3, 0.3, 0.0), 0.0, 1.5, 0.8)
        speaker = voice.get("speaker")

        key = hashlib.sha256(f"{voice['voz']}|{speaker}|{length_scale:.3f}|{noise_scale:.3f}|{noise_w_scale:.3f}|{text}".encode("utf-8")).hexdigest()
        cached = self.cache_dir / f"{key}.wav"
        if cached.exists():
            try:
                os.utime(cached)
                return cached.read_bytes(), True
            except OSError:
                pass

        from piper import SynthesisConfig

        piper_voice = self._load(voice["voz"])
        config = SynthesisConfig(speaker_id=speaker, length_scale=length_scale, noise_scale=noise_scale, noise_w_scale=noise_w_scale)
        tmp = self.cache_dir / f"{key}.{threading.get_ident()}.tmp"
        with self._synth_lock:
            if cached.exists():  # otra petición igual terminó mientras esperábamos
                return cached.read_bytes(), True
            with wave.open(str(tmp), "wb") as wav:
                piper_voice.synthesize_wav(text, wav, syn_config=config)
        data = tmp.read_bytes()
        tmp.replace(cached)
        self._prune()
        return data, False

    def _prune(self) -> None:
        files = sorted(self.cache_dir.glob("*.wav"), key=lambda p: p.stat().st_mtime)
        for old in files[: max(0, len(files) - MAX_CACHE_FILES)]:
            try:
                old.unlink()
            except OSError:
                pass

    def warm(self) -> None:
        """Carga los modelos y sintetiza una frase corta con cada uno: la primera frase real ya no espera."""
        for name in self.installed():
            try:
                voice = self._load(name)
                from piper import SynthesisConfig

                # Un modelo multi-hablante (sharvard M/F) exige un speaker_id explicito.
                # Sin él la primera síntesis falla y el modelo se queda sin calentar.
                meta = json.loads((self.voices_dir / f"{name}.onnx.json").read_text(encoding="utf-8"))
                speaker = 0 if int(meta.get("num_speakers", 1) or 1) > 1 else None
                with self._synth_lock, wave.open(str(self.cache_dir / "warm.tmp"), "wb") as wav:
                    voice.synthesize_wav("Listo.", wav, syn_config=SynthesisConfig(speaker_id=speaker))
            except Exception:  # noqa: BLE001 - una voz rota no debe impedir el arranque
                LOG.exception("No se pudo cargar la voz %s", name)


def make_handler(service: TtsService) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        server_version = "chessbot-tts"

        def log_message(self, fmt: str, *args: Any) -> None:  # noqa: D401 - silencioso salvo errores
            LOG.debug(fmt, *args)

        def _json(self, status: int, payload: dict[str, Any]) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:  # noqa: N802
            if self.path.split("?")[0] == "/tts/health":
                voices = service.installed()
                self._json(200, {"ok": bool(voices), "engine": "piper", "voices": voices})
            else:
                self._json(404, {"code": "NOT_FOUND"})

        def do_POST(self) -> None:  # noqa: N802
            if self.path.split("?")[0] != "/tts":
                self._json(404, {"code": "NOT_FOUND"})
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                size = -1
            if size <= 0 or size > MAX_BODY:
                self._json(413 if size > MAX_BODY else 400, {"code": "BAD_BODY"})
                return
            try:
                body = json.loads(self.rfile.read(size))
                master_id = str(body.get("masterId", ""))[:64]
                text = body.get("text")
                if not isinstance(text, str):
                    raise ValueError("text")
            except (ValueError, AttributeError):
                self._json(400, {"code": "BAD_BODY"})
                return
            try:
                audio, hit = service.synthesize(master_id, text, body.get("lengthScale"), body.get("noiseScale"), body.get("noiseW"))
            except ValueError:
                self._json(400, {"code": "BAD_TEXT"})
                return
            except LookupError:
                self._json(503, {"code": "NO_VOICES"})
                return
            except Exception:  # noqa: BLE001
                LOG.exception("Fallo al sintetizar")
                self._json(500, {"code": "SYNTH_FAILED"})
                return
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(audio)))
            self.send_header("X-Cache", "hit" if hit else "miss")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(audio)

    return Handler


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    voices_dir = Path(os.environ.get("PIPER_VOICES_DIR", Path.home() / ".local/share/chessbot/voices"))
    cache_dir = Path(os.environ.get("PIPER_CACHE_DIR", Path.home() / ".cache/chessbot-tts"))
    config_path = Path(os.environ.get("TTS_VOICES_CONFIG", HERE / "voices.json"))
    service = TtsService(voices_dir, cache_dir, config_path)
    installed = service.installed()
    if not installed:
        LOG.warning("No hay voces en %s. Ejecuta scripts/tts/instalar-piper.sh. La pantalla usará la voz del sistema mientras tanto.", voices_dir)
    else:
        LOG.info("Voces instaladas: %s", ", ".join(installed))
        threading.Thread(target=service.warm, daemon=True).start()
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "5002"))
    server = ThreadingHTTPServer((host, port), make_handler(service))
    LOG.info("Voz de ChessBot en http://%s:%d", host, port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
