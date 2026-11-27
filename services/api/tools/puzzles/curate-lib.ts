// Curaduría: de una lista de puzzles de Lichess a un catálogo de 8 mundos × 30 niveles más un fondo para modos libres.
//
// 1. Filtro de calidad.
// 2. Por cada mundo y bloque, elegir los puzzles repartidos por cuantiles de rating entre los aptos.
// 3. Si faltan candidatos se relaja la longitud (±1 jugada y luego sin límite) y se DEJA CONSTANCIA en el informe.
//    Si aun así faltan, el hueco se declara: no se rellena en silencio.
// 4. Dentro de cada bloque, orden por cercanía física para que el robot mueva lo mínimo entre niveles.
import { type Placement, placementOf, pieceCount, setupDistance } from '../../src/puzzles/placement.js';
import type { Puzzle } from '../../src/puzzles/schemas.js';
import { BLOCKS, type BlockDef, themesForBlock, WORLDS, type WorldDef } from '../../src/puzzles/worlds.js';
import { enrichPuzzle, type LichessRow } from './lichess.js';

export interface CurateOptions {
  minPopularity: number;
  minPlays: number;
  maxDeviation: number;
  /** Puzzles sin mundo para los modos libres (repartidos por rating). */
  pool: number;
  /** Mínimo de puzzles con 6 piezas o menos para Setup Rápido. */
  smallPool: number;
  /** Mundos de campaña que se llenan (por defecto todos). Útil para el catálogo de demostración. */
  worlds?: readonly number[] | undefined;
}

export const DEFAULT_OPTIONS: CurateOptions = {
  minPopularity: 90,
  minPlays: 1000,
  maxDeviation: 90,
  pool: 600,
  smallPool: 150,
};

export interface Candidate {
  row: LichessRow;
  userMoves: number;
}

/** `null` si no supera el filtro de calidad o la línea es inservible. */
export function toCandidate(row: LichessRow, opts: CurateOptions): Candidate | null {
  if (row.moves.length < 2 || row.moves.length % 2 !== 0) return null;
  if (row.popularity < opts.minPopularity || row.nbPlays < opts.minPlays || row.ratingDeviation > opts.maxDeviation) return null;
  return { row, userMoves: row.moves.length / 2 };
}

export interface WorldReport {
  world: number;
  name: string;
  filled: number;
  /** Niveles sin puzzle: un hueco a mitad de mundo bloquea los niveles siguientes. */
  missing: number[];
  /** Bloques que necesitaron relajar la longitud: 1 = ±1 jugada, 2 = sin límite de longitud. */
  relaxed: { block: string; level: 1 | 2 }[];
  /** Distancia física media entre niveles consecutivos, con la ordenación y sin ella (por rating). */
  avgDistance: number | null;
  baselineAvgDistance: number | null;
}

export interface CurateReport {
  candidates: number;
  worlds: WorldReport[];
  pool: number;
  smallPool: number;
}

export interface CurateResult {
  puzzles: Puzzle[];
  report: CurateReport;
}

const byRatingThenId = (a: Candidate, b: Candidate) => a.row.rating - b.row.rating || a.row.id.localeCompare(b.row.id);

/** Reparte `n` puntos por el tramo [lo, hi] y devuelve el índice correspondiente de una lista de `len` elementos. */
function quantileIndex(lo: number, hi: number, k: number, n: number, len: number): number {
  const q = lo + ((hi - lo) * (k + 0.5)) / n;
  return Math.min(len - 1, Math.max(0, Math.round(q * (len - 1))));
}

