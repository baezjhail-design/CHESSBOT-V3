// Bolsa de frases sin repetición para los comentarios que emite la API.
//
// Es la misma idea que apps/web/src/services/voice/pick.ts. Se duplica a propósito: la API se
// empaqueta en un único api.mjs con esbuild y no debe importar código de la pantalla (frontera
// de capas de softwarerules.md). Lo importante es el comportamiento, no compartir el archivo:
// mezclar, sacar sin devolver y no repetir la última frase al rellenar la bolsa.

/** Un bombo por maestro + categoría. Vive mientras vive el proceso de la API. */
export class PhraseBag {
  private bags = new Map<string, string[]>();
  private last = new Map<string, string>();

  /** `random` se inyecta para poder probarlo; con `() => 0` sale siempre la primera frase. */
  pick(key: string, pool: readonly string[], random: () => number = Math.random): string {
    if (pool.length === 0) return '';
    let bag = this.bags.get(key);
    if (!bag || bag.length === 0 || bag.some((line) => !pool.includes(line))) {
      bag = [...pool];
      if (bag.length > 1 && bag[0] === this.last.get(key)) bag.push(bag.shift()!);
      this.bags.set(key, bag);
    }
    let index = Math.min(bag.length - 1, Math.max(0, Math.floor(random() * bag.length)));
    if (bag.length > 1 && bag[index] === this.last.get(key)) index = (index + 1) % bag.length;
    const chosen = bag.splice(index, 1)[0] ?? pool[0]!;
    this.bags.set(key, bag);
    this.last.set(key, chosen);
    return chosen;
  }

  reset(): void {
    this.bags.clear();
    this.last.clear();
  }
}
