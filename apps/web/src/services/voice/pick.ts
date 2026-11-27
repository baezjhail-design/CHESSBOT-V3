// Selector de frases sin repetición. Antes esto era `Math.random()` sobre una lista de dos o
// tres textos: el maestro podía decir exactamente lo mismo dos jugadas seguidas, y las frases
// de cierre se repetían en todas las partidas porque había una sola por resultado.
//
// La idea es una "bolsa": se mezcla la lista y se van sacando frases sin devolverlas. Solo
// cuando la bolsa se agota se vuelve a empezar, y aun así se evita que la primera frase nueva
// sea la última que se oyó. La bolsa vive por categoría (`tal:capture`, `fischer:win`, ...) y
// por toda la sesión, así que tampoco se repite el remate de una partida a la siguiente.

/** `key` identifica el bombo: maestro + categoría, o `duelo:...` para los cruces. */
export class PhraseBag {
  private bags = new Map<string, string[]>();
  private last = new Map<string, string>();

  /**
   * Saca una frase del bombo `key`. `random` se inyecta para que las pruebas sean deterministas:
   * con `() => 0` siempre sale la primera frase de la lista, como en el código antiguo.
   */
  pick(key: string, pool: readonly string[], random: () => number = Math.random): string {
    if (pool.length === 0) return '';
    let bag = this.bags.get(key);
    // Se rellena al agotarse, o si el catálogo cambió y la bolsa guardada ya no encaja.
    if (!bag || bag.length === 0 || bag.some((line) => !pool.includes(line))) {
      bag = [...pool];
      // Si la nueva bolsa empieza por la frase que acabamos de decir, se rota una posición.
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

  /** Olvida lo dicho. Útil al empezar una sesión nueva o en pruebas. */
  reset(): void {
    this.bags.clear();
    this.last.clear();
  }
}

/** Un único bombo para toda la pantalla: los comentarios del simulador y los saludos comparten memoria. */
export const phraseBag = new PhraseBag();
