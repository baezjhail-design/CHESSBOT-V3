import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { PuzzleCatalog } from '../src/puzzles/catalog';
import { placementOf, setupDistance } from '../src/puzzles/placement';
import { type CatalogFile, catalogSchema, type Puzzle } from '../src/puzzles/schemas';
import { LEVELS_PER_WORLD } from '../src/puzzles/worlds';
import { curate, DEFAULT_OPTIONS, orderByProximity, serializeCatalog, toCandidate } from '../tools/puzzles/curate-lib';
import { enrichPuzzle, type LichessRow, parseCsvLine, parseLichessLine } from '../tools/puzzles/lichess';
import { verifyCatalog } from '../tools/puzzles/verify';

const DEMO = join(__dirname, '..', 'data', 'puzzles.json');
const demo = (): CatalogFile => catalogSchema.parse(JSON.parse(readFileSync(DEMO, 'utf8')));

const toRow = (p: Puzzle): LichessRow => ({
  id: p.id,
  fen: p.fen,
  moves: p.moves,
  rating: p.rating,
  ratingDeviation: 50,
  popularity: 95,
  nbPlays: 5000,
  themes: p.themes,
});

const row = (over: Partial<LichessRow> = {}): LichessRow => ({
  id: 'x1',
  // Pasillo: tras a6a5 las torres blancas dan mate con Ra8 o con Rb8.
  fen: '7k/2p3pp/8/8/8/8/8/RR4K1 b - - 0 1',
  moves: ['c7c6', 'a1a8'],
  rating: 900,
  ratingDeviation: 50,
  popularity: 95,
  nbPlays: 5000,
  themes: ['mateIn1', 'backRankMate'],
  ...over,
});

describe('lector del CSV de Lichess', () => {
  it('lee una fila, ignora la cabecera y respeta las comillas', () => {
    expect(parseLichessLine('PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags')).toBeNull();
    expect(parseLichessLine('')).toBeNull();
    const r = parseLichessLine('00sHx,7k/2p3pp/8/8/8/8/8/RR4K1 b - - 0 1,c7c6 a1a8,1760,75,94,6000,mate mateIn1 short,https://x,"A B"');
    expect(r).toMatchObject({ id: '00sHx', moves: ['c7c6', 'a1a8'], rating: 1760, ratingDeviation: 75, themes: ['mate', 'mateIn1', 'short'] });
    expect(parseCsvLine('a,"b,c",d')).toEqual(['a', 'b,c', 'd']);
  });
});

describe('enriquecedor (chess.js)', () => {
  it('calcula posición inicial, color y recuento', () => {
    const p = enrichPuzzle(row()) as Puzzle;
    expect(p).not.toBeNull();
    expect(p.userColor).toBe('w');
    expect(p.userMoves).toBe(1);
    expect(p.pieceCount).toBe(7);
    expect(placementOf(p.startFen)).toBe('7k/6pp/2p5/8/8/8/8/RR4K1');
    expect(placementOf(p.endFen)).toBe('R6k/6pp/2p5/8/8/8/8/1R4K1');
  });

  it('acepta cualquier mate, no solo el de la solución', () => {
    const p = enrichPuzzle(row()) as Puzzle;
    expect(p.accepts[0]?.[0]).toBe('a1a8'); // la solución, primero
    expect([...(p.accepts[0] ?? [])].sort()).toEqual(['a1a8', 'b1b8']);
  });

  it('descarta líneas inservibles', () => {
    expect(enrichPuzzle(row({ moves: ['c7c6', 'a1a8', 'h8g8'] }))).toBeNull(); // longitud impar
    expect(enrichPuzzle(row({ moves: ['c7c6', 'a1b2'] }))).toBeNull(); // la torre no mueve en diagonal
    expect(enrichPuzzle(row({ moves: ['c7c6'] }))).toBeNull();
    expect(enrichPuzzle(row({ fen: 'esto no es una fen' }))).toBeNull();
  });
});

describe('filtro de calidad', () => {
  it('descarta lo poco jugado, poco popular o con rating incierto', () => {
    expect(toCandidate(row(), DEFAULT_OPTIONS)).not.toBeNull();
    expect(toCandidate(row({ popularity: 50 }), DEFAULT_OPTIONS)).toBeNull();
    expect(toCandidate(row({ nbPlays: 10 }), DEFAULT_OPTIONS)).toBeNull();
    expect(toCandidate(row({ ratingDeviation: 200 }), DEFAULT_OPTIONS)).toBeNull();
  });
});

