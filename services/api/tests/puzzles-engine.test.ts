import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { PuzzleCatalog } from '../src/puzzles/catalog';
import { PuzzleEngine, type PuzzlePhase, PuzzleError } from '../src/puzzles/engine';
import { parsePlacement, type Placement, placementOf, squareIndex } from '../src/puzzles/placement';
import { ProgressStore } from '../src/puzzles/progress';
import type { Puzzle } from '../src/puzzles/schemas';
import { SimBoard } from '../src/puzzles/sim-board';
import { enrichPuzzle, type LichessRow } from '../tools/puzzles/lichess';

const DEMO = join(__dirname, '..', 'data', 'puzzles.json');
const demo = PuzzleCatalog.load(DEMO);

/** Un puzzle de demostración con el número de jugadas pedido, recolocado en la casilla de campaña (1, level). */
function slotted(userMoves: number, level = 1, skip = 0): Puzzle {
  const p = demo.puzzles.filter((x) => x.userMoves === userMoves)[skip];
  if (!p) throw new Error(`No hay puzzle de ${userMoves} jugadas en el catálogo de demostración`);
  return { ...p, world: 1, level };
}

const catalogOf = (...puzzles: Puzzle[]) =>
  PuzzleCatalog.fromData({ schemaVersion: 1, generatedAt: 'test', source: 'test', puzzles });

interface Rig {
  engine: PuzzleEngine;
  board: SimBoard;
  progress: ProgressStore;
  events: { type: string; data: unknown }[];
  clock: { t: number };
}

function rig(puzzles: Puzzle[], opts: { delayMs?: number; timeouts?: { setupMs?: number; moveMs?: number; revertMs?: number } } = {}): Rig {
  const board = new SimBoard({ delayMs: opts.delayMs ?? 0 });
  const progress = new ProgressStore(null);
  const events: Rig['events'] = [];
  const clock = { t: 0 };
  const engine = new PuzzleEngine({
    catalog: catalogOf(...puzzles),
    progress,
    port: board,
    emit: (type, data) => events.push({ type, data }),
    now: () => clock.t,
    timeouts: opts.timeouts ?? {},
  });
  return { engine, board, progress, events, clock };
}

const waitPhase = (r: Rig, phase: PuzzlePhase) => vi.waitFor(() => expect(r.engine.snapshot().phase).toBe(phase), { timeout: 3000, interval: 2 });
const phase = (r: Rig) => r.engine.snapshot().phase;
const of = (r: Rig, type: string) => r.events.filter((e) => e.type === type);

/** Una jugada que NO está en `accepts`: mueve una pieza del usuario a una casilla vacía (el simulador no tiene reglas). */
function wrongMove(placement: Placement, color: 'w' | 'b', avoid: readonly string[]): string {
  const cells = parsePlacement(placement);
  const mine = (c: string | null) => c !== null && (c === c.toUpperCase()) === (color === 'w');
  const files = 'abcdefgh';
  const sq = (i: number) => `${files[i % 8]}${8 - Math.floor(i / 8)}`;
  for (let i = 0; i < 64; i++) {
    if (!mine(cells[i] ?? null)) continue;
    for (let j = 0; j < 64; j++) {
      if (cells[j] !== null) continue;
      const uci = `${sq(i)}${sq(j)}`;
      // Una promoción necesitaría sufijo: se evita moviendo solo a casillas que no son última fila para peones.
      const isPawn = cells[i]?.toLowerCase() === 'p';
      if (isPawn && (j < 8 || j >= 56)) continue;
      if (!avoid.includes(uci)) return uci;
    }
  }
  throw new Error('No se encontró una jugada incorrecta');
}

async function solve(r: Rig, p: Puzzle): Promise<void> {
  for (let i = 0; i < p.userMoves; i++) {
    await waitPhase(r, 'USER_TURN');
    expect(r.engine.snapshot().session?.step).toBe(i);
    r.board.human((p.accepts[i] as string[])[0] as string);
  }
  await waitPhase(r, 'COMPLETED');
}

