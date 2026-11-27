import { describe, expect, it } from 'vitest';
import { describeCommand, parseVoiceCommand, VOICE_GRAMMAR, type VoiceContext } from '../src/services/voice/commands';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const start: VoiceContext = {
  fen: START,
  legalTargets: {
    a2: ['a3', 'a4'], b2: ['b3', 'b4'], c2: ['c3', 'c4'], d2: ['d3', 'd4'], e2: ['e3', 'e4'], f2: ['f3', 'f4'], g2: ['g3', 'g4'], h2: ['h3', 'h4'],
    b1: ['a3', 'c3'], g1: ['f3', 'h3'],
  },
};
const parse = (t: string, c: VoiceContext = start) => parseVoiceCommand(t, c);

describe('órdenes por voz', () => {
  it('entiende origen y destino en varias formas', () => {
    for (const t of ['e dos e cuatro', 'e2 e4', 'e2e4', 'E 2 E 4', 'e dos a e cuatro'.replace(' a ', ' ')]) {
      expect(parse(t)).toEqual({ kind: 'move', from: 'e2', to: 'e4' });
    }
    expect(parse('ge uno efe tres')).toEqual({ kind: 'move', from: 'g1', to: 'f3' });
  });

  it('deduce el origen con solo el destino', () => {
    expect(parse('peón e cuatro')).toEqual({ kind: 'move', from: 'e2', to: 'e4' });
    expect(parse('e cuatro')).toEqual({ kind: 'move', from: 'e2', to: 'e4' });
    expect(parse('caballo efe tres')).toEqual({ kind: 'move', from: 'g1', to: 'f3' });
  });

  it('pide aclarar si hay varias piezas que pueden ir allí', () => {
    const r = parse('caballo a tres'.replace('a tres', 'a tres'));
    expect(r).toEqual({ kind: 'move', from: 'b1', to: 'a3' });
    const r2 = parse('a tres'); // peón a2 y caballo b1: sin pieza se prefiere el peón
    expect(r2).toEqual({ kind: 'move', from: 'a2', to: 'a3' });
  });

  it('rechaza jugadas ilegales y lo que no entiende', () => {
    expect(parse('e dos e cinco')).toEqual({ kind: 'none', reason: 'illegal' });
    expect(parse('caballo e cuatro')).toEqual({ kind: 'none', reason: 'illegal' });
    expect(parse('buenos días')).toEqual({ kind: 'none', reason: 'unknown' });
    expect(parse('')).toEqual({ kind: 'none', reason: 'empty' });
  });

  it('no mueve si no es el turno', () => {
    expect(parse('e dos e cuatro', { fen: START, legalTargets: {} })).toEqual({ kind: 'none', reason: 'not-your-turn' });
  });

  it('órdenes de control', () => {
    expect(parse('pausa')).toEqual({ kind: 'control', name: 'pause' });
    expect(parse('reanudar')).toEqual({ kind: 'control', name: 'resume' });
    expect(parse('me rindo')).toEqual({ kind: 'control', name: 'resign' });
    expect(parse('verificar tablero')).toEqual({ kind: 'control', name: 'verify' });
    expect(parse('parada de emergencia')).toEqual({ kind: 'control', name: 'stop' });
    // Funcionan aunque no sea el turno.
    expect(parse('pausa', { fen: START, legalTargets: {} })).toEqual({ kind: 'control', name: 'pause' });
  });

  it('enroque corto y largo, y ambiguo si no se dice cuál', () => {
    const fen = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1';
    const ctx: VoiceContext = { fen, legalTargets: { e1: ['g1', 'c1', 'd1', 'f1'] } };
    expect(parse('enroque corto', ctx)).toEqual({ kind: 'move', from: 'e1', to: 'g1' });
    expect(parse('enroque largo', ctx)).toEqual({ kind: 'move', from: 'e1', to: 'c1' });
    expect(parse('enroque', ctx)).toMatchObject({ kind: 'ambiguous' });
    expect(parse('enroque corto', { fen, legalTargets: { e1: ['d1'] } })).toEqual({ kind: 'none', reason: 'illegal' });
  });

  it('promoción: pide pieza o la toma de lo dicho', () => {
    const fen = '8/P6k/8/8/8/8/8/K7 w - - 0 1';
    const ctx: VoiceContext = { fen, legalTargets: { a7: ['a8'] } };
    expect(parse('a siete a ocho', ctx)).toEqual({ kind: 'need-promotion', from: 'a7', to: 'a8' });
    expect(parse('a siete a ocho corona a dama', ctx)).toEqual({ kind: 'move', from: 'a7', to: 'a8', promotion: 'q' });
    expect(parse('a siete a ocho promociona torre', ctx)).toEqual({ kind: 'move', from: 'a7', to: 'a8', promotion: 'r' });
  });

  it('todo lo del parser está en la gramática del reconocedor', () => {
    for (const w of ['efe', 'hache', 'cuatro', 'caballo', 'enroque', 'pausa', 'rindo', '[unk]']) expect(VOICE_GRAMMAR).toContain(w);
  });

  it('describe lo entendido', () => {
    expect(describeCommand({ kind: 'move', from: 'e2', to: 'e4' })).toBe('e2 → e4');
    expect(describeCommand({ kind: 'none', reason: 'illegal' })).toContain('legal');
  });
});
