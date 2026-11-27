// Catálogo de puzzles: carga, validación al arrancar y consulta por casilla de campaña.
import { readFileSync } from 'node:fs';

import { type CatalogFile, catalogSchema, levelKey, type Puzzle } from './schemas.js';
import { LEVELS_PER_WORLD } from './worlds.js';

export class CatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CatalogError';
  }
}

export class PuzzleCatalog {
  private readonly bySlot = new Map<string, Puzzle>();

  private constructor(
    readonly source: string,
    readonly generatedAt: string,
    readonly puzzles: readonly Puzzle[],
  ) {
    for (const p of puzzles) if (p.world !== null && p.level !== null) this.bySlot.set(levelKey(p.world, p.level), p);
  }

  static fromData(raw: unknown): PuzzleCatalog {
    const parsed = catalogSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue?.path.length ? `${issue.path.join('.')}: ` : '';
      throw new CatalogError(`Catálogo de puzzles no válido (${where}${issue?.message ?? 'forma incorrecta'})`);
    }
    const c: CatalogFile = parsed.data;
    return new PuzzleCatalog(c.source, c.generatedAt, c.puzzles);
  }

  static load(file: string): PuzzleCatalog {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      throw new CatalogError(`No se pudo leer el catálogo de puzzles (${file}): ${(e as Error).message}`);
    }
    return PuzzleCatalog.fromData(raw);
  }

  /** Puzzles sin mundo: fondo de los modos libres. */
  get pool(): readonly Puzzle[] {
    return this.puzzles.filter((p) => p.world === null);
  }

  get size(): number {
    return this.puzzles.length;
  }

  slot(world: number, level: number): Puzzle | undefined {
    return this.bySlot.get(levelKey(world, level));
  }

  /** Niveles de campaña con puzzle en ese mundo (0..30). */
  availableLevels(world: number): number {
    let n = 0;
    for (let l = 1; l <= LEVELS_PER_WORLD; l++) if (this.bySlot.has(levelKey(world, l))) n++;
    return n;
  }
}
