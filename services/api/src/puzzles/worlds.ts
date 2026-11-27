// Definición de la campaña: 8 mundos × 30 niveles, bloques de dificultad, nombres de patrones y pistas.
// Son datos puros: los usan la API (nombres, tipos de nivel, pistas) y la herramienta de curaduría (filtros).

export const WORLD_COUNT = 8;
export const LEVELS_PER_WORLD = 30;
export const MAX_STARS_PER_LEVEL = 3;
export const MAX_STARS_PER_WORLD = LEVELS_PER_WORLD * MAX_STARS_PER_LEVEL; // 90

export type LevelKind = 'normal' | 'mini-boss' | 'boss';

export function levelKind(level: number): LevelKind {
  if (level === LEVELS_PER_WORLD) return 'boss';
  if (level === 10 || level === 20) return 'mini-boss';
  return 'normal';
}

/** Bloques progresivos de un mundo. `userMoves` cuenta jugadas del usuario, no medias jugadas. */
export interface BlockDef {
  id: 'intro' | 'mini-10' | 'medium' | 'mini-20' | 'advanced' | 'boss';
  first: number;
  last: number;
  /** Jugadas del usuario permitidas [mín, máx]. */
  userMoves: [number, number];
  /**
   * Tramo de la escala de dificultad (0 = lo más fácil, 1 = lo más difícil) dentro de los puzzles
   * aptos para el bloque. Los niveles se reparten a intervalos regulares por ese tramo.
   */
  band: [number, number];
}

export const BLOCKS: readonly BlockDef[] = [
  { id: 'intro', first: 1, last: 9, userMoves: [1, 2], band: [0.0, 0.25] },
  { id: 'mini-10', first: 10, last: 10, userMoves: [2, 3], band: [0.3, 0.4] },
  { id: 'medium', first: 11, last: 19, userMoves: [2, 3], band: [0.3, 0.6] },
  { id: 'mini-20', first: 20, last: 20, userMoves: [3, 4], band: [0.6, 0.7] },
  { id: 'advanced', first: 21, last: 29, userMoves: [3, 4], band: [0.6, 0.9] },
  { id: 'boss', first: 30, last: 30, userMoves: [4, 99], band: [0.9, 1.0] },
];

export function blockOf(level: number): BlockDef {
  const b = BLOCKS.find((x) => level >= x.first && level <= x.last);
  if (!b) throw new RangeError(`Nivel fuera de rango: ${level}`);
  return b;
}

export interface WorldDef {
  id: number;
  name: string;
  /** Ambientación, para la ilustración del mundo. */
  setting: string;
  /** Temática táctica, en una frase. */
  tactic: string;
  /** Etiquetas de Lichess con las que se llena el mundo (cualquiera de ellas). */
  themes: readonly string[];
  /**
   * Etiquetas distintas por bloque. Solo el Mundo 1: sus filtros originales (`mateIn1`, `mateIn2`,
   * `backRankMate`) no pueden producir un jefe de 4+ jugadas, así que sube la longitud del mate con el nivel.
   */
  themesByBlock?: Partial<Record<BlockDef['id'], readonly string[]>>;
  /** Consejo táctico que se muestra al superar el nivel 10 (mini-jefe). */
  tip: string;
}

export const WORLDS: readonly WorldDef[] = [
  {
    id: 1,
    name: 'Pradera Inicial',
    setting: 'Praderas y colinas suaves al amanecer',
    tactic: 'Mates básicos',
    themes: ['mateIn1', 'mateIn2', 'backRankMate'],
    themesByBlock: {
      intro: ['mateIn1', 'backRankMate'],
      'mini-10': ['mateIn2', 'backRankMate'],
      medium: ['mateIn2', 'backRankMate'],
      'mini-20': ['mateIn3'],
      advanced: ['mateIn3', 'backRankMate'],
      boss: ['mateIn4', 'mateIn5', 'mateIn3'],
    },
    tip: 'Antes de mover, enumera todos tus jaques. Casi todos los mates empiezan por un jaque.',
  },
  {
    id: 2,
    name: 'Cañón de las Trampas',
    setting: 'Cañón rojo con puentes de cuerda y trampas ocultas',
    tactic: 'Clavadas y rayos X',
    themes: ['pin', 'skewer'],
    tip: 'Una pieza clavada no es una pieza que defiende: ataca la que está clavada.',
  },
  {
    id: 3,
    name: 'Ciudadela de los Caballos',
    setting: 'Ciudadela de piedra con torres y estandartes',
    tactic: 'Ataques dobles y tenedores',
    themes: ['fork', 'doubleCheck'],
    tip: 'El caballo salta sobre las piezas: busca casillas desde las que ataque a dos a la vez.',
  },
  {
    id: 4,
    name: 'Islas Sumergidas',
    setting: 'Archipiélago bajo el agua con ruinas y corales',
    tactic: 'Ataques descubiertos',
    themes: ['discoveredAttack', 'exposedKing'],
    tip: 'Al mover la pieza que tapa, la pieza de atrás ataca: la jugada puede tener una segunda amenaza.',
  },
  {
    id: 5,
    name: 'Ruinas del Sacrificio',
    setting: 'Templo en ruinas bajo una tormenta de brasas',
    tactic: 'Desviación y atracción',
    themes: ['sacrifice', 'attraction', 'deflection'],
    tip: 'Pregúntate qué pieza defiende lo importante y cómo obligarla a abandonar su puesto.',
  },
  {
    id: 6,
    name: 'Cumbre Helada',
    setting: 'Cima nevada con auroras y puentes de hielo',
    tactic: 'Defensa y jugadas profilácticas',
    themes: ['defensiveMove', 'zugzwang', 'quietMove'],
    tip: 'Antes de atacar, mira qué quiere hacer el rival. A veces la mejor jugada solo evita su plan.',
  },
  {
    id: 7,
    name: 'Fábrica de Promociones',
    setting: 'Fábrica de engranajes y vapor con cintas transportadoras',
    tactic: 'Peones pasados y coronación',
    themes: ['promotion', 'advancedPawn', 'interference'],
    tip: 'Un peón pasado necesita ayuda: cuenta las casillas que le faltan y quién puede detenerlo.',
  },
  {
    id: 8,
    name: 'Fortaleza Final',
    setting: 'Fortaleza sobre un volcán con un gran salón del trono',
    tactic: 'Finales esenciales y maestría',
    themes: ['endgame', 'mateIn3', 'mateIn4'],
    tip: 'En los finales cuenta cada tempo: activa el rey y calcula hasta el final antes de mover.',
  },
];

