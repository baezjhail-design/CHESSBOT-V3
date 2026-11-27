// Conexión WebSocket con reconexión limitada y validación de cada mensaje (softwarerules §7.2, §10.2).
import { serverMessageSchema, type ServerMessage } from '../types/events';
import { API_BASE } from './api-client';

export type ConnectionState = 'connecting' | 'online' | 'reconnecting' | 'offline';

export interface RealtimeHandlers {
  onState: (state: ConnectionState) => void;
  onMessage: (message: ServerMessage) => void;
  /** Se llama en cada apertura. La UI debe pedir una instantánea: no sabe qué eventos se perdió. */
  onOpen: (isReconnect: boolean) => void;
}

/** Reintentos visibles (con "Reconectando…") antes de mostrar "Sin conexión". */
const MAX_ATTEMPTS = 8;
/** Ya en "Sin conexión", se sigue probando en silencio: una Raspberry que arranca puede tardar más de un minuto en levantar la API. */
const OFFLINE_RETRY_MS = 20_000;
/** Un mensaje legítimo es pequeño; algo mayor es un error o un abuso y no se procesa. */
const MAX_MESSAGE_CHARS = 512 * 1024;

function wsUrl(): string {
  const path = '/ws';
  if (API_BASE) return API_BASE.replace(/^http/, 'ws') + path;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${path}`;
}

export class RealtimeClient {
  private socket: WebSocket | null = null;
  private attempts = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private hasOpened = false;
  /** `true` mientras se muestra "Sin conexión": los reintentos de fondo no tocan el estado visible. */
  private offline = false;

  constructor(private readonly handlers: RealtimeHandlers) {}

  start(): void {
    this.closed = false;
    this.attempts = 0;
    this.offline = false;
    window.addEventListener('online', this.nudge);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.open();
  }

  /** Reintento manual: descarta el socket actual (si lo hay) y empieza de cero. */
  retry(): void {
    this.attempts = 0;
    this.offline = false;
    this.open();
  }

  stop(): void {
    this.closed = true;
    window.removeEventListener('online', this.nudge);
    document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.detach();
  }

  /** El navegador volvió a tener red o la pantalla se reactivó: no se espera al siguiente temporizador. */
  private readonly nudge = (): void => {
    if (this.closed || this.socket?.readyState === WebSocket.OPEN || this.socket?.readyState === WebSocket.CONNECTING) return;
    this.open(this.offline);
  };

  private readonly onVisibility = (): void => {
    if (document.visibilityState === 'visible') this.nudge();
  };

  private detach(): void {
    const old = this.socket;
    this.socket = null;
    if (!old) return;
    old.onopen = old.onmessage = old.onclose = old.onerror = null;
    try {
      old.close();
    } catch {
      /* ya estaba cerrado */
    }
  }

  private open(silent = false): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // Nunca dos sockets a la vez: un retry() con uno abierto duplicaría cada mensaje.
    this.detach();
    if (!silent) this.handlers.onState(this.hasOpened ? 'reconnecting' : 'connecting');
    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl());
    } catch {
      this.scheduleRetry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      const isReconnect = this.hasOpened;
      this.hasOpened = true;
      this.attempts = 0;
      this.offline = false;
      this.handlers.onState('online');
      this.handlers.onOpen(isReconnect);
    };
    socket.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data !== 'string' || event.data.length > MAX_MESSAGE_CHARS) return;
      let json: unknown;
      try {
        json = JSON.parse(event.data);
      } catch {
        return;
      }
      const parsed = serverMessageSchema.safeParse(json);
      if (parsed.success) this.handlers.onMessage(parsed.data);
    };
    socket.onclose = () => {
      if (this.socket === socket) this.socket = null;
      if (!this.closed) this.scheduleRetry();
    };
    socket.onerror = () => socket.close();
  }

  private scheduleRetry(): void {
    if (this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    if (this.offline) {
      this.timer = setTimeout(() => this.open(true), OFFLINE_RETRY_MS);
      return;
    }
    this.attempts += 1;
    if (this.attempts > MAX_ATTEMPTS) {
      this.offline = true;
      this.handlers.onState('offline');
      this.timer = setTimeout(() => this.open(true), OFFLINE_RETRY_MS);
      return;
    }
    this.handlers.onState('reconnecting');
    // Con un poco de azar para que varias pantallas del mismo robot no golpeen la API al mismo tiempo.
    const delay = Math.min(500 * 2 ** (this.attempts - 1), 10_000) * (0.85 + Math.random() * 0.3);
    this.timer = setTimeout(() => this.open(), delay);
  }
}
