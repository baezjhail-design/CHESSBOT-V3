import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ProgressStore } from '../src/puzzles/progress';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'chessbot-progress-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('desbloqueo', () => {
  it('solo el nivel 1 del Mundo 1 está abierto al empezar', () => {
    const p = new ProgressStore(null);
    expect(p.isUnlocked(1, 1)).toBe(true);
    expect(p.isUnlocked(1, 2)).toBe(false);
    expect(p.isUnlocked(2, 1)).toBe(false);
    expect(p.isUnlocked(9, 1)).toBe(false);
    expect(p.isUnlocked(1, 31)).toBe(false);
    expect(p.isUnlocked(0, 1)).toBe(false);
  });

  it('superar un nivel abre el siguiente y lo comunica una sola vez', () => {
    const p = new ProgressStore(null);
    expect(p.complete(1, 1, 3, 4000).unlocked).toEqual({ world: 1, level: 2 });
    expect(p.isUnlocked(1, 2)).toBe(true);
    expect(p.complete(1, 1, 3, 3000).unlocked).toBeNull(); // rejugar no vuelve a "abrir"
  });

  it('el nivel 30 abre el mundo siguiente; el último mundo no abre nada', () => {
    const p = new ProgressStore(null);
    for (let l = 1; l <= 29; l++) p.complete(1, l, 1, 1000);
    expect(p.isUnlocked(2, 1)).toBe(false);
    expect(p.complete(1, 30, 2, 1000).unlocked).toEqual({ world: 2, level: 1 });
    expect(p.isUnlocked(2, 1)).toBe(true);
    for (let w = 2; w <= 8; w++) for (let l = 1; l <= 30; l++) p.complete(w, l, 1, 1000);
    expect(p.complete(8, 30, 1, 1000).unlocked).toBeNull();
  });
});

describe('registro', () => {
  it('conserva siempre la mejor puntuación y el mejor tiempo', () => {
    const p = new ProgressStore(null);
    p.complete(1, 1, 3, 5000);
    const worse = p.complete(1, 1, 1, 9000);
    expect(worse).toMatchObject({ stars: 3, improved: false, newBest: false });
    expect(p.record(1, 1)).toEqual({ stars: 3, bestTimeMs: 5000 });
    const faster = p.complete(1, 1, 2, 2000);
    expect(faster).toMatchObject({ stars: 3, improved: false, newBest: true });
    expect(p.record(1, 1)).toEqual({ stars: 3, bestTimeMs: 2000 });
  });

  it('mejorar las estrellas se marca como mejora', () => {
    const p = new ProgressStore(null);
    expect(p.complete(1, 1, 1, 5000).improved).toBe(true);
    expect(p.complete(1, 1, 3, 5000).improved).toBe(true);
  });

  it('suma estrellas por mundo y en total', () => {
    const p = new ProgressStore(null);
    p.complete(1, 1, 3, 1);
    p.complete(1, 2, 2, 1);
    p.complete(2, 1, 1, 1);
    expect(p.worldStars(1)).toBe(5);
    expect(p.worldStars(2)).toBe(1);
    expect(p.totalStars()).toBe(6);
  });

  it('las estrellas se acotan a 1..3', () => {
    const p = new ProgressStore(null);
    p.complete(1, 1, 99, 1);
    p.complete(1, 2, -4, 1);
    expect(p.stars(1, 1)).toBe(3);
    expect(p.stars(1, 2)).toBe(1);
  });
});

describe('persistencia', () => {
  it('guarda y recupera tras reiniciar, creando la carpeta si no existe', () => {
    const file = join(tmp(), 'sub', 'dir', 'puzzle-progress.json');
    const a = new ProgressStore(file);
    expect(a.complete(1, 1, 3, 4200).persisted).toBe(true);
    const b = new ProgressStore(file);
    expect(b.record(1, 1)).toEqual({ stars: 3, bestTimeMs: 4200 });
    expect(b.isUnlocked(1, 2)).toBe(true);
    expect(b.warning).toBeNull();
  });

  it('la escritura es atómica: no deja el archivo temporal', () => {
    const dir = tmp();
    new ProgressStore(join(dir, 'p.json')).complete(1, 1, 3, 1);
    expect(readdirSync(dir)).toEqual(['p.json']);
  });

  it('un archivo corrupto se aparta (no se borra), se avisa y se empieza vacío', () => {
    const dir = tmp();
    const file = join(dir, 'p.json');
    writeFileSync(file, '{esto no es json');
    const p = new ProgressStore(file);
    expect(p.warning).toMatch(/guardó aparte/);
    expect(p.totalStars()).toBe(0);
    const aside = readdirSync(dir).find((f) => f.includes('corrupto'));
    expect(aside).toBeDefined();
    expect(readFileSync(join(dir, aside as string), 'utf8')).toBe('{esto no es json');
    expect(existsSync(file)).toBe(false);
    // Y sigue funcionando: se puede guardar de nuevo.
    expect(p.complete(1, 1, 2, 1).persisted).toBe(true);
  });

  it('un archivo con datos fuera de rango también se rechaza', () => {
    const dir = tmp();
    const file = join(dir, 'p.json');
    writeFileSync(file, JSON.stringify({ version: 1, levels: { '1-1': { stars: 9, bestTimeMs: 1 } } }));
    const p = new ProgressStore(file);
    expect(p.warning).not.toBeNull();
    expect(p.stars(1, 1)).toBe(0);
  });

  it('si no se puede escribir, el progreso sigue en memoria y se avisa', () => {
    const dir = tmp();
    // La "carpeta" es en realidad un archivo: no se puede crear nada debajo.
    const blocker = join(dir, 'archivo');
    writeFileSync(blocker, 'x');
    const p = new ProgressStore(join(blocker, 'p.json'));
    const r = p.complete(1, 1, 3, 100);
    expect(r.persisted).toBe(false);
    expect(p.lastWriteError).not.toBeNull();
    expect(p.stars(1, 1)).toBe(3);
  });
});
