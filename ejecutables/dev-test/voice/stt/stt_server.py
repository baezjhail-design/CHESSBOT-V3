#!/usr/bin/env python3
"""Reconocimiento de voz local para ChessBot (Vosk). El audio no sale del equipo.

    GET  /stt/health   {"ok": true, "model": "vosk-model-small-es-0.42"}
    POST /stt          cuerpo: PCM 16 bits, mono, 16 kHz (application/octet-stream)  ->  {"text": "caballo efe tres"}

El primer intento usa una gramática cerrada (grammar.json: letras, números, piezas, órdenes
y palabras de relleno), mucho más fiable que el dictado libre con un modelo pequeño. Si esa
gramática no devuelve nada —por ejemplo, una frase natural con palabras de más— se reintenta
una vez SIN gramática: la pantalla ya filtra lo que no entiende y decide la legalidad.
Variables: HOST (127.0.0.1), PORT (5003), VOSK_MODEL (ruta del modelo), STT_GRAMMAR.
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable

LOG = logging.getLogger("chessbot-stt")
HERE = Path(__file__).resolve().parent
RATE = 16000
MAX_SECONDS = 10
MAX_BYTES = RATE * 2 * MAX_SECONDS
MIN_BYTES = RATE * 2 // 5  # menos de 0,2 s no es una orden
MAX_ALTERNATIVES = 3  # hipótesis que se devuelven: la pantalla prueba la primera que sea una orden válida


def _clean(text: str) -> str:
    text = " ".join(w for w in str(text).split() if w != "[unk]")
    return re.sub(r"\s+", " ", text).strip().lower()


class SttService:
    """`recognizer_factory(pcm_rate, grammar_json)` devuelve algo con AcceptWaveform/FinalResult (la interfaz de Vosk)."""

    def __init__(self, model_dir: Path, grammar: list[str], recognizer_factory: Callable[[int, str], Any] | None = None) -> None:
        self.model_dir = model_dir
        self.grammar_json = json.dumps(grammar, ensure_ascii=False)
        self._factory = recognizer_factory
        self._lock = threading.Lock()  # un modelo de Vosk no se comparte entre hilos de forma segura
        self._model: Any = None

    @property
    def ready(self) -> bool:
        return self._factory is not None or self.model_dir.is_dir()

    def _make(self, free: bool = False) -> Any:
        # La firma del factory se mantiene (rate, grammar_json) para no romper las pruebas.
        grammar_json = None if free else self.grammar_json
        if self._factory is not None:
            return self._factory(RATE, grammar_json)
        from vosk import KaldiRecognizer, Model, SetLogLevel  # import tardío: el servidor arranca aunque falte

        if self._model is None:
            SetLogLevel(-1)
            self._model = Model(str(self.model_dir))
        if grammar_json is None:
            return KaldiRecognizer(self._model, RATE)  # dictado libre
        return KaldiRecognizer(self._model, RATE, grammar_json)

    def _once(self, pcm: bytes, free: bool) -> list[str]:
        """Hipótesis de un intento, de la más probable a la menos. Con Vosk pide varias alternativas."""
        rec = self._make(free)
        set_alternatives = getattr(rec, "SetMaxAlternatives", None)
        if callable(set_alternatives):
            set_alternatives(MAX_ALTERNATIVES)
        rec.AcceptWaveform(pcm)
        data = json.loads(rec.FinalResult())
        raw = data.get("alternatives")
        if isinstance(raw, list) and raw:
            texts = [str(a.get("text", "")) for a in raw if isinstance(a, dict)]
        else:
            texts = [str(data.get("text", ""))]
        out: list[str] = []
        for text in texts:
            clean = _clean(text)
            if clean and clean not in out:
                out.append(clean)
        return out

    def recognize_all(self, pcm: bytes) -> list[str]:
        """Varias hipótesis ordenadas. Vacía si no se oyó nada."""
        if len(pcm) < MIN_BYTES:
            return []
        if len(pcm) > MAX_BYTES or len(pcm) % 2:
            raise ValueError("audio")
        with self._lock:
            hypotheses = self._once(pcm, False)
            if not hypotheses:
                # La gramática cerrada es muy precisa con órdenes limpias, pero una frase
                # natural ("mueve el caballo a efe tres") puede dejarla en blanco. Un segundo
                # intento sin gramática rescata esas órdenes: la pantalla ya filtra lo que
                # no entiende y nunca decide si una jugada es legal.
                hypotheses = self._once(pcm, True)
        return hypotheses[:MAX_ALTERNATIVES]

    def recognize(self, pcm: bytes) -> str:
        hypotheses = self.recognize_all(pcm)
        return hypotheses[0] if hypotheses else ""


def make_handler(service: SttService) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        server_version = "chessbot-stt"

        def log_message(self, *_: Any) -> None:  # silencio: las órdenes de voz son privadas
            return

        def _json(self, code: int, body: dict[str, Any]) -> None:
            data = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:  # noqa: N802
            if self.path.split("?")[0] == "/stt/health":
                self._json(200, {"ok": service.ready, "model": service.model_dir.name})
            else:
                self._json(404, {"code": "NOT_FOUND"})

        def do_POST(self) -> None:  # noqa: N802
            if self.path.split("?")[0] != "/stt":
                return self._json(404, {"code": "NOT_FOUND"})
            if not service.ready:
                return self._json(503, {"code": "NO_MODEL"})
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                return self._json(400, {"code": "BAD_BODY"})
            if length <= 0 or length > MAX_BYTES:
                return self._json(413 if length > MAX_BYTES else 400, {"code": "BAD_BODY"})
            try:
                # Un cliente que anuncia más bytes de los que manda no debe dejar el hilo
                # colgado esperando eternamente a leer el cuerpo.
                self.connection.settimeout(10)
                pcm = self.rfile.read(length)
            except (TimeoutError, OSError):
                return self._json(400, {"code": "BAD_BODY"})
            try:
                hypotheses = service.recognize_all(pcm)
            except ValueError:
                return self._json(400, {"code": "BAD_AUDIO"})
            except Exception:  # noqa: BLE001
                LOG.exception("Fallo al reconocer")
                return self._json(500, {"code": "STT_FAILED"})
            body: dict[str, Any] = {"text": hypotheses[0] if hypotheses else ""}
            if hypotheses:
                body["alternatives"] = hypotheses  # de la más probable a la menos; "text" sigue siendo la primera
            self._json(200, body)

    return Handler


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    model = Path(os.environ.get("VOSK_MODEL", Path.home() / ".local/share/chessbot/vosk/vosk-model-small-es-0.42"))
    grammar = json.loads(Path(os.environ.get("STT_GRAMMAR", HERE / "grammar.json")).read_text(encoding="utf-8"))
    service = SttService(model, grammar)
    if not service.ready:
        LOG.warning("No hay modelo en %s. Ejecuta scripts/stt/instalar-vosk.sh. Sin él, la pantalla no muestra el botón de voz.", model)
    host, port = os.environ.get("HOST", "127.0.0.1"), int(os.environ.get("PORT", "5003"))
    LOG.info("Escuchando en %s:%s", host, port)
    ThreadingHTTPServer((host, port), make_handler(service)).serve_forever()


if __name__ == "__main__":
    main()
