# stt — entrada por voz (Vosk, local)

Reconoce órdenes habladas sin internet y sin que el audio salga del equipo.

**Nota:** desde la entrega actual no hace falta ejecutar nada de esto: al abrir un ejecutable,
`scripts/voice/instalar-voces.py` descarga el modelo la primera vez y arranca el servicio. Lo de
abajo es la instalación manual en Linux, útil para diagnosticar.

```bash
scripts/stt/instalar-vosk.sh                          # una vez: Vosk + modelo pequeño en español (~50 MB)
VOSK_MODEL=~/.local/share/chessbot/vosk/vosk-model-small-es-0.42 \
  ~/.local/share/chessbot/venv/bin/python scripts/stt/stt_server.py     # puerto 5003
python3 -m unittest scripts/stt/test_stt_server.py -v   # pruebas (sin modelo)
```

La pantalla (botón «Hablar», en la partida) graba, manda el audio a `POST /stt` (la API lo reenvía a este servicio) y ejecuta lo que entiende:
jugadas («caballo efe tres», «e dos e cuatro», «enroque corto», «a siete a ocho corona a dama») y órdenes («pausa», «reanudar», «verificar tablero»,
«parada de emergencia», «me rindo» — esta última siempre pide confirmación en pantalla). El parser (`apps/web/src/services/voice/commands.ts`)
nunca decide si una jugada es legal: solo elige entre las que el núcleo ya dio por legales.

`grammar.json` es el vocabulario cerrado que se le da al reconocedor. Se genera desde `VOICE_GRAMMAR` (un test lo comprueba):
```bash
cd services/api && npx tsx -e "import {VOICE_GRAMMAR as g} from '../../apps/web/src/services/voice/commands.ts'; import {writeFileSync as w} from 'node:fs'; w('../../scripts/stt/grammar.json', JSON.stringify(g,null,1)+'\n')"
```
Si cambias el vocabulario del parser, regenera el archivo.

Micrófono: el visor de Linux solo concede audio (nunca cámara). En un navegador normal hace falta `http://localhost` o HTTPS.