describe('camino feliz', () => {
  it('prepara el tablero, el rival mueve y llega al turno del usuario', async () => {
    const p = slotted(1);
    const r = rig([p]);
    const snap = r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    expect(snap.phase).toBe('SETUP');
    await waitPhase(r, 'USER_TURN');
    const s = r.engine.snapshot().session;
    expect(s?.board.placement).toBe(placementOf(p.startFen));
    expect(s?.board.lastMove).toEqual({ from: p.moves[0]?.slice(0, 2), to: p.moves[0]?.slice(2, 4) });
    expect(r.board.placement).toBe(placementOf(p.startFen));
    expect(r.engine.boardPlacement).toBe(placementOf(p.startFen));
    // El orden de las fases publicadas es el de la máquina de estados.
    const seq = of(r, 'puzzle.state').map((e) => (e.data as { phase: string }).phase);
    expect(seq.filter((x, i) => x !== seq[i - 1])).toEqual(['SETUP', 'OPPONENT_MOVE', 'USER_TURN']);
  });

  it('acertar sin errores ni pistas da 3 estrellas, guarda el progreso y abre el siguiente nivel', async () => {
    const p = slotted(1);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await solve(r, p);
    const res = r.engine.snapshot().session?.result;
    expect(res).toMatchObject({ stars: 3, errors: 0, hintsUsed: 0, unlocked: { world: 1, level: 2 }, persisted: true });
    expect(res?.patterns).toContain('Mate en 1');
    expect(r.progress.stars(1, 1)).toBe(3);
    expect(of(r, 'puzzle.completed')).toHaveLength(1);
    expect(r.engine.boardPlacement).toBe(placementOf(p.endFen));
  });

  it('la jugada hecha en pantalla funciona igual que la hecha en el tablero físico', async () => {
    const p = slotted(1);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    const main = (p.accepts[0] as string[])[0] as string;
    r.engine.moveFromScreen(main.slice(0, 2), main.slice(2, 4), main.slice(4) || undefined);
    await waitPhase(r, 'COMPLETED');
    expect(r.engine.snapshot().session?.result?.stars).toBe(3);
  });

  it('un puzzle de varias jugadas: el rival responde entre una y otra', async () => {
    const p = slotted(2);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    r.board.human((p.accepts[0] as string[])[0] as string);
    await vi.waitFor(() => expect(r.engine.snapshot().session?.step).toBe(1), { timeout: 3000, interval: 2 });
    await waitPhase(r, 'USER_TURN');
    const reply = p.moves[2] as string;
    expect(r.engine.snapshot().session?.board.lastMove).toEqual({ from: reply.slice(0, 2), to: reply.slice(2, 4) });
    r.board.human((p.accepts[1] as string[])[0] as string);
    await waitPhase(r, 'COMPLETED');
    expect(r.engine.snapshot().session?.result?.stars).toBe(3);
  });

  it('un mate alternativo también se acepta y termina el puzzle', async () => {
    const row: LichessRow = {
      id: 'alt1',
      fen: '7k/2p3pp/8/8/8/8/8/RR4K1 b - - 0 1',
      moves: ['c7c6', 'a1a8'],
      rating: 900,
      ratingDeviation: 50,
      popularity: 95,
      nbPlays: 5000,
      themes: ['mateIn1'],
    };
    const p = { ...(enrichPuzzle(row) as Puzzle), world: 1, level: 1 };
    expect(p.accepts[0]).toContain('b1b8');
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    r.board.human('b1b8'); // no es la jugada de la solución, pero también da mate
    await waitPhase(r, 'COMPLETED');
    expect(r.engine.snapshot().session?.result?.stars).toBe(3);
  });

  it('un mate alternativo a mitad de línea termina el puzzle sin esperar más jugadas', async () => {
    const base = slotted(2);
    const alt = wrongMove(placementOf(base.startFen), base.userColor, [(base.accepts[0] as string[])[0] as string]);
    // Se declara aceptada una segunda jugada en el primer paso: es lo que hace la curaduría con un mate alternativo.
    const p: Puzzle = { ...base, accepts: [[(base.accepts[0] as string[])[0] as string, alt], base.accepts[1] as string[]] };
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    r.board.human(alt);
    await waitPhase(r, 'COMPLETED');
    expect(r.engine.snapshot().session?.step).toBe(0);
  });
});

