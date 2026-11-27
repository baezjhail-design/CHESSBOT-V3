// Generador de puzzles SINTÉTICOS de demostración, en las mismas filas que el CSV de Lichess.
//
// Existe solo para poder desarrollar la interfaz y probar el motor sin la base de Lichess (que hay que descargar
// aparte). Cada puzzle es un mate forzado real y verificado con `chess.js`, pero NO tiene la calidad de uno de
// Lichess: sale de partidas aleatorias, los ratings son estimados y las etiquetas se limitan a las que se pueden
// comprobar con seguridad (`mateInN` y `backRankMate`). El catálogo que produce lleva `source: "demo-sintetico"`.
//
// Garantía que sí se da: en cada jugada del usuario la solución es ÚNICA entre las jugadas que fuerzan el mate
// (los mates inmediatos alternativos los acepta el catálogo aparte), así no se marca como error una jugada que
// también gana. Limitación: en mates de 3 o más jugadas la búsqueda de continuaciones solo considera jaques.
import { Chess as Pos, normalizeMove, type Position } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import type { Move, NormalMove, Role } from 'chessops/types';
import { makeUci, squareFile, squareFromCoords, squareRank } from 'chessops/util';

import { pieceCount, placementOf } from '../../src/puzzles/placement.js';
import type { LichessRow } from './lichess.js';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PROMOTIONS: Role[] = ['queen', 'rook', 'bishop', 'knight'];

/** Jugadas legales en la forma interna de chessops (el enroque es "rey a la casilla de su torre"). */
function legalMoves(pos: Position): NormalMove[] {
  const out: NormalMove[] = [];
  for (const [from, dests] of pos.allDests()) {
    const piece = pos.board.get(from);
    for (const to of dests) {
      const lastRank = squareRank(to) === 0 || squareRank(to) === 7;
      if (piece?.role === 'pawn' && lastRank) for (const promotion of PROMOTIONS) out.push({ from, to, promotion });
      else out.push({ from, to });
    }
  }
  return out;
}

/** UCI estándar (el enroque como `e1g1`). */
const uciIn = (pos: Position, m: Move) => makeUci(normalizeMove(pos, m));

const played = (pos: Position, m: Move): Position => {
  const next = pos.clone();
  next.play(m);
  return next;
};

interface Option {
  move: NormalMove;
  /** Jugadas propias hasta el mate con la mejor defensa del rival. */
  depth: number;
}

const minDepth = (opts: Option[]) => Math.min(...opts.map((o) => o.depth));

/**
 * Jugadas del bando que mueve que fuerzan mate en `n` jugadas propias o menos. Fuera del primer nivel (o si
 * `fullWidth` es falso) solo se consideran jaques, que es lo normal en mates forzados y mantiene la búsqueda barata.
 */
export function mateOptions(pos: Position, n: number, fullWidth: boolean): Option[] {
  const out: Option[] = [];
  for (const m of legalMoves(pos)) {
    const next = played(pos, m);
    let depth = 0;
    if (next.isCheckmate()) depth = 1;
    else if (n > 1 && (fullWidth || next.isCheck())) {
      const replies = legalMoves(next);
      let worst = replies.length === 0 ? -1 : 0; // sin jugadas y sin mate = ahogado: no sirve
      for (const r of replies) {
        if (worst < 0) break;
        const sub = mateOptions(played(next, r), n - 1, false);
        worst = sub.length === 0 ? -1 : Math.max(worst, minDepth(sub));
      }
      if (worst >= 0) depth = 1 + worst;
    }
    if (depth > 0) out.push({ move: m, depth });
  }
  return out;
}

export interface Line {
  /** [jugada_1, respuesta_1, …, jugada_n] en UCI. */
  ucis: string[];
  /** Posición final (el rival está mateado) y la última jugada, para etiquetar el mate. */
  final: Position;
  last: { role: Role; to: number };
}

/**
 * Línea de solución, o `null` si en algún paso la solución no es única (salvo en el último, donde se aceptan
 * todos los mates).
 */
export function solutionLine(start: Position, n: number): Line | null {
  let pos = start;
  const ucis: string[] = [];
  let last: Line['last'] | null = null;
  for (let remaining = n; remaining >= 1; remaining--) {
    const wins = mateOptions(pos, remaining, true);
    if (wins.length === 0 || minDepth(wins) !== remaining) return null;
    if (remaining >= 2 && wins.length !== 1) return null;
    const main = (wins.find((o) => o.depth === remaining) as Option).move;
    const role = pos.board.get(main.from)?.role as Role;
    ucis.push(uciIn(pos, main));
    pos = played(pos, main);
    last = { role, to: main.to };
    if (remaining === 1) break;
    // El rival se defiende con la jugada que más retrasa el mate.
    let reply: NormalMove | null = null;
    let longest = -1;
    for (const r of legalMoves(pos)) {
      const sub = mateOptions(played(pos, r), remaining - 1, false);
      if (sub.length && minDepth(sub) > longest) {
        longest = minDepth(sub);
        reply = r;
      }
    }
    if (!reply) return null;
    ucis.push(uciIn(pos, reply));
    pos = played(pos, reply);
  }
  return last && pos.isCheckmate() ? { ucis, final: pos, last } : null;
}

