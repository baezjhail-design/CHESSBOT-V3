// Rutas REST y eventos de los puzzles, con la API real (sin núcleo C++: los puzzles no lo necesitan todavía).
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

import { loadConfig } from '../src/config';
import { PuzzleCatalog } from '../src/puzzles/catalog';
import { parsePlacement, type Placement } from '../src/puzzles/placement';
import type { Puzzle } from '../src/puzzles/schemas';
import { buildServer, type Built } from '../src/server';

const dataDir = join(__dirname, '..', 'data');
const catalog = PuzzleCatalog.load(join(dataDir, 'puzzles.json'));
const level = (n: number) => catalog.slot(1, n) as Puzzle;
const main = (p: Puzzle, i: number) => (p.accepts[i] as string[])[0] as string;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred: () => boolean, ms = 4000): Promise<void> {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('tiempo agotado esperando la condición');
    await sleep(10);
  }
}

/** Una jugada que no está en la solución: mueve una pieza del usuario a una casilla vacía. */
function wrongMove(placement: Placement, color: 'w' | 'b', avoid: readonly string[]): { from: string; to: string } {
  const cells = parsePlacement(placement);
  const files = 'abcdefgh';
  const sq = (i: number) => `${files[i % 8]}${8 - Math.floor(i / 8)}`;
  for (let i = 0; i < 64; i++) {
    const c = cells[i];
    if (!c || (c === c.toUpperCase()) !== (color === 'w')) continue;
    for (let j = 0; j < 64; j++) {
      if (cells[j] !== null) continue;
      if (c.toLowerCase() === 'p' && (j < 8 || j >= 56)) continue;
      if (!avoid.includes(`${sq(i)}${sq(j)}`)) return { from: sq(i), to: sq(j) };
    }
  }
  throw new Error('sin jugada incorrecta');
}

interface Msg {
  type: string;
  data: any;
}

