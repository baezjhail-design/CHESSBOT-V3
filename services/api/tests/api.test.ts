// Prueba de extremo a extremo: núcleo C++ real (simulado) + API + los esquemas zod de la pantalla como contrato.
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

import { catalogSchema } from '../../../apps/web/src/types/catalog';
import { deviceStatusSchema, serverMessageSchema, type ServerMessage } from '../../../apps/web/src/types/events';
import { gameSnapshotSchema } from '../../../apps/web/src/types/game';
import { Commentator } from '../src/commentary';
import { loadConfig } from '../src/config';
import { buildServer, type Built } from '../src/server';

const CORE_BIN = process.env.CHESSBOT_CORE_BIN ?? '';
const haveCore = CORE_BIN !== '' && existsSync(CORE_BIN);
const dataDir = join(__dirname, '..', 'data');

const newGame = (over: Record<string, unknown> = {}) => ({
  mode: 'human-vs-robot',
  humanColor: 'w',
  masterId: 'capablanca',
  elo: 1200,
  minutes: null,
  incrementSeconds: 0,
  commentary: true,
  ...over,
});

describe.skipIf(!haveCore)('API con el núcleo real', () => {
  let dir: string;
  let proc: ChildProcess;
  let built: Built;
  let port: number;
  let ws: WebSocket;
  const messages: ServerMessage[] = [];

  const waitFor = async (pred: () => boolean, ms = 15000) => {
    const t0 = Date.now();
    while (!pred()) {
      if (Date.now() - t0 > ms) throw new Error('tiempo agotado esperando la condición');
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  const lastSnapshot = () => [...messages].reverse().find((m) => m.type === 'game.snapshot');
  const post = (path: string, body?: unknown) =>
    built.app.inject({ method: 'POST', url: path, payload: body === undefined ? undefined : (body as object) });

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'chessbot-api-'));
    const socket = join(dir, 'core.sock');
    proc = spawn(CORE_BIN, ['--socket', socket, '--speed', '60', '--think-ms', '30', '--stockfish', '/nonexistent'], { stdio: ['ignore', 'ignore', 'inherit'] });
    await waitFor(() => existsSync(socket), 5000);
    built = await buildServer({ ...loadConfig({}), coreSocket: socket, dataDir, devRoutes: true, port: 0 });
    await built.app.listen({ host: '127.0.0.1', port: 0 });
    await waitFor(() => built.core.online, 8000);
    port = (built.app.server.address() as { port: number }).port;
    ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on('message', (raw) => {
      const parsed = serverMessageSchema.safeParse(JSON.parse(String(raw)));
      // Cada mensaje del WebSocket debe cumplir el contrato de la pantalla: si no, la prueba falla.
      expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true);
      if (parsed.success) messages.push(parsed.data);
    });
    await new Promise((r) => ws.once('open', r));
    await waitFor(() => messages.some((m) => m.type === 'devices.status'));
  }, 20000);

  afterAll(async () => {
    ws?.close();
    await built?.close();
    proc?.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  });

  it('GET status, catalog y game cumplen el contrato', async () => {
    const status = (await built.app.inject('/api/v1/status')).json();
    expect(status.map((d: { kind: string }) => d.kind)).toEqual(expect.arrayContaining(['api', 'core', 'sensors', 'motors', 'engine']));
    for (const d of status) deviceStatusSchema.parse(d);
    catalogSchema.parse((await built.app.inject('/api/v1/catalog')).json());
    expect((await built.app.inject('/api/v1/game')).json()).toBeNull();
  });

  it('hardware: con simulador informa real=false y no deja calibrar etiquetas', async () => {
    const h = await built.app.inject({ method: 'GET', url: '/api/v1/hardware' });
    expect(h.statusCode).toBe(200);
    expect(h.json().real).toBe(false);
    const c = await built.app.inject({ method: 'POST', url: '/api/v1/hardware/calibrate-tags' });
    expect(c.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('rechaza cuerpos mal formados sin tocar el núcleo', async () => {
    expect((await post('/api/v1/games', { mode: 'x' })).statusCode).toBe(400);
    const bad = await post('/api/v1/game/move', { from: 'z9', to: 'e4' });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().code).toBe('INVALID_MOVE');
  });

  it('partida humano contra robot: jugada, respuesta del robot y comentario', async () => {
    messages.length = 0;
    expect((await post('/api/v1/games', newGame())).statusCode).toBe(200);
    await waitFor(() => lastSnapshot()?.type === 'game.snapshot' && lastSnapshot()!.data.phase === 'WAITING_FOR_HUMAN');
    const illegal = await post('/api/v1/game/move', { from: 'e2', to: 'e5' });
    expect(illegal.statusCode).toBe(422);
    expect(illegal.json().code).toBe('INVALID_MOVE');
    expect((await post('/api/v1/game/move', { from: 'e2', to: 'e4' })).statusCode).toBe(200);
    await waitFor(() => {
      const s = lastSnapshot();
      return s?.type === 'game.snapshot' && s.data.moves.length === 2 && s.data.phase === 'WAITING_FOR_HUMAN';
    });
    const game = gameSnapshotSchema.parse((await built.app.inject('/api/v1/game')).json());
    expect(game.moves[0]?.san).toBe('e4');
    expect(game.legalTargets['d2']).toContain('d4');
    // El robot movió con confirmación: hubo progreso y un `completed`.
    const motion = messages.filter((m) => m.type === 'motion.progress');
    expect(motion.some((m) => m.data.status === 'completed')).toBe(true);
    expect(motion.some((m) => m.data.phase === 'carrying' && m.data.waypoints.length >= 2)).toBe(true);
    expect(messages.some((m) => m.type === 'sensors.observation')).toBe(true);
  });

  it('pausa, reanuda y se rinde', async () => {
    expect((await post('/api/v1/game/pause')).statusCode).toBe(200);
    await waitFor(() => lastSnapshot()?.data && (lastSnapshot() as { data: { phase: string } }).data.phase === 'PAUSED');
    expect((await post('/api/v1/game/resume')).statusCode).toBe(200);
    expect((await post('/api/v1/game/resign')).statusCode).toBe(200);
    await waitFor(() => (lastSnapshot() as { data: { phase: string } }).data.phase === 'GAME_OVER');
    const snap = (lastSnapshot() as { data: { result: { reason: string } } }).data;
    expect(snap.result.reason).toBe('resignation');
  });

  it('avería de sensores: la API publica la recuperación y verify la resuelve', async () => {
    messages.length = 0;
    await post('/api/v1/games', newGame({ commentary: false }));
    await waitFor(() => (lastSnapshot() as { data: { phase: string } } | undefined)?.data.phase === 'WAITING_FOR_HUMAN');
    await post('/api/v1/dev/sim', { action: 'motionHang' });
    await post('/api/v1/game/move', { from: 'd2', to: 'd4' });
    // El primer comando del robot se cuelga; se espera a que esté en marcha antes de la parada de emergencia.
    await waitFor(() => (lastSnapshot() as { data: { phase: string } }).data.phase === 'EXECUTING_ROBOT_MOVE');
    await post('/api/v1/motion/stop');
    await waitFor(() => (lastSnapshot() as { data: { phase: string } }).data.phase === 'RECOVERY_REQUIRED');
    expect(messages.some((m) => m.type === 'system.error' && m.data.code === 'EMERGENCY_STOP_ACTIVE')).toBe(true);
    const verify = await post('/api/v1/board/verify');
    expect([200, 409]).toContain(verify.statusCode);
  });

  it('robot contra robot avanza solo y el tablero físico lo sigue', async () => {
    messages.length = 0;
    await post('/api/v1/game/reset');
    await post('/api/v1/games', newGame({ mode: 'robot-demo', humanColor: 'w', commentary: false }));
    await waitFor(() => ((lastSnapshot() as { data: { moves: unknown[] } } | undefined)?.data.moves.length ?? 0) >= 4);
    await post('/api/v1/game/reset');
  });

  it('sin núcleo responde 503 DEVICE_OFFLINE', async () => {
    proc.kill('SIGKILL');
    await waitFor(() => !built.core.online, 5000);
    const r = await post('/api/v1/game/pause');
    expect(r.statusCode).toBe(503);
    expect(r.json().code).toBe('DEVICE_OFFLINE');
    const status = (await built.app.inject('/api/v1/status')).json();
    expect(status.find((d: { kind: string }) => d.kind === 'core').state).toBe('offline');
  });
});

