// Servidor del modo online. HTTP: invitados y salas. WebSocket: la partida (una conexión por jugador y sala).
// Autoridad de reglas, relojes y resultado; los clientes (tablero con robot o navegador) solo envían intenciones.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { join } from 'node:path';

import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';

import { cleanName, issueToken, loadSecret, verifyToken, type Identity } from './auth.js';
import type { Config } from './config.js';
import { Room, type RoomSnapshot } from './room.js';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin 0/O/1/I/L: se dicta y se teclea sin confundir
const newCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

const createSchema = z.object({
  color: z.enum(['w', 'b', 'random']),
  minutes: z.number().min(0.5).max(180).nullable(),
  incrementSeconds: z.number().int().min(0).max(60),
});
const moveMsg = z.object({
  t: z.literal('move'),
  from: z.string().regex(/^[a-h][1-8]$/),
  to: z.string().regex(/^[a-h][1-8]$/),
  promotion: z.enum(['q', 'r', 'b', 'n']).optional(),
  ply: z.number().int().min(0).max(1000).optional(),
});
const clientMsg = z.union([
  moveMsg,
  z.object({ t: z.literal('resign') }),
  z.object({ t: z.literal('hold'), on: z.boolean() }),
  z.object({ t: z.literal('ping') }),
]);

export interface OnlineServer {
  app: FastifyInstance;
  rooms: Map<string, Room>;
  close: () => Promise<void>;
  now: () => number;
}

interface Client {
  id: string;
  room: Room;
  send: (text: string) => void;
  close: (code: number, reason: string) => void;
  tokens: number;
  last: number;
}

