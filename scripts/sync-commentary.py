#!/usr/bin/env python3
"""Sincroniza el repertorio de comentarios desde su única fuente de verdad.

Fuente: services/api/data/commentary.json (la API lo lee en ejecución).
Destinos:
  - services/api/bundle/data/commentary.json           (entrega empaquetada de la API)
  - ejecutables/chessbot-linux-x86_64/server/data/     (copia que se distribuye)
  - apps/web/src/services/voice/phrases.ts              (MASTER_LINES, RIVALRIES, GENERIC_LINES)

Tras editar el JSON ejecuta:  python3 scripts/sync-commentary.py
Los tests (tests/commentary-sync.test.ts en la web) comprueban que todo coincide.
"""
from __future__ import annotations

import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "services/api/data/commentary.json"
COPIES = [
    ROOT / "services/api/bundle/data/commentary.json",
    ROOT / "ejecutables/chessbot-linux-x86_64/server/data/commentary.json",
]
PHRASES = ROOT / "apps/web/src/services/voice/phrases.ts"
MASTERS = ["capablanca", "tal", "menchik", "polgar", "fischer"]


def replace_const(text: str, name: str, value: object) -> str:
    """Sustituye el objeto literal de `export const NAME ... = { ... };` y deja el `;` final.

    La llave de cierre del objeto es la única que va en columna cero: los objetos anidados se
    indentan al volcar el JSON, así que no hay confusión posible.
    """
    start = text.index(f"export const {name}")
    open_brace = text.index("= {", start) + 2
    close_brace = text.index("\n}", open_brace) + 1
    after = text[close_brace + 1:]
    if not after.startswith(";"):
        after = ";" + after
    return text[:open_brace] + json.dumps(value, ensure_ascii=False, indent=2) + after


def main() -> None:
    src = json.loads(SOURCE.read_text(encoding="utf-8"))
    for dst in COPIES:
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(SOURCE, dst)
        print("copiado", dst.relative_to(ROOT))
    text = PHRASES.read_text(encoding="utf-8")
    text = replace_const(text, "MASTER_LINES", {k: src[k] for k in MASTERS})
    text = replace_const(text, "RIVALRIES", src["rivalries"])
    text = replace_const(text, "GENERIC_LINES", src["generic"])
    PHRASES.write_text(text, encoding="utf-8")
    print("regenerado", PHRASES.relative_to(ROOT))


if __name__ == "__main__":
    main()
