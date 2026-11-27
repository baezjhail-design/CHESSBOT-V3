// Modos libres: Clásico (Elo), Setup Rápido (cercanía física) y Caza de Errores (reloj y solución forzada).
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { PuzzleCatalog } from '../src/puzzles/catalog';
import { PuzzleEngine, PuzzleError, QUICK_MAX_PIECES, RATED_WINDOW, type StartSpec } from '../src/puzzles/engine';
import { parsePlacement, placementOf, setupDistance } from '../src/puzzles/placement';
import { INITIAL_ELO, K_PROVISIONAL, K_STABLE, PROVISIONAL_GAMES, ProgressStore } from '../src/puzzles/progress';
import type { Puzzle } from '../src/puzzles/schemas';
import { SimBoard } from '../src/puzzles/sim-board';

const DEMO = join(__dirname, '..', 'data', 'puzzles.json');
const demo = PuzzleCatalog.load(DEMO);

interface Rig {
  engine: PuzzleEngine;
  board: SimBoard;
  progress: ProgressStore;
  events: { type: string; data: any }[];
}

function rig(opts: { random?: () => number; timedLimitMs?: number; catalog?: PuzzleCatalog; delayMs?: number } = {}): Rig {
  const board = new SimBoard({ delayMs: opts.delayMs ?? 0 });
  const progress = new ProgressStore(null);
  const events: Rig['events'] = [];
  const engine = new PuzzleEngine({
    catalog: opts.catalog ?? demo,
    progress,
    port: board,
    emit: (type, data) => events.push({ type, data }),
    random: opts.random ?? (() => 0),
    timedLimitMs: opts.timedLimitMs,
  });
  return { engine, board, progress, events };
}

const phaseOf = (r: Rig) => r.engine.snapshot().phase;
async function waitPhase(r: Rig, phase: string, ms = 3000) {
  await vi.waitFor(() => expect(phaseOf(r)).toBe(phase), { timeout: ms, interval: 2 });
}
/** Resuelve un puzzle entero con la solución, sin errores. */
async function solveAll(r: Rig, p: Puzzle) {
  for (let i = 0; i < p.userMoves; i++) {
    await waitPhase(r, 'USER_TURN');
    r.board.human((p.accepts[i] as string[])[0] as string);
  }
  await waitPhase(r, 'COMPLETED');
}
const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

const current = (r: Rig, from: PuzzleCatalog = demo): Puzzle => {
  const id = r.engine.snapshot().session?.puzzleId;
  const p = from.puzzles.find((x) => x.id === id);
  if (!p) throw new Error('puzzle actual no encontrado');
  return p;
};