export async function buildServer(config: Config, clock: () => number = Date.now): Promise<OnlineServer> {
  mkdirSync(config.dataDir, { recursive: true });
  const secret = loadSecret(config.secret, join(config.dataDir, 'secret'));
  const app = Fastify({ logger: false, bodyLimit: 4096, trustProxy: config.trustProxy });
  await app.register(websocket, { options: { maxPayload: 2048 } });

  // ── Salas y persistencia ────────────────────────────────────────────────
  const rooms = new Map<string, Room>();
  const file = join(config.dataDir, 'rooms.json');
  if (existsSync(file)) {
    try {
      for (const snap of JSON.parse(readFileSync(file, 'utf8')) as RoomSnapshot[]) {
        const r = Room.fromJSON(snap);
        if (r) { r.rebase(clock()); rooms.set(r.code, r); }
      }
    } catch { /* archivo ilegible: se empieza limpio, nunca se bloquea el servidor */ }
  }
  let dirty = false;
  const save = () => {
    dirty = false;
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify([...rooms.values()].map((r) => r.toJSON())));
    renameSync(tmp, file);
  };
  const markDirty = () => { dirty = true; };

  const clients = new Map<string, Set<Client>>(); // código → conexiones
  const broadcast = (room: Room) => {
    const now = clock();
    for (const c of clients.get(room.code) ?? []) c.send(JSON.stringify({ t: 'state', state: room.view(now, room.colorOf(c.id)) }));
    markDirty();
  };

  // ── Seguridad básica ────────────────────────────────────────────────────
  app.addHook('onRequest', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
  });
  const hits = new Map<string, { n: number; at: number }>();
  const limited = (ip: string, max: number, windowMs: number): boolean => {
    const now = clock();
    const h = hits.get(ip);
    if (!h || now - h.at > windowMs) { hits.set(ip, { n: 1, at: now }); return false; }
    if (hits.size > 5000) hits.clear();
    return ++h.n > max;
  };
  const auth = (header: unknown): Identity | null =>
    typeof header === 'string' && header.startsWith('Bearer ') ? verifyToken(secret, header.slice(7)) : null;

  // ── HTTP ────────────────────────────────────────────────────────────────
  app.get('/api/health', async () => ({ ok: true, rooms: rooms.size }));

  app.post('/api/guest', async (req, reply) => {
    if (limited(`g:${req.ip}`, 20, 60_000)) return reply.code(429).send({ code: 'RATE_LIMITED' });
    const name = cleanName((req.body as { name?: unknown } | null)?.name);
    if (!name) return reply.code(400).send({ code: 'BAD_NAME', message: 'El nombre debe tener de 2 a 20 letras, números, espacios, punto, guion o guion bajo.' });
    const { token, id } = issueToken(secret, name);
    return { token, id, name };
  });

  app.post('/api/rooms', async (req, reply) => {
    const who = auth(req.headers.authorization);
    if (!who) return reply.code(401).send({ code: 'UNAUTHORIZED' });
    if (limited(`r:${who.id}`, 10, 60_000)) return reply.code(429).send({ code: 'RATE_LIMITED' });
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ code: 'INVALID_REQUEST' });
    const open = [...rooms.values()].filter((r) => r.status !== 'over' && r.colorOf(who.id)).length;
    if (open >= config.maxOpenRoomsPerPlayer) return reply.code(409).send({ code: 'TOO_MANY_ROOMS' });
    let code = newCode();
    while (rooms.has(code)) code = newCode();
    const hostColor = parsed.data.color === 'random' ? (randomInt(2) ? 'w' : 'b') : parsed.data.color;
    const room = new Room(code, { hostColor, minutes: parsed.data.minutes, incrementSeconds: parsed.data.incrementSeconds }, who, clock());
    rooms.set(code, room);
    markDirty();
    return { code, hostColor };
  });

  app.get('/api/rooms/:code', async (req, reply) => {
    const room = rooms.get(String((req.params as { code: string }).code).toUpperCase());
    if (!room) return reply.code(404).send({ code: 'ROOM_NOT_FOUND' });
    return { code: room.code, status: room.status, config: room.config, host: room.seats[room.config.hostColor]?.name };
  });

  // ── WebSocket: la partida ───────────────────────────────────────────────
  app.get('/ws', { websocket: true }, (socket, req) => {
    const url = new URL(req.url, 'http://x');
    const who = verifyToken(secret, url.searchParams.get('token'));
    const code = (url.searchParams.get('room') ?? '').toUpperCase();
    const fail = (c: string) => { socket.send(JSON.stringify({ t: 'error', code: c })); socket.close(4000, c); };
    if (!who) return fail('UNAUTHORIZED');
    const room = rooms.get(code);
    if (!room) return fail('ROOM_NOT_FOUND');
    if (room.join(who, clock()) === 'full') return fail('ROOM_FULL');

    const client: Client = { id: who.id, room, send: (t) => socket.readyState === 1 && socket.send(t), close: (c, r) => socket.close(c, r), tokens: 20, last: clock() };
    const set = clients.get(code) ?? new Set<Client>();
    clients.set(code, set);
    // Un jugador solo tiene una conexión viva: la nueva reemplaza a la anterior (por ejemplo, tras caerse la red).
    for (const old of [...set]) if (old.id === who.id) { set.delete(old); old.close(4001, 'REPLACED'); }
    set.add(client);
    room.setConnected(who.id, true, clock());
    broadcast(room);

    socket.on('message', (raw) => {
      const now = clock();
      client.tokens = Math.min(20, client.tokens + ((now - client.last) / 1000) * 10);
      client.last = now;
      if (--client.tokens < 0) return socket.close(1008, 'RATE_LIMITED');
      let msg: z.infer<typeof clientMsg>;
      try {
        msg = clientMsg.parse(JSON.parse(String(raw)));
      } catch {
        return socket.send(JSON.stringify({ t: 'error', code: 'BAD_MESSAGE' }));
      }
      if (msg.t === 'ping') return socket.send(JSON.stringify({ t: 'pong', now }));
      if (msg.t === 'resign') { if (room.resign(who.id, now)) broadcast(room); return; }
      if (msg.t === 'hold') { if (room.setHold(who.id, msg.on, now)) broadcast(room); return; }
      const r = room.move(who.id, msg, msg.ply, now);
      if (!r.ok) {
        socket.send(JSON.stringify({ t: 'error', code: r.code }));
        broadcast(room); // si el fallo fue por tiempo o desfase, el cliente recibe el estado verdadero
        return;
      }
      broadcast(room);
    });
    socket.on('close', () => {
      if (!set.delete(client)) return; // reemplazada por otra conexión: no es una desconexión
      room.setConnected(who.id, false, clock());
      broadcast(room);
    });
    socket.on('error', () => socket.close());
  });

  // ── Interfaz del invitado ───────────────────────────────────────────────
  if (existsSync(config.publicDir)) {
    await app.register(fastifyStatic, { root: config.publicDir, wildcard: false });
    const page = readFileSync(join(config.publicDir, 'play.html'), 'utf8');
    app.get('/play/:code', async (_req, reply) => reply.header('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(page));
    app.get('/', async (_req, reply) => reply.header('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(page));
  }

  // ── Tic: relojes, abandonos, limpieza y guardado ─────────────────────────
  const timer = setInterval(() => {
    const now = clock();
    for (const room of rooms.values()) {
      if (room.tick(now)) broadcast(room);
      const age = now - room.lastActivity;
      if ((room.status === 'waiting' && age > config.waitingTtlMs) || (room.status !== 'waiting' && age > config.idleTtlMs)) {
        for (const c of clients.get(room.code) ?? []) c.close(4002, 'ROOM_EXPIRED');
        clients.delete(room.code);
        rooms.delete(room.code);
        markDirty();
      }
    }
    if (dirty) save();
  }, 500);

  return {
    app,
    rooms,
    now: clock,
    close: async () => {
      clearInterval(timer);
      save();
      await app.close();
    },
  };
}
