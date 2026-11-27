// El catálogo de frases vive en tres sitios (API, pantalla y entrega empaquetada) y antes no
// había nada que impidiera que se desincronizaran. Este test es el seguro: si alguien edita
// solo uno de los tres, la prueba falla. También comprueba la bolsa sin repetición y los
// recursos para maestros nuevos.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PhraseBag, phraseBag } from '../src/services/voice/pick';
import { GENERIC_LINES, MASTER_LINES, RIVALRIES, fillNames, linesFor, rivalryKey } from '../src/services/voice/phrases';

const read = (url: URL) => JSON.parse(readFileSync(url, 'utf8')) as Record<string, unknown>;
const api = read(new URL('../../../services/api/data/commentary.json', import.meta.url));
const packed = read(new URL('../../../ejecutables/chessbot-linux-x86_64/server/data/commentary.json', import.meta.url));

const mastersOnly = (raw: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(raw).filter(([k]) => k !== '_nota' && k !== 'generic' && k !== 'rivalries'));

describe('catálogo de frases', () => {
  it('la pantalla y la API tienen exactamente los mismos textos', () => {
    expect(MASTER_LINES).toEqual(mastersOnly(api));
    expect(GENERIC_LINES).toEqual(api['generic']);
    expect(RIVALRIES).toEqual(api['rivalries']);
  });

  it('la entrega empaquetada no se quedó con una copia vieja', () => {
    expect(packed).toEqual(api);
  });

  it('cada maestro tiene repertorio amplio en todas las categorías', () => {
    for (const [id, lines] of Object.entries(MASTER_LINES)) {
      for (const key of ['greeting', 'open', 'capture', 'check', 'joke', 'win', 'lose', 'draw'] as const) {
        expect(lines[key].length, `${id}.${key}`).toBeGreaterThanOrEqual(6);
        expect(new Set(lines[key]).size, `${id}.${key} sin duplicados`).toBe(lines[key].length);
      }
      for (const key of ['opening', 'barb', 'mirror', 'win', 'lose', 'draw'] as const) {
        expect(lines.duel[key].length, `${id}.duel.${key}`).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('hay bromas a medida para las diez parejas posibles de cinco maestros', () => {
    expect(Object.keys(RIVALRIES)).toHaveLength(10);
    for (const [key, lines] of Object.entries(RIVALRIES)) {
      expect(key.split('|')).toHaveLength(2);
      expect(lines.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('los únicos marcadores de texto son {rival} y {self}', () => {
    const all = [
      ...Object.values(MASTER_LINES).flatMap((m) => [...m.greeting, ...m.open, ...m.capture, ...m.check, ...m.joke, ...m.win, ...m.lose, ...m.draw, ...Object.values(m.duel).flat()]),
      ...Object.values(GENERIC_LINES).flatMap((v) => (Array.isArray(v) ? v : Object.values(v).flat())),
    ];
    for (const text of all as string[]) {
      for (const mark of text.match(/\{[^}]+\}/g) ?? []) expect(['{rival}', '{self}']).toContain(mark);
    }
  });

  it('un maestro nuevo recibe frases propias y estables, no las de otro', () => {
    const a = linesFor('inventado', 100, 'q');
    expect(a).toEqual(linesFor('inventado', 100, 'q'));
    expect(a.greeting[0]).not.toBe(linesFor('otro', 300, 'r').greeting[0]);
    expect(a.greeting[0]).not.toBe(MASTER_LINES['tal']!.greeting[0]);
  });

  it('los nombres se sustituyen y la clave de pareja no depende del orden', () => {
    expect(fillNames('{self} contra {rival}', { self: 'Tal', rival: 'Fischer' })).toBe('Tal contra Fischer');
    expect(rivalryKey('tal', 'fischer')).toBe(rivalryKey('fischer', 'tal'));
  });
});

describe('bolsa sin repetición', () => {
  it('agota la lista antes de volver a empezar, incluso con azar fijo', () => {
    const bag = new PhraseBag();
    const pool = ['uno', 'dos', 'tres'];
    const fixed = () => 0;
    expect([bag.pick('x', pool, fixed), bag.pick('x', pool, fixed), bag.pick('x', pool, fixed)]).toEqual(pool);
    // Al rellenar, la primera no puede ser la última que se oyó.
    expect(bag.pick('x', pool, fixed)).not.toBe('tres');
  });

  it('el saludo de un maestro no se repite en las primeras ocho partidas', () => {
    phraseBag.reset();
    const greetings = Array.from({ length: 8 }, () => phraseBag.pick('saludo:tal', MASTER_LINES['tal']!.greeting, Math.random));
    expect(new Set(greetings).size).toBe(8);
  });

  it('una lista vacía devuelve cadena vacía en vez de reventar', () => {
    expect(new PhraseBag().pick('vacio', [])).toBe('');
  });
});
