import { z } from 'zod';

export const masterSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Frase corta que describe cómo juega. */
  style: z.string(),
  /** Presentación del personaje. Opcional: un catálogo antiguo sigue siendo válido. */
  bio: z.string().optional(),
  /** Latiguillo que se muestra en su ficha. Opcional por la misma razón. */
  catchphrase: z.string().optional(),
  /** Género del personaje: la ficha y el avatar lo usan para el trato y el dibujo. Opcional en catálogos antiguos. */
  gender: z.enum(['hombre', 'mujer']).optional(),
  /** Matiz 0-359 para el escudo del maestro. */
  hue: z.number().min(0).max(359),
  /** Pieza que lo representa. */
  emblem: z.enum(['p', 'n', 'b', 'r', 'q', 'k']),
});
export type Master = z.infer<typeof masterSchema>;

export const difficultySchema = z.object({
  id: z.string(),
  label: z.string(),
  elo: z.number().int(),
  hint: z.string(),
});
export type Difficulty = z.infer<typeof difficultySchema>;

export const catalogSchema = z.object({
  schemaVersion: z.literal(1),
  masters: z.array(masterSchema).min(1),
  difficulties: z.array(difficultySchema).min(1),
  defaultMasterId: z.string(),
  defaultElo: z.number().int(),
});
export type Catalog = z.infer<typeof catalogSchema>;