describe('jugada incorrecta', () => {
  it('avisa, devuelve el tablero a como estaba y deja volver a intentar (1 estrella)', async () => {
    const p = slotted(1);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    const before = r.board.placement;
    const bad = wrongMove(before as string, p.userColor, p.accepts[0] as string[]);
    r.board.human(bad);
    expect(of(r, 'puzzle.wrong-move')).toEqual([{ type: 'puzzle.wrong-move', data: { uci: bad, errors: 1 } }]);
    await waitPhase(r, 'REVERTING');
    await waitPhase(r, 'USER_TURN');
    expect(r.board.placement).toBe(before);
    const s = r.engine.snapshot().session;
    expect(s?.errors).toBe(1);
    expect(s?.board.placement).toBe(before);
    // Tras devolver la pieza, el último movimiento mostrado vuelve a ser el del rival, no el error.
    expect(s?.board.lastMove).toEqual({ from: p.moves[0]?.slice(0, 2), to: p.moves[0]?.slice(2, 4) });
    r.board.human((p.accepts[0] as string[])[0] as string);
    await waitPhase(r, 'COMPLETED');
    expect(r.engine.snapshot().session?.result?.stars).toBe(1);
  });

  it('varios errores siguen dando 1 estrella y no bloquean', async () => {
    const p = slotted(1);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    for (let i = 0; i < 3; i++) {
      await waitPhase(r, 'USER_TURN');
      r.board.human(wrongMove(r.board.placement as string, p.userColor, p.accepts[0] as string[]));
      await waitPhase(r, 'REVERTING');
    }
    await waitPhase(r, 'USER_TURN');
    r.board.human((p.accepts[0] as string[])[0] as string);
    await waitPhase(r, 'COMPLETED');
    expect(r.engine.snapshot().session?.result).toMatchObject({ stars: 1, errors: 3 });
    expect(r.progress.isUnlocked(1, 2)).toBe(true);
  });

  it('en un puzzle de varias jugadas el error del segundo paso no reinicia el primero', async () => {
    const p = slotted(2);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    r.board.human((p.accepts[0] as string[])[0] as string);
    await vi.waitFor(() => expect(r.engine.snapshot().session?.step).toBe(1));
    await waitPhase(r, 'USER_TURN');
    const here = r.board.placement as string;
    r.board.human(wrongMove(here, p.userColor, p.accepts[1] as string[]));
    await waitPhase(r, 'REVERTING');
    await waitPhase(r, 'USER_TURN');
    expect(r.engine.snapshot().session?.step).toBe(1);
    expect(r.board.placement).toBe(here);
  });
});

describe('pistas', () => {
  it('la pista 1 orienta sin revelar casilla y la 2 señala la pieza; solo hay dos por jugada', async () => {
    const p = slotted(1);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    const h1 = r.engine.hint();
    expect(h1.level).toBe(1);
    expect(h1.square).toBeUndefined();
    expect(h1.text.length).toBeGreaterThan(10);
    const h2 = r.engine.hint();
    expect(h2).toMatchObject({ level: 2, square: (p.accepts[0] as string[])[0]?.slice(0, 2) });
    expect(() => r.engine.hint()).toThrowError(expect.objectContaining({ code: 'NO_MORE_HINTS' }));
    expect(of(r, 'puzzle.hint')).toHaveLength(2);
  });

  it('las estrellas bajan con las pistas: 1 pista = 2, 2 pistas = 1', async () => {
    for (const [hints, stars] of [
      [1, 2],
      [2, 1],
    ] as const) {
      const p = slotted(1);
      const r = rig([p]);
      r.engine.start({ mode: 'campaign', world: 1, level: 1 });
      await waitPhase(r, 'USER_TURN');
      for (let i = 0; i < hints; i++) r.engine.hint();
      r.board.human((p.accepts[0] as string[])[0] as string);
      await waitPhase(r, 'COMPLETED');
      expect(r.engine.snapshot().session?.result?.stars).toBe(stars);
    }
  });

  it('en un puzzle de varias jugadas se vuelven a tener 2 pistas en cada jugada, pero cuentan todas', async () => {
    const p = slotted(2);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    r.engine.hint();
    r.board.human((p.accepts[0] as string[])[0] as string);
    await vi.waitFor(() => expect(r.engine.snapshot().session?.step).toBe(1));
    await waitPhase(r, 'USER_TURN');
    expect(r.engine.hint().level).toBe(1); // el contador de la jugada se reinició
    r.board.human((p.accepts[1] as string[])[0] as string);
    await waitPhase(r, 'COMPLETED');
    expect(r.engine.snapshot().session?.result).toMatchObject({ hintsUsed: 2, stars: 1 });
  });

  it('el nivel 20 es un reto sin pistas', async () => {
    const p = slotted(2, 20);
    const r = rig([p]);
    for (let l = 1; l <= 19; l++) r.progress.complete(1, l, 3, 1000);
    r.engine.start({ mode: 'campaign', world: 1, level: 20 });
    await waitPhase(r, 'USER_TURN');
    expect(r.engine.snapshot().session?.hintsAllowed).toBe(false);
    expect(() => r.engine.hint()).toThrowError(expect.objectContaining({ code: 'HINTS_DISABLED' }));
  });

  it('no se piden pistas fuera de turno', async () => {
    const r = rig([slotted(1)], { delayMs: 30 });
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    expect(() => r.engine.hint()).toThrowError(expect.objectContaining({ code: 'NOT_USER_TURN' }));
  });
});

