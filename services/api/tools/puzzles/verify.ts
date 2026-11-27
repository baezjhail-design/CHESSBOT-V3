// Reverificación de un catálogo: reproduce cada puzzle con chess.js y compara con lo guardado.
// Detecta un catálogo editado a mano, generado con datos corruptos o con una versión distinta de las reglas.
import type { CatalogFile } from '../../src/puzzles/schemas.js';
import { LEVELS_PER_WORLD } from '../../src/puzzles/worlds.js';
import { enrichPuzzle } from './lichess.js';

/** Solo disposición y turno: los demás campos de la FEN (enroque, al paso, contadores) pueden variar entre versiones. */
const core = (fen: string) => fen.split(' ').slice(0, 2).join(' ');

export function verifyCatalog(catalog: CatalogFile): string[] {
  const problems: string[] = [];
  for (const p of catalog.puzzles) {
    const again = enrichPuzzle({
      id: p.id,
      fen: p.fen,
      moves: p.moves,
      rating: p.rating,
      ratingDeviation: 0,
      popularity: 100,
      nbPlays: 1_000_000,
      themes: p.themes,
    });
    if (!again) {
      problems.push(`${p.id}: la línea no se puede reproducir con chess.js`);
      continue;
    }
    if (core(again.startFen) !== core(p.startFen)) problems.push(`${p.id}: startFen no coincide`);
    if (core(again.endFen) !== core(p.endFen)) problems.push(`${p.id}: endFen no coincide`);
    if (again.userColor !== p.userColor) problems.push(`${p.id}: userColor no coincide`);
    if (again.pieceCount !== p.pieceCount) problems.push(`${p.id}: pieceCount no coincide`);
    if (JSON.stringify(again.accepts) !== JSON.stringify(p.accepts)) problems.push(`${p.id}: accepts no coincide`);
  }
  // Estructura de la campaña: los huecos bloquean los niveles siguientes, así que se avisan.
  const levels = new Map<number, Set<number>>();
  for (const p of catalog.puzzles) {
    if (p.world === null || p.level === null) continue;
    if (!levels.has(p.world)) levels.set(p.world, new Set());
    levels.get(p.world)?.add(p.level);
  }
  for (const [world, set] of levels) {
    const missing: number[] = [];
    for (let l = 1; l <= LEVELS_PER_WORLD; l++) if (!set.has(l)) missing.push(l);
    const firstGap = missing[0];
    if (firstGap !== undefined && firstGap <= Math.max(...set)) {
      problems.push(`Mundo ${world}: hueco en el nivel ${firstGap}, que bloquea los niveles posteriores`);
    }
  }
  return problems;
}
