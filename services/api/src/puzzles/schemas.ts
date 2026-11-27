// Validación de lo que entra a la capa de puzzles: el catálogo, el archivo de progreso y las peticiones HTTP.
// Solo forma y coherencia de datos; nunca reglas de ajedrez (esas son del núcleo C++).
import { z } from 'zod';

import { applyUci, pieceCount, placementOf } from './placement.js';
import { LEVELS_PER_WORLD, WORLD_COUNT } from './worlds.js';

export const uciSchema = z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/, 'Jugada UCI mal formada');

const fenSchema = z
  .string()
  .max(100)
  .refine((f) => /^\S+ [wb] \S+ \S+ \d+ \d+$/.test(f), 'FEN mal formada')
  .refine((f) => {
    try {
      placementOf(f);
      return true;
    } catch {
      return false;
    }
  }, 'Disposición de piezas no válida');

export const puzzleSchema = z
  .object({
    id: z.string().min(1).max(24),
    /** FEN de Lichess: la posición ANTES de la jugada del rival. */
    fen: fenSchema,
    /** `moves[0]` es la jugada del rival; `moves[1]`, `moves[3]`… son las del usuario. */
    moves: z.array(uciSchema).min(2).max(40),
    /** Posición tras `moves[0]`: la que ve el usuario al empezar. */
    startFen: fenSchema,
    /** Posición tras la línea principal completa (para medir cuánto hay que mover hasta el puzzle siguiente). */
    endFen: fenSchema,
    userColor: z.enum(['w', 'b']),
    /** Por cada jugada del usuario: la de la solución primero y, después, los mates alternativos. */
    accepts: z.array(z.array(uciSchema).min(1).max(12)).min(1).max(20),
    rating: z.number().int().min(0).max(4000),
    themes: z.array(z.string().min(1).max(40)).max(30),
    pieceCount: z.number().int().min(2).max(32),
    userMoves: z.number().int().min(1).max(20),
    world: z.number().int().min(1).max(WORLD_COUNT).nullable(),
    level: z.number().int().min(1).max(LEVELS_PER_WORLD).nullable(),
  })
  .superRefine((p, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (p.moves.length % 2 !== 0) return bad('La línea debe terminar en jugada del usuario (número par de jugadas)');
    if (p.userMoves !== p.moves.length / 2) bad('userMoves no coincide con la longitud de la línea');
    if (p.accepts.length !== p.userMoves) return bad('accepts debe tener una entrada por jugada del usuario');
    p.accepts.forEach((list, i) => {
      if (list[0] !== p.moves[2 * i + 1]) bad(`accepts[${i}] debe empezar por la jugada de la solución`);
      if (new Set(list).size !== list.length) bad(`accepts[${i}] tiene jugadas repetidas`);
    });
    if ((p.world === null) !== (p.level === null)) bad('world y level deben ir juntos o ser ambos null');
    if (p.startFen.split(' ')[1] !== p.userColor) bad('userColor no coincide con el turno de startFen');
    try {
      if (pieceCount(placementOf(p.startFen)) !== p.pieceCount) bad('pieceCount no coincide con startFen');
      let board = placementOf(p.fen);
      board = applyUci(board, p.moves[0] as string);
      if (board !== placementOf(p.startFen)) bad('startFen no es el resultado de la primera jugada');
      for (let i = 1; i < p.moves.length; i++) board = applyUci(board, p.moves[i] as string);
      if (board !== placementOf(p.endFen)) bad('endFen no es el resultado de la línea completa');
    } catch {
      bad('La línea no se puede aplicar sobre la posición inicial');
    }
  });
export type Puzzle = z.infer<typeof puzzleSchema>;

export const catalogSchema = z
  .object({
    schemaVersion: z.literal(1),
    generatedAt: z.string().max(40),
    /** De dónde salen los datos: `lichess` para el catálogo real, `demo-sintetico` para el de desarrollo. */
    source: z.string().min(1).max(60),
    puzzles: z.array(puzzleSchema),
  })
  .superRefine((c, ctx) => {
    const ids = new Set<string>();
    const slots = new Set<string>();
    c.puzzles.forEach((p, i) => {
      if (ids.has(p.id)) ctx.addIssue({ code: 'custom', message: `ID repetido: ${p.id}`, path: ['puzzles', i] });
      ids.add(p.id);
      if (p.world !== null) {
        const key = `${p.world}-${p.level}`;
        if (slots.has(key)) ctx.addIssue({ code: 'custom', message: `Nivel repetido: ${key}`, path: ['puzzles', i] });
        slots.add(key);
      }
    });
  });
export type CatalogFile = z.infer<typeof catalogSchema>;

export const levelKey = (world: number, level: number) => `${world}-${level}`;

export const progressFileSchema = z.object({
  version: z.literal(1),
  player: z.object({ elo: z.number().int().min(100).max(4000), games: z.number().int().min(0) }).default({ elo: 1200, games: 0 }),
  levels: z.record(
    z.string().regex(/^[1-8]-([1-9]|[12][0-9]|30)$/),
    z.object({
      stars: z.number().int().min(0).max(3),
      bestTimeMs: z.number().int().min(0).nullable(),
    }),
  ),
});
export type ProgressFile = z.infer<typeof progressFileSchema>;

export const startSessionSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('campaign'),
    world: z.number().int().min(1).max(WORLD_COUNT),
    level: z.number().int().min(1).max(LEVELS_PER_WORLD),
  }),
  z.object({ mode: z.literal('rated') }),
  z.object({ mode: z.literal('quick') }),
  z.object({ mode: z.literal('timed') }),
]);
export type StartSession = z.infer<typeof startSessionSchema>;