describe('Clásico (Elo)', () => {
  it('elige puzzles dentro de la ventana de rating del jugador', () => {
    const r = rig({ random: () => 0.999 });
    r.engine.start({ mode: 'rated' });
    const p = current(r);
    expect(Math.abs(p.rating - INITIAL_ELO)).toBeLessThanOrEqual(RATED_WINDOW);
    expect(r.engine.snapshot().session?.mode).toBe('rated');
    expect(r.engine.snapshot().session?.world).toBeNull();
  });

  it('acertar sin errores ni pistas sube el Elo según la fórmula estándar (K provisional)', async () => {
    const r = rig();
    r.engine.start({ mode: 'rated' });
    const p = current(r);
    await solveAll(r, p);
    const expected = 1 / (1 + 10 ** ((p.rating - INITIAL_ELO) / 400));
    const after = Math.round(INITIAL_ELO + K_PROVISIONAL * (1 - expected));
    expect(r.engine.snapshot().session?.result).toMatchObject({ outcome: 'solved', elo: { before: INITIAL_ELO, after }, persisted: true });
    expect(r.progress.player).toEqual({ elo: after, games: 1 });
    expect(r.progress.totalStars()).toBe(0); // Clásico no toca la campaña
  });

  it('un error baja el Elo y las pistas dan medio punto', async () => {
    const r = rig();
    r.engine.start({ mode: 'rated' });
    const p = current(r);
    await waitPhase(r, 'USER_TURN');
    await waitPhase(r, 'USER_TURN');
    r.board.human(wrongMoveFor(r, p));
    await waitPhase(r, 'REVERTING');
    await solveAll(r, p); // tras devolver la pieza, se resuelve el puzzle entero
    expect(r.engine.snapshot().session?.result?.errors).toBe(1);
    expect(r.engine.snapshot().session?.result?.elo?.after).toBeLessThan(INITIAL_ELO);

    const r2 = rig();
    r2.engine.start({ mode: 'rated' });
    const p2 = current(r2);
    await waitPhase(r2, 'USER_TURN');
    r2.engine.hint();
    await solveAll(r2, p2);
    const half = Math.round(INITIAL_ELO + K_PROVISIONAL * (0.5 - (1 / (1 + 10 ** ((p2.rating - INITIAL_ELO) / 400)))));
    expect(r2.engine.snapshot().session?.result?.elo?.after).toBe(half);
  });

  it('el factor K baja a 20 tras las partidas provisionales', () => {
    const pr = new ProgressStore(null);
    expect(pr.rate(1200, 1).after).toBe(1200 + K_PROVISIONAL / 2);
    for (let i = 1; i < PROVISIONAL_GAMES; i++) pr.rate(1200, 0.5);
    const before = pr.player.elo;
    const r = pr.rate(1200, 1);
    expect(r.after - before).toBe(Math.round(K_STABLE * (1 - 0.5)));
    expect(pr.player.games).toBe(PROVISIONAL_GAMES + 1);
  });

  it('sin puzzles en la ventana usa los más cercanos, nunca falla', () => {
    const far = PuzzleCatalog.fromData({
      schemaVersion: 1,
      generatedAt: 't',
      source: 't',
      puzzles: demo.puzzles.filter((p) => p.world === null).map((p) => ({ ...p, rating: 2600 })),
    });
    const r = rig({ catalog: far });
    expect(() => r.engine.start({ mode: 'rated' })).not.toThrow();
    expect(current(r, far).rating).toBe(2600);
  });
});

describe('Setup Rápido', () => {
  it('solo elige puzzles de 6 piezas o menos', () => {
    const r = rig({ random: () => 0.5 });
    r.engine.start({ mode: 'quick' });
    expect(current(r).pieceCount).toBeLessThanOrEqual(QUICK_MAX_PIECES);
  });

  it('elige el más cercano a la disposición real del tablero', async () => {
    const r = rig();
    r.engine.start({ mode: 'quick' });
    const first = current(r);
    await solveAll(r, first);
    const board = placementOf(first.endFen);
    expect(r.engine.boardPlacement).toBe(board);
    r.engine.start({ mode: 'quick' });
    const next = current(r);
    const small = demo.pool.filter((p) => p.pieceCount <= QUICK_MAX_PIECES);
    const best = Math.min(...small.map((p) => setupDistance(board, placementOf(p.fen))));
    expect(setupDistance(board, placementOf(next.fen))).toBe(best);
  });

  it('no toca el progreso ni el Elo', async () => {
    const r = rig();
    r.engine.start({ mode: 'quick' });
    await solveAll(r, current(r));
    expect(r.engine.snapshot().session?.result).toMatchObject({ mode: 'quick', outcome: 'solved', elo: null });
    expect(r.progress.totalStars()).toBe(0);
    expect(r.progress.player.games).toBe(0);
  });
});

