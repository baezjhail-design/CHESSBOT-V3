// Herramienta de curaduría. Uso:
//   npm run puzzles:curate -- --csv lichess_db_puzzle.csv --out data/puzzles.json
//   npm run puzzles:curate -- --verify data/puzzles.json
// El CSV de Lichess se distribuye comprimido (.zst): descomprímelo antes con `zstd -d`.
import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';

import { catalogSchema } from '../../src/puzzles/schemas.js';
import { type Candidate, curate, DEFAULT_OPTIONS, formatReport, serializeCatalog, toCandidate } from './curate-lib.js';
import { parseLichessLine } from './lichess.js';
import { verifyCatalog } from './verify.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const num = (name: string, fallback: number) => (arg(name) !== undefined ? Number(arg(name)) : fallback);

async function main(): Promise<number> {
  const verifyFile = arg('verify');
  if (verifyFile) {
    const parsed = catalogSchema.safeParse(JSON.parse(readFileSync(resolve(verifyFile), 'utf8')));
    if (!parsed.success) {
      console.error(`Catálogo no válido: ${parsed.error.issues[0]?.path.join('.')}: ${parsed.error.issues[0]?.message}`);
      return 1;
    }
    const problems = verifyCatalog(parsed.data);
    if (problems.length) {
      console.error(`${problems.length} problema(s):\n${problems.slice(0, 40).join('\n')}`);
      return 1;
    }
    console.log(`Catálogo correcto: ${parsed.data.puzzles.length} puzzles (${parsed.data.source}).`);
    return 0;
  }

  const csv = arg('csv');
  if (!csv) {
    console.error('Falta --csv <archivo> (o --verify <catálogo>).');
    return 1;
  }
  const opts = {
    ...DEFAULT_OPTIONS,
    minPopularity: num('min-popularity', DEFAULT_OPTIONS.minPopularity),
    minPlays: num('min-plays', DEFAULT_OPTIONS.minPlays),
    maxDeviation: num('max-deviation', DEFAULT_OPTIONS.maxDeviation),
    pool: num('pool', DEFAULT_OPTIONS.pool),
    smallPool: num('small-pool', DEFAULT_OPTIONS.smallPool),
  };
  const out = resolve(arg('out') ?? 'data/puzzles.json');

  const candidates: Candidate[] = [];
  let read = 0;
  const rl = createInterface({ input: createReadStream(resolve(csv)), crlfDelay: Infinity });
  for await (const line of rl) {
    const row = parseLichessLine(line);
    if (!row) continue;
    read++;
    const c = toCandidate(row, opts);
    if (c) candidates.push(c);
  }
  console.log(`Filas leídas: ${read}. Superan el filtro de calidad: ${candidates.length}.`);

  const { puzzles, report } = curate(candidates, opts);
  console.log(formatReport(report));

  const parsed = catalogSchema.safeParse({ schemaVersion: 1, generatedAt: new Date().toISOString(), source: arg('source') ?? 'lichess', puzzles });
  if (!parsed.success) {
    console.error(`El catálogo generado no es válido: ${parsed.error.issues[0]?.message}`);
    return 1;
  }
  writeFileSync(out, serializeCatalog(puzzles, parsed.data.source, parsed.data.generatedAt));
  console.log(`\nEscrito ${out} (${puzzles.length} puzzles).`);

  const missing = report.worlds.reduce((n, w) => n + w.missing.length, 0);
  if (missing > 0) {
    console.warn(`\nATENCIÓN: faltan ${missing} niveles de campaña. Baja los filtros de calidad o usa un CSV más grande.`);
    if (process.argv.includes('--strict')) return 2;
  }
  return 0;
}

process.exit(await main());
