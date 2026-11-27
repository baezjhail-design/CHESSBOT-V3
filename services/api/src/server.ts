// Servidor HTTP + WebSocket. Traduce entre la pantalla (contratos de apps/web) y el núcleo (NDJSON).
// No decide nada de la partida: valida la forma, reenvía y publica lo que el núcleo dice.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';

import { Commentator } from './commentary.js';
import type { Config } from './config.js';
import { CoreClient, CoreError, type CoreReply } from './core-client.js';
import { OnlineBridge } from './online-bridge.js';
import { registerPuzzleRoutes } from './puzzles/routes.js';
import { moveSchema, newGameSchema, onlineHostSchema, onlineJoinSchema } from './schemas.js';

const HTTP_BY_CODE: Record<string, number> = {
  INVALID_MOVE: 422,
  INVALID_REQUEST: 400,
  BAD_REQUEST: 400,
  BOARD_STATE_MISMATCH: 409,
  SENSOR_READ_FAILED: 409,
  MOTION_COMMAND_REJECTED: 409,
  DEVICE_OFFLINE: 503,
  ONLINE_UNAVAILABLE: 503,
  ROOM_NOT_FOUND: 404,
  ROOM_FULL: 409,
  CALIBRATION_MISSING_PIECES: 409,
  CALIBRATION_DUPLICATE_TAG: 409,
  CALIBRATION_WRONG_POSITION: 409,
  CALIBRATION_PIECES_OUTSIDE: 409,
  TIMEOUT: 504,
};

interface Device {
  id: string;
  kind: string;
  state: string;
  lastSeen: number | null;
  latencyMs: number | null;
  firmware: string | null;
}

export interface Built {
  app: FastifyInstance;
  core: CoreClient;
  close: () => Promise<void>;
}

