// Progreso del usuario en la campaña. Un solo archivo JSON con escritura atómica (temporal + renombrar),
// igual que la partida del núcleo (`game.json`). "Desbloqueado" no se guarda: se deduce de las estrellas,
// así no puede haber un nivel abierto sin que el anterior esté superado.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { levelKey, type ProgressFile, progressFileSchema } from './schemas.js';
import { LEVELS_PER_WORLD, MAX_STARS_PER_LEVEL, WORLD_COUNT } from './worlds.js';

/** Elo inicial del jugador. */
export const INITIAL_ELO = 1200;
/** Factor K: más alto al principio, para que el Elo se asiente rápido. */
export const K_PROVISIONAL = 40;
export const K_STABLE = 20;
export const PROVISIONAL_GAMES = 20;

export interface LevelRecord {
  stars: number;
  bestTimeMs: number | null;
}

export interface CompletionOutcome {
  /** Estrellas guardadas tras esta partida (la mejor de todas). */
  stars: number;
  improved: boolean;
  newBest: boolean;
  /** Nivel que se abre por primera vez con esta victoria, si lo hay. */
  unlocked: { world: number; level: number } | null;
  /** `false` si no se pudo escribir el archivo: el progreso sigue en memoria pero se perdería al reiniciar. */
  persisted: boolean;
}

export interface RatingResult {
  before: number;
  after: number;
  persisted: boolean;
}

export class ProgressStore {
  private levels: ProgressFile['levels'] = {};
  /** Elo del jugador para el modo Clásico. */
  player: ProgressFile['player'] = { elo: INITIAL_ELO, games: 0 };
  /** Aviso de carga (archivo ilegible): la API lo publica como error de sistema, no se pierde en silencio. */
  warning: string | null = null;
  lastWriteError: string | null = null;

  /** `file = null` guarda solo en memoria (pruebas). */
  constructor(private readonly file: string | null) {
    this.load();
  }

  private load(): void {
    if (!this.file || !existsSync(this.file)) return;
    try {
      const raw: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      const parsed = progressFileSchema.parse(raw);
      this.levels = parsed.levels;
      this.player = parsed.player;
    } catch (e) {
      // Archivo corrupto: se aparta (no se borra) y se empieza de cero avisando.
      const aside = `${this.file}.corrupto-${Date.now()}`;
      try {
        renameSync(this.file, aside);
        this.warning = `El archivo de progreso no se pudo leer y se guardó aparte en ${aside}. Se empieza sin progreso.`;
      } catch {
        this.warning = `El archivo de progreso no se pudo leer (${(e as Error).message}). Se empieza sin progreso.`;
      }
      this.levels = {};
    }
  }

  record(world: number, level: number): LevelRecord | null {
    return this.levels[levelKey(world, level)] ?? null;
  }

  /** Actualiza el Elo tras una partida de Clásico. `score`: 1 sin errores ni pistas, 0,5 con pistas, 0 con error. */
  rate(opponentRating: number, score: 0 | 0.5 | 1): RatingResult {
    const before = this.player.elo;
    const k = this.player.games < PROVISIONAL_GAMES ? K_PROVISIONAL : K_STABLE;
    const expected = 1 / (1 + 10 ** ((opponentRating - before) / 400));
    const after = Math.max(100, Math.round(before + k * (score - expected)));
    this.player = { elo: after, games: this.player.games + 1 };
    return { before, after, persisted: this.save() };
  }

  /** Copia de todo lo registrado, por clave `mundo-nivel`. */
  all(): ProgressFile['levels'] {
    return { ...this.levels };
  }

  stars(world: number, level: number): number {
    return this.record(world, level)?.stars ?? 0;
  }

  /** El nivel 1 del Mundo 1 siempre está abierto; cada nivel se abre al superar el anterior; el Mundo N+1 al superar el nivel 30 del N. */
  isUnlocked(world: number, level: number): boolean {
    if (world < 1 || world > WORLD_COUNT || level < 1 || level > LEVELS_PER_WORLD) return false;
    if (level === 1) return world === 1 || this.stars(world - 1, LEVELS_PER_WORLD) >= 1;
    return this.stars(world, level - 1) >= 1;
  }

  worldStars(world: number): number {
    let n = 0;
    for (let l = 1; l <= LEVELS_PER_WORLD; l++) n += this.stars(world, l);
    return n;
  }

  totalStars(): number {
    let n = 0;
    for (let w = 1; w <= WORLD_COUNT; w++) n += this.worldStars(w);
    return n;
  }

  complete(world: number, level: number, stars: number, timeMs: number): CompletionOutcome {
    const earned = Math.min(MAX_STARS_PER_LEVEL, Math.max(1, Math.round(stars)));
    const next = level < LEVELS_PER_WORLD ? { world, level: level + 1 } : world < WORLD_COUNT ? { world: world + 1, level: 1 } : null;
    const nextWasOpen = next ? this.isUnlocked(next.world, next.level) : true;

    const old = this.record(world, level);
    const bestStars = Math.max(old?.stars ?? 0, earned);
    const bestTime = old?.bestTimeMs == null ? timeMs : Math.min(old.bestTimeMs, timeMs);
    this.levels[levelKey(world, level)] = { stars: bestStars, bestTimeMs: bestTime };

    const persisted = this.save();
    return {
      stars: bestStars,
      improved: bestStars > (old?.stars ?? 0),
      newBest: old?.bestTimeMs == null || timeMs < old.bestTimeMs,
      unlocked: next && !nextWasOpen ? next : null,
      persisted,
    };
  }

  private save(): boolean {
    if (!this.file) return true;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      const body: ProgressFile = { version: 1, levels: this.levels, player: this.player };
      writeFileSync(tmp, JSON.stringify(body, null, 2));
      renameSync(tmp, this.file);
      this.lastWriteError = null;
      return true;
    } catch (e) {
      this.lastWriteError = (e as Error).message;
      return false;
    }
  }
}
