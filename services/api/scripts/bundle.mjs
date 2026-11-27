// Empaqueta la API en un solo archivo (server/api.mjs) para el instalador: solo hace falta Node, sin node_modules.
import { build } from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// En Windows `new URL(...).pathname` devuelve `/C:/...`, que esbuild no sabe resolver.
// `fileURLToPath` da la ruta nativa correcta en Windows y en Linux sin cambiar el resultado.
const ruta = (url) => fileURLToPath(url);
const out = new URL('../bundle/', import.meta.url);
mkdirSync(out, { recursive: true });
await build({
  entryPoints: [ruta(new URL('../src/main.ts', import.meta.url))],
  outfile: ruta(new URL('../bundle/api.mjs', import.meta.url)),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  minify: true,
  banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" },
});
cpSync(new URL('../data', import.meta.url), new URL('../bundle/data', import.meta.url), { recursive: true });
console.log('bundle/api.mjs listo');
