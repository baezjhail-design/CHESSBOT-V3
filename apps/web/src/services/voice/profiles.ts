import type { PieceType } from '../../types/game';
import type { VoiceColour } from '../audio-core';
import type { MasterRef } from './types';

/** Carácter de la voz: se aplica a la síntesis de voz del sistema, frase por frase. */
export interface VoiceProfile {
  /** Tono base (1 = normal). */
  pitch: number;
  /** Velocidad base (1 = normal). */
  rate: number;
  volume: number;
  /** Silencio entre frases, en ms. */
  pause: number;
  /** Cuánto cambia al azar de una frase a otra (0 = monótono, 0.3 = muy impredecible). */
  swing: number;
  /** Cuánto se nota la exclamación en el tono y la velocidad (0 a 1.5). */
  drama: number;
  /** Qué voz del sistema prefiere entre las que haya en español: así cada maestro suena distinto si hay varias. */
  voiceSlot: number;
  /** Color sonoro: graves, presencia, agudos y un poco de sala. Da a cada maestro un timbre propio sobre el modelo. */
  colour: VoiceColour;
}

// Un carácter por maestro. Ninguno imita voces reales: son rasgos de estilo. El modelo Piper
// ya aporta el timbre (dos voces femeninas y tres masculinas); aqui se ajusta el ritmo, la
// pausa y cuánta emoción se permite cada personaje.
const KNOWN: Record<string, VoiceProfile> = {
  // El Minimalista: claro y fluido, casi sin sorpresas.
  capablanca: { pitch: 1.04, rate: 0.96, volume: 0.95, pause: 230, swing: 0.05, drama: 0.5, voiceSlot: 0, colour: { low: 1.5, mid: 0, high: -1, echo: 0.04 } },
  // El Incendiario: rápido, agudo, impredecible; se le escapan las exclamaciones.
  tal: { pitch: 1.12, rate: 1.1, volume: 1, pause: 150, swing: 0.2, drama: 1.4, voiceSlot: 1, colour: { low: -1, mid: 3, high: 2.5, echo: 0.1 } },
  // La Muralla: pausada, serena, con el aplomo de quien no piensa alterarse.
  menchik: { pitch: 1.02, rate: 0.9, volume: 0.95, pause: 350, swing: 0.03, drama: 0.3, voiceSlot: 2, colour: { low: 4, mid: -2, high: -3.5, echo: 0.2 } },
  // La Cazadora: directa, rápida, con chispa pero sin teatro.
  polgar: { pitch: 1.08, rate: 1.12, volume: 1, pause: 130, swing: 0.1, drama: 1.0, voiceSlot: 3, colour: { low: -2, mid: 2, high: 3.5, echo: 0.05 } },
  // El Cínico: monótono a propósito. Ni swing, ni drama, ni pausa: no concede emoción.
  fischer: { pitch: 0.92, rate: 1.0, volume: 1, pause: 90, swing: 0.01, drama: 0.2, voiceSlot: 4, colour: { low: -3, mid: 4, high: 0, echo: 0 } },
};

const BY_EMBLEM: Record<PieceType, Pick<VoiceProfile, 'rate' | 'pause' | 'drama'>> = {
  p: { rate: 0.98, pause: 220, drama: 0.7 },
  n: { rate: 1.08, pause: 160, drama: 1.2 },
  b: { rate: 1.02, pause: 200, drama: 1 },
  r: { rate: 0.9, pause: 320, drama: 0.45 },
  q: { rate: 1.04, pause: 180, drama: 1.1 },
  k: { rate: 0.95, pause: 260, drama: 0.6 },
};

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Perfil de un maestro. Los cinco del catálogo tienen el suyo; cualquier otro que añada la API recibe uno propio
 * (siempre el mismo) calculado de su color y su pieza, para que no suene como los demás.
 */
export function profileFor(master: MasterRef): VoiceProfile {
  const known = KNOWN[master.id];
  if (known) return known;
  const e = BY_EMBLEM[master.emblem];
  const h = hash(master.id);
  return {
    // El color decide si es grave o agudo.
    pitch: 0.82 + ((((master.hue % 360) + 360) % 360) / 360) * 0.38,
    rate: e.rate,
    volume: 1,
    pause: e.pause,
    swing: 0.05 + (h % 12) / 100,
    drama: e.drama,
    voiceSlot: h % 5,
    colour: {
      low: (h % 7) - 3,
      mid: (((h >>> 3) % 5) - 2) * 1.5,
      high: (((h >>> 6) % 5) - 2) * 1.5,
      echo: 0.04 + ((h >>> 9) % 8) / 100,
    },
  };
}
