"""Pruebas del servidor de voz sin modelos reales: una voz de mentira escribe un tono en vez de hablar.
Ejecutar:  python3 -m unittest scripts/tts/test_piper_tts_server.py   (desde la raíz del repositorio)
"""

import json
import sys
import tempfile
import threading
import types
import unittest
import urllib.error
import urllib.request
import wave
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import piper_tts_server as srv  # noqa: E402

CALLS: list[dict] = []


class FakeVoice:
    def __init__(self, name: str) -> None:
        self.name = name

    def synthesize_wav(self, text, wav_file, syn_config=None):
        CALLS.append({"voice": self.name, "text": text, "cfg": syn_config})
        wav_file.setnchannels(1)
        wav_file.setsampwidth(2)
        wav_file.setframerate(22050)
        wav_file.writeframes(b"\x00\x10" * 2205)


class FakeSynthesisConfig:
    def __init__(self, **kw):
        self.__dict__.update(kw)


def install_fake_piper():
    mod = types.ModuleType("piper")
    mod.PiperVoice = types.SimpleNamespace(load=lambda model, config_path=None: FakeVoice(Path(model).stem))
    mod.SynthesisConfig = FakeSynthesisConfig
    sys.modules["piper"] = mod


class ServiceTests(unittest.TestCase):
    def setUp(self):
        install_fake_piper()
        CALLS.clear()
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.voices = root / "voices"
        self.voices.mkdir()
        # El juego real de modelos: dos 'high' y un modelo con dos hablantes (M/F).
        for name in ["es_AR-daniela-high", "es_MX-claude-high", "es_ES-sharvard-medium", "es_ES-davefx-medium"]:
            (self.voices / f"{name}.onnx").write_bytes(b"x")
            meta = {"num_speakers": 2, "speaker_id_map": {"M": 0, "F": 1}} if name == "es_ES-sharvard-medium" else {}
            (self.voices / f"{name}.onnx.json").write_text(json.dumps(meta))
        cfg = root / "voices.json"
        cfg.write_text(json.dumps({
            "default": "es_MX-claude-high",
            "masters": {
                "capablanca": {"voz": "es_MX-claude-high", "length": 1.0},
                "menchik": {"voz": "es_ES-sharvard-medium", "speaker": 1, "length": 1.12, "noise": -0.08},
                "polgar": {"voz": "es_AR-daniela-high", "length": 1.0},
                "fischer": {"voz": "es_ES-davefx-medium", "noise": -0.12},
                "tal": {"voz": "es_ES-sharvard-medium", "speaker": 0, "length": 0.94},
                "sinvoz": {"voz": "es_MX-ald-medium", "speaker": 3, "length": 0.94},  # no instalada
            },
        }))
        self.svc = srv.TtsService(self.voices, root / "cache", cfg)

    def tearDown(self):
        self.tmp.cleanup()

    def test_cada_maestro_usa_su_voz_y_las_mujeres_su_hablante(self):
        self.svc.synthesize("capablanca", "Hola.", None, None, None)
        self.svc.synthesize("menchik", "Hola.", None, None, None)
        self.svc.synthesize("polgar", "Hola.", None, None, None)
        self.assertEqual([c["voice"] for c in CALLS], ["es_MX-claude-high", "es_ES-sharvard-medium", "es_AR-daniela-high"])
        self.assertEqual(CALLS[1]["cfg"].speaker_id, 1)  # hablante F de sharvard

    def test_voz_ausente_cae_a_la_de_por_defecto_sin_usar_su_hablante(self):
        self.svc.synthesize("sinvoz", "Jaque.", None, None, None)
        self.assertEqual(CALLS[0]["voice"], "es_MX-claude-high")
        self.assertIsNone(CALLS[0]["cfg"].speaker_id)

    def test_maestro_desconocido_recibe_siempre_la_misma_voz(self):
        for _ in range(3):
            self.svc.synthesize("nuevo", "Hola.", None, None, None)
            self.svc._prune()
        voices = {c["voice"] for c in CALLS}
        self.assertEqual(len(voices), 1)
        self.assertEqual(self.svc.resolve("nuevo")["voz"], self.svc.resolve("nuevo")["voz"])

    def test_la_velocidad_pedida_se_combina_con_la_del_maestro(self):
        self.svc.synthesize("menchik", "Despacio.", 0.5, None, None)
        self.assertAlmostEqual(CALLS[0]["cfg"].length_scale, 0.56, places=2)

    def test_valores_absurdos_se_acotan(self):
        self.svc.synthesize("capablanca", "x", 99, -5, float("nan"))
        cfg = CALLS[0]["cfg"]
        self.assertLessEqual(cfg.length_scale, 2.0)
        self.assertGreaterEqual(cfg.noise_scale, 0.0)
        self.assertTrue(0.0 <= cfg.noise_w_scale <= 1.5)

    def test_el_sesgo_de_caracter_se_suma_a_la_variacion_de_la_pantalla(self):
        self.svc.synthesize("fischer", "Hola.", None, 0.7, 0.8)
        self.svc.synthesize("capablanca", "Hola.", None, 0.7, 0.8)
        # Fischer es deliberadamente mas estable y monotono.
        self.assertLess(CALLS[0]["cfg"].noise_scale, CALLS[1]["cfg"].noise_scale)

    def test_la_puntuacion_llega_al_sintetizador(self):
        self.assertEqual(srv.normalize_text("  ¡¡Jaque!!  ¿Seguro?…  "), "¡Jaque! ¿Seguro?...")
        self.assertEqual(srv.normalize_text("Cierre; aqui: bien"), "Cierre, aqui, bien")
        self.svc.synthesize("tal", "¿Seguro? ¡Jaque!", None, None, None)
        self.assertEqual(CALLS[0]["text"], "¿Seguro? ¡Jaque!")

    def test_warm_calienta_tambien_el_modelo_multihablante(self):
        self.svc.warm()
        self.assertTrue(any(c["voice"] == "es_ES-sharvard-medium" and c["cfg"].speaker_id == 0 for c in CALLS))

    def test_la_misma_frase_sale_de_la_cache(self):
        _, first = self.svc.synthesize("capablanca", "Buenas.", 1.0, 0.6, 0.7)
        _, second = self.svc.synthesize("capablanca", "Buenas.", 1.0, 0.6, 0.7)
        self.assertEqual((first, second), (False, True))
        self.assertEqual(len(CALLS), 1)

    def test_texto_vacio_y_sin_voces(self):
        with self.assertRaises(ValueError):
            self.svc.synthesize("capablanca", "   ", None, None, None)
        for f in self.voices.iterdir():
            f.unlink()
        with self.assertRaises(LookupError):
            self.svc.synthesize("capablanca", "Hola", None, None, None)

    def test_el_wav_es_valido(self):
        data, _ = self.svc.synthesize("capablanca", "Hola.", None, None, None)
        path = Path(self.tmp.name) / "o.wav"
        path.write_bytes(data)
        with wave.open(str(path)) as w:
            self.assertEqual((w.getnchannels(), w.getframerate()), (1, 22050))


class HttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        install_fake_piper()
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name)
        voices = root / "v"
        voices.mkdir()
        (voices / "es_MX-claude-high.onnx").write_bytes(b"x")
        (voices / "es_MX-claude-high.onnx.json").write_text("{}")
        cfg = root / "c.json"
        cfg.write_text(json.dumps({"default": "es_MX-claude-high", "masters": {}}))
        cls.service = srv.TtsService(voices, root / "cache", cfg)
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), srv.make_handler(cls.service))
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.tmp.cleanup()

    def post(self, body, raw=None):
        req = urllib.request.Request(f"{self.base}/tts", data=raw if raw is not None else json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        return urllib.request.urlopen(req, timeout=5)

    def test_health(self):
        with urllib.request.urlopen(f"{self.base}/tts/health", timeout=5) as r:
            data = json.load(r)
        self.assertTrue(data["ok"])
        self.assertEqual(data["voices"], ["es_MX-claude-high"])

    def test_sintetiza_y_devuelve_wav(self):
        with self.post({"masterId": "tal", "text": "¡Jaque!"}) as r:
            self.assertEqual(r.headers["Content-Type"], "audio/wav")
            self.assertEqual(r.read()[:4], b"RIFF")

    def test_peticiones_malas_reciben_error_claro(self):
        for body, raw, code in [({"masterId": "tal"}, None, 400), (None, b"no es json", 400), ({"masterId": "tal", "text": "  "}, None, 400), (None, b"x" * 5000, 413)]:
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                self.post(body, raw)
            self.assertEqual(ctx.exception.code, code)

    def test_ruta_desconocida(self):
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(f"{self.base}/otra", timeout=5)
        self.assertEqual(ctx.exception.code, 404)


if __name__ == "__main__":
    unittest.main()
