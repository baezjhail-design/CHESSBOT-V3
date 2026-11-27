// Genera el catálogo de DEMOSTRACIÓN (`data/puzzles.json`): puzzles sintéticos pero verificados, solo del Mundo 1 más
// un fondo para los modos libres. Sirve para desarrollar la interfaz sin la base de Lichess. No es el catálogo real.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { catalogSchema } from '../../src/puzzles/schemas.js';
import { curate, DEFAULT_OPTIONS, formatReport, serializeCatalog, toCandidate } from './curate-lib.js';
import { generateDemoRows } from './synth.js';
import { verifyCatalog } from './verify.js';

const out = resolve(process.argv[2] ?? 'data/puzzles.json');
const t0 = Date.now();
const rows = generateDemoRows({ seed: 20260, counts: { 1: 64, 2: 40, 3: 30 }, small: 40, maxSeconds: 900 });
console.log(`Generadas ${rows.length} filas sintéticas en ${((Date.now() - t0) / 1000).toFixed(1)} s.`);

const opts = { ...DEFAULT_OPTIONS, worlds: [1], pool: 40, smallPool: 25 };
const candidates = rows.flatMap((r) => toCandidate(r, opts) ?? []);
const { puzzles, report } = curate(candidates, opts);
console.log(formatReport(report));

const catalog = { schemaVersion: 1 as const, generatedAt: new Date().toISOString(), source: 'demo-sintetico', puzzles };
const parsed = catalogSchema.parse(catalog);
const problems = verifyCatalog(parsed);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
writeFileSync(out, serializeCatalog(puzzles, catalog.source, catalog.generatedAt));
console.log(`Escrito ${out}: ${puzzles.length} puzzles, verificados con chess.js.`);
