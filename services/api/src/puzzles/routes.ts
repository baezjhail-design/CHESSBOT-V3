// Rutas REST de los puzzles y publicación de sus eventos por el WebSocket existente.
//
// Todo es ADITIVO: no se toca ninguna ruta ni código de error ya existente. Si el catálogo falta o no es válido, la API
// arranca igual y estas rutas responden 503 PUZZLES_UNAVAILABLE (la partida normal no depende de los puzzles).
import { join } from 'node:path';

import type { FastifyInstance, FastifyReply } from 'fastify';

import type { Config } from '../config.js';
import { moveSchema } from '../schemas.js';
import { PuzzleCatalog } from './catalog.js';
import { PuzzleEngine, PuzzleError, type PuzzleSnapshot } from './engine.js';
import { INITIAL_ELO, ProgressStore } from './progress.js';
import { startSessionSchema } from './schemas.js';
import { SimBoard } from './sim-board.js';
import { LEVELS_PER_WORLD, levelKind, MAX_STARS_PER_WORLD, WORLD_COUNT, WORLDS, worldDef } from './worlds.js';

const HTTP_BY_CODE: Record<string, number> = {
  INVALID_REQUEST: 400,
  INVALID_MOVE: 422,
  PROMOTION_REQUIRED: 422,
  LEVEL_LOCKED: 403,
  LEVEL_NOT_FOUND: 404,
  NO_PUZZLE_AVAILABLE: 404,
  WORLD_NOT_FOUND: 404,
  NO_SESSION: 404,
  SESSION_ACTIVE: 409,
  NOT_USER_TURN: 409,
  HINTS_DISABLED: 409,
  NO_MORE_HINTS: 409,
  BOARD_UNAVAILABLE: 503,
  PUZZLES_UNAVAILABLE: 503,
};

export interface PuzzleModule {
  /** Instantánea para un cliente que acaba de conectarse; `null` si no hay ninguna sesión. */
  snapshotIfActive(): PuzzleSnapshot | null;
  close(): void;
}

