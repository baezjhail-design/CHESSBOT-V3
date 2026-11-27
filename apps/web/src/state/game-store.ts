import { create } from 'zustand';
import type { Catalog } from '../types/catalog';
import type { Commentary, DeviceStatus, ErrorEvent, MotionEvent, SensorObservation, ServerMessage } from '../types/events';
import type { GameSnapshot, MoveRequest, NewGameRequest } from '../types/game';
import { ApiError } from '../services/api-client';
import { loadGateway, type GameGateway } from '../services/gateway';
import type { ConnectionState } from '../services/realtime';
import { coalesce } from './coalesce';
import type { Source } from './prefs-store';

export interface LogEntry {
  at: number;
  kind: string;
  text: string;
}

interface GameStore {
  gateway: GameGateway | null;
  connection: ConnectionState;
  catalog: Catalog | null;
  snapshot: GameSnapshot | null;
  /** Cuándo llegó el snapshot a este navegador: base del reloj, sin depender de la hora del servidor. */
  snapshotAt: number;
  motion: MotionEvent | null;
  devices: DeviceStatus[];
  sensors: SensorObservation | null;
  commentary: Commentary | null;
  /** Todos los comentarios de la partida, en orden. Hace falta porque un duelo emite dos
   *  mensajes por snapshot (el dicho y la réplica) y con guardar solo el último se perdería
   *  la mitad de la conversación. Se limita a 30 como el historial de la pantalla. */
  commentaryFeed: Commentary[];
  errors: ErrorEvent[];
  log: LogEntry[];
  /** Operación enviada y aún sin confirmar. */
  pending: string | null;

  boot: (source: Source) => () => void;
  retry: () => void;
  dispatch: (message: ServerMessage) => void;
  dispatchMany: (messages: ServerMessage[]) => void;
  dismissError: (at: number) => void;
  run: (label: string, action: (gateway: GameGateway) => Promise<void>) => Promise<boolean>;
  createGame: (request: NewGameRequest) => Promise<boolean>;
  requestMove: (move: MoveRequest) => Promise<boolean>;
}

const MAX_LOG = 80;

/** Fases en las que el sistema está trabajando y debe haber noticias pronto. */
const BUSY_PHASES: ReadonlySet<GameSnapshot['phase']> = new Set(['VALIDATING_HUMAN_MOVE', 'THINKING', 'PLANNING_ROBOT_MOVE', 'EXECUTING_ROBOT_MOVE']);
/** Cada cuánto se revisa si una fase ocupada lleva demasiado callada. */
const WATCHDOG_EVERY_MS = 4000;
/** Silencio tras el cual se consulta el estado por HTTP. Stockfish a Elo alto puede tardar más que esto sin que nada falle. */
const SILENT_AFTER_MS = 8000;
/** El primer snapshot tras una orden puede tardar si el motor está pensando: se espera antes de cancelar `pending`. */
const PENDING_RELEASE_MS = 4000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function describe(message: ServerMessage): LogEntry {
  const at = Date.now();
  switch (message.type) {
    case 'game.snapshot':
      return { at, kind: 'partida', text: `Rev. ${message.data.revision} · ${message.data.phase} · ${message.data.moves.length} jugadas` };
    case 'motion.progress':
      return { at, kind: 'motor', text: `${message.data.status} ${message.data.phase} ${message.data.from}→${message.data.to} (${message.data.commandId})` };
    case 'devices.status':
      return { at, kind: 'dispositivos', text: `${message.data.filter((d) => d.state === 'online').length}/${message.data.length} en línea` };
    case 'sensors.observation':
      return { at, kind: 'sensores', text: `${message.data.occupied.length} piezas detectadas${message.data.mismatches.length ? ` · ${message.data.mismatches.length} discrepancias` : ''}` };
    case 'game.commentary':
      return { at, kind: 'maestro', text: message.data.text };
    case 'system.error':
      return { at, kind: 'error', text: `${message.data.code} (${message.data.severity})` };
  }
}

/** Los sensores repiten la misma lectura muchas veces: si nada cambió, la referencia no cambia y nadie se repinta. */
function sameObservation(a: SensorObservation | null, b: SensorObservation): boolean {
  if (!a || a.lifted !== b.lifted || a.occupied.length !== b.occupied.length || a.mismatches.length !== b.mismatches.length) return false;
  const seen = new Set(a.occupied);
  return b.occupied.every((sq) => seen.has(sq)) && a.mismatches.every((sq, i) => sq === b.mismatches[i]);
}