describe('niveles', () => {
  it('el nivel 10 muestra el consejo táctico del mundo al superarlo', async () => {
    const p = slotted(2, 10);
    const r = rig([p]);
    for (let l = 1; l <= 9; l++) r.progress.complete(1, l, 3, 1000);
    r.engine.start({ mode: 'campaign', world: 1, level: 10 });
    await solve(r, p);
    expect(r.engine.snapshot().session?.result?.tip).toMatch(/jaques/);
  });

  it('un nivel normal no muestra consejo', async () => {
    const p = slotted(1);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await solve(r, p);
    expect(r.engine.snapshot().session?.result?.tip).toBeNull();
  });

  it('superar el nivel 30 abre el mundo siguiente', async () => {
    const p = slotted(3, 30);
    const r = rig([p]);
    for (let l = 1; l <= 29; l++) r.progress.complete(1, l, 3, 1000);
    r.engine.start({ mode: 'campaign', world: 1, level: 30 });
    await solve(r, p);
    const s = r.engine.snapshot().session;
    expect(s?.kind).toBe('boss');
    expect(s?.result?.unlocked).toEqual({ world: 2, level: 1 });
  });

  it('un nivel bloqueado o inexistente se rechaza', () => {
    const r = rig([slotted(1), slotted(1, 2, 1)]);
    expect(() => r.engine.start({ mode: 'campaign', world: 1, level: 2 })).toThrowError(expect.objectContaining({ code: 'LEVEL_LOCKED' }));
    expect(() => r.engine.start({ mode: 'campaign', world: 2, level: 1 })).toThrowError(expect.objectContaining({ code: 'LEVEL_NOT_FOUND' }));
    expect(r.engine.snapshot().phase).toBe('IDLE');
  });
});

describe('una sola sesión', () => {
  it('no deja empezar otro puzzle mientras hay uno en curso, pero sí tras terminar o abandonar', async () => {
    const p = slotted(1);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    expect(() => r.engine.start({ mode: 'campaign', world: 1, level: 1 })).toThrowError(expect.objectContaining({ code: 'SESSION_ACTIVE' }));
    await solve(r, p);
    expect(() => r.engine.start({ mode: 'campaign', world: 1, level: 1 })).not.toThrow(); // terminada: se puede rejugar
    await waitPhase(r, 'USER_TURN');
    r.engine.abort();
    expect(r.engine.snapshot()).toMatchObject({ phase: 'IDLE', session: null });
    expect(() => r.engine.start({ mode: 'campaign', world: 1, level: 1 })).not.toThrow();
  });

  it('sin sesión no hay jugada ni pista', () => {
    const r = rig([slotted(1)]);
    expect(() => r.engine.moveFromScreen('a1', 'a2')).toThrowError(expect.objectContaining({ code: 'NO_SESSION' }));
    expect(() => r.engine.hint()).toThrowError(expect.objectContaining({ code: 'NO_SESSION' }));
  });
});