/** Orden por vecino más cercano. Empieza por lo más cercano a `prevEnd` o, sin él, por lo más fácil. */
export function orderByProximity(puzzles: Puzzle[], prevEnd: Placement | null): Puzzle[] {
  const left = [...puzzles];
  const out: Puzzle[] = [];
  const distanceFrom = (from: Placement | null, p: Puzzle) => (from ? setupDistance(from, placementOf(p.fen)) : 0);
  const better = (a: Puzzle, b: Puzzle, from: Placement | null) =>
    distanceFrom(from, a) - distanceFrom(from, b) || a.rating - b.rating || a.id.localeCompare(b.id);
  let from = prevEnd;
  while (left.length) {
    left.sort((a, b) => better(a, b, from));
    const next = left.shift() as Puzzle;
    out.push(next);
    from = placementOf(next.endFen);
  }
  return out;
}

/** Distancia media entre niveles consecutivos de una secuencia (último estado → posición a preparar del siguiente). */
export function averageStep(seq: Puzzle[]): number | null {
  if (seq.length < 2) return null;
  let sum = 0;
  for (let i = 1; i < seq.length; i++) sum += setupDistance(placementOf((seq[i - 1] as Puzzle).endFen), placementOf((seq[i] as Puzzle).fen));
  return sum / (seq.length - 1);
}

export function curate(candidates: Candidate[], opts: CurateOptions = DEFAULT_OPTIONS): CurateResult {
  const used = new Set<string>();
  const cache = new Map<string, Puzzle | null>();
  const enrich = (c: Candidate): Puzzle | null => {
    if (!cache.has(c.row.id)) cache.set(c.row.id, enrichPuzzle(c.row));
    return cache.get(c.row.id) ?? null;
  };

  const sorted = [...candidates].sort(byRatingThenId);
  const puzzles: Puzzle[] = [];
  const worldReports: WorldReport[] = [];
  let blockSequences: { ordered: Puzzle[]; baseline: Puzzle[] }[] = [];

  const eligible = (themes: readonly string[], block: BlockDef, relax: 0 | 1 | 2): Candidate[] => {
    const [lo, hi] = block.userMoves;
    return sorted.filter(
      (c) =>
        !used.has(c.row.id) &&
        c.row.themes.some((t) => themes.includes(t)) &&
        (relax === 2 || (c.userMoves >= lo - (relax === 1 ? 1 : 0) && c.userMoves <= hi + (relax === 1 ? 1 : 0))),
    );
  };

  const fillBlock = (world: WorldDef, block: BlockDef, prevEnd: Placement | null, report: WorldReport): Puzzle[] => {
    const need = block.last - block.first + 1;
    const themes = themesForBlock(world, block.id);
    let pool: Candidate[] = [];
    let relaxLevel: 0 | 1 | 2 = 0;
    for (const r of [0, 1, 2] as const) {
      pool = eligible(themes, block, r);
      relaxLevel = r;
      if (pool.length >= need) break;
    }
    if (relaxLevel > 0 && pool.length > 0) report.relaxed.push({ block: block.id, level: relaxLevel as 1 | 2 });

    const chosen: Puzzle[] = [];
    const skipped = new Set<string>();
    const taken = new Set<string>();
    for (let k = 0; k < need; k++) {
      const start = quantileIndex(block.band[0], block.band[1], k, need, pool.length);
      // Búsqueda hacia fuera desde el cuantil objetivo: el aprovechable más cercano.
      for (let d = 0; d < pool.length; d++) {
        const found = [start - d, start + d]
          .filter((i, pos, arr) => i >= 0 && i < pool.length && arr.indexOf(i) === pos)
          .map((i) => pool[i] as Candidate)
          .find((c) => !taken.has(c.row.id) && !skipped.has(c.row.id));
        if (!found) continue;
        const p = enrich(found);
        if (!p) {
          skipped.add(found.row.id);
          continue;
        }
        taken.add(found.row.id);
        chosen.push(p);
        break;
      }
    }
    const baseline = [...chosen].sort((a, b) => a.rating - b.rating || a.id.localeCompare(b.id));
    const ordered = orderByProximity(chosen, prevEnd);
    blockSequences.push({ ordered, baseline });
    return ordered;
  };

  for (const world of WORLDS) {
    if (opts.worlds && !opts.worlds.includes(world.id)) continue;
    const report: WorldReport = {
      world: world.id,
      name: world.name,
      filled: 0,
      missing: [],
      relaxed: [],
      avgDistance: null,
      baselineAvgDistance: null,
    };
    blockSequences = [];
    const sequence: Puzzle[] = [];
    let prevEnd: Placement | null = null;
    for (const block of BLOCKS) {
      const ordered = fillBlock(world, block, prevEnd, report);
      ordered.forEach((p, i) => {
        const level = block.first + i;
        used.add(p.id);
        sequence.push({ ...p, world: world.id, level });
      });
      for (let level = block.first + ordered.length; level <= block.last; level++) report.missing.push(level);
      if (ordered.length) prevEnd = placementOf((ordered[ordered.length - 1] as Puzzle).endFen);
    }
    puzzles.push(...sequence);
    report.filled = sequence.length;
    report.avgDistance = averageStep(sequence);
    // La referencia es la misma selección ordenada solo por rating dentro de cada bloque.
    const base = blockSequences.flatMap((b) => b.baseline);
    report.baselineAvgDistance = averageStep(base);
    worldReports.push(report);
  }

  // Fondo para modos libres: lo que no entró en la campaña.
  const rest = sorted.filter((c) => !used.has(c.row.id));
  const addPool = (list: Candidate[], target: number, accept: (p: Puzzle) => boolean): number => {
    if (target <= 0 || list.length === 0) return 0;
    const stride = Math.max(1, list.length / target);
    let added = 0;
    for (let f = 0; f < list.length && added < target; f += stride) {
      const c = list[Math.floor(f)] as Candidate;
      if (used.has(c.row.id)) continue;
      const p = enrich(c);
      if (!p || !accept(p)) continue;
      used.add(c.row.id);
      puzzles.push(p);
      added++;
    }
    return added;
  };
  const small = addPool(
    rest.filter((c) => {
      try {
        return pieceCount(placementOf(c.row.fen)) <= 7;
      } catch {
        return false;
      }
    }),
    opts.smallPool,
    (p) => p.pieceCount <= 6,
  );
  const general = addPool(
    rest.filter((c) => !used.has(c.row.id)),
    opts.pool,
    () => true,
  );

  return {
    puzzles,
    report: { candidates: candidates.length, worlds: worldReports, pool: general + small, smallPool: small },
  };
}