/** Un snapshot idéntico (p. ej. el que se pide al reconectar) no debe repintar la pantalla. */
function sameSnapshot(a: GameSnapshot, b: GameSnapshot): boolean {
  if (a.revision !== b.revision || a.phase !== b.phase || a.fen !== b.fen || a.moves.length !== b.moves.length) return false;
  // La marca de tiempo del servidor cambia en cada mensaje aunque el estado sea el mismo.
  const strip = (g: GameSnapshot) => JSON.stringify({ ...g, clocks: { ...g.clocks, at: 0 } });
  return strip(a) === strip(b);
}

type Slice = Pick<GameStore, 'snapshot' | 'snapshotAt' | 'motion' | 'devices' | 'sensors' | 'commentary' | 'commentaryFeed' | 'errors' | 'log' | 'pending'>;

/** Aplica un mensaje al estado. Pura: devuelve solo lo que cambia (`{}` si nada). */
function reduce(s: Slice, message: ServerMessage): Partial<Slice> {
  const logged = () => [describe(message), ...s.log].slice(0, MAX_LOG);
  switch (message.type) {
    case 'game.snapshot': {
      const incoming = message.data;
      // Un snapshot más viejo que el actual de la misma partida se descarta.
      if (s.snapshot && s.snapshot.gameId === incoming.gameId) {
        if (incoming.revision < s.snapshot.revision) return { log: logged() };
        if (sameSnapshot(s.snapshot, incoming)) return { log: logged(), pending: null };
      }
      const finished = incoming.phase !== 'EXECUTING_ROBOT_MOVE';
      const newGame = !s.snapshot || s.snapshot.gameId !== incoming.gameId;
      return {
        snapshot: incoming,
        snapshotAt: Date.now(),
        log: logged(),
        pending: null,
        motion: finished ? null : s.motion,
        commentary: newGame ? null : s.commentary,
        commentaryFeed: newGame ? [] : s.commentaryFeed,
      };
    }
    case 'motion.progress': {
      const m = message.data;
      return { ...(m.status === 'running' ? null : { log: logged() }), motion: m.status === 'running' || m.status === 'accepted' ? m : null };
    }
    case 'devices.status':
      return { devices: message.data };
    case 'sensors.observation':
      return sameObservation(s.sensors, message.data) ? {} : { sensors: message.data };
    case 'game.commentary': {
      // El id evita duplicados si un mensaje se reenvía tras una reconexión.
      const feed = s.commentaryFeed.some((c) => c.id === message.data.id)
        ? s.commentaryFeed
        : [message.data, ...s.commentaryFeed].slice(0, 30);
      return { log: logged(), commentary: message.data, commentaryFeed: feed };
    }
    case 'system.error':
      return { log: logged(), errors: [message.data, ...s.errors].slice(0, 12) };
  }
}

