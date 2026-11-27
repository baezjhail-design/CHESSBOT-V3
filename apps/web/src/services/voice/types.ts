import type { PieceType } from '../../types/game';

/** Cómo suena lo que dice o hace el maestro en este momento. */
export type Mood = 'neutral' | 'greet' | 'open' | 'capture' | 'check' | 'win' | 'lose' | 'draw';

export const MOODS: readonly Mood[] = ['neutral', 'greet', 'open', 'capture', 'check', 'win', 'lose', 'draw'];

/** Lo mínimo que hace falta saber de un maestro (viene del catálogo de la API). */
export interface MasterRef {
  id: string;
  hue: number;
  emblem: PieceType;
}