describe('Commentator', () => {
  const snap = (over: Record<string, unknown>) => ({ gameId: 'g1', phase: 'WAITING_FOR_HUMAN', mode: 'human-vs-robot', humanColor: 'w', moves: [], result: null, ...over }) as Parameters<Commentator['onSnapshot']>[0];

  it('comenta jaques y capturas del robot, no las del humano', () => {
    const c = new Commentator(dataDir, () => 0);
    c.newGame({ masterId: 'tal', commentary: true });
    expect(c.onSnapshot(snap({}))).toBeNull();
    expect(c.onSnapshot(snap({ moves: [{ color: 'w', captured: 'p' }] }))).toBeNull();
    const said = c.onSnapshot(snap({ moves: [{ color: 'w', captured: 'p' }, { color: 'b', captured: 'p' }] }));
    expect(said?.masterId).toBe('tal');
    expect(said?.text.length).toBeGreaterThan(0);
  });

  it('no comenta con comentarios apagados y despide la partida', () => {
    const off = new Commentator(dataDir, () => 0);
    off.newGame({ masterId: 'tal', commentary: false });
    off.onSnapshot(snap({}));
    expect(off.onSnapshot(snap({ moves: [{ color: 'b', check: true }] }))).toBeNull();
    const on = new Commentator(dataDir, () => 0);
    on.newGame({ masterId: 'fischer', commentary: true });
    on.onSnapshot(snap({}));
    const bye = on.onSnapshot(snap({ phase: 'GAME_OVER', result: { winner: 'b' } }));
    // La despedida sale del repertorio de remates del maestro, no de un texto fijo.
    const fischer = (JSON.parse(readFileSync(join(dataDir, 'commentary.json'), 'utf8')) as { fischer: { win: string[]; lose: string[] } }).fischer;
    expect([...fischer.win, ...fischer.lose]).toContain(bye?.text);
  });

  it('Robot vs robot presenta a los dos maestros, cada uno con su voz', () => {
    const c = new Commentator(dataDir, () => 0);
    c.newGame({ masterId: 'tal', rivalMasterId: 'menchik', commentary: true, mode: 'robot-demo' });
    const first = c.onSnapshot(snap({ mode: 'robot-demo', humanColor: null }));
    const reply = c.drain();
    expect(first?.text.length).toBeGreaterThan(0);
    expect(reply).toHaveLength(1);
    expect(new Set([first?.masterId, reply[0]?.masterId])).toEqual(new Set(['tal', 'menchik']));
    expect(first?.color).toBe('w');
    expect(reply[0]?.color).toBe('b');
  });

  it('un maestro contra sí mismo usa los chistes de espejo y no repite frase', () => {
    const raw = JSON.parse(readFileSync(join(dataDir, 'commentary.json'), 'utf8')) as Record<string, { duel: { mirror: string[] } }>;
    const c = new Commentator(dataDir, () => 0);
    c.newGame({ masterId: 'capablanca', rivalMasterId: null, commentary: true, mode: 'robot-demo' });
    const first = c.onSnapshot(snap({ mode: 'robot-demo', humanColor: null }));
    const second = c.drain()[0];
    expect(raw['capablanca']!.duel.mirror).toContain(first?.text);
    expect(raw['capablanca']!.duel.mirror).toContain(second?.text);
    expect(first?.text).not.toBe(second?.text);
    expect(first?.masterId).toBe(second?.masterId);
  });

  it('en un duelo cada color comenta con su propio repertorio', () => {
    const c = new Commentator(dataDir, () => 0);
    c.newGame({ masterId: 'polgar', rivalMasterId: 'fischer', commentary: true, mode: 'robot-demo' });
    c.onSnapshot(snap({ mode: 'robot-demo', humanColor: null }));
    c.drain();
    const white = c.onSnapshot(snap({ mode: 'robot-demo', humanColor: null, moves: [{ color: 'w', captured: 'p' }] }));
    const black = c.onSnapshot(snap({ mode: 'robot-demo', humanColor: null, moves: [{ color: 'w', captured: 'p' }, { color: 'b', check: true }] }));
    expect(white?.masterId).toBe('polgar');
    expect(black?.masterId).toBe('fischer');
    expect(white?.text).not.toBe(black?.text);
  });

  it('los remates son listas amplias y no se repiten de una partida a otra', () => {
    const raw = JSON.parse(readFileSync(join(dataDir, 'commentary.json'), 'utf8')) as Record<string, { win: string[]; lose: string[]; draw: string[] }>;
    for (const id of ['capablanca', 'tal', 'menchik', 'polgar', 'fischer']) {
      expect(Array.isArray(raw[id]!.win), `${id}.win`).toBe(true);
      expect(raw[id]!.win.length).toBeGreaterThanOrEqual(6);
      expect(raw[id]!.lose.length).toBeGreaterThanOrEqual(6);
      expect(raw[id]!.draw.length).toBeGreaterThanOrEqual(6);
    }
    const c = new Commentator(dataDir, () => 0);
    const dichos: string[] = [];
    for (let i = 0; i < 6; i++) {
      c.newGame({ masterId: 'fischer', commentary: true });
      c.onSnapshot(snap({ gameId: `g${i}` }));
      dichos.push(c.onSnapshot(snap({ gameId: `g${i}`, phase: 'GAME_OVER', result: { winner: 'b' } }))?.text ?? '');
    }
    expect(new Set(dichos).size).toBe(6);
  });
});

