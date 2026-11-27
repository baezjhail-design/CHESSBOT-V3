import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Las pantallas se descargan por separado (carga diferida), y con ellas su CSS. Una clase usada por la pantalla A
// pero definida solo en el CSS de la pantalla B se ve bien hasta que alguien abre A sin haber pasado antes por B.
// Esta prueba exige que las clases compartidas vivan en el CSS global.

const SRC = join(__dirname, '..', 'src');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
const files = walk(SRC);
const classesIn = (text: string, re: RegExp) => new Set([...text.matchAll(re)].map((m) => m[1]!));

// CSS que siempre está cargado: el de la aplicación, el de la portada (pantalla inicial) y el compartido.
const GLOBAL = ['styles/base.css', 'styles/tokens.css', 'components/ui.css', 'components/master-crest.css', 'app/shell.css', 'features/board/board.css', 'features/game/lobby.css'];
const LAZY: Record<string, { tsx: string[]; css: string }> = {
  game: { tsx: ['features/game/GameScreen.tsx', 'features/game/MoveList.tsx', 'features/game/PlayerCard.tsx', 'features/game/PhaseTrack.tsx'], css: 'features/game/game.css' },
  diagnostics: { tsx: ['features/diagnostics/DiagnosticsScreen.tsx'], css: 'features/diagnostics/diagnostics.css' },
  settings: { tsx: ['features/settings/SettingsScreen.tsx'], css: 'features/settings/settings.css' },
};
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');
const defined = (cssFiles: string[]) => new Set(cssFiles.flatMap((f) => [...classesIn(read(f), /\.(cb-[a-z0-9_-]+)/g)]));

describe('CSS de pantallas con carga diferida', () => {
  const allCss = files.filter((f) => f.endsWith('.css')).map((f) => f.slice(SRC.length + 1));
  const everything = defined(allCss);
  for (const [name, screen] of Object.entries(LAZY)) {
    it(`${name}: todas las clases que usa están en su CSS o en el global`, () => {
      const used = new Set(screen.tsx.flatMap((f) => [...classesIn(read(f), /['"`\s{](cb-[a-z0-9_-]+)/g)]));
      const available = defined([...GLOBAL, screen.css]);
      // Solo importan las clases que alguna hoja de estilos define (las demás son marcas sin estilo).
      const missing = [...used].filter((c) => everything.has(c) && !available.has(c));
      expect(missing).toEqual([]);
    });
  }
});
