import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import stt_server as S

GRAMMAR = ["caballo", "efe", "tres", "[unk]"]


class FakeRec:
    last_grammar = None

    def __init__(self, rate, grammar):
        FakeRec.last_grammar = (rate, grammar)
        self.bytes = 0

    def AcceptWaveform(self, pcm):  # noqa: N802
        self.bytes = len(pcm)
        return True

    def FinalResult(self):  # noqa: N802
        return json.dumps({"text": "caballo [unk] efe tres"})


class Base(unittest.TestCase):
    def setUp(self):
        self.service = S.SttService(Path(tempfile.mkdtemp()) / "modelo", GRAMMAR, FakeRec)
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), S.make_handler(self.service))
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.httpd.server_port}"

    def tearDown(self):
        self.httpd.shutdown()

    def post(self, body: bytes):
        req = urllib.request.Request(self.url + "/stt", data=body, method="POST", headers={"Content-Type": "application/octet-stream"})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())


class TestServer(Base):
    def test_health(self):
        with urllib.request.urlopen(self.url + "/stt/health") as r:
            self.assertTrue(json.loads(r.read())["ok"])

    def test_reconoce_y_quita_unk(self):
        status, body = self.post(b"\x00\x01" * 16000)
        self.assertEqual((status, body["text"]), (200, "caballo efe tres"))
        self.assertEqual(FakeRec.last_grammar[0], 16000)
        self.assertEqual(json.loads(FakeRec.last_grammar[1]), GRAMMAR)

    def test_audio_demasiado_corto_no_reconoce(self):
        self.assertEqual(self.post(b"\x00\x01" * 100), (200, {"text": ""}))

    def test_audio_demasiado_largo(self):
        status, body = self.post(b"\x00" * (S.MAX_BYTES + 2))
        self.assertEqual((status, body["code"]), (413, "BAD_BODY"))

    def test_longitud_impar(self):
        status, body = self.post(b"\x00" * 16001)
        self.assertEqual((status, body["code"]), (400, "BAD_AUDIO"))

    def test_sin_modelo(self):
        svc = S.SttService(Path("/no/existe"), GRAMMAR)
        self.assertFalse(svc.ready)


class FallbackRec:
    """La gramática cerrada no oye nada y el dictado libre sí: comprueba el segundo intento."""

    calls: list = []

    def __init__(self, rate, grammar):
        FallbackRec.calls.append(grammar)
        self.n = len(FallbackRec.calls)

    def AcceptWaveform(self, pcm):  # noqa: N802
        return True

    def FinalResult(self):  # noqa: N802
        return json.dumps({"text": "" if self.n == 1 else "mueve el caballo a efe tres"})


class TestFallbackLibre(unittest.TestCase):
    def test_reintenta_sin_gramatica_cuando_la_cerrada_no_oye_nada(self):
        FallbackRec.calls = []
        svc = S.SttService(Path(tempfile.mkdtemp()), GRAMMAR, FallbackRec)
        self.assertEqual(svc.recognize(b"\x00\x01" * 16000), "mueve el caballo a efe tres")
        self.assertEqual(len(FallbackRec.calls), 2)
        self.assertIsNone(FallbackRec.calls[1])


class TestGrammarFile(unittest.TestCase):
    def test_grammar_json_es_lista_de_palabras(self):
        g = json.loads((Path(__file__).parent / "grammar.json").read_text(encoding="utf-8"))
        self.assertIn("[unk]", g)
        self.assertTrue(all(isinstance(w, str) and w for w in g))
        self.assertEqual(len(g), len(set(g)))  # sin duplicados: antes había dos 'a'
        # Todas las variantes que el parser acepta tienen que estar en el vocabulario.
        for w in ("detente", "reanuda", "enrocar", "verifica", "abandono", "rendirme"):
            self.assertIn(w, g)


class AlternativesRec:
    """Vosk con SetMaxAlternatives: devuelve varias hipótesis, la primera no es la mejor en la gramática."""

    def __init__(self, rate, grammar):
        self.max = 0

    def SetMaxAlternatives(self, n):  # noqa: N802
        self.max = n

    def AcceptWaveform(self, pcm):  # noqa: N802
        return True

    def FinalResult(self):  # noqa: N802
        return json.dumps({"alternatives": [{"text": "[unk] caballo efe tres"}, {"text": "caballo efe tres"}, {"text": "caballo efe tres"}, {"text": "cabalo efe trés"}]})


class TestAlternativas(unittest.TestCase):
    def test_devuelve_hipotesis_sin_duplicados_ni_unk(self):
        svc = S.SttService(Path(tempfile.mkdtemp()), GRAMMAR, AlternativesRec)
        self.assertEqual(svc.recognize_all(b"\x00\x01" * 16000), ["caballo efe tres", "cabalo efe trés"])

    def test_recognize_sigue_devolviendo_la_mejor(self):
        svc = S.SttService(Path(tempfile.mkdtemp()), GRAMMAR, AlternativesRec)
        self.assertEqual(svc.recognize(b"\x00\x01" * 16000), "caballo efe tres")

    def test_respuesta_http_incluye_alternativas_y_text_como_antes(self):
        svc = S.SttService(Path(tempfile.mkdtemp()), GRAMMAR, AlternativesRec)
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), S.make_handler(svc))
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            req = urllib.request.Request(f"http://127.0.0.1:{httpd.server_port}/stt", data=b"\x00\x01" * 16000, method="POST", headers={"Content-Type": "application/octet-stream"})
            with urllib.request.urlopen(req) as r:
                body = json.loads(r.read())
        finally:
            httpd.shutdown()
        self.assertEqual(body["text"], "caballo efe tres")
        self.assertEqual(body["alternatives"], ["caballo efe tres", "cabalo efe trés"])


if __name__ == "__main__":
    unittest.main()