describe('jugadas desde la pantalla', () => {
  it('rechaza casilla vacía, pieza del rival y jugadas fuera de turno', async () => {
    const p = slotted(1);
    const r = rig([p], { delayMs: 25 });
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    expect(() => r.engine.moveFromScreen('a1', 'a2')).toThrowError(expect.objectContaining({ code: 'NOT_USER_TURN' }));
    await waitPhase(r, 'USER_TURN');
    const cells = parsePlacement(r.board.placement as string);
    const files = 'abcdefgh';
    const sq = (i: number) => `${files[i % 8]}${8 - Math.floor(i / 8)}`;
    const empty = sq(cells.findIndex((c) => c === null));
    const theirs = sq(cells.findIndex((c) => c !== null && (c === c.toUpperCase()) !== (p.userColor === 'w')));
    expect(() => r.engine.moveFromScreen(empty, 'a1')).toThrowError(expect.objectContaining({ code: 'INVALID_MOVE' }));
    expect(() => r.engine.moveFromScreen(theirs, empty)).toThrowError(expect.objectContaining({ code: 'INVALID_MOVE' }));
    expect(() => r.engine.moveFromScreen('z9', 'a1')).toThrowError(expect.objectContaining({ code: 'INVALID_MOVE' }));
    expect(r.engine.snapshot().phase).toBe('USER_TURN'); // nada de lo anterior gastó el turno
  });

  it('una promoción exige elegir pieza', async () => {
    const row: LichessRow = {
      id: 'promo1',
      fen: '4k3/P7/8/8/8/8/8/4K3 b - - 0 1',
      moves: ['e8d8', 'a7a8q'],
      rating: 900,
      ratingDeviation: 50,
      popularity: 95,
      nbPlays: 5000,
      themes: ['promotion'],
    };
    const enriched = enrichPuzzle(row);
    expect(enriched).not.toBeNull();
    const p = { ...(enriched as Puzzle), world: 1, level: 1 };
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    expect(() => r.engine.moveFromScreen('a7', 'a8')).toThrowError(expect.objectContaining({ code: 'PROMOTION_REQUIRED' }));
    expect(() => r.engine.moveFromScreen('e1', 'e2', 'q')).toThrowError(expect.objectContaining({ code: 'INVALID_MOVE' }));
    r.engine.moveFromScreen('a7', 'a8', 'q');
    await waitPhase(r, 'COMPLETED');
  });

  it('una jugada fuera de turno desde el tablero físico se ignora y se avisa', async () => {
    const p = slotted(1);
    const r = rig([p], { delayMs: 25 });
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    // Esperar a la fase exacta: el robot está moviendo la jugada del rival, no es turno del usuario.
    await waitPhase(r, 'OPPONENT_MOVE');
    r.board.human(wrongMove(r.board.placement as string, p.userColor, []));
    expect(of(r, 'puzzle.ignored-move').length).toBe(1);
    // La persona tocó el tablero mientras el robot trabajaba: el tablero ya no es el esperado y no se sigue.
    await waitPhase(r, 'FAILED_HARDWARE');
  });
});

describe('abandonar y cancelar', () => {
  it('abandonar en pleno movimiento para al robot y la respuesta tardía no toca nada', async () => {
    const p = slotted(1);
    const r = rig([p]);
    r.board.hangNext();
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    expect(phase(r)).toBe('SETUP');
    r.engine.abort();
    await new Promise((res) => setTimeout(res, 30));
    expect(r.engine.snapshot()).toMatchObject({ phase: 'IDLE', session: null });
    expect(of(r, 'puzzle.failed')).toHaveLength(0);
    expect(r.engine.boardPlacement).toBeNull(); // se cortó a medias: no se sabe cómo quedó
  });

  it('tras abandonar, una sesión nueva no se contamina con lo que quedaba de la anterior', async () => {
    const p = slotted(1);
    const r = rig([p], { delayMs: 15 });
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    r.engine.abort();
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    await new Promise((res) => setTimeout(res, 60));
    expect(phase(r)).toBe('USER_TURN');
    expect(of(r, 'puzzle.failed')).toHaveLength(0);
    r.board.human((p.accepts[0] as string[])[0] as string);
    await waitPhase(r, 'COMPLETED');
  });

  it('abandonar un puzzle ya terminado lo descarta', async () => {
    const p = slotted(1);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await solve(r, p);
    r.engine.abort();
    expect(r.engine.snapshot().session).toBeNull();
    expect(r.engine.boardPlacement).toBe(placementOf(p.endFen)); // el tablero sigue como quedó
  });
});

