// Una sala: dos jugadores, la partida, los relojes y el resultado. Lógica pura: el tiempo entra por `now`, sin temporizadores,
// para poder probarla sin esperar. El servidor la invoca en cada mensaje y en un tic periódico.
import { Rules, type Color, type MoveRecord } from './rules.js';

export interface RoomConfig {
  hostColor: Color;
  minutes: number | null;
  incrementSeconds: number;
}
export interface Seat {
  id: string;
  name: string;
  connected: boolean;
  /** Cuándo se desconectó (ms) para dar por abandonada la partida si no vuelve. */
  lostAt: number | null;
}
export type Status = 'waiting' | 'playing' | 'over';
export interface Result {
  winner: Color | 'draw';
  reason: 'checkmate' | 'stalemate' | 'insufficient' | 'repetition' | 'fifty-move' | 'timeout' | 'resignation' | 'abandonment';
}

export const ABANDON_MS = 90_000;
/** El robot del anfitrión puede pedir que su reloj se detenga mientras mueve una pieza; con tope por jugada. */
export const HOLD_MAX_MS = 30_000;

export type MoveError = 'NOT_PLAYING' | 'NOT_A_PLAYER' | 'NOT_YOUR_TURN' | 'ILLEGAL_MOVE' | 'PROMOTION_REQUIRED' | 'STALE_MOVE';

export interface RoomSnapshot {
  code: string;
  config: RoomConfig;
  status: Status;
  createdAt: number;
  seats: Partial<Record<Color, Seat>>;
  moves: MoveRecord[];
  remaining: Record<Color, number | null>;
  running: Color | null;
  clockAt: number;
  holdSince: number | null;
  result: Result | null;
  lastActivity: number;
}

export class Room {
  readonly code: string;
  readonly config: RoomConfig;
  status: Status = 'waiting';
  readonly createdAt: number;
  seats: Partial<Record<Color, Seat>> = {};
  moves: MoveRecord[] = [];
  remaining: Record<Color, number | null>;
  running: Color | null = null;
  clockAt = 0;
  holdSince: number | null = null;
  result: Result | null = null;
  lastActivity: number;
  private rules = new Rules();

  constructor(code: string, config: RoomConfig, host: { id: string; name: string }, now: number) {
    this.code = code;
    this.config = config;
    this.createdAt = this.lastActivity = now;
    const ms = config.minutes === null ? null : Math.round(config.minutes * 60_000);
    this.remaining = { w: ms, b: ms };
    this.seats[config.hostColor] = { id: host.id, name: host.name, connected: false, lostAt: now };
  }

  colorOf(id: string): Color | null {
    return this.seats.w?.id === id ? 'w' : this.seats.b?.id === id ? 'b' : null;
  }
  get hostId(): string {
    return (this.seats[this.config.hostColor] as Seat).id;
  }
  get turn(): Color {
    return this.rules.turn;
  }

  /** Entra el segundo jugador. La partida empieza en cuanto hay dos. */
  join(who: { id: string; name: string }, now: number): 'ok' | 'rejoin' | 'full' {
    if (this.colorOf(who.id)) return 'rejoin';
    const free: Color = this.config.hostColor === 'w' ? 'b' : 'w';
    if (this.seats[free] || this.status !== 'waiting') return 'full';
    this.seats[free] = { id: who.id, name: who.name, connected: false, lostAt: now };
    this.status = 'playing';
    this.running = 'w';
    this.clockAt = now;
    this.lastActivity = now;
    return 'ok';
  }

  setConnected(id: string, connected: boolean, now: number): void {
    const c = this.colorOf(id);
    const seat = c ? this.seats[c] : undefined;
    if (!seat) return;
    seat.connected = connected;
    seat.lostAt = connected ? null : now;
    this.lastActivity = now;
  }

  private settle(now: number): void {
    if (this.running && this.remaining[this.running] !== null && this.holdSince === null) {
      this.remaining[this.running] = Math.max(0, (this.remaining[this.running] as number) - (now - this.clockAt));
    }
    this.clockAt = now;
  }

  private finish(result: Result, now: number): void {
    this.settle(now);
    this.running = null;
    this.holdSince = null;
    this.status = 'over';
    this.result = result;
    this.lastActivity = now;
  }

