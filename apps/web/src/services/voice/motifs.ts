// Sellos sonoros de los maestros: melodías cortas sintetizadas (sin archivos de audio) que cambian con lo que pasa.
// Cada maestro tiene su escala, su timbre y su textura; el estado de ánimo decide el dibujo de la melodía.
// Son composiciones originales de esta aplicación.
import type { PieceType } from '../../types/game';
import { noise, withAudio, type AudioBus } from '../audio-core';
import type { MasterRef, Mood } from './types';

interface Timbre {
  wave: OscillatorType;
  attack: number;
  /** Cuánto dura cada nota (s). */
  decay: number;
  gain: number;
  /** Barrido del filtro paso bajo durante la nota (Hz): brillante al empezar, apagado al terminar. */
  sweep?: [number, number];
  /** Segundo oscilador desafinado (cents): da cuerpo. */
  thick?: number;
  /** Vibrato: velocidad (Hz) y profundidad (cents). */
  vibrato?: [number, number];
  /** Cuánto eco recibe (0 a 1). */
  echo: number;
}

type TextureKind = 'none' | 'thud' | 'spark' | 'click';

interface MasterSound {
  /** Nota base (Hz). */
  root: number;
  /** Escala en semitonos. */
  scale: number[];
  timbre: Timbre;
  /** Separación entre notas (s). */
  step: number;
  texture: TextureKind;
}

// Capablanca: cristalino y claro. Tal: tensión y chispas. Vera Menchik: piedra, pausa y cerrojo.
// Judit Polgár: metal brillante que avanza. Fischer: preciso, seco, sin adornos y sin eco.
const SOUNDS: Record<string, MasterSound> = {
  capablanca: { root: 261.63, scale: [0, 2, 4, 7, 9], timbre: { wave: 'triangle', attack: 0.004, decay: 0.9, gain: 0.2, echo: 0.55 }, step: 0.17, texture: 'none' },
  tal: { root: 233.08, scale: [0, 1, 4, 5, 7, 8, 11], timbre: { wave: 'sawtooth', attack: 0.006, decay: 0.45, gain: 0.11, sweep: [2600, 520], thick: 14, vibrato: [6.5, 28], echo: 0.4 }, step: 0.11, texture: 'spark' },
  menchik: { root: 146.83, scale: [0, 3, 5, 7, 10, 12], timbre: { wave: 'triangle', attack: 0.018, decay: 1.1, gain: 0.17, thick: 7, sweep: [1100, 320], echo: 0.12 }, step: 0.28, texture: 'thud' },
  polgar: { root: 329.63, scale: [0, 2, 4, 7, 9, 12], timbre: { wave: 'sawtooth', attack: 0.004, decay: 0.32, gain: 0.16, sweep: [4200, 1500], thick: 10, echo: 0.22 }, step: 0.1, texture: 'spark' },
  fischer: { root: 220, scale: [0, 3, 5, 7, 10], timbre: { wave: 'sine', attack: 0.002, decay: 0.18, gain: 0.26, echo: 0.04 }, step: 0.09, texture: 'click' },
};

const BY_EMBLEM: Record<PieceType, Pick<MasterSound, 'scale' | 'texture'> & { wave: OscillatorType }> = {
  p: { scale: [0, 2, 4, 7, 9], texture: 'none', wave: 'triangle' },
  n: { scale: [0, 1, 4, 5, 7, 8, 11], texture: 'spark', wave: 'sawtooth' },
  b: { scale: [0, 2, 4, 5, 7, 9, 11], texture: 'none', wave: 'triangle' },
  r: { scale: [0, 5, 7, 10, 12], texture: 'thud', wave: 'square' },
  q: { scale: [0, 2, 4, 7, 9], texture: 'none', wave: 'sawtooth' },
  k: { scale: [0, 3, 5, 7, 10], texture: 'click', wave: 'sine' },
};

/** Un maestro que no está en la lista recibe un sello propio, siempre el mismo, de su color y su pieza. */
function soundFor(master: MasterRef): MasterSound {
  const known = SOUNDS[master.id];
  if (known) return known;
  const e = BY_EMBLEM[master.emblem];
  const hue = ((master.hue % 360) + 360) % 360;
  return {
    root: 130.81 * 2 ** ((hue / 360) * 1.2),
    scale: e.scale,
    timbre: { wave: e.wave, attack: 0.008, decay: 0.55, gain: 0.14, sweep: e.wave === 'sine' || e.wave === 'triangle' ? undefined : [2200, 600], echo: 0.3 },
    step: 0.14,
    texture: e.texture,
  };
}

interface Contour {
  /** Grados de la escala (pueden pasar de una octava). */
  degrees: number[];
  /** Multiplica la separación entre notas. */
  pace: number;
  /** Multiplica la duración de la última nota. */
  hold: number;
  /** Acorde final con las tres notas de abajo a la vez. */
  chord?: boolean;
  /** La textura suena al empezar. */
  hit?: boolean;
  /** Oscurece el timbre (jugada perdida). */
  dark?: boolean;
  /** Notas cortadas (alarma de jaque). */
  staccato?: boolean;
}

