import { describe, expect, it } from 'vitest';
import { inferMood, planSpeech, splitPhrases } from '../src/services/voice/prosody';
import { profileFor } from '../src/services/voice/profiles';
import { greetingFor } from '../src/services/voice/lines';
import { nextClockDelay } from '../src/hooks/useClock';
import { piperParams } from '../src/services/voice/piper';

const fixed = () => 0.5; // sin azar: la variación depende solo del texto
const tal = profileFor({ id: 'tal', hue: 8, emblem: 'n' });
const menchik = profileFor({ id: 'menchik', hue: 160, emblem: 'r' });

describe('voz de los maestros', () => {
  it('parte el texto en frases con su signo de cierre', () => {
    expect(splitPhrases('¡Capturo! Veamos, si sobrevives…')).toEqual([
      { text: '¡Capturo', end: '!' },
      { text: 'Veamos', end: ',' },
      { text: 'si sobrevives', end: '…' },
    ]);
  });
  it('la exclamación sube el tono y acelera más en quien es más teatral', () => {
    const calm = planSpeech('Jaque!', menchik, 'neutral', fixed)[0]!;
    const wild = planSpeech('Jaque!', tal, 'neutral', fixed)[0]!;
    const plain = planSpeech('Jaque.', tal, 'neutral', fixed)[0]!;
    expect(wild.pitch).toBeGreaterThan(plain.pitch);
    expect(wild.rate).toBeGreaterThan(calm.rate);
  });
  it('la pregunta sube al final y una afirmación baja', () => {
    const q = planSpeech('Seguro?', tal, 'neutral', fixed)[0]!;
    const a = planSpeech('Seguro.', tal, 'neutral', fixed)[0]!;
    expect(q.pitch).toBeGreaterThan(a.pitch);
  });
  it('los puntos suspensivos frenan y alargan la pausa', () => {
    const [first] = planSpeech('Hmm… ya veo. Sigamos.', tal, 'neutral', fixed);
    const [plain] = planSpeech('Hmm. Ya veo. Sigamos.', tal, 'neutral', fixed);
    expect(first!.rate).toBeLessThan(plain!.rate);
    expect(first!.pauseAfter).toBeGreaterThan(plain!.pauseAfter);
  });
  it('perder suena más grave y lento que ganar', () => {
    const win = planSpeech('Buena partida.', menchik, 'win', fixed)[0]!;
    const lose = planSpeech('Buena partida.', menchik, 'lose', fixed)[0]!;
    expect(lose.pitch).toBeLessThan(win.pitch);
    expect(lose.rate).toBeLessThan(win.rate);
  });
  it('nunca se sale de los límites de la síntesis de voz', () => {
    for (const mood of ['check', 'lose', 'win'] as const) {
      for (const p of planSpeech('¡¡Jaque!! ¿Seguro? Hmm…', tal, mood, Math.random)) {
        expect(p.pitch).toBeGreaterThanOrEqual(0.55);
        expect(p.pitch).toBeLessThanOrEqual(1.65);
        expect(p.rate).toBeGreaterThanOrEqual(0.7);
        expect(p.rate).toBeLessThanOrEqual(1.4);
        expect(p.volume).toBeLessThanOrEqual(1);
      }
    }
  });
  it('un maestro nuevo recibe siempre el mismo perfil, distinto del de otros', () => {
    const a = { id: 'nuevo', hue: 100, emblem: 'q' as const };
    expect(profileFor(a)).toEqual(profileFor(a));
    expect(profileFor(a)).not.toEqual(profileFor({ id: 'otro', hue: 300, emblem: 'r' }));
  });
  it('deduce el ánimo del maestro desde la partida', () => {
    expect(inferMood({ result: { winner: 'b', reason: 'checkmate' }, robotColor: 'b', lastMove: null })).toBe('win');
    expect(inferMood({ result: { winner: 'w', reason: 'checkmate' }, robotColor: 'b', lastMove: null })).toBe('lose');
    expect(inferMood({ result: { winner: 'draw', reason: 'stalemate' }, robotColor: 'b', lastMove: null })).toBe('draw');
    expect(inferMood({ result: null, robotColor: 'b', lastMove: { san: 'Qh5+', from: 'd1', to: 'h5', color: 'b', piece: 'q', check: true } })).toBe('check');
  });
  it('cada maestro conocido saluda a su manera', () => {
    expect(greetingFor('tal', () => 0)).not.toBe(greetingFor('menchik', () => 0));
    expect(greetingFor('desconocido', () => 0).length).toBeGreaterThan(0);
  });
});

describe('reloj', () => {
  it('se despierta una vez por segundo hasta los diez últimos y luego cada décima', () => {
    const d = nextClockDelay(125_300);
    expect(d).toBeGreaterThan(290);
    expect(d).toBeLessThanOrEqual(302);
    expect(nextClockDelay(9_960)).toBeLessThanOrEqual(111);
    expect(nextClockDelay(5_000)).toBeGreaterThan(0);
  });
});

describe('Piper: de la prosodia a los parámetros', () => {
  it('compensa la velocidad que añade la altura: la duración final es la pedida', () => {
    for (const phrase of [{ pitch: 1.1, rate: 1.0, volume: 1, energy: 0.5 }, { pitch: 0.9, rate: 0.85, volume: 0.9, energy: 0.2 }, { pitch: 1.0, rate: 1.2, volume: 1, energy: 0.9 }]) {
      const p = piperParams(phrase);
      // duración final relativa = lengthScale / playbackRate; debe ser 1 / rate
      expect(p.lengthScale / p.playbackRate).toBeCloseTo(1 / phrase.rate, 1);
    }
  });
  it('acota la altura para que no suene a ardilla ni a monstruo', () => {
    expect(piperParams({ pitch: 1.65, rate: 1, volume: 1, energy: 1 }).playbackRate).toBeLessThanOrEqual(1.16);
    expect(piperParams({ pitch: 0.55, rate: 1, volume: 1, energy: 0 }).playbackRate).toBeGreaterThanOrEqual(0.86);
  });
  it('más emoción, más variación en la entonación', () => {
    const calm = piperParams({ pitch: 1, rate: 1, volume: 1, energy: 0.1 });
    const wild = piperParams({ pitch: 1, rate: 1, volume: 1, energy: 0.95 });
    expect(wild.noiseScale).toBeGreaterThan(calm.noiseScale);
    expect(wild.noiseW).toBeGreaterThan(calm.noiseW);
  });
});
