// Calidad del repertorio: que no se note repetitivo. Cada maestro necesita muchas frases por categoría,
// ninguna frase fuera de un duelo puede llevar un marcador sin sustituir, y una partida larga no debe
// repetir una captura o un jaque hasta haber agotado su lista.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Commentator } from '../src/commentary';

const dataDir = join(__dirname, '..', 'data');
const raw = JSON.parse(readFileSync(join(dataDir, 'commentary.json'), 'utf8')) as Record<string, any>;
const MASTERS = ['capablanca', 'tal', 'menchik', 'polgar', 'fischer'] as const;
const CATEGORIES = ['greeting', 'open', 'capture', 'check', 'joke', 'win', 'lose', 'draw'] as const;

describe('repertorio de comentarios', () => {
  it('cada maestro tiene al menos diez frases en cada categoría', () => {
    for (const id of MASTERS) {
      for (const cat of CATEGORIES) expect(raw[id][cat].length, `${id}.${cat}`).toBeGreaterThanOrEqual(10);
    }
  });

  it('ninguna lista repite una frase', () => {
    for (const id of MASTERS) {
      for (const cat of CATEGORIES) expect(new Set(raw[id][cat]).size, `${id}.${cat}`).toBe(raw[id][cat].length);
    }
  });

  it('fuera de los duelos no quedan marcadores sin sustituir', () => {
    for (const id of MASTERS) {
      for (const cat of CATEGORIES) {
        for (const line of raw[id][cat] as string[]) expect(line, `${id}.${cat}`).not.toMatch(/\{(rival|self)\}/);
      }
    }
  });

  it('cada pareja de maestros tiene al menos cuatro bromas a medida', () => {
    for (const [key, lines] of Object.entries(raw['rivalries'] as Record<string, string[]>)) {
      expect(lines.length, key).toBeGreaterThanOrEqual(4);
    }
  });
});

describe('partida larga', () => {
  it('las capturas del robot no se repiten hasta agotar la lista', () => {
    const c = new Commentator(dataDir, Math.random);
    c.newGame({ masterId: 'tal', commentary: true });
    const base = { gameId: 'g-larga', phase: 'WAITING_FOR_HUMAN', mode: 'human-vs-robot', humanColor: 'w', result: null };
    const moves: Array<{ color: 'w' | 'b'; captured?: 'p' | null }> = [];
    const said = new Set<string>();
    c.onSnapshot({ ...base, moves } as Parameters<Commentator['onSnapshot']>[0]);
    const turns = raw['tal'].capture.length as number;
    for (let i = 0; i < turns; i++) {
      moves.push({ color: 'b', captured: 'p' });
      const comment = c.onSnapshot({ ...base, moves: [...moves] } as Parameters<Commentator['onSnapshot']>[0]);
      expect(comment).not.toBeNull();
      said.add(comment!.text);
      moves.push({ color: 'w' });
    }
    expect(said.size).toBe(turns);
  });
});
