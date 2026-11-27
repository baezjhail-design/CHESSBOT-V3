import type { Catalog } from '../../types/catalog';
import { MASTER_LINES } from '../voice/phrases';

// Catálogo del simulador. En producción lo entrega la API (GET /api/v1/catalog), así que los
// textos de personalidad tienen que ser idénticos en ambos sitios: el JSON de la API es la
// fuente de verdad y tests/commentary-sync.test.ts lo comprueba en cada ejecución de pruebas.
//
// `bio` y `catchphrase` son presentación: describen al personaje, no cambian cómo juega. Se
// muestran en la ficha del maestro y en la pantalla de nueva partida. Son opcionales en el
// esquema para que un catálogo antiguo o un maestro añadido por la API siga funcionando.
export const DEMO_CATALOG: Catalog = {
  schemaVersion: 1,
  defaultMasterId: 'capablanca',
  defaultElo: 1500,
  masters: [
    { id: 'capablanca', name: 'Capablanca', gender: 'hombre', style: 'Minimalista: simplifica hasta que la partida se explica sola.', bio: 'El Minimalista. Gana por eliminación de complicaciones: sus piezas no tienen apodos, el plan cabe en una servilleta y nunca levantó la voz en su vida. Si le preguntas por su jugada favorita, te explica la más corta.', catchphrase: 'Lo sencillo no falla.', hue: 205, emblem: 'k' },
    { id: 'tal', name: 'Tal', gender: 'hombre', style: 'Incendiario: sacrifica material para comprar caos.', bio: 'El Incendiario. Sus piezas tienen fecha de caducidad y lo considera un rasgo de estilo. Calcula variantes como quien pide comida picante: siempre un paso más. Si hay humo, hay plan; si no hay humo, lo enciende él.', catchphrase: 'Si hay humo, hay plan.', hue: 8, emblem: 'n' },
    { id: 'menchik', name: 'Vera Menchik', gender: 'mujer', style: 'La Muralla: cierra cada casilla y espera, sin prisa y sin ruido.', bio: 'Primera campeona mundial y la persona más imperturbable del tablero. Tiene un seguro de vida para cada peón, una segunda cerradura en el enroque y el té siempre caliente. Su jugada favorita es la que evita que pase algo.', catchphrase: 'La puerta sigue cerrada, y el té sigue caliente.', hue: 160, emblem: 'r' },
    { id: 'polgar', name: 'Judit Polgár', gender: 'mujer', style: 'La Cazadora: va derecha al rey y no pide permiso.', bio: 'La mejor jugadora de la historia y la menos dispuesta a esperar turno. Abre líneas, pregunta primero y colecciona llegadas, no excusas. Las tablas tempranas le parecen una pérdida de agenda.', catchphrase: 'No he venido a jugar: he venido a cobrar.', hue: 320, emblem: 'b' },
    { id: 'fischer', name: 'Fischer', gender: 'hombre', style: 'El Cínico: exacto, despiadado y sin una palabra de más.', bio: 'Muy cínico. No tiene frases célebres: tiene resultados. Improvisar le parece una confesión, las tablas tempranas una interrupción y el entusiasmo un ruido de vestíbulo. El tablero no tiene opiniones y, en su opinión, tú tampoco deberías.', catchphrase: 'El tablero habló. Y no dijo nada interesante.', hue: 38, emblem: 'q' },
  ],
  difficulties: [
    { id: 'principiante', label: 'Principiante', elo: 800, hint: 'Comete errores a la vista.' },
    { id: 'aficionado', label: 'Aficionado', elo: 1200, hint: 'Ve amenazas simples.' },
    { id: 'club', label: 'Club', elo: 1500, hint: 'Un rival de club, regular.' },
    { id: 'avanzado', label: 'Avanzado', elo: 1800, hint: 'Castiga las imprecisiones.' },
    { id: 'experto', label: 'Experto', elo: 2100, hint: 'Pocas oportunidades de ganar.' },
    { id: 'maestro', label: 'Maestro', elo: 2400, hint: 'Juego de nivel de torneo.' },
  ],
};

// El simulador usa exactamente las mismas frases que la API. El alias mantiene el nombre que
// ya conocía DemoGateway; los duelos y los espejos se reexportan para quien los emite.
export const DEMO_COMMENTS = MASTER_LINES;
export { RIVALRIES, fillNames, linesFor, rivalryKey } from '../voice/phrases';
