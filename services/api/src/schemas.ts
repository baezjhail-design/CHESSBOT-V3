// Validación de lo que entra por HTTP. Solo forma, nunca reglas de ajedrez: esas son del núcleo.
import { z } from 'zod';

const square = z.string().regex(/^[a-h][1-8]$/);

export const newGameSchema = z.object({
  mode: z.enum(['human-vs-robot', 'two-humans', 'robot-demo']), // 'online' solo entra por /api/v1/online/*,
  humanColor: z.enum(['w', 'b', 'random']),
  masterId: z.string().min(1).max(40),
  /** Segundo maestro en Robot vs robot. `null` o ausente = el mismo maestro contra sí mismo. */
  rivalMasterId: z.string().min(1).max(40).nullish(),
  elo: z.number().int().min(400).max(3500),
  minutes: z.number().min(0.1).max(600).nullable(),
  incrementSeconds: z.number().int().min(0).max(300),
  commentary: z.boolean(),
});
export type NewGame = z.infer<typeof newGameSchema>;

export const moveSchema = z.object({
  from: square,
  to: square,
  promotion: z.enum(['q', 'r', 'b', 'n']).optional(),
});

export const onlineHostSchema = z.object({
  name: z.string().trim().min(1).max(24),
  color: z.enum(['w', 'b', 'random']),
  minutes: z.number().min(1).max(180).nullable(),
  incrementSeconds: z.number().int().min(0).max(60),
});
export const onlineJoinSchema = z.object({
  name: z.string().trim().min(1).max(24),
  code: z.string().regex(/^[A-Za-z0-9]{6}$/),
});
