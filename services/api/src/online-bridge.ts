// Puente entre el tablero físico (núcleo) y el servidor de partidas online (services/online).
// El servidor manda en reglas, relojes y resultado; el núcleo mueve las piezas. Aquí solo se traducen mensajes
// y se mantienen las dos partidas en el mismo punto (por número de jugada, así un reenvío nunca duplica nada).
import { EventEmitter } from 'node:events';

import WebSocket from 'ws';

import { CoreError, type CoreClient } from './core-client.js';

type Color = 'w' | 'b';
export type OnlinePhase = 'idle' | 'connecting' | 'waiting' | 'playing' | 'over' | 'reconnecting' | 'error';

export interface OnlineStatus {
  phase: OnlinePhase;
  code: string | null;
  joinUrl: string | null;
  color: Color | null;
  peer: string | null;
  error: string | null;
}

interface ServerState {
  code: string;
  status: 'waiting' | 'playing' | 'over';
  you: Color | null;
  seats: Partial<Record<Color, { name: string; connected: boolean }>>;
  moves: { uci: string }[];
  clocks: { w: number | null; b: number | null; running: Color | null; held: boolean };
  result: { winner: Color | 'draw'; reason: string } | null;
}

export interface HostOptions {
  name: string;
  color: Color | 'random';
  minutes: number | null;
  incrementSeconds: number;
}

export class OnlineBridge extends EventEmitter<{ status: [OnlineStatus] }> {
  private ws: WebSocket | null = null;
  private token = '';
  private name = '';
  private session = 0; // invalida callbacks de conexiones anteriores
  private retryMs = 500;
  private retryTimer: NodeJS.Timeout | null = null;
  private applied = 0; // jugadas que el núcleo ya conoce
  private started = false;
  private ended = false;
  private pendingLocal = new Map<number, string>();
  private st: OnlineStatus = { phase: 'idle', code: null, joinUrl: null, color: null, peer: null, error: null };

  constructor(
    private readonly core: CoreClient,
    private readonly baseUrl: string,
  ) {
    super();
    this.core.on('event', (msg) => this.onCoreEvent(msg as { type: string; data: Record<string, unknown> }));
    this.core.on('state', (online) => {
      if (online && this.started && !this.ended) void this.sync();
    });
  }

  get enabled(): boolean {
    return this.baseUrl !== '';
  }
  get active(): boolean {
    return this.st.phase !== 'idle' && this.st.phase !== 'error' && this.st.phase !== 'over';
  }
  status(): OnlineStatus {
    return { ...this.st };
  }

  private set(p: Partial<OnlineStatus>): void {
    this.st = { ...this.st, ...p };
    this.emit('status', this.status());
  }