/** Catálogo serializado con un puzzle por línea (diferencias legibles en el control de versiones). */
export function serializeCatalog(puzzles: Puzzle[], source: string, generatedAt: string): string {
  const lines = puzzles.map((p) => `    ${JSON.stringify(p)}`);
  return `{\n  "schemaVersion": 1,\n  "generatedAt": ${JSON.stringify(generatedAt)},\n  "source": ${JSON.stringify(source)},\n  "puzzles": [\n${lines.join(',\n')}\n  ]\n}\n`;
}

export function formatReport(r: CurateReport): string {
  const out: string[] = [`Candidatos tras el filtro de calidad: ${r.candidates}`, ''];
  for (const w of r.worlds) {
    const gain =
      w.avgDistance !== null && w.baselineAvgDistance !== null && w.baselineAvgDistance > 0
        ? ` | distancia media entre niveles: ${w.avgDistance.toFixed(1)} (sin optimizar: ${w.baselineAvgDistance.toFixed(1)}, ${(
            (1 - w.avgDistance / w.baselineAvgDistance) * 100
          ).toFixed(0)} % menos)`
        : '';
    out.push(`Mundo ${w.world} ${w.name}: ${w.filled}/30${gain}`);
    if (w.relaxed.length) out.push(`  - longitud relajada en: ${w.relaxed.map((x) => `${x.block} (nivel ${x.level})`).join(', ')}`);
    if (w.missing.length) out.push(`  - SIN PUZZLE en los niveles: ${w.missing.join(', ')}`);
  }
  out.push('', `Fondo para modos libres: ${r.pool} puzzles (${r.smallPool} con 6 piezas o menos)`);
  return out.join('\n');
}
