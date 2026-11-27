import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Config {
  host: string;
  port: number;
  coreSocket: string;
  /** Carpeta con la interfaz compilada (apps/web/dist). Vacía = la API no sirve la interfaz. */
  staticDir: string;
  dataDir: string;
  /** Orígenes permitidos por CORS, separados por coma. Vacío = solo el mismo origen. */
  corsOrigins: string[];
  /** Si se define, las órdenes (POST) exigen `Authorization: Bearer <token>`. */
  token: string;
  /** Rutas /api/v1/dev/* para manipular el mundo simulado. Solo para pruebas. */
  devRoutes: boolean;
  requestTimeoutMs: number;
  /** Servicios de voz locales (scripts/tts y scripts/stt). La API los expone en el mismo origen que la pantalla. */
  ttsUrl: string;
  sttUrl: string;
  /** Servidor de partidas online (services/online). Vacío = el modo online queda desactivado. */
  onlineUrl: string;
  /**
   * Carpeta escribible donde la API guarda el progreso de los puzzles. Es la misma que ya calcula el núcleo
   * (`CHESSBOT_STATE_DIR`, o `~/.local/share/chessbot`). Vacía = el progreso solo vive en memoria.
   */
  stateDir: string;
  /** Retardo de cada orden del tablero simulado de puzzles, en ms (el robot real tarda segundos). */
  puzzleDelayMs: number;
}

function defaultStateDir(env: NodeJS.ProcessEnv): string {
  if (env.CHESSBOT_STATE_DIR) return resolve(env.CHESSBOT_STATE_DIR);
  if (env.XDG_DATA_HOME) return join(env.XDG_DATA_HOME, 'chessbot');
  if (env.HOME) return join(env.HOME, '.local', 'share', 'chessbot');
  if (env.LOCALAPPDATA) return join(env.LOCALAPPDATA, 'ChessBot');
  return '';
}

const here = dirname(fileURLToPath(import.meta.url));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    host: env.CHESSBOT_HOST ?? '127.0.0.1',
    port: num(env.CHESSBOT_PORT, 8080),
    coreSocket: env.CHESSBOT_SOCKET ?? '/tmp/chessbot-core.sock',
    staticDir: env.CHESSBOT_STATIC_DIR ? resolve(env.CHESSBOT_STATIC_DIR) : '',
    dataDir: env.CHESSBOT_DATA_DIR ? resolve(env.CHESSBOT_DATA_DIR) : join(here, '..', 'data'),
    corsOrigins: (env.CHESSBOT_CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    token: env.CHESSBOT_TOKEN ?? '',
    devRoutes: env.CHESSBOT_DEV === '1',
    requestTimeoutMs: num(env.CHESSBOT_CORE_TIMEOUT_MS, 5000),
    ttsUrl: env.CHESSBOT_TTS_URL ?? 'http://127.0.0.1:5002',
    sttUrl: env.CHESSBOT_STT_URL ?? 'http://127.0.0.1:5003',
    onlineUrl: (env.CHESSBOT_ONLINE_URL ?? '').replace(/\/+$/, ''),
    stateDir: defaultStateDir(env),
    puzzleDelayMs: num(env.CHESSBOT_PUZZLE_SIM_DELAY_MS, 450),
  };
}