  private async http(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<Record<string, unknown>> {
    const res = await fetch(this.baseUrl + path, {
      method: init.method ?? 'GET',
      headers: { 'content-type': 'application/json', ...(init.auth ? { authorization: `Bearer ${this.token}` } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new CoreError(String(j.code ?? 'ONLINE_UNAVAILABLE'), String(j.code ?? res.status));
    return j;
  }

  private reset(): void {
    this.session++;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.ws?.removeAllListeners();
    try {
      this.ws?.close();
    } catch {
      /* ya cerrado */
    }
    this.ws = null;
    this.applied = 0;
    this.started = false;
    this.ended = false;
    this.retryMs = 500;
    this.pendingLocal.clear();
  }

  async host(o: HostOptions): Promise<void> {
    if (this.active) throw new CoreError('INVALID_REQUEST', 'ya hay una partida online');
    this.reset();
    this.set({ phase: 'connecting', code: null, joinUrl: null, color: null, peer: null, error: null });
    try {
      this.name = o.name;
      const g = await this.http('/api/guest', { method: 'POST', body: { name: o.name } });
      this.token = String(g.token);
      const r = await this.http('/api/rooms', { method: 'POST', auth: true, body: { color: o.color, minutes: o.minutes, incrementSeconds: o.incrementSeconds } });
      this.set({ code: String(r.code), joinUrl: `${this.baseUrl}/play/${String(r.code)}`, color: r.hostColor as Color });
      this.connect();
    } catch (e) {
      this.set({ phase: 'error', error: e instanceof CoreError ? e.code : 'ONLINE_UNAVAILABLE' });
      throw e instanceof CoreError ? e : new CoreError('ONLINE_UNAVAILABLE', 'servidor online inalcanzable');
    }
  }

  async join(name: string, code: string): Promise<void> {
    if (this.active) throw new CoreError('INVALID_REQUEST', 'ya hay una partida online');
    this.reset();
    this.set({ phase: 'connecting', code: code.toUpperCase(), joinUrl: `${this.baseUrl}/play/${code.toUpperCase()}`, color: null, peer: null, error: null });
    try {
      this.name = name;
      const g = await this.http('/api/guest', { method: 'POST', body: { name } });
      this.token = String(g.token);
      this.connect();
    } catch (e) {
      this.set({ phase: 'error', error: 'ONLINE_UNAVAILABLE' });
      throw e instanceof CoreError ? e : new CoreError('ONLINE_UNAVAILABLE', 'servidor online inalcanzable');
    }
  }

  private connect(): void {
    const session = this.session;
    const url = `${this.baseUrl.replace(/^http/, 'ws')}/ws?room=${this.st.code}&token=${encodeURIComponent(this.token)}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.on('open', () => {
      if (session !== this.session) return;
      this.retryMs = 500;
    });
    ws.on('message', (raw) => {
      if (session !== this.session) return;
      let m: { t?: string; state?: ServerState; code?: string };
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (m.t === 'state' && m.state) void this.onState(m.state);
      else if (m.t === 'error' && m.code && !['STALE_MOVE', 'NOT_A_PLAYER'].includes(m.code)) {
        if (['ROOM_FULL', 'ROOM_NOT_FOUND', 'NOT_FOUND'].includes(m.code)) this.set({ phase: 'error', error: m.code });
        else if (this.started) this.core.emit('event', { type: 'system.error', data: { code: 'ONLINE_DESYNC', severity: 'error', correlationId: null, at: Date.now() } } as never);
      }
    });
    ws.on('close', (code) => {
      if (session !== this.session) return;
      this.ws = null;
      if (this.ended || this.st.phase === 'error') return;
      if (code === 4000 || code === 4002) return this.set({ phase: 'error', error: code === 4002 ? 'ROOM_EXPIRED' : this.st.error ?? 'ROOM_NOT_FOUND' });
      if (code === 4001) return this.set({ phase: 'error', error: 'REPLACED' });
      this.set({ phase: 'reconnecting' });
      this.retryTimer = setTimeout(() => this.connect(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, 5000);
    });
    ws.on('error', () => undefined); // el 'close' que sigue se encarga del reintento
  }

  private send(m: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private last: ServerState | null = null;

  private async onState(s: ServerState): Promise<void> {
    this.last = s;
    const color = s.you;
    const peerColor: Color | null = color === 'w' ? 'b' : color === 'b' ? 'w' : null;
    const peer = peerColor ? s.seats[peerColor]?.name ?? null : null;
    if (s.status === 'waiting') return this.set({ phase: 'waiting', color, peer });
    if (!this.started && s.status === 'playing') {
      if (s.moves.length > 0 || !color) return this.set({ phase: 'error', error: 'ONLINE_DESYNC' });
      try {
        const r = await this.core.request('newGame', {
          mode: 'online', humanColor: color, masterId: 'online', elo: 1500, minutes: null, incrementSeconds: 0, commentary: false, peerName: peer ?? 'Rival',
        });
        if (!r.ok) return this.set({ phase: 'error', error: r.code ?? 'INTERNAL' });
      } catch (e) {
        return this.set({ phase: 'error', error: e instanceof CoreError ? e.code : 'DEVICE_OFFLINE' });
      }
      this.started = true;
      this.applied = 0;
    }
    if (s.status === 'playing') this.set({ phase: 'playing', color, peer });
    if (this.started) await this.sync();
  }

  /** Lleva al núcleo al punto del servidor: relojes, jugadas del rival, jugadas propias sin confirmar y resultado. */
  private async sync(): Promise<void> {
    const s = this.last;
    if (!s || !this.started || !s.you) return;
    const mine = s.you;
    try {
      await this.core.request('setClocks', s.clocks);
      while (this.applied < s.moves.length) {
        const colorOfPly: Color = this.applied % 2 === 0 ? 'w' : 'b';
        if (colorOfPly === mine) break; // la hará el robot/el humano local
        const r = await this.core.request('remoteMove', { uci: s.moves[this.applied]!.uci });
        if (!r.ok) break;
        this.applied++;
      }
      for (const [ply, uci] of this.pendingLocal) {
        if (s.moves.length > ply) this.pendingLocal.delete(ply);
        else this.send({ t: 'move', from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4], ply });
      }
      if (s.result && !this.ended) {
        this.ended = true;
        await this.core.request('remoteEnd', { winner: s.result.winner, reason: s.result.reason });
        this.set({ phase: 'over' });
      }
    } catch {
      /* núcleo caído: se reintenta cuando vuelva ('state') */
    }
  }

  private onCoreEvent(msg: { type: string; data: Record<string, unknown> }): void {
    if (!this.started || this.ended) return;
    if (msg.type === 'online.local-move') {
      const ply = Number(msg.data.ply);
      const uci = String(msg.data.uci);
      this.applied = Math.max(this.applied, ply + 1);
      this.pendingLocal.set(ply, uci);
      this.send({ t: 'move', from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4], ply });
    } else if (msg.type === 'online.hold') {
      this.send({ t: 'hold', on: msg.data.on === true });
    }
  }

  resign(): void {
    this.send({ t: 'resign' });
  }

  async leave(): Promise<void> {
    if (this.started && !this.ended) this.resign();
    await new Promise((r) => setTimeout(r, 50));
    this.reset();
    this.set({ phase: 'idle', code: null, joinUrl: null, color: null, peer: null, error: null });
  }
}
