// Modo online de extremo a extremo: núcleo C++ real + API (puente) + servidor online real + un rival remoto por WebSocket.
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

import { loadConfig as loadOnlineConfig } from '../../online/src/config';
import { buildServer as buildOnline, type OnlineServer } from '../../online/src/server';
import { loadConfig } from '../src/config';
import { buildServer, type Built } from '../src/server';

const CORE_BIN = process.env.CHESSBOT_CORE_BIN ?? '';
const haveCore = CORE_BIN !== '' && existsSync(CORE_BIN);

describe.skipIf(!haveCore)('modo online con el núcleo real', () => {
  let dir: string;
  let proc: ChildProcess;
  let built: Built;
  let online: OnlineServer;
  let onlineBase = '';
  let remote: WebSocket;
  let remoteState: any = null;

  const waitFor = async (pred: () => boolean, ms = 15000) => {
    const t0 = Date.now();
    while (!pred()) {
      if (Date.now() - t0 > ms) throw new Error('tiempo agotado esperando la condición');
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  const post = (path: string, body?: unknown) => built.app.inject({ method: 'POST', url: path, payload: body === undefined ? undefined : (body as object) });
  const waitSnap = async (pred: (s: any) => boolean, ms = 15000) => {
    const t0 = Date.now();
    for (;;) {
      const s = await snap();
      if (pred(s)) return s;
      if (Date.now() - t0 > ms) throw new Error('tiempo agotado; último estado: ' + JSON.stringify({ phase: s?.phase, n: s?.moves?.length, result: s?.result }));
      await new Promise((r) => setTimeout(r, 40));
    }
  };
  const snap = async () => (await built.core.request('getSnapshot')).data as any;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'chessbot-onl-'));
    const socket = join(dir, 'core.sock');
    proc = spawn(CORE_BIN, ['--socket', socket, '--speed', '60', '--think-ms', '30', '--stockfish', '/nonexistent'], { stdio: ['ignore', 'ignore', 'inherit'] });
    await waitFor(() => existsSync(socket), 5000);
    online = await buildOnline({ ...loadOnlineConfig({}), dataDir: join(dir, 'online'), publicDir: '/nonexistent', secret: 'k'.repeat(32), port: 0 });
    await online.app.listen({ host: '127.0.0.1', port: 0 });
    onlineBase = `http://127.0.0.1:${(online.app.server.address() as { port: number }).port}`;
    built = await buildServer({ ...loadConfig({}), coreSocket: socket, dataDir: join(__dirname, '..', 'data'), onlineUrl: onlineBase, port: 0 });
    await built.app.listen({ host: '127.0.0.1', port: 0 });
    await waitFor(() => built.core.online, 8000);
  });
  afterAll(async () => {
    remote?.close();
    await built.close();
    await online.close();
    proc.kill();
    rmSync(dir, { recursive: true, force: true });
  });

  it('desactivado sin CHESSBOT_ONLINE_URL', async () => {
    const off = await buildServer({ ...loadConfig({}), coreSocket: join(dir, 'x.sock'), dataDir: join(__dirname, '..', 'data'), onlineUrl: '', port: 0 });
    const r = await off.app.inject({ method: 'POST', url: '/api/v1/online/host', payload: { name: 'A', color: 'w', minutes: null, incrementSeconds: 0 } });
    expect(r.statusCode).toBe(503);
    await off.close();
  });

  it('crea la sala y espera al rival', async () => {
    const r = await post('/api/v1/online/host', { name: 'Tablero', color: 'w', minutes: 10, incrementSeconds: 0 });
    expect(r.statusCode).toBe(200);
    const st = r.json();
    expect(st.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(st.color).toBe('w');
    const g = await (await fetch(`${onlineBase}/api/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Ana' }) })).json() as any;
    remote = new WebSocket(`${onlineBase.replace('http', 'ws')}/ws?room=${st.code}&token=${encodeURIComponent(g.token)}`);
    remote.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === 'state') remoteState = m.state;
    });
    await waitFor(() => remoteState?.status === 'playing');
  });

  it('el núcleo arranca la partida online con el nombre del rival', async () => {
    const s = await waitSnap((s) => s?.mode === 'online' && s.phase === 'WAITING_FOR_HUMAN');
    expect(s.peer.name).toBe('Ana');
    expect(s.humanColor).toBe('w');
  });

  it('jugada local llega al rival; jugada remota la ejecuta el robot', async () => {
    expect((await post('/api/v1/game/move', { from: 'e2', to: 'e4' })).statusCode).toBe(200);
    await waitFor(() => remoteState.moves.length === 1);
    expect(remoteState.moves[0].uci).toBe('e2e4');
    remote.send(JSON.stringify({ t: 'move', from: 'e7', to: 'e5', ply: 1 }));
    const s = await waitSnap((s) => s?.moves?.length === 2 && s.phase === 'WAITING_FOR_HUMAN');
    expect(s.moves[1].uci ?? s.moves[1].san).toBeTruthy();
    expect(remoteState.clocks.held).toBe(false); // el reloj se liberó al terminar de mover
    expect(remoteState.clocks.running).toBe('w');
  });

  it('un reenvío de la misma jugada no la duplica', async () => {
    remote.send(JSON.stringify({ t: 'move', from: 'e7', to: 'e5', ply: 1 }));
    await new Promise((r) => setTimeout(r, 300));
    expect(remoteState.moves.length).toBe(2);
    expect((await snap()).moves.length).toBe(2);
  });

  it('si el rival se rinde, el núcleo termina la partida', async () => {
    remote.send(JSON.stringify({ t: 'resign' }));
    const s = await waitSnap((s) => s?.phase === 'GAME_OVER');
    expect(s.result).toEqual({ winner: 'w', reason: 'resignation' });
    const st = (await built.app.inject({ method: 'GET', url: '/api/v1/online' })).json();
    expect(st.phase).toBe('over');
  });

  it('salir libera el puente y permite otra sala', async () => {
    await post('/api/v1/online/leave');
    const st = (await built.app.inject({ method: 'GET', url: '/api/v1/online' })).json();
    expect(st.phase).toBe('idle');
    const r = await post('/api/v1/online/join', { name: 'Tablero', code: 'ZZZZZZ' });
    expect([200, 404]).toContain(r.statusCode);
    await post('/api/v1/online/leave');
  });
});
