// Saludo de cada maestro. Antes había tres frases por personaje guardadas aquí; ahora los textos
// viven en el catálogo canónico (services/api/data/commentary.json → voice/phrases.ts) y este
// archivo solo se ocupa de elegir uno sin repetir el anterior.
//
// El resto de comentarios los entrega la API (`game.commentary`) o el simulador, y todos pasan
// por la misma bolsa sin repetición: así un saludo, una captura y un remate no se pisan entre sí.
import { phraseBag } from './pick';
import { linesFor } from './phrases';

/** Una frase de bienvenida con la voz del maestro. Nunca repite la última hasta agotar su lista. */
export function greetingFor(masterId: string, random: () => number = Math.random): string {
  const lines = linesFor(masterId);
  return phraseBag.pick(`greeting:${masterId}`, lines.greeting, random);
}
