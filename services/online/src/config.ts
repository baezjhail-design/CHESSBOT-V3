import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  publicDir: string;
  secret: string;
  /** Salas en espera se borran a los N ms; salas terminadas o inactivas, a los M ms. */
  waitingTtlMs: number;
  idleTtlMs: number;
  maxOpenRoomsPerPlayer: number;
  /** Con proxy inverso (nginx, Caddy) la IP real viene en X-Forwarded-For. */
  trustProxy: boolean;
}

const here = dirname(fileURLToPath(import.meta.url));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    host: env.ONLINE_HOST ?? '127.0.0.1',
    port: num(env.ONLINE_PORT, 8090),
    dataDir: resolve(env.ONLINE_DATA_DIR ?? join(here, '..', 'data')),
    publicDir: resolve(env.ONLINE_PUBLIC_DIR ?? join(here, '..', 'public')),
    secret: env.ONLINE_SECRET ?? '',
    waitingTtlMs: num(env.ONLINE_WAITING_TTL_MS, 30 * 60_000),
    idleTtlMs: num(env.ONLINE_IDLE_TTL_MS, 24 * 3_600_000),
    maxOpenRoomsPerPlayer: num(env.ONLINE_MAX_ROOMS, 3),
    trustProxy: env.ONLINE_TRUST_PROXY === '1',
  };
}