export async function buildServer(config: Config, coreOverride?: CoreClient): Promise<Built> {
  const app = Fastify({ logger: false, bodyLimit: 16 * 1024 });
  const core = coreOverride ?? new CoreClient(config.coreSocket, config.requestTimeoutMs);
  const commentator = new Commentator(config.dataDir);
  const catalog: unknown = JSON.parse(readFileSync(join(config.dataDir, 'catalog.json'), 'utf8'));
  const startedAt = Date.now();
  const online = new OnlineBridge(core, config.onlineUrl);

  await app.register(cors, { origin: config.corsOrigins.length ? config.corsOrigins : false, methods: ['GET', 'POST'] });
  await app.register(websocket, { options: { maxPayload: 4096 } });

  // ── Seguridad básica ──────────────────────────────────────────────────────
  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    if (config.token && req.method === 'POST' && req.headers.authorization !== `Bearer ${config.token}`) {
      return reply.code(401).send({ code: 'UNAUTHORIZED', message: 'Falta el token de la API' });
    }
  });
  // Límite sencillo por IP para las órdenes: una pantalla amable no manda más de unas pocas por segundo.
  const hits = new Map<string, { n: number; at: number }>();
  app.addHook('preHandler', async (req, reply) => {
    if (req.method !== 'POST') return;
    const now = Date.now();
    const h = hits.get(req.ip);
    if (!h || now - h.at > 1000) hits.set(req.ip, { n: 1, at: now });
    else if (++h.n > 20) return reply.code(429).send({ code: 'RATE_LIMITED', message: 'Demasiadas órdenes seguidas' });
    if (hits.size > 1000) hits.clear();
  });

  // ── Estado de dispositivos ────────────────────────────────────────────────
  async function devices(): Promise<Device[]> {
    const now = Date.now();
    const api: Device = { id: 'api-01', kind: 'api', state: 'online', lastSeen: now, latencyMs: 0, firmware: '0.1.0' };
    if (!core.online) {
      return [
        api,
        { id: 'chess-core', kind: 'core', state: 'offline', lastSeen: core.lastSeen, latencyMs: null, firmware: null },
      ];
    }
    const t0 = Date.now();
    try {
      const r = await core.request('getDevices');
      const list = (r.data as Device[]) ?? [];
      const rtt = Date.now() - t0;
      return [api, ...list.map((d) => (d.kind === 'core' ? { ...d, latencyMs: rtt } : d))];
    } catch {
      return [api, { id: 'chess-core', kind: 'core', state: 'degraded', lastSeen: core.lastSeen, latencyMs: null, firmware: null }];
    }
  }

  // ── WebSocket ─────────────────────────────────────────────────────────────
  const sockets = new Set<{ send: (s: string) => void; readyState: number }>();
  const broadcast = (message: unknown) => {
    const text = JSON.stringify(message);
    for (const s of sockets) if (s.readyState === 1) s.send(text);
  };
  core.on('event', (msg) => {
    if (msg.type === 'devices.status') {
      void devices().then((d) => broadcast({ type: 'devices.status', data: d }));
      return;
    }
    broadcast(msg);
    if (msg.type === 'game.snapshot') {
      const c = commentator.onSnapshot(msg.data as Parameters<Commentator['onSnapshot']>[0]);
      if (c) broadcast({ type: 'game.commentary', data: c });
      // En Robot vs robot un mismo snapshot puede generar dos voces: el comentario principal
      // y su réplica. Se difunden los dos, en orden, para que la pantalla los lea por separado.
      for (const reply of commentator.drain()) broadcast({ type: 'game.commentary', data: reply });
    }
  });
  core.on('state', (online) => {
    void devices().then((d) => broadcast({ type: 'devices.status', data: d }));
    if (!online) broadcast({ type: 'system.error', data: { code: 'DEVICE_OFFLINE', severity: 'error', correlationId: null, at: Date.now() } });
  });
  const deviceTimer = setInterval(() => {
    if (sockets.size && !core.online) void devices().then((d) => broadcast({ type: 'devices.status', data: d }));
  }, 2500);

  // Puzzles: rutas y eventos nuevos. No tocan nada de lo anterior; sin catálogo responden 503.
  const puzzles = registerPuzzleRoutes(app, config, broadcast);

  app.get('/ws', { websocket: true }, (socket, req) => {
    if (config.token) {
      const t = new URL(req.url, 'http://x').searchParams.get('token');
      if (t !== config.token) return socket.close(4401, 'unauthorized');
    }
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));
    socket.on('message', () => undefined); // la pantalla no manda nada por aquí: las órdenes son HTTP
    void (async () => {
      try {
        const r = await core.request('getSnapshot');
        socket.send(JSON.stringify({ type: 'game.snapshot', data: r.data }));
      } catch {
        /* sin núcleo: la pantalla verá el estado en devices.status */
      }
      socket.send(JSON.stringify({ type: 'devices.status', data: await devices() }));
      const puzzleState = puzzles.snapshotIfActive();
      if (puzzleState) socket.send(JSON.stringify({ type: 'puzzle.state', data: puzzleState }));
    })();
  });

  // ── HTTP ──────────────────────────────────────────────────────────────────
  const fail = (reply: FastifyReply, code: string, message?: string) =>
    reply.code(HTTP_BY_CODE[code] ?? 500).send({ code, message: message ?? code });

  async function command(reply: FastifyReply, cmd: string, data?: unknown) {
    try {
      const r: CoreReply = await core.request(cmd, data);
      if (!r.ok) return fail(reply, r.code ?? 'INTERNAL');
      return { ok: true };
    } catch (e) {
      if (e instanceof CoreError) return fail(reply, e.code, e.message);
      throw e;
    }
  }

  app.get('/api/v1/status', async () => devices());
  app.get('/api/v1/health', async () => ({ ok: true, core: core.online, uptimeS: Math.round((Date.now() - startedAt) / 1000) }));
  app.get('/api/v1/catalog', async () => catalog);

  app.get('/api/v1/game', async (_req, reply) => {
    try {
      const r = await core.request('getGame');
      return r.data ?? null;
    } catch (e) {
      if (e instanceof CoreError) return fail(reply, e.code, e.message);
      throw e;
    }
  });

  app.post('/api/v1/games', async (req, reply) => {
    const parsed = newGameSchema.safeParse(req.body);
    if (!parsed.success) return fail(reply, 'INVALID_REQUEST', parsed.error.issues[0]?.message);
    commentator.newGame(parsed.data);
    // `rivalMasterId` es información de presentación para los duelos: el núcleo C++ decide el
    // estado de la partida y no necesita saber qué dos personajes se están pinchando. Se quita
    // antes de reenviar la orden para no cambiar el contrato con el núcleo.
    const { rivalMasterId: _rival, ...coreRequest } = parsed.data;
    void _rival;
    return command(reply, 'newGame', coreRequest);
  });
  app.post('/api/v1/game/pause', async (_q, reply) => command(reply, 'pause'));
  app.post('/api/v1/game/resume', async (_q, reply) => command(reply, 'resume'));
  app.post('/api/v1/game/reset', async (_q, reply) => command(reply, 'reset'));
  app.post('/api/v1/game/resign', async (_q, reply) => {
    if (online.active) online.resign();
    return command(reply, 'resign');
  });
  // ── Modo online ───────────────────────────────────────────────────────────
  const onlineGuard = (reply: FastifyReply) => (online.enabled ? null : fail(reply, 'ONLINE_UNAVAILABLE', 'CHESSBOT_ONLINE_URL no está configurada'));
  app.get('/api/v1/online', async () => ({ enabled: online.enabled, ...online.status() }));
  app.post('/api/v1/online/host', async (req, reply) => {
    const off = onlineGuard(reply);
    if (off) return off;
    const p = onlineHostSchema.safeParse(req.body);
    if (!p.success) return fail(reply, 'INVALID_REQUEST');
    try {
      await online.host(p.data);
      return online.status();
    } catch (e) {
      return fail(reply, e instanceof CoreError ? e.code : 'ONLINE_UNAVAILABLE');
    }
  });
  app.post('/api/v1/online/join', async (req, reply) => {
    const off = onlineGuard(reply);
    if (off) return off;
    const p = onlineJoinSchema.safeParse(req.body);
    if (!p.success) return fail(reply, 'INVALID_REQUEST');
    try {
      await online.join(p.data.name, p.data.code);
      return online.status();
    } catch (e) {
      return fail(reply, e instanceof CoreError ? e.code : 'ONLINE_UNAVAILABLE');
    }
  });
  app.post('/api/v1/online/leave', async () => {
    await online.leave();
    return online.status();
  });
  app.post('/api/v1/game/move', async (req, reply) => {
    const parsed = moveSchema.safeParse(req.body);
    if (!parsed.success) return fail(reply, 'INVALID_MOVE', 'Jugada mal formada');
    return command(reply, 'move', parsed.data);
  });
  app.post('/api/v1/motion/stop', async (_q, reply) => command(reply, 'stop'));
  app.post('/api/v1/motion/home', async (_q, reply) => command(reply, 'home'));
  // ── Hardware real: calibración de etiquetas, telemetría y tiempo de detección ──
  app.get('/api/v1/hardware', async (_q, reply) => {
    try {
      const r: CoreReply = await core.request('getHardware');
      if (!r.ok) return fail(reply, r.code ?? 'INTERNAL');
      return r.data;
    } catch (e) {
      if (e instanceof CoreError) return fail(reply, e.code, e.message);
      throw e;
    }
  });
  app.post('/api/v1/hardware/calibrate-tags', async (_q, reply) => {
    try {
      const r: CoreReply = await core.request('calibrateTags');
      if (!r.ok) return fail(reply, r.code ?? 'INTERNAL');
      return { ok: true, ...(r.data as object) };
    } catch (e) {
      if (e instanceof CoreError) return fail(reply, e.code, e.message);
      throw e;
    }
  });
  app.post('/api/v1/board/verify', async (_q, reply) => command(reply, 'verify'));

  // ── Voz: la pantalla habla solo con este origen; la API reenvía a los servicios locales ─────────────
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 400_000 }, (_req, body, done) => done(null, body));
  async function proxy(reply: FastifyReply, url: string, init: RequestInit, timeoutMs: number) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
      const body = Buffer.from(await res.arrayBuffer());
      return reply.code(res.status).type(res.headers.get('content-type') ?? 'application/octet-stream').send(body);
    } catch {
      return reply.code(503).send({ code: 'VOICE_DOWN', message: 'El servicio de voz no responde' });
    }
  }
  app.get('/tts/health', async (_q, reply) => proxy(reply, `${config.ttsUrl}/tts/health`, {}, 1500));
  app.post('/tts', async (req, reply) =>
    proxy(reply, `${config.ttsUrl}/tts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req.body ?? {}) }, 20_000));
  app.get('/stt/health', async (_q, reply) => proxy(reply, `${config.sttUrl}/stt/health`, {}, 1500));
  app.post('/stt', { bodyLimit: 400_000 }, async (req, reply) => {
    if (!Buffer.isBuffer(req.body)) return fail(reply, 'INVALID_REQUEST', 'Se esperaba audio PCM');
    return proxy(reply, `${config.sttUrl}/stt`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(req.body) }, 15_000);
  });

  if (config.devRoutes) {
    // Manipulación del mundo simulado (levantar/soltar piezas, averías). Nunca en producción.
    app.post('/api/v1/dev/sim', async (req, reply) => command(reply, 'sim', req.body));
  }

  if (config.staticDir) {
    // La interfaz servida por la propia API habla con la API: se le avisa que su fuente es real, no la demostración.
    const indexPath = join(config.staticDir, 'index.html');
    const indexHtml = readFileSync(indexPath, 'utf8').replace('<head>', "<head><script>window.__CHESSBOT_SOURCE__='real'</script>");
    await app.register(fastifyStatic, { root: config.staticDir, wildcard: false, index: false });
    const sendIndex = (reply: FastifyReply) => reply.header('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(indexHtml);
    app.get('/', async (_req, reply) => sendIndex(reply));
    // La interfaz es una SPA: cualquier ruta que no sea /api ni /ws devuelve index.html.
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/ws')) return sendIndex(reply);
      return reply.code(404).send({ code: 'NOT_FOUND', message: 'No existe' });
    });
  }

  core.start();
  return {
    app,
    core,
    close: async () => {
      clearInterval(deviceTimer);
      puzzles.close();
      await online.leave();
      core.stop();
      await app.close();
    },
  };
}