  /** `ply` es el número de jugadas que el cliente cree que hay: evita aplicar una jugada duplicada tras reconectar. */
  move(id: string, m: { from: string; to: string; promotion?: string }, ply: number | undefined, now: number): { ok: true; record: MoveRecord } | { ok: false; code: MoveError } {
    if (this.status !== 'playing') return { ok: false, code: 'NOT_PLAYING' };
    const color = this.colorOf(id);
    if (!color) return { ok: false, code: 'NOT_A_PLAYER' };
    if (ply !== undefined && ply !== this.moves.length) return { ok: false, code: 'STALE_MOVE' };
    if (color !== this.rules.turn) return { ok: false, code: 'NOT_YOUR_TURN' };
    // El tiempo de quien mueve cuenta hasta este instante; si ya se acabó, pierde aunque la jugada llegue.
    this.settle(now);
    if (this.remaining[color] !== null && (this.remaining[color] as number) <= 0) {
      this.finish({ winner: color === 'w' ? 'b' : 'w', reason: 'timeout' }, now);
      return { ok: false, code: 'NOT_PLAYING' };
    }
    if (this.rules.needsPromotion(m.from, m.to) && !m.promotion) return { ok: false, code: 'PROMOTION_REQUIRED' };
    const record = this.rules.play(m.from, m.to, m.promotion);
    if (!record) return { ok: false, code: 'ILLEGAL_MOVE' };
    this.moves.push(record);
    if (this.remaining[color] !== null) this.remaining[color] = (this.remaining[color] as number) + this.config.incrementSeconds * 1000;
    this.holdSince = null;
    this.lastActivity = now;
    const end = this.rules.ended();
    if (end) this.finish({ winner: end.winner, reason: end.reason }, now);
    else {
      this.running = this.rules.turn;
      this.clockAt = now;
    }
    return { ok: true, record };
  }

  resign(id: string, now: number): boolean {
    const c = this.colorOf(id);
    if (!c || this.status !== 'playing') return false;
    this.finish({ winner: c === 'w' ? 'b' : 'w', reason: 'resignation' }, now);
    return true;
  }

  /** El anfitrión (cuyo robot mueve la pieza del rival) pide detener su reloj mientras el robot trabaja. */
  setHold(id: string, on: boolean, now: number): boolean {
    if (this.status !== 'playing' || id !== this.hostId || this.running !== this.config.hostColor) return false;
    if (on && this.holdSince === null) {
      this.settle(now);
      this.holdSince = now;
    } else if (!on && this.holdSince !== null) {
      this.holdSince = null;
      this.clockAt = now;
    }
    return true;
  }

  /** Paso periódico: caída por tiempo, fin del “hold” y abandono por desconexión. */
  tick(now: number): boolean {
    if (this.status !== 'playing') return false;
    if (this.holdSince !== null && now - this.holdSince > HOLD_MAX_MS) {
      this.holdSince = null;
      this.clockAt = now;
    }
    if (this.running) {
      const before = this.remaining[this.running];
      if (before !== null && this.holdSince === null) {
        const left = before - (now - this.clockAt);
        if (left <= 0) {
          this.finish({ winner: this.running === 'w' ? 'b' : 'w', reason: 'timeout' }, now);
          return true;
        }
      }
    }
    for (const c of ['w', 'b'] as const) {
      const seat = this.seats[c];
      if (seat && !seat.connected && seat.lostAt !== null && now - seat.lostAt > ABANDON_MS) {
        this.finish({ winner: c === 'w' ? 'b' : 'w', reason: 'abandonment' }, now);
        return true;
      }
    }
    return false;
  }

  /** Estado público para los clientes. `now` fija el instante en que valen los relojes. */
  view(now: number, you: Color | null) {
    let w = this.remaining.w;
    let b = this.remaining.b;
    if (this.running && this.holdSince === null) {
      const spent = now - this.clockAt;
      if (this.running === 'w' && w !== null) w = Math.max(0, w - spent);
      if (this.running === 'b' && b !== null) b = Math.max(0, b - spent);
    }
    return {
      code: this.code,
      status: this.status,
      config: this.config,
      you,
      seats: Object.fromEntries((['w', 'b'] as const).flatMap((c) => (this.seats[c] ? [[c, { name: (this.seats[c] as Seat).name, connected: (this.seats[c] as Seat).connected }]] : []))),
      fen: this.rules.fen,
      turn: this.rules.turn,
      moves: this.moves,
      legalTargets: this.status === 'playing' ? this.rules.legalTargets() : {},
      clocks: { w, b, running: this.running, held: this.holdSince !== null, at: now },
      result: this.result,
    };
  }

  toJSON(): RoomSnapshot {
    return {
      code: this.code, config: this.config, status: this.status, createdAt: this.createdAt, seats: this.seats,
      moves: this.moves, remaining: this.remaining, running: this.running, clockAt: this.clockAt, holdSince: this.holdSince,
      result: this.result, lastActivity: this.lastActivity,
    };
  }

  /** Tras reiniciar el servidor: el tiempo en que estuvo caído no se le cobra a nadie. */
  rebase(now: number): void {
    this.clockAt = now;
    this.lastActivity = now;
    for (const c of ['w', 'b'] as const) {
      const seat = this.seats[c];
      if (seat) seat.lostAt = now;
    }
  }

  static fromJSON(s: RoomSnapshot): Room | null {
    const rules = Rules.replay(s.moves.map((m) => m.uci));
    const host = s.seats[s.config.hostColor];
    if (!rules || !host) return null;
    const room = new Room(s.code, s.config, host, s.createdAt);
    room.rules = rules;
    room.status = s.status;
    room.seats = s.seats;
    for (const c of ['w', 'b'] as const) if (room.seats[c]) (room.seats[c] as Seat).connected = false;
    room.moves = s.moves;
    room.remaining = s.remaining;
    room.running = s.running;
    room.clockAt = s.clockAt;
    room.holdSince = null;
    room.result = s.result;
    room.lastActivity = s.lastActivity;
    return room;
  }
}