describe('Caza de Errores (reloj)', () => {
  it('muestra el tiempo restante en el turno y lo pausa fuera de él', async () => {
    const r = rig({ timedLimitMs: 18_000, delayMs: 5 });
    r.engine.start({ mode: 'timed' });
    expect(r.engine.snapshot().session?.timeLeftMs).toBe(18_000);
    await waitPhase(r, 'USER_TURN');
    const left = r.engine.snapshot().session?.timeLeftMs ?? 0;
    expect(left).toBeLessThanOrEqual(18_000);
    expect(left).toBeGreaterThan(17_000);
    r.board.human(wrongMoveFor(r, current(r)));
    await waitPhase(r, 'REVERTING');
    expect(r.engine.snapshot().session?.timeLeftMs).toBeLessThanOrEqual(18_000);
    r.engine.abort();
  });

  it('si el usuario acierta a tiempo, cuenta como resuelto y puntúa', async () => {
    const r = rig({ timedLimitMs: 2000 });
    r.engine.start({ mode: 'timed' });
    const p = current(r);
    await solveAll(r, p);
    expect(r.engine.snapshot().session?.result).toMatchObject({ mode: 'timed', outcome: 'solved' });
    expect(r.engine.snapshot().session?.result?.stars).toBeGreaterThan(0);
  });

  it('al agotarse el tiempo el robot ejecuta la solución y la sesión termina sin estrellas', async () => {
    const r = rig({ timedLimitMs: 120 });
    r.engine.start({ mode: 'timed' });
    const p = current(r);
    await waitPhase(r, 'USER_TURN');
    await waitPhase(r, 'COMPLETED', 4000);
    const res = r.engine.snapshot().session?.result;
    expect(res).toMatchObject({ outcome: 'timeout', stars: 0, mode: 'timed' });
    // El robot dejó el tablero como lo dejaría la solución completa.
    expect(r.board.placement).toBe(placementOf(p.endFen));
    expect(r.engine.boardPlacement).toBe(placementOf(p.endFen));
    expect(r.progress.totalStars()).toBe(0);
    expect(r.events.some((e) => e.type === 'puzzle.completed' && e.data.outcome === 'timeout')).toBe(true);
  });

  it('abandonar la sesión cancela el reloj: no hay solución forzada después', async () => {
    const r = rig({ timedLimitMs: 80 });
    r.engine.start({ mode: 'timed' });
    await waitPhase(r, 'USER_TURN');
    r.engine.abort();
    await sleep(160);
    expect(r.engine.snapshot().phase).toBe('IDLE');
    expect(r.events.some((e) => e.type === 'puzzle.completed')).toBe(false);
  });

  it('un error no reinicia el reloj: el tiempo acumulado sigue corriendo', async () => {
    const r = rig({ timedLimitMs: 150 });
    r.engine.start({ mode: 'timed' });
    await waitPhase(r, 'USER_TURN');
    r.board.human(wrongMoveFor(r, current(r)));
    await waitPhase(r, 'USER_TURN');
    // Sigue el reloj del mismo intento: se agota aunque el usuario haya vuelto a su turno.
    await waitPhase(r, 'COMPLETED', 4000);
    expect(r.engine.snapshot().session?.result?.outcome).toBe('timeout');
  });
});

describe('sin puzzles para el modo', () => {
  it('avisa con NO_PUZZLE_AVAILABLE si el catálogo no tiene fondo libre', () => {
    const onlyCampaign = PuzzleCatalog.fromData({
      schemaVersion: 1,
      generatedAt: 't',
      source: 't',
      puzzles: demo.puzzles.filter((p) => p.world !== null).map((p) => ({ ...p, world: 1 })),
    });
    const r = rig({ catalog: onlyCampaign });
    for (const spec of [{ mode: 'rated' }, { mode: 'quick' }, { mode: 'timed' }] as StartSpec[]) {
      expect(() => r.engine.start(spec)).toThrowError(expect.objectContaining({ code: 'NO_PUZZLE_AVAILABLE' }));
    }
    expect(r.engine.snapshot().phase).toBe('IDLE');
  });

  it('un modo libre no se puede iniciar mientras hay otra sesión', () => {
    const r = rig();
    r.engine.start({ mode: 'quick' });
    expect(() => r.engine.start({ mode: 'rated' })).toThrowError(PuzzleError);
  });
});

/** Una jugada que no está en la solución: mueve una pieza del usuario a una casilla vacía. */
function wrongMoveFor(r: Rig, p: Puzzle): string {
  const placement = r.board.placement as string;
  const cells: (string | null)[] = parsePlacement(placement);
  const files = 'abcdefgh';
  const sq = (i: number) => `${files[i % 8]}${8 - Math.floor(i / 8)}`;
  for (let i = 0; i < 64; i++) {
    const c = cells[i];
    if (!c || (c === c.toUpperCase()) !== (p.userColor === 'w')) continue;
    for (let j = 0; j < 64; j++) {
      if (cells[j] !== null) continue;
      if (c.toLowerCase() === 'p' && (j < 8 || j >= 56)) continue;
      const uci = `${sq(i)}${sq(j)}`;
      if (!(p.accepts[0] as string[]).includes(uci)) return uci;
    }
  }
  throw new Error('sin jugada incorrecta');
}