describe('averías del tablero', () => {
  it('si el tablero no confirma a tiempo, falla de forma explícita y se puede reintentar', async () => {
    const p = slotted(1);
    const r = rig([p], { timeouts: { setupMs: 40 } });
    r.board.hangNext();
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'FAILED_HARDWARE');
    expect(r.engine.snapshot().session?.failure).toEqual({ code: 'MOTION_TIMEOUT' });
    expect(of(r, 'puzzle.failed')).toEqual([{ type: 'puzzle.failed', data: { code: 'MOTION_TIMEOUT' } }]);
    expect(r.engine.boardPlacement).toBeNull();
    // Reintentar: la sesión fallida no bloquea y el robot ya responde.
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await solve(r, p);
  });

  it('si el robot informa de un fallo, la sesión se detiene con su código', async () => {
    const r = rig([slotted(1)]);
    r.board.failNext('DEVICE_OFFLINE');
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'FAILED_HARDWARE');
    expect(r.engine.snapshot().session?.failure).toEqual({ code: 'DEVICE_OFFLINE' });
  });

  it('si el tablero confirma otra posición, NO se continúa aunque diga que terminó', async () => {
    const p = slotted(1);
    const r = rig([p]);
    const other = placementOf(demo.puzzles[3]?.fen ?? p.fen);
    r.board.mismatchNext(other);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'FAILED_HARDWARE');
    expect(r.engine.snapshot().session?.failure).toEqual({ code: 'BOARD_STATE_MISMATCH' });
    expect(r.engine.boardPlacement).toBe(other); // se recuerda lo que el tablero dice que hay, no lo esperado
    expect(r.engine.snapshot().session?.board.placement).toBeNull();
  });

  it('una avería mientras se devuelve la pieza también detiene la sesión', async () => {
    const p = slotted(1);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    r.board.failNext('MOTION_FAILED');
    r.board.human(wrongMove(r.board.placement as string, p.userColor, p.accepts[0] as string[]));
    await waitPhase(r, 'FAILED_HARDWARE');
    expect(r.engine.snapshot().session?.failure).toEqual({ code: 'MOTION_FAILED' });
  });
});

describe('cronómetro', () => {
  it('solo cuenta el tiempo en el turno del usuario, no en la preparación ni al devolver la pieza', async () => {
    const p = slotted(1);
    const r = rig([p]);
    r.clock.t = 0;
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN'); // el turno empieza en t = 0
    r.clock.t = 1500;
    r.board.human(wrongMove(r.board.placement as string, p.userColor, p.accepts[0] as string[]));
    r.clock.t = 9000; // el robot tarda "7,5 s" en devolver la pieza: no cuenta
    await waitPhase(r, 'USER_TURN');
    r.clock.t = 9200;
    r.board.human((p.accepts[0] as string[])[0] as string);
    await waitPhase(r, 'COMPLETED');
    expect(r.engine.snapshot().session?.result?.timeMs).toBe(1500 + 200);
    expect(r.progress.record(1, 1)?.bestTimeMs).toBe(1700);
  });
});

describe('lo que el estado deja ver', () => {
  it('nunca incluye la solución ni los datos del puzzle durante la partida', async () => {
    const p = slotted(2);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    r.engine.hint();
    const text = JSON.stringify([r.engine.snapshot(), ...r.events]);
    for (const secret of [...p.accepts.flat(), p.moves[3] as string, p.fen, p.startFen, p.endFen]) {
      expect(text, secret).not.toContain(secret);
    }
    for (const key of ['"moves"', '"accepts"', '"themes"', '"startFen"', '"endFen"']) expect(text).not.toContain(key);
    const hintEvent = of(r, 'puzzle.hint')[0]?.data as { square?: string };
    expect(hintEvent.square).toBeUndefined();
  });

  it('el nombre del patrón solo aparece al completar', async () => {
    const p = slotted(1);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    expect(JSON.stringify(r.engine.snapshot())).not.toContain('Mate en 1');
    r.board.human((p.accepts[0] as string[])[0] as string);
    await waitPhase(r, 'COMPLETED');
    expect(JSON.stringify(r.engine.snapshot())).toContain('Mate en 1');
  });
});

describe('cierre', () => {
  it('cerrar el motor deja de escuchar al tablero y cancela lo pendiente', async () => {
    const p = slotted(1);
    const r = rig([p]);
    r.engine.start({ mode: 'campaign', world: 1, level: 1 });
    await waitPhase(r, 'USER_TURN');
    r.engine.close();
    const before = r.events.length;
    r.board.human((p.accepts[0] as string[])[0] as string);
    expect(r.events.length).toBe(before);
  });
});

it('PuzzleError lleva su código', () => {
  expect(new PuzzleError('NO_SESSION').code).toBe('NO_SESSION');
  expect(squareIndex('a8')).toBe(0);
});