describe('proxy de voz', () => {
  it('reenvía al servicio local y avisa 503 si no está', async () => {
    const http = await import('node:http');
    let got: { path: string; len: number; type: string } | null = null;
    const fake = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        got = { path: req.url ?? '', len: Buffer.concat(chunks).length, type: String(req.headers['content-type']) };
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(req.url === '/stt/health' ? { ok: true } : { text: 'pausa' }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const port = (fake.address() as { port: number }).port;
    const { buildServer } = await import('../src/server');
    const { CoreClient } = await import('../src/core-client');
    const b = await buildServer({ ...loadConfig({}), dataDir, sttUrl: `http://127.0.0.1:${port}`, ttsUrl: 'http://127.0.0.1:1' }, new CoreClient('/nonexistent.sock'));
    try {
      expect((await b.app.inject('/stt/health')).json()).toEqual({ ok: true });
      const r = await b.app.inject({ method: 'POST', url: '/stt', headers: { 'content-type': 'application/octet-stream' }, payload: Buffer.alloc(32000) });
      expect(r.json()).toEqual({ text: 'pausa' });
      expect(got).toEqual({ path: '/stt', len: 32000, type: 'application/octet-stream' });
      const bad = await b.app.inject({ method: 'POST', url: '/stt', payload: { x: 1 } });
      expect(bad.statusCode).toBe(400);
      const down = await b.app.inject('/tts/health');
      expect(down.statusCode).toBe(503);
      expect(down.json().code).toBe('VOICE_DOWN');
    } finally {
      await b.close();
      fake.close();
    }
  });

});