describe('rutas de puzzles', () => {
  let dir: string;
  let built: Built;
  let ws: WebSocket;
  let port: number;
  const msgs: Msg[] = [];
  const state = () => path('/api/v1/puzzles/session');
  const get = (url: string) => built.app.inject({ method: 'GET', url });
  const post = (url: string, body?: unknown) => built.app.inject({ method: 'POST', url, payload: body === undefined ? undefined : (body as object) });
  const path = (p: string) => p;
  const phase = async () => (await get('/api/v1/puzzles/session')).json().phase as string;
  const waitPhase = (p: string) => waitFor(() => msgs.filter((m) => m.type === 'puzzle.state').at(-1)?.data.phase === p);
  const lastState = () => msgs.filter((m) => m.type === 'puzzle.state').at(-1)?.data;

  const mkServer = (over: Record<string, unknown> = {}) =>
    buildServer({ ...loadConfig({}), coreSocket: join(dir, 'ninguno.sock'), dataDir, stateDir: join(dir, 'state'), puzzleDelayMs: 0, port: 0, ...over });

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'chessbot-puzzle-routes-'));
    built = await mkServer();
    await built.app.listen({ host: '127.0.0.1', port: 0 });
    port = (built.app.server.address() as { port: number }).port;
    ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on('message', (raw) => msgs.push(JSON.parse(String(raw)) as Msg));
    await new Promise((r) => ws.once('open', r));
  }, 20000);

  afterAll(async () => {
    ws?.close();
    await built?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('lista los 8 mundos: el 1 con contenido y abierto, el resto sin contenido y cerrados', async () => {
    const r = await get('/api/v1/puzzles/worlds');
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b).toMatchObject({ source: 'demo-sintetico', totalStars: 0, maxStars: 720 });
    expect(b.worlds).toHaveLength(8);
    expect(b.worlds[0]).toMatchObject({ id: 1, name: 'Pradera Inicial', unlocked: true, maxStars: 90, levels: { total: 30, available: 30, completed: 0 } });
    for (const w of b.worlds.slice(1)) expect(w).toMatchObject({ unlocked: false, levels: { available: 0 } });
  });

  it('detalle de un mundo: 30 niveles, tipos correctos, solo el primero abierto y sin filtrar la solución', async () => {
    const r = await get('/api/v1/puzzles/worlds/1');
    expect(r.statusCode).toBe(200);
    const w = r.json();
    expect(w.levels).toHaveLength(30);
    expect(w.levels.map((l: { kind: string }) => l.kind).filter((k: string) => k !== 'normal')).toEqual(['mini-boss', 'mini-boss', 'boss']);
    expect(w.levels[9].kind).toBe('mini-boss');
    expect(w.levels[29].kind).toBe('boss');
    expect(w.levels.filter((l: { unlocked: boolean }) => l.unlocked).map((l: { level: number }) => l.level)).toEqual([1]);
    const text = r.body;
    for (const secret of ['"moves"', '"accepts"', '"fen"', '"themes"', main(level(1), 0)]) expect(text).not.toContain(secret);
  });

  it('un mundo que no existe da 404', async () => {
    for (const id of ['0', '9', 'abc', '1.5']) {
      const r = await get(`/api/v1/puzzles/worlds/${id}`);
      expect(r.statusCode, id).toBe(404);
      expect(r.json().code).toBe('WORLD_NOT_FOUND');
    }
  });

  it('rechaza peticiones mal formadas, niveles bloqueados o sin contenido, y órdenes sin sesión', async () => {
    expect((await post('/api/v1/puzzles/session', { mode: 'campaign', world: 0, level: 1 })).statusCode).toBe(400);
    expect((await post('/api/v1/puzzles/session', { mode: 'otro', world: 1, level: 1 })).statusCode).toBe(400);
    expect((await post('/api/v1/puzzles/session', {})).statusCode).toBe(400);
    const locked = await post('/api/v1/puzzles/session', { mode: 'campaign', world: 1, level: 2 });
    expect([locked.statusCode, locked.json().code]).toEqual([403, 'LEVEL_LOCKED']);
    const empty = await post('/api/v1/puzzles/session', { mode: 'campaign', world: 2, level: 1 });
    expect([empty.statusCode, empty.json().code]).toEqual([404, 'LEVEL_NOT_FOUND']);
    expect((await post('/api/v1/puzzles/session/hint')).json().code).toBe('NO_SESSION');
    const mv = await post('/api/v1/puzzles/session/move', { from: 'a1', to: 'a2' });
    expect([mv.statusCode, mv.json().code]).toEqual([404, 'NO_SESSION']);
    expect((await post('/api/v1/puzzles/session/move', { from: 'z9', to: 'a2' })).statusCode).toBe(422);
    expect(await phase()).toBe('IDLE');
  });

  it('pistas, jugada incorrecta con devolución de pieza y victoria, de principio a fin', async () => {
    const p = level(1);
    msgs.length = 0;
    const start = await post('/api/v1/puzzles/session', { mode: 'campaign', world: 1, level: 1 });
    expect(start.statusCode).toBe(200);
    expect(start.json().phase).toBe('SETUP');
    await waitPhase('USER_TURN');
    // Una segunda sesión mientras hay una activa se rechaza.
    const again = await post('/api/v1/puzzles/session', { mode: 'campaign', world: 1, level: 1 });
    expect([again.statusCode, again.json().code]).toEqual([409, 'SESSION_ACTIVE']);

    const h1 = await post('/api/v1/puzzles/session/hint');
    expect(h1.json()).toMatchObject({ level: 1 });
    expect(h1.json().square).toBeUndefined();
    expect((await post('/api/v1/puzzles/session/hint')).json()).toMatchObject({ level: 2, square: main(p, 0).slice(0, 2) });
    const third = await post('/api/v1/puzzles/session/hint');
    expect([third.statusCode, third.json().code]).toEqual([409, 'NO_MORE_HINTS']);

    const placement = lastState().session.board.placement as Placement;
    const bad = wrongMove(placement, p.userColor, p.accepts[0] as string[]);
    expect((await post('/api/v1/puzzles/session/move', bad)).statusCode).toBe(200);
    await waitFor(() => msgs.some((m) => m.type === 'puzzle.wrong-move'));
    await waitFor(() => msgs.filter((m) => m.type === 'puzzle.state').some((m) => m.data.phase === 'REVERTING'));
    await waitPhase('USER_TURN');
    expect(lastState().session).toMatchObject({ errors: 1, board: { placement } });

    const ok = main(p, 0);
    expect((await post('/api/v1/puzzles/session/move', { from: ok.slice(0, 2), to: ok.slice(2, 4) })).statusCode).toBe(200);
    await waitFor(() => msgs.some((m) => m.type === 'puzzle.completed'));
    const done = msgs.find((m) => m.type === 'puzzle.completed')?.data;
    expect(done).toMatchObject({ stars: 1, errors: 1, hintsUsed: 2, unlocked: { world: 1, level: 2 }, persisted: true });
    expect(done.patterns.length).toBeGreaterThan(0);
    expect((await get('/api/v1/puzzles/session')).json().phase).toBe('COMPLETED');
  });

  it('el progreso queda reflejado en mundos, detalle y progreso, y se guarda en disco', async () => {
    const w = (await get('/api/v1/puzzles/worlds')).json();
    expect(w).toMatchObject({ totalStars: 1 });
    expect(w.worlds[0]).toMatchObject({ stars: 1, levels: { completed: 1 } });
    const detail = (await get('/api/v1/puzzles/worlds/1')).json();
    expect(detail.levels[0]).toMatchObject({ stars: 1, unlocked: true });
    expect(detail.levels[0].bestTimeMs).toBeGreaterThanOrEqual(0);
    expect(detail.levels[1].unlocked).toBe(true);
    expect(detail.levels[2].unlocked).toBe(false);
    const prog = (await get('/api/v1/puzzles/progress')).json();
    expect(prog).toMatchObject({ totalStars: 1, warning: null, saveError: null });
    expect(prog.levels['1-1']).toMatchObject({ stars: 1 });
    const file = join(dir, 'state', 'puzzle-progress.json');
    expect(existsSync(file)).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8')).levels['1-1'].stars).toBe(1);
  });

  it('abandonar vuelve a IDLE y permite empezar otro nivel', async () => {
    const a = await post('/api/v1/puzzles/session/abort');
    expect(a.json()).toMatchObject({ phase: 'IDLE', session: null });
    const r = await post('/api/v1/puzzles/session', { mode: 'campaign', world: 1, level: 2 });
    expect(r.statusCode).toBe(200);
    await waitPhase('USER_TURN');
    await post('/api/v1/puzzles/session/abort');
  });

  it('un cliente que se conecta con una sesión en curso recibe su estado', async () => {
    const r = await post('/api/v1/puzzles/session', { mode: 'campaign', world: 1, level: 1 });
    expect(r.statusCode).toBe(200);
    await waitPhase('USER_TURN');
    const late: Msg[] = [];
    const ws2 = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws2.on('message', (raw) => late.push(JSON.parse(String(raw)) as Msg));
    await new Promise((res) => ws2.once('open', res));
    await waitFor(() => late.some((m) => m.type === 'puzzle.state'));
    expect(late.find((m) => m.type === 'puzzle.state')?.data).toMatchObject({ phase: 'USER_TURN' });
    ws2.close();
    await post('/api/v1/puzzles/session/abort');
  });

  it('las rutas existentes siguen funcionando', async () => {
    expect((await get('/api/v1/health')).statusCode).toBe(200);
    expect((await get('/api/v1/catalog')).statusCode).toBe(200);
    expect((await get('/api/v1/status')).statusCode).toBe(200);
  });

  it('el progreso sobrevive a un reinicio de la API', async () => {
    const second = await mkServer();
    const prog = (await second.app.inject('/api/v1/puzzles/progress')).json();
    expect(prog.totalStars).toBe(1);
    await second.close();
  });

  describe('con token configurado', () => {
    it('las órdenes de puzzles exigen el token y las lecturas no', async () => {
      const s = await mkServer({ token: 'secreto', stateDir: '' });
      const noToken = await s.app.inject({ method: 'POST', url: '/api/v1/puzzles/session', payload: { mode: 'campaign', world: 1, level: 1 } });
      expect(noToken.statusCode).toBe(401);
      const withToken = await s.app.inject({
        method: 'POST',
        url: '/api/v1/puzzles/session',
        payload: { mode: 'campaign', world: 1, level: 1 },
        headers: { authorization: 'Bearer secreto' },
      });
      expect(withToken.statusCode).toBe(200);
      expect((await s.app.inject('/api/v1/puzzles/worlds')).statusCode).toBe(200);
      await s.close();
    });
  });

  describe('sin catálogo utilizable', () => {
    const withData = (puzzlesJson: string | null) => {
      const d = mkdtempSync(join(tmpdir(), 'chessbot-nodata-'));
      mkdirSync(d, { recursive: true });
      for (const f of ['catalog.json', 'commentary.json']) copyFileSync(join(dataDir, f), join(d, f));
      if (puzzlesJson !== null) writeFileSync(join(d, 'puzzles.json'), puzzlesJson);
      return d;
    };

    for (const [name, content] of [
      ['falta el archivo', null],
      ['no es JSON', '{roto'],
      ['no cumple el esquema', JSON.stringify({ schemaVersion: 1, generatedAt: 'x', source: 'x', puzzles: [{ id: 'a' }] })],
    ] as const) {
      it(`la API arranca igual y las rutas de puzzles dan 503 cuando ${name}`, async () => {
        const d = withData(content);
        const s = await mkServer({ dataDir: d, stateDir: '' });
        for (const url of ['/api/v1/puzzles/worlds', '/api/v1/puzzles/worlds/1', '/api/v1/puzzles/progress', '/api/v1/puzzles/session']) {
          const r = await s.app.inject(url);
          expect([url, r.statusCode, r.json().code]).toEqual([url, 503, 'PUZZLES_UNAVAILABLE']);
          expect(r.json().message).not.toMatch(/\/|ENOENT|JSON/); // sin rutas ni detalles internos
        }
        const st = await s.app.inject({ method: 'POST', url: '/api/v1/puzzles/session', payload: { mode: 'campaign', world: 1, level: 1 } });
        expect(st.statusCode).toBe(503);
        // Y lo demás sigue funcionando: la partida normal no depende de los puzzles.
        expect((await s.app.inject('/api/v1/health')).statusCode).toBe(200);
        expect((await s.app.inject('/api/v1/catalog')).statusCode).toBe(200);
        await s.close();
        rmSync(d, { recursive: true, force: true });
      });
    }
  });

  it('un archivo de progreso corrupto no impide arrancar: se avisa y se empieza de cero', async () => {
    const stateDir = join(dir, 'state-corrupto');
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, 'puzzle-progress.json'), 'no es json');
    const s = await mkServer({ stateDir });
    const prog = (await s.app.inject('/api/v1/puzzles/progress')).json();
    expect(prog.totalStars).toBe(0);
    expect(prog.warning).toMatch(/guardó aparte/);
    await s.close();
  });

  it('los modos libres se inician por HTTP y el Elo del jugador se consulta', async () => {
    await sleep(1100); // ventana del límite de órdenes (20 por segundo por IP)
    const player = (await get('/api/v1/puzzles/player')).json();
    expect(player).toMatchObject({ elo: 1200, games: 0, initialElo: 1200 });
    for (const mode of ['rated', 'quick', 'timed']) {
      const r = await post('/api/v1/puzzles/session', { mode });
      expect([mode, r.statusCode]).toEqual([mode, 200]);
      expect(r.json().session).toMatchObject({ mode, world: null, level: null });
      await post('/api/v1/puzzles/session/abort');
    }
    const bad = await post('/api/v1/puzzles/session', { mode: 'torre' });
    expect(bad.statusCode).toBe(400);
  });

  void state;
});
