import type { MoveRecord, GameResult, Color } from '../../types/game';
import type { VoiceProfile } from './profiles';
import type { Mood } from './types';

export interface Phrase {
  text: string;
  pitch: number;
  rate: number;
  volume: number;
  /** Silencio después de la frase, en ms. */
  pauseAfter: number;
  /** Cuánta emoción lleva (0 a 1). Piper la usa para variar más o menos la entonación. */
  energy: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Cómo cambia la voz según lo que está pasando. Valores sumados al perfil del maestro. */
const MOOD: Record<Mood, { pitch: number; rate: number; volume: number }> = {
  neutral: { pitch: 0, rate: 0, volume: 0 },
  greet: { pitch: 0.04, rate: -0.02, volume: 0 },
  open: { pitch: 0, rate: 0.01, volume: 0 },
  capture: { pitch: 0.06, rate: 0.05, volume: 0.05 },
  check: { pitch: 0.1, rate: 0.08, volume: 0.08 },
  win: { pitch: 0.08, rate: -0.02, volume: 0.1 },
  lose: { pitch: -0.07, rate: -0.09, volume: -0.05 },
  draw: { pitch: -0.02, rate: -0.05, volume: -0.03 },
};

/** Trozos con su signo de cierre. Una coma separa, pero con menos pausa que un punto. */
export function splitPhrases(text: string): Array<{ text: string; end: string }> {
  const out: Array<{ text: string; end: string }> = [];
  const re = /([^.!?…;:,]+)(\.\.\.|…|[.!?;:,]+|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const body = (m[1] ?? '').trim();
    const end = m[2] ?? '';
    if (body) out.push({ text: body, end });
    if (m[0] === '') re.lastIndex += 1;
  }
  return out;
}

/**
 * Frases que se sintetizan de una vez. Antes cada coma era un fragmento aparte: Piper y la voz del
 * sistema entonaban cada trozo por su cuenta y la voz sonaba entrecortada. Ahora solo se parte en
 * puntos, exclamaciones, interrogaciones y puntos suspensivos; las comas se quedan dentro, y la
 * entonación fluye como en una frase real. `splitPhrases` sigue sirviendo para el análisis fino.
 */
export function sentencesOf(text: string): Array<{ text: string; end: string }> {
  const out: Array<{ text: string; end: string }> = [];
  let body = '';
  for (const chunk of splitPhrases(text)) {
    body = body ? `${body}, ${chunk.text}` : chunk.text;
    if (chunk.end === ',' || chunk.end === ';' || chunk.end === ':') continue;
    out.push({ text: body, end: chunk.end });
    body = '';
  }
  if (body) out.push({ text: body, end: '' });
  return out;
}

/**
 * Signo de cierre que se le entrega al sintetizador. Piper y la voz del sistema entonan con
 * la puntuación: antes se descartaba y cada frase salía con la misma curva plana, sin subir
 * en las preguntas ni bajar al cerrar. Se unifican los signos repetidos y los puntos
 * suspensivos unicode se convierten en '...', que espeak-ng sí interpreta como pausa.
 */
function endMark(end: string, isLast: boolean): string {
  if (end.includes('…') || end.includes('...')) return '...';
  if (end.includes('!')) return '!';
  if (end.includes('?')) return '?';
  if (end.includes('.')) return '.';
  if (end.includes(',') || end.includes(';') || end.includes(':')) return ',';
  return isLast ? '.' : ',';
}

/**
 * Convierte una línea de texto en frases con tono, velocidad y pausas propios.
 * Lo que da "carisma" es la variación: la exclamación sube y acelera, la pregunta sube al final,
 * los puntos suspensivos frenan y dejan un silencio, y la última frase de una afirmación baja.
 * `random` se inyecta para poder probarlo.
 */
export function planSpeech(text: string, profile: VoiceProfile, mood: Mood, random: () => number = Math.random): Phrase[] {
  const chunks = sentencesOf(text);
  const adj = MOOD[mood];
  return chunks.map((chunk, i) => {
    const isLast = i === chunks.length - 1;
    let pitch = profile.pitch + adj.pitch;
    let rate = profile.rate + adj.rate;
    let volume = profile.volume + adj.volume;
    let pause = profile.pause;

    const exclaim = chunk.end.includes('!');
    const question = chunk.end.includes('?');
    const trail = chunk.end.includes('…') || chunk.end.includes('...');
    const comma = chunk.end === ',' || chunk.end === ';' || chunk.end === ':';

    if (exclaim) {
      pitch += 0.12 * profile.drama;
      rate += 0.08 * profile.drama;
      volume += 0.08 * profile.drama;
    }
    if (question) pitch += 0.14;
    if (trail) {
      rate -= 0.12;
      pitch -= 0.03;
      pause += 280;
    }
    if (comma) pause = Math.round(pause * 0.45);
    // Empieza con un poco de energía y una afirmación termina bajando.
    if (i === 0) pitch += 0.03;
    if (isLast && !exclaim && !question && !trail) pitch -= 0.06;
    // Las frases cortas suenan más rotundas.
    if (chunk.text.length < 14 && !question) rate -= 0.04;

    let energy = 0.35 + (mood === 'check' || mood === 'capture' || mood === 'win' ? 0.15 : mood === 'lose' ? -0.12 : 0);
    if (exclaim) energy += 0.4 * Math.min(1, profile.drama);
    if (question) energy += 0.15;
    if (trail) energy -= 0.15;

    const wobble = (random() - 0.5) * 2 * profile.swing;
    pitch += wobble * 0.5;
    rate += wobble * 0.35;
    pause += Math.round(random() * profile.swing * 120);

    return {
      text: chunk.text + endMark(chunk.end, isLast),
      pitch: clamp(pitch, 0.55, 1.65),
      rate: clamp(rate, 0.7, 1.4),
      volume: clamp(volume, 0.4, 1),
      pauseAfter: isLast ? 0 : clamp(Math.round(pause), 60, 900),
      energy: clamp(energy, 0, 1),
    };
  });
}

/** Estado de ánimo del maestro a partir de lo último que pasó en la partida. */
export function inferMood(input: { result: GameResult | null; robotColor: Color | null; lastMove: MoveRecord | null }): Mood {
  const { result, robotColor, lastMove } = input;
  if (result) {
    if (result.winner === 'draw') return 'draw';
    // Sin color de referencia no hay ni victoria ni derrota desde la voz que habla: antes esto
    // devolvía `lose` siempre, así que todos los remates de Robot vs robot sonaban a derrota.
    if (robotColor === null) return 'neutral';
    return result.winner === robotColor ? 'win' : 'lose';
  }
  if (lastMove?.check) return 'check';
  if (lastMove?.captured) return 'capture';
  return 'neutral';
}
