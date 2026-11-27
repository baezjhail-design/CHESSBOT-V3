// Toda la comunicación HTTP vive aquí (softwarerules §6.5). Las respuestas se validan en tiempo de ejecución.
import { z } from 'zod';
import { gameSnapshotSchema, type GameSnapshot, type MoveRequest, type NewGameRequest } from '../types/game';
import { catalogSchema, type Catalog } from '../types/catalog';
import { deviceStatusSchema, type DeviceStatus } from '../types/events';

export const API_BASE: string = (import.meta.env.VITE_API_URL as string | undefined) ?? '';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const errorBodySchema = z.object({ code: z.string().optional(), message: z.string().optional() });

/** Consultas: deben responder rápido. */
const READ_TIMEOUT_MS = 8000;
/**
 * Órdenes: la API puede estar ocupada validando con el núcleo o esperando al motor (Stockfish en una Raspberry
 * tarda más a Elo alto). Por eso aguantan más, y un tiempo agotado no se toma por fallo: ver `game-store.run`.
 */
const WRITE_TIMEOUT_MS = 20000;

interface RequestOptions {
  init?: RequestInit;
  timeoutMs?: number;
}

async function request<T>(path: string, schema: z.ZodType<T>, { init, timeoutMs = READ_TIMEOUT_MS }: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const hasBody = init?.body !== undefined && init.body !== null;
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      // Las lecturas nunca se sirven de caché: un estado viejo del tablero es peor que no tener estado.
      cache: 'no-store',
      ...init,
      signal: controller.signal,
      // `Content-Type` solo cuando hay cuerpo: en una lectura entre orígenes obligaría a un OPTIONS previo en cada consulta.
      headers: { Accept: 'application/json', ...(hasBody ? { 'Content-Type': 'application/json' } : null), ...init?.headers },
    });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const parsed = errorBodySchema.safeParse(body);
      throw new ApiError(parsed.success ? (parsed.data.message ?? res.statusText) : res.statusText, res.status, parsed.success ? (parsed.data.code ?? null) : null);
    }
    return schema.parse(body);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') throw new ApiError('La API no respondió a tiempo', 0, 'TIMEOUT');
    if (err instanceof z.ZodError) throw new ApiError('La API respondió con un formato no reconocido', 0, 'BAD_CONTRACT');
    throw new ApiError('No se pudo conectar con la API', 0, 'NETWORK');
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Las lecturas son idempotentes: un fallo de red puntual (la API arrancando, un corte de Wi-Fi) se reintenta una vez. */
async function read<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  try {
    return await request(path, schema);
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'NETWORK' || err.code === 'TIMEOUT')) {
      await sleep(400);
      return request(path, schema);
    }
    throw err;
  }
}

const ack = z.object({ ok: z.boolean().optional() }).passthrough();
// Las órdenes NO se reintentan solas: repetir una jugada o un movimiento del imán no es seguro.
const post = (path: string, body?: unknown) =>
  request(path, ack, { init: { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }, timeoutMs: WRITE_TIMEOUT_MS });

// Endpoints de softwarerules §7.1.
export const getStatus = (): Promise<DeviceStatus[]> => read('/api/v1/status', z.array(deviceStatusSchema));
export const getGame = (): Promise<GameSnapshot | null> => read('/api/v1/game', gameSnapshotSchema.nullable());
export const createGame = (req: NewGameRequest) => post('/api/v1/games', req);
export const pauseGame = () => post('/api/v1/game/pause');
export const resumeGame = () => post('/api/v1/game/resume');
export const resetGame = () => post('/api/v1/game/reset');
export const stopMotion = () => post('/api/v1/motion/stop');

// Propuestos (aún no están en §7.1; ver contracts/http/web-requirements.md).
export const getCatalog = (): Promise<Catalog> => read('/api/v1/catalog', catalogSchema);
export const requestMove = (move: MoveRequest) => post('/api/v1/game/move', move);
export const resignGame = () => post('/api/v1/game/resign');
export const verifyBoard = () => post('/api/v1/board/verify');
export const homeMotion = () => post('/api/v1/motion/home');

// Modo online (la API habla con el servidor de partidas; ver contracts/online.md).
export const onlineStatusSchema = z.object({
  enabled: z.boolean().default(true),
  phase: z.enum(['idle', 'connecting', 'waiting', 'playing', 'over', 'reconnecting', 'error']),
  code: z.string().nullable(),
  joinUrl: z.string().nullable(),
  color: z.enum(['w', 'b']).nullable(),
  peer: z.string().nullable(),
  error: z.string().nullable(),
});
export type OnlineStatus = z.infer<typeof onlineStatusSchema>;
export interface OnlineHost {
  name: string;
  color: 'w' | 'b' | 'random';
  minutes: number | null;
  incrementSeconds: number;
}
const postJson = <T,>(path: string, schema: z.ZodType<T>, body?: unknown) =>
  request(path, schema, { init: { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }, timeoutMs: WRITE_TIMEOUT_MS });
export const getOnline = (): Promise<OnlineStatus> => read('/api/v1/online', onlineStatusSchema);
export const onlineHost = (b: OnlineHost) => postJson('/api/v1/online/host', onlineStatusSchema, b);
export const onlineJoin = (b: { name: string; code: string }) => postJson('/api/v1/online/join', onlineStatusSchema, b);
export const onlineLeave = () => postJson('/api/v1/online/leave', onlineStatusSchema);
