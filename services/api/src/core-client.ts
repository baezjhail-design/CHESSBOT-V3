// Cliente del núcleo: NDJSON sobre socket Unix, con reconexión y petición/respuesta por `id`.
// La API no guarda estado de partida: todo lo que sabe lo pregunta al núcleo o lo recibe como evento.
import { EventEmitter } from 'node:events';
import net from 'node:net';

export interface CoreReply {
  ok: boolean;
  code?: string;
  data?: unknown;
}

export class CoreError extends Error {
  constructor(
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

interface Pending {
  resolve: (r: CoreReply) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export interface CoreEvents {
  event: [message: { type: string; data: unknown }];
  state: [online: boolean];
}

export class CoreClient extends EventEmitter<CoreEvents> {
  private socket: net.Socket | null = null;
  private buffer = '';
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private retryMs = 250;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  online = false;
  lastSeen: number | null = null;

  constructor(
    private readonly path: string,
    private readonly timeoutMs = 5000,
  ) {
    super();
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.socket?.destroy();
    this.failAll(new CoreError('DEVICE_OFFLINE', 'núcleo desconectado'));
  }

  private connect(): void {
    if (this.stopped) return;
    const socket = net.createConnection(this.path);
    this.socket = socket;
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      this.retryMs = 250;
      this.buffer = '';
      this.online = true;
      this.lastSeen = Date.now();
      this.emit('state', true);
    });
    socket.on('data', (chunk: string) => this.onData(chunk));
    socket.on('error', () => undefined); // el cierre se trata en 'close'
    socket.on('close', () => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.online) {
        this.online = false;
        this.emit('state', false);
      }
      this.failAll(new CoreError('DEVICE_OFFLINE', 'núcleo desconectado'));
      if (!this.stopped) {
        this.timer = setTimeout(() => this.connect(), this.retryMs);
        this.retryMs = Math.min(this.retryMs * 2, 5000);
      }
    });
  }

  private onData(chunk: string): void {
    this.lastSeen = Date.now();
    this.buffer += chunk;
    if (this.buffer.length > 4 * 1024 * 1024) {
      this.socket?.destroy();
      return;
    }
    let nl: number;
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 1);
      if (!line) continue;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (typeof msg.id === 'number') {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          p.resolve(msg as unknown as CoreReply);
        }
      } else if (msg.event && typeof msg.event === 'object') {
        this.emit('event', msg.event as { type: string; data: unknown });
      }
    }
  }

  private failAll(err: Error): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  /** Envía una orden. Falla con `CoreError('DEVICE_OFFLINE')` si el núcleo no está conectado. */
  request(cmd: string, data?: unknown): Promise<CoreReply> {
    const socket = this.socket;
    if (!socket || !this.online) return Promise.reject(new CoreError('DEVICE_OFFLINE', 'núcleo desconectado'));
    const id = this.nextId++;
    return new Promise<CoreReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new CoreError('TIMEOUT', `el núcleo no respondió a ${cmd}`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      socket.write(JSON.stringify({ id, cmd, data: data ?? {} }) + '\n');
    });
  }
}