export function worldDef(id: number): WorldDef | undefined {
  return WORLDS.find((w) => w.id === id);
}

export function themesForBlock(world: WorldDef, block: BlockDef['id']): readonly string[] {
  return world.themesByBlock?.[block] ?? world.themes;
}

/** Nombre en español de las etiquetas de Lichess que se muestran al completar un nivel. */
export const THEME_NAMES: Readonly<Record<string, string>> = {
  mateIn1: 'Mate en 1',
  mateIn2: 'Mate en 2',
  mateIn3: 'Mate en 3',
  mateIn4: 'Mate en 4',
  mateIn5: 'Mate en 5 o más',
  backRankMate: 'Mate del pasillo',
  smotheredMate: 'Mate ahogado',
  arabianMate: 'Mate árabe',
  pin: 'Clavada',
  skewer: 'Rayos X',
  xRayAttack: 'Ataque de rayos X',
  fork: 'Tenedor',
  doubleCheck: 'Jaque doble',
  discoveredAttack: 'Ataque descubierto',
  discoveredCheck: 'Jaque descubierto',
  exposedKing: 'Rey expuesto',
  sacrifice: 'Sacrificio',
  attraction: 'Atracción',
  deflection: 'Desviación',
  defensiveMove: 'Jugada defensiva',
  zugzwang: 'Zugzwang',
  quietMove: 'Jugada tranquila',
  promotion: 'Promoción',
  advancedPawn: 'Peón avanzado',
  interference: 'Interferencia',
  endgame: 'Final',
  hangingPiece: 'Pieza colgada',
  trappedPiece: 'Pieza atrapada',
  capturingDefender: 'Eliminar al defensor',
  clearance: 'Despeje',
  intermezzo: 'Jugada intermedia',
};

/** Pista de nivel 1: orienta sobre el concepto sin revelar pieza ni casilla. */
const HINT_TEXT: Readonly<Record<string, string>> = {
  mateIn1: 'Hay un jaque mate en una sola jugada. Repasa todos tus jaques.',
  mateIn2: 'Busca una secuencia forzada: cada jaque debe dejar al rey rival sin escapatoria.',
  mateIn3: 'Piensa en jaques seguidos: cada uno limita las casillas del rey rival.',
  mateIn4: 'Calcula una cadena de jaques: tu ventaja está en que el rival casi no tiene opciones.',
  backRankMate: 'El rey rival está encerrado en su última fila por sus propios peones.',
  pin: 'Hay una pieza rival que no puede moverse sin dejar expuesta otra más valiosa.',
  skewer: 'Ataca una pieza valiosa para que, al apartarse, caiga la que tiene detrás.',
  fork: 'Una sola pieza tuya puede atacar dos objetivos a la vez.',
  doubleCheck: 'Una jugada puede dar jaque con dos piezas a la vez: el rey solo puede moverse.',
  discoveredAttack: 'Al mover una pieza destapas el ataque de otra que está detrás.',
  exposedKing: 'El rey rival está sin protección: busca jaques y ataques directos.',
  sacrifice: 'Entregar material ahora puede darte una ventaja decisiva después.',
  attraction: 'Obliga a una pieza rival a ir a una casilla donde puedas castigarla.',
  deflection: 'Aparta a una pieza rival de la tarea defensiva que cumple.',
  defensiveMove: 'Antes de atacar, piensa qué amenaza tiene el rival y cómo pararla.',
  zugzwang: 'Al rival le convendría no mover, pero tiene que hacerlo: deja que se quede sin buenas jugadas.',
  quietMove: 'La mejor jugada no es un jaque ni una captura: busca una jugada tranquila que prepare la amenaza.',
  promotion: 'Un peón puede coronar: cuenta las casillas y los defensores.',
  advancedPawn: 'Un peón muy avanzado es una amenaza constante: ayúdalo a coronar.',
  interference: 'Interpón una pieza para cortar la línea de defensa del rival.',
  endgame: 'En los finales cada tempo cuenta: activa el rey y cuenta las jugadas.',
};

const DEFAULT_HINT = 'Mira primero los jaques, las capturas y las amenazas.';

export function hintForThemes(themes: readonly string[]): string {
  for (const t of themes) {
    const h = HINT_TEXT[t];
    if (h) return h;
  }
  return DEFAULT_HINT;
}

/** Nombres legibles de los patrones de un puzzle, sin repetir y sin etiquetas que no aportan (`short`, `long`...). */
export function patternNames(themes: readonly string[]): string[] {
  const out: string[] = [];
  for (const t of themes) {
    const n = THEME_NAMES[t];
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}
