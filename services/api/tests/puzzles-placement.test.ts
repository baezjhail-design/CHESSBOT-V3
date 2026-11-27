// El modelo mecánico (`applyUci`) debe dar exactamente la disposición que da un motor de reglas real.
// Esta prueba es la que sostiene que la API puede mover piezas sin implementar reglas de ajedrez.
import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';

import {
  applyUci,
  parsePlacement,
  pieceCount,
  PlacementError,
  placementOf,
  serializePlacement,
  setupDistance,
  squareIndex,
} from '../src/puzzles/placement';
import { mulberry32 } from '../tools/puzzles/synth';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

/** Juega `uci` con chess.js y comprueba que applyUci produce la misma disposición. */
function expectSameAsEngine(fen: string, uci: string): string {
  const engine = new Chess(fen);
  engine.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci.slice(4) : undefined });
  const expected = placementOf(engine.fen());
  expect(applyUci(placementOf(fen), uci), `${fen} ${uci}`).toBe(expected);
  return engine.fen();
}

describe('disposición de piezas', () => {
  it('lee y vuelve a escribir sin cambios', () => {
    expect(serializePlacement(parsePlacement(START))).toBe(START);
    const odd = 'r3k2r/pp1n1ppp/2p5/8/3P4/2N5/PPP2PPP/R3K2R';
    expect(serializePlacement(parsePlacement(odd))).toBe(odd);
  });

  it('cuenta piezas y mide la distancia física', () => {
    expect(pieceCount(START)).toBe(32);
    expect(pieceCount('4k3/8/8/8/8/8/8/4K3')).toBe(2);
    expect(setupDistance(START, START)).toBe(0);
    // Un caballo por un alfil en la misma casilla es una diferencia, aunque la ocupación sea idéntica.
    expect(setupDistance('4k3/8/8/8/8/8/8/N3K3', '4k3/8/8/8/8/8/8/B3K3')).toBe(1);
    // Mover una pieza cambia exactamente dos casillas.
    expect(setupDistance(START, applyUci(START, 'e2e4'))).toBe(2);
  });

  it('rechaza disposiciones mal formadas', () => {
    for (const bad of ['', '8/8/8/8/8/8/8', '9/8/8/8/8/8/8/8', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN', 'xnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR']) {
      expect(() => parsePlacement(bad), bad).toThrow(PlacementError);
    }
    expect(() => squareIndex('i9')).toThrow(PlacementError);
  });

  it('rechaza jugadas imposibles de aplicar', () => {
    expect(() => applyUci(START, 'e4e5')).toThrow(/No hay pieza/);
    expect(() => applyUci(START, 'e2e')).toThrow(PlacementError);
    expect(() => applyUci(START, 'e2e9')).toThrow(PlacementError);
  });
});

describe('efecto mecánico de una jugada = motor de reglas', () => {
  it('jugadas normales y capturas', () => {
    let fen = new Chess().fen();
    for (const u of ['e2e4', 'd7d5', 'e4d5', 'g8f6', 'f1b5']) fen = expectSameAsEngine(fen, u);
  });

  it('los cuatro enroques', () => {
    const w = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    const b = 'r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1';
    for (const u of ['e1g1', 'e1c1']) expectSameAsEngine(w, u);
    for (const u of ['e8g8', 'e8c8']) expectSameAsEngine(b, u);
  });

  it('captura al paso, blancas y negras', () => {
    expectSameAsEngine('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', 'e5d6');
    expectSameAsEngine('4k3/8/8/8/3Pp3/8/8/4K3 b - d3 0 1', 'e4d3');
  });

  it('promociones a las cuatro piezas, con y sin captura', () => {
    for (const p of ['q', 'r', 'b', 'n']) {
      expectSameAsEngine('4k3/P7/8/8/8/8/8/4K3 w - - 0 1', `a7a8${p}`);
      expectSameAsEngine('4k3/8/8/8/8/8/p7/4K3 b - - 0 1', `a2a1${p}`);
      expectSameAsEngine('1n2k3/P7/8/8/8/8/8/4K3 w - - 0 1', `a7b8${p}`);
    }
  });

  it('un rey que se mueve una casilla NO arrastra la torre', () => {
    expectSameAsEngine('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1f1');
  });

  it('partidas aleatorias completas: cada jugada coincide con chess.js', () => {
    const rand = mulberry32(2026);
    let plies = 0;
    for (let g = 0; g < 40; g++) {
      const engine = new Chess();
      for (let ply = 0; ply < 140 && !engine.isGameOver(); ply++) {
        const moves = engine.moves();
        const caps = moves.filter((m) => m.includes('x'));
        // Más capturas y jugadas de peón para que lleguen enroques, al paso y coronaciones.
        const pool = rand() < 0.4 && caps.length ? caps : moves;
        const san = pool[Math.floor(rand() * pool.length)] as string;
        const before = placementOf(engine.fen());
        const m = engine.move(san);
        const uci = `${m.from}${m.to}${m.promotion ?? ''}`;
        expect(applyUci(before, uci), `partida ${g}, jugada ${ply}: ${san}`).toBe(placementOf(engine.fen()));
        plies++;
      }
    }
    expect(plies).toBeGreaterThan(2000);
  });
});
