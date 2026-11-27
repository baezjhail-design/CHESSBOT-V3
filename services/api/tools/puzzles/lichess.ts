// Lectura del CSV de puzzles de Lichess y conversión al formato del catálogo.
//
// Esta es la ÚNICA parte del proyecto que usa un motor de reglas (`chess.js`, dependencia de desarrollo):
// precalcula lo que el motor de puzzles en tiempo de ejecución no debe calcular por su cuenta (la posición
// tras la jugada del rival, los mates alternativos y las posiciones inicial y final).
//
// Formato de Lichess: PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags
// `FEN` es la posición ANTES de la jugada del rival; `Moves` empieza por esa jugada y alterna.
import { Chess } from 'chess.js';

import { pieceCount, placementOf } from '../../src/puzzles/placement.js';
import { type Puzzle, puzzleSchema } from '../../src/puzzles/schemas.js';

export interface LichessRow {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  ratingDeviation: number;
  popularity: number;
  nbPlays: number;
  themes: string[];
}

/** Divide una línea CSV respetando comillas dobles. */
export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** `null` para la cabecera, líneas vacías o filas mal formadas. */
export function parseLichessLine(line: string): LichessRow | null {
  const f = parseCsvLine(line.trim());
  if (f.length < 8 || f[0] === 'PuzzleId') return null;
  const [id, fen, moves, rating, rd, pop, plays, themes] = f as [string, string, string, string, string, string, string, string];
  const r = Number(rating);
  if (!id || !fen || !moves || !Number.isFinite(r)) return null;
  return {
    id,
    fen,
    moves: moves.trim().split(/\s+/),
    rating: Math.round(r),
    ratingDeviation: Number(rd),
    popularity: Number(pop),
    nbPlays: Number(plays),
    themes: themes.trim() ? themes.trim().split(/\s+/) : [],
  };
}

const uciOf = (m: { from: string; to: string; promotion?: string | undefined }) => `${m.from}${m.to}${m.promotion ?? ''}`;

function play(chess: Chess, uci: string): void {
  chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci.slice(4) : undefined });
}

/** Todas las jugadas legales que dan jaque mate en la posición actual, en UCI. */
export function matingMoves(chess: Chess): string[] {
  const out: string[] = [];
  for (const m of chess.moves({ verbose: true })) {
    chess.move(m);
    if (chess.isCheckmate()) out.push(uciOf(m));
    chess.undo();
  }
  return out;
}

/**
 * Convierte una fila de Lichess en un puzzle del catálogo. Devuelve `null` si la línea no es jugable
 * (jugada ilegal, longitud impar) o si el resultado no supera la validación del catálogo.
 */
export function enrichPuzzle(row: LichessRow): Puzzle | null {
  if (row.moves.length < 2 || row.moves.length % 2 !== 0) return null;
  try {
    const chess = new Chess(row.fen);
    play(chess, row.moves[0] as string);
    const startFen = chess.fen();
    const userColor = chess.turn();
    const accepts: string[][] = [];
    for (let i = 1; i < row.moves.length; i += 2) {
      const main = row.moves[i] as string;
      // Lichess da por buena cualquier jugada que dé mate, no solo la de la solución.
      const alternatives = matingMoves(chess).filter((m) => m !== main);
      accepts.push([main, ...alternatives]);
      play(chess, main);
      if (i + 1 < row.moves.length) play(chess, row.moves[i + 1] as string);
    }
    const candidate = {
      id: row.id,
      fen: row.fen,
      moves: row.moves,
      startFen,
      endFen: chess.fen(),
      userColor,
      accepts,
      rating: row.rating,
      themes: row.themes,
      pieceCount: pieceCount(placementOf(startFen)),
      userMoves: row.moves.length / 2,
      world: null,
      level: null,
    };
    const parsed = puzzleSchema.safeParse(candidate);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