export function registerPuzzleRoutes(app: FastifyInstance, config: Config, broadcast: (message: unknown) => void): PuzzleModule {
  const fail = (reply: FastifyReply, code: string, message?: string) =>
    reply.code(HTTP_BY_CODE[code] ?? 500).send({ code, message: message ?? code });

  let catalog: PuzzleCatalog | null = null;
  let unavailable = '';
  try {
    catalog = PuzzleCatalog.load(join(config.dataDir, 'puzzles.json'));
  } catch (e) {
    unavailable = (e as Error).message;
    console.warn(`[puzzles] desactivados: ${unavailable}`);
  }

  const progress = new ProgressStore(config.stateDir ? join(config.stateDir, 'puzzle-progress.json') : null);
  if (progress.warning) console.warn(`[puzzles] ${progress.warning}`);

  const engine = catalog
    ? new PuzzleEngine({
        catalog,
        progress,
        // Hasta que exista el adaptador del núcleo (contracts/ipc/puzzle-port.md) los puzzles corren sobre un tablero simulado.
        port: new SimBoard({ delayMs: config.puzzleDelayMs }),
        emit: (type, data) => broadcast({ type, data }),
      })
    : null;

  /** Ejecuta `fn` traduciendo los errores del motor a respuestas HTTP. Sin catálogo, 503. */
  const run = async (reply: FastifyReply, fn: (e: PuzzleEngine, c: PuzzleCatalog) => unknown) => {
    // El motivo concreto (con rutas del servidor) solo va al registro, nunca a la respuesta.
    if (!engine || !catalog) return fail(reply, 'PUZZLES_UNAVAILABLE', 'Los puzzles no están disponibles');
    try {
      return fn(engine, catalog);
    } catch (e) {
      if (e instanceof PuzzleError) return fail(reply, e.code, e.message);
      throw e;
    }
  };

  app.get('/api/v1/puzzles/worlds', async (_req, reply) =>
    run(reply, (_e, cat) => ({
      source: cat.source,
      totalStars: progress.totalStars(),
      maxStars: MAX_STARS_PER_WORLD * WORLD_COUNT,
      worlds: WORLDS.map((w) => {
        const stars = progress.worldStars(w.id);
        let completed = 0;
        for (let l = 1; l <= LEVELS_PER_WORLD; l++) if (progress.stars(w.id, l) > 0) completed++;
        return {
          id: w.id,
          name: w.name,
          setting: w.setting,
          tactic: w.tactic,
          stars,
          maxStars: MAX_STARS_PER_WORLD,
          unlocked: progress.isUnlocked(w.id, 1),
          levels: { total: LEVELS_PER_WORLD, available: cat.availableLevels(w.id), completed },
        };
      }),
    })),
  );

  app.get<{ Params: { id: string } }>('/api/v1/puzzles/worlds/:id', async (req, reply) =>
    run(reply, (_e, cat) => {
      const id = Number(req.params.id);
      const w = Number.isInteger(id) ? worldDef(id) : undefined;
      if (!w) return fail(reply, 'WORLD_NOT_FOUND', 'Ese mundo no existe');
      // Nunca se expone el contenido del puzzle: solo su estado en la campaña.
      return {
        id: w.id,
        name: w.name,
        setting: w.setting,
        tactic: w.tactic,
        stars: progress.worldStars(w.id),
        maxStars: MAX_STARS_PER_WORLD,
        levels: Array.from({ length: LEVELS_PER_WORLD }, (_, i) => {
          const level = i + 1;
          const rec = progress.record(w.id, level);
          return {
            level,
            kind: levelKind(level),
            available: cat.slot(w.id, level) !== undefined,
            unlocked: progress.isUnlocked(w.id, level),
            stars: rec?.stars ?? 0,
            bestTimeMs: rec?.bestTimeMs ?? null,
          };
        }),
      };
    }),
  );

  app.get('/api/v1/puzzles/progress', async (_req, reply) =>
    run(reply, () => ({
      totalStars: progress.totalStars(),
      worlds: WORLDS.map((w) => ({ world: w.id, stars: progress.worldStars(w.id) })),
      levels: progress.all(),
      // Si no se pudo leer o escribir el archivo, la pantalla puede avisar en lugar de perder el progreso en silencio.
      warning: progress.warning,
      saveError: progress.lastWriteError,
    })),
  );

  app.get('/api/v1/puzzles/player', async (_req, reply) =>
    run(reply, () => ({ elo: progress.player.elo, games: progress.player.games, initialElo: INITIAL_ELO })),
  );

  app.get('/api/v1/puzzles/session', async (_req, reply) => run(reply, (e) => e.snapshot()));

  app.post('/api/v1/puzzles/session', async (req, reply) => {
    const parsed = startSessionSchema.safeParse(req.body);
    if (!parsed.success) return fail(reply, 'INVALID_REQUEST', parsed.error.issues[0]?.message);
    return run(reply, (e) => e.start(parsed.data));
  });

  app.post('/api/v1/puzzles/session/move', async (req, reply) => {
    const parsed = moveSchema.safeParse(req.body);
    if (!parsed.success) return fail(reply, 'INVALID_MOVE', 'Jugada mal formada');
    return run(reply, (e) => {
      e.moveFromScreen(parsed.data.from, parsed.data.to, parsed.data.promotion);
      return { ok: true };
    });
  });

  app.post('/api/v1/puzzles/session/hint', async (_req, reply) => run(reply, (e) => e.hint()));
  app.post('/api/v1/puzzles/session/abort', async (_req, reply) => run(reply, (e) => e.abort()));

  return {
    snapshotIfActive: () => {
      const s = engine?.snapshot();
      return s && s.phase !== 'IDLE' ? s : null;
    },
    close: () => engine?.close(),
  };
}