/** Mate del pasillo: el rey mateado está en su última fila, encerrado por sus propias piezas, y mata una torre o dama por la fila. */
function isBackRankMate(final: Position, last: Line['last']): boolean {
  const loser = final.turn;
  const king = final.board.kingOf(loser);
  if (king === undefined) return false;
  const rank = loser === 'white' ? 0 : 7;
  if (squareRank(king) !== rank || (last.role !== 'rook' && last.role !== 'queen') || squareRank(last.to) !== rank) return false;
  const ahead = loser === 'white' ? 1 : 6;
  for (const df of [-1, 0, 1]) {
    const file = squareFile(king) + df;
    if (file < 0 || file > 7) continue;
    const sq = squareFromCoords(file, ahead);
    const piece = sq === undefined ? undefined : final.board.get(sq);
    if (!piece || piece.color !== loser) return false;
  }
  return true;
}

function playRandomGame(rand: () => number, maxPlies: number): Position[] {
  let pos: Position = Pos.default();
  const positions: Position[] = [];
  for (let ply = 0; ply < maxPlies && !pos.isEnd(); ply++) {
    const moves = legalMoves(pos);
    // Se favorecen capturas para llegar a finales con pocas piezas, donde hay más mates forzados.
    const weights = moves.map((m) => (pos.board.has(m.to) ? 7 : 1));
    const total = weights.reduce((a, b) => a + b, 0);
    let pick = rand() * total;
    let chosen = moves[moves.length - 1] as NormalMove;
    for (let i = 0; i < moves.length; i++) {
      pick -= weights[i] as number;
      if (pick <= 0) {
        chosen = moves[i] as NormalMove;
        break;
      }
    }
    pos = played(pos, chosen);
    if (ply >= 14) positions.push(pos);
  }
  return positions;
}

export interface DemoOptions {
  seed: number;
  /** Cuántos puzzles de cada longitud de mate (clave = jugadas del usuario). */
  counts: Record<number, number>;
  /** Cuántos puzzles con 6 piezas o menos (para el modo Setup Rápido) hay que garantizar como mínimo. */
  small?: number;
  maxSeconds?: number;
}

export function generateDemoRows(opts: DemoOptions): LichessRow[] {
  const rand = mulberry32(opts.seed);
  const rows: LichessRow[] = [];
  const have: Record<number, number> = {};
  let small = 0;
  const wantSmall = opts.small ?? 0;
  const seen = new Set<string>();
  const deadline = Date.now() + (opts.maxSeconds ?? 600) * 1000;
  const needs = (n: number) => (have[n] ?? 0) < (opts.counts[n] ?? 0);
  const done = () => Object.keys(opts.counts).every((n) => !needs(Number(n))) && small >= wantSmall;

  while (!done() && Date.now() < deadline) {
    for (const base of playRandomGame(rand, 170)) {
      if (done() || Date.now() >= deadline) break;
      if (rand() < 0.35) continue; // no se examinan todas: más variedad entre partidas
      const moves = legalMoves(base);
      // Orden aleatorio de las jugadas del rival: se toma la primera que permita un mate forzado.
      for (let i = moves.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [moves[i], moves[j]] = [moves[j] as NormalMove, moves[i] as NormalMove];
      }
      for (const m0 of moves) {
        const start = played(base, m0);
        if (start.isEnd()) continue;
        const quick = mateOptions(start, 3, false);
        if (quick.length === 0) continue;
        const n = minDepth(quick);
        const startFen = makeFen(start.toSetup());
        const pieces = pieceCount(placementOf(startFen));
        const wantsSmall = pieces <= 6 && small < wantSmall;
        if (!needs(n) && !wantsSmall) continue;
        const key = placementOf(startFen);
        if (seen.has(key)) continue;
        const line = solutionLine(start, n);
        if (!line) continue;
        seen.add(key);
        const themes = [`mateIn${n}`, n === 1 ? 'oneMove' : n === 2 ? 'short' : 'long'];
        if (isBackRankMate(line.final, line.last)) themes.push('backRankMate');
        rows.push({
          id: `demo-${String(rows.length + 1).padStart(4, '0')}`,
          fen: makeFen(base.toSetup()),
          moves: [uciIn(base, m0), ...line.ucis],
          // Rating estimado: crece con la longitud del mate y con las piezas en juego.
          rating: Math.round(600 + 330 * (n - 1) + pieces * 6 + rand() * 120),
          ratingDeviation: 70,
          popularity: 95,
          nbPlays: 5000,
          themes,
        });
        have[n] = (have[n] ?? 0) + 1;
        if (pieces <= 6) small++;
        break; // un puzzle por posición de partida
      }
    }
  }
  return rows;
}

export function rowsToCsv(rows: LichessRow[]): string {
  const head = 'PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags';
  const lines = rows.map((r) =>
    [r.id, r.fen, r.moves.join(' '), r.rating, r.ratingDeviation, r.popularity, r.nbPlays, r.themes.join(' '), '', ''].join(','),
  );
  return `${[head, ...lines].join('\n')}\n`;
}