const CONTOURS: Record<Mood, Contour> = {
  greet: { degrees: [0, 2, 4], pace: 1.15, hold: 2.2 },
  open: { degrees: [0, 2], pace: 0.8, hold: 1.4 },
  neutral: { degrees: [2], pace: 1, hold: 1.2 },
  capture: { degrees: [4, 2, 0], pace: 0.6, hold: 1.5, hit: true },
  check: { degrees: [4, 4, 6], pace: 0.55, hold: 1.8, hit: true, staccato: true },
  win: { degrees: [0, 2, 4, 7], pace: 0.85, hold: 2.6, chord: true },
  lose: { degrees: [4, 2, 1, 0], pace: 1.35, hold: 2.4, dark: true },
  draw: { degrees: [0, 3], pace: 1.1, hold: 2.2 },
};

const degreeToFreq = (s: MasterSound, degree: number): number => {
  const octave = Math.floor(degree / s.scale.length);
  const idx = ((degree % s.scale.length) + s.scale.length) % s.scale.length;
  return s.root * 2 ** ((s.scale[idx]! + 12 * octave) / 12);
};

function note(c: AudioContext, bus: AudioBus, at: number, freq: number, length: number, t: Timbre, dark: boolean, staccato: boolean): void {
  const dur = staccato ? Math.min(length, 0.14) : length;
  const out = c.createGain();
  out.gain.setValueAtTime(0.0001, at);
  out.gain.exponentialRampToValueAtTime(t.gain, at + t.attack);
  out.gain.exponentialRampToValueAtTime(0.0001, at + dur);

  let head: AudioNode = out;
  if (t.sweep || dark) {
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    const [from, to] = t.sweep ?? [2400, 700];
    f.frequency.setValueAtTime(dark ? from * 0.55 : from, at);
    f.frequency.exponentialRampToValueAtTime(Math.max(120, dark ? to * 0.6 : to), at + dur);
    f.connect(out);
    head = f;
  }

  const make = (cents: number) => {
    const osc = c.createOscillator();
    osc.type = t.wave;
    osc.frequency.setValueAtTime(freq, at);
    osc.detune.setValueAtTime(cents, at);
    osc.connect(head);
    osc.start(at);
    osc.stop(at + dur + 0.03);
    return osc;
  };
  const main = make(0);
  if (t.thick) make(t.thick);
  if (t.vibrato) {
    const lfo = c.createOscillator();
    const depth = c.createGain();
    lfo.frequency.value = t.vibrato[0];
    depth.gain.value = t.vibrato[1];
    lfo.connect(depth).connect(main.detune);
    lfo.start(at);
    lfo.stop(at + dur + 0.03);
  }

  out.connect(bus.input);
  if (t.echo > 0) {
    const send = c.createGain();
    send.gain.value = t.echo;
    out.connect(send).connect(bus.echo);
  }
}

function texture(c: AudioContext, bus: AudioBus, kind: TextureKind, at: number): void {
  if (kind === 'none') return;
  const burst = (type: BiquadFilterType, freq: number, gain: number, length: number) => {
    const src = c.createBufferSource();
    src.buffer = noise(c);
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    src.connect(f).connect(g).connect(bus.input);
    src.start(at);
    src.stop(at + length + 0.02);
  };
  const sweep = (from: number, to: number, gain: number, length: number) => {
    const osc = c.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + length);
    const g = c.createGain();
    g.gain.setValueAtTime(gain, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(g).connect(bus.input);
    osc.start(at);
    osc.stop(at + length + 0.02);
  };
  if (kind === 'thud') {
    sweep(112, 42, 0.5, 0.3);
    burst('lowpass', 380, 0.22, 0.12);
  } else if (kind === 'spark') {
    burst('highpass', 4200, 0.16, 0.14);
    sweep(1900, 280, 0.09, 0.14);
  } else {
    burst('highpass', 5200, 0.2, 0.02);
  }
}

/**
 * Reproduce el sello del maestro para un estado de ánimo. Devuelve cuánto dura (s) para encadenar la voz.
 * Con el sonido apagado o sin audio no hace nada y la duración igual se calcula.
 */
export function playMotif(master: MasterRef, mood: Mood): number {
  const sound = soundFor(master);
  const contour = CONTOURS[mood];
  const gap = sound.step * contour.pace;
  const lastLength = sound.timbre.decay * contour.hold;
  const total = gap * (contour.degrees.length - 1) + lastLength;

  withAudio((c, bus) => {
    const t0 = c.currentTime + 0.02;
    if (contour.hit) texture(c, bus, sound.texture, t0);
    else if (mood === 'greet' && sound.texture === 'click') texture(c, bus, 'click', t0);
    contour.degrees.forEach((degree, i) => {
      const last = i === contour.degrees.length - 1;
      const length = last ? lastLength : Math.max(sound.timbre.decay * 0.6, gap * 1.6);
      note(c, bus, t0 + i * gap, degreeToFreq(sound, degree), length, sound.timbre, !!contour.dark, !!contour.staccato && !last);
    });
    if (contour.chord) {
      const at = t0 + gap * contour.degrees.length;
      for (const degree of [0, 2, 4]) note(c, bus, at, degreeToFreq(sound, degree + sound.scale.length), lastLength, sound.timbre, false, false);
    }
  });
  return total + (contour.chord ? gap : 0);
}
