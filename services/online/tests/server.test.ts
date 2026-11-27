import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

import { loadConfig } from '../src/config';
import { buildServer, type OnlineServer } from '../src/server';

let dir: string;
let srv: OnlineServer;
let base: string;
let wsBase: string;
let t = 1_000_000; // reloj controlado: la prueba lo adelanta para probar abandonos sin esperar
const clock = () => t;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'chessbot-online-'));
  srv = await buildServer({ ...loadConfig({}), dataDir: dir, publicDir: '/nonexistent', secret: 'k'.repeat(32), port: 0 }, clock);
  await srv.app.listen({ host: '127.0.0.1', port: 0 });
  const port = (srv.app.server.address() as { port: number }).port;
  base = `http://127.0.0.1:${port}`;
  wsBase = `ws://127.0.0.1:${port}`;
});
afterAll(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

const guest = async (name: string) => (await fetch(`${base}/api/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })).json() as Promise<{ token: string; id: string }>;
const createRoom = async (token: string, body: object = { color: 'w', minutes: 5, incrementSeconds: 0 }) =>
  fetch(`${base}/api/rooms`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });

interface Conn { ws: WebSocket; states: any[]; errors: string[]; closed: Promise<number>; last: () => any }
const connect = async (token: string, room: string): Promise<Conn> => {
  const ws = new WebSocket(`${wsBase}/ws?room=${room}&token=${encodeURIComponent(token)}`);
  const states: any[] = [];
  const errors: string[] = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    if (m.t === 'state') states.push(m.state);
    if (m.t === 'error') errors.push(m.code);
  });
  const closed = new Promise<number>((r) => ws.on('close', (c) => r(c)));
  await new Promise<void>((res, rej) => { ws.on('open', () => res()); ws.on('error', rej); });
  return { ws, states, errors, closed, last: () => states[states.length - 1] };
};
const until = async (pred: () => boolean, ms = 3000) => {
  const t0 = Date.now();
  while (!pred()) { if (Date.now() - t0 > ms) throw new Error('timeout de la prueba'); await new Promise((r) => setTimeout(r, 10)); }
};
const send = (c: Conn, m: object) => c.ws.send(JSON.stringify(m));

describe('servidor online', () => {
  it('invitados: nombre válido y token', async () => {
    expect((await fetch(`${base}/api/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '<b>' }) })).status).toBe(400);
    const g = await guest('Ana');
    expect(g.token).toContain('.');
  });

  it('crear sala exige token y valida el cuerpo', async () => {
    expect((await createRoom('malo')).status).toBe(401);
    const { token } = await guest('Ana');
    expect((await createRoom(token, { color: 'x' })).status).toBe(400);
    const ok = await (await createRoom(token)).json() as { code: string };
    expect(ok.code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
    expect((await (await fetch(`${base}/api/rooms/${ok.code.toLowerCase()}`)).json() as any).status).toBe('waiting');
    expect((await fetch(`${base}/api/rooms/NOPE22`)).status).toBe(404);
  });

  it('partida completa entre dos conexiones, con jugadas ilegales y fuera de turno rechazadas', async () => {
    const a = await guest('Ana'), b = await guest('Beto');
    const { code } = await (await createRoom(a.token)).json() as { code: string };
    const ca = await connect(a.token, code);
    await until(() => ca.last()?.status === 'waiting');
    const cb = await connect(b.token, code);
    await until(() => cb.last()?.status === 'playing' && ca.last()?.status === 'playing');
    expect(cb.last().you).toBe('b');
    expect(ca.last().legalTargets.e2).toContain('e4');
    send(cb, { t: 'move', from: 'e7', to: 'e5' });
    await until(() => cb.errors.includes('NOT_YOUR_TURN'));
    send(ca, { t: 'move', from: 'e2', to: 'e5' });
    await until(() => ca.errors.includes('ILLEGAL_MOVE'));
    send(ca, { t: 'move', from: 'e2', to: 'e4', ply: 0 });
    await until(() => cb.last().moves.length === 1);
    expect(cb.last().turn).toBe('b');
    send(cb, { t: 'move', from: 'e7', to: 'e5', ply: 1 });
    await until(() => ca.last().moves.length === 2);
    send(ca, { t: 'resign' });
    await until(() => cb.last().status === 'over');
    expect(cb.last().result).toEqual({ winner: 'b', reason: 'resignation' });
    ca.ws.close(); cb.ws.close();
  });

  it('una tercera persona no entra, y mensajes basura no rompen nada', async () => {
    const [a, b, c] = [await guest('Ana'), await guest('Beto'), await guest('Cris')];
    const { code } = await (await createRoom(a.token)).json() as { code: string };
    const ca = await connect(a.token, code);
    const cb = await connect(b.token, code);
    await until(() => cb.last()?.status === 'playing');
    const cc = await connect(c.token, code);
    expect(await cc.closed).toBe(4000);
    expect(cc.errors).toContain('ROOM_FULL');
    ca.ws.send('esto no es json');
    ca.ws.send(JSON.stringify({ t: 'move', from: 'zz', to: 'e4' }));
    await until(() => ca.errors.filter((e) => e === 'BAD_MESSAGE').length === 2);
    ca.ws.close(); cb.ws.close();
  });

  it('reconexión: la conexión nueva reemplaza a la vieja y recibe el estado completo', async () => {
    const a = await guest('Ana'), b = await guest('Beto');
    const { code } = await (await createRoom(a.token)).json() as { code: string };
    const ca = await connect(a.token, code);
    const cb = await connect(b.token, code);
    await until(() => cb.last()?.status === 'playing');
    send(ca, { t: 'move', from: 'd2', to: 'd4' });
    await until(() => cb.last().moves.length === 1);
    const ca2 = await connect(a.token, code);
    expect(await ca.closed).toBe(4001);
    await until(() => ca2.last()?.moves.length === 1);
    expect(ca2.last().you).toBe('w');
    expect(cb.last().seats.w.connected).toBe(true); // reemplazar no cuenta como desconexión
    ca2.ws.close(); cb.ws.close();
  });

  it('abandono: si un jugador no vuelve en 90 s, pierde', async () => {
    const a = await guest('Ana'), b = await guest('Beto');
    const { code } = await (await createRoom(a.token)).json() as { code: string };
    const ca = await connect(a.token, code);
    const cb = await connect(b.token, code);
    await until(() => cb.last()?.status === 'playing');
    ca.ws.close();
    await until(() => cb.last().seats.w.connected === false);
    t += 91_000;
    await until(() => cb.last().status === 'over', 4000);
    expect(cb.last().result).toEqual({ winner: 'b', reason: 'abandonment' });
    cb.ws.close();
  });

  it('las salas sobreviven a un reinicio del servidor', async () => {
    const a = await guest('Ana'), b = await guest('Beto');
    const { code } = await (await createRoom(a.token)).json() as { code: string };
    const ca = await connect(a.token, code);
    const cb = await connect(b.token, code);
    await until(() => cb.last()?.status === 'playing');
    send(ca, { t: 'move', from: 'c2', to: 'c4' });
    await until(() => cb.last().moves.length === 1);
    ca.ws.close(); cb.ws.close();
    await new Promise((r) => setTimeout(r, 100));
    await srv.close();
    srv = await buildServer({ ...loadConfig({}), dataDir: dir, publicDir: '/nonexistent', secret: 'k'.repeat(32), port: 0 }, clock);
    await srv.app.listen({ host: '127.0.0.1', port: 0 });
    const port = (srv.app.server.address() as { port: number }).port;
    base = `http://127.0.0.1:${port}`; wsBase = `ws://127.0.0.1:${port}`;
    const cb2 = await connect(b.token, code);
    await until(() => cb2.last()?.moves.length === 1);
    expect(cb2.last().fen).toContain('2P');
    cb2.ws.close();
  });

  it('límite de salas abiertas por jugador', async () => {
    const { token } = await guest('Ana');
    for (let i = 0; i < 3; i++) expect((await createRoom(token)).status).toBe(200);
    expect((await createRoom(token)).status).toBe(409);
  });
});