export const useGame = create<GameStore>((set, get) => ({
  gateway: null,
  connection: 'connecting',
  catalog: null,
  snapshot: null,
  snapshotAt: 0,
  motion: null,
  devices: [],
  sensors: null,
  commentary: null,
  commentaryFeed: [],
  errors: [],
  log: [],
  pending: null,

  boot: (source) => {
    let disposed = false;
    let disconnect: () => void = () => undefined;
    let activeGateway: GameGateway | null = null;
    let queue: ServerMessage[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    let flushFrame = 0;
    let lastNews = Date.now();
    let watchdog: ReturnType<typeof setInterval> | null = null;
    let polling = false;
    let loadingCatalog = false;
    let catalogLoaded = false;

    set({ gateway: null, connection: 'connecting', snapshot: null, motion: null, devices: [], sensors: null, commentary: null, commentaryFeed: [], errors: [], log: [], pending: null });

    // ── Mensajes: se agrupan por fotograma y se aplican de una vez ─────────────
    const flush = () => {
      if (flushTimer) clearTimeout(flushTimer);
      if (flushFrame) cancelAnimationFrame(flushFrame);
      flushTimer = null;
      flushFrame = 0;
      const batch = coalesce(queue);
      queue = [];
      if (!batch.length || disposed) return;
      lastNews = Date.now();
      get().dispatchMany(batch);
    };
    const enqueue = (message: ServerMessage) => {
      queue.push(message);
      if (flushTimer) return;
      // En una pestaña oculta `requestAnimationFrame` se detiene: el temporizador garantiza que nada se queda sin aplicar.
      flushTimer = setTimeout(flush, document.hidden ? 50 : 100);
      if (typeof requestAnimationFrame === 'function' && !document.hidden) flushFrame = requestAnimationFrame(flush);
    };

    // ── Catálogo: se pide hasta conseguirlo, no una sola vez ───────────────────
    const ensureCatalog = async (gateway: GameGateway) => {
      if (loadingCatalog || catalogLoaded) return;
      loadingCatalog = true;
      try {
        for (let attempt = 0; attempt < 6 && !disposed; attempt++) {
          try {
            const catalog = await gateway.getCatalog();
            catalogLoaded = true;
            if (!disposed) set({ catalog });
            return;
          } catch {
            await sleep(1000 * (attempt + 1));
          }
        }
      } finally {
        loadingCatalog = false;
      }
    };

    // ── Vigilante: una fase ocupada no se queda esperando para siempre ─────────
    // Si un mensaje se perdió (o el motor tardó) la partida real sigue su curso: se consulta el estado por HTTP.
    const poll = async (gateway: GameGateway) => {
      if (polling) return;
      polling = true;
      try {
        const game = await gateway.getGame();
        if (game && !disposed) get().dispatch({ type: 'game.snapshot', data: game });
        lastNews = Date.now();
      } catch (err) {
        // Sin red de verdad (no solo lenta): se reabre el WebSocket. Un tiempo agotado no es motivo, la API puede estar ocupada.
        if (err instanceof ApiError && err.code === 'NETWORK') gateway.retry();
      } finally {
        polling = false;
      }
    };
    const onVisible = () => {
      const gateway = activeGateway;
      if (document.visibilityState === 'visible' && gateway && gateway.kind === 'real' && get().connection === 'online') void poll(gateway);
    };

    loadGateway(source)
      .then((gateway) => {
        if (disposed) return;
        activeGateway = gateway;
        set({ gateway });
        disconnect = gateway.connect({
          onState: (connection) => {
            set({ connection });
            if (connection === 'online') void ensureCatalog(gateway);
          },
          onMessage: enqueue,
        });
        void ensureCatalog(gateway);
        if (gateway.kind === 'real') {
          document.addEventListener('visibilitychange', onVisible);
          watchdog = setInterval(() => {
            const s = get();
            if (s.connection !== 'online' || !s.snapshot || !BUSY_PHASES.has(s.snapshot.phase)) return;
            if (Date.now() - lastNews < SILENT_AFTER_MS) return;
            void poll(gateway);
          }, WATCHDOG_EVERY_MS);
        }
      })
      .catch(() => {
        if (!disposed) set({ connection: 'offline' });
      });

    return () => {
      disposed = true;
      queue = [];
      if (flushTimer) clearTimeout(flushTimer);
      if (flushFrame) cancelAnimationFrame(flushFrame);
      if (watchdog) clearInterval(watchdog);
      document.removeEventListener('visibilitychange', onVisible);
      disconnect();
      if (get().gateway === activeGateway) set({ gateway: null });
    };
  },

  retry: () => get().gateway?.retry(),

  dispatch: (message) =>
    set((s) => {
      const patch = reduce(s, message);
      return Object.keys(patch).length === 0 ? s : patch;
    }),

  /** Varios mensajes, una sola notificación: la pantalla se repinta una vez por ráfaga y no una por mensaje. */
  dispatchMany: (messages) =>
    set((s) => {
      let current: Slice = s;
      let patch: Partial<Slice> = {};
      for (const message of messages) {
        const next = reduce(current, message);
        current = { ...current, ...next };
        patch = { ...patch, ...next };
      }
      return Object.keys(patch).length === 0 ? s : patch;
    }),

  dismissError: (at) => set((s) => ({ errors: s.errors.filter((e) => e.at !== at) })),

  run: async (label, action) => {
    const gateway = get().gateway;
    if (!gateway) return false;
    const before = get().snapshot;
    set({ pending: label });
    try {
      await action(gateway);
      // `pending` se limpia cuando llega el snapshot que confirma el resultado, no antes.
      window.setTimeout(() => {
        if (get().pending === label) set({ pending: null });
      }, PENDING_RELEASE_MS);
      return true;
    } catch (err) {
      const code = err instanceof ApiError ? (err.code ?? 'NETWORK') : 'NETWORK';
      // Tiempo agotado no es lo mismo que fallo: la orden pudo llegar y la API seguir ocupada (el motor pensando).
      // Se pregunta cómo está la partida de verdad antes de dar el error por cierto.
      if (code === 'TIMEOUT' && gateway.kind === 'real') {
        const game = await gateway.getGame().catch(() => undefined);
        if (game) {
          get().dispatch({ type: 'game.snapshot', data: game });
          const moved = !before || game.gameId !== before.gameId || game.revision > before.revision || game.phase !== before.phase;
          if (moved) {
            set({ pending: null });
            return true;
          }
        }
      }
      get().dispatch({ type: 'system.error', data: { code: code === 'NETWORK' || code === 'TIMEOUT' ? 'DEVICE_OFFLINE' : code, severity: 'error', correlationId: null, at: Date.now() } });
      set({ pending: null });
      return false;
    }
  },

  createGame: (request) => get().run('createGame', (g) => g.createGame(request)),
  requestMove: (move) => get().run('move', (g) => g.requestMove(move)),
}));