describe('catálogo de demostración', () => {
  it('cumple el esquema, se reproduce con chess.js y carga en la API', () => {
    const c = demo();
    expect(c.source).toBe('demo-sintetico');
    expect(verifyCatalog(c)).toEqual([]);
    const cat = PuzzleCatalog.load(DEMO);
    expect(cat.size).toBe(c.puzzles.length);
  });

  it('llena el Mundo 1 con los 30 niveles, sin huecos ni repetidos', () => {
    const cat = PuzzleCatalog.load(DEMO);
    expect(cat.availableLevels(1)).toBe(LEVELS_PER_WORLD);
    for (let w = 2; w <= 8; w++) expect(cat.availableLevels(w)).toBe(0);
    const ids = cat.puzzles.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('respeta la progresión: más jugadas en los bloques avanzados y mate más largo en el jefe', () => {
    const cat = PuzzleCatalog.load(DEMO);
    const moves = (l: number) => cat.slot(1, l)?.userMoves ?? 0;
    const avg = (from: number, to: number) => {
      let s = 0;
      for (let l = from; l <= to; l++) s += moves(l);
      return s / (to - from + 1);
    };
    expect(avg(1, 9)).toBeLessThan(avg(11, 19));
    expect(avg(11, 19)).toBeLessThan(avg(21, 29));
    expect(moves(30)).toBeGreaterThanOrEqual(3);
  });

  it('reserva un fondo para los modos libres, con puzzles de pocas piezas', () => {
    const cat = PuzzleCatalog.load(DEMO);
    const free = cat.puzzles.filter((p) => p.world === null);
    expect(free.length).toBeGreaterThanOrEqual(30);
    expect(free.filter((p) => p.pieceCount <= 6).length).toBeGreaterThanOrEqual(15);
  });
});

describe('selección y orden', () => {
  it('orden por cercanía: cada paso elige entre los más próximos que quedaban', () => {
    const pool = demo().puzzles.filter((p) => p.world === null).slice(0, 9);
    const ordered = orderByProximity(pool, null);
    expect(ordered.map((p) => p.id).sort()).toEqual(pool.map((p) => p.id).sort());
    const left = new Set(pool.map((p) => p.id));
    for (let i = 1; i < ordered.length; i++) {
      left.delete((ordered[i - 1] as Puzzle).id);
      const from = placementOf((ordered[i - 1] as Puzzle).endFen);
      const chosen = setupDistance(from, placementOf((ordered[i] as Puzzle).fen));
      const best = Math.min(...pool.filter((p) => left.has(p.id)).map((p) => setupDistance(from, placementOf(p.fen))));
      expect(chosen).toBe(best);
    }
  });

  it('es determinista', () => {
    const pool = demo().puzzles.filter((p) => p.world === null).slice(0, 9);
    expect(orderByProximity(pool, null).map((p) => p.id)).toEqual(orderByProximity([...pool].reverse(), null).map((p) => p.id));
  });

  it('declara los huecos y las relajaciones en lugar de rellenarlos', () => {
    // Solo 5 candidatos para todo un mundo: el informe tiene que decir que faltan niveles.
    const few = demo().puzzles.filter((p) => p.themes.includes('mateIn1')).slice(0, 5).map((p) => ({ row: toRow(p), userMoves: p.userMoves }));
    const { puzzles, report } = curate(few, { ...DEFAULT_OPTIONS, worlds: [1], pool: 0, smallPool: 0 });
    const w1 = report.worlds[0];
    expect(w1?.filled).toBe(puzzles.filter((p) => p.world === 1).length);
    expect(w1?.filled).toBeLessThanOrEqual(5);
    expect(w1?.missing.length).toBe(30 - (w1?.filled ?? 0));
    expect(new Set(puzzles.map((p) => `${p.world}-${p.level}`)).size).toBe(puzzles.length);
  });

  it('un puzzle no se reutiliza entre mundos ni entre campaña y fondo', () => {
    const rows = demo().puzzles.map((p) => ({ row: toRow(p), userMoves: p.userMoves }));
    const { puzzles } = curate(rows, { ...DEFAULT_OPTIONS, worlds: [1], pool: 50, smallPool: 10 });
    const ids = puzzles.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('la serialización vuelve a cargar idéntica', () => {
    const c = demo();
    const text = serializeCatalog(c.puzzles, c.source, c.generatedAt);
    expect(catalogSchema.parse(JSON.parse(text))).toEqual(c);
  });
});

describe('validación del catálogo', () => {
  const corrupt = (mutate: (p: Puzzle) => void): unknown => {
    const c = JSON.parse(JSON.stringify(demo())) as CatalogFile;
    mutate(c.puzzles[0] as Puzzle);
    return c;
  };
  it('rechaza un catálogo adulterado al cargar, antes de que el robot se mueva', () => {
    expect(() => PuzzleCatalog.fromData(corrupt((p) => (p.endFen = p.fen)))).toThrow(/endFen/);
    expect(() => PuzzleCatalog.fromData(corrupt((p) => (p.accepts[0] = ['a1a2'])))).toThrow(/accepts/);
    expect(() => PuzzleCatalog.fromData(corrupt((p) => (p.pieceCount = 3)))).toThrow(/pieceCount/);
    expect(() => PuzzleCatalog.fromData({ schemaVersion: 2 })).toThrow(/no válido/);
  });
});
