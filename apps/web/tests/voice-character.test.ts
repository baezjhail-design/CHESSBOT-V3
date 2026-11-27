// Carácter de la voz: frases enteras (sin cortar en cada coma), un color sonoro distinto por maestro y
// el reconocimiento de piezas en plural.
import { describe, expect, it } from 'vitest';
import { planSpeech, sentencesOf } from '../src/services/voice/prosody';
import { profileFor } from '../src/services/voice/profiles';
import { parseVoiceCommand } from '../src/services/voice/commands';

const fixed = () => 0.5;
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('frases enteras', () => {
  it('una coma no parte la frase: la entonación fluye dentro de la oración', () => {
    expect(sentencesOf('Captura limpia, sin drama, sin prisa.')).toEqual([{ text: 'Captura limpia, sin drama, sin prisa', end: '.' }]);
  });

  it('solo se parte en puntos, exclamaciones, interrogaciones y suspensivos', () => {
    expect(sentencesOf('¡Jaque! Y ahora, ¿qué haces?')).toEqual([
      { text: '¡Jaque', end: '!' },
      { text: 'Y ahora, ¿qué haces', end: '?' },
    ]);
  });

  it('planSpeech produce una sola frase para una oración con comas', () => {
    const phrases = planSpeech('Cambio, no sacrificio, y la diferencia se nota.', profileFor({ id: 'capablanca', hue: 205, emblem: 'k' }), 'neutral', fixed);
    expect(phrases).toHaveLength(1);
    expect(phrases[0]!.text).toContain(',');
  });
});

describe('color sonoro por maestro', () => {
  const ids = ['capablanca', 'tal', 'menchik', 'polgar', 'fischer'];

  it('cada maestro tiene su propio color, y ninguno es igual a otro', () => {
    const colours = ids.map((id) => JSON.stringify(profileFor({ id, hue: 0, emblem: 'k' }).colour));
    expect(new Set(colours).size).toBe(ids.length);
  });

  it('la sala solo afecta a las voces que la necesitan y nunca es negativa', () => {
    for (const id of ids) {
      const c = profileFor({ id, hue: 0, emblem: 'k' }).colour;
      expect(c.echo).toBeGreaterThanOrEqual(0);
      expect(c.echo).toBeLessThanOrEqual(0.5);
    }
    expect(profileFor({ id: 'menchik', hue: 0, emblem: 'r' }).colour.echo).toBeGreaterThan(profileFor({ id: 'fischer', hue: 0, emblem: 'k' }).colour.echo);
  });

  it('un maestro nuevo recibe un color estable', () => {
    const a = { id: 'nuevo', hue: 120, emblem: 'b' as const };
    expect(profileFor(a).colour).toEqual(profileFor(a).colour);
  });
});

describe('piezas en plural', () => {
  // Blancas en la posición inicial: los caballos salen hacia f3 y h3, los alfiles no se mueven.
  const ctx = { fen: START, legalTargets: { g1: ['f3', 'h3'], b1: ['a3', 'c3'], e2: ['e3', 'e4'] } };

  it('"caballos f3" se entiende como el caballo que puede ir a f3', () => {
    expect(parseVoiceCommand('caballos f3', ctx)).toEqual({ kind: 'move', from: 'g1', to: 'f3' });
  });

  it('"come" y "captura" no estorban a la jugada', () => {
    expect(parseVoiceCommand('caballo come f3', ctx)).toEqual({ kind: 'move', from: 'g1', to: 'f3' });
  });
});
